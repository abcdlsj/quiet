import SwiftUI

/// Root Pages list replacing desktop's narrow indented tree with a calm
/// 58pt-row iPhone drill-down hierarchy (`docs/DESIGN.md` §7.4).
struct PagesTabView: View {
    @Environment(QuietStore.self) private var store

    @State private var showNewPageAlert = false
    @State private var newPageTitle = ""
    @State private var movingNode: PageTreeNode?
    @State private var deletingNode: PageTreeNode?

    var body: some View {
        ZStack {
            QuietPalette.bgCanvas.ignoresSafeArea()

            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    headerSection
                        .padding(.top, 10)
                        .padding(.bottom, 16)

                    if store.pageTree.isEmpty && !store.isLoading {
                        emptyState
                            .padding(.top, 48)
                    } else {
                        LazyVStack(spacing: 0) {
                            ForEach(store.pageTree) { node in
                                VStack(spacing: 0) {
                                    PageRowView(
                                        node: node,
                                        onSelect: { handleOpen(node) },
                                        onOpenBody: {
                                            store.pagesPath.append(.document(id: node.id))
                                        },
                                        onCreateSubpage: {
                                            Task {
                                                if let created = await store.createPage(title: "Untitled", parentId: node.id) {
                                                    store.pagesPath.append(.document(id: created.id))
                                                }
                                            }
                                        },
                                        onMove: { movingNode = node },
                                        onDelete: { deletingNode = node }
                                    )
                                    Rectangle()
                                        .fill(QuietPalette.hairline)
                                        .frame(height: 0.5)
                                        .padding(.leading, 36)
                                }
                                .transition(
                                    .asymmetric(
                                        insertion: .opacity,
                                        removal: .opacity.combined(with: .scale(scale: 0.96, anchor: .top))
                                    )
                                )
                            }
                        }
                        .animation(.snappy(duration: 0.28, extraBounce: 0), value: store.pageTree.map(\.id))
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 118)
            }
            .refreshable {
                await store.pullToRefresh()
            }
            .onScrollGeometryChange(for: CGFloat.self) { geo in
                geo.contentOffset.y
            } action: { oldY, newY in
                let delta = newY - oldY
                if newY <= 24 {
                    if store.dockCondensed {
                        withAnimation(.spring(duration: 0.28)) { store.dockCondensed = false }
                    }
                } else if delta > 14 && !store.dockCondensed {
                    withAnimation(.spring(duration: 0.28)) { store.dockCondensed = true }
                } else if delta < -10 && store.dockCondensed {
                    withAnimation(.spring(duration: 0.28)) { store.dockCondensed = false }
                }
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .alert("New Page", isPresented: $showNewPageAlert) {
            TextField("Page title", text: $newPageTitle)
            Button("Create") {
                let title = newPageTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                newPageTitle = ""
                Task {
                    if let created = await store.createPage(title: title.isEmpty ? "Untitled" : title) {
                        store.pagesPath.append(.document(id: created.id))
                    }
                }
            }
            Button("Cancel", role: .cancel) { newPageTitle = "" }
        } message: {
            Text("Creates a new Markdown file under pages/.")
        }
        .sheet(item: $movingNode) { node in
            MovePageSheet(pageId: node.id, pageTitle: node.displayTitle) { newParentId in
                Task { await store.movePage(pageId: node.id, newParentId: newParentId) }
            }
        }
        .confirmationDialog(
            "Delete “\(deletingNode?.displayTitle ?? "Page")”?",
            isPresented: Binding(
                get: { deletingNode != nil },
                set: { if !$0 { deletingNode = nil } }
            ),
            titleVisibility: .visible
        ) {
            Button("Delete", role: .destructive) {
                if let node = deletingNode {
                    Task { await store.deleteDocument(id: node.id) }
                }
                deletingNode = nil
            }
            Button("Cancel", role: .cancel) { deletingNode = nil }
        } message: {
            if let count = deletingNode?.descendantCount, count > 0 {
                Text("This will permanently delete the page and all \(count) nested subpage(s).")
            } else {
                Text("The Markdown file will be permanently removed from disk.")
            }
        }
    }

    private func handleOpen(_ node: PageTreeNode) {
        if node.children.isEmpty {
            store.pagesPath.append(.document(id: node.id))
        } else {
            store.pagesPath.append(.pageFolder(pageId: node.id))
        }
    }

    private var headerSection: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Pages")
                    .font(.system(size: 30, weight: .bold))
                    .tracking(-0.5)
                    .foregroundStyle(QuietPalette.inkPrimary)
                    .lineLimit(1)

                let totalPages = store.stats?.pageCount ?? store.pagesById.count
                let totalChars = store.stats?.totalChars ?? 0
                Text("\(QuietFormatting.count(totalPages)) pages · \(QuietFormatting.count(totalChars)) chars")
                    .font(.system(size: 12.5))
                    .monospacedDigit()
                    .foregroundStyle(QuietPalette.inkSecondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
            }

            Spacer(minLength: 8)

            HStack(spacing: 4) {
                QuietSyncIndicatorButton()

                Button {
                    QuietHaptics.lightImpact()
                    showNewPageAlert = true
                } label: {
                    Image(systemName: "doc.badge.plus")
                        .font(.system(size: 14.5, weight: .medium))
                }
                .buttonStyle(QuietIconButtonStyle())
                .accessibilityLabel("New page")

                Button {
                    QuietHaptics.lightImpact()
                    store.isSettingsPresented = true
                } label: {
                    Image(systemName: "gearshape")
                        .font(.system(size: 14.5, weight: .medium))
                }
                .buttonStyle(QuietIconButtonStyle())
                .accessibilityLabel("Settings")
            }
            .padding(.top, 2)
        }
    }

    private var emptyState: some View {
        VStack(spacing: 10) {
            Image(systemName: "doc.on.doc")
                .font(.system(size: 28, weight: .light))
                .foregroundStyle(QuietPalette.inkMuted)
            Text("No structured pages yet")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(QuietPalette.inkPrimary)
            Text("Create a page for long-form writing, or promote any entry from your timeline.")
                .font(.system(size: 13.5))
                .foregroundStyle(QuietPalette.inkSecondary)
                .multilineTextAlignment(.center)

            Button {
                showNewPageAlert = true
            } label: {
                Text("New Page")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(QuietPalette.fabInk)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 9)
                    .background(Capsule().fill(QuietPalette.fabBg))
            }
            .buttonStyle(.plain)
            .padding(.top, 6)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 24)
    }
}

