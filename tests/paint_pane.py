"""Private tmux fixture: one native 'a' key alternates a solid red/green screen."""
import os
import tty

tty.setraw(0)
green = False
while True:
    color = b"0;220;0" if green else b"220;0;0"
    os.write(1, b"\x1b[48;2;" + color + b"m\x1b[2J\x1b[H")
    while (key := os.read(0, 1)) != b"a":
        if not key:
            raise SystemExit
    green = not green
