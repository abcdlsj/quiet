import SwiftUI
import UIKit

/// Presentation density for `QuietMarkdownPreviewView`.
enum QuietPreviewStyle {
    /// Full-width Thread timeline row — matches `EditorCanvas` typography 1:1.
    case list
    /// Compact 2-column masonry card in Grid view.
    case card
}

/// Native SwiftUI rich Markdown block & inline renderer for View-layer previews
/// (Thread list, Thread card grid, Page cards). Consumes `preview_markdown` from
/// `quiet-core` with zero WebView overhead and zero disk I/O during scrolling.
struct QuietMarkdownPreviewView: View {
    @Environment(QuietStore.self) private var store

    let markdown: String
    var style: QuietPreviewStyle = .list
    var hideLeadingHeading: Bool = false
    var isTruncated: Bool = false

    @State private var isOverflowing = false

    private var baseFontSize: CGFloat {
        let configured = CGFloat(store.settings.contentSize)
        switch style {
        case .list:
            return configured
        case .card:
            return max(12.5, min(14.5, configured * 0.86))
        }
    }

    private var effectiveLeading: Double {
        switch style {
        case .list:
            return store.settings.contentLeading
        case .card:
            return max(1.42, store.settings.contentLeading - 0.16)
        }
    }

    private var blockSpacing: CGFloat {
        switch style {
        case .list:
            return max(7, baseFontSize * 0.56)
        case .card:
            return 5
        }
    }

    private var maxBlocks: Int {
        switch style {
        case .list: return 8
        case .card: return 4
        }
    }

    private var inlineCodeBg: Color {
        style == .card ? QuietPalette.inlineCodeCardBg : QuietPalette.inlineCodeBg
    }

    var body: some View {
        let parsed = QuietMarkdownPreviewParser.parse(
            markdown,
            hideLeadingHeading: hideLeadingHeading,
            maxBlocks: maxBlocks
        )

        if !parsed.blocks.isEmpty {
            let content = VStack(alignment: .leading, spacing: blockSpacing) {
                ForEach(Array(parsed.blocks.enumerated()), id: \.offset) { index, block in
                    blockView(block, isFirst: index == 0)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            let cap: CGFloat? = {
                switch style {
                case .list:
                    return (isTruncated || parsed.wasTrimmed) ? 280 : nil
                case .card:
                    return 164
                }
            }()

            if let cap {
                let showFade = isOverflowing || (style == .list && (isTruncated || parsed.wasTrimmed))
                QuietCappedTopLayout(maxHeight: cap) {
                    content
                        .onGeometryChange(for: Bool.self) { proxy in
                            proxy.size.height > cap + 1
                        } action: { overflowing in
                            if isOverflowing != overflowing {
                                isOverflowing = overflowing
                            }
                        }
                }
                .clipped()
                .mask {
                    if showFade {
                        VStack(spacing: 0) {
                            Color.black
                            LinearGradient(
                                colors: [.black, .black.opacity(0.0)],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                            .frame(height: style == .card ? 30 : 32)
                        }
                    } else {
                        Color.black
                    }
                }
            } else {
                content
            }
        }
    }

    @ViewBuilder
    private func blockView(_ block: QuietPreviewBlock, isFirst: Bool) -> some View {
        let font = store.settings.contentFont
        let spacing = font.lineSpacing(forSize: baseFontSize, leading: effectiveLeading)

        switch block {
        case let .heading(level, text):
            let scale: CGFloat = {
                switch level {
                case 1: return style == .list ? 1.24 : 1.12
                case 2: return style == .list ? 1.13 : 1.06
                case 3: return style == .list ? 1.04 : 1.02
                default: return 1.0
                }
            }()
            let hSize = baseFontSize * scale
            let hLeading = level <= 2 ? 1.36 : 1.45
            let hSpacing = font.lineSpacing(forSize: hSize, leading: hLeading)
            let attributed = QuietInlineMarkdown.render(
                text,
                contentFont: font,
                baseSize: hSize,
                baseWeight: .semibold,
                baseColor: level >= 6 ? QuietPalette.inkSecondary : QuietPalette.inkPrimary,
                codeBg: inlineCodeBg
            )
            Text(attributed)
                .lineSpacing(hSpacing)
                .lineLimit(style == .card ? 2 : 3)
                .multilineTextAlignment(.leading)
                .padding(.top, isFirst ? 0 : (style == .list ? 4 : 2))

        case let .paragraph(text):
            let attributed = QuietInlineMarkdown.render(
                text,
                contentFont: font,
                baseSize: baseFontSize,
                baseWeight: .regular,
                baseColor: QuietPalette.inkPrimary,
                codeBg: inlineCodeBg
            )
            Text(attributed)
                .lineSpacing(spacing)
                .lineLimit(style == .card ? 4 : 8)
                .multilineTextAlignment(.leading)

        case let .bulletList(items):
            VStack(alignment: .leading, spacing: style == .list ? 3 : 2) {
                ForEach(Array(items.prefix(style == .card ? 4 : 8).enumerated()), id: \.offset) { _, item in
                    let marker: String = {
                        switch item.depth {
                        case 0: return "•"
                        case 1: return "◦"
                        default: return "▪"
                        }
                    }()
                    HStack(alignment: .firstTextBaseline, spacing: 7) {
                        Text(marker)
                            .font(.system(size: baseFontSize * 0.92, weight: .medium))
                            .foregroundStyle(QuietPalette.inkSecondary)
                            .frame(width: 10, alignment: .center)
                        Text(
                            QuietInlineMarkdown.render(
                                item.text,
                                contentFont: font,
                                baseSize: baseFontSize,
                                baseWeight: .regular,
                                baseColor: QuietPalette.inkPrimary,
                                codeBg: inlineCodeBg
                            )
                        )
                        .lineSpacing(spacing)
                        .lineLimit(style == .card ? 2 : 4)
                        .multilineTextAlignment(.leading)
                    }
                    .padding(.leading, CGFloat(min(item.depth, 3)) * 14)
                }
            }

        case let .orderedList(items):
            VStack(alignment: .leading, spacing: style == .list ? 3 : 2) {
                ForEach(Array(items.prefix(style == .card ? 4 : 8).enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text("\(item.number).")
                            .font(.system(size: baseFontSize * 0.88, weight: .regular))
                            .monospacedDigit()
                            .foregroundStyle(QuietPalette.inkSecondary)
                            .frame(minWidth: 16, alignment: .trailing)
                        Text(
                            QuietInlineMarkdown.render(
                                item.text,
                                contentFont: font,
                                baseSize: baseFontSize,
                                baseWeight: .regular,
                                baseColor: QuietPalette.inkPrimary,
                                codeBg: inlineCodeBg
                            )
                        )
                        .lineSpacing(spacing)
                        .lineLimit(style == .card ? 2 : 4)
                        .multilineTextAlignment(.leading)
                    }
                    .padding(.leading, CGFloat(min(item.depth, 3)) * 14)
                }
            }

        case let .taskList(items):
            let boxSize: CGFloat = style == .list ? 15 : 12.5
            let latinH = font.uiFont(size: baseFontSize).lineHeight
            let cjkH = (UIFont(name: "PingFangSC-Regular", size: baseFontSize) ?? UIFont.systemFont(ofSize: baseFontSize)).lineHeight
            let firstLineCenterOffset = max(2.5, (max(latinH, cjkH) - boxSize) / 2.0 + 0.5)
            VStack(alignment: .leading, spacing: style == .list ? 4 : 2.5) {
                ForEach(Array(items.prefix(style == .card ? 4 : 8).enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .top, spacing: 8) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 3, style: .continuous)
                                .fill(item.checked ? QuietPalette.inkPrimary : Color.clear)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 3, style: .continuous)
                                        .stroke(
                                            item.checked ? QuietPalette.inkPrimary : QuietPalette.inkMuted,
                                            lineWidth: 1.4
                                        )
                                )
                            if item.checked {
                                Image(systemName: "checkmark")
                                    .font(.system(size: boxSize * 0.62, weight: .bold))
                                    .foregroundStyle(QuietPalette.bgCanvas)
                            }
                        }
                        .frame(width: boxSize, height: boxSize)
                        .padding(.top, firstLineCenterOffset)

                        Text(
                            QuietInlineMarkdown.render(
                                item.text,
                                contentFont: font,
                                baseSize: baseFontSize,
                                baseWeight: .regular,
                                baseColor: item.checked ? QuietPalette.inkMuted : QuietPalette.inkPrimary,
                                codeBg: inlineCodeBg,
                                strikethrough: item.checked
                            )
                        )
                        .lineSpacing(spacing)
                        .lineLimit(style == .card ? 2 : 4)
                        .multilineTextAlignment(.leading)
                    }
                    .padding(.leading, CGFloat(min(item.depth, 3)) * 14)
                }
            }