/// Drill-down view for a container page (`pages/Foo.md` + `pages/Foo/`):
/// gives 1-tap access to read/edit the parent page itself, a collapsible
/// subtree Activity Heatmap, and a comfortable list of child chapters.
struct PageFolderView: View {
    @Environment(QuietStore.self) private var store

    let pageId: String

    @State private var showHeatmap = false
    @State private var heatmap: ActivityHeatmap?
    @State private var showNewSubpageAlert = false
    @State private var newSubpageTitle = ""
    @State private var movingNode: PageTreeNode?
    @State private var deletingNode: PageTreeNode?

    private var node: PageTreeNode? {
        store.pagesById[pageId]
    }

    private var parentBreadcrumb: String {
        let trail = store.breadcrumbs(for: pageId)
        if trail.count <= 1 { return "Pages" }
        return trail.dropLast().map(\.displayTitle).joined(separator: " / ")
    }

    var body: some View {
        ZStack {
            QuietPalette.bgCanvas.ignoresSafeArea()

            if let node {
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(node.displayTitle)
                                .font(store.settings.contentFont.swiftUIFont(size: 26, weight: .semibold))
                                .tracking(-0.35)
                                .foregroundStyle(QuietPalette.inkPrimary)

                            Text("\(node.children.count) subpages · \(QuietFormatting.count(node.totalCharCount)) total chars")
                                .font(.system(size: 12.5))
                                .monospacedDigit()
                                .foregroundStyle(QuietPalette.inkSecondary)
                        }
                        .padding(.top, 4)

                        // Calm card to open & edit the parent page's own prose + view tables
                        Button {
                            store.pagesPath.append(.document(id: node.id))
                        } label: {
                            HStack(alignment: .top, spacing: 12) {
                                Image(systemName: "doc.text")
                                    .font(.system(size: 16, weight: .regular))
                                    .foregroundStyle(QuietPalette.inkSecondary)
                                    .padding(.top, 2)

                                VStack(alignment: .leading, spacing: 5) {
                                    Text("Read & Edit Page Body")
                                        .font(.system(size: 15, weight: .semibold))
                                        .foregroundStyle(QuietPalette.inkPrimary)

                                    let bodyPreview = node.previewMarkdown.isEmpty ? node.excerpt : node.previewMarkdown
                                    if bodyPreview.isEmpty {
                                        Text("Open overview, notes, and embedded view tables…")
                                            .font(.system(size: 13.5))
                                            .foregroundStyle(QuietPalette.inkSecondary)
                                            .lineLimit(2)
                                            .multilineTextAlignment(.leading)
                                    } else {
                                        QuietMarkdownPreviewView(
                                            markdown: bodyPreview,
                                            style: .card,
                                            hideLeadingHeading: store.settings.hideMarkdownTitle && !node.title.isEmpty,
                                            isTruncated: false
                                        )
                                        .frame(maxHeight: 84, alignment: .top)
                                        .clipped()
                                    }
                                }

                                Spacer(minLength: 4)

                                Image(systemName: "chevron.right")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(QuietPalette.inkMuted)
                                    .padding(.top, 4)
                            }
                            .padding(14)
                            .background(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .fill(QuietPalette.bgSurface)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .stroke(QuietPalette.hairline, lineWidth: 0.6)
                            )
                        }
                        .buttonStyle(.plain)

                        if showHeatmap, let heatmap {
                            ActivityHeatmapView(heatmap: heatmap, noun: "pages")
                                .transition(.opacity.combined(with: .move(edge: .top)))
                        }

                        // Subpages section header
                        HStack {
                            Text("SUBPAGES")
                                .font(.system(size: 11.5, weight: .semibold))
                                .tracking(0.6)
                                .foregroundStyle(QuietPalette.inkSecondary)
                            Spacer()
                            Button {
                                QuietHaptics.lightImpact()
                                showNewSubpageAlert = true
                            } label: {
                                Label("New Subpage", systemImage: "plus")
                                    .font(.system(size: 12.5, weight: .medium))
                                    .foregroundStyle(QuietPalette.inkPrimary)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 5)
                                    .background(Capsule().fill(QuietPalette.bgSurface))
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(.top, 6)

                        LazyVStack(spacing: 0) {
                            ForEach(node.children) { child in
                                VStack(spacing: 0) {
                                    PageRowView(
                                        node: child,
                                        onSelect: {
                                            if child.children.isEmpty {
                                                store.pagesPath.append(.document(id: child.id))
                                            } else {
                                                store.pagesPath.append(.pageFolder(pageId: child.id))
                                            }
                                        },
                                        onOpenBody: {
                                            store.pagesPath.append(.document(id: child.id))
                                        },
                                        onCreateSubpage: {
                                            Task {
                                                if let created = await store.createPage(title: "Untitled", parentId: child.id) {
                                                    store.pagesPath.append(.document(id: created.id))
                                                }
                                            }
                                        },
                                        onMove: { movingNode = child },
                                        onDelete: { deletingNode = child }
                                    )
                                    Rectangle()
                                        .fill(QuietPalette.hairline)
                                        .frame(height: 0.5)
                                        .padding(.leading, 36)
                                }
                                .transition(
                                    .asymmetric(
                                        insertion: .opacity,
                                        removal: .opacity.combined(with: .scale(scale: 0.96, anchor: .top))
                                    )
                                )
                            }
                        }
                        .animation(.snappy(duration: 0.28, extraBounce: 0), value: node.children.map(\.id))
                    }
                    .padding(.horizontal, 20)
                    .padding(.bottom, 118)
                }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                Text(parentBreadcrumb)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(QuietPalette.inkSecondary)
                    .lineLimit(1)
            }
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button {
                    QuietHaptics.lightImpact()
                    withAnimation(.spring(duration: 0.26)) {
                        showHeatmap.toggle()
                    }
                    if showHeatmap && heatmap == nil {
                        Task { await loadSubtreeHeatmap() }
                    }
                } label: {
                    Image(systemName: "waveform.path.ecg")
                        .font(.system(size: 14.5))
                        .foregroundStyle(showHeatmap ? QuietPalette.inkPrimary : QuietPalette.inkSecondary)
                }
                .accessibilityLabel("Subtree activity heatmap")

