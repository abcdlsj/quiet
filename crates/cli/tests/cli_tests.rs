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
    assert!(added["rel_path"].as_str().unwrap().starts_with("stream/"));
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
