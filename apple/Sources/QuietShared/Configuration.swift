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
        // Installed iOS apps do not inherit the environment variables used by
        // `swift run` or an Xcode scheme. Keep a build-time endpoint in the
        // app's Info.plist as the next fallback so a phone can reach a local
        // Mac server without requiring a separate settings screen.
        let configuredBaseURL = [
            environment["QUIET_SERVER"],
            Bundle.main.object(forInfoDictionaryKey: "QuietServerURL") as? String
        ]
        .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
        .first { !$0.isEmpty }
        let baseURL = URL(string: configuredBaseURL ?? defaultBaseURL.absoluteString) ?? defaultBaseURL
        let cacheRoot: URL
        #if os(iOS)
        cacheRoot = fileManager.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        #else
        cacheRoot = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        #endif
        // Keep the client convenient for local development: the server uses
        // QUIET_AUTH_TOKEN while the clients historically used QUIET_TOKEN.
        // Accept both names so starting the server with one token variable
        // does not silently turn image uploads and writes into 401 responses.
        let token = [environment["QUIET_TOKEN"], environment["QUIET_AUTH_TOKEN"]]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty }
        return QuietClientConfiguration(baseURL: baseURL, token: token, cacheURL: cacheRoot.appendingPathComponent("quiet/cache.json"))
    }
}
