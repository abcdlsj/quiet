mod help;

use std::ffi::OsString;
use std::fs;
use std::io::{self, IsTerminal, Read, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use chrono::{Duration, Utc};
use clap::{CommandFactory, Parser, Subcommand};
use quiet_core::external::validate_markdown_file;
use quiet_core::frontmatter::RESERVED_FRONTMATTER_KEYS;
use quiet_core::sync::{
    default_device_name, generate_device_id, generate_encryption_key, MediaSyncPolicy,
    S3SyncConfig, SyncOptions, SyncProgress, DEFAULT_MEDIA_CACHE_MAX_BYTES,
    DEFAULT_POLL_INTERVAL_SECS,
};
use quiet_core::workspace::{ms_to_rfc3339, parse_timestamp_ms};
use quiet_core::{
    list_known_workspaces, resolve_workspace_dir, AddStreamOptions, AppendDocumentOptions,
    CreatePageOptions, DocumentKind, DocumentRecord, PageTreeNode, UpdateDocumentOptions,
    Workspace, WorkspaceCheckReport,
};
use serde::Serialize;

#[derive(Debug, Parser)]
#[command(
    name = "quiet",
    version,
    about = "Local-first personal writing and knowledge system CLI",
    long_about = help::ROOT_LONG_ABOUT,
    after_long_help = help::ROOT_AFTER_LONG_HELP,
)]
struct Cli {
    /// Override workspace root directory (defaults to QUIET_WORKSPACE or ~/Documents/Quiet)
    #[arg(long, short = 'w', global = true, env = "QUIET_WORKSPACE")]
    workspace: Option<PathBuf>,

    /// Emit structured JSON output
    #[arg(long, global = true)]
    json: bool,

    #[command(subcommand)]
    command: Commands,
}

#[derive(Debug, Subcommand)]
enum Commands {
    /// List known local Quiet workspaces (read-only)
    #[command(after_long_help = help::WORKSPACES_AFTER_HELP)]
    Workspaces,

    /// Initialize workspace directory layout and SQLite derived index
    #[command(after_long_help = help::INIT_AFTER_HELP)]
    Init,

    /// Rebuild .internal/index.db from local Markdown files on disk
    #[command(after_long_help = help::REINDEX_AFTER_HELP)]
    Reindex,

    /// Add a new ULID stream entry (Thread) from argument or stdin
    #[command(after_long_help = help::ADD_AFTER_HELP)]
    Add {
        /// Note Markdown content; omit to read from stdin
        content: Option<String>,

        /// Optional tag(s), repeatable
        #[arg(long = "tag", short = 't')]
        tags: Vec<String>,

        /// Optional display title
        #[arg(long)]
        title: Option<String>,

        /// Creation timestamp (RFC 3339, YYYY-MM-DD [HH:MM:SS], or Unix sec/ms); anchors ULID & YYYY-MM folder
        #[arg(long = "created-at")]
        created_at: Option<String>,

        /// Last-updated timestamp (defaults to --created-at or now)
        #[arg(long = "updated-at")]
        updated_at: Option<String>,

        /// Mark entry `agent_processed: true` on creation (recommended for historical imports)
        #[arg(long)]
        processed: bool,

        /// Extra YAML frontmatter property (`KEY=VALUE`, repeatable; JSON value or string)
        #[arg(long = "prop", value_name = "KEY=VALUE")]
        props: Vec<String>,
    },

    /// Read a document's metadata, body, children, and backlinks by ID or path
    #[command(after_long_help = help::READ_AFTER_HELP)]
    Read {
        /// Document ULID or workspace-relative path (e.g. pages/Novel.md)
        target: String,

        /// Print the exact raw Markdown file from disk (including frontmatter)
        #[arg(long, conflicts_with = "body")]
        raw: bool,

        /// Print only the Markdown body without frontmatter or CLI headers
        #[arg(long, conflicts_with = "raw")]
        body: bool,
    },

    /// Atomically append Markdown content to an existing page or stream note
    #[command(after_long_help = help::APPEND_AFTER_HELP)]
    Append {
        /// Document ULID or workspace-relative path (e.g. pages/Log.md)
        target: String,

        /// Markdown content to append (omit to use --body-file or piped stdin)
        content: Option<String>,

        /// Read Markdown content to append from a local file
        #[arg(long = "body-file", conflicts_with = "content")]
        body_file: Option<PathBuf>,

        /// Separator inserted between existing body and appended content (defaults to blank line)
        #[arg(long)]
        separator: Option<String>,

        /// Override `updated_at` timestamp (RFC 3339, YYYY-MM-DD [HH:MM:SS], or Unix sec/ms)
        #[arg(long = "updated-at")]
        updated_at: Option<String>,

        /// Merge extra YAML frontmatter property (`KEY=VALUE`, repeatable; `KEY=null` removes key)
        #[arg(long = "prop", value_name = "KEY=VALUE")]
        props: Vec<String>,
    },

    /// Atomically update (or append to) an existing document's body, title, tags, or frontmatter properties
    #[command(after_long_help = help::WRITE_AFTER_HELP)]
    Write {
        /// Document ULID or workspace-relative path (e.g. pages/Novel.md)
        target: String,

        /// Replacement (or appended, with --append) Markdown body text (omit to read piped stdin or keep existing body)
        #[arg(long, conflicts_with = "body_file")]
        body: Option<String>,

        /// Read Markdown body from a local file
        #[arg(long = "body-file", conflicts_with = "body")]
        body_file: Option<PathBuf>,

        /// Append body content to the end of the document instead of replacing it
        #[arg(long)]
        append: bool,

        /// Separator inserted when using --append (defaults to blank line)
        #[arg(long, requires = "append")]
        separator: Option<String>,

        /// Update display title in frontmatter
        #[arg(long)]
        title: Option<String>,

        /// Replace tags list (repeatable)
        #[arg(long = "tag", short = 't', conflicts_with = "clear_tags")]
        tags: Vec<String>,

        /// Remove all tags from frontmatter
        #[arg(long = "clear-tags", conflicts_with = "tags")]
        clear_tags: bool,

        /// Override `created_at` timestamp (RFC 3339, YYYY-MM-DD [HH:MM:SS], or Unix sec/ms)
        #[arg(long = "created-at")]
        created_at: Option<String>,

        /// Override `updated_at` timestamp
        #[arg(long = "updated-at")]
        updated_at: Option<String>,

        /// Merge extra YAML frontmatter property (`KEY=VALUE`, repeatable; `KEY=null` removes key)
        #[arg(long = "prop", value_name = "KEY=VALUE")]
        props: Vec<String>,
    },

    /// Manage structured pages in the `pages/` hierarchy (list, create, move, promote)
    #[command(after_long_help = help::PAGE_AFTER_HELP)]
    Page {
        #[command(subcommand)]
        action: PageCommand,
    },

    /// Ingest local images/attachments into content-addressed `assets/`
    #[command(after_long_help = help::ASSET_AFTER_HELP)]
    Asset {
        #[command(subcommand)]
        action: AssetCommand,
    },

    /// Audit workspace integrity (orphan dirs, image assets, links, frontmatter, index sync)
    #[command(after_long_help = help::CHECK_AFTER_HELP)]
    Check {
        /// Exit with status code 1 if any issue is detected
        #[arg(long)]
        strict: bool,
    },

    /// List stream entries where agent_processed != true
    #[command(after_long_help = help::LIST_UNPROCESSED_AFTER_HELP)]
    ListUnprocessed {
        /// Filter entries newer than duration (e.g. 7d, 24h, 30m) or RFC 3339 timestamp
        #[arg(long)]
        since: Option<String>,

        /// Maximum number of entries to return
        #[arg(long, default_value_t = 100)]
        limit: usize,
    },