        case let .blockquote(lines):
            let joined = lines.joined(separator: "\n")
            HStack(alignment: .top, spacing: 11) {
                RoundedRectangle(cornerRadius: 1.5, style: .continuous)
                    .fill(QuietPalette.quoteBar)
                    .frame(width: 3)
                Text(
                    QuietInlineMarkdown.render(
                        joined,
                        contentFont: font,
                        baseSize: baseFontSize,
                        baseWeight: .regular,
                        baseColor: QuietPalette.inkPrimary,
                        codeBg: inlineCodeBg
                    )
                )
                .lineSpacing(spacing)
                .lineLimit(style == .card ? 3 : 6)
                .multilineTextAlignment(.leading)
            }
            .fixedSize(horizontal: false, vertical: true)

        case let .callout(kind, title, lines):
            let bodyText = lines.joined(separator: "\n")
            HStack(alignment: .top, spacing: 0) {
                Rectangle()
                    .fill(kind.bar)
                    .frame(width: 3)
                VStack(alignment: .leading, spacing: style == .list ? 4 : 2) {
                    HStack(spacing: 5) {
                        Image(systemName: kind.systemImage)
                            .font(.system(size: style == .list ? 12.5 : 11, weight: .semibold))
                        Text(title?.isEmpty == false ? title! : kind.label)
                            .font(.system(size: style == .list ? 13 : 11.5, weight: .semibold))
                            .lineLimit(1)
                    }
                    .foregroundStyle(kind.ink)

                    if !bodyText.isEmpty {
                        Text(
                            QuietInlineMarkdown.render(
                                bodyText,
                                contentFont: font,
                                baseSize: style == .list ? baseFontSize * 0.96 : baseFontSize,
                                baseWeight: .regular,
                                baseColor: QuietPalette.inkPrimary,
                                codeBg: inlineCodeBg
                            )
                        )
                        .lineSpacing(font.lineSpacing(forSize: baseFontSize * 0.96, leading: effectiveLeading))
                        .lineLimit(style == .card ? 2 : 5)
                        .multilineTextAlignment(.leading)
                    }
                }
                .padding(.vertical, style == .list ? 8 : 6)
                .padding(.horizontal, style == .list ? 11 : 8)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .fixedSize(horizontal: false, vertical: true)
            .background(kind.background)
            .clipShape(
                UnevenRoundedRectangle(
                    topLeadingRadius: 0,
                    bottomLeadingRadius: 0,
                    bottomTrailingRadius: 6,
                    topTrailingRadius: 6,
                    style: .continuous
                )
            )

        case let .codeBlock(language, code):
            let trimmedCode = code.trimmingCharacters(in: .newlines)
            let codeLines = trimmedCode.components(separatedBy: "\n")
            let maxLines = style == .card ? 3 : 6
            let displayCode = codeLines.prefix(maxLines).joined(separator: "\n")
                + (codeLines.count > maxLines ? "\n…" : "")
            let codeSize: CGFloat = style == .card ? 11 : max(12, baseFontSize * 0.82)

            VStack(alignment: .leading, spacing: 4) {
                if let lang = language, !lang.isEmpty, style == .list {
                    Text(lang.lowercased())
                        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(QuietPalette.inkMuted)
                }
                Text(
                    QuietInlineMarkdown.codeBlockAttributed(
                        displayCode,
                        contentFont: font,
                        asciiSize: codeSize,
                        cjkSize: style == .card ? 11.5 : max(13, baseFontSize * 0.90)
                    )
                )
                .lineSpacing(3)
                .lineLimit(maxLines + 1)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, style == .list ? 12 : 8)
            .padding(.vertical, style == .list ? 9 : 6)
            .background(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(style == .card ? QuietPalette.bgCanvasWarm : QuietPalette.bgSurface)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .stroke(QuietPalette.hairline, lineWidth: 0.6)
            )

        case .horizontalRule:
            Rectangle()
                .fill(QuietPalette.hairline)
                .frame(height: 1)
                .padding(.vertical, style == .list ? 4 : 2)

        case let .table(headers, rows):
            let colCount = max(headers.count, rows.first?.count ?? 0)
            let visibleCols = min(colCount, style == .card ? 3 : 4)
            let visibleRows = Array(rows.prefix(style == .card ? 2 : 3))
            let cellSize: CGFloat = style == .card ? 11 : max(12.5, baseFontSize * 0.84)

            VStack(alignment: .leading, spacing: 0) {
                if !headers.isEmpty {
                    HStack(spacing: 8) {
                        ForEach(0..<visibleCols, id: \.self) { col in
                            let cell = col < headers.count ? headers[col] : ""
                            Text(
                                QuietInlineMarkdown.render(
                                    cell,
                                    contentFont: font,
                                    baseSize: cellSize,
                                    baseWeight: .semibold,
                                    baseColor: QuietPalette.inkPrimary,
                                    codeBg: inlineCodeBg
                                )
                            )
                            .lineLimit(1)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 5)
                    .background(style == .card ? QuietPalette.bgHover.opacity(0.6) : QuietPalette.bgSurface)

                    Rectangle().fill(QuietPalette.hairline).frame(height: 0.6)
                }

                ForEach(Array(visibleRows.enumerated()), id: \.offset) { rowIdx, row in
                    HStack(spacing: 8) {
                        ForEach(0..<visibleCols, id: \.self) { col in
                            let cell = col < row.count ? row[col] : ""
                            Text(
                                QuietInlineMarkdown.render(
                                    cell,
                                    contentFont: font,
                                    baseSize: cellSize,
                                    baseWeight: .regular,
                                    baseColor: QuietPalette.inkSecondary,
                                    codeBg: inlineCodeBg
                                )
                            )
                            .lineLimit(1)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4.5)

                    if rowIdx + 1 < visibleRows.count {
                        Rectangle().fill(QuietPalette.hairline.opacity(0.7)).frame(height: 0.5)
                    }
                }
            }
            .overlay(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .stroke(QuietPalette.hairline, lineWidth: 0.6)
            )
            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))

        case let .toggle(summary):
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Image(systemName: "chevron.right")
                    .font(.system(size: max(10, baseFontSize * 0.68), weight: .semibold))
                    .foregroundStyle(QuietPalette.inkMuted)
                Text(
                    QuietInlineMarkdown.render(
                        summary,
                        contentFont: font,
                        baseSize: baseFontSize,
                        baseWeight: .medium,
                        baseColor: QuietPalette.inkPrimary,
                        codeBg: inlineCodeBg
                    )
                )
                .lineSpacing(spacing)
                .lineLimit(2)
            }
        }
    }
}

