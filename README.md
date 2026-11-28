# Quiet

**A local-first writing and knowledge system for Markdown files on your own disk — for macOS and iOS.**
**一个本地优先的写作与知识系统：你的文字就是磁盘上的 Markdown 文件，支持 macOS 桌面端与 iPhone 移动端。**

![Quiet Thread timeline with the activity heatmap open](docs/screenshots/heatmap-light.jpg)

> Screenshots are taken from a sample workspace built from two public-domain books, Lu Xun's 《呐喊》 (1923) and Jane Austen's *Pride and Prejudice* (1813), plus generated reading notes, using the headless UI harness in `apps/desktop/scripts/ui-harness` and the iOS Simulator. They contain no real user data.
> 截图来自示例工作区：页面正文取自两部公有领域作品，鲁迅《呐喊》（1923）和简·奥斯汀《傲慢与偏见》（*Pride and Prejudice*，1813），时间流为自动生成的读书笔记，不含任何真实数据。

## Features

- **Plain files you own.** Every note and page is a Markdown file with YAML frontmatter. Quiet keeps its SQLite (WAL) derived index and sync state *outside* the workspace directory (in OS app data), so the vault stays 100% clean for iCloud Drive, Syncthing, or Git and the index can always be rebuilt from disk.
- **Serverless cross-device sync (Cloudflare R2 / S3).** Built-in lock-free Log-Structured CAS sync with optional XChaCha20-Poly1305 end-to-end encryption, semantic 3-way merge, parallel asset uploads, one-scan Desktop → iPhone QR pairing, and on-demand 1 GB LRU image caching on iOS.
- **Thread and pages.** Quick thoughts go into **Thread**, a time-ordered feed of short notes (rename it to anything you like in Settings; on disk it stays the `thread/` folder). Longer work lives in a tree of pages that nest without a depth limit and can be reordered by drag and drop. Any Thread entry can be promoted into a page.
- **Calm, Notion-style editor.** A Tiptap v3 WYSIWYG canvas with careful CJK typography, IME-safe input, image paste stored as content-addressed assets, GitHub-style callouts, and declarative `view` tables inside documents.
- **Full page view and side peek.** Pages open with a breadcrumb trail and a properties area. Opt+Click opens any page in an editable side peek that slides in from the right.
- **List or card grid.** Thread and every page's subpages can switch between a list and a virtualized masonry card grid. It stays smooth with 10,000+ notes.
- **Sub-5ms instant search.** `Cmd+K` on macOS (and the floating search button on iOS) searches titles, bodies, and tags through SQLite FTS5 with a custom Rust Chinese + Pinyin tokenizer — matching CJK substrings, full Pinyin, and Pinyin initials in milliseconds even across 10,000+ notes.
- **Native iPhone client.** Built with SwiftUI + Rust FFI (`quiet-ffi-ios`) + a pre-warmed shared Tiptap `WKWebView`. Designed around thumb-zone ergonomics: bottom frosted floating dock, right-thumb `+` half-sheet quick capture, right-edge haptic year-month scrubber, drill-down page navigation, and a native frosted keyboard formatting toolbar.
- **Activity heatmap.** A discreet activity icon in the Thread header, or in a page's Subpages header, opens a GitHub-style year grid of notes created and edited per day.
- **Adjustable typography.** Light and dark themes, plus interface font, content font, size, and line height, all applied live from Settings.
- **CLI and agents.** The `quiet` CLI shares the same Rust core, so scripts and external AI agents can add, search, and mark notes. The open editor picks up their changes live.

## 功能概览

