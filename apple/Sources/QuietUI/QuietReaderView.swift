import SwiftUI
import QuietShared
import Foundation

@MainActor
public final class QuietReaderModel: ObservableObject {
    @Published public private(set) var contents: [QuietContent] = QuietDemoData.contents
    @Published public var searchText = ""
    @Published public var activeTag: String?
    @Published public var activeContainer: String?
    @Published public var isComposerPresented = false
    @Published public private(set) var isOffline = false
    @Published public private(set) var isShowingDemo = true
    @Published public private(set) var errorMessage: String?

    private let engine: QuietSyncEngine

    public init(engine: QuietSyncEngine) {
        self.engine = engine
        self.activeTag = nil
        self.activeContainer = nil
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

    public func save(text: String, body: JSONValue? = nil, markdown: String? = nil, editingContentID: String? = nil) {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || containsImage(body) else { return }
        Task {
            let content: QuietContent?
            if let editingContentID, !editingContentID.hasPrefix("demo-") {
                content = await engine.update(contentID: editingContentID, text: text, body: body, markdown: markdown)
            } else {
                content = await engine.save(text: text, body: body, markdown: markdown)
            }
            guard let content else { return }
            contents.removeAll { QuietDemoData.isDemo($0) || $0.id == content.id || $0.id == editingContentID }
            contents.insert(content, at: 0)
            isShowingDemo = false
            isComposerPresented = false
        }
    }

    private func containsImage(_ value: JSONValue?) -> Bool {
        guard let value else { return false }
        switch value {
        case .object(let object):
            if case .string("image")? = object["type"] { return true }
            return object.values.contains { containsImage($0) }
        case .array(let values):
            return values.contains { containsImage($0) }
        case .string, .number, .bool, .null:
            return false
        }
    }

    public func uploadAttachment(data: Data, filename: String, mimeType: String, contentID: String? = nil) async throws -> QuietAttachment {
        try await engine.uploadAttachment(data: data, filename: filename, mimeType: mimeType, contentID: contentID)
    }

    public var visibleContents: [QuietContent] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        return contents.filter { content in
            let matchesQuery = query.isEmpty || content.plainText.localizedCaseInsensitiveContains(query) || content.tags.contains { $0.name.localizedCaseInsensitiveContains(query) }
            let matchesTag = activeTag == nil || content.tags.contains { $0.name == activeTag }
            let matchesContainer = activeContainer == nil || content.containers.contains { $0.name == activeContainer }
            return matchesQuery && matchesTag && matchesContainer
        }
    }

