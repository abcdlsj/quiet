import Foundation
import SwiftUI

enum QuietPrimaryTab: String, CaseIterable {
    case thread
    case pages
}

@MainActor
@Observable
final class QuietStore {
    let settings = QuietSettings()

    private(set) var client: QuietCoreClient?
    private var activeSecurityScopedURL: URL?

    // Navigation & global UI chrome
    var activeTab: QuietPrimaryTab = .thread
    var threadPath: [QuietRoute] = []
    var pagesPath: [QuietRoute] = []
    var isQuickCapturePresented = false
    var isSearchPresented = false
    var isSettingsPresented = false
    var dockCondensed = false
    var toastMessage: String?

    // Workspace stats
    private(set) var stats: WorkspaceStats?
    private(set) var isLoading = true
    private(set) var isReindexing = false

    // Stream (Thread) state
    private(set) var streamItems: [DocumentRecord] = []
    private(set) var streamTotal = 0
    private(set) var streamHasMore = false
    private(set) var monthBuckets: [MonthBucket] = []
    private(set) var streamHeatmap: ActivityHeatmap?
    var activeReviewMode: ReviewMode? = nil
    var activeTagFilter: String? = nil
    var activeMonthFilter: String? = nil

    // Pages state
    private(set) var pageTree: [PageTreeNode] = []
    private(set) var pagesById: [String: PageTreeNode] = [:]
    private(set) var parentById: [String: String] = [:]

    // Recent views & known tags
    private(set) var recentViews: [RecentViewEntry] = []
    private(set) var knownTags: [String] = []

    // Document version counter for invalidating open detail views after edits
    var dataRevision: Int = 0

    private var toastTask: Task<Void, Never>?

    var hasActiveStreamFilter: Bool {
        activeReviewMode != nil || activeTagFilter != nil || activeMonthFilter != nil
    }

    func bootstrap() async {
        isLoading = true
        let targetURL = resolveInitialWorkspaceURL()
        await openWorkspace(at: targetURL, seedIfEmpty: true)
        isLoading = false
    }

    private func resolveInitialWorkspaceURL() -> URL {
        if let bookmark = settings.workspaceBookmark {
            var isStale = false
            if let url = try? URL(
                resolvingBookmarkData: bookmark,
                options: [],
                relativeTo: nil,
                bookmarkDataIsStale: &isStale
            ) {
                if url.startAccessingSecurityScopedResource() {
                    activeSecurityScopedURL = url
                    return url
                }
            }
        }
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        return docs.appendingPathComponent("Quiet", isDirectory: true)
    }

