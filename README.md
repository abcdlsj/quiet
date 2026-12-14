<p align="center">
  <img src="assets/icon/appicon.svg" width="112" alt="Quiet icon">
</p>

<h1 align="center">Quiet</h1>

<p align="center">
  <b>A local-first writing and knowledge system for Markdown files on your own disk — for macOS, Windows, and iOS.</b><br>
  Built with Rust, SQLite FTS5, Tiptap v3, Tauri v2, and native SwiftUI.
</p>

<p align="center">
  <a href="README.md"><img src="https://img.shields.io/badge/English-141416?style=for-the-badge" alt="English"></a>
  <a href="README.zh-CN.md"><img src="https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-52525b?style=for-the-badge" alt="简体中文"></a>
</p>

<p align="center">
  <a href="https://github.com/abcdlsj/quiet/releases/latest">
    <img src="https://img.shields.io/github/v/release/abcdlsj/quiet?style=flat-square&color=141416&labelColor=27272a" alt="Latest Release">
  </a>
  <a href="https://github.com/abcdlsj/quiet/releases">
    <img src="https://img.shields.io/github/downloads/abcdlsj/quiet/total?style=flat-square&color=141416&labelColor=27272a" alt="Downloads">
  </a>
  <img src="https://img.shields.io/badge/macOS%2011%2B-Windows%2010%2B%20%C2%B7%20iOS%2018%2B-141416?style=flat-square&logo=apple&logoColor=white&labelColor=27272a" alt="macOS 11+, Windows 10+, and iOS 18+">
  <img src="https://img.shields.io/badge/Rust-Tauri%20v2%20%C2%B7%20SwiftUI-141416?style=flat-square&logo=rust&logoColor=white&labelColor=27272a" alt="Rust, Tauri v2, and SwiftUI">
  <a href="https://github.com/abcdlsj/quiet/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/abcdlsj/quiet/ci.yml?branch=main&style=flat-square&label=CI&labelColor=27272a" alt="CI">
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/github/license/abcdlsj/quiet?style=flat-square&color=141416&labelColor=27272a" alt="MIT License">
  </a>
</p>

<p align="center">
  <a href="https://github.com/abcdlsj/quiet/releases/latest">Download (macOS / Windows)</a>
  &nbsp;·&nbsp;
  <a href="#features">Features</a>
  &nbsp;·&nbsp;
  <a href="#screenshots">Screenshots</a>
  &nbsp;·&nbsp;
  <a href="#cross-device-sync-cloudflare-r2--s3">Sync</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/abcdlsj/quiet/issues">Feedback</a>
</p>

<p align="center">
  <code>brew install --cask abcdlsj/tap/quiet</code>
</p>

<p align="center">
  <img src="assets/social/social-preview-2400x1260.png" width="840" alt="Quiet — Local-first Markdown notes for macOS and iOS">
</p>

<p align="center">
  <img src="assets/social/demo.webp" width="840" alt="Quiet 15-second demo: Thread stream, full page with side peek, Cmd+K search, activity heatmap">
</p>


> Screenshots use a curated public-domain sample workspace — Lu Xun's 《呐喊》 (1923), Jane Austen's *Pride and Prejudice* (1813), and Natsume Sōseki's 《吾輩は猫である》 (1905) in the multilingual typography preview — captured via `apps/desktop/scripts/ui-harness` and the iOS Simulator (zero real user data). Fresh installs start cleanly with just two deletable guides (a Welcome note and a Markdown reference), which are automatically pruned if untouched when you pair with an existing desktop vault.

---

## Screenshots

