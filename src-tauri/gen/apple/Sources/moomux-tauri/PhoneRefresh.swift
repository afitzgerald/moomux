import Foundation
#if os(iOS)
import BackgroundTasks
import os
import UIKit
import UserNotifications
import WebKit
#endif

struct PhoneRefreshRow: Codable, Sendable {
    let id: String
    let name: String
    var waiting: Bool
    var archived: Bool
    // Absent from a row an older core or build wrote.
    var project: String? = nil
}

/// The native app's banner subtitle: the project, plus the computer's name once
/// more than one computer is saved (`Notifier.post`).
func phoneNoticeSubtitle(project: String?, computer: String, computerCount: Int) -> String {
    let project = project ?? ""
    guard computerCount > 1 else { return project }
    return project.isEmpty ? computer : "\(project) · \(computer)"
}

struct PhoneRefreshLedger {
    // Only shares survive relaunch; storing transitions would turn the first
    // snapshot of a cold background launch into a burst of stale banners.
    private(set) var shares: [String: Int]
    private var previous = [String: [String: PhoneRefreshRow]]()
    var total: Int { shares.values.reduce(0, +) }

    init(shares: [String: Int]) { self.shares = shares }

    static func identifier(_ host: String, _ session: String) -> String {
        // Encoded host has no separator, even if the session contains one.
        "phone-wait:" + Data(host.utf8).base64EncodedString() + ":" + session
    }

    mutating func keep(_ hosts: Set<String>) {
        shares = shares.filter { hosts.contains($0.key) }
        previous = previous.filter { hosts.contains($0.key) }
    }

    mutating func apply(_ host: String, _ rows: [PhoneRefreshRow]) -> (started: [PhoneRefreshRow], ended: [String]) {
        let old = previous[host] ?? [:]
        let now = Dictionary(rows.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
        previous[host] = now
        let visible = now.values.filter { $0.waiting && !$0.archived }
        shares[host] = visible.count
        return (visible.filter { old[$0.id]?.waiting == false },
                old.values.filter { $0.waiting && !$0.archived && (now[$0.id]?.waiting != true || now[$0.id]?.archived == true) }
                    .map { Self.identifier(host, $0.id) })
    }
}

struct PhoneNotice: Equatable {
    let host: String
    let session: String

    init?(_ identifier: String, saved: Set<String>) {
        let fields = identifier.split(separator: ":", maxSplits: 2, omittingEmptySubsequences: false)
        guard fields.count == 3, fields[0] == "phone-wait", !fields[2].isEmpty,
              let bytes = Data(base64Encoded: String(fields[1])),
              let host = String(data: bytes, encoding: .utf8), saved.contains(host) else { return nil }
        self.host = host
        session = String(fields[2])
    }

    static func present(_ identifier: String, saved: Set<String>, visible: String?) -> Bool {
        identifier != visible && PhoneNotice(identifier, saved: saved) != nil
    }

    static func respond(_ identifier: String, opened: Bool, saved: Set<String>, deliver: (PhoneNotice) -> Void) {
        guard opened, let notice = PhoneNotice(identifier, saved: saved) else { return }
        deliver(notice)
    }
}

// Cancellation drops queued hosts. A transport must itself be cancellable
// or bounded: a structured task group waits for its cancelled child.
@MainActor func pollPhones(_ hosts: [String], limit: Int = 3, timeout: Duration = .seconds(5),
                          read: @escaping @Sendable (String) async -> [PhoneRefreshRow]?,
                          accept: (String, [PhoneRefreshRow]) -> Bool) async -> Bool {
    await withTaskGroup(of: (String, [PhoneRefreshRow]?).self) { group in
        func enqueue(_ host: String) {
            group.addTask {
                let rows = await withTaskGroup(of: [PhoneRefreshRow]?.self) { race in
                    race.addTask { await read(host) }
                    race.addTask { try? await Task.sleep(for: timeout); return nil }
                    let first = await race.next()
                    race.cancelAll()
                    return first ?? nil
                }
                return (host, rows)
            }
        }
        var queue = hosts.makeIterator()
        for _ in 0..<limit { if let host = queue.next() { enqueue(host) } }
        var success = false
        for await (host, rows) in group {
            if Task.isCancelled { group.cancelAll(); break }
            if let rows, accept(host, rows) { success = true }
            if let host = queue.next() { enqueue(host) }
        }
        return success
    }
}

struct PhonePageWake {
    enum Activation: Equatable {
        case none, replaceBackgroundPage, probe(Int)
    }

