import XCTest
import Foundation
@testable import QuietShared
@testable import QuietUI

private final class QuietRecordingURLProtocol: URLProtocol {
    static var handler: ((URLRequest) -> (HTTPURLResponse, Data))?
    static var request: URLRequest?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.request = request
        guard let handler = Self.handler else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        let response = handler(request)
        client?.urlProtocol(self, didReceive: response.0, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: response.1)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

final class QuietSharedTests: XCTestCase {
    func testJSONValueAndMarkdownBridgeRoundTrip() throws {
        let bridge = MarkdownEditorBridge()
        let document = bridge.document(from: "第一段\n\n第二段")
        XCTAssertEqual(bridge.plainText(from: document), "第一段\n第二段")
        let encoded = try QuietJSON.encoder().encode(document)
        let decoded = try QuietJSON.decoder().decode(JSONValue.self, from: encoded)
        XCTAssertEqual(document, decoded)
    }

    func testNativeRichTextCodecKeepsFormattingOutOfVisibleText() {
        let attributed = QuietRichTextCodec.attributedText(from: "**粗体** 和 *斜体*")
        let document = QuietRichTextCodec.document(from: attributed)

        XCTAssertEqual(QuietRichTextCodec.plainText(from: attributed), "粗体 和 斜体")
        XCTAssertTrue(containsMark("strong", in: document))
        XCTAssertTrue(containsMark("em", in: document))
        XCTAssertEqual(QuietRichTextCodec.markdown(from: attributed), "**粗体** 和 *斜体*")
    }

    func testNativeRichTextCommandAppliesAttributesToSelection() {
        let attributed = QuietRichTextCodec.attributedText(from: "可见格式")
        let result = QuietRichTextCodec.applying(
            .bold,
            to: attributed,
            selectedRange: NSRange(location: 0, length: attributed.length),
            typingAttributes: QuietRichTextCodec.defaultTypingAttributes
        )

        XCTAssertEqual(QuietRichTextCodec.plainText(from: result.attributedText), "可见格式")
        XCTAssertTrue(containsMark("strong", in: QuietRichTextCodec.document(from: result.attributedText)))
    }

    func testNativeRichTextImageProjectsToDocumentAndMarkdown() {
        let attributed = QuietRichTextCodec.attributedText(from: "")
        let attachment = QuietAttachment(id: "att-1", filename: "pixel.png", mimeType: "image/png", size: 68, sha256: "hash", url: "/v1/attachments/att-1")
        let imageData = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")!
        let result = QuietRichTextCodec.applying(
            .image,
            to: attributed,
            selectedRange: NSRange(location: 0, length: 0),
            typingAttributes: QuietRichTextCodec.defaultTypingAttributes,
            imageAttachment: attachment,
            imageData: imageData
        )

        XCTAssertNotNil(result.attributedText.attribute(.attachment, at: 0, effectiveRange: nil))
        XCTAssertTrue(QuietRichTextCodec.containsImage(in: result.attributedText))
        XCTAssertTrue(containsMark("image", in: QuietRichTextCodec.document(from: result.attributedText)))
        XCTAssertEqual(QuietRichTextCodec.markdown(from: result.attributedText), "![pixel.png](/v1/attachments/att-1)")
    }

    func testTaskListProjectsAndTogglesWithoutLeakingMarkersIntoPlainText() {
        let attributed = QuietRichTextCodec.attributedText(from: "- [ ] first\n- [x] done")
        XCTAssertEqual(QuietRichTextCodec.plainText(from: attributed), "first\ndone")
        XCTAssertEqual(QuietRichTextCodec.markdown(from: attributed), "- [ ] first\n- [x] done")
        XCTAssertTrue(containsMark("task_list", in: QuietRichTextCodec.document(from: attributed)))

        let checked = QuietRichTextCodec.toggledTask(in: attributed, at: 0)
        XCTAssertEqual(QuietRichTextCodec.markdown(from: checked), "- [x] first\n- [x] done")
        XCTAssertEqual(QuietRichTextCodec.plainText(from: checked), "first\ndone")

        let emptyTask = QuietRichTextCodec.applying(
            .task,
            to: QuietRichTextCodec.attributedText(from: ""),
            selectedRange: NSRange(location: 0, length: 0),
            typingAttributes: QuietRichTextCodec.defaultTypingAttributes
        )
        XCTAssertEqual(emptyTask.attributedText.string, "☐ ")
        XCTAssertTrue(containsMark("task_list", in: QuietRichTextCodec.document(from: emptyTask.attributedText)))
    }

