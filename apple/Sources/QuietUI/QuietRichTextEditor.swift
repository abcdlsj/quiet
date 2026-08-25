import SwiftUI
import Foundation

private func quietTableID(from url: URL) -> String? {
    let value = url.absoluteString
    guard value.hasPrefix(QuietRichTextCodec.tableEditURLPrefix) else { return nil }
    let id = String(value.dropFirst(QuietRichTextCodec.tableEditURLPrefix.count))
    return id.isEmpty ? nil : id
}

/// Line-boundary movement shared by the AppKit and UIKit text-view wrappers.
/// The native controls already provide the usual Command-A select-all action;
/// these helpers add Command-E and the Unix/Emacs Control-A/Control-E pair
/// without changing selection semantics.
enum QuietTextEditingNavigation {
    static func lineStart(in text: NSString, location: Int) -> Int {
        lineRange(in: text, location: location).location
    }

    static func lineEnd(in text: NSString, location: Int) -> Int {
        let range = lineRange(in: text, location: location)
        var end = NSMaxRange(range)
        if end > range.location && text.character(at: end - 1) == 10 {
            end -= 1
        }
        return end
    }

    private static func lineRange(in text: NSString, location: Int) -> NSRange {
        let clamped = min(max(location, 0), text.length)
        return text.lineRange(for: NSRange(location: clamped, length: 0))
    }
}

#if os(macOS)
import AppKit

struct QuietRichTextEditor: NSViewRepresentable {
    @Binding var attributedText: NSAttributedString
    @Binding var selectedRange: NSRange
    @Binding var typingAttributes: [NSAttributedString.Key: Any]
    @Binding var isFocused: Bool
    let historyCommand: EditorCommand?
    let historyToken: Int
    let onTable: ((String) -> Void)?

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeNSView(context: Context) -> NSScrollView {
        let scrollView = NSScrollView()
        scrollView.drawsBackground = false
        scrollView.borderType = .noBorder
        scrollView.hasVerticalScroller = true
        scrollView.hasHorizontalScroller = false
        scrollView.autohidesScrollers = true

        let textView = QuietMacTextView(frame: .zero)
        textView.delegate = context.coordinator
        textView.isEditable = true
        textView.isSelectable = true
        textView.isRichText = true
        textView.allowsUndo = true
        textView.importsGraphics = false
        textView.drawsBackground = false
        textView.backgroundColor = .clear
        textView.insertionPointColor = NSColor(calibratedRed: 41 / 255, green: 41 / 255, blue: 39 / 255, alpha: 1)
        textView.linkTextAttributes = [
            .foregroundColor: NSColor(calibratedRed: 41 / 255, green: 41 / 255, blue: 39 / 255, alpha: 1),
            .underlineStyle: 0
        ]
        textView.textContainerInset = NSSize(width: QuietLayout.editorTextInsetLeading, height: QuietLayout.editorTextInsetTop)
        textView.textContainer?.lineFragmentPadding = 0
        textView.textContainer?.widthTracksTextView = true
        textView.isVerticallyResizable = true
        textView.isHorizontallyResizable = false
        textView.autoresizingMask = [.width]
        textView.minSize = NSSize(width: 0, height: 0)
        textView.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        textView.typingAttributes = typingAttributes
        textView.textStorage?.setAttributedString(attributedText)
        textView.setSelectedRange(selectedRange)
        scrollView.documentView = textView
        context.coordinator.textView = textView
        return scrollView
    }

