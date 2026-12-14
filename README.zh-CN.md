<p align="center">
  <img src="assets/icon/appicon.svg" width="112" alt="Quiet 图标">
</p>

<h1 align="center">Quiet</h1>

<p align="center">
  <b>一个本地优先的写作与知识系统：你的文字就是磁盘上的 Markdown 文件，支持 macOS、Windows 桌面端与 iPhone 移动端。</b><br>
  基于 Rust、SQLite FTS5、Tiptap v3、Tauri v2 与原生 SwiftUI 构建。
</p>

<p align="center">
  <a href="README.md"><img src="https://img.shields.io/badge/English-52525b?style=for-the-badge" alt="English"></a>
  <a href="README.zh-CN.md"><img src="https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-141416?style=for-the-badge" alt="简体中文"></a>
</p>

<p align="center">
  <a href="https://github.com/abcdlsj/quiet/releases/latest">
    <img src="https://img.shields.io/github/v/release/abcdlsj/quiet?style=flat-square&color=141416&labelColor=27272a" alt="最新版本">
  </a>
  <a href="https://github.com/abcdlsj/quiet/releases">
    <img src="https://img.shields.io/github/downloads/abcdlsj/quiet/total?style=flat-square&color=141416&labelColor=27272a" alt="总下载量">
  </a>
  <img src="https://img.shields.io/badge/macOS%2013%2B-Windows%2010%2B%20%C2%B7%20iOS%2018%2B-141416?style=flat-square&logo=apple&logoColor=white&labelColor=27272a" alt="macOS 13+、Windows 10+ 与 iOS 18+">
  <img src="https://img.shields.io/badge/Rust-Tauri%20v2%20%C2%B7%20SwiftUI-141416?style=flat-square&logo=rust&logoColor=white&labelColor=27272a" alt="Rust · Tauri v2 · SwiftUI">
  <a href="https://github.com/abcdlsj/quiet/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/abcdlsj/quiet/ci.yml?branch=main&style=flat-square&label=CI&labelColor=27272a" alt="CI 状态">
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/github/license/abcdlsj/quiet?style=flat-square&color=141416&labelColor=27272a" alt="MIT 协议">
  </a>
</p>

<p align="center">
  <a href="https://github.com/abcdlsj/quiet/releases/latest">下载安装包（macOS / Windows）</a>
  &nbsp;·&nbsp;
  <a href="#核心特性">核心特性</a>
  &nbsp;·&nbsp;
  <a href="#界面预览">界面预览</a>
  &nbsp;·&nbsp;
  <a href="#跨设备同步cloudflare-r2--s3">跨设备同步</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/abcdlsj/quiet/issues">问题反馈</a>
</p>

<p align="center">
  <code>brew install --cask abcdlsj/tap/quiet</code>
</p>

<p align="center">
  <img src="assets/social/social-preview-2400x1260.png" width="840" alt="Quiet — 面向 macOS 与 iOS 的本地优先 Markdown 笔记系统">
</p>

<p align="center">
  <img src="assets/social/demo.webp" width="840" alt="Quiet 15 秒功能演示：Thread 随笔流、正文与侧边速览、Cmd+K 检索、年度活跃度热力图">
</p>


> 截图来自示例工作区：页面正文取自公有领域作品——鲁迅《呐喊》（1923）、简·奥斯汀《傲慢与偏见》（1813），排版预览同时展示中 / 英 / 日三语（含夏目漱石《吾輩は猫である》），不含任何真实数据。新用户首次安装仅自带两篇看完可删的引导文档（欢迎说明 + Markdown 格式参考），未修改时扫码配对桌面端也会自动清理，不会污染 Mac 笔记库。

---

## 界面预览

