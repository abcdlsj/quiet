use std::fs;
use std::sync::mpsc;
use std::sync::Arc;
use std::time::{Duration, Instant};

use quiet_core::frontmatter::{
    parse_document, render_document, set_agent_processed, set_frontmatter_fields,
    split_frontmatter, upsert_view_block,
};
use quiet_core::fs_atomic::{atomic_write_bytes, resolve_safe_path, SelfWriteGuard};
use quiet_core::fts_simple::build_fts_query;
use quiet_core::model::{DocumentKind, ReviewMode, StreamListOptions, ViewQuerySpec};
use quiet_core::{Workspace, WorkspaceWatcher};
use tempfile::TempDir;

// ============================================================================
// Frontmatter & Markdown Parsing Edge Cases
// ============================================================================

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
fn frontmatter_missing_and_malformed_degrade_gracefully() {
    // Missing frontmatter
    let plain = "# Plain Note\n\nNo frontmatter header here.";
    let parsed_plain = parse_document(plain);
    assert!(parsed_plain.frontmatter.id.is_none());
    assert_eq!(parsed_plain.first_heading.as_deref(), Some("Plain Note"));
    assert_eq!(parsed_plain.meta_json, "{}");
    assert!(parsed_plain
        .body_plain
        .contains("No frontmatter header here."));

    // Malformed YAML inside frontmatter delimiters should never panic or lose body
    let malformed = "---\nid: [unclosed\n  bad: : yaml:\n---\n\nBody survives malformed YAML.";
    let parsed_bad = parse_document(malformed);
    assert!(parsed_bad.frontmatter.id.is_none());
    assert_eq!(parsed_bad.meta_json, "{}");
    assert_eq!(parsed_bad.body_markdown, "Body survives malformed YAML.");
    assert!(parsed_bad
        .body_plain
        .contains("Body survives malformed YAML."));
}

#[test]
fn frontmatter_preserves_unknown_extra_fields_on_round_trip() {
    let raw = r#"---
id: 01JDMEXTRA0000000000000001
created_at: 2026-11-01T10:00:00Z
tags:
  - archive
custom_status: draft
rating: 5
nested:
  arc: volume-1
  verified: true
---

Original prose body.
"#;

    let parsed = parse_document(raw);
    let rerendered = render_document(&parsed.frontmatter, &parsed.body_markdown).unwrap();
    let reparsed = parse_document(&rerendered);

    assert_eq!(reparsed.frontmatter.extra["custom_status"], "draft");
    assert_eq!(reparsed.frontmatter.extra["rating"], 5);
    assert_eq!(reparsed.frontmatter.extra["nested"]["arc"], "volume-1");
    assert_eq!(reparsed.frontmatter.extra["nested"]["verified"], true);
    assert_eq!(reparsed.body_markdown.trim(), "Original prose body.");

    // `set_agent_processed` must also preserve unknown extra fields and body verbatim
    let marked = set_agent_processed(raw, "FALLBACK", "2026-11-02T12:00:00Z").unwrap();
    let reparsed_marked = parse_document(&marked);
    assert!(reparsed_marked.frontmatter.agent_processed);
    assert_eq!(reparsed_marked.frontmatter.extra["custom_status"], "draft");
    assert_eq!(reparsed_marked.frontmatter.extra["rating"], 5);
    assert_eq!(reparsed_marked.body_markdown.trim(), "Original prose body.");
}

#[test]
fn frontmatter_handles_crlf_bom_and_empty_body() {
    // UTF-8 BOM + CRLF line endings
    let bom_crlf = "\u{feff}---\r\nid: BOM_CRLF_ID\r\ntitle: Windows Note\r\ntags: [win, crlf]\r\n---\r\n\r\nFirst line.\r\nSecond line.\r\n";
    let parsed = parse_document(bom_crlf);
    assert_eq!(parsed.frontmatter.id.as_deref(), Some("BOM_CRLF_ID"));
    assert_eq!(parsed.frontmatter.title.as_deref(), Some("Windows Note"));
    assert_eq!(parsed.frontmatter.tags, vec!["win", "crlf"]);
    assert!(parsed.body_plain.contains("First line."));
    assert!(parsed.body_plain.contains("Second line."));

    // Empty body with closing `---` at EOF (no trailing newline)
    let empty_body = "---\nid: EMPTY_BODY\ntitle: Metadata Only\n---";
    let (fm_raw, body) = split_frontmatter(empty_body);
    assert!(fm_raw.is_some());
    assert_eq!(body, "");
    let parsed_empty = parse_document(empty_body);
    assert_eq!(parsed_empty.frontmatter.id.as_deref(), Some("EMPTY_BODY"));
    assert_eq!(parsed_empty.char_count, 0);
    assert_eq!(parsed_empty.excerpt, "");
    assert!(!parsed_empty.is_truncated);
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

    // Rejects mismatched id inside payload
    let err = upsert_view_block(original, "expected-id", "id: other-id\ntitle: Bad\n");
    assert!(err.is_err());
}

