import SwiftUI
import QuietShared

public struct QuietComposerView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var selectedCommand: EditorCommand?
    @FocusState private var isEditorFocused: Bool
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
            TextEditor(text: $text)
                .font(.system(size: 22, design: .serif))
                .foregroundColor(Color.quietInk)
                .lineSpacing(8)
                .scrollContentBackground(.hidden)
                .background(Color.clear)
                .focused($isEditorFocused)
                // Keep the editor itself as the hit-test surface. The
                // placeholder is an overlay below and cannot swallow taps.
                .contentShape(Rectangle())
                .overlay(alignment: .topLeading) {
                    if text.isEmpty {
                        Text("写下此刻想留下的东西…")
                            .font(.system(size: 22, design: .serif))
                            .foregroundStyle(Color.quietMuted)
                            .padding(.top, QuietLayout.editorTextInsetTop)
                            .padding(.leading, QuietLayout.editorTextInsetLeading)
                            .allowsHitTesting(false)
                    }
                }
                .frame(maxWidth: QuietLayout.writingColumn, maxHeight: .infinity, alignment: .topLeading)
                .layoutPriority(1)
                .onChange(of: selectedCommand) { _, command in
                    guard let command else { return }
                    apply(command)
                    selectedCommand = nil
                    isEditorFocused = true
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .padding(.horizontal, QuietLayout.contentPadding)
                .padding(.top, 32)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.quietPaper)
        .contentShape(Rectangle())
        .onAppear {
            // A new sheet should be ready for typing immediately. This also
            // avoids relying on a platform-specific first-click focus quirk.
            isEditorFocused = true
        }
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