    private var hasBeenActive = false
    private var coldBackgroundLaunch = false
    private(set) var replacingBackgroundPage = false
    private var revision = 0

    var canDeliverTap: Bool { hasBeenActive && !replacingBackgroundPage }

    mutating func backgroundRefreshDelivered() {
        if !hasBeenActive { coldBackgroundLaunch = true }
    }

    mutating func becameActive(hasPage: Bool, isLoading: Bool) -> Activation {
        hasBeenActive = true
        revision += 1
        defer { coldBackgroundLaunch = false }
        guard hasPage else { return .none }
        if coldBackgroundLaunch {
            replacingBackgroundPage = true
            return .replaceBackgroundPage
        }
        return isLoading || replacingBackgroundPage ? .none : .probe(revision)
    }

    mutating func pageChanged() { revision += 1 }

    mutating func foregroundReplacementFinished() { replacingBackgroundPage = false }

    func stillCurrent(_ probe: Int) -> Bool { revision == probe }
}

#if os(iOS)
private let refreshLog = Logger(subsystem: "app.moomux.Moomux", category: "background-refresh")

typealias PhoneReadReply = @convention(c) (UInt, UnsafePointer<UInt8>?, Int) -> Void
typealias PhoneRead = @convention(c) (UnsafePointer<CChar>, UInt, PhoneReadReply) -> Void
typealias PhoneTap = @convention(c) (UnsafePointer<UInt8>, Int, UnsafePointer<UInt8>, Int) -> Void

private final class PendingRead {
    let continuation: CheckedContinuation<[PhoneRefreshRow]?, Never>
    init(_ continuation: CheckedContinuation<[PhoneRefreshRow]?, Never>) { self.continuation = continuation }
}

// Expiration must answer the system immediately, even while an already
// opened read drains its four-second socket timeout.
@MainActor private final class RefreshCompletion {
    private var task: BGTask?
    init(_ task: BGTask) { self.task = task }
    func finish(_ success: Bool, reason: String = "poll finished") {
        guard let task else { return }
        refreshLog.notice("Background refresh completed: success=\(success, privacy: .public), reason=\(reason, privacy: .public)")
        task.setTaskCompleted(success: success)
        self.task = nil
    }
}

private func readHost(_ host: String, using readSnapshot: PhoneRead) async -> [PhoneRefreshRow]? {
    await withCheckedContinuation { continuation in
        let context = Unmanaged.passRetained(PendingRead(continuation)).toOpaque()
        host.withCString { name in
            readSnapshot(name, UInt(bitPattern: context)) { token, bytes, length in
                let pending = Unmanaged<PendingRead>.fromOpaque(UnsafeRawPointer(bitPattern: token)!).takeRetainedValue()
                let rows = bytes.flatMap { try? JSONDecoder().decode([PhoneRefreshRow].self, from: Data(bytes: $0, count: length)) }
                pending.continuation.resume(returning: rows)
            }
        }
    }
}

@MainActor private final class PhoneRefresh: NSObject, UNUserNotificationCenterDelegate {
    static let shared = PhoneRefresh()
    static let taskID = "app.moomux.Moomux.refresh"
    private let defaults = UserDefaults.standard
    private var hosts = Set(UserDefaults.standard.stringArray(forKey: "phoneRefreshHosts") ?? [])
    private var names = UserDefaults.standard.dictionary(forKey: "phoneRefreshNames") as? [String: String] ?? [:]
    private var ledger = PhoneRefreshLedger(shares: UserDefaults.standard.dictionary(forKey: "phoneRefreshShares") as? [String:Int] ?? [:])
    // An old poll must not overwrite a newer foreground tick or resurrect
    // a forgotten (even subsequently re-added) computer.
    private var revision = [String: UInt64]()
    private var serial: UInt64 = 0
    private var work: Task<Void, Never>?
    private var requestedAuthorization = false
    private weak var appPage: WKWebView?
    private var pageLoading: NSKeyValueObservation?
    private var pageWake = PhonePageWake()
    private var deferredTap: PhoneNotice?
    var visible: String?
    private var tapped: PhoneTap?

