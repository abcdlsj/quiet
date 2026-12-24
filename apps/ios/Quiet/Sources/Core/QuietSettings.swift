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
    case space = "space"
    case serif = "serif"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .default: return "Quiet Default"
        case .system: return "System"
        case .space: return "Space Grotesk"
        case .serif: return "Serif (New York / Songti)"
        }
    }

    var hint: String {
        switch self {
        case .default: return "Avenir Next for Latin & numbers, PingFang for Chinese."
        case .system: return "San Francisco, the platform face. Nothing new to learn."
        case .space: return "Bundled Space Grotesk; PingFang for Chinese."
        case .serif: return "Book serif rhythm for long-form reading."
        }
    }

    /// Space Grotesk's x-height is smaller than PingFang's, so every bundled face is
    /// rendered slightly larger to keep mixed CJK/Latin lines visually even. This
    /// mirrors the `size-adjust: 108%` the web build declares for the same family.
    private static let spaceScale: CGFloat = 1.08

    func swiftUIFont(size: CGFloat, weight: Font.Weight = .regular) -> Font {
        switch self {
        case .default:
            return .custom("AvenirNext-Regular", size: size)
        case .system:
            return .system(size: size, weight: weight)
        case .space:
            let scaled = size * Self.spaceScale
            switch weight {
            case .bold, .heavy, .black:
                return .custom("SpaceGrotesk-Bold", size: scaled)
            case .medium, .semibold:
                return .custom("SpaceGrotesk-Medium", size: scaled)
            default:
                return .custom("SpaceGrotesk-Regular", size: scaled)
            }
        case .serif:
            return .system(size: size, weight: weight, design: .serif)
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

    var uploadOriginalImages: Bool {
        didSet { defaults.set(uploadOriginalImages, forKey: "quiet.ios.uploadOriginalImages") }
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

        self.uploadOriginalImages = UserDefaults.standard.bool(forKey: "quiet.ios.uploadOriginalImages")

        self.workspaceBookmark = UserDefaults.standard.data(forKey: "quiet.ios.workspaceBookmark")
    }

    var isTypographyDefault: Bool {
        contentFont == .default && contentSize == 16.0 && abs(contentLeading - 1.72) < 0.001
    }

    func resetTypography() {
        contentFont = .default
        contentSize = 16.0
        contentLeading = 1.72
    }
}
