# Quiet

**A local-first writing and knowledge system for Markdown files on your own disk.**
**一个本地优先的写作与知识系统：你的文字就是磁盘上的 Markdown 文件。**

![Quiet Memos timeline with the activity heatmap open](docs/screenshots/heatmap-light.jpg)

> Screenshots are taken from a sample workspace built from two public-domain books, Lu Xun's 《呐喊》 (1923) and Jane Austen's *Pride and Prejudice* (1813), plus generated reading notes, using the headless UI harness in `apps/desktop/scripts/ui-harness`. They contain no real user data.
> 截图来自示例工作区：页面正文取自两部公有领域作品，鲁迅《呐喊》（1923）和简·奥斯汀《傲慢与偏见》（*Pride and Prejudice*，1813），随笔流是自动生成的读书笔记。由 `apps/desktop/scripts/ui-harness` 中的无头浏览器脚本拍摄，不含任何真实数据。

## Features

- **Plain files you own.** Every note and page is a Markdown file with YAML frontmatter. Quiet keeps a SQLite (WAL) index next to them, and that index can always be rebuilt from the files.
- **Memos and pages.** Quick thoughts go into Memos, a time-ordered feed of short notes (rename it to "Threads" or anything else in Settings; on disk it stays the `stream/` folder). Longer work lives in a tree of pages that nest without a depth limit and can be reordered by drag and drop. Any memo can be promoted into a page.
- **Calm, Notion-style editor.** A Tiptap v3 WYSIWYG canvas with careful CJK typography, IME-safe input, image paste stored as content-addressed assets, and declarative `view` tables inside documents.
- **Full page view and side peek.** Pages open with a breadcrumb trail and a properties area. Opt+Click opens any page in an editable side peek that slides in from the right.
- **List or card grid.** Memos and every page's subpages can switch between a list and a virtualized masonry card grid. It stays smooth with 10,000 notes.
- **Instant search.** `Cmd+K` searches titles, bodies and tags through FTS5, with Chinese substring, Pinyin and initials matching.
- **Activity heatmap.** A small activity icon in the Memos header, or in a page's Subpages header, opens a GitHub-style year grid of notes created and edited per day.
- **Adjustable typography.** Light and dark themes, plus the interface font, content font, size and line height, all applied live from Settings.
- **CLI and agents.** The `quiet` CLI shares the same Rust core, so scripts and external AI agents can add, search and mark notes. The open editor picks up their changes live.

## 功能概览

- **文件归你所有。** 每条随笔、每个页面都是带 YAML 头信息的 Markdown 文件。Quiet 在旁边维护一份 SQLite（WAL）索引，索引随时可以从文件重建。
- **随笔流与页面树。** 零散想法记进按时间排列的随笔流（界面名为 Memos，可在设置里改成 Threads 或自定义名称，磁盘上仍是 `stream/` 目录）；长篇写作放在页面树里，层级不限，可以拖拽排序。任何一条随笔都能一键升格为页面。
- **安静的编辑器。** 基于 Tiptap v3 的所见即所得画布，为中文排版做了细致调校，输入法组字不会被打断。粘贴的图片按内容哈希存进本地资源目录，文档里还可以嵌入声明式的 `view` 表格。
- **完整页面与侧边预览。** 页面带面包屑路径和属性区。按住 Option 点击任意页面，会从右侧滑出一个可直接编辑的预览面板。
- **列表或卡片墙。** 随笔流和每个页面的子页面都可以在列表和瀑布流卡片之间切换，一万条随笔依然流畅滚动。
- **即时搜索。** `Cmd+K` 通过 FTS5 检索标题、正文和标签，支持中文子串、全拼和拼音首字母。
- **活跃度热力图。** 随笔流标题栏或页面「子页面」栏里有一个不起眼的小图标，点开就是一张 GitHub 风格的年度格子图，显示每天新建和编辑了多少内容。
- **可调的排版。** 浅色与深色主题，界面字体、正文字体、字号和行高都能在设置里调整，即时生效。
- **命令行与 AI 协作。** `quiet` 命令行工具与桌面端共用同一个 Rust 内核，脚本和外部 AI Agent 可以新增、搜索、标记笔记，正在打开的编辑器会实时同步这些改动。

## Screenshots

