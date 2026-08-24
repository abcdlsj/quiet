import SwiftUI

public enum EditorCommand: String, CaseIterable, Identifiable, Sendable {
    case bold, italic, underline, heading, bullet, quote, image, link, undo, redo
    public var id: String { rawValue }
    var label: String {
        switch self {
        case .bold: return "B"
        case .italic: return "I"
        case .underline: return "U"
        case .heading: return "H"
        case .bullet: return "•"
        case .quote: return "“"
        case .image: return "图片"
        case .link: return "链接"
        case .undo: return "↶"
        case .redo: return "↷"
        }
    }
}

public struct QuietEditorToolbar: View {
    @Binding var selectedCommand: EditorCommand?
    let onClose: () -> Void
    let onSave: () -> Void

    public init(selectedCommand: Binding<EditorCommand?>, onClose: @escaping () -> Void, onSave: @escaping () -> Void) {
        _selectedCommand = selectedCommand
        self.onClose = onClose
        self.onSave = onSave
    }

    public var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Button(action: onClose) { Image(systemName: "xmark") }
                    .accessibilityLabel("关闭")
                Group {
                    ForEach([EditorCommand.bold, .italic, .underline, .heading, .bullet, .quote], id: \.self) { command in
                        commandButton(command)
                    }
                }
                Spacer(minLength: 4)
                Group {
                    ForEach([EditorCommand.image, .link, .undo, .redo], id: \.self) { command in
                        commandButton(command)
                    }
                }
                Button("保存", action: onSave)
                    .buttonStyle(.borderedProminent)
            }
            .font(.system(size: 14, weight: .medium))
            .frame(minHeight: 52)
            .padding(.horizontal, 14)
            Divider()
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("编辑工具栏，固定在顶部")
    }

    private func commandButton(_ command: EditorCommand) -> some View {
        Button(command.label) { selectedCommand = command }
            .frame(minWidth: 38, minHeight: 44)
            .contentShape(Rectangle())
            .accessibilityLabel(command.rawValue)
    }
}
