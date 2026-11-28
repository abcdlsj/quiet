use std::fs;

use quiet_core::sync::{
    generate_encryption_key, InMemoryTransport, MediaSyncPolicy, S3SyncConfig, SyncOptions,
    SyncTransport, DEFAULT_MEDIA_CACHE_MAX_BYTES, DEFAULT_POLL_INTERVAL_SECS,
};
use quiet_core::{StreamListOptions, Workspace};
use tempfile::TempDir;

fn test_config(
    device_id: &str,
    device_name: &str,
    key: Option<String>,
    policy: MediaSyncPolicy,
) -> S3SyncConfig {
    S3SyncConfig {
        provider: "r2".into(),
        endpoint: "https://test.r2.cloudflarestorage.com".into(),
        region: "auto".into(),
        bucket: "quiet-test".into(),
        prefix: String::new(),
        force_path_style: true,
        access_key_id: "AKIA_TEST".into(),
        secret_access_key: "SECRET_TEST".into(),
        encryption_key: key,
        media_policy: policy,
        media_cache_max_bytes: DEFAULT_MEDIA_CACHE_MAX_BYTES,
        device_name: device_name.into(),
        device_id: device_id.into(),
        enabled: true,
        poll_interval_secs: DEFAULT_POLL_INTERVAL_SECS,
    }
}

#[test]
fn multi_device_e2ee_sync_thread_pages_and_no_plaintext_leak() {
    let transport = InMemoryTransport::new();
    let key = generate_encryption_key();

    let dir_mac = TempDir::new().unwrap();
    let dir_ios = TempDir::new().unwrap();
    let ws_mac = Workspace::open(dir_mac.path()).unwrap();
    let ws_ios = Workspace::open(dir_ios.path()).unwrap();

    let cfg_mac = test_config(
        "mac01",
        "MacBook",
        Some(key.clone()),
        MediaSyncPolicy::Eager,
    );
    let cfg_ios = test_config(
        "ios01",
        "iPhone",
        Some(key.clone()),
        MediaSyncPolicy::OnDemand,
    );

    // Both devices write offline concurrently.
    ws_mac
        .add_stream_entry("在 Mac 上写下关于日食之影的灵感", &["writing".into()])
        .unwrap();
    ws_mac.create_page("小说总纲", None).unwrap();

    ws_ios
        .add_stream_entry("在 iPhone 地铁上速记的一段想法", &["mobile".into()])
        .unwrap();

    // Mac pushes, iPhone pulls+pushes, Mac pulls.
    let r1 = ws_mac
        .sync_with_transport(&transport, &cfg_mac, &SyncOptions::default())
        .unwrap();
    assert_eq!(r1.pushed_files, 3); // thread note + page + pages/_order.json

    // Verify zero plaintext leaks in remote encrypted objects.
    for remote_key in transport.keys() {
        let raw = transport.get_object(&remote_key).unwrap().unwrap();
        assert!(!raw.windows(12).any(|w| w == "日食之影".as_bytes()));
    }

    let r2 = ws_ios
        .sync_with_transport(&transport, &cfg_ios, &SyncOptions::default())
        .unwrap();
    assert_eq!(r2.pulled_files, 3);
    assert_eq!(r2.pushed_files, 1);
    assert!(r2.conflicts.is_empty());

    let r3 = ws_mac
        .sync_with_transport(&transport, &cfg_mac, &SyncOptions::default())
        .unwrap();
    assert_eq!(r3.pulled_files, 1);
    assert!(r3.conflicts.is_empty());

    // Both devices now have identical 2 Thread entries + 1 Page and FTS5 works immediately.
    assert_eq!(
        ws_mac
            .list_stream(&StreamListOptions::default())
            .unwrap()
            .total,
        2
    );
    assert_eq!(
        ws_ios
            .list_stream(&StreamListOptions::default())
            .unwrap()
            .total,
        2
    );
    assert_eq!(ws_ios.search("rszy", 10).unwrap().len(), 1);
    assert_eq!(ws_mac.search("地铁", 10).unwrap().len(), 1);

    // Wrong E2EE key must fail cleanly.
    let dir_bad = TempDir::new().unwrap();
    let ws_bad = Workspace::open(dir_bad.path()).unwrap();
    let cfg_bad = test_config(
        "bad01",
        "Bad",
        Some(generate_encryption_key()),
        MediaSyncPolicy::Eager,
    );
    assert!(ws_bad
        .sync_with_transport(&transport, &cfg_bad, &SyncOptions::default())
        .is_err());
}

