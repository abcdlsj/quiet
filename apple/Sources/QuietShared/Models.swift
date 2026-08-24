import Foundation

/// A lossless enough JSON value for ProseMirror nodes and marks. The server
/// keeps the canonical document; clients only need to preserve unknown fields.
public enum JSONValue: Codable, Equatable, Hashable, Sendable {
    case object([String: JSONValue])
    case array([JSONValue])
    case string(String)
    case number(Double)
    case bool(Bool)
    case null

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([String: JSONValue].self) {
            self = .object(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unsupported JSON value")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .object(let value): try container.encode(value)
        case .array(let value): try container.encode(value)
        case .string(let value): try container.encode(value)
        case .number(let value): try container.encode(value)
        case .bool(let value): try container.encode(value)
        case .null: try container.encodeNil()
        }
    }
}

public struct QuietTag: Codable, Equatable, Hashable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let parentID: String?
    public let createdAt: Date
    public let updatedAt: Date

    public init(id: String, name: String, parentID: String? = nil, createdAt: Date = .now, updatedAt: Date = .now) {
        self.id = id
        self.name = name
        self.parentID = parentID
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }

    enum CodingKeys: String, CodingKey { case id, name, parentID = "parent_id", createdAt = "created_at", updatedAt = "updated_at" }
}

public struct QuietContainer: Codable, Equatable, Hashable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let parentID: String?
    public let createdAt: Date
    public let updatedAt: Date

    public init(id: String, name: String, parentID: String? = nil, createdAt: Date = .now, updatedAt: Date = .now) {
        self.id = id
        self.name = name
        self.parentID = parentID
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }

    enum CodingKeys: String, CodingKey { case id, name, parentID = "parent_id", createdAt = "created_at", updatedAt = "updated_at" }
}

public struct QuietAttachment: Codable, Equatable, Hashable, Identifiable, Sendable {
    public let id: String
    public let contentID: String?
    public let filename: String
    public let mimeType: String
    public let size: Int64
    public let sha256: String
    public let url: String?
    public let createdAt: Date

    public init(id: String, contentID: String? = nil, filename: String, mimeType: String, size: Int64, sha256: String, url: String? = nil, createdAt: Date = .now) {
        self.id = id
        self.contentID = contentID
        self.filename = filename
        self.mimeType = mimeType
        self.size = size
        self.sha256 = sha256
        self.url = url
        self.createdAt = createdAt
    }

    enum CodingKeys: String, CodingKey { case id, contentID = "content_id", filename, mimeType = "mime_type", size, sha256, url, createdAt = "created_at" }
}

public struct QuietContent: Codable, Equatable, Hashable, Identifiable, Sendable {
    public let id: String
    public var kind: String
    public var plainText: String
    public var body: JSONValue?
    public var markdown: String?
    public var revision: Int64
    public var mutationID: String?
    public let createdAt: Date
    public var updatedAt: Date
    public var deletedAt: Date?
    public var tags: [QuietTag]
    public var containers: [QuietContainer]
    public var attachments: [QuietAttachment]

    public init(id: String, kind: String = "content", plainText: String, body: JSONValue? = nil, markdown: String? = nil, revision: Int64 = 1, mutationID: String? = nil, createdAt: Date = .now, updatedAt: Date = .now, deletedAt: Date? = nil, tags: [QuietTag] = [], containers: [QuietContainer] = [], attachments: [QuietAttachment] = []) {
        self.id = id
        self.kind = kind
        self.plainText = plainText
        self.body = body
        self.markdown = markdown
        self.revision = revision
        self.mutationID = mutationID
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.deletedAt = deletedAt
        self.tags = tags
        self.containers = containers
        self.attachments = attachments
    }

    enum CodingKeys: String, CodingKey {
        case id, kind, plainText = "plain_text", body, markdown, revision, mutationID = "mutation_id", createdAt = "created_at", updatedAt = "updated_at", deletedAt = "deleted_at", tags, containers, attachments
    }