                Button {
                    showNewSubpageAlert = true
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 15))
                        .foregroundStyle(QuietPalette.inkSecondary)
                }
            }
        }
        .alert("New Subpage", isPresented: $showNewSubpageAlert) {
            TextField("Subpage title", text: $newSubpageTitle)
            Button("Create") {
                let title = newSubpageTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                newSubpageTitle = ""
                Task {
                    if let created = await store.createPage(
                        title: title.isEmpty ? "Untitled" : title,
                        parentId: pageId
                    ) {
                        store.pagesPath.append(.document(id: created.id))
                    }
                }
            }
            Button("Cancel", role: .cancel) { newSubpageTitle = "" }
        }
        .sheet(item: $movingNode) { child in
            MovePageSheet(pageId: child.id, pageTitle: child.displayTitle) { newParentId in
                Task { await store.movePage(pageId: child.id, newParentId: newParentId) }
            }
        }
        .confirmationDialog(
            "Delete “\(deletingNode?.displayTitle ?? "Page")”?",
            isPresented: Binding(
                get: { deletingNode != nil },
                set: { if !$0 { deletingNode = nil } }
            ),
            titleVisibility: .visible
        ) {
            Button("Delete", role: .destructive) {
                if let child = deletingNode {
                    Task { await store.deleteDocument(id: child.id) }
                }
                deletingNode = nil
            }
            Button("Cancel", role: .cancel) { deletingNode = nil }
        }
    }

    private func loadSubtreeHeatmap() async {
        guard let client = store.client else { return }
        self.heatmap = try? await client.activityHeatmap(scopeRootId: pageId)
    }
}

