import Foundation
import UIKit

enum DocumentKind: String, Codable, Hashable {
    case stream
    case page
}

struct DocumentRecord: Codable, Identifiable, Hashable {
    let id: String
    let relPath: String
    let kind: DocumentKind
    let parentId: String?
    let sortOrder: Int64
    let title: String
    let excerpt: String
    let previewMarkdown: String
    let isTruncated: Bool
    let charCount: Int
    let tags: [String]
    let agentProcessed: Bool
    let metaJson: String
    let contentHash: String
    let createdMs: Int64
    let updatedMs: Int64
    let images: [String]

    enum CodingKeys: String, CodingKey {
        case id
        case relPath = "rel_path"
        case kind
        case parentId = "parent_id"
        case sortOrder = "sort_order"
        case title
        case excerpt
        case previewMarkdown = "preview_markdown"
        case isTruncated = "is_truncated"
        case charCount = "char_count"
        case tags
        case agentProcessed = "agent_processed"
        case metaJson = "meta_json"
        case contentHash = "content_hash"
        case createdMs = "created_ms"
        case updatedMs = "updated_ms"
        case images
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        relPath = try c.decode(String.self, forKey: .relPath)
        kind = try c.decode(DocumentKind.self, forKey: .kind)
        parentId = try c.decodeIfPresent(String.self, forKey: .parentId)
        sortOrder = try c.decode(Int64.self, forKey: .sortOrder)
        title = try c.decode(String.self, forKey: .title)
        excerpt = try c.decode(String.self, forKey: .excerpt)
        previewMarkdown = try c.decodeIfPresent(String.self, forKey: .previewMarkdown) ?? ""
        isTruncated = try c.decode(Bool.self, forKey: .isTruncated)
        charCount = try c.decode(Int.self, forKey: .charCount)
        tags = try c.decode([String].self, forKey: .tags)
        agentProcessed = try c.decode(Bool.self, forKey: .agentProcessed)
        metaJson = try c.decode(String.self, forKey: .metaJson)
        contentHash = try c.decode(String.self, forKey: .contentHash)
        createdMs = try c.decode(Int64.self, forKey: .createdMs)
        updatedMs = try c.decode(Int64.self, forKey: .updatedMs)
        images = try c.decode([String].self, forKey: .images)
    }

    var effectivePreviewMarkdown: String {
        previewMarkdown.isEmpty ? excerpt : previewMarkdown
    }

    var monthKey: String {
        let date = Date(timeIntervalSince1970: TimeInterval(createdMs) / 1000.0)
        let cal = Calendar(identifier: .gregorian)
        let comps = cal.dateComponents([.year, .month], from: date)
        return String(format: "%04d-%02d", comps.year ?? 2026, comps.month ?? 1)
    }
}

struct BacklinkItem: Codable, Hashable, Identifiable {
    let sourceId: String
    let sourceTitle: String
    let sourceCreatedMs: Int64
    let sourceExcerpt: String
    let sourceRelPath: String
    let contextLine: String

    var id: String { sourceId }
    var displayTitle: String {
        NoteLink.label(title: sourceTitle, excerpt: sourceExcerpt, createdMs: sourceCreatedMs)
    }

    enum CodingKeys: String, CodingKey {
        case sourceId = "source_id"
        case sourceTitle = "source_title"
        case sourceCreatedMs = "source_created_ms"
        case sourceExcerpt = "source_excerpt"
        case sourceRelPath = "source_rel_path"
        case contextLine = "context_line"
    }
}

struct PageTreeNode: Codable, Identifiable, Hashable {
    let id: String
    let relPath: String
    let title: String
    let excerpt: String
    let previewMarkdown: String
    let sortOrder: Int64
    let charCount: Int
    let totalCharCount: Int
    let images: [String]
    let children: [PageTreeNode]

    enum CodingKeys: String, CodingKey {
        case id
        case relPath = "rel_path"
        case title
        case excerpt
        case previewMarkdown = "preview_markdown"
        case sortOrder = "sort_order"
        case charCount = "char_count"
        case totalCharCount = "total_char_count"
        case images
        case children
    }

