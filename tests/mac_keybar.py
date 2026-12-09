"""Key-bar byte-level checks for `python3 tests/mac_smoke.py --keybar`."""
import json
import time


def exercise(js, actions, trace, wait):
    def received():
        return b"".join(bytes.fromhex(line[6:]) for line in trace.read_text().splitlines()
                        if line.startswith("input:"))

    def press(name, hold=0):
        selector = json.dumps(f'.terminal-keybar button[data-key="{name}"]')
        def probe():
            coords = js(f"""const el = document.querySelector({selector});
            const r = el.getBoundingClientRect();
            const x = Math.floor(r.x + r.width/2), y = Math.floor(r.y + r.height/2);
            const top = document.elementFromPoint(x, y);
            return el.contains(top) ? {{x,y}} : {{covered: top?.outerHTML.slice(0, 200), x, y}}""")
            return coords if "covered" not in coords else None
        # A toast or a layout still settling after the resize can cover the key for a moment.
        coords = wait(f"{name} is hittable", probe)
        actions([{"type": "pointerMove", "duration": 0, **coords},
                 {"type": "pointerDown", "button": 0},
                 {"type": "pause", "duration": hold},
                 {"type": "pointerUp", "button": 0}])

    arrows = [("ArrowUp", b"A"), ("ArrowDown", b"B"),
              ("ArrowLeft", b"D"), ("ArrowRight", b"C")]
    expected = b"\x1b"
    press("Escape")
    for key, suffix in arrows:
        press(key)
        expected += b"\x1b[" + suffix
    press("Tab")
    expected += b"\t"
    wait("DECCKM parsed by xterm", lambda: js(
        "return document.querySelector('#terminal').textContent.includes('Application cursor mode')"))
    for key, suffix in arrows:
        press(key)
        expected += b"\x1bO" + suffix
    press("Backspace")
    expected += b"\x7f"
    wait("tap bytes", lambda: len(received()) >= len(expected))
    assert received() == expected, received().hex()

    for key, sequence in [("Backspace", b"\x7f"), ("ArrowUp", b"\x1bOA"),
                          ("Escape", b"\x1b"), ("Tab", b"\t")]:
        # Put a marker on the same IPC input path at release, before a click
        # can send an extra key.
        js("""document.addEventListener('pointerup', () => {
            const data = new DataTransfer(); data.setData('text/plain', 'END');
            document.querySelector('.xterm-helper-textarea').dispatchEvent(
                new ClipboardEvent('paste', {bubbles:true, clipboardData:data}));
            }, {capture:true, once:true})""")
        press(key, hold=800)
        wait(f"{key} release marker", lambda: b"END" in received()[len(expected):])
        time.sleep(0.5)  # Watch for a leaked repeat timer.
        stream = received()
        assert stream.startswith(expected) and stream.endswith(b"END"), stream.hex()
        repeats = stream[len(expected):-3]
        count = len(repeats) // len(sequence)
        assert count >= 2 and repeats == sequence * count, (key, stream.hex())
        expected = stream
    print("PASS WKWebView key bar: exact tap bytes, held Backspace, Arrow Up, Escape and Tab, "
          "and no input after release")
