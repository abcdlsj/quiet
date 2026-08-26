import Foundation

public struct SyncReport: Sendable {
    public let contents: [QuietContent]
    public let uploaded: Int
    public let offline: Bool

    public init(contents: [QuietContent], uploaded: Int, offline: Bool) {
        self.contents = contents
        self.uploaded = uploaded
        self.offline = offline
    }
}

public enum QuietAttachmentError: Error, LocalizedError, Sendable {
    case unavailable
    case permissionDenied
    case tooLarge(maxBytes: Int64)

    public var errorDescription: String? {
        switch self {
        case .unavailable: return "图片上传需要连接到 quiet 服务端"
        case .permissionDenied: return "没有权限读取所选图片，请在系统设置中允许 quiet 访问图片或所选文件"
        case .tooLarge(let maxBytes):
            let megabytes = Double(maxBytes) / 1_048_576
            return String(format: "图片太大，不能超过 %.0f MB", megabytes)
        }
    }
}

/// Revision + cursor synchronization. It intentionally does not attempt CRDT
/// merges; a failed write stays in the local pending queue for the next run.
public actor QuietSyncEngine {
    private let api: QuietAPIClient
    private let cache: QuietCache

    public init(api: QuietAPIClient, cache: QuietCache) {
        self.api = api
        self.cache = cache
    }

    public func bootstrap() async -> SyncReport {
        do { _ = try await cache.load() } catch { /* retain an empty cache */ }
        do {
            let stream = try await api.stream(limit: 100)
            try? await cache.replace(contents: stream.items, cursor: nil)
            return SyncReport(contents: stream.items, uploaded: 0, offline: false)
        } catch {
            let local = await cache.current().contents.values.sorted { $0.updatedAt > $1.updatedAt }
            return SyncReport(contents: local, uploaded: 0, offline: true)
        }
    }

    public func synchronize() async -> SyncReport {
        var uploaded = 0
        let snapshot = await cache.current()
        for mutation in snapshot.pending {
            do {
                    if let input = mutation.input {
                        _ = try await api.createContent(input)
                    } else if let patch = mutation.patch, let contentID = mutation.contentID {
                        _ = try await api.patchContent(id: contentID, input: patch)
                    }
                    if let contentID = mutation.contentID, contentID.hasPrefix("local-") {
                        try? await cache.removeContent(id: contentID)
                    }
                    try? await cache.removePending(id: mutation.id)
                    uploaded += 1
                } catch {
                    break
            }
        }
        do {
            let cursor = await cache.current().cursor
            let result = try await api.sync(cursor: cursor)
            try? await cache.apply(result)
            let local = await cache.current().contents.values.sorted { $0.updatedAt > $1.updatedAt }
            return SyncReport(contents: local, uploaded: uploaded, offline: false)
        } catch {
            let local = await cache.current().contents.values.sorted { $0.updatedAt > $1.updatedAt }
            return SyncReport(contents: local, uploaded: uploaded, offline: true)
        }
    }

    public func save(text: String, body: JSONValue? = nil, markdown: String? = nil) async -> QuietContent? {
        let markdownValue = markdown ?? text
        let input = CreateContentInput(plainText: text, body: body, markdown: markdownValue)
        do {
            let content = try await api.createContent(input)
            try? await cache.replace(contents: [content])
            return content
        } catch {
            let provisional = QuietContent(id: "local-\(input.mutationID)", plainText: text, body: body, markdown: markdownValue, revision: 0, mutationID: input.mutationID)
            try? await cache.replace(contents: [provisional])
            _ = try? await cache.enqueue(PendingMutation(contentID: provisional.id, input: input))
            return provisional
        }
    }

    public func update(contentID: String, text: String, body: JSONValue? = nil, markdown: String? = nil) async -> QuietContent? {
        let markdownValue = markdown ?? text
        let input = PatchContentInput(plainText: text, body: body, markdown: markdownValue)
        do {
            let content = try await api.patchContent(id: contentID, input: input)
            try? await cache.replace(contents: [content])
            return content
        } catch {
            guard var current = await cache.current().contents[contentID] else { return nil }
            current.plainText = text
            current.body = body
            current.markdown = markdownValue
            current.revision = max(current.revision + 1, 1)
            current.mutationID = input.mutationID
            current.updatedAt = .now
            try? await cache.replace(contents: [current])
            _ = try? await cache.enqueue(PendingMutation(contentID: contentID, patch: input))
            return current
        }
    }

    public func uploadAttachment(data: Data, filename: String, mimeType: String, contentID: String? = nil) async throws -> QuietAttachment {
        try await api.uploadAttachment(data: data, filename: filename, mimeType: mimeType, contentID: contentID)
    }
}
