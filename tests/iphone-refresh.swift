import Foundation

// The iPhone's background refresh glue, on the Mac:
// swiftc -parse-as-library tests/iphone-refresh.swift src-tauri/gen/apple/Sources/moomux-tauri/PhoneRefresh.swift \
//   -o .build/iphone-refresh-test && .build/iphone-refresh-test
// tests/iphone_refresh.py covers the call into the Rust rules on the Simulator.
@main struct RefreshChecks {
    @MainActor static func main() async {
        checkPageWake()
        // The notification rules are Rust's (refresh_ledger.rs, cargo test). The banner only
        // carries its session back to the tap.
        let a = "alpha.invalid", b = "beta.invalid"
        let saved: Set<String> = [a, b]
        let info: [AnyHashable: Any] = ["host": b, "id": "x:one|two"]
        precondition(PhoneNotice(info, saved: saved) == PhoneNotice(info, saved: [b]))
        precondition(PhoneNotice(info, saved: saved)?.session == "x:one|two")
        precondition(PhoneNotice(info, saved: saved)?.host == b)
        precondition(PhoneNotice(info, saved: [a]) == nil && PhoneNotice([:], saved: saved) == nil)
        precondition(PhoneNotice(["host": a, "id": ""], saved: saved) == nil)
        var delivered = [PhoneNotice]()
        for (notice, opened) in [(["host": a, "id": "s"], false), ([:], true), (info, true)] as [([AnyHashable: Any], Bool)] {
            PhoneNotice.respond(notice, opened: opened, saved: saved) { delivered.append($0) }
        }
        precondition(delivered.count == 1 && delivered[0].host == b && delivered[0].session == "x:one|two")
        let poll = try! JSONDecoder().decode(PhonePoll.self, from: Data(#"{"post":[{"tag":"t","host":"h","id":"i","title":"T","subtitle":""}],"cancel":["c"],"waiting":2}"#.utf8))
        precondition(poll.post.map(\.tag) == ["t"] && poll.cancel == ["c"] && poll.waiting == 2)

        let fixture = PollFixture()
        var successes = [String]()
        let success = await pollPhones(["slow.invalid", a, b, "offline.invalid"], limit: 2,
                                       timeout: .milliseconds(60), read: { await fixture.read($0) }) {
            host, _ in successes.append(host); return true
        }
        let stats = await fixture.stats()
        precondition(success && Set(successes) == [a,b] && stats.0 == 2 && stats.1 == 0)
        let none = await pollPhones(["offline.invalid"], read: { _ in nil }) { _, _ in fatalError() }
        precondition(!none)
        let expiring = PollFixture()
        let run = Task {
            await pollPhones(["slow.invalid", "queued.invalid"], limit: 1,
                             read: { await expiring.read($0) }) { _, _ in fatalError("expired result was applied") }
        }
        await expiring.waitForFirstRead()
        run.cancel()
        let expired = await run.value
        let readCount = await expiring.readCount
        precondition(!expired && readCount == 1)
        print("PASS: tapped banner routes, Rust poll decoding, bounded concurrent timeout and partial success")
    }

    static func checkPageWake() {
        precondition(!PhonePageWake().neverShown, "A process that has not run background work is not ended")
        var wake = PhonePageWake()
        wake.backgroundRefreshDelivered()
        wake.backgroundRefreshDelivered()
        precondition(wake.neverShown, "End a background-only launch once its refresh is done")
        precondition(!wake.canDeliverTap)
        precondition(wake.becameActive(hasPage: true, isLoading: true) == .replaceBackgroundPage,
                     "Replace the background document even if its initial load is still pending")
        precondition(!wake.canDeliverTap, "Keep notification routes away from the outgoing document")
        precondition(!wake.neverShown, "Never end a process the user has opened")
        wake.pageChanged()
        precondition(wake.becameActive(hasPage: true, isLoading: true) == .none,
                     "A second activation must leave the foreground replacement load alone")
        wake.pageChanged()
        wake.foregroundReplacementFinished()
        precondition(wake.canDeliverTap)

        wake.backgroundRefreshDelivered()
        precondition(!wake.neverShown, "A refresh after the user has opened the app keeps the process")
        guard case .probe(let first) = wake.becameActive(hasPage: true, isLoading: false) else {
            fatalError("An ordinary resume should probe the existing document, even after a background refresh")
        }
        precondition(wake.stillCurrent(first))
        wake.pageChanged()
        wake.pageChanged()
        precondition(!wake.stillCurrent(first), "A completed navigation supersedes a pending probe")
        guard case .probe(let second) = wake.becameActive(hasPage: true, isLoading: false),
              case .probe = wake.becameActive(hasPage: true, isLoading: false) else {
            fatalError("Ordinary resumes must continue to probe")
        }
        precondition(!wake.stillCurrent(second), "A newer activation supersedes a pending probe")

        var latePage = PhonePageWake()
        latePage.backgroundRefreshDelivered()
        precondition(latePage.becameActive(hasPage: false, isLoading: false) == .none)
        latePage.pageChanged()
        precondition(latePage.becameActive(hasPage: true, isLoading: true) == .none,
                     "A page first registered in the foreground should keep its original load")
        print("PASS: background-only launch replaces one document, defers taps, and preserves ordinary resumes")
    }
}

actor PollFixture {
    var live = 0, peak = 0
    var readCount = 0
    var firstRead: CheckedContinuation<Void, Never>?
    func waitForFirstRead() async {
        if readCount == 0 { await withCheckedContinuation { firstRead = $0 } }
    }
    func read(_ host: String) async -> Data? {
        live += 1; peak = max(live, peak)
        readCount += 1
        firstRead?.resume()
        firstRead = nil
        defer { live -= 1 }
        do { try await Task.sleep(for: host == "slow.invalid" ? .seconds(30) : .milliseconds(2)) }
        catch { return nil }
        return host == "offline.invalid" ? nil : Data("{}".utf8)
    }
    func stats() -> (Int, Int) { (peak, live) }
}