### Desktop (macOS & Windows)

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/stream-light.jpg" alt="Thread timeline (light)"><br>
      <sub><b>Thread Timeline (Light)</b> — Calm reading stream with instant quick capture</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/stream-dark.jpg" alt="Thread timeline (dark)"><br>
      <sub><b>Thread Timeline (Dark)</b> — Warm charcoal canvas tuned for night writing</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/page-peek-light.jpg" alt="Full page with side peek"><br>
      <sub><b>Full Page &amp; Side Peek</b> — Breadcrumbs, properties, and editable <code>Opt+Click</code> peek</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/card-grid-dark.jpg" alt="Card grid (dark)"><br>
      <sub><b>Virtualized Card Grid</b> — Smooth masonry grid even at 10,000+ notes</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/settings-light.jpg" alt="Settings and multilingual typography preview (ZH / EN / JA)"><br>
      <sub><b>Multilingual Typography Preview</b> — Live Chinese, English &amp; Japanese rendering side by side</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/search-light.jpg" alt="Cmd+K instant search"><br>
      <sub><b>Instant <code>Cmd+K</code> Search</b> — Sub-5ms Chinese, Pinyin, and English FTS5 search</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/heatmap-dark.jpg" alt="Thread activity heatmap (dark)"><br>
      <sub><b>Thread Activity Heatmap</b> — Year-long creation &amp; edit cadence with tooltips</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/heatmap-page-dark.jpg" alt="Page subtree heatmap (dark)"><br>
      <sub><b>Page Subtree Heatmap</b> — Track writing momentum inside any book or project</sub>
    </td>
  </tr>
</table>

### iPhone (Native SwiftUI + Rust FFI)

<table>
  <tr>
    <td width="33%" align="center">
      <img src="docs/screenshots/ios-thread-light.jpg" width="240" alt="iOS Thread timeline (light)"><br>
      <sub><b>Thread &amp; Thumb Dock</b> — Frosted floating bar &amp; quick capture</sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/screenshots/ios-heatmap-dark.jpg" width="240" alt="iOS Thread heatmap (dark)"><br>
      <sub><b>Activity Heatmap</b> — Annual writing cadence in dark mode</sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/screenshots/ios-grid-light.jpg" width="240" alt="iOS Card grid (light)"><br>
      <sub><b>2-Column Card Grid</b> — Browse notes visually on the go</sub>
    </td>
  </tr>
  <tr>
    <td width="33%" align="center">
      <img src="docs/screenshots/ios-pages-light.jpg" width="240" alt="iOS Pages drill-down"><br>
      <sub><b>Pages Drill-Down</b> — Comfortable 58pt rows with swipe-back</sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/screenshots/ios-document-dark.jpg" width="240" alt="iOS Tiptap document editor"><br>
      <sub><b>Tiptap v3 Canvas</b> — Callouts, inline formatting &amp; <code>view</code> tables</sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/screenshots/ios-search-light.jpg" width="240" alt="iOS Instant FTS5 search"><br>
      <sub><b>Instant Search</b> — CJK &amp; Pinyin initials highlighted in milliseconds</sub>
    </td>
  </tr>
</table>

---

## Features

### Local-First & Plain Markdown
- **Plain files you own**: Every note and page is a clean `.md` file with YAML frontmatter. Quiet stores its SQLite (WAL) derived index and sync state *outside* the workspace directory (in OS app data), keeping your vault 100% clean for iCloud Drive, Syncthing, or Git and always rebuildable from disk.
- **Thread & Unlimited Page Tree**: Quick thoughts flow into **Thread** (`thread/` on disk, renameable in Settings). Longer writing lives in a nested `pages/` tree with drag-and-drop ordering. Any Thread entry can be promoted into a structured page without breaking its ULID or backlinks.
- **Calm, Notion-Style Editor**: Tiptap v3 WYSIWYG canvas tuned for CJK + Latin typography, IME-safe composition, content-addressed image paste (`assets/<shard>/<hash>.<ext>`), GitHub-style callouts, and declarative `view` tables.
- **Multilingual Typography Preview**: Adjust light/dark theme, interface font, content font, font size, and line height live while previewing **Chinese, English, and Japanese simultaneously**.
- **Clean Onboarding**: Fresh installs start with just two lightweight, deletable guides (a Welcome note and a Markdown format reference) — never cluttering your vault.

