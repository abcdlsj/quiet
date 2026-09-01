import Foundation
import QuietShared

#if os(iOS)
import UIKit
private typealias QuietNativeFont = UIFont
private typealias QuietNativeColor = UIColor
#elseif os(macOS)
import AppKit
private typealias QuietNativeFont = NSFont
private typealias QuietNativeColor = NSColor
#endif

/// The native Apple editor stores an attributed string while it is being
/// edited. This codec projects that string to the ProseMirror-shaped JSON and
/// Markdown fields used by the server. It is deliberately small, but it is a
/// real rich-text editor surface: formatting is applied to text attributes,
/// never exposed as Markdown delimiters in the editing view.
enum QuietRichTextCodec {
    static let blockTypeAttribute = NSAttributedString.Key("quiet.blockType")
    static let headingLevelAttribute = NSAttributedString.Key("quiet.headingLevel")
    static let attachmentAttribute = NSAttributedString.Key("quiet.attachment")
    static let attachmentIDAttribute = NSAttributedString.Key("quiet.attachmentID")
    static let attachmentURLAttribute = NSAttributedString.Key("quiet.attachmentURL")
    static let attachmentFilenameAttribute = NSAttributedString.Key("quiet.attachmentFilename")
    static let taskMarkerAttribute = NSAttributedString.Key("quiet.taskMarker")
    static let taskCheckedAttribute = NSAttributedString.Key("quiet.taskChecked")
    static let tableIDAttribute = NSAttributedString.Key("quiet.tableID")
    static let tableAttribute = NSAttributedString.Key("quiet.table")
    static let taskToggleURL = URL(string: "quiet://task-toggle")!
    static let baseFontSize: CGFloat = 22
    static let headingFontSize: CGFloat = 30

    struct EditResult {
        let attributedText: NSAttributedString
        let selectedRange: NSRange
        let typingAttributes: [NSAttributedString.Key: Any]
    }

    static var defaultTypingAttributes: [NSAttributedString.Key: Any] {
        [
            .font: font(size: baseFontSize),
            .foregroundColor: inkColor,
            .paragraphStyle: paragraphStyle()
        ]
    }

    static func attributedText(from markdown: String, body: JSONValue? = nil, fontChoice: QuietFontChoice = .system, presentationBaseSize: CGFloat? = nil) -> NSAttributedString {
        let result: NSAttributedString
        if let body, let document = attributedText(fromDocument: body) {
            result = document
        } else {
            result = attributedText(fromMarkdown: markdown)
        }
        return applying(fontChoice: fontChoice, to: result, presentationBaseSize: presentationBaseSize)
    }

    static func applying(
        _ command: EditorCommand,
        to attributedText: NSAttributedString,
        selectedRange: NSRange,
        typingAttributes: [NSAttributedString.Key: Any],
        imageAttachment: QuietAttachment? = nil,
        imageData: Data? = nil
    ) -> EditResult {
        let mutable = (attributedText.mutableCopy() as? NSMutableAttributedString) ?? NSMutableAttributedString()
        let clampedRange = clamped(selectedRange, length: mutable.length)
        var nextTypingAttributes = typingAttributes
        var nextSelection = clampedRange

        switch command {
        case .bold:
            if clampedRange.length == 0 {
                nextTypingAttributes[.font] = toggledFont(nextTypingAttributes[.font] as? QuietNativeFont, trait: .bold)
            } else {
                toggleFontTrait(.bold, in: mutable, range: clampedRange)
            }
        case .italic:
            if clampedRange.length == 0 {
                nextTypingAttributes[.font] = toggledFont(nextTypingAttributes[.font] as? QuietNativeFont, trait: .italic)
            } else {
                toggleFontTrait(.italic, in: mutable, range: clampedRange)
            }
        case .underline:
            if clampedRange.length == 0 {
                let current = (nextTypingAttributes[.underlineStyle] as? Int) == NSUnderlineStyle.single.rawValue
                nextTypingAttributes[.underlineStyle] = current ? 0 : NSUnderlineStyle.single.rawValue
            } else {
                toggleUnderline(in: mutable, range: clampedRange)
            }
        case .heading:
            nextSelection = applyHeading(to: mutable, range: clampedRange)
        case .bullet:
            nextSelection = applyBulletList(to: mutable, range: clampedRange)
        case .task:
            let result = applyTaskItem(to: mutable, range: clampedRange)
            nextSelection = result.selectedRange
            nextTypingAttributes = result.typingAttributes
        case .table:
            let table = QuietTable.starter
            let marker = tableMarker(table)
            mutable.replaceCharacters(in: clampedRange, with: marker)
            nextSelection = NSRange(location: clampedRange.location + marker.length, length: 0)
        case .quote:
            nextSelection = applyQuote(to: mutable, range: clampedRange)
        case .image:
            var imageAttributes = merged(defaultTypingAttributes, [attachmentAttribute: true])
            let imageName = imageAttachment?.filename ?? "图片附件"
            if let imageAttachment {
                imageAttributes[attachmentIDAttribute] = imageAttachment.id
                imageAttributes[attachmentURLAttribute] = imageAttachment.url ?? ""
                imageAttributes[attachmentFilenameAttribute] = imageAttachment.filename
            }
            if let imageData, let nativeAttachment = nativeImageAttachment(data: imageData) {
                imageAttributes[.attachment] = nativeAttachment
            }
            let imageText = imageAttributes[.attachment] == nil ? imageName : "\u{FFFC}"
            let image = NSAttributedString(string: imageText, attributes: imageAttributes)
            mutable.replaceCharacters(in: clampedRange, with: image)
            nextSelection = NSRange(location: clampedRange.location + image.length, length: 0)
        case .link:
            if clampedRange.length == 0 {
                let link = NSAttributedString(
                    string: "链接",
                    attributes: merged(defaultTypingAttributes, [.link: URL(string: "https://example.com")!])
                )
                mutable.insert(link, at: clampedRange.location)
                nextSelection = NSRange(location: clampedRange.location + link.length, length: 0)
            } else {
                mutable.addAttribute(.link, value: URL(string: "https://example.com")!, range: clampedRange)
            }
        case .undo, .redo:
            break
        }

        return EditResult(
            attributedText: mutable.copy() as? NSAttributedString ?? mutable,
            selectedRange: nextSelection,
            typingAttributes: nextTypingAttributes
        )
    }

