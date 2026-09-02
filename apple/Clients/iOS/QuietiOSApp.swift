import Foundation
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
        let configuration = QuietClientConfiguration.environment()
        let api = QuietAPIClient(baseURL: configuration.baseURL, token: configuration.token)
        let cache = QuietCache(fileURL: configuration.cacheURL)
        model = QuietReaderModel(engine: QuietSyncEngine(api: api, cache: cache))
    }

    var body: some Scene {
        WindowGroup {
            QuietReaderView(model: model)
                .tint(Color(red: 41 / 255, green: 41 / 255, blue: 39 / 255))
                .preferredColorScheme(.light)
        }
    }
}