    /// Search documents with FTS5 Chinese and Pinyin support
    #[command(after_long_help = help::SEARCH_AFTER_HELP)]
    Search {
        /// Search query (Chinese characters, substrings, Pinyin, initials, or English)
        query: String,

        /// Restrict results to document kind (`page` or `stream`)
        #[arg(long, value_parser = ["page", "stream"])]
        kind: Option<String>,

        /// Restrict results to documents with a matching tag (case-insensitive)
        #[arg(long = "tag", short = 't')]
        tag: Option<String>,

        /// Maximum number of results
        #[arg(long, default_value_t = 20)]
        limit: usize,
    },

    /// Display the hierarchical pages/ tree with character counts
    #[command(after_long_help = help::TREE_AFTER_HELP)]
    Tree,

    /// List `@(YYYY-MM-DD [HH:mm] !)` reminders across the workspace
    Reminders {
        /// Include completed reminders inside checked `- [x]` task items
        #[arg(long)]
        all: bool,

        /// Only show reminders that are already due (fire_at <= now)
        #[arg(long)]
        due: bool,
    },

    /// Atomically replace or append a declarative ```view block from stdin
    #[command(after_long_help = help::UPSERT_VIEW_AFTER_HELP)]
    UpsertView {
        /// Target document ID or workspace-relative path
        target: String,

        /// Identifier of the view block to update or append
        #[arg(long = "view-id")]
        view_id: String,
    },

    /// Mark one or more stream entries with agent_processed: true
    #[command(after_long_help = help::MARK_PROCESSED_AFTER_HELP)]
    MarkProcessed {
        /// Document IDs or relative paths
        #[arg(required = true)]
        ids: Vec<String>,
    },

    /// Show workspace document and index statistics
    #[command(after_long_help = help::STATS_AFTER_HELP)]
    Stats,

    /// Synchronize workspace via Log-Structured CAS over Cloudflare R2 / S3
    #[command(after_long_help = help::SYNC_AFTER_HELP)]
    Sync {
        /// Preview sync actions without modifying disk or remote bucket
        #[arg(long)]
        dry_run: bool,

        /// Force snapshot compaction of remote ops after syncing
        #[arg(long)]
        compact: bool,

        /// Pull remote changes without pushing local edits
        #[arg(long, conflicts_with = "push_only")]
        pull_only: bool,

        /// Push local edits without pulling remote ops
        #[arg(long, conflicts_with = "pull_only")]
        push_only: bool,

        #[command(subcommand)]
        action: Option<SyncCommand>,
    },

    /// Open a Markdown file in the Quiet desktop app (shorthand: `quiet <file>`)
    #[command(after_long_help = help::OPEN_AFTER_HELP)]
    Open {
        /// Path to a .md or .markdown file (relative paths resolve against the cwd)
        path: String,
    },
}

#[derive(Debug, Subcommand)]
enum PageCommand {
    /// List structured pages in deterministic sidebar order
    #[command(visible_alias = "ls", after_long_help = help::PAGE_LIST_AFTER_HELP)]
    List {
        /// Filter to direct child pages under a parent page ULID or path
        #[arg(long)]
        parent: Option<String>,

        /// Filter pages matching a tag (case-insensitive)
        #[arg(long = "tag", short = 't')]
        tag: Option<String>,

        /// Maximum number of pages to return
        #[arg(long)]
        limit: Option<usize>,
    },

    /// Create a structured page under `pages/` or nested under a parent page
    #[command(after_long_help = help::PAGE_CREATE_AFTER_HELP)]
    Create {
        /// Page display title
        title: String,

        /// Parent page ULID or workspace-relative path (e.g. pages/Novel.md)
        #[arg(long)]
        parent: Option<String>,

        /// Inline Markdown body (omit to read piped stdin, or default to `# <TITLE>`)
        #[arg(long, conflicts_with = "body_file")]
        body: Option<String>,

        /// Read Markdown body from a local file
        #[arg(long = "body-file", conflicts_with = "body")]
        body_file: Option<PathBuf>,

        /// Optional tag(s), repeatable
        #[arg(long = "tag", short = 't')]
        tags: Vec<String>,

        /// Creation timestamp (RFC 3339, YYYY-MM-DD [HH:MM:SS], or Unix sec/ms)
        #[arg(long = "created-at")]
        created_at: Option<String>,

        /// Last-updated timestamp (defaults to --created-at or now)
        #[arg(long = "updated-at")]
        updated_at: Option<String>,

        /// Extra YAML frontmatter property (`KEY=VALUE`, repeatable; JSON value or string)
        #[arg(long = "prop", value_name = "KEY=VALUE")]
        props: Vec<String>,

        /// Optional filename stem override (without `.md`)
        #[arg(long)]
        slug: Option<String>,
    },

    /// Move and/or reorder a page (with its companion folder) in `pages/`
    #[command(after_long_help = help::PAGE_MOVE_AFTER_HELP)]
    Move {
        /// Page ULID or workspace-relative path
        target: String,

        /// Destination parent page ULID or path
        #[arg(long, conflicts_with = "root")]
        parent: Option<String>,

        /// Move page to the top-level `pages/` root
        #[arg(long, conflicts_with = "parent")]
        root: bool,

        /// 0-based position among destination siblings (defaults to end)
        #[arg(long, default_value_t = usize::MAX)]
        index: usize,
    },

    /// Promote a stream entry into `pages/` while preserving its immutable ULID
    #[command(after_long_help = help::PAGE_PROMOTE_AFTER_HELP)]
    Promote {
        /// Thread entry ULID or relative path (e.g. thread/2026-11/01J....md)
        target: String,

        /// Explicit title for the promoted page
        #[arg(long)]
        title: Option<String>,

        /// Optional parent page ULID or relative path
        #[arg(long)]
        parent: Option<String>,
    },
}

#[derive(Debug, Subcommand)]
enum SyncCommand {
    /// Configure Cloudflare R2 or S3-compatible sync for this workspace
    Init {
        /// Provider hint (`r2`, `s3`, `oss`, `minio`, `custom`)
        #[arg(long, default_value = "r2")]
        provider: String,

        /// Full HTTPS endpoint URL (e.g. https://<account_id>.r2.cloudflarestorage.com)
        #[arg(long)]
        endpoint: String,

        /// S3 region (`auto` for Cloudflare R2)
        #[arg(long, default_value = "auto")]
        region: String,

        /// Bucket name
        #[arg(long)]
        bucket: String,

        /// Optional key prefix inside the bucket
        #[arg(long, default_value = "")]
        prefix: String,

        /// Use virtual-hosted style URLs instead of path-style
        #[arg(long)]
        virtual_host_style: bool,

        /// Access Key ID (or set QUIET_SYNC_ACCESS_KEY_ID)
        #[arg(long, env = "QUIET_SYNC_ACCESS_KEY_ID")]
        access_key: String,

        /// Secret Access Key (or set QUIET_SYNC_SECRET_ACCESS_KEY)
        #[arg(long, env = "QUIET_SYNC_SECRET_ACCESS_KEY")]
        secret_key: String,

        /// Generate a fresh 32-byte XChaCha20-Poly1305 E2EE key
        #[arg(long, conflicts_with = "encryption_key")]
        encrypt: bool,

        /// Supply an existing 32-byte base64url E2EE key (or set QUIET_SYNC_ENCRYPTION_KEY)
        #[arg(long, env = "QUIET_SYNC_ENCRYPTION_KEY")]
        encryption_key: Option<String>,

        /// Media download policy: `eager` (desktop/CLI) or `on_demand` (mobile)
        #[arg(long, default_value = "eager")]
        media_policy: String,

        /// Human-readable device name used in conflict copies
        #[arg(long)]
        device_name: Option<String>,

        /// Skip live bucket connectivity test
        #[arg(long)]
        no_test: bool,
    },

