"""A file whose size the network hides is still readable by ranges."""
import unittest
from unittest import mock

import requests

from piedmont_bake import cogrelay

BODY = bytes(range(256)) * 40


class Far:
    """A server behind a proxy that drops Content-Length."""

    def __init__(self, sizes: bool):
        self.sizes, self.headers = sizes, {}

    def _r(self, code, headers, body=b""):
        r = requests.Response()
        r.status_code, r._content = code, body
        r.headers.update(headers)
        return r

    def head(self, url, **k):
        return self._r(200, {"Content-Length": str(len(BODY))} if self.sizes else {})

    def get(self, url, headers=None, **k):
        a, b = headers["Range"][6:].split("-")
        a, b = int(a), min(int(b or len(BODY)), len(BODY) - 1)
        return self._r(206, {"Content-Range": f"bytes {a}-{b}/{len(BODY)}"}, BODY[a:b + 1])


class RelayTest(unittest.TestCase):
    def setUp(self):
        p = mock.patch.object(cogrelay, "_base", None)
        p.start()
        self.addCleanup(p.stop)

    def test_where_sizes_come_through_nothing_changes(self):
        with mock.patch.object(cogrelay, "_session", lambda: Far(True)):
            self.assertEqual(cogrelay.readable("/vsicurl/https://x/a.tif"), "/vsicurl/https://x/a.tif")
        self.assertEqual(cogrelay.readable("/local/a.tif"), "/local/a.tif")

    def test_the_relay_gives_the_size_back_and_passes_ranges_on(self):
        with mock.patch.object(cogrelay, "_session", lambda: Far(False)):
            url = cogrelay.readable("/vsicurl/https://x/a.tif?sig=1")[len("/vsicurl/"):]
            self.assertTrue(url.startswith("http://127.0.0.1:"))
            s = requests.Session()
            s.trust_env = False
            self.assertEqual(int(s.head(url).headers["Content-Length"]), len(BODY))
            r = s.get(url, headers={"Range": "bytes=300-399"})
            self.assertEqual((r.status_code, r.content), (206, BODY[300:400]))
            word = url.split("/")[3]
            self.assertEqual(s.get(url.replace(word, "guess")).status_code, 404)


if __name__ == "__main__":
    unittest.main()
