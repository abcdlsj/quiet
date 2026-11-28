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
- Opening a workspace ensures `thread/`, `pages/`, `assets/`, and `.internal/` exist without mutating any user Markdown files.

## 4. Document Identity, Ordering, and Tree Rules

- **Frontmatter**: Optional YAML frontmatter delimited by `---`. If a `.md` file lacks an `id` field (e.g., imported Notion Markdown exports or externally dropped files), `quiet-core` derives a deterministic stable ID from its relative path (or ULID filename when in `thread/`) until the file is explicitly updated, ensuring read-only indexing never rewrites user files behind their back.
- **Stream vs. Pages**:
  - Files under `thread/` are indexed as `kind = 'stream'`. Timestamps prefer frontmatter `created_at`, falling back to ULID filename timestamp (if valid 26-char ULID), then filesystem mtime.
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
  - `quiet add [content] [--tag ...]` — Create a new ULID entry in `thread/YYYY-MM/` (supports argument or stdin), update index, output JSON metadata.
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

## 8. Side Peek Replaces the Split Reference Pane

- **Context**: M2 shipped a read-only right-side Split Reference Pane (`DESIGN.md` §7.2: Opt+Click in the sidebar, Opt+Enter in Cmd+K, Cmd+Shift+\ to close). The product owner asked for a Notion-style side peek: any page opens in a right-side panel that slides in, is editable, can expand to the full page, and closes with Esc.
- **Decision**: The side peek *replaces* the split pane rather than living next to it. Two right-side panels with different rules (read-only vs editable, split vs overlay) would compete for the same gestures and screen space.
  - All existing entry points are kept and now open the peek: Opt+Click on page-tree rows, subpage rows, backlinks and breadcrumbs; Opt+Enter in Cmd+K; Opt+Click on a stream note's "Open as page" action. Cards in the grid view open the peek on a plain click.
  - The peek hosts the same `DocumentView` as the primary canvas (breadcrumb, title, properties, editable body, subpages), so edits save through the same `save_document` path and the watcher live-reloads it like the primary document.
  - Controls: "Open as full page" (navigates the primary canvas and closes the peek) and Close. Esc and Cmd+Shift+\ close it; Esc is ignored while a modal (search, capture, promote, settings) is open.
- **Layout and motion**: The peek is an absolutely positioned overlay, `clamp(420px, 46% of canvas, 720px)` wide, animated with `transform` only (`translate3d`, 240ms in / 200ms out). The primary document is never resized, which would reflow long documents on every frame. When the window is wide enough, the primary pane is instead *translated* left (also transform-only) so the centred 680px column stays fully readable beside the panel; the shift is capped so the column never slides past the canvas gutter, and on narrow windows the peek simply overlays (`computePeekLayout` in `apps/desktop/src/state/peek.ts`).
- **Trade-off**: The original split view guaranteed a fixed 680px writing column next to the reference. On narrow windows the peek now covers part of the primary column. We accept this for an editable, animatable panel; widening the window restores side-by-side reading.

## 9. Collection Activity Heatmap

- **Context**: The product owner asked for a GitHub-style pixel heatmap of writing activity for a collection (the stream, or a page used as a container), kept discreet rather than added as a navigation item.
- **What is counted**: The index keeps only each document's `created_ms` and its *last* `updated_ms`. A day's count is documents created that local day plus documents whose last edit fell on that day when it differs from their creation day. Earlier intermediate edits are not recorded, so they cannot be shown; adding an edit log was out of scope.
- **Where it runs**: `Workspace::activity_heatmap` (`crates/core/src/activity.rs`) aggregates in Rust over a bounded window (default 371 days, max 731) and returns sparse day buckets. Page subtrees are resolved with a depth-capped recursive CTE; the container page itself is excluded. The Tauri command `get_activity_heatmap` runs it on a blocking worker and takes "now" from the host clock; the WebView only sends its UTC offset so day boundaries follow the local calendar.
- **Entry point**: A small activity icon toggle next to the list/grid switch, in the Stream header and in a page's Subpages header (shown only when the page has subpages). The open state persists per collection in `localStorage` and defaults to closed.
- **Rendering**: 53 Sunday-first week columns × 7 rows of square cells, sized to the container (max 10px, so it also fits the side peek). Levels 1–4 are quarters of the 95th-percentile active day, so one bulk-import day does not flatten the rest of the year. Colors are the `--heat-0..4` tokens: a single-hue green ramp derived from the badge green, separately stepped for dark mode, with the first step at >= 2:1 contrast against the canvas.

## 10. iOS Client Architecture & Thumb-Zone Interaction Model (M4)