| | |
| :--- | :--- |
| ![Memos timeline (light)](docs/screenshots/stream-light.jpg) | ![Memos timeline (dark)](docs/screenshots/stream-dark.jpg) |
| Memos timeline, light / 随笔流（浅色） | Memos timeline, dark / 随笔流（深色） |
| ![Page detail with side peek](docs/screenshots/page-peek-light.jpg) | ![Card grid (dark)](docs/screenshots/card-grid-dark.jpg) |
| Full page with side peek / 完整页面与侧边预览 | Card grid / 卡片墙 |
| ![Settings and typography](docs/screenshots/settings-light.jpg) | ![Cmd+K search](docs/screenshots/search-light.jpg) |
| Settings and typography / 设置与排版 | `Cmd+K` search / 即时搜索 |
| ![Memos heatmap (dark)](docs/screenshots/heatmap-dark.jpg) | ![Page subtree heatmap (dark)](docs/screenshots/heatmap-page-dark.jpg) |
| Memos heatmap with tooltip / 随笔流热力图 | Heatmap for a page's subpages / 页面子树热力图 |

Regenerate the screenshots (headless Chrome, mocked IPC; it never drives the real desktop). The book texts live in `apps/desktop/scripts/ui-harness/fixture-texts.json`:

```bash
pnpm --filter @quiet/desktop exec vite --port 1430 --strictPort &
node apps/desktop/scripts/ui-harness/shoot.mjs /tmp/quiet-shots http://localhost:1430/
```

## Documentation

Architecture and UI/UX baseline: [`docs/DESIGN.md`](docs/DESIGN.md)  
Engineering decisions: [`docs/DECISIONS.md`](docs/DECISIONS.md)  
Document & `view` schemas: [`docs/schema/frontmatter.md`](docs/schema/frontmatter.md), [`docs/schema/view.schema.json`](docs/schema/view.schema.json)

The stack: plain Markdown files as the single source of truth, a shared Rust core with SQLite (WAL) and FTS5 Chinese/Pinyin indexing, a standalone Tiptap v3 editor package, the `quiet` CLI, and a lightweight macOS desktop app built with Tauri v2, React and TanStack Virtual.

## Repository Layout

```text
quiet/
├── crates/
│   ├── core/                # Shared Rust core: workspace contract, frontmatter, SQLite FTS5, watcher
│   └── cli/                 # `quiet` CLI binary sharing quiet-core
├── packages/
│   ├── design-tokens/       # Shared Light/Dark CSS variables, badge palette, typography tokens
│   └── editor-canvas/       # Standalone Tiptap v3 WYSIWYG canvas, IME guard, view blocks, Markdown serializer
├── apps/
│   └── desktop/             # Tauri v2 + React + TypeScript + TanStack Virtual desktop app
└── docs/
    ├── DESIGN.md            # Authoritative architecture and UI/UX guide
    ├── DECISIONS.md         # Engineering and milestone scoping decisions
    └── schema/              # Frontmatter docs and declarative `view` JSON Schema
```

## Prerequisites

- **Rust** toolchain (`rustc`, `cargo`, `rustfmt`, `clippy`) — tested with Rust 1.97+
- **Node.js** 20+ and **pnpm** 10+
- **macOS** Xcode Command Line Tools (for Tauri v2 / WebKit desktop builds)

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
./target/release/quiet add "Migrated memo" --created-at 2024-05-01T09:30:00+08:00 --tag reading --processed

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

> "Import `/path/to/Notion-Export` into my Quiet workspace (`~/Documents/Quiet`). Run `quiet --help` first to follow Quiet's workspace contract, ask me which folders/databases should go to Memos (`stream/`) vs Pages (`pages/`), ingest images with `quiet asset add`, and verify with `quiet reindex && quiet check --json`."

#### 使用 AI Agent 从 Notion Export / Obsidian / Markdown 导入

Quiet 不内置脆弱的一次性迁移脚本，而是将完整的工作区格式契约、传参规范、Notion 转换注意点与命令示例直接写进了 `quiet --help`（以及每个子命令的 `--help`）。把解压后的导出目录路径发给任意 AI Agent（Claude Code、Codex、Cursor 等）即可：

