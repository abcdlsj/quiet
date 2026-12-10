import SwiftUI

private struct HeatmapCellData: Identifiable {
    let id: String
    let date: String
    let created: Int
    let edited: Int
    let level: Int
    let future: Bool
}

private struct HeatmapMonthMark: Identifiable {
    var id: Int { column }
    let column: Int
    let label: String
}

/// GitHub-style single-hue green activity heatmap adapted for iPhone touch:
/// horizontally scrollable (anchored to today on the right), tap any day cell
/// to inspect exact counts with tactile feedback (`docs/DECISIONS.md` §9).
struct ActivityHeatmapView: View {
    let heatmap: ActivityHeatmap
    var noun: String = "notes"

    @State private var selectedCell: HeatmapCellData?

    private let cellSize: CGFloat = 10
    private let cellGap: CGFloat = 3
    private let weeks = 53

    private static let monthLabels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    private static let weekdayFull = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

    private var gridData: (columns: [[HeatmapCellData]], months: [HeatmapMonthMark]) {
        let byDate = Dictionary(uniqueKeysWithValues: heatmap.days.map { ($0.date, $0) })
        let scale = levelScale(heatmap.days.map { $0.created + $0.edited })

        guard let endDate = parseDate(heatmap.endDate) else {
            return ([], [])
        }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        let endWeekday = cal.component(.weekday, from: endDate) - 1 // 0 = Sun
        let totalOffsetDays = -(endWeekday + (weeks - 1) * 7)
        guard let startDate = cal.date(byAdding: .day, value: totalOffsetDays, to: endDate) else {
            return ([], [])
        }

        var columns: [[HeatmapCellData]] = []
        var months: [HeatmapMonthMark] = []
        var prevMonth = -1

        for week in 0..<weeks {
            var col: [HeatmapCellData] = []
            for dayOfWeek in 0..<7 {
                let offset = week * 7 + dayOfWeek
                let dt = cal.date(byAdding: .day, value: offset, to: startDate) ?? endDate
                let key = formatDate(dt)
                let bucket = byDate[key]
                let created = bucket?.created ?? 0
                let edited = bucket?.edited ?? 0
                let lvl = heatLevel(count: created + edited, max: scale)
                col.append(HeatmapCellData(
                    id: key,
                    date: key,
                    created: created,
                    edited: edited,
                    level: lvl,
                    future: dt > endDate
                ))

                if dayOfWeek == 0 {
                    let m = cal.component(.month, from: dt) - 1
                    if m != prevMonth {
                        if let last = months.last {
                            if week - last.column >= 3 {
                                months.append(HeatmapMonthMark(column: week, label: Self.monthLabels[m]))
                            } else if last.column == 0 {
                                months[months.count - 1] = HeatmapMonthMark(column: week, label: Self.monthLabels[m])
                            }
                        } else {
                            months.append(HeatmapMonthMark(column: week, label: Self.monthLabels[m]))
                        }
                        prevMonth = m
                    }
                }
            }
            columns.append(col)
        }
        return (columns, months)
    }