- **文件归你所有。** 每条随笔、每个页面都是带 YAML 头信息的 Markdown 文件。Quiet 将 SQLite（WAL）派生索引与同步状态统一存放在**工作区目录之外**（系统应用数据目录），因此工作区可安全配合 iCloud Drive / Syncthing / Git 使用，且索引随时可从磁盘重建。
- **免运维跨设备同步（Cloudflare R2 / S3）。** 内置无锁 Log-Structured CAS 增量同步，支持 XChaCha20-Poly1305 端到端加密、语义三路合并、并发大图上传、桌面端生成二维码供 iPhone 扫码一键配对，以及 iPhone 端原图按需流式加载与 1 GB LRU 缓存。
- **Thread 与页面树。** 零散想法记进按时间流淌的 **Thread**（可在设置里自定义显示名称，磁盘上始终为 `thread/` 目录）；长篇写作放在页面树里，层级不限，支持拖拽排序。任意一条 Thread 记录都能一键升格为结构化页面。
- **安静的编辑器。** 基于 Tiptap v3 的所见即所得画布，为中文混排做了细致调校，输入法组字防吞字；图片按 BLAKE3 内容哈希直存本地 `assets/`，文档内可嵌入 Callout 与声明式 `view` 漂亮表格。
- **完整页面与侧边预览。** 桌面端支持面包屑、属性区与 `Opt + Click` 右侧可编辑 Side Peek；移动端采用 58pt 舒适行高推进层级与左缘右滑返回。
- **列表或卡片墙。** Thread 与每个页面的子页面均可在列表与瀑布流卡片之间切换，一万条记录依旧顺滑滚动。
- **超多文本下毫秒级检索。** 内置静态编译的 Rust FTS5 中文/拼音分词器，在 10,000 篇文档（170 万字）规模下，中文单字/子串、全拼与拼音首字母检索中位耗时均在 5ms 以内。
- **原生 iPhone 拇指端。** 纯原生 SwiftUI + Rust FFI 静态库 + 启动静默预热 Tiptap 画布：底部毛玻璃悬浮胶囊、右下角单手 `+` 半屏速记卡、右缘带震动反馈的年月快滑刻度尺、以及贴合软键盘的原生毛玻璃格式条。
- **活跃度热力图与可调排版。** 支持浅色/深色主题、字体/字号/行高实时调节，以及 Thread 和页面子树的 GitHub 风格年度活跃度热力图。
- **命令行与 AI 协作。** `quiet` CLI 与桌面端共用同一套 Rust 内核，脚本和外部 AI Agent 可直接读写与检索，打开的编辑器实时同步改动。

## Performance & Instant Search / 快速检索与超多文本延迟

Quiet separates metadata indexing from disk reads: list scrolling consumes precomputed SQLite excerpts with **zero disk I/O**, and full-text search runs locally in Rust via SQLite WAL + FTS5 with a statically registered Chinese/Pinyin (`simple`) tokenizer (no network round-trips, no debounce stall).

Measured with `cargo run --release -p quiet-core --example bench_workspace` on Apple Silicon (100 runs per search query):

| Metric / 指标 | 1,205 docs (~205K chars, 2.3 MB DB) | 10,005 docs (~1.72M chars, 19.2 MB DB) |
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

> Even at **10,000+ Markdown files and 1.72 million characters**, cold first-screen query stays under **14 ms**, timeline pagination stays under **3 ms**, and every Chinese / Pinyin / English FTS5 search stays under **5 ms median**.

## Desktop Screenshots / 桌面端截图

| | |
| :--- | :--- |
| ![Thread timeline (light)](docs/screenshots/stream-light.jpg) | ![Thread timeline (dark)](docs/screenshots/stream-dark.jpg) |
| Thread timeline, light / 随笔流（浅色） | Thread timeline, dark / 随笔流（深色） |
| ![Page detail with side peek](docs/screenshots/page-peek-light.jpg) | ![Card grid (dark)](docs/screenshots/card-grid-dark.jpg) |
| Full page with side peek / 完整页面与侧边预览 | Card grid / 卡片墙 |
| ![Settings and typography](docs/screenshots/settings-light.jpg) | ![Cmd+K search](docs/screenshots/search-light.jpg) |
| Settings and typography / 设置与排版 | `Cmd+K` instant search / 即时搜索 |
| ![Thread heatmap (dark)](docs/screenshots/heatmap-dark.jpg) | ![Page subtree heatmap (dark)](docs/screenshots/heatmap-page-dark.jpg) |
| Thread heatmap with tooltip / 随笔流热力图 | Heatmap for a page's subpages / 页面子树热力图 |

## iOS Screenshots / iPhone 移动端截图

| | | |
| :---: | :---: | :---: |
| <img src="docs/screenshots/ios-thread-light.jpg" width="240" alt="iOS Thread timeline (light)" /> | <img src="docs/screenshots/ios-heatmap-dark.jpg" width="240" alt="iOS Thread heatmap (dark)" /> | <img src="docs/screenshots/ios-grid-light.jpg" width="240" alt="iOS Card grid (light)" /> |
| Thread & floating thumb dock / 随笔流与底部悬浮区 | Activity heatmap (dark) / 年度热力图（深色） | 2-column card grid / 双栏卡片墙 |
| <img src="docs/screenshots/ios-pages-light.jpg" width="240" alt="iOS Pages drill-down" /> | <img src="docs/screenshots/ios-document-dark.jpg" width="240" alt="iOS Tiptap document editor" /> | <img src="docs/screenshots/ios-search-light.jpg" width="240" alt="iOS Instant FTS5 search" /> |
| Pages drill-down / 舒适层级页面列表 | Tiptap editor, callouts & `view` table / 正文与视图表格 | Instant CJK & Pinyin search / 即时搜索高亮 |

