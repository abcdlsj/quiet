use std::io::{self, IsTerminal, Read};
use std::path::PathBuf;
use std::process::ExitCode;

use chrono::{Duration, Utc};
use clap::{Parser, Subcommand};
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
    let cli = Cli::parse();
    match run(cli) {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("error: {err}");
            ExitCode::FAILURE
        }
    }
}

fn run(cli: Cli) -> Result<(), Box<dyn std::error::Error>> {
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
