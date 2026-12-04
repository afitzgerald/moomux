"""Key-bar byte-level checks for `python3 tests/mac_smoke.py --keybar`."""
import json
import time


def exercise(js, actions, trace, wait):
    def received():
        return b"".join(bytes.fromhex(line[6:]) for line in trace.read_text().splitlines()
                        if line.startswith("input:"))

    def press(name, hold=0):
        selector = json.dumps(f'.terminal-keybar button[data-key="{name}"]')
        coords = js(f"""const el = document.querySelector({selector});
            const r = el.getBoundingClientRect();
            const x = Math.floor(r.x + r.width/2), y = Math.floor(r.y + r.height/2);
            return el.contains(document.elementFromPoint(x, y)) ? {{x,y}} : null""")
        assert coords, f"{name} is not hittable"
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

    # Put a marker on the same serialized IPC input path *at* release. This
    # distinguishes a final legitimate timer tick from an extra release/click.
    js("""document.addEventListener('pointerup', () => {
        const data = new DataTransfer(); data.setData('text/plain', 'END');
        document.querySelector('.xterm-helper-textarea').dispatchEvent(
            new ClipboardEvent('paste', {bubbles:true, clipboardData:data}));
        }, {capture:true, once:true})""")
    press("Backspace", hold=1200)
    wait("release marker", lambda: b"END" in received())
    time.sleep(0.5)  # Watch for a leaked repeat timer.
    stream = received()
    assert stream.startswith(expected) and stream.endswith(b"END"), stream.hex()
    repeats = stream[len(expected):-3]
    assert len(repeats) >= 2 and repeats == b"\x7f" * len(repeats), stream.hex()
    print(f"PASS WKWebView key bar: Escape, Tab, CSI/SS3 arrows, single DEL, "
          f"{len(repeats)} held DELs and no input after release")
