//! Workspace integrity checks (`quiet check`).
//!
//! Audits `thread/` and `pages/` on disk against Quiet's storage contracts so
//! users and external AI agents can verify bulk imports (e.g. from Notion or
//! Obsidian) and fix structural or reference issues before opening the app.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

use crate::error::Result;
use crate::frontmatter::{extract_image_urls, parse_document, validate_frontmatter_yaml};
use crate::fs_atomic::normalize_rel_path;
use crate::workspace::{
    is_hidden_or_temp, resolve_doc_id, resolve_link_target, resolve_title, Workspace,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrphanDirIssue {
    /// Directory under `pages/` that contains Markdown files without a sibling `<dir>.md`.
    pub dir_rel_path: String,
    /// Companion container page path Quiet expects for child pages to nest properly.
    pub missing_parent_page: String,
    /// Number of Markdown files directly or transitively under this directory.
    pub descendant_md_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrokenAssetIssue {
    pub rel_path: String,
    pub target: String,
    /// Either `"non_canonical_path"` (not under `assets/`) or `"missing_asset_file"`.
    pub reason: String,
    pub hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrokenLinkIssue {
    pub rel_path: String,
    pub target: String,
    pub hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FrontmatterIssue {
    pub rel_path: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceCheckReport {
    pub ok: bool,
    pub workspace_path: String,
    pub scanned_files: usize,
    pub indexed_files: usize,
    pub index_out_of_sync: bool,
    pub orphan_dirs: Vec<OrphanDirIssue>,
    pub broken_assets: Vec<BrokenAssetIssue>,
    pub broken_links: Vec<BrokenLinkIssue>,
    pub invalid_frontmatter: Vec<FrontmatterIssue>,
}

impl Workspace {
    /// Runs a read-only audit of the workspace against Quiet's storage contracts.
    pub fn check(&self) -> Result<WorkspaceCheckReport> {
        let discovered = self.scan_all_markdown_files()?;
        let existing_hashes = self.all_indexed_path_hashes()?;

        let index_out_of_sync = existing_hashes.len() != discovered.len()
            || discovered.iter().any(|f| {
                existing_hashes
                    .get(&f.rel_path)
                    .is_none_or(|h| h != &f.content_hash)
            });

        // Pass 1: parse all files and build lookup tables matching `prepare_batch`.
        let mut path_to_id: HashMap<String, String> = HashMap::with_capacity(discovered.len());
        let mut title_to_id: HashMap<String, String> = HashMap::with_capacity(discovered.len());
        let mut stem_to_id: HashMap<String, String> = HashMap::with_capacity(discovered.len());
        let mut parsed_files = Vec::with_capacity(discovered.len());
        let mut invalid_frontmatter = Vec::new();

        for file in &discovered {
            let raw = String::from_utf8_lossy(&file.bytes);
            if let Some(err) = validate_frontmatter_yaml(&raw) {
                invalid_frontmatter.push(FrontmatterIssue {
                    rel_path: file.rel_path.clone(),
                    error: err,
                });
            }
            let parsed = parse_document(&raw);
            let id = resolve_doc_id(&parsed.frontmatter, &file.rel_path, file.kind);
            let title = resolve_title(&parsed, &file.rel_path, file.kind);

            path_to_id.insert(file.rel_path.clone(), id.clone());
            if !title.is_empty() {
                title_to_id.insert(title.to_lowercase(), id.clone());
            }
            if let Some(stem) = Path::new(&file.rel_path)
                .file_stem()
                .and_then(|s| s.to_str())
            {
                stem_to_id.insert(stem.to_lowercase(), id.clone());
            }

            parsed_files.push((file.rel_path.clone(), parsed));
        }

        let known_ids: std::collections::HashSet<_> = path_to_id.values().collect();
        // Pass 2: validate image asset references and internal links.
        let mut broken_assets = Vec::new();
        let mut broken_links = Vec::new();

        for (rel_path, parsed) in &parsed_files {
            for img_url in extract_image_urls(&parsed.body_markdown) {
                if let Some(issue) = self.check_image_target(rel_path, &img_url) {
                    broken_assets.push(issue);
                }
            }

            for (target, _ctx) in &parsed.raw_links {
                if resolve_link_target(target, &path_to_id, &title_to_id, &stem_to_id)
                    .is_none_or(|id| !known_ids.contains(&id))
                {
                    let hint = if target.contains('%') {
                        "URL-decode path, strip Notion 32-hex IDs, and use a clean workspace path (e.g. pages/Title.md) or [[Title]].".to_string()
                    } else {
                        "Target page not found in workspace; verify path or [[Title]].".to_string()
                    };
                    broken_links.push(BrokenLinkIssue {
                        rel_path: rel_path.clone(),
                        target: target.clone(),
                        hint,
                    });
                }
            }
        }

        // Pass 3: detect orphan directories under `pages/` missing a companion `<dir>.md`.
        let orphan_dirs = self.find_orphan_page_dirs();

        let ok = !index_out_of_sync
            && orphan_dirs.is_empty()
            && broken_assets.is_empty()
            && broken_links.is_empty()
            && invalid_frontmatter.is_empty();

        Ok(WorkspaceCheckReport {
            ok,
            workspace_path: self.root().to_string_lossy().into_owned(),
            scanned_files: discovered.len(),
            indexed_files: existing_hashes.len(),
            index_out_of_sync,
            orphan_dirs,
            broken_assets,
            broken_links,
            invalid_frontmatter,
        })
    }

    fn check_image_target(&self, doc_rel_path: &str, raw_url: &str) -> Option<BrokenAssetIssue> {
        let trimmed = raw_url.trim();
        let lower = trimmed.to_ascii_lowercase();
        let is_quiet_asset_http = lower.starts_with("http://quiet-asset.localhost/")
            || lower.starts_with("https://quiet-asset.localhost/");
        if !is_quiet_asset_http
            && (lower.starts_with("http://")
                || lower.starts_with("https://")
                || lower.starts_with("data:"))
        {
            return None;
        }

        let cleaned = trimmed.split(['?', '#']).next().unwrap_or(trimmed);
        let asset_rel = if let Some(rest) = cleaned
            .strip_prefix("quiet-asset://localhost/")
            .or_else(|| cleaned.strip_prefix("http://quiet-asset.localhost/"))
            .or_else(|| cleaned.strip_prefix("https://quiet-asset.localhost/"))
        {
            let rest = rest.trim_start_matches('/');
            if rest.starts_with("assets/") {
                rest.to_string()
            } else {
                format!("assets/{rest}")
            }
        } else if let Some(rest) = cleaned.strip_prefix("asset://localhost/") {
            let rest = rest.trim_start_matches('/');
            if rest.starts_with("assets/") {
                rest.to_string()
            } else {
                format!("assets/{rest}")
            }
        } else if cleaned.starts_with("assets/") {
            cleaned.to_string()
        } else {
            return Some(BrokenAssetIssue {
                rel_path: doc_rel_path.to_string(),
                target: raw_url.to_string(),
                reason: "non_canonical_path".to_string(),
                hint: "Quiet desktop only renders local images under assets/<blake3[..2]>/<blake3>.<ext>. Ingest the file with `quiet asset add <file> --json` and replace the URL with the returned `rel_path`.".to_string(),
            });
        };

        let exists = self
            .resolve_asset_path(&asset_rel)
            .is_ok_and(|abs| abs.is_file());
        if !exists {
            return Some(BrokenAssetIssue {
                rel_path: doc_rel_path.to_string(),
                target: raw_url.to_string(),
                reason: "missing_asset_file".to_string(),
                hint: format!(
                    "Referenced asset `{asset_rel}` does not exist on disk. Re-ingest with `quiet asset add <file>`."
                ),
            });
        }
        None
    }

    fn find_orphan_page_dirs(&self) -> Vec<OrphanDirIssue> {
        let pages_root = self.root().join("pages");
        if !pages_root.is_dir() {
            return Vec::new();
        }

        // Count Markdown descendants per ancestor directory under `pages/`.
        let mut dir_counts: BTreeMap<String, usize> = BTreeMap::new();
        let mut existing_md_paths: BTreeSet<String> = BTreeSet::new();

        for entry in WalkDir::new(&pages_root)
            .follow_links(false)
            .into_iter()
            .flatten()
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("md") || is_hidden_or_temp(path) {
                continue;
            }
            let Ok(rel) = normalize_rel_path(self.root(), path) else {
                continue;
            };
            existing_md_paths.insert(rel.clone());

            let mut cur = Path::new(&rel).parent();
            while let Some(dir) = cur {
                let dir_str = dir.to_string_lossy();
                if dir_str.is_empty() || dir_str == "pages" {
                    break;
                }
                *dir_counts.entry(dir_str.into_owned()).or_insert(0) += 1;
                cur = dir.parent();
            }
        }

        dir_counts
            .into_iter()
            .filter_map(|(dir_rel, count)| {
                let expected_parent = format!("{dir_rel}.md");
                if existing_md_paths.contains(&expected_parent)
                    || self.root().join(&expected_parent).is_file()
                {
                    None
                } else {
                    Some(OrphanDirIssue {
                        dir_rel_path: dir_rel,
                        missing_parent_page: expected_parent,
                        descendant_md_count: count,
                    })
                }
            })
            .collect()
    }
}