#[test]
fn three_way_auto_merge_and_same_line_conflict_copy() {
    let transport = InMemoryTransport::new();
    let dir_a = TempDir::new().unwrap();
    let dir_b = TempDir::new().unwrap();
    let ws_a = Workspace::open(dir_a.path()).unwrap();
    let ws_b = Workspace::open(dir_b.path()).unwrap();
    let cfg_a = test_config("deva", "Mac", None, MediaSyncPolicy::Eager);
    let cfg_b = test_config("devb", "iPhone", None, MediaSyncPolicy::Eager);

    // Create shared base page and sync to both devices.
    let page = ws_a.create_page("Chapter 1", None).unwrap();
    ws_a.save_document_body(
        &page.id,
        "Line 1: Opening scene.\n\nLine 2: Middle context.\n\nLine 3: Ending cliffhanger.\n",
        None,
    )
    .unwrap();
    ws_a.sync_with_transport(&transport, &cfg_a, &SyncOptions::default())
        .unwrap();
    ws_b.sync_with_transport(&transport, &cfg_b, &SyncOptions::default())
        .unwrap();

    // 1. Non-overlapping edits on A (top) and B (bottom) -> silent 3-way auto-merge!
    ws_a.save_document_body(
        &page.id,
        "Line 1: Opening scene revised on Mac.\n\nLine 2: Middle context.\n\nLine 3: Ending cliffhanger.\n",
        None,
    )
    .unwrap();
    ws_b.save_document_body(
        &page.id,
        "Line 1: Opening scene.\n\nLine 2: Middle context.\n\nLine 3: Ending cliffhanger revised on iPhone.\n",
        None,
    )
    .unwrap();

    ws_a.sync_with_transport(&transport, &cfg_a, &SyncOptions::default())
        .unwrap();
    let rb = ws_b
        .sync_with_transport(&transport, &cfg_b, &SyncOptions::default())
        .unwrap();
    assert_eq!(rb.auto_merged, 1);
    assert!(rb.conflicts.is_empty());

    let merged_doc = ws_b.read_document(&page.id).unwrap();
    assert!(merged_doc.body_markdown.contains("revised on Mac"));
    assert!(merged_doc.body_markdown.contains("revised on iPhone"));

    // Sync merged state back to A.
    ws_a.sync_with_transport(&transport, &cfg_a, &SyncOptions::default())
        .unwrap();

    // 2. Same-line overlapping edit -> clean conflict copy with zero `<<<<<<<` markers!
    ws_a.save_document_body(&page.id, "Shared line edited by Mac.\n", None)
        .unwrap();
    ws_b.save_document_body(&page.id, "Shared line edited by iPhone.\n", None)
        .unwrap();

    ws_a.sync_with_transport(&transport, &cfg_a, &SyncOptions::default())
        .unwrap();
    let conflict_rep = ws_b
        .sync_with_transport(&transport, &cfg_b, &SyncOptions::default())
        .unwrap();
    assert_eq!(conflict_rep.conflicts.len(), 1);
    let conflict = &conflict_rep.conflicts[0];
    assert!(ws_b.root().join(&conflict.conflict_copy_path).is_file());

    let main_raw = fs::read_to_string(ws_b.root().join(&conflict.rel_path)).unwrap();
    let copy_raw = fs::read_to_string(ws_b.root().join(&conflict.conflict_copy_path)).unwrap();
    assert!(!main_raw.contains("<<<<<<<"));
    assert!(!copy_raw.contains("<<<<<<<"));
    // Both versions are preserved and indexed without PK collision.
    let tree = ws_b.page_tree().unwrap();
    assert_eq!(tree.len(), 2);
}

