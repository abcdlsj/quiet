import SwiftUI
import QuietShared

enum QuietLayout {
    static let readingColumn: CGFloat = 720
    static let writingColumn: CGFloat = 720
}

@MainActor
public final class QuietReaderModel: ObservableObject {
    @Published public private(set) var contents: [QuietContent] = QuietDemoData.contents
    @Published public var searchText = ""
    @Published public var isComposerPresented = false
    @Published public private(set) var isOffline = false
    @Published public private(set) var isShowingDemo = true
    @Published public private(set) var errorMessage: String?

    private let engine: QuietSyncEngine

    public init(engine: QuietSyncEngine) {
        self.engine = engine
    }

    public func load() {
        Task {
            let report = await engine.bootstrap()
            apply(report)
        }
    }

    public func synchronize() {
        Task {
            let report = await engine.synchronize()
            apply(report)
        }
    }

    public func save(text: String, body: JSONValue? = nil) {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        Task {
            guard let content = await engine.save(text: text, body: body) else { return }
            contents.removeAll { QuietDemoData.isDemo($0) || $0.id == content.id }
            contents.insert(content, at: 0)
            isShowingDemo = false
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

    private func apply(_ report: SyncReport) {
        isOffline = report.offline
        if report.contents.isEmpty {
            contents = QuietDemoData.contents
            isShowingDemo = true
        } else {
            contents = report.contents.sorted { $0.updatedAt > $1.updatedAt }
            isShowingDemo = false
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
                VStack(alignment: .leading, spacing: 0) {
                    QuietStreamHeader(isShowingDemo: model.isShowingDemo)

                    if model.visibleContents.isEmpty {
                        ContentUnavailableView("没有内容", systemImage: "text.quote", description: Text("点击右下角的加号写下第一条输出"))
                            .frame(maxWidth: .infinity)
                            .padding(.top, 120)
                    } else {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            ForEach(Array(model.visibleContents.enumerated()), id: \.element.id) { index, content in
                                QuietContentRow(content: content, showsDivider: index > 0)
                            }
                        }
                    }
                }
                .frame(maxWidth: QuietLayout.readingColumn, alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .center)
                .padding(.horizontal, 24)
                .padding(.top, 34)
                .padding(.bottom, 110)
            }
            .background(Color.clear)
            .navigationTitle("quiet")
            .searchable(text: $model.searchText, prompt: "搜索所有内容")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button(action: model.synchronize) {
                        Image(systemName: model.isOffline ? "icloud.slash" : "arrow.clockwise")
                    }
                    .buttonStyle(.plain)
                    .help(model.isOffline ? "离线，重新同步" : "同步")
                    .accessibilityLabel(model.isOffline ? "离线，重新同步" : "同步")
                }
            }
            .overlay(alignment: .bottomTrailing) {
                QuietComposeButton {
                    model.isComposerPresented = true
                }
                .padding(.trailing, 24)
                .padding(.bottom, 24)
            }
        }
        .task { model.load() }
        #if os(iOS)
        .fullScreenCover(isPresented: $model.isComposerPresented) {
            QuietComposerView(bridge: MarkdownEditorBridge()) { text, body in
                model.save(text: text, body: body)
            }
        }
        #else
        .sheet(isPresented: $model.isComposerPresented) {
            QuietComposerView(bridge: MarkdownEditorBridge()) { text, body in
                model.save(text: text, body: body)
            }
            .frame(minWidth: 780, minHeight: 620)
        }
        #endif
    }
}

private struct QuietStreamHeader: View {
    let isShowingDemo: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text("All notes")
                    .font(.system(size: 17, weight: .regular))
                    .foregroundStyle(.secondary)
                if isShowingDemo {
                    Label("入门示例", systemImage: "sparkles")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
            if isShowingDemo {
                Text("这些内容只用于说明 quiet 的基本用法，不会上传到服务器。点击右下角的加号开始记录。")
                    .font(.system(size: 13))
                    .foregroundStyle(.tertiary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.bottom, isShowingDemo ? 34 : 24)
    }
}

private struct QuietComposeButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "plus")
                .font(.system(size: 18, weight: .semibold))
                .frame(width: 52, height: 52)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .overlay {
            Circle()
                .stroke(Color.primary.opacity(0.42), lineWidth: 1)
                .allowsHitTesting(false)
        }
        .contentShape(Circle())
        .accessibilityLabel("写一条新内容")
        .help("写一条新内容")
        .keyboardShortcut("n", modifiers: .command)
    }
}

private struct QuietContentRow: View {
    let content: QuietContent
    let showsDivider: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(content.plainText)
                .font(content.plainText.count < 18 ? .system(size: 31, design: .serif) : .system(size: 18, design: .serif))
                .lineSpacing(8)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            if !content.tags.isEmpty {
                HStack(spacing: 8) {
                    Image(systemName: "number")
                        .font(.system(size: 11, weight: .medium))
                    Text(content.tags.map { $0.name }.joined(separator: "  "))
                }
                .font(.caption)
                .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 30)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) {
            if showsDivider {
                Divider()
            }
        }
        .opacity(content.isDeleted ? 0.45 : 1)
    }
}
