use std::collections::BTreeSet;

use chrono::{Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone};
use pulldown_cmark::{CodeBlockKind, Event, HeadingLevel, Options, Parser, Tag, TagEnd};
use serde_json::{Map as JsonMap, Value as JsonValue};
use serde_yaml_ng::{Mapping as YamlMapping, Value as YamlValue};

use crate::error::{QuietError, Result};
use crate::model::{ExtractedReminder, Frontmatter};

const EXCERPT_MAX_CHARS: usize = 300;
const EXCERPT_MAX_LINES: usize = 8;
const PREVIEW_MAX_CHARS: usize = 900;
const PREVIEW_MAX_LINES: usize = 12;

/// Extracted content and metadata from a single Markdown file.
#[derive(Debug, Clone)]
pub struct ParsedDocument {
    pub frontmatter: Frontmatter,
    pub meta_json: String,
    pub body_markdown: String,
    pub body_plain: String,
    pub first_heading: Option<String>,
    pub excerpt: String,
    pub preview_markdown: String,
    pub is_truncated: bool,
    pub char_count: usize,
    pub raw_links: Vec<(String, String)>,
    pub asset_hashes: Vec<String>,
    pub preview_images: Vec<String>,
    pub reminders: Vec<ExtractedReminder>,
}

/// Splits optional leading YAML frontmatter (`---`) from the Markdown body.
pub fn split_frontmatter(raw: &str) -> (Option<&str>, &str) {
    let content = raw.strip_prefix('\u{feff}').unwrap_or(raw);

    let after_open = if let Some(rest) = content.strip_prefix("---\r\n") {
        rest
    } else if let Some(rest) = content.strip_prefix("---\n") {
        rest
    } else {
        return (None, content);
    };

    let mut offset = 0usize;
    for line in after_open.split_inclusive('\n') {
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed == "---" {
            let yaml_part = &after_open[..offset];
            let body_start = offset + line.len();
            let body = after_open[body_start..].trim_start_matches(['\r', '\n']);
            return (Some(yaml_part), body);
        }
        offset += line.len();
    }

    // Handle closing `---` at EOF without trailing newline.
    if after_open.ends_with("\n---") {
        let idx = after_open.len() - 3;
        return (Some(&after_open[..idx - 1]), "");
    }

    (None, content)
}

/// Checks whether a document's leading YAML frontmatter block (if present) parses
/// cleanly as a YAML mapping. Returns `Some(error_message)` on syntax/type error.
pub fn validate_frontmatter_yaml(raw: &str) -> Option<String> {
    let (yaml_opt, _) = split_frontmatter(raw);
    let yaml_str = yaml_opt?;
    match serde_yaml_ng::from_str::<YamlValue>(yaml_str) {
        Ok(YamlValue::Mapping(_)) | Ok(YamlValue::Null) => None,
        Ok(_) => Some("frontmatter must be a YAML mapping (key: value)".to_string()),
        Err(err) => Some(err.to_string()),
    }
}

/// Extracts all Markdown image destination URLs (ignoring fenced/indented code blocks).
pub fn extract_image_urls(markdown: &str) -> Vec<String> {
    let mut options = Options::empty();
    options.insert(Options::ENABLE_TABLES);
    options.insert(Options::ENABLE_STRIKETHROUGH);
    options.insert(Options::ENABLE_TASKLISTS);

    let parser = Parser::new_ext(markdown, options);
    let mut urls = Vec::new();
    for event in parser {
        if let Event::Start(Tag::Image { dest_url, .. }) = event {
            let trimmed = dest_url.trim();
            if !trimmed.is_empty() {
                urls.push(trimmed.to_string());
            }
        }
    }
    urls
}

/// Parses frontmatter, plain text, excerpt, links, and asset references from Markdown.
pub fn parse_document(raw: &str) -> ParsedDocument {
    let (yaml_opt, body_markdown) = split_frontmatter(raw);
    let (frontmatter, meta_json) = match yaml_opt {
        Some(yaml_str) => parse_frontmatter_yaml(yaml_str),
        None => (Frontmatter::default(), "{}".to_string()),
    };

    let extracted = extract_markdown_features(body_markdown);
    let reminders = extract_reminders(body_markdown);

    ParsedDocument {
        frontmatter,
        meta_json,
        body_markdown: body_markdown.to_string(),
        body_plain: extracted.body_plain,
        first_heading: extracted.first_heading,
        excerpt: extracted.excerpt,
        preview_markdown: extracted.preview_markdown,
        is_truncated: extracted.is_truncated,
        char_count: extracted.char_count,
        raw_links: extracted.raw_links,
        asset_hashes: extracted.asset_hashes,
        preview_images: extracted.preview_images,
        reminders,
    }
}

