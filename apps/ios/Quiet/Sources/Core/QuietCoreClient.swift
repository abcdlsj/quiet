import Foundation
import QuietFFI
import UIKit

enum QuietCoreError: LocalizedError {
    case openFailed(String)
    case rpcFailed(String)
    case invalidResponse

    var errorDescription: String? {
        switch self {
        case .openFailed(let msg): return msg
        case .rpcFailed(let msg): return msg
        case .invalidResponse: return "Invalid response from Quiet core"
        }
    }
}

private struct FFIEnvelope<T: Decodable>: Decodable {
    let ok: Bool
    let data: T?
    let error: String?
}

private struct AnyCodableMap: Decodable {}

/// Thread-safe async Swift client over `libquiet_ffi_ios.a`.
/// Every FFI call executes on a background queue so the UI main thread
/// strictly performs zero disk I/O (`docs/DESIGN.md` §2.3).
final class QuietCoreClient: @unchecked Sendable {
    private let handle: OpaquePointer
    private let ioQueue = DispatchQueue(label: "app.quiet.ios.core", qos: .userInitiated)
    private let decoder = JSONDecoder()

    let workspacePath: String

    init(workspacePath: String) throws {
        self.workspacePath = workspacePath
        var errPtr: UnsafeMutablePointer<CChar>? = nil
        guard let opened = quiet_workspace_open(workspacePath, &errPtr) else {
            let msg: String
            if let errPtr {
                msg = String(cString: errPtr)
                quiet_string_free(errPtr)
            } else {
                msg = "Failed to open workspace at \(workspacePath)"
            }
            throw QuietCoreError.openFailed(msg)
        }
        self.handle = opened
    }

    deinit {
        quiet_workspace_close(handle)
    }