    /// Inspect sync configuration, pending local changes, and recent conflicts
    Status,

    /// Export a `quiet-sync://v1/...` pairing URI for mobile or secondary devices
    ExportUri,

    /// Import a `quiet-sync://v1/...` pairing URI and save it for this workspace
    ImportUri {
        /// Pairing URI (`quiet-sync://v1/...`)
        uri: String,

        /// Human-readable device name
        #[arg(long)]
        device_name: Option<String>,

        /// Media download policy: `eager` or `on_demand`
        #[arg(long, default_value = "eager")]
        media_policy: String,
    },

    /// Remove saved sync configuration from this device (never deletes remote or local notes)
    Reset,
}

#[derive(Debug, Subcommand)]
enum AssetCommand {
    /// Copy local image/attachment file(s) into `assets/<blake3[..2]>/<blake3>.<ext>`
    #[command(after_long_help = help::ASSET_ADD_AFTER_HELP)]
    Add {
        /// Local file path(s) to ingest
        #[arg(required = true)]
        files: Vec<PathBuf>,
    },
}

/// Bundle identifier of the desktop app (`apps/desktop/src-tauri/tauri.conf.json`).
const APP_BUNDLE_ID: &str = "app.quiet.desktop";
const APP_NAME: &str = "Quiet";

/// Rewrites `quiet <file>` into `quiet open <file>`.
///
/// Applies only when there is exactly one positional argument, it is not a
/// subcommand name, no other flags are present (apart from `-w/--workspace`),
/// and `is_file` says it names an existing file. Everything else is passed to
/// clap untouched so existing subcommands, `--help`, and errors keep working.
fn rewrite_open_shorthand(
    args: Vec<OsString>,
    subcommands: &[String],
    is_file: impl Fn(&Path) -> bool,
) -> Vec<OsString> {
    let mut positional: Option<usize> = None;
    let mut i = 1;
    while i < args.len() {
        let arg = args[i].to_string_lossy();
        if arg == "-w" || arg == "--workspace" {
            i += 2;
            continue;
        }
        if arg.starts_with("--workspace=") || (arg.starts_with("-w") && !arg.starts_with("--")) {
            i += 1;
            continue;
        }
        if arg == "--" || (arg.starts_with('-') && arg != "-") {
            return args;
        }
        if positional.is_some() {
            return args;
        }
        positional = Some(i);
        i += 1;
    }

    let Some(idx) = positional else {
        return args;
    };
    let candidate = args[idx].to_string_lossy();
    if subcommands.iter().any(|name| *name == candidate) || !is_file(Path::new(&args[idx])) {
        return args;
    }
    let mut out = args;
    out.insert(idx, OsString::from("open"));
    out
}

fn subcommand_names() -> Vec<String> {
    let cmd = Cli::command();
    let mut names = vec!["help".to_string()];
    for sub in cmd.get_subcommands() {
        names.push(sub.get_name().to_string());
        names.extend(sub.get_all_aliases().map(str::to_string));
    }
    names
}

/// `open` invocations to try in order (launch by name, then by bundle id).
/// `QUIET_APP` (path to a `.app` bundle) overrides both, e.g. for dev builds.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn launch_commands(file: &Path, app_override: Option<&str>) -> Vec<Vec<OsString>> {
    let file = file.as_os_str().to_os_string();
    if let Some(app) = app_override.filter(|a| !a.trim().is_empty()) {
        return vec![vec!["-a".into(), app.into(), file]];
    }
    vec![
        vec!["-a".into(), APP_NAME.into(), file.clone()],
        vec!["-b".into(), APP_BUNDLE_ID.into(), file],
    ]
}

fn open_in_app(input: &str) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let cwd = std::env::current_dir()?;
    let path = validate_markdown_file(input, &cwd)?;
    launch_app(&path)?;
    Ok(path)
}

#[cfg(target_os = "macos")]
fn launch_app(path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    use std::process::{Command, Stdio};
    let app_override = std::env::var("QUIET_APP").ok();
    let mut last_err = String::new();
    for args in launch_commands(path, app_override.as_deref()) {
        let output = Command::new("open")
            .args(&args)
            .stdin(Stdio::null())
            .output()?;
        if output.status.success() {
            return Ok(());
        }
        last_err = String::from_utf8_lossy(&output.stderr).trim().to_string();
    }
    let hint = match app_override {
        Some(app) => format!("could not launch QUIET_APP={app}"),
        None => format!(
            "the Quiet desktop app does not seem to be installed (no app named \"{APP_NAME}\" \
             or with bundle id {APP_BUNDLE_ID}); install it with `pnpm install:mac` or set \
             QUIET_APP=/path/to/Quiet.app"
        ),
    };
    if last_err.is_empty() {
        Err(hint.into())
    } else {
        Err(format!("{hint}\n  open: {last_err}").into())
    }
}

#[cfg(target_os = "windows")]
fn launch_app(path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    use std::process::{Command, Stdio};

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(app) = std::env::var("QUIET_APP") {
        let trimmed = app.trim();
        if !trimmed.is_empty() {
            candidates.push(PathBuf::from(trimmed));
        }
    } else {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join("Quiet.exe"));
                candidates.push(dir.join("quiet-desktop.exe"));
            }
        }
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(
                PathBuf::from(&local_app_data)
                    .join("Quiet")
                    .join("Quiet.exe"),
            );
            candidates.push(
                PathBuf::from(&local_app_data)
                    .join("Programs")
                    .join("Quiet")
                    .join("Quiet.exe"),
            );
        }
        if let Some(program_files) = std::env::var_os("ProgramFiles") {
            candidates.push(PathBuf::from(program_files).join("Quiet").join("Quiet.exe"));
        }
    }

    for candidate in &candidates {
        if candidate.is_file() {
            Command::new(candidate)
                .arg(path)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()?;
            return Ok(());
        }
    }

    // Fallback: try `Quiet.exe` on PATH.
    if Command::new("Quiet.exe")
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .is_ok()
    {
        return Ok(());
    }

    Err(
        "could not locate Quiet.exe; install Quiet for Windows or set QUIET_APP=C:\\path\\to\\Quiet.exe"
            .into(),
    )
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn launch_app(_path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    Err("`quiet open` currently supports macOS and Windows".into())
}

#[derive(Serialize)]
struct DocOutput {
    id: String,
    rel_path: String,
    kind: quiet_core::DocumentKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    parent_id: Option<String>,
    #[serde(skip_serializing_if = "String::is_empty")]
    title: String,
    created_at: String,
    updated_at: String,
    tags: Vec<String>,
    agent_processed: bool,
    char_count: usize,
}

impl From<DocumentRecord> for DocOutput {
    fn from(rec: DocumentRecord) -> Self {
        Self {
            id: rec.id,
            rel_path: rec.rel_path,
            kind: rec.kind,
            parent_id: rec.parent_id,
            title: rec.title,
            created_at: ms_to_rfc3339(rec.created_ms),
            updated_at: ms_to_rfc3339(rec.updated_ms),
            tags: rec.tags,
            agent_processed: rec.agent_processed,
            char_count: rec.char_count,
        }
    }
}

#[derive(Serialize)]
struct AssetAddOutput {
    source: String,
    hash: String,
    rel_path: String,
    markdown: String,
    byte_size: u64,
    deduplicated: bool,
}

#[derive(Serialize)]
struct SearchJsonItem {
    id: String,
    rel_path: String,
    kind: quiet_core::DocumentKind,
    title: String,
    snippet: String,
    tags: Vec<String>,
    created_at: String,
    updated_at: String,
    score: f64,
}

