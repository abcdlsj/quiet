import SwiftUI
import QuietShared

@MainActor
public final class QuietReaderModel: ObservableObject {
    @Published public private(set) var contents: [QuietContent] = []
    @Published public var searchText = ""
    @Published public var isComposerPresented = false
    @Published public private(set) var isOffline = false
    @Published public private(set) var errorMessage: String?

    private let engine: QuietSyncEngine

    public init(engine: QuietSyncEngine) {
        self.engine = engine
    }

    public func load() {
        Task {
            let report = await engine.bootstrap()
            contents = report.contents
            isOffline = report.offline
        }
    }

    public func synchronize() {
        Task {
            let report = await engine.synchronize()
            contents = report.contents
            isOffline = report.offline
        }
    }

    public func save(text: String, body: JSONValue? = nil) {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        Task {
            if let content = await engine.save(text: text, body: body) {
                contents.removeAll { $0.id == content.id }
                contents.insert(content, at: 0)
            }
            isComposerPresented = false
        }
    }

    public var visibleContents: [QuietContent] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return contents }
        return contents.filter { content in
            content.plainText.localizedCaseInsensitiveContains(query) || content.tags.contains { $0.name.localizedCaseInsensitiveContains(query) }
        }
    }
}

public struct QuietReaderView: View {
    @StateObject private var model: QuietReaderModel

    public init(model: QuietReaderModel) {
        _model = StateObject(wrappedValue: model)
    }

    public var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if model.visibleContents.isEmpty {
                        ContentUnavailableView("没有内容", systemImage: "text.quote", description: Text("点击右下角 + 写下第一条输出"))
                            .padding(.top, 120)
                    } else {
                        ForEach(model.visibleContents) { content in
                            QuietContentRow(content: content)
                        }
                    }
                }
                .frame(maxWidth: 760, alignment: .leading)
                .padding(.horizontal, 20)
                .padding(.top, 34)
                .padding(.bottom, 120)
                .frame(maxWidth: .infinity)
            }
            .background(.background)
            .navigationTitle("All notes")
            .searchable(text: $model.searchText, prompt: "搜索所有内容")
            .toolbar {
				Button(action: model.synchronize) {
					Image(systemName: model.isOffline ? "icloud.slash" : "arrow.clockwise")
					}
					.accessibilityLabel("同步")
            }
            .overlay(alignment: .bottomTrailing) {
                Button { model.isComposerPresented = true } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 24, weight: .light))
                        .frame(width: 56, height: 56)
                        .background(.background)
                        .overlay(Circle().stroke(.primary, lineWidth: 1))
                        .clipShape(Circle())
                }
                .padding(.trailing, 22)
                .padding(.bottom, 22)
                .accessibilityLabel("写一条新内容")
                .keyboardShortcut("n", modifiers: .command)
            }
        }
        .task { model.load() }
        #if os(iOS)
        .fullScreenCover(isPresented: $model.isComposerPresented) {
            QuietComposerView(bridge: MarkdownEditorBridge()) { text, body in model.save(text: text, body: body) }
        }
        #else
        .sheet(isPresented: $model.isComposerPresented) {
            QuietComposerView(bridge: MarkdownEditorBridge()) { text, body in model.save(text: text, body: body) }
                .frame(minWidth: 680, minHeight: 560)
        }
        #endif
    }
}

private struct QuietContentRow: View {
    let content: QuietContent

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(content.plainText)
                .font(content.plainText.count < 18 ? .system(size: 31, design: .serif) : .system(size: 18, design: .serif))
                .lineSpacing(8)
                .frame(maxWidth: 720, alignment: .leading)
            if !content.tags.isEmpty {
                Text(content.tags.map { "# \($0.name)" }.joined(separator: "  "))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 30)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) { Divider() }
        .opacity(content.isDeleted ? 0.45 : 1)
    }
}
