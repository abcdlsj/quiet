import SwiftUI
import UIKit

/// Quiet Design Tokens translated directly from `packages/design-tokens/tokens.css`
/// (`docs/DESIGN.md` §6.2 & §6.3) for native SwiftUI rendering.
enum QuietPalette {
    static func dynamic(light: UInt32, dark: UInt32, alphaLight: CGFloat = 1, alphaDark: CGFloat = 1) -> Color {
        Color(uiColor: UIColor { trait in
            let isDark = trait.userInterfaceStyle == .dark
            let hex = isDark ? dark : light
            let alpha = isDark ? alphaDark : alphaLight
            let r = CGFloat((hex >> 16) & 0xFF) / 255.0
            let g = CGFloat((hex >> 8) & 0xFF) / 255.0
            let b = CGFloat(hex & 0xFF) / 255.0
            return UIColor(red: r, green: g, blue: b, alpha: alpha)
        })
    }

    // Core surfaces
    static let bgCanvas = dynamic(light: 0xFFFFFF, dark: 0x191919)
    static let bgCanvasWarm = dynamic(light: 0xFBFBFA, dark: 0x191919)
    static let bgSurface = dynamic(light: 0xF7F7F5, dark: 0x202020)
    static let bgHover = dynamic(light: 0xEFEFED, dark: 0x262626)
    static let bgActive = dynamic(light: 0xE8E7E4, dark: 0x2F2F2F)
    static let bgElevated = dynamic(light: 0xFFFFFF, dark: 0x242424)

    // Ink hierarchy
    static let inkPrimary = dynamic(light: 0x37352F, dark: 0xD4D4D4)
    static let inkSecondary = dynamic(light: 0x787774, dark: 0x9B9A97)
    static let inkMuted = dynamic(light: 0x9B9A97, dark: 0x6E6E6E)
    static let hairline = dynamic(light: 0xE9E9E7, dark: 0x2C2C2C)

    // Primary button / FAB contrast
    static let fabBg = dynamic(light: 0x37352F, dark: 0xE8E7E4)
    static let fabInk = dynamic(light: 0xFFFFFF, dark: 0x191919)

    // Toggle "on" track: warm charcoal in light mode, Quiet calm green in dark mode
    // so the white iOS switch thumb always keeps crisp contrast.
    static let toggleOn = dynamic(light: 0x37352F, dark: 0x4A865F)

    // Search match & text highlight tokens (matches tokens.css)
    static let highlightBg = dynamic(light: 0xFEF3C7, dark: 0xD9730D, alphaLight: 1.0, alphaDark: 0.28)
    static let highlightInk = dynamic(light: 0x37352F, dark: 0xF3E8D8)

    // Markdown block & inline preview tokens (matches tokens.css / editor.css)
    static let quoteBar = dynamic(light: 0x37352F, dark: 0x9B9A97)
    static let inlineCodeBg = dynamic(light: 0xF1F1EF, dark: 0x2A2A28)
    static let inlineCodeCardBg = dynamic(light: 0xEAEAE7, dark: 0x2B2B29)

    // Destructive accent (matches --callout-caution-ink)
    static let danger = dynamic(light: 0xC4322B, dark: 0xEC6A62)

    // Activity heatmap single-hue green ramp
    static func heatColor(level: Int) -> Color {
        switch level {
        case 1: return dynamic(light: 0x8FBF9B, dark: 0x2F5A40)
        case 2: return dynamic(light: 0x68A279, dark: 0x3F7A55)
        case 3: return dynamic(light: 0x4A865F, dark: 0x56A06F)
        case 4: return dynamic(light: 0x2F6547, dark: 0x82C79C)
        default: return dynamic(light: 0xEBEBE9, dark: 0x262626)
        }
    }
}

enum QuietBadgeColor: String, CaseIterable {
    case gray, blue, green, amber, purple, rose