    public var activeFilterLabel: String? {
        if let activeTag { return "标签：\(activeTag)" }
        if let activeContainer { return "目录：\(activeContainer)" }
        return nil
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
    @AppStorage("quiet.fontChoice") private var fontChoiceRawValue = QuietFontChoice.system.rawValue
    @State private var isSearchPresented = false
    @State private var isTagPopoverPresented = false
    @State private var isContainerPopoverPresented = false
    @State private var isSettingsPopoverPresented = false
    @State private var presentedSheet: QuietPresentedSheet?

    public init(model: QuietReaderModel) {
        _model = StateObject(wrappedValue: model)
    }

    public var body: some View {
        VStack(spacing: 0) {
            QuietTopBar(
                isOffline: model.isOffline,
                tags: tagOptions,
                containers: containerOptions,
                activeTag: model.activeTag,
                activeContainer: model.activeContainer,
                isTagPopoverPresented: $isTagPopoverPresented,
                isContainerPopoverPresented: $isContainerPopoverPresented,
                isSettingsPopoverPresented: $isSettingsPopoverPresented,
                fontChoice: fontChoice,
                onSearch: toggleSearch,
                onSelectTag: selectTag,
                onSelectContainer: selectContainer,
                onSelectFont: selectFont,
                onSynchronize: model.synchronize
            )

            if isSearchPresented {
                QuietSearchBar(text: $model.searchText, onClose: toggleSearch)
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    QuietStreamHeader(isShowingDemo: model.isShowingDemo, visibleCount: model.visibleContents.count, activeFilterLabel: model.activeFilterLabel, onClearFilter: clearFilter)

                    if model.visibleContents.isEmpty {
                        ContentUnavailableView {
                            Label("没有找到笔记", systemImage: "magnifyingglass")
                        } description: {
                            Text("试试其他关键词，或清除筛选后查看全部笔记。")
                        } actions: {
                            Button("查看全部笔记") {
                                clearFilter()
                                model.searchText = ""
                            }
                            .buttonStyle(QuietActionButtonStyle(role: .secondary))
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.top, 56)
                    } else {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            ForEach(Array(model.visibleContents.enumerated()), id: \.element.id) { index, content in
                                QuietContentRow(content: content, isFirst: index == 0, fontChoice: fontChoice) {
                                    presentedSheet = .detail(content)
                                }
                            }
                        }
                    }
                }
                .frame(maxWidth: QuietLayout.readingColumn, alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .center)
                .padding(.horizontal, QuietLayout.contentPadding)
                .padding(.top, QuietLayout.streamTopPadding)
                .padding(.bottom, 120)
            }
            .background(Color.quietPaper)
            .scrollIndicators(.hidden)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Color.quietPaper.ignoresSafeArea())
        .task { model.load() }
#if os(iOS)
        .fullScreenCover(item: $presentedSheet, onDismiss: dismissSheet) { sheet in
            sheetContent(sheet)
                .background(Color.quietPaper.ignoresSafeArea())
        }
        #else
        .sheet(item: $presentedSheet, onDismiss: dismissSheet) { sheet in
            sheetContent(sheet)
                .frame(minWidth: sheet.isComposer ? 780 : 620, minHeight: sheet.isComposer ? 620 : 520)
        }
        #endif
        .overlay(alignment: .bottomTrailing) {
            QuietComposeButton {
                model.isComposerPresented = true
                presentedSheet = .composer(nil)
            }
            .padding(.trailing, QuietLayout.composeTrailingPadding)
            .padding(.bottom, QuietLayout.composeBottomPadding)
        }
    }

    private var tagOptions: [QuietFilterOption] {
        let counts = model.contents
            .flatMap(\.tags)
            .reduce(into: [String: Int]()) { $0[$1.name, default: 0] += 1 }
        return counts
            .map { QuietFilterOption(name: $0.key, count: $0.value) }
            .sorted { $0.count == $1.count ? $0.name < $1.name : $0.count > $1.count }
    }

    private var containerOptions: [QuietFilterOption] {
        let counts = model.contents
            .flatMap(\.containers)
            .reduce(into: [String: Int]()) { $0[$1.name, default: 0] += 1 }
        return counts
            .map { QuietFilterOption(name: $0.key, count: $0.value) }
            .sorted { $0.count == $1.count ? $0.name < $1.name : $0.count > $1.count }
    }

    private func toggleSearch() {
        isSearchPresented.toggle()
        if !isSearchPresented {
            model.searchText = ""
        }
    }

    private func selectTag(_ name: String?) {
        model.activeTag = name
        model.activeContainer = nil
        isTagPopoverPresented = false
    }

    private func selectContainer(_ name: String?) {
        model.activeContainer = name
        model.activeTag = nil
        isContainerPopoverPresented = false
    }

    private func clearFilter() {
        model.activeTag = nil
        model.activeContainer = nil
    }

    private var fontChoice: QuietFontChoice {
        QuietFontChoice(rawValue: fontChoiceRawValue) ?? .system
    }

    private func selectFont(_ choice: QuietFontChoice) {
        fontChoiceRawValue = choice.rawValue
        isSettingsPopoverPresented = false
    }

    @ViewBuilder
    private func sheetContent(_ sheet: QuietPresentedSheet) -> some View {
        switch sheet {
        case .detail(let content):
            QuietContentDetailView(content: content, fontChoice: fontChoice, onBackToAll: returnToAll) {
                presentedSheet = .composer(content)
                model.isComposerPresented = true
            }
        case .composer(let content):
            QuietComposerView(initialText: content?.markdown ?? content?.plainText ?? "", initialBody: content?.body, fontChoice: fontChoice, bridge: MarkdownEditorBridge(), uploadAttachment: { data, filename, mimeType in
                let contentID: String?
                if let id = content?.id, !id.hasPrefix("demo-"), !id.hasPrefix("local-") {
                    contentID = id
                } else {
                    contentID = nil
                }
                return try await model.uploadAttachment(data: data, filename: filename, mimeType: mimeType, contentID: contentID)
            }) { text, body, markdown in
                model.save(text: text, body: body, markdown: markdown, editingContentID: content?.id)
            }
        }
    }

    private func dismissSheet() {
        model.isComposerPresented = false
        presentedSheet = nil
    }

    private func returnToAll() {
        model.activeTag = nil
        model.activeContainer = nil
        model.searchText = ""
        isSearchPresented = false
        isTagPopoverPresented = false
        isContainerPopoverPresented = false
        isSettingsPopoverPresented = false
        dismissSheet()
    }
}