    static func document(from attributedText: NSAttributedString) -> JSONValue {
        guard attributedText.length > 0 else {
            return .object(["type": .string("doc"), "content": .array([])])
        }

        let string = attributedText.string as NSString
        var blocks: [JSONValue] = []
        var location = 0
        while location < attributedText.length {
            let paragraphRange = string.paragraphRange(for: NSRange(location: location, length: 0))
            let contentLength = paragraphRange.length > 0 && string.character(at: NSMaxRange(paragraphRange) - 1) == 10
                ? paragraphRange.length - 1
                : paragraphRange.length
            let contentRange = NSRange(location: paragraphRange.location, length: contentLength)
            let attributes = contentRange.length > 0 ? attributedText.attributes(at: contentRange.location, effectiveRange: nil) : [:]
            if let tableValue = table(in: attributes), isTableOnly(attributedText, range: contentRange) {
                blocks.append(tableNode(tableValue))
                var next = NSMaxRange(paragraphRange)
                // Keep this tolerant of older preview-based documents: if a
                // stored marker spans visual lines, consume them as one block.
                while next < attributedText.length {
                    let nextRange = string.paragraphRange(for: NSRange(location: next, length: 0))
                    let nextAttributes = nextRange.length > 0 ? attributedText.attributes(at: nextRange.location, effectiveRange: nil) : [:]
                    guard let nextTable = table(in: nextAttributes), nextTable.id == tableValue.id else { break }
                    let following = NSMaxRange(nextRange)
                    if following <= next { break }
                    next = following
                }
                if next <= location { break }
                location = next
                continue
            }
            let blockType = attributes[blockTypeAttribute] as? String ?? "paragraph"
            let inline = inlineNodes(from: attributedText, range: contentRange, blockType: blockType)
            appendBlockNode(blockNode(type: blockType, attributes: attributes, inline: inline), to: &blocks)
            let next = NSMaxRange(paragraphRange)
            if next <= location { break }
            location = next
        }

        return .object(["type": .string("doc"), "content": .array(blocks)])
    }

    private static func appendBlockNode(_ node: JSONValue, to blocks: inout [JSONValue]) {
        guard let nodeObject = object(node), string(nodeObject["type"]) == "task_list",
              let items = array(nodeObject["content"]), !items.isEmpty else {
            blocks.append(node)
            return
        }
        guard let lastIndex = blocks.indices.last,
              var last = object(blocks[lastIndex]), string(last["type"]) == "task_list",
              var previousItems = array(last["content"]) else {
            blocks.append(node)
            return
        }
        previousItems.append(contentsOf: items)
        last["content"] = .array(previousItems)
        blocks[lastIndex] = .object(last)
    }

    static func plainText(from attributedText: NSAttributedString) -> String {
        MarkdownEditorBridge().plainText(from: document(from: attributedText))
    }

    /// Replaces only the family of stored font runs, retaining point size and
    /// bold/italic traits. This lets the settings popover change a document's
    /// presentation without changing its canonical ProseMirror body.
    private static func applying(fontChoice: QuietFontChoice, to attributedText: NSAttributedString, presentationBaseSize: CGFloat? = nil) -> NSAttributedString {
        guard attributedText.length > 0 else { return attributedText }
        let mutable = (attributedText.mutableCopy() as? NSMutableAttributedString) ?? NSMutableAttributedString(attributedString: attributedText)
        attributedText.enumerateAttribute(.font, in: NSRange(location: 0, length: attributedText.length), options: []) { value, range, _ in
            let old = value as? QuietNativeFont
            let traits = fontTraits(old)
            let originalSize = old?.pointSize ?? baseFontSize
            let size = presentationBaseSize.map { originalSize * $0 / baseFontSize } ?? originalSize
            mutable.addAttribute(
                .font,
                value: font(size: size, bold: traits.bold, italic: traits.italic, choice: fontChoice),
                range: range
            )
        }
        return mutable
    }

    static func containsImage(in attributedText: NSAttributedString) -> Bool {
        guard attributedText.length > 0 else { return false }
        var found = false
        attributedText.enumerateAttribute(attachmentAttribute, in: NSRange(location: 0, length: attributedText.length), options: []) { value, _, stop in
            guard value != nil else { return }
            found = true
            stop.pointee = true
        }
        return found
    }

    static func containsTable(in attributedText: NSAttributedString) -> Bool {
        guard attributedText.length > 0 else { return false }
        var found = false
        attributedText.enumerateAttribute(tableAttribute, in: NSRange(location: 0, length: attributedText.length), options: []) { value, _, stop in
            guard value != nil else { return }
            found = true
            stop.pointee = true
        }
        return found
    }

    static func markdown(from attributedText: NSAttributedString) -> String {
        markdown(from: document(from: attributedText))
    }

    // MARK: - Attributed text input

    private static func attributedText(fromDocument value: JSONValue) -> NSAttributedString? {
        guard let root = object(value), string(root["type"]) == "doc" else { return nil }
        let result = NSMutableAttributedString()
        guard let content = array(root["content"]) else { return result }
        for (index, node) in content.enumerated() {
            if index > 0 { result.append(NSAttributedString(string: "\n")) }
            appendBlock(node, to: result)
        }
        return result
    }