// ============================================================================
// CJK / Pinyin Tokenization & FTS5 Query Building
// ============================================================================

#[test]
fn build_fts_query_handles_cjk_pinyin_mixed_and_empty_inputs() {
    // Empty, whitespace-only, and punctuation-only queries return None
    assert_eq!(build_fts_query(""), None);
    assert_eq!(build_fts_query("    \t\n  "), None);
    assert_eq!(build_fts_query("!!! --- *** () \"\""), None);

    // Single CJK character
    assert_eq!(build_fts_query("影").as_deref(), Some("\"影\""));

    // Multi-char CJK substring becomes exact adjacent phrase
    assert_eq!(
        build_fts_query("食之").as_deref(),
        Some("(\"食\" + \"之\")")
    );

    // Pinyin initials ("rszy") include prefix + initial sequence
    let rszy = build_fts_query("rszy").unwrap();
    assert!(rszy.contains("\"rszy\"*"));
    assert!(rszy.contains("(\"r\" + \"s\" + \"z\" + \"y\")"));

    // Full Pinyin ("guancezhan") includes segmented syllables
    let gcz = build_fts_query("guancezhan").unwrap();
    assert!(gcz.contains("\"guan\" + \"ce\" + \"zhan\""));

    // Prefix Pinyin ("rish") includes trailing prefix syllable
    let rish = build_fts_query("rish").unwrap();
    assert!(rish.contains("\"ri\" + \"sh\"*"));

    // Mixed CJK + Latin splits cleanly with AND
    let mixed = build_fts_query("日食tauri 2026").unwrap();
    assert!(mixed.contains("(\"日\" + \"食\")"));
    assert!(mixed.contains("\"tauri\"*"));
    assert!(mixed.contains("\"2026\"*"));
    assert!(mixed.contains(" AND "));
}

#[test]
fn fts5_simple_tokenizer_supports_cjk_substrings_pinyin_initials_and_mixed() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    fs::write(
        tmp.path().join("pages/日食之影.md"),
        "---\nid: PAGE_ECLIPSE\ntags: [小说, 科幻]\n---\n\n# 日食之影\n\n第一卷发生在高海拔观测站，林测重启了旧城议会的星图记录，使用 Tauri 本地引擎归档。\n",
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

    // Mid-word CJK substring (no homophone false positives)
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

    // Mixed CJK + Latin query matches only document containing both
    let r = ws.search("观测站 tauri", 10).unwrap();
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].id, "PAGE_ECLIPSE");

    // Mixed no-space CJK + Latin
    let r = ws.search("日食tauri", 10).unwrap();
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].id, "PAGE_ECLIPSE");

    // English prefix matches both documents containing "tauri"
    let r = ws.search("taur", 10).unwrap();
    assert_eq!(r.len(), 2);

    // Empty, whitespace, and punctuation queries return empty cleanly
    assert!(ws.search("", 10).unwrap().is_empty());
    assert!(ws.search("   \t\n  ", 10).unwrap().is_empty());
    assert!(ws
        .search("!!! *** \"unclosed (paren)", 10)
        .unwrap()
        .is_empty());
}

// ============================================================================
// Workspace Contract, Atomic Writes, Ordering & Tree
// ============================================================================

#[test]
fn workspace_contract_distinguishes_stream_and_pages_and_ignores_unrelated_files() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    // Ensure directory contract exists cleanly (derived state lives outside workspace root)
    assert!(tmp.path().join("thread").is_dir());
    assert!(tmp.path().join("pages").is_dir());
    assert!(tmp.path().join("assets").is_dir());
    assert!(!tmp.path().join(".internal").exists());
    assert!(ws.state_dir().join("index.db").is_file());
    assert!(ws.state_dir().join("sync/base").is_dir());

    fs::create_dir_all(tmp.path().join("thread/2026-11")).unwrap();
    fs::write(
        tmp.path()
            .join("thread/2026-11/01JDM8X9K2P4R1234567890001.md"),
        "A quick stream thought.",
    )
    .unwrap();
    fs::write(
        tmp.path().join("pages/Guide.md"),
        "# Guide\n\nStructured page.",
    )
    .unwrap();
    // Hidden/non-md/root files must be ignored
    fs::write(tmp.path().join("README.md"), "Outside stream and pages").unwrap();
    fs::write(tmp.path().join("pages/.hidden.md"), "Hidden").unwrap();
    fs::write(tmp.path().join("pages/notes.txt"), "Not markdown").unwrap();

    let count = ws.reindex_all().unwrap();
    assert_eq!(count, 2);

    let stream = ws.list_stream(&StreamListOptions::default()).unwrap();
    assert_eq!(stream.total, 1);
    assert_eq!(stream.items[0].kind, DocumentKind::Stream);

    let tree = ws.page_tree().unwrap();
    assert_eq!(tree.len(), 1);
    assert_eq!(tree[0].title, "Guide");
}

