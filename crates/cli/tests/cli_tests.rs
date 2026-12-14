use std::fs;
use std::io::Write;
use std::process::{Command, Stdio};

use serde_json::Value;
use tempfile::TempDir;

fn quiet_bin() -> &'static str {
    env!("CARGO_BIN_EXE_quiet")
}

#[test]
fn cli_end_to_end_workflow_and_json_contracts() {
    let tmp = TempDir::new().unwrap();
    let ws = tmp.path().to_str().unwrap();

    // 1. init JSON contract
    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "init"])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{:?}",
        String::from_utf8_lossy(&out.stderr)
    );
    let init_json: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert!(init_json["workspace_path"].is_string());
    assert_eq!(init_json["stream_count"], 0);
    assert_eq!(init_json["page_count"], 0);
    assert!(init_json["index_bytes"].as_u64().unwrap() > 0);

    // 2. add via positional argument
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "add",
            "日食之影第一卷草稿灵感：观测站信号异常。",
            "--tag",
            "novel",
            "--tag",
            "draft",
        ])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{:?}",
        String::from_utf8_lossy(&out.stderr)
    );
    let added: Value = serde_json::from_slice(&out.stdout).unwrap();
    let doc_id = added["id"].as_str().unwrap().to_string();
    assert!(added["rel_path"].as_str().unwrap().starts_with("thread/"));
    assert!(added["created_at"].is_string());
    assert!(added["updated_at"].is_string());
    assert_eq!(added["tags"], serde_json::json!(["novel", "draft"]));
    assert!(added["char_count"].as_u64().unwrap() > 0);

    // 3. add via stdin pipe
    let mut stdin_add = Command::new(quiet_bin())
        .args(["--workspace", ws, "add", "--tag", "stdin-note"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    stdin_add
        .stdin
        .as_mut()
        .unwrap()
        .write_all("Piped stream entry from stdin with Tauri keyword.".as_bytes())
        .unwrap();
    let out = stdin_add.wait_with_output().unwrap();
    assert!(out.status.success());
    let piped_json: Value = serde_json::from_slice(&out.stdout).unwrap();
    let piped_id = piped_json["id"].as_str().unwrap().to_string();
    assert_eq!(piped_json["tags"], serde_json::json!(["stdin-note"]));

    // 4. list-unprocessed --since 7d --json contract
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "list-unprocessed",
            "--since",
            "7d",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(out.status.success());
    let list: Value = serde_json::from_slice(&out.stdout).unwrap();
    let arr = list.as_array().unwrap();
    assert_eq!(arr.len(), 2);
    for item in arr {
        assert!(item["id"].is_string());
        assert!(item["rel_path"].is_string());
        assert!(item["created_at"].is_string());
        assert!(item["updated_at"].is_string());
        assert!(item["tags"].is_array());
        assert!(item["char_count"].is_u64());
        assert!(item["body"].is_string());
    }

    // 5. search via Pinyin initials --json contract
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "search",
            "rszy",
            "--limit",
            "10",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(out.status.success());
    let hits: Value = serde_json::from_slice(&out.stdout).unwrap();
    let hit = &hits.as_array().unwrap()[0];
    assert_eq!(hit["id"], doc_id);
    assert_eq!(hit["kind"], "stream");
    assert!(hit["rel_path"].is_string());
    assert!(hit["snippet"].as_str().unwrap().contains("<mark>"));
    assert!(hit["created_at"].is_string());
    assert!(hit["updated_at"].is_string());
    assert!(hit["score"].is_f64());

    // 6. mark-processed JSON contract
    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "mark-processed", &doc_id, &piped_id])
        .output()
        .unwrap();
    assert!(out.status.success());
    let marked: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(marked.as_array().unwrap().len(), 2);
    assert_eq!(marked[0]["agent_processed"], true);
    assert_eq!(marked[1]["agent_processed"], true);

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "list-unprocessed", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let list_after: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert!(list_after.as_array().unwrap().is_empty());

    // 7. nested pages/ tree --json + reindex + stats --json contracts
    fs::create_dir_all(tmp.path().join("pages/Characters")).unwrap();
    fs::write(
        tmp.path().join("pages/Characters.md"),
        "---\nid: CHAR_PAGE\n---\n\n# Characters\n\nProse intro.\n",
    )
    .unwrap();
    fs::write(
        tmp.path().join("pages/Characters/LinCe.md"),
        "---\nid: CHAR_LINCE\n---\n\n# Lin Ce\n\nObservatory archivist.\n",
    )
    .unwrap();

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "reindex"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let reindex_json: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(reindex_json["indexed_documents"], 4);

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "stats", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let stats_json: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(stats_json["stream_count"], 2);
    assert_eq!(stats_json["page_count"], 2);

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "tree", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let tree: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(tree.as_array().unwrap().len(), 1);
    assert_eq!(tree[0]["id"], "CHAR_PAGE");
    assert_eq!(tree[0]["children"].as_array().unwrap().len(), 1);
    assert_eq!(tree[0]["children"][0]["id"], "CHAR_LINCE");
    assert!(
        tree[0]["total_char_count"].as_u64().unwrap() > tree[0]["char_count"].as_u64().unwrap()
    );

    // 8. upsert-view append & in-place update JSON contract
    let mut child = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "upsert-view",
            "CHAR_PAGE",
            "--view-id",
            "cast-table",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(b"title: Cast\nlayout: table\nrows:\n  - name: Lin Ce\n")
        .unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(out.status.success());
    let upsert_json: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(upsert_json["id"], "CHAR_PAGE");
    assert_eq!(upsert_json["view_id"], "cast-table");
    assert!(upsert_json["updated_at"].is_string());

    let page_text = fs::read_to_string(tmp.path().join("pages/Characters.md")).unwrap();
    assert!(page_text.contains("Prose intro."));
    assert!(page_text.contains("```view"));
    assert!(page_text.contains("id: cast-table"));
}