### Serverless Cross-Device Sync & Native iPhone Client
- **Lock-Free CAS Sync (Cloudflare R2 / S3)**: Zero-server synchronization with optional XChaCha20-Poly1305 end-to-end encryption, semantic 3-way merge, conflict-resilient `_order.json` CRDT, and parallel asset transfers.
- **3-Second Desktop → iPhone QR Pairing**: Scan a QR code from macOS **Settings → Sync → Pair iPhone**. Untouched iOS starter guides are pruned automatically before syncing so they never pollute your desktop vault, while any notes you actually wrote or edited are preserved.
- **Thumb-Zone Native iPhone App**: Built with SwiftUI + `quiet-ffi-ios` + a pre-warmed shared Tiptap `WKWebView`, featuring a frosted bottom dock, right-thumb `+` half-sheet quick capture, haptic year-month scrubber, and 1 GB LRU on-demand media caching.

### Speed, Openness & Agent Collaboration
- **Sub-5ms Instant Search**: `Cmd/Ctrl+K` on desktop (and bottom search on iOS) runs SQLite FTS5 with a statically compiled Rust Chinese + Pinyin tokenizer — matching CJK substrings, full Pinyin, and Pinyin initials under 5 ms median at 10,000+ notes.
- **Open Any Markdown File**: Drag `.md` files onto Quiet, run `quiet notes/draft.md`, or open `.md` files directly from Finder / File Explorer. External files open in a non-destructive read-only view with live reload and one-click Inbox follow/import.
- **Seamless Auto-Updates & CLI**: macOS desktop verifies Ed25519-signed updates and restarts with zero-data-loss state handoff; Windows builds ship as signed-manifest NSIS installers. The `quiet` CLI shares the same Rust core across macOS and Windows so scripts and external AI agents can read, search, and upsert `view` tables live.

---

## Performance & Instant Search

Quiet separates metadata indexing from disk reads: timeline scrolling consumes precomputed SQLite excerpts with **zero disk I/O**, and full-text search runs locally in Rust via SQLite WAL + FTS5.

Measured with `cargo run --release -p quiet-core --example bench_workspace` on Apple Silicon (100 runs per search query):

| Metric | 1,205 docs (~205K chars, 2.3 MB DB) | 10,005 docs (~1.72M chars, 19.2 MB DB) |
| :--- | :---: | :---: |
| **Cold open + first screen** (50 items + month buckets + page tree) | **3.24 ms** | **13.90 ms** |
| **Timeline hydration** (metadata load, zero disk I/O) | **2.71 ms** *(1,200 items)* | **2.65 ms** *(1,500 items)* |
| **Full index rebuild from disk** (`quiet reindex`) | **65.17 ms** | **2.37 s** |
| **Search: CJK substring** (`食之`) | **p50 0.07 ms** *(p95 0.17 ms)* | **p50 0.14 ms** *(p95 1.17 ms)* |
| **Search: Full Pinyin** (`guancezhan`) | **p50 0.11 ms** *(p95 0.37 ms)* | **p50 0.79 ms** *(p95 4.43 ms)* |
| **Search: Mixed CJK + English** (`日食 local`) | **p50 0.20 ms** *(p95 0.76 ms)* | **p50 1.21 ms** *(p95 2.53 ms)* |
| **Search: Single CJK char** (`影`) | **p50 0.33 ms** *(p95 1.07 ms)* | **p50 1.66 ms** *(p95 18.15 ms)* |
| **Search: Pinyin initials** (`rszy`) | **p50 0.30 ms** *(p95 0.53 ms)* | **p50 3.75 ms** *(p95 17.28 ms)* |
| **Search: English prefix** (`tauri`) | **p50 0.94 ms** *(p95 2.82 ms)* | **p50 4.95 ms** *(p95 14.48 ms)* |

---

## Install