private enum QuietPresentedSheet: Identifiable {
    case detail(QuietContent)
    case composer(QuietContent?)

    var id: String {
        switch self {
        case .detail(let content): return "detail-\(content.id)"
        case .composer(let content): return "composer-\(content?.id ?? "new")"
        }
    }

    var isComposer: Bool {
        if case .composer = self { return true }
        return false
    }
}

private struct QuietFilterOption: Identifiable, Hashable {
    let name: String
    let count: Int
    var id: String { name }

    var displayName: String {
        name.trimmingCharacters(in: CharacterSet(charactersIn: "# "))
    }
}

private struct QuietFilterPopover: View {
    let title: String
    let systemImage: String
    let options: [QuietFilterOption]
    let selectedName: String?
    let emptyMessage: String
    let onSelect: (String?) -> Void

    var body: some View {
#if os(iOS)
        VStack(alignment: .leading, spacing: 0) {
            Label(title, systemImage: systemImage)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Color.quietInk)
                .padding(.horizontal, QuietLayout.sheetHorizontalPadding)
                .padding(.top, 6)
                .padding(.bottom, 14)

            Rectangle()
                .fill(Color.quietLine)
                .frame(height: 1)

            ScrollView {
                LazyVStack(alignment: .leading, spacing: 4) {
                    filterRows
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
            .scrollIndicators(.hidden)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Color.quietPaper)
#else
        VStack(alignment: .leading, spacing: 0) {
            Label(title, systemImage: systemImage)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Color.quietInk)
                .padding(.bottom, 12)

            Rectangle()
                .fill(Color.quietLine)
                .frame(height: 1)

            QuietFilterRow(title: "全部", count: nil, isSelected: selectedName == nil) {
                onSelect(nil)
            }

            if options.isEmpty {
                Text(emptyMessage)
                    .font(.system(size: 12))
                    .foregroundStyle(Color.quietMuted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.vertical, 12)
            } else {
                ForEach(options) { option in
                    QuietFilterRow(
                        title: option.displayName,
                        count: option.count,
                        isSelected: selectedName == option.name
                    ) {
                        onSelect(option.name)
                    }
                }
            }
        }
        .padding(16)
        .frame(minWidth: 230, maxWidth: 280)
        .background(Color.quietPaper)
        .quietGlass(in: RoundedRectangle(cornerRadius: 22, style: .continuous), tint: Color.quietPaper.opacity(0.2))
#endif
    }

