import SwiftUI

/// 2-column balanced masonry card grid for iPhone (`card-grid-dark.jpg` adapted for touch).
struct ThreadCardGridView: View {
    @Environment(QuietStore.self) private var store

    let items: [DocumentRecord]
    let onOpen: (DocumentRecord) -> Void
    let onPromote: (DocumentRecord) -> Void
    let onDelete: (DocumentRecord) -> Void
    let onLoadMore: (DocumentRecord) -> Void

    private var columns: ([DocumentRecord], [DocumentRecord]) {
        var left: [DocumentRecord] = []
        var right: [DocumentRecord] = []
        var leftWeight = 0
        var rightWeight = 0

        for item in items {
            let weight = min(220, item.excerpt.count) + (item.title.isEmpty ? 0 : 35) + (item.images.isEmpty ? 0 : 110)
            if leftWeight <= rightWeight {
                left.append(item)
                leftWeight += weight + 40
            } else {
                right.append(item)
                rightWeight += weight + 40
            }
        }
        return (left, right)
    }

    var body: some View {
        let (leftItems, rightItems) = columns

        HStack(alignment: .top, spacing: 10) {
            LazyVStack(spacing: 10) {
                ForEach(leftItems) { record in
                    ThreadGridCard(
                        record: record,
                        onOpen: { onOpen(record) },
                        onPromote: { onPromote(record) },
                        onDelete: { onDelete(record) }
                    )
                    .transition(
                        .asymmetric(
                            insertion: .opacity,
                            removal: .opacity.combined(with: .scale(scale: 0.94))
                        )
                    )
                    .onAppear { onLoadMore(record) }
                }
            }
            .frame(maxWidth: .infinity)

            LazyVStack(spacing: 10) {
                ForEach(rightItems) { record in
                    ThreadGridCard(
                        record: record,
                        onOpen: { onOpen(record) },
                        onPromote: { onPromote(record) },
                        onDelete: { onDelete(record) }
                    )
                    .transition(
                        .asymmetric(
                            insertion: .opacity,
                            removal: .opacity.combined(with: .scale(scale: 0.94))
                        )
                    )
                    .onAppear { onLoadMore(record) }
                }
            }
            .frame(maxWidth: .infinity)
        }
    }
}

private struct ThreadGridCard: View {
    @Environment(QuietStore.self) private var store

    let record: DocumentRecord
    let onOpen: () -> Void
    let onPromote: () -> Void
    let onDelete: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let firstImage = record.images.first {
                AsyncWorkspaceThumbnail(relPath: firstImage)
                    .frame(maxWidth: .infinity)
                    .frame(height: 100)
                    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                            .stroke(QuietPalette.hairline, lineWidth: 0.5)
                    )
            }

            if !record.title.isEmpty {
                let cardTitleSize = max(14, min(16, CGFloat(store.settings.contentSize) * 0.94))
                Text(record.title)
                    .font(store.settings.contentFont.swiftUIFont(size: cardTitleSize, weight: .semibold))
                    .foregroundStyle(QuietPalette.inkPrimary)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }

            if !record.effectivePreviewMarkdown.isEmpty {
                QuietMarkdownPreviewView(
                    markdown: record.effectivePreviewMarkdown,
                    style: .card,
                    hideLeadingHeading: store.settings.hideMarkdownTitle && !record.title.isEmpty,
                    isTruncated: false
                )
            }

            if !record.tags.isEmpty {
                HStack(spacing: 4) {
                    ForEach(record.tags.prefix(2), id: \.self) { tag in
                        QuietBadge(text: tag)
                    }
                }
            }

            HStack {
                Text(QuietFormatting.shortDate(record.createdMs))
                    .font(.system(size: 10.5))
                    .monospacedDigit()
                    .foregroundStyle(QuietPalette.inkMuted)
                    .lineLimit(1)
                Spacer(minLength: 4)
                Text("\(QuietFormatting.count(record.charCount))")
                    .font(.system(size: 10.5))
                    .monospacedDigit()
                    .foregroundStyle(QuietPalette.inkMuted)
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
            }
            .padding(.top, 2)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(QuietPalette.bgSurface)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(QuietPalette.hairline, lineWidth: 0.6)
        )
        .contentShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .onTapGesture(perform: onOpen)
        .contextMenu {
            Button(action: onOpen) {
                Label("Open & Edit", systemImage: "pencil")
            }
            ThreadLinkActions(record: record)
            Button(action: onPromote) {
                Label("Promote to Page…", systemImage: "arrow.up.right.square")
            }
            Divider()
            Button(role: .destructive, action: onDelete) {
                Label("Delete", systemImage: "trash")
            }
        }
    }
}
