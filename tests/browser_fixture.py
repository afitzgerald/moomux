"""Host-side fixtures for the session-browser checks (android_browser.py, mac_browser.py).

A page that sets a cookie on ?set=X and reports the cookie it sees, and a stand-in for the
core's dev-server proxy on 127.0.0.1:45877: absolute-URI GET (Android's WebView) and CONNECT
tunnels (Apple's Network framework sends every request, plain http too, as CONNECT).
"""
import http.server
import socket
import threading
import time
import urllib.request

PROXY_PORT = 45877

# Sets the cookie, then moves to the bare page, so the URL a browser remembers only reads it.
PAGE = b"""<!doctype html><meta name=viewport content="width=device-width"><body style="font:28px sans-serif">
<script>
const set = new URLSearchParams(location.search).get("set");
if (set) {
  document.cookie = "who=" + set + "; max-age=86400; path=/";
  location.replace("/");
} else {
  const who = (document.cookie.match(/who=([^;]+)/) || [])[1] || "none";
  document.body.textContent = "cookie who = " + who;
  fetch("/report?who=" + who);
}
</script>"""


def wait(description, sample, matches=bool, timeout=15):
    """Sample until it matches, then return the value. The phones' browser checks share it."""
    deadline = time.monotonic() + timeout
    while True:
        value = sample()
        if matches(value):
            return value
        if time.monotonic() >= deadline:
            raise AssertionError(f"Expected {description}; got {value!r}")
        time.sleep(0.2)


def serve(port, handler):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


class Site(http.server.BaseHTTPRequestHandler):
    reports = []

    def do_GET(self):
        if self.path.startswith("/report?who="):
            Site.reports.append(self.path.split("=", 1)[1])
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(PAGE)))
        self.end_headers()
        self.wfile.write(PAGE)

    def log_message(self, *args):
        pass


class Proxy(http.server.BaseHTTPRequestHandler):
    # Every request line, so a check can prove which way the browser came.
    requests = []

    def do_GET(self):
        Proxy.requests.append(self.requestline)
        if not self.path.startswith("http://"):
            self.send_error(400)
            return
        headers = {k: v for k, v in self.headers.items() if k.lower() not in ("host", "proxy-connection")}
        with urllib.request.urlopen(urllib.request.Request(self.path, headers=headers), timeout=10) as reply:
            body = reply.read()
            self.send_response(reply.status)
            for key, value in reply.getheaders():
                if key.lower() not in ("connection", "content-length", "transfer-encoding"):
                    self.send_header(key, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_CONNECT(self):
        Proxy.requests.append(self.requestline)
        host, _, port = self.path.rpartition(":")
        # Like the core: names resolve on this computer, so localhost is the host's loopback.
        upstream = socket.create_connection((host.strip("[]"), int(port)), timeout=10)
        self.send_response(200, "Connection established")
        self.end_headers()
        self.close_connection = True

        def pipe(source, target):
            try:
                while data := source.recv(65536):
                    target.sendall(data)
            except OSError:
                pass
            finally:
                for end in (source, target):
                    try:
                        end.shutdown(socket.SHUT_RDWR)
                    except OSError:
                        pass

        back = threading.Thread(target=pipe, args=(upstream, self.connection), daemon=True)
        back.start()
        pipe(self.connection, upstream)
        back.join()
        upstream.close()

    def log_message(self, *args):
        pass
