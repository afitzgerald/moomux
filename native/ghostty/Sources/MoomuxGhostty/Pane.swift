import AppKit
import GhosttyTerminal
import QuartzCore
import WebKit

final class TerminalNoticeBox: NSBox {
    var dismiss: (() -> Void)?
    private var dragStart: NSPoint?
    private var swipe = WindowSwipe()

    override var mouseDownCanMoveWindow: Bool { false }

    override func hitTest(_ point: NSPoint) -> NSView? {
        super.hitTest(point) == nil ? nil : self
    }

    override func mouseDown(with event: NSEvent) {
        dragStart = event.locationInWindow
    }

    override func mouseDragged(with event: NSEvent) {
        guard let start = dragStart else { return }
        let dx = event.locationInWindow.x - start.x
        let dy = event.locationInWindow.y - start.y
        layer?.setAffineTransform(abs(dx) > abs(dy) ? CGAffineTransform(translationX: dx, y: 0) : .identity)
    }

    override func mouseUp(with event: NSEvent) {
        guard let start = dragStart else { return }
        dragStart = nil
        layer?.setAffineTransform(.identity)
        let dx = abs(event.locationInWindow.x - start.x)
        let dy = abs(event.locationInWindow.y - start.y)
        if dx >= 44, dx > dy { dismiss?() }
    }

    override func scrollWheel(with event: NSEvent) {
        var dismissed = false
        _ = swipe.scroll(phase: event.phase, momentum: event.momentumPhase,
            inverted: event.isDirectionInvertedFromDevice, dx: event.scrollingDeltaX,
            dy: event.scrollingDeltaY) { _ in dismissed = true }
        if dismissed { dismiss?() }
    }
}

@MainActor
private final class DropTerminalView: AppTerminalView {
    weak var viewportSession: InMemoryTerminalSession?

    override func accessibilityValue() -> Any? {
        // Query Ghostty's parsed visible cells on demand, including after
        // cursor movement or erasure. Never replay the incoming byte stream.
        viewportSession?.readViewportText()
    }

    var dropped: (([URL]) -> Void)?
    var selectWindow: ((Int) -> Void)?
    var toggleInfo: (() -> Void)?
    var swipe = WindowSwipe()
    private var pointerPassThrough = false
    private var linkClickBypassesCapture = false

    override var mouseDownCanMoveWindow: Bool { false }

    // Ghostty checks links after mouse capture. Shift bypasses tmux's mouse
    // mode, while Command keeps Ghostty's ordinary link activation gesture.
    override func mouseDown(with event: NSEvent) {
        linkClickBypassesCapture = bypassesMouseCapture(event)
        super.mouseDown(with: linkClickBypassesCapture ? addingShift(to: event) : event)
    }

    override func mouseUp(with event: NSEvent) {
        super.mouseUp(with: linkClickBypassesCapture ? addingShift(to: event) : event)
        linkClickBypassesCapture = false
    }

    override func mouseMoved(with event: NSEvent) {
        super.mouseMoved(with: event.type == .mouseMoved && bypassesMouseCapture(event) ? addingShift(to: event) : event)
    }

    override func flagsChanged(with event: NSEvent) {
        let commandKey = event.keyCode == 0x37 || event.keyCode == 0x36
        super.flagsChanged(with: commandKey && bypassesMouseCapture(event) ? addingShift(to: event) : event)
    }

    private func bypassesMouseCapture(_ event: NSEvent) -> Bool {
        isMouseCaptured && event.modifierFlags.contains(.command) && !event.modifierFlags.contains(.shift)
    }

    private func addingShift(to event: NSEvent) -> NSEvent {
        let flags = event.modifierFlags.union(.shift)
        if event.type == .flagsChanged {
            return NSEvent.keyEvent(with: event.type, location: event.locationInWindow, modifierFlags: flags,
                timestamp: event.timestamp, windowNumber: event.windowNumber, context: nil,
                characters: "", charactersIgnoringModifiers: "", isARepeat: false, keyCode: event.keyCode) ?? event
        }
        return NSEvent.mouseEvent(with: event.type, location: event.locationInWindow, modifierFlags: flags,
            timestamp: event.timestamp, windowNumber: event.windowNumber, context: nil,
            eventNumber: event.eventNumber, clickCount: event.clickCount, pressure: event.pressure) ?? event
    }

