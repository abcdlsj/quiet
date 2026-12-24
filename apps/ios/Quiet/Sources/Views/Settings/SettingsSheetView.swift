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
            ScrollViewReader { proxy in
            List {
                // Appearance
                Section {
                    Picker("Theme", selection: $settings.theme) {
                        ForEach(QuietThemeMode.allCases) { mode in
                            Text(mode.label).tag(mode)
                        }
                    }
                    .pickerStyle(.segmented)
                    .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16))
                } header: {
                    sectionHeader("Appearance")
                }
                .listRowBackground(QuietPalette.bgElevated)
                .listRowSeparatorTint(QuietPalette.hairline)

                // Typography
                Section {
                    Menu {
                        Picker(selection: $settings.contentFont) {
                            ForEach(QuietContentFont.allCases) { font in
                                Text(font.label).tag(font)
                            }
                        } label: {
                            EmptyView()
                        }
                    } label: {
                        HStack(spacing: 6) {
                            rowTitle("Font")
                            Spacer()
                            Text(settings.contentFont.label)
                                .font(.system(size: 15))
                                .foregroundStyle(QuietPalette.inkSecondary)
                            Image(systemName: "chevron.up.chevron.down")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(QuietPalette.inkMuted)
                        }
                        .contentShape(Rectangle())
                    }

                    sliderRow(
                        title: "Size",
                        value: "\(Int(settings.contentSize)) pt",
                        binding: $settings.contentSize,
                        range: 14...22,
                        step: 1,
                        minIcon: "textformat.size.smaller",
                        maxIcon: "textformat.size.larger"
                    )

                    sliderRow(
                        title: "Line Height",
                        value: String(format: "%.2f", settings.contentLeading),
                        binding: $settings.contentLeading,
                        range: 1.45...2.10,
                        step: 0.05,
                        minIcon: "arrow.down.and.line.horizontal.and.arrow.up",
                        maxIcon: "arrow.up.and.line.horizontal.and.arrow.down"
                    )

                    // Live multilingual preview (Chinese, English, Japanese) rendered with the chosen settings.
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Preview")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(QuietPalette.inkMuted)
                        ForEach(Self.typographyPreviewLines, id: \.self) { line in
                            Text(line)
                                .font(settings.contentFont.swiftUIFont(size: CGFloat(settings.contentSize)))
                                .lineSpacing(max(2, CGFloat(settings.contentSize) * CGFloat(settings.contentLeading - 1.25)))
                                .foregroundStyle(QuietPalette.inkPrimary)
                        }
                    }
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .fill(QuietPalette.bgSurface)
                    )
                    .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 16))

                    Button {
                        QuietHaptics.lightImpact()
                        settings.resetTypography()
                    } label: {
                        actionLabel("Reset to Defaults", systemImage: "arrow.counterclockwise", tone: .secondary)
                    }
                    .disabled(settings.isTypographyDefault)
                } header: {
                    sectionHeader("Typography")
                        .id("typography")
                }
                .listRowBackground(QuietPalette.bgElevated)
                .listRowSeparatorTint(QuietPalette.hairline)

                // Editor
                Section {
                    HStack(spacing: 12) {
                        rowTitle("Feed Name")
                        TextField(
                            "",
                            text: $customFeedName,
                            prompt: Text("Thread").foregroundStyle(QuietPalette.inkMuted)
                        )
                        .font(.system(size: 15))
                        .foregroundStyle(QuietPalette.inkSecondary)
                        .multilineTextAlignment(.trailing)
                        .textFieldStyle(.plain)
                        .submitLabel(.done)
                        .onSubmit { commitFeedName() }
                    }

                    toggleRow(
                        "Hide Markdown Title",
                        detail: "Hide the leading # heading in the body, since the title is shown above it.",
                        isOn: $settings.hideMarkdownTitle
                    )

                    toggleRow(
                        "Upload Original Photos",
                        detail: "Keep full resolution instead of compressing photos on upload.",
                        isOn: $settings.uploadOriginalImages
                    )
                } header: {
                    sectionHeader("Editor")
                        .id("editor")
                } footer: {
                    sectionFooter("Feed Name renames the main tab. Leave it empty to use “Thread”.")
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
                            Label(err, systemImage: "exclamationmark.triangle")
                                .font(.system(size: 13))
                                .foregroundStyle(QuietPalette.danger)
                                .fixedSize(horizontal: false, vertical: true)
                        }

                        Button {
                            Task { await store.syncNow() }
                        } label: {
                            HStack {
                                actionLabel("Sync Now", systemImage: "arrow.triangle.2.circlepath")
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
                            actionLabel("Disconnect Sync", systemImage: "icloud.slash", tone: .danger)
                        }
                    } else {
                        Button {
                            showQRScanner = true
                        } label: {
                            actionLabel("Scan Pairing QR Code", systemImage: "qrcode.viewfinder")
                        }

                        Button {
                            withAnimation(.easeInOut(duration: 0.18)) {
                                showPairingInput.toggle()
                            }
                        } label: {
                            actionLabel(
                                showPairingInput ? "Hide Pairing URI" : "Paste Pairing URI…",
                                systemImage: "doc.on.clipboard"
                            )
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
                            actionLabel(
                                showManualSyncForm ? "Hide Manual R2 / S3 Setup" : "Set Up R2 / S3 Manually…",
                                systemImage: "slider.horizontal.3"
                            )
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
                    sectionHeader("Sync")
                        .id("sync")
                } footer: {
                    if store.syncStatus?.configured != true {
                        sectionFooter("Pair with Quiet Desktop by QR code, or connect a Cloudflare R2 / S3 bucket. Images download on demand into a 1 GB cache.")
                    }
                }
                .listRowBackground(QuietPalette.bgElevated)
                .listRowSeparatorTint(QuietPalette.hairline)

                // Workspace
                Section {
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
                        actionLabel("Import Markdown from Files…", systemImage: "doc.badge.plus")
                    }

                    if settings.workspaceBookmark != nil {
                        Button {
                            Task { await store.resetToLocalWorkspace() }
                        } label: {
                            actionLabel("Switch Back to Local Workspace", systemImage: "internaldrive")
                        }
                    }

                    Button {
                        Task { await store.rebuildIndex() }
                    } label: {
                        HStack {
                            actionLabel("Rebuild Search Index", systemImage: "magnifyingglass")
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
                        .id("workspace")
                } footer: {
                    if store.isUbiquitousWorkspace {
                        sectionFooter("This folder is in iCloud Drive. Quiet keeps its search index outside it. For offline access, long-press the folder in Files and turn on Keep Downloaded.")
                    }
                }
                .listRowBackground(QuietPalette.bgElevated)
                .listRowSeparatorTint(QuietPalette.hairline)

                Section {
                    statRow("Version", Self.appVersion)
                } header: {
                    sectionHeader("About")
                        .id("about")
                } footer: {
                    sectionFooter("Local-first Markdown notes. Plain files on disk, indexed with SQLite FTS5.")
                }
                .listRowBackground(QuietPalette.bgElevated)
                .listRowSeparatorTint(QuietPalette.hairline)
            }
            .listStyle(.insetGrouped)
            #if DEBUG
            .task {
                let args = ProcessInfo.processInfo.arguments
                if let i = args.firstIndex(of: "--settings-scroll"), args.indices.contains(i + 1) {
                    try? await Task.sleep(for: .milliseconds(400))
                    proxy.scrollTo(args[i + 1], anchor: .top)
                }
            }
            #endif
            .scrollContentBackground(.hidden)
            .background(QuietPalette.bgSurface)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            }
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
            customFeedName = settings.effectiveFeedName == "Thread" ? "" : settings.effectiveFeedName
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

    private static let appVersion: String = {
        let info = Bundle.main.infoDictionary
        let short = info?["CFBundleShortVersionString"] as? String ?? "—"
        let build = info?["CFBundleVersion"] as? String
        return build.map { "\(short) (\($0))" } ?? short
    }()

    private enum ActionTone { case primary, secondary, danger }

    private func sectionHeader(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(QuietPalette.inkSecondary)
            .textCase(nil)
    }

    private func sectionFooter(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 12.5))
            .foregroundStyle(QuietPalette.inkMuted)
    }

    private func rowTitle(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 15))
            .foregroundStyle(QuietPalette.inkPrimary)
    }

    private func actionLabel(_ title: String, systemImage: String, tone: ActionTone = .primary) -> some View {
        let color: Color = switch tone {
        case .primary: QuietPalette.inkPrimary
        case .secondary: QuietPalette.inkSecondary
        case .danger: QuietPalette.danger
        }
        return Label {
            Text(title).font(.system(size: 15))
        } icon: {
            Image(systemName: systemImage)
                .font(.system(size: 14, weight: .regular))
                .frame(width: 22)
        }
        .foregroundStyle(color)
    }

    private func toggleRow(_ title: String, detail: String, isOn: Binding<Bool>) -> some View {
        Toggle(isOn: isOn) {
            VStack(alignment: .leading, spacing: 3) {
                rowTitle(title)
                Text(detail)
                    .font(.system(size: 12.5))
                    .foregroundStyle(QuietPalette.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .tint(QuietPalette.toggleOn)
        .padding(.vertical, 2)
    }

    private func sliderRow(
        title: String,
        value: String,
        binding: Binding<Double>,
        range: ClosedRange<Double>,
        step: Double,
        minIcon: String,
        maxIcon: String
    ) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                rowTitle(title)
                Spacer()
                Text(value)
                    .font(.system(size: 15))
                    .monospacedDigit()
                    .foregroundStyle(QuietPalette.inkSecondary)
            }
            HStack(spacing: 10) {
                Image(systemName: minIcon)
                    .font(.system(size: 12))
                    .foregroundStyle(QuietPalette.inkMuted)
                Slider(value: binding, in: range, step: step)
                    .tint(QuietPalette.inkPrimary)
                Image(systemName: maxIcon)
                    .font(.system(size: 15))
                    .foregroundStyle(QuietPalette.inkMuted)
            }
        }
        .padding(.vertical, 4)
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
            rowTitle(label)
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
            Spacer(minLength: 8)
            Text(value)
                .font(.system(size: 15))
                .monospacedDigit()
                .foregroundStyle(QuietPalette.inkSecondary)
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
