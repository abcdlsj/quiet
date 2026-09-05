# quiet

面向 iOS 和 macOS 的个人记录工具：打开即阅读过去的内容，点击右下角 `+` 开始写入。

客户端包含：

- 连续自由滚动的混合内容流
- 短句、长文、图片内容的不同排版密度
- iPhone 全屏写作与 macOS 独立写作画布
- 富文本输入：粗体、斜体、下划线、标题、列表、引用和图片
- 搜索
- Tag 与目录筛选
- iPhone / macOS 响应式布局

## Headless server

RFC-0001 的第一版 Go 服务端位于 `server/`，使用 SQLite（含 FTS5）自动建库和迁移。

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

Apple 客户端的 `QUIET_TOKEN` 与服务端的 `QUIET_AUTH_TOKEN` 都可作为客户端 token（若同时设置，优先使用 `QUIET_TOKEN`）。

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

iOS 真机工程位于 `apple/quiet.xcodeproj`；默认真机地址由 `apple/project.yml` 的 `QUIET_SERVER_URL` 注入（当前示例为 Mac 局域网 `10.23.138.63:18080`）。服务端需用 `-addr 0.0.0.0:18080` 监听，手机通过 host IP 访问 Mac 本地 `data/` SQLite 与附件目录。图标源稿为 `apple/Clients/iOS/Brand/quiet-icon.svg`。

iPhone 使用全屏 composer，编辑 toolbar 固定在顶部；macOS 使用独立编辑 sheet。编辑表面是随 Swift Package 离线打包的 Tiptap 3 + ProseMirror `WKWebView`，两端共用 JSON 模型与交互：表格插入时可选 1–16 列、1–30 行，选中表格后会显示轻量工具条，可增删行列、切换表头、合并/拆分单元格和删除表格；任务清单、图片、链接、下划线、撤销/重做和 Markdown 投影由成熟扩展提供。SwiftUI toolbar 通过 bridge 转发命令，保存时以 ProseMirror JSON 为 canonical body，同时回传纯文本和 Markdown；`QuietRichTextCodec` 仅负责旧数据兼容读取。编辑器支持 `⌘A`、`⌘E`、`Ctrl-A/Ctrl-E` 的选择全部和 Unix/Emacs 行导航，图片选择后上传到 `/v1/attachments` 并插入 image 节点。

编辑器 bundle 不依赖 CDN。更新依赖或源码后运行 `cd apple/Editor && npm install && npm run check && npm run build`，构建产物会复制到 `QuietUI/Resources/QuietEditor/` 并由 Swift Package 带入 App。图片选择通过 multipart 上传到 `/v1/attachments`；HEIC 等 WebKit 不稳定的格式会在 Apple 客户端转成 JPEG，并保留远程附件 URL。WebKit bridge 是清晰的可替换边界；中文输入法、VoiceOver、认证服务端的图片加载仍需在真实 iPhone/macOS 环境专项验证。

首次连接到空服务端时，Apple 客户端会显示 5 条本地入门示例，覆盖短句、阅读流、`+` 写入、搜索和之后整理的用法；这些示例不会上传，保存第一条自己的内容后会自动隐藏。macOS/iOS SwiftUI 统一使用纸白背景、`quiet.` 字标、顶部搜索/标签/目录/设置入口、连续流留白和独立圆形写入入口；默认使用 SF Pro，可在右上角设置切换 serif；阅读列、写作列和顶部工具栏保持同一最大内容宽度，工具栏与主写入入口使用 SF Symbols。iPhone 的详情与编辑页均使用全屏沉浸式页面，详情中集中展示状态、阅读时长、标签、目录、版本和附件信息；主操作使用柔和绿色强调色，不使用纯黑按钮。

macOS 在内容条目悬停时显示详情入口，iOS 保留同一入口；详情页展示正文、标签、更新时间、revision 和附件，并可通过 Edit 回填原文继续修改。标签、目录采用统一的 popover 筛选，不依赖系统菜单自动拼接文案。

阅读页以连续正文为中心，条目支持整段点击打开详情；搜索支持 `⌘F`，取消搜索时清空关键词。详情中的「笔记信息」可展开查看标签、时间、版本与附件，正文支持选择复制。编辑工具栏实时显示光标处的文字样式，`⌘S` 保存，空内容时保存按钮禁用；`⌘N` 新建笔记。两端统一使用轻量悬停底色与按下反馈。