#[test]
fn cli_rejects_invalid_since_and_mismatched_view_id() {
    let tmp = TempDir::new().unwrap();
    let ws = tmp.path().to_str().unwrap();

    Command::new(quiet_bin())
        .args(["--workspace", ws, "init"])
        .output()
        .unwrap();

    let bad_since = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "list-unprocessed",
            "--since",
            "not-a-duration",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(!bad_since.status.success());

    fs::write(
        tmp.path().join("pages/Doc.md"),
        "---\nid: DOC_1\n---\n\n# Doc\n",
    )
    .unwrap();
    Command::new(quiet_bin())
        .args(["--workspace", ws, "reindex"])
        .output()
        .unwrap();

    let mut bad_view = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "upsert-view",
            "DOC_1",
            "--view-id",
            "want-id",
        ])
        .stdin(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    bad_view
        .stdin
        .as_mut()
        .unwrap()
        .write_all(b"id: wrong-id\ntitle: Mismatch\n")
        .unwrap();
    let out = bad_view.wait_with_output().unwrap();
    assert!(!out.status.success());
}

#[test]
fn cli_open_validates_paths_without_launching_the_app() {
    let tmp = TempDir::new().unwrap();
    fs::write(tmp.path().join("notes.txt"), "x").unwrap();

    // Explicit `open` with a non-Markdown file fails before `open -a` runs.
    let out = Command::new(quiet_bin())
        .current_dir(tmp.path())
        .args(["open", "notes.txt"])
        .output()
        .unwrap();
    assert!(!out.status.success());
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(stderr.contains("not a Markdown file"), "{stderr}");

    // Shorthand on an existing non-Markdown file routes to `open` too.
    let out = Command::new(quiet_bin())
        .current_dir(tmp.path())
        .arg("notes.txt")
        .output()
        .unwrap();
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("not a Markdown file"));

    // A missing path is not rewritten, so clap reports an unknown subcommand.
    let out = Command::new(quiet_bin())
        .current_dir(tmp.path())
        .arg("missing.md")
        .output()
        .unwrap();
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("unrecognized subcommand"));
}