### Prebuilt macOS Desktop & CLI
1. Download the latest `Quiet_v*_macos_arm64.dmg` (Apple Silicon), `Quiet_v*_macos_x64.dmg` (Intel), or `quiet-cli_v*_macos_*.tar.gz` from [GitHub Releases](https://github.com/abcdlsj/quiet/releases/latest).
2. Drag **Quiet.app** into **Applications** and open it.

> **macOS Gatekeeper note**: Prebuilt releases are ad-hoc signed. If macOS warns on first launch, run:
> ```sh
> xattr -dr com.apple.quarantine /Applications/Quiet.app
> ```

### Prebuilt Windows Desktop & CLI (Windows 10 / 11 x64)
1. Download `Quiet_v*_windows_x64-setup.exe` (NSIS installer supporting English / Simplified Chinese and Current User or All Users installation) or `quiet-cli_v*_windows_x64.zip` from [GitHub Releases](https://github.com/abcdlsj/quiet/releases/latest).
2. Run the installer (requires the built-in Microsoft Edge WebView2 Runtime, preinstalled on Windows 11 and modern Windows 10). Uninstalling Quiet never touches your Markdown vault (`%USERPROFILE%\Documents\Quiet` or any custom folder).

> **Windows SmartScreen note**: Prebuilt Windows installers are unsigned. If Windows Defender SmartScreen prompts on first run, click **More info → Run anyway**.

### Local macOS Build & Sign
```sh
./scripts/install-macos.sh
```

### iPhone (iOS 18+)
```sh
pnpm ios:build:device
open apps/ios/Quiet.xcodeproj
```

---

## Cross-Device Sync (Cloudflare R2 / S3)

Quiet syncs across macOS, Windows, iPhone, and `quiet` CLI over **Cloudflare R2** (10 GB free storage, $0 egress) or any S3-compatible bucket (AWS S3, MinIO, Aliyun OSS, Tencent COS). Because derived state lives outside your workspace folder, **iCloud Drive**, **Syncthing**, and **Git** are also safe.

1. **Create an R2 bucket** via Wrangler:
   ```sh
   pnpm dlx wrangler login
   pnpm dlx wrangler r2 bucket create quiet-vault
   ```
   Use `pnpm dlx wrangler whoami` to get your Account ID; the S3 endpoint is `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`.

2. **Create a bucket-scoped R2 API Token**:
   Cloudflare Dashboard → **R2 Object Storage** → **Manage R2 API Tokens** → **Create API Token** → **Object Read & Write** scoped to `quiet-vault`.

3. **Connect Desktop or CLI** (both share the same local config):
   ```sh
   quiet sync init \
     --provider r2 \
     --endpoint "https://<ACCOUNT_ID>.r2.cloudflarestorage.com" \
     --bucket quiet-vault \
     --access-key "<ACCESS_KEY_ID>" \
     --secret-key "<SECRET_ACCESS_KEY>" \
     --encrypt

   quiet sync
   ```
   Or configure visually in Desktop **Settings (`Cmd + ,`) → Sync · Cloudflare R2 / S3**.

4. **Pair iPhone**:
   Open macOS **Settings → Sync → Pair iPhone** (or `quiet sync export-uri`) and scan the QR code on iPhone **Settings → Sync → Scan Pairing QR Code**. Untouched starter guides on iPhone are pruned automatically before first sync, and images stream on demand with a 1 GB LRU cache.

---

## CLI, External Files & AI Agents

Build the `quiet` CLI (`cargo build --release -p quiet-cli`) to work with your vault from scripts or AI agents. Every write uses atomic temp-file + `fsync` + rename under a cross-process advisory write lock so it is safe alongside the open desktop app. Workspace resolution order: `--workspace <path>` → `QUIET_WORKSPACE` → `~/Documents/Quiet`. Pass `--json` on any command for structured output.

```sh
quiet workspaces --json
quiet init
quiet page list --json
quiet page create "Chapter 1" --parent pages/Novel.md --body-file ./ch1.md
quiet read pages/Novel.md --json          # or --raw / --body
quiet append pages/Novel.md "New scene."  # or `quiet write ... --append`
quiet write pages/Novel.md --prop status=editing --body-file ./novel.md
quiet add "Observed an anomaly in the observatory star chart." --tag novel
quiet asset add ./cover.png --json
quiet search "rszy" --kind page --json
quiet list-unprocessed --since 7d --json
quiet mark-processed <ULID>
cat view.yaml | quiet upsert-view pages/Characters.md --view-id character-status
quiet check --json
quiet notes/draft.md # Open any external .md file in temporary read-only view
```

**Importing from Notion Export / Obsidian / Markdown via AI Agent:**
`quiet --help` documents the full workspace contract, Notion conversion checklist, and examples directly inside the CLI. Point Claude Code, Codex, or Cursor at your unzipped export directory and ask:

> "Import `/path/to/Notion-Export` into my Quiet workspace (`~/Documents/Quiet`). Run `quiet --help` first to follow Quiet's workspace contract, ask me which folders/databases should go to Thread (`thread/`) vs Pages (`pages/`), ingest images with `quiet asset add`, and verify with `quiet reindex && quiet check --json`."

---

## Desktop Shortcuts

> On Windows, replace `Cmd` with `Ctrl` and `Opt` with `Alt`.

| Shortcut | Action |
| :--- | :--- |
| `Cmd + K` | Global instant search (`Enter` main pane, `Opt + Enter` side peek, or type a file path) |
| `Cmd + O` | Open any local Markdown file in temporary read-only view |
| `Opt + Click` (page) | Open a page in the editable side peek |
| `Esc` / `Cmd + Shift + \` | Close the side peek |
| `Cmd + \` | Collapse / expand sidebar (hover left edge to peek) |
| `Cmd + J` / `N` | Floating Quick Capture from anywhere / inline Quick Capture on Thread |
| `Cmd + [` / `Cmd + ]` | Navigate history back / forward |
| `Cmd + ,` | Open Settings |
| `Cmd + Shift + P` | Promote the active Thread entry into `pages/` |
| `Cmd + Shift + ↑` / `↓` | Move current editor block up / down |

---

## Development & Architecture

Requires **macOS 11+** or **Windows 10/11** (with WebView2 + Visual Studio C++ Build Tools), **Rust (stable)**, **Node.js 20+**, **pnpm 10+**, and **Xcode + XcodeGen** (for iOS).

```sh
pnpm install
pnpm -r test
pnpm --filter @quiet/desktop build
cargo test --workspace

# Run desktop app in development
QUIET_WORKSPACE=~/Documents/Quiet pnpm desktop:tauri dev

# Regenerate desktop screenshots (headless Chrome, mocked IPC)
pnpm --filter @quiet/desktop exec vite --port 1430 --strictPort &
node apps/desktop/scripts/ui-harness/shoot.mjs /tmp/quiet-shots http://localhost:1430/
```

```text
quiet/
├── crates/
│   ├── core/                # Shared Rust core: workspace contract, SQLite FTS5, CAS sync, starter seed
│   ├── cli/                 # `quiet` CLI binary sharing quiet-core
│   └── ffi-ios/             # C-ABI static library bridging quiet-core to iOS SwiftUI
├── packages/
│   ├── design-tokens/       # Shared Light/Dark CSS variables, badge palette, typography tokens
│   ├── editor-canvas/       # Standalone Tiptap v3 WYSIWYG canvas, IME guard, view blocks, Markdown serializer
│   └── ios-editor/          # Bundled Tiptap v3 canvas + JS bridge for iOS WKWebView
├── apps/
│   ├── desktop/             # Tauri v2 + React + TypeScript + TanStack Virtual desktop app
│   └── ios/                 # Native SwiftUI iOS app (XcodeGen project.yml)
├── assets/icon/             # App icon SVG sources & generator
└── docs/                    # DESIGN.md, DECISIONS.md, schemas & documentation screenshots
```

See [`docs/DESIGN.md`](docs/DESIGN.md), [`docs/DECISIONS.md`](docs/DECISIONS.md), [`docs/schema/frontmatter.md`](docs/schema/frontmatter.md), and [`docs/schema/view.schema.json`](docs/schema/view.schema.json) for full specifications.

---

## Feedback & License

Found a bug or have a suggestion? Open an issue on [GitHub Issues](https://github.com/abcdlsj/quiet/issues).

Licensed under the [MIT License](LICENSE).