    private static func appendBlock(_ value: JSONValue, to result: NSMutableAttributedString) {
        guard let node = object(value), let type = string(node["type"]) else { return }
        switch type {
        case "paragraph", "heading":
            let start = result.length
            appendInlineContent(array(node["content"]), to: result)
            let range = NSRange(location: start, length: result.length - start)
            applyBlockStyle(type: type, node: node, to: result, range: range)
        case "blockquote":
            let start = result.length
            if let children = array(node["content"]) {
                for (index, child) in children.enumerated() {
                    if index > 0 { result.append(NSAttributedString(string: "\n")) }
                    appendBlock(child, to: result)
                }
            }
            applyBlockStyle(type: type, node: node, to: result, range: NSRange(location: start, length: result.length - start))
        case "bullet_list", "ordered_list":
            guard let items = array(node["content"]) else { return }
            for (index, item) in items.enumerated() {
                if index > 0 { result.append(NSAttributedString(string: "\n")) }
                let start = result.length
                if type == "bullet_list" {
                    result.append(NSAttributedString(string: "• ", attributes: merged(defaultTypingAttributes, [blockTypeAttribute: "bullet"])))
                } else {
                    result.append(NSAttributedString(string: "\(index + 1). ", attributes: merged(defaultTypingAttributes, [blockTypeAttribute: "ordered"])))
                }
                if let children = object(item).flatMap({ array($0["content"]) }) {
                    for child in children { appendBlock(child, to: result) }
                }
                applyBlockStyle(type: type == "bullet_list" ? "bullet" : "ordered", node: nil, to: result, range: NSRange(location: start, length: result.length - start))
            }
        case "task_list":
            guard let items = array(node["content"]) else { return }
            for (index, item) in items.enumerated() {
                if index > 0 { result.append(NSAttributedString(string: "\n")) }
                let itemObject = object(item)
                let checked = bool(itemObject.flatMap { object($0["attrs"])?["checked"] }) ?? false
                let start = result.length
                result.append(taskMarker(checked: checked))
                if let children = itemObject.flatMap({ array($0["content"]) }) {
                    for child in children { appendBlock(child, to: result) }
                }
                applyBlockStyle(type: "task", node: itemObject, to: result, range: NSRange(location: start, length: result.length - start))
            }
        case "task_item":
            let itemObject = object(value)
            let checked = bool(itemObject.flatMap { object($0["attrs"])?["checked"] }) ?? false
            let start = result.length
            result.append(taskMarker(checked: checked))
            for child in itemObject.flatMap({ array($0["content"]) }) ?? [] {
                appendBlock(child, to: result)
            }
            applyBlockStyle(type: "task", node: itemObject, to: result, range: NSRange(location: start, length: result.length - start))
        case "table":
            if let table = table(from: node) {
                result.append(tableMarker(table))
            }
        case "image":
            let imageAttrs = object(node["attrs"])
            let alt = imageAttrs.flatMap { string($0["alt"]) } ?? "图片附件"
            var attributes = merged(defaultTypingAttributes, [attachmentAttribute: true])
            if let id = imageAttrs.flatMap({ string($0["id"]) }) { attributes[attachmentIDAttribute] = id }
            if let src = imageAttrs.flatMap({ string($0["src"]) }) { attributes[attachmentURLAttribute] = src }
            attributes[attachmentFilenameAttribute] = alt
            result.append(NSAttributedString(string: alt, attributes: attributes))
        default:
            appendInlineContent(array(node["content"]), to: result)
        }
    }

    private static func appendInlineContent(_ nodes: [JSONValue]?, to result: NSMutableAttributedString) {
        for value in nodes ?? [] {
            guard let node = object(value), let type = string(node["type"]) else { continue }
            switch type {
            case "text":
                let text = string(node["text"]) ?? ""
                var attributes = defaultTypingAttributes
                for mark in array(node["marks"]) ?? [] {
                    guard let markObject = object(mark), let markType = string(markObject["type"]) else { continue }
                    switch markType {
                    case "strong", "bold": attributes[.font] = toggledFont(attributes[.font] as? QuietNativeFont, trait: .bold, force: true)
                    case "em", "italic": attributes[.font] = toggledFont(attributes[.font] as? QuietNativeFont, trait: .italic, force: true)
                    case "underline": attributes[.underlineStyle] = NSUnderlineStyle.single.rawValue
                    case "link":
                        if let href = object(markObject["attrs"]).flatMap({ string($0["href"]) }), let url = URL(string: href) { attributes[.link] = url }
                    default: break
                    }
                }
                result.append(NSAttributedString(string: text, attributes: attributes))
            case "hard_break":
                result.append(NSAttributedString(string: "\n", attributes: defaultTypingAttributes))
            default:
                appendInlineContent(array(node["content"]), to: result)
            }
        }
    }

    private static func attributedText(fromMarkdown markdown: String) -> NSAttributedString {
        let result = NSMutableAttributedString()
        let lines = markdown.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var wroteBlock = false
        var index = 0
        while index < lines.count {
            let line = lines[index]
            if index + 1 < lines.count,
               let header = markdownTableCells(in: line),
               isMarkdownTableSeparator(lines[index + 1]) {
                if wroteBlock { result.append(NSAttributedString(string: "\n")) }
                var rows = [header]
                index += 2
                while index < lines.count, let row = markdownTableCells(in: lines[index]), !row.isEmpty {
                    rows.append(row)
                    index += 1
                }
                result.append(tableMarker(QuietTable(rows: rows, hasHeader: true)))
                wroteBlock = true
                continue
            }

            if line.isEmpty {
                index += 1
                continue
            }
            if wroteBlock { result.append(NSAttributedString(string: "\n")) }
            wroteBlock = true
            var blockType = "paragraph"
            var content = line
            var taskChecked: Bool?
            if content.hasPrefix("# ") {
                blockType = "heading"
                content.removeFirst(2)
            } else if content.hasPrefix("> ") {
                blockType = "blockquote"
                content.removeFirst(2)
            } else if content.count >= 6,
                      content.hasPrefix("- ["),
                      content[content.index(content.startIndex, offsetBy: 4)] == "]",
                      content[content.index(content.startIndex, offsetBy: 5)] == " " {
                let checked = content[content.index(content.startIndex, offsetBy: 3)]
                if checked == " " || checked == "x" || checked == "X" {
                    blockType = "task"
                    taskChecked = checked == "x" || checked == "X"
                    content.removeFirst(6)
                }
            } else if content.hasPrefix("- ") || content.hasPrefix("* ") {
                blockType = "bullet"
                content.removeFirst(2)
                content = "• " + content
            }
            let start = result.length
            if blockType == "task" {
                result.append(taskMarker(checked: taskChecked ?? false))
            }
            appendMarkdownInline(content, to: result)
            let node: [String: JSONValue]? = taskChecked.map { ["attrs": .object(["checked": .bool($0)])] }
            applyBlockStyle(type: blockType, node: node, to: result, range: NSRange(location: start, length: result.length - start))
            index += 1
        }
        return result
    }