Regenerate desktop screenshots (headless Chrome, mocked IPC; never touches your real desktop):

```bash
pnpm --filter @quiet/desktop exec vite --port 1430 --strictPort &
node apps/desktop/scripts/ui-harness/shoot.mjs /tmp/quiet-shots http://localhost:1430/
```

## Documentation

Architecture and UI/UX baseline: [`docs/DESIGN.md`](docs/DESIGN.md)  
Engineering decisions: [`docs/DECISIONS.md`](docs/DECISIONS.md)  
Document & `view` schemas: [`docs/schema/frontmatter.md`](docs/schema/frontmatter.md), [`docs/schema/view.schema.json`](docs/schema/view.schema.json)

The stack: plain Markdown files as the single source of truth, a shared Rust core with SQLite (WAL) and FTS5 Chinese/Pinyin indexing, a standalone Tiptap v3 editor package, the `quiet` CLI, a lightweight macOS desktop app (Tauri v2 + React + TanStack Virtual), and a native SwiftUI iOS client backed by `quiet-ffi-ios` and a pre-warmed `WKWebView` editor pool.

## Repository Layout

```text
quiet/
├── crates/
│   ├── core/                # Shared Rust core: workspace contract, frontmatter, SQLite FTS5, watcher
│   ├── cli/                 # `quiet` CLI binary sharing quiet-core
│   └── ffi-ios/             # C-ABI static library bridging quiet-core to iOS SwiftUI
├── packages/
│   ├── design-tokens/       # Shared Light/Dark CSS variables, badge palette, typography tokens
│   ├── editor-canvas/       # Standalone Tiptap v3 WYSIWYG canvas, IME guard, view blocks, Markdown serializer
│   └── ios-editor/          # Bundled Tiptap v3 canvas + JS bridge for iOS WKWebView
├── apps/
│   ├── desktop/             # Tauri v2 + React + TypeScript + TanStack Virtual desktop app
│   └── ios/                 # Native SwiftUI iOS app (XcodeGen project.yml)
└── docs/
    ├── DESIGN.md            # Authoritative architecture and UI/UX guide
    ├── DECISIONS.md         # Engineering and milestone scoping decisions
    └── schema/              # Frontmatter docs and declarative `view` JSON Schema
```

## Prerequisites

- **Rust** toolchain (`rustc`, `cargo`, `rustfmt`, `clippy`) — tested with Rust 1.97+ (add `aarch64-apple-ios` / `aarch64-apple-ios-sim` for iOS builds)
- **Node.js** 20+ and **pnpm** 10+
- **macOS** Xcode (for Tauri v2 desktop builds and iOS SwiftUI builds) + **XcodeGen** (`brew install xcodegen`) for iOS

## Quick Start

Install frontend workspace dependencies:

```bash
pnpm install
```

### 1. Build & Run the `quiet` CLI

```bash
cargo build --release -p quiet-cli
./target/release/quiet --help
```

Workspace path resolution order:
1. `--workspace <path>` flag
2. `QUIET_WORKSPACE` environment variable
3. Default `~/Documents/Quiet`

Example CLI workflow:

```bash
# Initialize a local workspace
./target/release/quiet --workspace ~/Documents/Quiet init

# Capture a new ULID stream note (or pipe via stdin; --created-at preserves historical dates)
./target/release/quiet add "Observed an anomaly in the observatory star chart." --tag novel
./target/release/quiet add "Migrated entry" --created-at 2024-05-01T09:30:00+08:00 --tag reading --processed

# Ingest local images into content-addressed assets/<shard>/<hash>.<ext>
./target/release/quiet asset add ./cover.png --json

# Create, read, update, move, or promote pages in pages/
./target/release/quiet page create "Chapter 1" --parent pages/Novel.md --body-file ./ch1.md
./target/release/quiet read pages/Novel.md --json
./target/release/quiet write pages/Novel.md --prop status=editing --body-file ./novel.md

# Search with Chinese characters, substrings, Pinyin, initials, or English
./target/release/quiet search "rszy" --json

# Inspect unprocessed notes for external agent pipelines
./target/release/quiet list-unprocessed --since 7d --json

# Mark entries processed atomically
./target/release/quiet mark-processed <ULID>

# Inspect structured pages/ hierarchy
./target/release/quiet tree --json

# Atomically replace or append a declarative ```view block from stdin (updates open editor live)
cat view.yaml | ./target/release/quiet upsert-view pages/Characters.md --view-id character-status

