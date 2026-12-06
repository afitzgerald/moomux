"""tests/demo_core.py on a free loopback port, with a switch for session 1's state.

    python3 -u waiting_core.py <trigger file>

Write a state (needs-input or working) to the trigger file to set session 1 to it. The core
prints "state:1:<state>" when it does. A file works on Windows, which has no SIGUSR1.
"""
import asyncio
from pathlib import Path
import sys
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tests"))
import demo_core  # noqa: E402

TRIGGER = Path(sys.argv[1])


def poll():
    while True:
        if TRIGGER.exists():
            state = TRIGGER.read_text().strip()
            TRIGGER.unlink()
            demo_core.VIEWS["1"]["state"] = state
            print(f"state:1:{state}", flush=True)
        time.sleep(0.2)


threading.Thread(target=poll, daemon=True).start()
asyncio.run(demo_core.main(None, False, None, port=0))
