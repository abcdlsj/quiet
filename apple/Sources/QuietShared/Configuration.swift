import Foundation

public struct QuietClientConfiguration: Sendable {
    public let baseURL: URL
    public let token: String?
    public let cacheURL: URL

    public init(baseURL: URL, token: String? = nil, cacheURL: URL) {
        self.baseURL = baseURL
        self.token = token
        self.cacheURL = cacheURL
    }

    public static func environment(defaultBaseURL: URL = URL(string: "http://127.0.0.1:8080")!, fileManager: FileManager = .default) -> QuietClientConfiguration {
        let environment = ProcessInfo.processInfo.environment
        let baseURL = URL(string: environment["QUIET_SERVER"] ?? defaultBaseURL.absoluteString) ?? defaultBaseURL
        let cacheRoot: URL
        #if os(iOS)
        cacheRoot = fileManager.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        #else
        cacheRoot = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        #endif
        return QuietClientConfiguration(baseURL: baseURL, token: environment["QUIET_TOKEN"], cacheURL: cacheRoot.appendingPathComponent("quiet/cache.json"))
    }
}
