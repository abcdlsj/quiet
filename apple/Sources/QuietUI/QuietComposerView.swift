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
                .background(.background)
                .zIndex(1)
            TextEditor(text: $text)
                .font(.system(size: 22, design: .serif))
                .lineSpacing(8)
                .padding(.horizontal, 18)
                .overlay(alignment: .topLeading) {
                    if text.isEmpty {
                        Text("写下此刻想留下的东西…")
                            .foregroundStyle(.secondary)
                            .padding(.top, 24)
                            .padding(.leading, 24)
                            .allowsHitTesting(false)
                    }
                }
                .onChange(of: selectedCommand) { _, command in
                    guard let command else { return }
                    apply(command)
                    selectedCommand = nil
                }
        }
        .background(.background)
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
