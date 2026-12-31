import Foundation
import SwiftUI
import UIKit
import WebKit

/// Custom `WKWebView` subclass that mounts Quiet's native 40pt frosted-glass
/// keyboard toolbar cleanly above the iOS software keyboard.
final class QuietEditorWebView: WKWebView {
    let customToolbar = QuietKeyboardToolbar()

    override var inputAccessoryView: UIView? {
        customToolbar
    }
}

/// Serves bundled `@quiet/ios-editor` static files via `quiet-app://localhost/...`
/// so ES modules load cleanly with zero `file://` CORS issues.
private final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    private let rootURL: URL?

    override init() {
        self.rootURL = Bundle.main.resourceURL?.appendingPathComponent("EditorBundle", isDirectory: true)
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url, let rootURL else {
            urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
            return
        }

        var path = url.path
        if path.isEmpty || path == "/" {
            path = "/index.html"
        }
        let cleanRel = path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let fileURL = rootURL.appendingPathComponent(cleanRel).standardizedFileURL

        guard fileURL.path.hasPrefix(rootURL.standardizedFileURL.path),
              let data = try? Data(contentsOf: fileURL)
        else {
            urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
            return
        }

        let mime = Self.mimeType(for: fileURL.pathExtension)
        let response = HTTPURLResponse(
            url: url,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: [
                "Content-Type": mime,
                "Content-Length": "\(data.count)",
                "Cache-Control": "no-cache",
                "Access-Control-Allow-Origin": "*",
            ]
        )!
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

    private static func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "woff2": return "font/woff2"
        default: return "application/octet-stream"
        }
    }
}

/// Serves workspace images directly from disk (`assets/<shard>/<hash>.<ext>`)
/// via `quiet-asset://localhost/...` with zero base64 overhead (`DESIGN.md` §8.1).
/// When an image is not yet locally cached in iOS `on_demand` sync mode, transparently
/// fetches it from Cloudflare R2 / S3 off the main thread and caches it with LRU eviction.
private final class WorkspaceAssetSchemeHandler: NSObject, WKURLSchemeHandler {
    weak var client: QuietCoreClient?
    private let lock = NSLock()
    private var activeTasks: [ObjectIdentifier: Task<Void, Never>] = [:]

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url, let client else {
            urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
            return
        }

