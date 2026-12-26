"""Run the same Chat journey on a disposable iPhone simulator or Android emulator.

Use a fresh install. See CONTRIBUTING.md for setup. A browser viewport cannot
tell us whether the OS intercepts a tap or where the software keyboard types.
"""
import argparse
from contextlib import ExitStack
import json
from pathlib import Path
import re
import subprocess

from android_terminal import Emulator, wait_for_keyboard
from iphone_computers import Phone, SESSION, fixture, launch_fixture
from iphone_sticky_keyboard import wait_for_keyboard as wait_for_iphone_keyboard


def capture_android(phone, path, *labels):
    def bounds():
        return {label: phone.wait_for(label) for label in labels}

    # Opening the keyboard moves the controls. Only sample a frame if
    # the labels stayed in place across the screenshot.
    before = bounds()
    for _ in range(3):
        path.write_bytes(phone.run("exec-out", "screencap", "-p"))
        if not labels:
            return
        after = bounds()
        if before == after:
            break
        before = after
    else:
        raise AssertionError(f"Controls kept moving during {path}")

    # Older Android WebViews drop declarations using AccentColor. Measure
    # the dominant fill under each label, away from the system keyboard.
    from PIL import Image

    with Image.open(path) as screenshot:
        for label, rect in after.items():
            region = screenshot.crop(rect).convert("RGB")
            _, fill = max(region.getcolors(region.width * region.height))
            assert max(fill) - min(fill) >= 8, f"{label!r} lost its accent in {path}: {fill}"


