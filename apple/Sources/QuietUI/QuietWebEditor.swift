#if os(iOS) || os(macOS)
import Foundation
import SwiftUI
import WebKit
import QuietShared
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

/// The value emitted by the bundled Tiptap editor. ProseMirror JSON remains
/// the canonical document while the other two projections keep list/search
/// and Markdown export useful to the rest of the client.
public struct QuietEditorValue: Equatable, Sendable {
    public let body: JSONValue
    public let plainText: String
    public let markdown: String

    public init(body: JSONValue, plainText: String, markdown: String) {
        self.body = body
        self.plainText = plainText
        self.markdown = markdown
    }
}

/// Imperative boundary used by the SwiftUI toolbar and native image picker.
/// The implementation deliberately contains no document logic: commands are
/// forwarded to Tiptap and changes come back through `QuietEditorValue`.
@MainActor
public final class QuietWebEditorController: ObservableObject {
    @Published public private(set) var activeCommands: Set<EditorCommand> = []
    private weak var webView: WKWebView?
    private var isReady = false
    private var pendingScripts: [String] = []

    public init() {}

    fileprivate func updateSelection(_ commands: [String]) {
        let selection = Set(commands.compactMap(EditorCommand.init(rawValue:)))
        if selection != activeCommands { activeCommands = selection }
    }

    fileprivate func attach(_ webView: WKWebView) {
        if self.webView !== webView {
            self.webView = webView
            isReady = false
            pendingScripts.removeAll(keepingCapacity: true)
        }
    }

    fileprivate func markReady() {
        isReady = true
        let scripts = pendingScripts
        pendingScripts.removeAll(keepingCapacity: true)
        scripts.forEach(evaluate)
    }

    public func focus() {
        evaluate("window.QuietEditor?.focus();")
    }

    public func perform(_ command: EditorCommand) {
        guard let value = try? JSONEncoder().encode(command.rawValue),
              let json = String(data: value, encoding: .utf8) else { return }
        evaluate("window.QuietEditor?.command(\(json));")
    }

    public func insertTable(rows: Int, columns: Int, withHeaderRow: Bool = true) {
        let payload = QuietEditorTablePayload(rows: rows, cols: columns, withHeaderRow: withHeaderRow)
        guard let data = try? JSONEncoder().encode(payload),
              let json = String(data: data, encoding: .utf8) else { return }
        evaluate("window.QuietEditor?.insertTable(\(json));")
    }

    public func insertImage(source: String, id: String? = nil, alt: String? = nil, title: String? = nil, previewBase64: String? = nil, previewMimeType: String? = nil) {
        let payload = QuietEditorImagePayload(src: source, id: id, alt: alt, title: title, previewBase64: previewBase64, previewMimeType: previewMimeType)
        guard let data = try? JSONEncoder().encode(payload),
              let json = String(data: data, encoding: .utf8) else { return }
        evaluate("window.QuietEditor?.insertImage(\(json));")
    }

    fileprivate func load(_ payload: QuietEditorLoadPayload) {
        guard let data = try? QuietJSON.encoder().encode(payload),
              let json = String(data: data, encoding: .utf8) else { return }
        evaluate("window.QuietEditor?.load(\(json));")
    }

    private func evaluate(_ script: String) {
        guard isReady else {
            pendingScripts.append(script)
            return
        }
        webView?.evaluateJavaScript(script)
    }
}

private struct QuietEditorLoadPayload: Encodable {
    let body: JSONValue?
    let markdown: String?
    let text: String
    let fontChoice: String
    let token: String?
    let baseURL: String?
}

private struct QuietEditorImagePayload: Encodable {
    let src: String
    let id: String?
    let alt: String?
    let title: String?
    let previewBase64: String?
    let previewMimeType: String?
}

private struct QuietEditorTablePayload: Encodable {
    let rows: Int
    let cols: Int
    let withHeaderRow: Bool
}

public struct QuietWebEditor: View {
    private let initialBody: JSONValue?
    private let initialMarkdown: String?
    private let initialText: String
    private let fontChoice: QuietFontChoice
    private let token: String?
    private let baseURL: String?
    private let controller: QuietWebEditorController
    private let onChange: (QuietEditorValue) -> Void
    private let onFocus: ((Bool) -> Void)?
    private let onError: ((String) -> Void)?