    var background: Color {
        switch self {
        case .gray: return QuietPalette.dynamic(light: 0xF1F1EF, dark: 0x2A2A28)
        case .amber: return QuietPalette.dynamic(light: 0xFAEBDD, dark: 0x3B2C1E)
        case .green: return QuietPalette.dynamic(light: 0xEDF3EC, dark: 0x223228)
        case .blue: return QuietPalette.dynamic(light: 0xE7F3F8, dark: 0x1E2E38)
        case .purple: return QuietPalette.dynamic(light: 0xF6F3F9, dark: 0x2F2538)
        case .rose: return QuietPalette.dynamic(light: 0xFAF1F5, dark: 0x38242E)
        }
    }

    var foreground: Color {
        switch self {
        case .gray: return QuietPalette.dynamic(light: 0x787774, dark: 0x9B9A97)
        case .amber: return QuietPalette.dynamic(light: 0xD9730D, dark: 0xE59A4C)
        case .green: return QuietPalette.dynamic(light: 0x448361, dark: 0x6AB089)
        case .blue: return QuietPalette.dynamic(light: 0x337EA9, dark: 0x63A4CC)
        case .purple: return QuietPalette.dynamic(light: 0x9065B0, dark: 0xB088CC)
        case .rose: return QuietPalette.dynamic(light: 0xC14C8A, dark: 0xD47AA8)
        }
    }

    /// Mirrors `badgeColorForTag` in `apps/desktop/src/utils/format.ts` so tags
    /// render with identical colors across macOS and iOS.
    static func forTag(_ tag: String) -> QuietBadgeColor {
        var hash: UInt32 = 0
        for codeUnit in tag.utf16 {
            hash = hash &* 31 &+ UInt32(codeUnit)
        }
        let palette: [QuietBadgeColor] = [.gray, .blue, .green, .amber, .purple, .rose]
        return palette[Int(hash % UInt32(palette.count))]
    }
}

/// Inline highlight wash palette matching `--highlight-*-bg` / `--highlight-*-ink` in `tokens.css`.
enum QuietHighlightColor: String {
    case yellow
    case amber
    case green
    case blue
    case purple
    case rose

    init(name: String?) {
        switch name?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        case "amber", "orange": self = .amber
        case "green": self = .green
        case "blue": self = .blue
        case "purple": self = .purple
        case "rose", "pink", "red": self = .rose
        default: self = .yellow
        }
    }

    var background: Color {
        switch self {
        case .yellow: return QuietPalette.highlightBg
        case .amber: return QuietPalette.dynamic(light: 0xFAEBDD, dark: 0xE59A4C, alphaLight: 1.0, alphaDark: 0.30)
        case .green: return QuietPalette.dynamic(light: 0xE2F1E6, dark: 0x448361, alphaLight: 1.0, alphaDark: 0.30)
        case .blue: return QuietPalette.dynamic(light: 0xE1F0F8, dark: 0x337EA9, alphaLight: 1.0, alphaDark: 0.32)
        case .purple: return QuietPalette.dynamic(light: 0xF0E9F7, dark: 0x9065B0, alphaLight: 1.0, alphaDark: 0.32)
        case .rose: return QuietPalette.dynamic(light: 0xFAE6EF, dark: 0xC14C8A, alphaLight: 1.0, alphaDark: 0.30)
        }
    }

    var foreground: Color {
        switch self {
        case .yellow: return QuietPalette.highlightInk
        case .amber: return QuietPalette.dynamic(light: 0x37352F, dark: 0xF4E4D1)
        case .green: return QuietPalette.dynamic(light: 0x37352F, dark: 0xD9EEE1)
        case .blue: return QuietPalette.dynamic(light: 0x37352F, dark: 0xD8ECF7)
        case .purple: return QuietPalette.dynamic(light: 0x37352F, dark: 0xEBDEF5)
        case .rose: return QuietPalette.dynamic(light: 0x37352F, dark: 0xF5DCE8)
        }
    }
}

