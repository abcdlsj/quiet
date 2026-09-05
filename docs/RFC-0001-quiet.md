# RFC-0001：quiet 个人输出系统

- 状态：Accepted
- 日期：2026-08-24
- 范围：个人使用，iPhone、macOS、CLI、Agent

## 1. 产品定义

quiet 是一个 remote-first 的个人输出系统：打开先阅读过去的内容，点击 `+` 再写入；所有内容先保存，不要求用户选择类型、Tag 或目录；整理结构在之后叠加。

核心顺序：

```text
阅读 → 写入 → 搜索 → 需要时整理
```

## 2. UI 设计准则

### 2.1 首页

- 首页是连续、自由滚动的全局内容流。
- 内容本身是视觉中心，不能做成卡片网格、瀑布流或一页一篇。
- 短句、长文、图片各自决定占用高度；不强制统一摘要。
- 日期不是核心元素，默认隐藏，仅在悬停、详情、搜索和筛选时出现。
- 不使用渐变、彩色背景块、装饰性插画、强阴影和过度圆角。
- 视觉基准是整洁、克制、可长时间阅读的 Notion 页面，而不是营销落地页。
- `+` 是独立的主写入入口；Tag、目录和操作菜单默认隐藏。

视觉层级固定为：

```text
正文 > 图片与富文本排版 > 内容边界 > Tag / 目录 / 时间
```

### 2.2 写入页

- macOS 使用宽大的独立写作画布，不做轻量提示框。
- iPhone 使用全屏写作页面，打开后光标自动聚焦。
- 输入区占据页面主要空间，保存、关闭始终可见。
- 编辑期间禁止背景滚动；关闭后恢复原阅读位置。
- 自动保存草稿，写入成功后再生成正式 revision。

### 2.3 移动端富文本工具栏

工具栏固定在编辑页顶部，不放在底部，避免被键盘遮挡，也符合单手快速确认当前编辑状态的习惯。

```text
┌──────────────────────────┐
│ ×       B I U  •  “  图片  保存 │
├──────────────────────────┤
│                          │
│       富文本编辑区域      │
│                          │
└──────────────────────────┘
```

- 顶部工具栏随页面滚动保持可见。
- 第一组为文字样式：粗体、斜体、下划线、标题、列表、引用。
- 第二组为内容能力：图片、链接、撤销、重做。
- 按钮使用 44pt 左右触控区域，不依赖悬停。
- 工具栏不展示 Tag 和目录；整理动作在保存后进行。

## 3. 字体使用准则

字体不是装饰，而是阅读节奏的一部分。默认使用系统字体，避免网络字体加载和平台不一致。

| 场景 | iPhone / macOS | 规则 |
| --- | --- | --- |
| UI、按钮、搜索、Tag | `SF Pro Text`, `PingFang SC` | 清晰、紧凑，不使用粗体堆层级 |
| 正文、随笔、长文 | `Songti SC`, `STSong`, `Georgia` | 作为主要阅读字体，适当放大、宽行距 |
| 短句、标题、引用 | 正文衬线字体 | 通过字号、留白和字重区分，不另加颜色 |
| 代码、时间、快捷键 | `SF Mono`, `Menlo`, monospace | 仅用于确实需要等宽的内容 |
| 极少量品牌文字 | `quiet` 使用衬线字体 | 保持低调，不做大 Logo |

排版基准：

- 中文正文 17–19pt；长文不小于 17pt。
- macOS 正文行高 1.8–2.0；iPhone 行高 1.75–1.95。
- 正文最大宽度约 680–760px，避免横向过长。
- 中文段落之间使用留白，不用大量分割线。
- 只允许一种主色：黑、灰、纸白；状态色只在错误或确认时出现。
- 支持跟随系统动态字体、深色模式和辅助功能字体放大。

## 4. 内容与组织模型

底层不按“随笔、工作、灵感、小说”等场景建固定类型，只提供开放能力：

```text
Content       一条输出或一段可保存内容
Document      可持续编辑的富文本文档
Container     目录、页面或项目空间
Tag           可层级化的标签
Relation      引用、相关、属于、衍生等关系
Revision      每次修改的历史版本
Attachment    图片及其他附件
```

约束：