fn main() -> ExitCode {
    let args = rewrite_open_shorthand(std::env::args_os().collect(), &subcommand_names(), |p| {
        p.is_file()
    });
    let cli = Cli::parse_from(args);
    match run(cli) {
        Ok(code) => code,
        Err(err) => {
            eprintln!("error: {err}");
            ExitCode::FAILURE
        }
    }
}

fn open_workspace_ready(ws_root: &Path) -> Result<Workspace, Box<dyn std::error::Error>> {
    let ws = Workspace::open(ws_root)?;
    if ws.index_is_empty()? {
        let _ = ws.reindex_all()?;
    }
    Ok(ws)
}

fn run(cli: Cli) -> Result<ExitCode, Box<dyn std::error::Error>> {
    let json = cli.json;

    // Opening never touches the workspace: the app decides where the file belongs.
    if let Commands::Open { path } = &cli.command {
        let opened = open_in_app(path)?;
        if json {
            println!(
                "{}",
                serde_json::to_string_pretty(&serde_json::json!({
                    "opened": opened.to_string_lossy()
                }))?
            );
        } else {
            println!("Opened {} in Quiet", opened.display());
        }
        return Ok(ExitCode::SUCCESS);
    }

    // Listing workspaces is strictly read-only and never creates workspace directories.
    if matches!(cli.command, Commands::Workspaces) {
        let items = list_known_workspaces(cli.workspace.as_deref());
        if json {
            println!("{}", serde_json::to_string_pretty(&items)?);
        } else if items.is_empty() {
            println!("No workspaces found.");
        } else {
            for item in items {
                let marker = if item.is_active { "*" } else { " " };
                let default_badge = if item.is_default { " (default)" } else { "" };
                let status = if !item.exists {
                    "[not initialized]".to_string()
                } else if let (Some(pages), Some(stream)) = (item.page_count, item.stream_count) {
                    format!("[{pages} pages, {stream} stream]")
                } else {
                    "[not indexed]".to_string()
                };
                println!("{marker} {}{default_badge}  {status}", item.path);
            }
        }
        return Ok(ExitCode::SUCCESS);
    }

    let ws_root = resolve_workspace_dir(cli.workspace.as_deref());

    match cli.command {
        Commands::Workspaces => unreachable!("handled above"),
        Commands::Init => {
            let ws = Workspace::init(&ws_root)?;
            let stats = ws.stats()?;
            println!("{}", serde_json::to_string_pretty(&stats)?);
        }
        Commands::Reindex => {
            let ws = Workspace::open(&ws_root)?;
            let count = ws.reindex_all()?;
            println!(
                "{}",
                serde_json::to_string_pretty(&serde_json::json!({
                    "workspace": ws.root().to_string_lossy(),
                    "indexed_documents": count
                }))?
            );
        }
        Commands::Add {
            content,
            tags,
            title,
            created_at,
            updated_at,
            processed,
            props,
        } => {
            let body = match content {
                Some(text) => text,
                None => {
                    if io::stdin().is_terminal() {
                        return Err("provide note content as an argument or via stdin".into());
                    }
                    let mut buf = String::new();
                    io::stdin().read_to_string(&mut buf)?;
                    buf
                }
            };

            let created_ms = parse_optional_timestamp("--created-at", created_at.as_deref())?;
            let updated_ms = parse_optional_timestamp("--updated-at", updated_at.as_deref())?;
            let extra = parse_props(&props)?;

            let ws = Workspace::open(&ws_root)?;
            let rec = ws.add_stream_entry_with_options(
                &body,
                &AddStreamOptions {
                    title,
                    tags,
                    created_ms,
                    updated_ms,
                    agent_processed: processed,
                    extra,
                },
            )?;
            println!("{}", serde_json::to_string_pretty(&DocOutput::from(rec))?);
        }
        Commands::Read { target, raw, body } => {
            if json && (raw || body) {
                return Err("cannot combine --json with --raw or --body".into());
            }
            let ws = open_workspace_ready(&ws_root)?;
            let detail = ws.read_document(&target)?;
            if raw {
                print!("{}", detail.raw_markdown);
            } else if body {
                print!("{}", detail.body_markdown);
            } else if json {
                println!("{}", serde_json::to_string_pretty(&detail)?);
            } else {
                let r = &detail.record;
                println!("ID:         {}", r.id);
                println!("Path:       {}", r.rel_path);
                println!("Kind:       {}", r.kind.as_str());
                if !r.title.is_empty() {
                    println!("Title:      {}", r.title);
                }
                println!("Created:    {}", ms_to_rfc3339(r.created_ms));
                println!("Updated:    {}", ms_to_rfc3339(r.updated_ms));
                if !r.tags.is_empty() {
                    println!("Tags:       {}", r.tags.join(", "));
                }
                println!("Chars:      {}", r.char_count);
                if !detail.children.is_empty() {
                    println!("Children:   {}", detail.children.len());
                }
                if !detail.backlinks.is_empty() {
                    println!("Backlinks:  {}", detail.backlinks.len());
                }
                println!("\n{}", detail.body_markdown.trim_end());
            }
        }
        Commands::Append {
            target,
            content,
            body_file,
            separator,
            updated_at,
            props,
        } => {
            let resolved_content = resolve_optional_body(content, body_file)?.ok_or(
                "provide content to append as an argument, --body-file, or via stdin",
            )?;
            let updated_ms = parse_optional_timestamp("--updated-at", updated_at.as_deref())?;
            let extra = parse_props(&props)?;

            let ws = open_workspace_ready(&ws_root)?;
            let rec = ws.append_document(
                &target,
                &AppendDocumentOptions {
                    content: resolved_content,
                    separator,
                    title: None,
                    tags: None,
                    created_ms: None,
                    updated_ms,
                    extra,
                },
            )?;
            println!("{}", serde_json::to_string_pretty(&DocOutput::from(rec))?);
        }
        Commands::Write {
            target,
            body,
            body_file,
            append,
            separator,
            title,
            tags,
            clear_tags,
            created_at,
            updated_at,
            props,
        } => {
            let resolved_body = resolve_optional_body(body, body_file)?;
            let created_ms = parse_optional_timestamp("--created-at", created_at.as_deref())?;
            let updated_ms = parse_optional_timestamp("--updated-at", updated_at.as_deref())?;
            let extra = parse_props(&props)?;
            let next_tags = if clear_tags {
                Some(Vec::new())
            } else if !tags.is_empty() {
                Some(tags)
            } else {
                None
            };

            let ws = open_workspace_ready(&ws_root)?;
            let rec = if append {
                let content = resolved_body.ok_or(
                    "nothing to append; pass --body, --body-file, or pipe content via stdin",
                )?;
                ws.append_document(
                    &target,
                    &AppendDocumentOptions {
                        content,
                        separator,
                        title,
                        tags: next_tags,
                        created_ms,
                        updated_ms,
                        extra,
                    },
                )?
            } else {
                if resolved_body.is_none()
                    && title.is_none()
                    && next_tags.is_none()
                    && created_ms.is_none()
                    && updated_ms.is_none()
                    && extra.is_empty()
                {
                    return Err(
                        "nothing to update; pass --body/--body-file/stdin or metadata flags (--title, --tag, --prop, --created-at, --updated-at)".into(),
                    );
                }

                ws.update_document(
                    &target,
                    &UpdateDocumentOptions {
                        body: resolved_body,
                        title,
                        tags: next_tags,
                        created_ms,
                        updated_ms,
                        extra,
                    },
                )?
            };
            println!("{}", serde_json::to_string_pretty(&DocOutput::from(rec))?);
        }
        Commands::Page { action } => match action {
            PageCommand::List { parent, tag, limit } => {
                let ws = open_workspace_ready(&ws_root)?;
                let pages = ws.list_pages(parent.as_deref(), tag.as_deref(), limit)?;
                if json {
                    let mapped: Vec<DocOutput> = pages.into_iter().map(DocOutput::from).collect();
                    println!("{}", serde_json::to_string_pretty(&mapped)?);
                } else if pages.is_empty() {
                    println!("No matching pages.");
                } else {
                    for page in pages {
                        let tags_suffix = if page.tags.is_empty() {
                            String::new()
                        } else {
                            format!("  [{}]", page.tags.join(", "))
                        };
                        println!("{}  {}  {}{tags_suffix}", page.id, page.rel_path, page.title);
                    }
                }
            }
            PageCommand::Create {
                title,
                parent,
                body,
                body_file,
                tags,
                created_at,
                updated_at,
                props,
                slug,
            } => {
                let resolved_body = resolve_optional_body(body, body_file)?;
                let created_ms = parse_optional_timestamp("--created-at", created_at.as_deref())?;
                let updated_ms = parse_optional_timestamp("--updated-at", updated_at.as_deref())?;
                let extra = parse_props(&props)?;

                let ws = open_workspace_ready(&ws_root)?;
                let rec = ws.create_page_with_options(&CreatePageOptions {
                    title,
                    parent,
                    body: resolved_body,
                    tags,
                    created_ms,
                    updated_ms,
                    extra,
                    slug,
                })?;
                println!("{}", serde_json::to_string_pretty(&DocOutput::from(rec))?);
            }
            PageCommand::Move {
                target,
                parent,
                root,
                index,
            } => {
                let ws = open_workspace_ready(&ws_root)?;
                let new_parent = if root { None } else { parent.as_deref() };
                let tree = ws.move_page(&target, new_parent, index)?;
                println!("{}", serde_json::to_string_pretty(&tree)?);
            }
            PageCommand::Promote {
                target,
                title,
                parent,
            } => {
                let ws = open_workspace_ready(&ws_root)?;
                let rec =
                    ws.promote_stream_to_page(&target, title.as_deref(), parent.as_deref())?;
                println!("{}", serde_json::to_string_pretty(&DocOutput::from(rec))?);
            }
        },
        Commands::Asset { action } => match action {
            AssetCommand::Add { files } => {
                let ws = Workspace::open(&ws_root)?;
                let mut results = Vec::with_capacity(files.len());
                for file in &files {
                    if !file.is_file() {
                        return Err(format!("asset file not found: {}", file.display()).into());
                    }
                    let bytes = fs::read(file)?;
                    let ext = file.extension().and_then(|s| s.to_str()).unwrap_or("bin");
                    let uploaded = ws.save_binary_asset(&bytes, ext)?;
                    let alt = file.file_name().and_then(|s| s.to_str()).unwrap_or("image");
                    let markdown = format!("![{alt}]({})", uploaded.rel_path);
                    results.push(AssetAddOutput {
                        source: file.to_string_lossy().into_owned(),
                        hash: uploaded.hash,
                        rel_path: uploaded.rel_path,
                        markdown,
                        byte_size: uploaded.byte_size,
                        deduplicated: uploaded.deduplicated,
                    });
                }

                if json {
                    if results.len() == 1 {
                        println!("{}", serde_json::to_string_pretty(&results[0])?);
                    } else {
                        println!("{}", serde_json::to_string_pretty(&results)?);
                    }
                } else {
                    for item in &results {
                        let status = if item.deduplicated {
                            "reused"
                        } else {
                            "stored"
                        };
                        println!(
                            "{} -> {} ({} bytes, {status})",
                            item.source, item.rel_path, item.byte_size
                        );
                    }
                }
            }
        },
        Commands::Check { strict } => {
            let ws = Workspace::open(&ws_root)?;
            let report = ws.check()?;
            if json {
                println!("{}", serde_json::to_string_pretty(&report)?);
            } else {
                print_check_report(&report);
            }
            if strict && !report.ok {
                return Ok(ExitCode::FAILURE);
            }
        }
        Commands::ListUnprocessed { since, limit } => {
            let ws = open_workspace_ready(&ws_root)?;
            let since_ms = match since.as_deref() {
                Some(spec) => Some(parse_since_ms(spec)?),
                None => None,
            };
            let items = ws.list_unprocessed(since_ms, limit)?;
            if json {
                println!("{}", serde_json::to_string_pretty(&items)?);
            } else if items.is_empty() {
                println!("No unprocessed stream entries.");
            } else {
                for item in items {
                    let preview = item.body.lines().next().unwrap_or("");
                    println!("{}  {}  {}", item.id, item.created_at, preview);
                }
            }
        }
        Commands::Search {
            query,
            kind,
            tag,
            limit,
        } => {
            let ws = open_workspace_ready(&ws_root)?;
            let kind_filter = match kind.as_deref() {
                Some("page") => Some(DocumentKind::Page),
                Some("stream") => Some(DocumentKind::Stream),
                _ => None,
            };
            let tag_filter = tag
                .as_deref()
                .map(|t| t.trim().trim_start_matches('#').to_lowercase())
                .filter(|t| !t.is_empty());
            let fetch_limit = if kind_filter.is_some() || tag_filter.is_some() {
                (limit.saturating_mul(4)).clamp(50, 200)
            } else {
                limit
            };
            let mut hits = ws.search(&query, fetch_limit)?;
            if let Some(want_kind) = kind_filter {
                hits.retain(|h| h.kind == want_kind);
            }
            if let Some(ref want_tag) = tag_filter {
                hits.retain(|h| {
                    h.tags
                        .iter()
                        .any(|t| t.trim().trim_start_matches('#').eq_ignore_ascii_case(want_tag))
                });
            }
            hits.truncate(limit);
            if json {
                let mapped: Vec<SearchJsonItem> = hits
                    .into_iter()
                    .map(|h| SearchJsonItem {
                        id: h.id,
                        rel_path: h.rel_path,
                        kind: h.kind,
                        title: h.title,
                        snippet: h.snippet,
                        tags: h.tags,
                        created_at: ms_to_rfc3339(h.created_ms),
                        updated_at: ms_to_rfc3339(h.updated_ms),
                        score: h.score,
                    })
                    .collect();
                println!("{}", serde_json::to_string_pretty(&mapped)?);
            } else if hits.is_empty() {
                println!("No matching documents.");
            } else {
                for hit in hits {
                    let label = if hit.title.is_empty() {
                        &hit.rel_path
                    } else {
                        &hit.title
                    };
                    println!("[{}] {} ({})", hit.kind.as_str(), label, hit.rel_path);
                    if !hit.snippet.is_empty() {
                        println!("  {}", hit.snippet);
                    }
                }
            }
        }
        Commands::Tree => {
            let ws = open_workspace_ready(&ws_root)?;
            let tree = ws.page_tree()?;
            if json {
                println!("{}", serde_json::to_string_pretty(&tree)?);
            } else if tree.is_empty() {
                println!("No pages in workspace.");
            } else {
                print_tree(&tree, 0);
            }
        }
        Commands::Reminders { all, due } => {
            let ws = open_workspace_ready(&ws_root)?;
            let now_ms = chrono::Utc::now().timestamp_millis();
            let cutoff = due.then_some(now_ms);
            let items = ws.list_reminders(all, cutoff)?;
            if json {
                println!("{}", serde_json::to_string_pretty(&items)?);
            } else if items.is_empty() {
                println!("No matching reminders.");
            } else {
                for item in items {
                    let local_ts =
                        chrono::TimeZone::timestamp_millis_opt(&chrono::Local, item.fire_at_ms)
                            .single()
                            .map(|dt| dt.format("%Y-%m-%d %H:%M").to_string())
                            .unwrap_or_else(|| item.fire_at_ms.to_string());
                    let state = if item.is_done {
                        "done"
                    } else if item.fire_at_ms <= now_ms {
                        "due"
                    } else {
                        "upcoming"
                    };
                    let title = if item.doc_title.is_empty() {
                        &item.doc_rel_path
                    } else {
                        &item.doc_title
                    };
                    println!(
                        "[{}] {}  {}  ({}:{})",
                        state, local_ts, item.snippet, title, item.line_no
                    );
                }
            }
        }
        Commands::UpsertView { target, view_id } => {
            let mut payload = String::new();
            io::stdin().read_to_string(&mut payload)?;
            if payload.trim().is_empty() {
                return Err("expected YAML or JSON view payload on stdin".into());
            }

            let ws = open_workspace_ready(&ws_root)?;
            let updated = ws.upsert_view(&target, &view_id, &payload)?;
            println!(
                "{}",
                serde_json::to_string_pretty(&serde_json::json!({
                    "id": updated.id,
                    "rel_path": updated.rel_path,
                    "view_id": view_id,
                    "updated_at": ms_to_rfc3339(updated.updated_ms)
                }))?
            );
        }
        Commands::MarkProcessed { ids } => {
            let ws = open_workspace_ready(&ws_root)?;
            let updated = ws.mark_processed(&ids)?;
            let summary: Vec<_> = updated
                .into_iter()
                .map(|r| {
                    serde_json::json!({
                        "id": r.id,
                        "rel_path": r.rel_path,
                        "agent_processed": r.agent_processed
                    })
                })
                .collect();
            println!("{}", serde_json::to_string_pretty(&summary)?);
        }
        Commands::Stats => {
            let ws = open_workspace_ready(&ws_root)?;
            let stats = ws.stats()?;
            if json {
                println!("{}", serde_json::to_string_pretty(&stats)?);
            } else {
                println!("Workspace: {}", stats.workspace_path);
                println!("Stream:    {}", stats.stream_count);
                println!("Pages:     {}", stats.page_count);
                println!("Chars:     {}", stats.total_chars);
                println!("Index DB:  {} bytes", stats.index_bytes);
            }
        }
        Commands::Sync {
            dry_run,
            compact,
            pull_only,
            push_only,
            action,
        } => {
            let ws = Workspace::open(&ws_root)?;
            match action {
                Some(SyncCommand::Init {
                    provider,
                    endpoint,
                    region,
                    bucket,
                    prefix,
                    virtual_host_style,
                    access_key,
                    secret_key,
                    encrypt,
                    encryption_key,
                    media_policy,
                    device_name,
                    no_test,
                }) => {
                    let policy = parse_media_policy(&media_policy)?;
                    let resolved_key = if encrypt {
                        Some(generate_encryption_key())
                    } else {
                        encryption_key.filter(|k| !k.trim().is_empty())
                    };
                    let cfg = S3SyncConfig {
                        provider,
                        endpoint,
                        region,
                        bucket,
                        prefix,
                        force_path_style: !virtual_host_style,
                        access_key_id: access_key,
                        secret_access_key: secret_key,
                        encryption_key: resolved_key,
                        media_policy: policy,
                        media_cache_max_bytes: DEFAULT_MEDIA_CACHE_MAX_BYTES,
                        device_name: device_name.unwrap_or_else(default_device_name),
                        device_id: generate_device_id(),
                        enabled: true,
                        poll_interval_secs: DEFAULT_POLL_INTERVAL_SECS,
                    }
                    .normalized_and_validated()?;

                    if !no_test {
                        ws.test_sync_connection(&cfg)?;
                    }
                    let saved = ws.save_sync_config(&cfg)?;
                    let summary = serde_json::json!({
                        "configured": true,
                        "provider": saved.provider,
                        "endpoint": saved.endpoint,
                        "bucket": saved.bucket,
                        "prefix": saved.prefix,
                        "encrypted": saved.encryption_key.is_some(),
                        "media_policy": saved.media_policy,
                        "device_name": saved.device_name,
                        "device_id": saved.device_id,
                    });
                    if json {
                        println!("{}", serde_json::to_string_pretty(&summary)?);
                    } else {
                        println!(
                            "Configured {} sync ({}/{}) · E2EE: {}",
                            saved.provider.to_uppercase(),
                            saved.endpoint,
                            saved.bucket,
                            if saved.encryption_key.is_some() {
                                "enabled"
                            } else {
                                "off"
                            }
                        );
                        println!(
                            "Run `quiet sync` to synchronize or `quiet sync export-uri` to pair iPhone."
                        );
                    }
                }
                Some(SyncCommand::Status) => {
                    let status = ws.sync_status()?;
                    if json {
                        println!("{}", serde_json::to_string_pretty(&status)?);
                    } else if !status.configured {
                        println!("Sync: not configured");
                        println!("State dir: {}", status.state_dir);
                        println!("Run `quiet sync init --endpoint <R2_ENDPOINT> --bucket <BUCKET> --access-key <ID> --secret-key <KEY> --encrypt` to set up.");
                    } else {
                        println!(
                            "Sync: {} ({} · {}/{})",
                            if status.enabled { "enabled" } else { "paused" },
                            status.provider.as_deref().unwrap_or("s3").to_uppercase(),
                            status.endpoint.as_deref().unwrap_or(""),
                            status.bucket.as_deref().unwrap_or(""),
                        );
                        println!(
                            "Device: {} ({}) · E2EE: {} · Media: {:?}",
                            status.device_name.as_deref().unwrap_or(""),
                            status.device_id.as_deref().unwrap_or(""),
                            if status.encrypted { "on" } else { "off" },
                            status.media_policy,
                        );
                        println!(
                            "Tracked: {} files, {} remote assets ({} cached), {} pending local changes",
                            status.tracked_files,
                            status.remote_assets,
                            status.cached_assets,
                            status.pending_local_changes,
                        );
                        if let Some(ms) = status.last_sync_ms {
                            println!("Last sync: {}", ms_to_rfc3339(ms));
                        }
                        if let Some(err) = &status.last_error {
                            println!("Last error: {err}");
                        }
                        if !status.recent_conflicts.is_empty() {
                            println!("Recent conflicts: {}", status.recent_conflicts.len());
                        }
                    }
                }
                Some(SyncCommand::ExportUri) => {
                    let payload = ws.export_sync_pairing()?;
                    if json {
                        println!("{}", serde_json::to_string_pretty(&payload)?);
                    } else {
                        println!("{}", payload.uri);
                    }
                }
                Some(SyncCommand::ImportUri {
                    uri,
                    device_name,
                    media_policy,
                }) => {
                    let policy = parse_media_policy(&media_policy)?;
                    let saved = ws.import_sync_pairing(&uri, device_name.as_deref(), policy)?;
                    if json {
                        println!(
                            "{}",
                            serde_json::to_string_pretty(&serde_json::json!({
                                "configured": true,
                                "provider": saved.provider,
                                "endpoint": saved.endpoint,
                                "bucket": saved.bucket,
                                "encrypted": saved.encryption_key.is_some(),
                                "device_name": saved.device_name,
                                "device_id": saved.device_id,
                            }))?
                        );
                    } else {
                        println!(
                            "Imported {} sync ({}/{}) for device `{}`.",
                            saved.provider.to_uppercase(),
                            saved.endpoint,
                            saved.bucket,
                            saved.device_name
                        );
                    }
                }
                Some(SyncCommand::Reset) => {
                    ws.clear_sync_config()?;
                    if json {
                        println!("{}", serde_json::json!({ "cleared": true }));
                    } else {
                        println!("Cleared local sync configuration.");
                    }
                }
                None => {
                    let is_tty = io::stderr().is_terminal();
                    let progress_printer = |p: SyncProgress| {
                        let line = format_sync_progress(&p);
                        if is_tty {
                            let _ = write!(io::stderr(), "\r\x1b[2K{line}");
                            let _ = io::stderr().flush();
                        } else if p.total == 0 || p.done == 0 || p.done == p.total {
                            let _ = writeln!(io::stderr(), "{line}");
                        }
                    };
                    let progress_cb: Option<&quiet_core::sync::SyncProgressFn<'_>> =
                        if json { None } else { Some(&progress_printer) };

                    let res = ws.sync_now_with_progress(
                        &SyncOptions {
                            dry_run,
                            compact,
                            pull_only,
                            push_only,
                        },
                        progress_cb,
                    );
                    if !json && is_tty {
                        let _ = write!(io::stderr(), "\r\x1b[2K");
                        let _ = io::stderr().flush();
                    }
                    let report = res?;
                    if json {
                        println!("{}", serde_json::to_string_pretty(&report)?);
                    } else {
                        let prefix = if report.dry_run { "[dry-run] " } else { "" };
                        println!(
                            "{prefix}Synced in {} ms — pulled {} files ({} deletes, {} assets, {} merged), pushed {} files ({} deletes, {} assets){}",
                            report.elapsed_ms,
                            report.pulled_files,
                            report.pulled_deletes,
                            report.pulled_assets,
                            report.auto_merged,
                            report.pushed_files,
                            report.pushed_deletes,
                            report.pushed_assets,
                            if report.compacted { " · compacted snapshot" } else { "" },
                        );
                        for conflict in &report.conflicts {
                            println!(
                                "  conflict: {} -> preserved sibling copy {}",
                                conflict.rel_path, conflict.conflict_copy_path
                            );
                        }
                    }
                }
            }
        }
        Commands::Open { .. } => unreachable!("handled above"),
    }

    Ok(ExitCode::SUCCESS)
}