/// GitHub-style callout palette matching `--callout-*` in `tokens.css` & `editor.css`.
enum QuietCalloutKind: String {
    case note
    case tip
    case important
    case warning
    case caution

    init?(marker: String) {
        switch marker.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() {
        case "NOTE": self = .note
        case "TIP": self = .tip
        case "IMPORTANT": self = .important
        case "WARNING": self = .warning
        case "CAUTION": self = .caution
        default: return nil
        }
    }

    var label: String {
        switch self {
        case .note: return "Note"
        case .tip: return "Tip"
        case .important: return "Important"
        case .warning: return "Warning"
        case .caution: return "Caution"
        }
    }

    var systemImage: String {
        switch self {
        case .note: return "info.circle"
        case .tip: return "lightbulb"
        case .important: return "exclamationmark.bubble"
        case .warning: return "exclamationmark.triangle"
        case .caution: return "flame"
        }
    }

    var ink: Color {
        switch self {
        case .note: return QuietPalette.dynamic(light: 0x1F6FBF, dark: 0x5AA7EF)
        case .tip: return QuietPalette.dynamic(light: 0x2F7D4F, dark: 0x6AB089)
        case .important: return QuietPalette.dynamic(light: 0x7C4DBB, dark: 0xB088CC)
        case .warning: return QuietPalette.dynamic(light: 0xB25B00, dark: 0xE59A4C)
        case .caution: return QuietPalette.dynamic(light: 0xC4322B, dark: 0xEC6A62)
        }
    }

    var bar: Color {
        switch self {
        case .note: return QuietPalette.dynamic(light: 0x2383E2, dark: 0x3B8FE0)
        case .tip: return QuietPalette.dynamic(light: 0x448361, dark: 0x4F9A6F)
        case .important: return QuietPalette.dynamic(light: 0x9065B0, dark: 0x9B6FC0)
        case .warning: return QuietPalette.dynamic(light: 0xD9730D, dark: 0xD9822B)
        case .caution: return QuietPalette.dynamic(light: 0xD44C47, dark: 0xDF5B52)
        }
    }

    var background: Color {
        switch self {
        case .note: return QuietPalette.dynamic(light: 0x2383E2, dark: 0x3B8FE0, alphaLight: 0.07, alphaDark: 0.12)
        case .tip: return QuietPalette.dynamic(light: 0x448361, dark: 0x4F9A6F, alphaLight: 0.08, alphaDark: 0.12)
        case .important: return QuietPalette.dynamic(light: 0x9065B0, dark: 0x9B6FC0, alphaLight: 0.08, alphaDark: 0.13)
        case .warning: return QuietPalette.dynamic(light: 0xD9730D, dark: 0xD9822B, alphaLight: 0.08, alphaDark: 0.12)
        case .caution: return QuietPalette.dynamic(light: 0xD44C47, dark: 0xDF5B52, alphaLight: 0.08, alphaDark: 0.13)
        }
    }
}

struct QuietBadge: View {
    let text: String
    var color: QuietBadgeColor? = nil
    var removable: Bool = false
    var onRemove: (() -> Void)? = nil

    private var resolvedColor: QuietBadgeColor {
        color ?? QuietBadgeColor.forTag(text)
    }

    var body: some View {
        HStack(spacing: 4) {
            Text(text)
                .font(.system(size: 12, weight: .medium))
                .lineLimit(1)
            if removable, let onRemove {
                Button(action: onRemove) {
                    Image(systemName: "xmark")
                        .font(.system(size: 9, weight: .bold))
                }
                .buttonStyle(.plain)
            }
        }
        .foregroundStyle(resolvedColor.foreground)
        .padding(.horizontal, 6)
        .padding(.vertical, 2.5)
        .background(
            RoundedRectangle(cornerRadius: 4, style: .continuous)
                .fill(resolvedColor.background)
        )
    }
}

enum QuietFormatting {
    private static let timestampFormatter: DateFormatter = {
        let df = DateFormatter()
        df.locale = Locale(identifier: "en_US_POSIX")
        df.dateFormat = "MMM d, yyyy, HH:mm"
        return df
    }()