        let rel = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))

        // Fast path: already cached on disk.
        if let absPath = client.resolveAssetPathSync(rel),
           let data = try? Data(contentsOf: URL(fileURLWithPath: absPath))
        {
            deliverAsset(data: data, absPath: absPath, url: url, task: urlSchemeTask)
            return
        }

        // On-demand remote fetch off the main thread (never blocks WKWebView UI).
        let taskId = ObjectIdentifier(urlSchemeTask)
        let fetchTask = Task.detached(priority: .userInitiated) { [weak self] in
            guard let self else { return }
            let absPath = await client.ensureAssetAvailable(rel)
            await MainActor.run {
                guard self.removeTask(taskId) != nil else { return }
                guard let absPath,
                      let data = try? Data(contentsOf: URL(fileURLWithPath: absPath))
                else {
                    urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
                    return
                }
                self.deliverAsset(data: data, absPath: absPath, url: url, task: urlSchemeTask)
            }
        }
        storeTask(fetchTask, for: taskId)
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        let taskId = ObjectIdentifier(urlSchemeTask)
        removeTask(taskId)?.cancel()
    }

    private func storeTask(_ task: Task<Void, Never>, for id: ObjectIdentifier) {
        lock.lock()
        activeTasks[id] = task
        lock.unlock()
    }

    @discardableResult
    private func removeTask(_ id: ObjectIdentifier) -> Task<Void, Never>? {
        lock.lock()
        defer { lock.unlock() }
        return activeTasks.removeValue(forKey: id)
    }

    private func deliverAsset(data: Data, absPath: String, url: URL, task: WKURLSchemeTask) {
        let ext = (absPath as NSString).pathExtension.lowercased()
        let mime: String = switch ext {
        case "png": "image/png"
        case "jpg", "jpeg": "image/jpeg"
        case "webp": "image/webp"
        case "gif": "image/gif"
        case "svg": "image/svg+xml"
        case "heic": "image/heic"
        case "heif": "image/heif"
        case "avif": "image/avif"
        case "bmp": "image/bmp"
        case "ico": "image/x-icon"
        case "tif", "tiff": "image/tiff"
        case "pdf": "application/pdf"
        case "mp4": "video/mp4"
        case "mov": "video/quicktime"
        case "m4v": "video/x-m4v"
        case "webm": "video/webm"
        case "mp3": "audio/mpeg"
        case "wav": "audio/wav"
        default: "application/octet-stream"
        }

        let total = data.count
        if let rangeHeader = task.request.value(forHTTPHeaderField: "Range"),
           let (start, end) = Self.parseSingleByteRange(rangeHeader, totalLength: total)
        {
            let slice = data.subdata(in: start..<(end + 1))
            let response = HTTPURLResponse(
                url: url,
                statusCode: 206,
                httpVersion: "HTTP/1.1",
                headerFields: [
                    "Content-Type": mime,
                    "Accept-Ranges": "bytes",
                    "Content-Range": "bytes \(start)-\(end)/\(total)",
                    "Content-Length": "\(slice.count)",
                    "Cache-Control": "public, max-age=31536000, immutable",
                    "Access-Control-Allow-Origin": "*",
                ]
            )!
            task.didReceive(response)
            task.didReceive(slice)
            task.didFinish()
            return
        }

        let response = HTTPURLResponse(
            url: url,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: [
                "Content-Type": mime,
                "Accept-Ranges": "bytes",
                "Content-Length": "\(total)",
                "Cache-Control": "public, max-age=31536000, immutable",
                "Access-Control-Allow-Origin": "*",
            ]
        )!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    private static func parseSingleByteRange(_ header: String, totalLength: Int) -> (Int, Int)? {
        guard totalLength > 0 else { return nil }
        let trimmed = header.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("bytes=") else { return nil }
        let spec = String(trimmed.dropFirst("bytes=".count))
        guard let first = spec.split(separator: ",").first else { return nil }
        let parts = first.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2 else { return nil }
        let startStr = parts[0].trimmingCharacters(in: .whitespaces)
        let endStr = parts[1].trimmingCharacters(in: .whitespaces)
        if startStr.isEmpty {
            guard let suffix = Int(endStr), suffix > 0 else { return nil }
            let start = max(0, totalLength - suffix)
            return (start, totalLength - 1)
        }
        guard let start = Int(startStr), start >= 0, start < totalLength else { return nil }
        let end: Int
        if endStr.isEmpty {
            end = totalLength - 1
        } else {
            guard let parsed = Int(endStr), parsed >= start else { return nil }
            end = min(parsed, totalLength - 1)
        }
        return (start, end)
    }
}

struct EditorBridgeCallbacks {
    var onSave: ((String, String, String?) async -> Bool)?
    var onPickNote: (() -> Void)?
    var onOpenSubpage: ((String) -> Void)?
    var onOpenBacklink: ((String) -> Void)?
    var onOpenInternalLink: ((String) -> Void)?
    var onOpenExternalLink: ((URL) -> Void)?
    var onTapProperties: (() -> Void)?
    var onTapAddSubpage: (() -> Void)?
    var onPickImage: (() -> Void)?
}