fn format_sync_progress(p: &SyncProgress) -> String {
    let label = match p.phase.as_str() {
        "listing" => "checking remote ops…",
        "pulling_ops" => "pulling ops",
        "pulling_assets" => "downloading assets",
        "pushing_blobs" => "uploading large docs",
        "pushing_assets" => "uploading assets",
        "committing" => "committing batch",
        "compacting" => "compacting snapshot",
        other => other,
    };
    if p.total == 0 {
        return format!("[sync] {label}");
    }
    if p.bytes_total > 0 {
        format!(
            "[sync] {label} {}/{} ({} / {})",
            p.done,
            p.total,
            format_bytes_human(p.bytes_done),
            format_bytes_human(p.bytes_total),
        )
    } else {
        format!("[sync] {label} {}/{}", p.done, p.total)
    }
}

fn format_bytes_human(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = 1024.0 * 1024.0;
    const GB: f64 = 1024.0 * 1024.0 * 1024.0;
    let b = bytes as f64;
    if b >= GB {
        format!("{:.2} GB", b / GB)
    } else if b >= MB {
        format!("{:.1} MB", b / MB)
    } else if b >= KB {
        format!("{:.1} KB", b / KB)
    } else {
        format!("{bytes} B")
    }
}

fn parse_media_policy(raw: &str) -> Result<MediaSyncPolicy, Box<dyn std::error::Error>> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "eager" => Ok(MediaSyncPolicy::Eager),
        "on_demand" | "on-demand" | "lazy" => Ok(MediaSyncPolicy::OnDemand),
        other => {
            Err(format!("invalid --media-policy `{other}` (use `eager` or `on_demand`)").into())
        }
    }
}