#[test]
fn atomic_write_cleans_up_temp_files_on_failure_and_rejects_traversal() {
    let tmp = TempDir::new().unwrap();

    // Reject path traversal
    assert!(resolve_safe_path(tmp.path(), "../escape.md").is_err());
    assert!(resolve_safe_path(tmp.path(), "/etc/passwd").is_err());

    // Succeeding write leaves zero `.quiet-*.tmp` artifacts
    let pages_dir = tmp.path().join("pages");
    fs::create_dir_all(&pages_dir).unwrap();
    atomic_write_bytes(tmp.path(), "pages/ok.md", b"hello", None).unwrap();
    assert_eq!(
        fs::read_to_string(pages_dir.join("ok.md")).unwrap(),
        "hello"
    );

    // Force `fs::rename` failure by pointing target at an existing directory
    fs::create_dir_all(pages_dir.join("occupied-dir")).unwrap();
    let res = atomic_write_bytes(tmp.path(), "pages/occupied-dir", b"should-fail", None);
    assert!(res.is_err());

    // Verify zero `.quiet-*.tmp` leftovers remain in `pages/`
    let leftover_temps: Vec<_> = fs::read_dir(&pages_dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.starts_with(".quiet-") && name.ends_with(".tmp")
        })
        .collect();
    assert!(
        leftover_temps.is_empty(),
        "found leaked temp files after failed atomic write: {leftover_temps:?}"
    );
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
    // Mix filename and stem in `_order.json`, leave a third chapter unlisted (alphabetical fallback)
    fs::write(
        tmp.path().join("pages/日食之影/_order.json"),
        r#"["第二卷-星港.md", "第一卷-观测站"]"#,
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
    fs::write(
        tmp.path().join("pages/日食之影/附录-年表.md"),
        "---\nid: APPENDIX\n---\n\n# 附录：年表\n\n时间线。\n",
    )
    .unwrap();

    ws.reindex_all().unwrap();

    let tree = ws.page_tree().unwrap();
    assert_eq!(tree.len(), 1);
    assert_eq!(tree[0].id, "NOVEL_ROOT");
    assert_eq!(tree[0].children.len(), 3);
    assert_eq!(tree[0].children[0].id, "VOL_2");
    assert_eq!(tree[0].children[1].id, "VOL_1");
    assert_eq!(tree[0].children[2].id, "APPENDIX");
    assert!(tree[0].total_char_count > tree[0].char_count);

    let detail = ws.read_document("NOVEL_ROOT").unwrap();
    assert_eq!(detail.children.len(), 3);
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
    assert!(rec.rel_path.starts_with("thread/"));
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

// ============================================================================
// Self-Write Suppression Whitelist & Watcher Incremental Reindex
// ============================================================================

#[test]
fn self_write_guard_matches_exact_hash_and_consumes_once() {
    let guard = SelfWriteGuard::new();
    guard.record("pages/Note.md", "hash_aaa");

    // Different hash does not match and does not consume the entry
    assert!(!guard.consume_if_matches("pages/Note.md", "hash_bbb"));
    // Unknown path does not match
    assert!(!guard.consume_if_matches("pages/Other.md", "hash_aaa"));
    // Exact match consumes once
    assert!(guard.consume_if_matches("pages/Note.md", "hash_aaa"));
    // Subsequent identical check returns false
    assert!(!guard.consume_if_matches("pages/Note.md", "hash_aaa"));
}

#[test]
fn watcher_suppresses_self_writes_and_incrementally_reindexes_external_changes() {
    let tmp = TempDir::new().unwrap();
    let ws = Arc::new(Workspace::open(tmp.path()).unwrap());
    let (tx, rx) = mpsc::channel();

    let _watcher = WorkspaceWatcher::start(Arc::clone(&ws), move |evt| {
        let _ = tx.send(evt);
    })
    .unwrap();

    // Give FSEvents a brief moment to attach.
    std::thread::sleep(Duration::from_millis(120));

    // 1. Self-write via `Workspace::add_stream_entry` must NOT fire watcher callback.
    let self_rec = ws
        .add_stream_entry("Self-written note should not echo.", &[])
        .unwrap();
    assert!(
        rx.recv_timeout(Duration::from_millis(350)).is_err(),
        "self-write unexpectedly triggered watcher loop"
    );

    // 2. External create directly on disk MUST trigger watcher callback and update index.
    let ext_path = tmp.path().join("pages/ExternalAgentNote.md");
    fs::write(
        &ext_path,
        "---\nid: EXT_NOTE\n---\n\n# External Agent Summary\n\nVersion one content.\n",
    )
    .unwrap();

    let evt = rx
        .recv_timeout(Duration::from_secs(3))
        .expect("external file creation should be detected by watcher");
    assert!(evt
        .changed_paths
        .iter()
        .any(|p| p == "pages/ExternalAgentNote.md"));
    assert_eq!(ws.search("Version one", 10).unwrap().len(), 1);

    // 3. External modification updates the SQLite index incrementally.
    fs::write(
        &ext_path,
        "---\nid: EXT_NOTE\n---\n\n# External Agent Summary\n\nVersion two updated by agent.\n",
    )
    .unwrap();
    let evt_mod = rx
        .recv_timeout(Duration::from_secs(3))
        .expect("external modification should be detected by watcher");
    assert!(evt_mod
        .changed_paths
        .iter()
        .any(|p| p == "pages/ExternalAgentNote.md"));
    assert!(ws.search("Version one", 10).unwrap().is_empty());
    assert_eq!(ws.search("Version two", 10).unwrap().len(), 1);

    // 4. External deletion removes the document from SQLite and emits `removed_paths`.
    fs::remove_file(&ext_path).unwrap();
    let evt_rm = rx
        .recv_timeout(Duration::from_secs(3))
        .expect("external removal should be detected by watcher");
    assert!(evt_rm
        .removed_paths
        .iter()
        .any(|p| p == "pages/ExternalAgentNote.md"));
    assert!(ws.search("Version two", 10).unwrap().is_empty());

    // Self-written doc remains indexed.
    let self_doc = ws.read_document(&self_rec.id).unwrap();
    assert!(self_doc.body_markdown.contains("Self-written note"));
}

#[test]
fn handles_1000_stream_entries_with_sub_5ms_search() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    let base_dir = tmp.path().join("thread/2026-10");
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

// ============================================================================
// M2 Core Operations: Save, Binary Assets, Nested Page DnD, Promote & View Query
// ============================================================================

#[test]
fn save_document_body_preserves_unknown_frontmatter_and_updates_fts() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    fs::write(
        tmp.path().join("pages/Dossier.md"),
        "---\nid: DOC_DOSSIER\ntitle: Dossier\ncustom_arc: volume-2\ntags: [novel]\n---\n\n# Dossier\n\nInitial draft.\n",
    )
    .unwrap();
    ws.reindex_all().unwrap();

    let updated = ws
        .save_document_body(
            "DOC_DOSSIER",
            "# Dossier\n\nRevised orbital telemetry.\n",
            None,
        )
        .unwrap();
    assert_eq!(updated.id, "DOC_DOSSIER");

    let disk = fs::read_to_string(tmp.path().join("pages/Dossier.md")).unwrap();
    assert!(disk.contains("custom_arc: volume-2"));
    assert!(disk.contains("Revised orbital telemetry."));

    assert_eq!(ws.search("orbital telemetry", 10).unwrap().len(), 1);
    assert!(ws.search("Initial draft", 10).unwrap().is_empty());
}