/// Pre-warmed single `WKWebView` instance pool (`docs/DESIGN.md` §2.3).
/// Initialized silently during launch so opening any document takes <20ms
/// with zero white flash.
@MainActor
final class EditorWebViewPool: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    static let shared = EditorWebViewPool()

    let webView: QuietEditorWebView
    private let assetHandler = WorkspaceAssetSchemeHandler()
    private weak var client: QuietCoreClient?

    private var isReady = false
    private(set) var activeDocumentID: String?
    private var saveTask: Task<Bool, Never>?
    private var saveRevision = 0
    private var pendingDocumentJSON: String?
    private var pendingAppearanceJSON: String?
    var callbacks = EditorBridgeCallbacks()

    private override init() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.setURLSchemeHandler(BundleSchemeHandler(), forURLScheme: "quiet-app")
        config.setURLSchemeHandler(assetHandler, forURLScheme: "quiet-asset")
        config.allowsInlineMediaPlayback = true

        let ucc = WKUserContentController()
        config.userContentController = ucc

        let wv = QuietEditorWebView(frame: CGRect(x: 0, y: 0, width: 390, height: 844), configuration: config)
        wv.isOpaque = false
        wv.backgroundColor = .clear
        wv.scrollView.backgroundColor = .clear
        wv.scrollView.keyboardDismissMode = .interactive
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        wv.allowsBackForwardNavigationGestures = false
        self.webView = wv

        super.init()

        wv.navigationDelegate = self
        ucc.add(self, name: "quietBridge")
        wv.customToolbar.onCommand = { [weak self] cmd in
            self?.execCommand(cmd)
        }
        wv.customToolbar.onPickImage = { [weak self] in
            self?.callbacks.onPickImage?()
        }
    }

    func warmUp() {
        guard webView.url == nil else { return }
        if let url = URL(string: "quiet-app://localhost/index.html") {
            webView.load(URLRequest(url: url))
        }
    }

    func attach(client: QuietCoreClient) {
        self.client = client
        self.assetHandler.client = client
    }

    func applyAppearance(settings: QuietSettings) {
        let payload: [String: Any] = [
            "theme": settings.theme.rawValue,
            "contentFont": settings.contentFont.rawValue,
            "contentSize": settings.contentSize,
            "contentLeading": settings.contentLeading,
            "hideMarkdownTitle": settings.hideMarkdownTitle,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8)
        else { return }

        pendingAppearanceJSON = json
        if isReady {
            webView.evaluateJavaScript("window.__quietIOS?.applyAppearance(\(json));")
        }
    }

    func load(detail: DocumentDetail, scrollTop: CGFloat = 0, readOnly: Bool = false) {
        if activeDocumentID != detail.record.id {
            activeDocumentID = detail.record.id
            saveTask = nil
        }
        let subpages: [[String: Any]] = detail.children.map { child in
            [
                "id": child.id,
                "title": child.displayTitle,
                "excerpt": child.excerpt,
                "charCount": child.totalCharCount,
                "childCount": child.children.count,
            ]
        }
        let backlinks: [[String: Any]] = detail.backlinks.map { bl in
            [
                "sourceId": bl.sourceId,
                "sourceTitle": bl.displayTitle,
                "kind": bl.sourceRelPath.hasPrefix("thread/") ? "stream" : "page",
                "createdLabel": QuietFormatting.shortDate(bl.sourceCreatedMs),
                "contextLine": bl.contextLine,
            ]
        }
        let payload: [String: Any] = [
            "id": detail.record.id,
            "kind": detail.record.kind.rawValue,
            "title": detail.record.title,
            "markdown": detail.bodyMarkdown,
            "tags": detail.record.tags,
            "createdLabel": detail.record.kind == .stream
                ? QuietFormatting.timestamp(detail.record.createdMs)
                : QuietFormatting.shortDate(detail.record.createdMs),
            "charCount": detail.record.charCount,
            "readOnly": readOnly,
            "scrollTop": scrollTop,
            "subpages": subpages,
            "backlinks": backlinks,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8)
        else { return }

        pendingDocumentJSON = json
        if isReady {
            webView.evaluateJavaScript("window.__quietIOS?.loadDocument(\(json));")
        } else {
            warmUp()
        }
    }

    func execCommand(_ cmd: String, arg: Any? = nil) {
        guard isReady else { return }
        if let arg,
           let data = try? JSONSerialization.data(withJSONObject: arg),
           let json = String(data: data, encoding: .utf8)
        {
            webView.evaluateJavaScript("window.__quietIOS?.execCommand(\"\(cmd)\", \(json));")
        } else {
            webView.evaluateJavaScript("window.__quietIOS?.execCommand(\"\(cmd)\");")
        }
    }

    func insertImage(canonicalSrc: String, alt: String = "") {
        execCommand("insertImage", arg: ["canonicalSrc": canonicalSrc, "alt": alt])
    }

    func insertAttachment(canonicalSrc: String, name: String, size: String = "", ext: String = "mp4") {
        execCommand(
            "insertAttachment",
            arg: ["canonicalSrc": canonicalSrc, "name": name, "size": size, "ext": ext]
        )
    }

    /// Flush the JS debounce, then wait for the last serialized disk write.
    /// A failed write keeps the editor visible and is retried on the next attempt.
    func prepareNavigation(from id: String) async -> Bool {
        guard isReady, activeDocumentID == id else { return false }
        do {
            let ok = try await webView.callAsyncJavaScript(
                "return await window.__quietIOS.prepareNavigation(id)",
                arguments: ["id": id], in: nil, contentWorld: .page
            )
            guard ok as? Bool == true, activeDocumentID == id else { return false }
            let revision = saveRevision
            if let saveTask, !(await saveTask.value) {
                if revision == saveRevision && activeDocumentID == id {
                    execCommand("retrySave")
                }
                return false
            }
            return activeDocumentID == id && revision == saveRevision
        } catch {
            return false
        }
    }

    func flushSave() {
        execCommand("flushSave")
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let type = body["type"] as? String
        else { return }

        switch type {
        case "ready":
            isReady = true
            NSLog("[QuietEditor] Bridge ready")
            if let appearance = pendingAppearanceJSON {
                webView.evaluateJavaScript("window.__quietIOS?.applyAppearance(\(appearance));")
            }
            if let doc = pendingDocumentJSON {
                webView.evaluateJavaScript("window.__quietIOS?.loadDocument(\(doc));")
            }

        case "jsError":
            NSLog("[QuietEditor] JS error: %@", String(describing: body["message"] ?? ""))

        case "save":
            if let docId = body["documentId"] as? String,
               let markdown = body["markdown"] as? String
            {
                let title = body["title"] as? String
                guard let save = callbacks.onSave else { return }
                let previous = saveTask
                saveRevision += 1
                saveTask = Task {
                    _ = await previous?.value
                    return await save(docId, markdown, title)
                }
            }

        case "pickNote":
            if body["documentId"] as? String == activeDocumentID {
                callbacks.onPickNote?()
            }

        case "selectionState":
            let state = EditorSelectionState(
                headingLevel: body["headingLevel"] as? Int ?? 0,
                isBold: body["isBold"] as? Bool ?? false,
                isItalic: body["isItalic"] as? Bool ?? false,
                isHighlight: body["isHighlight"] as? Bool ?? false,
                isBulletList: body["isBulletList"] as? Bool ?? false,
                isTaskList: body["isTaskList"] as? Bool ?? false,
                isBlockquote: body["isBlockquote"] as? Bool ?? false,
                isCode: body["isCode"] as? Bool ?? false,
                canUndo: body["canUndo"] as? Bool ?? false,
                canRedo: body["canRedo"] as? Bool ?? false,
                isFocused: body["isFocused"] as? Bool ?? false
            )
            webView.customToolbar.update(state: state)

        case "openSubpage":
            if let id = body["id"] as? String {
                callbacks.onOpenSubpage?(id)
            }

        case "openBacklink":
            if let id = body["id"] as? String {
                callbacks.onOpenBacklink?(id)
            }

        case "openInternalLink":
            if let href = body["href"] as? String {
                callbacks.onOpenInternalLink?(href)
            }

        case "openExternalLink":
            if let raw = body["url"] as? String, let url = URL(string: raw) {
                callbacks.onOpenExternalLink?(url)
            }

        case "tapProperties":
            callbacks.onTapProperties?()

        case "tapAddSubpage":
            callbacks.onTapAddSubpage?()

        case "queryView":
            if let requestId = body["requestId"] as? String,
               let spec = body["spec"] as? [String: Any],
               let client
            {
                Task { [weak self] in
                    let rowsJSON = await client.queryViewRowsJSON(spec: spec)
                    await MainActor.run {
                        self?.webView.evaluateJavaScript(
                            "window.__quietIOS?.resolveViewQuery(\"\(requestId)\", \(rowsJSON));"
                        )
                    }
                }
            }

        default:
            break
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        NSLog("[QuietEditor] didFail: %@", error.localizedDescription)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        NSLog("[QuietEditor] didFailProvisional: %@", error.localizedDescription)
    }
}

