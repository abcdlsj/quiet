import SwiftUI

enum QuietLayout {
    static let readingColumn: CGFloat = 740
    static let writingColumn: CGFloat = 740
    static let detailColumn: CGFloat = 680
    static let topBarHeight: CGFloat = {
        #if os(iOS)
        return 60
        #else
        return 72
        #endif
    }()
    static let topBarPadding: CGFloat = {
        #if os(iOS)
        return 18
        #else
        return 42
        #endif
    }()
    static let contentPadding: CGFloat = {
        #if os(iOS)
        return 18
        #else
        return 24
        #endif
    }()
    static let streamTopPadding: CGFloat = {
        #if os(iOS)
        return 52
        #else
        return 62
        #endif
    }()
    static let rowTopPadding: CGFloat = {
        #if os(iOS)
        return 37
        #else
        return 48
        #endif
    }()
    static let rowBottomPadding: CGFloat = {
        #if os(iOS)
        return 43
        #else
        return 54
        #endif
    }()
    static let composeTrailingPadding: CGFloat = {
        #if os(iOS)
        return 20
        #else
        return 40
        #endif
    }()
    static let composeBottomPadding: CGFloat = {
        #if os(iOS)
        return 22
        #else
        return 36
        #endif
    }()
    static let iconButtonSize: CGFloat = {
        #if os(iOS)
        return 44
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
    /// The restrained paper/ink palette mirrors the HTML reference UI.
    static let quietPaper = Color(red: 248 / 255, green: 248 / 255, blue: 246 / 255)
    static let quietInk = Color(red: 41 / 255, green: 41 / 255, blue: 39 / 255)
    static let quietMuted = Color(red: 153 / 255, green: 153 / 255, blue: 148 / 255)
    static let quietFaint = Color(red: 216 / 255, green: 216 / 255, blue: 210 / 255)
    static let quietLine = quietInk.opacity(0.09)
    static let quietAccent = Color(red: 103 / 255, green: 104 / 255, blue: 97 / 255)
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
        role == .primary ? Color.quietPaper : Color.quietInk
    }

    private var fill: Color {
        switch role {
        case .primary:
            return isHighlighted ? Color.quietAccent : Color.quietInk
        case .secondary:
            return isHighlighted ? Color.quietInk.opacity(0.12) : Color.quietInk.opacity(0.06)
        }
    }

    private var border: Color {
        role == .primary ? Color.quietInk : Color.quietFaint
    }

    var body: some View {
        configuration.label
            .labelStyle(.titleAndIcon)
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(foreground)
            .padding(.horizontal, role == .primary ? 16 : 13)
            .frame(minHeight: QuietLayout.actionButtonHeight)
            .background(fill, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 5, style: .continuous)
                    .stroke(border.opacity(role == .primary ? 0.9 : 0.8), lineWidth: 1)
            }
            .contentShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.easeOut(duration: 0.14), value: isHighlighted)
            .animation(.easeOut(duration: 0.1), value: configuration.isPressed)
            .onHover { isHovering = $0 }
    }
}
