import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public enum QuietAPIError: Error, LocalizedError, Sendable {
    case invalidResponse
    case server(ErrorResponse)
    case transport(String)

    public var errorDescription: String? {
        switch self {
        case .invalidResponse: return "quiet returned an invalid response"
        case .server(let response):
            if response.code == "unauthorized" || response.code == "forbidden" {
                return "没有权限：请检查客户端 QUIET_TOKEN（或服务端 QUIET_AUTH_TOKEN）是否一致"
            }
            return response.message ?? response.error
        case .transport(let message): return message
        }
    }
}

public actor QuietAPIClient {
    public let baseURL: URL
    public var token: String?
    private let session: URLSession

    public init(baseURL: URL, token: String? = nil, session: URLSession = .shared) {
        self.baseURL = baseURL
        self.token = token
        self.session = session
    }

    public func stream(cursor: String? = nil, limit: Int = 50) async throws -> StreamResponse {
        var components = URLComponents(url: baseURL.appendingPathComponent("v1/stream"), resolvingAgainstBaseURL: false)!
        components.queryItems = [
            cursor.map { URLQueryItem(name: "cursor", value: $0) },
            URLQueryItem(name: "limit", value: String(limit))
        ].compactMap { $0 }
        return try await get(components.url!)
    }

    public func search(query: String, limit: Int = 50) async throws -> SearchResponse {
        var components = URLComponents(url: baseURL.appendingPathComponent("v1/search"), resolvingAgainstBaseURL: false)!
        components.queryItems = [URLQueryItem(name: "q", value: query), URLQueryItem(name: "limit", value: String(limit))]
        return try await get(components.url!)
    }

    public func content(id: String) async throws -> QuietContent {
        try await get(baseURL.appendingPathComponent("v1/contents/").appendingPathComponent(id))
    }

    public func createContent(_ input: CreateContentInput) async throws -> QuietContent {
        try await send(.post, path: "v1/contents", body: input, mutationID: input.mutationID)
    }

    public func patchContent(id: String, input: PatchContentInput) async throws -> QuietContent {
        try await send(.patch, path: "v1/contents/\(id)", body: input, mutationID: input.mutationID)
    }

    public func uploadAttachment(data: Data, filename: String, mimeType: String, contentID: String? = nil) async throws -> QuietAttachment {
        let boundary = "quiet-boundary-\(UUID().uuidString)"
        let mutationID = UUID().uuidString
        var request = URLRequest(url: baseURL.appendingPathComponent("v1/attachments"))
        request.httpMethod = "POST"
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.timeoutInterval = 120

        var body = Data()
        appendMultipartField("mutation_id", value: mutationID, boundary: boundary, to: &body)
        if let contentID, !contentID.isEmpty {
            appendMultipartField("content_id", value: contentID, boundary: boundary, to: &body)
        }
        let safeFilename = multipartFilename(filename)
        let safeMimeType = multipartMimeType(mimeType)
        body.append(Data("--\(boundary)\r\n".utf8))
        body.append(Data("Content-Disposition: form-data; name=\"file\"; filename=\"\(safeFilename)\"\r\n".utf8))
        body.append(Data("Content-Type: \(safeMimeType)\r\n\r\n".utf8))
        body.append(data)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        return try await perform(request, uploadBody: body)
    }

    public func sync(cursor: String = "0", limit: Int = 100) async throws -> SyncResponse {
        var components = URLComponents(url: baseURL.appendingPathComponent("v1/sync"), resolvingAgainstBaseURL: false)!
        components.queryItems = [URLQueryItem(name: "cursor", value: cursor), URLQueryItem(name: "limit", value: String(limit))]
        return try await get(components.url!)
    }

    private func get<T: Decodable>(_ url: URL) async throws -> T {
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        return try await perform(request)
    }

    private enum Method: String { case post = "POST", patch = "PATCH" }

    private func send<T: Encodable, R: Decodable>(_ method: Method, path: String, body: T, mutationID: String) async throws -> R {
        var request = URLRequest(url: baseURL.appendingPathComponent("v1").appendingPathComponent(path))
        request.httpMethod = method.rawValue
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(mutationID, forHTTPHeaderField: "X-Mutation-ID")
        request.httpBody = try QuietJSON.encoder().encode(body)
        return try await perform(request)
    }

    private func perform<T: Decodable>(_ request: URLRequest, uploadBody: Data? = nil) async throws -> T {
        var request = request
        if let token, !token.isEmpty { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let data: Data
        let response: URLResponse
        do {
            if let uploadBody {
                (data, response) = try await session.upload(for: request, from: uploadBody)
            } else {
                (data, response) = try await session.data(for: request)
            }
        } catch {
            throw QuietAPIError.transport(error.localizedDescription)
        }
        guard let http = response as? HTTPURLResponse else { throw QuietAPIError.invalidResponse }
        guard (200..<300).contains(http.statusCode) else {
            if let error = try? QuietJSON.decoder().decode(ErrorResponse.self, from: data) { throw QuietAPIError.server(error) }
            if http.statusCode == 401 || http.statusCode == 403 {
                throw QuietAPIError.transport("没有权限：请检查客户端 QUIET_TOKEN（或服务端 QUIET_AUTH_TOKEN）是否一致")
            }
            let detail = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
            if let detail, !detail.isEmpty {
                throw QuietAPIError.transport("HTTP \(http.statusCode): \(detail)")
            }
            throw QuietAPIError.transport("HTTP \(http.statusCode)")
        }
        do { return try QuietJSON.decoder().decode(T.self, from: data) }
        catch { throw QuietAPIError.transport("decode response: \(error.localizedDescription)") }
    }

    /// Multipart headers are parsed by both Go's MIME reader and URLSession.
    /// Strip path components/control characters so a user-provided filename
    /// cannot break the part headers or escape the server's attachment dir.
    private func multipartFilename(_ filename: String) -> String {
        let path = filename.replacingOccurrences(of: "\\", with: "/")
        let component = path.split(separator: "/", omittingEmptySubsequences: true).last.map(String.init) ?? ""
        let cleaned = component
            .replacingOccurrences(of: "\r", with: "")
            .replacingOccurrences(of: "\n", with: "")
            .replacingOccurrences(of: "\"", with: "")
        return cleaned.isEmpty ? "attachment" : cleaned
    }

    private func multipartMimeType(_ mimeType: String) -> String {
        let candidate = mimeType.split(separator: ";", maxSplits: 1, omittingEmptySubsequences: true).first.map(String.init)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !candidate.isEmpty,
              candidate.allSatisfy({ $0.isASCII && !$0.isWhitespace && $0 != "\r" && $0 != "\n" }) else {
            return "application/octet-stream"
        }
        return candidate
    }

    private func appendMultipartField(_ name: String, value: String, boundary: String, to body: inout Data) {
        body.append(Data("--\(boundary)\r\n".utf8))
        body.append(Data("Content-Disposition: form-data; name=\"\(name)\"\r\n\r\n".utf8))
        body.append(Data("\(value)\r\n".utf8))
    }
}
