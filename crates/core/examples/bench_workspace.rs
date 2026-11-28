//! Generates realistic Quiet workspaces (1,200+ or 10,000+ entries) and benchmarks
//! cold open, full reindex, stream pagination, and FTS5 CJK/Pinyin search latencies.
//!
//! Usage:
//!   cargo run --release -p quiet-core --example bench_workspace -- /tmp/quiet-bench 1200

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use quiet_core::{StreamListOptions, Workspace};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().collect();
    let target_dir = args
        .get(1)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/tmp/quiet-bench-workspace"));
    let count: usize = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(1200);

    if target_dir.exists() {
        fs::remove_dir_all(&target_dir)?;
    }
    fs::create_dir_all(&target_dir)?;

    let seed_start = Instant::now();
    seed_workspace(&target_dir, count)?;
    let seed_ms = seed_start.elapsed().as_secs_f64() * 1000.0;

    // 1. Cold build of SQLite index from raw Markdown files
    let reindex_start = Instant::now();
    let ws = Workspace::open(&target_dir)?;
    let indexed = ws.reindex_all()?;
    let reindex_ms = reindex_start.elapsed().as_secs_f64() * 1000.0;
    drop(ws);

    // 2. Cold open + initial first-screen data load (what desktop does on launch)
    let cold_start = Instant::now();
    let ws = Workspace::open(&target_dir)?;
    let first_page = ws.list_stream(&StreamListOptions {
        limit: Some(50),
        offset: Some(0),
        ..Default::default()
    })?;
    let months = ws.stream_month_buckets()?;
    let tree = ws.page_tree()?;
    let stats = ws.stats()?;
    let cold_open_ms = cold_start.elapsed().as_secs_f64() * 1000.0;

    // 3. Full stream metadata fetch (1,500 items for virtual list hydration)
    let hydrate_start = Instant::now();
    let hydrated = ws.list_stream(&StreamListOptions {
        limit: Some(1500),
        offset: Some(0),
        ..Default::default()
    })?;
    let hydrate_ms = hydrate_start.elapsed().as_secs_f64() * 1000.0;

    // 4. Search benchmarks across CJK, substring, full Pinyin, prefix Pinyin, initials, English
    let queries = [
        ("cjk_single", "影"),
        ("cjk_substring", "食之"),
        ("pinyin_full", "guancezhan"),
        ("pinyin_prefix", "rish"),
        ("pinyin_initials", "rszy"),
        ("english_prefix", "tauri"),
        ("mixed", "日食 local"),
    ];

    println!("=== Quiet Core Benchmark ===");
    println!("Workspace:     {}", target_dir.display());
    println!(
        "Documents:     {} total ({} stream, {} pages), {} chars",
        indexed, stats.stream_count, stats.page_count, stats.total_chars
    );
    println!(
        "Index DB size: {:.2} MB",
        stats.index_bytes as f64 / (1024.0 * 1024.0)
    );
    println!("Seed disk:     {:.2} ms", seed_ms);
    println!("Full reindex:  {:.2} ms", reindex_ms);
    println!(
        "Cold open + first screen (50 items + {} months + {} root pages): {:.2} ms",
        months.len(),
        tree.len(),
        cold_open_ms
    );
    println!(
        "Stream hydrate ({} items, zero disk I/O): {:.2} ms (first page: {})",
        hydrated.items.len(),
        hydrate_ms,
        first_page.items.len()
    );
    println!("\nSearch latency (100 runs per query):");
    for (label, q) in queries {
        let mut samples = Vec::with_capacity(100);
        let mut hit_count = 0usize;
        for _ in 0..100 {
            let t0 = Instant::now();
            let hits = ws.search(q, 30)?;
            samples.push(t0.elapsed().as_secs_f64() * 1000.0);
            hit_count = hits.len();
        }
        samples.sort_by(|a, b| a.total_cmp(b));
        let p50 = samples[50];
        let p95 = samples[95];
        let max = *samples.last().unwrap_or(&0.0);
        println!(
            "  {label:<16} query={q:<12} hits={hit_count:<3} p50={p50:.3} ms  p95={p95:.3} ms  max={max:.3} ms"
        );
    }

    Ok(())
}

