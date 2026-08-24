import SwiftUI
import QuietShared
import QuietUI

@main
struct QuietMac: App {
    private let model: QuietReaderModel

    init() {
        let baseURL = URL(string: ProcessInfo.processInfo.environment["QUIET_SERVER"] ?? "http://127.0.0.1:8080")!
        let token = ProcessInfo.processInfo.environment["QUIET_TOKEN"]
        let api = QuietAPIClient(baseURL: baseURL, token: token)
        let cacheURL = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("quiet/cache.json")
        let cache = QuietCache(fileURL: cacheURL)
        model = QuietReaderModel(engine: QuietSyncEngine(api: api, cache: cache))
    }

    var body: some Scene {
        WindowGroup("quiet") {
            QuietReaderView(model: model)
        }
    }
}
