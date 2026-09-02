import SwiftUI
import QuietShared

struct QuietContentDetailView: View {
    @Environment(\.dismiss) private var dismiss
    let content: QuietContent
    let fontChoice: QuietFontChoice
    let onBackToAll: () -> Void
    let onEdit: () -> Void

    @State private var isEditing = false

    init(content: QuietContent, fontChoice: QuietFontChoice = .system, onBackToAll: @escaping () -> Void, onEdit: @escaping () -> Void) {
        self.content = content
        self.fontChoice = fontChoice
        self.onBackToAll = onBackToAll
        self.onEdit = onEdit
    }

    var body: some View {
        VStack(spacing: 0) {
#if os(iOS)
            HStack(spacing: 8) {
                Button(action: onBackToAll) {
                    Image(systemName: "arrow.left")
                        .font(.system(size: 16, weight: .medium))
                        .frame(width: QuietLayout.detailActionHeight, height: QuietLayout.detailActionHeight)
                }
                .buttonStyle(QuietToolbarButtonStyle())
                .accessibilityLabel("回到全部内容")
                .help("回到全部内容")

                Text("内容详情")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color.quietInk)
                    .lineLimit(1)

                Spacer(minLength: 8)

                Button(action: {
                    withAnimation(.spring(response: 0.25)) {
                        isEditing.toggle()
                    }
                    onEdit()
                }) {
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
            .padding(.vertical, 4)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(Color.quietPaper)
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

                Button(action: {
                    withAnimation(.spring(response: 0.25)) {
                        isEditing.toggle()
                    }
                    onEdit()
                }) {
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

            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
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

                    if !content.tags.isEmpty {
                        QuietDetailMetadataRow(systemImage: "number", title: "标签") {
                            Text(content.tags.map { $0.name }.joined(separator: "  "))
                        }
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
                            Text(content.attachments.map(\.filename).joined(separator: "、"))
                        }
                    }
                }
                .frame(maxWidth: QuietLayout.detailColumn, alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .center)
                .padding(.horizontal, QuietLayout.sheetHorizontalPadding)
                .padding(.top, QuietLayout.sheetContentTopPadding)
                .padding(.bottom, QuietLayout.sheetContentBottomPadding)
            }
            .background(Color.quietPaper)
        }
        .background(Color.quietPaper.ignoresSafeArea())
        #if os(iOS)
        .presentationDragIndicator(.visible)
        #endif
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
