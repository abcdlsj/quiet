//! Self-describing help text, format contracts, and examples for `quiet` CLI.
//!
//! Designed so both humans and external AI agents can discover every workspace
//! contract, input format, and migration workflow directly from `quiet --help`
//! and `quiet <subcommand> --help` without needing external skills or docs.

pub const ROOT_LONG_ABOUT: &str = "\
Local-first personal writing and knowledge system CLI.

Shares the same Rust core and SQLite (WAL + FTS5) index with the Quiet desktop
app. All writes are atomic (temp file + fsync + rename); the open desktop app
picks up changes live.";

pub const ROOT_AFTER_LONG_HELP: &str = "\
WORKSPACE LAYOUT & FORMAT CONTRACT:
  thread/YYYY-MM/<ULID>.md
      Time-ordered quick notes (UI: Thread).
      Use `quiet add --created-at <TS>` so the ULID and YYYY-MM folder match
      the note's original timestamp (preserves timeline & activity heatmap).

  pages/<Name>.md  +  pages/<Name>/
      Nested page tree ('page as container').
      IMPORTANT: Every folder `pages/Foo/` with child pages MUST have a
      companion `pages/Foo.md`. Without `pages/Foo.md`, children lose their
      parent and appear at the sidebar root.
      Optional `_order.json` in any `pages/` directory stores a JSON array of
      child filenames/stems to control sibling ordering.

  assets/<blake3[..2]>/<blake3>.<ext>
      Content-addressed local images and attachments.
      IMPORTANT: Quiet desktop ONLY renders local images stored under `assets/`
      (not arbitrary relative paths like `My Page/img.png`). Always ingest local
      images with `quiet asset add <file> --json` and reference the returned
      `rel_path` as `![alt](assets/<shard>/<hash>.<ext>)`.

  Local derived state (stored outside the workspace root in OS app data):
      SQLite WAL + FTS5 (CJK & Pinyin) index, recent history, and sync state
      live outside the workspace folder so iCloud Drive, Syncthing, and Git
      never touch database files. Rebuild any time with `quiet reindex`.

MARKDOWN & FRONTMATTER FORMATS:
  YAML Frontmatter (`---` delimited, optional):
      id               ULID (immutable document identity across renames/moves)
      title            Display title (falls back to first `# Heading` or stem)
      created_at       RFC 3339 timestamp (e.g. `2024-11-27T15:42:00Z`)
      updated_at       RFC 3339 timestamp
      tags             YAML list of strings (e.g. `[reading, rust]`)
      agent_processed  Boolean (`true` skips `list-unprocessed`)
      <custom keys>    Preserved verbatim and queryable in `view` blocks

  Accepted Timestamp Flags (`--created-at`, `--updated-at`):
      RFC 3339 (`2024-11-27T15:42:00+08:00` or `...Z`), `YYYY-MM-DD HH:MM:SS`,
      `YYYY-MM-DD`, or Unix epoch seconds / milliseconds.

  Markdown Features Rendered by Quiet Desktop:
      Headings, GFM tables, task lists, fenced code, inline marks (`**bold**`,
      `*italic*`, `~~strike~~`, `==highlight==`, `` `code` ``, `[text](url)`),
      GitHub alert callouts (`> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`,
      `> [!WARNING]`, `> [!CAUTION]`), and declarative ```` ```view ```` blocks.
      Raw HTML tags (such as Notion's `<aside>` or `<details>`) are NOT parsed.

  Internal Page Links (indexed for Backlinks):
      Use `[Label](pages/Target.md)` or `[[Title]]`. Avoid URL-encoded paths
      like `%20` or Notion 32-hex ID suffixes.

IMPORTING FROM NOTION EXPORT / OBSIDIAN / MARKDOWN (AGENT WORKFLOW):
  1. Inspect the exported folder first. Confirm with the user which folders or
     databases map to `thread/` (Thread) vs `pages/` (Page tree) vs ```` ```view ````
     tables.
  2. For large exports (>20 files), write and run a local script calling `quiet`
     CLI (or writing `.md` files + `quiet asset add` + `quiet reindex`) instead
     of rewriting files one-by-one in LLM context.
  3. Notion Export (Markdown & CSV) checklist:
     - Strip trailing 32-hex Notion IDs from filenames, titles, and links;
       URL-decode `%20` in internal links.
     - Ingest every local image with `quiet asset add <file> --json` and replace
       `![alt](...)` with `![alt](<returned rel_path>)`.
     - Parse database row text properties below `# Title` (`Created:`, `Tags:`,
       etc.) or CSV columns into YAML frontmatter (`created_at` RFC 3339, `tags`,
       custom properties).
     - Convert `<aside>...</aside>` callouts to `> [!NOTE]` / `> [!TIP]`.
     - Flatten `<details><summary>...</summary>...</details>` into headings/lists.
     - Ensure every `pages/<Dir>/` folder has a companion `pages/<Dir>.md`.
     - Pass `--processed` when importing historical entries into `thread/` so they
       do not flood `quiet list-unprocessed`.
  4. Finalize & verify:
     quiet reindex && quiet check --json && quiet stats --json