/// SwiftUI bridge hosting the shared pre-warmed `WKWebView` cleanly in any document screen.
struct PrewarmedEditorContainer: UIViewRepresentable {
    let documentId: String

    func makeUIView(context: Context) -> UIView {
        let host = UIView()
        host.backgroundColor = .clear
        attachWebView(to: host)
        return host
    }

    func updateUIView(_ uiView: UIView, context: Context) {
        attachWebView(to: uiView)
    }

    private func attachWebView(to host: UIView) {
        let pool = EditorWebViewPool.shared
        guard pool.activeDocumentID == documentId else { return }
        let wv = pool.webView
        if wv.superview !== host {
            // Leave the source visible beneath an interactive swipe while the one
            // live WebView belongs to the destination.
            if let previous = wv.superview, let snapshot = wv.snapshotView(afterScreenUpdates: false) {
                snapshot.frame = previous.bounds
                previous.addSubview(snapshot)
            }
            host.subviews.forEach { $0.removeFromSuperview() }
            wv.removeFromSuperview()
            wv.translatesAutoresizingMaskIntoConstraints = false
            host.addSubview(wv)
            NSLayoutConstraint.activate([
                wv.leadingAnchor.constraint(equalTo: host.leadingAnchor),
                wv.trailingAnchor.constraint(equalTo: host.trailingAnchor),
                wv.topAnchor.constraint(equalTo: host.topAnchor),
                wv.bottomAnchor.constraint(equalTo: host.bottomAnchor),
            ])
        }
    }
}
