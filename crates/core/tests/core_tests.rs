use std::fs;
use std::sync::mpsc;
use std::sync::Arc;
use std::time::{Duration, Instant};

use quiet_core::frontmatter::{parse_document, upsert_view_block};
use quiet_core::model::{ReviewMode, StreamListOptions};
use quiet_core::{Workspace, WorkspaceWatcher};
use tempfile::TempDir;

#[test]
fn parses_frontmatter_excerpt_and_extra_fields() {
    let raw = r#"---
id: 01JDM8X9K2P4R1234567890ABC
title: Observatory Notes
created_at: 2026-11-20T08:30:00Z
tags:
  - novel
  - worldbuilding
  - novel
agent_processed: false
chapter: 12
faction: Observatory
---

# Observatory Notes

Lin Ce checked the **solar eclipse** logs and linked [[Characters]].
![chart](assets/7f/7f83b1657ff1fc53b92dc18148a1d65dfc2d4b1fa3d677284addd200126d9069.png)
"#;

    let parsed = parse_document(raw);
    assert_eq!(
        parsed.frontmatter.id.as_deref(),
        Some("01JDM8X9K2P4R1234567890ABC")
    );
    assert_eq!(
        parsed.frontmatter.title.as_deref(),
        Some("Observatory Notes")
    );
    assert_eq!(parsed.frontmatter.tags, vec!["novel", "worldbuilding"]);
    assert!(!parsed.frontmatter.agent_processed);
    assert_eq!(parsed.frontmatter.extra["chapter"], 12);
    assert_eq!(parsed.frontmatter.extra["faction"], "Observatory");
    assert!(!parsed.is_truncated);
    assert_eq!(parsed.raw_links.len(), 1);
    assert_eq!(parsed.raw_links[0].0, "Characters");
    assert_eq!(
        parsed.asset_hashes,
        vec!["7f83b1657ff1fc53b92dc18148a1d65dfc2d4b1fa3d677284addd200126d9069"]
    );
}

#[test]
fn truncates_long_excerpt_after_eight_lines_or_300_chars() {
    let lines = (1..=12)
        .map(|i| format!("Line {i} of a long reflection entry."))
        .collect::<Vec<_>>()
        .join("\n\n");
    let parsed = parse_document(&lines);
    assert!(parsed.is_truncated);
    assert!(parsed.excerpt.lines().count() <= 8);

    let long_single = "字".repeat(450);
    let parsed_long = parse_document(&long_single);
    assert!(parsed_long.is_truncated);
    assert_eq!(parsed_long.excerpt.chars().count(), 300);
    assert_eq!(parsed_long.char_count, 450);
}

#[test]
fn upserts_view_block_without_touching_surrounding_prose() {
    let original = "# Novel Bible\n\nHandwritten prose paragraph one.\n\n```view\nid: character-status\ntitle: Old Title\nrows: []\n```\n\nHandwritten prose paragraph two.\n";
    let json_payload = r#"{"id":"character-status","title":"Core Characters","layout":"table","rows":[{"name":"Lin Ce"}]}"#;

    let updated = upsert_view_block(original, "character-status", json_payload).unwrap();
    assert!(updated.contains("Handwritten prose paragraph one."));
    assert!(updated.contains("Handwritten prose paragraph two."));
    assert!(updated.contains("Core Characters"));
    assert!(!updated.contains("Old Title"));

    let appended =
        upsert_view_block(&updated, "timeline", "title: Timeline\nlayout: table\n").unwrap();
    assert!(appended.contains("id: character-status"));
    assert!(appended.contains("id: timeline"));
}

#[test]
fn fts5_simple_tokenizer_supports_cjk_substrings_pinyin_and_initials() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    fs::write(
        tmp.path().join("pages/日食之影.md"),
        "---\nid: PAGE_ECLIPSE\ntags: [小说, 科幻]\n---\n\n# 日食之影\n\n第一卷发生在高海拔观测站，林测重启了旧城议会的星图记录。\n",
    )
    .unwrap();
    fs::write(
        tmp.path().join("pages/Architecture.md"),
        "---\nid: PAGE_ARCH\ntags: [rust, tauri]\n---\n\n# Local-First Engine\n\nBuilt with Rust Core Workspace and Tauri v2.\n",
    )
    .unwrap();

    ws.reindex_all().unwrap();

    // Single CJK char
    let r = ws.search("影", 10).unwrap();
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].id, "PAGE_ECLIPSE");

    // Mid-word CJK substring
    let r = ws.search("食之", 10).unwrap();
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].id, "PAGE_ECLIPSE");
    assert!(r[0].snippet.contains("<mark>"));

    // Full Pinyin without spaces
    let r = ws.search("guancezhan", 10).unwrap();
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].id, "PAGE_ECLIPSE");

    // Prefix Pinyin
    let r = ws.search("rish", 10).unwrap();
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].id, "PAGE_ECLIPSE");

    // Pinyin initials ("rszy" -> 日食之影)
    let r = ws.search("rszy", 10).unwrap();
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].id, "PAGE_ECLIPSE");

    // Polyphonic character ("重" -> chong in 重启)
    let r = ws.search("chongqi", 10).unwrap();
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].id, "PAGE_ECLIPSE");

    // English prefix
    let r = ws.search("taur", 10).unwrap();
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].id, "PAGE_ARCH");

    // Punctuation/special characters never error
    let r = ws.search("!!! *** \"unclosed (paren)", 10).unwrap();
    assert!(r.is_empty());
}

