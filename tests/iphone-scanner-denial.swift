import AVFoundation
import UIKit

// A standalone simulator test host for the same PairingScan.begin used by Tauri.
// This host has no camera usage description and never calls AVFoundation for access.
@main final class ScanTestApp: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = ScanTestScene.self
        return configuration
    }
}

@MainActor final class ScanTestScene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var started = false

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        let window = UIWindow(windowScene: scene as! UIWindowScene)
        window.rootViewController = UIViewController()
        self.window = window
        window.makeKeyAndVisible()
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        guard !started else { return }
        started = true
        Task { await exercise(window!.rootViewController!) }
    }

    struct Reply: Codable {
        let text: String?
        let failed: Bool
    }

    private func exercise(_ presenter: UIViewController) async {
        var replies = [String: Reply]()
        var permissionReads = 0, requests = 0
        var supported = false
        var status = AVAuthorizationStatus.denied
        var pending: ((Bool) -> Void)?
        let camera = PairingCamera(isSupported: { supported }, authorization: {
            permissionReads += 1
            return status
        }, requestAccess: { completion in
            requests += 1
            precondition(pending == nil)
            pending = completion
        })
        func begin(_ key: String) {
            PairingScan.begin(from: presenter, camera: camera) { text, failed in
                precondition(replies[key] == nil, "duplicate completion for \(key)")
                precondition(presenter.presentedViewController == nil, "unexpected camera sheet")
                replies[key] = Reply(text: text, failed: failed)
            }
        }
        func checkError(_ key: String, _ text: String) {
            precondition(replies[key]?.failed == true && replies[key]?.text == text, "wrong reply for \(key)")
        }
        let denied = "Camera access is off. Allow camera access in Settings or enter the address manually."
        begin("unsupported")
        checkError("unsupported", "QR scanning is unavailable on this device. Enter the address manually.")
        precondition(permissionReads == 0 && requests == 0)
        supported = true
        begin("denied")
        checkError("denied", denied)
        status = .restricted
        begin("restricted")
        checkError("restricted", "Camera access is restricted. Enter the address manually.")
        precondition(permissionReads == 2 && requests == 0)

        status = .notDetermined
        begin("cancelled")
        let late = pending!
        pending = nil
        begin("busy")
        checkError("busy", "A scan is already in progress.")
        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        precondition(replies["cancelled"]?.failed == false && replies["cancelled"]?.text == nil)

        begin("declined")
        let decline = pending!
        pending = nil
        late(true)
        decline(false)
        // Let the production permission-completion dispatches drain in order.
        await withCheckedContinuation { ready in DispatchQueue.main.async { ready.resume() } }
        checkError("declined", denied)
        status = .denied
        begin("retry")
        checkError("retry", denied)
        precondition(permissionReads == 5 && requests == 2 && replies.count == 7)

        let result = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("scanner-replies.json")
        try! JSONEncoder().encode(replies).write(to: result, options: .atomic)
    }
}
