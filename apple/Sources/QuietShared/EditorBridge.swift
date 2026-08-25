import Foundation

/// Stable boundary for editor document projections. The Apple client currently
/// uses a native UIKit/AppKit rich-text surface plus a SwiftUI table block
/// editor; a Tiptap/ProseMirror implementation can replace the editing surface
/// later without changing API, cache, or sync code.
public protocol QuietEditorBridge: Sendable {
    func document(from markdown: String) -> JSONValue
    func plainText(from document: JSONValue) -> String
}

public struct MarkdownEditorBridge: QuietEditorBridge, Sendable {
    public init() {}

    public func document(from markdown: String) -> JSONValue {
        let paragraphs = markdown
            .replacingOccurrences(of: "\r\n", with: "\n")
            .components(separatedBy: "\n\n")
            .filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            .map { paragraph in
                JSONValue.object([
                    "type": .string("paragraph"),
                    "content": .array([.object(["type": .string("text"), "text": .string(paragraph)])])
                ])
            }
        return .object(["type": .string("doc"), "content": .array(paragraphs)])
    }

    public func plainText(from document: JSONValue) -> String {
        func render(_ value: JSONValue) -> String {
            switch value {
            case .string(let value): return value
            case .array(let values): return values.map(render).joined()
            case .object(let object):
                if case .string(let text)? = object["text"] { return text }
                if case .string(let type)? = object["type"], type == "hard_break" { return "\n" }
                guard let content = object["content"] else { return "" }
                let rendered = render(content)
                if case .string(let type)? = object["type"], type == "table" {
                    return renderTable(content)
                }
                if case .string(let type)? = object["type"], ["doc", "paragraph", "heading", "blockquote", "list_item"].contains(type) { return rendered + "\n" }
                return rendered
            case .number, .bool, .null: return ""
            }
        }

        func renderTable(_ value: JSONValue) -> String {
            guard case .array(let rows) = value else { return "" }
            return rows.map { row in
                guard case .object(let rowObject) = row, case .array(let cells)? = rowObject["content"] else { return "" }
                return cells.map { cell in
                    guard case .object(let cellObject) = cell, case .array(let blocks)? = cellObject["content"] else { return "" }
                    return blocks.map { render($0).trimmingCharacters(in: .newlines) }.joined(separator: "\n")
                }.joined(separator: "\t")
            }.joined(separator: "\n")
        }

        return render(document).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