    init(
        id: String,
        relPath: String,
        title: String,
        excerpt: String,
        previewMarkdown: String = "",
        sortOrder: Int64,
        charCount: Int,
        totalCharCount: Int,
        images: [String],
        children: [PageTreeNode]
    ) {
        self.id = id
        self.relPath = relPath
        self.title = title
        self.excerpt = excerpt
        self.previewMarkdown = previewMarkdown
        self.sortOrder = sortOrder
        self.charCount = charCount
        self.totalCharCount = totalCharCount
        self.images = images
        self.children = children
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        relPath = try c.decode(String.self, forKey: .relPath)
        title = try c.decode(String.self, forKey: .title)
        excerpt = try c.decode(String.self, forKey: .excerpt)
        previewMarkdown = try c.decodeIfPresent(String.self, forKey: .previewMarkdown) ?? ""
        sortOrder = try c.decode(Int64.self, forKey: .sortOrder)
        charCount = try c.decode(Int.self, forKey: .charCount)
        totalCharCount = try c.decode(Int.self, forKey: .totalCharCount)
        images = try c.decode([String].self, forKey: .images)
        children = try c.decode([PageTreeNode].self, forKey: .children)
    }

    var displayTitle: String {
        title.isEmpty ? "Untitled" : title
    }

    var descendantCount: Int {
        children.reduce(children.count) { $0 + $1.descendantCount }
    }
}

struct DocumentDetail: Codable, Hashable {
    let record: DocumentRecord
    let bodyMarkdown: String
    let rawMarkdown: String
    let children: [PageTreeNode]
    let backlinks: [BacklinkItem]

    enum CodingKeys: String, CodingKey {
        case record
        case bodyMarkdown = "body_markdown"
        case rawMarkdown = "raw_markdown"
        case children
        case backlinks
    }
}

struct StreamListResult: Codable {
    let items: [DocumentRecord]
    let total: Int
    let hasMore: Bool

    enum CodingKeys: String, CodingKey {
        case items
        case total
        case hasMore = "has_more"
    }
}

struct MonthBucket: Codable, Identifiable, Hashable {
    let month: String
    let count: Int
    let firstOffset: Int

    var id: String { month }

    enum CodingKeys: String, CodingKey {
        case month
        case count
        case firstOffset = "first_offset"
    }
}

enum ReviewMode: String, Codable, Hashable {
    case randomWalk = "random_walk"
    case onThisDay = "on_this_day"

    var label: String {
        switch self {
        case .randomWalk: return "Random Walk"
        case .onThisDay: return "On This Day"
        }
    }

    var icon: String {
        switch self {
        case .randomWalk: return "shuffle"
        case .onThisDay: return "calendar"
        }
    }
}

struct SearchResult: Codable, Identifiable, Hashable {
    let id: String
    let relPath: String
    let kind: DocumentKind
    let title: String
    let snippet: String
    let tags: [String]
    let createdMs: Int64
    let updatedMs: Int64
    let score: Double

    enum CodingKeys: String, CodingKey {
        case id
        case relPath = "rel_path"
        case kind
        case title
        case snippet
        case tags
        case createdMs = "created_ms"
        case updatedMs = "updated_ms"
        case score
    }
}

struct SearchResponse: Codable {
    let results: [SearchResult]
    let elapsedMs: Double

    enum CodingKeys: String, CodingKey {
        case results
        case elapsedMs = "elapsed_ms"
    }
}

struct ActivityDay: Codable, Hashable {
    let date: String
    let created: Int
    let edited: Int
}

struct ActivityHeatmap: Codable, Hashable {
    let startDate: String
    let endDate: String
    let days: [ActivityDay]
    let maxCount: Int
    let totalCreated: Int
    let totalEdited: Int
    let documentCount: Int

    enum CodingKeys: String, CodingKey {
        case startDate = "start_date"
        case endDate = "end_date"
        case days
        case maxCount = "max_count"
        case totalCreated = "total_created"
        case totalEdited = "total_edited"
        case documentCount = "document_count"
    }
}