// MARK: - Block AST & Parser

struct QuietPreviewListItem: Hashable {
    let depth: Int
    let text: String
}

struct QuietPreviewOrderedItem: Hashable {
    let depth: Int
    let number: Int
    let text: String
}

struct QuietPreviewTaskItem: Hashable {
    let depth: Int
    let checked: Bool
    let text: String
}

enum QuietPreviewBlock: Hashable {
    case heading(level: Int, text: String)
    case paragraph(text: String)
    case bulletList(items: [QuietPreviewListItem])
    case orderedList(items: [QuietPreviewOrderedItem])
    case taskList(items: [QuietPreviewTaskItem])
    case blockquote(lines: [String])
    case callout(kind: QuietCalloutKind, title: String?, lines: [String])
    case codeBlock(language: String?, code: String)
    case horizontalRule
    case table(headers: [String], rows: [[String]])
    case toggle(summary: String)
}

struct QuietParsedPreview {
    let blocks: [QuietPreviewBlock]
    let wasTrimmed: Bool
}

enum QuietMarkdownPreviewParser {
    static func parse(
        _ markdown: String,
        hideLeadingHeading: Bool,
        maxBlocks: Int
    ) -> QuietParsedPreview {
        let normalized = markdown
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        let lines = normalized.components(separatedBy: "\n")

        var blocks: [QuietPreviewBlock] = []
        var wasTrimmed = false
        var idx = 0
        var skippedLeadingH1 = false

        while idx < lines.count {
            let rawLine = lines[idx]
            let trimmed = rawLine.trimmingCharacters(in: .whitespaces)

            if trimmed.isEmpty {
                idx += 1
                continue
            }

            if blocks.count >= maxBlocks {
                wasTrimmed = true
                break
            }

            // Skip standalone image lines if any came from fallback excerpt/markdown.
            if isStandaloneImageLine(trimmed) {
                idx += 1
                continue
            }

            // Fenced code block (``` or ~~~)
            if let fence = parseFenceOpen(trimmed) {
                idx += 1
                var codeLines: [String] = []
                while idx < lines.count {
                    let candidate = lines[idx].trimmingCharacters(in: .whitespaces)
                    if isFenceClose(candidate, marker: fence.marker, minCount: fence.count) {
                        idx += 1
                        break
                    }
                    codeLines.append(lines[idx])
                    idx += 1
                }
                if fence.language?.lowercased() != "view" {
                    let code = codeLines.joined(separator: "\n")
                    if !code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        blocks.append(.codeBlock(language: fence.language, code: code))
                    }
                }
                continue
            }

            // ATX Heading (# ... ######)
            if let heading = parseHeading(trimmed) {
                idx += 1
                if hideLeadingHeading && !skippedLeadingH1 && blocks.isEmpty && heading.level == 1 {
                    skippedLeadingH1 = true
                    continue
                }
                blocks.append(.heading(level: heading.level, text: heading.text))
                continue
            }

            // Horizontal rule (---, ***, ___)
            if isHorizontalRule(trimmed) {
                idx += 1
                blocks.append(.horizontalRule)
                continue
            }

            // HTML <details><summary>...</summary>
            if trimmed.lowercased().hasPrefix("<details") {
                var summary: String? = nil
                var scan = idx
                while scan < lines.count {
                    let line = lines[scan]
                    if let extracted = extractSummary(from: line) {
                        summary = extracted
                    }
                    if line.lowercased().contains("</details>") {
                        scan += 1
                        break
                    }
                    scan += 1
                }
                idx = max(idx + 1, scan)
                if let summary, !summary.isEmpty {
                    blocks.append(.toggle(summary: summary))
                }
                continue
            }

            // Blockquote / GitHub Callout (> [!NOTE])
            if trimmed.hasPrefix(">") {
                var quoteLines: [String] = []
                while idx < lines.count {
                    let t = lines[idx].trimmingCharacters(in: .whitespaces)
                    guard t.hasPrefix(">") else { break }
                    var inner = String(t.dropFirst())
                    if inner.hasPrefix(" ") { inner.removeFirst() }
                    quoteLines.append(inner)
                    idx += 1
                }
                if let first = quoteLines.first, let callout = parseCalloutHeader(first) {
                    let body = Array(quoteLines.dropFirst()).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
                    blocks.append(.callout(kind: callout.kind, title: callout.title, lines: body))
                } else {
                    let cleaned = quoteLines.filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
                    if !cleaned.isEmpty {
                        blocks.append(.blockquote(lines: cleaned))
                    }
                }
                continue
            }

            // Markdown pipe table (header row + separator row)
            if trimmed.contains("|"), idx + 1 < lines.count, isTableSeparator(lines[idx + 1]) {
                let headers = parseTableRow(trimmed)
                idx += 2
                var rows: [[String]] = []
                while idx < lines.count {
                    let rowLine = lines[idx].trimmingCharacters(in: .whitespaces)
                    if rowLine.isEmpty || !rowLine.contains("|") { break }
                    rows.append(parseTableRow(rowLine))
                    idx += 1
                }
                if !headers.isEmpty {
                    blocks.append(.table(headers: headers, rows: rows))
                    continue
                }
            }

            // Task list (- [ ] / - [x])
            if parseTaskItem(rawLine) != nil {
                var items: [QuietPreviewTaskItem] = []
                while idx < lines.count, let item = parseTaskItem(lines[idx]) {
                    items.append(item)
                    idx += 1
                }
                blocks.append(.taskList(items: items))
                continue
            }

            // Bullet list (- / * / +)
            if parseBulletItem(rawLine) != nil {
                var items: [QuietPreviewListItem] = []
                while idx < lines.count, let item = parseBulletItem(lines[idx]) {
                    items.append(item)
                    idx += 1
                }
                blocks.append(.bulletList(items: items))
                continue
            }

            // Ordered list (1. )
            if parseOrderedItem(rawLine) != nil {
                var items: [QuietPreviewOrderedItem] = []
                while idx < lines.count, let item = parseOrderedItem(lines[idx]) {
                    items.append(item)
                    idx += 1
                }
                blocks.append(.orderedList(items: items))
                continue
            }

            // Paragraph (collect consecutive non-block lines)
            var paraLines: [String] = []
            while idx < lines.count {
                let l = lines[idx]
                let t = l.trimmingCharacters(in: .whitespaces)
                if t.isEmpty
                    || parseFenceOpen(t) != nil
                    || parseHeading(t) != nil
                    || isHorizontalRule(t)
                    || t.hasPrefix(">")
                    || t.lowercased().hasPrefix("<details")
                    || parseTaskItem(l) != nil
                    || parseBulletItem(l) != nil
                    || parseOrderedItem(l) != nil
                    || isStandaloneImageLine(t)
                    || (t.contains("|") && idx + 1 < lines.count && isTableSeparator(lines[idx + 1]))
                {
                    break
                }
                paraLines.append(t)
                idx += 1
            }
            if !paraLines.isEmpty {
                blocks.append(.paragraph(text: paraLines.joined(separator: "\n")))
            } else {
                idx += 1
            }
        }

