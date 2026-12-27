import SwiftUI

private enum SearchScopeFilter: String, CaseIterable, Identifiable {
    case all = "All"
    case stream = "Thread"
    case page = "Pages"

    var id: String { rawValue }
}

/// Instant FTS5 Chinese / Pinyin / Initials Search sheet (`search-light.jpg`).
struct SearchSheetView: View {
    @Environment(QuietStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    var excludingId: String?
    var onPick: ((NoteLink) -> Void)?
    @State private var pickerRecents: [RecentViewEntry] = []
    @State private var picking = false
    @State private var pickTask: Task<Void, Never>?
    @State private var query = ""
    @State private var scope: SearchScopeFilter = .all
    @State private var results: [SearchResult] = []
    @State private var elapsedMs: Double?
    @State private var searchTask: Task<Void, Never>?

    @FocusState private var isFocused: Bool

    private var filteredResults: [SearchResult] {
        let results = self.results.filter { $0.id != excludingId }
        switch scope {
        case .all: return results
        case .stream: return results.filter { $0.kind == .stream }
        case .page: return results.filter { $0.kind == .page }
        }
    }

    var body: some View {
        @Bindable var bindableStore = store
        NavigationStack(path: onPick == nil ? $bindableStore.searchPath : .constant([])) {
            VStack(spacing: 0) {
                // Warm search input pill
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(QuietPalette.inkSecondary)

                    TextField("Search notes, titles, pinyin…", text: $query)
                        .font(.system(size: 16))
                        .foregroundStyle(QuietPalette.inkPrimary)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($isFocused)
                        .submitLabel(.search)
                        .onSubmit { isFocused = false }

                    if !query.isEmpty {
                        Button {
                            query = ""
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .font(.system(size: 15))
                                .foregroundStyle(QuietPalette.inkMuted)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 12)
                .frame(minHeight: 42)
                .quietFieldChrome(isFocused: isFocused, cornerRadius: 11)
                .padding(.horizontal, 16)
                .padding(.top, 10)

                // Scope pills + millisecond FTS5 telemetry
                HStack(spacing: 6) {
                    ForEach(SearchScopeFilter.allCases) { item in
                        let active = scope == item
                        Button {
                            QuietHaptics.selectionChanged()
                            scope = item
                        } label: {
                            Text(item == .stream ? store.settings.effectiveFeedName : item.rawValue)
                                .font(.system(size: 12.5, weight: active ? .semibold : .medium))
                                .foregroundStyle(active ? QuietPalette.inkPrimary : QuietPalette.inkSecondary)
                                .lineLimit(1)
                                .fixedSize(horizontal: true, vertical: false)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .background(
                                    Capsule(style: .continuous)
                                        .fill(active ? QuietPalette.bgActive : Color.clear)
                                )
                        }
                        .buttonStyle(.plain)
                    }

                    Spacer(minLength: 6)

                    if !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, let elapsedMs {
                        Text("\(filteredResults.count) hits · \(String(format: "%.2f", elapsedMs)) ms")
                            .font(.system(size: 11.5))
                            .monospacedDigit()
                            .foregroundStyle(QuietPalette.inkMuted)
                            .lineLimit(1)
                            .minimumScaleFactor(0.85)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)

                Rectangle()
                    .fill(QuietPalette.hairline)
                    .frame(height: 0.5)

                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                            recentSection
                        } else if filteredResults.isEmpty {
                            VStack(spacing: 8) {
                                Text("No results for “\(query)”")
                                    .font(.system(size: 15, weight: .medium))
                                    .foregroundStyle(QuietPalette.inkPrimary)
                                Text("Try Chinese characters, full Pinyin, or Pinyin initials (e.g. rszy).")
                                    .font(.system(size: 13))
                                    .foregroundStyle(QuietPalette.inkSecondary)
                                    .multilineTextAlignment(.center)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.top, 48)
                            .padding(.horizontal, 24)
                        } else {
                            ForEach(filteredResults) { hit in
                                Button {
                                    open(hit.id)
                                } label: {
                                    VStack(alignment: .leading, spacing: 5) {
                                        HStack(spacing: 8) {
                                            Image(systemName: hit.kind == .page ? "doc.text" : "clock")
                                                .font(.system(size: 13))
                                                .foregroundStyle(QuietPalette.inkSecondary)

                                            Text(hit.title.isEmpty ? QuietFormatting.shortDate(hit.createdMs) : hit.title)
                                                .font(.system(size: 15, weight: .medium))
                                                .foregroundStyle(QuietPalette.inkPrimary)
                                                .lineLimit(1)
                                                .layoutPriority(1)

                                            Spacer(minLength: 6)

                                            Text(hit.kind == .page ? hit.relPath : QuietFormatting.shortDate(hit.createdMs))
                                                .font(.system(size: 11.5))
                                                .monospacedDigit()
                                                .foregroundStyle(QuietPalette.inkMuted)
                                                .lineLimit(1)
                                                .truncationMode(.middle)
                                        }

                                        if !hit.snippet.isEmpty {
                                            Text(QuietFormatting.highlightedSnippet(hit.snippet))
                                                .font(.system(size: 13.5))
                                                .lineSpacing(3)
                                                .lineLimit(2)
                                                .multilineTextAlignment(.leading)
                                                .padding(.leading, 21)
                                        }
                                    }
                                    .padding(.horizontal, 16)
                                    .padding(.vertical, 12)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .contextMenu {
                                    if onPick == nil {
                                        CopyNoteLinkButton(id: hit.id, kind: hit.kind)
                                    }
                                }

                                Rectangle()
                                    .fill(QuietPalette.hairline)
                                    .frame(height: 0.5)
                                    .padding(.leading, 37)
                            }
                        }
                    }
                }
                .scrollDismissesKeyboard(.immediately)
            }
            .background(QuietPalette.bgCanvas)
            .navigationTitle(onPick == nil ? "Search" : "Insert Link")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(onPick == nil ? "Close" : "Cancel") { dismiss() }
                        .foregroundStyle(QuietPalette.inkSecondary)
                }
                if isFocused {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("Hide Keyboard", systemImage: "keyboard.chevron.compact.down") {
                            isFocused = false
                        }
                        .labelStyle(.iconOnly)
                        .foregroundStyle(QuietPalette.inkSecondary)
                    }
                }
            }
            .navigationDestination(for: String.self) { id in
                DocumentEditorView(documentId: id)
            }
        }
        .overlay(alignment: .top) {
            if let toast = store.toastMessage {
                QuietToastBanner(message: toast)
                    .padding(.top, 12)
            }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .task {
            guard onPick != nil, let client = store.client else { return }
            pickerRecents = (try? await client.listRecentViews()) ?? []
        }
        .onDisappear {
            pickTask?.cancel()
            searchTask?.cancel()
        }
        .onAppear {
            #if DEBUG
            let args = ProcessInfo.processInfo.arguments
            if onPick == nil, let idx = args.firstIndex(of: "--search-query"), args.indices.contains(idx + 1) {
                query = args[idx + 1]
                runDebouncedSearch(query)
                return
            }
            #endif
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
                isFocused = true
            }
        }
        .onChange(of: query) { _, next in
            runDebouncedSearch(next)
        }
        .onChange(of: store.dataRevision) {
            // Refresh after changes such as deletion, not after simply viewing a hit.
            runDebouncedSearch(query)
        }
    }

    @ViewBuilder
    private var recentSection: some View {
        let recents = (onPick == nil ? store.recentViews : pickerRecents)
            .filter { $0.docId != nil && $0.docId != excludingId }
        if !recents.isEmpty {
            Text("RECENTLY VIEWED")
                .font(.system(size: 11.5, weight: .semibold))
                .tracking(0.6)
                .foregroundStyle(QuietPalette.inkMuted)
                .padding(.horizontal, 16)
                .padding(.top, 16)
                .padding(.bottom, 6)

            ForEach(recents.prefix(12)) { entry in
                if let docId = entry.docId {
                    Button {
                        open(docId)
                    } label: {
                        HStack(spacing: 10) {
                            Image(systemName: entry.kind == "page" ? "doc.text" : "clock")
                                .font(.system(size: 13.5))
                                .foregroundStyle(QuietPalette.inkSecondary)
                            Text(entry.title)
                                .font(.system(size: 15))
                                .foregroundStyle(QuietPalette.inkPrimary)
                                .lineLimit(1)
                                .layoutPriority(1)
                            Spacer(minLength: 6)
                            Text(entry.path)
                                .font(.system(size: 11.5))
                                .foregroundStyle(QuietPalette.inkMuted)
                                .lineLimit(1)
                                .truncationMode(.middle)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 11)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)

                    Rectangle()
                        .fill(QuietPalette.hairline)
                        .frame(height: 0.5)
                        .padding(.leading, 40)
                }
            }
        } else {
            VStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 24, weight: .light))
                    .foregroundStyle(QuietPalette.inkMuted)
                Text("Instant local FTS5 search")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(QuietPalette.inkPrimary)
                Text("Supports Chinese substrings, full Pinyin, and Pinyin initials.")
                    .font(.system(size: 13))
                    .foregroundStyle(QuietPalette.inkSecondary)
                    .multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 52)
            .padding(.horizontal, 28)
        }
    }

    private func runDebouncedSearch(_ text: String) {
        searchTask?.cancel()
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let client = store.client else {
            results = []
            elapsedMs = nil
            return
        }
        if onPick != nil { results = [] }
        searchTask = Task {
            try? await Task.sleep(for: .milliseconds(50))
            guard !Task.isCancelled else { return }
            if let res = try? await client.search(query: trimmed, limit: 40) {
                guard !Task.isCancelled else { return }
                self.results = res.results
                self.elapsedMs = res.elapsedMs
            }
        }
    }

    private func open(_ id: String) {
        isFocused = false
        guard let onPick else {
            store.openDocument(id)
            return
        }
        guard !picking, let client = store.client else { return }
        picking = true
        pickTask = Task {
            defer { picking = false }
            let record = try? await client.readDocument(idOrPath: id).record
            guard !Task.isCancelled else { return }
            guard let record, record.id == id else {
                store.showToast("Note not found")
                return
            }
            onPick(NoteLink(record: record))
            dismiss()
        }
    }
}