- **FFI boundary (`crates/ffi-ios`)**: Instead of pulling in external proc-macro bindgen tooling, `crates/ffi-ios` exports a minimal C-ABI static library (`libquiet_ffi_ios.a` + `include/quiet_ffi.h` + `module.modulemap`) over `quiet-core`. Structured operations go through a single JSON RPC dispatcher (`quiet_workspace_call`) reusing `quiet-core`'s existing `serde` DTOs, while image/attachment ingestion passes raw binary slices (`quiet_workspace_save_asset`) to uphold the zero-base64 binary pipeline (`DESIGN.md` §8.1). In Swift, `QuietCoreClient` runs every FFI call on a background queue so the SwiftUI main thread performs zero disk I/O (`DESIGN.md` §2.3).
- **Pre-warmed shared Tiptap WebView (`packages/ios-editor` + `EditorWebViewPool`)**: `packages/ios-editor` compiles `@quiet/editor-canvas` and `@quiet/design-tokens` into an offline IIFE bundle (`EditorBundle/`) without `crossorigin` attributes so `WKWebView` loads it cleanly via a custom `quiet-app://` `WKURLSchemeHandler` alongside `quiet-asset://` for zero-base64 local workspace images. A single `WKWebView` instance is pre-warmed silently on launch and mounts a native 42pt frosted-glass `UIInputView` (`QuietKeyboardToolbar`) directly above the iOS software keyboard with interactive scroll-to-dismiss.
- **Mobile-first navigation & layout**: Desktop's 230px sidebar, hover controls, and side peek are replaced by iPhone thumb-zone ergonomics (`DESIGN.md` §7.4):
  - **Bottom floating dock**: Frosted capsule (`Thread` / `Pages` switcher + instant FTS5 Search button) paired with an independent 52pt circular `+` Quick Capture FAB that gently recedes while scrolling down.
  - **Thread timeline**: Borderless 120Hz SwiftUI reading stream + 2-column balanced masonry Card Grid toggle + horizontally scrollable touch-inspectable Activity Heatmap + right-edge tactile `MonthScrubberView` with `UISelectionFeedbackGenerator` haptics.
  - **Quick Capture half-sheet**: Native `.medium`/`.large` sheet with instant keyboard focus, optional title, tag suggestions, and `PhotosPicker` original-asset attachment without disturbing the timeline's scroll position.
  - **Pages drill-down**: Replaces narrow indented trees with comfortable 58pt drill-down rows (`PagesTabView` → `PageFolderView` with parent-page read card, subtree Activity Heatmap, and subpage list → `DocumentEditorView`) supporting native edge-swipe back navigation.
- **Xcode project generation**: `apps/ios/project.yml` (XcodeGen) is the single source of truth; `apps/ios/Quiet.xcodeproj` and `apps/ios/Quiet/Resources/EditorBundle/` are generated build outputs via `scripts/build-ios.sh`.

## 11. Externalized Local State & Log-Structured CAS Sync (M3)

- **Externalized device-local state (`state_dir`)**: Placing SQLite WAL (`index.db`, `-wal`, `-shm`) and local UI/sync state (`recent.json`, `followed.json`, `sync/`) inside the workspace root (`.internal/`) caused hazards when users pointed iCloud Drive, Syncthing, or Git at their workspace. `Workspace::open` now stores all derived/device-local state outside the vault under `<data_local_dir>/app.quiet/workspaces/<blake3_path_hash>/` (or `QUIET_STATE_DIR` override; temp workspaces isolate under `<temp_dir>/.quiet-state/<hash>/`), automatically migrating legacy `.internal/recent.json` and `.internal/followed.json` on first open. The workspace root contains only clean user content (`thread/`, `pages/`, `assets/`).
- **Conflict-resilient `_order.json` (v2)**: Page sibling order files now write a version-2 JSON map `{ "version": 2, "items": { "<file>": { "rank": "<fractional>", "hlc": "<hlc>" } } }` while remaining 100% backwards-compatible when reading legacy JSON string arrays. Concurrent reordering on two devices merges deterministically per key by HLC with zero conflict files.
- **Lock-free Log-Structured CAS over S3/R2**: Instead of a single mutable `manifests/head.json` guarded by `If-Match` (which causes write amplification on 10k-doc vaults and fails with `400/501` on providers like Aliyun OSS and Backblaze B2), `quiet-core` uses immutable append-only `ops/<hlc>_<device_id>.qop` batches + periodic `snapshots/<hlc>_<device_id>.qsnap` compaction + content-addressed `blobs/`. Small Markdown documents (<= 64 KiB) are zstd-compressed and inlined directly inside `.qop` for 1-RTT mobile pushes. Optional client-side E2EE uses XChaCha20-Poly1305 with the object key as AAD.
- **Pluggable `SyncTransport` & iOS on-demand assets**: Sync state machine, 3-way merge (`diffy`), conflict copy creation, local 30-day trash safety net, and LRU media eviction live in `crates/core/src/sync/` behind a `SyncTransport` trait, with `S3Transport` (pure-Rust SigV4 + `ureq` + `rustls`) targeting Cloudflare R2 as the primary zero-ops backend. Desktop/CLI default to `eager` media sync; iOS defaults to `on_demand` media fetching inside the `quiet-asset://` handler and uses `UIApplication.beginBackgroundTask` on Quick Capture pushes.
