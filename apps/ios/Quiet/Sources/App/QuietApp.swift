import SwiftUI

@main
struct QuietIOSApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @State private var store = QuietStore()

    var body: some Scene {
        WindowGroup {
            RootShellView()
                .environment(store)
                .preferredColorScheme(store.settings.theme.colorScheme)
                .onOpenURL { url in
                    Task { await store.handleIncomingURL(url) }
                }
                .onChange(of: store.portablePrefsSignature) { _, _ in
                    store.schedulePushLocalAccountPrefs()
                }
                .task {
                    // Warm up the single shared Tiptap WKWebView silently on launch
                    // (`docs/DESIGN.md` §2.3) so opening any document takes <20ms.
                    EditorWebViewPool.shared.warmUp()
                    EditorWebViewPool.shared.applyAppearance(settings: store.settings)
                    await store.bootstrap()
                    #if DEBUG
                    await applyDebugLaunchArguments(store: store)
                    #endif
                }
                .onChange(of: scenePhase) { _, next in
                    switch next {
                    case .active:
                        Task { await store.handleForegroundActive() }
                    case .background:
                        store.handleSceneBackground()
                    default:
                        break
                    }
                }
        }
    }
}

#if DEBUG
@MainActor
private func applyDebugLaunchArguments(store: QuietStore) async {
    let args = ProcessInfo.processInfo.arguments
    if let idx = args.firstIndex(of: "--theme"), args.indices.contains(idx + 1),
       let mode = QuietThemeMode(rawValue: args[idx + 1]) {
        store.settings.theme = mode
        EditorWebViewPool.shared.applyAppearance(settings: store.settings)
    }
    if args.contains("--heatmap") {
        store.settings.streamHeatmapOpen = true
    }
    if args.contains("--no-heatmap") {
        store.settings.streamHeatmapOpen = false
    }
    if args.contains("--grid") {
        store.settings.streamLayout = .grid
    }
    if args.contains("--list") {
        store.settings.streamLayout = .list
    }
    if args.contains("--tab-pages") {
        store.activeTab = .pages
    }
    if args.contains("--open-nahan-folder") {
        store.activeTab = .pages
        if let nahan = store.pageTree.first(where: { $0.title == "呐喊" }) {
            store.pagesPath = [.pageFolder(pageId: nahan.id)]
        }
    }
    if args.contains("--open-nahan-doc") {
        store.activeTab = .pages
        if let nahan = store.pageTree.first(where: { $0.title == "呐喊" }) {
            store.pagesPath = [.document(id: nahan.id)]
        }
    }
    if args.contains("--sheet-capture") {
        store.isQuickCapturePresented = true
    }
    if args.contains("--sheet-search") {
        store.isSearchPresented = true
    }
    if args.contains("--sheet-settings") {
        store.isSettingsPresented = true
    }
}
#endif

struct RootShellView: View {
    @Environment(QuietStore.self) private var store

    private var isAtRootOfActiveTab: Bool {
        switch store.activeTab {
        case .thread: return store.threadPath.isEmpty
        case .pages: return store.pagesPath.isEmpty
        }
    }

    var body: some View {
        @Bindable var bindableStore = store

        ZStack(alignment: .bottom) {
            Group {
                switch store.activeTab {
                case .thread:
                    NavigationStack(path: $bindableStore.threadPath) {
                        ThreadView()
                            .navigationDestination(for: QuietRoute.self) { route in
                                destinationView(for: route)
                            }
                    }

                case .pages:
                    NavigationStack(path: $bindableStore.pagesPath) {
                        PagesTabView()
                            .navigationDestination(for: QuietRoute.self) { route in
                                destinationView(for: route)
                            }
                    }
                }
            }
            .tint(QuietPalette.inkPrimary)

            if isAtRootOfActiveTab {
                FloatingDockView()
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }

            if let toast = store.toastMessage {
                VStack {
                    QuietToastBanner(message: toast)
                        .padding(.top, 12)
                    Spacer()
                }
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .sheet(isPresented: $bindableStore.isQuickCapturePresented, onDismiss: {
            store.captureReference = nil
        }) {
            QuickCaptureSheet()
                .tint(QuietPalette.inkPrimary)
                .preferredColorScheme(store.settings.theme.colorScheme)
        }
        .sheet(isPresented: $bindableStore.isSearchPresented, onDismiss: {
            store.searchPath.removeAll()
        }) {
            SearchSheetView()
                .tint(QuietPalette.inkPrimary)
                .preferredColorScheme(store.settings.theme.colorScheme)
        }
        .sheet(isPresented: $bindableStore.isSettingsPresented) {
            SettingsSheetView()
                .tint(QuietPalette.inkPrimary)
                .preferredColorScheme(store.settings.theme.colorScheme)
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

    @ViewBuilder
    private func destinationView(for route: QuietRoute) -> some View {
        switch route {
        case .document(let id):
            DocumentEditorView(documentId: id)
        case .pageFolder(let pageId):
            PageFolderView(pageId: pageId)
        }
    }
}