struct WorkspaceStats: Codable, Hashable {
    let workspacePath: String
    let streamCount: Int
    let pageCount: Int
    let totalChars: Int
    let indexBytes: UInt64

    enum CodingKeys: String, CodingKey {
        case workspacePath = "workspace_path"
        case streamCount = "stream_count"
        case pageCount = "page_count"
        case totalChars = "total_chars"
        case indexBytes = "index_bytes"
    }
}

struct AssetUploadResult: Codable {
    let hash: String
    let relPath: String
    let byteSize: UInt64
    let deduplicated: Bool

    enum CodingKeys: String, CodingKey {
        case hash
        case relPath = "rel_path"
        case byteSize = "byte_size"
        case deduplicated
    }
}

struct DeleteDocumentResult: Codable {
    let deletedIds: [String]
    let deletedCount: Int

    enum CodingKeys: String, CodingKey {
        case deletedIds = "deleted_ids"
        case deletedCount = "deleted_count"
    }
}

struct RecentViewEntry: Codable, Identifiable, Hashable {
    let key: String
    let kind: String
    let docId: String?
    let path: String
    let title: String
    let viewedMs: Int64
    let workspacePath: String

    var id: String { key }

    enum CodingKeys: String, CodingKey {
        case key
        case kind
        case docId = "doc_id"
        case path
        case title
        case viewedMs = "viewed_ms"
        case workspacePath = "workspace_path"
    }
}

/// Navigation route inside the Pages / Document NavigationStack.
enum QuietRoute: Hashable {
    case document(id: String)
    case pageFolder(pageId: String)
}

enum MediaSyncPolicy: String, Codable, CaseIterable, Identifiable {
    case eager
    case onDemand = "on_demand"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .eager: return "Eager (all images)"
        case .onDemand: return "On-demand (1 GB LRU)"
        }
    }
}

struct S3SyncConfig: Codable, Hashable {
    var provider: String
    var endpoint: String
    var region: String
    var bucket: String
    var prefix: String
    var forcePathStyle: Bool
    var accessKeyId: String
    var secretAccessKey: String
    var encryptionKey: String?
    var mediaPolicy: MediaSyncPolicy
    var mediaCacheMaxBytes: UInt64
    var deviceName: String
    var deviceId: String
    var enabled: Bool
    var pollIntervalSecs: UInt64

    enum CodingKeys: String, CodingKey {
        case provider, endpoint, region, bucket, prefix, enabled
        case forcePathStyle = "force_path_style"
        case accessKeyId = "access_key_id"
        case secretAccessKey = "secret_access_key"
        case encryptionKey = "encryption_key"
        case mediaPolicy = "media_policy"
        case mediaCacheMaxBytes = "media_cache_max_bytes"
        case deviceName = "device_name"
        case deviceId = "device_id"
        case pollIntervalSecs = "poll_interval_secs"
    }

    static func emptyR2() -> S3SyncConfig {
        S3SyncConfig(
            provider: "r2",
            endpoint: "",
            region: "auto",
            bucket: "",
            prefix: "",
            forcePathStyle: true,
            accessKeyId: "",
            secretAccessKey: "",
            encryptionKey: nil,
            mediaPolicy: .onDemand,
            mediaCacheMaxBytes: 1_073_741_824,
            deviceName: UIDevice.current.name,
            deviceId: "",
            enabled: true,
            pollIntervalSecs: 60
        )
    }
}

struct SyncConflict: Codable, Hashable, Identifiable {
    let relPath: String
    let conflictCopyPath: String
    let remoteDevice: String
    let detectedMs: Int64

    var id: String { "\(relPath):\(conflictCopyPath)" }

    enum CodingKeys: String, CodingKey {
        case relPath = "rel_path"
        case conflictCopyPath = "conflict_copy_path"
        case remoteDevice = "remote_device"
        case detectedMs = "detected_ms"
    }
}