fn resolve_optional_body(
    body: Option<String>,
    body_file: Option<PathBuf>,
) -> Result<Option<String>, Box<dyn std::error::Error>> {
    if let Some(text) = body {
        return Ok(Some(text));
    }
    if let Some(path) = body_file {
        return Ok(Some(fs::read_to_string(&path).map_err(|e| {
            format!("failed to read --body-file {}: {e}", path.display())
        })?));
    }
    if !io::stdin().is_terminal() {
        let mut buf = String::new();
        io::stdin().read_to_string(&mut buf)?;
        if !buf.is_empty() {
            return Ok(Some(buf));
        }
    }
    Ok(None)
}

fn parse_optional_timestamp(
    flag: &str,
    spec: Option<&str>,
) -> Result<Option<i64>, Box<dyn std::error::Error>> {
    let Some(raw) = spec else {
        return Ok(None);
    };
    let parsed = parse_timestamp_ms(raw).ok_or_else(|| {
        format!(
            "invalid {flag} value '{raw}'; expected RFC 3339 (e.g. 2024-11-27T15:42:00Z), \
             'YYYY-MM-DD HH:MM:SS', 'YYYY-MM-DD', or Unix seconds/ms"
        )
    })?;
    Ok(Some(parsed))
}

fn parse_props(
    items: &[String],
) -> Result<serde_json::Map<String, serde_json::Value>, Box<dyn std::error::Error>> {
    let mut map = serde_json::Map::new();
    for item in items {
        let Some((raw_key, raw_val)) = item.split_once('=') else {
            return Err(format!("invalid --prop '{item}'; expected KEY=VALUE").into());
        };
        let key = raw_key.trim();
        if key.is_empty() {
            return Err(format!("invalid --prop '{item}'; key cannot be empty").into());
        }
        if RESERVED_FRONTMATTER_KEYS.contains(&key) {
            return Err(format!(
                "frontmatter key '{key}' is reserved; use its dedicated CLI flag instead"
            )
            .into());
        }
        let val_trimmed = raw_val.trim();
        let value = serde_json::from_str::<serde_json::Value>(val_trimmed)
            .unwrap_or_else(|_| serde_json::Value::String(raw_val.to_string()));
        map.insert(key.to_string(), value);
    }
    Ok(map)
}