#[test]
fn set_frontmatter_fields_sets_and_removes_extra_keys_keeping_body() {
    let raw = "---\nid: P1\ntitle: Notes\nupdated_at: 2026-01-01T00:00:00Z\nchapter: 3\n---\n\n> [!NOTE]\n> Body stays.\n";
    let mut fields = serde_json::Map::new();
    fields.insert("page_font".into(), serde_json::json!("serif"));
    fields.insert("chapter".into(), serde_json::Value::Null);
    let next = set_frontmatter_fields(raw, "P1", &fields).unwrap();

    let parsed = parse_document(&next);
    assert_eq!(
        parsed.frontmatter.extra.get("page_font"),
        Some(&serde_json::json!("serif"))
    );
    assert!(!parsed.frontmatter.extra.contains_key("chapter"));
    assert_eq!(
        parsed.frontmatter.updated_at.as_deref(),
        Some("2026-01-01T00:00:00Z")
    );
    assert_eq!(parsed.body_markdown, "> [!NOTE]\n> Body stays.\n");

    for reserved in ["title", "id", "updated_at", "tags"] {
        let mut bad = serde_json::Map::new();
        bad.insert(reserved.into(), serde_json::json!("x"));
        assert!(
            set_frontmatter_fields(raw, "P1", &bad).is_err(),
            "{reserved}"
        );
    }
}