    func register(_ read: @escaping PhoneRead, tapped: @escaping PhoneTap) {
        self.tapped = tapped
        UNUserNotificationCenter.current().delegate = self
        let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.taskID, using: .main) { task in
            MainActor.assumeIsolated { self.run(task, read: read) }
        }
        if registered {
            refreshLog.notice("Background refresh handler registered")
        } else {
            refreshLog.error("Background refresh handler registration failed")
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { self.schedule() }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { self.reviveAppPage(); self.authorizeNotifications() }
        }
    }

    func registerPage(_ page: WKWebView) {
        appPage = page
        pageWake.pageChanged()
        pageWake.foregroundReplacementFinished()
        pageLoading = page.observe(\.isLoading) { [weak self] page, _ in
            MainActor.assumeIsolated {
                guard let self, self.appPage === page else { return }
                self.pageWake.pageChanged()
                guard self.pageWake.replacingBackgroundPage, !page.isLoading else { return }
                DispatchQueue.main.async { [weak page] in
                    // Replacing a provisional load can emit an intermediate
                    // "not loading" before WebKit starts the new navigation.
                    guard let page, self.appPage === page, !page.isLoading else { return }
                    self.pageWake.foregroundReplacementFinished()
                    self.deliverDeferredTap()
                }
            }
        }
        deliverDeferredTap()
    }

    private func reviveAppPage() {
        let page = appPage
        switch pageWake.becameActive(hasPage: page != nil, isLoading: page?.isLoading == true) {
        case .none:
            break
        case .replaceBackgroundPage:
            // A document built without a visible scene can answer JavaScript
            // even though the screen is blank. Replace it once on first activation.
            refreshLog.notice("Loading foreground UI after a background-only launch")
            if let page, !reload(page) { pageWake.foregroundReplacementFinished() }
        case .probe(let revision):
            if let page, canProbe(page) { probe(page, revision: revision) }
        }
        deliverDeferredTap()
    }

    private func canProbe(_ page: WKWebView) -> Bool {
        guard UIApplication.shared.applicationState == .active,
              let window = page.window, !window.isHidden else { return false }
        return window.rootViewController?.presentedViewController == nil
    }

