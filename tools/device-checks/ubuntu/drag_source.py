"""A GTK window that offers one file URI as an X11 drag (text/uri-list), as a file manager does.

    python3 drag_source.py file:///path/to/file    # prints the window's centre as "x y"
"""
import sys

import gi

gi.require_version("Gdk", "3.0")
gi.require_version("Gtk", "3.0")
from gi.repository import Gdk, GLib, Gtk  # noqa: E402

URI = sys.argv[1]
X, Y, W, H = 1200, 100, 300, 200

window = Gtk.Window(title="drag source")
window.move(X, Y)
window.set_default_size(W, H)
box = Gtk.EventBox()
box.add(Gtk.Label(label="drag me"))
window.add(box)
box.drag_source_set(Gdk.ModifierType.BUTTON1_MASK, [], Gdk.DragAction.COPY)
box.drag_source_add_uri_targets()
box.connect("drag-data-get", lambda _w, _c, data, _i, _t: data.set_uris([URI]))
window.connect("destroy", Gtk.main_quit)
window.show_all()


def report():
    x, y = window.get_position()
    print(x + W // 2, y + H // 2, flush=True)
    return False


GLib.timeout_add(500, report)
Gtk.main()