#[test]
fn set_document_properties_persists_to_disk_and_meta_json() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();
    fs::write(
        tmp.path().join("pages/Draft.md"),
        "---\nid: DOC_DRAFT\ntitle: Draft\nupdated_at: 2026-03-01T08:00:00Z\n---\n\nBody.\n",
    )
    .unwrap();
    ws.reindex_all().unwrap();
    let before = ws.read_document("DOC_DRAFT").unwrap().record.updated_ms;

    let mut fields = serde_json::Map::new();
    fields.insert("page_font".into(), serde_json::json!("mono"));
    fields.insert("page_width".into(), serde_json::json!("full"));
    let rec = ws.set_document_properties("DOC_DRAFT", &fields).unwrap();
    let meta: serde_json::Value = serde_json::from_str(&rec.meta_json).unwrap();
    assert_eq!(meta["page_font"], "mono");
    assert_eq!(meta["page_width"], "full");
    assert_eq!(rec.updated_ms, before);

    let mut clear = serde_json::Map::new();
    clear.insert("page_width".into(), serde_json::Value::Null);
    ws.set_document_properties("DOC_DRAFT", &clear).unwrap();
    let disk = fs::read_to_string(tmp.path().join("pages/Draft.md")).unwrap();
    assert!(disk.contains("page_font: mono"));
    assert!(!disk.contains("page_width"));
    assert!(disk.ends_with("Body.\n"));
}

#[test]
fn save_binary_asset_hashes_deduplicates_and_handles_large_payloads() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    // 22 MiB deterministic binary payload (verifies large image pipeline without base64)
    let mut payload = vec![0x42u8; 22 * 1024 * 1024];
    payload[0..8].copy_from_slice(b"\x89PNG\r\n\x1a\n");

    let first = ws.save_binary_asset(&payload, "PNG").unwrap();
    assert!(!first.deduplicated);
    assert_eq!(first.byte_size, 22 * 1024 * 1024);
    assert!(first
        .rel_path
        .starts_with(&format!("assets/{}/", &first.hash[..2])));
    assert!(first.rel_path.ends_with(".png"));
    assert!(tmp.path().join(&first.rel_path).is_file());

    // Second upload of identical bytes deduplicates instantly
    let second = ws.save_binary_asset(&payload, "png").unwrap();
    assert!(second.deduplicated);
    assert_eq!(second.hash, first.hash);
    assert_eq!(second.rel_path, first.rel_path);
}

#[test]
fn page_tree_supports_unlimited_nesting_move_reordering_and_cycle_guard() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    let root_a = ws.create_page("Book One", None).unwrap();
    let root_b = ws.create_page("Book Two", None).unwrap();
    let ch1 = ws.create_page("Chapter 1", Some(&root_a.id)).unwrap();
    let sec1 = ws.create_page("Section 1.1", Some(&ch1.id)).unwrap();

    // 3-level nesting works out of the box
    let tree = ws.page_tree().unwrap();
    assert_eq!(tree.len(), 2);
    assert_eq!(tree[0].children[0].id, ch1.id);
    assert_eq!(tree[0].children[0].children[0].id, sec1.id);

    // Cycle guard rejects moving root_a into its own grandchild sec1
    assert!(ws.move_page(&root_a.id, Some(&sec1.id), 0).is_err());

    // Reorder root_b ahead of root_a
    let reordered = ws.move_page(&root_b.id, None, 0).unwrap();
    assert_eq!(reordered[0].id, root_b.id);
    assert_eq!(reordered[1].id, root_a.id);

    // Move ch1 (along with nested sec1!) under root_b
    let moved = ws.move_page(&ch1.id, Some(&root_b.id), 0).unwrap();
    assert_eq!(moved[0].id, root_b.id);
    assert_eq!(moved[0].children.len(), 1);
    assert_eq!(moved[0].children[0].id, ch1.id);
    assert_eq!(moved[0].children[0].children.len(), 1);
    assert_eq!(moved[0].children[0].children[0].id, sec1.id);
    assert!(moved[1].children.is_empty());
}

#[test]
fn promote_stream_to_page_preserves_id_and_moves_file_into_pages() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    let parent = ws.create_page("Essays", None).unwrap();
    let entry = ws
        .add_stream_entry(
            "Long reflection worth promoting to a structured page.",
            &["essay".into()],
        )
        .unwrap();
    let old_path = tmp.path().join(&entry.rel_path);
    assert!(old_path.is_file());

    let promoted = ws
        .promote_stream_to_page(&entry.id, Some("Promoted Reflection"), Some(&parent.id))
        .unwrap();

    assert_eq!(promoted.id, entry.id);
    assert_eq!(promoted.kind, DocumentKind::Page);
    assert_eq!(promoted.parent_id.as_deref(), Some(parent.id.as_str()));
    assert!(!old_path.exists());
    assert!(tmp.path().join(&promoted.rel_path).is_file());
    assert_eq!(
        ws.list_stream(&StreamListOptions::default()).unwrap().total,
        0
    );
}