    private static func appendMarkdownInline(_ source: String, to result: NSMutableAttributedString) {
        var index = source.startIndex
        var plain = ""

        func flushPlain() {
            guard !plain.isEmpty else { return }
            result.append(NSAttributedString(string: plain, attributes: defaultTypingAttributes))
            plain.removeAll(keepingCapacity: true)
        }

        while index < source.endIndex {
            let remaining = String(source[index...])
            if remaining.hasPrefix("!["), let closeBracket = source[index...].firstIndex(of: "]"), closeBracket < source.endIndex {
                let afterBracket = source.index(after: closeBracket)
                if source[afterBracket...].hasPrefix("(") , let closeParen = source[afterBracket...].firstIndex(of: ")") {
                    flushPlain()
                    let altStart = source.index(index, offsetBy: 2)
                    let alt = String(source[altStart..<closeBracket])
                    result.append(NSAttributedString(string: alt.isEmpty ? "图片附件" : alt, attributes: merged(defaultTypingAttributes, [attachmentAttribute: true])))
                    index = source.index(after: closeParen)
                    continue
                }
            }
            if remaining.hasPrefix("["), let closeBracket = source[index...].firstIndex(of: "]"), closeBracket < source.endIndex {
                let afterBracket = source.index(after: closeBracket)
                if source[afterBracket...].hasPrefix("("), let closeParen = source[afterBracket...].firstIndex(of: ")") {
                    flushPlain()
                    let labelStart = source.index(after: index)
                    let label = String(source[labelStart..<closeBracket])
                    let urlStart = source.index(after: afterBracket)
                    let url = String(source[urlStart..<closeParen])
                    var attributes = defaultTypingAttributes
                    if let link = URL(string: url) { attributes[.link] = link }
                    result.append(NSAttributedString(string: label, attributes: attributes))
                    index = source.index(after: closeParen)
                    continue
                }
            }

            var matched = false
            for (marker, attributes) in [
                ("**", [.font: toggledFont(font(size: baseFontSize), trait: .bold, force: true)] as [NSAttributedString.Key: Any]),
                ("__", [.underlineStyle: NSUnderlineStyle.single.rawValue] as [NSAttributedString.Key: Any]),
                ("*", [.font: toggledFont(font(size: baseFontSize), trait: .italic, force: true)] as [NSAttributedString.Key: Any]),
                ("_", [.font: toggledFont(font(size: baseFontSize), trait: .italic, force: true)] as [NSAttributedString.Key: Any])
            ] {
                guard remaining.hasPrefix(marker), let end = source.range(of: marker, range: source.index(index, offsetBy: marker.count)..<source.endIndex) else { continue }
                let contentStart = source.index(index, offsetBy: marker.count)
                let content = String(source[contentStart..<end.lowerBound])
                guard !content.isEmpty else { continue }
                flushPlain()
                var mergedAttributes = defaultTypingAttributes
                mergedAttributes.merge(attributes) { _, new in new }
                result.append(NSAttributedString(string: content, attributes: mergedAttributes))
                index = end.upperBound
                matched = true
                break
            }
            if matched { continue }
            plain.append(source[index])
            index = source.index(after: index)
        }
        flushPlain()
    }

    // MARK: - ProseMirror projection

    private static func blockNode(type: String, attributes: [NSAttributedString.Key: Any], inline: [JSONValue]) -> JSONValue {
        let content: JSONValue = .array(inline)
        switch type {
        case "heading":
            let level = (attributes[headingLevelAttribute] as? NSNumber)?.intValue ?? 1
            return .object(["type": .string("heading"), "attrs": .object(["level": .number(Double(level))]), "content": content])
        case "blockquote":
            return .object(["type": .string("blockquote"), "content": .array([.object(["type": .string("paragraph"), "content": content])])])
        case "bullet", "ordered":
            let paragraph = JSONValue.object(["type": .string("paragraph"), "content": content])
            let item = JSONValue.object(["type": .string("list_item"), "content": .array([paragraph])])
            return .object(["type": .string(type == "bullet" ? "bullet_list" : "ordered_list"), "content": .array([item])])
        case "task":
            let paragraph = JSONValue.object(["type": .string("paragraph"), "content": content])
            let checked = bool(attributes[taskCheckedAttribute]) ?? false
            let item = JSONValue.object([
                "type": .string("task_item"),
                "attrs": .object(["checked": .bool(checked)]),
                "content": .array([paragraph])
            ])
            return .object(["type": .string("task_list"), "content": .array([item])])
        default:
            return .object(["type": .string("paragraph"), "content": content])
        }
    }

    private static func tableNode(_ table: QuietTable) -> JSONValue {
        let rows: [JSONValue] = table.rows.enumerated().map { rowIndex, row in
            let cells: [JSONValue] = row.map { text in
                let paragraphContent: [JSONValue] = text.isEmpty
                    ? []
                    : [.object(["type": .string("text"), "text": .string(text)])]
                return .object([
                    "type": .string(table.hasHeader && rowIndex == 0 ? "table_header" : "table_cell"),
                    "attrs": .object([
                        "colspan": .number(1),
                        "rowspan": .number(1),
                        "colwidth": .null
                    ]),
                    "content": .array([.object(["type": .string("paragraph"), "content": .array(paragraphContent)])])
                ])
            }
            return .object(["type": .string("table_row"), "content": .array(cells)])
        }
        return .object([
            "type": .string("table"),
            "attrs": .object([
                "id": .string(table.id),
                "hasHeader": .bool(table.hasHeader)
            ]),
            "content": .array(rows)
        ])
    }

    private static func table(from node: [String: JSONValue]) -> QuietTable? {
        guard string(node["type"]) == "table" else { return nil }
        let attributes = object(node["attrs"])
        let id = attributes.flatMap { string($0["id"]) } ?? string(node["id"]) ?? UUID().uuidString
        let hasHeader = attributes.flatMap { bool($0["hasHeader"]) ?? bool($0["has_header"]) } ?? true
        let rows = (array(node["content"]) ?? []).compactMap { row -> [String]? in
            guard let rowObject = object(row), string(rowObject["type"]) == "table_row" else { return nil }
            return (array(rowObject["content"]) ?? []).map { cell in
                guard let cellObject = object(cell) else { return "" }
                let paragraphs = array(cellObject["content"]) ?? []
                return paragraphs.map { paragraph in
                    markdownInline(array(object(paragraph)?["content"]))
                }.joined(separator: "\n")
            }
        }
        return QuietTable(id: id, rows: rows, hasHeader: hasHeader)
    }

    private static func table(in attributes: [NSAttributedString.Key: Any]) -> QuietTable? {
        attributes[tableAttribute] as? QuietTable
    }