        return QuietParsedPreview(blocks: blocks, wasTrimmed: wasTrimmed)
    }

    private static func leadingIndentDepth(_ line: String) -> Int {
        var spaces = 0
        for ch in line {
            if ch == " " { spaces += 1 }
            else if ch == "\t" { spaces += 2 }
            else { break }
        }
        return spaces / 2
    }

    private static func parseFenceOpen(_ trimmed: String) -> (marker: Character, count: Int, language: String?)? {
        guard let first = trimmed.first, first == "`" || first == "~" else { return nil }
        let count = trimmed.prefix(while: { $0 == first }).count
        guard count >= 3 else { return nil }
        let rest = trimmed.dropFirst(count).trimmingCharacters(in: .whitespaces)
        // Inline backtick code spans on a single line like ```code``` should not open a fence
        if first == "`" && rest.contains("`") { return nil }
        let lang = rest.split(whereSeparator: { $0.isWhitespace }).first.map(String.init)
        return (first, count, lang)
    }

    private static func isFenceClose(_ trimmed: String, marker: Character, minCount: Int) -> Bool {
        let count = trimmed.prefix(while: { $0 == marker }).count
        return count >= minCount && trimmed.dropFirst(count).trimmingCharacters(in: .whitespaces).isEmpty
    }

    private static func parseHeading(_ trimmed: String) -> (level: Int, text: String)? {
        let hashes = trimmed.prefix(while: { $0 == "#" }).count
        guard hashes >= 1 && hashes <= 6 else { return nil }
        let after = trimmed.dropFirst(hashes)
        guard after.first == " " || after.first == "\t" else { return nil }
        let text = after.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty else { return nil }
        return (hashes, text)
    }

    private static func isHorizontalRule(_ trimmed: String) -> Bool {
        let stripped = trimmed.replacingOccurrences(of: " ", with: "")
        guard stripped.count >= 3, let ch = stripped.first, ch == "-" || ch == "*" || ch == "_" else {
            return false
        }
        return stripped.allSatisfy { $0 == ch }
    }

    private static func isStandaloneImageLine(_ trimmed: String) -> Bool {
        guard trimmed.hasPrefix("![") else { return false }
        guard let closeBracket = trimmed.range(of: "](") else { return false }
        guard let closeParen = trimmed[closeBracket.upperBound...].firstIndex(of: ")") else { return false }
        let tail = trimmed[trimmed.index(after: closeParen)...].trimmingCharacters(in: .whitespaces)
        if tail.isEmpty { return true }
        return tail.hasPrefix("{") && tail.hasSuffix("}")
    }

    private static func parseCalloutHeader(_ line: String) -> (kind: QuietCalloutKind, title: String?)? {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        guard trimmed.hasPrefix("[!"), let close = trimmed.firstIndex(of: "]") else { return nil }
        let marker = String(trimmed[trimmed.index(trimmed.startIndex, offsetBy: 2)..<close])
        guard let kind = QuietCalloutKind(marker: marker) else { return nil }
        let tail = trimmed[trimmed.index(after: close)...].trimmingCharacters(in: .whitespaces)
        return (kind, tail.isEmpty ? nil : tail)
    }

    private static func parseTaskItem(_ line: String) -> QuietPreviewTaskItem? {
        let depth = leadingIndentDepth(line)
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        guard trimmed.count >= 5 else { return nil }
        let first = trimmed.first
        guard first == "-" || first == "*" || first == "+" else { return nil }
        let afterMarker = trimmed.dropFirst()
        guard afterMarker.first == " " else { return nil }
        let rest = afterMarker.dropFirst()
        if rest.hasPrefix("[ ] ") || rest == "[ ]" {
            return QuietPreviewTaskItem(depth: depth, checked: false, text: String(rest.dropFirst(min(rest.count, 4))).trimmingCharacters(in: .whitespaces))
        }
        if rest.hasPrefix("[x] ") || rest.hasPrefix("[X] ") || rest == "[x]" || rest == "[X]" {
            return QuietPreviewTaskItem(depth: depth, checked: true, text: String(rest.dropFirst(min(rest.count, 4))).trimmingCharacters(in: .whitespaces))
        }
        return nil
    }

    private static func parseBulletItem(_ line: String) -> QuietPreviewListItem? {
        if parseTaskItem(line) != nil { return nil }
        let depth = leadingIndentDepth(line)
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        guard let first = trimmed.first, first == "-" || first == "*" || first == "+" else { return nil }
        let after = trimmed.dropFirst()
        guard after.first == " " || after.first == "\t" else { return nil }
        let text = after.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty else { return nil }
        return QuietPreviewListItem(depth: depth, text: text)
    }

    private static func parseOrderedItem(_ line: String) -> QuietPreviewOrderedItem? {
        let depth = leadingIndentDepth(line)
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        let digits = trimmed.prefix(while: { $0.isNumber })
        guard !digits.isEmpty, let num = Int(digits) else { return nil }
        let afterDigits = trimmed.dropFirst(digits.count)
        guard afterDigits.first == "." || afterDigits.first == ")" else { return nil }
        let afterDot = afterDigits.dropFirst()
        guard afterDot.first == " " || afterDot.first == "\t" else { return nil }
        let text = afterDot.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty else { return nil }
        return QuietPreviewOrderedItem(depth: depth, number: num, text: text)
    }

    private static func isTableSeparator(_ line: String) -> Bool {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        guard trimmed.contains("|"), trimmed.contains("-") else { return false }
        let cells = parseTableRow(trimmed)
        guard !cells.isEmpty else { return false }
        return cells.allSatisfy { cell in
            let c = cell.trimmingCharacters(in: .whitespaces)
            guard !c.isEmpty else { return false }
            return c.allSatisfy { $0 == "-" || $0 == ":" } && c.contains("-")
        }
    }

    private static func parseTableRow(_ line: String) -> [String] {
        var trimmed = line.trimmingCharacters(in: .whitespaces)
        if trimmed.hasPrefix("|") { trimmed.removeFirst() }
        if trimmed.hasSuffix("|") { trimmed.removeLast() }
        return trimmed.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
    }

    private static func extractSummary(from line: String) -> String? {
        let lower = line.lowercased()
        guard let start = lower.range(of: "<summary>"),
              let end = lower.range(of: "</summary>", range: start.upperBound..<lower.endIndex)
        else { return nil }
        let offsetStart = line.distance(from: line.startIndex, to: start.upperBound)
        let offsetEnd = line.distance(from: line.startIndex, to: end.lowerBound)
        let sIdx = line.index(line.startIndex, offsetBy: offsetStart)
        let eIdx = line.index(line.startIndex, offsetBy: offsetEnd)
        return String(line[sIdx..<eIdx]).trimmingCharacters(in: .whitespaces)
    }
}

