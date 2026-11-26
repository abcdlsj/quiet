# Quiet

A local-first personal writing and knowledge system with plain Markdown files as the single source of truth, a shared Rust core with SQLite (WAL) + FTS5 Chinese/Pinyin indexing, a companion CLI (`quiet`) for terminal and external AI agent workflows, and a lightweight macOS desktop app built with Tauri v2, React, and TanStack Virtual.

Architecture and UI/UX baseline: [`docs/DESIGN.md`](docs/DESIGN.md)  
Engineering decisions: [`docs/DECISIONS.md`](docs/DECISIONS.md)

## Repository Layout

```text
quiet/
├── crates/
│   ├── core/                # Shared Rust core: workspace contract, frontmatter, SQLite FTS5, watcher
│   └── cli/                 # `quiet` CLI binary sharing quiet-core
├── packages/
│   └── design-tokens/       # Shared Light/Dark CSS variables, badge palette, typography tokens
├── apps/
│   └── desktop/             # Tauri v2 + React + TypeScript + TanStack Virtual desktop app
└── docs/
    ├── DESIGN.md            # Authoritative architecture and UI/UX guide
    ├── DECISIONS.md         # Engineering and milestone scoping decisions
    └── schema/              # Frontmatter and declarative view block schemas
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

# Capture a new ULID stream note (or pipe via stdin)
./target/release/quiet add "Observed an anomaly in the observatory star chart." --tag novel

# Search with Chinese characters, substrings, Pinyin, initials, or English
./target/release/quiet search "rszy" --json

# Inspect unprocessed notes for external agent pipelines
./target/release/quiet list-unprocessed --since 7d --json

# Mark entries processed atomically
./target/release/quiet mark-processed <ULID>

# Inspect structured pages/ hierarchy
./target/release/quiet tree --json

# Atomically replace or append a declarative ```view block from stdin
cat view.yaml | ./target/release/quiet upsert-view pages/Characters.md --view-id character-status
```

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

## Desktop Shortcuts (M1)

| Shortcut | Action |
| :--- | :--- |
| `Cmd + K` | Open / close global instant search palette |
| `Cmd + \` | Collapse / expand sidebar (hover left edge to peek) |
| `Cmd + J` | Open floating Quick Capture from any view |
| `N` | Expand inline Quick Capture bar on Stream & Notes |
| `Cmd + [` / `Cmd + ]` | Navigate history back / forward |

## Benchmarks & Verification

Run the Rust and TypeScript quality checks:

```bash
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm typecheck
```

Generate a 1,200-entry (or 10,000-entry) test workspace and benchmark indexing, cold open, and FTS5 CJK/Pinyin search:

```bash
cargo run --release -p quiet-core --example bench_workspace -- /tmp/quiet-bench-1200 1200
cargo run --release -p quiet-core --example bench_workspace -- /tmp/quiet-bench-10000 10000
```

Run automated live macOS desktop telemetry (cold start, virtualized scrolling, and end-to-end WebView IPC search) against a benchmark workspace:

```bash
QUIET_WORKSPACE=/tmp/quiet-bench-1200 \
QUIET_BENCH_REPORT=/tmp/quiet-desktop-bench.json \
./target/release/bundle/macos/Quiet.app/Contents/MacOS/quiet-desktop
cat /tmp/quiet-desktop-bench.json
```
