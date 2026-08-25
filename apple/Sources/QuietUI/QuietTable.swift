import Foundation

/// A small, platform-neutral table model used by the native composer.
///
/// The model intentionally mirrors the subset of the ProseMirror table
/// schema that can be edited without a WebKit editor: rectangular rows, an
/// optional header row, and plain text cell content. Keeping this model
/// independent from UIKit/AppKit means the same table editor is usable on
/// iPhone and macOS and can later be handed to a Tiptap bridge unchanged.
public struct QuietTable: Codable, Equatable, Hashable, Identifiable, Sendable {
    public var id: String
    public var rows: [[String]]
    public var hasHeader: Bool

    public init(
        id: String = UUID().uuidString,
        rows: [[String]] = [["", ""], ["", ""]],
        hasHeader: Bool = true
    ) {
        self.id = id
        self.rows = rows
        self.hasHeader = hasHeader
        normalize()
    }

    public static var starter: QuietTable {
        QuietTable(rows: [["列 1", "列 2"], ["", ""]])
    }

    public var columnCount: Int {
        max(1, rows.map(\.count).max() ?? 1)
    }

    /// Ensures every row has the same number of cells. This is called after
    /// mutations so bindings in the SwiftUI grid never address a missing cell.
    public mutating func normalize() {
        let count = max(1, rows.map(\.count).max() ?? 1)
        if rows.isEmpty {
            rows = [Array(repeating: "", count: count)]
        } else {
            rows = rows.map { row in
                if row.count >= count { return row }
                return row + Array(repeating: "", count: count - row.count)
            }
        }
    }

    public mutating func addRow(after index: Int? = nil) {
        normalize()
        let row = Array(repeating: "", count: columnCount)
        let insertion = min(max((index ?? (rows.count - 1)) + 1, 0), rows.count)
        rows.insert(row, at: insertion)
    }

    public mutating func removeRow(at index: Int) {
        guard rows.count > 1, rows.indices.contains(index) else { return }
        rows.remove(at: index)
        normalize()
    }

    public mutating func addColumn(after index: Int? = nil) {
        normalize()
        let insertion = min(max((index ?? (columnCount - 1)) + 1, 0), columnCount)
        for rowIndex in rows.indices {
            rows[rowIndex].insert("", at: insertion)
        }
    }

    public mutating func removeColumn(at index: Int) {
        guard columnCount > 1 else { return }
        for rowIndex in rows.indices where rows[rowIndex].indices.contains(index) {
            rows[rowIndex].remove(at: index)
        }
        normalize()
    }

    enum CodingKeys: String, CodingKey {
        case id
        case rows
        case hasHeader = "has_header"
    }
}

public extension QuietTable {
    /// A compact, selectable preview used inside the native text view. The
    /// whole preview is one link-like block; tapping it opens the real cell
    /// editor instead of exposing an unusable stream of delimiters.
    var previewText: String {
        let width = max(8, rows.flatMap { $0 }.map(\.count).max() ?? 8)
        let cellWidth = min(max(width, 8), 18)
        func line(_ junction: String, _ fill: String) -> String {
            junction + Array(repeating: String(repeating: fill, count: cellWidth), count: columnCount).joined(separator: junction) + junction
        }
        func row(_ values: [String]) -> String {
            let cells = (0..<columnCount).map { index in
                let value = index < values.count ? values[index] : ""
                let clipped = String(value.prefix(cellWidth))
                return " " + clipped.padding(toLength: cellWidth, withPad: " ", startingAt: 0) + " "
            }
            return "│" + cells.joined(separator: "│") + "│"
        }

        guard let first = rows.first else { return "▦ 空表格" }
        var lines = [line("┌", "─"), row(first)]
        if rows.count > 1 {
            lines.append(line("├", "─"))
            lines.append(contentsOf: rows.dropFirst().map(row))
        }
        lines.append(line("└", "─"))
        return lines.joined(separator: "\n") + "\n▦ 点击编辑表格"
    }
}
