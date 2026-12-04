import AppKit
import ScreenCaptureKit

// Read compositor display timestamps, rather than timing delivery to this
// process (or treating a terminal parser callback as a displayed frame).
final class Frames: NSObject, SCStreamOutput {
    private let lock = NSLock()
    private var last: (green: Bool, ticks: UInt64)?

    func current() -> (green: Bool, ticks: UInt64)? {
        lock.lock()
        defer { lock.unlock() }
        return last
    }

    func next(after ticks: UInt64) async throws -> (green: Bool, ticks: UInt64) {
        let deadline = ContinuousClock.now + .seconds(3)
        while ContinuousClock.now < deadline {
            if let frame = current(), frame.ticks > ticks { return frame }
            try await Task.sleep(nanoseconds: 1_000_000)
        }
        throw NSError(domain: ticks == 0 ? "No initial colored frame" : "No color change after posting key", code: 1)
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard let info = (CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false)
                  as? [[SCStreamFrameInfo: Any]])?.first,
              info[.status] as? Int == SCFrameStatus.complete.rawValue,
              let ticks = info[.displayTime] as? UInt64,
              let image = sample.imageBuffer else { return }
        CVPixelBufferLockBaseAddress(image, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(image, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(image) else { return }
        let offset = CVPixelBufferGetHeight(image)/2 * CVPixelBufferGetBytesPerRow(image)
                   + (CVPixelBufferGetWidth(image)*3/4)*4
        let pixel = base.advanced(by: offset).assumingMemoryBound(to: UInt8.self)
        let red = Int(pixel[2]), green = Int(pixel[1])
        guard abs(red-green) > 75 else { return }
        lock.lock()
        defer { lock.unlock() }
        if last?.green != (green > red) {
            last = (green > red, ticks)
        }
    }
}

@main struct Benchmark {
    @MainActor static func main() async throws {
        _ = NSApplication.shared
        let pid = Int32(CommandLine.arguments[1])!
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        guard let window = content.windows.first(where: {
            $0.owningApplication?.processID == pid && $0.windowLayer == 0
        }) else { fatalError("Preview window missing") }
        let config = SCStreamConfiguration()
        config.width = Int(window.frame.width)
        config.height = Int(window.frame.height)
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.minimumFrameInterval = CMTime(value: 1, timescale: 120)
        config.showsCursor = false
        let stream = SCStream(filter: SCContentFilter(desktopIndependentWindow: window), configuration: config, delegate: nil)
        let frames = Frames()
        try stream.addStreamOutput(frames, type: .screen, sampleHandlerQueue: DispatchQueue(label: "paint.frames"))
        try await stream.startCapture()
        _ = try await frames.next(after: 0)
        // Focus the terminal as a user would, outside the timed interval.
        let location = CGPoint(x: window.frame.minX + window.frame.width * 0.75, y: window.frame.midY)
        for type in [CGEventType.leftMouseDown, .leftMouseUp] {
            CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: location,
                    mouseButton: .left)?.postToPid(pid)
        }
        var clock = mach_timebase_info_data_t()
        mach_timebase_info(&clock)
        let source = CGEventSource(stateID: .hidSystemState)
        for i in 0..<36 {
            // Vary phase relative to display refresh rather than posting every
            // keystroke immediately after the last compositor callback.
            try await Task.sleep(nanoseconds: UInt64(45 + (i*13)%31)*1_000_000)
            let before = frames.current()!
            let down = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true)!
            let up = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false)!
            let start = mach_absolute_time()
            down.postToPid(pid)
            up.postToPid(pid)
            let after = try await frames.next(after: before.ticks)
            guard before.green != after.green, after.ticks >= start
            else { fatalError("No matching post-key compositor frame at sample \(i)") }
            if i >= 4 {
                let ms = Double(after.ticks-start)*Double(clock.numer)/Double(clock.denom)/1e6
                print(String(format: "%.4f", ms))
            }
        }
        try await stream.stopCapture()
    }
}