    func testTableProjectsToProseMirrorAndGFMMarkdown() throws {
        let inserted = QuietRichTextCodec.applying(
            .table,
            to: QuietRichTextCodec.attributedText(from: ""),
            selectedRange: NSRange(location: 0, length: 0),
            typingAttributes: QuietRichTextCodec.defaultTypingAttributes
        )
        XCTAssertNotNil(inserted.attributedText.attribute(.attachment, at: 0, effectiveRange: nil))
        XCTAssertNil(inserted.attributedText.attribute(.link, at: 0, effectiveRange: nil))
        let tableID = try XCTUnwrap(QuietRichTextCodec.tableID(in: inserted.attributedText, at: max(0, inserted.selectedRange.location - 1)))
        let table = QuietTable(id: tableID, rows: [["姓名", "状态"], ["小 quiet", "进行中"]])
        let edited = QuietRichTextCodec.updating(table: table, in: inserted.attributedText)
        let document = QuietRichTextCodec.document(from: edited)

        XCTAssertTrue(containsMark("table", in: document))
        XCTAssertEqual(QuietRichTextCodec.plainText(from: edited), "姓名\t状态\n小 quiet\t进行中")
        XCTAssertEqual(
            QuietRichTextCodec.markdown(from: edited),
            "| 姓名 | 状态 |\n| --- | --- |\n| 小 quiet | 进行中 |"
        )

        let roundTrip = QuietRichTextCodec.attributedText(from: QuietRichTextCodec.markdown(from: edited))
        XCTAssertEqual(QuietRichTextCodec.markdown(from: roundTrip), QuietRichTextCodec.markdown(from: edited))
    }

    func testTableModelKeepsRowsRectangularWhenAddingAndRemovingCells() {
        var table = QuietTable(id: "table-2", rows: [["a"], ["b", "c"]])
        XCTAssertEqual(table.columnCount, 2)
        table.addRow()
        table.addColumn()
        XCTAssertEqual(table.rows.count, 3)
        XCTAssertTrue(table.rows.allSatisfy { $0.count == 3 })
        table.removeRow(at: 1)
        table.removeColumn(at: 0)
        XCTAssertEqual(table.rows.count, 2)
        XCTAssertTrue(table.rows.allSatisfy { $0.count == 2 })
    }

    func testUnixLineNavigationBoundaries() {
        let text = "第一行\nsecond line"
        let value = text as NSString

        XCTAssertEqual(QuietTextEditingNavigation.lineStart(in: value, location: 2), 0)
        XCTAssertEqual(QuietTextEditingNavigation.lineEnd(in: value, location: 2), 3)
        XCTAssertEqual(QuietTextEditingNavigation.lineStart(in: value, location: 6), 4)
        XCTAssertEqual(QuietTextEditingNavigation.lineEnd(in: value, location: 6), value.length)
    }

    func testWireModelsUseSnakeCase() throws {
        let input = CreateContentInput(mutationID: "m-1", plainText: "hello", containerIDs: ["box-1"])
        let data = try QuietJSON.encoder().encode(input)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(object["mutation_id"] as? String, "m-1")
        XCTAssertEqual(object["container_ids"] as? [String], ["box-1"])
    }

    func testAPIClientUploadsAttachmentWithAuthAndMultipartHeaders() async throws {
        let attachment = QuietAttachment(
            id: "att-upload",
            filename: "photo.jpg",
            mimeType: "image/jpeg",
            size: 3,
            sha256: "abc",
            url: "/v1/attachments/att-upload"
        )
        let responseData = try QuietJSON.encoder().encode(attachment)
        QuietRecordingURLProtocol.handler = { request in
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 201,
                httpVersion: nil,
                headerFields: ["Content-Type": "application/json"]
            )!
            return (response, responseData)
        }
        QuietRecordingURLProtocol.request = nil
        defer {
            QuietRecordingURLProtocol.handler = nil
            QuietRecordingURLProtocol.request = nil
        }

        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [QuietRecordingURLProtocol.self]
        let session = URLSession(configuration: configuration)
        let api = QuietAPIClient(
            baseURL: URL(string: "http://quiet.test")!,
            token: "secret-token",
            session: session
        )
        let result = try await api.uploadAttachment(
            data: Data([0xFF, 0xD8, 0xFF]),
            filename: "../photo.jpg",
            mimeType: "image/jpeg"
        )