#[test]
fn cli_agent_import_lifecycle_and_workspace_check() {
    let tmp = TempDir::new().unwrap();
    let ws = tmp.path().join("ws");
    let ws_str = ws.to_str().unwrap();

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws_str, "init"])
        .output()
        .unwrap();
    assert!(out.status.success());

    // 1. Historical memo import via `add --created-at --processed --prop`
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws_str,
            "add",
            "Migrated Notion daily reflection.",
            "--created-at",
            "2024-05-01T09:30:00+08:00",
            "--tag",
            "journal",
            "--prop",
            "source=notion",
            "--prop",
            "rating=5",
            "--processed",
        ])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let memo: Value = serde_json::from_slice(&out.stdout).unwrap();
    let memo_id = memo["id"].as_str().unwrap().to_string();
    assert!(
        memo["rel_path"]
            .as_str()
            .unwrap()
            .starts_with("thread/2024-05/"),
        "expected thread/2024-05 bucket, got {}",
        memo["rel_path"]
    );
    assert_eq!(memo["created_at"], "2024-05-01T01:30:00.000Z");
    assert_eq!(memo["agent_processed"], true);
    assert_eq!(memo["tags"], serde_json::json!(["journal"]));

    // Processed imported memo should not show up in list-unprocessed.
    let out = Command::new(quiet_bin())
        .args(["--workspace", ws_str, "list-unprocessed", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let unproc: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert!(unproc.as_array().unwrap().is_empty());

    // 2. Asset ingestion & deduplication (`asset add`)
    let img_path = tmp.path().join("cover.png");
    fs::write(&img_path, b"\x89PNG\r\n\x1a\nfake-image-payload").unwrap();

    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws_str,
            "asset",
            "add",
            img_path.to_str().unwrap(),
            "--json",
        ])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let asset1: Value = serde_json::from_slice(&out.stdout).unwrap();
    let asset_rel = asset1["rel_path"].as_str().unwrap().to_string();
    assert!(asset_rel.starts_with("assets/"));
    assert!(asset_rel.ends_with(".png"));
    assert_eq!(asset1["deduplicated"], false);
    assert_eq!(asset1["markdown"], format!("![cover.png]({asset_rel})"));

    // Second add of identical bytes deduplicates cleanly.
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws_str,
            "asset",
            "add",
            img_path.to_str().unwrap(),
            "--json",
        ])
        .output()
        .unwrap();
    assert!(out.status.success());
    let asset2: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(asset2["rel_path"], asset_rel);
    assert_eq!(asset2["deduplicated"], true);

    // 3. Page creation (parent + nested child via `--parent` path and `--body-file`)
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws_str,
            "page",
            "create",
            "Reading Notes",
            "--slug",
            "Reading-Notes",
            "--body",
            "# Reading Notes\n\nOverview.\n",
        ])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let parent_page: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(parent_page["rel_path"], "pages/Reading-Notes.md");

    let body_file = tmp.path().join("sapiens.md");
    fs::write(
        &body_file,
        format!("# Sapiens\n\n![cover]({asset_rel})\n\nSee [[Reading Notes]].\n"),
    )
    .unwrap();
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws_str,
            "page",
            "create",
            "Sapiens",
            "--parent",
            "pages/Reading-Notes.md",
            "--body-file",
            body_file.to_str().unwrap(),
            "--created-at",
            "2024-03-15",
            "--tag",
            "book",
            "--prop",
            "author=Harari",
        ])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let child_page: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(child_page["rel_path"], "pages/Reading-Notes/Sapiens.md");
    assert_eq!(child_page["parent_id"], parent_page["id"]);
    assert_eq!(child_page["created_at"], "2024-03-15T00:00:00.000Z");

    // 4. `read` and `write` (metadata update + property removal)
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws_str,
            "write",
            "pages/Reading-Notes/Sapiens.md",
            "--prop",
            "status=finished",
            "--prop",
            "author=null",
            "--tag",
            "history",
        ])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );

    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws_str,
            "read",
            "pages/Reading-Notes/Sapiens.md",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(out.status.success());
    let read_detail: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(
        read_detail["record"]["tags"],
        serde_json::json!(["history"])
    );
    let meta: Value =
        serde_json::from_str(read_detail["record"]["meta_json"].as_str().unwrap()).unwrap();
    assert_eq!(meta["status"], "finished");
    assert!(meta.get("author").is_none());

    // 5. `page promote` preserves stream ULID and attaches under parent
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws_str,
            "page",
            "promote",
            &memo_id,
            "--title",
            "Promoted Reflection",
            "--parent",
            "pages/Reading-Notes.md",
        ])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let promoted: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(promoted["id"], memo_id);
    assert_eq!(promoted["parent_id"], parent_page["id"]);

    // 6. `page move` to root
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws_str,
            "page",
            "move",
            promoted["rel_path"].as_str().unwrap(),
            "--root",
            "--index",
            "0",
        ])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );

    // 7. Healthy workspace passes `check --json --strict`
    let out = Command::new(quiet_bin())
        .args(["--workspace", ws_str, "check", "--json", "--strict"])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "expected healthy workspace, got: {}",
        String::from_utf8_lossy(&out.stdout)
    );
    let ok_report: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(ok_report["ok"], true);

    // 8. Introduce typical Notion import mistakes and verify `check` catches every one
    fs::create_dir_all(ws.join("pages/OrphanDB")).unwrap();
    fs::write(
        ws.join("pages/OrphanDB/Row.md"),
        "---\ntitle: [broken\n---\n\n![bad](My%20Page%20abc123/img.png)\n\n![missing](assets/00/0000000000000000000000000000000000000000000000000000000000000000.png)\n\n[Bad Link](Missing%20Page%20abc123.md)\n",
    )
    .unwrap();

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws_str, "check", "--json", "--strict"])
        .output()
        .unwrap();
    assert!(!out.status.success(), "strict check must fail on issues");
    let bad_report: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(bad_report["ok"], false);
    assert_eq!(bad_report["index_out_of_sync"], true);
    assert_eq!(bad_report["orphan_dirs"].as_array().unwrap().len(), 1);
    assert_eq!(
        bad_report["orphan_dirs"][0]["missing_parent_page"],
        "pages/OrphanDB.md"
    );
    assert_eq!(bad_report["broken_assets"].as_array().unwrap().len(), 2);
    assert_eq!(bad_report["broken_links"].as_array().unwrap().len(), 1);
    assert_eq!(
        bad_report["invalid_frontmatter"].as_array().unwrap().len(),
        1
    );
}

