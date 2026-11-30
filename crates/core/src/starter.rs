//! Lightweight first-launch onboarding seed (`state_dir/starter_seed.json`).
//!
//! Creates two concise, deletable starter documents (1 Thread welcome note + 1 Markdown
//! format reference page) strictly distinct from the rich literary demo dataset used for
//! screenshots. Records each seeded file's BLAKE3 hash in device-local `state_dir` so:
//! - Deleting the starter documents never causes them to reappear on restart.
//! - Pairing or syncing with an existing remote workspace automatically prunes untouched
//!   starter documents before pushing, preventing demo pollution on macOS while preserving
//!   any edits or notes the user actually wrote.

use std::fs;
use std::path::Path;

use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::error::Result;
use crate::fs_atomic::{atomic_write_bytes, blake3_hex, resolve_safe_path};
use crate::model::{AddStreamOptions, CreatePageOptions};
use crate::order::OrderFile;
use crate::workspace::Workspace;

const STARTER_MANIFEST_REL_PATH: &str = "starter_seed.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StarterSeedFile {
    pub rel_path: String,
    pub doc_id: String,
    pub content_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StarterSeedManifest {
    pub version: u8,
    pub seeded_at_ms: i64,
    #[serde(default)]
    pub files: Vec<StarterSeedFile>,
}

/// Outcome returned by [`Workspace::seed_starter_workspace_if_needed`].
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StarterSeedResult {
    pub seeded: bool,
    pub stream_count: usize,
    pub page_count: usize,
}

const WELCOME_THREAD_TITLE: &str = "欢迎使用 Quiet";
const WELCOME_THREAD_BODY: &str = r#"Quiet 是一个本地优先的 Markdown 写作与笔记空间——所有内容都是磁盘上干净可读的纯文本文件。

- **Thread（随笔流）**：点右下角 `+` 随时记录想法，不强求标题与分类；长按任意条目可「升格为页面」或删除。
- **Pages（页面）**：用来组织长文与多级笔记，我们在 Pages 里放了一篇《Markdown 格式参考》方便随时试写。
- **多端同步**：打开右上角「设置 → Sync」，扫描 macOS 桌面端的二维码即可配对同步。

看完后可以随时长按删除本条说明；如果尚未修改过这两篇初始文档，扫码配对同步已有桌面端笔记时也会自动清理，不会把说明文档同步到你的 Mac。"#;

const MARKDOWN_GUIDE_TITLE: &str = "Markdown 格式参考";
const MARKDOWN_GUIDE_BODY: &str = r#"这是一篇可自由编辑或删除的排版参考，用来快速预览 Quiet 支持的常用 Markdown 语法。

## 基础文本

