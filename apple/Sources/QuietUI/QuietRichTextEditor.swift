import SwiftUI
import Foundation

#if os(macOS)
import AppKit

struct QuietRichTextEditor: NSViewRepresentable {
    @Binding var attributedText: NSAttributedString
    @Binding var selectedRange: NSRange
    @Binding var typingAttributes: [NSAttributedString.Key: Any]
    @Binding var isFocused: Bool
    let historyCommand: EditorCommand?
    let historyToken: Int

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

        let textView = NSTextView(frame: .zero)
        textView.delegate = context.coordinator
        textView.isEditable = true
        textView.isSelectable = true
        textView.isRichText = true
        textView.allowsUndo = true
        textView.importsGraphics = false
        textView.drawsBackground = false
        textView.backgroundColor = .clear
        textView.insertionPointColor = NSColor(calibratedRed: 41 / 255, green: 41 / 255, blue: 39 / 255, alpha: 1)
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

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeUIView(context: Context) -> UITextView {
        let textView = UITextView()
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
    }
}
#endif