// MARK: - Inline Markdown Renderer (CJK-Preserving Inline Code)

enum QuietInlineMarkdown {
    private struct StyleState {
        var bold: Bool = false
        var italic: Bool = false
        var strike: Bool = false
        var underlineColor: Color? = nil
        var highlight: QuietHighlightColor? = nil
    }

    static func render(
        _ source: String,
        contentFont: QuietContentFont,
        baseSize: CGFloat,
        baseWeight: UIFont.Weight,
        baseColor: Color,
        codeBg: Color,
        strikethrough: Bool = false
    ) -> AttributedString {
        var output = AttributedString()
        let initial = StyleState(bold: baseWeight >= .semibold, strike: strikethrough)
        let cleaned = source
            .replacingOccurrences(of: "<br/>", with: "\n")
            .replacingOccurrences(of: "<br />", with: "\n")
            .replacingOccurrences(of: "<br>", with: "\n")
        appendInline(
            cleaned[...],
            state: initial,
            contentFont: contentFont,
            baseSize: baseSize,
            baseWeight: baseWeight,
            baseColor: baseColor,
            codeBg: codeBg,
            into: &output
        )
        return output
    }

    /// Renders fenced code block text while preserving readable CJK glyph size alongside monospace ASCII.
    static func codeBlockAttributed(
        _ code: String,
        contentFont: QuietContentFont,
        asciiSize: CGFloat,
        cjkSize: CGFloat
    ) -> AttributedString {
        var output = AttributedString()
        let monoFont = UIFont.monospacedSystemFont(ofSize: asciiSize, weight: .regular)
        let cjkFont = contentFont.cjkInlineCodeUIFont(size: cjkSize, weight: .regular)
        appendScriptSplitText(
            code,
            asciiFont: monoFont,
            cjkFont: cjkFont,
            foreground: QuietPalette.inkPrimary,
            background: nil,
            strike: false,
            underlineColor: nil,
            into: &output
        )
        return output
    }

