import SwiftUI

/// Shared single-line input: filled, borderless, 40pt tall, with a thin ring while focused.
struct QuietField: View {
    var placeholder: String
    @Binding var text: String
    var isSecure: Bool = false
    var autocapitalize: Bool = false
    var height: CGFloat = 40
    var fontSize: CGFloat = 15
    var onSubmit: () -> Void = {}

    @FocusState private var isFocused: Bool

    var body: some View {
        Group {
            if isSecure {
                SecureField("", text: $text, prompt: prompt)
            } else {
                TextField("", text: $text, prompt: prompt)
            }
        }
        .font(.system(size: fontSize))
        .foregroundStyle(QuietPalette.inkPrimary)
        .tint(QuietPalette.inkPrimary)
        .textFieldStyle(.plain)
        .textInputAutocapitalization(autocapitalize ? .sentences : .never)
        .autocorrectionDisabled(!autocapitalize)
        .focused($isFocused)
        .onSubmit(onSubmit)
        .padding(.horizontal, 12)
        .frame(minHeight: height)
        .quietFieldChrome(isFocused: isFocused)
        .contentShape(Rectangle())
        .onTapGesture { isFocused = true }
    }

    private var prompt: Text {
        Text(placeholder).foregroundStyle(QuietPalette.inkMuted)
    }
}

extension View {
    /// Fill + focus ring shared by every Quiet text input.
    func quietFieldChrome(isFocused: Bool, cornerRadius: CGFloat = 10) -> some View {
        background(
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .fill(isFocused ? QuietPalette.bgElevated : QuietPalette.bgHover)
        )
        .overlay(
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .strokeBorder(isFocused ? QuietPalette.inkMuted : Color.clear, lineWidth: 1)
        )
        .animation(.easeOut(duration: 0.15), value: isFocused)
    }
}

/// The "more" glyph for every overflow menu, sized to match `QuietIconButtonStyle`.
struct QuietMoreGlyph: View {
    var isActive: Bool = false
    var size: CGFloat = 34

    var body: some View {
        Image(systemName: "ellipsis")
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(isActive ? QuietPalette.inkPrimary : QuietPalette.inkSecondary)
            .frame(width: size, height: size)
            .background(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .fill(isActive ? QuietPalette.bgActive : Color.clear)
            )
            .contentShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
    }
}