private struct PageRowView: View {
    let node: PageTreeNode
    let onSelect: () -> Void
    let onOpenBody: () -> Void
    let onCreateSubpage: () -> Void
    let onMove: () -> Void
    let onDelete: () -> Void

    var body: some View {
        Button(action: onSelect) {
            HStack(spacing: 12) {
                Image(systemName: node.children.isEmpty ? "doc.text" : "doc.on.doc")
                    .font(.system(size: 16, weight: .regular))
                    .foregroundStyle(QuietPalette.inkSecondary)
                    .frame(width: 24)

                VStack(alignment: .leading, spacing: 3) {
                    Text(node.displayTitle)
                        .font(.system(size: 16, weight: .medium))
                        .foregroundStyle(QuietPalette.inkPrimary)
                        .lineLimit(1)

                    if !node.excerpt.isEmpty {
                        Text(node.excerpt)
                            .font(.system(size: 13))
                            .foregroundStyle(QuietPalette.inkSecondary)
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 8)

                VStack(alignment: .trailing, spacing: 2) {
                    if !node.children.isEmpty {
                        Text("\(node.children.count) \(node.children.count == 1 ? "page" : "pages")")
                            .font(.system(size: 11.5, weight: .medium))
                            .monospacedDigit()
                            .foregroundStyle(QuietPalette.inkSecondary)
                            .lineLimit(1)
                    }
                    Text(QuietFormatting.count(node.totalCharCount))
                        .font(.system(size: 11.5))
                        .monospacedDigit()
                        .foregroundStyle(QuietPalette.inkMuted)
                        .lineLimit(1)
                }
                .fixedSize(horizontal: true, vertical: false)
                .layoutPriority(1)

                Image(systemName: "chevron.right")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(QuietPalette.inkMuted.opacity(0.7))
            }
            .padding(.vertical, 13)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button(action: onOpenBody) {
                Label("Open Page Body", systemImage: "doc.text")
            }
            CopyNoteLinkButton(id: node.id, kind: .page)
            Button(action: onCreateSubpage) {
                Label("New Subpage", systemImage: "doc.badge.plus")
            }
            Button(action: onMove) {
                Label("Move Page…", systemImage: "folder")
            }
            Divider()
            Button(role: .destructive, action: onDelete) {
                Label("Delete Page", systemImage: "trash")
            }
        }
    }
}
