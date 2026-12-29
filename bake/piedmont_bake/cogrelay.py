"""Remote GeoTIFFs through a network that will not say how big they are.

GDAL reads a remote GeoTIFF a range at a time, and first asks for its size with a HEAD. Some proxies
leave Content-Length out of the answer, GDAL takes the file to be empty and says it is "not
recognized as being in a supported file format" (2026-12-26: every photograph and canopy tile of a
bake behind one). The size is still there in the Content-Range of an ordinary range request.

So `readable(path)` asks once per process whether sizes come through. Where they do it hands GDAL's
path back untouched. Where they do not, it starts a small server on this machine that answers GDAL's
HEAD from a range request and passes the ranges on. It listens on 127.0.0.1 alone, and only for
paths carrying a word made up at the start, so nothing else on the machine can fetch through it.
"""
from __future__ import annotations

import base64
import re
import secrets
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import net

_lock = threading.Lock()
_local = threading.local()
#: None until asked, "" when sizes come through, else the relay's address
_base: str | None = None


def _session():
    s = getattr(_local, "session", None)
    if s is None:
        s = _local.session = net.new_session()
    return s


class _Relay(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    word = ""

    def log_message(self, *a):
        pass

    def _url(self) -> str | None:
        parts = self.path.split("/")
        if len(parts) != 4 or parts[1] != self.word:
            return None
        url = base64.urlsafe_b64decode(parts[2]).decode()
        return url if url.startswith("https://") else None

    def _answer(self, code: int, headers: dict, body: bytes = b""):
        self.send_response(code)
        for k, v in headers.items():
            self.send_header(k, str(v))
        self.end_headers()
        if body and self.command != "HEAD":
            self.wfile.write(body)

    def _go(self):
        url = self._url()
        if url is None:
            return self._answer(404, {"Content-Length": 0})
        want = "bytes=0-0" if self.command == "HEAD" else self.headers.get("Range") or "bytes=0-"
        try:
            r = net.ask(_session(), "get", url, tries=5, headers={"Range": want}, timeout=120)
        except RuntimeError:
            return self._answer(502, {"Content-Length": 0})
        if r.status_code >= 400:
            return self._answer(r.status_code, {"Content-Length": 0})
        rng = r.headers.get("Content-Range", "")
        total = re.search(r"/(\d+)$", rng)
        if self.command == "HEAD":
            return self._answer(200, {"Content-Length": total.group(1) if total else len(r.content), "Accept-Ranges": "bytes"})
        head = {"Content-Length": len(r.content), "Accept-Ranges": "bytes"}
        if rng:
            head["Content-Range"] = rng
        self._answer(r.status_code, head, r.content)

    do_GET = do_HEAD = _go


def _start() -> str:
    word = secrets.token_hex(12)
    srv = ThreadingHTTPServer(("127.0.0.1", 0), type("Relay", (_Relay,), {"word": word}))
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{srv.server_address[1]}/{word}"


def _sizes_come_through(url: str) -> bool:
    r = _session().head(url, timeout=60, allow_redirects=True)
    if r.status_code >= 400:
        raise OSError(f"HTTP {r.status_code}")
    return int(r.headers.get("Content-Length") or 0) > 0


def readable(path: str) -> str:
    """What GDAL should open for `path` (a `/vsicurl/https://...` or a file): the same, or the way round."""
    global _base
    if not path.startswith("/vsicurl/https://"):
        return path
    url = path[len("/vsicurl/"):]
    with _lock:
        if _base is None:
            try:
                _base = "" if _sizes_come_through(url) else _start()
            except OSError:
                return path  # this server did not answer, which says nothing: GDAL tries, the next file asks again
            if _base:
                print("  net     file sizes do not come through this network: remote rasters are read by way of a relay on this machine", flush=True)
    return f"/vsicurl/{_base}/{base64.urlsafe_b64encode(url.encode()).decode()}/a.tif" if _base else path
