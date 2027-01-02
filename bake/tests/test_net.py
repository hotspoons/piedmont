"""A shared server's bad minute must not end a bake."""
import unittest
from unittest import mock

import requests

from piedmont_bake import dem, net


class R:
    def __init__(self, code=200, doc=None):
        self.status_code, self.doc, self.text = code, doc, ""

    def json(self):
        if self.doc is None:
            raise ValueError("not JSON")
        return self.doc

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(f"HTTP {self.status_code}")


def answers(*seq):
    s, it = mock.Mock(), iter(seq)

    def go(*a, **k):
        x = next(it)
        if isinstance(x, Exception):
            raise x
        return x

    s.get.side_effect = go
    return s


class AskTest(unittest.TestCase):
    def setUp(self):
        self.slept = []
        p = mock.patch("time.sleep", self.slept.append)
        p.start()
        self.addCleanup(p.stop)

    def test_every_kind_of_bad_minute_is_asked_again(self):
        s = answers(R(504), R(429), requests.ConnectionError("dropped"), R(200), R(200, {"a": 1}))
        self.assertEqual(net.ask_json(s, "get", "https://x/y"), {"a": 1})
        self.assertEqual(self.slept, [10, 20, 40, 60])

    def test_a_refusal_is_not_asked_again(self):
        with self.assertRaises(requests.HTTPError):
            net.ask_json(answers(R(404)), "get", "https://x/y")
        self.assertEqual(self.slept, [])

    def test_the_elevation_catalogue_survives_a_504(self):
        item = {"title": "t", "publicationDate": "2020", "downloadURL": "https://x/a.tif"}
        with mock.patch.object(dem, "discover_1m_bucket", side_effect=RuntimeError("bucket down")):
            with mock.patch.object(dem, "session", answers(R(504), R(200, {"items": [item]}))):
                self.assertEqual(dem.discover_1m(-77, 38, -76.9, 38.1), [item])


if __name__ == "__main__":
    unittest.main()