### 桌面端（macOS / Windows）

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/stream-light.jpg" alt="随笔流（浅色）"><br>
      <sub><b>Thread 随笔流（浅色）</b> — 专注回顾的时间流与随时速记</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/stream-dark.jpg" alt="随笔流（深色）"><br>
      <sub><b>Thread 随笔流（深色）</b> — 柔和碳黑纸面，适合夜间阅读与写作</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/page-peek-light.jpg" alt="完整页面与侧边预览"><br>
      <sub><b>完整页面与 Side Peek</b> — 面包屑、属性区与 <code>Opt+Click</code> 可编辑侧边预览</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/card-grid-dark.jpg" alt="卡片墙（深色）"><br>
      <sub><b>虚拟化瀑布流卡片墙</b> — 一万条笔记依旧丝滑滚动</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/settings-light.jpg" alt="设置与中英日实时排版预览"><br>
      <sub><b>中 / 英 / 日三语排版实时预览</b> — 一次性对比多语种字体、字号与行高</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/search-light.jpg" alt="Cmd+K 即时搜索"><br>
      <sub><b><code>Cmd+K</code> 毫秒级搜索</b> — 中文子串、全拼与拼音首字母即时命中</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/heatmap-dark.jpg" alt="随笔流热力图（深色）"><br>
      <sub><b>随笔流年度热力图</b> — 悬浮查看每日创作与编辑频次</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/heatmap-page-dark.jpg" alt="页面子树热力图（深色）"><br>
      <sub><b>页面子树热力图</b> — 追踪单本书稿或项目的持续推进节奏</sub>
    </td>
  </tr>
</table>

### iPhone 移动端（原生 SwiftUI + Rust FFI）

<table>
  <tr>
    <td width="33%" align="center">
      <img src="docs/screenshots/ios-thread-light.jpg" width="240" alt="iOS 随笔流与底部悬浮区"><br>
      <sub><b>随笔流与底部悬浮胶囊</b> — 单手大拇指热区与右下角速记</sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/screenshots/ios-heatmap-dark.jpg" width="240" alt="iOS 年度热力图（深色）"><br>
      <sub><b>年度活跃度热力图</b> — 深色模式下的写作节奏回顾</sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/screenshots/ios-grid-light.jpg" width="240" alt="iOS 双栏卡片墙"><br>
      <sub><b>双栏卡片墙</b> — 随时切换紧凑视觉浏览</sub>
    </td>
  </tr>
  <tr>
    <td width="33%" align="center">
      <img src="docs/screenshots/ios-pages-light.jpg" width="240" alt="iOS 页面层级列表"><br>
      <sub><b>舒适层级页面列表</b> — 58pt 行高推进与左缘右滑返回</sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/screenshots/ios-document-dark.jpg" width="240" alt="iOS Tiptap 编辑器"><br>
      <sub><b>Tiptap v3 画布</b> — Callout、原生键盘工具条与 <code>view</code> 表格</sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/screenshots/ios-search-light.jpg" width="240" alt="iOS 即时搜索"><br>
      <sub><b>即时全文与拼音检索</b> — 毫秒级本地高亮命中</sub>
    </td>
  </tr>
</table>

---

## 核心特性

### 文件归你所有，纯粹 Markdown
- **零锁定本地真相**：每条随笔、每个页面都是带 YAML Frontmatter 的干净 `.md` 文件。SQLite（WAL）派生索引与同步状态统一存放在**工作区目录之外**（系统应用数据目录），因此工作区可安全配合 iCloud Drive / Syncthing / Git 使用，且索引随时可从磁盘重建。
- **Thread 与无限层级页面树**：零散想法记进按时间流淌的 **Thread**（磁盘目录为 `thread/`，设置里可自定义显示名称）；长篇写作放在 `pages/` 页面树中，层级不限且支持拖拽排序。任意一条随笔均可无损升格为结构化页面，ULID 与反向链接不断裂。
- **安静的 Notion 风格编辑器**：基于 Tiptap v3 的所见即所得画布，针对中英日混排做了细腻调校，输入法组字防吞字；粘贴图片按 BLAKE3 内容哈希直存 `assets/`，支持 Callout 提示块与声明式 `view` 漂亮表格。
- **中 / 英 / 日三语同步排版预览**：在设置中调节浅色/深色主题、界面字体、正文字体、字号与行高时，**同时预览中文、英文与日文**的实际排版效果，无需切语言反复试看。
- **克制的新手引导**：新安装仅生成 2 篇看完即可删除的说明文档（欢迎说明 + Markdown 格式参考），绝不往用户笔记库塞入大量演示文本。

