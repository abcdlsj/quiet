import SwiftUI

struct ThreadView: View {
    @Environment(QuietStore.self) private var store

    @State private var promotingRecord: DocumentRecord?
    @State private var deletingRecord: DocumentRecord?
    @State private var lastScrollOffset: CGFloat = 0

    private var subtitleText: String {
        if let mode = store.activeReviewMode {
            return "\(QuietFormatting.count(store.streamItems.count)) shown · \(mode.label.lowercased())"
        }
        if let tag = store.activeTagFilter {
            return "\(QuietFormatting.count(store.streamTotal)) entries · #\(tag)"
        }
        if let month = store.activeMonthFilter {
            return "\(QuietFormatting.count(store.streamTotal)) entries · \(QuietFormatting.monthLabel(month))"
        }
        return "\(QuietFormatting.count(store.streamTotal)) entries · calm reading mode"
    }

    var body: some View {
        ZStack(alignment: .trailing) {
            QuietPalette.bgCanvas.ignoresSafeArea()

            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        headerSection
                            .padding(.top, 10)
                            .padding(.bottom, 14)

                        if store.hasActiveStreamFilter {
                            activeFilterBanner
                                .padding(.bottom, 12)
                        }

                        if store.settings.streamHeatmapOpen, let heatmap = store.streamHeatmap {
                            ActivityHeatmapView(heatmap: heatmap, noun: "entries")
                                .padding(.bottom, 16)
                                .transition(.opacity.combined(with: .move(edge: .top)))
                        }

                        if store.isSyncing && !store.streamItems.isEmpty {
                            HStack(spacing: 8) {
                                ProgressView()
                                    .controlSize(.small)
                                    .tint(QuietPalette.inkSecondary)
                                Text("Syncing workspace…")
                                    .font(.system(size: 12.5, weight: .medium))
                                    .foregroundStyle(QuietPalette.inkSecondary)
                                Spacer()
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(
                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                    .fill(QuietPalette.bgSurface)
                            )
                            .padding(.bottom, 10)
                            .transition(.opacity.combined(with: .move(edge: .top)))
                        }

                        if store.streamItems.isEmpty && !store.isLoading {
                            emptyState
                                .padding(.top, 48)
                        } else if store.settings.streamLayout == .grid {
                            ThreadCardGridView(
                                items: store.streamItems,
                                onOpen: { store.openDocument($0.id, kind: .stream) },
                                onPromote: { promotingRecord = $0 },
                                onDelete: { deletingRecord = $0 },
                                onLoadMore: { record in
                                    Task { await store.loadMoreStreamIfNeeded(currentItemId: record.id) }
                                }
                            )
                            .animation(.snappy(duration: 0.28, extraBounce: 0), value: store.streamItems.map(\.id))
                        } else {
                            LazyVStack(spacing: 0) {
                                ForEach(store.streamItems) { record in
                                    VStack(spacing: 0) {
                                        ThreadRowView(
                                            record: record,
                                            onTapTag: { tag in
                                                Task { await store.setTagFilter(tag) }
                                            },
                                            onOpen: {
                                                store.openDocument(record.id, kind: .stream)
                                            },
                                            onPromote: {
                                                promotingRecord = record
                                            },
                                            onDelete: {
                                                deletingRecord = record
                                            }
                                        )
                                        Rectangle()
                                            .fill(QuietPalette.hairline)
                                            .frame(height: 0.5)
                                    }
                                    .id(record.id)
                                    .transition(
                                        .asymmetric(
                                            insertion: .opacity,
                                            removal: .opacity.combined(with: .scale(scale: 0.96, anchor: .top))
                                        )
                                    )
                                    .onAppear {
                                        Task { await store.loadMoreStreamIfNeeded(currentItemId: record.id) }
                                    }
                                }
                            }
                            .animation(.snappy(duration: 0.28, extraBounce: 0), value: store.streamItems.map(\.id))
                        }
                    }
                    .padding(.leading, 20)
                    .padding(.trailing, 24)
                    .padding(.bottom, 118)
                }
                .refreshable {
                    await store.refreshAll()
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
                    lastScrollOffset = newY
                }
                .overlay(alignment: .trailing) {
                    if !store.hasActiveStreamFilter && store.settings.streamLayout == .list {
                        MonthScrubberView(
                            buckets: store.monthBuckets,
                            activeMonth: store.streamItems.first?.monthKey
                        ) { bucket in
                            if let match = store.streamItems.first(where: { $0.monthKey == bucket.month }) {
                                withAnimation(.easeOut(duration: 0.22)) {
                                    proxy.scrollTo(match.id, anchor: .top)
                                }
                            } else {
                                Task { await store.setMonthFilter(bucket.month) }
                            }
                        }
                    }
                }
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .sheet(item: $promotingRecord) { record in
            PromoteEntrySheet(record: record) { promoted in
                promotingRecord = nil
                store.activeTab = .pages
                store.pagesPath = [.document(id: promoted.id)]
            }
        }
        .confirmationDialog(
            "Delete this entry?",
            isPresented: Binding(
                get: { deletingRecord != nil },
                set: { if !$0 { deletingRecord = nil } }
            ),
            titleVisibility: .visible
        ) {
            Button("Delete", role: .destructive) {
                if let rec = deletingRecord {
                    Task { await store.deleteDocument(id: rec.id) }
                }
                deletingRecord = nil
            }
            Button("Cancel", role: .cancel) { deletingRecord = nil }
        } message: {
            Text("The Markdown file will be permanently removed from disk.")
        }
    }