    private func call<T: Decodable>(_ op: String, payload: [String: Any] = [:]) async throws -> T {
        let payloadJSON: String
        if payload.isEmpty {
            payloadJSON = "{}"
        } else {
            let data = try JSONSerialization.data(withJSONObject: payload, options: [])
            payloadJSON = String(data: data, encoding: .utf8) ?? "{}"
        }

        return try await withCheckedThrowingContinuation { continuation in
            ioQueue.async { [handle, decoder] in
                guard let raw = quiet_workspace_call(handle, op, payloadJSON) else {
                    continuation.resume(throwing: QuietCoreError.invalidResponse)
                    return
                }
                let text = String(cString: raw)
                quiet_string_free(raw)

                guard let rawData = text.data(using: .utf8) else {
                    continuation.resume(throwing: QuietCoreError.invalidResponse)
                    return
                }
                do {
                    let envelope = try decoder.decode(FFIEnvelope<T>.self, from: rawData)
                    if envelope.ok, let value = envelope.data {
                        continuation.resume(returning: value)
                    } else {
                        continuation.resume(throwing: QuietCoreError.rpcFailed(envelope.error ?? "Unknown error"))
                    }
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }
    }

    /// Synchronous helper for `WKURLSchemeHandler` asset resolution off the main thread.
    func resolveAssetPathSync(_ assetRel: String) -> String? {
        ioQueue.sync {
            let payloadData = try? JSONSerialization.data(withJSONObject: ["asset_rel": assetRel])
            let payloadJSON = payloadData.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
            guard let raw = quiet_workspace_call(handle, "resolve_asset_path", payloadJSON) else {
                return nil
            }
            let text = String(cString: raw)
            quiet_string_free(raw)
            guard let data = text.data(using: .utf8),
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  (json["ok"] as? Bool) == true,
                  let inner = json["data"] as? [String: Any]
            else {
                return nil
            }
            return inner["abs_path"] as? String
        }
    }

    /// Zero-base64 binary asset upload (`DESIGN.md` §8.1).
    func saveBinaryAsset(data: Data, ext: String) async throws -> AssetUploadResult {
        try await withCheckedThrowingContinuation { continuation in
            ioQueue.async { [handle, decoder] in
                let rawPtr: UnsafeMutablePointer<CChar>? = data.withUnsafeBytes { buf in
                    guard let base = buf.bindMemory(to: UInt8.self).baseAddress else {
                        return nil
                    }
                    return quiet_workspace_save_asset(handle, base, data.count, ext)
                }
                guard let rawPtr else {
                    continuation.resume(throwing: QuietCoreError.invalidResponse)
                    return
                }
                let text = String(cString: rawPtr)
                quiet_string_free(rawPtr)
                guard let rawData = text.data(using: .utf8) else {
                    continuation.resume(throwing: QuietCoreError.invalidResponse)
                    return
                }
                do {
                    let envelope = try decoder.decode(FFIEnvelope<AssetUploadResult>.self, from: rawData)
                    if envelope.ok, let result = envelope.data {
                        continuation.resume(returning: result)
                    } else {
                        continuation.resume(throwing: QuietCoreError.rpcFailed(envelope.error ?? "Asset upload failed"))
                    }
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }
    }

    /// Resolves a workspace asset path, downloading it on demand from R2/S3 if not yet cached locally.
    func ensureAssetAvailable(_ assetRel: String) async -> String? {
        struct Res: Decodable { let abs_path: String }
        if let res: Res = try? await call("ensure_asset_available", payload: ["asset_rel": assetRel]) {
            return res.abs_path
        }
        return nil
    }

    func syncStatus() async throws -> SyncStatus {
        try await call("sync_status")
    }

    func syncConfig() async throws -> S3SyncConfig? {
        try await call("sync_config")
    }

    func saveSyncConfig(_ config: S3SyncConfig) async throws -> S3SyncConfig {
        let encoded = try JSONEncoder().encode(config)
        let obj = (try JSONSerialization.jsonObject(with: encoded) as? [String: Any]) ?? [:]
        return try await call("save_sync_config", payload: obj)
    }

    func clearSyncConfig() async throws {
        struct Res: Decodable { let cleared: Bool }
        let _: Res = try await call("clear_sync_config")
    }

    func testSyncConnection(_ config: S3SyncConfig) async throws {
        let encoded = try JSONEncoder().encode(config)
        let obj = (try JSONSerialization.jsonObject(with: encoded) as? [String: Any]) ?? [:]
        struct Res: Decodable { let reachable: Bool }
        let _: Res = try await call("test_sync_connection", payload: obj)
    }

    func generateSyncEncryptionKey() async throws -> String {
        struct Res: Decodable { let key: String }
        let res: Res = try await call("generate_sync_encryption_key")
        return res.key
    }

    func importSyncPairing(uri: String, deviceName: String? = nil) async throws -> S3SyncConfig {
        var payload: [String: Any] = [
            "uri": uri,
            "media_policy": MediaSyncPolicy.onDemand.rawValue,
        ]
        if let deviceName, !deviceName.isEmpty {
            payload["device_name"] = deviceName
        }
        return try await call("import_sync_pairing", payload: payload)
    }

    func syncNow(dryRun: Bool = false, compact: Bool = false) async throws -> SyncReport {
        try await call("sync_now", payload: ["dry_run": dryRun, "compact": compact])
    }

    func stats() async throws -> WorkspaceStats {
        try await call("stats")
    }

    func reindexAll() async throws -> Int {
        struct Res: Decodable { let indexed_count: Int }
        let res: Res = try await call("reindex_all")
        return res.indexed_count
    }

    func syncIndex() async throws {
        struct Res: Decodable { let updated: Int; let removed: Int }
        let _: Res = try await call("sync_index")
    }

    func listStream(limit: Int = 80, offset: Int = 0, month: String? = nil, tag: String? = nil) async throws -> StreamListResult {
        var payload: [String: Any] = ["limit": limit, "offset": offset]
        if let month { payload["month"] = month }
        if let tag { payload["tag"] = tag }
        return try await call("list_stream", payload: payload)
    }

    func streamMonthBuckets() async throws -> [MonthBucket] {
        try await call("stream_month_buckets")
    }

    func streamReview(mode: ReviewMode, limit: Int = 12) async throws -> [DocumentRecord] {
        try await call("stream_review", payload: ["mode": mode.rawValue, "limit": limit])
    }

    func addStreamEntry(content: String, title: String? = nil, tags: [String] = []) async throws -> DocumentRecord {
        var payload: [String: Any] = ["content": content, "tags": tags]
        if let title, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            payload["title"] = title
        }
        return try await call("add_stream_entry", payload: payload)
    }

    func pageTree() async throws -> [PageTreeNode] {
        try await call("page_tree")
    }

    func readDocument(idOrPath: String) async throws -> DocumentDetail {
        try await call("read_document", payload: ["id_or_path": idOrPath])
    }

    func saveDocumentBody(idOrPath: String, bodyMarkdown: String, newTitle: String? = nil) async throws -> DocumentRecord {
        var payload: [String: Any] = [
            "id_or_path": idOrPath,
            "body_markdown": bodyMarkdown,
        ]
        if let newTitle {
            payload["new_title"] = newTitle
        }
        return try await call("save_document_body", payload: payload)
    }

    func updateDocument(idOrPath: String, title: String? = nil, tags: [String]? = nil, body: String? = nil) async throws -> DocumentRecord {
        var payload: [String: Any] = ["id_or_path": idOrPath]
        if let title { payload["title"] = title }
        if let tags { payload["tags"] = tags }
        if let body { payload["body"] = body }
        return try await call("update_document", payload: payload)
    }

    func createPage(title: String, parentId: String? = nil, body: String? = nil, tags: [String] = []) async throws -> DocumentRecord {
        var payload: [String: Any] = ["title": title, "tags": tags]
        if let parentId { payload["parent_id"] = parentId }
        if let body { payload["body"] = body }
        return try await call("create_page", payload: payload)
    }

    func movePage(pageId: String, newParentId: String?, newIndex: Int = 0) async throws -> [PageTreeNode] {
        var payload: [String: Any] = ["page_id": pageId, "new_index": newIndex]
        if let newParentId { payload["new_parent_id"] = newParentId }
        return try await call("move_page", payload: payload)
    }

    func deleteDocument(idOrPath: String) async throws -> DeleteDocumentResult {
        try await call("delete_document", payload: ["id_or_path": idOrPath])
    }

    func promoteStreamToPage(streamId: String, title: String? = nil, parentId: String? = nil) async throws -> DocumentRecord {
        var payload: [String: Any] = ["stream_id": streamId]
        if let title, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            payload["title"] = title
        }
        if let parentId { payload["parent_id"] = parentId }
        return try await call("promote_stream_to_page", payload: payload)
    }

    func search(query: String, limit: Int = 40) async throws -> SearchResponse {
        try await call("search", payload: ["query": query, "limit": limit])
    }

    func activityHeatmap(scopeRootId: String? = nil, days: Int = 371) async throws -> ActivityHeatmap {
        let tzMinutes = TimeZone.current.secondsFromGMT() / 60
        let scope: [String: Any] = if let rootId = scopeRootId {
            ["kind": "page_subtree", "root_id": rootId]
        } else {
            ["kind": "stream"]
        }
        return try await call(
            "activity_heatmap",
            payload: ["scope": scope, "tz_offset_minutes": tzMinutes, "days": days]
        )
    }

    /// Raw JSON array string returned for `mode: query` view blocks in the Tiptap WebView.
    func queryViewRowsJSON(spec: [String: Any]) async -> String {
        await withCheckedContinuation { continuation in
            ioQueue.async { [handle] in
                let payloadData = try? JSONSerialization.data(withJSONObject: spec)
                let payloadJSON = payloadData.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
                guard let raw = quiet_workspace_call(handle, "query_view_rows", payloadJSON) else {
                    continuation.resume(returning: "[]")
                    return
                }
                let text = String(cString: raw)
                quiet_string_free(raw)
                guard let data = text.data(using: .utf8),
                      let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let rows = obj["data"],
                      let rowsData = try? JSONSerialization.data(withJSONObject: rows),
                      let rowsStr = String(data: rowsData, encoding: .utf8)
                else {
                    continuation.resume(returning: "[]")
                    return
                }
                continuation.resume(returning: rowsStr)
            }
        }
    }

    func listRecentViews() async throws -> [RecentViewEntry] {
        try await call("list_recent_views")
    }

    func recordRecentView(record: DocumentRecord) async {
        let payload: [String: Any] = [
            "key": record.id,
            "kind": record.kind.rawValue,
            "doc_id": record.id,
            "path": record.relPath,
            "title": record.title.isEmpty ? record.excerpt.prefix(40) : record.title,
        ]
        let _: [RecentViewEntry]? = try? await call("record_recent_view", payload: payload)
    }

    func seedStarterWorkspace() async throws -> Bool {
        struct Res: Decodable { let seeded: Bool; let stream_count: Int; let page_count: Int }
        let res: Res = try await call("seed_starter_workspace")
        return res.seeded
    }

    func seedSampleWorkspace() async throws {
        struct Res: Decodable { let stream_count: Int; let page_count: Int }
        let _: Res = try await call("seed_sample_workspace")
    }
}

/// Off-main-thread LRU thumbnail loader for local `assets/` previews inside Thread.
final class QuietAssetImageCache: @unchecked Sendable {
    static let shared = QuietAssetImageCache()
    private let cache = NSCache<NSString, UIImage>()

    private init() {
        cache.countLimit = 180
        cache.totalCostLimit = 64 * 1024 * 1024
    }

    func image(for relPath: String, client: QuietCoreClient) async -> UIImage? {
        if let cached = cache.object(forKey: relPath as NSString) {
            return cached
        }
        return await Task.detached(priority: .utility) { [cache] in
            guard let absPath = client.resolveAssetPathSync(relPath),
                  let data = try? Data(contentsOf: URL(fileURLWithPath: absPath)),
                  let img = UIImage(data: data)
            else {
                return nil
            }
            cache.setObject(img, forKey: relPath as NSString, cost: data.count)
            return img
        }.value
    }
}