def exercise(phone, core, scratch):
    def type_text(text):
        if isinstance(phone, Phone):
            phone.axe("type", text)
        else:
            wait_for_keyboard(phone, True)
            phone.run("shell", "input", "text", text.replace(" ", "%s"))
            phone.wait_for(text)

    def shot(name, *accents):
        path = scratch / (name + ".png")
        if isinstance(phone, Phone):
            subprocess.run(["xcrun", "simctl", "io", phone.udid, "screenshot",
                            "--display=primary", path], check=True)
        else:
            capture_android(phone, path, *accents)

    def calls(lines, method):
        return [entry.get("args") for line in lines if line.startswith("rpc:")
                and (entry := json.loads(line[4:]))["method"] == method]

    def find(text):
        phone.tap("Find in chat")
        type_text(text)

    def open_chat(name):
        phone.tap(f"Actions for {name}")
        phone.tap("Open in Chat")

    try:
        open_chat(SESSION.rsplit(": ", 1)[0])
        phone.tap("Other…")
        type_text("Amber")
        phone.tap("Other…")
        shot("answer", "Other…", "Answer")
        find("preview")
        shot("find", "Which accent suits this preview?")
        phone.wait_for("Go to message")
        assert not calls(core.log.read_text().splitlines(), "ConversationHistory")
        phone.tap("Search earlier")
        history = [{"id": "0", "before": "colors-recent"}, {"id": "0", "before": "colors-older"}]
        core.expect("two earlier pages after Search earlier", lambda lines: calls(lines, "ConversationHistory") == history)
        # AXe exposes the link as a control even when it omits message text.
        phone.wait_for("Earlier preview notes")
        if not isinstance(phone, Phone):
            phone.wait_for("1 of 2")
        shot("earlier")
        # Use the actual labeled control, including its center. A tap near
        # the edge can pass even if the system bar owns the rest of it.
        phone.tap("Go to message")
        phone.tap("Answer")
        core.expect("the original answer without the search text", lambda lines:
                    calls(lines, "SendText") == [{"id": "0", "key": "3", "text": "Amber"}])
        if not isinstance(phone, Phone):
            # The core sees SendText before the WebView replaces the input
            # and dismisses the keyboard. Wait for the visible reply.
            phone.wait_for("Color saved.")
            wait_for_keyboard(phone, False)
        phone.tap("‹ Sessions")
        open_chat("Review uploads")
        core.expect("an initial read", lambda lines: bool(calls(lines, "CodexMessages")))
        # AXe exposes the button on iPhone. Android also exposes the explanation.
        phone.wait_for("Refresh messages" if isinstance(phone, Phone) else "Moomux can’t confirm where to send replies.")
        shot("read-only")
        before = len(calls(core.log.read_text().splitlines(), "CodexMessages"))
        phone.tap("Refresh messages")
        core.expect("refresh and recovery after a lost reply", lambda lines:
                    len(calls(lines, "CodexMessages")) >= max(3, before + 1))
        # Only the recovered page contains "checked". AXe exposes web
        # controls but not message text. A matching result enables Go.
        if isinstance(phone, Phone):
            find("checked")
            phone.tap("Go to message")
            snapshot, _ = phone.wait_for("Message")
            assert "Go to message" not in phone.controls(snapshot)
        else:
            phone.wait_for("Both files checked.")
        shot("reader")
        find("checksum")
        if not isinstance(phone, Phone):
            phone.wait_for("No matches")
        assert calls(core.log.read_text().splitlines(), "ConversationHistory") == history
        phone.tap("Search earlier")
        history.append({"id": "1", "before": "uploads-recent", "work": True})
        core.expect("one earlier Codex page", lambda lines: calls(lines, "ConversationHistory") == history)
        phone.wait_for("Archive checksum")
        if not isinstance(phone, Phone):
            phone.wait_for("1 of 1")
        shot("codex-earlier")
        phone.tap("Go to message")
        assert not calls(core.log.read_text().splitlines(), "SendCodexReply")
        # Android omits the accessible name of an empty web textarea.
        composer = "Message" if isinstance(phone, Phone) else "chat-message"
        phone.tap(composer)
        type_text("Recheck")
        phone.tap("Send")
        first_reply = {"id": "1", "thread": "uploads", "token": "checked", "prompt": "Recheck"}
        core.expect("one reply on the verified thread", lambda lines: calls(lines, "SendCodexReply") == [first_reply])
        follow_up = "Prioritize checksums."
        phone.tap(composer)
        type_text(follow_up)
        if not isinstance(phone, Phone):
            phone.wait_for("Adds to the current reply.")
        phone.wait_for("Send")
        assert not calls(core.log.read_text().splitlines(), "SteerChatTurn")
        shot("active-follow-up")
        phone.tap("Send")
        steered = [{"id": "1", "thread": "uploads", "token": "steer-checked", "prompt": follow_up}]
        core.expect("one follow-up on the active turn", lambda lines: calls(lines, "SteerChatTurn") == steered)
        if isinstance(phone, Phone):
            find("prioritized")
            phone.tap("Go to message")
        else:
            phone.wait_for("Checksums prioritized.")
        phone.wait_for("Answer here")
        phone.tap(composer)
        type_text("Summarize")
        lines = core.log.read_text().splitlines()
        assert not calls(lines, "OpenChatQuestion") and not calls(lines, "AnswerChatQuestion")
        shot("question-offer", "Answer here")
        phone.tap("Answer here")
        opened = [{"id": "1", "thread": "uploads", "token": "question-album"}]
        core.expect("one explicit question preview", lambda lines: calls(lines, "OpenChatQuestion") == opened)
        if not isinstance(phone, Phone):
            phone.wait_for("Which album?")
        phone.wait_for("Trips")
        shot("question")
        phone.tap("Trips")
        answered = [{"id": "1", "thread": "uploads", "token": "album-trips"}]
        core.expect("one answer with the selected option token", lambda lines:
                    calls(lines, "AnswerChatQuestion") == answered)
        phone.wait_for("Stop")
        phone.tap(composer)
        keyboard = wait_for_iphone_keyboard if isinstance(phone, Phone) else wait_for_keyboard
        keyboard(phone, True)
        # AXe exposes Stop on iPhone. Android also exposes the status text.
        if not isinstance(phone, Phone):
            reply = phone.wait_for("Trips selected.")
            status = phone.wait_for("Waiting for approval")
            assert 0 < reply[1] < reply[3] <= status[1], (reply, status)
        shot("waiting")
        phone.tap("Stop")
        stop_args = [{"id": "1", "thread": "uploads", "token": "stop-checked"}]
        core.expect("one stop on the verified turn", lambda lines: calls(lines, "StopChatTurn") == stop_args)
        if isinstance(phone, Phone):
            find("verified")
            phone.tap("Go to message")
            snapshot, _ = phone.wait_for("Message")
            assert "Stop" not in phone.controls(snapshot)
        else:
            phone.wait_for("I verified the first file.")
        shot("reply")
        second_reply = {"id": "1", "thread": "uploads", "token": "finished", "prompt": "Summarize"}
        replies = [first_reply, second_reply]
        phone.tap("Send")
        core.expect("the preserved draft on the newly verified thread", lambda lines: calls(lines, "SendCodexReply") == replies)
        lines = core.log.read_text().splitlines()
        assert calls(lines, "ConversationHistory") == history
        assert calls(lines, "SendCodexReply") == replies
        assert calls(lines, "SteerChatTurn") == steered
        assert calls(lines, "OpenChatQuestion") == opened
        assert calls(lines, "AnswerChatQuestion") == answered
        assert calls(lines, "StopChatTurn") == stop_args
        assert all(args["id"] == "1" and args["check_reply"] and args["work"] is True and args["check_actions"] == ["stop", "question", "steer"]
                   for args in calls(lines, "CodexMessages"))
        assert len(calls(lines, "SendText")) == 1
        assert calls(lines, "SendKeys") == [{"id": "0", "keys": ["Down", "Down"]}]
        for method in ("SendPrompt", "Interrupt", "Attach", "AttachExisting"):
            assert not calls(lines, method), method
        assert not any(line.startswith("input:") for line in lines)
    except Exception:
        shot("failure")
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    device = parser.add_mutually_exclusive_group(required=True)
    device.add_argument("--udid", help="throwaway iPhone simulator")
    device.add_argument("--serial", help="throwaway Android emulator")
    parser.add_argument("--adb", default="adb")
    args = parser.parse_args()
    if args.serial and not re.fullmatch(r"emulator-\d+", args.serial):
        parser.error("Use a disposable emulator serial")
    scratch = Path(".build/chat") / ("iphone" if args.udid else "android")
    scratch.mkdir(parents=True, exist_ok=True)
    with fixture("127.0.0.1", "core", scratch, port=0, chat=True) as core, ExitStack() as cleanup:
        port = re.search(r"^port:(\d+)$", core.log.read_text(), re.MULTILINE)[1]
        if args.udid:
            phone = Phone(args.udid)
            launch_fixture(phone, core, f"127.0.0.1:{port}")
        else:
            phone = Emulator(args.adb, args.serial)
            phone.connect(port, cleanup)
        exercise(phone, core, scratch)
    print(f"Chat passed. Screenshots in {scratch}")


if __name__ == "__main__":
    main()