fn parse_frontmatter_yaml(yaml_str: &str) -> (Frontmatter, String) {
    let parsed: std::result::Result<YamlValue, _> = serde_yaml_ng::from_str(yaml_str);
    let Ok(YamlValue::Mapping(map)) = parsed else {
        return (Frontmatter::default(), "{}".to_string());
    };

    let mut fm = Frontmatter::default();
    let mut full_json = JsonMap::new();

    for (k, v) in map {
        let Some(key) = k.as_str() else {
            continue;
        };
        let json_val = serde_json::to_value(&v).unwrap_or(JsonValue::Null);
        full_json.insert(key.to_string(), json_val.clone());

        match key {
            "id" => {
                fm.id = v
                    .as_str()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
            }
            "title" => {
                fm.title = v
                    .as_str()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
            }
            "created_at" => {
                fm.created_at = yaml_scalar_to_string(&v);
            }
            "updated_at" => {
                fm.updated_at = yaml_scalar_to_string(&v);
            }
            "tags" => {
                fm.tags = extract_tags(&v);
            }
            "agent_processed" => {
                fm.agent_processed = v.as_bool().unwrap_or(false);
            }
            other => {
                fm.extra.insert(other.to_string(), json_val);
            }
        }
    }

    let meta_json =
        serde_json::to_string(&JsonValue::Object(full_json)).unwrap_or_else(|_| "{}".to_string());
    (fm, meta_json)
}

fn yaml_scalar_to_string(v: &YamlValue) -> Option<String> {
    match v {
        YamlValue::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
        YamlValue::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn extract_tags(v: &YamlValue) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    match v {
        YamlValue::Sequence(seq) => {
            for item in seq {
                if let Some(s) = item.as_str() {
                    let trimmed = s.trim();
                    if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
                        out.push(trimmed.to_string());
                    }
                }
            }
        }
        YamlValue::String(s) => {
            for part in s.split(',') {
                let trimmed = part.trim();
                if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
                    out.push(trimmed.to_string());
                }
            }
        }
        _ => {}
    }
    out
}

struct ExtractedMarkdown {
    body_plain: String,
    first_heading: Option<String>,
    excerpt: String,
    preview_markdown: String,
    is_truncated: bool,
    char_count: usize,
    raw_links: Vec<(String, String)>,
    asset_hashes: Vec<String>,
    preview_images: Vec<String>,
}

const MAX_PREVIEW_IMAGES: usize = 6;