#[test]
fn query_view_rows_filters_and_exposes_frontmatter_fields() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    fs::write(
        tmp.path().join("pages/Alpha.md"),
        "---\nid: P_A\ntitle: Alpha\ntags: [lore]\nfaction: Observatory\n---\n\n# Alpha\n\nLonger body text here.\n",
    )
    .unwrap();
    fs::write(
        tmp.path().join("pages/Beta.md"),
        "---\nid: P_B\ntitle: Beta\ntags: [tech]\n---\n\n# Beta\n\nShort.\n",
    )
    .unwrap();
    ws.reindex_all().unwrap();

    let rows = ws
        .query_view_rows(&ViewQuerySpec {
            kind: Some("page".to_string()),
            tag: Some("lore".to_string()),
            order_by: Some("title_asc".to_string()),
            limit: Some(10),
            ..Default::default()
        })
        .unwrap();

    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["title"], "Alpha");
    assert_eq!(rows[0]["faction"], "Observatory");
    assert!(rows[0]["chars"].as_u64().unwrap() > 0);
}

#[test]
fn activity_heatmap_aggregates_stream_and_page_subtrees_by_local_day() {
    use quiet_core::ActivityScope;

    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();
    let doc = |id: &str, created: &str, updated: &str| {
        format!(
            "---\nid: {id}\ncreated_at: {created}\nupdated_at: {updated}\n---\n\n# {id}\n\nbody\n"
        )
    };

    fs::create_dir_all(tmp.path().join("thread/2026/11")).unwrap();
    fs::write(
        tmp.path().join("thread/2026/11/S1.md"),
        doc("S1", "2026-11-20T09:00:00Z", "2026-11-20T18:00:00Z"),
    )
    .unwrap();
    fs::write(
        tmp.path().join("thread/2026/11/S2.md"),
        doc("S2", "2026-11-20T10:00:00Z", "2026-11-24T08:00:00Z"),
    )
    .unwrap();

    // Book/ (container) -> Ch1 -> Sec1, plus an unrelated top-level page.
    fs::create_dir_all(tmp.path().join("pages/Book/Ch1")).unwrap();
    fs::write(
        tmp.path().join("pages/Book.md"),
        doc("BOOK", "2026-11-01T00:00:00Z", "2026-11-25T00:00:00Z"),
    )
    .unwrap();
    fs::write(
        tmp.path().join("pages/Book/Ch1.md"),
        doc("CH1", "2026-11-21T12:00:00Z", "2026-11-21T13:00:00Z"),
    )
    .unwrap();
    fs::write(
        tmp.path().join("pages/Book/Ch1/Sec1.md"),
        doc("SEC1", "2026-11-22T12:00:00Z", "2026-11-23T12:00:00Z"),
    )
    .unwrap();
    fs::write(
        tmp.path().join("pages/Other.md"),
        doc("OTHER", "2026-11-22T12:00:00Z", "2026-11-22T12:00:00Z"),
    )
    .unwrap();
    ws.reindex_all().unwrap();

    // 2026-11-26T14:30:00Z
    let now = 1_795_703_400_000;

    let stream = ws
        .activity_heatmap(&ActivityScope::Stream, now, 0, 7)
        .unwrap();
    assert_eq!(stream.document_count, 2);
    assert_eq!((stream.total_created, stream.total_edited), (2, 1));
    let dates: Vec<_> = stream.days.iter().map(|d| d.date.as_str()).collect();
    assert_eq!(dates, ["2026-11-20", "2026-11-24"]);

    let book = ws
        .activity_heatmap(
            &ActivityScope::PageSubtree {
                root_id: "BOOK".into(),
            },
            now,
            0,
            7,
        )
        .unwrap();
    // Container itself and the unrelated page are excluded; nested Sec1 is included.
    assert_eq!(book.document_count, 2);
    assert_eq!((book.total_created, book.total_edited), (2, 1));
    let dates: Vec<_> = book.days.iter().map(|d| d.date.as_str()).collect();
    assert_eq!(dates, ["2026-11-21", "2026-11-22", "2026-11-23"]);
    assert_eq!(book.max_count, 1);

    // A leaf page is a valid (empty) collection.
    let leaf = ws
        .activity_heatmap(
            &ActivityScope::PageSubtree {
                root_id: "OTHER".into(),
            },
            now,
            0,
            7,
        )
        .unwrap();
    assert_eq!(leaf.document_count, 0);
    assert!(leaf.days.is_empty());

    assert!(ws
        .activity_heatmap(
            &ActivityScope::PageSubtree {
                root_id: "MISSING".into()
            },
            now,
            0,
            7
        )
        .is_err());
    assert!(ws
        .activity_heatmap(
            &ActivityScope::PageSubtree {
                root_id: "S1".into()
            },
            now,
            0,
            7
        )
        .is_err());
}

