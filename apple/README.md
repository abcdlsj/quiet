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

编辑器当前是明确标注的 Markdown/纯文本 MVP：`QuietComposerView` 使用系统 `TextEditor`，`MarkdownEditorBridge` 负责 Markdown ↔ ProseMirror JSON 投影。`QuietEditorBridge` 是未来接入 WebKit/Tiptap 或原生 ProseMirror 的边界；目前没有把 TextEditor 伪装成 Tiptap。
