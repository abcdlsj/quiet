# Engineering Decisions

This document records architectural and implementation decisions made where `docs/DESIGN.md` leaves implementation latitude or where milestone scoping applies.

## 1. Monorepo Scope for M1

- **Deferred directories**: `crates/ffi-ios`, `packages/editor-canvas`, and `apps/ios` are intentionally omitted in M1 to avoid empty placeholder packages.
  - `crates/core` is structured as a pure Rust library with plain serializable DTOs (`serde`) and no Tauri/UI dependencies, keeping a clean boundary for M4 UniFFI bindings (`crates/ffi-ios`).
  - `packages/design-tokens` is framework-agnostic CSS so it can be shared directly by `packages/editor-canvas` (M2), `apps/desktop`, and `apps/ios` (M4).
  - `apps/desktop` isolates document rendering behind a clean view boundary (`DocumentView`) so M2 can drop in the Tiptap v3 `editor-canvas` package without refactoring shell navigation or state management.

## 2. FTS5 Chinese & Pinyin Tokenizer (`simple`)

- **Requirement**: `DESIGN.md` §2.1 & §3.3 specify SQLite (WAL) + FTS5 with a statically compiled `simple` Chinese/Pinyin tokenizer supporting single-character CJK matching, substring matching across word boundaries, Pinyin prefix/initial matching, BM25 ranking, and native `snippet()` highlighting.
- **Decision**: Rather than linking an external C++ `libsimple` dynamic library (which complicates cross-compilation for macOS universal/iOS XCFramework and runtime library paths), `crates/core` statically registers a native Rust FTS5 custom tokenizer named `simple` directly on each SQLite connection via SQLite's `fts5_api->xCreateTokenizer` (using bundled `libsqlite3-sys` + the `pinyin` crate).
- **Tokenization behavior**:
  - **Index & Aux (`FTS5_TOKENIZE_DOCUMENT` / `FTS5_TOKENIZE_AUX`)**:
    - ASCII alphanumeric sequences are lowercased and emitted as word tokens with original byte offsets.
    - Each CJK character is emitted individually as its primary token, plus `FTS5_TOKEN_COLOCATED` tokens at the exact same byte span for all Pinyin syllables (supporting polyphonic characters / 多音字) and their initial letters.
  - **Query (`FTS5_TOKENIZE_QUERY`)**:
    - Emits literal tokens (lowercased ASCII words or individual CJK characters) without expanding CJK chars into homophone Pinyin.
    - `quiet-core`'s query builder parses user input into structured FTS5 queries:
      - CJK runs become exact adjacent phrase queries (`"日" + "食"`), matching any substring inside words without homophone false positives.
      - Pure ASCII tokens match both prefix (`term*`) and, when segmentable as valid Pinyin syllables or valid Pinyin initials, phrase queries over colocated Pinyin tokens (`("ri" + "shi")` or `("r" + "s" + "z" + "y")`).
  - Native SQLite `bm25(documents_fts, 10.0, 1.0, 4.0)` and `snippet()` operate over exact UTF-8 byte offsets of the original text, delivering sub-millisecond queries on 1,000+ documents and <5ms on 10,000 documents.

## 3. Workspace Path Resolution

- Both `quiet` CLI and the desktop app resolve the active workspace root in priority order:
  1. Explicit CLI flag (`--workspace <path>`) or desktop workspace switcher selection (persisted in app config / local storage).
  2. Environment variable `QUIET_WORKSPACE`.
  3. Default user workspace path `~/Documents/Quiet`.
- Opening a workspace ensures `stream/`, `pages/`, `assets/`, and `.internal/` exist without mutating any user Markdown files.

## 4. Document Identity, Ordering, and Tree Rules

- **Frontmatter**: Optional YAML frontmatter delimited by `---`. If a `.md` file lacks an `id` field (e.g., imported Notion Markdown exports or externally dropped files), `quiet-core` derives a deterministic stable ID from its relative path (or ULID filename when in `stream/`) until the file is explicitly updated, ensuring read-only indexing never rewrites user files behind their back.
- **Stream vs. Pages**:
  - Files under `stream/` are indexed as `kind = 'stream'`. Timestamps prefer frontmatter `created_at`, falling back to ULID filename timestamp (if valid 26-char ULID), then filesystem mtime.
  - Files under `pages/` are indexed as `kind = 'page'`. A page `pages/Foo.md` and directory `pages/Foo/` represent the same parent node ("page as container"); children are ordered via `pages/Foo/_order.json` (JSON array of filenames/stems), falling back to case-insensitive alphabetical order.
