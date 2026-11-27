use std::ffi::OsString;
use std::io::{self, IsTerminal, Read};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use chrono::{Duration, Utc};
use clap::{CommandFactory, Parser, Subcommand};
use quiet_core::external::validate_markdown_file;
use quiet_core::workspace::{ms_to_rfc3339, parse_timestamp_ms};
use quiet_core::{resolve_workspace_dir, PageTreeNode, Workspace};
use serde::Serialize;

#[derive(Debug, Parser)]
#[command(
    name = "quiet",
    version,
    about = "Local-first personal writing and knowledge system CLI"
)]
struct Cli {
    /// Override workspace root directory (defaults to QUIET_WORKSPACE or ~/Documents/Quiet)
    #[arg(long, short = 'w', global = true, env = "QUIET_WORKSPACE")]
    workspace: Option<PathBuf>,

    #[command(subcommand)]
    command: Commands,
}

#[derive(Debug, Subcommand)]
enum Commands {
    /// Initialize workspace directory layout and SQLite derived index
    Init,

    /// Rebuild .internal/index.db from local Markdown files
    Reindex,

    /// Append a new ULID stream entry (accepts argument or piped stdin)
    Add {
        /// Note content; omit to read from stdin
        content: Option<String>,

        /// Optional tag(s), repeatable
        #[arg(long = "tag", short = 't')]
        tags: Vec<String>,
    },

    /// List stream entries where agent_processed != true
    ListUnprocessed {
        /// Filter entries newer than duration (e.g. 7d, 24h, 30m) or RFC 3339 timestamp
        #[arg(long)]
        since: Option<String>,

        /// Maximum number of entries to return
        #[arg(long, default_value_t = 100)]
        limit: usize,

        /// Emit structured JSON output
        #[arg(long)]
        json: bool,
    },

    /// Search documents with FTS5 Chinese and Pinyin support
    Search {
        /// Search query (Chinese characters, substrings, Pinyin, initials, or English)
        query: String,

        /// Maximum number of results
        #[arg(long, default_value_t = 20)]
        limit: usize,

        /// Emit structured JSON output
        #[arg(long)]
        json: bool,
    },

    /// Display the hierarchical pages/ tree with character counts
    Tree {
        /// Emit structured JSON output
        #[arg(long)]
        json: bool,
    },

    /// Atomically replace or append a declarative ```view block from stdin
    UpsertView {
        /// Target document ID or workspace-relative path
        target: String,

        /// Identifier of the view block to update or append
        #[arg(long = "view-id")]
        view_id: String,
    },

    /// Mark one or more stream entries with agent_processed: true
    MarkProcessed {
        /// Document IDs or relative paths
        #[arg(required = true)]
        ids: Vec<String>,
    },

    /// Show workspace document and index statistics
    Stats {
        /// Emit structured JSON output
        #[arg(long)]
        json: bool,
    },

    /// Synchronize workspace via CAS-Sync (scheduled for M3)
    Sync,

    /// Open a Markdown file in the Quiet desktop app (shorthand: `quiet <file>`)
    Open {
        /// Path to a .md or .markdown file (relative paths resolve against the cwd)
        path: String,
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

#[cfg(not(target_os = "macos"))]
fn launch_app(_path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    Err("`quiet open` currently supports macOS only".into())
}

#[derive(Serialize)]
struct AddOutput {
    id: String,
    rel_path: String,
    created_at: String,
    updated_at: String,
    tags: Vec<String>,
    char_count: usize,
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
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("error: {err}");
            ExitCode::FAILURE
        }
    }
}

fn run(cli: Cli) -> Result<(), Box<dyn std::error::Error>> {
    // Opening never touches the workspace: the app decides where the file belongs.
    if let Commands::Open { path } = &cli.command {
        let opened = open_in_app(path)?;
        println!("Opened {} in Quiet", opened.display());
        return Ok(());
    }

    let ws_root = resolve_workspace_dir(cli.workspace.as_deref());

    match cli.command {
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
        Commands::Add { content, tags } => {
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

            let ws = Workspace::open(&ws_root)?;
            let rec = ws.add_stream_entry(&body, &tags)?;
            let out = AddOutput {
                id: rec.id,
                rel_path: rec.rel_path,
                created_at: ms_to_rfc3339(rec.created_ms),
                updated_at: ms_to_rfc3339(rec.updated_ms),
                tags: rec.tags,
                char_count: rec.char_count,
            };
            println!("{}", serde_json::to_string_pretty(&out)?);
        }
        Commands::ListUnprocessed { since, limit, json } => {
            let ws = Workspace::open(&ws_root)?;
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
        Commands::Search { query, limit, json } => {
            let ws = Workspace::open(&ws_root)?;
            let hits = ws.search(&query, limit)?;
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
        Commands::Tree { json } => {
            let ws = Workspace::open(&ws_root)?;
            let tree = ws.page_tree()?;
            if json {
                println!("{}", serde_json::to_string_pretty(&tree)?);
            } else if tree.is_empty() {
                println!("No pages in workspace.");
            } else {
                print_tree(&tree, 0);
            }
        }
        Commands::UpsertView { target, view_id } => {
            let mut payload = String::new();
            io::stdin().read_to_string(&mut payload)?;
            if payload.trim().is_empty() {
                return Err("expected YAML or JSON view payload on stdin".into());
            }

            let ws = Workspace::open(&ws_root)?;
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
            let ws = Workspace::open(&ws_root)?;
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
        Commands::Stats { json } => {
            let ws = Workspace::open(&ws_root)?;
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
        Commands::Sync => {
            eprintln!("quiet sync (CAS-Sync over S3/R2) is scheduled for Milestone M3.");
        }
        Commands::Open { .. } => unreachable!("handled above"),
    }

    Ok(())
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
    fn parses_open_and_existing_subcommands() {
        let cli = Cli::try_parse_from(["quiet", "open", "x.md"]).unwrap();
        assert!(matches!(cli.command, Commands::Open { path } if path == "x.md"));
        let cli = Cli::try_parse_from(["quiet", "search", "rszy", "--json"]).unwrap();
        assert!(matches!(cli.command, Commands::Search { json: true, .. }));
        assert!(subcommand_names().contains(&"list-unprocessed".to_string()));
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
            std::fs::canonicalize(dir.path().join("ok.md")).unwrap()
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