fn parse_since_ms(spec: &str) -> Result<i64, String> {
    let trimmed = spec.trim();
    if let Some(ts) = parse_timestamp_ms(trimmed) {
        return Ok(ts);
    }

    if trimmed.len() >= 2 {
        let (num_part, unit) = trimmed.split_at(trimmed.len() - 1);
        if let Ok(amount) = num_part.parse::<i64>() {
            let delta = match unit {
                "d" | "D" => Some(Duration::days(amount)),
                "h" | "H" => Some(Duration::hours(amount)),
                "m" | "M" => Some(Duration::minutes(amount)),
                "w" | "W" => Some(Duration::weeks(amount)),
                _ => None,
            };
            if let Some(d) = delta {
                return Ok((Utc::now() - d).timestamp_millis());
            }
        }
    }

    Err(format!(
        "invalid --since value '{spec}'; expected duration like 7d/24h/30m or RFC 3339 timestamp"
    ))
}

fn print_tree(nodes: &[PageTreeNode], depth: usize) {
    let indent = "  ".repeat(depth);
    for node in nodes {
        println!(
            "{indent}- {} ({} chars, total {}) [{}]",
            node.title, node.char_count, node.total_char_count, node.rel_path
        );
        if !node.children.is_empty() {
            print_tree(&node.children, depth + 1);
        }
    }
}

