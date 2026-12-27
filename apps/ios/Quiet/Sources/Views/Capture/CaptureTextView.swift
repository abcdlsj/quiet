import SwiftUI
import UIKit

/// Keep the quick-entry field native. Only note links carry attributes, so ordinary
/// Markdown, pasted URLs and code remain exactly as the author typed them.
final class CaptureTextView: UITextView, UITextViewDelegate, ObservableObject {
    private static let noteHref = NSAttributedString.Key("QuietNoteHref")
    var onChange: ((String) -> Void)?
    private var plainAttributes: [NSAttributedString.Key: Any] = [:]

    func configure(face: QuietContentFont, size: CGFloat) {
        let system = UIFont.systemFont(ofSize: size)
        let bodyFont: UIFont
        switch face {
        case .default: bodyFont = UIFont(name: "AvenirNext-Regular", size: size) ?? system
        case .system: bodyFont = system
        case .space: bodyFont = UIFont(name: "SpaceGrotesk-Regular", size: size * 1.08) ?? system
        case .serif:
            bodyFont = UIFont(descriptor: system.fontDescriptor.withDesign(.serif) ?? system.fontDescriptor, size: size)
        }
        plainAttributes = [.font: bodyFont, .foregroundColor: UIColor(QuietPalette.inkPrimary)]
        typingAttributes = plainAttributes
        isScrollEnabled = false
        backgroundColor = .clear
        delegate = self
        accessibilityLabel = "Entry text"
    }

    var markdown: String {
        var result = ""
        textStorage.enumerateAttribute(Self.noteHref, in: NSRange(location: 0, length: textStorage.length)) { href, range, _ in
            let value = (self.textStorage.string as NSString).substring(with: range)
            if let href = href as? String {
                result += NoteLink.markdown(label: value, href: href)
            } else {
                result += value
            }
        }
        return result
    }

    override func paste(_ sender: Any?) {
        guard let value = UIPasteboard.general.string, let link = NoteLink(clipboard: value),
              !insideCode else { return super.paste(sender) }
        insertNote(link)
    }

    private var insideCode: Bool {
        let prefix = (textStorage.string as NSString).substring(to: selectedRange.location)
        var fence: Character?
        for line in prefix.split(separator: "\n") {
            let start = line.drop(while: { $0.isWhitespace })
            if start.hasPrefix("```") || start.hasPrefix("~~~") {
                if fence == nil { fence = start.first }
                else if fence == start.first { fence = nil }
            }
        }
        return fence != nil || (prefix.components(separatedBy: "\n").last ?? "").filter { $0 == "`" }.count % 2 != 0
    }

    func insertNote(_ link: NoteLink) {
        let range = selectedRange
        if insideCode {
            insertText(link.markdown)
            return
        }
        let selection = (textStorage.string as NSString).substring(with: range)
        if selection.contains(where: \.isNewline) {
            insertText(link.markdown)
            return
        }
        var attrs = plainAttributes
        attrs[Self.noteHref] = link.href
        attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue
        attrs[.underlineColor] = UIColor(QuietPalette.inkMuted)
        let note = NSAttributedString(string: selection.isEmpty ? link.label : selection, attributes: attrs)
        replaceNote(range, with: note)
    }

    private func replaceNote(_ range: NSRange, with replacement: NSAttributedString) {
        let old = textStorage.attributedSubstring(from: range)
        let inserted = NSRange(location: range.location, length: replacement.length)
        undoManager?.registerUndo(withTarget: self) { view in
            view.replaceNote(inserted, with: old)
        }
        textStorage.replaceCharacters(in: range, with: replacement)
        selectedRange = NSRange(location: NSMaxRange(inserted), length: 0)
        typingAttributes = plainAttributes
        textViewDidChange(self)
    }

    func textViewDidChange(_ textView: UITextView) {
        onChange?(textView.text)
        invalidateIntrinsicContentSize()
    }

    func textViewDidChangeSelection(_ textView: UITextView) {
        guard markedTextRange == nil, selectedRange.length == 0 else { return }
        let pos = selectedRange.location
        if pos > 0, pos < textStorage.length,
           let href = textStorage.attribute(Self.noteHref, at: pos - 1, effectiveRange: nil) as? String,
           textStorage.attribute(Self.noteHref, at: pos, effectiveRange: nil) as? String == href {
            typingAttributes = textStorage.attributes(at: pos, effectiveRange: nil)
        } else {
            typingAttributes = plainAttributes
        }
    }
}

struct CaptureEditor: UIViewRepresentable {
    let view: CaptureTextView
    let settings: QuietSettings
    @Binding var text: String

    func makeUIView(context: Context) -> CaptureTextView {
        view.configure(face: settings.contentFont, size: CGFloat(settings.contentSize))
        view.onChange = { [binding = $text] in binding.wrappedValue = $0 }
        return view
    }

    func updateUIView(_ uiView: CaptureTextView, context: Context) {}

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: CaptureTextView, context: Context) -> CGSize? {
        guard let width = proposal.width else { return nil }
        let fit = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        return CGSize(width: width, height: max(136, fit.height))
    }
}