    private static func appendInline(
        _ slice: Substring,
        state: StyleState,
        contentFont: QuietContentFont,
        baseSize: CGFloat,
        baseWeight: UIFont.Weight,
        baseColor: Color,
        codeBg: Color,
        into output: inout AttributedString
    ) {
        var idx = slice.startIndex
        var buffer = ""

        func flushBuffer() {
            guard !buffer.isEmpty else { return }
            let weight: UIFont.Weight = state.bold ? .semibold : baseWeight
            let uiFont = contentFont.uiFont(size: baseSize, weight: weight, italic: state.italic)
            var run = AttributedString(buffer)
            run.font = Font(uiFont)
            if let hl = state.highlight {
                run.backgroundColor = hl.background
                run.foregroundColor = hl.foreground
            } else {
                run.foregroundColor = baseColor
            }
            if state.strike {
                run.strikethroughStyle = .single
            }
            if let underlineColor = state.underlineColor {
                run.underlineStyle = Text.LineStyle(pattern: .solid, color: underlineColor)
            }
            output.append(run)
            buffer.removeAll(keepingCapacity: true)
        }

        while idx < slice.endIndex {
            let ch = slice[idx]
            let rem = slice[idx...]

            // Escaped character
            if ch == "\\" {
                let next = slice.index(after: idx)
                if next < slice.endIndex, "\\`*_{}[]()#+-.!~=<>$@".contains(slice[next]) {
                    buffer.append(slice[next])
                    idx = slice.index(after: next)
                    continue
                }
            }

            // Inline code (`...` or ``...``)
            if ch == "`" {
                let ticks = rem.prefix(while: { $0 == "`" }).count
                let delimiter = String(repeating: "`", count: ticks)
                let bodyStart = slice.index(idx, offsetBy: ticks)
                if let closeRange = slice[bodyStart...].range(of: delimiter) {
                    flushBuffer()
                    let rawCode = String(slice[bodyStart..<closeRange.lowerBound])
                    let displayCode = rawCode.trimmingCharacters(in: .whitespaces)
                    if !displayCode.isEmpty {
                        appendInlineCode(
                            displayCode,
                            state: state,
                            contentFont: contentFont,
                            baseSize: baseSize,
                            baseColor: baseColor,
                            codeBg: codeBg,
                            into: &output
                        )
                    }
                    idx = closeRange.upperBound
                    continue
                }
            }

            // HTML <mark ...>...</mark>
            if ch == "<", rem.lowercased().hasPrefix("<mark") {
                if let openEnd = rem.firstIndex(of: ">"),
                   let closeRange = rem[openEnd...].range(of: "</mark>", options: .caseInsensitive)
                {
                    flushBuffer()
                    let openTag = String(rem[rem.startIndex..<openEnd])
                    let colorName = extractMarkColor(openTag)
                    var nextState = state
                    nextState.highlight = QuietHighlightColor(name: colorName)
                    let innerStart = slice.index(after: openEnd)
                    appendInline(
                        slice[innerStart..<closeRange.lowerBound],
                        state: nextState,
                        contentFont: contentFont,
                        baseSize: baseSize,
                        baseWeight: baseWeight,
                        baseColor: baseColor,
                        codeBg: codeBg,
                        into: &output
                    )
                    idx = closeRange.upperBound
                    continue
                }
            }

            // ==highlight==
            if rem.hasPrefix("==") {
                let bodyStart = slice.index(idx, offsetBy: 2)
                if let closeRange = slice[bodyStart...].range(of: "=="), closeRange.lowerBound > bodyStart {
                    flushBuffer()
                    var nextState = state
                    nextState.highlight = .yellow
                    appendInline(
                        slice[bodyStart..<closeRange.lowerBound],
                        state: nextState,
                        contentFont: contentFont,
                        baseSize: baseSize,
                        baseWeight: baseWeight,
                        baseColor: baseColor,
                        codeBg: codeBg,
                        into: &output
                    )
                    idx = closeRange.upperBound
                    continue
                }
            }

            // ~~strikethrough~~
            if rem.hasPrefix("~~") {
                let bodyStart = slice.index(idx, offsetBy: 2)
                if let closeRange = slice[bodyStart...].range(of: "~~"), closeRange.lowerBound > bodyStart {
                    flushBuffer()
                    var nextState = state
                    nextState.strike = true
                    appendInline(
                        slice[bodyStart..<closeRange.lowerBound],
                        state: nextState,
                        contentFont: contentFont,
                        baseSize: baseSize,
                        baseWeight: baseWeight,
                        baseColor: baseColor,
                        codeBg: codeBg,
                        into: &output
                    )
                    idx = closeRange.upperBound
                    continue
                }
            }

            // ***bold italic***
            if rem.hasPrefix("***") {
                let bodyStart = slice.index(idx, offsetBy: 3)
                if let closeRange = slice[bodyStart...].range(of: "***"), closeRange.lowerBound > bodyStart {
                    flushBuffer()
                    var nextState = state
                    nextState.bold = true
                    nextState.italic = true
                    appendInline(
                        slice[bodyStart..<closeRange.lowerBound],
                        state: nextState,
                        contentFont: contentFont,
                        baseSize: baseSize,
                        baseWeight: baseWeight,
                        baseColor: baseColor,
                        codeBg: codeBg,
                        into: &output
                    )
                    idx = closeRange.upperBound
                    continue
                }
            }

            // **bold** or __bold__
            if rem.hasPrefix("**") || rem.hasPrefix("__") {
                let marker = String(rem.prefix(2))
                let bodyStart = slice.index(idx, offsetBy: 2)
                if let closeRange = slice[bodyStart...].range(of: marker), closeRange.lowerBound > bodyStart {
                    flushBuffer()
                    var nextState = state
                    nextState.bold = true
                    appendInline(
                        slice[bodyStart..<closeRange.lowerBound],
                        state: nextState,
                        contentFont: contentFont,
                        baseSize: baseSize,
                        baseWeight: baseWeight,
                        baseColor: baseColor,
                        codeBg: codeBg,
                        into: &output
                    )
                    idx = closeRange.upperBound
                    continue
                }
            }

            // *italic* or _italic_ (avoid mid-identifier underscores like foo_bar_baz)
            if ch == "*" || (ch == "_" && isWordBoundaryBefore(idx, in: slice)) {
                let bodyStart = slice.index(after: idx)
                if bodyStart < slice.endIndex, !slice[bodyStart].isWhitespace,
                   let closeIdx = findClosingSingleDelimiter(ch, from: bodyStart, in: slice)
                {
                    flushBuffer()
                    var nextState = state
                    nextState.italic = true
                    appendInline(
                        slice[bodyStart..<closeIdx],
                        state: nextState,
                        contentFont: contentFont,
                        baseSize: baseSize,
                        baseWeight: baseWeight,
                        baseColor: baseColor,
                        codeBg: codeBg,
                        into: &output
                    )
                    idx = slice.index(after: closeIdx)
                    continue
                }
            }

            // Wiki link [[target|alias]] or [[target]]
            if rem.hasPrefix("[[") {
                let bodyStart = slice.index(idx, offsetBy: 2)
                if let closeRange = slice[bodyStart...].range(of: "]]"), closeRange.lowerBound > bodyStart {
                    flushBuffer()
                    let inner = String(slice[bodyStart..<closeRange.lowerBound])
                    let label = inner.split(separator: "|", maxSplits: 1).last.map(String.init) ?? inner
                    var nextState = state
                    nextState.underlineColor = QuietPalette.inkMuted
                    appendInline(
                        label[...],
                        state: nextState,
                        contentFont: contentFont,
                        baseSize: baseSize,
                        baseWeight: baseWeight,
                        baseColor: baseColor,
                        codeBg: codeBg,
                        into: &output
                    )
                    idx = closeRange.upperBound
                    continue
                }
            }

            // Markdown link [label](url)
            if ch == "[" {
                if let parsed = parseMarkdownLink(from: idx, in: slice) {
                    flushBuffer()
                    var nextState = state
                    nextState.underlineColor = QuietPalette.inkMuted
                    appendInline(
                        parsed.label,
                        state: nextState,
                        contentFont: contentFont,
                        baseSize: baseSize,
                        baseWeight: baseWeight,
                        baseColor: baseColor,
                        codeBg: codeBg,
                        into: &output
                    )
                    idx = parsed.endIndex
                    continue
                }
            }

            // Quiet date mention @(YYYY-MM-DD[ HH:mm][ !])
            if rem.hasPrefix("@(") {
                let bodyStart = slice.index(idx, offsetBy: 2)
                if let closeIdx = slice[bodyStart...].firstIndex(of: ")") {
                    let raw = String(slice[bodyStart..<closeIdx]).trimmingCharacters(in: .whitespaces)
                    if looksLikeDateMention(raw) {
                        flushBuffer()
                        let isUrgent = raw.hasSuffix("!")
                        let label = isUrgent ? raw.dropLast().trimmingCharacters(in: .whitespaces) : raw
                        var run = AttributedString("\u{202F}\u{2060}\(label)\u{2060}\u{202F}")
                        run.font = Font(UIFont.monospacedDigitSystemFont(ofSize: baseSize * 0.86, weight: .medium))
                        run.foregroundColor = isUrgent ? QuietPalette.danger : QuietPalette.inkSecondary
                        run.backgroundColor = isUrgent ? QuietCalloutKind.caution.background : codeBg
                        output.append(run)
                        idx = slice.index(after: closeIdx)
                        continue
                    }
                }
            }

            // Inline math $expr$
            if ch == "$", !rem.hasPrefix("$$") {
                let bodyStart = slice.index(after: idx)
                if bodyStart < slice.endIndex, !slice[bodyStart].isWhitespace,
                   let closeIdx = slice[bodyStart...].firstIndex(of: "$"),
                   closeIdx > bodyStart,
                   !slice[slice.index(before: closeIdx)].isWhitespace
                {
                    flushBuffer()
                    var run = AttributedString(String(slice[bodyStart..<closeIdx]))
                    run.font = Font(contentFont.uiFont(size: baseSize, weight: .regular, italic: true))
                    run.foregroundColor = baseColor
                    output.append(run)
                    idx = slice.index(after: closeIdx)
                    continue
                }
            }

            buffer.append(ch)
            idx = slice.index(after: idx)
        }

        flushBuffer()
    }

