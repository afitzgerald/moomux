import AppKit
import CWindowSwipe

/// Only finger phases start a gesture. Once switched, swallow its remaining
/// movement (including momentum) so the newly selected window doesn't scroll.
struct WindowSwipe {
    private var state = MoomuxWindowSwipe()

    mutating func scroll(phase: NSEvent.Phase, momentum: NSEvent.Phase,
                         inverted: Bool, dx: Double, dy: Double,
                         select: (Int) -> Void) -> Bool {
        var delta: Int32 = 0
        let consumed = MoomuxScroll(&state, phase, momentum, inverted, dx, dy, &delta)
        if delta != 0 { select(Int(delta)) }
        return consumed
    }
}
