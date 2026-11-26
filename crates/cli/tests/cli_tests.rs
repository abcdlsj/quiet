use std::fs;
use std::io::Write;
use std::process::{Command, Stdio};

use serde_json::Value;
use tempfile::TempDir;

fn quiet_bin() -> &'static str {
    env!("CARGO_BIN_EXE_quiet")
}

#[test]
fn cli_end_to_end_workflow() {
    let tmp = TempDir::new().unwrap();
    let ws = tmp.path().to_str().unwrap();

    // 1. init
    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "init"])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{:?}",
        String::from_utf8_lossy(&out.stderr)
    );

    // 2. add via argument
    let out = Command::new(quiet_bin())
        .args([
            "--workspace",
            ws,
            "add",
            "日食之影第一卷草稿灵感：观测站信号异常。",
            "--tag",
            "novel",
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

    // 3. list-unprocessed --since 7d --json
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
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!(list[0]["id"], doc_id);

    // 4. search via Pinyin initials --json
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
    assert_eq!(hits.as_array().unwrap().len(), 1);
    assert_eq!(hits[0]["id"], doc_id);

    // 5. mark-processed
    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "mark-processed", &doc_id])
        .output()
        .unwrap();
    assert!(out.status.success());

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "list-unprocessed", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let list_after: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert!(list_after.as_array().unwrap().is_empty());

    // 6. tree + upsert-view on a page
    fs::write(
        tmp.path().join("pages/Characters.md"),
        "---\nid: CHAR_PAGE\n---\n\n# Characters\n\nProse intro.\n",
    )
    .unwrap();

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "reindex"])
        .output()
        .unwrap();
    assert!(out.status.success());

    let out = Command::new(quiet_bin())
        .args(["--workspace", ws, "tree", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let tree: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(tree.as_array().unwrap().len(), 1);
    assert_eq!(tree[0]["id"], "CHAR_PAGE");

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

    let page_text = fs::read_to_string(tmp.path().join("pages/Characters.md")).unwrap();
    assert!(page_text.contains("Prose intro."));
    assert!(page_text.contains("```view"));
    assert!(page_text.contains("id: cast-table"));
}
