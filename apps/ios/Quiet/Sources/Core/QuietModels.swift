import Foundation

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
    let sourceRelPath: String
    let contextLine: String

    var id: String { "\(sourceId):\(contextLine)" }

    enum CodingKeys: String, CodingKey {
        case sourceId = "source_id"
        case sourceTitle = "source_title"
        case sourceRelPath = "source_rel_path"
        case contextLine = "context_line"
    }
}

struct PageTreeNode: Codable, Identifiable, Hashable {
    let id: String
    let relPath: String
    let title: String
    let excerpt: String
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
        case sortOrder = "sort_order"
        case charCount = "char_count"
        case totalCharCount = "total_char_count"
        case images
        case children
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
