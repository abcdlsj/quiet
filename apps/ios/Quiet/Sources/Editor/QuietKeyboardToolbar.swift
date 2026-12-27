import UIKit

struct EditorSelectionState: Equatable {
    var headingLevel: Int = 0
    var isBold: Bool = false
    var isItalic: Bool = false
    var isHighlight: Bool = false
    var isBulletList: Bool = false
    var isTaskList: Bool = false
    var isBlockquote: Bool = false
    var isCode: Bool = false
    var canUndo: Bool = false
    var canRedo: Bool = false
    var isFocused: Bool = false
}

/// Native 40pt frosted-glass keyboard accessory toolbar mounted above the iOS
/// software keyboard when editing in the Tiptap WebView (`docs/DESIGN.md` §7.4).
final class QuietKeyboardToolbar: UIInputView {
    var onCommand: ((String) -> Void)?
    var onPickImage: (() -> Void)?

    private let scrollView = UIScrollView()
    private let stackView = UIStackView()
    private var buttons: [String: UIButton] = [:]
    private var headingButton: UIButton?

    init() {
        let frame = CGRect(x: 0, y: 0, width: UIScreen.main.bounds.width, height: 42)
        super.init(frame: frame, inputViewStyle: .keyboard)
        setupViews()
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setupViews() {
        allowsSelfSizing = true
        backgroundColor = .clear

        let blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemChromeMaterial))
        blur.translatesAutoresizingMaskIntoConstraints = false
        addSubview(blur)

        let topHairline = UIView()
        topHairline.translatesAutoresizingMaskIntoConstraints = false
        topHairline.backgroundColor = UIColor { trait in
            trait.userInterfaceStyle == .dark
                ? UIColor(red: 0x2C / 255, green: 0x2C / 255, blue: 0x2C / 255, alpha: 1)
                : UIColor(red: 0xE9 / 255, green: 0xE9 / 255, blue: 0xE7 / 255, alpha: 1)
        }
        addSubview(topHairline)

        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.showsHorizontalScrollIndicator = false
        scrollView.alwaysBounceHorizontal = true
        scrollView.contentInset = UIEdgeInsets(top: 0, left: 8, bottom: 0, right: 8)
        addSubview(scrollView)

        stackView.translatesAutoresizingMaskIntoConstraints = false
        stackView.axis = .horizontal
        stackView.alignment = .center
        stackView.spacing = 4
        scrollView.addSubview(stackView)

        let items: [(id: String, symbol: String?, title: String?, label: String)] = [
            ("heading", nil, "H", "Heading"),
            ("bold", "bold", nil, "Bold"),
            ("italic", "italic", nil, "Italic"),
            ("pickNote", "link", nil, "Insert note link"),
            ("highlight", "highlighter", nil, "Highlight"),
            ("bulletList", "list.bullet", nil, "Bullet list"),
            ("taskList", "checklist", nil, "Checklist"),
            ("blockquote", "text.quote", nil, "Quote"),
            ("code", "chevron.left.forwardslash.chevron.right", nil, "Code"),
            ("outdent", "decrease.indent", nil, "Outdent"),
            ("indent", "increase.indent", nil, "Indent"),
            ("insertPhoto", "photo", nil, "Insert photo"),
            ("undo", "arrow.uturn.backward", nil, "Undo"),
            ("redo", "arrow.uturn.forward", nil, "Redo"),
        ]

        for item in items {
            let btn = makeToolButton(id: item.id, symbol: item.symbol, title: item.title, accessibilityLabel: item.label)
            buttons[item.id] = btn
            if item.id == "heading" {
                headingButton = btn
            }
            stackView.addArrangedSubview(btn)
        }

        let divider = UIView()
        divider.translatesAutoresizingMaskIntoConstraints = false
        divider.backgroundColor = topHairline.backgroundColor
        addSubview(divider)

        let dismissBtn = makeToolButton(
            id: "blur",
            symbol: "keyboard.chevron.compact.down",
            title: nil,
            accessibilityLabel: "Dismiss keyboard"
        )
        dismissBtn.translatesAutoresizingMaskIntoConstraints = false
        addSubview(dismissBtn)

