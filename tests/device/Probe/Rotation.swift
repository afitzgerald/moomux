import XCTest
import UIKit

final class Rotation: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "app.moomux.Moomux")
    var defects: [String] = []
    var fixtureSelected = false
    var bar: XCUIElement { app.otherElements["Terminal keys"] }
    let keys = ["Ctrl", "Send Escape", "Send Tab", "Shift", "Arrow Pad", "Snippets", "Paste", "Attach", "Alt", "Hide Keyboard"]

    func scrollBar(toEnd: Bool) {
        let leading = bar.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.5))
        let trailing = bar.coordinate(withNormalizedOffset: CGVector(dx: 0.78, dy: 0.5))
        (toEnd ? trailing : leading).press(forDuration: 0, thenDragTo: toEnd ? leading : trailing)
    }

    func capture(_ name: String) {
        let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        image.name = name; image.lifetime = .keepAlways; add(image)
    }

    override func tearDown() {
        if fixtureSelected && app.state == .runningForeground && (testRun?.failureCount ?? 0) > 0 {
            capture("failure")
            print("FAILURE TREE\n\(app.debugDescription)")
        }
        super.tearDown()
    }

    func verifyKeys(_ phase: String) {
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
        XCTAssertTrue(app.keys["k"].isHittable, "software keyboard must accept taps")
        let screen = app.frame, keyboardBox = keyboard.frame
        let main = app.otherElements.matching(NSPredicate(format:"label == 'main'")).firstMatch
        XCTAssertTrue(main.exists)
        let contentBottom = min(main.frame.maxY, keyboardBox.minY)
        capture(phase)
        var misses: [String] = []
        for label in keys {
            let controls = ["Ctrl", "Shift", "Alt"].contains(label) ? bar.switches : bar.buttons
            let key = controls.matching(NSPredicate(format: "label == %@", label)).firstMatch
            guard key.exists else { misses.append("missing: \(label)"); continue }
            if label == "Attach" || label == "Alt" {
                if !key.isHittable { scrollBar(toEnd: true) }
            }
            let frame = key.frame, hit = key.isHittable
            print("GEOMETRY \(phase) \(label): \(frame) hittable=\(hit) keyboard=\(keyboardBox)")
            if !hit || frame.isEmpty || !screen.contains(frame) || frame.maxY > contentBottom {
                misses.append(label)
            }
        }
        if !bar.switches["Ctrl"].isHittable { scrollBar(toEnd: false) }
        if !misses.isEmpty { defects.append("\(phase) clipped or not hittable (bottom \(contentBottom)): \(misses)") }
    }

    // Wait for actual UI state, including the 300 ms single-tap timer and
    // keyboard animation. Existence alone is insufficient for the open state.
    func waitFor(_ state: @escaping () -> Bool) -> Bool {
        let predicate = NSPredicate { _, _ in state() }
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: nil)
        return XCTWaiter.wait(for: [expectation], timeout: 5) == .completed
    }

    func checkMenu(_ name: String, evidence: String, children: [XCUIElement]) {
        let trigger = bar.buttons[name]
        XCTAssertTrue(trigger.isHittable)
        XCTAssertTrue(children.allSatisfy { !$0.exists }, "\(name) already open")
        trigger.tap()
        XCTAssertTrue(waitFor { children.allSatisfy { $0.exists && $0.isHittable } },
                      "\(name) failed to show \(evidence)")
        capture("open-\(name)")
        XCTAssertTrue(trigger.isHittable, "\(name) cannot be closed via its trigger")
        trigger.tap()
        XCTAssertTrue(waitFor { children.allSatisfy { !$0.exists } }, "\(name) remained open")
        print("TAPCHECK \(name): \(evidence) appeared and disappeared")
    }

    func checkKeyboard() {
        let printable = app.keyboards.keys["k"]
        let hide = bar.buttons["Hide Keyboard"], show = bar.buttons["Show Keyboard"]
        XCTAssertTrue(hide.isHittable && printable.exists && printable.isHittable)
        hide.tap()
        XCTAssertTrue(waitFor {
            show.exists && show.isHittable && !hide.exists && (!printable.exists || !printable.isHittable)
        }, "Hide must dismiss the native typing keys and change the toggle")
        capture("keyboard-hidden")
        show.tap()
        XCTAssertTrue(waitFor {
            hide.exists && hide.isHittable && !show.exists && printable.exists && printable.isHittable
        }, "Show must restore a hittable native printable key and change the toggle")
        print("TAPCHECK Keyboard: printable key hidden then restored")
    }

    func checkScrollableMenu(_ name: String, group: String, first: String, last: String) {
        let menu = app.otherElements["main"].otherElements[group]
        let trigger = bar.buttons[name]
        XCTAssertFalse(menu.exists)
        XCTAssertTrue(trigger.isHittable)
        trigger.tap()
        let top = menu.buttons[first]
        XCTAssertTrue(waitFor {
            guard menu.exists, menu.buttons[last].exists, top.exists, top.isHittable else { return false }
            let visible = menu.frame.intersection(self.app.otherElements["main"].frame)
                .intersection(self.app.frame)
            let center = CGPoint(x: top.frame.midX, y: top.frame.midY)
            let keyboard = self.app.keyboards.firstMatch
            return visible.contains(center) && (!keyboard.exists || !keyboard.frame.contains(center))
        }, "\(group) must expose a hittable \(first) center inside its viewport")
        print("MENU \(group) viewport=\(menu.frame) first=\(first):\(top.frame) last=\(last):\(menu.buttons[last].frame)")
        capture("open-\(name)")
        XCTAssertTrue(trigger.isHittable)
        trigger.tap()
        XCTAssertTrue(waitFor { !menu.exists }, "\(group) remained open")
        print("TAPCHECK \(name): \(first) in \(group) appeared and disappeared")
    }

    func tapPaste() {
        // The app's Copy control previously copied only the fixture's output.
        let trigger = bar.buttons["Paste"]
        XCTAssertTrue(trigger.isHittable)
        trigger.tap()
    }

    func checkAttachmentPicker() {
        let trigger = bar.buttons["Attach"]
        let files = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", "Choose Files")).firstMatch
        XCTAssertTrue(trigger.isHittable)
        trigger.tap()
        XCTAssertTrue(waitFor { files.exists && files.isHittable },
                      "One paperclip tap must open the system attachment menu")
        capture("open-Attach")
        files.tap()
        let cancel = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", "Cancel")).firstMatch
        XCTAssertTrue(waitFor { cancel.exists && cancel.isHittable }, "Files must open its system picker")
        cancel.tap()
        XCTAssertTrue(waitFor { !files.exists && trigger.isEnabled && self.app.keyboards.keys["k"].isHittable },
                      "Cancellation must re-enable Attach and restore the native typing keys")
    }

    func testInstalledRotation() throws {
        continueAfterFailure = false
        let core = try RotationCore()
        defer { core.stop() }
        let url = try core.start(), name = core.name
        let device = XCUIDevice.shared
        let previous = device.orientation
        defer { if previous.isPortrait || previous.isLandscape { device.orientation = previous } }
        device.orientation = .portrait
        app.activate()
        app.open(url)
        XCTAssertTrue(app.staticTexts["Connect to \(name)?"].waitForExistence(timeout: 20))
        let connect = app.buttons["Connect"]
        XCTAssertTrue(connect.waitForExistence(timeout: 25)); connect.tap()
        let row = app.buttons["\(name): needs-input"]
        XCTAssertTrue(row.waitForExistence(timeout: 25)); row.tap()
        XCTAssertTrue(app.buttons["Send Escape"].waitForExistence(timeout: 10))
        fixtureSelected = true
        if !app.keys["k"].isHittable {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35)).tap()
        }
        let tutorial = app.buttons["Continue"]
        if tutorial.exists && tutorial.isHittable && !app.keys["k"].isHittable {
            capture("keyboard-onboarding")
            tutorial.tap()
        }
        verifyKeys("portrait")
        // The private echo pane draws only the fixture word and places its
        // cursor inside it. Long-press that cell, then use Preview's own Copy.
        let cursor = app.textViews["Terminal input"]
        XCTAssertTrue(cursor.exists)
        cursor.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.5)).press(forDuration:0.7)
        let copy = app.buttons["Copy"]
        XCTAssertTrue(copy.waitForExistence(timeout:4) && copy.isHittable)
        let before = UIPasteboard.general.changeCount
        copy.tap()
        XCTAssertTrue(waitFor { UIPasteboard.general.changeCount != before && !copy.exists })
        let fixtureChange = UIPasteboard.general.changeCount
        app.keys["k"].tap()
        device.orientation = .landscapeLeft
        XCTAssertGreaterThan(app.frame.width, app.frame.height)
        verifyKeys("landscape")
        XCTAssertEqual(bar.buttons.count + bar.switches.count, keys.count)
        bar.buttons["Send Escape"].tap()
        bar.buttons["Send Tab"].tap()
        let main = app.otherElements["main"]
        let arrowPad = bar.buttons["Arrow Pad"]
        arrowPad.tap()
        for label in ["Left Arrow", "Down Arrow", "Up Arrow", "Right Arrow", "Backspace"] {
            main.buttons[label].tap()
        }
        bar.switches["Ctrl"].tap(); main.buttons["Up Arrow"].tap()
        bar.switches["Shift"].tap(); main.buttons["Left Arrow"].tap()
        if !bar.switches["Alt"].isHittable { scrollBar(toEnd: true) }
        bar.switches["Alt"].tap(); main.buttons["Right Arrow"].tap()
        arrowPad.tap()
        let permission = addUIInterruptionMonitor(withDescription: "Fixture paste consent") { alert in
            let allow = alert.buttons["Allow Paste"]
            guard allow.exists, allow.isHittable else { return false }
            allow.tap()
            return true
        }
        defer { removeUIInterruptionMonitor(permission) }
        XCTAssertEqual(UIPasteboard.general.changeCount,fixtureChange,"Clipboard changed since fixture Copy; refusing paste")
        tapPaste()
        checkScrollableMenu("Snippets", group: "Snippets", first: "/clear", last: "Edit Snippets…")
        checkAttachmentPicker()
        checkMenu("Arrow Pad", evidence: "Move Arrow Pad", children: [main.buttons["Move Arrow Pad"]])
        checkKeyboard()
        app.keys["x"].tap()
        device.orientation = .portrait
        verifyKeys("restored")
        app.keys["k"].tap()
        XCTAssertTrue(waitFor { core.receivedFinalMarker })
        core.verify()
        XCTAssertEqual(defects, [])
    }
}