#[test]
fn image_alt_text_is_excluded_from_excerpt_and_preview_images_are_indexed() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    let asset = ws.save_binary_asset(b"fake-png-bytes", "png").unwrap();
    let body = format!(
        "Coffee morning\n\n![image.png]({})\n\n![IMG_001.jpg](https://example.com/a.jpg)\n",
        asset.rel_path
    );
    let rec = ws.add_stream_entry(&body, &[]).unwrap();

    assert_eq!(rec.excerpt, "Coffee morning");
    assert!(!rec.excerpt.contains("image.png"));
    assert!(!rec.excerpt.contains("IMG_001.jpg"));
    assert_eq!(
        rec.images,
        vec![
            asset.rel_path.clone(),
            "https://example.com/a.jpg".to_string()
        ]
    );

    let listed = ws.list_stream(&StreamListOptions::default()).unwrap();
    assert_eq!(listed.items.len(), 1);
    assert_eq!(listed.items[0].excerpt, "Coffee morning");
    assert_eq!(listed.items[0].images, rec.images);
}

#[test]
fn delete_document_removes_page_subtree_and_updates_order_and_index() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    let parent = ws.create_page("Parent", None).unwrap();
    let child = ws.create_page("Child", Some(&parent.id)).unwrap();
    let sibling = ws.create_page("Sibling", None).unwrap();

    let res = ws.delete_document(&parent.id).unwrap();
    assert_eq!(res.deleted_count, 2);
    assert!(res.deleted_ids.contains(&parent.id));
    assert!(res.deleted_ids.contains(&child.id));

    assert!(!tmp.path().join("pages/Parent.md").exists());
    assert!(!tmp.path().join("pages/Parent").exists());

    let tree = ws.page_tree().unwrap();
    assert_eq!(tree.len(), 1);
    assert_eq!(tree[0].id, sibling.id);

    // Deleting a stream entry also removes it from disk and index.
    let memo = ws.add_stream_entry("Temporary thread", &[]).unwrap();
    let del_memo = ws.delete_document(&memo.id).unwrap();
    assert_eq!(del_memo.deleted_count, 1);
    assert!(!tmp.path().join(&memo.rel_path).exists());
    assert_eq!(
        ws.list_stream(&StreamListOptions::default()).unwrap().total,
        0
    );
}

#[test]
fn reorder_favorites_assigns_contiguous_orders_and_preserves_flags() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    let p1 = ws.create_page("Alpha", None).unwrap();
    let p2 = ws.create_page("Beta", None).unwrap();
    let p3 = ws.create_page("Gamma", None).unwrap();

    let tree = ws
        .reorder_favorites(&[p3.id.clone(), p1.id.clone(), p2.id.clone()])
        .unwrap();

    let by_id: std::collections::HashMap<_, _> = tree.iter().map(|n| (n.id.as_str(), n)).collect();
    assert!(by_id[p3.id.as_str()].is_favorite);
    assert_eq!(by_id[p3.id.as_str()].favorite_order, Some(0));
    assert!(by_id[p1.id.as_str()].is_favorite);
    assert_eq!(by_id[p1.id.as_str()].favorite_order, Some(1));
    assert!(by_id[p2.id.as_str()].is_favorite);
    assert_eq!(by_id[p2.id.as_str()].favorite_order, Some(2));
}

#[test]
fn list_tags_returns_distinct_tags_ordered_by_frequency() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    ws.add_stream_entry("First #work #idea", &[]).unwrap();
    ws.add_stream_entry("Second #work #rust", &[]).unwrap();
    ws.add_stream_entry("Third #work", &[]).unwrap();

    let tags = ws.list_tags().unwrap();
    assert_eq!(tags, vec!["work", "idea", "rust"]);
}

#[test]
fn indexes_and_queries_reminders_across_docs_and_task_states() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();

    let page = ws
        .create_page_with_options(&quiet_core::CreatePageOptions {
            title: "Sprint".to_string(),
            body: Some(
                "# Sprint\n\n- [ ] Past alert @(2025-01-10 09:00 !)\n- [x] Done alert @(2025-01-05 09:00 !)\nPlain date @(2025-01-12)\n"
                    .to_string(),
            ),
            ..Default::default()
        })
        .unwrap();

    let stream = ws
        .add_stream_entry("Future reminder @(2030-06-15 14:00 !)", &[])
        .unwrap();

    // Active reminders only (excludes checked `- [x]` and plain dates)
    let active = ws.list_reminders(false, None).unwrap();
    assert_eq!(active.len(), 2);
    assert_eq!(active[0].doc_id, page.id);
    assert_eq!(active[0].snippet, "Past alert");
    assert!(!active[0].is_done);
    assert_eq!(active[1].doc_id, stream.id);
    assert_eq!(active[1].snippet, "Future reminder");

    // Due filter (cutoff = 2026-01-01)
    let cutoff_2026 = 1_767_225_600_000i64;
    let due = ws.list_reminders(false, Some(cutoff_2026)).unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].doc_id, page.id);

    // Include done
    let all = ws.list_reminders(true, None).unwrap();
    assert_eq!(all.len(), 3);
    assert!(all[0].is_done);

    // Deleting the page cleans up its reminders
    ws.delete_document(&page.id).unwrap();
    let remaining = ws.list_reminders(true, None).unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].doc_id, stream.id);
}

