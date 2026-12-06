import GhosttyTerminal
import UIKit
import WebKit

@MainActor
private final class PhoneTerminalNotice: UIView {
    var dismiss: (() -> Void)?

    init(frame: CGRect, message: String, fontSize: CGFloat) {
        super.init(frame: frame)
        autoresizingMask = [.flexibleLeftMargin, .flexibleTopMargin]
        backgroundColor = .systemBackground
        layer.cornerRadius = 8
        layer.borderWidth = 1
        layer.borderColor = UIColor.separator.resolvedColor(with: traitCollection).cgColor
        accessibilityElementsHidden = true // The web status region announces the same text.
        let label = UILabel(frame: bounds.insetBy(dx: 13, dy: 9))
        label.text = message
        label.textColor = .label
        label.font = .systemFont(ofSize: fontSize)
        label.numberOfLines = 0
        label.lineBreakMode = .byWordWrapping
        addSubview(label)
        let pan = UIPanGestureRecognizer(target: self, action: #selector(swiped(_:)))
        pan.maximumNumberOfTouches = 1
        addGestureRecognizer(pan)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    @objc private func swiped(_ pan: UIPanGestureRecognizer) {
        let delta = pan.translation(in: superview)
        let sideways = abs(delta.x) > abs(delta.y)
        if pan.state == .changed {
            transform = sideways ? CGAffineTransform(translationX: delta.x, y: 0) : .identity
        } else if pan.state == .ended, sideways, abs(delta.x) >= 44 {
            dismiss?()
        } else {
            transform = .identity
        }
    }
}

@MainActor
private final class PhoneGhosttyTerminalView: UITerminalView {
    private let emptyKeyboard = UIView(frame: .zero)
    lazy var keyBar = PhoneGhosttyKeyBar(terminal: self)
    private var flingUntil = Date.distantPast
    private var tapStopsFling = false
    private var swallowedPointer: UITouch?
    var liveFontSize: Float = 11

    /// Steps the live surface to `size` points. Idempotent, so the change a
    /// pinch reports back through the delegate and the web's echo do nothing.
    func setFontSize(_ size: Float) {
        guard size.isFinite, (6...24).contains(size), size != liveFontSize else { return }
        if surface?.performBindingAction("set_font_size:\(size)") == true { liveFontSize = size }
    }

    // The keyboard's hold-space trackpad. UIKit drives it through these
    // optional UITextInput calls, which the package leaves out and whose
    // document is always empty. The drag becomes arrow keys instead: one per
    // cell travelled from where the hold began, as in the Swift app.
    private var floatingStart: CGPoint?
    private var floatingSent = (x: 0, y: 0)

    /// UIKit clamps the floating cursor vertically to the caret's line, the
    /// document's only one, so for the length of the hold the caret spans the view.
    override func caretRect(for position: UITextPosition) -> CGRect {
        let rect = super.caretRect(for: position)
        guard floatingStart != nil else { return rect }
        return CGRect(x: rect.minX, y: bounds.minY, width: rect.width, height: bounds.height)
    }

    @objc func beginFloatingCursor(at point: CGPoint) {
        floatingStart = point
        floatingSent = (0, 0)
    }

    @objc func updateFloatingCursor(at point: CGPoint) {
        guard let start = floatingStart else { return }
        let cell = super.caretRect(for: beginningOfDocument).size
        guard cell.width > 0, cell.height > 0 else { return }
        let x = Int((point.x - start.x) / cell.width)
        let y = Int((point.y - start.y) / cell.height)
        for _ in 0..<abs(x - floatingSent.x) { sendKey(x > floatingSent.x ? .arrowRight : .arrowLeft) }
        for _ in 0..<abs(y - floatingSent.y) { sendKey(y > floatingSent.y ? .arrowDown : .arrowUp) }
        floatingSent = (x, y)
    }

    @objc func endFloatingCursor() { floatingStart = nil }

    override init(frame: CGRect) {
        super.init(frame: frame)
        let direct = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
        for case let pan as UIPanGestureRecognizer in gestureRecognizers ?? []
        where pan.allowedTouchTypes == direct {
            pan.addTarget(self, action: #selector(trackFling(_:)))
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    @objc private func trackFling(_ gesture: UIPanGestureRecognizer) {
        guard gesture.state == .ended, surface?.hasSelection() != true else { return }
        let velocity = gesture.velocity(in: self)
        if abs(velocity.y) > 200 { flingUntil = Date().addingTimeInterval(1) }
    }

    private func followLink(at point: CGPoint) -> Bool {
        guard let pane = delegate as? PhoneGhosttyPane else { return false }
        // Ghostty's hover cache needs resetting before probing a stationary tap.
        // Shift bypasses the application's mouse capture for the hover probe.
        sendMousePos(x: -1, y: -1)
        pane.hoverLink = nil
        sendMousePos(x: point.x, y: point.y, modifiers: isMouseCaptured ? [.super_, .shift] : .super_)
        let link = pane.hoverLink
        sendMousePos(x: -1, y: -1)
        guard let link else { return false }
        pane.followLink(link)
        return true
    }

    override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        if let tap = recognizer as? UITapGestureRecognizer,
           tap.numberOfTapsRequired == 1, tap.numberOfTouchesRequired == 1,
           !tapStopsFling, surface?.hasSelection() != true,
           followLink(at: tap.location(in: self)) {
            // Do not send a second click to a mouse-tracking terminal program.
            return false
        }
        return super.gestureRecognizerShouldBegin(recognizer)
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        tapStopsFling = Date() < flingUntil
        if let touch = touches.first, touch.type == .indirectPointer, event?.buttonMask == .primary,
           !tapStopsFling, surface?.hasSelection() != true, followLink(at: touch.location(in: self)) {
            swallowedPointer = touch
            return
        }
        super.touchesBegan(touches, with: event)
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        if let swallowedPointer, touches.contains(swallowedPointer) { return }
        super.touchesMoved(touches, with: event)
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        if let swallowedPointer, touches.contains(swallowedPointer) {
            self.swallowedPointer = nil
            return
        }
        super.touchesEnded(touches, with: event)
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        if let swallowedPointer, touches.contains(swallowedPointer) {
            self.swallowedPointer = nil
            return
        }
        super.touchesCancelled(touches, with: event)
    }

    override var inputAccessoryView: UIView? { keyBar }
    override var inputView: UIView? { keyBar.keyboardHidden ? emptyKeyboard : super.inputView }

    override func layoutSubviews() {
        super.layoutSubviews()
        keyBar.updateHostInsets()
    }

    func showKeyboard() { setKeyboardHidden(false) }

    private func setKeyboardHidden(_ hidden: Bool) {
        if keyBar.keyboardHidden != hidden {
            keyBar.keyboardHidden = hidden
            reloadInputViews()
        }
        acquireProgrammaticFocus()
    }

    override func toggleSoftwareKeyboard() {
        setKeyboardHidden(isFirstResponder && !keyBar.keyboardHidden)
    }

    @discardableResult
    override func resignFirstResponder() -> Bool {
        let resigned = super.resignFirstResponder()
        if resigned { keyBar.closeArrowPad() }
        return resigned
    }

    func restoreFocus() {
        guard !isHidden else { return }
        keyBar.updateHostInsets()
        // The bar is constructed before the terminal has a window. Seed its
        // first UIKit layout with the actual home-indicator inset.
        if keyBar.window == nil {
            keyBar.frame.size.height = keyBar.intrinsicContentSize.height
        }
        if !acquireProgrammaticFocus() {
            DispatchQueue.main.async { [weak self] in
                guard let self, !self.isHidden else { return }
                self.acquireProgrammaticFocus()
            }
        }
    }
}

@MainActor
private final class PhoneGhosttyPane: NSObject, TerminalSurfaceOpenURLDelegate,
    TerminalSurfaceHoverLinkDelegate, TerminalSurfaceClipboardConfirmationDelegate,
    TerminalSurfaceFontSizeDelegate {
    let view: PhoneGhosttyTerminalView
    let session: InMemoryTerminalSession
    var webFrame: CGRect
    private weak var web: WKWebView?
    private let instance: String
    var hoverLink: String?
    private(set) weak var notice: UIView?
    private var noticeBottomInset: CGFloat = 0

    init(web: WKWebView, instance: String, webFrame: CGRect, frame: CGRect, fontSize: Float, controller: TerminalController) {
        self.web = web
        self.instance = instance
        self.webFrame = webFrame
        view = PhoneGhosttyTerminalView(frame: frame)
        session = InMemoryTerminalSession(write: { [weak web] bytes in
            DispatchQueue.main.async {
                Self.emit(["keys": Array(bytes)], web: web, instance: instance)
            }
        }, resize: { [weak web] viewport in
            // Send the reflowed grid. The view's resize delegate fires early,
            // so tmux can query stale rows and overwrite the PTY size.
            DispatchQueue.main.async {
                Self.emit(["cols": viewport.columns, "rows": viewport.rows], web: web, instance: instance)
            }
        }, suppressesPixelOnlyResizes: true)
        super.init()
        view.accessibilityLabel = "Terminal"
        view.delegate = self
        view.liveFontSize = fontSize
        view.configuration = TerminalSurfaceOptions(
            backend: .inMemory(session), fontSize: fontSize, resizeThrottleMilliseconds: 96)
        view.controller = controller
        view.keyBar.onToggleKeyboard = { [weak view] in view?.toggleSoftwareKeyboard() }
        view.keyBar.onShowKeyboard = { [weak view] in view?.showKeyboard() }
        view.keyBar.onAttach = { [weak web] in Self.emit(["accessory": "attach"], web: web, instance: instance) }
        view.keyBar.onEditSnippets = { [weak web] in Self.emit(["accessory": "editSnippets"], web: web, instance: instance) }
        view.keyBar.onSnippet = { [weak web] index in Self.emit(["snippet": index], web: web, instance: instance) }
    }

    func terminalDidChangeFontSize(_ fontSize: Float) {
        view.liveFontSize = fontSize
        Self.emit(["fontSize": fontSize], web: web, instance: instance)
    }

    func terminalDidUpdateHoverLink(_ url: String?) { hoverLink = url }

    func terminalDidRequestOpenURL(_ url: String, kind: TerminalOpenURLKind) { followLink(url) }

    func followLink(_ url: String) {
        Self.emit(["terminalLink": url], web: web, instance: instance)
    }

    func terminalDidRequestClipboardConfirmation(_ request: TerminalClipboardConfirmationRequest) {
        request.respond(allow: request.kind == .paste)
    }

    func paste(id: Int, text: String) {
        // Tab and newline are ordinary snippet text; other controls are refused.
        let safe = !text.isEmpty && !text.unicodeScalars.contains {
            ($0.value < 0x20 && $0.value != 0x09 && $0.value != 0x0a) || (0x7f...0x9f).contains($0.value)
        }
        if view.isHidden || !safe || !view.paste(text: text) {
            Self.emit(["pasteFailed": id], web: web, instance: instance)
        }
    }

    func displayNotice(_ message: String, id: Int, rect: CGRect = .zero, fontSize: CGFloat = 16) {
        notice?.removeFromSuperview()
        guard !message.isEmpty, !rect.isEmpty, let web, let parent = view.superview else { return }
        let frame = web.convert(rect, to: parent)
        let toast = PhoneTerminalNotice(frame: frame, message: message, fontSize: fontSize)
        toast.dismiss = { [weak self, weak toast] in
            guard let self else { return }
            toast?.removeFromSuperview()
            Self.emit(["noticeDismissed": id], web: self.web, instance: self.instance)
        }
        toast.isHidden = view.isHidden
        parent.insertSubview(toast, aboveSubview: view)
        notice = toast
        noticeBottomInset = parent.bounds.maxY - frame.maxY
        layoutNotice()
    }

    func layoutNotice() {
        guard let notice, let parent = notice.superview else { return }
        // UIKit can host the keyboard and its accessory above both WebKit and Ghostty.
        let bottom = min(parent.bounds.maxY - noticeBottomInset, view.frame.maxY - 8)
        let halfHeight = notice.bounds.height / 2
        notice.center.y = max(view.frame.minY + halfHeight, bottom - halfHeight)
    }

    private static func emit(_ data: [String: Any], web: WKWebView?, instance: String) {
        web?.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent('phone-ghostty-input', {detail: {instance, data}}))",
            arguments: ["instance": instance, "data": data], in: nil, in: .page,
            completionHandler: nil)
    }
}

@MainActor
private final class PhoneGhosttyBridge: NSObject, WKScriptMessageHandler {
    var panes: [String: PhoneGhosttyPane] = [:]
    private var keyboardFrame: CGRect?
    private weak var keyboardScreen: UIScreen?
    private static let paneConfig = """
        font-family = Menlo
        window-padding-x = 8
        window-padding-y = 6
        adjust-cell-height = 30%
        """
    private static let defaultColors = "background = #1a1b26\nforeground = #c0cbf4"
    private var appliedColors = PhoneGhosttyBridge.defaultColors
    private lazy var terminal = TerminalController(
        configSource: .generated(Self.paneConfig + "\n" + Self.defaultColors), theme: .init())

    private func applyColors(_ config: String) {
        guard config != appliedColors, config.utf8.count <= 8192 else { return }
        // Only apply the resolved palette. Never load arbitrary directives
        // or paths received from a computer into the local Ghostty runtime.
        let color = "(?:background|foreground|cursor-color|cursor-text|selection-background|selection-foreground)"
        let line = "^(?:(?:\(color) = #|palette = [0-9]{1,3}=#)[0-9a-fA-F]{6}|cursor-style = (?:block|bar|underline)|cursor-style-blink = (?:true|false))$"
        let lines = config.split(separator: "\n")
        guard !lines.isEmpty, lines.allSatisfy({ row in
            row.range(of: line, options: .regularExpression) != nil
        }) else { return }
        if terminal.updateConfigSource(.generated(Self.paneConfig + "\n" + config)) {
            appliedColors = config
        }
    }

    override init() {
        super.init()
        for name in [UIResponder.keyboardWillChangeFrameNotification,
                     UIResponder.keyboardDidChangeFrameNotification,
                     UIResponder.keyboardDidShowNotification, UIResponder.keyboardDidHideNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(keyboardFrameChanged),
                                                   name: name, object: nil)
        }
    }

    @objc private func keyboardFrameChanged(_ notification: Notification) {
        guard notification.userInfo?[UIResponder.keyboardIsLocalUserInfoKey] as? Bool != false,
              let frame = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
        // UIKit provides the end frame in the notification screen's coordinate space.
        keyboardFrame = frame
        keyboardScreen = notification.object as? UIScreen
        for pane in panes.values { updateKeyboardLayout(pane) }
    }

    private func updateKeyboardLayout(_ pane: PhoneGhosttyPane) {
        guard !pane.view.isHidden, let parent = pane.view.superview else { return }
        let frame = terminalFrame(pane.webFrame, in: parent, view: pane.view)
        if pane.view.frame != frame { pane.view.frame = frame }
        pane.layoutNotice()
    }

    private func terminalFrame(_ frame: CGRect, in parent: UIView, view: UITerminalView? = nil) -> CGRect {
        guard let screen = parent.window?.windowScene?.screen,
              keyboardScreen == nil || keyboardScreen === screen else { return frame }
        var bottom = frame.maxY
        if let keyboardFrame {
            let overlap = frame.intersection(parent.convert(keyboardFrame, from: screen.coordinateSpace))
            if !overlap.isEmpty { bottom = overlap.minY }
        }
        // The hardware-keyboard accessory can be visible when UIKit reports an
        // empty keyboard frame. Its UIView is installed by UIKit in another window.
        if view?.isFirstResponder == true, let accessory = view?.inputAccessoryView, accessory.window != nil {
            let accessoryOnScreen = accessory.convert(accessory.bounds, to: screen.coordinateSpace)
            let overlap = frame.intersection(parent.convert(accessoryOnScreen, from: screen.coordinateSpace))
            if !overlap.isEmpty { bottom = min(bottom, overlap.minY) }
        }
        // WebKit may already have shrunk the surface for visualViewport. Cap it
        // at the intersection rather than subtracting the full keyboard height.
        return CGRect(x: frame.minX, y: frame.minY, width: frame.width, height: bottom - frame.minY)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == "tauri", origin.host == "localhost",
              let web = message.webView, let parent = web.superview,
              let body = message.body as? [String: Any], let instance = body["instance"] as? String,
              let operation = body["op"] as? String else { return }
        if operation == "close" {
            let pane = panes.removeValue(forKey: instance)
            pane?.notice?.removeFromSuperview()
            pane?.view.removeFromSuperview()
            return
        }
        if operation == "theme", panes[instance] != nil, let config = body["config"] as? String {
            applyColors(config)
            return
        }
        if operation == "focus" {
            panes[instance]?.view.restoreFocus()
            return
        }
        if operation == "fontSize", let size = body["fontSize"] as? Float {
            panes[instance]?.view.setFontSize(size)
            return
        }
        if operation == "showKeyboard" {
            if let view = panes[instance]?.view, !view.isHidden { view.showKeyboard() }
            return
        }
        if operation == "snippets", let titles = body["titles"] as? [String] {
            panes[instance]?.view.keyBar.snippetTitles = titles
            return
        }
        if operation == "paste", let id = body["id"] as? Int, let text = body["text"] as? String {
            panes[instance]?.paste(id: id, text: text)
            return
        }
        if operation == "notice", let pane = panes[instance],
           let id = body["noticeID"] as? Int, let text = body["message"] as? String {
            if text.isEmpty { pane.displayNotice(text, id: id); return }
            if let rect = body["rect"] as? [String: CGFloat], let x = rect["x"], let y = rect["y"],
               let width = rect["width"], let height = rect["height"], let fontSize = body["fontSize"] as? CGFloat,
               [x, y, width, height, fontSize].allSatisfy(\.isFinite), fontSize > 0 {
                pane.displayNotice(text, id: id, rect: CGRect(x: x, y: y, width: width, height: height), fontSize: fontSize)
            }
            return
        }
        guard let hidden = body["hidden"] as? Bool else { return }
        if hidden, let pane = panes[instance] {
            pane.view.resignFirstResponder()
            pane.view.isHidden = true
            pane.notice?.isHidden = true
            return
        }
        guard let x = body["x"] as? CGFloat, let y = body["y"] as? CGFloat,
              let width = body["width"] as? CGFloat, let height = body["height"] as? CGFloat,
              [x, y, width, height].allSatisfy(\.isFinite), width > 0, height > 0 else { return }
        let frame = web.convert(CGRect(x: x, y: y, width: width, height: height), to: parent)
        if operation == "open", panes[instance] == nil,
           let fontSize = body["fontSize"] as? Float, (8...30).contains(fontSize) {
            let pane = PhoneGhosttyPane(web: web, instance: instance, webFrame: frame,
                                        frame: terminalFrame(frame, in: parent), fontSize: fontSize, controller: terminal)
            pane.view.keyBar.onGeometryChanged = { [weak self, weak pane] in
                // UIKit can move its accessory without issuing a keyboard notification.
                DispatchQueue.main.async { [weak self, weak pane] in
                    guard let pane else { return }
                    self?.updateKeyboardLayout(pane)
                }
            }
            panes[instance] = pane
            pane.view.isHidden = hidden
            parent.insertSubview(pane.view, aboveSubview: web)
            if !hidden { pane.view.restoreFocus() }
        } else if operation == "layout", let pane = panes[instance] {
            let wasHidden = pane.view.isHidden
            pane.webFrame = frame
            pane.view.frame = terminalFrame(frame, in: parent, view: pane.view)
            pane.layoutNotice()
            pane.view.isHidden = false
            pane.notice?.isHidden = false
            if wasHidden { pane.view.restoreFocus() }
        }
    }
}

@MainActor private let phoneGhostty = PhoneGhosttyBridge()

@_cdecl("moomux_ghostty_install")
@MainActor func installPhoneGhostty(_ pointer: UnsafeRawPointer) {
    // Keep xterm.js available for diagnostic launches.
    guard !ProcessInfo.processInfo.arguments.contains("--phone-xterm") else { return }
    let web = Unmanaged<WKWebView>.fromOpaque(pointer).takeUnretainedValue()
    web.configuration.userContentController.add(phoneGhostty, name: "moomuxPhoneGhostty")
}

@_cdecl("moomux_ghostty_receive")
@MainActor func receivePhoneGhostty(_ key: UnsafePointer<CChar>, _ bytes: UnsafePointer<UInt8>, _ count: Int) {
    phoneGhostty.panes[String(cString: key)]?.session.receive(Data(bytes: bytes, count: count))
}

/// Settings → Appearance. The web view, status bar and keyboard follow the window's style.
@_cdecl("moomux_set_appearance")
func setPhoneAppearance(_ style: Int32) {
    DispatchQueue.main.async {
        let chosen = UIUserInterfaceStyle(rawValue: Int(style)) ?? .unspecified
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            scene.windows.forEach { $0.overrideUserInterfaceStyle = chosen }
        }
    }
}