fn is_previewable_image_url(dest: &str) -> bool {
    let trimmed = dest.trim();
    if trimmed.is_empty() {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    lower.starts_with("assets/")
        || lower.starts_with("quiet-asset://")
        || lower.starts_with("asset://")
        || lower.starts_with("http://")
        || lower.starts_with("https://")
}

fn extract_markdown_features(markdown: &str) -> ExtractedMarkdown {
    let mut options = Options::empty();
    options.insert(Options::ENABLE_TABLES);
    options.insert(Options::ENABLE_STRIKETHROUGH);
    options.insert(Options::ENABLE_TASKLISTS);

    let parser = Parser::new_ext(markdown, options);

    let mut plain = String::with_capacity(markdown.len());
    let mut first_heading: Option<String> = None;
    let mut in_h1 = false;
    let mut h1_buf = String::new();
    let mut in_view_block = false;
    let mut view_buf = String::new();
    let mut in_image = false;
    let mut raw_links: Vec<(String, String)> = Vec::new();
    let mut asset_set: BTreeSet<String> = BTreeSet::new();
    let mut preview_images: Vec<String> = Vec::new();

    let mut link_offsets = Vec::new();
    for event in parser {
        match event {
            Event::Start(Tag::Heading {
                level: HeadingLevel::H1,
                ..
            }) => {
                if first_heading.is_none() {
                    in_h1 = true;
                    h1_buf.clear();
                }
            }
            Event::End(TagEnd::Heading(HeadingLevel::H1)) => {
                if in_h1 {
                    let trimmed = h1_buf.trim().to_string();
                    if !trimmed.is_empty() {
                        first_heading = Some(trimmed);
                    }
                    in_h1 = false;
                }
                push_newline(&mut plain);
            }
            Event::End(
                TagEnd::Paragraph
                | TagEnd::Heading(_)
                | TagEnd::Item
                | TagEnd::BlockQuote(_)
                | TagEnd::TableRow,
            ) => {
                push_newline(&mut plain);
            }
            Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(lang))) => {
                if lang.trim().eq_ignore_ascii_case("view") {
                    in_view_block = true;
                    view_buf.clear();
                }
            }
            Event::End(TagEnd::CodeBlock) => {
                if in_view_block {
                    if let Ok(YamlValue::Mapping(map)) =
                        serde_yaml_ng::from_str::<YamlValue>(&view_buf)
                    {
                        if let Some(title) = map
                            .get(YamlValue::String("title".to_string()))
                            .and_then(YamlValue::as_str)
                        {
                            plain.push_str(title.trim());
                            push_newline(&mut plain);
                        }
                    }
                    in_view_block = false;
                    view_buf.clear();
                } else {
                    push_newline(&mut plain);
                }
            }
            Event::Start(Tag::Link { dest_url, .. }) => {
                let dest = dest_url.as_ref();
                if let Some(hash) = extract_asset_hash(dest) {
                    asset_set.insert(hash);
                } else if is_internal_md_link(dest) {
                    link_offsets.push(plain.len());
                    raw_links.push((dest.to_string(), String::new()));
                }
            }
            Event::Start(Tag::Image { dest_url, .. }) => {
                in_image = true;
                let dest = dest_url.trim();
                if let Some(hash) = extract_asset_hash(dest) {
                    asset_set.insert(hash);
                }
                if is_previewable_image_url(dest)
                    && preview_images.len() < MAX_PREVIEW_IMAGES
                    && !preview_images.iter().any(|u| u == dest)
                {
                    preview_images.push(dest.to_string());
                }
            }
            Event::End(TagEnd::Image) => {
                in_image = false;
            }
            Event::Text(text) => {
                if in_view_block {
                    view_buf.push_str(&text);
                } else if !in_image {
                    if in_h1 {
                        h1_buf.push_str(&text);
                    }
                    plain.push_str(&text);
                }
            }
            Event::Code(code) => {
                if !in_image {
                    if in_h1 {
                        h1_buf.push_str(&code);
                    }
                    plain.push_str(&code);
                }
            }
            Event::SoftBreak | Event::HardBreak if !in_view_block && !in_image => {
                push_newline(&mut plain);
            }
            _ => {}
        }
    }

    // Derive context from rendered text so URLs, IDs and formatting never appear in a backlink.
    let mut lines = plain.split_inclusive('\n');
    let mut line = "";
    let mut end = 0;
    for ((_, context), offset) in raw_links.iter_mut().zip(link_offsets) {
        while end <= offset {
            let Some(next) = lines.next() else { break };
            line = next;
            end += line.len();
        }
        if offset < end {
            *context = truncate_chars(line.trim(), 120);
        }
    }

    // Also scan non-code markdown lines for `[[wiki links]]` with line context,
    // skipping fenced code blocks (e.g. Bash `[[ ... ]]` or TOML `[[section]]`).
    let mut active_fence: Option<(char, usize)> = None;
    for line in markdown.lines() {
        let trimmed = line.trim_start();
        if let Some((fence_ch, fence_len)) = active_fence {
            let count = trimmed.chars().take_while(|&c| c == fence_ch).count();
            if count >= fence_len && trimmed[count..].trim().is_empty() {
                active_fence = None;
            }
            continue;
        }
        if let Some(first) = trimmed.chars().next() {
            if first == '`' || first == '~' {
                let count = trimmed.chars().take_while(|&c| c == first).count();
                if count >= 3 {
                    active_fence = Some((first, count));
                    continue;
                }
            }
        }

        let mut cursor = line;
        while let Some(open) = cursor.find("[[") {
            let after_open = &cursor[open + 2..];
            let Some(close) = after_open.find("]]") else {
                break;
            };
            let target_raw = after_open[..close].trim();
            let target = target_raw.split('|').next().unwrap_or(target_raw).trim();
            if !target.is_empty() {
                let context = truncate_chars(line.trim(), 120);
                raw_links.push((target.to_string(), context));
            }
            cursor = &after_open[close + 2..];
        }
    }

    let body_plain = normalize_plain_lines(&plain);
    let char_count = body_plain.chars().filter(|c| !c.is_whitespace()).count();
    let (excerpt, is_truncated) = build_excerpt(&body_plain);
    let preview_markdown = build_preview_markdown(markdown);

    ExtractedMarkdown {
        body_plain,
        first_heading,
        excerpt,
        preview_markdown,
        is_truncated,
        char_count,
        raw_links,
        asset_hashes: asset_set.into_iter().collect(),
        preview_images,
    }
}

fn push_newline(buf: &mut String) {
    if !buf.ends_with('\n') && !buf.is_empty() {
        buf.push('\n');
    }
}

fn normalize_plain_lines(input: &str) -> String {
    let mut lines = Vec::new();
    let mut prev_empty = true;
    for raw_line in input.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            if !prev_empty {
                lines.push(String::new());
                prev_empty = true;
            }
        } else {
            lines.push(trimmed.to_string());
            prev_empty = false;
        }
    }
    while lines.last().is_some_and(String::is_empty) {
        lines.pop();
    }
    lines.join("\n")
}