        NSLayoutConstraint.activate([
            heightAnchor.constraint(equalToConstant: 42),

            blur.leadingAnchor.constraint(equalTo: leadingAnchor),
            blur.trailingAnchor.constraint(equalTo: trailingAnchor),
            blur.topAnchor.constraint(equalTo: topAnchor),
            blur.bottomAnchor.constraint(equalTo: bottomAnchor),

            topHairline.leadingAnchor.constraint(equalTo: leadingAnchor),
            topHairline.trailingAnchor.constraint(equalTo: trailingAnchor),
            topHairline.topAnchor.constraint(equalTo: topAnchor),
            topHairline.heightAnchor.constraint(equalToConstant: 0.5),

            dismissBtn.trailingAnchor.constraint(equalTo: safeAreaLayoutGuide.trailingAnchor, constant: -6),
            dismissBtn.centerYAnchor.constraint(equalTo: centerYAnchor),
            dismissBtn.widthAnchor.constraint(equalToConstant: 38),
            dismissBtn.heightAnchor.constraint(equalToConstant: 32),

            divider.trailingAnchor.constraint(equalTo: dismissBtn.leadingAnchor, constant: -4),
            divider.centerYAnchor.constraint(equalTo: centerYAnchor),
            divider.widthAnchor.constraint(equalToConstant: 0.5),
            divider.heightAnchor.constraint(equalToConstant: 20),

            scrollView.leadingAnchor.constraint(equalTo: safeAreaLayoutGuide.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: divider.leadingAnchor, constant: -2),
            scrollView.topAnchor.constraint(equalTo: topAnchor),
            scrollView.bottomAnchor.constraint(equalTo: bottomAnchor),

            stackView.leadingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.leadingAnchor),
            stackView.trailingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.trailingAnchor),
            stackView.topAnchor.constraint(equalTo: scrollView.frameLayoutGuide.topAnchor),
            stackView.bottomAnchor.constraint(equalTo: scrollView.frameLayoutGuide.bottomAnchor),
        ])
    }

    private func makeToolButton(
        id: String,
        symbol: String?,
        title: String?,
        accessibilityLabel: String
    ) -> UIButton {
        let button = UIButton(type: .system)
        button.accessibilityLabel = accessibilityLabel
        button.layer.cornerRadius = 8
        button.layer.cornerCurve = .continuous
        button.clipsToBounds = true
        button.tintColor = inkColor
        button.setTitleColor(inkColor, for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: 13.5, weight: .semibold)

        if let symbol {
            let cfg = UIImage.SymbolConfiguration(pointSize: 14.5, weight: .medium)
            button.setImage(UIImage(systemName: symbol, withConfiguration: cfg), for: .normal)
        } else if let title {
            button.setTitle(title, for: .normal)
        }

        button.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            button.widthAnchor.constraint(greaterThanOrEqualToConstant: 34),
            button.heightAnchor.constraint(equalToConstant: 34),
        ])
        button.contentEdgeInsets = UIEdgeInsets(top: 0, left: 7, bottom: 0, right: 7)

        button.addAction(
            UIAction { [weak self] _ in
                QuietHaptics.lightImpact()
                if id == "insertPhoto" {
                    self?.onPickImage?()
                } else {
                    self?.onCommand?(id)
                }
            },
            for: .touchUpInside
        )
        return button
    }

    private var inkColor: UIColor {
        UIColor { trait in
            trait.userInterfaceStyle == .dark
                ? UIColor(red: 0xD4 / 255, green: 0xD4 / 255, blue: 0xD4 / 255, alpha: 1)
                : UIColor(red: 0x37 / 255, green: 0x35 / 255, blue: 0x2F / 255, alpha: 1)
        }
    }

    private var activeBgColor: UIColor {
        UIColor { trait in
            trait.userInterfaceStyle == .dark
                ? UIColor(red: 0x35 / 255, green: 0x35 / 255, blue: 0x35 / 255, alpha: 1)
                : UIColor(red: 0xE8 / 255, green: 0xE7 / 255, blue: 0xE4 / 255, alpha: 1)
        }
    }

    func update(state: EditorSelectionState) {
        if let headingButton {
            let label = state.headingLevel > 0 ? "H\(state.headingLevel)" : "H"
            headingButton.setTitle(label, for: .normal)
            headingButton.backgroundColor = state.headingLevel > 0 ? activeBgColor : .clear
        }
        setActive("bold", state.isBold)
        setActive("italic", state.isItalic)
        setActive("highlight", state.isHighlight)
        setActive("bulletList", state.isBulletList)
        setActive("taskList", state.isTaskList)
        setActive("blockquote", state.isBlockquote)
        setActive("code", state.isCode)
        buttons["pickNote"]?.isEnabled = state.isFocused && !state.isCode

        // Disabled, not just dimmed, so a dead tap never fires a haptic.
        buttons["undo"]?.isEnabled = state.canUndo
        buttons["undo"]?.alpha = state.canUndo ? 1.0 : 0.35
        buttons["redo"]?.isEnabled = state.canRedo
        buttons["redo"]?.alpha = state.canRedo ? 1.0 : 0.35
    }

    private func setActive(_ id: String, _ active: Bool) {
        buttons[id]?.backgroundColor = active ? activeBgColor : .clear
    }
}
