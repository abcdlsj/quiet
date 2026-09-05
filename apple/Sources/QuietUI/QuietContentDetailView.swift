import SwiftUI
import QuietShared
import Foundation

struct QuietContentDetailView: View {
    @Environment(\.dismiss) private var dismiss
    let content: QuietContent
    let fontChoice: QuietFontChoice
    let onBackToAll: () -> Void
    let onEdit: () -> Void

    init(content: QuietContent, fontChoice: QuietFontChoice = .system, onBackToAll: @escaping () -> Void, onEdit: @escaping () -> Void) {
        self.content = content
        self.fontChoice = fontChoice
        self.onBackToAll = onBackToAll
        self.onEdit = onEdit
    }

    var body: some View {
        VStack(spacing: 0) {
            detailToolbar

            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    QuietDetailIntro(content: content)

                    if let body = content.body {
                        QuietDocumentView(document: body, fontChoice: fontChoice)
                            .padding(.bottom, QuietLayout.detailBodyBottomPadding)
                    } else {
                        Text(content.plainText)
                            .font(fontChoice.font(size: QuietLayout.detailBodyFontSize))
                            .foregroundStyle(Color.quietInk)
                            .lineSpacing(QuietLayout.detailBodyLineSpacing)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.bottom, QuietLayout.detailBodyBottomPadding)
                    }

                    QuietDetailProperties(content: content)
                }
                .frame(maxWidth: QuietLayout.detailColumn, alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .center)
                .padding(.horizontal, QuietLayout.sheetHorizontalPadding)
                .padding(.top, QuietLayout.sheetContentTopPadding)
                .padding(.bottom, QuietLayout.sheetContentBottomPadding)
            }
            .background(Color.quietPaper)
            .scrollIndicators(.hidden)
        }
        .background(Color.quietPaper.ignoresSafeArea())
    }

    @ViewBuilder
    private var detailToolbar: some View {
#if os(iOS)
        HStack(spacing: 10) {
            Button(action: onBackToAll) {
                Image(systemName: "arrow.left")
                    .font(.system(size: 16, weight: .medium))
                    .frame(width: QuietLayout.detailActionHeight, height: QuietLayout.detailActionHeight)
            }
            .buttonStyle(QuietToolbarButtonStyle())
            .accessibilityLabel("回到全部内容")
            .help("回到全部内容")

            VStack(alignment: .leading, spacing: 2) {
                Text("内容详情")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color.quietInk)
                Text(content.updatedAt.formatted(date: .abbreviated, time: .shortened))
                    .font(.system(size: 11))
                    .foregroundStyle(Color.quietMuted)
                    .lineLimit(1)
            }

            Spacer(minLength: 8)

            Button(action: onEdit) {
                Label("编辑", systemImage: "pencil")
                    .labelStyle(.titleAndIcon)
            }
            .buttonStyle(QuietActionButtonStyle(role: .secondary))
            .accessibilityLabel("编辑内容")
            .help("编辑内容")

            Button(action: { dismiss() }) {
                Image(systemName: "xmark")
                    .font(.system(size: 15, weight: .medium))
                    .frame(width: QuietLayout.detailActionHeight, height: QuietLayout.detailActionHeight)
            }
            .buttonStyle(QuietToolbarButtonStyle())
            .accessibilityLabel("关闭详情")
            .help("关闭详情")
        }
        .padding(.horizontal, QuietLayout.sheetHorizontalPadding)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, minHeight: 64)
        .background(Color.quietPaper.opacity(0.98))
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(Color.quietLine)
                .frame(height: 1)
        }
#else
        HStack(alignment: .center, spacing: 12) {
            Button(action: onBackToAll) {
                Label("全部", systemImage: "arrow.left")
            }
            .buttonStyle(QuietToolbarButtonStyle())
            .accessibilityLabel("回到全部内容")
            .help("回到全部内容")

            Text("•")
                .foregroundStyle(Color.quietMuted)
                .font(.system(size: 14))

            Label("内容详情", systemImage: "doc.text")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Color.quietMuted)

            Spacer(minLength: 8)

            Button(action: onEdit) {
                Label("编辑", systemImage: "pencil")
            }
            .buttonStyle(QuietActionButtonStyle(role: .secondary))
            .accessibilityLabel("编辑内容")
            .help("编辑内容")

            Button(action: { dismiss() }) {
                Image(systemName: "xmark")
                    .frame(width: QuietLayout.detailActionHeight, height: QuietLayout.detailActionHeight)
            }
            .buttonStyle(QuietToolbarButtonStyle())
            .accessibilityLabel("关闭详情")
            .help("关闭详情")
        }
        .frame(maxWidth: QuietLayout.detailColumn)
        .padding(.horizontal, QuietLayout.contentPadding)
        .frame(maxWidth: .infinity)
        .frame(height: 60)
        .background(Color.quietPaper)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(Color.quietLine)
                .frame(height: 1.5)
        }