    private static func isTableOnly(_ text: NSAttributedString, range: NSRange) -> Bool {
        guard range.length > 0 else { return false }
        var found = false
        var onlyTable = true
        text.enumerateAttributes(in: range, options: []) { attributes, runRange, stop in
            if let table = attributes[tableAttribute] as? QuietTable {
                found = true
                if runRange.length == 0 { onlyTable = false }
                _ = table
            } else if !text.attributedSubstring(from: runRange).string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                onlyTable = false
                stop.pointee = true
            }
        }
        return found && onlyTable
    }

    private static func tableMarker(_ table: QuietTable) -> NSAttributedString {
        var attributes = defaultTypingAttributes
        attributes[tableAttribute] = table
        attributes[tableIDAttribute] = table.id
        attributes[blockTypeAttribute] = "table"
        attributes[.attachment] = QuietTableRenderer.attachment(for: table)
        attributes[.font] = systemFont(size: 14)
        attributes[.foregroundColor] = inkColor
        return NSAttributedString(string: "\u{FFFC}", attributes: attributes)
    }

    static func tableID(in attributedText: NSAttributedString, at location: Int) -> String? {
        guard attributedText.length > 0 else { return nil }
        let clampedLocation = min(max(location, 0), attributedText.length - 1)
        return attributedText.attribute(tableIDAttribute, at: clampedLocation, effectiveRange: nil) as? String
    }

    static func tables(from value: JSONValue?) -> [String: QuietTable] {
        guard let value, let root = object(value), let content = array(root["content"]) else { return [:] }
        return content.compactMap { node -> QuietTable? in
            guard let object = object(node), let table = table(from: object) else { return nil }
            return table
        }.reduce(into: [:]) { $0[$1.id] = $1 }
    }

    static func updating(table: QuietTable, in attributedText: NSAttributedString) -> NSAttributedString {
        let mutable = (attributedText.mutableCopy() as? NSMutableAttributedString) ?? NSMutableAttributedString(attributedString: attributedText)
        guard mutable.length > 0 else { return attributedText }
        var target: NSRange?
        mutable.enumerateAttribute(tableIDAttribute, in: NSRange(location: 0, length: mutable.length), options: []) { value, range, stop in
            guard value as? String == table.id else { return }
            target = range
            stop.pointee = true
        }
        guard let target else { return attributedText }
        mutable.replaceCharacters(in: target, with: tableMarker(table))
        return mutable.copy() as? NSAttributedString ?? mutable
    }

    private static func inlineNodes(from attributedText: NSAttributedString, range: NSRange, blockType: String) -> [JSONValue] {
        guard range.length > 0 else { return [] }
        var nodes: [JSONValue] = []
        attributedText.enumerateAttributes(in: range, options: []) { attributes, runRange, _ in
            if attributes[tableAttribute] != nil {
                return
            }
            var text = attributedText.attributedSubstring(from: runRange).string
            if (blockType == "bullet" && nodes.isEmpty && text.hasPrefix("• ")) || (blockType == "ordered" && nodes.isEmpty && text.range(of: #"^\d+\. "#, options: .regularExpression) != nil) {
                if blockType == "bullet" { text.removeFirst(2) }
                else if let match = text.range(of: #"^\d+\. "#, options: .regularExpression) { text.removeSubrange(match) }
            }
            if blockType == "task", attributes[taskMarkerAttribute] != nil {
                return
            }
            if attributes[attachmentAttribute] != nil, let filename = attributes[attachmentFilenameAttribute] as? String {
                text = filename
            }
            guard !text.isEmpty else { return }
            if attributes[attachmentAttribute] != nil {
                let imageID = attributes[attachmentIDAttribute] as? String
                let imageURL = attributes[attachmentURLAttribute] as? String ?? "附件"
                let imageAlt = attributes[attachmentFilenameAttribute] as? String ?? text
                var imageAttributes: [String: JSONValue] = [
                    "alt": .string(imageAlt),
                    "src": .string(imageURL)
                ]
                if let imageID { imageAttributes["id"] = .string(imageID) }
                nodes.append(.object([
                    "type": .string("image"),
                    "attrs": .object(imageAttributes)
                ]))
                return
            }
            var object: [String: JSONValue] = ["type": .string("text"), "text": .string(text)]
            var marks: [JSONValue] = []
            if let font = attributes[.font] as? QuietNativeFont {
                let traits = fontTraits(font)
                if traits.bold { marks.append(.object(["type": .string("strong")])) }
                if traits.italic { marks.append(.object(["type": .string("em")])) }
            }
            if (attributes[.underlineStyle] as? Int) == NSUnderlineStyle.single.rawValue {
                marks.append(.object(["type": .string("underline")]))
            }
            if let link = attributes[.link] as? URL {
                marks.append(.object(["type": .string("link"), "attrs": .object(["href": .string(link.absoluteString)])]))
            }
            if !marks.isEmpty { object["marks"] = .array(marks) }
            nodes.append(.object(object))
        }
        return nodes
    }

    private static func markdown(from value: JSONValue) -> String {
        guard let root = object(value), let content = array(root["content"]) else { return "" }
        return content.map(markdownBlock).filter { !$0.isEmpty }.joined(separator: "\n\n")
    }

    private static func markdownBlock(_ value: JSONValue) -> String {
        guard let node = object(value), let type = string(node["type"]) else { return "" }
        switch type {
        case "paragraph": return markdownInline(array(node["content"]))
        case "heading":
            let level = object(node["attrs"]).flatMap { number($0["level"]) }.map { max(1, min(6, Int($0))) } ?? 1
            return String(repeating: "#", count: level) + " " + markdownInline(array(node["content"]))
        case "blockquote":
            let inner = array(node["content"])?.map(markdownBlock).joined(separator: "\n") ?? ""
            return inner.split(separator: "\n", omittingEmptySubsequences: false).map { "> \($0)" }.joined(separator: "\n")
        case "bullet_list":
            return array(node["content"])?.map { "- " + markdownListItem($0) }.joined(separator: "\n") ?? ""
        case "ordered_list":
            return array(node["content"])?.enumerated().map { "\($0.offset + 1). " + markdownListItem($0.element) }.joined(separator: "\n") ?? ""
        case "task_list":
            return array(node["content"])?.map(markdownTaskItem).joined(separator: "\n") ?? ""
        case "task_item":
            return markdownTaskItem(value)
        case "table":
            return markdownTable(value)
        case "image":
            let attrs = object(node["attrs"])
            let alt = attrs.flatMap { string($0["alt"]) } ?? "图片附件"
            let src = attrs.flatMap { string($0["src"]) } ?? "附件"
            return "![\(alt)](\(src))"
        default: return markdownInline(array(node["content"]))
        }
    }

    private static func markdownListItem(_ value: JSONValue) -> String {
        guard let node = object(value), let content = array(node["content"]) else { return "" }
        return content.map(markdownBlock).joined(separator: "\n")
    }

    private static func markdownTaskItem(_ value: JSONValue) -> String {
        guard let node = object(value), let content = array(node["content"]) else { return "" }
        let checked = bool(object(node["attrs"]).flatMap { $0["checked"] }) ?? false
        let body = content.map(markdownBlock).joined(separator: "\n")
        return "- [\(checked ? "x" : " ")] \(body)"
    }

    private static func markdownTable(_ value: JSONValue) -> String {
        guard let table = table(from: object(value) ?? [:]), !table.rows.isEmpty else { return "" }
        let width = table.columnCount
        let rows = table.rows.map { row in
            let cells = (0..<width).map { index in
                escapeMarkdownTableCell(index < row.count ? row[index] : "")
            }
            return "| " + cells.joined(separator: " | ") + " |"
        }
        guard let first = rows.first else { return "" }
        let separator = "| " + Array(repeating: "---", count: width).joined(separator: " | ") + " |"
        if table.hasHeader {
            return ([first, separator] + rows.dropFirst()).joined(separator: "\n")
        }
        return ([separator] + rows).joined(separator: "\n")
    }

    private static func escapeMarkdownTableCell(_ value: String) -> String {
        value
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "|", with: "\\|")
            .replacingOccurrences(of: "\n", with: "<br>")
    }

    private static func markdownTableCells(in line: String) -> [String]? {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.contains("|"), trimmed.first == "|" || trimmed.last == "|" else { return nil }
        var value = trimmed
        if value.first == "|" { value.removeFirst() }
        if value.last == "|" { value.removeLast() }
        let cells = splitMarkdownTable(value).map {
            $0.trimmingCharacters(in: .whitespacesAndNewlines)
                .replacingOccurrences(of: "<br>", with: "\n")
                .replacingOccurrences(of: "\\|", with: "|")
                .replacingOccurrences(of: "\\\\", with: "\\")
        }
        return cells.isEmpty ? nil : cells
    }

    private static func splitMarkdownTable(_ value: String) -> [String] {
        var cells: [String] = []
        var current = ""
        var escaped = false
        for character in value {
            if escaped {
                current.append("\\")
                current.append(character)
                escaped = false
            } else if character == "\\" {
                escaped = true
            } else if character == "|" {
                cells.append(current)
                current.removeAll(keepingCapacity: true)
            } else {
                current.append(character)
            }
        }
        if escaped { current.append("\\") }
        cells.append(current)
        return cells
    }

    private static func isMarkdownTableSeparator(_ line: String) -> Bool {
        guard let cells = markdownTableCells(in: line), !cells.isEmpty else { return false }
        return cells.allSatisfy { cell in
            let value = cell.trimmingCharacters(in: .whitespacesAndNewlines)
            guard value.count >= 3 else { return false }
            return value.allSatisfy { $0 == "-" || $0 == ":" }
        }
    }

    private static func markdownInline(_ values: [JSONValue]?) -> String {
        (values ?? []).map { value in
            guard let node = object(value), let type = string(node["type"]) else { return "" }
            if type == "hard_break" { return "\n" }
            if type == "image" { return markdownBlock(value) }
            var text = string(node["text"]) ?? ""
            for mark in (array(node["marks"]) ?? []).reversed() {
                guard let markObject = object(mark), let markType = string(markObject["type"]) else { continue }
                switch markType {
                case "strong": text = "**\(text)**"
                case "em": text = "*\(text)*"
                case "underline": text = "<u>\(text)</u>"
                case "link":
                    let href = object(markObject["attrs"]).flatMap { string($0["href"]) } ?? ""
                    text = "[\(text)](\(href))"
                default: break
                }
            }
            return text
        }.joined()
    }

    // MARK: - Formatting helpers

    private static func applyBlockStyle(type: String, node: [String: JSONValue]?, to text: NSMutableAttributedString, range: NSRange) {
        guard range.length > 0 else { return }
        var attributes: [NSAttributedString.Key: Any] = [blockTypeAttribute: type, .paragraphStyle: paragraphStyle(blockType: type)]
        if type == "heading" {
            attributes[headingLevelAttribute] = NSNumber(value: object(node?["attrs"]).flatMap { number($0["level"]) }.map(Int.init) ?? 1)
            transformFonts(in: text, range: range, size: headingFontSize)
        } else if type == "paragraph" {
            attributes.removeValue(forKey: blockTypeAttribute)
        } else if type == "blockquote" {
            attributes[.foregroundColor] = mutedColor
            transformFonts(in: text, range: range, italic: true)
        } else if type == "task" {
            let checked = bool(object(node?["attrs"]).flatMap { $0["checked"] })
                ?? bool(text.attribute(taskCheckedAttribute, at: range.location, effectiveRange: nil))
                ?? false
            attributes[taskCheckedAttribute] = NSNumber(value: checked)
        }
        text.addAttributes(attributes, range: range)
    }

    private static func applyHeading(to text: NSMutableAttributedString, range: NSRange) -> NSRange {
        let paragraph = paragraphRange(in: text, selectedRange: range)
        let current = paragraph.length > 0 ? text.attribute(blockTypeAttribute, at: paragraph.location, effectiveRange: nil) as? String : nil
        if current == "heading" {
            text.removeAttribute(blockTypeAttribute, range: paragraph)
            text.removeAttribute(headingLevelAttribute, range: paragraph)
            text.addAttribute(.paragraphStyle, value: paragraphStyle(), range: paragraph)
            transformFonts(in: text, range: paragraph, size: baseFontSize)
        } else {
            applyBlockStyle(type: "heading", node: nil, to: text, range: paragraph)
        }
        return NSRange(location: min(range.location, text.length), length: 0)
    }

    private static func applyQuote(to text: NSMutableAttributedString, range: NSRange) -> NSRange {
        let paragraph = paragraphRange(in: text, selectedRange: range)
        let current = paragraph.length > 0 ? text.attribute(blockTypeAttribute, at: paragraph.location, effectiveRange: nil) as? String : nil
        if current == "blockquote" {
            text.removeAttribute(blockTypeAttribute, range: paragraph)
            text.addAttribute(.paragraphStyle, value: paragraphStyle(), range: paragraph)
            text.addAttribute(.foregroundColor, value: inkColor, range: paragraph)
            transformFonts(in: text, range: paragraph, italic: false)
        } else {
            applyBlockStyle(type: "blockquote", node: nil, to: text, range: paragraph)
        }
        return NSRange(location: min(range.location, text.length), length: 0)
    }

    private static func applyBulletList(to text: NSMutableAttributedString, range: NSRange) -> NSRange {
        let paragraph = paragraphRange(in: text, selectedRange: range)
        guard paragraph.length > 0 else { return range }
        let current = text.attribute(blockTypeAttribute, at: paragraph.location, effectiveRange: nil) as? String
        if current == "bullet" {
            let prefixRange = NSRange(location: paragraph.location, length: min(2, paragraph.length))
            if text.attributedSubstring(from: prefixRange).string == "• " { text.deleteCharacters(in: prefixRange) }
            text.removeAttribute(blockTypeAttribute, range: NSRange(location: paragraph.location, length: max(0, paragraph.length - prefixRange.length)))
            text.addAttribute(.paragraphStyle, value: paragraphStyle(), range: NSRange(location: paragraph.location, length: max(0, paragraph.length - prefixRange.length)))
        } else {
            text.insert(NSAttributedString(string: "• ", attributes: merged(defaultTypingAttributes, [blockTypeAttribute: "bullet"])), at: paragraph.location)
            let updated = NSRange(location: paragraph.location, length: min(paragraph.length + 2, text.length - paragraph.location))
            applyBlockStyle(type: "bullet", node: nil, to: text, range: updated)
        }
        return NSRange(location: min(range.location + (current == "bullet" ? -2 : 2), text.length), length: 0)
    }

    private static func applyTaskItem(to text: NSMutableAttributedString, range: NSRange) -> (selectedRange: NSRange, typingAttributes: [NSAttributedString.Key: Any]) {
        if text.length == 0 {
            let marker = taskMarker(checked: false)
            text.append(marker)
            var typing = defaultTypingAttributes
            typing[blockTypeAttribute] = "task"
            typing[taskCheckedAttribute] = NSNumber(value: false)
            return (NSRange(location: marker.length, length: 0), typing)
        }
        let paragraph = paragraphRange(in: text, selectedRange: range)
        guard paragraph.length > 0 else { return (range, defaultTypingAttributes) }
        let current = text.attribute(blockTypeAttribute, at: paragraph.location, effectiveRange: nil) as? String
        if current == "task" {
            let markerLength = min(2, paragraph.length)
            let markerRange = NSRange(location: paragraph.location, length: markerLength)
            let marker = text.attributedSubstring(from: markerRange).string
            if marker == "☐ " || marker == "☑ " {
                text.deleteCharacters(in: markerRange)
            }
            let updated = NSRange(location: paragraph.location, length: max(0, paragraph.length - markerLength))
            text.removeAttribute(blockTypeAttribute, range: updated)
            text.removeAttribute(taskCheckedAttribute, range: updated)
            text.removeAttribute(taskMarkerAttribute, range: updated)
            text.addAttribute(.paragraphStyle, value: paragraphStyle(), range: updated)
            return (NSRange(location: min(range.location, text.length), length: 0), defaultTypingAttributes)
        }

        let marker = taskMarker(checked: false)
        text.insert(marker, at: paragraph.location)
        let updated = NSRange(location: paragraph.location, length: min(paragraph.length + marker.length, text.length - paragraph.location))
        applyBlockStyle(type: "task", node: nil, to: text, range: updated)
        var typing = defaultTypingAttributes
        typing[blockTypeAttribute] = "task"
        typing[taskCheckedAttribute] = NSNumber(value: false)
        return (NSRange(location: min(range.location + marker.length, text.length), length: 0), typing)
    }

    static func toggledTask(in attributedText: NSAttributedString, at location: Int) -> NSAttributedString {
        let mutable = (attributedText.mutableCopy() as? NSMutableAttributedString) ?? NSMutableAttributedString(attributedString: attributedText)
        guard mutable.length > 0 else { return attributedText }
        let clampedLocation = min(max(location, 0), max(0, mutable.length - 1))
        guard mutable.attribute(taskMarkerAttribute, at: clampedLocation, effectiveRange: nil) != nil else {
            return attributedText
        }
        let checked = bool(mutable.attribute(taskCheckedAttribute, at: clampedLocation, effectiveRange: nil)) ?? false
        let attributes = mutable.attributes(at: clampedLocation, effectiveRange: nil)
        mutable.replaceCharacters(in: NSRange(location: clampedLocation, length: 1), with: checked ? "☐" : "☑")
        mutable.addAttributes(attributes, range: NSRange(location: clampedLocation, length: 1))
        mutable.addAttribute(taskCheckedAttribute, value: NSNumber(value: !checked), range: NSRange(location: clampedLocation, length: 1))
        let paragraph = paragraphRange(in: mutable, selectedRange: NSRange(location: clampedLocation, length: 0))
        if paragraph.length > 0 {
            mutable.addAttribute(taskCheckedAttribute, value: NSNumber(value: !checked), range: paragraph)
        }
        return mutable.copy() as? NSAttributedString ?? mutable
    }

    static func taskMarker(checked: Bool) -> NSAttributedString {
        var attributes = defaultTypingAttributes
        attributes[taskMarkerAttribute] = true
        attributes[taskCheckedAttribute] = NSNumber(value: checked)
        attributes[blockTypeAttribute] = "task"
        attributes[.link] = taskToggleURL
        attributes[.font] = systemFont(size: baseFontSize)
        return NSAttributedString(string: checked ? "☑ " : "☐ ", attributes: attributes)
    }

    private static func toggleFontTrait(_ trait: QuietFontTrait, in text: NSMutableAttributedString, range: NSRange) {
        var enable = false
        text.enumerateAttribute(.font, in: range, options: []) { value, _, stop in
            let font = value as? QuietNativeFont
            if !hasTrait(font, trait: trait) { enable = true; stop.pointee = true }
        }
        text.enumerateAttribute(.font, in: range, options: []) { value, runRange, _ in
            text.addAttribute(.font, value: toggledFont(value as? QuietNativeFont, trait: trait, force: enable), range: runRange)
        }
    }

    private static func toggleUnderline(in text: NSMutableAttributedString, range: NSRange) {
        var enable = false
        text.enumerateAttribute(.underlineStyle, in: range, options: []) { value, _, stop in
            if (value as? Int) != NSUnderlineStyle.single.rawValue { enable = true; stop.pointee = true }
        }
        text.addAttribute(.underlineStyle, value: enable ? NSUnderlineStyle.single.rawValue : 0, range: range)
    }

    private static func transformFonts(in text: NSMutableAttributedString, range: NSRange, size: CGFloat? = nil, italic: Bool? = nil) {
        text.enumerateAttribute(.font, in: range, options: []) { value, runRange, _ in
            let old = value as? QuietNativeFont
            let traits = fontTraits(old)
            let font = font(size: size ?? old?.pointSize ?? baseFontSize, bold: traits.bold, italic: italic ?? traits.italic)
            text.addAttribute(.font, value: font, range: runRange)
        }
    }

    private static func paragraphRange(in text: NSAttributedString, selectedRange: NSRange) -> NSRange {
        guard text.length > 0 else { return NSRange(location: 0, length: 0) }
        let location = min(max(selectedRange.location, 0), text.length - 1)
        return (text.string as NSString).paragraphRange(for: NSRange(location: location, length: max(selectedRange.length, 0)))
    }

    private static func clamped(_ range: NSRange, length: Int) -> NSRange {
        let location = min(max(range.location, 0), length)
        let available = max(0, length - location)
        return NSRange(location: location, length: min(max(range.length, 0), available))
    }

    private enum QuietFontTrait { case bold, italic }

    private static func hasTrait(_ font: QuietNativeFont?, trait: QuietFontTrait) -> Bool {
        guard let font else { return false }
        let traits = fontTraits(font)
        return trait == .bold ? traits.bold : traits.italic
    }

    private static func toggledFont(_ font: QuietNativeFont?, trait: QuietFontTrait, force: Bool? = nil) -> QuietNativeFont {
        let current = font ?? self.font(size: baseFontSize)
        let traits = fontTraits(current)
        let enabled = force ?? !(trait == .bold ? traits.bold : traits.italic)
        return self.font(size: current.pointSize, bold: trait == .bold ? enabled : traits.bold, italic: trait == .italic ? enabled : traits.italic)
    }

    private static func fontTraits(_ font: QuietNativeFont?) -> (bold: Bool, italic: Bool) {
        guard let font else { return (false, false) }
#if os(iOS)
        let traits = font.fontDescriptor.symbolicTraits
        return (traits.contains(.traitBold), traits.contains(.traitItalic))
#else
        let traits = font.fontDescriptor.symbolicTraits
        return (traits.contains(.bold), traits.contains(.italic))
#endif
    }

    private static func font(size: CGFloat, bold: Bool = false, italic: Bool = false, choice: QuietFontChoice = .system) -> QuietNativeFont {
#if os(iOS)
        let base: UIFont
        switch choice {
        case .system: base = UIFont.systemFont(ofSize: size)
        case .serif: base = UIFont(name: "Georgia", size: size) ?? UIFont.systemFont(ofSize: size)
        }
        var traits: UIFontDescriptor.SymbolicTraits = []
        if bold { traits.insert(.traitBold) }
        if italic { traits.insert(.traitItalic) }
        if let descriptor = base.fontDescriptor.withSymbolicTraits(traits) { return UIFont(descriptor: descriptor, size: size) }
        return base
#else
        let base: NSFont
        switch choice {
        case .system: base = NSFont.systemFont(ofSize: size)
        case .serif: base = NSFont(name: "Georgia", size: size) ?? NSFont.systemFont(ofSize: size)
        }
        var traits: NSFontDescriptor.SymbolicTraits = []
        if bold { traits.insert(.bold) }
        if italic { traits.insert(.italic) }
        let descriptor = base.fontDescriptor.withSymbolicTraits(traits)
        if let font = NSFont(descriptor: descriptor, size: size) { return font }
        return base
#endif
    }

    private static func systemFont(size: CGFloat) -> QuietNativeFont {
#if os(iOS)
        UIFont.systemFont(ofSize: size)
#else
        NSFont.systemFont(ofSize: size)
#endif
    }

    private static func paragraphStyle(blockType: String? = nil) -> NSMutableParagraphStyle {
        let style = NSMutableParagraphStyle()
        style.lineSpacing = 8
        style.paragraphSpacing = 14
        switch blockType {
        case "heading":
            style.paragraphSpacingBefore = 8
            style.paragraphSpacing = 10
        case "bullet", "ordered":
            style.headIndent = 22
            style.firstLineHeadIndent = 0
        case "blockquote":
            style.headIndent = 20
            style.firstLineHeadIndent = 20
            style.paragraphSpacing = 10
        default: break
        }
        return style
    }

    private static var inkColor: QuietNativeColor {
#if os(iOS)
        UIColor(red: 41 / 255, green: 41 / 255, blue: 39 / 255, alpha: 1)
#else
        NSColor(calibratedRed: 41 / 255, green: 41 / 255, blue: 39 / 255, alpha: 1)
#endif
    }

    private static var mutedColor: QuietNativeColor {
#if os(iOS)
        UIColor(red: 153 / 255, green: 153 / 255, blue: 148 / 255, alpha: 1)
#else
        NSColor(calibratedRed: 153 / 255, green: 153 / 255, blue: 148 / 255, alpha: 1)
#endif
    }

    private static func nativeImageAttachment(data: Data) -> NSTextAttachment? {
        let attachment = NSTextAttachment()
#if os(iOS)
        guard let image = UIImage(data: data) else { return nil }
        attachment.image = image
        let size = image.size
#else
        guard let image = NSImage(data: data) else { return nil }
        attachment.image = image
        let size = image.size
#endif
        let maxWidth: CGFloat = 620
        if size.width > maxWidth, size.width > 0 {
            attachment.bounds = CGRect(x: 0, y: 0, width: maxWidth, height: size.height * maxWidth / size.width)
        }
        return attachment
    }

    private static func merged(_ first: [NSAttributedString.Key: Any], _ second: [NSAttributedString.Key: Any]) -> [NSAttributedString.Key: Any] {
        var result = first
        result.merge(second) { _, new in new }
        return result
    }

    private static func object(_ value: JSONValue?) -> [String: JSONValue]? {
        guard case .object(let object) = value else { return nil }
        return object
    }

    private static func array(_ value: JSONValue?) -> [JSONValue]? {
        guard case .array(let array) = value else { return nil }
        return array
    }

    private static func string(_ value: JSONValue?) -> String? {
        guard case .string(let string) = value else { return nil }
        return string
    }

    private static func number(_ value: JSONValue?) -> Double? {
        guard case .number(let number) = value else { return nil }
        return number
    }

    private static func bool(_ value: JSONValue?) -> Bool? {
        guard case .bool(let value) = value else { return nil }
        return value
    }

    private static func bool(_ value: Any?) -> Bool? {
        if let value = value as? Bool { return value }
        if let value = value as? NSNumber { return value.boolValue }
        return nil
    }
}
