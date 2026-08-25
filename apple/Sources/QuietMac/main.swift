import SwiftUI
import QuietShared
import QuietUI

@main
struct QuietMac: App {
    private let model: QuietReaderModel

    init() {
        let configuration = QuietClientConfiguration.environment()
        let api = QuietAPIClient(baseURL: configuration.baseURL, token: configuration.token)
        let cache = QuietCache(fileURL: configuration.cacheURL)
        model = QuietReaderModel(engine: QuietSyncEngine(api: api, cache: cache))
    }

    var body: some Scene {
        WindowGroup("quiet") {
            QuietReaderView(model: model)
                .frame(minWidth: 760, minHeight: 560)
        }
        .defaultSize(width: 980, height: 760)
    }
}
