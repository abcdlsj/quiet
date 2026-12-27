import PhotosUI
import SwiftUI

struct DocumentEditorView: View {
    @Environment(QuietStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    let documentId: String

    @State private var detail: DocumentDetail?
    @State private var isLoading = true
    @State private var showPropertiesSheet = false
    @State private var showPromoteSheet = false
    @State private var showMoveSheet = false
    @State private var showDeleteConfirm = false
    @State private var showPhotoPicker = false
    @State private var showNotePicker = false
    @State private var pickedLink: NoteLink?
    @State private var scrollTop: CGFloat = 0
    @State private var editorGeneration = 0
    @State private var openingLink = false
    @State private var pickOriginalForNextUpload = false
    @State private var selectedPhotoItems: [PhotosPickerItem] = []

    private var breadcrumbTitle: String {
        guard let detail else { return "" }
        if detail.record.kind == .stream {
            return store.settings.effectiveFeedName
        }
        let trail = store.breadcrumbs(for: detail.record.id)
        if trail.count <= 1 {
            return "Pages"
        }
        return trail.dropLast().map(\.displayTitle).joined(separator: " / ")
    }

    var body: some View {
        ZStack {
            QuietPalette.bgCanvas.ignoresSafeArea()

            if isLoading && detail == nil {
                ProgressView()
                    .tint(QuietPalette.inkMuted)
            } else {
                PrewarmedEditorContainer(documentId: documentId)
                    .id(editorGeneration)
                    .ignoresSafeArea(edges: .bottom)
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                Text(breadcrumbTitle)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(QuietPalette.inkSecondary)
                    .lineLimit(1)
            }

            ToolbarItemGroup(placement: .topBarTrailing) {
                if let detail {
                    Button {
                        showPropertiesSheet = true
                    } label: {
                        Image(systemName: "info.circle")
                            .font(.system(size: 16, weight: .regular))
                            .foregroundStyle(QuietPalette.inkSecondary)
                    }
                    .accessibilityLabel("Properties")

                    Menu {
                        Button {
                            showPropertiesSheet = true
                        } label: {
                            Label("Properties & Tags", systemImage: "tag")
                        }

                        CopyNoteLinkButton(id: documentId, kind: detail.record.kind, flushEditor: true)

                        Button {
                            pickOriginalForNextUpload = true
                            showPhotoPicker = true
                        } label: {
                            Label("Insert Original Photo…", systemImage: "photo.badge.plus")
                        }

                        if detail.record.kind == .page {
                            Button {
                                Task { await createChildPage() }
                            } label: {
                                Label("New Subpage", systemImage: "doc.badge.plus")
                            }

                            Button {
                                showMoveSheet = true
                            } label: {
                                Label("Move Page…", systemImage: "folder")
                            }
                        } else {
                            Button {
                                showPromoteSheet = true
                            } label: {
                                Label("Promote to Page…", systemImage: "arrow.up.right.square")
                            }
                        }

                        ShareLink(
                            item: detail.rawMarkdown,
                            subject: Text(detail.record.title.isEmpty ? "Quiet Note" : detail.record.title)
                        ) {
                            Label("Share Markdown", systemImage: "square.and.arrow.up")
                        }

                        Divider()

                        Button(role: .destructive) {
                            showDeleteConfirm = true
                        } label: {
                            Label(
                                detail.record.kind == .page ? "Delete Page" : "Delete",
                                systemImage: "trash"
                            )
                        }
                    } label: {
                        QuietMoreGlyph()
                    }
                    .menuIndicator(.hidden)
                    .accessibilityLabel("More")
                }
            }
        }
        .photosPicker(
            isPresented: $showPhotoPicker,
            selection: $selectedPhotoItems,
            maxSelectionCount: 20,
            matching: .any(of: [.images, .videos])
        )
        .onChange(of: selectedPhotoItems) { _, items in
            guard !items.isEmpty else { return }
            let picked = items
            let useOriginal = pickOriginalForNextUpload || store.settings.uploadOriginalImages
            pickOriginalForNextUpload = false
            selectedPhotoItems = []
            Task {
                for item in picked {
                    await handlePickedPhoto(item, preserveOriginal: useOriginal)
                }
            }
        }
        .onChange(of: showPhotoPicker) { _, presented in
            if !presented && selectedPhotoItems.isEmpty {
                pickOriginalForNextUpload = false
            }
        }
        .sheet(isPresented: $showNotePicker, onDismiss: {
            var result = ["id": documentId]
            result["markdown"] = pickedLink?.markdown
            EditorWebViewPool.shared.execCommand("finishNotePicker", arg: result)
            pickedLink = nil
        }) {
            SearchSheetView(excludingId: documentId, onPick: { pickedLink = $0 })
        }
        .sheet(isPresented: $showPropertiesSheet) {
            if let detail {
                DocumentPropertiesSheet(detail: detail, onBacklink: { openNote(id: $0) }) { updatedTags, updatedTitle in
                    Task {
                        await store.updateDocumentMetadata(
                            id: detail.record.id,
                            title: updatedTitle,
                            tags: updatedTags
                        )
                        await loadDocument()
                    }
                }
            }
        }
        .sheet(isPresented: $showPromoteSheet) {
            if let detail {
                PromoteEntrySheet(record: detail.record) { promoted in
                    showPromoteSheet = false
                    if store.isSearchPresented {
                        // Promotion preserves the document ID. Reload it in place.
                        Task { await loadDocument() }
                        return
                    }
                    dismiss()
                    store.activeTab = .pages
                    store.pagesPath = [.document(id: promoted.id)]
                }
            }
        }
        .sheet(isPresented: $showMoveSheet) {
            if let detail {
                MovePageSheet(pageId: detail.record.id, pageTitle: detail.record.title) { newParentId in
                    Task {
                        await store.movePage(pageId: detail.record.id, newParentId: newParentId)
                        await loadDocument()
                    }
                }
            }
        }
        .confirmationDialog(
            detail?.record.kind == .page ? "Delete this page?" : "Delete this entry?",
            isPresented: $showDeleteConfirm,
            titleVisibility: .visible
        ) {
            Button("Delete", role: .destructive) {
                Task {
                    await store.deleteDocument(id: documentId)
                    dismiss()
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            if let count = detail?.children.count, count > 0 {
                Text("This page and its \(count) nested subpage(s) will be permanently deleted from disk.")
            } else {
                Text("The Markdown file will be permanently removed from disk.")
            }
        }
        .task(id: store.isShowingDocument(documentId)) {
            // Interactive pops can reveal the source before SwiftUI commits its path.
            // Wait for the route to become current so cancelled swipes keep the target.
            guard store.isShowingDocument(documentId) else { return }
            await loadDocument()
        }
        .onDisappear {
            if EditorWebViewPool.shared.activeDocumentID == documentId {
                EditorWebViewPool.shared.flushSave()
            }
            store.flushPendingSyncIfNeeded()
        }
        .onChange(of: store.settings.theme) { _, _ in
            EditorWebViewPool.shared.applyAppearance(settings: store.settings)
        }
        .onChange(of: store.settings.contentFont) { _, _ in
            EditorWebViewPool.shared.applyAppearance(settings: store.settings)
        }
        .onChange(of: store.settings.contentSize) { _, _ in
            EditorWebViewPool.shared.applyAppearance(settings: store.settings)
        }
        .onChange(of: store.settings.contentLeading) { _, _ in
            EditorWebViewPool.shared.applyAppearance(settings: store.settings)
        }
        .onChange(of: store.settings.hideMarkdownTitle) { _, _ in
            EditorWebViewPool.shared.applyAppearance(settings: store.settings)
        }
    }

    private func loadDocument() async {
        guard let client = store.client else { return }
        isLoading = detail == nil
        EditorWebViewPool.shared.applyAppearance(settings: store.settings)

        do {
            let loaded = try await client.readDocument(idOrPath: documentId)
            guard !Task.isCancelled, store.isShowingDocument(documentId) else { return }
            self.detail = loaded
            self.isLoading = false

            EditorWebViewPool.shared.callbacks = EditorBridgeCallbacks(
                onSave: { docId, markdown, title in
                    await store.saveDocumentBody(id: docId, bodyMarkdown: markdown, title: title)
                },
                onPickNote: { showNotePicker = true },
                onOpenSubpage: { openNote(id: $0) },
                onOpenBacklink: { openNote(id: $0) },
                onOpenInternalLink: { href in
                    if let marker = href.range(of: "#quiet=") {
                        openNote(id: String(href[marker.upperBound...]).removingPercentEncoding ?? "")
                    } else {
                        let path = String(href.prefix { $0 != "#" && $0 != "?" })
                        openNote(path: path.removingPercentEncoding ?? path)
                    }
                },
                onOpenExternalLink: { url in
                    openURL(url)
                },
                onTapProperties: {
                    showPropertiesSheet = true
                },
                onTapAddSubpage: {
                    Task { await createChildPage() }
                },
                onPickImage: {
                    showPhotoPicker = true
                }
            )

            EditorWebViewPool.shared.load(detail: loaded, scrollTop: scrollTop)
            // SwiftUI may retain an unchanged destination while another screen
            // borrows the singleton WebView. Reattach it even if the data is equal.
            editorGeneration += 1
            await client.recordRecentView(record: loaded.record)
        } catch {
            isLoading = false
            store.showToast(error.localizedDescription)
        }
    }

    private func openNote(id: String? = nil, path: String? = nil) {
        guard !openingLink, let client = store.client, let key = id ?? path else { return }
        openingLink = true
        Task {
            defer { openingLink = false }
            let pool = EditorWebViewPool.shared
            guard await pool.prepareNavigation(from: documentId),
                  store.isShowingDocument(documentId) else { return }
            let target = try? await client.readDocument(idOrPath: key)
            guard store.isShowingDocument(documentId) else { return }
            guard let target, id == nil || target.record.id == id else {
                store.showToast("Linked note deleted or not synced yet")
                return
            }
            scrollTop = max(0, pool.webView.scrollView.contentOffset.y)
            store.openDocument(target.record.id, kind: target.record.kind)
        }
    }

    private func createChildPage() async {
        guard let created = await store.createPage(title: "Untitled", parentId: documentId) else {
            return
        }
        store.openDocument(created.id, kind: .page)
    }

    private func handlePickedPhoto(_ item: PhotosPickerItem, preserveOriginal: Bool) async {
        let isVideo = item.supportedContentTypes.contains {
            $0.conforms(to: .movie) || $0.conforms(to: .video)
        }
        if isVideo {
            store.showToast("Compressing video…")
            do {
                guard let picked = try await item.loadTransferable(type: PickedMovieFile.self) else {
                    store.showToast("Unable to read video")
                    return
                }
                defer { try? FileManager.default.removeItem(at: picked.url) }
                let compressed = try await VideoCompressor.compressToMP4(sourceURL: picked.url)
                if let uploaded = await store.saveImageAsset(data: compressed.data, ext: "mp4") {
                    EditorWebViewPool.shared.insertAttachment(
                        canonicalSrc: uploaded.relPath,
                        name: compressed.filename,
                        size: VideoCompressor.formatByteSize(compressed.byteSize),
                        ext: "mp4"
                    )
                    QuietHaptics.success()
                }
            } catch {
                store.showToast(error.localizedDescription)
            }
            return
        }
        guard let rawData = try? await item.loadTransferable(type: Data.self) else { return }
        let rawExt = (item.supportedContentTypes.first?.preferredFilenameExtension ?? "jpg").lowercased()
        let origExt = rawExt == "jpeg" ? "jpg" : rawExt
        let (finalData, finalExt): (Data, String) = preserveOriginal
            ? (rawData, origExt)
            : ImageCompressor.compress(data: rawData, originalExt: origExt)
        if let uploaded = await store.saveImageAsset(data: finalData, ext: finalExt) {
            EditorWebViewPool.shared.insertImage(canonicalSrc: uploaded.relPath)
            QuietHaptics.success()
        }
    }
}

// MARK: - Properties & Tags Sheet

struct DocumentPropertiesSheet: View {
    @Environment(QuietStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let detail: DocumentDetail
    let onBacklink: (String) -> Void
    let onCommit: ([String], String?) -> Void

    @State private var tags: [String]
    @State private var newTagText = ""

    init(detail: DocumentDetail, onBacklink: @escaping (String) -> Void,
         onCommit: @escaping ([String], String?) -> Void) {
        self.onBacklink = onBacklink
        self.detail = detail
        self.onCommit = onCommit
        _tags = State(initialValue: detail.record.tags)
    }

    var body: some View {
        NavigationStack {
            List {
                Section("Metadata") {
                    propRow("Created", QuietFormatting.timestamp(detail.record.createdMs))
                    propRow("Updated", QuietFormatting.timestamp(detail.record.updatedMs))
                    propRow("Type", detail.record.kind == .page ? "Page" : store.settings.effectiveFeedName)
                    propRow("Characters", QuietFormatting.count(detail.record.charCount))
                    propRow("File", detail.record.relPath)
                }

                Section("Tags") {
                    if !tags.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(tags, id: \.self) { tag in
                                    QuietBadge(text: tag, removable: true) {
                                        tags.removeAll { $0 == tag }
                                        onCommit(tags, nil)
                                    }
                                }
                            }
                            .padding(.vertical, 2)
                        }
                    }

                    HStack(spacing: 8) {
                        QuietField(placeholder: "Add a tag…", text: $newTagText, onSubmit: addTag)
                        let canAdd = !newTagText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        Button("Add") { addTag() }
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(canAdd ? QuietPalette.inkPrimary : QuietPalette.inkMuted)
                            .disabled(!canAdd)
                            .buttonStyle(.plain)
                            .frame(minWidth: 44, minHeight: 40)
                            .contentShape(Rectangle())
                    }
                    .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 12))

                    let suggestions = store.knownTags.filter { !tags.contains($0) }.prefix(8)
                    if !suggestions.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(Array(suggestions), id: \.self) { tag in
                                    Button {
                                        tags.append(tag)
                                        onCommit(tags, nil)
                                    } label: {
                                        QuietBadge(text: "+ \(tag)", color: QuietBadgeColor.forTag(tag))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                }

                if !detail.backlinks.isEmpty {
                    Section("Backlinks (\(detail.backlinks.count))") {
                        ForEach(detail.backlinks) { link in
                            Button {
                                dismiss()
                                onBacklink(link.sourceId)
                            } label: {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(link.displayTitle)
                                        .font(.system(size: 15, weight: .medium))
                                        .foregroundStyle(QuietPalette.inkPrimary)
                                    if !link.contextLine.isEmpty {
                                        Text(link.contextLine)
                                            .font(.system(size: 12))
                                            .foregroundStyle(QuietPalette.inkSecondary)
                                            .lineLimit(2)
                                    }
                                }
                            }
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(QuietPalette.bgSurface)
            .navigationTitle("Properties")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .foregroundStyle(QuietPalette.inkPrimary)
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private func propRow(_ label: String, _ value: String) -> some View {
        HStack(spacing: 8) {
            Text(label)
                .font(.system(size: 14))
                .foregroundStyle(QuietPalette.inkSecondary)
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
            Spacer(minLength: 8)
            Text(value)
                .font(.system(size: 13))
                .monospacedDigit()
                .foregroundStyle(QuietPalette.inkPrimary)
                .multilineTextAlignment(.trailing)
                .lineLimit(2)
        }
    }

    private func addTag() {
        let trimmed = newTagText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if !tags.contains(trimmed) {
            tags.append(trimmed)
            onCommit(tags, nil)
        }
        newTagText = ""
    }
}

// MARK: - Promote Thread Entry Sheet

struct PromoteEntrySheet: View {
    @Environment(QuietStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let record: DocumentRecord
    let onPromoted: (DocumentRecord) -> Void

    @State private var title: String
    @State private var selectedParentId: String? = nil
    @State private var isSubmitting = false

    init(record: DocumentRecord, onPromoted: @escaping (DocumentRecord) -> Void) {
        self.record = record
        self.onPromoted = onPromoted
        let defaultTitle = record.title.isEmpty
            ? String(record.excerpt.split(separator: "\n").first?.prefix(36) ?? "")
            : record.title
        _title = State(initialValue: defaultTitle)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Page Title") {
                    QuietField(placeholder: "Enter a page title", text: $title, autocapitalize: true)
                        .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
                }

                Section("Destination") {
                    Button {
                        selectedParentId = nil
                    } label: {
                        HStack {
                            Label("Top-level Pages", systemImage: "doc.on.doc")
                                .foregroundStyle(QuietPalette.inkPrimary)
                            Spacer()
                            if selectedParentId == nil {
                                Image(systemName: "checkmark")
                                    .foregroundStyle(QuietPalette.inkPrimary)
                            }
                        }
                    }

                    ForEach(flattenedPages(store.pageTree, depth: 0), id: \.node.id) { entry in
                        Button {
                            selectedParentId = entry.node.id
                        } label: {
                            HStack {
                                Text(entry.node.displayTitle)
                                    .foregroundStyle(QuietPalette.inkPrimary)
                                    .padding(.leading, CGFloat(entry.depth) * 16)
                                Spacer()
                                if selectedParentId == entry.node.id {
                                    Image(systemName: "checkmark")
                                        .foregroundStyle(QuietPalette.inkPrimary)
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Promote to Page")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Promote") {
                        Task {
                            isSubmitting = true
                            if let promoted = await store.promoteThreadEntry(
                                streamId: record.id,
                                title: title,
                                parentId: selectedParentId
                            ) {
                                onPromoted(promoted)
                            }
                            isSubmitting = false
                        }
                    }
                    .disabled(isSubmitting)
                    .fontWeight(.semibold)
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
}

// MARK: - Move Page Sheet

struct MovePageSheet: View {
    @Environment(QuietStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let pageId: String
    let pageTitle: String
    let onMove: (String?) -> Void

    var body: some View {
        NavigationStack {
            List {
                Button {
                    onMove(nil)
                    dismiss()
                } label: {
                    Label("Top-level Pages", systemImage: "folder")
                        .foregroundStyle(QuietPalette.inkPrimary)
                }

                ForEach(flattenedPages(store.pageTree, depth: 0, excludingSubtreeOf: pageId), id: \.node.id) { entry in
                    Button {
                        onMove(entry.node.id)
                        dismiss()
                    } label: {
                        HStack {
                            Image(systemName: entry.node.children.isEmpty ? "doc.text" : "doc.on.doc")
                                .font(.system(size: 13))
                                .foregroundStyle(QuietPalette.inkSecondary)
                            Text(entry.node.displayTitle)
                                .foregroundStyle(QuietPalette.inkPrimary)
                        }
                        .padding(.leading, CGFloat(entry.depth) * 18)
                    }
                }
            }
            .navigationTitle("Move “\(pageTitle.isEmpty ? "Untitled" : pageTitle)”")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
}

private struct FlattenedPageEntry {
    let node: PageTreeNode
    let depth: Int
}

private func flattenedPages(
    _ nodes: [PageTreeNode],
    depth: Int,
    excludingSubtreeOf excludedId: String? = nil
) -> [FlattenedPageEntry] {
    var out: [FlattenedPageEntry] = []
    for node in nodes {
        if node.id == excludedId { continue }
        out.append(FlattenedPageEntry(node: node, depth: depth))
        out.append(contentsOf: flattenedPages(node.children, depth: depth + 1, excludingSubtreeOf: excludedId))
    }
    return out
}