- 新内容默认进入全局流和 Inbox，不强制目录归属。
- 一个内容可以关联多个 Container 和多个 Tag。
- 目录可以无限嵌套，目录本身也是 Document。
- 首页全局流永远保留，整理不会移动或破坏原始输出。
- Tag 支持层级、重命名、合并、交集、并集、排除筛选和保存视图。

## 5. 富文本与数据格式

- 富文本规范存储使用 ProseMirror JSON，节点带稳定 ID，便于局部引用和 revision。
- 同时保存纯文本投影，用于搜索、CLI、Agent 和无障碍读取。
- 支持 Markdown 导入导出；Markdown 是交换格式，不是唯一内部格式。
- 图片作为 Attachment 存储，正文只保存引用，不把大文件塞进数据库正文。
- Agent 可以写入纯文本、Markdown 或结构化 API，服务端统一转换。

## 6. 系统架构

```text
SwiftUI iPhone / macOS ─┐
CLI / MCP / Agent ───────┼── REST/OpenAPI ── Go Headless Server
                         │                         │
                         └── 本地 SQLite 缓存       ├── SQLite + FTS5
                                                   ├── 文件 / S3 附件
                                                   ├── Revision / Sync
                                                   └── Tag / Container / Relation
```

- Server：Go，单二进制、自动初始化、无头运行。
- Database：SQLite + FTS5；个人单用户阶段不引入 PostgreSQL、Redis、ES。
- Client：SwiftUI，共享 Swift Package；本地缓存和同步逻辑共用。
- Editor：规范模型使用 ProseMirror JSON，通过客户端编辑器桥接接入。Apple 客户端采用本地打包的 Tiptap 3 + ProseMirror `WKWebView`，iPhone/macOS 共用同一编辑表面；TableKit、TaskList、图片、链接、撤销/重做和 Markdown 扩展负责交互与投影，SwiftUI toolbar 仅转发命令。`QuietRichTextCodec` 只为旧数据兼容读取保留，不作为新编辑器实现。
- Sync：revision + cursor + mutation_id；第一版不做 CRDT。
- CLI：和 App 使用同一套 API，不直接访问数据库。
- MCP：后续作为 CLI/API 的薄封装，不复制领域逻辑。

## 7. API 最小闭环

第一版必须先完成：

```text
POST /v1/contents
GET  /v1/stream
GET  /v1/contents/:id
PATCH /v1/contents/:id
GET  /v1/search?q=
GET  /v1/tags
GET  /v1/containers
GET  /v1/sync?cursor=
POST /v1/attachments
GET  /healthz
```

所有写入必须带 `mutation_id`，所有修改产生新 revision；删除默认软删除。

## 8. 部署与安全

- 默认一个服务进程、一个 data 目录、自动迁移数据库。
- 附件默认落本地目录，提供 S3-compatible 存储接口。
- 支持 Docker 和直接运行二进制。
- 初始绑定使用一次性 Token 或二维码。
- 备份必须导出数据库、附件、Markdown 和 JSONL。
- AI 不参与保存链路；未来只能异步生成建议，确认后产生新 revision。

## 9. 开发顺序

1. UI 与交互集中在 iOS / macOS 客户端，统一维护共享 SwiftUI 视图与内嵌编辑器。
2. 建立 `server/`、`protocol/`、`cli/`、`apple/`、`deploy/` 目录。
3. 先实现 Go Server、SQLite schema、全文搜索、附件和 API。
4. 用 CLI 完成写入、读取、搜索、Tag、目录和导出。
5. 实现 SwiftUI 共享模型、本地缓存和同步。
6. 接入富文本编辑器，先完成 iPhone 顶部工具栏，再适配 macOS 快捷键。
7. 完成离线写入、冲突 revision、备份和单机部署。

## 10. MVP 验收标准

- 打开客户端立即进入过去内容的阅读流。
- 点击 `+` 后 1 秒内可以输入。
- 短句、长文、图片和富文本都能保存并再次阅读。
- 不选择 Tag 和目录也能完成保存。
- CLI 写入的内容能在 iPhone/macOS 看到。
- 任意内容可搜索、加 Tag、放入目录、导出。
- 无网络时可写入，恢复网络后自动同步。
- 服务端能在任意 Linux 服务器上开箱启动。
