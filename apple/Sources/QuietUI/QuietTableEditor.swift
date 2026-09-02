import SwiftUI

/// Native cell editor used by the shared composer on iPhone and macOS.
///
/// This is intentionally a block editor, not a fake inline text grid: a table
/// is one document node, and opening it gives each cell a real text field with
/// predictable focus, selection and keyboard behaviour. The saved value is
/// still the standard ProseMirror table node, so a future Tiptap bridge can
/// consume it without a migration.
public struct QuietTableEditor: View {
    @Environment(\.dismiss) private var dismiss
    @State private var draft: QuietTable
    private let onSave: (QuietTable) -> Void

    private static var minimumWidth: CGFloat {
#if os(macOS)
        return 520
#else
        return 320
#endif
    }

    public init(table: QuietTable, onSave: @escaping (QuietTable) -> Void) {
        _draft = State(initialValue: table)
        self.onSave = onSave
    }

    public var body: some View {
        VStack(spacing: 0) {
#if os(iOS)
            HStack(spacing: 10) {
                Button(action: { dismiss() }) {
                    Image(systemName: "xmark")
                        .font(.system(size: 16, weight: .medium))
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(QuietToolbarButtonStyle())
                .accessibilityLabel("取消")

                VStack(alignment: .leading, spacing: 2) {
                    Text("编辑表格")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Color.quietInk)
                    Text("单元格内容会保存为 ProseMirror table 节点")
                        .font(.system(size: 11))
                        .foregroundStyle(Color.quietMuted)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                Button {
                    draft.normalize()
                    onSave(draft)
                } label: {
                    Label("完成", systemImage: "checkmark")
                }
                .buttonStyle(QuietActionButtonStyle(role: .primary))
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 6)
            .frame(minHeight: 64)
            .overlay(alignment: .bottom) {
                Rectangle().fill(Color.quietLine).frame(height: 1)
            }
#else
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("编辑表格")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Color.quietInk)
                    Text("单元格内容会保存为 ProseMirror table 节点")
                        .font(.system(size: 11))
                        .foregroundStyle(Color.quietMuted)
                }
                Spacer()
                Button("取消") { dismiss() }
                    .buttonStyle(.plain)
                    .foregroundStyle(Color.quietInk)
                Button {
                    draft.normalize()
                    onSave(draft)
                } label: {
                    Label("完成", systemImage: "checkmark")
                }
                .buttonStyle(QuietActionButtonStyle(role: .primary))
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 16)
            .overlay(alignment: .bottom) {
                Rectangle().fill(Color.quietLine).frame(height: 1)
            }
#endif

            ScrollView([.horizontal, .vertical], showsIndicators: true) {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(draft.rows.indices, id: \.self) { row in
                        HStack(spacing: 0) {
                            ForEach(draft.rows[row].indices, id: \.self) { column in
                                QuietTableCell(text: cellBinding(row: row, column: column), isHeader: draft.hasHeader && row == 0)
                            }
                            Button {
                                draft.removeRow(at: row)
                            } label: {
                                Image(systemName: "minus.circle")
                                    .font(.system(size: 13))
                                    .foregroundStyle(Color.quietInk)
                                    .frame(width: 28, height: 44)
                            }
                            .buttonStyle(.plain)
                            .disabled(draft.rows.count <= 1)
                            .opacity(draft.rows.count <= 1 ? 0.35 : 1)
                            .accessibilityLabel("删除第 \(row + 1) 行")
                        }
                    }

                    HStack(spacing: 0) {
                        ForEach(0..<draft.columnCount, id: \.self) { column in
                            Button {
                                draft.removeColumn(at: column)
                            } label: {
                                Image(systemName: "minus.circle")
                                    .font(.system(size: 13))
                                    .foregroundStyle(Color.quietInk)
                                    .frame(width: QuietTableCell.width, height: 28)
                            }
                            .buttonStyle(.plain)
                            .disabled(draft.columnCount <= 1)
                            .opacity(draft.columnCount <= 1 ? 0.35 : 1)
                            .accessibilityLabel("删除第 \(column + 1) 列")
                        }
                    }
                }
                .padding(20)
            }