### 免运维跨设备同步与原生 iPhone 端
- **无锁 CAS 增量同步（Cloudflare R2 / S3）**：无需自建服务端，支持 XChaCha20-Poly1305 端到端加密、语义三路合并、无冲突 `_order.json` 排序合并以及 6 并发大图传输。
- **3 秒桌面端 → iPhone 扫码配对**：桌面端打开 **Settings → Sync → Pair iPhone** 展示二维码，iPhone 扫码即刻导入凭据与加密密钥；首次配对会自动清理未修改的初始说明文档，绝不污染桌面端笔记库，同时保留用户自己写下或改过的任何内容。
- **原生 iPhone 拇指端**：纯原生 SwiftUI + Rust FFI 静态库（`quiet-ffi-ios`）+ 启动静默预热 Tiptap 画布；内置底部毛玻璃悬浮胶囊、右下角单手 `+` 半屏速记卡、右缘带震动反馈的年月刻度尺，以及 1 GB LRU 原图按需缓存。

### 极速检索、外部文件与 AI Agent 协作
- **超多文本下 5ms 内检索**：内置静态编译的 Rust FTS5 中文/拼音分词器，在 10,000 篇文档（170 万字）规模下，中文单字/子串、全拼与拼音首字母检索中位耗时均在 5 ms 以内。
- **打开任意 Markdown 文件**：拖入窗口、命令行 `quiet notes/draft.md` 或直接从 Finder / 资源管理器打开任意外部 `.md` 文档；默认进入不改写原文件的只读查看态并支持外部修改自动重载，可一键关注或复制到 Inbox。
- **无感自动更新与 CLI 共享内核**：macOS 桌面端支持 Ed25519 验签的应用内无损更新，Windows 提供带校验清单的 NSIS 安装包；`quiet` CLI 在 macOS 与 Windows 上均与桌面端共用同一套 Rust 内核，脚本和外部 AI Agent 可直接读写、检索与更新 `view` 视图，编辑器实时同步刷新。

---

## 快速检索与超多文本延迟

Quiet 将元数据索引与磁盘正文读取彻底分离：列表滚动消耗预计算的 SQLite 摘要，**零磁盘 I/O**；全文检索在本地 Rust + SQLite WAL + FTS5 中直接完成。

在 Apple Silicon 上使用 `cargo run --release -p quiet-core --example bench_workspace` 实测（每项查询 100 次）：

| 指标 | 1,205 篇（约 20.5 万字，2.3 MB 索引） | 10,005 篇（约 172 万字，19.2 MB 索引） |
| :--- | :---: | :---: |
| **冷启动 + 首屏查询**（50 条 + 月份桶 + 页面树） | **3.24 ms** | **13.90 ms** |
| **时间流元数据加载**（零磁盘 I/O） | **2.71 ms** *（1,200 条）* | **2.65 ms** *（1,500 条）* |
| **从磁盘全量重建索引**（`quiet reindex`） | **65.17 ms** | **2.37 s** |
| **检索：中文子串**（`食之`） | **p50 0.07 ms** *（p95 0.17 ms）* | **p50 0.14 ms** *（p95 1.17 ms）* |
| **检索：全拼**（`guancezhan`） | **p50 0.11 ms** *（p95 0.37 ms）* | **p50 0.79 ms** *（p95 4.43 ms）* |
| **检索：中英混输**（`日食 local`） | **p50 0.20 ms** *（p95 0.76 ms）* | **p50 1.21 ms** *（p95 2.53 ms）* |
| **检索：中文单字**（`影`） | **p50 0.33 ms** *（p95 1.07 ms）* | **p50 1.66 ms** *（p95 18.15 ms）* |
| **检索：拼音首字母**（`rszy`） | **p50 0.30 ms** *（p95 0.53 ms）* | **p50 3.75 ms** *（p95 17.28 ms）* |
| **检索：英文前缀**（`tauri`） | **p50 0.94 ms** *（p95 2.82 ms）* | **p50 4.95 ms** *（p95 14.48 ms）* |

---

## 下载与安装

