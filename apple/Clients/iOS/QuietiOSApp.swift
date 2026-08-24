import SwiftUI
import QuietShared
import QuietUI

/// Add this file to an iOS 17+ SwiftUI application target and link the
/// QuietApple package. It intentionally shares the same reader/composer views
/// as macOS; `.fullScreenCover` makes the composer an iPhone full-screen page.
@main
struct QuietiOSApp: App {
    private let model: QuietReaderModel

    init() {
        let baseURL = URL(string: "http://127.0.0.1:8080")!
        let api = QuietAPIClient(baseURL: baseURL, token: nil)
        let cache = QuietCache(fileURL: FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("quiet/cache.json"))
        model = QuietReaderModel(engine: QuietSyncEngine(api: api, cache: cache))
    }

    var body: some Scene {
        WindowGroup { QuietReaderView(model: model) }
    }
}