# Verify workspace integrity (index sync, orphan page folders, broken assets/links, frontmatter)
./target/release/quiet check --json
```

#### Importing from Notion Export / Obsidian / Markdown with an AI Agent

Instead of shipping a brittle one-off importer script, `quiet --help` (and every `quiet <subcommand> --help`) documents Quiet's full workspace contract, input formats, Notion conversion checklist, and examples directly inside the CLI. Just point your AI agent (Claude Code, Codex, Cursor, etc.) at your unzipped export directory and ask:

> "Import `/path/to/Notion-Export` into my Quiet workspace (`~/Documents/Quiet`). Run `quiet --help` first to follow Quiet's workspace contract, ask me which folders/databases should go to Thread (`thread/`) vs Pages (`pages/`), ingest images with `quiet asset add`, and verify with `quiet reindex && quiet check --json`."

#### 使用 AI Agent 从 Notion Export / Obsidian / Markdown 导入

Quiet 不内置脆弱的一次性迁移脚本，而是将完整的工作区格式契约、传参规范、Notion 转换注意点与命令示例直接写进了 `quiet --help`（以及每个子命令的 `--help`）。把解压后的导出目录路径发给任意 AI Agent（Claude Code、Codex、Cursor 等）即可：

> 「帮我把 `/path/to/Notion-Export` 导入到 Quiet 工作区（`~/Documents/Quiet`）。先执行 `quiet --help` 了解格式和命令规范，先跟我确认哪些目录/数据库进 Thread 随笔流（`thread/`）、哪些进页面树（`pages/`），图片用 `quiet asset add` 导入，最后用 `quiet reindex && quiet check --json` 检查确认。」

### 2. Run the Desktop App (Development)

```bash
QUIET_WORKSPACE=~/Documents/Quiet pnpm desktop:tauri dev
```

### 3. Build the macOS Desktop Bundle (Release)

```bash
pnpm --filter @quiet/desktop tauri build --bundles app
```

The standalone macOS bundle is generated at:

```text
target/release/bundle/macos/Quiet.app
```

Launch with a custom workspace if desired:

```bash
QUIET_WORKSPACE=~/Documents/Quiet open -n target/release/bundle/macos/Quiet.app
```

On macOS, closing the window (`Cmd + W` or red close button) hides the window for instant warm wake on Dock click; `Cmd + Q` quits normally.

### 4. Build & Run the iOS App

```bash
# Build @quiet/ios-editor bundle, compile libquiet_ffi_ios.a, generate Quiet.xcodeproj, and build for iOS Simulator
pnpm ios:build