### macOS 预构建安装包与 CLI
1. 前往 [GitHub Releases](https://github.com/abcdlsj/quiet/releases/latest) 下载对应架构的 `Quiet_v*_macos_arm64.dmg`（Apple Silicon）、`Quiet_v*_macos_x64.dmg`（Intel）或 `quiet-cli_v*_macos_*.tar.gz`。
2. 将 **Quiet.app** 拖入 **应用程序（Applications）** 打开即可。

> **macOS Gatekeeper 提示**：预构建包采用 ad-hoc 签名，首次打开如提示「无法验证开发者」，执行以下命令即可：
> ```sh
> xattr -dr com.apple.quarantine /Applications/Quiet.app
> ```

### Windows 预构建安装包与 CLI（Windows 10 / 11 x64）
1. 前往 [GitHub Releases](https://github.com/abcdlsj/quiet/releases/latest) 下载 `Quiet_v*_windows_x64-setup.exe`（NSIS 安装包，支持中英语言选择与当前用户/所有用户安装）或 `quiet-cli_v*_windows_x64.zip`。
2. 直接运行安装程序即可（依赖系统内置的 Microsoft Edge WebView2 Runtime，Windows 11 及新版 Windows 10 已预装）。卸载 Quiet 时默认保留用户数据，不会触碰你的 Markdown 笔记库（`%USERPROFILE%\Documents\Quiet` 或自定义目录）。

> **Windows SmartScreen 提示**：预构建 Windows 安装包未购买代码签名证书，首次运行如触发 SmartScreen 拦截，点击 **更多信息 → 仍要运行** 即可。

### macOS 本地一键构建并安装
```sh
./scripts/install-macos.sh
```

### iPhone 端（iOS 18+）
```sh
pnpm ios:build:device
open apps/ios/Quiet.xcodeproj
```

---

## 跨设备同步（Cloudflare R2 / S3）

Quiet 支持在 macOS、Windows、iPhone 与 `quiet` CLI 之间通过 **Cloudflare R2**（免费额度 10 GB 存储、零出口流量费）或任意 S3 兼容对象存储（AWS S3、MinIO、阿里云 OSS、腾讯云 COS）实现**零服务端跨设备同步**。同时由于运行态与索引均在工作区外，直接配合 **iCloud Drive**（建议开启 iOS 18 文件夹「保持下载」）、**Syncthing** 或 **Git** 同样安全。

1. **用 Wrangler CLI 创建 R2 Bucket**：
   ```sh
   pnpm dlx wrangler login
   pnpm dlx wrangler r2 bucket create quiet-vault
   ```
   运行 `pnpm dlx wrangler whoami` 获取 Account ID，对应的 S3 Endpoint 为 `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`（不要填 `*.r2.dev`）。

2. **创建最小权限 R2 API Token**：
   打开 Cloudflare 控制台 → **R2 Object Storage** → **Manage R2 API Tokens** → **Create API Token** → 权限选 **Object Read & Write** 且仅勾选 `quiet-vault`。

3. **在 CLI 或桌面端完成配置**（两者共享本机同一份配置）：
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
   也可在桌面端 `Cmd + ,` → **Sync · Cloudflare R2 / S3** 中可视化填写并生成 256-bit 加密密钥。

4. **iPhone 扫码一键配对**：
   桌面端进入 **Settings → Sync → Pair iPhone**（或执行 `quiet sync export-uri`），在 iPhone 端 **Settings → Sync → Scan Pairing QR Code** 扫码即自动导入凭据与 E2EE 密钥、自动清理未修改的初始说明文档，并启用 **On-demand (1 GB LRU)** 按需图片缓存。

---

## 命令行、外部文件与 AI Agent 导入

构建 `quiet` CLI（`cargo build --release -p quiet-cli`）即可在终端或 AI Agent 流水线中操作工作区。所有写入均采用临时文件 + `fsync` + 原子重命名与跨进程写锁，可与打开中的桌面端安全并发。工作区路径解析优先级：`--workspace <path>` → `QUIET_WORKSPACE` → `~/Documents/Quiet`；全局支持 `--json` 结构化输出。

```sh
quiet workspaces --json
quiet init
quiet page list --json
quiet page create "第一章" --parent pages/小说.md --body-file ./ch1.md
quiet read pages/小说.md --json            # 也支持 --raw / --body
quiet append pages/小说.md "新增一段内容。"  # 或 `quiet write ... --append`
quiet write pages/小说.md --prop status=editing --body-file ./novel.md
quiet add "晚饭后散步，记下一段新想法。" --tag life
quiet asset add ./cover.png --json
quiet search "rszy" --kind page --json
quiet list-unprocessed --since 7d --json
quiet mark-processed <ULID>
cat view.yaml | quiet upsert-view pages/人物表.md --view-id character-status
quiet check --json
quiet notes/draft.md # 临时只读打开任意外部 .md 文件
```

**使用 AI Agent 从 Notion Export / Obsidian / Markdown 导入：**
Quiet 将完整的工作区格式契约、传参规范与 Notion 转换注意点直接写进了 `quiet --help`。将解压后的导出目录路径发给 Claude Code、Codex 或 Cursor 即可：

> 「帮我把 `/path/to/Notion-Export` 导入到 Quiet 工作区（`~/Documents/Quiet`）。先执行 `quiet --help` 了解格式和命令规范，先跟我确认哪些目录/数据库进 Thread 随笔流（`thread/`）、哪些进页面树（`pages/`），图片用 `quiet asset add` 导入，最后用 `quiet reindex && quiet check --json` 检查确认。」

---

## 桌面端快捷键

> Windows 端请将 `Cmd` 替换为 `Ctrl`，`Opt` 替换为 `Alt`。

| 快捷键 | 功能 |
| :--- | :--- |
| `Cmd + K` | 全局即时搜索（`Enter` 主画布打开，`Opt + Enter` 侧边预览，或直接输入文件路径） |
| `Cmd + O` | 临时只读打开本地任意 Markdown 文件 |
| `Opt + Click`（页面） | 在右侧可编辑 Side Peek 中打开页面 |
| `Esc` / `Cmd + Shift + \` | 关闭侧边预览 |
| `Cmd + \` | 折叠 / 展开侧边栏（鼠标移到左边缘可临时唤出） |
| `Cmd + J` / `N` | 全局浮层速记 / Thread 页内展开速记框 |
| `Cmd + [` / `Cmd + ]` | 浏览历史后退 / 前进 |
| `Cmd + ,` | 打开设置 |
| `Cmd + Shift + P` | 将当前随笔升格为 `pages/` 结构化页面 |
| `Cmd + Shift + ↑` / `↓` | 上下移动当前编辑器内容块 |

---

## 本地开发与项目结构

依赖环境：**macOS 13+** 或 **Windows 10/11**（需 WebView2 与 Visual Studio C++ Build Tools）、**Rust (stable)**、**Node.js 20+**、**pnpm 10+**，构建 iOS 需 **Xcode + XcodeGen**。

```sh
pnpm install
pnpm -r test
pnpm --filter @quiet/desktop build
cargo test --workspace

# 开发模式启动桌面端
QUIET_WORKSPACE=~/Documents/Quiet pnpm desktop:tauri dev

# 使用无头 Chrome 重新生成桌面端文档截图（mock IPC，不触碰真实数据）
pnpm --filter @quiet/desktop exec vite --port 1430 --strictPort &
node apps/desktop/scripts/ui-harness/shoot.mjs /tmp/quiet-shots http://localhost:1430/
```

```text
quiet/
├── crates/
│   ├── core/                # Rust 核心：工作区契约、SQLite FTS5、无锁 CAS 同步、初始引导
│   ├── cli/                 # 共享 quiet-core 的命令行工具
│   └── ffi-ios/             # 面向 iOS SwiftUI 的 C-ABI 静态库
├── packages/
│   ├── design-tokens/       # 浅色/深色主题变量、柔和标签色板与字体排印 Token
│   ├── editor-canvas/       # 独立 Tiptap v3 画布、IME 防吞字、view 表格与 Markdown 序列化
│   └── ios-editor/          # iOS WKWebView 内嵌的 Tiptap v3 编辑器包
├── apps/
│   ├── desktop/             # Tauri v2 + React + TypeScript + TanStack Virtual 桌面端
│   └── ios/                 # 原生 SwiftUI iOS 客户端（XcodeGen）
├── assets/icon/             # 应用图标 SVG 源文件与生成脚本
└── docs/                    # DESIGN.md、DECISIONS.md、Schema 与文档截图
```

完整架构与规范请参考 [`docs/DESIGN.md`](docs/DESIGN.md)、[`docs/DECISIONS.md`](docs/DECISIONS.md)、[`docs/schema/frontmatter.md`](docs/schema/frontmatter.md) 与 [`docs/schema/view.schema.json`](docs/schema/view.schema.json)。

---

## 问题反馈与开源协议

遇到 Bug 或有功能建议？欢迎提交 [GitHub Issues](https://github.com/abcdlsj/quiet/issues)。

基于 [MIT License](LICENSE) 开源。