    private func probe(_ page: WKWebView, revision: Int) {
        // An empty document answers readyState too. Wait for a frame with a laid-out
        // app surface. This checks WebKit layout, not the pixels presented by UIKit.
        var ready = false
        page.callAsyncJavaScript("""
            await new Promise(resolve => requestAnimationFrame(resolve));
            const box = document.querySelector('main')?.getBoundingClientRect();
            return !!box && box.width > 0 && box.height > 0;
            """, arguments: [:], in: nil, in: .page) { result in
                if case .success(let value) = result { ready = value as? Bool == true }
            }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak page] in
            // A host switch or settings import can finish a load while this
            // callback is pending. Never reload that newer document.
            guard !ready, let page, self.appPage === page, self.pageWake.stillCurrent(revision),
                  !page.isLoading, self.canProbe(page) else { return }
            refreshLog.error("No laid-out app frame after resume; reloading")
            _ = self.reload(page)
        }
    }

    private func reload(_ page: WKWebView) -> Bool {
        if page.url?.scheme == "tauri", page.backForwardList.currentItem != nil,
           page.reload() != nil { return true }
        return page.load(URLRequest(url: URL(string: "tauri://localhost")!)) != nil
    }

    private func deliverDeferredTap() {
        guard pageWake.canDeliverTap, let tap = deferredTap else { return }
        deferredTap = nil
        guard hosts.contains(tap.host) else { return }
        Array(tap.host.utf8).withUnsafeBufferPointer { host in
            Array(tap.session.utf8).withUnsafeBufferPointer { session in
                tapped?(host.baseAddress!, host.count, session.baseAddress!, session.count)
            }
        }
    }

    private func authorizeNotifications() {
        guard !requestedAuthorization else { return }
        requestedAuthorization = true
        Task {
            let center = UNUserNotificationCenter.current()
            do {
                if try await center.requestAuthorization(options: [.alert, .sound, .badge]) {
                    // A foreground Watch may have updated the ledger while the
                    // system prompt was open. Apply its current count now.
                    try? await center.setBadgeCount(ledger.total)
                }
            } catch {
                requestedAuthorization = false
            }
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse) async {
        let opened = response.actionIdentifier == UNNotificationDefaultActionIdentifier
        let identifier = response.notification.request.identifier
        await MainActor.run {
            PhoneNotice.respond(identifier, opened: opened, saved: hosts) { tap in
                // The background document must not claim a route that only
                // the foreground replacement can display.
                deferredTap = tap
                deliverDeferredTap()
            }
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
        willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        let identifier = notification.request.identifier
        return await MainActor.run {
            PhoneNotice.present(identifier, saved: hosts, visible: visible) ? [.banner, .list, .sound] : []
        }
    }

    private func schedule() {
        guard !hosts.isEmpty else { return }
        let request = BGAppRefreshTaskRequest(identifier: Self.taskID)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        BGTaskScheduler.shared.submitTaskRequest(request) { error in
            if let error = error as NSError? {
                refreshLog.error("Background refresh submission failed: \(error.domain, privacy: .public) code \(error.code, privacy: .public)")
            } else {
                refreshLog.notice("Background refresh request submitted")
            }
        }
    }

    private func run(_ task: BGTask, read: @escaping PhoneRead) {
        pageWake.backgroundRefreshDelivered()
        refreshLog.notice("Background refresh delivered; saved computer count: \(self.hosts.count, privacy: .public)")
        schedule()
        let completion = RefreshCompletion(task)
        guard work == nil else { completion.finish(false, reason: "poll already running"); return }
        let versions = revision
        let saved = hosts.sorted()
        var deadline: Task<Void, Never>?
        let poll = Task {
            let ok = await pollPhones(saved, read: { await readHost($0, using: read) }) { host, rows in
                guard self.hosts.contains(host), self.revision[host] == versions[host],
                      UIApplication.shared.applicationState != .active else { return false }
                self.apply(rows, host: host, background: true)
                return true
            }
            deadline?.cancel()
            self.work = nil
            completion.finish(ok && !Task.isCancelled)
        }
        work = poll
        deadline = Task {
            do { try await Task.sleep(for: .seconds(20)) } catch { return }
            poll.cancel()
            completion.finish(false, reason: "poll deadline exceeded")
        }
        task.expirationHandler = {
            poll.cancel()
            Task { @MainActor in completion.finish(false, reason: "expired by iOS") }
        }
    }

    func save(_ saved: [String], names renamed: [String: String]) {
        if names != renamed {
            names = renamed
            defaults.set(renamed, forKey: "phoneRefreshNames")
        }
        let next = Set(saved)
        guard hosts != next else { return }
        let removed = hosts.subtracting(next)
        for host in next.subtracting(hosts) { serial += 1; revision[host] = serial }
        for host in removed { revision.removeValue(forKey: host) }
        hosts = next
        defaults.set(saved, forKey: "phoneRefreshHosts")
        ledger.keep(next)
        persistBadge()
        if next.isEmpty {
            BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.taskID)
            refreshLog.notice("Background refresh cancellation requested after removing the last computer")
        }
        if !removed.isEmpty {
            let center = UNUserNotificationCenter.current()
            Task {
                let notifications = await center.deliveredNotifications()
                let prefixes = removed.subtracting(hosts).map { PhoneRefreshLedger.identifier($0, "") }
                let ids = notifications.map(\.request.identifier).filter { id in prefixes.contains { id.hasPrefix($0) } }
                center.removeDeliveredNotifications(withIdentifiers: ids)
            }
        }
    }

    func foreground(_ host: String, rows: [PhoneRefreshRow]) {
        guard hosts.contains(host), UIApplication.shared.applicationState == .active else { return }
        serial += 1
        revision[host] = serial
        apply(rows, host: host, background: false)
    }

    private func apply(_ rows: [PhoneRefreshRow], host: String, background: Bool) {
        let old = ledger.shares[host]
        let change = ledger.apply(host, rows)
        if old != ledger.shares[host] { persistBadge() }
        let center = UNUserNotificationCenter.current()
        if !change.ended.isEmpty { center.removeDeliveredNotifications(withIdentifiers: change.ended) }
        for row in change.started {
            let identifier = PhoneRefreshLedger.identifier(host, row.id)
            if !background && identifier == visible { continue }
            let content = UNMutableNotificationContent()
            content.title = row.name
            content.subtitle = phoneNoticeSubtitle(project: row.project, computer: names[host] ?? host,
                                                    computerCount: hosts.count)
            content.body = "needs input"
            content.sound = .default
            center.add(UNNotificationRequest(identifier: identifier,
                                             content: content, trigger: nil), withCompletionHandler: nil)
        }
    }

    private func persistBadge() {
        defaults.set(ledger.shares, forKey: "phoneRefreshShares")
        UNUserNotificationCenter.current().setBadgeCount(ledger.total, withCompletionHandler: nil)
    }
}

