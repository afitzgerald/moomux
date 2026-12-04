import Foundation
import XCTest

private struct RefreshFailure: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

private struct RefreshSample: Decodable {
    struct Pending: Decodable {
        let identifier: String
        let kind: String
        let earliest: Double?
    }
    let nonce, stage: String
    let runID: String
    let host, error: String?
    let ok, fixtureOnly: Bool
    let hostCount: Int
    let pid: Int?
    let pending: [Pending]
    let sampledAt: Double
}

final class Refresh: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "app.moomux.Moomux")
    private let taskID = "app.moomux.Moomux.refresh"
    private var now: Double { Date().timeIntervalSince1970 }
    private var uptime: Double { ProcessInfo.processInfo.systemUptime }

    private func require(_ condition: Bool, _ reason: String) throws {
        guard condition else { throw RefreshFailure(reason) }
    }

    private func wait(_ reason: String, seconds: Double = 12, until ready: () -> Bool) throws {
        let deadline = uptime + seconds
        repeat {
            if ready() { return }
            Thread.sleep(forTimeInterval: 0.2)
        } while uptime < deadline
        throw RefreshFailure(reason)
    }

    private func sample(_ stage: String, host: String, runID: String, folder: URL,
                        accept: (RefreshSample) throws -> Bool) throws -> [String: Any] {
        let deadline = uptime + 60
        repeat {
            let sent = now
            let nonce = UUID().uuidString
            let request = ["runID": runID, "nonce": nonce, "stage": stage, "host": host]
            try JSONEncoder().encode(request).write(to: folder.appendingPathComponent("request.json"), options: .atomic)
            let responseURL = folder.appendingPathComponent("response.json")
            // Do not replace an unanswered request with another nonce: the
            // observer may still be collecting the device-side callback.
            var matched = false
            repeat {
                if let bytes = try? Data(contentsOf: responseURL),
                   let raw = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any],
                   raw["nonce"] as? String == nonce, raw["stage"] as? String == stage {
                    let reply = try JSONDecoder().decode(RefreshSample.self, from: bytes)
                    try require(reply.runID == runID, "Observer run mismatch")
                    try require(reply.host == nil || reply.host == host, "Observer host mismatch")
                    try require(reply.ok && reply.error == nil, "Observer could not sample \(stage)")
                    try require(reply.sampledAt.isFinite && reply.sampledAt >= sent - 2 && reply.sampledAt <= now + 2,
                                "Observer sample outside request interval")
                    try require(reply.hostCount >= 0 && (reply.pid ?? 0) > 0, "Invalid Preview PID or host count")
                    if try accept(reply) { return raw }
                    matched = true
                    break
                }
                Thread.sleep(forTimeInterval: 0.2)
            } while uptime < deadline
            if !matched { break }
            Thread.sleep(forTimeInterval: 0.5)
        } while uptime < deadline
        throw RefreshFailure("No qualifying fresh observer response for \(stage) within 60 seconds")
    }

    private var saveButton: XCUIElement { app.buttons["Save computer"] }
    private func actions(_ prefix: String) -> XCUIElementQuery {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", prefix + " "))
    }
    private func chooser() throws {
        if !saveButton.exists {
            let controls = app.buttons.matching(NSPredicate(format: "label == 'Choose computer'"))
            guard let trigger = controls.allElementsBoundByIndex.first(where: { $0.isHittable }) else {
                throw RefreshFailure("Cannot safely open the computer chooser")
            }
            trigger.tap()
        }
        try require(saveButton.waitForExistence(timeout: 5), "Computer chooser missing")
    }
    private func emptyChooser() throws {
        try chooser()
        try require(actions("Forget").count == 0 && actions("Rename").count == 0,
                    "Saved computers present; refusing to pair")
    }
    private func forget(_ label: String) throws {
        let question = app.staticTexts["Forget \(label)?"]
        if !question.exists {
            try chooser()
            let forget = app.buttons["Forget \(label)"]
            try require(actions("Forget").count == 1 && actions("Rename").count == 1 &&
                        app.buttons["Rename \(label)"].exists && app.buttons[label].exists && forget.isHittable,
                        "Chooser does not contain exactly the named fixture; refusing Forget")
            forget.tap()
        }
        let confirm = app.buttons.matching(NSPredicate(format: "label == 'Forget'"))
        try require(question.waitForExistence(timeout: 4) && confirm.count == 1 && confirm.element.isHittable,
                    "Forget confirmation does not identify the fixture")
        confirm.element.tap()
        try wait("Fixture did not return to an empty onboarding chooser") {
            self.saveButton.exists && !question.exists && self.actions("Forget").count == 0 &&
                self.actions("Rename").count == 0
        }
    }

    func testInstalledRefreshRequest() throws {
        let env = ProcessInfo.processInfo.environment
        guard env["DEVICE_REFRESH_PROBE"] == "1" else { throw XCTSkip("Refresh observer not enabled") }
        guard let runID = env["DEVICE_REFRESH_RUN"], UUID(uuidString: runID) != nil else {
            throw RefreshFailure("Missing refresh observer run UUID")
        }
        let documents = try FileManager.default.url(for: .documentDirectory, in: .userDomainMask,
                                                     appropriateFor: nil, create: true)
        let folder = documents.appendingPathComponent("refresh-probe", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let core = try RotationCore()
        defer { core.stop() }
        let url = try core.start()
        let port = try XCTUnwrap(core.listener.port?.rawValue)
        let host = port == 45876 ? "127.0.0.1" : "127.0.0.1:\(port)"
        let label = "\(core.name) (\(host))"
        var stages: [String: [String: Any]] = [:]
        app.activate()
        stages["baseline"] = try sample("baseline", host: host, runID: runID, folder: folder) { reply in
            try self.require(reply.hostCount == 0 && reply.pending.isEmpty,
                             "Baseline not empty; no pairing or cleanup authorized")
            return true
        }
        try emptyChooser()
        XCUIDevice.shared.system.open(url)
        try require(app.staticTexts["Connect to \(core.name)?"].waitForExistence(timeout: 10) &&
                    app.staticTexts[host].exists && app.buttons["Connect"].isHittable,
                    "Pairing prompt does not match the unique loopback fixture")
        // Once Connect is attempted, teardown may remove only this exact
        // fixture, including when a later observer response times out.
        var needsCleanup = true
        defer {
            if needsCleanup {
                app.activate()
                do { try forget(label) }
                catch { XCTFail("Fixture cleanup did not complete: \(error.localizedDescription)") }
            }
        }
        app.buttons["Connect"].tap()
        try require(app.buttons["\(core.name): needs-input"].waitForExistence(timeout: 20),
                    "Fixture Watch row missing")
        try wait("Core saw no Watch") { core.refreshCounts.watches > 0 }

        let pid = try XCTUnwrap(stages["baseline"]?["pid"] as? Int)
        try require(app.state == .runningForeground, "Preview not foreground before Home")
        let homeAt = now
        // Foreground another app so a transient system sheet cannot consume Home.
        XCUIApplication(bundleIdentifier: "com.apple.Preferences").activate()
        try wait("Preview did not enter background") {
            [.runningBackground, .runningBackgroundSuspended].contains(self.app.state)
        }
        app.activate()
        let resumedAt = now
        try require(app.state == .runningForeground, "Preview did not resume in the foreground")
        stages["paired"] = try sample("paired", host: host, runID: runID, folder: folder) { reply in
            try self.require(reply.pid == pid, "Preview relaunched instead of resuming")
            try self.require(reply.hostCount <= 1 && (reply.hostCount == 0 || reply.fixtureOnly),
                             "Unexpected saved host after pairing")
            guard reply.hostCount == 1 && !reply.pending.isEmpty else { return false }
            let matches = reply.pending.filter { $0.identifier == self.taskID }
            guard let request = matches.first else { return false }
            try self.require(matches.count == 1 && request.kind == "app-refresh",
                             "Wrong number or type of fixture refresh requests")
            guard let earliest = request.earliest, earliest.isFinite,
                  (homeAt + 895 ... resumedAt + 905).contains(earliest) else {
                throw RefreshFailure("Earliest date does not match the 15-minute background submission")
            }
            return true
        }
        try forget(label)
        needsCleanup = false
        stages["forgotten"] = try sample("forgotten", host: host, runID: runID, folder: folder) { reply in
            try self.require(reply.pid == pid, "Observer targeted a different Preview process after Forget")
            try self.require(reply.hostCount <= 1 && (reply.hostCount == 0 || reply.fixtureOnly),
                             "Unexpected saved host after Forget")
            return reply.hostCount == 0 && !reply.pending.contains { $0.identifier == self.taskID }
        }
        let counts = core.refreshCounts
        try require(counts.watches > 0 && counts.attaches == 0 && counts.inputBytes == 0,
                    "Unexpected private core traffic")
        let receipt: [String: Any] = ["runID": runID, "host": host, "identifier": taskID, "stages": stages,
                                      "homeAt": homeAt, "resumedAt": resumedAt, "pid": pid,
                                      "fixtureWatchCount": counts.watches, "attachCount": counts.attaches,
                                      "inputByteCount": counts.inputBytes]
        let data = try JSONSerialization.data(withJSONObject: receipt, options: [.prettyPrinted, .sortedKeys])
        let evidence = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        evidence.name = "physical-refresh-receipt"
        evidence.lifetime = .keepAlways
        add(evidence)
    }
}
