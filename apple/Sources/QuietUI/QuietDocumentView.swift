import SwiftUI
import QuietShared

/// Read-only projection for canonical document JSON. Ordinary blocks reuse
/// the native attributed-string codec; table blocks get a real SwiftUI grid
/// instead of leaking the editor's click-to-edit preview into the reading
/// flow.
struct QuietDocumentView: View {
    let document: JSONValue
    var fontChoice: QuietFontChoice = .system

    var body: some View {
        let nodes = contentNodes(document)
        VStack(alignment: .leading, spacing: QuietLayout.documentBlockSpacing) {
            ForEach(Array(nodes.enumerated()), id: \.offset) { _, node in
                if let table = table(from: node) {
                    QuietTableReadView(table: table, fontChoice: fontChoice)
                } else {
                    Text(AttributedString(QuietRichTextCodec.attributedText(
                        from: "",
                        body: doc(with: node),
                        fontChoice: fontChoice,
                        presentationBaseSize: QuietLayout.detailBodyFontSize
                    )))
                        .font(fontChoice.font(size: QuietLayout.detailBodyFontSize))
                        .foregroundStyle(Color.quietInk)
                        .lineSpacing(QuietLayout.detailBodyLineSpacing)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private func contentNodes(_ value: JSONValue) -> [JSONValue] {
        guard case .object(let object) = value, case .array(let nodes)? = object["content"] else { return [] }
        return nodes
    }

    private func doc(with node: JSONValue) -> JSONValue {
        .object(["type": .string("doc"), "content": .array([node])])
    }

    private func table(from value: JSONValue) -> QuietTable? {
        guard case .object(let node) = value, case .string("table")? = node["type"] else { return nil }
        let attrs: [String: JSONValue]
        if case .object(let value)? = node["attrs"] { attrs = value } else { attrs = [:] }
        let id: String
        if case .string(let value)? = attrs["id"] { id = value }
        else if case .string(let value)? = node["id"] { id = value }
        else { id = UUID().uuidString }
        let hasHeader: Bool
        if case .bool(let value)? = attrs["hasHeader"] { hasHeader = value }
        else if case .bool(let value)? = attrs["has_header"] { hasHeader = value }
        else { hasHeader = true }
        guard case .array(let rows)? = node["content"] else { return QuietTable(id: id, rows: [], hasHeader: hasHeader) }
        let values = rows.map { row -> [String] in
            guard case .object(let rowObject) = row, case .array(let cells)? = rowObject["content"] else { return [] }
            return cells.map { cell in
                guard case .object(let cellObject) = cell, case .array(let blocks)? = cellObject["content"] else { return "" }
                return blocks.compactMap { block -> String? in
                    guard case .object(let blockObject) = block, case .array(let content)? = blockObject["content"] else { return nil }
                    return content.compactMap { value in
                        guard case .object(let textObject) = value, case .string(let text)? = textObject["text"] else { return nil }
                        return text
                    }.joined()
                }.joined(separator: "\n")
            }
        }
        return QuietTable(id: id, rows: values, hasHeader: hasHeader)
    }
}

private struct QuietTableReadView: View {
    let table: QuietTable
    let fontChoice: QuietFontChoice

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(table.rows.indices, id: \.self) { row in
                    HStack(spacing: 0) {
                        ForEach(table.rows[row].indices, id: \.self) { column in
                            Text(table.rows[row][column].isEmpty ? " " : table.rows[row][column])
                                .font(fontChoice.font(size: 14, weight: table.hasHeader && row == 0 ? .semibold : .regular))
                                .foregroundStyle(Color.quietInk)
                                .multilineTextAlignment(.leading)
                                .frame(minWidth: 108, maxWidth: 220, minHeight: 38, alignment: .leading)
                                .padding(.horizontal, 9)
                                .background(table.hasHeader && row == 0 ? Color.quietFaint.opacity(0.22) : Color.clear)
                                .overlay(alignment: .bottom) {
                                    Rectangle()
                                        .fill(Color.quietLine)
                                        .frame(height: 1)
                                }
                        }
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("表格")
    }
}
