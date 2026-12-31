import Foundation
import SwiftUI
import UIKit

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

    func swiftUIFont(size: CGFloat, weight: Font.Weight = .regular, italic: Bool = false) -> Font {
        switch self {
        case .default:
            let name: String
            switch weight {
            case .bold, .heavy, .black:
                name = italic ? "AvenirNext-BoldItalic" : "AvenirNext-Bold"
            case .semibold:
                name = italic ? "AvenirNext-DemiBoldItalic" : "AvenirNext-DemiBold"
            case .medium:
                name = italic ? "AvenirNext-MediumItalic" : "AvenirNext-Medium"
            default:
                name = italic ? "AvenirNext-Italic" : "AvenirNext-Regular"
            }
            return .custom(name, size: size)
        case .system:
            let base = Font.system(size: size, weight: weight)
            return italic ? base.italic() : base
        case .space:
            let scaled = size * Self.spaceScale
            let base: Font
            switch weight {
            case .bold, .heavy, .black:
                base = .custom("SpaceGrotesk-Bold", size: scaled)
            case .medium, .semibold:
                base = .custom("SpaceGrotesk-Medium", size: scaled)
            default:
                base = .custom("SpaceGrotesk-Regular", size: scaled)
            }
            return italic ? base.italic() : base
        case .serif:
            let base = Font.system(size: size, weight: weight, design: .serif)
            return italic ? base.italic() : base
        }
    }

    func uiFont(size: CGFloat, weight: UIFont.Weight = .regular, italic: Bool = false) -> UIFont {
        switch self {
        case .default:
            let name: String
            if weight >= .bold {
                name = italic ? "AvenirNext-BoldItalic" : "AvenirNext-Bold"
            } else if weight >= .semibold {
                name = italic ? "AvenirNext-DemiBoldItalic" : "AvenirNext-DemiBold"
            } else if weight >= .medium {
                name = italic ? "AvenirNext-MediumItalic" : "AvenirNext-Medium"
            } else {
                name = italic ? "AvenirNext-Italic" : "AvenirNext-Regular"
            }
            if let font = UIFont(name: name, size: size) {
                return font
            }
            return Self.systemUIFont(size: size, weight: weight, italic: italic, design: .default)
        case .system:
            return Self.systemUIFont(size: size, weight: weight, italic: italic, design: .default)
        case .space:
            let scaled = size * Self.spaceScale
            let name: String
            if weight >= .bold {
                name = "SpaceGrotesk-Bold"
            } else if weight >= .medium {
                name = "SpaceGrotesk-Medium"
            } else {
                name = "SpaceGrotesk-Regular"
            }
            let base = UIFont(name: name, size: scaled) ?? UIFont.systemFont(ofSize: scaled, weight: weight)
            if italic, let desc = base.fontDescriptor.withSymbolicTraits(base.fontDescriptor.symbolicTraits.union(.traitItalic)) {
                return UIFont(descriptor: desc, size: scaled)
            }
            return base
        case .serif:
            return Self.systemUIFont(size: size, weight: weight, italic: italic, design: .serif)
        }
    }

    /// CJK fallback face used inside inline code spans so Chinese/Japanese/Korean glyphs
    /// stay at 1.0x body size while Latin/ASCII glyphs use compact monospace (0.88x).
    func cjkInlineCodeUIFont(size: CGFloat, weight: UIFont.Weight = .regular) -> UIFont {
        if self == .serif {
            return uiFont(size: size, weight: weight, italic: false)
        }
        let name = weight >= .semibold ? "PingFangSC-Semibold" : (weight >= .medium ? "PingFangSC-Medium" : "PingFangSC-Regular")
        return UIFont(name: name, size: size) ?? UIFont.systemFont(ofSize: size, weight: weight)
    }

    /// Exact SwiftUI `.lineSpacing(_:)` matching WebKit CSS `line-height: size * leading`.
    func lineSpacing(forSize size: CGFloat, leading: Double) -> CGFloat {
        let targetLineBox = size * CGFloat(leading)
        let latinHeight = uiFont(size: size, weight: .regular, italic: false).lineHeight
        let cjkHeight = (UIFont(name: "PingFangSC-Regular", size: size) ?? UIFont.systemFont(ofSize: size)).lineHeight
        let naturalHeight = max(latinHeight, cjkHeight)
        return max(0, targetLineBox - naturalHeight)
    }

    private static func systemUIFont(
        size: CGFloat,
        weight: UIFont.Weight,
        italic: Bool,
        design: UIFontDescriptor.SystemDesign
    ) -> UIFont {
        let base = UIFont.systemFont(ofSize: size, weight: weight)
        var descriptor = base.fontDescriptor.withDesign(design) ?? base.fontDescriptor
        if italic, let italicDesc = descriptor.withSymbolicTraits(descriptor.symbolicTraits.union(.traitItalic)) {
            descriptor = italicDesc
        }
        return UIFont(descriptor: descriptor, size: size)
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