    var body: some View {
        let built = gridData
        let monthByColumn = Dictionary(uniqueKeysWithValues: built.months.map { ($0.column, $0.label) })

        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 6) {
                VStack(alignment: .trailing, spacing: cellGap) {
                    Color.clear.frame(width: 24, height: 14)
                    ForEach(0..<7, id: \.self) { row in
                        let label = row == 1 ? "Mon" : (row == 3 ? "Wed" : (row == 5 ? "Fri" : ""))
                        Text(label)
                            .font(.system(size: 9.5, weight: .regular))
                            .foregroundStyle(QuietPalette.inkMuted)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                            .frame(width: 24, height: cellSize, alignment: .trailing)
                    }
                }

                ScrollViewReader { proxy in
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(alignment: .top, spacing: cellGap) {
                            ForEach(Array(built.columns.enumerated()), id: \.offset) { colIndex, column in
                                VStack(alignment: .leading, spacing: cellGap) {
                                    Text(monthByColumn[colIndex] ?? "")
                                        .font(.system(size: 10, weight: .regular))
                                        .foregroundStyle(QuietPalette.inkMuted)
                                        .frame(height: 14, alignment: .leading)
                                        .fixedSize(horizontal: true, vertical: false)

                                    ForEach(column) { cell in
                                        if cell.future {
                                            Color.clear
                                                .frame(width: cellSize, height: cellSize)
                                        } else {
                                            let isSelected = selectedCell?.id == cell.id
                                            RoundedRectangle(cornerRadius: 2.2, style: .continuous)
                                                .fill(QuietPalette.heatColor(level: cell.level))
                                                .overlay(
                                                    RoundedRectangle(cornerRadius: 2.2, style: .continuous)
                                                        .stroke(QuietPalette.inkPrimary, lineWidth: isSelected ? 1.2 : 0)
                                                )
                                                .frame(width: cellSize, height: cellSize)
                                                .onTapGesture {
                                                    QuietHaptics.selectionChanged()
                                                    if selectedCell?.id == cell.id {
                                                        selectedCell = nil
                                                    } else {
                                                        selectedCell = cell
                                                    }
                                                }
                                        }
                                    }
                                }
                                .frame(width: cellSize, alignment: .leading)
                                .id(colIndex)
                            }
                        }
                        .padding(.trailing, 14)
                    }
                    .frame(maxWidth: .infinity)
                    .clipped()
                    .onAppear {
                        if !built.columns.isEmpty {
                            proxy.scrollTo(built.columns.count - 1, anchor: .trailing)
                        }
                    }
                }
            }

            HStack(spacing: 8) {
                if let cell = selectedCell {
                    Text(describe(cell))
                        .font(.system(size: 11.5, weight: .medium))
                        .monospacedDigit()
                        .foregroundStyle(QuietPalette.inkPrimary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                } else {
                    Text(
                        heatmap.documentCount == 0
                            ? "No \(noun) yet"
                            : "\(QuietFormatting.count(heatmap.totalCreated)) created · \(QuietFormatting.count(heatmap.totalEdited)) edited"
                    )
                    .font(.system(size: 11.5))
                    .monospacedDigit()
                    .foregroundStyle(QuietPalette.inkSecondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
                }

                Spacer(minLength: 6)

                HStack(spacing: 3) {
                    Text("Less")
                        .font(.system(size: 10))
                        .foregroundStyle(QuietPalette.inkMuted)
                        .lineLimit(1)
                    ForEach(0..<5, id: \.self) { level in
                        RoundedRectangle(cornerRadius: 2, style: .continuous)
                            .fill(QuietPalette.heatColor(level: level))
                            .frame(width: 8, height: 8)
                    }
                    Text("More")
                        .font(.system(size: 10))
                        .foregroundStyle(QuietPalette.inkMuted)
                        .lineLimit(1)
                }
                .fixedSize(horizontal: true, vertical: false)
                .layoutPriority(1)
            }
        }
        .padding(.vertical, 10)
        .padding(.horizontal, 12)
        .background(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(QuietPalette.bgSurface)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(QuietPalette.hairline, lineWidth: 0.5)
        )
    }

    private func levelScale(_ totals: [Int]) -> Int {
        let active = totals.filter { $0 > 0 }.sorted()
        guard !active.isEmpty else { return 0 }
        let idx = min(active.count - 1, Int(Double(active.count) * 0.95))
        return active[idx]
    }

    private func heatLevel(count: Int, max: Int) -> Int {
        guard count > 0, max > 0 else { return 0 }
        return min(4, Swift.max(1, Int(ceil((Double(count) / Double(max)) * 4.0))))
    }

    private func parseDate(_ str: String) -> Date? {
        let parts = str.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        return cal.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    private func formatDate(_ date: Date) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        let c = cal.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 2026, c.month ?? 1, c.day ?? 1)
    }

    private func describe(_ cell: HeatmapCellData) -> String {
        var parts: [String] = []
        if cell.created > 0 { parts.append("\(cell.created) created") }
        if cell.edited > 0 { parts.append("\(cell.edited) edited") }
        let countText = parts.isEmpty ? "No activity" : parts.joined(separator: " · ")

        if let dt = parseDate(cell.date) {
            var cal = Calendar(identifier: .gregorian)
            cal.timeZone = TimeZone(secondsFromGMT: 0)!
            let wd = Self.weekdayFull[cal.component(.weekday, from: dt) - 1]
            let mo = Self.monthLabels[cal.component(.month, from: dt) - 1]
            let day = cal.component(.day, from: dt)
            return "\(countText) · \(wd), \(mo) \(day)"
        }
        return "\(countText) · \(cell.date)"
    }
}