    public var isDeleted: Bool { deletedAt != nil }
}

public struct CreateContentInput: Codable, Equatable, Sendable {
    public var mutationID: String
    public var kind: String?
    public var plainText: String?
    public var body: JSONValue?
    public var markdown: String?
    public var tags: [String]?
    public var containerIDs: [String]?

    public init(mutationID: String = UUID().uuidString, plainText: String? = nil, body: JSONValue? = nil, markdown: String? = nil, kind: String? = nil, tags: [String]? = nil, containerIDs: [String]? = nil) {
        self.mutationID = mutationID
        self.kind = kind
        self.plainText = plainText
        self.body = body
        self.markdown = markdown
        self.tags = tags
        self.containerIDs = containerIDs
    }

    enum CodingKeys: String, CodingKey { case mutationID = "mutation_id", kind, plainText = "plain_text", body, markdown, tags, containerIDs = "container_ids" }
}

public struct PatchContentInput: Codable, Equatable, Sendable {
    public var mutationID: String
    public var kind: String?
    public var plainText: String?
    public var body: JSONValue?
    public var markdown: String?
    public var tags: [String]?
    public var containerIDs: [String]?
    public var deleted: Bool?

    public init(mutationID: String = UUID().uuidString, plainText: String? = nil, body: JSONValue? = nil, markdown: String? = nil, kind: String? = nil, tags: [String]? = nil, containerIDs: [String]? = nil, deleted: Bool? = nil) {
        self.mutationID = mutationID
        self.kind = kind
        self.plainText = plainText
        self.body = body
        self.markdown = markdown
        self.tags = tags
        self.containerIDs = containerIDs
        self.deleted = deleted
    }

    enum CodingKeys: String, CodingKey { case mutationID = "mutation_id", kind, plainText = "plain_text", body, markdown, tags, containerIDs = "container_ids", deleted }
}

public struct StreamResponse: Codable, Sendable {
    public let items: [QuietContent]
    public let nextCursor: String?
    public let hasMore: Bool?

    enum CodingKeys: String, CodingKey { case items, nextCursor = "next_cursor", hasMore = "has_more" }
}

public struct SearchResponse: Codable, Sendable {
    public let query: String
    public let items: [QuietContent]
}

public struct SyncChange: Codable, Sendable {
    public let cursor: Int64
    public let entity: String
    public let entityID: String
    public let operation: String
    public let revision: Int64?
    public let mutationID: String
    public let createdAt: Date
    public let content: QuietContent?
    public let payload: JSONValue?

    enum CodingKeys: String, CodingKey { case cursor, entity, entityID = "entity_id", operation, revision, mutationID = "mutation_id", createdAt = "created_at", content, payload }
}

public struct SyncResponse: Codable, Sendable {
    public let changes: [SyncChange]
    public let nextCursor: String
    public let hasMore: Bool

    enum CodingKeys: String, CodingKey { case changes, nextCursor = "next_cursor", hasMore = "has_more" }
}

public struct ErrorResponse: Codable, Error, Sendable {
    public let error: String
    public let code: String?
    public let message: String?
    public let requestID: String?

    enum CodingKeys: String, CodingKey { case error, code, message, requestID = "request_id" }
}

public enum QuietJSON {
    public static func decoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let value = try container.decode(String.self)
            if let date = ISO8601DateFormatter.quiet.date(from: value) { return date }
            if let date = ISO8601DateFormatter.quietWithoutFraction.date(from: value) { return date }
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Invalid date: \(value)")
        }
        return decoder
    }

    public static func encoder() -> JSONEncoder {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .custom { date, encoder in
            var container = encoder.singleValueContainer()
            try container.encode(ISO8601DateFormatter.quiet.string(from: date))
        }
        return encoder
    }
}

private extension ISO8601DateFormatter {
    static let quiet: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    static let quietWithoutFraction: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()
}
