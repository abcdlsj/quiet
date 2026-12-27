import PhotosUI
import SwiftUI

private struct AttachedCaptureImage: Identifiable {
    let id = UUID()
    let relPath: String
    let thumbnail: UIImage
    var isVideo: Bool = false
    var displayName: String = ""
    var sizeLabel: String = ""
}

/// Native iOS half-sheet Quick Capture (`docs/DESIGN.md` §7.4).
/// Launches immediately with keyboard active while preserving the underlying
/// timeline's scroll position untouched.
struct QuickCaptureSheet: View {
    @Environment(QuietStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    @State private var titleText = ""
    @State private var bodyText = ""
    @State private var showTitleField = false
    @State private var tags: [String] = []
    @State private var showTagInput = false
    @State private var pendingTag = ""
    @State private var attachments: [AttachedCaptureImage] = []
    @State private var selectedPhotos: [PhotosPickerItem] = []
    @State private var uploadOriginal = false
    @State private var isSaving = false

    @StateObject private var editor = CaptureTextView()
    @State private var showNotePicker = false
    @State private var pickedLink: NoteLink?
    @State private var insertionRange: NSRange?
    @State private var started = false
    @FocusState private var isTagFocused: Bool

    private var canSubmit: Bool {
        !bodyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty
    }

    var body: some View {
        VStack(spacing: 0) {
            // Top bar
            HStack {
                Button {
                    dismiss()
                } label: {
                    Text("Cancel")
                        .font(.system(size: 15))
                        .foregroundStyle(QuietPalette.inkSecondary)
                        .padding(.vertical, 6)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                Spacer()

                Text("New Entry")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(QuietPalette.inkPrimary)

                Spacer()

                Button {
                    Task { await submit() }
                } label: {
                    Text(isSaving ? "Saving…" : "Save")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(canSubmit ? QuietPalette.fabInk : QuietPalette.inkMuted)
                        .padding(.horizontal, 15)
                        .frame(height: 30)
                        .background(
                            Capsule(style: .continuous)
                                .fill(canSubmit ? QuietPalette.fabBg : QuietPalette.bgActive)
                        )
                        .contentShape(Capsule(style: .continuous))
                        .animation(.easeOut(duration: 0.15), value: canSubmit)
                }
                .disabled(!canSubmit || isSaving)
                .buttonStyle(QuietScaleButtonStyle())
            }
            .padding(.horizontal, 18)
            .padding(.top, 16)
            .padding(.bottom, 10)

            Rectangle()
                .fill(QuietPalette.hairline)
                .frame(height: 0.5)

            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    if showTitleField {
                        TextField("Title (optional)", text: $titleText)
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(QuietPalette.inkPrimary)
                            .padding(.top, 4)
                    }

                    ZStack(alignment: .topLeading) {
                        if bodyText.isEmpty {
                            Text("Write a thought…")
                                .font(store.settings.contentFont.swiftUIFont(size: CGFloat(store.settings.contentSize)))
                                .foregroundStyle(QuietPalette.inkMuted)
                                .padding(.top, 8)
                                .padding(.leading, 5)
                                .allowsHitTesting(false)
                        }

                        CaptureEditor(view: editor, settings: store.settings, text: $bodyText)
                            .frame(maxWidth: .infinity, minHeight: 136, alignment: .topLeading)
                    }

                    if !attachments.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(attachments) { item in
                                    ZStack(alignment: .topTrailing) {
                                        QuietPalette.bgSurface
                                            .overlay {
                                                Image(uiImage: item.thumbnail)
                                                    .resizable()
                                                    .scaledToFill()
                                            }
                                            .clipped()
                                            .frame(width: 72, height: 72)
                                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))

                                        Button {
                                            attachments.removeAll { $0.id == item.id }
                                        } label: {
                                            Image(systemName: "xmark.circle.fill")
                                                .font(.system(size: 16))
                                                .foregroundStyle(.white)
                                                .shadow(radius: 2)
                                        }
                                        .offset(x: 4, y: -4)
                                    }
                                }
                            }
                            .padding(.vertical, 6)
                            .padding(.trailing, 6)
                        }
                    }

                    if !tags.isEmpty || showTagInput {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(tags, id: \.self) { tag in
                                    QuietBadge(text: tag, removable: true) {
                                        tags.removeAll { $0 == tag }
                                    }
                                }

                                if showTagInput {
                                    TextField("tag", text: $pendingTag)
                                        .font(.system(size: 13))
                                        .textInputAutocapitalization(.never)
                                        .autocorrectionDisabled()
                                        .foregroundStyle(QuietPalette.inkPrimary)
                                        .tint(QuietPalette.inkPrimary)
                                        .frame(width: 96)
                                        .padding(.horizontal, 9)
                                        .frame(height: 28)
                                        .quietFieldChrome(isFocused: isTagFocused, cornerRadius: 7)
                                        .focused($isTagFocused)
                                        .onSubmit { commitPendingTag() }
                                }
                            }
                        }
                    }

                    // Quick tag suggestions from existing workspace tags
                    let suggestions = store.knownTags.filter { !tags.contains($0) }.prefix(6)
                    if showTagInput && !suggestions.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(Array(suggestions), id: \.self) { tag in
                                    Button {
                                        QuietHaptics.lightImpact()
                                        tags.append(tag)
                                    } label: {
                                        QuietBadge(text: "+ \(tag)", color: QuietBadgeColor.forTag(tag))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 18)
                .padding(.top, 10)
                .padding(.bottom, 16)
            }

            Rectangle()
                .fill(QuietPalette.hairline)
                .frame(height: 0.5)

            // Bottom quick action strip pinned right above keyboard
            HStack(spacing: 2) {
                Button {
                    QuietHaptics.lightImpact()
                    withAnimation(.easeOut(duration: 0.16)) {
                        showTitleField.toggle()
                    }
                } label: {
                    Image(systemName: "textformat.size")
                        .font(.system(size: 15, weight: .medium))
                }
                .buttonStyle(QuietIconButtonStyle(size: 36, isActive: showTitleField))
                .accessibilityLabel("Toggle optional title")

                Button {
                    QuietHaptics.lightImpact()
                    withAnimation(.easeOut(duration: 0.16)) {
                        showTagInput.toggle()
                        if showTagInput { isTagFocused = true }
                    }
                } label: {
                    Image(systemName: "number")
                        .font(.system(size: 15, weight: .medium))
                }
                .buttonStyle(QuietIconButtonStyle(size: 36, isActive: showTagInput || !tags.isEmpty))
                .accessibilityLabel("Add tags")

                Button {
                    insertionRange = editor.selectedRange
                    showNotePicker = true
                } label: {
                    Image(systemName: "link")
                        .font(.system(size: 15, weight: .medium))
                }
                .buttonStyle(QuietIconButtonStyle(size: 36))
                .accessibilityLabel("Insert note link")

                PhotosPicker(
                    selection: $selectedPhotos,
                    maxSelectionCount: 20,
                    matching: .any(of: [.images, .videos])
                ) {
                    Image(systemName: "photo")
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(QuietPalette.inkSecondary)
                        .frame(width: 36, height: 36)
                        .contentShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                }
                .accessibilityLabel("Attach photo or video")

                Button {
                    QuietHaptics.lightImpact()
                    uploadOriginal.toggle()
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: uploadOriginal ? "checkmark.square.fill" : "square")
                            .font(.system(size: 13.5, weight: .medium))
                            .foregroundStyle(uploadOriginal ? QuietPalette.inkPrimary : QuietPalette.inkMuted)
                        Text("Original")
                            .font(.system(size: 12.5, weight: uploadOriginal ? .medium : .regular))
                            .foregroundStyle(uploadOriginal ? QuietPalette.inkPrimary : QuietPalette.inkSecondary)
                    }
                    .padding(.horizontal, 8)
                    .frame(height: 36)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Upload original photo quality")
                .accessibilityValue(uploadOriginal ? "Checked" : "Unchecked")

                Spacer()

                Text("\(QuietFormatting.count(bodyText.count)) chars")
                    .font(.system(size: 12))
                    .monospacedDigit()
                    .foregroundStyle(QuietPalette.inkMuted)
            }
            .padding(.leading, 10)
            .padding(.trailing, 18)
            .padding(.vertical, 4)
            .background(QuietPalette.bgSurface)
        }
        .background(QuietPalette.bgCanvas)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(20)
        .sheet(isPresented: $showNotePicker, onDismiss: {
            editor.becomeFirstResponder()
            if let insertionRange { editor.selectedRange = insertionRange }
            if let pickedLink { editor.insertNote(pickedLink) }
            pickedLink = nil
        }) {
            SearchSheetView(onPick: { pickedLink = $0 })
        }
        .onAppear {
            guard !started else { return }
            started = true
            uploadOriginal = store.settings.uploadOriginalImages
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
                editor.becomeFirstResponder()
                if let reference = store.captureReference {
                    editor.insertNote(reference)
                    editor.insertText(" ")
                }
            }
        }
        .onChange(of: selectedPhotos) { _, items in
            guard !items.isEmpty else { return }
            let picked = items
            selectedPhotos = []
            Task {
                for item in picked {
                    await attachPhoto(item)
                }
            }
        }
    }

    private func commitPendingTag() {
        let clean = pendingTag.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        if !clean.isEmpty && !tags.contains(clean) {
            tags.append(clean)
        }
        pendingTag = ""
    }

    private func attachPhoto(_ item: PhotosPickerItem) async {
        let isVideo = item.supportedContentTypes.contains {
            $0.conforms(to: .movie) || $0.conforms(to: .video)
        }
        if isVideo {
            store.showToast("Compressing video…")
            do {
                guard let picked = try await item.loadTransferable(type: PickedMovieFile.self) else { return }
                defer { try? FileManager.default.removeItem(at: picked.url) }
                let compressed = try await VideoCompressor.compressToMP4(sourceURL: picked.url)
                if let uploaded = await store.saveImageAsset(data: compressed.data, ext: "mp4") {
                    let thumb = compressed.thumbnail ?? UIImage(systemName: "video.fill") ?? UIImage()
                    attachments.append(
                        AttachedCaptureImage(
                            relPath: uploaded.relPath,
                            thumbnail: thumb,
                            isVideo: true,
                            displayName: compressed.filename,
                            sizeLabel: VideoCompressor.formatByteSize(compressed.byteSize)
                        )
                    )
                    QuietHaptics.lightImpact()
                }
            } catch {
                store.showToast(error.localizedDescription)
            }
            return
        }
        guard let rawData = try? await item.loadTransferable(type: Data.self),
              let uiImage = UIImage(data: rawData)
        else { return }
        let rawExt = (item.supportedContentTypes.first?.preferredFilenameExtension ?? "jpg").lowercased()
        let origExt = rawExt == "jpeg" ? "jpg" : rawExt
        let (finalData, finalExt): (Data, String) = uploadOriginal
            ? (rawData, origExt)
            : ImageCompressor.compress(data: rawData, originalExt: origExt)
        if let uploaded = await store.saveImageAsset(data: finalData, ext: finalExt) {
            attachments.append(AttachedCaptureImage(relPath: uploaded.relPath, thumbnail: uiImage))
            QuietHaptics.lightImpact()
        }
    }

    private func submit() async {
        commitPendingTag()
        var finalBody = editor.markdown.trimmingCharacters(in: .whitespacesAndNewlines)
        if !attachments.isEmpty {
            let mdMedia = attachments.map { item -> String in
                if item.isVideo {
                    let titlePart = item.sizeLabel.isEmpty ? "" : " \"\(item.sizeLabel)\""
                    let name = item.displayName.isEmpty ? "recording.mp4" : item.displayName
                    return "[\(name)](\(item.relPath)\(titlePart))"
                }
                return "![](\(item.relPath))"
            }.joined(separator: "\n\n")
            finalBody = finalBody.isEmpty ? mdMedia : "\(finalBody)\n\n\(mdMedia)"
        }
        guard !finalBody.isEmpty else { return }

        isSaving = true
        let created = await store.addThreadEntry(
            content: finalBody,
            title: titleText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : titleText,
            tags: tags
        )
        isSaving = false
        if created != nil {
            dismiss()
        }
    }
}