    @ViewBuilder
    private var filterRows: some View {
        QuietFilterRow(title: "全部", count: nil, isSelected: selectedName == nil) {
            onSelect(nil)
        }

        if options.isEmpty {
            Text(emptyMessage)
                .font(.system(size: 13))
                .foregroundStyle(Color.quietMuted)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 12)
                .padding(.vertical, 16)
        } else {
            ForEach(options) { option in
                QuietFilterRow(
                    title: option.displayName,
                    count: option.count,
                    isSelected: selectedName == option.name
                ) {
                    onSelect(option.name)
                }
            }
        }
    }
}

private struct QuietFilterRow: View {
    let title: String
    let count: Int?
    let isSelected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Text(title)
                    .lineLimit(1)
                Spacer(minLength: 12)
                if let count {
                    Text(String(count))
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(Color.quietMuted)
                }
                Image(systemName: "checkmark")
                    .font(.system(size: 11, weight: .semibold))
                    .opacity(isSelected ? 1 : 0)
            }
            .font(.system(size: 13))
            .foregroundStyle(Color.quietInk)
#if os(iOS)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .padding(.horizontal, 12)
#else
            .frame(minHeight: 34)
#endif
            .contentShape(Rectangle())
        }
        .buttonStyle(QuietListButtonStyle())
    }
}

private struct QuietTopBar: View {
    let isOffline: Bool
    let tags: [QuietFilterOption]
    let containers: [QuietFilterOption]
    let activeTag: String?
    let activeContainer: String?
    @Binding var isTagPopoverPresented: Bool
    @Binding var isContainerPopoverPresented: Bool
    @Binding var isSettingsPopoverPresented: Bool
    let fontChoice: QuietFontChoice
    let onSearch: () -> Void
    let onSelectTag: (String?) -> Void
    let onSelectContainer: (String?) -> Void
    let onSelectFont: (QuietFontChoice) -> Void
    let onSynchronize: () -> Void