struct SyncReport: Codable {
    let pulledOps: Int
    let pulledFiles: Int
    let pulledDeletes: Int
    let pulledAssets: Int
    let autoMerged: Int
    let conflicts: [SyncConflict]
    let pushedFiles: Int
    let pushedDeletes: Int
    let pushedAssets: Int
    let compacted: Bool
    let dryRun: Bool
    let elapsedMs: UInt64

    enum CodingKeys: String, CodingKey {
        case pulledOps = "pulled_ops"
        case pulledFiles = "pulled_files"
        case pulledDeletes = "pulled_deletes"
        case pulledAssets = "pulled_assets"
        case autoMerged = "auto_merged"
        case conflicts
        case pushedFiles = "pushed_files"
        case pushedDeletes = "pushed_deletes"
        case pushedAssets = "pushed_assets"
        case compacted
        case dryRun = "dry_run"
        case elapsedMs = "elapsed_ms"
    }
}

struct SyncStatus: Codable, Hashable {
    let configured: Bool
    let enabled: Bool
    let provider: String?
    let endpoint: String?
    let bucket: String?
    let encrypted: Bool
    let mediaPolicy: MediaSyncPolicy
    let deviceName: String?
    let deviceId: String?
    let lastSyncMs: Int64?
    let lastError: String?
    let trackedFiles: Int
    let remoteAssets: Int
    let cachedAssets: Int
    let appliedOps: Int
    let pendingLocalChanges: Int
    let stateDir: String
    let recentConflicts: [SyncConflict]

    enum CodingKeys: String, CodingKey {
        case configured, enabled, provider, endpoint, bucket, encrypted
        case mediaPolicy = "media_policy"
        case deviceName = "device_name"
        case deviceId = "device_id"
        case lastSyncMs = "last_sync_ms"
        case lastError = "last_error"
        case trackedFiles = "tracked_files"
        case remoteAssets = "remote_assets"
        case cachedAssets = "cached_assets"
        case appliedOps = "applied_ops"
        case pendingLocalChanges = "pending_local_changes"
        case stateDir = "state_dir"
        case recentConflicts = "recent_conflicts"
    }
}

struct AccountUserInfo: Codable, Hashable {
    let id: String
    let email: String
    let handle: String
    let displayName: String
    let plan: String
    let isOwner: Bool
    let status: String
}

struct AccountSessionInfo: Codable, Hashable, Identifiable {
    let id: String
    let appId: String
    let deviceId: String
    let deviceName: String
    let platform: String
    let appVersion: String
    let createdAt: String
    let lastSeenAt: String
    let current: Bool
}

struct PendingDeviceFlow: Codable, Hashable {
    let deviceCode: String
    let userCode: String
    let verificationUri: String
    let verificationUriComplete: String
    let qrSvg: String
    let expiresIn: Int64
    let interval: Int64
    let expiresAt: Int64
}

struct PendingExternalOAuth: Codable, Hashable {
    let authorizeUrl: String
    let state: String
    let redirectUri: String
}

struct AccountStatus: Codable, Hashable {
    let configured: Bool
    let serverUrl: String
    let appId: String
    let namespace: String
    let signedIn: Bool
    let vaultUnlocked: Bool
    let vaultInitialized: Bool
    let syncPaused: Bool
    let includeSecrets: Bool
    let syncing: Bool
    let pendingSync: Bool
    let revision: Int64
    let secondaryRevisions: [String: Int64]
    let lastSyncAt: String
    let lastError: String
    let deviceId: String
    let deviceName: String
    let user: AccountUserInfo?
    let pendingDevice: PendingDeviceFlow?
    let sessions: [AccountSessionInfo]
}

struct SyncedTypographyPrefs: Codable, Hashable {
    let uiFont: String?
    let contentFont: String?
    let contentSize: Double?
    let contentLeading: Double?
}

struct SyncedQuietPrefs: Codable, Hashable {
    let theme: String?
    let feedName: String?
    let streamLayout: String?
    let streamHeatmapOpen: Bool?
    let typography: SyncedTypographyPrefs?
    let hideMarkdownTitle: Bool?
    let uploadOriginalImages: Bool?
}