/// Computes a pre-rendered plain-text excerpt adhering to DESIGN.md §3.3 (300 chars)
/// and §7.1 (entries <= 8 lines display in full; longer entries show fade + expand).
fn build_excerpt(body_plain: &str) -> (String, bool) {
    let all_lines: Vec<&str> = body_plain.lines().collect();
    let mut out = String::new();
    let mut char_total = 0usize;
    let mut truncated = false;

    for (idx, line) in all_lines.iter().enumerate() {
        if idx >= EXCERPT_MAX_LINES {
            truncated = true;
            break;
        }
        if idx > 0 {
            if char_total + 1 > EXCERPT_MAX_CHARS {
                truncated = true;
                break;
            }
            out.push('\n');
            char_total += 1;
        }

        let line_chars = line.chars().count();
        if char_total + line_chars > EXCERPT_MAX_CHARS {
            let remaining = EXCERPT_MAX_CHARS.saturating_sub(char_total);
            out.push_str(&truncate_chars(line, remaining));
            truncated = true;
            break;
        }
        out.push_str(line);
        char_total += line_chars;
    }

    (out.trim_end().to_string(), truncated)
}

/// Builds a bounded Markdown slice for rich lightweight previews in list/card views.
/// Preserves headings, inline marks, lists, task checkboxes, blockquotes, callouts,
/// and fenced code blocks while stripping standalone image lines (rendered via `images`)
/// and declarative `view` blocks, and cleanly closing any truncated code fence.
fn build_preview_markdown(body_markdown: &str) -> String {
    let mut out_lines: Vec<String> = Vec::new();
    let mut content_lines = 0usize;
    let mut char_total = 0usize;
    let mut prev_blank = true;
    let mut saw_first_non_empty = false;

    // Active fenced code block state: (fence_char, fence_len, is_view_block)
    let mut active_fence: Option<(char, usize, bool)> = None;

    for raw_line in body_markdown.lines() {
        let line = raw_line.trim_end_matches('\r');
        let trimmed = line.trim();

        if let Some((fence_ch, fence_len, is_view)) = active_fence {
            let trimmed_start = line.trim_start();
            let count = trimmed_start.chars().take_while(|&c| c == fence_ch).count();
            let is_closing = count >= fence_len && trimmed_start[count..].trim().is_empty();
            if is_closing {
                active_fence = None;
                if !is_view {
                    out_lines.push(line.to_string());
                    prev_blank = false;
                }
                continue;
            }
            if is_view {
                continue;
            }
            if content_lines >= PREVIEW_MAX_LINES {
                break;
            }
            let line_chars = line.chars().count();
            if char_total + line_chars > PREVIEW_MAX_CHARS && content_lines > 0 {
                break;
            }
            out_lines.push(line.to_string());
            content_lines += 1;
            char_total += line_chars + 1;
            prev_blank = false;
            continue;
        }

        if trimmed.is_empty() {
            if !prev_blank && !out_lines.is_empty() {
                out_lines.push(String::new());
                prev_blank = true;
            }
            continue;
        }

        // Check for opening fenced code block (` ``` ` or `~~~`).
        let trimmed_start = line.trim_start();
        if let Some(first_ch) = trimmed_start.chars().next() {
            if first_ch == '`' || first_ch == '~' {
                let count = trimmed_start.chars().take_while(|&c| c == first_ch).count();
                if count >= 3 {
                    let info = trimmed_start[count..].trim();
                    let is_view = info.eq_ignore_ascii_case("view");
                    if is_view {
                        active_fence = Some((first_ch, count, true));
                        continue;
                    }
                    if content_lines >= PREVIEW_MAX_LINES || char_total >= PREVIEW_MAX_CHARS {
                        break;
                    }
                    active_fence = Some((first_ch, count, false));
                    saw_first_non_empty = true;
                    out_lines.push(line.to_string());
                    char_total += line.chars().count() + 1;
                    prev_blank = false;
                    continue;
                }
            }
        }

        // Skip standalone image lines (rendered via `DocumentRecord.images` thumbnails).
        if is_standalone_image_line(trimmed) {
            continue;
        }

        // Do not charge a leading `# Title` line against the preview body line budget so
        // hiding it via `hideLeadingHeading` still leaves a full preview.
        let is_leading_h1 = !saw_first_non_empty
            && trimmed.starts_with("# ")
            && trimmed[2..].trim().chars().next().is_some();
        saw_first_non_empty = true;

        if !is_leading_h1 && content_lines >= PREVIEW_MAX_LINES {
            break;
        }

        let line_chars = line.chars().count();
        if !is_leading_h1 && char_total + line_chars > PREVIEW_MAX_CHARS {
            if content_lines == 0 {
                let remaining = PREVIEW_MAX_CHARS.saturating_sub(char_total).max(160);
                out_lines.push(truncate_chars(line, remaining));
            }
            break;
        }

        out_lines.push(line.to_string());
        if !is_leading_h1 {
            content_lines += 1;
            char_total += line_chars + 1;
        }
        prev_blank = false;
    }

    // If we stopped inside a non-view fenced code block, close the fence cleanly.
    if let Some((fence_ch, fence_len, false)) = active_fence {
        let closing: String = std::iter::repeat_n(fence_ch, fence_len).collect();
        out_lines.push(closing);
    }

    while out_lines.last().is_some_and(|l| l.trim().is_empty()) {
        out_lines.pop();
    }

    out_lines.join("\n")
}

