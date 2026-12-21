"""Tiny local HTTP server that fakes several websites for SiteSort end-to-end tests.

Hostnames (site-a.test, cdn.test, ...) are mapped to 127.0.0.1 inside the browser via
the `network.dns.localDomains` pref, so nothing leaves the machine.
"""
import base64
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = 8765

# 1x1 transparent PNG
PNG_1PX = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)

HITS = {}  # path -> count, for asserting how often a URL was fetched
HITS_LOCK = threading.Lock()


def body_of(size, seed=b"x"):
    return (seed * (size // len(seed) + 1))[:size]


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):  # keep test output quiet
        pass

    def _count(self):
        with HITS_LOCK:
            key = f"{self.command} {self.headers.get('Host', '').split(':')[0]}{urllib.parse.urlparse(self.path).path}"
            HITS[key] = HITS.get(key, 0) + 1

    def _send(self, status, body=b"", ctype="application/octet-stream", headers=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_POST(self):
        self._count()
        url = urllib.parse.urlparse(self.path)
        length = int(self.headers.get("Content-Length") or 0)
        self.rfile.read(length)
        if url.path == "/post-download":
            self._send(200, b"POSTED-CONTENT", "text/csv",
                       {"Content-Disposition": 'attachment; filename="report-post.csv"'})
        else:
            self._send(404, b"nope", "text/plain")

    def do_GET(self):
        self._count()
        url = urllib.parse.urlparse(self.path)
        q = dict(urllib.parse.parse_qsl(url.query))
        path = url.path

        if path == "/ping":
            return self._send(200, b"ok", "text/plain")

        if path == "/page":
            # Generic page whose links are injected by the tests.
            html = b"<!doctype html><html><head><meta charset='utf-8'><title>test page</title></head><body><h1>page</h1></body></html>"
            return self._send(200, html, "text/html; charset=utf-8")

        if path.startswith("/file/"):
            name = urllib.parse.unquote(path[len("/file/"):])
            size = int(q.get("size", "2048"))
            ctype = q.get("type", "application/octet-stream")
            headers = {}
            if q.get("cd", "1") == "1":
                fname = q.get("fname", name)
                # RFC 5987 so unicode names survive
                headers["Content-Disposition"] = (
                    f"attachment; filename=\"{fname.encode('ascii', 'replace').decode()}\"; "
                    f"filename*=UTF-8''{urllib.parse.quote(fname)}"
                )
            if q.get("cache"):
                headers["Cache-Control"] = "max-age=3600"
            return self._send(200, body_of(size, name.encode("utf-8")[:8] or b"x"), ctype, headers)

        if path.startswith("/png/"):
            name = urllib.parse.unquote(path[len("/png/"):])
            headers = {"Cache-Control": "max-age=3600"}
            if q.get("cd", "1") == "1":
                headers["Content-Disposition"] = f'attachment; filename="{name}"'
            return self._send(200, PNG_1PX, "image/png", headers)

        if path.startswith("/slow/"):
            name = path[len("/slow/"):]
            size = int(q.get("size", str(512 * 1024)))
            secs = float(q.get("secs", "3"))
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(size))
            self.send_header("Content-Disposition", f'attachment; filename="{name}"')
            self.end_headers()
            chunks = 20
            chunk = body_of(size // chunks)
            sent = 0
            try:
                for i in range(chunks):
                    part = chunk if i < chunks - 1 else body_of(size - sent)
                    self.wfile.write(part)
                    self.wfile.flush()
                    sent += len(part)
                    time.sleep(secs / chunks)
            except (ConnectionError, OSError):
                pass
            return

        if path == "/redirect":
            target = q.get("to", "/")
            self.send_response(302)
            self.send_header("Location", target)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        if path == "/get-only-405":
            return self._send(405, b"method not allowed", "text/plain")

        if path == "/once":
            # Succeeds the first time only: simulates one-time / expiring download links.
            key = f"once:{q.get('k', '')}"
            with HITS_LOCK:
                n = HITS.get(key, 0)
                HITS[key] = n + 1
            if n == 0:
                return self._send(200, body_of(4096, b"once"), "application/zip",
                                  {"Content-Disposition": f'attachment; filename="{q.get("name", "once.zip")}"'})
            return self._send(410, b"gone", "text/plain")

        if path == "/flip":
            # First request: the real file. Later requests: an HTML login/error page with 200 OK.
            key = f"flip:{q.get('k', '')}"
            with HITS_LOCK:
                n = HITS.get(key, 0)
                HITS[key] = n + 1
            if n == 0:
                return self._send(200, b"PK-REAL-ARCHIVE" * 100, "application/zip",
                                  {"Content-Disposition": 'attachment; filename="flip.zip"'})
            return self._send(200, b"<html>please log in</html>", "text/html; charset=utf-8",
                              {"Content-Disposition": 'attachment; filename="flip.zip"'})

        if path == "/notfound":
            return self._send(404, b"not found", "text/plain")

        if path == "/hits":
            import json
            with HITS_LOCK:
                return self._send(200, json.dumps(HITS).encode(), "application/json")

        return self._send(404, b"not found", "text/plain")


def serve(port=PORT):
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    srv.daemon_threads = True
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv


if __name__ == "__main__":
    serve()
    print(f"serving on {PORT}")
    while True:
        time.sleep(3600)
