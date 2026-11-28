import SwiftUI
import UniformTypeIdentifiers

/// Calm Settings sheet mirroring Quiet Desktop (`settings-light.jpg`):
/// Appearance, Feed Name, Typography with live bilingual preview, and Workspace tools.
struct SettingsSheetView: View {
    @Environment(QuietStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    @State private var showFolderPicker = false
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

                    // Live bilingual typography preview
                    VStack(alignment: .leading, spacing: 6) {
                        Text("呐喊 · Preview")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(QuietPalette.inkSecondary)
                        Text("我在年青时候也曾经做过许多梦，后来大半忘却了。Quiet keeps every word as clean Markdown on disk.")
                            .font(settings.contentFont.swiftUIFont(size: CGFloat(settings.contentSize)))
                            .lineSpacing(max(2, CGFloat(settings.contentSize) * CGFloat(settings.contentLeading - 1.25)))
                            .foregroundStyle(QuietPalette.inkPrimary)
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

                // Workspace
                Section("Workspace") {
                    if let stats = store.stats {
                        statRow("Location", URL(fileURLWithPath: stats.workspacePath).lastPathComponent)
                        statRow(settings.effectiveFeedName, QuietFormatting.count(stats.streamCount))
                        statRow("Pages", QuietFormatting.count(stats.pageCount))
                        statRow("Characters", QuietFormatting.count(stats.totalChars))
                        statRow("FTS5 Index", QuietFormatting.byteSize(stats.indexBytes))
                    }

                    Button {
                        showFolderPicker = true
                    } label: {
                        Label("Open Folder from Files…", systemImage: "folder")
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
                        Text("Quiet for iOS · v0.3.0")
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
        }
        .sheet(isPresented: $showFolderPicker) {
            FolderDocumentPicker { url in
                Task { await store.switchWorkspace(to: url) }
            }
        }
    }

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

private struct FolderDocumentPicker: UIViewControllerRepresentable {
    let onPick: (URL) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onPick: onPick)
    }

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
        picker.allowsMultipleSelection = false
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIDocumentPickerViewController, context: Context) {}

    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        let onPick: (URL) -> Void

        init(onPick: @escaping (URL) -> Void) {
            self.onPick = onPick
        }

        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            if let first = urls.first {
                onPick(first)
            }
        }
    }
}
