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
    @State private var isImportingPairing = false
    @State private var pairingError: String?
    @State private var syncDraft = S3SyncConfig.emptyR2()
    @State private var customFeedName = ""

    private var canImportPairing: Bool {
        !isImportingPairing && !pairingURI.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var canSaveManualSync: Bool {
        !syncDraft.endpoint.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !syncDraft.bucket.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !syncDraft.accessKeyId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !syncDraft.secretAccessKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        @Bindable var settings = store.settings

        NavigationStack {
            List {
                // Appearance
                Section {
                    Picker("Theme", selection: $settings.theme) {
                        ForEach(QuietThemeMode.allCases) { mode in
                            Text(mode.label).tag(mode)
                        }
                    }
                    .pickerStyle(.segmented)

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
                                    .font(.system(size: 13, weight: isDefault ? .semibold : .medium))
                                    .foregroundStyle(isDefault ? QuietPalette.fabInk : QuietPalette.inkSecondary)
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 8)
                                    .background(
                                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                                            .fill(isDefault ? QuietPalette.fabBg : QuietPalette.bgSurface)
                                    )
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                                            .stroke(isDefault ? Color.clear : QuietPalette.hairline, lineWidth: 0.75)
                                    )
                            }
                            .buttonStyle(.plain)

                            TextField(
                                "",
                                text: $customFeedName,
                                prompt: Text("Custom name…").foregroundStyle(QuietPalette.inkMuted)
                            )
                            .font(.system(size: 13.5))
                            .foregroundStyle(QuietPalette.inkPrimary)
                            .tint(QuietPalette.inkPrimary)
                            .textFieldStyle(.plain)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .background(
                                RoundedRectangle(cornerRadius: 8, style: .continuous)
                                    .fill(QuietPalette.bgSurface)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 8, style: .continuous)
                                    .stroke(QuietPalette.hairline, lineWidth: 0.75)
                            )
                            .onSubmit {
                                commitFeedName()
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
                    .tint(QuietPalette.toggleOn)

                    Toggle(isOn: $settings.uploadOriginalImages) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Upload Original Photos")
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(QuietPalette.inkPrimary)
                            Text("Keep full resolution and quality when uploading photos instead of compressing.")
                                .font(.system(size: 12))
                                .foregroundStyle(QuietPalette.inkSecondary)
                        }
                    }
                    .tint(QuietPalette.toggleOn)
                } header: {
                    sectionHeader("Appearance")
                }
                .listRowBackground(QuietPalette.bgElevated)
                .listRowSeparatorTint(QuietPalette.hairline)

                // Typography
                Section {
                    Picker(selection: $settings.contentFont) {
                        ForEach(QuietContentFont.allCases) { font in
                            Text(font.label).tag(font)
                        }
                    } label: {
                        Text("Content Font")
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(QuietPalette.inkPrimary)
                    }
                    .tint(QuietPalette.inkSecondary)

                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text("Content Size")
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(QuietPalette.inkPrimary)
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
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(QuietPalette.inkPrimary)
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
                            .font(.system(size: 12.5, weight: .semibold))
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
                    .overlay(
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .stroke(QuietPalette.hairline, lineWidth: 0.6)
                    )
                    .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16))

                    Button {
                        QuietHaptics.lightImpact()
                        settings.resetTypography()
                    } label: {
                        Label("Reset Typography to Defaults", systemImage: "arrow.counterclockwise")
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(QuietPalette.inkSecondary)
                    }
                } header: {
                    sectionHeader("Typography")
                }
                .listRowBackground(QuietPalette.bgElevated)
                .listRowSeparatorTint(QuietPalette.hairline)

                // Sync (Cloudflare R2 / S3)
                Section {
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
                                .foregroundStyle(QuietPalette.danger)
                        }

                        Button {
                            Task { await store.syncNow() }
                        } label: {
                            HStack {
                                Label("Sync Now", systemImage: "arrow.triangle.2.circlepath")
                                    .font(.system(size: 14.5, weight: .medium))
                                    .foregroundStyle(QuietPalette.inkPrimary)
                                Spacer()
                                if store.isSyncing {
                                    ProgressView()
                                        .controlSize(.small)
                                        .tint(QuietPalette.inkSecondary)
                                }
                            }
                        }
                        .disabled(store.isSyncing)

                        Button {
                            Task { await store.clearSyncConfig() }
                        } label: {
                            Label("Disconnect Sync", systemImage: "icloud.slash")
                                .font(.system(size: 14.5, weight: .medium))
                                .foregroundStyle(QuietPalette.danger)
                        }
                    } else {
                        Text("Pair with Quiet Desktop via QR code or configure a Cloudflare R2 / S3 bucket. Images stream on demand with a 1 GB LRU cache.")
                            .font(.system(size: 12.5))
                            .foregroundStyle(QuietPalette.inkSecondary)

                        Button {
                            showQRScanner = true
                        } label: {
                            Label("Scan Pairing QR Code", systemImage: "qrcode.viewfinder")
                                .font(.system(size: 14.5, weight: .medium))
                                .foregroundStyle(QuietPalette.inkPrimary)
                        }

                        Button {
                            withAnimation(.easeInOut(duration: 0.18)) {
                                showPairingInput.toggle()
                            }
                        } label: {
                            Label(
                                showPairingInput ? "Hide Pairing URI" : "Paste Pairing URI…",
                                systemImage: "doc.on.clipboard"
                            )
                            .font(.system(size: 14.5, weight: .medium))
                            .foregroundStyle(QuietPalette.inkPrimary)
                        }

                        if showPairingInput {
                            VStack(alignment: .leading, spacing: 10) {
                                Text("Pairing URI")
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundStyle(QuietPalette.inkSecondary)
                                SecureField(
                                    "",
                                    text: $pairingURI,
                                    prompt: Text("quiet-sync://v1/...").foregroundStyle(QuietPalette.inkMuted)
                                )
                                .font(.system(size: 13.5))
                                .foregroundStyle(QuietPalette.inkPrimary)
                                .tint(QuietPalette.inkPrimary)
                                .textFieldStyle(.plain)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .padding(.horizontal, 10)
                                .padding(.vertical, 9)
                                .background(
                                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                                        .fill(QuietPalette.bgSurface)
                                )
                                .overlay(
                                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                                        .stroke(QuietPalette.hairline, lineWidth: 0.75)
                                )

                                .onChange(of: pairingURI) { _, _ in pairingError = nil }

                                if !pairingURI.isEmpty {
                                    // The field is secure, so show the length as a hint that the paste is complete.
                                    Text("\(pairingURI.trimmingCharacters(in: .whitespacesAndNewlines).count) characters pasted")
                                        .font(.system(size: 12))
                                        .monospacedDigit()
                                        .foregroundStyle(QuietPalette.inkMuted)
                                }

                                primaryActionButton(
                                    title: isImportingPairing ? "Importing…" : "Import & Sync",
                                    enabled: canImportPairing,
                                    isBusy: isImportingPairing
                                ) {
                                    let trimmed = pairingURI.trimmingCharacters(in: .whitespacesAndNewlines)
                                    guard !trimmed.isEmpty, !isImportingPairing else { return }
                                    isImportingPairing = true
                                    pairingError = nil
                                    Task {
                                        let error = await store.importSyncPairing(uri: trimmed)
                                        isImportingPairing = false
                                        if let error {
                                            pairingError = error
                                        } else {
                                            pairingURI = ""
                                            showPairingInput = false
                                        }
                                    }
                                }
                            }
                            .padding(.vertical, 6)
                        }

                        if let pairingError {
                            Label("Pairing failed: \(pairingError)", systemImage: "exclamationmark.triangle")
                                .font(.system(size: 12.5))
                                .foregroundStyle(QuietPalette.danger)
                                .fixedSize(horizontal: false, vertical: true)
                        }

                        Button {
                            withAnimation(.easeInOut(duration: 0.18)) {
                                showManualSyncForm.toggle()
                            }
                        } label: {
                            Label(
                                showManualSyncForm ? "Hide Manual R2 / S3 Setup" : "Configure R2 / S3 Manually…",
                                systemImage: "slider.horizontal.3"
                            )
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(QuietPalette.inkSecondary)
                        }

                        if showManualSyncForm {
                            VStack(alignment: .leading, spacing: 10) {
                                settingsTextField(
                                    label: "Endpoint",
                                    placeholder: "https://<acct>.r2.cloudflarestorage.com",
                                    text: $syncDraft.endpoint
                                )
                                settingsTextField(
                                    label: "Bucket",
                                    placeholder: "quiet-notes",
                                    text: $syncDraft.bucket
                                )
                                settingsTextField(
                                    label: "Region",
                                    placeholder: "auto",
                                    text: $syncDraft.region
                                )
                                settingsTextField(
                                    label: "Access Key ID",
                                    placeholder: "Access Key ID",
                                    text: $syncDraft.accessKeyId
                                )
                                settingsSecureField(
                                    label: "Secret Access Key",
                                    placeholder: "Secret Access Key",
                                    text: $syncDraft.secretAccessKey
                                )

                                primaryActionButton(title: "Save & Sync", enabled: canSaveManualSync) {
                                    Task {
                                        if await store.saveSyncConfig(syncDraft) {
                                            showManualSyncForm = false
                                            await store.syncNow()
                                        }
                                    }
                                }
                                .padding(.top, 4)
                            }
                            .padding(.vertical, 6)
                        }
                    }
                } header: {
                    sectionHeader("Sync · Cloudflare R2 / S3")
                }
                .listRowBackground(QuietPalette.bgElevated)
                .listRowSeparatorTint(QuietPalette.hairline)

                // Workspace
                Section {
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
                            .font(.system(size: 14.5, weight: .medium))
                            .foregroundStyle(QuietPalette.inkPrimary)
                    }

                    if settings.workspaceBookmark != nil {
                        Button {
                            Task { await store.resetToLocalWorkspace() }
                        } label: {
                            Label("Switch Back to Local Workspace", systemImage: "internaldrive")
                                .font(.system(size: 14.5, weight: .medium))
                                .foregroundStyle(QuietPalette.inkSecondary)
                        }
                    }

                    Button {
                        Task { await store.rebuildIndex() }
                    } label: {
                        HStack {
                            Label("Rebuild Search Index", systemImage: "arrow.triangle.2.circlepath")
                                .font(.system(size: 14.5, weight: .medium))
                                .foregroundStyle(QuietPalette.inkPrimary)
                            Spacer()
                            if store.isReindexing {
                                ProgressView()
                                    .controlSize(.small)
                                    .tint(QuietPalette.inkSecondary)
                            }
                        }
                    }
                    .disabled(store.isReindexing)
                } header: {
                    sectionHeader("Workspace")
                }
                .listRowBackground(QuietPalette.bgElevated)
                .listRowSeparatorTint(QuietPalette.hairline)

                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Quiet for iOS · v0.5.3")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(QuietPalette.inkPrimary)
                        Text("Local-first Markdown writing & knowledge system powered by Rust Core, SQLite FTS5, and Tiptap.")
                            .font(.system(size: 12.5))
                            .foregroundStyle(QuietPalette.inkSecondary)
                    }
                    .padding(.vertical, 2)
                } header: {
                    sectionHeader("About")
                }
                .listRowBackground(QuietPalette.bgElevated)
                .listRowSeparatorTint(QuietPalette.hairline)
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(QuietPalette.bgSurface)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        commitFeedName()
                        dismiss()
                    }
                    .fontWeight(.semibold)
                    .foregroundStyle(QuietPalette.inkPrimary)
                }
            }
        }
        .tint(QuietPalette.inkPrimary)
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .onAppear {
            customFeedName = settings.effectiveFeedName
            Task { await store.refreshSyncStatus() }
            #if DEBUG
            applyDebugPairingArguments()
            #endif
        }
        .onDisappear {
            commitFeedName()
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
                    if let error = await store.importSyncPairing(uri: uri) {
                        pairingError = error
                    } else {
                        pairingError = nil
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

    private func commitFeedName() {
        let trimmed = customFeedName.trimmingCharacters(in: .whitespacesAndNewlines)
        store.settings.feedName = trimmed.isEmpty ? "Thread" : trimmed
    }

    private func sectionHeader(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 12, weight: .semibold))
            .tracking(0.3)
            .foregroundStyle(QuietPalette.inkSecondary)
    }

    private func settingsTextField(
        label: String,
        placeholder: String,
        text: Binding<String>
    ) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(QuietPalette.inkSecondary)
            TextField(
                "",
                text: text,
                prompt: Text(placeholder).foregroundStyle(QuietPalette.inkMuted)
            )
            .font(.system(size: 13.5))
            .foregroundStyle(QuietPalette.inkPrimary)
            .tint(QuietPalette.inkPrimary)
            .textFieldStyle(.plain)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .padding(.horizontal, 10)
            .padding(.vertical, 9)
            .background(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(QuietPalette.bgSurface)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .stroke(QuietPalette.hairline, lineWidth: 0.75)
            )
        }
    }

    private func settingsSecureField(
        label: String,
        placeholder: String,
        text: Binding<String>
    ) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(QuietPalette.inkSecondary)
            SecureField(
                "",
                text: text,
                prompt: Text(placeholder).foregroundStyle(QuietPalette.inkMuted)
            )
            .font(.system(size: 13.5))
            .foregroundStyle(QuietPalette.inkPrimary)
            .tint(QuietPalette.inkPrimary)
            .textFieldStyle(.plain)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .padding(.horizontal, 10)
            .padding(.vertical, 9)
            .background(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(QuietPalette.bgSurface)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .stroke(QuietPalette.hairline, lineWidth: 0.75)
            )
        }
    }

    #if DEBUG
    /// `--pairing-uri <uri>` pre-fills the paste field; add `--pairing-import` to submit it.
    private func applyDebugPairingArguments() {
        let args = ProcessInfo.processInfo.arguments
        guard let idx = args.firstIndex(of: "--pairing-uri"), args.indices.contains(idx + 1) else { return }
        showPairingInput = true
        pairingURI = args[idx + 1]
        guard args.contains("--pairing-import") else { return }
        Task {
            isImportingPairing = true
            pairingError = await store.importSyncPairing(uri: pairingURI)
            isImportingPairing = false
        }
    }
    #endif

    private func primaryActionButton(
        title: String,
        enabled: Bool,
        isBusy: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                if isBusy {
                    ProgressView()
                        .controlSize(.small)
                        .tint(QuietPalette.inkMuted)
                }
                Text(title)
            }
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(enabled ? QuietPalette.fabInk : QuietPalette.inkMuted)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 10)
            .background(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .fill(enabled ? QuietPalette.fabBg : QuietPalette.bgSurface)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .stroke(enabled ? Color.clear : QuietPalette.hairline, lineWidth: 0.75)
            )
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
    }

    private func statRow(_ label: String, _ value: String) -> some View {
        HStack(spacing: 8) {
            Text(label)
                .font(.system(size: 14))
                .foregroundStyle(QuietPalette.inkSecondary)
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
            Spacer(minLength: 8)
            Text(value)
                .font(.system(size: 13.5))
                .monospacedDigit()
                .foregroundStyle(QuietPalette.inkPrimary)
                .lineLimit(1)
                .truncationMode(.middle)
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
