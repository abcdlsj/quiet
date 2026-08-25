import SwiftUI

public enum EditorCommand: String, CaseIterable, Identifiable, Sendable {
    case bold, italic, underline, heading, bullet, task, quote, table, image, link, undo, redo
    public var id: String { rawValue }
    public var systemImage: String {
        switch self {
        case .bold: return "bold"
        case .italic: return "italic"
        case .underline: return "underline"
        case .heading: return "textformat.size"
        case .bullet: return "list.bullet"
        case .task: return "checklist"
        case .quote: return "text.quote"
        case .table: return "tablecells"
        case .image: return "photo"
        case .link: return "link"
        case .undo: return "arrow.uturn.backward"
        case .redo: return "arrow.uturn.forward"
        }
    }

    public var accessibilityTitle: String {
        switch self {
        case .bold: return "粗体"
        case .italic: return "斜体"
        case .underline: return "下划线"
        case .heading: return "标题"
        case .bullet: return "无序列表"
        case .task: return "任务清单"
        case .quote: return "引用"
        case .table: return "表格"
        case .image: return "图片"
        case .link: return "链接"
        case .undo: return "撤销"
        case .redo: return "重做"
        }
    }
}

public struct QuietEditorToolbar: View {
    @Binding var selectedCommand: EditorCommand?
    let onClose: () -> Void
    let onImage: () -> Void
    let onSave: () -> Void

    public init(selectedCommand: Binding<EditorCommand?>, onClose: @escaping () -> Void, onImage: @escaping () -> Void = {}, onSave: @escaping () -> Void) {
        _selectedCommand = selectedCommand
        self.onClose = onClose
        self.onImage = onImage
        self.onSave = onSave
    }

    public var body: some View {
        HStack(spacing: 10) {
            Button(action: onClose) {
                Image(systemName: "xmark")
                    .font(.system(size: 14, weight: .medium))
                    .frame(width: QuietLayout.toolbarButtonSize, height: QuietLayout.toolbarButtonSize)
            }
            .buttonStyle(.plain)
            .foregroundStyle(Color.quietMuted)
            .contentShape(RoundedRectangle(cornerRadius: 7))
            .accessibilityLabel("关闭")

            Divider()
                .frame(height: 24)
                .overlay(Color.quietLine)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 2) {
                    ForEach([EditorCommand.bold, .italic, .underline, .heading, .bullet, .task, .quote, .table], id: \.self, content: commandButton)
                    Divider()
                        .frame(height: 24)
                        .padding(.horizontal, 4)
                    ForEach([EditorCommand.image, .link, .undo, .redo], id: \.self, content: commandButton)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            Button(action: onSave) {
                Label("保存", systemImage: "checkmark")
            }
            .buttonStyle(QuietActionButtonStyle(role: .primary))
            .accessibilityLabel("保存")
        }
        .font(.system(size: 14, weight: .medium))
        .frame(maxWidth: QuietLayout.writingColumn)
        .frame(minHeight: 60)
        .padding(.horizontal, QuietLayout.contentPadding)
        .frame(maxWidth: .infinity)
        .background(Color.quietPaper)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(Color.quietLine)
                .frame(height: 1)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("编辑工具栏，固定在顶部")
    }

    private func commandButton(_ command: EditorCommand) -> some View {
        Button {
            if command == .image { onImage() }
            else { selectedCommand = command }
        } label: {
            Image(systemName: command.systemImage)
                .font(.system(size: 14, weight: .medium))
                .frame(width: QuietLayout.toolbarButtonSize, height: QuietLayout.toolbarButtonSize)
        }
        .buttonStyle(.plain)
        .foregroundStyle(Color.quietMuted)
        .contentShape(RoundedRectangle(cornerRadius: 7))
        .accessibilityLabel(command.accessibilityTitle)
    }
}