> 「帮我把 `/path/to/Notion-Export` 导入到 Quiet 工作区（`~/Documents/Quiet`）。先执行 `quiet --help` 了解格式和命令规范，先跟我确认哪些目录/数据库进随笔流（`stream/`）、哪些进页面树（`pages/`），图片用 `quiet asset add` 导入，最后用 `quiet reindex && quiet check --json` 检查确认。」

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

## Opening Markdown Files

Quiet can open any `.md` / `.markdown` file by path. Files under the workspace's `stream/` or `pages/` open as normal notes and pages. Any other file opens in a **temporary read-only view**: the original file is never modified or auto-indexed, a `Temporary · Read-only` badge shows its full path, and outside edits reload automatically. Click the top-right **Follow** button to either **Copy to Inbox** (copies into `pages/Inbox/` and indexes for search and editing) or **Pin in Inbox (read-only)** so it stays in the sidebar Inbox across restarts.

- **CLI:** `quiet open notes/draft.md`, or the shorthand `quiet notes/draft.md` (when the argument is an existing file and not a subcommand). The path is resolved against the current directory and handed to the app with `open -a Quiet` (falls back to bundle id `app.quiet.desktop`). Set `QUIET_APP=/path/to/Quiet.app` to target a specific build.
- **Finder & Default App:** drag a Markdown file onto the Quiet window or Dock icon, right-click **Open With > Quiet**, or use **Settings → System → Default Markdown app** on macOS to register Quiet for double-clicking `.md` files.
- **Open Dialog & `Cmd + K`:** press `Cmd + O` to pick a file from Finder, or type a path in `Cmd + K` starting with `/`, `~`, `./`, `../`, or ending with `.md`.
- **Recently Viewed:** click the small history icon in the top-right titlebar to jump back to recently viewed pages and temporary files (persisted per workspace in `.internal/recent.json`).

### 打开任意 Markdown 文件

Quiet 可以按路径打开任意 `.md` / `.markdown` 文件。位于工作区 `stream/` 或 `pages/` 下的文件按普通随笔、页面打开；其他文件进入**临时只读查看态**：不会写回原文件，也不会自动收进索引，顶部有清晰的「Temporary · Read-only」标记和完整路径，外部修改时仍会自动重载。点击右上角「Follow」按钮可决定**复制到 Inbox**（复制进 `pages/Inbox/` 并纳入全文检索与编辑）或**仅关注（只读）**以在侧边栏 Inbox 持久保留。

- **命令行：** `quiet open notes/draft.md`，或简写 `quiet notes/draft.md`（参数是已存在的文件且不是子命令名时生效）。路径按当前目录解析，再通过 `open -a Quiet` 交给桌面端（找不到时改用 bundle id `app.quiet.desktop`）。设置 `QUIET_APP=/path/to/Quiet.app` 可指定某个构建。
- **访达与默认应用：** 将 Markdown 文件拖入 Quiet 窗口或程序坞图标、右键「打开方式 > Quiet」，或在 macOS **设置 → System → Default Markdown app** 中一键设为 `.md` 默认预览应用。
- **打开对话框与 `Cmd + K`：** 按 `Cmd + O` 唤起系统文件选择框，或在 `Cmd + K` 中输入以 `/`、`~`、`./`、`../` 开头或以 `.md` 结尾的路径。
- **最近查看历史：** 点击窗口右上角的轻量历史图标，可快速跳回当前工作区最近查看过的页面和临时文件（本地持久化在 `.internal/recent.json`）。

## Desktop Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Cmd + K` | Global instant search (`Enter` opens in the main pane, `Opt + Enter` opens in the side peek) |
| `Cmd + O` | Open a local Markdown file in temporary read-only view |
| `Opt + Click` (page) | Open a page in the editable side peek |
| `Esc` / `Cmd + Shift + \` | Close the side peek |
| `Cmd + \` | Collapse / expand sidebar (hover left edge to peek) |
| `Cmd + J` / `N` | Floating Quick Capture from anywhere / expand inline Quick Capture on Memos |
| `Cmd + [` / `Cmd + ]` | Navigate history back / forward |
| `Cmd + ,` | Open Settings |
| `Cmd + Shift + P` | Promote the active memo into the `pages/` tree |
| `Cmd + Shift + ↑` / `↓` | Move current editor block up / down without drag handles |

## Quality Checks & Benchmarks

Run all Rust and TypeScript verification gates:

```bash
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm typecheck
pnpm test
pnpm desktop:build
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