#[test]
fn cli_help_documents_contracts_and_examples_for_agents() {
    let out = Command::new(quiet_bin()).arg("--help").output().unwrap();
    assert!(out.status.success());
    let help = String::from_utf8_lossy(&out.stdout);
    assert!(help.contains("WORKSPACE LAYOUT & FORMAT CONTRACT"));
    assert!(help.contains("IMPORTING FROM NOTION EXPORT"));
    assert!(help.contains("quiet asset add"));
    assert!(help.contains("quiet check --json"));

    for sub in [
        &["add", "--help"][..],
        &["page", "create", "--help"][..],
        &["asset", "add", "--help"][..],
        &["upsert-view", "--help"][..],
        &["check", "--help"][..],
        &["sync", "--help"][..],
    ] {
        let out = Command::new(quiet_bin()).args(sub).output().unwrap();
        assert!(out.status.success(), "failed help for {sub:?}");
        let text = String::from_utf8_lossy(&out.stdout);
        assert!(
            text.contains("EXAMPLES:"),
            "missing EXAMPLES in `quiet {}`",
            sub.join(" ")
        );
    }
}

#[test]
fn cli_sync_init_status_pairing_and_reset() {
    let tmp_a = TempDir::new().unwrap();
    let tmp_b = TempDir::new().unwrap();
    let ws_a = tmp_a.path().to_str().unwrap();
    let ws_b = tmp_b.path().to_str().unwrap();

    // Initialize workspace A & configure R2 sync (no-test) with E2EE.
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws_a,
            "sync",
            "--json",
            "init",
            "--provider",
            "r2",
            "--endpoint",
            "https://acct.r2.cloudflarestorage.com",
            "--bucket",
            "quiet-notes",
            "--access-key",
            "AKIA_UNIT_TEST",
            "--secret-key",
            "SECRET_UNIT_TEST",
            "--encrypt",
            "--no-test",
        ])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let init_json: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(init_json["configured"], true);
    assert_eq!(init_json["encrypted"], true);
    // Secret key must never appear in stdout!
    assert!(!String::from_utf8_lossy(&out.stdout).contains("SECRET_UNIT_TEST"));
    // Workspace root must remain clean (no .internal/ directory created).
    assert!(!tmp_a.path().join(".internal").exists());

    // Check status --json
    let out = Command::new(quiet_bin())
        .args(["--workspace", ws_a, "sync", "status", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let status: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(status["configured"], true);
    assert_eq!(status["bucket"], "quiet-notes");
    assert_eq!(status["encrypted"], true);

    // Export pairing URI + SVG QR from A, import into B
    let out = Command::new(quiet_bin())
        .args(["--workspace", ws_a, "sync", "export-uri", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let pairing: Value = serde_json::from_slice(&out.stdout).unwrap();
    let uri = pairing["uri"].as_str().unwrap();
    assert!(uri.starts_with("quiet-sync://v1/"));
    assert!(pairing["qr_svg"].as_str().unwrap().starts_with("<svg "));

    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws_b,
            "sync",
            "import-uri",
            uri,
            "--device-name",
            "iPhone",
            "--media-policy",
            "on_demand",
        ])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws_b, "sync", "status", "--json"])
        .output()
        .unwrap();
    let status_b: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(status_b["configured"], true);
    assert_eq!(status_b["media_policy"], "on_demand");
    assert_eq!(status_b["device_name"], "iPhone");
    assert_ne!(status_b["device_id"], status["device_id"]);

    // Reset B
    let out = Command::new(quiet_bin())
        .args(["--workspace", ws_b, "sync", "reset"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let out = Command::new(quiet_bin())
        .args(["--workspace", ws_b, "sync", "status", "--json"])
        .output()
        .unwrap();
    let status_b_after: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(status_b_after["configured"], false);
}

#[test]
fn cli_workspaces_lists_known_workspaces_without_mutating_disk() {
    let tmp = TempDir::new().unwrap();
    let state_root = tmp.path().join("state-root");
    let ws_a = tmp.path().join("vault-a");
    let ws_b = tmp.path().join("vault-b");
    let ws_missing = tmp.path().join("vault-missing");

    // Initialize two workspaces under isolated QUIET_STATE_DIR.
    let out = Command::new(quiet_bin())
        .env("QUIET_STATE_DIR", &state_root)
        .args(["--workspace", ws_a.to_str().unwrap(), "init"])
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));

    let out = Command::new(quiet_bin())
        .env("QUIET_STATE_DIR", &state_root)
        .args(["--workspace", ws_a.to_str().unwrap(), "add", "First stream note", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));

    let out = Command::new(quiet_bin())
        .env("QUIET_STATE_DIR", &state_root)
        .args([
            "--workspace",
            ws_a.to_str().unwrap(),
            "page",
            "create",
            "Alpha",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));

    let out = Command::new(quiet_bin())
        .env("QUIET_STATE_DIR", &state_root)
        .args(["--workspace", ws_b.to_str().unwrap(), "init"])
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));

    // Listing workspaces targeting a non-existent path must be strictly read-only.
    let out = Command::new(quiet_bin())
        .env("QUIET_STATE_DIR", &state_root)
        .args([
            "--workspace",
            ws_missing.to_str().unwrap(),
            "workspaces",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    assert!(
        !ws_missing.exists(),
        "workspaces command must not create missing workspace dirs"
    );

    let items: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap();
    assert!(items.len() >= 3);
    assert_eq!(items[0]["is_active"], true);
    assert_eq!(items[0]["exists"], false);
    assert_eq!(items[0]["indexed"], false);

    let ws_a_canon = quiet_core::fs_atomic::canonicalize_clean(&ws_a)
        .unwrap()
        .to_string_lossy()
        .into_owned();
    let ws_b_canon = quiet_core::fs_atomic::canonicalize_clean(&ws_b)
        .unwrap()
        .to_string_lossy()
        .into_owned();

    let item_a = items
        .iter()
        .find(|i| i["path"].as_str() == Some(ws_a_canon.as_str()))
        .expect("vault-a should be discovered");
    assert_eq!(item_a["exists"], true);
    assert_eq!(item_a["indexed"], true);
    assert_eq!(item_a["page_count"], 1);
    assert_eq!(item_a["stream_count"], 1);

    let item_b = items
        .iter()
        .find(|i| i["path"].as_str() == Some(ws_b_canon.as_str()))
        .expect("vault-b should be discovered");
    assert_eq!(item_b["exists"], true);
    assert_eq!(item_b["indexed"], true);
    assert_eq!(item_b["page_count"], 0);
    assert_eq!(item_b["stream_count"], 0);

    // Human-readable output
    let out = Command::new(quiet_bin())
        .env("QUIET_STATE_DIR", &state_root)
        .args(["--workspace", ws_a.to_str().unwrap(), "workspaces"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(stdout.contains("[1 pages, 1 stream]"), "{stdout}");
}

#[test]
fn cli_page_list_read_append_write_and_search_filters() {
    let tmp = TempDir::new().unwrap();
    let ws = tmp.path().to_str().unwrap();

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "init", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());

    // Create container page + children + stream note with overlapping keywords/tags.
    let out = Command::new(quiet_bin())
        .args([
            "--json",
            "--workspace",
            ws,
            "page",
            "create",
            "Novel",
            "--body",
            "# Novel\n\nOpening line about Eclipse observatory.",
            "--tag",
            "fiction",
            "--prop",
            "status=draft",
        ])
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    let novel: Value = serde_json::from_slice(&out.stdout).unwrap();
    let novel_id = novel["id"].as_str().unwrap().to_string();

    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "page",
            "create",
            "Chapter 1",
            "--parent",
            "pages/Novel.md",
            "--body",
            "Observatory signal first detected.",
            "--tag",
            "draft",
        ])
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));

    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "page",
            "create",
            "Chapter 2",
            "--parent",
            "pages/Novel.md",
            "--body",
            "Observatory crew responds.",
            "--tag",
            "final",
        ])
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));

    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "add",
            "Observatory quick thought in stream.",
            "--tag",
            "draft",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));

    // 1. page list (all / --parent / --tag / --limit)
    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "page", "list", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let all_pages: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(all_pages.len(), 3);

    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "page",
            "list",
            "--parent",
            &novel_id,
            "--json",
        ])
        .output()
        .unwrap();
    assert!(out.status.success());
    let children: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(children.len(), 2);

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "page", "list", "--tag", "draft", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let draft_pages: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(draft_pages.len(), 1);
    assert_eq!(draft_pages[0]["title"], "Chapter 1");

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "page", "list", "--limit", "1", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let limited_pages: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(limited_pages.len(), 1);

    // 2. append via positional arg, stdin, --body-file + --separator, and `write --append`
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "append",
            &novel_id,
            "Second paragraph appended.",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));

    let mut piped = Command::new(quiet_bin())
        .args(["--workspace", ws, "append", "pages/Novel.md"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    piped
        .stdin
        .as_mut()
        .unwrap()
        .write_all(b"Third paragraph from stdin.")
        .unwrap();
    let out = piped.wait_with_output().unwrap();
    assert!(out.status.success());

    let extra_file = tmp.path().join("addendum.md");
    fs::write(&extra_file, "Fourth paragraph from file.").unwrap();
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "append",
            "pages/Novel.md",
            "--body-file",
            extra_file.to_str().unwrap(),
            "--separator",
            "\n---\n",
        ])
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));

    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "write",
            "pages/Novel.md",
            "--append",
            "--body",
            "Fifth paragraph via write.",
            "--prop",
            "status=revised",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));

    // 3. read --body, --raw, --json, and conflict check
    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "read", &novel_id, "--body"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let body_only = String::from_utf8_lossy(&out.stdout);
    assert!(!body_only.starts_with("---\n"), "body must omit frontmatter");
    assert!(body_only.contains("Opening line about Eclipse observatory."));
    assert!(body_only.contains("Second paragraph appended."));
    assert!(body_only.contains("Third paragraph from stdin."));
    assert!(body_only.contains("\n---\nFourth paragraph from file."));
    assert!(body_only.contains("Fifth paragraph via write."));

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "read", &novel_id, "--raw"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let raw_md = String::from_utf8_lossy(&out.stdout);
    assert!(raw_md.starts_with("---\n"));
    assert!(raw_md.contains("status: revised"));

    let conflict = Command::new(quiet_bin())
        .args(["--workspace", ws, "read", &novel_id, "--json", "--raw"])
        .output()
        .unwrap();
    assert!(!conflict.status.success());

    // 4. search with --kind and --tag filters
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "search",
            "observatory",
            "--kind",
            "page",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(out.status.success());
    let page_hits: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(page_hits.len(), 3);
    assert!(page_hits.iter().all(|h| h["kind"] == "page"));

    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "search",
            "observatory",
            "--kind",
            "stream",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(out.status.success());
    let stream_hits: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(stream_hits.len(), 1);
    assert_eq!(stream_hits[0]["kind"], "stream");

    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "search",
            "observatory",
            "--tag",
            "draft",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(out.status.success());
    let draft_hits: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(draft_hits.len(), 2);

    // 5. Cold-start auto-bootstrap on a fresh workspace with pre-existing .md on disk
    let cold_ws = tmp.path().join("cold-vault");
    let cold_state = tmp.path().join("cold-state");
    fs::create_dir_all(cold_ws.join("pages")).unwrap();
    fs::write(
        cold_ws.join("pages/Cold.md"),
        "---\nid: COLD_PAGE\ntitle: Cold Start\n---\n\n# Cold Start\n\nIndexed automatically.\n",
    )
    .unwrap();
    let out = Command::new(quiet_bin())
        .env("QUIET_STATE_DIR", &cold_state)
        .args([
            "--workspace",
            cold_ws.to_str().unwrap(),
            "read",
            "COLD_PAGE",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    let cold_detail: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(cold_detail["record"]["id"], "COLD_PAGE");
    assert!(cold_detail["body_markdown"]
        .as_str()
        .unwrap()
        .contains("Indexed automatically."));
}

#[test]
fn cli_concurrent_appends_preserve_all_updates_and_pass_check() {
    let tmp = TempDir::new().unwrap();
    let ws = tmp.path().to_str().unwrap();

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "init"])
        .output()
        .unwrap();
    assert!(out.status.success());

    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "page",
            "create",
            "ConcurrentLog",
            "--body",
            "# Concurrent Log",
        ])
        .output()
        .unwrap();
    assert!(out.status.success());

    // Spawn 8 parallel CLI processes appending to the exact same page.
    let children: Vec<_> = (0..8)
        .map(|i| {
            Command::new(quiet_bin())
                .args([
                    "--workspace",
                    ws,
                    "append",
                    "pages/ConcurrentLog.md",
                    "--",
                    &format!("- worker-entry-{i}"),
                ])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .unwrap()
        })
        .collect();

    for (i, child) in children.into_iter().enumerate() {
        let out = child.wait_with_output().unwrap();
        assert!(
            out.status.success(),
            "worker {i} failed: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    let final_raw = fs::read_to_string(tmp.path().join("pages/ConcurrentLog.md")).unwrap();
    assert!(final_raw.starts_with("---\n"));
    for i in 0..8 {
        let marker = format!("- worker-entry-{i}");
        assert!(
            final_raw.contains(&marker),
            "missing {marker} in:\n{final_raw}"
        );
    }

    let check = Command::new(quiet_bin())
        .args(["--workspace", ws, "check", "--strict", "--json"])
        .output()
        .unwrap();
    assert!(
        check.status.success(),
        "check failed: {}",
        String::from_utf8_lossy(&check.stdout)
    );
    let report: Value = serde_json::from_slice(&check.stdout).unwrap();
    assert_eq!(report["ok"], true);
}
