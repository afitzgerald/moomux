import Foundation
#if os(iOS)
import BackgroundTasks
import os
import UIKit
import UserNotifications
import WebKit
#endif

// The notification rules are shared Rust (refresh_ledger.rs, phone_refresh.rs). This file
// only schedules the background poll and posts what the rules return.

/// What the rules ask the phone to do (`refresh_ledger::Poll`).
struct PhonePoll: Decodable {
    struct Post: Decodable {
        let tag: String
        let host: String
        let id: String
        let title: String
        let subtitle: String
    }
    let post: [Post]
    let cancel: [String]
    let waiting: Int
}

/// A tapped banner's session. The banner carries it in `userInfo`.
struct PhoneNotice: Equatable {
    let host: String
    let session: String

    init?(_ info: [AnyHashable: Any], saved: Set<String>) {
        guard let host = info["host"] as? String, let session = info["id"] as? String,
              !session.isEmpty, saved.contains(host) else { return nil }
        self.host = host
        self.session = session
    }

    static func respond(_ info: [AnyHashable: Any], opened: Bool, saved: Set<String>, deliver: (PhoneNotice) -> Void) {
        guard opened, let notice = PhoneNotice(info, saved: saved) else { return }
        deliver(notice)
    }
}

// Cancellation drops queued hosts. A transport must itself be cancellable
// or bounded: a structured task group waits for its cancelled child.
@MainActor func pollPhones(_ hosts: [String], limit: Int = 3, timeout: Duration = .seconds(5),
                          read: @escaping @Sendable (String) async -> Data?,
                          accept: (String, Data) -> Bool) async -> Bool {
    await withTaskGroup(of: (String, Data?).self) { group in
        func enqueue(_ host: String) {
            group.addTask {
                let rows = await withTaskGroup(of: Data?.self) { race in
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

    /// iOS launched this process only for background work and it was never on screen.
    var neverShown: Bool { coldBackgroundLaunch && !hasBeenActive }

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
typealias PhoneApply = @convention(c) (UnsafePointer<CChar>, UnsafePointer<UInt8>, Int) -> Bool
typealias PhoneOnScreen = @convention(c) (Bool) -> Void
typealias PhoneTap = @convention(c) (UnsafePointer<UInt8>, Int, UnsafePointer<UInt8>, Int) -> Void

private final class PendingRead {
    let continuation: CheckedContinuation<Data?, Never>
    init(_ continuation: CheckedContinuation<Data?, Never>) { self.continuation = continuation }
}

// Expiration must answer the system immediately, even while an already
// opened read drains its four-second socket timeout.
@MainActor private final class RefreshCompletion {
    private var task: BGTask?
    private let finished: () -> Void
    init(_ task: BGTask, finished: @escaping () -> Void) { self.task = task; self.finished = finished }
    func finish(_ success: Bool, reason: String = "poll finished") {
        guard let task else { return }
        refreshLog.notice("Background refresh completed: success=\(success, privacy: .public), reason=\(reason, privacy: .public)")
        task.setTaskCompleted(success: success)
        self.task = nil
        finished()
    }
}

// Rust's read is opaque here: it goes back to Rust's apply as it came.
private func readHost(_ host: String, using readSnapshot: PhoneRead) async -> Data? {
    await withCheckedContinuation { continuation in
        let context = Unmanaged.passRetained(PendingRead(continuation)).toOpaque()
        host.withCString { name in
            readSnapshot(name, UInt(bitPattern: context)) { token, bytes, length in
                let pending = Unmanaged<PendingRead>.fromOpaque(UnsafeRawPointer(bitPattern: token)!).takeRetainedValue()
                pending.continuation.resume(returning: bytes.map { Data(bytes: $0, count: length) })
            }
        }
    }
}

@MainActor private final class PhoneRefresh: NSObject, UNUserNotificationCenterDelegate {
    static let shared = PhoneRefresh()
    static let taskID = "app.moomux.Moomux.refresh"
    private let defaults = UserDefaults.standard
    private var hosts = Set(UserDefaults.standard.stringArray(forKey: "phoneRefreshHosts") ?? [])
    // The badge as the rules last counted it.
    private var waiting = 0
    private var work: Task<Void, Never>?
    private var requestedAuthorization = false
    private weak var appPage: WKWebView?
    private var pageLoading: NSKeyValueObservation?
    private var pageWake = PhonePageWake()
    private var deferredTap: PhoneNotice?
    private var tapped: PhoneTap?

    func register(_ read: @escaping PhoneRead, apply: @escaping PhoneApply, onScreen: @escaping PhoneOnScreen,
                  tapped: @escaping PhoneTap) {
        self.tapped = tapped
        UNUserNotificationCenter.current().delegate = self
        let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.taskID, using: .main) { task in
            MainActor.assumeIsolated { self.run(task, read: read, apply: apply) }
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
            onScreen(true)
            MainActor.assumeIsolated { self.reviveAppPage(); self.authorizeNotifications() }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { _ in
            onScreen(false)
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
                    try? await center.setBadgeCount(waiting)
                }
            } catch {
                requestedAuthorization = false
            }
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse) async {
        let opened = response.actionIdentifier == UNNotificationDefaultActionIdentifier
        let info = response.notification.request.content.userInfo
        await MainActor.run {
            PhoneNotice.respond(info, opened: opened, saved: hosts) { tap in
                // The background document must not claim a route that only
                // the foreground replacement can display.
                deferredTap = tap
                deliverDeferredTap()
            }
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
        willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        // The rules already left out the session on screen.
        let info = notification.request.content.userInfo
        return await MainActor.run {
            PhoneNotice(info, saved: hosts) != nil ? [.banner, .list, .sound] : []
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

    private func run(_ task: BGTask, read: @escaping PhoneRead, apply: @escaping PhoneApply) {
        pageWake.backgroundRefreshDelivered()
        refreshLog.notice("Background refresh delivered; saved computer count: \(self.hosts.count, privacy: .public)")
        schedule()
        let completion = RefreshCompletion(task) { [weak self] in self?.endIfNeverShown() }
        guard work == nil else { completion.finish(false, reason: "poll already running"); return }
        let saved = hosts.sorted()
        var deadline: Task<Void, Never>?
        let poll = Task {
            let ok = await pollPhones(saved, read: { await readHost($0, using: read) }) { host, read in
                // Rust drops a read of a forgotten computer, or one seen in the foreground since.
                guard UIApplication.shared.applicationState != .active else { return false }
                return read.withUnsafeBytes { bytes in
                    guard let base = bytes.bindMemory(to: UInt8.self).baseAddress else { return false }
                    return host.withCString { apply($0, base, bytes.count) }
                }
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

    // A process that iOS launched only for this refresh builds its page with no screen. On
    // device that page stayed black when opened, even after a reload (2026-12-11), while a
    // fresh launch drew fine. So end such a process once its work is done: the next open
    // starts fresh. The delay lets the notification and badge requests reach the system.
    private func endIfNeverShown() {
        guard pageWake.neverShown else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            guard self.pageWake.neverShown, UIApplication.shared.applicationState == .background else { return }
            refreshLog.notice("Ending a background-only launch so the next open starts fresh")
            exit(0)
        }
    }

    func save(_ saved: [String]) {
        let next = Set(saved)
        guard hosts != next else { return }
        hosts = next
        defaults.set(saved, forKey: "phoneRefreshHosts")
        if next.isEmpty {
            BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.taskID)
            refreshLog.notice("Background refresh cancellation requested after removing the last computer")
        }
    }

    func post(_ poll: PhonePoll) {
        let center = UNUserNotificationCenter.current()
        if !poll.cancel.isEmpty { center.removeDeliveredNotifications(withIdentifiers: poll.cancel) }
        for item in poll.post {
            let content = UNMutableNotificationContent()
            content.title = item.title
            content.subtitle = item.subtitle
            content.body = "needs input"
            content.sound = .default
            content.userInfo = ["host": item.host, "id": item.id]
            center.add(UNNotificationRequest(identifier: item.tag, content: content, trigger: nil),
                       withCompletionHandler: nil)
        }
        refreshLog.notice("Notifications: \(poll.post.count, privacy: .public) posted, \(poll.cancel.count, privacy: .public) cancelled, \(poll.waiting, privacy: .public) waiting")
        waiting = poll.waiting
        center.setBadgeCount(poll.waiting, withCompletionHandler: nil)
    }
}

@_cdecl("moomux_register_phone_refresh")
@MainActor func registerPhoneRefresh(_ read: @escaping PhoneRead, _ apply: @escaping PhoneApply,
                                     _ onScreen: @escaping PhoneOnScreen, _ tapped: @escaping PhoneTap) {
    PhoneRefresh.shared.register(read, apply: apply, onScreen: onScreen, tapped: tapped)
}

@_cdecl("moomux_register_phone_page")
@MainActor func registerPhonePage(_ pointer: UnsafeRawPointer) {
    PhoneRefresh.shared.registerPage(Unmanaged<WKWebView>.fromOpaque(pointer).takeUnretainedValue())
}

@_cdecl("moomux_refresh_hosts")
func phoneRefreshHosts(_ bytes: UnsafePointer<UInt8>, _ length: Int) {
    let hosts = try? JSONDecoder().decode([String].self, from: Data(bytes: bytes, count: length))
    DispatchQueue.main.async { if let hosts { PhoneRefresh.shared.save(hosts) } }
}

@_cdecl("moomux_refresh_post")
func phoneRefreshPost(_ bytes: UnsafePointer<UInt8>, _ length: Int) {
    let poll = try? JSONDecoder().decode(PhonePoll.self, from: Data(bytes: bytes, count: length))
    DispatchQueue.main.async { if let poll { PhoneRefresh.shared.post(poll) } }
}
#endif
