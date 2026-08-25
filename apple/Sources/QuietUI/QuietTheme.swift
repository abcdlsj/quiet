import SwiftUI

enum QuietLayout {
    static let readingColumn: CGFloat = 740
    static let writingColumn: CGFloat = 740
    static let detailColumn: CGFloat = 680
    static let topBarHeight: CGFloat = {
        #if os(iOS)
        return 60
        #else
        return 72
        #endif
    }()
    static let topBarPadding: CGFloat = {
        #if os(iOS)
        return 18
        #else
        return 42
        #endif
    }()
    static let contentPadding: CGFloat = {
        #if os(iOS)
        return 18
        #else
        return 24
        #endif
    }()
    static let streamTopPadding: CGFloat = {
        #if os(iOS)
        return 52
        #else
        return 62
        #endif
    }()
    static let rowTopPadding: CGFloat = {
        #if os(iOS)
        return 37
        #else
        return 48
        #endif
    }()
    static let rowBottomPadding: CGFloat = {
        #if os(iOS)
        return 43
        #else
        return 54
        #endif
    }()
    static let composeTrailingPadding: CGFloat = {
        #if os(iOS)
        return 20
        #else
        return 40
        #endif
    }()
    static let composeBottomPadding: CGFloat = {
        #if os(iOS)
        return 22
        #else
        return 36
        #endif
    }()
    static let iconButtonSize: CGFloat = {
        #if os(iOS)
        return 44
        #else
        return 34
        #endif
    }()
    static let toolbarButtonSize: CGFloat = {
        #if os(iOS)
        return 44
        #else
        return 36
        #endif
    }()
    static let detailActionHeight: CGFloat = {
        #if os(iOS)
        return 44
        #else
        return 34
        #endif
    }()
}

extension Color {
    /// The restrained paper/ink palette mirrors the HTML reference UI.
    static let quietPaper = Color(red: 248 / 255, green: 248 / 255, blue: 246 / 255)
    static let quietInk = Color(red: 41 / 255, green: 41 / 255, blue: 39 / 255)
    static let quietMuted = Color(red: 153 / 255, green: 153 / 255, blue: 148 / 255)
    static let quietFaint = Color(red: 216 / 255, green: 216 / 255, blue: 210 / 255)
    static let quietLine = quietInk.opacity(0.09)
    static let quietAccent = Color(red: 103 / 255, green: 104 / 255, blue: 97 / 255)
}