QUICK EXAMPLES:
  quiet workspaces --json
  quiet page list --json
  quiet add \"Thought\" --tag idea --created-at 2024-05-01T09:30:00+08:00 --processed
  quiet asset add ./cover.png ./diagram.jpg --json
  quiet page create \"Chapter 1\" --parent pages/Novel.md --body-file ./ch1.md
  quiet read pages/Novel.md --json
  quiet append pages/Novel.md \"## Scene 2\\n\\nRain fell on the observatory.\"
  quiet write pages/Novel.md --prop status=editing --body-file ./novel.md
  quiet search \"rszy\" --kind page --json
  quiet check --json

Run `quiet <subcommand> --help` for exact flags, input formats, and examples.";

pub const WORKSPACES_AFTER_HELP: &str = "\
BEHAVIOR:
  Lists discovered local Quiet workspaces in strict read-only mode (never creates
  directories or mutates desktop SQLite state). Always includes the active
  workspace (`--workspace` / `QUIET_WORKSPACE`) and the default `~/Documents/Quiet`.

EXAMPLES:
  quiet workspaces
  quiet workspaces --json";

pub const ADD_AFTER_HELP: &str = "\
INPUT FORMATS:
  Content       Pass as positional arg OR pipe Markdown via stdin.
  --created-at  RFC 3339 (`2024-11-27T15:42:00+08:00`, `2024-11-27T07:42:00Z`),
                `YYYY-MM-DD HH:MM:SS`, `YYYY-MM-DD`, or Unix seconds/ms.
                Anchors the ULID and `thread/YYYY-MM/` bucket to this timestamp.
  --prop K=V    Repeatable extra YAML frontmatter field. Value is parsed as JSON
                when valid (`true`, `42`, `[\"a\",\"b\"]`), otherwise stored as a
                string. Reserved keys (`id`, `title`, `created_at`, `updated_at`,
                `tags`, `agent_processed`) must use their dedicated flags.

EXAMPLES:
  # Capture a new thread note now
  quiet add \"Observed a signal anomaly.\" --tag novel --tag draft

  # Import a historical thread note from stdin (e.g. migrated from Notion/Flomo)
  cat note.md | quiet add --created-at 2024-05-01T09:30:00+08:00 \\
      --tag reading --prop source=notion --processed

