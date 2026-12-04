import AppKit

@main enum SyntheticTrackpad {
    static func main() {
        var swipe = WindowSwipe()
        var steps: [Int] = []
        func sample(_ phase: NSEvent.Phase, _ x: Double, _ y: Double,
                    natural: Bool = true, momentum: NSEvent.Phase = []) -> Bool {
            swipe.scroll(phase: phase, momentum: momentum, inverted: natural, dx: x, dy: y) {
                steps.append($0)
            }
        }
        precondition(!sample([], -100, 0)) // ordinary wheel
        precondition(!sample(.began, -30, 16))
        precondition(!sample(.changed, -30, -16)) // unsigned vertical travel
        precondition(!sample(.ended, 0, 0))
        precondition(!sample([], -200, 0, momentum: .changed))
        precondition(!sample(.began, -59, 0))
        precondition(sample(.changed, -1, 0))
        precondition(sample(.changed, -60, 0))
        precondition(sample(.ended, 0, 0))
        precondition(sample([], -120, 0, momentum: .changed))
        precondition(!sample([], 100, 0))
        precondition(sample(.began, -60, 0, natural: false))
        precondition(steps == [1, -1])
        print("[1,-1]")
    }
}
