# quiet demo

一个面向个人输出的 UI demo：打开即阅读过去的内容，点击右下角 `+` 开始写入。

直接用浏览器打开 `index.html` 即可预览，无需安装依赖。

已包含：

- 连续自由滚动的混合内容流
- 短句、长文、图片内容的不同排版密度
- 独立写入弹窗，支持自动回到顶部展示新内容
- 富文本输入：粗体、斜体、下划线、标题、列表、引用和图片
- 搜索
- Tag 筛选抽屉
- 目录抽屉
- iPhone / macOS 响应式布局

## Headless server

RFC-0001 的第一版 Go 服务端位于 `server/`，使用 SQLite（含 FTS5）自动建库和迁移；静态 demo 文件仍然只是视觉参考，不依赖服务端。

```sh
go run ./cmd/quiet-server -addr 127.0.0.1:8080 -data ./data
go run ./cmd/quiet --server http://127.0.0.1:8080 add "写下一条输出"
go run ./cmd/quiet --server http://127.0.0.1:8080 search 输出
go run ./cmd/quiet --server http://127.0.0.1:8080 export > notes.jsonl
```

服务端提供 RFC 中的 `/v1/contents`、`/v1/stream`、`/v1/search`、`/v1/tags`、`/v1/containers`、`/v1/sync`、`/v1/attachments` 和 `/healthz`。内容写入必须带 `mutation_id`；重复 mutation 会返回已保存结果，PATCH/删除会产生新的 revision，删除为软删除。

API 契约见 [docs/openapi.yaml](docs/openapi.yaml)。认证默认关闭，设置 token 后即可保护 API：

```sh
QUIET_AUTH_TOKEN='long-random-token' go run ./cmd/quiet-server -data ./data
go run ./cmd/quiet --token 'long-random-token' --server http://127.0.0.1:8080 stream
```

错误响应统一包含 `error`、`code`、`message` 和 `request_id`；`/healthz` 始终公开，便于部署探活。

## 部署与备份

```sh
QUIET_AUTH_TOKEN='long-random-token' docker compose -f deploy/docker-compose.yml up -d --build
go run ./cmd/quiet-backup -data ./data -output ./backups/$(date +%Y%m%d-%H%M%S)
```

备份目录包含 SQLite 快照、`contents.jsonl`、逐条 Markdown、附件和 manifest。直接运行、恢复和定时备份说明见 [deploy/README.md](deploy/README.md)。

## Apple clients

`apple/` 是 Swift Package，提供 shared Codable 模型、远程 API、文件缓存、revision/cursor 同步、macOS 可运行入口和 iOS App 源文件：

```sh
cd apple
swift test
QUIET_SERVER=http://127.0.0.1:8080 swift run QuietMac
```

iPhone 使用全屏 composer，编辑 toolbar 固定在顶部；macOS 使用独立编辑 sheet。编辑区使用 UIKit/AppKit 原生富文本视图，粗体、斜体、下划线、标题、列表、任务清单、引用和链接直接作用于属性字符串，输入时不会显示 Markdown 标记；任务清单支持点击/轻触切换状态、回车连续创建下一项，并投影为 ProseMirror `task_list/task_item` 与 Markdown `- [ ]` / `- [x]`。工具栏的表格按钮会插入标准 ProseMirror `table/table_row/table_cell`，表格在编辑器中直接渲染为原生表格附件，不再注册 `quiet://` 链接或触发系统弹窗；选中表格后再次点击表格按钮可打开共享的原生 SwiftUI 单元格编辑器，可增删行列并导出 GFM Markdown。`⌘A` 选择全部，`⌘E` 跳到当前行末，`Ctrl-A/Ctrl-E` 提供 Unix/Emacs 风格的行首/行末移动。图片按钮调用系统图片选择器，选择后通过 `/v1/attachments` 上传并把附件 ID/URL 写入文档。保存时由 `QuietRichTextCodec` 投影为 ProseMirror JSON、纯文本和 Markdown。当前不引入没有完整跨平台表格语义的第三方 Swift 编辑器；若未来需要合并单元格、嵌套块和协同编辑，可在同一节点模型上接入 Tiptap/ProseMirror WebKit。

首次连接到空服务端时，Apple 客户端会显示 5 条本地入门示例，覆盖短句、阅读流、`+` 写入、搜索和之后整理的用法；这些示例不会上传，保存第一条自己的内容后会自动隐藏。macOS/iOS SwiftUI 共享静态 demo 的纸白背景、`quiet.` 字标、顶部搜索/标签/目录入口、连续流留白和独立圆形写入入口；阅读列、写作列和顶部工具栏保持同一最大内容宽度，工具栏与主写入入口使用 SF Symbols。

macOS 在内容条目悬停时显示详情入口，iOS 保留同一入口；详情页展示正文、标签、更新时间、revision 和附件，并可通过 Edit 回填原文继续修改。标签、目录采用统一的 popover 筛选，不依赖系统菜单自动拼接文案。
