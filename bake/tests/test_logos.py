"""logos.py: who gets a logo, what is asked for, and that it is only ever asked for once.

A local server stands in for logo.dev, so nothing here spends a credit or needs a key.
"""
import io
import json
import re
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlsplit

import numpy as np
from PIL import Image, ImageDraw

from piedmont_bake import logos as L


def png(size=(400, 120), back=(0, 0, 0, 0), ink=(220, 30, 90, 255)) -> bytes:
    im = Image.new("RGBA", size, back)
    d = ImageDraw.Draw(im)
    d.rectangle([40, 30, size[0] // 2, size[1] - 30], fill=ink)
    d.ellipse([size[0] // 2 + 20, 30, size[0] - 40, size[1] - 30], fill=ink)
    b = io.BytesIO()
    im.save(b, "PNG")
    return b.getvalue()


class FakeLogoDev:
    """/v2/brands/{brandmark,logo} and /assets, answering per domain as the docs describe."""

    def __init__(self, answers: dict):
        self.answers, self.log = answers, []
        fake = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                u = urlsplit(self.path)
                fake.log.append((u.path, parse_qs(u.query), dict(self.headers)))
                if u.path.startswith("/assets/"):
                    return self.send(200, fake.answers["/assets"], "image/png")
                d = parse_qs(u.query)["domain"][0]
                a = fake.answers.get(d, 404)
                kind = u.path.rsplit("/", 1)[1]
                if a == "logo-only":
                    a = 200 if kind == "logo" else "no-image"
                if a == 200:
                    return self.send(200, json.dumps({"data": {"object": "image", "kind": kind, "status": "ready", "url": f"{fake.url}/assets/{d}", "etag": "e1", "brand_id": "brand_1"}}).encode(), charged=1)
                if a == "elsewhere":
                    return self.send(200, json.dumps({"data": {"url": "http://169.254.169.254/x"}}).encode(), charged=1)
                if a == "no-image":
                    return self.send(404, json.dumps({"data": {"object": "image", "status": "not_found"}}).encode(), charged=1)
                if a == 404:
                    return self.send(404, json.dumps({"data": {"object": "image", "status": "not_found"}}).encode())
                self.send(a, b'{"error":{}}')

            def send(self, code, body, ctype="application/json", charged=0):
                self.send_response(code)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Credits-Charged", str(charged))
                self.send_header("Credits-Remaining", "321")
                self.end_headers()
                self.wfile.write(body)

        self.srv = HTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.srv.server_port}"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    @property
    def lookups(self):
        return [(p.rsplit("/", 1)[1], q["domain"][0]) for p, q, _ in self.log if p.startswith("/v2/")]

    def close(self):
        self.srv.shutdown()
        self.srv.server_close()


class Names(unittest.TestCase):
    def test_a_domain_named_after_the_business(self):
        for name, d in [("Bank of America", "bankofamerica.com"), ("Warner Theatre", "warnertheatredc.com"), ("Federal Bureau of Investigation", "fbi.gov"),
                        ("Fahrney\u2019s Pens", "fahrneyspens.com"), ("AT&T", "att.com"), ("The Greene Turtle", "thegreeneturtle.com")]:
            self.assertTrue(L.affinity(name, d), (name, d))
        for name, d in [("Courtyard by Marriott", "marriott.com"), ("Hilton Garden Inn", "hilton.com"), ("Residence Inn", "marriott.com"),
                        ("Courtyard Cafe", "si.edu"), ("Crofton Elementary School", "aacps.org"), ("Main Street Cafe", "mainstreetcapital.com"), ("", "x.com")]:
            self.assertFalse(L.affinity(name, d), (name, d))

    def test_a_parents_site_and_a_shared_host_are_refused(self):
        self.assertEqual(L.own_domain("https://www.dunkindonuts.com/en", "Dunkin'", True), "dunkindonuts.com")
        self.assertIsNone(L.own_domain("https://www.dunkindonuts.com/en", "Joe's", False))
        self.assertIsNone(L.own_domain("https://courtyard.marriott.com/", "Courtyard", True))
        self.assertIsNone(L.own_domain("https://www.hilton.com/en/canopy/", "Canopy", True))
        self.assertIsNone(L.own_domain("https://www.facebook.com/dunkin", "Facebook", True))
        for bad in ("http://localhost/", "http://10.0.0.1/", "../../etc/passwd", "javascript:alert(1)", "a b", None):
            self.assertIsNone(L.own_domain(bad, "x", True), bad)
        self.assertEqual(L.registrable("www.shop.co.uk"), "shop.co.uk")

    def test_only_mapped_evidence_makes_a_brand(self):
        def at(name, **t):
            return {"at": (0, 0), "name": name, "tags": {k.replace("__", ":"): v for k, v in t.items()}}
        found = [
            at("Dunkin'", brand="Dunkin'", brand__wikidata="Q847743"),
            at("Dunkin'"),  # a bare name, the same as a chain's
            at("Second Story", website="https://secondstory.com"),
            at("Courtyard", brand="Courtyard", brand__wikidata="Q1053170", website="https://www.marriott.com/x"),
            at("Marriott", brand="Marriott", brand__wikidata="Q3918608"),
            at("Odd", brand="Odd", brand__wikidata="Q1|Q2"),
        ]
        sites = {"Q847743": ["https://www.dunkindonuts.com/"], "Q1053170": ["https://www.marriott.com/"], "Q3918608": ["https://www.marriott.com/"]}
        by = L.resolve(found, sites)
        self.assertEqual({d: [p["name"] for p in v] for d, v in by.items()}, {"dunkindonuts.com": ["Dunkin'"], "marriott.com": ["Marriott"]})
        self.assertIs(by["dunkindonuts.com"][0]["tags"], found[0]["tags"])
        self.assertIn("secondstory.com", L.resolve(found, sites, "all"))

    def test_the_site_in_this_country_is_chosen(self):
        t = {"at": (0, 0), "name": "ALDI", "tags": {"brand": "ALDI", "brand:wikidata": "Q125054"}}
        self.assertEqual(list(L.resolve([t], {"Q125054": ["https://www.aldi-sued.de/", "https://www.aldi.us/"]})), ["aldi.us"])

    def test_the_kinds_are_the_games_kinds(self):
        ts = (Path(__file__).parents[2] / "apps/game/src/world/shopsigns.ts").read_text()
        for name in ("TRADES", "OFFICES"):
            self.assertEqual(re.search(rf"^const {name} = /(.+)/$", ts, re.M).group(1), getattr(L, name))


class Asking(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = L.Store(Path(self.tmp.name) / "logos")
        self.fake = FakeLogoDev({"a.com": 200, "b.com": 200, "sq.com": "logo-only", "ssrf.com": "elsewhere", "new.com": 202, "/assets": png()})

    def tearDown(self):
        self.fake.close()
        self.tmp.cleanup()

    def client(self, cap=100, key="sk_test"):
        return L.Client(self.store, key, cap, self.fake.url)

    def test_once_and_never_again_for_any_map(self):
        c = self.client()
        self.assertEqual(c.fetch("a.com")["status"], "ok")
        self.assertEqual((c.made, c.credits, c.balance), (1, 3, "321"))
        n = len(self.fake.log)
        for key in ("sk_test", None):
            self.assertEqual(self.client(key=key).fetch("a.com")["kind"], "brandmark")
        self.assertEqual(len(self.fake.log), n)

    def test_the_key_goes_to_the_api_only_and_nothing_else_does(self):
        self.client().fetch("a.com")
        (_, q, h), (asset, _, h2) = self.fake.log
        self.assertEqual((q, h["Authorization"]), ({"domain": ["a.com"]}, "Bearer sk_test"))
        self.assertTrue(asset.startswith("/assets/"))
        self.assertNotIn("Authorization", h2)
        kept = "".join(p.read_text(errors="ignore") for p in self.store.root.rglob("*") if p.is_file())
        self.assertNotIn("sk_test", kept)

    def test_a_miss_is_remembered_and_expires(self):
        self.assertEqual(self.client().fetch("none.com")["status"], "miss")
        self.assertEqual(self.client().fetch("none.com")["status"], "miss")
        self.assertEqual(self.fake.lookups, [("brandmark", "none.com")])
        later = time.time() + (L.MISS_DAYS + 1) * 86400
        with mock.patch.object(L.time, "time", return_value=later):
            self.assertIsNone(self.store.get("none.com"))

    def test_the_square_logo_stands_in_for_a_missing_brandmark(self):
        c = self.client()
        self.assertEqual(c.fetch("sq.com")["kind"], "logo")
        self.assertEqual((c.made, c.credits), (2, 5))

    def test_still_indexing_is_not_a_miss(self):
        self.assertIsNone(self.client().fetch("new.com"))
        self.assertFalse((self.store.root / "new.com.json").exists())

    def test_the_cap_holds(self):
        c = self.client(cap=1)
        self.assertIsNotNone(c.fetch("a.com"))
        self.assertIsNone(c.fetch("b.com"))
        self.assertEqual(len(self.fake.lookups), 1)
        self.assertIsNone(self.client(cap=0).fetch("b.com"))
        self.assertEqual(len(self.fake.lookups), 1)

    def test_the_first_refusal_ends_the_run_and_is_not_a_miss(self):
        for code in (401, 402, 403, 429, 500):
            self.fake.answers["bad.com"] = code
            self.fake.log.clear()
            c = self.client()
            self.assertIsNone(c.fetch("bad.com"))
            self.assertIsNone(c.fetch("b.com"))
            self.assertEqual(self.fake.lookups, [("brandmark", "bad.com")], code)
            self.assertIn(str(code), c.stopped)
            self.assertIsNone(self.store.get("bad.com"))

    def test_no_key_and_no_network_ask_nothing_and_raise_nothing(self):
        self.assertIsNone(self.client(key=None).fetch("a.com"))
        self.assertEqual(self.fake.log, [])
        c = L.Client(self.store, "sk_test", 9, "http://127.0.0.1:9")
        self.assertIsNone(c.fetch("a.com"))
        self.assertIn("network", c.stopped)

    def test_a_picture_that_failed_to_come_is_not_paid_for_twice(self):
        good = self.fake.answers["/assets"]
        c = self.client()
        with mock.patch.object(L.Client, "_download", return_value=None):
            c.fetch("a.com")
        self.fake.answers["/assets"] = good
        self.assertEqual(self.client().fetch("a.com")["status"], "ok")
        self.assertEqual(self.fake.lookups, [("brandmark", "a.com")])

    def test_a_link_elsewhere_and_a_file_that_is_no_picture(self):
        self.assertEqual(self.client().fetch("ssrf.com")["why"], "link to another host")
        for body in (b"<svg/>", b"\x89PNG\r\n\x1a\nnope", b"\x89PNG\r\n\x1a\n" + b"0" * (L.MAX_BYTES + 5)):
            self.fake.answers["/assets"] = body
            (self.store.root / "a.com.json").unlink(missing_ok=True)
            self.assertEqual(self.client().fetch("a.com")["status"], "miss")
            self.assertFalse((self.store.root / "a.com.png").exists())


class Pictures(unittest.TestCase):
    def test_transparent_is_cut_out_and_a_panel_keeps_its_colour(self):
        c = L.prepare(L.decode(png()))
        self.assertFalse(c["box"])
        h, w = c["px"].shape[:2]
        self.assertLessEqual((h, w), (L.CELL_H, L.CELL_W))
        self.assertAlmostEqual(w / h, 321 / 61, delta=0.2)  # trimmed, and its own shape
        self.assertEqual(c["px"][0, w // 2 + 8, :3].tolist()[0] > 200, True)  # colour under the clear part
        p = L.prepare(L.decode(png(back=(255, 110, 0, 255), ink=(255, 255, 255, 255))))
        self.assertTrue(p["box"])
        self.assertTrue(np.allclose(p["back"], [0.62, 0.62 * 0.1559, 0], atol=0.01))
        self.assertEqual(p["px"][..., 3].min(), 255)

    def test_the_board_is_one_the_logo_reads_on(self):
        white = L.prepare(L.decode(png(ink=(255, 255, 255, 255))))
        black = L.prepare(L.decode(png(ink=(0, 0, 0, 255))))
        self.assertEqual((white["light"], white["dark"], white["back"][0]), (False, True, L.DARK[0]))
        self.assertEqual((black["light"], black["dark"], black["back"][0]), (True, False, L.LIGHT[0]))

    def test_nothing_in_it_is_no_logo(self):
        for back in ((0, 0, 0, 0), (255, 255, 255, 255)):
            self.assertIsNone(L.prepare(Image.new("RGBA", (200, 200), back)))

    def test_cells_do_not_touch(self):
        cells = [L.prepare(L.decode(png(size=(200 + 40 * i, 140)))) for i in range(12)]
        sheet, at = L.pack(cells)
        used = np.zeros(sheet.shape[:2], int)
        for x, y, w, h in at:
            used[y - L.GUTTER : y + h + L.GUTTER, x - L.GUTTER : x + w + L.GUTTER] += 1
        self.assertEqual(used.max(), 1)
        self.assertEqual(sheet.shape[0] % 4, 0)


class Site(unittest.TestCase):
    """A small map from osm.geojson to web/logos.*, twice, the second time with no server at all."""

    def test_end_to_end(self):
        lon, lat = -76.68, 39.0

        def box(x, y, r=0.0002):
            return {"type": "Polygon", "coordinates": [[[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r], [x - r, y - r]]]}
        feats = [
            {"type": "Feature", "properties": {"building": "retail"}, "geometry": box(lon, lat)},
            {"type": "Feature", "properties": {"amenity": "cafe", "name": "Alpha", "brand": "Alpha", "brand:website": "https://alpha.com"}, "geometry": {"type": "Point", "coordinates": [lon, lat]}},
            {"type": "Feature", "properties": {"amenity": "cafe", "name": "Beta", "brand": "Beta", "brand:website": "https://beta.com"}, "geometry": {"type": "Point", "coordinates": [lon + 0.01, lat]}},
            {"type": "Feature", "properties": {"amenity": "cafe", "brand": "Gamma", "brand:website": "https://gamma.com"}, "geometry": {"type": "Point", "coordinates": [lon, lat]}},
        ]
        fake = FakeLogoDev({"alpha.com": 200, "beta.com": 200, "gamma.com": 200, "/assets": png()})
        with tempfile.TemporaryDirectory() as t:
            d, web = Path(t) / "site", Path(t) / "web"
            d.mkdir()
            web.mkdir()
            (d / "site.json").write_text(json.dumps({"lon": lon, "lat": lat}))
            (d / "osm.geojson").write_text(json.dumps({"features": feats}))
            store = L.Store(Path(t) / "cache")
            self.assertEqual(L.bake(d, web, L.Client(store, "sk_test", 9, fake.url)), 1)
            # not the one in the open, nor the one with no name: neither will ever have a sign
            self.assertEqual(fake.lookups, [("brandmark", "alpha.com")])
            fake.close()
            first = (web / "logos.json").read_text()
            doc = json.loads(first)
            self.assertEqual([p[2:] for p in doc["places"]], [["Alpha", 0]])
            self.assertLess(abs(doc["places"][0][0]) + abs(doc["places"][0][1]), 1.0)
            with Image.open(web / "logos.webp") as im:
                self.assertEqual(list(im.size), doc["size"])
            self.assertEqual(L.bake(d, web, L.Client(store, None, 9, fake.url)), 1)
            self.assertEqual((web / "logos.json").read_text(), first)
            # nothing on file, no key: no files, no error
            self.assertEqual(L.bake(d, web, L.Client(L.Store(Path(t) / "empty"), None, 9, fake.url)), 0)
            self.assertFalse((web / "logos.json").exists())


if __name__ == "__main__":
    unittest.main()


def test_a_shop_does_not_wear_its_owners_name():
    tags = {"shop": "shoes", "brand": "DSW", "brand:website": "https://www.designerbrands.com/"}
    assert L.resolve([{"at": [0, 0], "name": "DSW", "tags": tags}], {}) == {}


def test_a_map_downloads_no_more_new_logos_than_it_may(tmp_path):
    fake = FakeLogoDev({**{f"{x}.com": 200 for x in "abcd"}, "/assets": png()})
    try:
        (tmp_path / "osm.geojson").write_text("{}")
        (tmp_path / "site.json").write_text("{}")
        store = L.Store(tmp_path / "logos")
        by = {f"{x}.com": [] for x in ("a", "none", "b", "c", "d")}
        say = lambda env: (mock.patch.multiple(L, survey=lambda *a, **k: by, write=lambda *a: 0), mock.patch.dict(L.os.environ, env))
        for env, asked in (({"PIEDMONT_LOGO_MAX": "2"}, ["a", "none", "b"]), ({"PIEDMONT_LOGO_MAX": "1"}, ["c"]), ({"PIEDMONT_LOGO_MAX": "0"}, [])):
            fake.log.clear()
            p, e = say(env)
            with p, e:
                L.bake(tmp_path, tmp_path, L.Client(store, "sk_test", 100, fake.url))
            assert [d for _, d in fake.lookups] == [f"{x}.com" for x in asked]
    finally:
        fake.close()


def test_the_key_may_come_in_a_file(tmp_path):
    f = tmp_path / "key"
    f.write_text("sk_from_file\n")
    with mock.patch.dict(L.os.environ, {L.KEY_ENV: "", L.KEY_ENV + "_FILE": str(f)}):
        assert L.key() == "sk_from_file"
    with mock.patch.dict(L.os.environ, {L.KEY_ENV: "", L.KEY_ENV + "_FILE": str(tmp_path / "gone")}):
        assert L.key() is None
