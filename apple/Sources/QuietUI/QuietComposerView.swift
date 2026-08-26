import SwiftUI
import QuietShared
import Foundation

#if os(macOS)
import AppKit
import UniformTypeIdentifiers
#elseif os(iOS)
import PhotosUI
import UniformTypeIdentifiers
#endif

public struct QuietComposerView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var attributedText: NSAttributedString
    @State private var selectedRange = NSRange(location: 0, length: 0)
    @State private var typingAttributes: [NSAttributedString.Key: Any]
    @State private var selectedCommand: EditorCommand?
    @State private var isEditorFocused = false
    @State private var historyCommand: EditorCommand?
    @State private var historyToken = 0
    @State private var attachmentError: String?
    @State private var tables: [String: QuietTable]
    @State private var editingTable: QuietTable?
#if os(iOS)
    @State private var isImagePickerPresented = false
    @State private var selectedPhotoItem: PhotosPickerItem?
#endif
    private let bridge: any QuietEditorBridge
    private let uploadAttachment: ((Data, String, String) async throws -> QuietAttachment)?
    private let onSaveRichText: (String, JSONValue, String) -> Void

    /// Compatibility initializer for callers that only need the plain text
    /// and body projections.
    public init(initialText: String = "", bridge: any QuietEditorBridge = MarkdownEditorBridge(), onSave: @escaping (String, JSONValue) -> Void) {
        self.init(initialText: initialText, initialBody: nil, bridge: bridge, uploadAttachment: nil) { text, body, _ in
            onSave(text, body)
        }
    }

    /// Rich-text initializer. `body` is the canonical ProseMirror-shaped
    /// document when editing an existing item; Markdown remains the exchange
    /// projection used by export and backup.
    public init(initialText: String = "", initialBody: JSONValue? = nil, bridge: any QuietEditorBridge = MarkdownEditorBridge(), uploadAttachment: ((Data, String, String) async throws -> QuietAttachment)? = nil, onSave: @escaping (String, JSONValue, String) -> Void) {
        let initialAttributedText: NSAttributedString
        if let initialBody {
            initialAttributedText = QuietRichTextCodec.attributedText(from: initialText, body: initialBody)
        } else {
            initialAttributedText = QuietRichTextCodec.attributedText(from: initialText)
        }
        _attributedText = State(initialValue: initialAttributedText)
        _typingAttributes = State(initialValue: QuietRichTextCodec.defaultTypingAttributes)
        _tables = State(initialValue: QuietRichTextCodec.tables(from: QuietRichTextCodec.document(from: initialAttributedText)))
        self.bridge = bridge
        self.uploadAttachment = uploadAttachment
        self.onSaveRichText = onSave
    }

    public var body: some View {
        VStack(spacing: 0) {
            QuietEditorToolbar(selectedCommand: $selectedCommand, onClose: { dismiss() }, onImage: chooseImage, onSave: save)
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
        .photosPicker(isPresented: $isImagePickerPresented, selection: $selectedPhotoItem, matching: .images)
        .onChange(of: selectedPhotoItem) { _, item in
            guard let item else { return }
            Task { await loadPhoto(item) }
        }
#endif
        .alert("图片上传失败", isPresented: Binding(
            get: { attachmentError != nil },
            set: { if !$0 { attachmentError = nil } }
        )) {
            Button("好", role: .cancel) { attachmentError = nil }
        } message: {
            Text(attachmentError ?? "请稍后重试")
        }
        .sheet(item: $editingTable) { table in
            QuietTableEditor(table: table) { updated in
                commitTable(updated)
            }
        }
        #if os(iOS)
        .ignoresSafeArea(edges: .bottom)
        #endif
    }

    private func save() {
        let value = QuietRichTextCodec.plainText(from: attributedText)
        guard !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                || QuietRichTextCodec.containsImage(in: attributedText)
                || QuietRichTextCodec.containsTable(in: attributedText) else { return }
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
        if command == .table,
           let tableID = selectedTableID {
            editingTable = tables[tableID]
            isEditorFocused = false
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
        if command == .table,
           let tableID = QuietRichTextCodec.tableID(in: result.attributedText, at: max(0, result.selectedRange.location - 1)) {
            tables[tableID] = QuietRichTextCodec.tables(from: QuietRichTextCodec.document(from: result.attributedText))[tableID]
        }
        isEditorFocused = true
    }

    private var selectedTableID: String? {
        let locations = [selectedRange.location, max(0, selectedRange.location - 1)]
        for location in locations {
            if let id = QuietRichTextCodec.tableID(in: attributedText, at: location) {
                return id
            }
        }
        return nil
    }

    private func commitTable(_ table: QuietTable) {
        tables[table.id] = table
        attributedText = QuietRichTextCodec.updating(table: table, in: attributedText)
        editingTable = nil
        isEditorFocused = true
    }

    private func chooseImage() {
#if os(iOS)
        isImagePickerPresented = true
#elseif os(macOS)
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            let data = try Data(contentsOf: url)
            let type = UTType(filenameExtension: url.pathExtension)
            Task {
                await uploadImage(
                    data: data,
                    filename: url.lastPathComponent,
                    mimeType: type?.preferredMIMEType ?? "image/jpeg"
                )
            }
        } catch {
            attachmentError = error.localizedDescription
        }
#endif
    }

#if os(iOS)
    private func loadPhoto(_ item: PhotosPickerItem) async {
        do {
            guard let data = try await item.loadTransferable(type: Data.self) else {
                throw QuietAttachmentError.unavailable
            }
            let type = item.supportedContentTypes.first ?? .jpeg
            await uploadImage(
                data: data,
                filename: "image-\(UUID().uuidString).\(type.preferredFilenameExtension ?? "jpg")",
                mimeType: type.preferredMIMEType ?? "image/jpeg"
            )
        } catch {
            attachmentError = error.localizedDescription
        }
        selectedPhotoItem = nil
    }
#endif

    private func uploadImage(data: Data, filename: String, mimeType: String) async {
        guard let uploadAttachment else {
            attachmentError = QuietAttachmentError.unavailable.localizedDescription
            return
        }
        do {
            let attachment = try await uploadAttachment(data, filename, mimeType)
            let result = QuietRichTextCodec.applying(
                .image,
                to: attributedText,
                selectedRange: selectedRange,
                typingAttributes: typingAttributes,
                imageAttachment: attachment,
                imageData: data
            )
            attributedText = result.attributedText
            selectedRange = result.selectedRange
            typingAttributes = result.typingAttributes
            isEditorFocused = true
        } catch {
            attachmentError = error.localizedDescription
        }
    }
}
