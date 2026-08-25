import SwiftUI
import QuietShared
import QuietUI
#if os(macOS)
import AppKit
#endif

@main
struct QuietMac: App {
    private let model: QuietReaderModel

    init() {
        let configuration = QuietClientConfiguration.environment()
        let api = QuietAPIClient(baseURL: configuration.baseURL, token: configuration.token)
        let cache = QuietCache(fileURL: configuration.cacheURL)
        model = QuietReaderModel(engine: QuietSyncEngine(api: api, cache: cache))
#if os(macOS)
        // `swift run QuietMac` is commonly launched from a terminal. Keep a
        // regular AppKit activation policy so the window can become key.
        NSApplication.shared.setActivationPolicy(.regular)
#endif
    }

    var body: some Scene {
        WindowGroup("quiet") {
            QuietReaderView(model: model)
                .frame(minWidth: 760, minHeight: 560)
#if os(macOS)
                .onAppear {
                    // App.init runs before WindowGroup has an NSWindow. The
                    // window must be activated after the scene is on screen,
                    // otherwise typing stays in the launching terminal.
                    DispatchQueue.main.async {
                        NSApplication.shared.activate(ignoringOtherApps: true)
                        NSApplication.shared.windows
                            .first(where: { $0.isVisible })?
                            .makeKeyAndOrderFront(nil)
                    }
                }
#endif
        }
        .defaultSize(width: 980, height: 760)
    }
}