/// Returns true if a trimmed line consists solely of Markdown image syntax
/// (`![alt](url)` with optional `{...}` Quiet layout attributes).
fn is_standalone_image_line(trimmed: &str) -> bool {
    let mut rest = trimmed;
    let mut matched = false;
    while !rest.is_empty() {
        let Some(after_bang) = rest.strip_prefix("![") else {
            return false;
        };
        let Some(alt_end) = after_bang.find("](") else {
            return false;
        };
        let after_paren = &after_bang[alt_end + 2..];
        let mut depth = 1usize;
        let mut close_idx = None;
        for (idx, ch) in after_paren.char_indices() {
            match ch {
                '(' => depth += 1,
                ')' => {
                    depth -= 1;
                    if depth == 0 {
                        close_idx = Some(idx);
                        break;
                    }
                }
                _ => {}
            }
        }
        let Some(end_paren) = close_idx else {
            return false;
        };
        rest = &after_paren[end_paren + 1..];
        // Consume optional `{width=...}` / `{align=...}` attribute suffix.
        if let Some(after_brace) = rest.strip_prefix('{') {
            if let Some(close_brace) = after_brace.find('}') {
                rest = &after_brace[close_brace + 1..];
            }
        }
        rest = rest.trim_start();
        matched = true;
    }
    matched
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    s.chars().take(max_chars).collect()
}

fn is_internal_md_link(dest: &str) -> bool {
    let lower = dest.to_ascii_lowercase();
    if lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:")
        || lower.starts_with('#')
    {
        return false;
    }
    lower.ends_with(".md") || lower.contains(".md#")
}

fn extract_asset_hash(dest: &str) -> Option<String> {
    let cleaned = dest.split(['?', '#']).next().unwrap_or(dest);
    let after_prefix = if let Some(rest) = cleaned.strip_prefix("asset://localhost/") {
        rest
    } else {
        let idx = cleaned.find("assets/")?;
        &cleaned[idx + "assets/".len()..]
    };

    let filename = after_prefix.rsplit('/').next()?;
    let stem = filename.split('.').next()?;
    if stem.len() == 64 && stem.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(stem.to_ascii_lowercase())
    } else {
        None
    }
}

/// Serializes frontmatter and body into clean human-readable Markdown.
pub fn render_document(fm: &Frontmatter, body: &str) -> Result<String> {
    let mut map = YamlMapping::new();

    if let Some(id) = &fm.id {
        map.insert(
            YamlValue::String("id".to_string()),
            YamlValue::String(id.clone()),
        );
    }
    if let Some(title) = &fm.title {
        map.insert(
            YamlValue::String("title".to_string()),
            YamlValue::String(title.clone()),
        );
    }
    if let Some(created_at) = &fm.created_at {
        map.insert(
            YamlValue::String("created_at".to_string()),
            YamlValue::String(created_at.clone()),
        );
    }
    if let Some(updated_at) = &fm.updated_at {
        map.insert(
            YamlValue::String("updated_at".to_string()),
            YamlValue::String(updated_at.clone()),
        );
    }
    if !fm.tags.is_empty() {
        let seq = fm
            .tags
            .iter()
            .map(|t| YamlValue::String(t.clone()))
            .collect();
        map.insert(
            YamlValue::String("tags".to_string()),
            YamlValue::Sequence(seq),
        );
    }
    if fm.agent_processed {
        map.insert(
            YamlValue::String("agent_processed".to_string()),
            YamlValue::Bool(true),
        );
    }

    let mut extra_keys: Vec<&String> = fm.extra.keys().collect();
    extra_keys.sort();
    for key in extra_keys {
        if let Some(val) = fm.extra.get(key) {
            let yaml_val: YamlValue = serde_yaml_ng::to_value(val)?;
            map.insert(YamlValue::String(key.clone()), yaml_val);
        }
    }

    let yaml = serde_yaml_ng::to_string(&YamlValue::Mapping(map))?;
    let yaml_clean = yaml.trim_start_matches("---\n").trim_end();

    let mut out = String::with_capacity(yaml_clean.len() + body.len() + 16);
    out.push_str("---\n");
    out.push_str(yaml_clean);
    out.push_str("\n---\n\n");
    out.push_str(body.trim_start_matches('\n'));
    if !out.ends_with('\n') {
        out.push('\n');
    }
    Ok(out)
}