    public init(
        initialBody: JSONValue? = nil,
        initialMarkdown: String? = nil,
        initialText: String = "",
        fontChoice: QuietFontChoice = .system,
        token: String? = nil,
        baseURL: String? = nil,
        controller: QuietWebEditorController,
        onChange: @escaping (QuietEditorValue) -> Void,
        onFocus: ((Bool) -> Void)? = nil,
        onError: ((String) -> Void)? = nil
    ) {
        self.initialBody = initialBody
        self.initialMarkdown = initialMarkdown
        self.initialText = initialText
        self.fontChoice = fontChoice
        self.token = token
        self.baseURL = baseURL
        self.controller = controller
        self.onChange = onChange
        self.onFocus = onFocus
        self.onError = onError
    }

    public var body: some View {
#if os(iOS)
        QuietWebEditorRepresentable(
            initialBody: initialBody,
            initialMarkdown: initialMarkdown,
            initialText: initialText,
            fontChoice: fontChoice,
            token: token,
            baseURL: baseURL,
            controller: controller,
            onChange: onChange,
            onFocus: onFocus,
            onError: onError
        )
#elseif os(macOS)
        QuietWebEditorRepresentable(
            initialBody: initialBody,
            initialMarkdown: initialMarkdown,
            initialText: initialText,
            fontChoice: fontChoice,
            token: token,
            baseURL: baseURL,
            controller: controller,
            onChange: onChange,
            onFocus: onFocus,
            onError: onError
        )
#endif
    }
}

#if os(iOS)
private struct QuietWebEditorRepresentable: UIViewRepresentable {
    let initialBody: JSONValue?
    let initialMarkdown: String?
    let initialText: String
    let fontChoice: QuietFontChoice
    let token: String?
    let baseURL: String?
    let controller: QuietWebEditorController
    let onChange: (QuietEditorValue) -> Void
    let onFocus: ((Bool) -> Void)?
    let onError: ((String) -> Void)?

    func makeCoordinator() -> QuietWebEditorCoordinator {
        QuietWebEditorCoordinator(
            initialBody: initialBody,
            initialMarkdown: initialMarkdown,
            initialText: initialText,
            fontChoice: fontChoice,
            token: token,
            baseURL: baseURL,
            controller: controller,
            onChange: onChange,
            onFocus: onFocus,
            onError: onError
        )
    }

    func makeUIView(context: Context) -> WKWebView {
        let webView = makeWebView(context: context)
        context.coordinator.webView = webView
        controller.attach(webView)
        if let url = Bundle.module.url(forResource: "index", withExtension: "html", subdirectory: "QuietEditor") {
            webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        } else {
            context.coordinator.report("找不到本地编辑器资源")
        }
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        controller.attach(webView)
        context.coordinator.onChange = onChange
        context.coordinator.onFocus = onFocus
        context.coordinator.onError = onError
    }

    private func makeWebView(context: Context) -> WKWebView {
        let contentController = WKUserContentController()
        contentController.add(context.coordinator, name: "quietEditor")
        let configuration = WKWebViewConfiguration()
        configuration.userContentController = contentController
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        webView.scrollView.keyboardDismissMode = .interactive
        webView.overrideUserInterfaceStyle = .light
        return webView
    }
}
#elseif os(macOS)
private struct QuietWebEditorRepresentable: NSViewRepresentable {
    let initialBody: JSONValue?
    let initialMarkdown: String?
    let initialText: String
    let fontChoice: QuietFontChoice
    let token: String?
    let baseURL: String?
    let controller: QuietWebEditorController
    let onChange: (QuietEditorValue) -> Void
    let onFocus: ((Bool) -> Void)?
    let onError: ((String) -> Void)?

    func makeCoordinator() -> QuietWebEditorCoordinator {
        QuietWebEditorCoordinator(
            initialBody: initialBody,
            initialMarkdown: initialMarkdown,
            initialText: initialText,
            fontChoice: fontChoice,
            token: token,
            baseURL: baseURL,
            controller: controller,
            onChange: onChange,
            onFocus: onFocus,
            onError: onError
        )
    }