    private static let shortDateFormatter: DateFormatter = {
        let df = DateFormatter()
        df.locale = Locale(identifier: "en_US_POSIX")
        df.dateFormat = "MMM d, yyyy"
        return df
    }()

    private static let numberFormatter: NumberFormatter = {
        let nf = NumberFormatter()
        nf.numberStyle = .decimal
        nf.locale = Locale(identifier: "en_US")
        return nf
    }()

    static func timestamp(_ ms: Int64) -> String {
        let date = Date(timeIntervalSince1970: TimeInterval(ms) / 1000.0)
        return timestampFormatter.string(from: date)
    }

    static func shortDate(_ ms: Int64) -> String {
        let date = Date(timeIntervalSince1970: TimeInterval(ms) / 1000.0)
        return shortDateFormatter.string(from: date)
    }

    static func count(_ value: Int) -> String {
        numberFormatter.string(from: NSNumber(value: value)) ?? "\(value)"
    }

    static func monthLabel(_ ym: String) -> String {
        ym.replacingOccurrences(of: "-", with: " · ")
    }

    static func byteSize(_ bytes: UInt64) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
    }

    /// Converts an FTS5 `<mark>...</mark>` snippet into an `AttributedString`
    /// with Quiet's warm amber/cream highlight wash.
    static func highlightedSnippet(_ snippet: String) -> AttributedString {
        var result = AttributedString()
        var cursor = snippet.startIndex

        while let startRange = snippet.range(of: "<mark>", range: cursor..<snippet.endIndex),
              let endRange = snippet.range(of: "</mark>", range: startRange.upperBound..<snippet.endIndex)
        {
            if cursor < startRange.lowerBound {
                var plain = AttributedString(String(snippet[cursor..<startRange.lowerBound]))
                plain.foregroundColor = QuietPalette.inkSecondary
                result.append(plain)
            }
            var marked = AttributedString(String(snippet[startRange.upperBound..<endRange.lowerBound]))
            marked.backgroundColor = QuietPalette.highlightBg
            marked.foregroundColor = QuietPalette.highlightInk
            result.append(marked)
            cursor = endRange.upperBound
        }

        if cursor < snippet.endIndex {
            var tail = AttributedString(String(snippet[cursor..<snippet.endIndex]))
            tail.foregroundColor = QuietPalette.inkSecondary
            result.append(tail)
        }

        return result
    }
}

/// Square icon button used across headers and toolbars: a fixed hit target,
/// a quiet rounded highlight when active or pressed, and a slight press scale.
struct QuietIconButtonStyle: ButtonStyle {
    var size: CGFloat = 34
    var isActive: Bool = false
    /// Active state tints the glyph only, without the rounded highlight.
    var activeFill: Bool = true

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(isActive ? QuietPalette.inkPrimary : QuietPalette.inkSecondary)
            .frame(width: size, height: size)
            .background(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .fill(
                        configuration.isPressed
                            ? QuietPalette.bgHover
                            : (isActive && activeFill ? QuietPalette.bgActive : Color.clear)
                    )
            )
            .contentShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
            .scaleEffect(configuration.isPressed ? 0.94 : 1.0)
            .animation(.spring(response: 0.2, dampingFraction: 0.8), value: configuration.isPressed)
    }
}

/// Press feedback for filled buttons (FAB, primary capsules).
struct QuietScaleButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.94 : 1.0)
            .opacity(configuration.isPressed ? 0.9 : 1.0)
            .animation(.spring(response: 0.22, dampingFraction: 0.72), value: configuration.isPressed)
    }
}

enum QuietHaptics {
    static func lightImpact() {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
    }

    static func mediumImpact() {
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
    }

    static func selectionChanged() {
        UISelectionFeedbackGenerator().selectionChanged()
    }

    static func success() {
        UINotificationFeedbackGenerator().notificationOccurred(.success)
    }
}