/// Updates `agent_processed: true` in a Markdown document while preserving the body verbatim.
pub fn set_agent_processed(raw: &str, fallback_id: &str, now_rfc3339: &str) -> Result<String> {
    let (yaml_opt, body) = split_frontmatter(raw);
    let mut fm = match yaml_opt {
        Some(y) => parse_frontmatter_yaml(y).0,
        None => Frontmatter::default(),
    };
    if fm.id.is_none() {
        fm.id = Some(fallback_id.to_string());
    }
    fm.updated_at = Some(now_rfc3339.to_string());
    fm.agent_processed = true;
    render_document(&fm, body)
}

/// Frontmatter keys modelled by [`Frontmatter`] itself; they have dedicated
/// update paths and cannot be set through [`set_frontmatter_fields`].
pub const RESERVED_FRONTMATTER_KEYS: [&str; 6] = [
    "id",
    "title",
    "created_at",
    "updated_at",
    "tags",
    "agent_processed",
];

/// Sets (or, for `null` values, removes) extra frontmatter fields while keeping
/// the body verbatim. Used for page properties such as per-page display
/// settings; `updated_at` is left alone because the content did not change.
pub fn set_frontmatter_fields(
    raw: &str,
    fallback_id: &str,
    fields: &JsonMap<String, JsonValue>,
) -> Result<String> {
    for key in fields.keys() {
        if key.trim().is_empty() || RESERVED_FRONTMATTER_KEYS.contains(&key.as_str()) {
            return Err(QuietError::InvalidInput(format!(
                "frontmatter field `{key}` cannot be set as a property"
            )));
        }
    }
    let (yaml_opt, body) = split_frontmatter(raw);
    let mut fm = match yaml_opt {
        Some(y) => parse_frontmatter_yaml(y).0,
        None => Frontmatter::default(),
    };
    if fm.id.is_none() {
        fm.id = Some(fallback_id.to_string());
    }
    for (key, value) in fields {
        if value.is_null() {
            fm.extra.remove(key);
        } else {
            fm.extra.insert(key.clone(), value.clone());
        }
    }
    render_document(&fm, body)
}

/// Atomically replaces or appends a fenced ```` ```view ```` block matching `view_id`,
/// leaving all surrounding human-written Markdown untouched (DESIGN.md §5.2).
pub fn upsert_view_block(raw: &str, view_id: &str, payload: &str) -> Result<String> {
    let trimmed_id = view_id.trim();
    if trimmed_id.is_empty() {
        return Err(QuietError::InvalidInput(
            "view_id cannot be empty".to_string(),
        ));
    }

    let parsed: YamlValue = serde_yaml_ng::from_str(payload).map_err(|e| {
        QuietError::InvalidInput(format!("view payload must be valid YAML or JSON: {e}"))
    })?;
    let mut map = match parsed {
        YamlValue::Mapping(m) => m,
        _ => {
            return Err(QuietError::InvalidInput(
                "view payload must be a YAML/JSON object".to_string(),
            ))
        }
    };

    let id_key = YamlValue::String("id".to_string());
    if let Some(existing_id) = map.get(&id_key).and_then(YamlValue::as_str) {
        if existing_id.trim() != trimmed_id {
            return Err(QuietError::InvalidInput(format!(
                "payload id '{existing_id}' does not match --view-id '{trimmed_id}'"
            )));
        }
    } else {
        map.insert(id_key, YamlValue::String(trimmed_id.to_string()));
    }

    let serialized = serde_yaml_ng::to_string(&YamlValue::Mapping(map))?;
    let yaml_body = serialized.trim_start_matches("---\n").trim_end();
    let replacement = format!("```view\n{yaml_body}\n```");

    if let Some((start, end)) = find_view_block_span(raw, trimmed_id) {
        let mut updated = String::with_capacity(raw.len() + replacement.len());
        updated.push_str(&raw[..start]);
        updated.push_str(&replacement);
        updated.push_str(&raw[end..]);
        return Ok(updated);
    }

    let mut updated = raw.to_string();
    if !updated.ends_with('\n') && !updated.is_empty() {
        updated.push('\n');
    }
    if !updated.is_empty() && !updated.ends_with("\n\n") {
        updated.push('\n');
    }
    updated.push_str(&replacement);
    updated.push('\n');
    Ok(updated)
}

fn find_view_block_span(raw: &str, target_view_id: &str) -> Option<(usize, usize)> {
    let mut offset = 0usize;
    let mut block_start: Option<usize> = None;
    let mut content_start = 0usize;

    for line in raw.split_inclusive('\n') {
        let trimmed = line.trim();
        match block_start {
            None => {
                if trimmed == "```view" || trimmed.starts_with("```view ") {
                    block_start = Some(offset);
                    content_start = offset + line.len();
                }
            }
            Some(start) => {
                if trimmed == "```" {
                    let block_body = &raw[content_start..offset];
                    if let Ok(YamlValue::Mapping(map)) =
                        serde_yaml_ng::from_str::<YamlValue>(block_body)
                    {
                        if map
                            .get(YamlValue::String("id".to_string()))
                            .and_then(YamlValue::as_str)
                            .is_some_and(|id| id.trim() == target_view_id)
                        {
                            let end = offset + line.trim_end_matches(['\r', '\n']).len();
                            return Some((start, end));
                        }
                    }
                    block_start = None;
                }
            }
        }
        offset += line.len();
    }

    None
}