#if os(iOS)
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    Button {
                        draft.addRow()
                    } label: {
                        Label("添加行", systemImage: "plus")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(QuietSecondaryActionButtonStyle())

                    Button {
                        draft.addColumn()
                    } label: {
                        Label("添加列", systemImage: "rectangle.split.3x1")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(QuietSecondaryActionButtonStyle())
                }

                Toggle("首行为表头", isOn: $draft.hasHeader)
                    .toggleStyle(.switch)
                    .font(.system(size: 13))
                    .foregroundStyle(Color.quietInk)
                    .tint(Color.quietInk)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .overlay(alignment: .top) {
                Rectangle().fill(Color.quietLine).frame(height: 1)
            }
#else
            HStack(spacing: 12) {
                Button {
                    draft.addRow()
                } label: {
                    Label("添加行", systemImage: "plus")
                }
                .buttonStyle(QuietSecondaryActionButtonStyle())

                Button {
                    draft.addColumn()
                } label: {
                    Label("添加列", systemImage: "rectangle.split.3x1")
                }
                .buttonStyle(QuietSecondaryActionButtonStyle())

                Toggle("首行为表头", isOn: $draft.hasHeader)
                    .toggleStyle(.switch)
                    .font(.system(size: 12))
                    .foregroundStyle(Color.quietInk)
                    .tint(Color.quietInk)

                Spacer()
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 14)
            .overlay(alignment: .top) {
                Rectangle().fill(Color.quietLine).frame(height: 1)
            }
#endif
        }
        .frame(minWidth: Self.minimumWidth, minHeight: 360)
        .background(Color.quietPaper)
#if os(iOS)
        .presentationDetents([.medium])
        .presentationDragIndicator(.visible)
        .presentationBackground(Color.quietPaper)
#endif
    }

    private func cellBinding(row: Int, column: Int) -> Binding<String> {
        Binding(
            get: {
                guard draft.rows.indices.contains(row), draft.rows[row].indices.contains(column) else { return "" }
                return draft.rows[row][column]
            },
            set: { value in
                guard draft.rows.indices.contains(row), draft.rows[row].indices.contains(column) else { return }
                draft.rows[row][column] = value
            }
        )
    }
}

private struct QuietTableCell: View {
    static var width: CGFloat {
#if os(iOS)
        return 152
#else
        return 168
#endif
    }
    @Binding var text: String
    let isHeader: Bool

    var body: some View {
        TextField(isHeader ? "表头" : "单元格", text: $text, axis: .vertical)
            .font(.system(size: 14, weight: isHeader ? .semibold : .regular, design: .serif))
            .foregroundStyle(Color.quietInk)
            .lineLimit(1...4)
            .textFieldStyle(.plain)
            .padding(.horizontal, 10)
#if os(iOS)
            .frame(width: Self.width, height: 48, alignment: .leading)
#else
            .frame(width: Self.width, height: 44, alignment: .leading)
#endif
            .background(isHeader ? Color.quietFaint.opacity(0.45) : Color.quietPaper)
            .overlay {
                Rectangle()
                    .stroke(Color.quietLine, lineWidth: 1)
            }
    }
}

private struct QuietSecondaryActionButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(foreground)
            .padding(.horizontal, 11)
            .frame(minHeight: minimumHeight)
            .background(background)
            .clipShape(RoundedRectangle(cornerRadius: 7))
            .opacity(configuration.isPressed ? 0.65 : 1)
    }

    private var foreground: Color {
        #if os(iOS)
        return Color.quietPaper
        #else
        return Color.quietInk
        #endif
    }

    private var background: Color {
        #if os(iOS)
        return Color.quietInk
        #else
        return Color.quietFaint.opacity(0.45)
        #endif
    }

    private var minimumHeight: CGFloat {
#if os(iOS)
        return 44
#else
        return 32
#endif
    }
}