fn seed_workspace(root: &Path, stream_count: usize) -> Result<(), Box<dyn std::error::Error>> {
    let topics = [
        ("写作", "长篇小说的叙事节奏需要在细节描写与场景推进之间保持张力，避免过度解释人物动机。"),
        ("架构", "SQLite WAL 模式配合本地衍生索引让千条随笔的加载与检索彻底脱离磁盘扫描瓶颈。"),
        ("阅读", "重读《看不见的城市》，每座城市都像是一段记忆在空间中的投影，值得慢慢翻阅。"),
        ("工程", "Local-first software keeps plain Markdown files as the single source of truth on disk."),
        ("灵感", "雨夜里的旧电车站，站牌反光映出远处的天文台圆顶，适合作为第二卷开篇意象。"),
        ("设计", "留白不是空无一物，而是让视线在 680px 的黄金版心里安静停留的呼吸空间。"),
    ];

    // Seed stream entries spread across 24 months (2025-01 .. 2026-11)
    for i in 0..stream_count {
        let month_idx = i % 23;
        let year = 2025 + (month_idx / 12);
        let month = (month_idx % 12) + 1;
        let day = (i % 28) + 1;
        let hour = (i / 28) % 24;
        let minute = (i * 7) % 60;

        let dir = root.join(format!("thread/{year:04}-{month:02}"));
        fs::create_dir_all(&dir)?;

        let id = format!("01JDM{:04}{:02}{:02}{:013}", year, month, day, i);
        let (tag, sample) = topics[i % topics.len()];

        let body = if i == stream_count / 2 {
            "今晚在高海拔观测站整理《日食之影》第一卷设定：林测重启旧城议会的星图记录，同时测试 Local-first Tauri v2 的中文与拼音秒搜。".to_string()
        } else if i % 9 == 0 {
            // Long > 8 line entry to exercise fade mask + on-demand expand
            (1..=11)
                .map(|line| {
                    format!(
                        "段落 {line}：{sample}（随笔编号 #{i}，记录于 {year}-{month:02}-{day:02}）"
                    )
                })
                .collect::<Vec<_>>()
                .join("\n\n")
        } else {
            format!("{sample}\n\n补充记录 #{i}：Tauri + Rust Core 本地工作区实验笔记。")
        };

        let md = format!(
            "---\nid: {id}\ncreated_at: {year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:00Z\nupdated_at: {year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:00Z\ntags:\n  - {tag}\n---\n\n{body}\n"
        );
        fs::write(dir.join(format!("{id}.md")), md)?;
    }

    // Seed structured pages with nested hierarchy and `_order.json`
    let novel_dir = root.join("pages/日食之影");
    fs::create_dir_all(&novel_dir)?;
    fs::write(
        root.join("pages/日食之影.md"),
        "---\nid: PAGE_ECLIPSE_ROOT\ntags: [小说, 科幻]\n---\n\n# 日食之影\n\n一部围绕高海拔观测站与旧城议会展开的长篇科幻小说总纲。\n\n> 当日食阴影掠过轨道镜阵，失落的星图重新显影。\n",
    )?;
    fs::write(
        novel_dir.join("_order.json"),
        r#"["第一卷-观测站.md", "第二卷-旧城议会.md", "人物与伏笔设定表.md"]"#,
    )?;
    fs::write(
        novel_dir.join("第一卷-观测站.md"),
        "---\nid: PAGE_VOL_1\ntags: [小说, 正文]\n---\n\n# 第一卷：观测站\n\n海拔四千两百米的穹顶在暴雪中发出低沉的共振。林测核对着 [[日食之影]] 的原始轨道表，发现十二年前的异常记录并非仪器漂移。\n",
    )?;
    fs::write(
        novel_dir.join("第二卷-旧城议会.md"),
        "---\nid: PAGE_VOL_2\ntags: [小说, 正文]\n---\n\n# 第二卷：旧城议会\n\n周烬在档案馆最深层打开了尘封的铜盒，里面记录着 [[人物与伏笔设定表]] 中缺失的第七观测节点。\n",
    )?;
    fs::write(
        novel_dir.join("人物与伏笔设定表.md"),
        "---\nid: PAGE_CAST\ntags: [设定集]\n---\n\n# 人物与伏笔设定表\n\n## 核心角色追踪\n\n核心人物档案与伏笔回收进度，供外部 Agent 通过 `quiet upsert-view` 维护。\n\n```view\nid: character-status\ntitle: Core Character Status\nlayout: table\nupdated_by: agent\ncolumns:\n  - key: name\n    label: Character\n    type: text\n    width: 140\n  - key: faction\n    label: Faction\n    type: badge\n  - key: chapter\n    label: Last Seen\n    type: text\n  - key: mentions\n    label: Mentions\n    type: number\nrows:\n  - name: 林测\n    faction: { text: Observatory, color: blue }\n    chapter: Chapter 12\n    mentions: 148\n  - name: 周烬\n    faction: { text: Old Council, color: amber }\n    chapter: Chapter 11\n    mentions: 63\n```\n",
    )?;
    fs::write(
        root.join("pages/Architecture.md"),
        "---\nid: PAGE_ARCH\ntags: [rust, tauri, architecture]\n---\n\n# Quiet Architecture Notes\n\nRust Core Workspace shared across desktop (Tauri v2 + React + TanStack Virtual), `quiet` CLI, and future mobile clients.\n",
    )?;

    Ok(())
}
