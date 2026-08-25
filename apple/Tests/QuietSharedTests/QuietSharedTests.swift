import XCTest
@testable import QuietShared

final class QuietSharedTests: XCTestCase {
    func testJSONValueAndMarkdownBridgeRoundTrip() throws {
        let bridge = MarkdownEditorBridge()
        let document = bridge.document(from: "第一段\n\n第二段")
        XCTAssertEqual(bridge.plainText(from: document), "第一段\n第二段")
        let encoded = try QuietJSON.encoder().encode(document)
        let decoded = try QuietJSON.decoder().decode(JSONValue.self, from: encoded)
        XCTAssertEqual(document, decoded)
    }

    func testWireModelsUseSnakeCase() throws {
        let input = CreateContentInput(mutationID: "m-1", plainText: "hello", containerIDs: ["box-1"])
        let data = try QuietJSON.encoder().encode(input)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(object["mutation_id"] as? String, "m-1")
        XCTAssertEqual(object["container_ids"] as? [String], ["box-1"])
    }

    func testDemoDataIsLocalAndNamespaced() {
        let contents = QuietDemoData.contents
        XCTAssertGreaterThanOrEqual(contents.count, 4)
        XCTAssertEqual(Set(contents.map(\.id)).count, contents.count)
        XCTAssertTrue(contents.allSatisfy(QuietDemoData.isDemo))
        XCTAssertTrue(contents.contains { $0.plainText.contains("全文索引") })
        XCTAssertTrue(contents.contains { $0.plainText == "先写下来。" })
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
}