    private var headerSection: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(store.settings.effectiveFeedName)
                    .font(.system(size: 30, weight: .bold))
                    .tracking(-0.5)
                    .foregroundStyle(QuietPalette.inkPrimary)

                Text(subtitleText)
                    .font(.system(size: 12.5))
                    .monospacedDigit()
                    .foregroundStyle(QuietPalette.inkSecondary)
            }

            Spacer(minLength: 8)

            HStack(spacing: 4) {
                headerIconButton(
                    symbol: "waveform.path.ecg",
                    isActive: store.settings.streamHeatmapOpen,
                    label: "Activity heatmap"
                ) {
                    QuietHaptics.lightImpact()
                    withAnimation(.spring(duration: 0.28)) {
                        store.settings.streamHeatmapOpen.toggle()
                    }
                }

                headerIconButton(
                    symbol: store.settings.streamLayout == .list ? "square.grid.2x2" : "list.bullet",
                    isActive: store.settings.streamLayout == .grid,
                    label: "Toggle layout"
                ) {
                    QuietHaptics.lightImpact()
                    withAnimation(.easeInOut(duration: 0.2)) {
                        store.settings.streamLayout = store.settings.streamLayout == .list ? .grid : .list
                    }
                }

                Menu {
                    Button {
                        Task { await store.setReviewMode(.randomWalk) }
                    } label: {
                        Label("Random Walk", systemImage: "shuffle")
                    }

                    Button {
                        Task { await store.setReviewMode(.onThisDay) }
                    } label: {
                        Label("On This Day", systemImage: "calendar")
                    }

                    if !store.knownTags.isEmpty {
                        Menu("Filter by Tag") {
                            ForEach(store.knownTags.prefix(12), id: \.self) { tag in
                                Button("#\(tag)") {
                                    Task { await store.setTagFilter(tag) }
                                }
                            }
                        }
                    }

                    if store.hasActiveStreamFilter {
                        Divider()
                        Button("Clear Filter") {
                            Task { await store.clearStreamFilters() }
                        }
                    }

                    Divider()

                    Button {
                        store.isSettingsPresented = true
                    } label: {
                        Label("Settings", systemImage: "gearshape")
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(store.hasActiveStreamFilter ? QuietPalette.inkPrimary : QuietPalette.inkSecondary)
                        .frame(width: 34, height: 34)
                        .background(
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .fill(store.hasActiveStreamFilter ? QuietPalette.bgActive : Color.clear)
                        )
                }
                .accessibilityLabel("Review and settings")
            }
            .padding(.top, 2)
        }
    }

    private func headerIconButton(
        symbol: String,
        isActive: Bool,
        label: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 14.5, weight: .medium))
                .foregroundStyle(isActive ? QuietPalette.inkPrimary : QuietPalette.inkSecondary)
                .frame(width: 34, height: 34)
                .background(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(isActive ? QuietPalette.bgActive : Color.clear)
                )
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    private var activeFilterBanner: some View {
        HStack(spacing: 8) {
            if let mode = store.activeReviewMode {
                Image(systemName: mode.icon)
                    .font(.system(size: 12))
                    .foregroundStyle(QuietPalette.inkSecondary)
                Text(mode.label)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(QuietPalette.inkPrimary)
            } else if let tag = store.activeTagFilter {
                QuietBadge(text: tag)
            } else if let month = store.activeMonthFilter {
                Image(systemName: "calendar")
                    .font(.system(size: 12))
                    .foregroundStyle(QuietPalette.inkSecondary)
                Text(QuietFormatting.monthLabel(month))
                    .font(.system(size: 13, weight: .medium))
                    .monospacedDigit()
                    .foregroundStyle(QuietPalette.inkPrimary)
            }

            Spacer()

            if store.activeReviewMode == .randomWalk {
                Button {
                    QuietHaptics.lightImpact()
                    Task { await store.setReviewMode(.randomWalk) }
                } label: {
                    Text("Shuffle")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(QuietPalette.inkPrimary)
                }
                .buttonStyle(.plain)
            }

            Button {
                QuietHaptics.lightImpact()
                Task { await store.clearStreamFilters() }
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .font(.system(size: 15))
                    .foregroundStyle(QuietPalette.inkMuted)
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .fill(QuietPalette.bgSurface)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .stroke(QuietPalette.hairline, lineWidth: 0.5)
        )
    }

    private var emptyState: some View {
        VStack(spacing: 10) {
            if store.isSyncing {
                ProgressView()
                    .controlSize(.regular)
                    .tint(QuietPalette.inkSecondary)
                    .padding(.bottom, 4)
                Text("Syncing your notes…")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(QuietPalette.inkPrimary)
                Text("Pulling your Thread and Pages in the background. You can keep using Quiet while sync finishes.")
                    .font(.system(size: 13.5))
                    .foregroundStyle(QuietPalette.inkSecondary)
                    .multilineTextAlignment(.center)
            } else {
                Image(systemName: "text.alignleft")
                    .font(.system(size: 28, weight: .light))
                    .foregroundStyle(QuietPalette.inkMuted)
                Text(store.hasActiveStreamFilter ? "No matching entries" : "Your timeline is quiet")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(QuietPalette.inkPrimary)
                Text(
                    store.hasActiveStreamFilter
                        ? "Try clearing the active filter to browse all notes."
                        : "Tap + in the bottom corner to capture a thought."
                )
                .font(.system(size: 13.5))
                .foregroundStyle(QuietPalette.inkSecondary)
                .multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 32)
    }
}