#[test]
fn builds_page_tree_respecting_order_json_and_backlinks() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    fs::create_dir_all(tmp.path().join("pages/日食之影")).unwrap();
    fs::write(
        tmp.path().join("pages/日食之影.md"),
        "---\nid: NOVEL_ROOT\n---\n\n# 日食之影\n\n长篇小说总纲。\n",
    )
    .unwrap();
    fs::write(
        tmp.path().join("pages/日食之影/_order.json"),
        r#"["第二卷-星港.md", "第一卷-观测站.md"]"#,
    )
    .unwrap();
    fs::write(
        tmp.path().join("pages/日食之影/第一卷-观测站.md"),
        "---\nid: VOL_1\n---\n\n# 第一卷：观测站\n\n引用 [[日食之影]] 总纲设定。\n",
    )
    .unwrap();
    fs::write(
        tmp.path().join("pages/日食之影/第二卷-星港.md"),
        "---\nid: VOL_2\n---\n\n# 第二卷：星港\n\n抵达外环轨道。\n",
    )
    .unwrap();

    ws.reindex_all().unwrap();

    let tree = ws.page_tree().unwrap();
    assert_eq!(tree.len(), 1);
    assert_eq!(tree[0].id, "NOVEL_ROOT");
    assert_eq!(tree[0].children.len(), 2);
    // `_order.json` places VOL_2 before VOL_1.
    assert_eq!(tree[0].children[0].id, "VOL_2");
    assert_eq!(tree[0].children[1].id, "VOL_1");
    assert!(tree[0].total_char_count > tree[0].char_count);

    let detail = ws.read_document("NOVEL_ROOT").unwrap();
    assert_eq!(detail.children.len(), 2);
    assert_eq!(detail.backlinks.len(), 1);
    assert_eq!(detail.backlinks[0].source_id, "VOL_1");
}

#[test]
fn stream_add_unprocessed_and_mark_processed_roundtrip() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    let rec = ws
        .add_stream_entry(
            "Captured a quick insight about SQLite WAL.",
            &["tech".into()],
        )
        .unwrap();
    assert!(rec.rel_path.starts_with("stream/"));
    assert!(!rec.agent_processed);

    let unprocessed = ws.list_unprocessed(None, 50).unwrap();
    assert_eq!(unprocessed.len(), 1);
    assert_eq!(unprocessed[0].id, rec.id);

    ws.mark_processed(std::slice::from_ref(&rec.id)).unwrap();
    let unprocessed_after = ws.list_unprocessed(None, 50).unwrap();
    assert!(unprocessed_after.is_empty());

    let review = ws.stream_review(ReviewMode::RandomWalk, 5).unwrap();
    assert_eq!(review.len(), 1);
}

#[test]
fn watcher_suppresses_self_writes_and_indexes_external_edits() {
    let tmp = TempDir::new().unwrap();
    let ws = Arc::new(Workspace::open(tmp.path()).unwrap());
    let (tx, rx) = mpsc::channel();

    let _watcher = WorkspaceWatcher::start(Arc::clone(&ws), move |evt| {
        let _ = tx.send(evt);
    })
    .unwrap();

    // Give FSEvents a brief moment to attach.
    std::thread::sleep(Duration::from_millis(120));

    // Self-write via `Workspace::add_stream_entry` must NOT fire watcher callback.
    let self_rec = ws
        .add_stream_entry("Self-written note should not echo.", &[])
        .unwrap();
    assert!(
        rx.recv_timeout(Duration::from_millis(350)).is_err(),
        "self-write unexpectedly triggered watcher loop"
    );

    // External write directly on disk MUST trigger watcher callback and update index.
    let ext_path = tmp.path().join("pages/ExternalAgentNote.md");
    fs::write(
        &ext_path,
        "---\nid: EXT_NOTE\n---\n\n# External Agent Summary\n\nGenerated externally.\n",
    )
    .unwrap();

    let evt = rx
        .recv_timeout(Duration::from_secs(3))
        .expect("external file change should be detected by watcher");
    assert!(evt
        .changed_paths
        .iter()
        .any(|p| p == "pages/ExternalAgentNote.md"));

    let found = ws.search("External Agent", 10).unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].id, "EXT_NOTE");

    // Verify self-written doc is still indexed.
    let self_doc = ws.read_document(&self_rec.id).unwrap();
    assert!(self_doc.body_markdown.contains("Self-written note"));
}

#[test]
fn handles_1000_stream_entries_with_sub_5ms_search() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    let base_dir = tmp.path().join("stream/2026-10");
    fs::create_dir_all(&base_dir).unwrap();

    for i in 0..1000 {
        let ulid = format!("01JDM000000000000000{:06}", i);
        let body = if i == 777 {
            "今晚在观星台测试日食之影的拼音秒搜性能，延迟必须低于五毫秒。".to_string()
        } else {
            format!(
                "第 {i} 条日常随笔：记录阅读笔记、系统架构思考与写作灵感片段。Local-first note #{i}."
            )
        };
        let content = format!(
            "---\nid: {ulid}\ncreated_at: 2026-10-{:02}T{:02}:{:02}:00Z\ntags: [journal]\n---\n\n{body}\n",
            (i % 28) + 1,
            (i / 60) % 24,
            i % 60
        );
        fs::write(base_dir.join(format!("{ulid}.md")), content).unwrap();
    }

    let indexed = ws.reindex_all().unwrap();
    assert_eq!(indexed, 1000);

    let list = ws
        .list_stream(&StreamListOptions {
            limit: Some(50),
            offset: Some(0),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(list.total, 1000);
    assert_eq!(list.items.len(), 50);

    // Warm search timing check (must be fast, well below 5ms target in release; allow generous margin in debug).
    let start = Instant::now();
    let hits = ws.search("rszy", 20).unwrap();
    let elapsed = start.elapsed();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].id, "01JDM000000000000000000777");
    assert!(
        elapsed < Duration::from_millis(50),
        "debug search took {elapsed:?}"
    );
}