    func setMenuOcclusions(_ panels: [(frame: NSRect, cornerRadius: CGFloat)], in parent: NSView) {
        pointerPassThrough = !panels.isEmpty
        guard let layer else { return }
        let cutouts = panels.compactMap { panel -> CGPath? in
            let frame = convert(panel.frame, from: parent)
            guard frame.intersects(bounds) else { return nil }
            let radius = min(panel.cornerRadius, frame.width / 2, frame.height / 2)
            // Round the whole panel: a panel that straddles the sidebar must
            // keep its actual corners rather than inventing them at the pane edge.
            return radius > 0
                ? CGPath(roundedRect: frame, cornerWidth: radius, cornerHeight: radius, transform: nil)
                : CGPath(rect: frame, transform: nil)
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        guard !cutouts.isEmpty else { layer.mask = nil; return }
        let mask = CAShapeLayer()
        mask.frame = layer.bounds
        mask.path = cutouts.reduce(CGPath(rect: layer.bounds, transform: nil)) { $0.subtracting($1) }
        layer.mask = mask
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        pointerPassThrough ? nil : super.hitTest(point)
    }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let modifiers = event.modifierFlags.intersection([.command, .control, .option, .shift])
        if modifiers == .command, event.charactersIgnoringModifiers?.lowercased() == "i",
           let responder = window?.firstResponder as? NSView, responder.isDescendant(of: self),
           !isHidden, !hasMarkedText(), let toggleInfo {
            if !event.isARepeat { toggleInfo() }
            return true
        }
        // Ghostty can handle a key equivalent before AppKit visits the menu.
        // Clipboard, Select All and text zoom belong to the terminal itself.
        if modifiers.contains(.command),
           let key = event.charactersIgnoringModifiers?.lowercased(),
           !["=", "+", "-", "0"].contains(key),
           modifiers != .command || !["c", "v", "a"].contains(key),
           !hasMarkedText(), NSApp.mainMenu?.performKeyEquivalent(with: event) == true {
            return true
        }
        return super.performKeyEquivalent(with: event)
    }

    override func scrollWheel(with event: NSEvent) {
        if let selectWindow, swipe.scroll(phase: event.phase, momentum: event.momentumPhase,
            inverted: event.isDirectionInvertedFromDevice, dx: event.scrollingDeltaX,
            dy: event.scrollingDeltaY, select: selectWindow) { return }
        super.scrollWheel(with: event)
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        sender.draggingPasteboard.canReadObject(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly:true]) ? .copy : []
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        guard let urls = sender.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly:true]) as? [URL],
              !urls.isEmpty, let dropped else { return false }
        dropped(urls)
        return true
    }
}