/// Extracts all reminder tokens `@(YYYY-MM-DD [HH:mm] !)` and manually dismissed
/// tokens `@(YYYY-MM-DD [HH:mm] !x)` from Markdown prose, ignoring fenced code
/// blocks and inline backtick spans.
///
/// Plain dates without `!` (e.g. `@(2026-12-05)` or `@(2026-12-05 16:30)`) are ignored.
/// Reminders inside a checked Markdown task item (`- [x] ...`) or marked with `!x`
/// are flagged `is_done = true`. Reminders on any Markdown task line (`- [ ]` / `- [x]`)
/// are flagged `is_todo = true`.
pub fn extract_reminders(body_markdown: &str) -> Vec<ExtractedReminder> {
    let mut out = Vec::new();
    let mut in_fence: Option<char> = None;

    for (idx, line) in body_markdown.lines().enumerate() {
        let trimmed = line.trim_start();
        if let Some(fence_ch) = in_fence {
            if is_fence_close(trimmed, fence_ch) {
                in_fence = None;
            }
            continue;
        }
        if let Some(fence_ch) = detect_fence_open(trimmed) {
            in_fence = Some(fence_ch);
            continue;
        }

        let is_checked = is_checked_task_line(trimmed);
        let is_todo = is_task_line(trimmed);
        let tokens = scan_reminder_tokens_in_line(line);
        if tokens.is_empty() {
            continue;
        }

        let snippet = build_reminder_snippet(trimmed);
        for (raw_token, fire_at_ms, token_dismissed) in tokens {
            out.push(ExtractedReminder {
                line_no: idx + 1,
                raw_token,
                fire_at_ms,
                snippet: snippet.clone(),
                is_done: is_checked || token_dismissed,
                is_todo,
            });
        }
    }

    out
}

fn detect_fence_open(trimmed: &str) -> Option<char> {
    if trimmed.starts_with("```") {
        Some('`')
    } else if trimmed.starts_with("~~~") {
        Some('~')
    } else {
        None
    }
}

fn is_fence_close(trimmed: &str, fence_ch: char) -> bool {
    let mut count = 0usize;
    for ch in trimmed.chars() {
        if ch == fence_ch {
            count += 1;
        } else if ch.is_whitespace() {
            continue;
        } else {
            return false;
        }
    }
    count >= 3
}

fn is_task_line(trimmed: &str) -> bool {
    let bytes = trimmed.as_bytes();
    if bytes.len() < 6 {
        return false;
    }
    let marker = bytes[0];
    if marker != b'-' && marker != b'*' && marker != b'+' {
        return false;
    }
    bytes[1] == b' '
        && bytes[2] == b'['
        && (bytes[3] == b' ' || bytes[3] == b'x' || bytes[3] == b'X')
        && bytes[4] == b']'
        && bytes[5].is_ascii_whitespace()
}

fn is_checked_task_line(trimmed: &str) -> bool {
    let bytes = trimmed.as_bytes();
    if bytes.len() < 6 {
        return false;
    }
    let marker = bytes[0];
    if marker != b'-' && marker != b'*' && marker != b'+' {
        return false;
    }
    bytes[1] == b' '
        && bytes[2] == b'['
        && (bytes[3] == b'x' || bytes[3] == b'X')
        && bytes[4] == b']'
        && bytes[5].is_ascii_whitespace()
}

fn build_reminder_snippet(trimmed: &str) -> String {
    let mut s = trimmed;
    for prefix in [
        "- [x] ", "- [X] ", "- [ ] ", "* [x] ", "* [X] ", "* [ ] ", "+ [x] ", "+ [X] ", "+ [ ] ",
        "- ", "* ", "+ ", "> ",
    ] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest.trim_start();
            break;
        }
    }

    // Strip `@(...)` reminder tokens so notification body shows clean human text.
    let mut cleaned = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'@' && i + 1 < bytes.len() && bytes[i + 1] == b'(' {
            if let Some(rel_end) = s[i + 2..].find(')') {
                let candidate = &s[i..i + 2 + rel_end + 1];
                if parse_reminder_token(candidate).is_some() {
                    i += 2 + rel_end + 1;
                    continue;
                }
            }
        }
        let ch = s[i..].chars().next().unwrap();
        cleaned.push(ch);
        i += ch.len_utf8();
    }

    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let final_text = if collapsed.is_empty() {
        trimmed.to_string()
    } else {
        collapsed
    };
    final_text.chars().take(140).collect()
}