#[test]
fn concurrent_order_json_reorders_merge_without_conflict() {
    let transport = InMemoryTransport::new();
    let dir_a = TempDir::new().unwrap();
    let dir_b = TempDir::new().unwrap();
    let ws_a = Workspace::open(dir_a.path()).unwrap();
    let ws_b = Workspace::open(dir_b.path()).unwrap();
    let cfg_a = test_config("deva", "Mac", None, MediaSyncPolicy::Eager);
    let cfg_b = test_config("devb", "iPhone", None, MediaSyncPolicy::Eager);

    let p1 = ws_a.create_page("Alpha", None).unwrap();
    let _p2 = ws_a.create_page("Beta", None).unwrap();
    let p3 = ws_a.create_page("Gamma", None).unwrap();
    ws_a.sync_with_transport(&transport, &cfg_a, &SyncOptions::default())
        .unwrap();
    ws_b.sync_with_transport(&transport, &cfg_b, &SyncOptions::default())
        .unwrap();

    // Device A moves Gamma to top; Device B adds Delta at end.
    ws_a.move_page(&p3.id, None, 0).unwrap();
    ws_b.create_page("Delta", None).unwrap();

    ws_a.sync_with_transport(&transport, &cfg_a, &SyncOptions::default())
        .unwrap();
    let rb = ws_b
        .sync_with_transport(&transport, &cfg_b, &SyncOptions::default())
        .unwrap();
    assert!(rb.conflicts.is_empty());
    assert!(rb.auto_merged >= 1);

    let names: Vec<String> = ws_b
        .page_tree()
        .unwrap()
        .into_iter()
        .map(|n| n.title)
        .collect();
    assert_eq!(names.len(), 4);
    assert_eq!(names[0], "Gamma");
    assert!(names.contains(&p1.title));
    assert!(names.contains(&"Delta".to_string()));
}

#[test]
fn remote_delete_moves_local_file_to_trash_and_on_demand_assets_evict_lru() {
    let transport = InMemoryTransport::new();
    let dir_mac = TempDir::new().unwrap();
    let dir_ios = TempDir::new().unwrap();
    let ws_mac = Workspace::open(dir_mac.path()).unwrap();
    let ws_ios = Workspace::open(dir_ios.path()).unwrap();

    let cfg_mac = test_config("mac01", "Mac", None, MediaSyncPolicy::Eager);
    let mut cfg_ios = test_config("ios01", "iPhone", None, MediaSyncPolicy::OnDemand);
    // Tight 200-byte LRU cap so fetching a second 150-byte asset evicts the first.
    cfg_ios.media_cache_max_bytes = 200;

    let note = ws_mac.add_stream_entry("Temporary note", &[]).unwrap();
    let a1 = ws_mac.save_binary_asset(&[1u8; 150], "png").unwrap();
    let a2 = ws_mac.save_binary_asset(&[2u8; 150], "png").unwrap();

    ws_mac
        .sync_with_transport(&transport, &cfg_mac, &SyncOptions::default())
        .unwrap();

    // iOS pulls in OnDemand mode: text arrives, assets are NOT bulk-downloaded!
    let r_ios = ws_ios
        .sync_with_transport(&transport, &cfg_ios, &SyncOptions::default())
        .unwrap();
    assert_eq!(r_ios.pulled_files, 1);
    assert_eq!(r_ios.pulled_assets, 0);
    assert!(!ws_ios.root().join(&a1.rel_path).exists());
    assert!(!ws_ios.root().join(&a2.rel_path).exists());

    // Fetch a1 on demand -> cached locally.
    let p1 = ws_ios
        .ensure_asset_available_with_transport(&a1.rel_path, &transport, &cfg_ios)
        .unwrap();
    assert!(p1.is_file());
    assert_eq!(fs::read(&p1).unwrap().len(), 150);

    std::thread::sleep(std::time::Duration::from_millis(5));
    // Fetch a2 on demand -> exceeds 200-byte cap, evicts older a1 while keeping a2!
    let p2 = ws_ios
        .ensure_asset_available_with_transport(&a2.rel_path, &transport, &cfg_ios)
        .unwrap();
    assert!(p2.is_file());
    assert!(!ws_ios.root().join(&a1.rel_path).exists());

    // Remote delete on Mac -> iOS moves local copy to 30-day trash before removing.
    ws_mac.delete_document(&note.id).unwrap();
    ws_mac
        .sync_with_transport(&transport, &cfg_mac, &SyncOptions::default())
        .unwrap();
    let r_del = ws_ios
        .sync_with_transport(&transport, &cfg_ios, &SyncOptions::default())
        .unwrap();
    assert_eq!(r_del.pulled_deletes, 1);
    assert!(!ws_ios.root().join(&note.rel_path).exists());
    let trash_entries: Vec<_> = fs::read_dir(ws_ios.state_dir().join("sync/trash"))
        .unwrap()
        .collect();
    assert_eq!(trash_entries.len(), 1);
}

