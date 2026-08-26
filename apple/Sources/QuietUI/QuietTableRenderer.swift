import Foundation

#if os(iOS)
import UIKit
private typealias QuietTableImage = UIImage
private typealias QuietTableColor = UIColor
private typealias QuietTableFont = UIFont
#elseif os(macOS)
import AppKit
private typealias QuietTableImage = NSImage
private typealias QuietTableColor = NSColor
private typealias QuietTableFont = NSFont
#endif

/// Draws a table as a real rich-text attachment. The attachment is deliberately
/// not a URL or a Markdown preview: the native text view lays it out as one
/// rendered block, so clicking it never asks macOS/iOS to open `quiet://...`.
enum QuietTableRenderer {
    private static let maxWidth: CGFloat = 680
    private static let cellWidth: CGFloat = 148
    private static let cellHeight: CGFloat = 44
    private static let horizontalPadding: CGFloat = 10

    static func attachment(for table: QuietTable) -> NSTextAttachment {
        let normalized = normalized(table)
        let image = render(normalized)
        let attachment = NSTextAttachment()
        attachment.image = image
        let width = min(maxWidth, CGFloat(normalized.columnCount) * cellWidth)
        let height = max(cellHeight, CGFloat(normalized.rows.count) * cellHeight)
        attachment.bounds = CGRect(x: 0, y: -4, width: width, height: height)
        return attachment
    }

    private static func normalized(_ table: QuietTable) -> QuietTable {
        var value = table
        value.normalize()
        return value
    }

    private static func render(_ table: QuietTable) -> QuietTableImage {
        let width = min(maxWidth, CGFloat(table.columnCount) * cellWidth)
        let height = max(cellHeight, CGFloat(table.rows.count) * cellHeight)
#if os(iOS)
        let format = UIGraphicsImageRendererFormat()
        format.scale = UIScreen.main.scale
        format.opaque = false
        return UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).image { renderer in
            draw(table, in: renderer.cgContext, size: CGSize(width: width, height: height))
        }
#else
        let image = NSImage(size: CGSize(width: width, height: height))
        image.lockFocus()
        if let context = NSGraphicsContext.current?.cgContext {
            draw(table, in: context, size: CGSize(width: width, height: height))
        }
        image.unlockFocus()
        return image
#endif
    }

    private static func draw(_ table: QuietTable, in context: CGContext, size: CGSize) {
        context.saveGState()
        context.setFillColor(QuietTableColor.quietPaper.cgColor)
        context.fill(CGRect(origin: .zero, size: size))

        let columns = table.columnCount
        let rowHeight = size.height / CGFloat(max(table.rows.count, 1))
        let columnWidth = size.width / CGFloat(columns)
        let lineColor = QuietTableColor.quietLine.cgColor
        context.setStrokeColor(lineColor)
        context.setLineWidth(1)

        if table.hasHeader, !table.rows.isEmpty {
            for column in 0..<columns {
                context.setFillColor(QuietTableColor.quietFaint.withAlphaComponent(0.45).cgColor)
                context.fill(CGRect(
                    x: CGFloat(column) * columnWidth + 1,
                    y: 1,
                    width: max(0, columnWidth - 1),
                    height: max(0, rowHeight - 1)
                ))
            }
        }

        for row in 0...table.rows.count {
            let y = CGFloat(row) * rowHeight + 0.5
            context.move(to: CGPoint(x: 0, y: y))
            context.addLine(to: CGPoint(x: size.width, y: y))
        }
        for column in 0...columns {
            let x = CGFloat(column) * columnWidth + 0.5
            context.move(to: CGPoint(x: x, y: 0))
            context.addLine(to: CGPoint(x: x, y: size.height))
        }
        context.strokePath()

        for row in table.rows.indices {
            for column in 0..<columns {
                let value = column < table.rows[row].count ? table.rows[row][column] : ""
                let rect = CGRect(
                    x: CGFloat(column) * columnWidth + horizontalPadding,
                    y: CGFloat(row) * rowHeight + 9,
                    width: max(0, columnWidth - horizontalPadding * 2),
                    height: max(0, rowHeight - 16)
                )
                let attributes: [NSAttributedString.Key: Any] = [
                    .font: QuietTableFont(name: "Georgia", size: 14) ?? QuietTableFont.systemFont(ofSize: 14),
                    .foregroundColor: QuietTableColor.quietInk
                ]
                NSString(string: value.isEmpty ? " " : value).draw(in: rect, withAttributes: attributes)
            }
        }
        context.restoreGState()
    }
}

#if os(iOS)
private extension UIColor {
    static let quietPaper = UIColor(red: 248 / 255, green: 248 / 255, blue: 246 / 255, alpha: 1)
    static let quietInk = UIColor(red: 41 / 255, green: 41 / 255, blue: 39 / 255, alpha: 1)
    static let quietMuted = UIColor(red: 153 / 255, green: 153 / 255, blue: 148 / 255, alpha: 1)
    static let quietFaint = UIColor(red: 216 / 255, green: 216 / 255, blue: 210 / 255, alpha: 1)
    static let quietLine = quietInk.withAlphaComponent(0.09)
}
#elseif os(macOS)
private extension NSColor {
    static let quietPaper = NSColor(calibratedRed: 248 / 255, green: 248 / 255, blue: 246 / 255, alpha: 1)
    static let quietInk = NSColor(calibratedRed: 41 / 255, green: 41 / 255, blue: 39 / 255, alpha: 1)
    static let quietMuted = NSColor(calibratedRed: 153 / 255, green: 153 / 255, blue: 148 / 255, alpha: 1)
    static let quietFaint = NSColor(calibratedRed: 216 / 255, green: 216 / 255, blue: 210 / 255, alpha: 1)
    static let quietLine = quietInk.withAlphaComponent(0.09)
}
#endif
