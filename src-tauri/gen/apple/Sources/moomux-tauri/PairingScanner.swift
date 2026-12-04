import AVFoundation
import UIKit
import VisionKit

typealias ScanReply = @convention(c) (
    UnsafeMutableRawPointer, UnsafePointer<UInt8>?, Int, Bool
) -> Void

// Tauri's with_webview runs on the main thread and lends its view controller.
@_cdecl("moomux_scan_pairing_qr")
@MainActor func scanPairingQR(
    controller: UnsafeMutableRawPointer,
    context: UnsafeMutableRawPointer,
    reply: @escaping ScanReply
) {
    let presenter = Unmanaged<UIViewController>.fromOpaque(controller).takeUnretainedValue()
    PairingScan.begin(from: presenter, camera: .system) { text, failed in
        guard let text else { reply(context, nil, 0, false); return }
        text.utf8CString.withUnsafeBufferPointer { buffer in
            reply(context, UnsafeRawPointer(buffer.baseAddress!).assumingMemoryBound(to: UInt8.self),
                  buffer.count - 1, failed)
        }
    }
}

@MainActor struct PairingCamera {
    let isSupported: () -> Bool
    let authorization: () -> AVAuthorizationStatus
    let requestAccess: (@escaping @Sendable (Bool) -> Void) -> Void

    static let system = PairingCamera(
        isSupported: { DataScannerViewController.isSupported },
        authorization: { AVCaptureDevice.authorizationStatus(for: .video) },
        requestAccess: { AVCaptureDevice.requestAccess(for: .video, completionHandler: $0) }
    )
}

@MainActor final class PairingScan: NSObject, DataScannerViewControllerDelegate,
    UIAdaptivePresentationControllerDelegate {
    typealias Completion = (String?, Bool) -> Void
    private static var current: PairingScan?
    private weak var presenter: UIViewController?
    private var completion: Completion?
    private var cameraAuthorized = false
    private var scanner: DataScannerViewController?
    private var sheet: UINavigationController?

    static func begin(from presenter: UIViewController, camera: PairingCamera, completion: @escaping Completion) {
        guard current == nil else { completion("A scan is already in progress.", true); return }
        guard camera.isSupported() else {
            completion("QR scanning is unavailable on this device. Enter the address manually.", true)
            return
        }
        guard presenter.viewIfLoaded?.window != nil, presenter.presentedViewController == nil,
              UIApplication.shared.applicationState == .active else {
            completion("Open the Computers screen and try scanning again.", true)
            return
        }
        let scan = PairingScan()
        current = scan
        scan.presenter = presenter
        scan.completion = completion
        let center = NotificationCenter.default
        center.addObserver(scan, selector: #selector(cancel),
                           name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(scan, selector: #selector(presentIfReady),
                           name: UIApplication.didBecomeActiveNotification, object: nil)
        switch camera.authorization() {
        case .authorized: scan.authorized(true)
        case .notDetermined:
            camera.requestAccess { [weak scan] granted in
                DispatchQueue.main.async { scan?.authorized(granted) }
            }
        case .restricted:
            scan.finish("Camera access is restricted. Enter the address manually.", failed: true)
        default: scan.authorized(false)
        }
    }

    private func authorized(_ granted: Bool) {
        guard granted else {
            finish("Camera access is off. Allow camera access in Settings or enter the address manually.", failed: true)
            return
        }
        cameraAuthorized = true
        presentIfReady()
    }

    @objc private func presentIfReady() {
        // The permission callback can precede activation after the system prompt.
        guard cameraAuthorized, completion != nil, sheet == nil,
              UIApplication.shared.applicationState == .active else { return }
        guard let presenter, presenter.viewIfLoaded?.window != nil, presenter.presentedViewController == nil,
              DataScannerViewController.isAvailable else {
            finish("The camera is unavailable. Try again or enter the address manually.", failed: true)
            return
        }
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])],
                                               isHighlightingEnabled: true)
        scanner.delegate = self
        scanner.title = "Scan pairing QR code"
        scanner.navigationItem.prompt = "Run moomux pair on your computer and scan the code."
        scanner.navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Enter address manually",
                                                                    style: .plain, target: self,
                                                                    action: #selector(cancel))
        scanner.navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel,
                                                                   target: self, action: #selector(cancel))
        let sheet = UINavigationController(rootViewController: scanner)
        sheet.modalPresentationStyle = .pageSheet
        sheet.presentationController?.delegate = self
        self.scanner = scanner
        self.sheet = sheet
        presenter.present(sheet, animated: false)
        guard sheet.presentingViewController != nil else {
            finish("Could not open the scanner. Try again.", failed: true)
            return
        }
        do { try scanner.startScanning() }
        catch { finish("Could not start the camera: \(error.localizedDescription)", failed: true) }
    }

    func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem],
                     allItems: [RecognizedItem]) {
        for case let .barcode(code) in items {
            guard let payload = code.payloadStringValue else { continue }
            finish(payload)
            return
        }
    }

    func dataScanner(_ scanner: DataScannerViewController,
                     becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) {
        finish("QR scanning stopped: \(error.localizedDescription)", failed: true)
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { cancel() }
    @objc private func cancel() { finish(nil) }

    private func finish(_ text: String?, failed: Bool = false) {
        guard let complete = completion else { return }
        completion = nil
        NotificationCenter.default.removeObserver(self)
        scanner?.delegate = nil
        scanner?.stopScanning()
        if sheet?.presentingViewController != nil { sheet?.dismiss(animated: false) }
        Self.current = nil
        complete(text, failed)
    }
}