fn print_check_report(report: &WorkspaceCheckReport) {
    println!("Workspace: {}", report.workspace_path);
    println!(
        "Files:     {} scanned, {} indexed",
        report.scanned_files, report.indexed_files
    );
    if report.ok {
        println!("Status:    OK (no issues found)");
        return;
    }

    println!("Status:    ISSUES FOUND");
    if report.index_out_of_sync {
        println!("\n[Index] SQLite index is out of sync with disk. Run `quiet reindex`.");
    }
    if !report.orphan_dirs.is_empty() {
        println!("\n[Orphan Page Folders] ({}):", report.orphan_dirs.len());
        for item in &report.orphan_dirs {
            println!(
                "  - {}/ ({} nested .md) -> missing companion parent page `{}`",
                item.dir_rel_path, item.descendant_md_count, item.missing_parent_page
            );
        }
    }
    if !report.broken_assets.is_empty() {
        println!("\n[Broken Asset Refs] ({}):", report.broken_assets.len());
        for item in &report.broken_assets {
            println!(
                "  - {} -> `{}` ({})\n      hint: {}",
                item.rel_path, item.target, item.reason, item.hint
            );
        }
    }
    if !report.broken_links.is_empty() {
        println!("\n[Broken Links] ({}):", report.broken_links.len());
        for item in &report.broken_links {
            println!(
                "  - {} -> `{}`\n      hint: {}",
                item.rel_path, item.target, item.hint
            );
        }
    }
    if !report.invalid_frontmatter.is_empty() {
        println!(
            "\n[Invalid Frontmatter] ({}):",
            report.invalid_frontmatter.len()
        );
        for item in &report.invalid_frontmatter {
            println!("  - {}: {}", item.rel_path, item.error);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn os(args: &[&str]) -> Vec<OsString> {
        args.iter().map(OsString::from).collect()
    }

    fn rewrite(args: &[&str], files: &[&str]) -> Vec<String> {
        let files: Vec<PathBuf> = files.iter().map(PathBuf::from).collect();
        rewrite_open_shorthand(os(args), &subcommand_names(), |p| {
            files.iter().any(|f| f == p)
        })
        .into_iter()
        .map(|a| a.to_string_lossy().into_owned())
        .collect()
    }

    #[test]
    fn bare_file_path_becomes_open() {
        assert_eq!(
            rewrite(&["quiet", "notes/a.md"], &["notes/a.md"]),
            vec!["quiet", "open", "notes/a.md"]
        );
        assert_eq!(
            rewrite(&["quiet", "-w", "/ws", "a.md"], &["a.md"]),
            vec!["quiet", "-w", "/ws", "open", "a.md"]
        );
        assert_eq!(
            rewrite(&["quiet", "--workspace=/ws", "a.md"], &["a.md"]),
            vec!["quiet", "--workspace=/ws", "open", "a.md"]
        );
    }

    #[test]
    fn subcommands_and_non_files_are_untouched() {
        // A file literally named like a subcommand still runs the subcommand.
        assert_eq!(
            rewrite(&["quiet", "stats"], &["stats"]),
            vec!["quiet", "stats"]
        );
        assert_eq!(
            rewrite(&["quiet", "check"], &["check"]),
            vec!["quiet", "check"]
        );
        assert_eq!(
            rewrite(&["quiet", "help"], &["help"]),
            vec!["quiet", "help"]
        );
        assert_eq!(
            rewrite(&["quiet", "missing.md"], &[]),
            vec!["quiet", "missing.md"]
        );
        assert_eq!(
            rewrite(&["quiet", "search", "a.md"], &["a.md"]),
            vec!["quiet", "search", "a.md"]
        );
        assert_eq!(
            rewrite(&["quiet", "--help", "a.md"], &["a.md"]),
            vec!["quiet", "--help", "a.md"]
        );
        assert_eq!(rewrite(&["quiet"], &[]), vec!["quiet"]);
    }

    #[test]
    fn parses_open_and_new_subcommands() {
        let cli = Cli::try_parse_from(["quiet", "open", "x.md"]).unwrap();
        assert!(matches!(cli.command, Commands::Open { path } if path == "x.md"));
        let cli = Cli::try_parse_from(["quiet", "search", "rszy", "--kind", "page", "--json"]).unwrap();
        assert!(cli.json);
        assert!(matches!(cli.command, Commands::Search { kind: Some(k), .. } if k == "page"));
        let cli = Cli::try_parse_from(["quiet", "--json", "workspaces"]).unwrap();
        assert!(cli.json);
        assert!(matches!(cli.command, Commands::Workspaces));
        let cli = Cli::try_parse_from(["quiet", "page", "list", "--parent", "pages/Novel.md", "--json"]).unwrap();
        assert!(cli.json);
        assert!(matches!(
            cli.command,
            Commands::Page {
                action: PageCommand::List { .. }
            }
        ));
        let cli = Cli::try_parse_from([
            "quiet",
            "page",
            "create",
            "Ch 1",
            "--parent",
            "pages/Novel.md",
            "--prop",
            "status=draft",
            "--json",
        ])
        .unwrap();
        assert!(cli.json);
        assert!(matches!(
            cli.command,
            Commands::Page {
                action: PageCommand::Create { .. }
            }
        ));
        let cli = Cli::try_parse_from(["quiet", "append", "pages/Log.md", "new line", "--json"]).unwrap();
        assert!(cli.json);
        assert!(matches!(cli.command, Commands::Append { .. }));
        let cli = Cli::try_parse_from(["quiet", "write", "pages/Log.md", "--append", "--body", "more"]).unwrap();
        assert!(matches!(cli.command, Commands::Write { append: true, .. }));
        let cli = Cli::try_parse_from(["quiet", "asset", "add", "a.png", "--json"]).unwrap();
        assert!(cli.json);
        assert!(matches!(
            cli.command,
            Commands::Asset {
                action: AssetCommand::Add { .. }
            }
        ));
        let cli = Cli::try_parse_from(["quiet", "check", "--json", "--strict"]).unwrap();
        assert!(cli.json);
        assert!(matches!(cli.command, Commands::Check { strict: true }));
        let names = subcommand_names();
        for expected in [
            "workspaces",
            "list-unprocessed",
            "read",
            "append",
            "write",
            "page",
            "asset",
            "check",
        ] {
            assert!(names.contains(&expected.to_string()), "missing {expected}");
        }
    }

    #[test]
    fn parse_props_handles_json_strings_and_rejects_reserved() {
        let props = parse_props(&[
            "source=notion".to_string(),
            "rating=5".to_string(),
            "pinned=true".to_string(),
            "removed=null".to_string(),
        ])
        .unwrap();
        assert_eq!(props["source"], serde_json::json!("notion"));
        assert_eq!(props["rating"], serde_json::json!(5));
        assert_eq!(props["pinned"], serde_json::json!(true));
        assert_eq!(props["removed"], serde_json::Value::Null);

        assert!(parse_props(&["no-equals".to_string()]).is_err());
        assert!(parse_props(&["title=bad".to_string()]).is_err());
        assert!(parse_props(&["tags=bad".to_string()]).is_err());
    }

    #[test]
    fn open_rejects_invalid_paths_before_launching() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.txt"), "x").unwrap();
        std::fs::write(dir.path().join("ok.md"), "x").unwrap();
        assert!(validate_markdown_file("a.txt", dir.path()).is_err());
        assert!(validate_markdown_file("nope.md", dir.path()).is_err());
        let resolved = validate_markdown_file("./ok.md", dir.path()).unwrap();
        assert!(resolved.is_absolute());
        assert_eq!(
            resolved,
            quiet_core::fs_atomic::canonicalize_clean(&dir.path().join("ok.md")).unwrap()
        );
    }

    #[test]
    fn launch_falls_back_to_bundle_id_and_honors_override() {
        let file = Path::new("/tmp/x.md");
        let cmds = launch_commands(file, None);
        assert_eq!(
            cmds,
            vec![
                os(&["-a", "Quiet", "/tmp/x.md"]),
                os(&["-b", "app.quiet.desktop", "/tmp/x.md"])
            ]
        );
        let cmds = launch_commands(file, Some("/tmp/Dev/Quiet.app"));
        assert_eq!(cmds, vec![os(&["-a", "/tmp/Dev/Quiet.app", "/tmp/x.md"])]);
    }
}