/// One retained surface per terminal. Coordinates come from the DOM element
/// inside that webview, not the window frame (which includes the title bar).
@MainActor
private final class Pane: NSObject, WKScriptMessageHandler, TerminalSurfaceOpenURLDelegate,
                          TerminalSurfaceClipboardConfirmationDelegate {
    weak var web: WKWebView?
    var surface: AppTerminalView?
    weak var notice: NSView?
    var session: InMemoryTerminalSession?
    var instance = ""
    var dropEpoch = 0
    var drops: Task<Void, Never>?
    private var requestedHidden = false
    private var modalBlocked = false

    func terminalDidRequestOpenURL(_ url: String, kind: TerminalOpenURLKind) {
        guard let surface, !surface.isHidden else { return }
        notify(["terminalLink": url], for: instance)
    }

    func terminalDidRequestClipboardConfirmation(_ request: TerminalClipboardConfirmationRequest) {
        request.respond(allow: request.kind == .paste)
    }

    private func displayNotice(_ message: String, id: Int) {
        notice?.removeFromSuperview()
        guard let surface, !message.isEmpty else { return }
        let toast = TerminalNoticeBox()
        let key = instance
        toast.dismiss = { [weak self] in self?.notify(["noticeDismissed": id], for: key) }
        toast.wantsLayer = true
        toast.boxType = .custom
        toast.fillColor = .windowBackgroundColor
        toast.borderColor = .separatorColor
        toast.cornerRadius = 8
        toast.translatesAutoresizingMaskIntoConstraints = false
        toast.setAccessibilityElement(false)
        let text = NSTextField(wrappingLabelWithString: message)
        text.font = .systemFont(ofSize: 13)
        text.maximumNumberOfLines = 3
        text.lineBreakMode = .byTruncatingTail
        text.translatesAutoresizingMaskIntoConstraints = false
        surface.addSubview(toast)
        toast.addSubview(text)
        NSLayoutConstraint.activate([
            toast.trailingAnchor.constraint(equalTo: surface.trailingAnchor, constant: -12),
            toast.bottomAnchor.constraint(equalTo: surface.bottomAnchor, constant: -16),
            toast.widthAnchor.constraint(lessThanOrEqualTo: surface.widthAnchor, multiplier: 0.8),
            text.leadingAnchor.constraint(equalTo: toast.leadingAnchor, constant: 12),
            text.trailingAnchor.constraint(equalTo: toast.trailingAnchor, constant: -12),
            text.topAnchor.constraint(equalTo: toast.topAnchor, constant: 8),
            text.bottomAnchor.constraint(equalTo: toast.bottomAnchor, constant: -8),
        ])
        self.notice = toast
    }

    func notify(_ data: [String: Any], for key: String) {
        guard key == instance, !key.isEmpty else { return }
        web?.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent('ghostty-input', {detail: {instance, data}}))",
            arguments: ["instance": key, "data": data], in: nil, in: .page,
            completionHandler: nil)
    }

    func close() {
        dropEpoch += 1
        instance = ""
        surface?.controller = nil
        surface?.removeFromSuperview()
        surface = nil
        session = nil
        requestedHidden = false
        modalBlocked = false
    }

    func drop(_ urls: [URL], in view: AppTerminalView, remote: Bool) {
        guard !view.isHidden, surface === view else { return }
        if !remote {
            let paths = urls.map(\.path)
            guard paths.allSatisfy({ $0.hasPrefix("/") && $0.rangeOfCharacter(from: .controlCharacters) == nil }) else { return }
            let words = paths.map { "'" + $0.replacingOccurrences(of: "'", with: "'\\''") + "'" }
            _ = view.paste(text: words.joined(separator: " "))
            return
        }
        let epoch = dropEpoch, key = instance, previous = drops
        drops = Task { [weak self] in
            await previous?.value
            guard let self, self.dropEpoch == epoch, let web = self.web else { return }
            @MainActor func send(_ op: String, _ name: String = "", _ data: String = "") async -> Bool {
                guard self.dropEpoch == epoch else { return false }
                let value = try? await web.callAsyncJavaScript(
                    "return await window.moomuxGhosttyDrop(instance, op, name, data, epoch)",
                    arguments:["instance":key, "op":op, "name":name, "data":data, "epoch":epoch], in:nil, contentWorld:.page)
                return value as? Bool == true
            }
            guard await send("begin") else { return }
            for url in urls {
                guard self.dropEpoch == epoch else { return }
                do {
                    let encoded = try await Task.detached {
                        let scoped = url.startAccessingSecurityScopedResource()
                        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                        let info = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
                        let limit = 32 * 1024 * 1024
                        guard info.isRegularFile == true else { throw CocoaError(.fileReadUnsupportedScheme) }
                        guard (info.fileSize ?? 0) <= limit else { throw CocoaError(.fileReadTooLarge) }
                        let handle = try FileHandle(forReadingFrom: url)
                        defer { try? handle.close() }
                        let data = try handle.read(upToCount: limit + 1) ?? Data()
                        guard data.count <= limit else { throw CocoaError(.fileReadTooLarge) }
                        return data.base64EncodedString()
                    }.value
                    guard await send("file", url.lastPathComponent, encoded) else { return }
                } catch {
                    guard await send("error", "\(url.lastPathComponent): \(error.localizedDescription)") else { return }
                }
            }
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let web,
              let body = message.body as? [String: Any],
              let key = body["instance"] as? String, let op = body["op"] as? String else { return }
        if op == "close" {
            if key == instance { close() }
            return
        }
        if op == "hide" || op == "show" {
            if key == instance {
                if op == "hide" {
                    dropEpoch += 1
                    (surface as? DropTerminalView)?.swipe = WindowSwipe()
                }
                requestedHidden = op == "hide"
                surface?.isHidden = requestedHidden || modalBlocked
                if op == "show", !modalBlocked { surface?.acquireProgrammaticFocus() }
            }
            return
        }
        if op == "modal" {
            if key == instance, let blocked = body["blocked"] as? Bool {
                modalBlocked = blocked
                if blocked {
                    dropEpoch += 1
                    (surface as? DropTerminalView)?.swipe = WindowSwipe()
                }
                surface?.isHidden = requestedHidden || modalBlocked
            }
            return
        }
        if op == "paste" {
            if key == instance, body["epoch"] == nil || body["epoch"] as? Int == dropEpoch, let surface, !surface.isHidden, let text = body["text"] as? String,
               text.rangeOfCharacter(from: .controlCharacters) == nil { _ = surface.paste(text: text) }
            return
        }
        if op == "notice" {
            if key == instance, let text = body["message"] as? String, let id = body["noticeID"] as? Int {
                displayNotice(text, id: id)
            }
            return
        }
        guard let viewportWidth = body["viewportWidth"] as? CGFloat,
              let viewportHeight = body["viewportHeight"] as? CGFloat,
              let parent = web.superview, let window = web.window else { return }
        // WKWebView manages its own scroll/content subviews. Keep the Metal
        // view beside it and convert from document points into its parent.
        // Current Preview lays out its toolbar inside the full web view.
        // Offset into the content layout rect only if WebKit actually
        // reports that smaller viewport; otherwise it clips the last rows.
        let content = web.convert(window.contentLayoutRect, from: nil).intersection(web.bounds)
        let usesContentLayout = abs(viewportWidth - content.width) < 1 &&
            abs(viewportHeight - content.height) < 1 &&
            abs(viewportHeight - web.bounds.height) >= 1
        let viewport = usesContentLayout ? content : web.bounds
        func frameInParent(_ rect: [String: Any], clipToViewport: Bool = true) -> NSRect? {
            guard let x = rect["x"] as? CGFloat, let y = rect["y"] as? CGFloat,
                  let width = rect["width"] as? CGFloat, let height = rect["height"] as? CGFloat else { return nil }
            let local = NSRect(x: viewport.minX + x,
                               y: web.isFlipped ? viewport.minY + y : viewport.maxY - y - height,
                               width: width, height: height)
            return web.convert(clipToViewport ? local.intersection(viewport) : local, to: parent)
        }
        if op == "occlusion" {
            if key == instance, let view = surface as? DropTerminalView, let rects = body["rects"] as? [[String: Any]] {
                let panels = rects.compactMap { rect -> (frame: NSRect, cornerRadius: CGFloat)? in
                    guard let frame = frameInParent(rect, clipToViewport: false) else { return nil }
                    let radius = rect["cornerRadius"] as? CGFloat ?? 0
                    return (frame, radius.isFinite ? max(0, radius) : 0)
                }
                view.setMenuOcclusions(panels, in: parent)
            }
            return
        }
        guard let frame = frameInParent(body) else { return }
        if op == "open" {
            close()
            instance = key
            let session = InMemoryTerminalSession(write: { [weak self] data in
                Task { @MainActor in self?.notify(["keys": Array(data)], for: key) }
            }, resize: { [weak self] viewport in
                // The AppKit resize delegate runs before Ghostty's I/O thread
                // reflows the grid. tmux can query that old grid and overwrite
                // the new PTY size. Forward the I/O thread's resize instead.
                DispatchQueue.main.async {
                    self?.notify(["cols": viewport.columns, "rows": viewport.rows], for: key)
                }
            }, suppressesPixelOnlyResizes: true)
            let view = DropTerminalView(frame: frame)
            // AppKit's Session menu validates against the focused pane instance.
            view.identifier = NSUserInterfaceItemIdentifier(key)
            view.viewportSession = session
            view.setAccessibilityElement(true)
            view.setAccessibilityRole(.textArea)
            view.setAccessibilityLabel("Terminal")
            view.toggleInfo = { [weak self] in self?.notify(["toggleInfo": true], for: key) }
            view.selectWindow = { [weak self] delta in
                self?.notify(["windowDelta": delta], for: key)
            }
            let remote = body["remote"] as? Bool == true
            view.registerForDraggedTypes([.fileURL])
            view.dropped = { [weak self, weak view] urls in
                guard let self, let view else { return }
                self.drop(urls, in: view, remote: remote)
            }
            view.delegate = self
            view.controller = ghosttyPreferences.controller
            view.configuration = TerminalSurfaceOptions(backend: .inMemory(session), resizeThrottleMilliseconds: 96)
            self.session = session
            surface = view
            parent.addSubview(view, positioned: .above, relativeTo: web)
            view.acquireProgrammaticFocus()
        } else if op == "layout", key == instance {
            surface?.frame = frame
        }
    }
}

