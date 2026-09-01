import SwiftUI
import QuietShared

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
            HStack(alignment: .center, spacing: 10) {
                Button(action: onBackToAll) {
                    Label("全部", systemImage: "arrow.left")
                }
                .buttonStyle(QuietToolbarButtonStyle())
                .accessibilityLabel("回到全部内容")
                .help("回到全部内容")

                Label("内容详情", systemImage: "doc.text")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Color.quietMuted)
                Spacer(minLength: 12)
                Button(action: onEdit) {
                    Label("编辑", systemImage: "pencil")
                }
                .buttonStyle(QuietActionButtonStyle(role: .secondary))
                .accessibilityLabel("编辑内容")
                Button(action: { dismiss() }) {
                    Image(systemName: "xmark")
                        .frame(width: QuietLayout.detailActionHeight, height: QuietLayout.detailActionHeight)
                }
                .buttonStyle(QuietToolbarButtonStyle())
                .accessibilityLabel("关闭详情")
            }
            .frame(maxWidth: QuietLayout.detailColumn)
            .padding(.horizontal, QuietLayout.contentPadding)
            .frame(maxWidth: .infinity)
            .frame(height: 60)
            .background(Color.quietPaper)
            .overlay(alignment: .bottom) {
                Rectangle()
                    .fill(Color.quietLine)
                    .frame(height: 1)
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if let body = content.body {
                        QuietDocumentView(document: body, fontChoice: fontChoice)
                            .padding(.bottom, 34)
                    } else {
                        Text(content.plainText)
                            .font(fontChoice.font(size: QuietLayout.detailBodyFontSize))
                            .foregroundStyle(Color.quietInk)
                            .lineSpacing(QuietLayout.detailBodyLineSpacing)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.bottom, 34)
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
                .padding(.horizontal, QuietLayout.contentPadding)
                .padding(.top, 48)
                .padding(.bottom, 80)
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

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: systemImage)
                .font(.system(size: 11, weight: .medium))
                .frame(width: 16)
                .foregroundStyle(Color.quietMuted)
            Text(title)
                .frame(width: 42, alignment: .leading)
                .foregroundStyle(Color.quietMuted)
            content()
                .foregroundStyle(Color.quietInk)
        }
        .font(.system(size: 12))
        .padding(.vertical, 9)
    }
}