    /// Per-script inline code rendering:
    /// ASCII/Latin glyphs use compact 0.88x monospace while CJK glyphs keep full 1.0x body size.
    private static func appendInlineCode(
        _ text: String,
        state: StyleState,
        contentFont: QuietContentFont,
        baseSize: CGFloat,
        baseColor: Color,
        codeBg: Color,
        into output: inout AttributedString
    ) {
        let weight: UIFont.Weight = state.bold ? .semibold : .regular
        let asciiFont = UIFont.monospacedSystemFont(ofSize: baseSize * 0.88, weight: weight)
        let cjkFont = contentFont.cjkInlineCodeUIFont(size: baseSize, weight: weight)
        let fg = state.highlight?.foreground ?? baseColor
        let bg = state.highlight?.background ?? codeBg

        var padLead = AttributedString("\u{202F}\u{2060}")
        padLead.font = Font(asciiFont)
        padLead.backgroundColor = bg
        output.append(padLead)

        appendScriptSplitText(
            text,
            asciiFont: asciiFont,
            cjkFont: cjkFont,
            foreground: fg,
            background: bg,
            strike: state.strike,
            underlineColor: state.underlineColor,
            into: &output
        )

        var padTrail = AttributedString("\u{2060}\u{202F}")
        padTrail.font = Font(asciiFont)
        padTrail.backgroundColor = bg
        output.append(padTrail)
    }