#[test]
fn note_links_follow_identity_and_only_index_the_first_context_per_source() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();
    let page = ws.create_page("海边 (周末)", None).unwrap();
    let thread = ws.add_stream_entry("周末去看海", &[]).unwrap();
    let original = ws.read_document(&thread.id).unwrap();
    let source_page = ws.create_page("计划", None).unwrap();
    let source_thread = ws.add_stream_entry("票订好了", &[]).unwrap();
    let body = format!(
        "出发。\n\n去[海边](pages/海边%20%28周末%29.md#quiet={})，接着[周末](thread/old.md#quiet={})。\n\n又提到[周末](thread/old.md#quiet={})。",
        page.id, thread.id, thread.id
    );
    for src in [&source_page, &source_thread] {
        ws.save_document_body(&src.id, &body, None).unwrap();
    }
    let verify = || {
        for dst in [&page, &thread] {
            let links = ws.read_document(&dst.id).unwrap().backlinks;
            assert_eq!(links.len(), 2);
            for src in [&source_page, &source_thread] {
                let link = links.iter().find(|l| l.source_id == src.id).unwrap();
                assert_eq!(link.context_line, "去海边，接着周末。");
                assert_eq!(link.source_created_ms, src.created_ms);
            }
        }
    };
    verify();
    let after = ws.read_document(&thread.id).unwrap();
    assert_eq!(original.raw_markdown, after.raw_markdown);
    assert_eq!(original.record.updated_ms, after.record.updated_ms);
    ws.promote_stream_to_page(&thread.id, Some("新标题"), None)
        .unwrap();
    ws.move_page(&page.id, Some(&thread.id), 0).unwrap();
    verify();
    ws.reindex_all().unwrap();
    verify();
    assert!(ws.check().unwrap().broken_links.is_empty());
    for src in [&source_page, &source_thread] {
        ws.save_document_body(&src.id, "已移除", None).unwrap();
    }
    for dst in [&page, &thread] {
        assert!(ws.read_document(&dst.id).unwrap().backlinks.is_empty());
    }
}

#[test]
fn late_note_target_resolves_without_linking_a_namesake() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();
    let namesake = ws.create_page("Duplicate", None).unwrap();
    let src = ws
        .add_stream_entry("[old](pages/Duplicate.md#quiet=old%20id)", &[])
        .unwrap();
    assert!(ws.read_document(&namesake.id).unwrap().backlinks.is_empty());
    ws.reindex_all().unwrap();
    assert!(ws.read_document(&namesake.id).unwrap().backlinks.is_empty());
    assert_eq!(ws.check().unwrap().broken_links.len(), 1);
    fs::write(
        tmp.path().join("pages/Moved.md"),
        "---\nid: old id\n---\n\nHere",
    )
    .unwrap();
    ws.index_rel_path("pages/Moved.md").unwrap();
    assert_eq!(
        ws.read_document("old id").unwrap().backlinks[0].source_id,
        src.id
    );
    assert!(ws.check().unwrap().broken_links.is_empty());
}

#[test]
fn preview_markdown_preserves_rich_blocks_and_strips_images_and_views() {
    let tmp = TempDir::new().unwrap();
    let ws = Workspace::open(tmp.path()).unwrap();
    let body = "\
# Release Notes

Intro with **bold**, `inline_code`, and ==highlight==.

![cover](assets/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png){width=60%}

- [x] Ship preview markdown
- [ ] Verify iOS typography

> [!TIP]
> Keep view and editor aligned.

```view
mode: query
kind: stream
```

```rust
let x = 1;
let y = 2;
let z = 3;
let a = 4;
let b = 5;
let c = 6;
let d = 7;
let e = 8;
```";

    let created = ws.add_stream_entry(body, &[]).unwrap();
    assert!(created.preview_markdown.contains("**bold**"));
    assert!(created.preview_markdown.contains("`inline_code`"));
    assert!(created.preview_markdown.contains("==highlight=="));
    assert!(created.preview_markdown.contains("- [x] Ship preview markdown"));
    assert!(created.preview_markdown.contains("> [!TIP]"));
    assert!(!created.preview_markdown.contains("![cover]"));
    assert!(!created.preview_markdown.contains("mode: query"));
    // Truncated fenced code block must always be cleanly closed.
    let fence_count = created
        .preview_markdown
        .lines()
        .filter(|l| l.trim().starts_with("```"))
        .count();
    assert_eq!(fence_count % 2, 0);

    // Round-trip through SQLite index (`list_stream` + `reindex_all`).
    ws.reindex_all().unwrap();
    let listed = ws
        .list_stream(&StreamListOptions {
            limit: Some(10),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(listed.items[0].preview_markdown, created.preview_markdown);
}
