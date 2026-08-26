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
    @State private var latestValue: QuietEditorValue
    @State private var selectedCommand: EditorCommand?
    @State private var attachmentError: String?
    @State private var editorError: String?
    @StateObject private var editorController: QuietWebEditorController
    private let initialText: String
    private let initialBody: JSONValue?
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
        if let initialBody {
            _latestValue = State(initialValue: QuietEditorValue(
                body: initialBody,
                plainText: bridge.plainText(from: initialBody),
                markdown: ""
            ))
        } else {
            _latestValue = State(initialValue: QuietEditorValue(
                body: bridge.document(from: initialText),
                plainText: initialText,
                markdown: initialText
            ))
        }
        self.initialText = initialText
        self.initialBody = initialBody
        self.bridge = bridge
        self.uploadAttachment = uploadAttachment
        self.onSaveRichText = onSave
        _editorController = StateObject(wrappedValue: QuietWebEditorController())
    }

    public var body: some View {
        VStack(spacing: 0) {
            QuietEditorToolbar(
                selectedCommand: $selectedCommand,
                onClose: { dismiss() },
                onImage: chooseImage,
                onTable: { columns, rows in
                    editorController.insertTable(rows: rows, columns: columns)
                },
                onSave: save
            )
                .zIndex(1)
            QuietWebEditor(
                initialBody: initialBody,
                initialMarkdown: initialBody == nil ? initialText : nil,
                initialText: initialText,
                token: ProcessInfo.processInfo.environment["QUIET_TOKEN"],
                baseURL: ProcessInfo.processInfo.environment["QUIET_SERVER"] ?? "http://127.0.0.1:8080",
                controller: editorController,
                onChange: { value in latestValue = value },
                onError: { editorError = $0 }
            )
                .contentShape(Rectangle())
                .frame(maxWidth: QuietLayout.writingColumn, maxHeight: .infinity, alignment: .topLeading)
                .layoutPriority(1)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .padding(.horizontal, QuietLayout.contentPadding)
                .padding(.top, 32)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.quietPaper)
        .contentShape(Rectangle())
        .onChange(of: selectedCommand) { _, command in
            guard let command else { return }
            selectedCommand = nil
            editorController.perform(command)
        }
        .onAppear {
            editorController.focus()
        }
        .task {
            await Task.yield()
            editorController.focus()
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
        .alert("编辑器错误", isPresented: Binding(
            get: { editorError != nil },
            set: { if !$0 { editorError = nil } }
        )) {
            Button("好", role: .cancel) { editorError = nil }
        } message: {
            Text(editorError ?? "请稍后重试")
        }
        #if os(iOS)
        .ignoresSafeArea(edges: .bottom)
        #endif
    }

    private func save() {
        guard !latestValue.plainText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                || containsImage(in: latestValue.body) else { return }
        onSaveRichText(latestValue.plainText, latestValue.body, latestValue.markdown)
        dismiss()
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
            editorController.insertImage(
                source: attachmentSource(for: attachment),
                id: attachment.id,
                alt: filename,
                title: filename,
                previewBase64: data.count <= 8 * 1024 * 1024 ? data.base64EncodedString() : nil,
                previewMimeType: data.count <= 8 * 1024 * 1024 ? mimeType : nil
            )
            editorController.focus()
        } catch {
            attachmentError = error.localizedDescription
        }
    }

    private func attachmentSource(for attachment: QuietAttachment) -> String {
        let path = attachment.url ?? "/v1/attachments/\(attachment.id)"
        if path.hasPrefix("http://") || path.hasPrefix("https://") || path.hasPrefix("data:") {
            return path
        }
        let base = URL(string: ProcessInfo.processInfo.environment["QUIET_SERVER"] ?? "http://127.0.0.1:8080")!
        return URL(string: path, relativeTo: base)?.absoluteString ?? path
    }

    private func containsImage(in value: JSONValue) -> Bool {
        switch value {
        case .object(let object):
            if case .string("image")? = object["type"] { return true }
            return object.values.contains { containsImage(in: $0) }
        case .array(let values):
            return values.contains { containsImage(in: $0) }
        case .string, .number, .bool, .null:
            return false
        }
    }
}
