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
