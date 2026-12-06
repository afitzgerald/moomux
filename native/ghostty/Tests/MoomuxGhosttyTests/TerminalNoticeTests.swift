import AppKit
import Testing
@testable import MoomuxGhostty

@MainActor
@Test func noticeDismissesOnlyForASidewaysDrag() throws {
    let parent = NSView(frame: NSRect(x: 0, y: 0, width: 300, height: 300))
    let notice = TerminalNoticeBox(frame: NSRect(x: 150, y: 20, width: 100, height: 60))
    parent.addSubview(notice)
    #expect(notice.hitTest(NSPoint(x: 175, y: 40)) === notice)
    #expect(notice.hitTest(NSPoint(x: 75, y: 40)) == nil)

    var dismissals = 0
    notice.dismiss = { dismissals += 1 }
    func drag(to end: NSPoint) throws {
        let startEvent = try #require(NSEvent.mouseEvent(with: .leftMouseDown,
            location: NSPoint(x: 175, y: 40), modifierFlags: [], timestamp: 0,
            windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
        let endEvent = try #require(NSEvent.mouseEvent(with: .leftMouseUp,
            location: end, modifierFlags: [], timestamp: 0,
            windowNumber: 0, context: nil, eventNumber: 1, clickCount: 1, pressure: 0))
        notice.mouseDown(with: startEvent)
        notice.mouseUp(with: endEvent)
    }
    try drag(to: NSPoint(x: 175, y: 40))
    try drag(to: NSPoint(x: 180, y: 100))
    #expect(dismissals == 0)
    try drag(to: NSPoint(x: 100, y: 40))
    #expect(dismissals == 1)
}
