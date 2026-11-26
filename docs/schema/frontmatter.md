# Document Frontmatter & View Block Schema

This schema summarizes the file-level contracts defined in `docs/DESIGN.md` §3.1–3.2.

## Frontmatter Fields (YAML)

All Markdown files under `stream/` and `pages/` may start with an optional YAML frontmatter block delimited by `---`.

| Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `id` | `string` (ULID) | Recommended | Globally unique immutable document ID preserved across renames and moves from `stream/` to `pages/`. |
| `title` | `string` | Optional | Explicit display title. Falls back to first Markdown `# Heading` or filename stem (for `pages/`). |
| `created_at` | `string` (RFC 3339) | Optional | Creation timestamp. Falls back to ULID timestamp or file mtime. |
| `updated_at` | `string` (RFC 3339) | Optional | Last modified timestamp. Falls back to `created_at` or file mtime. |
| `tags` | `string[]` | Optional | Flat list of tags (indexed in FTS5 `tags_text`). |
| `agent_processed` | `boolean` | Optional | Set to `true` by external AI agents via `quiet mark-processed`. Defaults to `false`. |

All additional YAML keys are preserved verbatim in the file and stored in SQLite `documents.meta_json` for querying and future `view` blocks.

## Directory Ordering (`_order.json`)

Each directory under `pages/` (including `pages/` itself) may contain an optional `_order.json` file containing an ordered JSON array of child filenames (with or without `.md` extension):

```json
[
  "Chapter-01-Observatory.md",
  "Characters-and-Foreshadowing.md"
]
```

Entries not listed in `_order.json` appear after listed entries in case-insensitive alphabetical order.

## Declarative `view` Code Block (M2 Renderer / M1 CLI Upsert)

A ` ```view ` fenced code block embeds a YAML payload with at least an `id` field:

```yaml
id: character-status
title: Core Character Status
layout: table
updated_by: agent
columns:
  - key: name
    label: Character
    type: text
    width: 140
  - key: faction
    label: Faction
    type: badge
rows:
  - name: Lin Ce
    faction: { text: Observatory, color: blue }
```