    var body: some View {
        HStack(spacing: 6) {
            HStack(spacing: 0) {
                Text("quiet")
                Text(".")
                    .foregroundStyle(Color.quietPrimary)
            }
            .font(.system(size: QuietLayout.brandFontSize, weight: .regular, design: .serif))
            .kerning(-0.8)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .foregroundStyle(Color.quietInk)
            .accessibilityLabel("quiet")

            Spacer(minLength: 12)

            HStack(spacing: 2) {
                Button(action: onSearch) {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass")
#if os(macOS)
                        Text("搜索")
                        Text("⌘F")
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(Color.quietMuted)
#endif
                    }
                    .font(.system(size: 13))
                    .frame(minWidth: QuietLayout.iconButtonSize, minHeight: QuietLayout.iconButtonSize)
#if os(macOS)
                    .padding(.horizontal, 10)
#endif
                }
                .buttonStyle(QuietToolbarButtonStyle())
                .keyboardShortcut("f", modifiers: .command)
                .accessibilityLabel("搜索笔记")

                Button {
                    isContainerPopoverPresented = false
                    isTagPopoverPresented.toggle()
                } label: {
                    Image(systemName: "tag")
                        .frame(width: QuietLayout.iconButtonSize, height: QuietLayout.iconButtonSize)
                }
                .buttonStyle(QuietIconButtonStyle(isSelected: activeTag != nil))
#if os(iOS)
                .sheet(isPresented: $isTagPopoverPresented) {
                    QuietFilterPopover(
                        title: "标签",
                        systemImage: "tag",
                        options: tags,
                        selectedName: activeTag,
                        emptyMessage: "保存内容后，标签会出现在这里。",
                        onSelect: onSelectTag
                    )
                    .presentationDetents([.medium])
                    .presentationDragIndicator(.visible)
                    .presentationContentInteraction(.scrolls)
                    .presentationBackground(Color.quietPaper)
                }
#else
                .popover(isPresented: $isTagPopoverPresented, arrowEdge: .top) {
                    QuietFilterPopover(
                        title: "标签",
                        systemImage: "tag",
                        options: tags,
                        selectedName: activeTag,
                        emptyMessage: "保存内容后，标签会出现在这里。",
                        onSelect: onSelectTag
                    )
                }
#endif
                .help("标签")
                .accessibilityLabel("标签")

                Button {
                    isTagPopoverPresented = false
                    isContainerPopoverPresented.toggle()
                } label: {
                    Image(systemName: "folder")
                        .frame(width: QuietLayout.iconButtonSize, height: QuietLayout.iconButtonSize)
                }
                .buttonStyle(QuietIconButtonStyle(isSelected: activeContainer != nil))
#if os(iOS)
                .sheet(isPresented: $isContainerPopoverPresented) {
                    QuietFilterPopover(
                        title: "目录",
                        systemImage: "folder",
                        options: containers,
                        selectedName: activeContainer,
                        emptyMessage: "保存内容后，目录会出现在这里。",
                        onSelect: onSelectContainer
                    )
                    .presentationDetents([.medium])
                    .presentationDragIndicator(.visible)
                    .presentationContentInteraction(.scrolls)
                    .presentationBackground(Color.quietPaper)
                }
#else
                .popover(isPresented: $isContainerPopoverPresented, arrowEdge: .top) {
                    QuietFilterPopover(
                        title: "目录",
                        systemImage: "folder",
                        options: containers,
                        selectedName: activeContainer,
                        emptyMessage: "保存内容后，目录会出现在这里。",
                        onSelect: onSelectContainer
                    )
                }
#endif
                .help("目录")
                .accessibilityLabel("目录")

                quietIconButton(
                    systemImage: isOffline ? "icloud.slash" : "arrow.clockwise",
                    label: isOffline ? "离线，重新同步" : "同步",
                    action: onSynchronize
                )

                Button {
                    isSettingsPopoverPresented.toggle()
                } label: {
                    Image(systemName: "gearshape")
                        .frame(width: QuietLayout.iconButtonSize, height: QuietLayout.iconButtonSize)
                }
                .buttonStyle(QuietIconButtonStyle(isSelected: isSettingsPopoverPresented || fontChoice != .system))
#if os(iOS)
                .sheet(isPresented: $isSettingsPopoverPresented) {
                    QuietSettingsPopover(selected: fontChoice, onSelectFont: onSelectFont)
                        .presentationDetents([.medium])
                        .presentationDragIndicator(.visible)
                        .presentationBackground(Color.quietPaper)
                }
#else
                .popover(isPresented: $isSettingsPopoverPresented, arrowEdge: .top) {
                    QuietSettingsPopover(selected: fontChoice, onSelectFont: onSelectFont)
                }
#endif
                .help("设置")
                .accessibilityLabel("设置")
            }
            .padding(4)
#if os(macOS)
            .quietGlass(in: Capsule(), tint: Color.quietPaper.opacity(0.18))
#endif
        }
        .frame(height: QuietLayout.topBarHeight)
        .padding(.horizontal, QuietLayout.topBarPadding)
        .background(Color.quietPaper)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Color.quietLine).frame(height: 1)
        }
    }

    @ViewBuilder
    private func quietIconButton(systemImage: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .frame(width: QuietLayout.iconButtonSize, height: QuietLayout.iconButtonSize)
        }
        .buttonStyle(QuietIconButtonStyle())
        .help(label)
        .accessibilityLabel(label)
    }
}

private struct QuietIconButtonStyle: ButtonStyle {
    let isSelected: Bool

    init(isSelected: Bool = false) {
        self.isSelected = isSelected
    }

    func makeBody(configuration: Configuration) -> some View {
        QuietIconButtonLabel(configuration: configuration, isSelected: isSelected)
    }
}

private struct QuietIconButtonLabel: View {
    let configuration: ButtonStyle.Configuration
    let isSelected: Bool
    @State private var isHovering = false

    var body: some View {
        configuration.label
            .font(.system(size: 15))
            .foregroundStyle(isSelected ? Color.quietPrimary : Color.quietMuted)
            .background(isSelected ? Color.quietPrimarySoft : (isHovering || configuration.isPressed ? Color.quietHighlight : .clear), in: RoundedRectangle(cornerRadius: 6))
            .contentShape(Rectangle())
            .onHover { isHovering = $0 }
    }
}

