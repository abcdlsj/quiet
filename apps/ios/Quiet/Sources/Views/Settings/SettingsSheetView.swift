import SwiftUI
import UniformTypeIdentifiers

/// Calm Settings sheet mirroring Quiet Desktop (`settings-light.jpg`):
/// Appearance, Feed Name, Typography with live bilingual preview, and Workspace tools.
struct SettingsSheetView: View {
    @Environment(QuietStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    @State private var showFileImporter = false
    @State private var showQRScanner = false
    @State private var showPairingInput = false
    @State private var showManualSyncForm = false
    @State private var pairingURI = ""
    @State private var syncDraft = S3SyncConfig.emptyR2()
    @State private var customFeedName = ""

    var body: some View {
        @Bindable var settings = store.settings

        NavigationStack {
            List {
                // Appearance
                Section("Appearance") {
                    Picker("Theme", selection: $settings.theme) {
                        ForEach(QuietThemeMode.allCases) { mode in
                            Text(mode.label).tag(mode)
                        }
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(QuietPalette.bgElevated)

                    VStack(alignment: .leading, spacing: 8) {
                        Text("Feed Name")
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(QuietPalette.inkPrimary)
                        HStack(spacing: 8) {
                            let isDefault = settings.effectiveFeedName == "Thread"
                            Button {
                                QuietHaptics.selectionChanged()
                                settings.feedName = "Thread"
                                customFeedName = "Thread"
                            } label: {
                                Text("Thread")
                                    .font(.system(size: 13, weight: isDefault ? .semibold : .regular))
                                    .foregroundStyle(isDefault ? QuietPalette.inkPrimary : QuietPalette.inkSecondary)
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 6)
                                    .background(
                                        RoundedRectangle(cornerRadius: 7, style: .continuous)
                                            .fill(isDefault ? QuietPalette.bgActive : QuietPalette.bgSurface)
                                    )
                            }
                            .buttonStyle(.plain)

                            TextField("Custom name…", text: $customFeedName)
                                .font(.system(size: 13.5))
                                .textFieldStyle(.plain)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(
                                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                                        .fill(QuietPalette.bgSurface)
                                )
                                .onSubmit {
                                    let trimmed = customFeedName.trimmingCharacters(in: .whitespacesAndNewlines)
                                    settings.feedName = trimmed.isEmpty ? "Thread" : trimmed
                                }
                        }
                    }
                    .padding(.vertical, 4)

                    Toggle(isOn: $settings.hideMarkdownTitle) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Hide Markdown Title")
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(QuietPalette.inkPrimary)
                            Text("Hide the leading # heading in the body since the title is shown above.")
                                .font(.system(size: 12))
                                .foregroundStyle(QuietPalette.inkSecondary)
                        }
                    }
                    .tint(QuietPalette.inkPrimary)
                }

                // Typography
                Section("Typography") {
                    Picker("Content Font", selection: $settings.contentFont) {
                        ForEach(QuietContentFont.allCases) { font in
                            Text(font.label).tag(font)
                        }
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text("Content Size")
                                .font(.system(size: 14))
                            Spacer()
                            Text("\(Int(settings.contentSize))pt")
                                .font(.system(size: 13))
                                .monospacedDigit()
                                .foregroundStyle(QuietPalette.inkSecondary)
                        }
                        Slider(value: $settings.contentSize, in: 14...22, step: 1)
                            .tint(QuietPalette.inkPrimary)
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text("Line Height")
                                .font(.system(size: 14))
                            Spacer()
                            Text(String(format: "%.2f", settings.contentLeading))
                                .font(.system(size: 13))
                                .monospacedDigit()
                                .foregroundStyle(QuietPalette.inkSecondary)
                        }
                        Slider(value: $settings.contentLeading, in: 1.45...2.10, step: 0.05)
                            .tint(QuietPalette.inkPrimary)
                    }

                    // Live multilingual typography preview (Chinese + English + Japanese simultaneously)
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Preview · 预览 · プレビュー")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(QuietPalette.inkSecondary)
                        ForEach(Self.typographyPreviewLines, id: \.self) { line in
                            Text(line)
                                .font(settings.contentFont.swiftUIFont(size: CGFloat(settings.contentSize)))
                                .lineSpacing(max(2, CGFloat(settings.contentSize) * CGFloat(settings.contentLeading - 1.25)))
                                .foregroundStyle(QuietPalette.inkPrimary)
                        }
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(QuietPalette.bgSurface)
                    )
                    .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))

                    Button("Reset Typography to Defaults") {
                        QuietHaptics.lightImpact()
                        settings.resetTypography()
                    }
                    .font(.system(size: 14))
                    .foregroundStyle(QuietPalette.inkSecondary)
                }

                // Sync (Cloudflare R2 / S3)
                Section("Sync · Cloudflare R2 / S3") {
                    if let status = store.syncStatus, status.configured {
                        statRow("Bucket", "\(status.provider?.uppercased() ?? "R2") · \(status.bucket ?? "")")
                        statRow("Encryption", status.encrypted ? "E2EE On" : "Off")
                        statRow("Media", status.mediaPolicy.label)
                        statRow("Tracked", "\(status.trackedFiles) files · \(status.cachedAssets)/\(status.remoteAssets) imgs")
                        if let ms = status.lastSyncMs {
                            statRow("Last Sync", QuietFormatting.shortDate(ms))
                        }
                        if let err = status.lastError {
                            Text("Last error: \(err)")
                                .font(.system(size: 12))
                                .foregroundStyle(.red)
                        }

                        Button {
                            Task { await store.syncNow() }
                        } label: {
                            HStack {
                                Label("Sync Now", systemImage: "arrow.triangle.2.circlepath")
                                    .foregroundStyle(QuietPalette.inkPrimary)
                                Spacer()
                                if store.isSyncing {
                                    ProgressView().controlSize(.small)
                                }
                            }
                        }
                        .disabled(store.isSyncing)

                        Button(role: .destructive) {
                            Task { await store.clearSyncConfig() }
                        } label: {
                            Label("Disconnect Sync", systemImage: "link.badge.plus")
                        }
                    } else {
                        Text("Pair with Quiet Desktop via QR code or configure a Cloudflare R2 / S3 bucket. Images stream on demand with a 1 GB LRU cache.")
                            .font(.system(size: 12.5))
                            .foregroundStyle(QuietPalette.inkSecondary)

                        Button {
                            showQRScanner = true
                        } label: {
                            Label("Scan Pairing QR Code", systemImage: "qrcode.viewfinder")
                                .foregroundStyle(QuietPalette.inkPrimary)
                        }

                        Button {
                            showPairingInput.toggle()
                        } label: {
                            Label("Paste Pairing URI…", systemImage: "doc.on.clipboard")
                                .foregroundStyle(QuietPalette.inkPrimary)
                        }

                        if showPairingInput {
                            VStack(alignment: .leading, spacing: 8) {
                                SecureField("quiet-sync://v1/...", text: $pairingURI)
                                    .font(.system(size: 13))
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                                Button("Import & Sync") {
                                    let trimmed = pairingURI.trimmingCharacters(in: .whitespacesAndNewlines)
                                    guard !trimmed.isEmpty else { return }
                                    Task {
                                        if await store.importSyncPairing(uri: trimmed) {
                                            pairingURI = ""
                                            showPairingInput = false
                                        }
                                    }
                                }
                                .font(.system(size: 13.5, weight: .semibold))
                            }
                            .padding(.vertical, 4)
                        }

                        Button {
                            showManualSyncForm.toggle()
                        } label: {
                            Label(
                                showManualSyncForm ? "Hide Manual R2 / S3 Setup" : "Configure R2 / S3 Manually…",
                                systemImage: "slider.horizontal.3"
                            )
                            .foregroundStyle(QuietPalette.inkSecondary)
                        }

                        if showManualSyncForm {
                            TextField("Endpoint (https://<acct>.r2.cloudflarestorage.com)", text: $syncDraft.endpoint)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .font(.system(size: 13))
                            TextField("Bucket", text: $syncDraft.bucket)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .font(.system(size: 13))
                            TextField("Region (auto)", text: $syncDraft.region)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .font(.system(size: 13))
                            TextField("Access Key ID", text: $syncDraft.accessKeyId)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .font(.system(size: 13))
                            SecureField("Secret Access Key", text: $syncDraft.secretAccessKey)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .font(.system(size: 13))
                            Button("Save & Sync") {
                                Task {
                                    if await store.saveSyncConfig(syncDraft) {
                                        showManualSyncForm = false
                                        await store.syncNow()
                                    }
                                }
                            }
                            .font(.system(size: 14, weight: .semibold))
                        }
                    }
                }

                // Workspace
                Section("Workspace") {
                    if store.isUbiquitousWorkspace {
                        VStack(alignment: .leading, spacing: 4) {
                            Label("iCloud Drive Folder Detected", systemImage: "icloud")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(QuietPalette.inkPrimary)
                            Text("Quiet stores its SQLite index outside this folder for safety. Long-press the folder in the Files app and enable “Keep Downloaded” (iOS 18+) for reliable offline access.")
                                .font(.system(size: 12))
                                .foregroundStyle(QuietPalette.inkSecondary)
                        }
                        .padding(.vertical, 4)
                    }
                    if let stats = store.stats {
                        statRow("Location", URL(fileURLWithPath: stats.workspacePath).lastPathComponent)
                        statRow(settings.effectiveFeedName, QuietFormatting.count(stats.streamCount))
                        statRow("Pages", QuietFormatting.count(stats.pageCount))
                        statRow("Characters", QuietFormatting.count(stats.totalChars))
                        statRow("FTS5 Index", QuietFormatting.byteSize(stats.indexBytes))
                    }

                    Button {
                        showFileImporter = true
                    } label: {
                        Label("Import Markdown from Files…", systemImage: "doc.badge.plus")
                            .foregroundStyle(QuietPalette.inkPrimary)
                    }

                    if settings.workspaceBookmark != nil {
                        Button {
                            Task { await store.resetToLocalWorkspace() }
                        } label: {
                            Label("Switch Back to Local Workspace", systemImage: "internaldrive")
                                .foregroundStyle(QuietPalette.inkSecondary)
                        }
                    }

                    Button {
                        Task { await store.rebuildIndex() }
                    } label: {
                        HStack {
                            Label("Rebuild Search Index", systemImage: "arrow.triangle.2.circlepath")
                                .foregroundStyle(QuietPalette.inkPrimary)
                            Spacer()
                            if store.isReindexing {
                                ProgressView()
                                    .controlSize(.small)
                            }
                        }
                    }
                    .disabled(store.isReindexing)

                    Button {
                        Task { await store.loadSampleData() }
                    } label: {
                        Label("Add Sample Notes & Pages", systemImage: "books.vertical")
                            .foregroundStyle(QuietPalette.inkSecondary)
                    }
                }

                Section("About") {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Quiet for iOS · v0.5.3")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(QuietPalette.inkPrimary)
                        Text("Local-first Markdown writing & knowledge system powered by Rust Core, SQLite FTS5, and Tiptap.")
                            .font(.system(size: 12.5))
                            .foregroundStyle(QuietPalette.inkSecondary)
                    }
                    .padding(.vertical, 2)
                }
            }
            .scrollContentBackground(.hidden)
            .background(QuietPalette.bgSurface)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .fontWeight(.semibold)
                        .foregroundStyle(QuietPalette.inkPrimary)
                }
            }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .onAppear {
            customFeedName = settings.effectiveFeedName
            Task { await store.refreshSyncStatus() }
        }
        .sheet(isPresented: $showFileImporter) {
            MarkdownFilePicker { urls in
                Task {
                    let imported = await store.importMarkdownFiles(from: urls)
                    if imported.count == 1, let first = imported.first {
                        dismiss()
                        store.activeTab = .pages
                        store.pagesPath = [.document(id: first.id)]
                    }
                }
            }
        }
        .sheet(isPresented: $showQRScanner) {
            SyncQRScannerSheet { uri in
                Task {
                    if await store.importSyncPairing(uri: uri) {
                        dismiss()
                    }
                }
            }
        }
    }

    private static let typographyPreviewLines: [String] = [
        "我在年青时候也曾经做过许多梦，后来大半忘却了，但自己也并不以为可惜。",
        "It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.",
        "吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。",
    ]

    private func statRow(_ label: String, _ value: String) -> some View {
        HStack {
            Text(label)
                .font(.system(size: 14))
                .foregroundStyle(QuietPalette.inkSecondary)
            Spacer()
            Text(value)
                .font(.system(size: 13.5))
                .monospacedDigit()
                .foregroundStyle(QuietPalette.inkPrimary)
        }
    }
}

private struct MarkdownFilePicker: UIViewControllerRepresentable {
    let onPick: ([URL]) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onPick: onPick)
    }

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        var types: [UTType] = [.plainText]
        if let md = UTType(filenameExtension: "md") {
            types.insert(md, at: 0)
        }
        if let markdown = UTType(filenameExtension: "markdown") {
            types.insert(markdown, at: 1)
        }
        // `asCopy: true` lets iOS download iCloud Drive files transparently and hand us readable copies.
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
        picker.allowsMultipleSelection = true
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIDocumentPickerViewController, context: Context) {}

    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        let onPick: ([URL]) -> Void

        init(onPick: @escaping ([URL]) -> Void) {
            self.onPick = onPick
        }

        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            guard !urls.isEmpty else { return }
            onPick(urls)
        }
    }
}