    func makeNSView(context: Context) -> WKWebView {
        let webView = makeWebView(context: context)
        context.coordinator.webView = webView
        controller.attach(webView)
        if let url = Bundle.module.url(forResource: "index", withExtension: "html", subdirectory: "QuietEditor") {
            webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        } else {
            context.coordinator.report("找不到本地编辑器资源")
        }
        return webView
    }

    func updateNSView(_ webView: WKWebView, context: Context) {
        controller.attach(webView)
        context.coordinator.onChange = onChange
        context.coordinator.onFocus = onFocus
        context.coordinator.onError = onError
    }

    private func makeWebView(context: Context) -> WKWebView {
        let contentController = WKUserContentController()
        contentController.add(context.coordinator, name: "quietEditor")
        let configuration = WKWebViewConfiguration()
        configuration.userContentController = contentController
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.setValue(false, forKey: "drawsBackground")
        return webView
    }
}
#endif

private final class QuietWebEditorCoordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    let initialBody: JSONValue?
    let initialMarkdown: String?
    let initialText: String
    let fontChoice: QuietFontChoice
    let token: String?
    let baseURL: String?
    let controller: QuietWebEditorController
    var onChange: (QuietEditorValue) -> Void
    var onFocus: ((Bool) -> Void)?
    var onError: ((String) -> Void)?
    weak var webView: WKWebView?
    private var didLoadInitialContent = false

    init(
        initialBody: JSONValue?,
        initialMarkdown: String?,
        initialText: String,
        fontChoice: QuietFontChoice,
        token: String?,
        baseURL: String?,
        controller: QuietWebEditorController,
        onChange: @escaping (QuietEditorValue) -> Void,
        onFocus: ((Bool) -> Void)?,
        onError: ((String) -> Void)?
    ) {
        self.initialBody = initialBody
        self.initialMarkdown = initialMarkdown
        self.initialText = initialText
        self.fontChoice = fontChoice
        self.token = token
        self.baseURL = baseURL
        self.controller = controller
        self.onChange = onChange
        self.onFocus = onFocus
        self.onError = onError
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "quietEditor",
              let object = message.body as? [String: Any],
              let type = object["type"] as? String else { return }

        switch type {
        case "ready":
            controller.markReady()
            guard !didLoadInitialContent else { return }
            didLoadInitialContent = true
            controller.load(QuietEditorLoadPayload(body: initialBody, markdown: initialMarkdown, text: initialText, fontChoice: fontChoice.cssFamily, token: token, baseURL: baseURL))
        case "change":
            guard let value = decodeValue(object) else { return }
            onChange(value)
        case "focus":
            onFocus?(object["focused"] as? Bool ?? false)
        case "selection":
            controller.updateSelection(object["activeCommands"] as? [String] ?? [])
        case "error":
            report(object["message"] as? String ?? "编辑器发生未知错误")
        default:
            break
        }
    }

    func report(_ message: String) {
        onError?(message)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
#if os(iOS)
        let alert = UIAlertController(title: prompt, message: nil, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(alert.textFields?.first?.text) })
        guard let presenter = webView.window?.rootViewController else {
            completionHandler(nil)
            return
        }
        presenter.present(alert, animated: true)
#elseif os(macOS)
        let alert = NSAlert()
        alert.messageText = prompt
        let field = NSTextField(string: defaultText ?? "")
        field.frame.size.width = 320
        alert.accessoryView = field
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        completionHandler(alert.runModal() == .alertFirstButtonReturn ? field.stringValue : nil)
#endif
    }

    private func decodeValue(_ object: [String: Any]) -> QuietEditorValue? {
        guard let bodyObject = object["body"], JSONSerialization.isValidJSONObject(bodyObject),
              let bodyData = try? JSONSerialization.data(withJSONObject: bodyObject),
              let body = try? QuietJSON.decoder().decode(JSONValue.self, from: bodyData) else { return nil }
        return QuietEditorValue(
            body: body,
            plainText: object["plainText"] as? String ?? "",
            markdown: object["markdown"] as? String ?? ""
        )
    }
}
#endif
