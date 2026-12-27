import SwiftUI
import UIKit

/// A workspace-relative Markdown link with a stable target even after a move.
struct NoteLink {
    let href: String
    let label: String

    init(record: DocumentRecord) {
        let safe = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
        let path = record.relPath.addingPercentEncoding(withAllowedCharacters: safe.union(CharacterSet(charactersIn: "/")))
        let id = record.id.addingPercentEncoding(withAllowedCharacters: safe)
        href = "\(path ?? record.relPath)#quiet=\(id ?? record.id)"
        label = Self.label(title: record.title, excerpt: record.excerpt, createdMs: record.createdMs)
    }

    static func label(title: String, excerpt: String, createdMs: Int64) -> String {
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if !title.isEmpty && title != "Untitled" {
            return title.components(separatedBy: .newlines).joined(separator: " ")
        }
        let line = excerpt.trimmingCharacters(in: .whitespacesAndNewlines)
            .prefix { !"。！？!?\n\r".contains($0) }
        guard !line.isEmpty else { return QuietFormatting.timestamp(createdMs) }
        return String(line.prefix(36)) + (line.count > 36 ? "…" : "")
    }

    var markdown: String { Self.markdown(label: label, href: href) }

    static func markdown(label: String, href: String) -> String {
        let escaped = label.map { "\\[]*_`~$<>@=|&!".contains($0) ? "\\\($0)" : String($0) }.joined()
        return "[\(escaped)](\(href))"
    }

    /// Accept only the single complete link format emitted by Copy Page/Thread Link.
    init?(clipboard: String) {
        guard clipboard.first == "[", clipboard.last == ")",
              let separator = clipboard.range(of: "](", options: .backwards) else { return nil }
        let path = String(clipboard[separator.upperBound...].dropLast())
        guard path.range(of: #"^(?:thread|pages)/[^\s()#]+\.md#quiet=[^\s()#]+$"#,
                         options: .regularExpression) != nil else { return nil }
        var text = ""
        var escaped = false
        for char in clipboard[..<separator.lowerBound].dropFirst() {
            if char.isNewline { return nil }
            if escaped {
                text.append(char)
                escaped = false
            } else if char == "\\" {
                escaped = true
            } else if char == "[" || char == "]" {
                return nil
            } else {
                text.append(char)
            }
        }
        guard !text.isEmpty, !escaped else { return nil }
        href = path
        label = text
    }
}

struct CopyNoteLinkButton: View {
    @Environment(QuietStore.self) private var store
    let id: String
    let kind: DocumentKind
    var flushEditor = false

    var body: some View {
        Button {
            Task {
                if flushEditor, !(await EditorWebViewPool.shared.prepareNavigation(from: id)) { return }
                guard let record = try? await store.client?.readDocument(idOrPath: id).record,
                      record.id == id else {
                    store.showToast("Note not found")
                    return
                }
                UIPasteboard.general.string = NoteLink(record: record).markdown
                store.showToast("Link copied")
            }
        } label: {
            Label(kind == .page ? "Copy Page Link" : "Copy Thread Link", systemImage: "link")
        }
    }
}

struct ThreadLinkActions: View {
    @Environment(QuietStore.self) private var store
    let record: DocumentRecord

    var body: some View {
        CopyNoteLinkButton(id: record.id, kind: .stream)
        Button {
            store.captureReference = NoteLink(record: record)
            store.isQuickCapturePresented = true
        } label: {
            Label("Continue in New Entry", systemImage: "square.and.pencil")
        }
    }
}