    private static func appendScriptSplitText(
        _ text: String,
        asciiFont: UIFont,
        cjkFont: UIFont,
        foreground: Color,
        background: Color?,
        strike: Bool,
        underlineColor: Color?,
        into output: inout AttributedString
    ) {
        var current = ""
        var currentIsNonASCII: Bool? = nil

        func flush() {
            guard !current.isEmpty, let isNonASCII = currentIsNonASCII else { return }
            var run = AttributedString(current)
            run.font = Font(isNonASCII ? cjkFont : asciiFont)
            run.foregroundColor = foreground
            if let background {
                run.backgroundColor = background
            }
            if strike {
                run.strikethroughStyle = .single
            }
            if let underlineColor {
                run.underlineStyle = Text.LineStyle(pattern: .solid, color: underlineColor)
            }
            output.append(run)
            current.removeAll(keepingCapacity: true)
        }

        for ch in text {
            let isNonASCII = !ch.isASCII
            if currentIsNonASCII == nil {
                currentIsNonASCII = isNonASCII
            } else if currentIsNonASCII != isNonASCII {
                flush()
                currentIsNonASCII = isNonASCII
            }
            current.append(ch)
        }
        flush()
    }

    private static func extractMarkColor(_ openTag: String) -> String? {
        guard let attrRange = openTag.range(of: "data-color=", options: .caseInsensitive) else {
            return nil
        }
        var rest = openTag[attrRange.upperBound...].trimmingCharacters(in: .whitespaces)
        if rest.hasPrefix("\"") || rest.hasPrefix("'") {
            let quote = rest.removeFirst()
            if let end = rest.firstIndex(of: quote) {
                return String(rest[..<end])
            }
        }
        return rest.split(whereSeparator: { $0.isWhitespace || $0 == ">" }).first.map(String.init)
    }

    private static func isWordBoundaryBefore(_ idx: Substring.Index, in slice: Substring) -> Bool {
        guard idx > slice.startIndex else { return true }
        let prev = slice[slice.index(before: idx)]
        return !(prev.isLetter || prev.isNumber)
    }

    private static func findClosingSingleDelimiter(
        _ delimiter: Character,
        from start: Substring.Index,
        in slice: Substring
    ) -> Substring.Index? {
        var cursor = start
        while cursor < slice.endIndex {
            if slice[cursor] == "\\" {
                let next = slice.index(after: cursor)
                cursor = next < slice.endIndex ? slice.index(after: next) : slice.endIndex
                continue
            }
            if slice[cursor] == delimiter {
                let prev = slice[slice.index(before: cursor)]
                let nextIdx = slice.index(after: cursor)
                let nextIsSame = nextIdx < slice.endIndex && slice[nextIdx] == delimiter
                let afterBoundary = delimiter == "*" || nextIdx >= slice.endIndex
                    || !(slice[nextIdx].isLetter || slice[nextIdx].isNumber)
                if !prev.isWhitespace && !nextIsSame && afterBoundary {
                    return cursor
                }
            }
            cursor = slice.index(after: cursor)
        }
        return nil
    }

    private static func parseMarkdownLink(
        from start: Substring.Index,
        in slice: Substring
    ) -> (label: Substring, endIndex: Substring.Index)? {
        let labelStart = slice.index(after: start)
        var cursor = labelStart
        var bracketDepth = 1
        while cursor < slice.endIndex && bracketDepth > 0 {
            let ch = slice[cursor]
            if ch == "\\" {
                let next = slice.index(after: cursor)
                cursor = next < slice.endIndex ? slice.index(after: next) : slice.endIndex
                continue
            }
            if ch == "[" { bracketDepth += 1 }
            else if ch == "]" { bracketDepth -= 1 }
            if bracketDepth > 0 {
                cursor = slice.index(after: cursor)
            }
        }
        guard bracketDepth == 0 else { return nil }
        let labelEnd = cursor
        let afterBracket = slice.index(after: labelEnd)
        guard afterBracket < slice.endIndex, slice[afterBracket] == "(" else { return nil }
        var urlCursor = slice.index(after: afterBracket)
        var parenDepth = 1
        while urlCursor < slice.endIndex && parenDepth > 0 {
            let ch = slice[urlCursor]
            if ch == "(" { parenDepth += 1 }
            else if ch == ")" { parenDepth -= 1 }
            if parenDepth > 0 {
                urlCursor = slice.index(after: urlCursor)
            }
        }
        guard parenDepth == 0 else { return nil }
        let label = slice[labelStart..<labelEnd]
        guard !label.isEmpty else { return nil }
        return (label, slice.index(after: urlCursor))
    }

    private static func looksLikeDateMention(_ raw: String) -> Bool {
        let chars = Array(raw)
        guard chars.count >= 10 else { return false }
        return chars[0].isNumber && chars[1].isNumber && chars[2].isNumber && chars[3].isNumber
            && chars[4] == "-"
            && chars[5].isNumber && chars[6].isNumber
            && chars[7] == "-"
            && chars[8].isNumber && chars[9].isNumber
    }
}

/// Measures its child at unconstrained natural height so nested `Text` blocks never
/// squeeze into truncated 1-line ellipses, while capping the outer box height cleanly.
private struct QuietCappedTopLayout: Layout {
    let maxHeight: CGFloat

    func sizeThatFits(
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout ()
    ) -> CGSize {
        guard let child = subviews.first else { return .zero }
        let natural = child.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil))
        let width = proposal.width ?? natural.width
        return CGSize(width: width, height: min(natural.height, maxHeight))
    }

    func placeSubviews(
        in bounds: CGRect,
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout ()
    ) {
        guard let child = subviews.first else { return }
        child.place(
            at: CGPoint(x: bounds.minX, y: bounds.minY),
            anchor: .topLeading,
            proposal: ProposedViewSize(width: bounds.width, height: nil)
        )
    }
}