private struct PhoneHostSync: Decodable {
    let hosts: [String]
    let names: [String: String]?
}

@_cdecl("moomux_register_phone_refresh")
@MainActor func registerPhoneRefresh(_ read: @escaping PhoneRead, _ tapped: @escaping PhoneTap) {
    PhoneRefresh.shared.register(read, tapped: tapped)
}

@_cdecl("moomux_register_phone_page")
@MainActor func registerPhonePage(_ pointer: UnsafeRawPointer) {
    PhoneRefresh.shared.registerPage(Unmanaged<WKWebView>.fromOpaque(pointer).takeUnretainedValue())
}

@_cdecl("moomux_phone_visible")
func phoneVisible(_ bytes: UnsafePointer<UInt8>, _ length: Int) {
    let data = Data(bytes: bytes, count: length)
    let fields = try? JSONDecoder().decode([String].self, from: data)
    DispatchQueue.main.async {
        PhoneRefresh.shared.visible = fields.flatMap { $0.count == 2 ? PhoneRefreshLedger.identifier($0[0], $0[1]) : nil }
    }
}

@_cdecl("moomux_refresh_update")
func phoneRefreshUpdate(_ host: UnsafePointer<UInt8>?, _ hostLength: Int, _ bytes: UnsafePointer<UInt8>, _ length: Int) {
    let payload = Data(bytes: bytes, count: length)
    let name = host.map { String(decoding: UnsafeBufferPointer(start: $0, count: hostLength), as: UTF8.self) }
    DispatchQueue.main.async {
        if let name {
            if let rows = try? JSONDecoder().decode([PhoneRefreshRow].self, from: payload) {
                PhoneRefresh.shared.foreground(name, rows: rows)
            }
        } else if let sync = try? JSONDecoder().decode(PhoneHostSync.self, from: payload) {
            PhoneRefresh.shared.save(sync.hosts, names: sync.names ?? [:])
        }
    }
}
#endif
