import AuthenticationServices
import Foundation
import Network
import SwiftUI
import UIKit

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
    var searchPath: [String] = []
    var captureReference: NoteLink?
    var isQuickCapturePresented = false
    var isSearchPresented = false
    var isSettingsPresented = false
    var dockCondensed = false
    var toastMessage: String?

    // Workspace stats & sync status
    private(set) var stats: WorkspaceStats?
    private(set) var syncStatus: SyncStatus?
    private(set) var accountStatus: AccountStatus?
    private(set) var isAccountBusy = false
    private(set) var accountError: String?
    private(set) var isUbiquitousWorkspace = false
    private(set) var isLoading = true
    private(set) var isReindexing = false
    private(set) var isSyncing = false
    private(set) var syncCycleCount: Int = 0

    private var activeWorkspaceURL: URL?
    private var pendingSyncAfterCurrent = false
    /// Set while `syncIfConfigured` awaits the status check, before it owns `isSyncing`.
    private var syncClaimed = false
    private var pendingSyncBackgroundProtected = false
    private var hasUnpushedLocalChanges = false
    private var syncRetryAttempts = 0
    private var syncRetryTask: Task<Void, Never>?
    private var debouncedSyncTask: Task<Void, Never>?
    private var foregroundPollTask: Task<Void, Never>?
    private var accountDevicePollTask: Task<Void, Never>?
    private var accountPrefsPushTask: Task<Void, Never>?
    private var applyingRemoteAccountPrefs = false
    private var lastAccountStorageRevision: Int64?
    private var webAuthSession: ASWebAuthenticationSession?
    private let webAuthPresenter = AccountWebAuthPresenter()
    private var backgroundTaskId: UIBackgroundTaskIdentifier = .invalid
    private var pathMonitor: NWPathMonitor?
    private let pathMonitorQueue = DispatchQueue(label: "quiet.ios.network-monitor", qos: .utility)
    private var lastNetworkSatisfied: Bool?
    private var lastSyncCompletedAt: Date = .distantPast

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
            self.activeWorkspaceURL = url
            self.isUbiquitousWorkspace = Self.detectUbiquitousItem(at: url)
            if isUbiquitousWorkspace {
                await Self.prefetchUbiquitousMarkdown(in: url)
            }

            let newClient = try QuietCoreClient(workspacePath: url.path)
            self.client = newClient
            EditorWebViewPool.shared.attach(client: newClient)

            let currentStats = try await newClient.stats()
            if seedIfEmpty && currentStats.streamCount == 0 && currentStats.pageCount == 0 {
                _ = try await newClient.seedStarterWorkspace()
            }

            await refreshAll()
            await refreshSyncStatus()
            await refreshAccountState()

            // Run a non-blocking incremental pull right after first paint when R2/S3 sync is configured.
            startNetworkMonitorIfNeeded()
            Task { [weak self] in
                await self?.syncIfConfigured(backgroundProtected: false, silent: true)
            }
            startForegroundSyncPolling()
        } catch {
            showToast("Workspace error: \(error.localizedDescription)")
        }
    }

    func handleForegroundActive() async {
        if let url = activeWorkspaceURL, isUbiquitousWorkspace {
            await Self.prefetchUbiquitousMarkdown(in: url)
            try? await client?.syncIndex()
            await refreshAll()
        }
        startForegroundSyncPolling()
        await syncIfConfigured(backgroundProtected: false, silent: true)
    }

    func handleSceneBackground() {
        stopForegroundSyncPolling()
        let hadPendingDebouncedEdit = debouncedSyncTask != nil
        debouncedSyncTask?.cancel()
        debouncedSyncTask = nil
        syncRetryTask?.cancel()
        syncRetryTask = nil
        EditorWebViewPool.shared.flushSave()
        // Acquire the iOS background task synchronously BEFORE returning from scene background
        // so iOS never suspends the process while an upload is queued or in flight.
        ensureBackgroundTask(named: "QuietBackgroundFlush")
        Task { [weak self] in
            if hadPendingDebouncedEdit {
                // Give the WebView JS bridge a brief moment to deliver `flushSave` to disk first.
                try? await Task.sleep(for: .milliseconds(120))
            }
            await self?.syncIfConfigured(backgroundProtected: true, silent: true)
        }
    }

    func flushPendingSyncIfNeeded() {
        guard debouncedSyncTask != nil || hasUnpushedLocalChanges else { return }
        debouncedSyncTask?.cancel()
        debouncedSyncTask = nil
        ensureBackgroundTask(named: "QuietFlushPendingSync")
        Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(120))
            await self?.syncIfConfigured(backgroundProtected: true, silent: true)
        }
    }

    func pullToRefresh() async {
        await refreshAll()
        await syncIfConfigured(backgroundProtected: false, silent: true)
    }

    private func startNetworkMonitorIfNeeded() {
        guard pathMonitor == nil else { return }
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            let satisfied = path.status == .satisfied
            Task { @MainActor [weak self] in
                guard let self else { return }
                let previous = self.lastNetworkSatisfied
                self.lastNetworkSatisfied = satisfied
                if satisfied && (previous == false || self.hasUnpushedLocalChanges || Date().timeIntervalSince(self.lastSyncCompletedAt) > 15) {
                    self.syncRetryTask?.cancel()
                    self.syncRetryTask = nil
                    self.syncRetryAttempts = 0
                    await self.syncIfConfigured(backgroundProtected: self.hasUnpushedLocalChanges, silent: true)
                }
            }
        }
        monitor.start(queue: pathMonitorQueue)
        pathMonitor = monitor
    }

    private func ensureBackgroundTask(named name: String) {
        guard backgroundTaskId == .invalid else { return }
        var id: UIBackgroundTaskIdentifier = .invalid
        id = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in
            Task { @MainActor [weak self] in
                self?.endBackgroundTaskIfNeeded()
            }
        }
        backgroundTaskId = id
    }

    private func endBackgroundTaskIfNeeded() {
        guard backgroundTaskId != .invalid else { return }
        let id = backgroundTaskId
        backgroundTaskId = .invalid
        UIApplication.shared.endBackgroundTask(id)
    }

    private func scheduleRetryIfNeeded() {
        guard hasUnpushedLocalChanges, syncRetryAttempts < 4 else { return }
        let delays: [Double] = [2, 5, 15, 30]
        let delay = delays[min(syncRetryAttempts, delays.count - 1)]
        syncRetryAttempts += 1
        syncRetryTask?.cancel()
        syncRetryTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled, let self else { return }
            self.syncRetryTask = nil
            await self.syncIfConfigured(backgroundProtected: true, silent: true)
        }
    }

    private func startForegroundSyncPolling() {
        foregroundPollTask?.cancel()
        foregroundPollTask = Task { [weak self] in
            while !Task.isCancelled {
                let interval = await self?.resolvedPollIntervalSeconds() ?? 15
                try? await Task.sleep(for: .seconds(interval))
                guard !Task.isCancelled, let self else { break }
                await self.syncIfConfigured(backgroundProtected: false, silent: true)
            }
        }
    }

    private func stopForegroundSyncPolling() {
        foregroundPollTask?.cancel()
        foregroundPollTask = nil
    }

    private func resolvedPollIntervalSeconds() async -> UInt64 {
        // Active foreground polling stays crisp (15s default, down to 10s if configured)
        // and stops completely on background to keep battery impact minimal.
        if let client, let cfg = try? await client.syncConfig() {
            return min(15, max(10, cfg.pollIntervalSecs))
        }
        return 15
    }

    /// Coalesces rapid editor autosaves (380ms debounce) into a single R2 upload after a brief pause.
    func scheduleDebouncedSync(delaySeconds: Double = 1.5, backgroundProtected: Bool = true) {
        hasUnpushedLocalChanges = true
        syncRetryAttempts = 0
        debouncedSyncTask?.cancel()
        debouncedSyncTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(Int(delaySeconds * 1000)))
            guard !Task.isCancelled, let self else { return }
            self.debouncedSyncTask = nil
            await self.syncIfConfigured(backgroundProtected: backgroundProtected, silent: true)
        }
    }

    private func triggerImmediateMutationSync() {
        hasUnpushedLocalChanges = true
        syncRetryAttempts = 0
        syncRetryTask?.cancel()
        syncRetryTask = nil
        debouncedSyncTask?.cancel()
        debouncedSyncTask = nil
        // Acquire background protection synchronously so locking the phone right after
        // tapping Save never suspends a queued or in-flight upload.
        ensureBackgroundTask(named: "QuietQuickCaptureSync")
        Task { [weak self] in
            await self?.syncIfConfigured(backgroundProtected: true, silent: true)
        }
    }

    func refreshSyncStatus() async {
        guard let client else { return }
        if let status = try? await client.syncStatus() {
            self.syncStatus = status
        }
    }

    func syncNow(compact: Bool = false, forceRefresh: Bool = false) async {
        guard let client else { return }
        if isSyncing || syncClaimed {
            ensureBackgroundTask(named: "QuietSync")
            pendingSyncAfterCurrent = true
            pendingSyncBackgroundProtected = true
            return
        }
        isSyncing = true
        syncCycleCount += 1
        ensureBackgroundTask(named: "QuietSync")
        // When a follow-up sync is queued, hand `isSyncing` straight to it so the
        // dock spinner and Sync Now button do not drop out between the two passes.
        var handedOff = false
        defer {
            if !handedOff {
                isSyncing = false
            }
            if !pendingSyncAfterCurrent && !handedOff {
                endBackgroundTaskIfNeeded()
            }
        }

        do {
            let report = try await client.syncNow(dryRun: false, compact: compact)
            lastSyncCompletedAt = Date()
            syncRetryAttempts = 0
            if !pendingSyncAfterCurrent {
                hasUnpushedLocalChanges = false
            }
            await refreshSyncStatus()
            if forceRefresh || report.pulledFiles > 0 || report.pulledDeletes > 0 || report.autoMerged > 0 || !report.conflicts.isEmpty {
                await refreshAll()
            }
            QuietHaptics.success()
            if !report.conflicts.isEmpty {
                showToast("Synced with \(report.conflicts.count) conflict copy saved")
            } else {
                showToast("Synced · ↓\(report.pulledFiles) ↑\(report.pushedFiles)")
            }
        } catch {
            await refreshSyncStatus()
            if forceRefresh {
                await refreshAll()
            }
            showToast("Sync error: \(error.localizedDescription)")
        }

        if pendingSyncAfterCurrent {
            let protect = pendingSyncBackgroundProtected
            pendingSyncAfterCurrent = false
            pendingSyncBackgroundProtected = false
            handedOff = true
            Task { [weak self] in
                await self?.syncIfConfigured(backgroundProtected: protect, silent: true, continuing: true)
            }
        }
    }

    /// - Parameter continuing: `syncNow` already owns `isSyncing` and is handing it over.
    func syncIfConfigured(backgroundProtected: Bool, silent: Bool, continuing: Bool = false) async {
        guard let client else {
            if continuing { isSyncing = false }
            return
        }
        if !continuing && (isSyncing || syncClaimed) {
            if backgroundProtected {
                ensureBackgroundTask(named: "QuietQueuedSync")
            }
            // Queue a follow-up sync instead of dropping edits made while a sync is already in flight.
            pendingSyncAfterCurrent = true
            pendingSyncBackgroundProtected = pendingSyncBackgroundProtected || backgroundProtected
            return
        }
        // Claim the slot before awaiting the status check: a second tap during that
        // await used to pass the guard too and start a parallel sync.
        syncClaimed = true
        let status = try? await client.syncStatus()
        syncClaimed = false
        guard let status, status.configured, status.enabled else {
            isSyncing = false
            pendingSyncAfterCurrent = false
            pendingSyncBackgroundProtected = false
            endBackgroundTaskIfNeeded()
            return
        }
        isSyncing = true
        defer {
            isSyncing = false
            endBackgroundTaskIfNeeded()
        }

        var nextProtected = backgroundProtected
        var firstPass = true

        while firstPass || pendingSyncAfterCurrent {
            if !firstPass {
                nextProtected = pendingSyncBackgroundProtected
                pendingSyncAfterCurrent = false
                pendingSyncBackgroundProtected = false
            }
            firstPass = false
            syncCycleCount += 1

            if nextProtected || hasUnpushedLocalChanges {
                ensureBackgroundTask(named: "QuietQuickCaptureSync")
            }

            do {
                let report = try await client.syncNow(dryRun: false, compact: false)
                lastSyncCompletedAt = Date()
                syncRetryAttempts = 0
                if !pendingSyncAfterCurrent {
                    hasUnpushedLocalChanges = false
                }
                await refreshSyncStatus()
                if report.pulledFiles > 0 || report.pulledDeletes > 0 || report.autoMerged > 0 || !report.conflicts.isEmpty {
                    await refreshAll()
                }
                if !report.conflicts.isEmpty {
                    showToast("Offline conflict preserved as sibling copy")
                } else if !silent {
                    showToast("Synced · ↓\(report.pulledFiles) ↑\(report.pushedFiles)")
                }
            } catch {
                await refreshSyncStatus()
                if !silent {
                    showToast("Sync error: \(error.localizedDescription)")
                }
                // Stop tight-looping on transport/network error, but schedule exponential
                // backoff retry if local changes still need to be uploaded.
                pendingSyncAfterCurrent = false
                pendingSyncBackgroundProtected = false
                scheduleRetryIfNeeded()
                break
            }
        }
    }

    /// Imports a pairing URI. Returns `nil` on success, or a user-facing error message.
    /// Callers inside a sheet must render the message themselves: the root toast sits
    /// underneath any presented sheet and is not visible there.
    func importSyncPairing(uri: String) async -> String? {
        guard let client else {
            return "Quiet is still starting up. Try again in a moment."
        }
        do {
            _ = try await client.importSyncPairing(uri: uri, deviceName: UIDevice.current.name)
            await refreshSyncStatus()
            QuietHaptics.success()
            showToast("Paired · syncing in background…")
            // Run initial sync asynchronously on `syncQueue` so the UI never blocks or flashes blank.
            Task { [weak self] in
                await self?.syncNow(forceRefresh: true)
            }
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    /// Imports one or more Markdown/text files picked from the iOS Files app into `pages/`.
    @discardableResult
    func importMarkdownFiles(from urls: [URL]) async -> [DocumentRecord] {
        guard let client, !urls.isEmpty else { return [] }
        var imported: [DocumentRecord] = []

        for url in urls {
            let accessed = url.startAccessingSecurityScopedResource()
            defer {
                if accessed { url.stopAccessingSecurityScopedResource() }
            }
            guard let rawData = try? Data(contentsOf: url),
                  let rawText = String(data: rawData, encoding: .utf8)
                    ?? String(data: rawData, encoding: .utf16)
            else {
                continue
            }

            let parsed = Self.extractImportedMarkdown(rawText, fallbackTitle: url.deletingPathExtension().lastPathComponent)
            if let created = try? await client.createPage(
                title: parsed.title,
                parentId: nil,
                body: parsed.body,
                tags: parsed.tags
            ) {
                imported.append(created)
            }
        }

        if imported.isEmpty {
            showToast("No readable Markdown files found")
            return []
        }

        await refreshAll()
        QuietHaptics.success()
        showToast(
            imported.count == 1
                ? "Imported “\(imported[0].title.isEmpty ? "Untitled" : imported[0].title)”"
                : "Imported \(imported.count) Markdown files"
        )
        triggerImmediateMutationSync()
        return imported
    }

    private static func extractImportedMarkdown(
        _ raw: String,
        fallbackTitle: String
    ) -> (title: String, body: String, tags: [String]) {
        let normalized = raw.replacingOccurrences(of: "\r\n", with: "\n")
        var body = normalized
        var title = fallbackTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        var tags: [String] = []

        if normalized.hasPrefix("---\n"),
           let endRange = normalized.range(of: "\n---\n", range: normalized.index(normalized.startIndex, offsetBy: 4)..<normalized.endIndex)
        {
            let fmBlock = String(normalized[normalized.index(normalized.startIndex, offsetBy: 4)..<endRange.lowerBound])
            body = String(normalized[endRange.upperBound...])
            for line in fmBlock.split(separator: "\n") {
                let trimmed = line.trimmingCharacters(in: .whitespaces)
                if trimmed.hasPrefix("title:") {
                    let val = trimmed.dropFirst("title:".count)
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                        .trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
                    if !val.isEmpty { title = val }
                } else if trimmed.hasPrefix("tags:") {
                    let val = trimmed.dropFirst("tags:".count)
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                        .trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
                    let parsedTags = val.split(separator: ",").map {
                        $0.trimmingCharacters(in: .whitespacesAndNewlines)
                            .trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
                    }.filter { !$0.isEmpty }
                    if !parsedTags.isEmpty { tags = parsedTags }
                }
            }
        }

        if title.isEmpty { title = "Untitled" }
        return (title, body, tags)
    }

    func saveSyncConfig(_ config: S3SyncConfig) async -> Bool {
        guard let client else { return false }
        do {
            _ = try await client.saveSyncConfig(config)
            await refreshSyncStatus()
            QuietHaptics.success()
            showToast("Sync configuration saved")
            return true
        } catch {
            showToast(error.localizedDescription)
            return false
        }
    }

    func clearSyncConfig() async {
        guard let client else { return }
        do {
            try await client.clearSyncConfig()
            await refreshSyncStatus()
            showToast("Sync disconnected")
        } catch {
            showToast(error.localizedDescription)
        }
    }

    private static func detectUbiquitousItem(at url: URL) -> Bool {
        let values = try? url.resourceValues(forKeys: [.isUbiquitousItemKey])
        if values?.isUbiquitousItem == true {
            return true
        }
        return url.path.contains("Mobile Documents")
    }

    /// Requests iCloud Drive to download evicted `.icloud` Markdown stubs inside `thread/`
    /// and `pages/` while leaving `assets/` untouched so large images do not bloat phone storage.
    private static func prefetchUbiquitousMarkdown(in rootURL: URL) async {
        await Task.detached(priority: .utility) {
            let fm = FileManager.default
            for sub in ["thread", "pages"] {
                let dir = rootURL.appendingPathComponent(sub, isDirectory: true)
                guard let enumerator = fm.enumerator(
                    at: dir,
                    includingPropertiesForKeys: [.ubiquitousItemDownloadingStatusKey],
                    options: [.skipsPackageDescendants]
                ) else { continue }
                for case let itemURL as URL in enumerator {
                    let name = itemURL.lastPathComponent
                    guard name.hasSuffix(".md") || name.hasSuffix(".md.icloud") || name.hasSuffix("_order.json.icloud") else {
                        continue
                    }
                    let vals = try? itemURL.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey])
                    if vals?.ubiquitousItemDownloadingStatus == .notDownloaded {
                        try? fm.startDownloadingUbiquitousItem(at: itemURL)
                    }
                }
            }
        }.value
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

    func reloadStream(forceReshuffle: Bool = false) async {
        guard let client else { return }
        do {
            if let mode = activeReviewMode {
                // Keep the current Random Walk list stable across reads, edits, and
                // background syncs — only draw a fresh set when explicitly requested.
                if mode == .randomWalk && !forceReshuffle && !streamItems.isEmpty {
                    rebuildKnownTags()
                    return
                }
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
        await reloadStream(forceReshuffle: true)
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
            // Protect Quick Capture upload with an iOS background task in case the user locks immediately.
            triggerImmediateMutationSync()
            return created
        } catch {
            showToast(error.localizedDescription)
            return nil
        }
    }

    func saveDocumentBody(id: String, bodyMarkdown: String, title: String?) async -> Bool {
        guard let client else { return false }
        do {
            let saved = try await client.saveDocumentBody(idOrPath: id, bodyMarkdown: bodyMarkdown, newTitle: title)
            if let idx = streamItems.firstIndex(where: { $0.id == saved.id }) {
                streamItems[idx] = saved
            }
            await refreshLightweightAfterSave()
            scheduleDebouncedSync(delaySeconds: 2.5, backgroundProtected: true)
            return true
        } catch {
            showToast("Save failed: \(error.localizedDescription)")
            return false
        }
    }

    func updateDocumentMetadata(id: String, title: String?, tags: [String]?) async {
        guard let client else { return }
        do {
            let updated = try await client.updateDocument(idOrPath: id, title: title, tags: tags)
            if let idx = streamItems.firstIndex(where: { $0.id == updated.id }) {
                streamItems[idx] = updated
            }
            await refreshAll()
            triggerImmediateMutationSync()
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
            triggerImmediateMutationSync()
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
            triggerImmediateMutationSync()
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
            triggerImmediateMutationSync()
            return promoted
        } catch {
            showToast(error.localizedDescription)
            return nil
        }
    }

    func deleteDocument(id: String) async {
        guard let client else { return }

        // Animate removal immediately on screen so deleting feels fluid rather than snapping.
        let removedFromStream = streamItems.contains(where: { $0.id == id })
        withAnimation(.snappy(duration: 0.28, extraBounce: 0)) {
            if removedFromStream {
                streamItems.removeAll { $0.id == id }
                streamTotal = max(0, streamTotal - 1)
            }
            if pagesById[id] != nil {
                applyPageTree(Self.removingPage(id: id, from: pageTree))
            }
        }
        QuietHaptics.lightImpact()

        do {
            let res = try await client.deleteDocument(idOrPath: id)
            showToast(res.deletedCount > 1 ? "Deleted \(res.deletedCount) pages" : "Deleted")
            await refreshMetadataAfterDelete()
            triggerImmediateMutationSync()
        } catch {
            await refreshAll()
            showToast(error.localizedDescription)
        }
    }

    private func refreshMetadataAfterDelete() async {
        guard let client else { return }
        if let newStats = try? await client.stats() {
            self.stats = newStats
        }
        if let newBuckets = try? await client.streamMonthBuckets() {
            self.monthBuckets = newBuckets
        }
        if let newRecent = try? await client.listRecentViews() {
            self.recentViews = newRecent
        }
        if let newHeatmap = try? await client.activityHeatmap(scopeRootId: nil) {
            self.streamHeatmap = newHeatmap
        }
        rebuildKnownTags()
        dataRevision += 1
    }

    private static func removingPage(id: String, from nodes: [PageTreeNode]) -> [PageTreeNode] {
        nodes.compactMap { node -> PageTreeNode? in
            if node.id == id { return nil }
            let filteredChildren = removingPage(id: id, from: node.children)
            if filteredChildren.count == node.children.count {
                return node
            }
            return PageTreeNode(
                id: node.id,
                relPath: node.relPath,
                title: node.title,
                excerpt: node.excerpt,
                previewMarkdown: node.previewMarkdown,
                sortOrder: node.sortOrder,
                charCount: node.charCount,
                totalCharCount: node.totalCharCount,
                images: node.images,
                children: filteredChildren
            )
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

    func isShowingDocument(_ id: String) -> Bool {
        if isSearchPresented { return searchPath.last == id }
        return (activeTab == .thread ? threadPath : pagesPath).last == .document(id: id)
    }

    func openDocument(_ id: String, kind: DocumentKind? = nil) {
        // Keep links and subpages in the same stack as the search result.
        if isSearchPresented {
            Self.visit(id, in: &searchPath)
            return
        }
        let route = QuietRoute.document(id: id)
        if activeTab == .thread {
            Self.visit(route, in: &threadPath)
        } else {
            Self.visit(route, in: &pagesPath)
        }
        _ = kind
    }

    // Return to an existing editor instead of stacking A → B → A.
    private static func visit<Route: Equatable>(_ route: Route, in path: inout [Route]) {
        if let index = path.lastIndex(of: route) {
            path.removeSubrange((index + 1)...)
        } else {
            path.append(route)
        }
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

    // MARK: - Songjian ID Account Integration

    var portablePrefsSignature: String {
        [
            settings.theme.rawValue,
            settings.feedName,
            settings.streamLayout.rawValue,
            String(settings.streamHeatmapOpen),
            settings.contentFont.rawValue,
            String(format: "%.2f", settings.contentSize),
            String(format: "%.2f", settings.contentLeading),
            String(settings.hideMarkdownTitle),
            String(settings.uploadOriginalImages),
        ].joined(separator: "|")
    }

    func refreshAccountState() async {
        guard let client else { return }
        if let status = try? await client.accountStatus() {
            await applyAccountStatus(status)
        }
        if let prefs = try? await client.accountGetSyncedPrefs() {
            applySyncedAccountPrefs(prefs)
        }
    }

    private func applyAccountStatus(_ next: AccountStatus) async {
        self.accountStatus = next
        let storageRev = next.secondaryRevisions["storage/default"] ?? 0
        if lastAccountStorageRevision == nil {
            lastAccountStorageRevision = storageRev
        } else if storageRev > 0, storageRev != lastAccountStorageRevision {
            lastAccountStorageRevision = storageRev
            await refreshSyncStatus()
        }
        if !next.lastError.isEmpty {
            self.accountError = next.lastError
        }
    }

    private func applySyncedAccountPrefs(_ raw: SyncedQuietPrefs) {
        applyingRemoteAccountPrefs = true
        defer { applyingRemoteAccountPrefs = false }

        if let themeStr = raw.theme, let mode = QuietThemeMode(rawValue: themeStr), settings.theme != mode {
            settings.theme = mode
        }
        if let name = raw.feedName, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, settings.feedName != name {
            settings.feedName = name
        }
        if let layoutStr = raw.streamLayout, let layout = StreamLayoutMode(rawValue: layoutStr), settings.streamLayout != layout {
            settings.streamLayout = layout
        }
        if let heatmap = raw.streamHeatmapOpen, settings.streamHeatmapOpen != heatmap {
            settings.streamHeatmapOpen = heatmap
        }
        if let typo = raw.typography {
            if let fontStr = typo.contentFont, let font = QuietContentFont(rawValue: fontStr), settings.contentFont != font {
                settings.contentFont = font
            }
            if let size = typo.contentSize, size >= 14, size <= 22, abs(settings.contentSize - size) > 0.01 {
                settings.contentSize = size
            }
            if let leading = typo.contentLeading, leading >= 1.45, leading <= 2.1, abs(settings.contentLeading - leading) > 0.01 {
                settings.contentLeading = leading
            }
        }
        if let hideTitle = raw.hideMarkdownTitle, settings.hideMarkdownTitle != hideTitle {
            settings.hideMarkdownTitle = hideTitle
        }
        if let uploadOrig = raw.uploadOriginalImages, settings.uploadOriginalImages != uploadOrig {
            settings.uploadOriginalImages = uploadOrig
        }
        EditorWebViewPool.shared.applyAppearance(settings: settings)
    }

    func schedulePushLocalAccountPrefs() {
        guard !applyingRemoteAccountPrefs, client != nil else { return }
        accountPrefsPushTask?.cancel()
        accountPrefsPushTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled, let self, let client = self.client else { return }
            let patch: [String: Any] = [
                "theme": self.settings.theme.rawValue,
                "feedName": self.settings.feedName,
                "streamLayout": self.settings.streamLayout.rawValue,
                "streamHeatmapOpen": self.settings.streamHeatmapOpen,
                "hideMarkdownTitle": self.settings.hideMarkdownTitle,
                "uploadOriginalImages": self.settings.uploadOriginalImages,
                "typography": [
                    "contentFont": self.settings.contentFont.rawValue,
                    "contentSize": self.settings.contentSize,
                    "contentLeading": self.settings.contentLeading,
                ],
            ]
            _ = try? await client.accountSaveLocalPrefs(patch)
        }
    }

    func handleIncomingURL(_ url: URL) async {
        guard url.scheme?.lowercased() == "quiet" else { return }
        if url.host?.lowercased() == "account" {
            guard let client else { return }
            accountError = nil
            isAccountBusy = true
            defer { isAccountBusy = false }
            do {
                let next = try await client.accountHandleDeepLink(url.absoluteString)
                await applyAccountStatus(next)
                isSettingsPresented = true
                showToast("Server connected")
            } catch {
                accountError = error.localizedDescription
                showToast(error.localizedDescription)
            }
        }
    }

    func accountConnectServer(_ serverUrl: String) async {
        guard let client else { return }
        accountError = nil
        isAccountBusy = true
        defer { isAccountBusy = false }
        do {
            let next = try await client.accountConnectServer(serverUrl)
            await applyAccountStatus(next)
        } catch {
            accountError = error.localizedDescription
        }
    }

    func accountDisconnectServer() async {
        guard let client else { return }
        accountDevicePollTask?.cancel()
        accountError = nil
        isAccountBusy = true
        defer { isAccountBusy = false }
        do {
            let next = try await client.accountDisconnectServer()
            await applyAccountStatus(next)
            showToast("Server disconnected")
        } catch {
            accountError = error.localizedDescription
        }
    }

    func accountSignOut() async {
        guard let client else { return }
        accountDevicePollTask?.cancel()
        accountError = nil
        isAccountBusy = true
        defer { isAccountBusy = false }
        do {
            let next = try await client.accountSignOut()
            await applyAccountStatus(next)
            showToast("Signed out")
        } catch {
            accountError = error.localizedDescription
        }
    }

    func accountStartBrowserSignIn() async {
        guard let client else { return }
        accountError = nil
        isAccountBusy = true
        defer { isAccountBusy = false }
        do {
            let pending = try await client.accountPrepareExternalOAuth(redirectUri: "quiet://account/oauth-callback")
            guard let authURL = URL(string: pending.authorizeUrl) else {
                accountError = "Invalid authorization URL"
                return
            }
            let callbackURL: URL = try await withCheckedThrowingContinuation { continuation in
                let session = ASWebAuthenticationSession(
                    url: authURL,
                    callbackURLScheme: "quiet"
                ) { url, error in
                    if let error {
                        continuation.resume(throwing: error)
                    } else if let url {
                        continuation.resume(returning: url)
                    } else {
                        continuation.resume(throwing: QuietCoreError.rpcFailed("Authentication cancelled"))
                    }
                }
                session.presentationContextProvider = self.webAuthPresenter
                session.prefersEphemeralWebBrowserSession = false
                self.webAuthSession = session
                if !session.start() {
                    continuation.resume(throwing: QuietCoreError.rpcFailed("Could not open system browser session"))
                }
            }
            webAuthSession = nil
            let next = try await client.accountCompleteExternalOAuth(callbackUrl: callbackURL.absoluteString)
            await applyAccountStatus(next)
            if let prefs = try? await client.accountGetSyncedPrefs() {
                applySyncedAccountPrefs(prefs)
            }
        } catch {
            webAuthSession = nil
            if (error as NSError).code != ASWebAuthenticationSessionError.canceledLogin.rawValue {
                accountError = error.localizedDescription
            }
        }
    }

    func accountStartDeviceSignIn() async {
        guard let client else { return }
        accountError = nil
        isAccountBusy = true
        defer { isAccountBusy = false }
        do {
            let flow = try await client.accountStartDeviceSignIn()
            if let status = try? await client.accountStatus() {
                await applyAccountStatus(status)
            }
            startAccountDevicePolling(intervalSeconds: max(2, Int(flow.interval)))
        } catch {
            accountError = error.localizedDescription
        }
    }

    private func startAccountDevicePolling(intervalSeconds: Int) {
        accountDevicePollTask?.cancel()
        accountDevicePollTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(intervalSeconds))
                guard !Task.isCancelled, let self, let client = self.client else { return }
                if let next = try? await client.accountRefreshStatus() {
                    await self.applyAccountStatus(next)
                    if next.signedIn || next.pendingDevice == nil {
                        if let prefs = try? await client.accountGetSyncedPrefs() {
                            self.applySyncedAccountPrefs(prefs)
                        }
                        return
                    }
                }
            }
        }
    }

    func accountCancelDeviceSignIn() async {
        guard let client else { return }
        accountDevicePollTask?.cancel()
        accountError = nil
        if let next = try? await client.accountCancelDeviceSignIn() {
            await applyAccountStatus(next)
        }
    }

    func accountLoginWithRecoveryKey(handle: String, recoveryKey: String) async {
        guard let client else { return }
        accountError = nil
        isAccountBusy = true
        defer { isAccountBusy = false }
        do {
            let next = try await client.accountLoginWithRecoveryKey(handle: handle, recoveryKey: recoveryKey)
            await applyAccountStatus(next)
            if let prefs = try? await client.accountGetSyncedPrefs() {
                applySyncedAccountPrefs(prefs)
            }
            await refreshSyncStatus()
        } catch {
            accountError = error.localizedDescription
        }
    }

    func accountUnlockWithRecoveryKey(_ recoveryKey: String) async {
        guard let client else { return }
        accountError = nil
        isAccountBusy = true
        defer { isAccountBusy = false }
        do {
            let next = try await client.accountUnlockWithRecoveryKey(recoveryKey)
            await applyAccountStatus(next)
            if let prefs = try? await client.accountGetSyncedPrefs() {
                applySyncedAccountPrefs(prefs)
            }
            await refreshSyncStatus()
        } catch {
            accountError = error.localizedDescription
        }
    }

    func accountSetSyncPaused(_ paused: Bool) async {
        guard let client else { return }
        accountError = nil
        do {
            let next = try await client.accountSetSyncPaused(paused)
            await applyAccountStatus(next)
        } catch {
            accountError = error.localizedDescription
        }
    }

    func accountSetIncludeSecrets(_ include: Bool) async {
        guard let client else { return }
        accountError = nil
        do {
            let next = try await client.accountSetIncludeSecrets(include)
            await applyAccountStatus(next)
        } catch {
            accountError = error.localizedDescription
        }
    }

    func accountSyncNow() async {
        guard let client else { return }
        accountError = nil
        isAccountBusy = true
        defer { isAccountBusy = false }
        do {
            let next = try await client.accountSyncNow()
            await applyAccountStatus(next)
            if let prefs = try? await client.accountGetSyncedPrefs() {
                applySyncedAccountPrefs(prefs)
            }
            await refreshSyncStatus()
        } catch {
            accountError = error.localizedDescription
        }
    }

    func accountRefreshStatus() async {
        guard let client else { return }
        accountError = nil
        do {
            let next = try await client.accountRefreshStatus()
            await applyAccountStatus(next)
            if let prefs = try? await client.accountGetSyncedPrefs() {
                applySyncedAccountPrefs(prefs)
            }
        } catch {
            accountError = error.localizedDescription
        }
    }

    func accountRevokeSession(_ sessionId: String) async {
        guard let client else { return }
        accountError = nil
        do {
            let next = try await client.accountRevokeSession(sessionId)
            await applyAccountStatus(next)
        } catch {
            accountError = error.localizedDescription
        }
    }
}

private final class AccountWebAuthPresenter: NSObject, ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first(where: { $0.isKeyWindow }) ?? ASPresentationAnchor()
    }
}