#[test]
fn large_doc_blob_and_snapshot_compaction_bootstrap_third_device() {
    let transport = InMemoryTransport::new();
    let key = generate_encryption_key();
    let dir_a = TempDir::new().unwrap();
    let dir_c = TempDir::new().unwrap();
    let ws_a = Workspace::open(dir_a.path()).unwrap();
    let cfg_a = test_config("deva", "Mac", Some(key.clone()), MediaSyncPolicy::Eager);

    // Create a >64KiB document to exercise out-of-line blobs/text/ path.
    let big_page = ws_a.create_page("Big Manuscript", None).unwrap();
    let big_body = "长篇小说正文段落内容用于测试大文档外置块压缩加密与快照压缩。\n".repeat(1200);
    assert!(big_body.len() > 64 * 1024);
    ws_a.save_document_body(&big_page.id, &big_body, None)
        .unwrap();

    for i in 0..3 {
        ws_a.add_stream_entry(&format!("Entry {i}"), &[]).unwrap();
        ws_a.sync_with_transport(&transport, &cfg_a, &SyncOptions::default())
            .unwrap();
    }

    // Trigger compaction into snapshots/*.qsnap.
    let compact_rep = ws_a
        .sync_with_transport(
            &transport,
            &cfg_a,
            &SyncOptions {
                compact: true,
                ..Default::default()
            },
        )
        .unwrap();
    assert!(compact_rep.compacted);
    assert!(transport.keys().iter().any(|k| k.starts_with("snapshots/")));
    assert!(transport
        .keys()
        .iter()
        .any(|k| k.starts_with("blobs/text/")));

    // Fresh 3rd device bootstraps cleanly from the snapshot.
    let ws_c = Workspace::open(dir_c.path()).unwrap();
    let cfg_c = test_config("devc", "iPad", Some(key), MediaSyncPolicy::Eager);
    let r_c = ws_c
        .sync_with_transport(&transport, &cfg_c, &SyncOptions::default())
        .unwrap();
    assert!(r_c.pulled_files >= 4);
    let read_back = ws_c.read_document(&big_page.id).unwrap();
    assert_eq!(read_back.body_markdown.trim(), big_body.trim());
}

#[test]
fn cross_process_file_lock_blocks_overlapping_sync() {
    let transport = InMemoryTransport::new();
    let dir = TempDir::new().unwrap();
    let ws = Workspace::open(dir.path()).unwrap();
    let cfg = test_config("dev1", "Mac", None, MediaSyncPolicy::Eager);

    // Simulate another process holding `state_dir/sync/sync.lock`.
    let lock_path = ws.state_dir().join("sync/sync.lock");
    let held_lock = fs::OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .truncate(false)
        .open(&lock_path)
        .unwrap();
    held_lock.try_lock().unwrap();

    let err = ws
        .sync_with_transport(&transport, &cfg, &SyncOptions::default())
        .unwrap_err();
    assert!(err.to_string().contains("already running"));

    drop(held_lock);
    // Once released, sync succeeds immediately.
    ws.sync_with_transport(&transport, &cfg, &SyncOptions::default())
        .unwrap();
}