- **Excerpt generation**: Excerpts are precomputed in Rust during indexing (up to 300 Unicode scalar values of cleaned plain text, plus `is_truncated` and `line_count` / `char_count`), enforcing the §2.3 rule that UI scrolling never touches disk or runs Markdown parsing.

## 5. Self-Write Suppression in File Watcher

- Every write performed by `quiet-core` (`add_stream_entry`, `update_document`, `mark_processed`, `upsert_view`, etc.) computes the BLAKE3 hash of the outgoing file bytes and registers `(canonical_rel_path, blake3_hash, expiry_instant)` in an in-memory suppression table before atomically writing (`tmp` -> `fsync` -> `rename`).
- When `notify` delivers a filesystem modification event, the watcher hashes the file; if the `(rel_path, hash)` matches an unexpired suppression entry, the event is consumed silently without re-indexing or emitting a UI reload event.
- External edits (from CLI, AI agents, or text editors) produce a different hash or have no suppression entry, so they trigger incremental single-file re-indexing and emit a lightweight `workspace-changed` event to the desktop frontend.

## 6. M1 CLI Scope (`quiet`)

- Implemented in M1:
  - `quiet init` — Initialize workspace directory structure and SQLite index.
  - `quiet reindex` — Rebuild `.internal/index.db` from disk.
  - `quiet add [content] [--tag ...]` — Create a new ULID entry in `stream/YYYY-MM/` (supports argument or stdin), update index, output JSON metadata.
  - `quiet list-unprocessed [--since <dur>] [--limit <n>] [--json]` — Query stream entries where `agent_processed != true`.
  - `quiet search <query> [--limit <n>] [--json]` — FTS5 Chinese/Pinyin search with BM25 ranking and snippets.
  - `quiet tree [--json]` — Output `pages/` hierarchy with recursive character counts and excerpts.
  - `quiet mark-processed <id...>` — Atomically set `agent_processed: true` in frontmatter and refresh index.
  - `quiet upsert-view <doc-id|path> --view-id <id>` — Atomically replace or append a ` ```view ` block from stdin (schema validation + temp file + fsync + rename).
  - `quiet stats [--json]` — Workspace document counts and index stats.
- Deferred to M3:
  - `quiet sync` — Present as a stub returning a clear message indicating CAS-Sync arrives in M3.

## 7. M1 Desktop Scope

- Implements the macOS dual-pane shell (`titleBarStyle: "Overlay"` full-size content view with traffic-light safe area), collapsible & resizable sidebar (`230px` default, `Cmd+\`, peek hover when collapsed), virtualized stream timeline (`@tanstack/react-virtual`) with expand/collapse for long entries, inline quick capture bar (`N` / `Cmd+J`), year-month scrubber ruler, Random Walk / On This Day review filter, page tree navigation with child chapter listing on parent pages, `Cmd+K` instant search palette, history back/forward (`Cmd+[` / `Cmd+]`), and Light/Dark theme switching following `DESIGN.md` §6.2–6.3 tokens.
- **Custom asset URI scheme (`quiet-asset://`)**: Tauri v2 reserves the built-in `asset://` scheme name internally when its generic asset protocol is used. To keep media access strictly confined to the active workspace's `assets/` directory without opening arbitrary filesystem scopes, the desktop backend registers `quiet-asset://localhost/<shard>/<hash>.<ext>` backed by `Workspace::resolve_asset_path`.
- **Two-phase stream hydration**: On startup, the desktop shell fetches the first 60 stream items for immediate first paint and hydrates remaining metadata asynchronously off the main thread.
- **Resident window & cold-start limit on macOS**: Closing the window (`Cmd+W` or red close button) hides the `main` window instead of terminating the process, while `Cmd+Q` still quits normally and clicking the Dock icon restores the window instantly (`RunEvent::Reopen`). This delivers near-0ms warm wake per `DESIGN.md` §1.2. Cold process launch from zero remains ~300–350ms on Apple Silicon because macOS must spawn a fresh `WKWebView` (`WebKit.WebContent` XPC) process before the first frame paints; Rust core open + first-screen SQLite query itself takes <2ms.
- Rich WYSIWYG editing (`Tiptap v3`), drag-and-drop page reordering, split reference view, and `view` block rendering are intentionally deferred to M2. In M1, pages and expanded stream entries are rendered cleanly in read-only mode (plus quick capture to add new stream entries).
