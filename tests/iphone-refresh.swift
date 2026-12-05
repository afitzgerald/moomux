import Foundation

@main struct RefreshChecks {
    @MainActor static func main() async {
        checkPageWake()
        let a = "alpha.invalid", b = "beta.invalid"
        let waiting = PhoneRefreshRow(id: "same|id", name: "Trial", waiting: true, archived: false)
        var working = waiting
        working.waiting = false
        var archived = waiting
        archived.archived = true
        var ledger = PhoneRefreshLedger(shares: [a: 2, b: 4])
        precondition(ledger.total == 6)
        precondition(phoneNoticeSubtitle(project: "web", computer: "Studio", computerCount: 1) == "web")
        precondition(phoneNoticeSubtitle(project: "web", computer: "Studio", computerCount: 2) == "web · Studio")
        precondition(phoneNoticeSubtitle(project: nil, computer: "Studio", computerCount: 2) == "Studio")
        precondition(ledger.apply(a, [waiting]).started.isEmpty && ledger.total == 5)
        precondition(ledger.apply(b, [working]).started.isEmpty && ledger.total == 1)
        let idB = PhoneRefreshLedger.identifier(b, waiting.id)
        let idA = PhoneRefreshLedger.identifier(a, waiting.id)
        precondition(idA != idB)
        let saved: Set<String> = [a, b]
        let splitID = PhoneRefreshLedger.identifier(b, "x:one|two")
        precondition(PhoneNotice(splitID, saved: saved)?.session == "x:one|two")
        precondition(PhoneNotice(idB, saved: saved)?.host == b)
        precondition(PhoneNotice(idB, saved: [a]) == nil && PhoneNotice("unrelated", saved: saved) == nil)
        precondition(!PhoneNotice.present(idA, saved: saved, visible: idA))
        precondition(PhoneNotice.present(idB, saved: saved, visible: idA))
        precondition(PhoneNotice.present(idA, saved: saved, visible: nil))
        var delivered = [PhoneNotice]()
        for (identifier, opened) in [(idA, false), ("unrelated", true), (idB, true)] {
            PhoneNotice.respond(identifier, opened: opened, saved: saved) { delivered.append($0) }
        }
        precondition(delivered.count == 1 && delivered[0].host == b && delivered[0].session == waiting.id)
        precondition(ledger.apply(b, [waiting]).started.map(\.id) == [waiting.id])
        precondition(ledger.apply(b, [waiting]).started.isEmpty && ledger.total == 2)
        precondition(ledger.apply(a, [archived]).ended == [idA] && ledger.total == 1)
        precondition(ledger.apply(a, [waiting]).started.isEmpty && ledger.total == 2)
        precondition(ledger.apply(b, []).ended == [idB] && ledger.total == 1)
        ledger.keep([b])
        precondition(ledger.total == 0 && ledger.apply(a, [waiting]).started.isEmpty)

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
        print("PASS: cold seeds, independent host/session transitions, badge shares, archive/forget, bounded concurrent timeout and partial success")
    }

    static func checkPageWake() {
        var wake = PhonePageWake()
        wake.backgroundRefreshDelivered()
        wake.backgroundRefreshDelivered()
        precondition(!wake.canDeliverTap)
        precondition(wake.becameActive(hasPage: true, isLoading: true) == .replaceBackgroundPage,
                     "Replace the background document even if its initial load is still pending")
        precondition(!wake.canDeliverTap, "Keep notification routes away from the outgoing document")
        wake.pageChanged()
        precondition(wake.becameActive(hasPage: true, isLoading: true) == .none,
                     "A second activation must leave the foreground replacement load alone")
        wake.pageChanged()
        wake.foregroundReplacementFinished()
        precondition(wake.canDeliverTap)

        wake.backgroundRefreshDelivered()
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
    func read(_ host: String) async -> [PhoneRefreshRow]? {
        live += 1; peak = max(live, peak)
        readCount += 1
        firstRead?.resume()
        firstRead = nil
        defer { live -= 1 }
        do { try await Task.sleep(for: host == "slow.invalid" ? .seconds(30) : .milliseconds(2)) }
        catch { return nil }
        return host == "offline.invalid" ? nil : []
    }
    func stats() -> (Int, Int) { (peak, live) }
}