private struct QuietSettingsPopover: View {
    let selected: QuietFontChoice
    let onSelectFont: (QuietFontChoice) -> Void

    var body: some View {
#if os(iOS)
        VStack(alignment: .leading, spacing: 0) {
            Label("显示设置", systemImage: "gearshape")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Color.quietInk)
                .padding(.horizontal, QuietLayout.sheetHorizontalPadding)
                .padding(.top, 6)
                .padding(.bottom, 8)

            Text("阅读与编辑字体")
                .font(.system(size: 13))
                .foregroundStyle(Color.quietMuted)
                .padding(.horizontal, QuietLayout.sheetHorizontalPadding)
                .padding(.bottom, 14)

            VStack(spacing: 4) {
                ForEach(QuietFontChoice.allCases) { choice in
                    fontChoiceButton(choice)
                }
            }
            .padding(.horizontal, 16)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Color.quietPaper)
#else
        VStack(alignment: .leading, spacing: 16) {
            Label("显示设置", systemImage: "gearshape")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Color.quietInk)

            Text("阅读与编辑字体")
                .font(.system(size: 12))
                .foregroundStyle(Color.quietMuted)

            VStack(spacing: 6) {
                ForEach(QuietFontChoice.allCases) { choice in
                    Button {
                        onSelectFont(choice)
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: choice == .system ? "textformat" : "textformat.size")
                                .frame(width: 24)
                                .foregroundStyle(Color.quietInk)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(choice.title)
                                    .font(choice.font(size: 14, weight: .medium))
                                    .foregroundStyle(Color.quietInk)
                                Text(choice.subtitle)
                                    .font(.system(size: 11))
                                    .foregroundStyle(Color.quietMuted)
                            }
                            Spacer(minLength: 10)
                            if choice == selected {
                                Image(systemName: "checkmark.circle.fill")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(Color.quietInk)
                            }
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                        .frame(minHeight: 52)
                        .contentShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                    .buttonStyle(QuietListButtonStyle(selected: choice == selected))
                }
            }
            .background(Color.quietPaper.opacity(0.5), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .stroke(Color.quietLine, lineWidth: 0.8)
            }
        }
        .padding(20)
#if os(iOS)
        .frame(maxWidth: .infinity)
#else
        .frame(width: 280)
#endif
        .background(Color.quietPaper)
        .quietGlass(in: RoundedRectangle(cornerRadius: 22, style: .continuous), tint: Color.quietPaper.opacity(0.24))
