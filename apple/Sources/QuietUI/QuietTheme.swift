import SwiftUI

/// The reading and writing surfaces use SF Pro by default. A serif face is
/// still available for long-form reading and is persisted by the app's
/// settings popover.
public enum QuietFontChoice: String, CaseIterable, Identifiable, Sendable {
    case system
    case serif

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .system: return "SF Pro"
        case .serif: return "Serif"
        }
    }

    public var subtitle: String {
        switch self {
        case .system: return "清晰、紧凑，适合日常记录"
        case .serif: return "更舒展，适合长文阅读"
        }
    }

    public var cssFamily: String {
        switch self {
        case .system: return "system"
        case .serif: return "serif"
        }
    }

    public func font(size: CGFloat, weight: Font.Weight = .regular) -> Font {
        switch self {
        case .system: return .system(size: size, weight: weight, design: .default)
        case .serif: return .system(size: size, weight: weight, design: .serif)
        }
    }
}

enum QuietLayout {
    static let readingColumn: CGFloat = 740
    static let writingColumn: CGFloat = 740
    static let detailColumn: CGFloat = 680
    static let brandFontSize: CGFloat = {
        #if os(iOS)
        return 20
        #else
        return 22
        #endif
    }()
    static let detailBodyFontSize: CGFloat = {
        #if os(iOS)
        return 16
        #else
        return 19
        #endif
    }()
    static let detailBodyLineSpacing: CGFloat = {
        #if os(iOS)
        return 8
        #else
        return 16
        #endif
    }()
    static let documentBlockSpacing: CGFloat = {
        #if os(iOS)
        return 16
        #else
        return 22
        #endif
    }()
    static let composeButtonSize: CGFloat = {
        #if os(iOS)
        return 52
        #else
        return 58
        #endif
    }()
    static let topBarHeight: CGFloat = {
        #if os(iOS)
        return 52
        #else
        return 72
        #endif
    }()
    static let topBarPadding: CGFloat = {
        #if os(iOS)
        return 12
        #else
        return 42
        #endif
    }()
    static let contentPadding: CGFloat = {
        #if os(iOS)
        return 16
        #else
        return 24
        #endif
    }()
    /// The sheet surfaces use a little more breathing room than the stream,
    /// while still leaving enough width for an iPhone's compact layout.
    static let sheetHorizontalPadding: CGFloat = {
        #if os(iOS)
        return 20
        #else
        return 24
        #endif
    }()
    static let sheetContentTopPadding: CGFloat = {
        #if os(iOS)
        return 20
        #else
        return 48
        #endif
    }()
    static let sheetContentBottomPadding: CGFloat = {
        #if os(iOS)
        return 32
        #else
        return 80
        #endif
    }()
    static let detailBodyBottomPadding: CGFloat = {
        #if os(iOS)
        return 24
        #else
        return 34
        #endif
    }()
    static let streamTopPadding: CGFloat = {
        #if os(iOS)
        return 32
        #else
        return 62
        #endif
    }()
    static let rowTopPadding: CGFloat = {
        #if os(iOS)
        return 28
        #else
        return 48
        #endif
    }()
    static let rowBottomPadding: CGFloat = {
        #if os(iOS)
        return 32
        #else
        return 54
        #endif
    }()
    static let composeTrailingPadding: CGFloat = {
        #if os(iOS)
        return 16
        #else
        return 40
        #endif
    }()
    static let composeBottomPadding: CGFloat = {
        #if os(iOS)
        return 18
        #else
        return 36
        #endif
    }()
    static let iconButtonSize: CGFloat = {
        #if os(iOS)
        return 40
        #else
        return 34
        #endif
    }()
    static let toolbarButtonSize: CGFloat = {
        #if os(iOS)
        return 44
        #else
        return 36
        #endif
    }()
    static let detailActionHeight: CGFloat = {
        #if os(iOS)
        return 44
        #else
        return 34
        #endif
    }()
    static let actionButtonHeight: CGFloat = {
        #if os(iOS)
        return 44
        #else
        return 36
        #endif
    }()
    /// `TextEditor` wraps a native text view whose content starts inside a
    /// small platform-specific inset. Keep the placeholder at the same
    /// origin as the real insertion point instead of guessing from font
    /// metrics.
    static let editorTextInsetTop: CGFloat = {
        #if os(iOS)
        return 8
        #else
        return 5
        #endif
    }()
    static let editorTextInsetLeading: CGFloat = 5
}

extension Color {
    /// A warm paper palette keeps quiet calm while the green accent gives the
    /// main action a clear destination without turning the interface into a
    /// collection of black pills.
    static let quietPaper = Color(red: 248 / 255, green: 248 / 255, blue: 246 / 255)
    static let quietInk = Color(red: 41 / 255, green: 41 / 255, blue: 39 / 255)
    static let quietMuted = Color(red: 153 / 255, green: 153 / 255, blue: 148 / 255)
    static let quietFaint = Color(red: 216 / 255, green: 216 / 255, blue: 210 / 255)
    static let quietLine = quietInk.opacity(0.09)
    static let quietAccent = Color(red: 103 / 255, green: 104 / 255, blue: 97 / 255)

    static let quietSurface = Color.white.opacity(0.72)
    static let quietPrimary = Color(red: 78 / 255, green: 112 / 255, blue: 92 / 255)
    static let quietPrimaryHover = Color(red: 61 / 255, green: 91 / 255, blue: 74 / 255)
    static let quietPrimarySoft = Color(red: 78 / 255, green: 112 / 255, blue: 92 / 255).opacity(0.13)
    static let quietPrimaryForeground = quietPaper

