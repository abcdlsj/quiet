import Foundation
import SwiftUI

enum QuietThemeMode: String, CaseIterable, Identifiable {
    case system
    case light
    case dark

    var id: String { rawValue }

    var label: String {
        switch self {
        case .system: return "System"
        case .light: return "Light"
        case .dark: return "Dark"
        }
    }

    var colorScheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }
}

enum QuietContentFont: String, CaseIterable, Identifiable {
    case `default` = "default"
    case system = "system"
    case serif = "serif"
    case kai = "kai"
    case mono = "mono"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .default: return "Quiet Default"
        case .system: return "System (SF / PingFang)"
        case .serif: return "Serif (New York / Songti)"
        case .kai: return "Kaiti (Brush)"
        case .mono: return "Monospace"
        }
    }

    var hint: String {
        switch self {
        case .default: return "Avenir Next for Latin & numbers, PingFang for Chinese."
        case .system: return "San Francisco with platform CJK fallback."
        case .serif: return "Book serif rhythm for long-form reading."
        case .kai: return "Warm Kaiti brush feel for literary drafts."
        case .mono: return "SF Mono with PingFang for technical notes."
        }
    }

    func swiftUIFont(size: CGFloat, weight: Font.Weight = .regular) -> Font {
        switch self {
        case .default:
            return .custom("AvenirNext-Regular", size: size)
        case .system:
            return .system(size: size, weight: weight, design: .default)
        case .serif:
            return .system(size: size, weight: weight, design: .serif)
        case .kai:
            return .custom("Kaiti SC", size: size)
        case .mono:
            return .system(size: size, weight: weight, design: .monospaced)
        }
    }
}

enum StreamLayoutMode: String, CaseIterable {
    case list
    case grid
}

@MainActor
@Observable
final class QuietSettings {
    private let defaults = UserDefaults.standard

    var theme: QuietThemeMode {
        didSet { defaults.set(theme.rawValue, forKey: "quiet.ios.theme") }
    }

    var feedName: String {
        didSet { defaults.set(feedName, forKey: "quiet.ios.feedName") }
    }

    var streamLayout: StreamLayoutMode {
        didSet { defaults.set(streamLayout.rawValue, forKey: "quiet.ios.streamLayout") }
    }

    var streamHeatmapOpen: Bool {
        didSet { defaults.set(streamHeatmapOpen, forKey: "quiet.ios.streamHeatmapOpen") }
    }

    var contentFont: QuietContentFont {
        didSet { defaults.set(contentFont.rawValue, forKey: "quiet.ios.contentFont") }
    }

    var contentSize: Double {
        didSet { defaults.set(contentSize, forKey: "quiet.ios.contentSize") }
    }

    var contentLeading: Double {
        didSet { defaults.set(contentLeading, forKey: "quiet.ios.contentLeading") }
    }

    var hideMarkdownTitle: Bool {
        didSet { defaults.set(hideMarkdownTitle, forKey: "quiet.ios.hideMarkdownTitle") }
    }

    var workspaceBookmark: Data? {
        didSet { defaults.set(workspaceBookmark, forKey: "quiet.ios.workspaceBookmark") }
    }

    var effectiveFeedName: String {
        let trimmed = feedName.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "Thread" : trimmed
    }

    init() {
        let rawTheme = UserDefaults.standard.string(forKey: "quiet.ios.theme") ?? "system"
        self.theme = QuietThemeMode(rawValue: rawTheme) ?? .system

        self.feedName = UserDefaults.standard.string(forKey: "quiet.ios.feedName") ?? "Thread"

        let rawLayout = UserDefaults.standard.string(forKey: "quiet.ios.streamLayout") ?? "list"
        self.streamLayout = StreamLayoutMode(rawValue: rawLayout) ?? .list

        self.streamHeatmapOpen = UserDefaults.standard.bool(forKey: "quiet.ios.streamHeatmapOpen")

        let rawFont = UserDefaults.standard.string(forKey: "quiet.ios.contentFont") ?? "default"
        self.contentFont = QuietContentFont(rawValue: rawFont) ?? .default

        let storedSize = UserDefaults.standard.double(forKey: "quiet.ios.contentSize")
        self.contentSize = storedSize > 0 ? storedSize : 16.0

        let storedLeading = UserDefaults.standard.double(forKey: "quiet.ios.contentLeading")
        self.contentLeading = storedLeading > 0 ? storedLeading : 1.72

        if UserDefaults.standard.object(forKey: "quiet.ios.hideMarkdownTitle") == nil {
            self.hideMarkdownTitle = true
        } else {
            self.hideMarkdownTitle = UserDefaults.standard.bool(forKey: "quiet.ios.hideMarkdownTitle")
        }

        self.workspaceBookmark = UserDefaults.standard.data(forKey: "quiet.ios.workspaceBookmark")
    }

    func resetTypography() {
        contentFont = .default
        contentSize = 16.0
        contentLeading = 1.72
    }
}
