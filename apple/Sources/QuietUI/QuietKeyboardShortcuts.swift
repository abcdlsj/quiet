import SwiftUI

/// Global keyboard shortcut handler for the editor
@MainActor
class QuietKeyboardShortcutManager: ObservableObject {
    static let shared = QuietKeyboardShortcutManager()

    @Published var activeCommand: EditorCommand?
    @Published var shouldShowShortcutHint = false

    private init() {}

    private func showShortcutHint(for command: EditorCommand) {
        activeCommand = command
        withAnimation(.spring(response: 0.2)) {
            shouldShowShortcutHint = true
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
            guard let self else { return }
            withAnimation(.spring(response: 0.2)) {
                self.shouldShowShortcutHint = false
            }
        }
    }

    func registerShortcuts(for toolbarView: some View) -> some View {
        #if os(macOS)
        return toolbarView
            .onReceive(NotificationCenter.default.publisher(for: NSNotification.Name("QuietEditorBold"))) { [weak self] _ in
                self?.showShortcutHint(for: .bold)
            }
            .onReceive(NotificationCenter.default.publisher(for: NSNotification.Name("QuietEditorItalic"))) { [weak self] _ in
                self?.showShortcutHint(for: .italic)
            }
            .onReceive(NotificationCenter.default.publisher(for: NSNotification.Name("QuietEditorUnderline"))) { [weak self] _ in
                self?.showShortcutHint(for: .underline)
            }
            .onReceive(NotificationCenter.default.publisher(for: NSNotification.Name("QuietEditorUndo"))) { [weak self] _ in
                self?.showShortcutHint(for: .undo)
            }
            .onReceive(NotificationCenter.default.publisher(for: NSNotification.Name("QuietEditorRedo"))) { [weak self] _ in
                self?.showShortcutHint(for: .redo)
            }
        #else
        return toolbarView
        #endif
    }
}

#if os(macOS)
extension View {
    /// Add a macOS keyboard shortcut that triggers a command
    func quietCommand(_ command: EditorCommand, key: String = "", modifiers: EventModifiers = .command) -> some View {
        let notificationName = NSNotification.Name("QuietEditor\(command.rawValue.capitalized)")

        return self
            .onKeyPress(phases: .down) { event in
                guard event.characters.lowercased() == key.lowercased(),
                      event.modifiers == modifiers else { return .ignored }

                NotificationCenter.default.post(name: notificationName, object: nil)
                return .handled
            }
    }
}
#endif

/// Visual feedback component for showing shortcut hints
struct QuietShortcutHint: View {
    let show: Bool
    let command: EditorCommand?

    var body: some View {
        if show, let command = command, let shortcutKey = command.shortcutKey {
            Text("⌘\(shortcutKey)")
                .font(.system(size: 14, weight: .semibold, design: .monospaced))
                .foregroundStyle(Color.quietPaper)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(Color.quietPrimary)
                .cornerRadius(8)
                .transition(.scale.combined(with: .opacity))
        }
    }
}