    func switchWorkspace(to url: URL) async {
        let accessed = url.startAccessingSecurityScopedResource()
        if let bookmark = try? url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil) {
            settings.workspaceBookmark = bookmark
        }
        if let prev = activeSecurityScopedURL, prev != url {
            prev.stopAccessingSecurityScopedResource()
        }
        activeSecurityScopedURL = accessed ? url : nil
        threadPath = []
        pagesPath = []
        activeReviewMode = nil
        activeTagFilter = nil
        activeMonthFilter = nil
        await openWorkspace(at: url, seedIfEmpty: false)
        showToast("Opened \(url.lastPathComponent)")
    }

    func resetToLocalWorkspace() async {
        if let prev = activeSecurityScopedURL {
            prev.stopAccessingSecurityScopedResource()
            activeSecurityScopedURL = nil
        }
        settings.workspaceBookmark = nil
        let local = resolveInitialWorkspaceURL()
        await openWorkspace(at: local, seedIfEmpty: false)
        showToast("Switched to local workspace")
    }

    private func openWorkspace(at url: URL, seedIfEmpty: Bool) async {
        do {
            try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
            let newClient = try QuietCoreClient(workspacePath: url.path)
            self.client = newClient
            EditorWebViewPool.shared.attach(client: newClient)

            let currentStats = try await newClient.stats()
            if seedIfEmpty && currentStats.streamCount == 0 && currentStats.pageCount == 0 {
                try await newClient.seedSampleWorkspace()
            }

            await refreshAll()
        } catch {
            showToast("Workspace error: \(error.localizedDescription)")
        }
    }

    func refreshAll() async {
        guard let client else { return }
        do {
            async let statsTask = client.stats()
            async let bucketsTask = client.streamMonthBuckets()
            async let treeTask = client.pageTree()
            async let recentTask = client.listRecentViews()
            async let heatmapTask = client.activityHeatmap(scopeRootId: nil)

            let (newStats, newBuckets, newTree, newRecent, newHeatmap) = try await (
                statsTask, bucketsTask, treeTask, recentTask, heatmapTask
            )

            self.stats = newStats
            self.monthBuckets = newBuckets
            self.applyPageTree(newTree)
            self.recentViews = newRecent
            self.streamHeatmap = newHeatmap

            await reloadStream()
            dataRevision += 1
        } catch {
            showToast(error.localizedDescription)
        }
    }

    func reloadStream() async {
        guard let client else { return }
        do {
            if let mode = activeReviewMode {
                let items = try await client.streamReview(mode: mode, limit: 16)
                self.streamItems = items
                self.streamTotal = items.count
                self.streamHasMore = false
            } else {
                let res = try await client.listStream(
                    limit: 80,
                    offset: 0,
                    month: activeMonthFilter,
                    tag: activeTagFilter
                )
                self.streamItems = res.items
                self.streamTotal = res.total
                self.streamHasMore = res.hasMore
            }
            rebuildKnownTags()
        } catch {
            showToast(error.localizedDescription)
        }
    }

    func loadMoreStreamIfNeeded(currentItemId: String) async {
        guard let client,
              streamHasMore,
              activeReviewMode == nil,
              let idx = streamItems.firstIndex(where: { $0.id == currentItemId }),
              idx >= max(0, streamItems.count - 12)
        else { return }

        do {
            let res = try await client.listStream(
                limit: 80,
                offset: streamItems.count,
                month: activeMonthFilter,
                tag: activeTagFilter
            )
            let existing = Set(streamItems.map(\.id))
            let appended = res.items.filter { !existing.contains($0.id) }
            self.streamItems.append(contentsOf: appended)
            self.streamTotal = res.total
            self.streamHasMore = res.hasMore
            rebuildKnownTags()
        } catch {
            // Non-fatal pagination error
        }
    }

    func setReviewMode(_ mode: ReviewMode?) async {
        activeReviewMode = mode
        if mode != nil {
            activeTagFilter = nil
            activeMonthFilter = nil
        }
        await reloadStream()
    }

    func setTagFilter(_ tag: String?) async {
        activeReviewMode = nil
        activeTagFilter = tag
        await reloadStream()
    }

    func setMonthFilter(_ month: String?) async {
        activeReviewMode = nil
        activeMonthFilter = month
        await reloadStream()
    }

    func clearStreamFilters() async {
        activeReviewMode = nil
        activeTagFilter = nil
        activeMonthFilter = nil
        await reloadStream()
    }

    // MARK: - Mutations

    func addThreadEntry(content: String, title: String?, tags: [String]) async -> DocumentRecord? {
        guard let client else { return nil }
        do {
            let created = try await client.addStreamEntry(content: content, title: title, tags: tags)
            QuietHaptics.success()
            await refreshAll()
            return created
        } catch {
            showToast(error.localizedDescription)
            return nil
        }
    }

    func saveDocumentBody(id: String, bodyMarkdown: String, title: String?) async {
        guard let client else { return }
        do {
            _ = try await client.saveDocumentBody(idOrPath: id, bodyMarkdown: bodyMarkdown, newTitle: title)
            await refreshLightweightAfterSave()
        } catch {
            showToast("Save failed: \(error.localizedDescription)")
        }
    }

    func updateDocumentMetadata(id: String, title: String?, tags: [String]?) async {
        guard let client else { return }
        do {
            _ = try await client.updateDocument(idOrPath: id, title: title, tags: tags)
            await refreshAll()
        } catch {
            showToast(error.localizedDescription)
        }
    }

    func createPage(title: String, parentId: String? = nil) async -> DocumentRecord? {
        guard let client else { return nil }
        do {
            let page = try await client.createPage(title: title, parentId: parentId)
            QuietHaptics.success()
            await refreshAll()
            return page
        } catch {
            showToast(error.localizedDescription)
            return nil
        }
    }

    func movePage(pageId: String, newParentId: String?) async {
        guard let client else { return }
        do {
            let nextTree = try await client.movePage(pageId: pageId, newParentId: newParentId, newIndex: 0)
            applyPageTree(nextTree)
            QuietHaptics.success()
            showToast("Page moved")
        } catch {
            showToast(error.localizedDescription)
        }
    }

    func promoteThreadEntry(streamId: String, title: String?, parentId: String?) async -> DocumentRecord? {
        guard let client else { return nil }
        do {
            let promoted = try await client.promoteStreamToPage(streamId: streamId, title: title, parentId: parentId)
            QuietHaptics.success()
            showToast("Promoted to Pages")
            await refreshAll()
            return promoted
        } catch {
            showToast(error.localizedDescription)
            return nil
        }
    }

    func deleteDocument(id: String) async {
        guard let client else { return }
        do {
            let res = try await client.deleteDocument(idOrPath: id)
            QuietHaptics.lightImpact()
            showToast(res.deletedCount > 1 ? "Deleted \(res.deletedCount) pages" : "Deleted")
            await refreshAll()
        } catch {
            showToast(error.localizedDescription)
        }
    }

    func saveImageAsset(data: Data, ext: String) async -> AssetUploadResult? {
        guard let client else { return nil }
        do {
            return try await client.saveBinaryAsset(data: data, ext: ext)
        } catch {
            showToast("Image save failed")
            return nil
        }
    }

    func rebuildIndex() async {
        guard let client, !isReindexing else { return }
        isReindexing = true
        defer { isReindexing = false }
        do {
            let count = try await client.reindexAll()
            await refreshAll()
            QuietHaptics.success()
            showToast("Indexed \(QuietFormatting.count(count)) documents")
        } catch {
            showToast(error.localizedDescription)
        }
    }

    func loadSampleData() async {
        guard let client else { return }
        do {
            try await client.seedSampleWorkspace()
            await refreshAll()
            QuietHaptics.success()
            showToast("Sample notes added")
        } catch {
            showToast(error.localizedDescription)
        }
    }

    func openDocument(_ id: String, kind: DocumentKind? = nil) {
        let route = QuietRoute.document(id: id)
        if activeTab == .thread {
            threadPath.append(route)
        } else {
            pagesPath.append(route)
        }
        _ = kind
    }

    func breadcrumbs(for pageId: String) -> [PageTreeNode] {
        var trail: [PageTreeNode] = []
        var cursor: String? = pageId
        var steps = 0
        while let current = cursor, let node = pagesById[current], steps < 64 {
            trail.append(node)
            cursor = parentById[current]
            steps += 1
        }
        return trail.reversed()
    }

    func showToast(_ message: String) {
        toastTask?.cancel()
        withAnimation(.spring(duration: 0.28)) {
            toastMessage = message
        }
        toastTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(2.2))
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.22)) {
                self?.toastMessage = nil
            }
        }
    }

    private func refreshLightweightAfterSave() async {
        guard let client else { return }
        if let newStats = try? await client.stats() {
            self.stats = newStats
        }
        if let newTree = try? await client.pageTree() {
            applyPageTree(newTree)
        }
        if let newHeatmap = try? await client.activityHeatmap(scopeRootId: nil) {
            self.streamHeatmap = newHeatmap
        }
        await reloadStream()
    }

    private func applyPageTree(_ tree: [PageTreeNode]) {
        self.pageTree = tree
        var byId: [String: PageTreeNode] = [:]
        var parents: [String: String] = [:]

        func walk(_ nodes: [PageTreeNode], parentId: String?) {
            for node in nodes {
                byId[node.id] = node
                if let parentId {
                    parents[node.id] = parentId
                }
                walk(node.children, parentId: node.id)
            }
        }
        walk(tree, parentId: nil)
        self.pagesById = byId
        self.parentById = parents
    }

    private func rebuildKnownTags() {
        var counts: [String: Int] = [:]
        for item in streamItems {
            for tag in item.tags {
                counts[tag, default: 0] += 1
            }
        }
        self.knownTags = counts.sorted { lhs, rhs in
            if lhs.value != rhs.value { return lhs.value > rhs.value }
            return lhs.key < rhs.key
        }.map(\.key)
    }
}
