import SwiftUI

/// Borderless warm-paper thread row matching `stream-light.jpg` / `stream-dark.jpg`.
/// Zero disk I/O during scrolling — consumes pre-indexed SQLite excerpt & metadata.
struct ThreadRowView: View {
    @Environment(QuietStore.self) private var store

    let record: DocumentRecord
    let onTapTag: (String) -> Void
    let onOpen: () -> Void
    let onPromote: () -> Void
    let onDelete: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            // Top metadata line: tabular timestamp + pastel tags + tabular char count
            HStack(alignment: .center, spacing: 6) {
                Text(QuietFormatting.timestamp(record.createdMs))
                    .font(.system(size: 12, weight: .regular))
                    .monospacedDigit()
                    .foregroundStyle(QuietPalette.inkSecondary)
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
                    .layoutPriority(1)

                if !record.tags.isEmpty {
                    HStack(spacing: 4) {
                        ForEach(record.tags.prefix(3), id: \.self) { tag in
                            Button {
                                QuietHaptics.lightImpact()
                                onTapTag(tag)
                            } label: {
                                QuietBadge(text: tag)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                Spacer(minLength: 4)

                Text("\(QuietFormatting.count(record.charCount)) chars")
                    .font(.system(size: 11.5))
                    .monospacedDigit()
                    .foregroundStyle(QuietPalette.inkMuted)
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
                    .layoutPriority(1)
            }

            if !record.title.isEmpty {
                let titleSize = CGFloat(store.settings.contentSize) * 1.125
                Text(record.title)
                    .font(store.settings.contentFont.swiftUIFont(size: titleSize, weight: .semibold))
                    .foregroundStyle(QuietPalette.inkPrimary)
                    .lineSpacing(store.settings.contentFont.lineSpacing(forSize: titleSize, leading: 1.35))
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }

            if !record.effectivePreviewMarkdown.isEmpty {
                QuietMarkdownPreviewView(
                    markdown: record.effectivePreviewMarkdown,
                    style: .list,
                    hideLeadingHeading: store.settings.hideMarkdownTitle && !record.title.isEmpty,
                    isTruncated: record.isTruncated
                )
            }

            if !record.images.isEmpty {
                ThreadImageStrip(imagePaths: Array(record.images.prefix(3)))
                    .padding(.top, 2)
            }

            if record.isTruncated {
                Text("Read more ›")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(QuietPalette.inkMuted)
                    .padding(.top, 1)
            }
        }
        .padding(.vertical, 16)
        .contentShape(Rectangle())
        .onTapGesture {
            onOpen()
        }
        .contextMenu {
            Button {
                onOpen()
            } label: {
                Label("Open & Edit", systemImage: "pencil")
            }

            Button {
                UIPasteboard.general.string = record.excerpt
                store.showToast("Copied")
            } label: {
                Label("Copy Text", systemImage: "doc.on.doc")
            }

            ThreadLinkActions(record: record)

            Button {
                onPromote()
            } label: {
                Label("Promote to Page…", systemImage: "arrow.up.right.square")
            }

            Divider()

            Button(role: .destructive) {
                onDelete()
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
    }
}

struct ThreadImageStrip: View {
    @Environment(QuietStore.self) private var store
    let imagePaths: [String]

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(imagePaths, id: \.self) { rel in
                    AsyncWorkspaceThumbnail(relPath: rel)
                        .frame(width: imagePaths.count == 1 ? 220 : 124, height: 112)
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .stroke(QuietPalette.hairline, lineWidth: 0.5)
                        )
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct AsyncWorkspaceThumbnail: View {
    @Environment(QuietStore.self) private var store
    let relPath: String
    @State private var image: UIImage?
    @State private var isLoading = false

    private var reloadKey: String {
        // Retry automatically when sync is configured or completes if the thumbnail was missing.
        let syncConfigured = (store.syncStatus?.configured ?? false) ? 1 : 0
        let lastSync = image == nil ? (store.syncStatus?.lastSyncMs ?? 0) : 0
        return "\(relPath)|\(syncConfigured)|\(lastSync)"
    }

    private func usesFitMode(for uiImage: UIImage) -> Bool {
        let w = uiImage.size.width
        let h = uiImage.size.height
        guard w > 0, h > 0 else { return false }
        let ratio = w / h
        // Keep ultra-wide strips (e.g. single-line code/banner captures) and tall strips
        // readable inside the bounded thumbnail box instead of over-cropping with scaledToFill.
        return ratio > 2.6 || ratio < 0.38
    }

    var body: some View {
        // Use a fixed-size surface base with the image in `.overlay` + `.clipped()` so the
        // decoded UIImage's intrinsic aspect ratio can never expand parent HStack/Grid layout.
        QuietPalette.bgSurface
            .overlay {
                if let image {
                    if usesFitMode(for: image) {
                        Image(uiImage: image)
                            .resizable()
                            .scaledToFit()
                            .padding(4)
                            .transition(.opacity)
                    } else {
                        Image(uiImage: image)
                            .resizable()
                            .scaledToFill()
                            .transition(.opacity)
                    }
                } else if isLoading {
                    ProgressView()
                        .controlSize(.small)
                        .tint(QuietPalette.inkMuted)
                } else {
                    Image(systemName: "photo")
                        .font(.system(size: 16))
                        .foregroundStyle(QuietPalette.inkMuted)
                }
            }
            .clipped()
            .contentShape(Rectangle())
            .animation(.easeOut(duration: 0.18), value: image != nil)
            .task(id: reloadKey) {
                guard image == nil, let client = store.client else { return }
                isLoading = true
                let loaded = await QuietAssetImageCache.shared.image(for: relPath, client: client)
                isLoading = false
                if let loaded {
                    self.image = loaded
                }
            }
    }
}