@MainActor private final class Surfaces: NSObject, WKScriptMessageHandler {
    var panes: [String: Pane] = [:]
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any],
              let key = body["instance"] as? String else { return }
        if body["op"] as? String == "open" {
            panes[key]?.close()
            let pane = Pane()
            pane.web = message.webView
            panes[key] = pane
        }
        panes[key]?.userContentController(controller, didReceive: message)
        if body["op"] as? String == "close" { panes.removeValue(forKey: key) }
    }
}
@MainActor private let surfaces = Surfaces()
@MainActor private let ghosttyPreferences = GhosttyPreferences()

@_cdecl("moomux_ghostty_install")
@MainActor public func install(_ pointer: UnsafeRawPointer) {
    let web = Unmanaged<WKWebView>.fromOpaque(pointer).takeUnretainedValue()
    web.configuration.userContentController.add(surfaces, name: "moomuxGhostty")
    web.configuration.userContentController.addScriptMessageHandler(ghosttyPreferences, contentWorld: .page,
                                                                   name: "moomuxGhosttyPreferences")
}

@_cdecl("moomux_ghostty_receive")
@MainActor public func receive(_ key: UnsafePointer<CChar>, _ bytes: UnsafePointer<UInt8>, _ count: Int) {
    surfaces.panes[String(cString: key)]?.session?.receive(Data(bytes: bytes, count: count))
}