    func updateNSView(_ scrollView: NSScrollView, context: Context) {
        guard let textView = scrollView.documentView as? NSTextView else { return }
        context.coordinator.parent = self
        if !textView.attributedString().isEqual(to: attributedText) {
            textView.textStorage?.setAttributedString(attributedText)
        }
        if textView.selectedRange() != selectedRange {
            textView.setSelectedRange(selectedRange)
        }
        textView.typingAttributes = typingAttributes

        if context.coordinator.lastHistoryToken != historyToken, let historyCommand {
            context.coordinator.lastHistoryToken = historyToken
            switch historyCommand {
            case .undo: textView.undoManager?.undo()
            case .redo: textView.undoManager?.redo()
            default: break
            }
        }

        if isFocused {
            if textView.window?.firstResponder !== textView {
                DispatchQueue.main.async {
                    textView.window?.makeFirstResponder(textView)
                }
            }
        } else if textView.window?.firstResponder === textView {
            textView.window?.makeFirstResponder(nil)
        }
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: QuietRichTextEditor
        weak var textView: NSTextView?
        var lastHistoryToken = 0

        init(_ parent: QuietRichTextEditor) {
            self.parent = parent
        }

        func textDidChange(_ notification: Notification) {
            guard let textView else { return }
            parent.attributedText = textView.attributedString()
            parent.selectedRange = textView.selectedRange()
        }

        func textViewDidChangeSelection(_ notification: Notification) {
            guard let textView else { return }
            parent.selectedRange = textView.selectedRange()
        }

        func textView(_ textView: NSTextView, clickedOnLink link: Any, at charIndex: Int) -> Bool {
            guard let url = link as? URL else { return true }
            if let tableID = quietTableID(from: url) {
                parent.onTable?(tableID)
                return false
            }
            guard url == QuietRichTextCodec.taskToggleURL else { return true }
            parent.attributedText = QuietRichTextCodec.toggledTask(in: textView.attributedString(), at: charIndex)
            parent.selectedRange = textView.selectedRange()
            return false
        }

        func textView(_ textView: NSTextView, shouldChangeTextIn affectedCharRange: NSRange, replacementString: String?) -> Bool {
            guard replacementString == "\n", affectedCharRange.location <= textView.string.utf16.count else { return true }
            let storageLength = textView.textStorage?.length ?? 0
            guard storageLength > 0 else { return true }
            let location = min(affectedCharRange.location, storageLength - 1)
            guard location >= 0,
                  textView.textStorage?.attribute(QuietRichTextCodec.blockTypeAttribute, at: location, effectiveRange: nil) as? String == "task"
            else { return true }

            let replacement = NSMutableAttributedString(string: "\n", attributes: QuietRichTextCodec.defaultTypingAttributes)
            replacement.append(QuietRichTextCodec.taskMarker(checked: false))
            textView.textStorage?.replaceCharacters(in: affectedCharRange, with: replacement)
            let nextLocation = affectedCharRange.location + replacement.length
            textView.setSelectedRange(NSRange(location: nextLocation, length: 0))
            textView.didChangeText()
            parent.attributedText = textView.attributedString()
            parent.selectedRange = textView.selectedRange()
            return false
        }
    }
}

private final class QuietMacTextView: NSTextView {
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if handleQuietShortcut(event) { return true }
        return super.performKeyEquivalent(with: event)
    }

    override func keyDown(with event: NSEvent) {
        if handleQuietShortcut(event) { return }
        super.keyDown(with: event)
    }

    private func handleQuietShortcut(_ event: NSEvent) -> Bool {
        let modifiers = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let key = event.charactersIgnoringModifiers?.lowercased()
        if modifiers == .command {
            if key == "a" {
                selectAll(nil)
                return true
            }
            if key == "e" {
                moveToLineEnd()
                return true
            }
        }
        if modifiers == .control {
            if key == "a" {
                moveToLineStart()
                return true
            }
            if key == "e" {
                moveToLineEnd()
                return true
            }
        }
        return false
    }

    private func moveToLineStart() {
        let location = QuietTextEditingNavigation.lineStart(in: string as NSString, location: selectedRange().location)
        setSelectedRange(NSRange(location: location, length: 0))
        scrollRangeToVisible(selectedRange())
    }

    private func moveToLineEnd() {
        let location = QuietTextEditingNavigation.lineEnd(in: string as NSString, location: selectedRange().location)
        setSelectedRange(NSRange(location: location, length: 0))
        scrollRangeToVisible(selectedRange())
    }
}

#elseif os(iOS)
import UIKit

struct QuietRichTextEditor: UIViewRepresentable {
    @Binding var attributedText: NSAttributedString
    @Binding var selectedRange: NSRange
    @Binding var typingAttributes: [NSAttributedString.Key: Any]
    @Binding var isFocused: Bool
    let historyCommand: EditorCommand?
    let historyToken: Int
    let onTable: ((String) -> Void)?

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeUIView(context: Context) -> UITextView {
        let textView = QuietIOSTextView()
        textView.delegate = context.coordinator
        textView.isEditable = true
        textView.isSelectable = true
        textView.allowsEditingTextAttributes = true
        textView.backgroundColor = .clear
        textView.textContainerInset = UIEdgeInsets(top: QuietLayout.editorTextInsetTop, left: QuietLayout.editorTextInsetLeading, bottom: 8, right: QuietLayout.editorTextInsetLeading)
        textView.textContainer.lineFragmentPadding = 0
        textView.font = UIFont(name: "Georgia", size: QuietRichTextCodec.baseFontSize) ?? UIFont.systemFont(ofSize: QuietRichTextCodec.baseFontSize)
        textView.textColor = UIColor(red: 41 / 255, green: 41 / 255, blue: 39 / 255, alpha: 1)
        textView.tintColor = textView.textColor
        textView.linkTextAttributes = [
            .foregroundColor: textView.textColor ?? .label,
            .underlineStyle: 0
        ]
        textView.typingAttributes = typingAttributes
        textView.attributedText = attributedText
        textView.selectedRange = selectedRange
        textView.keyboardDismissMode = .interactive
        textView.alwaysBounceVertical = true
        context.coordinator.textView = textView
        return textView
    }

