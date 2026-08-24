import Foundation

public struct PendingMutation: Codable, Equatable, Sendable, Identifiable {
    public let id: String
    public let contentID: String?
    public let input: CreateContentInput?
    public let patch: PatchContentInput?
    public let createdAt: Date

    public init(id: String = UUID().uuidString, contentID: String? = nil, input: CreateContentInput? = nil, patch: PatchContentInput? = nil, createdAt: Date = .now) {
        self.id = id
        self.contentID = contentID
        self.input = input
        self.patch = patch
        self.createdAt = createdAt
    }

    enum CodingKeys: String, CodingKey { case id, contentID = "content_id", input, patch, createdAt = "created_at" }
}

public struct QuietCacheSnapshot: Codable, Sendable {
    public var contents: [String: QuietContent]
    public var cursor: String
    public var pending: [PendingMutation]

    public init(contents: [String: QuietContent] = [:], cursor: String = "0", pending: [PendingMutation] = []) {
        self.contents = contents
        self.cursor = cursor
        self.pending = pending
    }
}

public actor QuietCache {
    public let fileURL: URL
    private var snapshot: QuietCacheSnapshot

    public init(fileURL: URL) {
        self.fileURL = fileURL
        self.snapshot = QuietCacheSnapshot()
    }

    public func load() throws -> QuietCacheSnapshot {
        guard FileManager.default.fileExists(atPath: fileURL.path) else { return snapshot }
        let data = try Data(contentsOf: fileURL)
        snapshot = try QuietJSON.decoder().decode(QuietCacheSnapshot.self, from: data)
        return snapshot
    }

    public func current() -> QuietCacheSnapshot { snapshot }

    public func replace(contents: [QuietContent], cursor: String? = nil) throws {
        for content in contents { snapshot.contents[content.id] = content }
        if let cursor { snapshot.cursor = cursor }
        try persist()
    }

    public func apply(_ sync: SyncResponse) throws {
        for change in sync.changes {
            guard change.entity == "content", let content = change.content else { continue }
            if content.isDeleted { snapshot.contents.removeValue(forKey: content.id) }
            else { snapshot.contents[content.id] = content }
        }
        snapshot.cursor = sync.nextCursor
        try persist()
    }

    @discardableResult
    public func enqueue(_ mutation: PendingMutation) throws -> QuietCacheSnapshot {
        snapshot.pending.append(mutation)
        try persist()
        return snapshot
    }

    public func removePending(id: String) throws {
        snapshot.pending.removeAll { $0.id == id }
        try persist()
    }

    public func removeContent(id: String) throws {
        snapshot.contents.removeValue(forKey: id)
        try persist()
    }

    private func persist() throws {
        let directory = fileURL.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let data = try QuietJSON.encoder().encode(snapshot)
        try data.write(to: fileURL, options: .atomic)
    }
}
