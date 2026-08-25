import Foundation

/// A small, local-only teaching set shown when a new quiet server has no notes.
/// The IDs are deliberately namespaced so these examples can never collide with
/// content created through the API.
public enum QuietDemoData {
    public static var contents: [QuietContent] {
        let baseDate = Date(timeIntervalSince1970: 1_756_000_000)

        return [
            makeContent(
                id: "demo-welcome",
                text: "欢迎来到 quiet\n\n这里先阅读，再写入。首页是一条连续的内容流，不要求你先选择类型、Tag 或目录。",
                tags: ["入门"],
                date: baseDate
            ),
            makeContent(
                id: "demo-short",
                text: "先写下来。",
                tags: ["写入"],
                date: baseDate.addingTimeInterval(-60 * 30)
            ),
            makeContent(
                id: "demo-capture",
                text: "点击右下角的 +，随手写下一个念头。保存后，它会回到内容流的最上方。",
                tags: ["写入"],
                date: baseDate.addingTimeInterval(-60 * 60)
            ),
            makeContent(
                id: "demo-search",
                text: "需要找回时，用顶部搜索。正文会自动建立全文索引，Tag 也可以一起搜索。",
                tags: ["搜索"],
                date: baseDate.addingTimeInterval(-60 * 60 * 2)
            ),
            makeContent(
                id: "demo-organize",
                text: "先保存，再整理。Tag 和目录是之后的动作；没有归属也完全可以保存。",
                tags: ["整理"],
                date: baseDate.addingTimeInterval(-60 * 60 * 3)
            )
        ]
    }

    public static func isDemo(_ content: QuietContent) -> Bool {
        content.id.hasPrefix("demo-")
    }

    private static func makeContent(id: String, text: String, tags: [String], date: Date) -> QuietContent {
        QuietContent(
            id: id,
            plainText: text,
            markdown: text,
            revision: 1,
            createdAt: date,
            updatedAt: date,
            tags: tags.map {
                QuietTag(id: "demo-tag-\($0)", name: $0, createdAt: date, updatedAt: date)
            }
        )
    }
}
