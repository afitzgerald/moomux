import GhosttyTerminal
import UIKit

@MainActor
final class PhoneGhosttyKeyBar: UIView {
    var onToggleKeyboard: (() -> Void)?
    var onShowKeyboard: (() -> Void)?
    var onAttach: (() -> Void)?
    var onEditSnippets: (() -> Void)?
    var onSnippet: ((Int) -> Void)?
    var onGeometryChanged: (() -> Void)?
    var snippetTitles: [String] = []

    var keyboardHidden = true {
        didSet {
            guard keyboardHidden != oldValue else { return }
            if keyboardHidden { closeArrowPad() }
            updateKeyboardButton()
            updateHostInsets(retainClearance: false)
            invalidateIntrinsicContentSize()
        }
    }

    private weak var terminal: UITerminalView?
    private var arrowPad: PhoneGhosttyArrowPad?
    private var arrowPadButton: UIButton?
    private var keyboardButton: UIButton?
    private var pendingKeyboardToggle: DispatchWorkItem?
    private var modifiers: [(TerminalPublicStickyModifier, UIButton)] = []
    private let keyRepeat = PhoneGhosttyKeyRepeat()
    private let barHeight: CGFloat = 51
    private var hiddenKeyboardInset: CGFloat = 8

    init(terminal: UITerminalView) {
        self.terminal = terminal
        super.init(frame: .zero)
        frame.size.height = intrinsicContentSize.height
        autoresizingMask = [.flexibleWidth, .flexibleHeight]
        backgroundColor = .clear
        overrideUserInterfaceStyle = .dark
        build()
        terminal.setStickyModifierChangeHandler { [weak self] in self?.refreshModifiers() }
        refreshModifiers()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.noIntrinsicMetric, height: barHeight + (keyboardHidden ? hiddenKeyboardInset : 8))
    }

    func updateHostInsets(retainClearance: Bool = true) {
        guard let host = terminal?.window else { return }
        // A hidden accessory carries its portrait clearance through rotation.
        // Showing or hiding the keyboard starts a new layout with the live inset.
        let retain = retainClearance && keyboardHidden && host.traitCollection.userInterfaceIdiom == .phone
        let inset = max(retain ? hiddenKeyboardInset : 8, host.safeAreaInsets.bottom)
        guard inset != hiddenKeyboardInset else { return }
        hiddenKeyboardInset = inset
        if keyboardHidden { invalidateIntrinsicContentSize() }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        invalidateIntrinsicContentSize()
        if window == nil {
            keyRepeat.stop()
            pendingKeyboardToggle?.cancel()
            pendingKeyboardToggle = nil
            closeArrowPad()
        }
        onGeometryChanged?()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        onGeometryChanged?()
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        updateHostInsets()
    }

    func closeArrowPad() {
        arrowPad?.removeFromSuperview()
        arrowPad = nil
        arrowPadButton?.accessibilityValue = "Collapsed"
    }

    // MARK: - Layout

    private func build() {
        let pill = UIVisualEffectView(effect: terminalGlass(tintAlpha: 0.7))
        pill.translatesAutoresizingMaskIntoConstraints = false
        pill.clipsToBounds = true
        pill.layer.cornerCurve = .continuous
        pill.layer.cornerRadius = barHeight / 2
        addSubview(pill)
        NSLayoutConstraint.activate([
            pill.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 8),
            pill.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -8),
            pill.topAnchor.constraint(equalTo: topAnchor),
            pill.heightAnchor.constraint(equalToConstant: barHeight),
        ])

        let padButton = icon("dpad", label: "Arrow Pad")
        padButton.accessibilityValue = "Collapsed"
        padButton.addAction(UIAction { [weak self] _ in self?.toggleArrowPad() }, for: .touchUpInside)
        arrowPadButton = padButton
        let paste = icon("clipboard", label: "Paste")
        paste.addAction(UIAction { [weak self] _ in
            self?.terminal?.resetStickyModifiers()
            self?.terminal?.paste(nil)
        }, for: .touchUpInside)
        let attach = icon("paperclip", label: "Attach")
        attach.addAction(UIAction { [weak self] _ in self?.onAttach?() }, for: .touchUpInside)

        let row = UIStackView(arrangedSubviews: [
            modifier("Ctrl", .ctrl),
            key("Esc", .escape),
            key("Tab", .tab),
            spacer(),
            padButton,
            snippetMenu(),
            paste,
            attach,
            spacer(),
            modifier("Alt", .alt),
        ])
        row.translatesAutoresizingMaskIntoConstraints = false
        row.alignment = .center

        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.showsHorizontalScrollIndicator = false
        scroll.alwaysBounceHorizontal = true
        scroll.addSubview(row)
        NSLayoutConstraint.activate([
            row.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 12),
            row.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -4),
            row.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            row.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            row.heightAnchor.constraint(equalTo: scroll.frameLayoutGuide.heightAnchor),
        ])

        // Keep the keyboard button reachable at every horizontal scroll position.
        let outer = UIStackView(arrangedSubviews: [scroll, makeKeyboardButton()])
        outer.translatesAutoresizingMaskIntoConstraints = false
        pill.contentView.addSubview(outer)
        NSLayoutConstraint.activate([
            outer.leadingAnchor.constraint(equalTo: pill.contentView.leadingAnchor),
            outer.trailingAnchor.constraint(equalTo: pill.contentView.trailingAnchor, constant: -6),
            outer.topAnchor.constraint(equalTo: pill.contentView.topAnchor),
            outer.bottomAnchor.constraint(equalTo: pill.contentView.bottomAnchor),
        ])
    }

    private func spacer() -> UIView {
        let view = UIView()
        view.widthAnchor.constraint(equalToConstant: 10).isActive = true
        return view
    }

    // MARK: - Buttons

    private func button(label: String, configuration: UIButton.Configuration) -> UIButton {
        let button = UIButton(configuration: configuration)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.accessibilityLabel = label
        button.tintColor = .label
        button.widthAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        button.heightAnchor.constraint(equalToConstant: barHeight).isActive = true
        return button
    }

    private func textButton(_ title: String) -> UIButton {
        var config = UIButton.Configuration.plain()
        config.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 7, bottom: 0, trailing: 7)
        let font = UIFontMetrics(forTextStyle: .callout).scaledFont(
            for: .monospacedSystemFont(ofSize: 14, weight: .regular), maximumPointSize: 20)
        config.attributedTitle = AttributedString(title, attributes: AttributeContainer([.font: font]))
        return button(label: title, configuration: config)
    }

    private func icon(_ symbol: String, label: String) -> UIButton {
        var config = UIButton.Configuration.plain()
        config.image = toolbarImage(symbol)
        config.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 6, bottom: 0, trailing: 6)
        return button(label: label, configuration: config)
    }

    private func toolbarImage(_ symbol: String) -> UIImage? {
        UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 10))
    }

    private func key(_ title: String, _ key: TerminalKey) -> UIButton {
        let button = textButton(title)
        button.addAction(UIAction { [weak self] _ in self?.terminal?.sendKey(key) }, for: .touchUpInside)
        let hold = UILongPressGestureRecognizer(target: self, action: #selector(repeatKey(_:)))
        hold.minimumPressDuration = PhoneGhosttyKeyRepeat.delay
        button.addGestureRecognizer(hold)
        return button
    }

    @objc private func repeatKey(_ hold: UILongPressGestureRecognizer) {
        guard let button = hold.view as? UIButton else { return }
        switch hold.state {
        case .began:
            button.sendActions(for: .touchUpInside)
            keyRepeat.start(after: PhoneGhosttyKeyRepeat.interval) { [weak button] in
                button?.sendActions(for: .touchUpInside)
            }
        case .changed:
            if !button.bounds.contains(hold.location(in: button)) { keyRepeat.stop() }
        default:
            keyRepeat.stop()
        }
    }

    private func modifier(_ title: String, _ modifier: TerminalPublicStickyModifier) -> UIButton {
        let button = textButton(title)
        button.addAction(UIAction { [weak self] _ in
            guard let self, let terminal else { return }
            terminal.toggleStickyModifier(modifier)
            if terminal.stickyActivation(for: modifier) != .inactive { onShowKeyboard?() }
        }, for: .touchUpInside)
        modifiers.append((modifier, button))
        return button
    }

    private func refreshModifiers() {
        for (modifier, button) in modifiers {
            let state = terminal?.stickyActivation(for: modifier) ?? .inactive
            var config = button.configuration ?? .plain()
            config.background.backgroundColor = state == .inactive ? .clear : .systemBlue
            config.background.cornerRadius = 16
            config.background.backgroundInsets = NSDirectionalEdgeInsets(top: 6, leading: 2, bottom: 6, trailing: 2)
            config.baseForegroundColor = state == .inactive ? .label : .white
            button.configuration = config
            switch state {
            case .inactive: button.accessibilityValue = "Off"
            case .armed: button.accessibilityValue = "Armed"
            case .locked: button.accessibilityValue = "Locked"
            }
        }
    }

    private func makeKeyboardButton() -> UIButton {
        let button = icon("keyboard", label: "Show Keyboard")
        keyboardButton = button
        updateKeyboardButton()
        button.addTarget(self, action: #selector(keyboardTapped(_:event:)), for: .touchUpInside)
        button.addTarget(self, action: #selector(sendReturn), for: .touchDownRepeat)
        button.accessibilityCustomActions = [UIAccessibilityCustomAction(name: "Send Return") { [weak self] _ in
            self?.sendReturn()
            return true
        }]
        return button
    }

    private func updateKeyboardButton() {
        keyboardButton?.configuration?.image = toolbarImage(keyboardHidden ? "keyboard" : "keyboard.chevron.compact.down")
        keyboardButton?.accessibilityLabel = keyboardHidden ? "Show Keyboard" : "Hide Keyboard"
    }

    @objc private func keyboardTapped(_: UIButton, event: UIEvent?) {
        // Wait out the double tap before moving the keyboard. VoiceOver has no touch here.
        guard (event?.allTouches?.first?.tapCount ?? 1) == 1 else { return }
        pendingKeyboardToggle?.cancel()
        let toggle = DispatchWorkItem { [weak self] in
            self?.pendingKeyboardToggle = nil
            self?.onToggleKeyboard?()
        }
        pendingKeyboardToggle = toggle
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: toggle)
    }

    @objc private func sendReturn() {
        pendingKeyboardToggle?.cancel()
        pendingKeyboardToggle = nil
        terminal?.resetStickyModifiers()
        terminal?.sendKey(.enter)
    }

    private func snippetMenu() -> UIButton {
        let button = icon("bolt", label: "Snippets")
        button.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
            let titles = self?.snippetTitles ?? []
            let snippets = titles.enumerated().map { index, title in
                UIAction(title: title) { [weak self] _ in
                    guard let self, snippetTitles == titles else { return }
                    terminal?.resetStickyModifiers()
                    onSnippet?(index)
                }
            }
            let edit = UIAction(title: "Edit Snippets…", image: UIImage(systemName: "pencil")) { [weak self] _ in
                self?.onEditSnippets?()
            }
            done(snippets + [UIMenu(options: .displayInline, children: [edit])])
        }])
        button.showsMenuAsPrimaryAction = true
        button.preferredMenuElementOrder = .fixed
        return button
    }

    private func toggleArrowPad() {
        if arrowPad != nil {
            closeArrowPad()
        } else if let terminal {
            let pad = PhoneGhosttyArrowPad(terminal: terminal)
            terminal.addSubview(pad)
            arrowPad = pad
            arrowPadButton?.accessibilityValue = "Expanded"
        }
    }
}