# Open in Xcode to run on iOS Simulator or a physical iPhone
open apps/ios/Quiet.xcodeproj
```

For an iOS device build (`aarch64-apple-ios`):

```bash
pnpm ios:build:device
```

## Opening Markdown Files

Quiet can open any `.md` / `.markdown` file by path. Files under the workspace's `thread/` or `pages/` open as normal notes and pages. Any other file opens in a **temporary read-only view**: the original file is never modified or auto-indexed, a `Temporary · Read-only` badge shows its full path, and outside edits reload automatically. Click the top-right **Follow** button to either **Copy to Inbox** (copies into `pages/Inbox/` and indexes for search and editing) or **Pin in Inbox (read-only)** so it stays in the sidebar Inbox across restarts.

- **CLI:** `quiet open notes/draft.md`, or the shorthand `quiet notes/draft.md` (when the argument is an existing file and not a subcommand). The path is resolved against the current directory and handed to the app with `open -a Quiet` (falls back to bundle id `app.quiet.desktop`). Set `QUIET_APP=/path/to/Quiet.app` to target a specific build.
- **Finder & Default App:** drag a Markdown file onto the Quiet window or Dock icon, right-click **Open With > Quiet**, or use **Settings → System → Default Markdown app** on macOS to register Quiet for double-clicking `.md` files.
- **Open Dialog & `Cmd + K`:** press `Cmd + O` to pick a file from Finder, or type a path in `Cmd + K` starting with `/`, `~`, `./`, `../`, or ending with `.md`.
- **Recently Viewed:** click the small history icon in the top-right titlebar to jump back to recently viewed pages and temporary files (persisted per workspace in Quiet's local app data directory).

### 打开任意 Markdown 文件

Quiet 可以按路径打开任意 `.md` / `.markdown` 文件。位于工作区 `thread/` 或 `pages/` 下的文件按普通随笔、页面打开；其他文件进入**临时只读查看态**：不会写回原文件，也不会自动收进索引，顶部有清晰的「Temporary · Read-only」标记和完整路径，外部修改时仍会自动重载。点击右上角「Follow」按钮可决定**复制到 Inbox**（复制进 `pages/Inbox/` 并纳入全文检索与编辑）或**仅关注（只读）**以在侧边栏 Inbox 持久保留。

- **命令行：** `quiet open notes/draft.md`，或简写 `quiet notes/draft.md`（参数是已存在的文件且不是子命令名时生效）。路径按当前目录解析，再通过 `open -a Quiet` 交给桌面端（找不到时改用 bundle id `app.quiet.desktop`）。设置 `QUIET_APP=/path/to/Quiet.app` 可指定某个构建。
- **访达与默认应用：** 将 Markdown 文件拖入 Quiet 窗口或程序坞图标、右键「打开方式 > Quiet」，或在 macOS **设置 → System → Default Markdown app** 中一键设为 `.md` 默认预览应用。
- **打开对话框与 `Cmd + K`：** 按 `Cmd + O` 唤起系统文件选择框，或在 `Cmd + K` 中输入以 `/`、`~`、`./`、`../` 开头或以 `.md` 结尾的路径。
- **最近查看历史：** 点击窗口右上角的轻量历史图标，可快速跳回当前工作区最近查看过的页面和临时文件（按工作区保存在本机应用数据目录中）。

## Cross-Device Sync (Cloudflare R2 / S3)

Quiet supports **serverless cross-device sync** across macOS, iPhone, and the `quiet` CLI using **Cloudflare R2** (10 GB storage + zero egress fees on the free tier) or any S3-compatible bucket (AWS S3, MinIO, Aliyun OSS, Tencent COS). Because local derived state (`index.db`, recent views, sync state) lives *outside* the workspace folder, you can also safely use **iCloud Drive** (enable iOS 18's *Keep Downloaded*), **Syncthing**, or **Git**.

### Quick Setup with Cloudflare R2

1. **Create an R2 bucket via Wrangler CLI** (no global install needed):

   ```bash
   pnpm dlx wrangler login
   pnpm dlx wrangler r2 bucket create quiet-vault
   ```

   Note your **Account ID** printed by `pnpm dlx wrangler whoami`; your S3 API endpoint is:
   `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`

2. **Create a bucket-scoped R2 API Token**:
   - Open Cloudflare Dashboard → **R2 Object Storage** → **Manage R2 API Tokens** → **Create API Token**.
   - Choose **Object Read & Write** and scope it to **`quiet-vault`**.
   - Copy the generated **Access Key ID** and **Secret Access Key**.

3. **Connect Quiet (CLI or Desktop — both share the same local config)**:

   ```bash
   quiet sync init \
     --provider r2 \
     --endpoint "https://<ACCOUNT_ID>.r2.cloudflarestorage.com" \
     --bucket quiet-vault \
     --access-key "<ACCESS_KEY_ID>" \
     --secret-key "<SECRET_ACCESS_KEY>" \
     --encrypt

   # Run the initial sync (uploads assets concurrently with live progress)
   quiet sync
   ```

   Or open Quiet Desktop → **Settings (`Cmd + ,`) → Sync · Cloudflare R2 / S3** → click **Generate** for a 256-bit XChaCha20-Poly1305 E2EE key → **Test connection** → **Save** → **Sync now**.

4. **Pair iPhone in 3 seconds**:
   - On macOS Desktop, open **Settings → Sync → Pair iPhone** to display a pairing QR code (or run `quiet sync export-uri`).
   - On iPhone, open **Settings → Sync → Scan Pairing QR Code** (or **Paste Pairing URI…**). Quiet iOS automatically imports the bucket credentials & E2EE key and enables **On-demand (1 GB LRU)** image caching so large desktop attachments don't fill your phone.

### 跨设备同步配置指南（Cloudflare R2 / S3）

Quiet 支持在 macOS、iPhone 与 `quiet` CLI 之间通过 **Cloudflare R2**（免费额度 10 GB 存储、零出口流量费）或任意 S3 兼容对象存储（AWS S3、MinIO、阿里云 OSS、腾讯云 COS）实现**零服务端跨设备同步**。同时，由于 SQLite 索引与运行态全部存放在工作区外，直接用 **iCloud Drive**（建议开启 iOS 18 文件夹「保持下载」）、**Syncthing** 或 **Git** 也是完全安全的。

1. **用 Wrangler CLI 一行创建 R2 Bucket**（无需全局安装）：

   ```bash
   pnpm dlx wrangler login
   pnpm dlx wrangler r2 bucket create quiet-vault
   ```

   通过 `pnpm dlx wrangler whoami` 查看你的 `Account ID`，对应的 S3 API Endpoint 为：
   `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`（注意不要填 `*.r2.dev` 公开域名）。

2. **创建最小权限 R2 API Token**：
   - 打开 Cloudflare 控制台 → **R2 Object Storage** → **Manage R2 API Tokens** → **Create API Token**。
   - 权限选 **Object Read & Write**，在 **Specify bucket(s)** 中仅勾选 **`quiet-vault`**。
   - 创建完成后复制 **`Access Key ID`** 与 **`Secret Access Key`**。

3. **在 CLI 或桌面端完成配置**（两者共享本机同一份配置）：

   ```bash
   quiet sync init \
     --provider r2 \
     --endpoint "https://<ACCOUNT_ID>.r2.cloudflarestorage.com" \
     --bucket quiet-vault \
     --access-key "<ACCESS_KEY_ID>" \
     --secret-key "<SECRET_ACCESS_KEY>" \
     --encrypt

   # 执行首次全量同步（支持 6 并发大图上传与实时进度显示）
   quiet sync
   ```

   也可以直接在桌面端 `Cmd + ,` → **Sync · Cloudflare R2 / S3** 填写信息，点击 **Generate** 生成 256-bit 端到端加密密钥 → **Test connection** → **Save** → **Sync now**。

4. **iPhone 扫码一键配对**：
   - 桌面端进入 **Settings → Sync → Pair iPhone** 展示配对二维码（或终端执行 `quiet sync export-uri`）。
   - iPhone 端进入 **Settings → Sync → Scan Pairing QR Code** 扫码即可自动导入凭据与 E2EE 密钥，并默认启用 **On-demand (1 GB LRU)** 按需图片缓存，避免桌面端大图占满手机存储。

## Desktop Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Cmd + K` | Global instant search (`Enter` opens in the main pane, `Opt + Enter` opens in the side peek) |
| `Cmd + O` | Open a local Markdown file in temporary read-only view |
| `Opt + Click` (page) | Open a page in the editable side peek |
| `Esc` / `Cmd + Shift + \` | Close the side peek |
| `Cmd + \` | Collapse / expand sidebar (hover left edge to peek) |
| `Cmd + J` / `N` | Floating Quick Capture from anywhere / expand inline Quick Capture on Thread |
| `Cmd + [` / `Cmd + ]` | Navigate history back / forward |
| `Cmd + ,` | Open Settings |
| `Cmd + Shift + P` | Promote the active Thread entry into the `pages/` tree |
| `Cmd + Shift + ↑` / `↓` | Move current editor block up / down without drag handles |

## Quality Checks & Benchmarks

Run all Rust, TypeScript, Desktop, and iOS verification gates:

```bash
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm typecheck
pnpm test
pnpm desktop:build
pnpm ios:build
```

Generate a 1,200-entry or 10,000-entry benchmark workspace and measure indexing, cold open, and FTS5 CJK/Pinyin search latencies:

```bash
cargo run --release -p quiet-core --example bench_workspace -- /tmp/quiet-bench-1200 1200
cargo run --release -p quiet-core --example bench_workspace -- /tmp/quiet-bench-10000 10000
```

Run automated live macOS desktop telemetry (cold start, resident warm re-show, virtualized scroll, and WebView IPC search):

```bash
QUIET_WORKSPACE=/tmp/quiet-bench-1200 \
QUIET_BENCH_REPORT=/tmp/quiet-desktop-bench.json \
./target/release/bundle/macos/Quiet.app/Contents/MacOS/quiet-desktop
cat /tmp/quiet-desktop-bench.json
```
