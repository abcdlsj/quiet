import SwiftUI
import QuietShared
import Foundation

public struct QuietComposerView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var attributedText: NSAttributedString
    @State private var selectedRange = NSRange(location: 0, length: 0)
    @State private var typingAttributes: [NSAttributedString.Key: Any]
    @State private var selectedCommand: EditorCommand?
    @State private var isEditorFocused = false
    @State private var historyCommand: EditorCommand?
    @State private var historyToken = 0
    private let bridge: any QuietEditorBridge
    private let onSaveRichText: (String, JSONValue, String) -> Void

    /// Compatibility initializer for callers that only need the plain text
    /// and body projections.
    public init(initialText: String = "", bridge: any QuietEditorBridge = MarkdownEditorBridge(), onSave: @escaping (String, JSONValue) -> Void) {
        self.init(initialText: initialText, initialBody: nil, bridge: bridge) { text, body, _ in
            onSave(text, body)
        }
    }

    /// Rich-text initializer. `body` is the canonical ProseMirror-shaped
    /// document when editing an existing item; Markdown remains the exchange
    /// projection used by export and backup.
    public init(initialText: String = "", initialBody: JSONValue? = nil, bridge: any QuietEditorBridge = MarkdownEditorBridge(), onSave: @escaping (String, JSONValue, String) -> Void) {
        let initialAttributedText: NSAttributedString
        if let initialBody {
            initialAttributedText = QuietRichTextCodec.attributedText(from: initialText, body: initialBody)
        } else {
            initialAttributedText = QuietRichTextCodec.attributedText(from: initialText)
        }
        _attributedText = State(initialValue: initialAttributedText)
        _typingAttributes = State(initialValue: QuietRichTextCodec.defaultTypingAttributes)
        self.bridge = bridge
        self.onSaveRichText = onSave
    }

    public var body: some View {
        VStack(spacing: 0) {
            QuietEditorToolbar(selectedCommand: $selectedCommand, onClose: { dismiss() }, onSave: save)
                .zIndex(1)
            QuietRichTextEditor(
                attributedText: $attributedText,
                selectedRange: $selectedRange,
                typingAttributes: $typingAttributes,
                isFocused: $isEditorFocused,
                historyCommand: historyCommand,
                historyToken: historyToken
            )
                .contentShape(Rectangle())
                .overlay(alignment: .topLeading) {
                    if attributedText.length == 0 {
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
                    selectedCommand = nil
                    apply(command)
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
        .task {
            // A sheet's native window is attached after `onAppear`; retry on
            // the next run-loop turn so the native editor can become first
            // responder on both macOS and iOS.
            await Task.yield()
            isEditorFocused = true
        }
        #if os(iOS)
        .ignoresSafeArea(edges: .bottom)
        #endif
    }

    private func save() {
        let value = QuietRichTextCodec.plainText(from: attributedText)
        guard !value.isEmpty else { return }
        let document = QuietRichTextCodec.document(from: attributedText)
        let markdown = QuietRichTextCodec.markdown(from: attributedText)
        onSaveRichText(value, document, markdown)
        dismiss()
    }

    private func apply(_ command: EditorCommand) {
        if command == .undo || command == .redo {
            historyCommand = command
            historyToken += 1
            isEditorFocused = true
            return
        }
        let result = QuietRichTextCodec.applying(
            command,
            to: attributedText,
            selectedRange: selectedRange,
            typingAttributes: typingAttributes
        )
        attributedText = result.attributedText
        selectedRange = result.selectedRange
        typingAttributes = result.typingAttributes
        isEditorFocused = true
    }
}
