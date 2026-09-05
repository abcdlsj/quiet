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

    public var shortcutKey: String? {
        switch self {
        case .bold: return "b"
        case .italic: return "i"
        case .underline: return "u"
        case .heading: return nil
        case .bullet: return nil
        case .task: return nil
        case .quote: return nil
        case .table: return nil
        case .image: return nil
        case .link: return nil
        case .undo: return "z"
        case .redo: return "shift+z"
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
    let activeCommands: Set<EditorCommand>
    let canSave: Bool
    @State private var isTablePickerPresented = false
    let onClose: () -> Void
    let onImage: () -> Void
    /// Called with (columns, rows) when the table picker confirms a size.
    /// Kept optional so existing toolbar clients retain the old command-only
    /// behavior.
    let onTable: ((Int, Int) -> Void)?
    let onSave: () -> Void

    public init(selectedCommand: Binding<EditorCommand?>, activeCommands: Set<EditorCommand> = [], canSave: Bool = true, onClose: @escaping () -> Void, onImage: @escaping () -> Void = {}, onTable: ((Int, Int) -> Void)? = nil, onSave: @escaping () -> Void) {
        _selectedCommand = selectedCommand
        self.activeCommands = activeCommands
        self.canSave = canSave
        self.onClose = onClose
        self.onImage = onImage
        self.onTable = onTable
        self.onSave = onSave
    }

    public var body: some View {
#if os(iOS)
        mobileBody
#else
        desktopBody
#endif
    }

    private var desktopBody: some View {
        HStack(spacing: 10) {
            Button(action: onClose) {
                Image(systemName: "xmark")
                    .font(.system(size: 14, weight: .medium))
                    .frame(width: QuietLayout.toolbarButtonSize, height: QuietLayout.toolbarButtonSize)
            }
            .buttonStyle(QuietToolbarButtonStyle())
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
            .disabled(!canSave)
            .keyboardShortcut("s", modifiers: .command)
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

#if os(iOS)
    private var mobileBody: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Button(action: onClose) {
                    Image(systemName: "xmark")
                        .font(.system(size: 16, weight: .medium))
                        .frame(width: QuietLayout.toolbarButtonSize, height: QuietLayout.toolbarButtonSize)
                }
                .buttonStyle(QuietToolbarButtonStyle())
                .accessibilityLabel("关闭")

                Text("编辑")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color.quietInk)

                Spacer(minLength: 8)

                Button(action: onSave) {
                    Label("保存", systemImage: "checkmark")
                        .labelStyle(.titleAndIcon)
                }
                .buttonStyle(QuietActionButtonStyle(role: .primary))
                .disabled(!canSave)
                .keyboardShortcut("s", modifiers: .command)
                .accessibilityLabel("保存")
            }
            .padding(.horizontal, QuietLayout.sheetHorizontalPadding)
            .padding(.vertical, 4)
            .frame(maxWidth: .infinity, minHeight: 52)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 4) {
                    ForEach([EditorCommand.bold, .italic, .underline, .heading, .bullet, .task, .quote, .table], id: \.self, content: commandButton)
                    Rectangle()
                        .fill(Color.quietLine)
                        .frame(width: 1, height: 24)
                        .padding(.horizontal, 4)
                    ForEach([EditorCommand.image, .link, .undo, .redo], id: \.self, content: commandButton)
                }
                .padding(.horizontal, 12)
            }
            .frame(height: 52)
            .background(Color.quietPaper)
        }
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
#endif

    @ViewBuilder
    private func commandButton(_ command: EditorCommand) -> some View {
        if command == .table, let onTable {
            tableButton(command, onTable: onTable)
        } else {
            standardCommandButton(command)
        }
    }

    private func standardCommandButton(_ command: EditorCommand) -> some View {
        Button {
            if command == .image { onImage() }
            else { selectedCommand = command }
        } label: {
            Image(systemName: command.systemImage)
#if os(iOS)
                .font(.system(size: 16, weight: .medium))
#else
                .font(.system(size: 14, weight: .medium))
#endif
                .frame(width: QuietLayout.toolbarButtonSize, height: QuietLayout.toolbarButtonSize)
        }
        .buttonStyle(QuietToolbarButtonStyle(isSelected: activeCommands.contains(command)))
        .contentShape(RoundedRectangle(cornerRadius: 7))
        .help(command.accessibilityTitle + (command.shortcutKey.map { "（⌘\($0)）" } ?? ""))
        .accessibilityAddTraits(activeCommands.contains(command) ? .isSelected : [])
        .accessibilityLabel(command.accessibilityTitle + (command.shortcutKey != nil ? ", ⌘\(command.shortcutKey!)" : ""))
    }

    private func tableButton(_ command: EditorCommand, onTable: @escaping (Int, Int) -> Void) -> some View {
        Button {
            isTablePickerPresented = true
        } label: {
            Image(systemName: command.systemImage)
#if os(iOS)
                .font(.system(size: 16, weight: .medium))
#else
                .font(.system(size: 14, weight: .medium))
#endif
                .frame(width: QuietLayout.toolbarButtonSize, height: QuietLayout.toolbarButtonSize)
        }
        .buttonStyle(QuietToolbarButtonStyle(isSelected: activeCommands.contains(.table)))
        .contentShape(RoundedRectangle(cornerRadius: 7))
        .accessibilityLabel(command.accessibilityTitle)
        .accessibilityAddTraits(activeCommands.contains(.table) ? .isSelected : [])
#if os(iOS)
        .sheet(isPresented: $isTablePickerPresented) {
            QuietTableSizePicker { columns, rows in
                isTablePickerPresented = false
                onTable(columns, rows)
            }
            .presentationDetents([.medium])
            .presentationDragIndicator(.visible)
            .presentationBackground(Color.quietPaper)
        }
#else
        .popover(isPresented: $isTablePickerPresented, arrowEdge: .top) {
            QuietTableSizePicker { columns, rows in
                isTablePickerPresented = false
                onTable(columns, rows)
            }
        }
#endif
    }
}

private struct QuietTableSizePicker: View {
    @State private var columns = 3
    @State private var rows = 2
    let onInsert: (Int, Int) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("插入表格")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(Color.quietInk)

            Text("\(columns) 列 × \(rows) 行")
                .font(.system(size: 12, design: .monospaced))
                .foregroundStyle(Color.quietMuted)

            Stepper(value: $columns, in: 1...16) {
                Label("列", systemImage: "arrow.left.and.right")
                    .foregroundStyle(Color.quietInk)
            }
            .font(.system(size: 13))
            .tint(Color.quietPrimary)
#if os(iOS)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
#endif

            Stepper(value: $rows, in: 1...30) {
                Label("行", systemImage: "arrow.up.and.down")
                    .foregroundStyle(Color.quietInk)
            }
            .font(.system(size: 13))
            .tint(Color.quietPrimary)
#if os(iOS)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
#endif

#if os(iOS)
            Button("插入") { onInsert(columns, rows) }
                .buttonStyle(QuietActionButtonStyle(role: .primary))
                .frame(maxWidth: .infinity)
#else
            HStack {
                Spacer()
                Button("插入") { onInsert(columns, rows) }
                    .buttonStyle(QuietActionButtonStyle(role: .primary))
            }
#endif
        }
#if os(iOS)
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
#else
        .padding(18)
        .frame(width: 230)
#endif
        .background(Color.quietPaper)
    }
}