    func updateUIView(_ textView: UITextView, context: Context) {
        context.coordinator.parent = self
        if !textView.attributedText.isEqual(to: attributedText) {
            textView.attributedText = attributedText
        }
        if textView.selectedRange != selectedRange {
            textView.selectedRange = selectedRange
        }
        textView.typingAttributes = typingAttributes

        if context.coordinator.lastHistoryToken != historyToken, let historyCommand {
            context.coordinator.lastHistoryToken = historyToken
            switch historyCommand {
            case .undo: textView.undoManager?.undo()
            case .redo: textView.undoManager?.redo()
            default: break
            }
        }

        if isFocused, !textView.isFirstResponder {
            DispatchQueue.main.async {
                textView.becomeFirstResponder()
            }
        } else if !isFocused, textView.isFirstResponder {
            textView.resignFirstResponder()
        }
    }

    private final class QuietIOSTextView: UITextView {
        override var keyCommands: [UIKeyCommand]? {
            var commands = super.keyCommands ?? []
            commands.append(UIKeyCommand(input: "a", modifierFlags: .command, action: #selector(selectAllCommand(_:))))
            commands.append(UIKeyCommand(input: "e", modifierFlags: .command, action: #selector(moveToLineEndCommand(_:))))
            commands.append(UIKeyCommand(input: "a", modifierFlags: .control, action: #selector(moveToLineStartCommand(_:))))
            commands.append(UIKeyCommand(input: "e", modifierFlags: .control, action: #selector(moveToLineEndCommand(_:))))
            return commands
        }

        @objc private func selectAllCommand(_ sender: UIKeyCommand) {
            selectAll(nil)
        }

        @objc private func moveToLineStartCommand(_ sender: UIKeyCommand) {
            selectedRange = NSRange(
                location: QuietTextEditingNavigation.lineStart(in: text as NSString, location: selectedRange.location),
                length: 0
            )
        }

        @objc private func moveToLineEndCommand(_ sender: UIKeyCommand) {
            selectedRange = NSRange(
                location: QuietTextEditingNavigation.lineEnd(in: text as NSString, location: selectedRange.location),
                length: 0
            )
        }
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: QuietRichTextEditor
        weak var textView: UITextView?
        var lastHistoryToken = 0

        init(_ parent: QuietRichTextEditor) {
            self.parent = parent
        }

        func textViewDidChange(_ textView: UITextView) {
            parent.attributedText = textView.attributedText
            parent.selectedRange = textView.selectedRange
        }

        func textViewDidChangeSelection(_ textView: UITextView) {
            parent.selectedRange = textView.selectedRange
        }

        @available(iOS 17.0, *)
        func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
            guard case .link(let url) = textItem.content else { return defaultAction }
            if let tableID = quietTableID(from: url) {
                parent.onTable?(tableID)
                return nil
            }
            guard url == QuietRichTextCodec.taskToggleURL else { return defaultAction }
            parent.attributedText = QuietRichTextCodec.toggledTask(in: textView.attributedText, at: textItem.range.location)
            parent.selectedRange = textView.selectedRange
            return nil
        }

        func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
            guard text == "\n", range.location <= textView.text.utf16.count else { return true }
            guard textView.textStorage.length > 0 else { return true }
            let location = min(range.location, textView.textStorage.length - 1)
            guard location >= 0,
                  textView.textStorage.attribute(QuietRichTextCodec.blockTypeAttribute, at: location, effectiveRange: nil) as? String == "task"
            else { return true }

            let replacement = NSMutableAttributedString(string: "\n", attributes: QuietRichTextCodec.defaultTypingAttributes)
            replacement.append(QuietRichTextCodec.taskMarker(checked: false))
            textView.textStorage.replaceCharacters(in: range, with: replacement)
            let nextLocation = range.location + replacement.length
            textView.selectedRange = NSRange(location: nextLocation, length: 0)
            parent.attributedText = textView.attributedText
            parent.selectedRange = textView.selectedRange
            return false
        }
    }
}
#endif