#endif
    }

    private func fontChoiceButton(_ choice: QuietFontChoice) -> some View {
        Button {
            onSelectFont(choice)
        } label: {
            HStack(spacing: 12) {
                Image(systemName: choice == .system ? "textformat" : "textformat.size")
                    .frame(width: 24)
                    .foregroundStyle(Color.quietInk)
                VStack(alignment: .leading, spacing: 3) {
                    Text(choice.title)
                        .font(choice.font(size: 14, weight: .medium))
                        .foregroundStyle(Color.quietInk)
                    Text(choice.subtitle)
                        .font(.system(size: 11))
                        .foregroundStyle(Color.quietMuted)
                }
                Spacer(minLength: 10)
                if choice == selected {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Color.quietInk)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
#if os(iOS)
            .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
#else
            .frame(minHeight: 52)
#endif
            .contentShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .buttonStyle(QuietListButtonStyle(selected: choice == selected))
    }
}

private struct QuietListButtonStyle: ButtonStyle {
    let selected: Bool

    init(selected: Bool = false) {
        self.selected = selected
    }

    func makeBody(configuration: Configuration) -> some View {
        QuietListButtonLabel(configuration: configuration, selected: selected)
    }
}

private struct QuietListButtonLabel: View {
    let configuration: ButtonStyle.Configuration
    let selected: Bool
    @State private var isHovering = false

    var body: some View {
        configuration.label
            .background((selected || isHovering || configuration.isPressed) ? Color.quietHighlight : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .onHover { isHovering = $0 }
    }
}

private struct QuietSearchBar: View {
    @Binding var text: String
    let onClose: () -> Void
    @FocusState private var isFocused: Bool

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Color.quietMuted)
            TextField("搜索正文或标签…", text: $text)
                .textFieldStyle(.plain)
                .foregroundStyle(Color.quietInk)
                .focused($isFocused)
                .accessibilityLabel("搜索正文或标签")
            if !text.isEmpty {
                Button { text = "" } label: {
                    Image(systemName: "xmark.circle.fill")
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(QuietToolbarButtonStyle())
                .accessibilityLabel("清除搜索")
            }
            Button("取消", action: onClose)
                .font(.system(size: 13))
                .buttonStyle(QuietToolbarButtonStyle())
                .keyboardShortcut(.cancelAction)
                .frame(minHeight: 44)
        }
        .font(.system(size: 15))
        .padding(.horizontal, 12)
        .frame(minHeight: 48)
        .background(Color.quietHighlight, in: RoundedRectangle(cornerRadius: 8))
        .overlay {
            RoundedRectangle(cornerRadius: 8)
                .stroke(isFocused ? Color.quietPrimary.opacity(0.4) : Color.quietLine, lineWidth: 1)
        }
        .frame(maxWidth: QuietLayout.readingColumn)
        .padding(.horizontal, QuietLayout.contentPadding)
        .padding(.top, 14)
        .frame(maxWidth: .infinity)
        .onAppear { isFocused = true }
    }
}

private struct QuietStreamHeader: View {
    let isShowingDemo: Bool
    let visibleCount: Int
    let activeFilterLabel: String?
    let onClearFilter: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("全部笔记")
                .font(.system(size: 32, weight: .bold))
                .tracking(-0.8)
                .foregroundStyle(Color.quietInk)
                .accessibilityAddTraits(.isHeader)
            Text(isShowingDemo ? "从一条记录开始，留住想法与日常。" : "写下、保存，再慢慢整理。")
                .font(.system(size: 14))
                .foregroundStyle(Color.quietMuted)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) {
                    filterButton
                    Spacer(minLength: 8)
                    countLabel
                }
                VStack(alignment: .leading, spacing: 8) {
                    filterButton
                    countLabel
                }
            }
            .padding(.top, 12)
            .padding(.bottom, 14)
            .overlay(alignment: .bottom) {
                Rectangle().fill(Color.quietLine).frame(height: 1)
            }
        }
        .padding(.bottom, 32)
    }

    private var countLabel: some View {
        Text(isShowingDemo ? "\(visibleCount) 条入门示例" : "\(visibleCount) 条记录")
            .font(.system(size: 12))
            .foregroundStyle(Color.quietMuted)
            .fixedSize()
    }

    @ViewBuilder private var filterButton: some View {
        if let activeFilterLabel {
            Button(action: onClearFilter) {
                HStack(spacing: 8) {
                    Text(activeFilterLabel)
                    Image(systemName: "xmark").font(.system(size: 10))
                }
                .font(.system(size: 12))
                .padding(.horizontal, 8)
                .frame(minHeight: QuietLayout.iconButtonSize)
            }
            .buttonStyle(QuietToolbarButtonStyle(isSelected: true))
            .accessibilityLabel("清除\(activeFilterLabel)")
        } else {
            Label("阅读流", systemImage: "text.alignleft")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Color.quietInk)
                .frame(minHeight: QuietLayout.iconButtonSize)
        }
    }
}

private struct QuietComposeButton: View {
    let action: () -> Void
    @State private var isHovering = false