OUTPUT (JSON):
  { \"id\": \"01...\", \"rel_path\": \"thread/2024-05/01....md\", \"created_at\": \"...\", ... }";

pub const READ_AFTER_HELP: &str = "\
TARGET RESOLUTION:
  Accepts a document ULID (`01J...`), a workspace-relative path
  (`pages/Novel/Ch1.md`, `thread/2026-11/01J....md`), or a shorthand page path
  (`Novel/Ch1.md` or `Novel/Ch1`).

EXAMPLES:
  quiet read pages/Novel.md --json
  quiet read 01JDM8X9K2P4R --raw
  quiet read pages/Novel.md --body
  quiet read Novel/Chapter-01";

pub const APPEND_AFTER_HELP: &str = "\
BEHAVIOR:
  Atomically appends Markdown content to an existing page or stream note under a
  cross-process advisory write lock (safe alongside the open desktop app). Preserves
  all untouched frontmatter keys and snapshots version history before writing.

INPUT FORMATS:
  Content       Pass as positional arg, `--body-file <PATH>`, or pipe via stdin.
  --separator   String inserted between existing non-empty body and appended content
                (defaults to a blank line `\\n\\n`).
  --prop K=V    Optional frontmatter property merge (`key=null` removes key).

EXAMPLES:
  quiet append pages/Log.md \"Finished storage audit.\"
  quiet append pages/Log.md -- \"- Finished storage audit\"
  echo \"## Addendum\\n\\nDetails here.\" | quiet append pages/Novel.md
  quiet append pages/Log.md --body-file ./entry.md --separator \"\\n---\\n\"";

pub const WRITE_AFTER_HELP: &str = "\
BEHAVIOR:
  Atomically updates an existing stream note or structured page while preserving
  all untouched frontmatter fields. You can update body, metadata, or both.

INPUT FORMATS:
  Body          Pass `--body <TEXT>`, `--body-file <PATH>`, or pipe via stdin.
                Omit all three to edit only title / tags / properties.
  --tag TAG     Repeatable; replaces the existing `tags` list. Use `--clear-tags`
                to remove all tags.
  --prop K=V    Merges extra frontmatter keys. Pass `key=null` to remove a key.
                Values are parsed as JSON if valid, otherwise as strings.

EXAMPLES:
  # Replace body from a file and update a custom property
  quiet write pages/Novel.md --body-file ./revised.md --prop status=final

  # Append to an existing page while updating metadata
  quiet write pages/Novel.md --append --body \"## Epilogue\" --prop status=complete

  # Update only metadata (body untouched)
  quiet write pages/Novel.md --title \"Eclipse Shadow\" --tag fiction --prop rating=5

  # Remove a custom property
  quiet write pages/Novel.md --prop old_notion_id=null";

pub const PAGE_AFTER_HELP: &str = "\
PAGE-AS-CONTAINER CONTRACT:
  A page at `pages/Book.md` stores its child pages inside `pages/Book/`.
  Using `quiet page create --parent pages/Book.md` automatically places the
  child in `pages/Book/`, updates `_order.json`, and indexes SQLite/FTS5.

EXAMPLES:
  quiet page list --json
  quiet page list --parent pages/Book.md --tag draft
  quiet page create \"Book\" --body \"# Book\\n\\nOverview.\"
  quiet page create \"Chapter 1\" --parent pages/Book.md --body-file ./ch1.md
  quiet page move pages/Book/Chapter-1.md --parent pages/Archive.md --index 0
  quiet page promote 01JDM8X9K2P4R --title \"Long Essay\" --parent pages/Essays.md";

pub const PAGE_LIST_AFTER_HELP: &str = "\
EXAMPLES:
  quiet page list
  quiet page list --json
  quiet page list --parent pages/Novel.md --json
  quiet page list --tag draft --limit 20 --json";

pub const PAGE_CREATE_AFTER_HELP: &str = "\
INPUT FORMATS:
  --parent      Parent page ID or relative path (e.g. `pages/Book.md` or `Book`).
                Omit to create a top-level page under `pages/`.
  Body          Pass `--body <TEXT>`, `--body-file <PATH>`, or pipe via stdin.
                If omitted, defaults to `# <TITLE>\\n\\n`.
  --slug        Optional filename stem (without `.md`). Defaults to a sanitized
                version of `<TITLE>`; numeric suffixes prevent collisions.
  --created-at  RFC 3339, `YYYY-MM-DD HH:MM:SS`, `YYYY-MM-DD`, or Unix sec/ms.
  --prop K=V    Repeatable extra frontmatter field (JSON value or string).

EXAMPLES:
  # Create a container page with empty body
  quiet page create \"Reading Notes\" --body \"\"

  # Create a nested page from a converted Markdown file with historical timestamp
  quiet page create \"Sapiens\" --parent pages/Reading-Notes.md \\
      --body-file ./sapiens.md --created-at 2024-03-15 --tag book --prop rating=5";

pub const PAGE_MOVE_AFTER_HELP: &str = "\
BEHAVIOR:
  Moves a page (and its companion child directory, if any) under a new parent
  and/or reorders it inside `_order.json`. Pass `--parent <ID|PATH>` to nest
  under another page, or `--root` (or omit `--parent`) to place at top level.

EXAMPLES:
  quiet page move pages/Draft.md --parent pages/Novel.md --index 0
  quiet page move pages/Novel/Old.md --root --index 2";

pub const PAGE_PROMOTE_AFTER_HELP: &str = "\
BEHAVIOR:
  Moves a stream entry from `thread/` into `pages/` while preserving its
  immutable ULID and frontmatter metadata so existing references keep working.

EXAMPLES:
  quiet page promote 01JDM8X9K2P4R --title \"Architecture Notes\" --parent pages/Tech.md";

pub const ASSET_AFTER_HELP: &str = "\
ASSET CONTRACT:
  Quiet stores local images and attachments content-addressed by BLAKE3 under:
      assets/<blake3[..2]>/<blake3>.<ext>

  Quiet desktop ONLY renders local images under `assets/`. When importing from
  Notion/Obsidian, ingest each local image with `quiet asset add` and embed the
  returned `rel_path` in Markdown as:
      ![alt text](assets/<shard>/<hash>.<ext>)

EXAMPLES:
  quiet asset add ./screenshot.png --json
  quiet asset add ./export/img1.png ./export/img2.jpg --json";

pub const ASSET_ADD_AFTER_HELP: &str = "\
OUTPUT FORMAT (--json):
  Single file:   JSON object `{ source, hash, rel_path, byte_size, deduplicated }`
  Multiple files: JSON array of objects in input order.

EXAMPLES:
  # Ingest one image and embed its canonical path in Markdown
  quiet asset add \"./Notion Export/Page/cover.png\" --json
  # -> { \"rel_path\": \"assets/7f/7f83...902a.png\", ... }
  # Use in Markdown: ![cover](assets/7f/7f83...902a.png)

  # Batch ingest multiple files
  quiet asset add ./images/*.png --json";

pub const CHECK_AFTER_HELP: &str = "\
CHECKS PERFORMED:
  1. index_out_of_sync    Disk files differ from `.internal/index.db` (run `quiet reindex`).
  2. orphan_dirs          Folder `pages/X/` contains `.md` files without companion `pages/X.md`.
  3. broken_assets        Local image URL not under `assets/` (e.g. Notion relative path) or missing file.
  4. broken_links         Internal `.md` or `[[wiki]]` link target does not match any document.
  5. invalid_frontmatter  Leading `---` YAML frontmatter failed to parse.

EXIT CODE:
  Exits 0 by default (inspect `ok` in `--json`). Pass `--strict` to exit 1 when
  any issue is found (useful in scripts/CI).

EXAMPLES:
  quiet check
  quiet check --json
  quiet check --strict";

pub const UPSERT_VIEW_AFTER_HELP: &str = "\
INPUT FORMAT (stdin, YAML or JSON object):
  Must be a YAML/JSON object. If `id` is present it must match `--view-id`.
  Replaces the matching ```` ```view ```` block in-place or appends a new one
  without touching surrounding prose.

EXAMPLES:
  # Inline table view
  cat <<'EOF' | quiet upsert-view pages/Characters.md --view-id character-status
  id: character-status
  title: Core Character Status
  layout: table        # table | gallery
  updated_by: agent
  columns:
    - key: name
      label: Character
      type: text       # text | badge | number
      width: 140
    - key: faction
      label: Faction
      type: badge
    - key: mentions
      label: Mentions
      type: number
  rows:
    - name: Lin Ce
      faction: { text: Observatory, color: blue }   # gray|amber|green|blue|purple|rose
      mentions: 148
  EOF";

pub const LIST_UNPROCESSED_AFTER_HELP: &str = "\
SINCE FORMAT:
  Duration (`30m`, `24h`, `7d`, `2w`) or RFC 3339 / `YYYY-MM-DD` timestamp.

EXAMPLES:
  quiet list-unprocessed --since 7d --json
  quiet list-unprocessed --limit 50 --json";

pub const SEARCH_AFTER_HELP: &str = "\
SEARCH CAPABILITIES:
  Powered by SQLite FTS5 with custom CJK & Pinyin tokenization:
  supports Chinese substrings, full Pinyin (`rishi`), Pinyin initials (`rszy`),
  and English prefix queries.

EXAMPLES:
  quiet search \"rszy\" --json
  quiet search \"观测站\" --kind page --limit 10 --json
  quiet search \"rust\" --tag tech --json";

pub const TREE_AFTER_HELP: &str = "\
EXAMPLES:
  quiet tree
  quiet tree --json";

pub const MARK_PROCESSED_AFTER_HELP: &str = "\
EXAMPLES:
  quiet mark-processed 01JDM8X9K2P4R 01JDM9A4V7W1Z
  quiet mark-processed thread/2026-11/01JDM8X9K2P4R.md";

pub const REINDEX_AFTER_HELP: &str = "\
WHEN TO RUN:
  Run after directly creating, moving, or bulk-importing Markdown files under
  `thread/` or `pages/` outside the CLI.

EXAMPLES:
  quiet reindex";

pub const STATS_AFTER_HELP: &str = "\
EXAMPLES:
  quiet stats
  quiet stats --json";

pub const INIT_AFTER_HELP: &str = "\
EXAMPLES:
  quiet --workspace ~/Documents/Quiet init";

pub const OPEN_AFTER_HELP: &str = "\
BEHAVIOR:
  Resolves `<PATH>` relative to cwd and opens it in the Quiet desktop app
  (macOS). Files outside `thread/` and `pages/` open in temporary read-only
  view. Set `QUIET_APP=/path/to/Quiet.app` to target a specific build.

EXAMPLES:
  quiet open notes/draft.md
  quiet notes/draft.md";

pub const SYNC_AFTER_HELP: &str = "\
OVERVIEW:
  Lock-free Log-Structured CAS synchronization over Cloudflare R2 or any
  S3-compatible object storage (AWS S3, MinIO, Aliyun OSS, Tencent COS).
  Supports optional XChaCha20-Poly1305 client-side E2EE, semantic 3-way merge,
  and one-scan mobile pairing via `quiet-sync://v1/...`.

EXAMPLES:
  # Configure Cloudflare R2 with end-to-end encryption
  quiet sync init \\
    --provider r2 \\
    --endpoint https://<account_id>.r2.cloudflarestorage.com \\
    --bucket quiet-vault \\
    --access-key <ACCESS_KEY_ID> \\
    --secret-key <SECRET_ACCESS_KEY> \\
    --encrypt

  # Run an incremental sync (or preview with --dry-run)
  quiet sync
  quiet sync --dry-run --json

  # Inspect status or export pairing URI for iPhone / another Mac
  quiet sync status --json
  quiet sync export-uri";