@MainActor
private func terminalGlass(tintAlpha: CGFloat) -> UIVisualEffect {
    let glass = UIGlassEffect(style: .regular)
    glass.isInteractive = true
    glass.tintColor = UIColor.black.withAlphaComponent(tintAlpha)
    return glass
}

// MARK: - Floating Arrow Pad

@MainActor
private final class PhoneGhosttyArrowPad: UIView {
    private static let offsetKey = "arrowPadOffset"
    private static let bottomGap: CGFloat = 12
    private let grip = PhoneGhosttyPadSurface()
    private let handle = UIView()
    private let tiles: [PhoneGhosttyPadKey]
    private var preferredOffset = CGPoint.zero
    private var displayedOffset = CGPoint.zero
    private var dragStart = CGPoint.zero
    private var clusterSize = CGSize.zero

    init(terminal: UITerminalView) {
        tiles = [
            PhoneGhosttyPadKey("delete.left", label: "Backspace") { [weak terminal] in
                terminal?.sendKey(.backspace)
            },
            PhoneGhosttyPadKey("arrowtriangle.up.fill", label: "Up Arrow") { [weak terminal] in
                terminal?.sendKey(.arrowUp)
            },
            PhoneGhosttyPadKey("eraser.line.dashed", label: "Clear Line") { [weak terminal] in
                terminal?.sendKey(.u, modifiers: .ctrl)
            },
            PhoneGhosttyPadKey("arrowtriangle.left.fill", label: "Left Arrow") { [weak terminal] in
                terminal?.sendKey(.arrowLeft)
            },
            PhoneGhosttyPadKey("return", label: "Return") { [weak terminal] in terminal?.sendKey(.enter) },
            PhoneGhosttyPadKey("arrowtriangle.right.fill", label: "Right Arrow") { [weak terminal] in
                terminal?.sendKey(.arrowRight)
            },
            PhoneGhosttyPadKey("arrowtriangle.down.fill", label: "Down Arrow") { [weak terminal] in
                terminal?.sendKey(.arrowDown)
            },
        ]
        super.init(frame: terminal.bounds)
        if let saved = UserDefaults.standard.array(forKey: Self.offsetKey) as? [Double],
           saved.count == 2, saved.allSatisfy(\.isFinite) {
            preferredOffset = CGPoint(x: saved[0], y: saved[1])
        }
        autoresizingMask = [.flexibleWidth, .flexibleHeight]
        overrideUserInterfaceStyle = .dark
        grip.isAccessibilityElement = true
        grip.accessibilityLabel = "Move Arrow Pad"
        grip.accessibilityTraits = .button
        grip.onActivate = { [weak self] in self?.resetPosition() }
        grip.accessibilityCustomActions = [
            moveAction("Move Left", x: -16, y: 0),
            moveAction("Move Right", x: 16, y: 0),
            moveAction("Move Up", x: 0, y: -16),
            moveAction("Move Down", x: 0, y: 16),
        ]
        handle.backgroundColor = UIColor.white.withAlphaComponent(0.45)
        handle.layer.cornerRadius = 2.5
        handle.isUserInteractionEnabled = false
        grip.addSubview(handle)
        grip.addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(dragged(_:))))
        grip.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(resetPosition)))
        addSubview(grip)
        tiles.forEach { addSubview($0) }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        // The terminal still gets taps and scrolls through the empty corners.
        return hit === self ? nil : hit
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        // The window keeps its orientation when the keyboard shrinks the terminal.
        let screen = window?.bounds ?? bounds
        let landscape = screen.width > screen.height
        let columns = landscape ? 7 : 3
        let rows = landscape ? 1 : 3
        let width = CGFloat(columns * 60 + (columns - 1) * 8)
        let height = CGFloat(24 + rows * 60 + (rows - 1) * 8)
        let gapBelow = min(Self.bottomGap, max(0, bounds.height - height))
        let scale = min(1, bounds.width / width, (bounds.height - gapBelow) / height)
        clusterSize = CGSize(width: width * scale, height: height * scale)
        displayedOffset = clamped(preferredOffset)

        let origin = CGPoint(x: (bounds.width - clusterSize.width) / 2 + displayedOffset.x,
                             y: bounds.height - clusterSize.height - Self.bottomGap + displayedOffset.y)
        grip.frame = CGRect(origin: origin, size: CGSize(width: clusterSize.width, height: 24 * scale))
        handle.frame = CGRect(x: (grip.bounds.width - 40 * scale) / 2, y: (grip.bounds.height - 5 * scale) / 2,
                              width: 40 * scale, height: 5 * scale)
        for (index, tile) in tiles.enumerated() {
            let column = landscape ? index : (index == 6 ? 1 : index % 3)
            let row = landscape ? 0 : index / 3
            tile.frame = CGRect(x: origin.x + CGFloat(column * 68) * scale,
                                y: origin.y + CGFloat(24 + row * 68) * scale,
                                width: 60 * scale, height: 60 * scale)
        }
    }

    private func clamped(_ offset: CGPoint) -> CGPoint {
        let halfTravel = max(0, (bounds.width - clusterSize.width) / 2)
        let verticalTravel = max(0, bounds.height - clusterSize.height)
        return CGPoint(x: min(max(offset.x, -halfTravel), halfTravel),
                       y: min(max(offset.y, Self.bottomGap - verticalTravel), Self.bottomGap))
    }

    @objc private func dragged(_ pan: UIPanGestureRecognizer) {
        if pan.state == .began { dragStart = displayedOffset }
        let translation = pan.translation(in: self)
        preferredOffset = clamped(CGPoint(x: dragStart.x + translation.x, y: dragStart.y + translation.y))
        setNeedsLayout()
        if pan.state == .ended { saveOffset() }
    }

    @objc private func resetPosition() {
        preferredOffset = .zero
        setNeedsLayout()
        saveOffset()
    }

    private func moveAction(_ title: String, x: CGFloat, y: CGFloat) -> UIAccessibilityCustomAction {
        UIAccessibilityCustomAction(name: title) { [weak self] _ in
            guard let self else { return false }
            preferredOffset = clamped(CGPoint(x: displayedOffset.x + x, y: displayedOffset.y + y))
            setNeedsLayout()
            saveOffset()
            return true
        }
    }

    private func saveOffset() {
        UserDefaults.standard.set([Double(preferredOffset.x), Double(preferredOffset.y)], forKey: Self.offsetKey)
    }
}

