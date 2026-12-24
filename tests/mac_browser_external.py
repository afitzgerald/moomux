"""Check the Mac browser's external opener with a redirected local page.

    python3 tests/mac_browser_external.py

Compiles a small native harness into .build/ and intercepts NSWorkspace.openURL so the
check does not open a tab in the user's own browser.
"""
from pathlib import Path
import subprocess

from browser_fixture import Site, serve


def main():
    output = Path(".build/mac-browser-external")
    output.parent.mkdir(exist_ok=True)
    subprocess.run(["xcrun", "clang", "-fobjc-arc", "-framework", "AppKit", "-framework", "WebKit",
                    "tests/mac_browser_external.m", "-o", str(output)], check=True)
    site = serve(0, Site)
    try:
        subprocess.run([str(output), f"http://localhost:{site.server_address[1]}/?set=A"], check=True,
                       timeout=30)
    finally:
        site.shutdown()


if __name__ == "__main__":
    main()
