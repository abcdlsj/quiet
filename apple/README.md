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

`QUIET_SERVER` 与 `QUIET_TOKEN` 也可用于 iOS scheme 的环境变量；真机调试时请将 `QUIET_SERVER` 换成 Mac/服务器在局域网中的地址，并按需要在 App 的 Info.plist 配置开发环境 HTTP 例外。

编辑器使用 UIKit/AppKit 原生富文本视图实现可运行的所见即所得 MVP：`QuietComposerView` 通过 `QuietRichTextEditor` 编辑属性字符串，工具栏直接作用于选区，输入区不会显示 Markdown 标记；任务清单支持点击/轻触切换、回车连续创建，并保存为 ProseMirror `task_list/task_item` 与 Markdown checkbox。表格按钮会插入标准 `table/table_row/table_cell` 节点，并在编辑器内渲染为原生表格附件，不再使用 `quiet://` 链接或触发系统打开弹窗；选中表格后再次点击表格按钮可打开共享的 `QuietTableEditor`，支持真实单元格输入、增删行列、表头切换和 GFM Markdown 导入导出；详情页使用 SwiftUI 网格阅读表格。`⌘A` 选择全部，`⌘E` 跳到当前行末，`Ctrl-A/Ctrl-E` 提供 Unix/Emacs 风格的行首/行末移动。图片按钮在 iPhone 使用 PhotosUI、macOS 使用 NSOpenPanel，上传到 `/v1/attachments` 后把附件 ID/URL 写入 image 节点；`QuietRichTextCodec` 在保存时输出 ProseMirror JSON、纯文本和 Markdown。

Apple SDK 没有一个同时覆盖 iOS/macOS、ProseMirror JSON 和成熟表格交互的纯 Swift 编辑器组件；常见 RichTextKit 等库主要解决属性字符串排版。因此当前实现保留 UIKit/AppKit 作为正文编辑表面，用原生 SwiftUI 表格块编辑器补齐可用的表格能力，不把简易网格伪装成 Tiptap。合并单元格、嵌套块和协同编辑仍可在同一节点模型上接入 Tiptap/ProseMirror WebKit。

当服务端没有内容时，`QuietReaderModel` 会先展示 `QuietDemoData` 中的 5 条本地教学内容（短句、入门、写入、搜索、整理）。它们使用 `demo-` 命名空间，不会写入 API；用户第一次保存后即从阅读流移除。SwiftUI 共享 HTML demo 的纸白背景、`quiet.` 字标、搜索/标签/目录入口、连续流留白与圆形写入入口；macOS/iOS 的阅读和写作内容列最大宽度统一为 740pt，编辑工具栏固定在顶部并全部使用 SF Symbols。

条目详情不是默认导航层级：macOS 悬停内容后会出现 `arrow.up.right` 详情按钮，iOS 直接显示同一按钮；详情页包含正文、Tag、更新时间、revision 和附件，并可用 Edit 回填原文修改（在线直接 PATCH，离线进入 pending mutation）。标签与目录使用共享 popover，空态和计数均有明确文案。