支持 **粗体**、*斜体*、~~删除线~~、`行内代码` 以及 [超链接](https://github.com/abcdlsj/quiet)。

## 列表与待办

- 无序列表项一
- 无序列表项二
  - 支持多级缩进

1. 有序列表第一项
2. 有序列表第二项

- [x] 在 Thread 随手记下第一条想法
- [ ] 在设置中配对 macOS 桌面端（可选）
- [ ] 看完后随时删除这两篇初始文档

## 引用与提示块

> 所有文字都以标准 `.md` 文件保存在本地，不锁定格式。

> [!NOTE]
> 在手机端编辑时，键盘上方的快捷条可以一键插入标题、待办、引用、代码块与相册图片。

> [!TIP]
> 随笔写长之后，长按条目选择「Promote to Page」即可无损升格为结构化页面，原有链接不会失效。

## 代码块

```markdown
---
title: 本地优先笔记
tags: [notes, markdown]
---

打开即写，写完即存。
```

## 表格与 View 视图

| 模块 | 适合记录 | 物理路径 |
| --- | --- | --- |
| Thread | 灵感、摘抄、日常速记 | `thread/YYYY-MM/*.md` |
| Pages | 长文、知识库、多级目录 | `pages/*.md` |
| Assets | 图片与附件（内容寻址去重） | `assets/<shard>/*` |

```view
id: starter-overview
title: 快捷功能一览
layout: table
columns:
  - key: feature
    label: 功能
    type: text
  - key: entry
    label: 入口
    type: text
  - key: status
    label: 状态
    type: badge
rows:
  - { feature: "随手速记", entry: "右下角 + 按钮", status: { text: "可用", color: "green" } }
  - { feature: "拼音/全文搜索", entry: "底部搜索图标", status: { text: "可用", color: "blue" } }
  - { feature: "R2 / S3 扫码同步", entry: "设置 → Sync", status: { text: "可选", color: "amber" } }
```
"#;

impl Workspace {
    /// Seeds two concise starter documents (1 welcome Thread entry + 1 Markdown guide page)
    /// once on a brand-new empty workspace. Subsequent calls (even if the user later deletes
    /// all documents) are guaranteed no-ops.
    pub fn seed_starter_workspace_if_needed(&self) -> Result<StarterSeedResult> {
        let _guard = self.lock_internal_state();
        let manifest_abs = self.state_dir().join(STARTER_MANIFEST_REL_PATH);
        let stats = self.stats()?;

        if manifest_abs.is_file() {
            return Ok(StarterSeedResult {
                seeded: false,
                stream_count: stats.stream_count,
                page_count: stats.page_count,
            });
        }

        if stats.stream_count > 0 || stats.page_count > 0 {
            let marker = StarterSeedManifest {
                version: 1,
                seeded_at_ms: Utc::now().timestamp_millis(),
                files: Vec::new(),
            };
            save_starter_manifest(self.state_dir(), &marker)?;
            return Ok(StarterSeedResult {
                seeded: false,
                stream_count: stats.stream_count,
                page_count: stats.page_count,
            });
        }

        let welcome = self.add_stream_entry_with_options(
            WELCOME_THREAD_BODY,
            &AddStreamOptions {
                title: Some(WELCOME_THREAD_TITLE.to_string()),
                tags: vec!["guide".to_string()],
                ..Default::default()
            },
        )?;

        let guide = self.create_page_with_options(&CreatePageOptions {
            title: MARKDOWN_GUIDE_TITLE.to_string(),
            tags: vec!["guide".to_string(), "markdown".to_string()],
            body: Some(MARKDOWN_GUIDE_BODY.to_string()),
            ..Default::default()
        })?;

        let mut files = Vec::new();
        for rec in [&welcome, &guide] {
            if let Ok(abs) = resolve_safe_path(self.root(), &rec.rel_path) {
                if let Ok(bytes) = fs::read(&abs) {
                    files.push(StarterSeedFile {
                        rel_path: rec.rel_path.clone(),
                        doc_id: rec.id.clone(),
                        content_hash: blake3_hex(&bytes),
                    });
                }
            }
        }

        let manifest = StarterSeedManifest {
            version: 1,
            seeded_at_ms: Utc::now().timestamp_millis(),
            files,
        };
        save_starter_manifest(self.state_dir(), &manifest)?;

        let updated_stats = self.stats()?;
        Ok(StarterSeedResult {
            seeded: true,
            stream_count: updated_stats.stream_count,
            page_count: updated_stats.page_count,
        })
    }

    /// Removes starter onboarding documents that have NOT been modified by the user
    /// (verified by exact BLAKE3 content hash match). Any starter document edited by
    /// the user, as well as any user-created notes, is strictly preserved.
    ///
    /// Also removes an empty `pages/_order.json` left behind by pruning starter pages so
    /// first-time sync with an existing remote vault stays completely clean.
    pub fn prune_untouched_starter_docs(&self) -> Result<usize> {
        let _guard = self.lock_internal_state();
        let Some(mut manifest) = load_starter_manifest(self.state_dir()) else {
            return Ok(0);
        };
        if manifest.files.is_empty() {
            return Ok(0);
        }

        let mut removed = 0usize;
        let mut touched_pages_order = false;

        for entry in &manifest.files {
            let Ok(abs) = resolve_safe_path(self.root(), &entry.rel_path) else {
                continue;
            };
            if !abs.is_file() {
                continue;
            }
            let Ok(bytes) = fs::read(&abs) else {
                continue;
            };
            if blake3_hex(&bytes) != entry.content_hash {
                // User edited this starter doc; never discard their content.
                continue;
            }

            if entry.rel_path.starts_with("pages/") {
                touched_pages_order = true;
            }

            let parent_dir = abs.parent().map(Path::to_path_buf);
            if self.delete_document(&entry.rel_path).is_ok() {
                removed += 1;
                // Clean up an empty month directory under `thread/` if nothing else lives there.
                if entry.rel_path.starts_with("thread/") {
                    if let Some(dir) = parent_dir {
                        if fs::read_dir(&dir)
                            .ok()
                            .is_some_and(|mut it| it.next().is_none())
                        {
                            let _ = fs::remove_dir(&dir);
                        }
                    }
                }
            }
        }

        if touched_pages_order {
            let order_abs = self.root().join("pages").join("_order.json");
            if let Ok(raw) = fs::read_to_string(&order_abs) {
                if OrderFile::parse_str(&raw).items.is_empty() {
                    let _ = fs::remove_file(&order_abs);
                }
            }
        }

        // Clear tracked starter file list while keeping the marker file so onboarding
        // documents never reappear on future launches.
        manifest.files.clear();
        save_starter_manifest(self.state_dir(), &manifest)?;

        Ok(removed)
    }
}

fn load_starter_manifest(state_dir: &Path) -> Option<StarterSeedManifest> {
    let abs = state_dir.join(STARTER_MANIFEST_REL_PATH);
    let text = fs::read_to_string(abs).ok()?;
    serde_json::from_str(&text).ok()
}

fn save_starter_manifest(state_dir: &Path, manifest: &StarterSeedManifest) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(manifest)?;
    atomic_write_bytes(state_dir, STARTER_MANIFEST_REL_PATH, &bytes, None)?;
    Ok(())
}