    static let quietHighlight = quietPrimarySoft
    static let quietLoading = quietPrimary.opacity(0.3)
}

/// Applies Apple's Liquid Glass surface when the app runs on iOS 26 or
/// later, while keeping the existing paper treatment on older iOS releases.
/// The modifier lives in the shared package so every control uses the same
/// availability check and the macOS target remains unchanged.
struct QuietGlassModifier<S: Shape>: ViewModifier {
    let shape: S
    let tint: Color?
    let interactive: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
#if os(iOS)
        if #available(iOS 26.0, *) {
            content.glassEffect(
                .regular.tint(tint).interactive(interactive),
                in: shape
            )
        } else {
            content
                .background(Color.quietPaper.opacity(0.94), in: shape)
                .overlay {
                    shape.stroke(Color.quietLine, lineWidth: 1)
                }
        }
#else
        content
#endif
    }
}

extension View {
    /// Use Liquid Glass on iOS 26 without raising the package deployment
    /// target. Callers provide the shape so circles, capsules and rounded
    /// controls retain their intended hit-test geometry.
    func quietGlass<S: Shape>(in shape: S, tint: Color? = nil, interactive: Bool = true) -> some View {
        modifier(QuietGlassModifier(shape: shape, tint: tint, interactive: interactive))
    }
}

enum QuietActionButtonRole {
    case primary
    case secondary
}

struct QuietActionButtonStyle: ButtonStyle {
    let role: QuietActionButtonRole

    func makeBody(configuration: Configuration) -> some View {
        QuietActionButtonLabel(configuration: configuration, role: role)
    }
}

private struct QuietActionButtonLabel: View {
    let configuration: ButtonStyle.Configuration
    let role: QuietActionButtonRole
    @State private var isHovering = false

    private var isHighlighted: Bool {
        isHovering || configuration.isPressed
    }

    private var foreground: Color {
        role == .primary ? Color.quietPrimaryForeground : Color.quietInk
    }

    private var fill: Color {
        switch role {
        case .primary:
            return isHighlighted ? Color.quietPrimaryHover : Color.quietPrimary
        case .secondary:
            return isHighlighted ? Color.quietPrimarySoft : Color.quietSurface
        }
    }

    private var border: Color {
        role == .primary ? Color.quietPrimary : Color.quietFaint
    }

    var body: some View {
        configuration.label
            .labelStyle(.titleAndIcon)
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(foreground)
            .padding(.horizontal, role == .primary ? 16 : 13)
            .frame(minHeight: QuietLayout.actionButtonHeight)
            .background(fill, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
#if os(macOS)
            .overlay {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .stroke(border.opacity(role == .primary ? 0.9 : 0.8), lineWidth: 1)
            }
#endif
            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            .scaleEffect(configuration.isPressed ? 0.96 : (isHovering ? 1.02 : 1))
#if os(macOS)
            .shadow(color: Color.quietInk.opacity(isHighlighted ? 0.12 : 0), radius: isHighlighted ? 7 : 0, y: 2)
            .quietGlass(
                in: RoundedRectangle(cornerRadius: 12, style: .continuous),
                tint: role == .primary ? Color.quietPrimary.opacity(0.42) : Color.quietPaper.opacity(0.18)
            )
#endif
            .animation(.spring(response: 0.24, dampingFraction: 0.78), value: isHighlighted)
            .animation(.spring(response: 0.18, dampingFraction: 0.8), value: configuration.isPressed)
            .onHover { isHovering = $0 }
    }
}

/// Small toolbar controls share one interaction language: a soft hover wash,
/// an unmistakable pressed scale, and a subtle focus-like outline.
struct QuietToolbarButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        QuietToolbarButtonLabel(configuration: configuration)
    }
}

struct QuietPressFeedbackStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.92 : 1)
            .animation(.spring(response: 0.18, dampingFraction: 0.72), value: configuration.isPressed)
    }
}

private struct QuietToolbarButtonLabel: View {
    let configuration: ButtonStyle.Configuration
    @State private var isHovering = false

    private var highlighted: Bool { isHovering || configuration.isPressed }

    private var foreground: Color {
        #if os(iOS)
        return Color.quietInk.opacity(configuration.isPressed ? 0.58 : 1)
        #else
        return highlighted ? Color.quietInk : Color.quietMuted
        #endif
    }

    var body: some View {
        configuration.label
            .foregroundStyle(foreground)
            .background(highlighted ? Color.quietHighlight : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
#if os(macOS)
            .overlay {
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .stroke(Color.quietInk.opacity(configuration.isPressed ? 0.2 : 0), lineWidth: 1.5)
            }
#endif
            .scaleEffect(configuration.isPressed ? 0.92 : (isHovering ? 1.05 : 1))
#if os(macOS)
            .quietGlass(in: RoundedRectangle(cornerRadius: 12, style: .continuous), tint: Color.quietPaper.opacity(0.16))
#endif
            .animation(.spring(response: 0.2, dampingFraction: 0.75), value: highlighted)
            .animation(.spring(response: 0.15, dampingFraction: 0.85), value: configuration.isPressed)
            .onHover { isHovering = $0 }
            .padding(3)
    }
}