    var body: some View {
        Button(action: action) {
            Image(systemName: "plus")
                .font(.system(size: 24, weight: .light))
                .foregroundStyle(Color.quietPrimaryForeground)
                .frame(width: QuietLayout.composeButtonSize, height: QuietLayout.composeButtonSize)
                .background(isHovering ? Color.quietPrimaryHover : Color.quietPrimary, in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(QuietPressFeedbackStyle())
        .onHover { isHovering = $0 }
        .accessibilityLabel("写一条新内容")
        .help("新笔记（⌘N）")
        .keyboardShortcut("n", modifiers: .command)
    }
}

private struct QuietContentRow: View {
    let content: QuietContent
    let isFirst: Bool
    let fontChoice: QuietFontChoice
    let onOpenDetail: () -> Void
    @State private var isHovering = false

    private var isShort: Bool {
        content.plainText.count < 26 && !content.plainText.contains("\n")
    }

    private var isLong: Bool {
        content.plainText.count > 110 || content.plainText.contains("\n\n")
    }

    private var showsTags: Bool {
        #if os(iOS)
        return true
        #else
        return isHovering
        #endif
    }

    var body: some View {
        Button(action: onOpenDetail) {
            HStack(alignment: .top, spacing: 16) {
                VStack(alignment: .leading, spacing: 16) {
                    contentText
                        .font(font)
                        .lineSpacing(lineSpacing)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)

                    if !content.tags.isEmpty {
                        Text(content.tags.map { "# " + $0.name }.joined(separator: "   "))
                            .font(.system(size: 12))
                            .foregroundStyle(Color.quietMuted)
                            .opacity(showsTags ? 1 : 0)
                    }
                }
                Image(systemName: "arrow.up.right")
                    .font(.system(size: 13))
                    .foregroundStyle(Color.quietMuted)
                    .frame(width: 20, height: 28)
                    .opacity(showsDetailAction ? 1 : 0)
                    .accessibilityHidden(true)
            }
            .padding(.vertical, 12)
            .padding(.horizontal, 12)
            .background(isHovering ? Color.quietHighlight : .clear, in: RoundedRectangle(cornerRadius: 6))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, -12)
        .padding(.top, isFirst ? 0 : QuietLayout.rowTopPadding - 12)
        .padding(.bottom, QuietLayout.rowBottomPadding - 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) {
            if !isFirst {
                Rectangle().fill(Color.quietLine).frame(height: 1)
            }
        }
        .onHover { isHovering = $0 }
        .opacity(content.isDeleted ? 0.45 : 1)
        .accessibilityHint("打开笔记详情")
    }

    private var showsDetailAction: Bool {
        #if os(iOS)
        return true
        #else
        return isHovering
        #endif
    }

    private var font: Font {
        #if os(iOS)
        if isShort { return fontChoice.font(size: 24, weight: .regular) }
        if isLong { return fontChoice.font(size: 17, weight: .regular) }
        return fontChoice.font(size: 17, weight: .regular)
        #else
        if isShort { return fontChoice.font(size: 30, weight: .regular) }
        if isLong { return fontChoice.font(size: 18, weight: .regular) }
        return fontChoice.font(size: 17, weight: .regular)
        #endif
    }

    private var lineSpacing: CGFloat {
        #if os(iOS)
        if isShort { return 5 }
        if isLong { return 9 }
        return 7
        #else
        if isShort { return 8 }
        if isLong { return 12 }
        return 10
        #endif
    }

    private var readingBaseFontSize: CGFloat {
        #if os(iOS)
        if isShort { return 24 }
        if isLong { return 17 }
        return 17
        #else
        if isShort { return 30 }
        if isLong { return 18 }
        return 17
        #endif
    }

    @ViewBuilder
    private var contentText: some View {
        if let body = content.body {
            Text(AttributedString(QuietRichTextCodec.attributedText(
                from: content.plainText,
                body: body,
                fontChoice: fontChoice,
                presentationBaseSize: readingBaseFontSize
            )))
            .foregroundStyle(Color.quietInk)
        } else {
            Text(content.plainText)
                .foregroundStyle(Color.quietInk)
        }
    }
}
