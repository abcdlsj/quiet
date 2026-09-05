# Apple clients

`apple/` 是 RFC-0001 的 Swift Package：

- `QuietShared`：与 Go API 对齐的 Codable 模型、URLSession API client、JSON 文件缓存、revision/cursor/mutation_id 同步层；
- `QuietUI`：共享 SwiftUI 阅读流和写入页；
- `QuietMac`：可直接运行的 macOS 14+ 最小客户端；
- `Clients/iOS/QuietiOSApp.swift`：加入 Xcode 的 iOS 17+ App target 即可运行的入口骨架。

```sh
cd apple
swift test
QUIET_SERVER=http://127.0.0.1:8080 swift run QuietMac
```

`QUIET_SERVER` 与 `QUIET_TOKEN` 也可用于 iOS scheme 的环境变量；真机调试时请将 `QUIET_SERVER` 换成 Mac/服务器在局域网中的地址（例如 `http://192.168.1.20:8080`），并把 [Clients/iOS/Info.plist](Clients/iOS/Info.plist) 配到 App target。它声明本地网络用途并允许开发环境的 HTTP 局域网请求；生产环境应改用 HTTPS。

仓库已附带可直接打开的 `quiet.xcodeproj`（由 `project.yml` 生成）。本机 Mac 存储的真机调试流程如下：

```sh
# 让 iPhone 能访问 Mac，而不是只监听回环地址；18080 避开常见的 8080 占用
cd ..
go run ./cmd/quiet-server -addr 0.0.0.0:18080 -data ./data

# 在 apple/project.yml 的 QUIET_SERVER_URL 填入 `ipconfig getifaddr en0` 的地址
cd apple
xcodegen generate
xcodebuild -project quiet.xcodeproj -scheme quiet -configuration Debug \
  -destination 'id=<设备 UDID>' -derivedDataPath DerivedDataDevice build
xcrun devicectl device install app --device '<设备 UDID>' \
  DerivedDataDevice/Build/Products/Debug-iphoneos/quiet.app
```

`QuietServerURL` 会随 App 一起写入 Info.plist；`QUIET_SERVER` 环境变量仍可在 Xcode scheme 中覆盖它。图标源稿在 [Clients/iOS/Brand/quiet-icon.svg](Clients/iOS/Brand/quiet-icon.svg)，AppIcon 使用同一稿生成 1024px 资源。

编辑器使用本地打包的 Tiptap 3 + ProseMirror，通过 `WKWebView` 在 iPhone 与 macOS 共用同一套所见即所得表面。表格（插入时可选 1–16 列、1–30 行，表头、合并单元格、列宽）、任务清单、图片、链接、下划线、撤销/重做和 Markdown 投影均由成熟扩展提供；SwiftUI toolbar 仍固定在顶部，通过 `QuietWebEditorController` 转发命令。保存时以 ProseMirror JSON 为 canonical body，同时回传纯文本和 Markdown；旧的 `QuietRichTextCodec` 仅保留作兼容读取/迁移，不再作为新编辑表面。`⌘A`、`⌘E`、`Ctrl-A/Ctrl-E` 在 Web 编辑器内提供选择全部和 Unix/Emacs 行首行末导航。

编辑器资源不依赖 CDN。首次开发或更新 Tiptap 版本时执行：

```sh
cd apple/Editor
npm install
npm run check
npm run build
```

`npm run build` 会把静态 bundle 写入 `QuietUI/Resources/QuietEditor/`，随后由 Swift Package 资源打包。图片由系统 PhotosUI/NSOpenPanel 选择后通过 multipart 上传到 `/v1/attachments`；HEIC 等 WebKit 不稳定的相机会被转成 JPEG，上传完成后通过 bridge 插入远程 image 节点。客户端同时识别 `QUIET_TOKEN` 和 `QUIET_AUTH_TOKEN`，避免服务端开启 Bearer 认证时误报无权限。macOS 沙盒下会使用 security-scoped URL 读取用户选中的文件；打包 App 时将 `Clients/macOS/QuietMac.entitlements` 与 `Clients/macOS/Info.plist` 加入 target，即可授予用户选择文件读取和网络访问权限。iOS 工程需把 `Clients/iOS/Info.plist` 加入 App target。

如果上传提示未授权或返回 HTML/非 quiet JSON，先访问 `QUIET_SERVER/healthz` 确认返回 `{"status":"ok","service":"quiet"}`，再确认客户端 token 与服务端 token 一致。`quiet-server` 现在会在端口被占用时直接退出并打印原因；不要把客户端指向 code-server、mitmweb 等也常用 `8080` 的服务。可换端口运行：

```sh
go run ./cmd/quiet-server -addr 127.0.0.1:18080 -data ./data
QUIET_SERVER=http://127.0.0.1:18080 swift run QuietMac
```

这不是纯 Swift 原生编辑器：需要在目标平台启用 WebKit，并专项验证中文输入法、VoiceOver、带认证服务端的图片加载。编辑器桥接接口是明确的可替换边界，未来若需要原生实现，服务端模型和 `QuietComposerView` 的保存契约不必改变。

当服务端没有内容时，`QuietReaderModel` 会先展示 `QuietDemoData` 中的 5 条本地教学内容（短句、入门、写入、搜索、整理）。它们使用 `demo-` 命名空间，不会写入 API；用户第一次保存后即从阅读流移除。SwiftUI 统一使用纸白背景、`quiet.` 字标、搜索/标签/目录/设置入口、连续流留白与圆形写入入口；默认字体是 SF Pro，可在右上角设置切换 serif；macOS/iOS 的阅读和写作内容列最大宽度统一为 740pt，编辑工具栏固定在顶部并全部使用 SF Symbols。

条目详情不是默认导航层级：macOS 悬停内容后会出现 `arrow.up.right` 详情按钮，iOS 直接显示同一按钮；详情页包含正文、Tag、更新时间、revision 和附件，并可用 Edit 回填原文修改（在线直接 PATCH，离线进入 pending mutation）。标签与目录使用共享 popover，空态和计数均有明确文案。

阅读页以连续正文为中心，条目支持整段点击打开详情；搜索支持 `⌘F`，取消搜索时清空关键词。详情中的「笔记信息」可展开查看标签、时间、版本与附件，正文支持选择复制。编辑工具栏实时显示光标处的文字样式，`⌘S` 保存，空内容时保存按钮禁用；`⌘N` 新建笔记。两端统一使用轻量悬停底色与按下反馈。
