import SwiftUI

/// Right-edge tactile year-month fast scrubber (`docs/DESIGN.md` §7.4).
/// Displays discreet hairlines along the trailing edge; pressing and dragging
/// fires crisp selection haptics across month boundaries and shows a warm pill.
struct MonthScrubberView: View {
    let buckets: [MonthBucket]
    let activeMonth: String?
    let onSelectMonth: (MonthBucket) -> Void

    @State private var isDragging = false
    @State private var draggedIndex: Int?
    @State private var dragY: CGFloat = 0

    var body: some View {
        if buckets.count < 2 {
            EmptyView()
        } else {
            GeometryReader { geo in
                let height = geo.size.height
                let visibleCount = min(buckets.count, 18)

                VStack(spacing: 0) {
                    ForEach(0..<visibleCount, id: \.self) { idx in
                        let bucketIdx = mappedIndex(slot: idx, totalSlots: visibleCount)
                        let bucket = buckets[bucketIdx]
                        let isCurrent = isDragging
                            ? draggedIndex == bucketIdx
                            : bucket.month == activeMonth

                        Capsule()
                            .fill(isCurrent ? QuietPalette.inkPrimary : QuietPalette.inkMuted.opacity(0.4))
                            .frame(width: isCurrent ? 9 : 4.5, height: isCurrent ? 1.8 : 1.2)
                            .frame(maxHeight: .infinity)
                    }
                }
                .frame(width: 24, height: height, alignment: .trailing)
                .padding(.trailing, 3)
                .frame(width: geo.size.width, height: height, alignment: .trailing)
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 0)
                        .onChanged { value in
                            let clampedY = min(max(0, value.location.y), max(1, height))
                            dragY = clampedY
                            let ratio = clampedY / max(1, height)
                            let nextIdx = min(
                                buckets.count - 1,
                                max(0, Int(round(ratio * Double(buckets.count - 1))))
                            )
                            if draggedIndex != nextIdx {
                                draggedIndex = nextIdx
                                QuietHaptics.selectionChanged()
                            }
                            if !isDragging {
                                withAnimation(.easeOut(duration: 0.14)) {
                                    isDragging = true
                                }
                            }
                        }
                        .onEnded { _ in
                            if let idx = draggedIndex, buckets.indices.contains(idx) {
                                onSelectMonth(buckets[idx])
                            }
                            withAnimation(.easeOut(duration: 0.18)) {
                                isDragging = false
                            }
                            draggedIndex = nil
                        }
                )
                .overlay(alignment: .trailing) {
                    if isDragging, let idx = draggedIndex, buckets.indices.contains(idx) {
                        let bucket = buckets[idx]
                        HStack(spacing: 6) {
                            Text(QuietFormatting.monthLabel(bucket.month))
                                .font(.system(size: 13, weight: .semibold))
                                .monospacedDigit()
                                .lineLimit(1)
                                .foregroundStyle(QuietPalette.inkPrimary)
                            Text("\(bucket.count)")
                                .font(.system(size: 11.5, weight: .medium))
                                .monospacedDigit()
                                .lineLimit(1)
                                .foregroundStyle(QuietPalette.inkSecondary)
                        }
                        .fixedSize()
                        .padding(.horizontal, 11)
                        .padding(.vertical, 6)
                        .background(
                            Capsule(style: .continuous)
                                .fill(.ultraThinMaterial)
                                .overlay(
                                    Capsule(style: .continuous)
                                        .stroke(QuietPalette.hairline, lineWidth: 0.75)
                                )
                                .shadow(color: .black.opacity(0.10), radius: 10, y: 4)
                        )
                        .fixedSize()
                        .offset(x: -36, y: dragY - height / 2)
                        .allowsHitTesting(false)
                    }
                }
            }
            .frame(width: 34)
            .padding(.vertical, 120)
        }
    }

    private func mappedIndex(slot: Int, totalSlots: Int) -> Int {
        guard totalSlots > 1, buckets.count > 1 else { return 0 }
        let ratio = Double(slot) / Double(totalSlots - 1)
        return min(buckets.count - 1, Int(round(ratio * Double(buckets.count - 1))))
    }
}