/// A touch on the pad must not click, select, or scroll the terminal underneath it.
@MainActor
private class PhoneGhosttyPadSurface: UIView {
    var onActivate: (() -> Void)?

    override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        gestureRecognizer.view === self
    }

    override func accessibilityActivate() -> Bool {
        guard let onActivate else { return false }
        onActivate()
        return true
    }
}

@MainActor
private final class PhoneGhosttyPadKey: PhoneGhosttyPadSurface {
    private let handler: () -> Void
    private let glass = UIVisualEffectView(effect: terminalGlass(tintAlpha: 0.55))
    private let image: UIImageView
    private let keyRepeat = PhoneGhosttyKeyRepeat()

    init(_ symbol: String, label: String, handler: @escaping () -> Void) {
        self.handler = handler
        image = UIImageView(image: UIImage(systemName: symbol))
        super.init(frame: .zero)
        isAccessibilityElement = true
        accessibilityLabel = label
        accessibilityTraits = .button
        onActivate = handler
        glass.clipsToBounds = true
        glass.layer.cornerCurve = .continuous
        glass.isUserInteractionEnabled = false
        addSubview(glass)
        image.tintColor = .white
        image.contentMode = .center
        image.isUserInteractionEnabled = false
        addSubview(image)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    override func layoutSubviews() {
        super.layoutSubviews()
        let scale = bounds.width / 60
        glass.frame = bounds
        glass.layer.cornerRadius = 22 * scale
        image.frame = bounds
        image.preferredSymbolConfiguration = UIImage.SymbolConfiguration(pointSize: max(1, 20 * scale), weight: .medium)
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        handler()
        keyRepeat.start(after: PhoneGhosttyKeyRepeat.delay) { [weak self] in self?.handler() }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        if let touch = touches.first, !bounds.contains(touch.location(in: self)) { keyRepeat.stop() }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) { keyRepeat.stop() }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) { keyRepeat.stop() }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { keyRepeat.stop() }
    }
}

@MainActor
private final class PhoneGhosttyKeyRepeat {
    static let delay: TimeInterval = 0.4
    static let interval: TimeInterval = 0.075
    private var timer: Timer?

    func start(after delay: TimeInterval, handler: @escaping @MainActor () -> Void) {
        stop()
        let timer = Timer(fire: Date().addingTimeInterval(delay), interval: Self.interval, repeats: true) { _ in
            MainActor.assumeIsolated { handler() }
        }
        self.timer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    func stop() {
        timer?.invalidate()
        timer = nil
    }
}