fn scan_reminder_tokens_in_line(line: &str) -> Vec<(String, i64, bool)> {
    let mut out = Vec::new();
    let bytes = line.as_bytes();
    let mut i = 0usize;
    let mut in_code = false;

    while i < bytes.len() {
        if bytes[i] == b'`' {
            in_code = !in_code;
            i += 1;
            continue;
        }
        if !in_code && bytes[i] == b'@' && i + 1 < bytes.len() && bytes[i + 1] == b'(' {
            if let Some(rel_end) = line[i + 2..].find(')') {
                let end = i + 2 + rel_end + 1;
                let candidate = &line[i..end];
                if let Some((fire_at_ms, dismissed)) = parse_reminder_token_with_state(candidate) {
                    out.push((candidate.to_string(), fire_at_ms, dismissed));
                    i = end;
                    continue;
                }
            }
        }
        i += 1;
    }

    out
}

/// Parses `@(YYYY-MM-DD !)`, `@(YYYY-MM-DD HH:mm !)`, `@(YYYY-MM-DD !x)`, or
/// `@(YYYY-MM-DD HH:mm !x)` into `(local Unix epoch ms, dismissed)`.
/// Returns `None` for plain dates without `!` or malformed timestamps.
pub fn parse_reminder_token_with_state(token: &str) -> Option<(i64, bool)> {
    let inner = token.strip_prefix("@(")?.strip_suffix(')')?;
    let (without_bang, dismissed) = if let Some(rest) = inner.strip_suffix(" !x") {
        (rest, true)
    } else {
        let rest = inner.strip_suffix(" !")?;
        (rest, false)
    };
    let mut parts = without_bang.split(' ');
    let date_part = parts.next()?;
    let time_part = parts.next();
    if parts.next().is_some() {
        return None;
    }

    let date = NaiveDate::parse_from_str(date_part, "%Y-%m-%d").ok()?;
    let time = match time_part {
        Some(t) => NaiveTime::parse_from_str(t, "%H:%M").ok()?,
        None => NaiveTime::from_hms_opt(9, 0, 0)?,
    };

    let naive = NaiveDateTime::new(date, time);
    let local_dt = Local
        .from_local_datetime(&naive)
        .earliest()
        .or_else(|| Local.from_local_datetime(&naive).latest())?;
    Some((local_dt.timestamp_millis(), dismissed))
}

/// Parses `@(YYYY-MM-DD !)` / `@(YYYY-MM-DD HH:mm !)` (and `!x` dismissed variants)
/// into local Unix epoch milliseconds.
/// Returns `None` for plain dates without `!` or malformed timestamps.
pub fn parse_reminder_token(token: &str) -> Option<i64> {
    parse_reminder_token_with_state(token).map(|(ms, _)| ms)
}

#[cfg(test)]
mod reminder_tests {
    use super::*;

    #[test]
    fn extracts_active_and_done_reminders_skipping_code_and_plain_dates() {
        let md = "\
# Tasks

- [ ] Ship Phase 3 @(2026-12-05 16:30 !)
- [x] Already done @(2026-12-04 09:00 !)
Plain date @(2026-12-06) should be ignored.
Inline code `@(2026-12-05 10:00 !)` should be ignored.

```md
@(2026-12-05 11:00 !)
```

All day reminder @(2026-12-07 !)
Manually dismissed @(2026-12-08 10:00 !x)
";
        let reminders = extract_reminders(md);
        assert_eq!(reminders.len(), 4);

        assert_eq!(reminders[0].line_no, 3);
        assert_eq!(reminders[0].raw_token, "@(2026-12-05 16:30 !)");
        assert_eq!(reminders[0].snippet, "Ship Phase 3");
        assert!(!reminders[0].is_done);
        assert!(reminders[0].is_todo);

        assert_eq!(reminders[1].line_no, 4);
        assert_eq!(reminders[1].raw_token, "@(2026-12-04 09:00 !)");
        assert_eq!(reminders[1].snippet, "Already done");
        assert!(reminders[1].is_done);
        assert!(reminders[1].is_todo);

        assert_eq!(reminders[2].line_no, 12);
        assert_eq!(reminders[2].raw_token, "@(2026-12-07 !)");
        assert_eq!(reminders[2].snippet, "All day reminder");
        assert!(!reminders[2].is_done);
        assert!(!reminders[2].is_todo);
        assert!(reminders[2].fire_at_ms > reminders[0].fire_at_ms);

        assert_eq!(reminders[3].line_no, 13);
        assert_eq!(reminders[3].raw_token, "@(2026-12-08 10:00 !x)");
        assert_eq!(reminders[3].snippet, "Manually dismissed");
        assert!(reminders[3].is_done);
        assert!(!reminders[3].is_todo);
    }
}