#endif
    }
}

private struct QuietDetailIntro: View {
    let content: QuietContent

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Circle()
                    .fill(content.isDeleted ? Color.quietMuted : Color.quietPrimary)
                    .frame(width: 8, height: 8)

                Text(content.isDeleted ? "已删除内容" : "已记录")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(content.isDeleted ? Color.quietMuted : Color.quietPrimary)

                Text("·")
                    .foregroundStyle(Color.quietFaint)

                Text(readingTime)
                    .font(.system(size: 12))
                    .foregroundStyle(Color.quietMuted)
            }

            Text(content.updatedAt.formatted(date: .complete, time: .shortened))
                .font(.system(size: 13))
                .foregroundStyle(Color.quietMuted)
        }
        .padding(.bottom, 26)
    }

    private var readingTime: String {
        let characters = content.plainText.trimmingCharacters(in: .whitespacesAndNewlines).count
        let minutes = max(1, (characters + 279) / 280)
        return "\(minutes) 分钟阅读"
    }
}

private struct QuietDetailProperties: View {
    let content: QuietContent

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("属性")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Color.quietMuted)
                .padding(.bottom, 12)

            if !content.tags.isEmpty {
                QuietDetailMetadataRow(systemImage: "number", title: "标签") {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 72), alignment: .leading)], alignment: .leading, spacing: 6) {
                        ForEach(content.tags) { tag in
                            QuietDetailChip(text: tag.name)
                        }
                    }
                }
            }

            if !content.containers.isEmpty {
                QuietDetailMetadataRow(systemImage: "folder", title: "目录") {
                    Text(content.containers.map(\.name).joined(separator: "、"))
                }
            }

            QuietDetailMetadataRow(systemImage: "calendar", title: "创建") {
                Text(content.createdAt.formatted(date: .abbreviated, time: .shortened))
            }

            QuietDetailMetadataRow(systemImage: "clock", title: "更新") {
                Text(content.updatedAt.formatted(date: .abbreviated, time: .shortened))
            }

            QuietDetailMetadataRow(systemImage: "arrow.triangle.2.circlepath", title: "版本") {
                Text("revision \(content.revision)")
                    .font(.system(size: 12, design: .monospaced))
            }

            if !content.attachments.isEmpty {
                QuietDetailMetadataRow(systemImage: "paperclip", title: "附件") {
                    VStack(alignment: .leading, spacing: 7) {
                        ForEach(content.attachments) { attachment in
                            HStack(spacing: 8) {
                                Text(attachment.filename)
                                    .lineLimit(1)
                                Spacer(minLength: 8)
                                Text(ByteCountFormatter.string(fromByteCount: attachment.size, countStyle: .file))
                                    .font(.system(size: 11, design: .monospaced))
                                    .foregroundStyle(Color.quietMuted)
                            }
                        }
                    }
                }
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.quietSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(Color.quietLine, lineWidth: 1)
        }
    }
}

private struct QuietDetailChip: View {
    let text: String

    var body: some View {
        Text("# \(text)")
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(Color.quietPrimary)
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .background(Color.quietPrimarySoft, in: Capsule())
    }
}

private struct QuietDetailMetadataRow<Content: View>: View {
    let systemImage: String
    let title: String
    @ViewBuilder let content: () -> Content

    @State private var isHovering = false

    var body: some View {
#if os(iOS)
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: systemImage)
                .font(.system(size: 12, weight: .medium))
                .frame(width: 20)
                .foregroundStyle(Color.quietMuted)

            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Color.quietMuted)
                content()
                    .font(.system(size: 13))
                    .foregroundStyle(Color.quietInk)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 10)
#else
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Image(systemName: systemImage)
                .font(.system(size: 12, weight: .medium))
                .frame(width: 20)
                .foregroundStyle(isHovering ? Color.quietInk.opacity(0.7) : Color.quietMuted)
                .transition(.scale.combined(with: .opacity))
            Text(title)
                .frame(width: 46, alignment: .leading)
                .foregroundStyle(Color.quietMuted)
            content()
                .foregroundStyle(Color.quietInk)
        }
        .font(.system(size: 12, weight: .regular))
        .padding(.vertical, 10)
        .onHover { hovering in
            withAnimation(.easeInOut(duration: 0.2)) {
                isHovering = hovering
            }
        }
#endif
    }
}
