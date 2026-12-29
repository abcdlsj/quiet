import Foundation
import ImageIO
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
///
/// Local SQLite/disk reads execute on `ioQueue`, network sync cycles run on an
/// isolated `syncQueue`, and on-demand media fetches run concurrently on `assetQueue`.
/// Because `quiet_core::Workspace` uses fine-grained internal locks, background sync
/// never blocks UI scrolling, search, or document opening (`docs/DESIGN.md` §2.3).
final class QuietCoreClient: @unchecked Sendable {
    private let handle: OpaquePointer
    private let ioQueue = DispatchQueue(label: "app.quiet.ios.core", qos: .userInitiated)
    private let syncQueue = DispatchQueue(label: "app.quiet.ios.sync", qos: .utility)
    private let assetQueue = DispatchQueue(
        label: "app.quiet.ios.assets",
        qos: .utility,
        attributes: .concurrent
    )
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

    private func call<T: Decodable>(
        _ op: String,
        payload: [String: Any] = [:],
        queue: DispatchQueue? = nil
    ) async throws -> T {
        let payloadJSON: String
        if payload.isEmpty {
            payloadJSON = "{}"
        } else {
            let data = try JSONSerialization.data(withJSONObject: payload, options: [])
            payloadJSON = String(data: data, encoding: .utf8) ?? "{}"
        }
        let targetQueue = queue ?? ioQueue

        return try await withCheckedThrowingContinuation { continuation in
            targetQueue.async { [self] in
                guard let raw = quiet_workspace_call(self.handle, op, payloadJSON) else {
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
                    let envelope = try self.decoder.decode(FFIEnvelope<T>.self, from: rawData)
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

    /// Synchronous helper for fast local-disk asset checks off the main thread.
    func resolveAssetPathSync(_ assetRel: String) -> String? {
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

    /// Zero-base64 binary asset upload (`DESIGN.md` §8.1).
    func saveBinaryAsset(data: Data, ext: String) async throws -> AssetUploadResult {
        try await withCheckedThrowingContinuation { continuation in
            ioQueue.async { [self] in
                let rawPtr: UnsafeMutablePointer<CChar>? = data.withUnsafeBytes { buf in
                    guard let base = buf.bindMemory(to: UInt8.self).baseAddress else {
                        return nil
                    }
                    return quiet_workspace_save_asset(self.handle, base, data.count, ext)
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
                    let envelope = try self.decoder.decode(FFIEnvelope<AssetUploadResult>.self, from: rawData)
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

    /// Resolves a workspace asset path, downloading it on demand from R2/S3 on a concurrent
    /// background queue if not yet cached locally (never blocks SQLite reads or sync).
    func ensureAssetAvailable(_ assetRel: String) async -> String? {
        struct Res: Decodable { let abs_path: String }
        if let res: Res = try? await call(
            "ensure_asset_available",
            payload: ["asset_rel": assetRel],
            queue: assetQueue
        ) {
            return res.abs_path
        }
        return nil
    }

    func syncStatus() async throws -> SyncStatus {
        try await call("sync_status", queue: ioQueue)
    }

    func syncConfig() async throws -> S3SyncConfig? {
        try await call("sync_config", queue: ioQueue)
    }

    func saveSyncConfig(_ config: S3SyncConfig) async throws -> S3SyncConfig {
        let encoded = try JSONEncoder().encode(config)
        let obj = (try JSONSerialization.jsonObject(with: encoded) as? [String: Any]) ?? [:]
        return try await call("save_sync_config", payload: obj, queue: syncQueue)
    }

    func clearSyncConfig() async throws {
        struct Res: Decodable { let cleared: Bool }
        let _: Res = try await call("clear_sync_config", queue: syncQueue)
    }

    func testSyncConnection(_ config: S3SyncConfig) async throws {
        let encoded = try JSONEncoder().encode(config)
        let obj = (try JSONSerialization.jsonObject(with: encoded) as? [String: Any]) ?? [:]
        struct Res: Decodable { let reachable: Bool }
        let _: Res = try await call("test_sync_connection", payload: obj, queue: syncQueue)
    }

    func generateSyncEncryptionKey() async throws -> String {
        struct Res: Decodable { let key: String }
        let res: Res = try await call("generate_sync_encryption_key", queue: ioQueue)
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
        return try await call("import_sync_pairing", payload: payload, queue: syncQueue)
    }

    func syncNow(dryRun: Bool = false, compact: Bool = false) async throws -> SyncReport {
        try await call(
            "sync_now",
            payload: ["dry_run": dryRun, "compact": compact],
            queue: syncQueue
        )
    }

    func accountStatus() async throws -> AccountStatus {
        try await call("account_status", queue: ioQueue)
    }

    func accountConnectServer(_ serverUrl: String) async throws -> AccountStatus {
        try await call("account_connect_server", payload: ["server_url": serverUrl], queue: syncQueue)
    }

    func accountHandleDeepLink(_ url: String) async throws -> AccountStatus {
        try await call("account_handle_deep_link", payload: ["url": url], queue: syncQueue)
    }

    func accountDisconnectServer() async throws -> AccountStatus {
        try await call("account_disconnect_server", queue: syncQueue)
    }

    func accountSignOut() async throws -> AccountStatus {
        try await call("account_sign_out", queue: syncQueue)
    }

    func accountPrepareExternalOAuth(redirectUri: String) async throws -> PendingExternalOAuth {
        try await call("account_prepare_external_oauth", payload: ["redirect_uri": redirectUri], queue: syncQueue)
    }

    func accountCompleteExternalOAuth(callbackUrl: String) async throws -> AccountStatus {
        try await call("account_complete_external_oauth", payload: ["callback_url": callbackUrl], queue: syncQueue)
    }

    func accountStartDeviceSignIn() async throws -> PendingDeviceFlow {
        try await call("account_start_device_sign_in", queue: syncQueue)
    }

    func accountCancelDeviceSignIn() async throws -> AccountStatus {
        try await call("account_cancel_device_sign_in", queue: syncQueue)
    }

    func accountLoginWithRecoveryKey(handle: String, recoveryKey: String) async throws -> AccountStatus {
        try await call(
            "account_login_with_recovery_key",
            payload: ["handle": handle, "recovery_key": recoveryKey],
            queue: syncQueue
        )
    }

    func accountUnlockWithRecoveryKey(_ recoveryKey: String) async throws -> AccountStatus {
        try await call(
            "account_unlock_with_recovery_key",
            payload: ["recovery_key": recoveryKey],
            queue: syncQueue
        )
    }

    func accountRevokeSession(_ sessionId: String) async throws -> AccountStatus {
        try await call("account_revoke_session", payload: ["session_id": sessionId], queue: syncQueue)
    }

    func accountRefreshStatus() async throws -> AccountStatus {
        try await call("account_refresh_status", queue: syncQueue)
    }

    func accountSetSyncPaused(_ paused: Bool) async throws -> AccountStatus {
        try await call("account_set_sync_paused", payload: ["paused": paused], queue: syncQueue)
    }

    func accountSetIncludeSecrets(_ include: Bool) async throws -> AccountStatus {
        try await call("account_set_include_secrets", payload: ["include": include], queue: syncQueue)
    }

    func accountSyncNow() async throws -> AccountStatus {
        try await call("account_sync_now", queue: syncQueue)
    }

    func accountGetSyncedPrefs() async throws -> SyncedQuietPrefs {
        try await call("account_get_synced_prefs", queue: ioQueue)
    }

    func accountSaveLocalPrefs(_ patch: [String: Any]) async throws -> SyncedQuietPrefs {
        try await call("account_save_local_prefs", payload: ["patch": patch], queue: ioQueue)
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
}

/// Off-main-thread LRU thumbnail loader for Thread list & card grid previews.
/// Checks memory cache -> local disk -> on-demand R2/S3 fetch (with request deduplication
/// and ImageIO downsampling so scrolling photo-rich feeds stays 120Hz and low-memory).
actor QuietAssetImageCache {
    static let shared = QuietAssetImageCache()

    private let cache = NSCache<NSString, UIImage>()
    private var inFlight: [String: Task<UIImage?, Never>] = [:]

    private init() {
        cache.countLimit = 240
        cache.totalCostLimit = 64 * 1024 * 1024
    }

    func clear() {
        cache.removeAllObjects()
        for (_, task) in inFlight {
            task.cancel()
        }
        inFlight.removeAll()
    }

    func image(for relPath: String, client: QuietCoreClient) async -> UIImage? {
        if let cached = cache.object(forKey: relPath as NSString) {
            return cached
        }
        if let existing = inFlight[relPath] {
            return await existing.value
        }

        let task = Task.detached(priority: .utility) { () -> UIImage? in
            // Support remote HTTP(S) image URLs in Markdown notes.
            if relPath.hasPrefix("https://") || relPath.hasPrefix("http://") {
                let remoteURL = URL(string: relPath)
                    ?? relPath.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed).flatMap(URL.init(string:))
                if let remoteURL {
                    var req = URLRequest(url: remoteURL)
                    req.timeoutInterval = 15
                    if let (data, response) = try? await URLSession.shared.data(for: req),
                       let http = response as? HTTPURLResponse,
                       (200..<300).contains(http.statusCode)
                    {
                        return Self.decodeThumbnail(from: data, maxPixelSize: 640)
                    }
                }
                return nil
            }

            // Fast path: already cached on local disk.
            if let localPath = client.resolveAssetPathSync(relPath),
               FileManager.default.fileExists(atPath: localPath),
               let img = Self.decodeThumbnail(at: URL(fileURLWithPath: localPath), maxPixelSize: 640)
            {
                return img
            }

            // Slow path (iOS on-demand sync mode): stream from R2/S3 into local LRU cache.
            if let fetchedPath = await client.ensureAssetAvailable(relPath),
               let img = Self.decodeThumbnail(at: URL(fileURLWithPath: fetchedPath), maxPixelSize: 640)
            {
                return img
            }
            return nil
        }

        inFlight[relPath] = task
        let img = await task.value
        inFlight.removeValue(forKey: relPath)
        if let img {
            let cost = Int(img.size.width * img.size.height * img.scale * img.scale * 4)
            cache.setObject(img, forKey: relPath as NSString, cost: max(1, cost))
        }
        return img
    }

    private static func decodeThumbnail(at url: URL, maxPixelSize: Int) -> UIImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else {
            return UIImage(contentsOfFile: url.path)
        }
        return decodeThumbnail(from: source, maxPixelSize: maxPixelSize)
            ?? UIImage(contentsOfFile: url.path)
    }

    private static func decodeThumbnail(from data: Data, maxPixelSize: Int) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else {
            return UIImage(data: data)
        }
        return decodeThumbnail(from: source, maxPixelSize: maxPixelSize)
            ?? UIImage(data: data)
    }

    private static func decodeThumbnail(from source: CGImageSource, maxPixelSize: Int) -> UIImage? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        ]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            return nil
        }
        return UIImage(cgImage: cg)
    }
}