        XCTAssertEqual(result.id, attachment.id)
        let request = try XCTUnwrap(QuietRecordingURLProtocol.request)
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer secret-token")
        XCTAssertTrue(request.value(forHTTPHeaderField: "Content-Type")?.hasPrefix("multipart/form-data; boundary=") == true)
        XCTAssertEqual(request.value(forHTTPHeaderField: "Accept"), "application/json")
    }

    func testAPIClientExplainsUnauthorizedAttachmentResponse() async throws {
        let responseData = try QuietJSON.encoder().encode(ErrorResponse(
            error: "authentication required",
            code: "unauthorized",
            message: "authentication required",
            requestID: "req-test"
        ))
        QuietRecordingURLProtocol.handler = { request in
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 401,
                httpVersion: nil,
                headerFields: ["Content-Type": "application/json"]
            )!
            return (response, responseData)
        }
        defer {
            QuietRecordingURLProtocol.handler = nil
            QuietRecordingURLProtocol.request = nil
        }

        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [QuietRecordingURLProtocol.self]
        let session = URLSession(configuration: configuration)
        let api = QuietAPIClient(baseURL: URL(string: "http://quiet.test")!, session: session)

        do {
            _ = try await api.uploadAttachment(data: Data([0x01]), filename: "photo.jpg", mimeType: "image/jpeg")
            XCTFail("expected unauthorized response")
        } catch {
            XCTAssertEqual(error.localizedDescription, "没有权限：请检查客户端 QUIET_TOKEN（或服务端 QUIET_AUTH_TOKEN）是否一致")
        }
    }

    func testDemoDataIsLocalAndNamespaced() {
        let contents = QuietDemoData.contents
        XCTAssertGreaterThanOrEqual(contents.count, 4)
        XCTAssertEqual(Set(contents.map(\.id)).count, contents.count)
        XCTAssertTrue(contents.allSatisfy(QuietDemoData.isDemo))
        XCTAssertTrue(contents.contains { $0.plainText.contains("全文索引") })
        XCTAssertTrue(contents.contains { $0.plainText == "先写下来。" })
    }

    @MainActor
    func testReaderModelFiltersByTagWithoutSearchText() {
        let cacheURL = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathComponent("cache.json")
        let api = QuietAPIClient(baseURL: URL(string: "http://127.0.0.1:1")!)
        let model = QuietReaderModel(engine: QuietSyncEngine(api: api, cache: QuietCache(fileURL: cacheURL)))

        model.activeTag = "写入"

        XCTAssertEqual(model.visibleContents.map(\.id), ["demo-short", "demo-capture"])
    }

    func testOfflineUpdateQueuesPatchAndUpdatesCache() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let cache = QuietCache(fileURL: directory.appendingPathComponent("cache.json"))
        let original = QuietContent(id: "content-1", plainText: "原文")
        try await cache.replace(contents: [original])
        let api = QuietAPIClient(baseURL: URL(string: "http://127.0.0.1:1")!)
        let engine = QuietSyncEngine(api: api, cache: cache)

        let updated = await engine.update(contentID: original.id, text: "修改后的内容")

        XCTAssertEqual(updated?.plainText, "修改后的内容")
        let snapshot = await cache.current()
        XCTAssertEqual(snapshot.contents[original.id]?.plainText, "修改后的内容")
        XCTAssertEqual(snapshot.pending.count, 1)
        XCTAssertEqual(snapshot.pending.first?.patch?.plainText, "修改后的内容")
    }

    func testCachePersistsAndAppliesDelete() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let cache = QuietCache(fileURL: directory.appendingPathComponent("cache.json"))
        let content = QuietContent(id: "one", plainText: "hello")
        try await cache.replace(contents: [content], cursor: "4")
        let loaded = try await cache.load()
        XCTAssertEqual(loaded.cursor, "4")
        XCTAssertEqual(loaded.contents["one"]?.plainText, "hello")
        let deleted = QuietContent(id: "one", plainText: "hello", revision: 2, deletedAt: .now)
        let change = SyncChange(cursor: 5, entity: "content", entityID: "one", operation: "delete", revision: 2, mutationID: "m-2", createdAt: .now, content: deleted, payload: nil)
        try await cache.apply(SyncResponse(changes: [change], nextCursor: "5", hasMore: false))
        let current = await cache.current()
        XCTAssertNil(current.contents["one"])
    }

    private func containsMark(_ name: String, in value: JSONValue) -> Bool {
        switch value {
        case .object(let object):
            if case .string(let type)? = object["type"], type == name { return true }
            return object.values.contains { containsMark(name, in: $0) }
        case .array(let values):
            return values.contains { containsMark(name, in: $0) }
        case .string, .number, .bool, .null:
            return false
        }
    }
}
