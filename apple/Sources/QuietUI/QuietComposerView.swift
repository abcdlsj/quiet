import SwiftUI
import QuietShared

public struct QuietComposerView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var selectedCommand: EditorCommand?
    private let bridge: any QuietEditorBridge
    private let onSave: (String, JSONValue) -> Void

    public init(initialText: String = "", bridge: any QuietEditorBridge = MarkdownEditorBridge(), onSave: @escaping (String, JSONValue) -> Void) {
        _text = State(initialValue: initialText)
        self.bridge = bridge
        self.onSave = onSave
    }

    public var body: some View {
        VStack(spacing: 0) {
            QuietEditorToolbar(selectedCommand: $selectedCommand, onClose: { dismiss() }, onSave: save)
                .zIndex(1)
            ZStack(alignment: .topLeading) {
                TextEditor(text: $text)
                    .font(.system(size: 22, design: .serif))
                    .foregroundColor(Color.quietInk)
                    .lineSpacing(8)
                    .scrollContentBackground(.hidden)
                    .background(Color.clear)
                    .frame(maxWidth: QuietLayout.writingColumn, maxHeight: .infinity, alignment: .topLeading)
                    .onChange(of: selectedCommand) { _, command in
                        guard let command else { return }
                        apply(command)
                        selectedCommand = nil
                    }
                if text.isEmpty {
                    Text("写下此刻想留下的东西…")
                        .font(.system(size: 22, design: .serif))
                        .foregroundStyle(Color.quietMuted)
                        .padding(.top, 13)
                        .padding(.leading, 8)
                        .allowsHitTesting(false)
                }
            }
            .frame(maxWidth: QuietLayout.writingColumn, maxHeight: .infinity, alignment: .topLeading)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .padding(.horizontal, QuietLayout.contentPadding)
            .padding(.top, 32)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.quietPaper)
        #if os(iOS)
        .ignoresSafeArea(edges: .bottom)
        #endif
    }

    private func save() {
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { return }
        let document = bridge.document(from: value)
        onSave(bridge.plainText(from: document), document)
        dismiss()
    }

    private func apply(_ command: EditorCommand) {
        switch command {
        case .bold: text = "**\(text)**"
        case .italic: text = "*\(text)*"
        case .underline: text = "<u>\(text)</u>"
        case .heading: text = "# \(text)"
        case .bullet: text = text.split(separator: "\n", omittingEmptySubsequences: false).map { "- \($0)" }.joined(separator: "\n")
        case .quote: text = text.split(separator: "\n", omittingEmptySubsequences: false).map { "> \($0)" }.joined(separator: "\n")
        case .image: text += text.isEmpty ? "![图片](附件)" : "\n\n![图片](附件)"
        case .link: text = "[\(text)](链接)"
        case .undo, .redo: break
        }
    }
}
