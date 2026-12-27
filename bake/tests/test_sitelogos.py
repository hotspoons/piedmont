"""sitelogos.py, webfetch.py, svgraster.py: a brand's logo off its own website, or from Commons.

A stand-in for the network answers here; nothing in this file goes out.
"""
import io
import json
import socket
import threading
import time
from unittest import mock

import numpy as np
import pytest
from PIL import Image, ImageDraw

from piedmont_bake import logos as L
from piedmont_bake import sitelogos as S
from piedmont_bake import svgraster as V
from piedmont_bake import webfetch as W


def png(im) -> bytes:
    b = io.BytesIO()
    im.save(b, "PNG")
    return b.getvalue()


def mark(size=(400, 120), back=(255, 255, 255, 255), ink=(200, 20, 40, 255)):
    im = Image.new("RGBA", size, back)
    d = ImageDraw.Draw(im)
    d.rectangle([20, 20, size[0] // 2 - 20, size[1] - 20], fill=ink)
    d.ellipse([size[0] // 2, 20, size[0] // 2 + size[1] - 40, size[1] - 20], fill=ink)
    return im


class FakeWeb:
    def __init__(self, pages: dict):
        self.pages, self.log = pages, []

    def get(self, url, most, accept="*/*", robots=True):
        self.log.append(url)
        a = self.pages.get(url)
        if isinstance(a, Exception):
            raise a
        if a is None:
            return W.Page(url, 404, "text/html", b"")
        return W.Page(url, 200, *a) if len(a) == 2 else W.Page(*a)


def html(body: str, head: str = "") -> tuple:
    return "text/html", f"<html><head>{head}</head><body>{body}</body></html>".encode()


# --- where it may go ---------------------------------------------------------------------------------


def test_only_public_addresses():
    for bad in ("127.0.0.1", "10.1.2.3", "192.168.0.1", "172.16.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fc00::1",
                "::ffff:127.0.0.1", "::ffff:10.0.0.1", "2002:7f00:1::", "64:ff9b::a00:1"):
        assert not W.public_ip(bad), bad
    for good in ("93.184.216.34", "2606:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808"):
        assert W.public_ip(good), good


def test_only_plain_web_addresses():
    for bad in ("file:///etc/passwd", "ftp://example.org/", "http://localhost/", "http://127.0.0.1/", "http://[::1]/", "http://2130706433/", "http://0x7f.1/", "http://a.internal/",
                "http://db.svc.cluster/", "https://example.org:8443/", "https://me:pw@example.org/", "javascript:alert(1)", "https://exa mple.org/", "http://example.org:443/"):
        with pytest.raises(W.Refused):
            W.check_url(bad)
    assert W.check_url("HTTPS://Example.org/a b?q=é#x") == "https://example.org/a%20b?q=%C3%A9"


def test_a_name_that_points_inside_is_refused_when_it_is_connected_to():
    def answer(*ips):
        return lambda host, port, **k: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port)) for ip in ips]

    for ips in (("10.0.0.5",), ("93.184.216.34", "127.0.0.1")):
        with mock.patch.object(W.socket, "getaddrinfo", answer(*ips)), mock.patch.object(W.urllib.request, "getproxies", dict), mock.patch.object(W.socket, "socket") as made:
            with pytest.raises(W.Refused):
                W.Web(pause=0).get("http://shop.example.org/", 1000)
            made.assert_not_called()


def test_without_a_proxy_it_connects_to_the_address_it_checked():
    from http.server import BaseHTTPRequestHandler, HTTPServer

    seen = []

    class H(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            seen.append((self.path, self.headers["Host"], self.headers["User-Agent"]))
            self.send_response(404 if self.path == "/robots.txt" else 200)
            self.end_headers()
            self.wfile.write(b"x" * 3000)

    srv = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    here = lambda host, port, **k: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", srv.server_port))]
    try:
        with mock.patch.object(W.socket, "getaddrinfo", here), mock.patch.object(W, "public_ip", lambda a: True), mock.patch.object(W.urllib.request, "getproxies", dict):
            assert W.Web(pause=0).get("http://shop.example.org/a", 5000).body == b"x" * 3000
            with pytest.raises(W.Refused, match="too big"):
                W.Web(pause=0).get("http://shop.example.org/a", 1000)
            with pytest.raises(W.Unreachable):  # no TLS there: the https pool connects the same way
                W.Web(pause=0).get("https://shop.example.org/a", 1000)
    finally:
        srv.shutdown()
    assert seen[:2] == [("/robots.txt", "shop.example.org", "map-bake/1.0"), ("/a", "shop.example.org", "map-bake/1.0")]


def test_every_redirect_is_checked_again():
    web, asked = W.Web(pause=0), []

    def once(self, url, most, accept, delay, state):
        asked.append(url)
        if url.endswith("robots.txt"):
            return W.Page(url, 404, "", b""), None
        return W.Page(url, 302, "", b""), "http://169.254.169.254/latest/meta-data/"

    with mock.patch.object(W.Web, "_once", once), pytest.raises(W.Refused):
        web.get("https://example.org/", 1000)
    assert asked == ["https://example.org/robots.txt", "https://example.org/"]


def test_robots():
    r = W.Robots("User-agent: *\nDisallow: /private\nAllow: /private/logo\nDisallow: /*.svg$\nCrawl-delay: 99\n\nUser-agent: other\nDisallow: /")
    assert r.allows("/") and r.allows("/private/logo.png") and r.allows("/a.svg?x")
    assert not r.allows("/private/x") and not r.allows("/img/a.svg")
    assert r.delay == W.MAX_DELAY_S
    mine = W.Robots("User-agent: map-bake\nUser-agent: x\nDisallow: /\n\nUser-agent: *\nAllow: /")
    assert not mine.allows("/")
    assert W.Robots("").allows("/anything")
    t = time.monotonic()
    W.Robots("User-agent: *\nDisallow: /" + "*a" * 200 + "$").allows("/" + "a" * 5000)
    assert time.monotonic() - t < 1


def test_a_page_robots_forbids_is_not_asked_for():
    asked = []

    def once(self, url, *a):
        asked.append(url)
        return W.Page(url, 200, "text/plain", b"User-agent: *\nDisallow: /"), None

    with mock.patch.object(W.Web, "_once", once), pytest.raises(W.Refused, match="robots"):
        W.Web(pause=0).get("https://example.org/", 1000)
    assert asked == ["https://example.org/robots.txt"]


def test_a_host_that_says_too_many_is_waited_for_and_then_left():
    asked = []

    def once(self, url, *a):
        asked.append(url)
        return W.Page(url, 429, "", b"", "600"), None

    web = W.Web(pause=0)
    with mock.patch.object(W.Web, "_once", once):
        for _ in range(3):
            with pytest.raises(W.Busy):
                web.get("https://example.org/a", 1000, robots=False)
    assert len(asked) == 1


# --- SVG ---------------------------------------------------------------------------------------------------

HEAD = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 200 50">'
SHAPE = '<path fill="#c00" d="M0 0h90v50H0z"/><circle fill="#00c" cx="150" cy="25" r="25"/>'


def test_an_svg_keeps_its_shapes_and_nothing_else():
    text, wide = V.clean(f'<?xml version="1.0"?><!DOCTYPE svg PUBLIC "x" "http://x/y.dtd">{HEAD}<script>alert(1)</script><g onclick="x()" fill="url(http://x/y)">{SHAPE}</g></svg>'.encode())
    assert wide == V.WIDE
    assert "path" in text and "circle" in text
    for gone in ("script", "alert", "onclick", "http://x"):
        assert gone not in text
    bad = [
        f'<!DOCTYPE svg [<!ENTITY a "b">]>{HEAD}{SHAPE}</svg>',
        f'{HEAD}<image href="file:///etc/passwd"/>{SHAPE}</svg>',
        f'{HEAD}<image href="data:image/png;base64,AAAA"/></svg>',
        f'{HEAD}<use xlink:href="http://x/y.svg#a"/></svg>',
        f"{HEAD}<style>@import 'http://x/y.css';</style>{SHAPE}</svg>",
        f"{HEAD}<style>path{{fill:url(//x/y)}}</style>{SHAPE}</svg>",
        f"{HEAD}<text>Shop</text></svg>",
        f"{HEAD}<foreignObject><p>x</p></foreignObject></svg>",
        "<svg><path",
        "<html/>",
    ]
    for b in bad:
        assert V.clean(b.encode()) is None, b


@pytest.mark.skipif(not V.available(), reason="resvg-py is not installed")
def test_an_svg_is_drawn():
    im = S.picture(f"{HEAD}{SHAPE}</svg>".encode())
    assert im.size == (1200, 300)
    assert im.getpixel((100, 150)) == (204, 0, 0, 255) and im.getpixel((600, 150))[3] == 0


# --- reading a page ----------------------------------------------------------------------------------------


def best(page: str, brand="Acme Pizza", domain="acmepizza.com"):
    got = S.candidates(page, f"https://www.{domain}/", brand, domain)
    return got[0] if got else None


def test_the_logo_in_the_header_wins():
    c = best('<header><a href="/"><img class="site-logo" src="/img/a.svg" alt="Acme Pizza"></a><img src="/hero.jpg"></header><div class="partners"><img alt="Visa logo" src="/visa-logo.png"></div>'
             '<link rel="apple-touch-icon" href="/t.png">')
    assert c["url"] == "https://www.acmepizza.com/img/a.svg"


def test_somebody_elses_logo_is_not_taken():
    page = '<header><a href="/"><img class="logo" src="/pay/visa.png" alt="Visa"></a></header><p>As seen in <img src="/daily-news-logo.png" alt="Daily News logo"></p><img class="logo" src="/shop-front.jpg" alt="Acme Pizza">'
    assert [c["why"] for c in S.candidates(page, "https://acmepizza.com/", "Acme Pizza", "acmepizza.com")] == ["favicon"]
    sisters = '<header><a href="/"><img class="logo" src="/1.png" alt="Bobs Burgers"></a><a href="/"><img class="logo" src="/2.png" alt="Acme"></a></header>'
    assert best(sisters)["url"].endswith("/2.png")


def test_products_and_blanks_are_not_the_shops_logo():
    many = "".join(f'<header><img class="logo" src="/acme-{x}-logo.png"></header>' for x in ("watch", "phone", "home"))
    blank = '<script type="application/ld+json">{"logo":"https://cdn.example.org/no-image-large.gif"}</script>'
    for page in (many, blank):
        assert [c["why"] for c in S.candidates(page, "https://acmepizza.com/", "Acme Pizza", "acmepizza.com")] == ["favicon"]


def test_schema_org_inline_svg_and_lazy_pictures():
    ld = '<script type="application/ld+json">{"@graph":[{"@type":"Organization","name":"Acme Pizza","logo":{"@type":"ImageObject","url":"/ld.png"}}]}</script><script type="application/ld+json">{oops</script>'
    assert best(ld)["url"] == "https://www.acmepizza.com/ld.png"
    svg = best('<header><a href="/" class="logo" aria-label="Acme"><svg viewbox="0 0 9 3"><lineargradient id="g"></lineargradient><path d="M0 0h9"/></svg></a></header>')
    assert 'viewBox="0 0 9 3"' in svg["svg"] and "linearGradient" in svg["svg"]
    lazy = best('<header><a href="/"><img class="logo" src="data:image/gif;base64,R0" data-srcset="/s.png 200w, /l.png 800w"></a></header>')
    assert lazy["url"].endswith("/l.png")
    part = best('<svg hidden><symbol id="lg" viewBox="0 0 9 3"><path d="M1 1h7"/></symbol></svg><header><a href="/" class="logo"><svg><use href="#lg"/></svg></a></header>')
    assert "M1 1h7" in part["svg"] and 'viewBox="0 0 9 3"' in part["svg"].split(">")[0]


def test_og_image_only_when_it_is_called_a_logo():
    assert best('<meta property="og:image" content="/share.jpg">')["why"] == "favicon"
    assert best('<meta property="og:image" content="/acme-logo.png">')["url"].endswith("acme-logo.png")


def test_a_photograph_is_refused():
    r = np.random.default_rng(1)
    y, x = np.mgrid[0:240, 0:480]
    a = np.stack([x / 2, y, (x + y) / 3], -1) + r.normal(0, 25, (240, 480, 3))
    assert S.look(Image.fromarray(a.clip(0, 255).astype(np.uint8)).convert("RGBA"))[0] == -100
    assert S.look(mark())[0] > 0
    assert S.look(mark().resize((60, 18)))[0] == -100
    assert S.look(Image.new("RGBA", (300, 100), (255, 255, 255, 255)))[0] == -100


# --- taking a background away ----------------------------------------------------------------------------------


def test_white_paper_goes_and_so_do_the_holes_of_letters():
    im = Image.new("RGBA", (900, 200), (255, 255, 255, 255))
    d = ImageDraw.Draw(im)
    for i in range(5):  # five letters like an O
        d.ellipse([20 + i * 170, 20, 170 + i * 170, 180], fill=(180, 0, 0, 255))
        d.ellipse([60 + i * 170, 60, 130 + i * 170, 140], fill=(255, 255, 255, 255))
    a = np.asarray(L.cut_out(im.resize((450, 100), Image.LANCZOS)))
    assert a[0, 0, 3] == 0 and a[50, 47, 3] == 0 and a[50, 18, 3] == 255
    soft = a[(a[..., 3] > 20) & (a[..., 3] < 235)]
    assert len(soft) > 50 and soft[:, 1].mean() < 40  # the rim is the letter's red, not pink


def test_a_badge_keeps_its_white_and_a_coloured_tile_its_colour():
    im = Image.new("RGBA", (300, 300), (255, 255, 255, 255))
    d = ImageDraw.Draw(im)
    d.ellipse([10, 10, 290, 290], fill=(0, 90, 50, 255))
    for x in (60, 130, 200):
        d.rectangle([x, 100, x + 40, 200], fill=(255, 255, 255, 255))
    a = np.asarray(L.cut_out(im))
    assert a[0, 0, 3] == 0 and tuple(a[150, 80]) == (255, 255, 255, 255)
    tile = mark(back=(200, 0, 0, 255), ink=(255, 255, 255, 255))
    assert L.cut_out(tile) is tile
    clear = mark(back=(0, 0, 0, 0))
    assert L.cut_out(clear) is clear
    white = L.prepare(L.cut_out(mark(back=(0, 0, 0, 255), ink=(255, 255, 255, 255))))
    assert (white["box"], white["light"], white["dark"]) == (False, False, True)


# --- a run ---------------------------------------------------------------------------------------------------------

SITE = "https://www.acmepizza.com/"


def test_a_brands_own_site_and_what_is_kept(tmp_path):
    web = FakeWeb({SITE: html('<header><a href="/"><img class="logo" src="/l.png" alt="Acme Pizza"></a></header>'), SITE + "l.png": ("image/png", png(mark()))})
    shelf = S.Source(tmp_path, "website")
    r = S.from_website(web, shelf, "acmepizza.com", "Acme Pizza")
    assert (r["status"], r["page"], r["source"]) == ("ok", SITE, "website")
    assert (tmp_path / "website" / "acmepizza.com.png").is_file() and shelf.get("acmepizza.com") == r


def test_misses_are_kept_and_say_why(tmp_path):
    shelf = S.Source(tmp_path, "website")
    for page, status, why in (
        ((SITE, 403, "text/html", b""), "miss", "HTTP 403"),
        (W.Refused("robots.txt"), "miss", "robots.txt"),
        (("https://www.parentco.com/", 200, "text/html", b"<html>"), "miss", "it leads to parentco.com"),
        (html("<p>nothing</p>"), "miss", "no convincing logo"),
    ):
        r = S.from_website(FakeWeb({SITE: page}), shelf, "acmepizza.com", "Acme Pizza")
        assert (r["status"], r["why"]) == (status, why)
    down = FakeWeb({u: W.Unreachable("too slow") for u in (SITE, "https://acmepizza.com/", "http://www.acmepizza.com/")})
    r = S.from_website(down, shelf, "acmepizza.com", "Acme Pizza")
    assert r["status"] == "retry"
    with mock.patch.object(S.time, "time", return_value=time.time() + 15 * 86400):
        assert shelf.get("acmepizza.com") is None


def test_commons_brings_its_licence(tmp_path):
    info = {"url": "https://upload.wikimedia.org/a.svg", "thumburl": "https://upload.wikimedia.org/a.png", "descriptionurl": "https://commons.wikimedia.org/wiki/File:A.svg",
            "extmetadata": {"LicenseShortName": {"value": "CC BY-SA 4.0"}, "LicenseUrl": {"value": "https://creativecommons.org/licenses/by-sa/4.0"}, "Artist": {"value": '<a href="x">Ann</a> &amp; Bo'}}}
    web = mock.Mock()
    web.get.side_effect = [W.Page("", 200, "application/json", json.dumps({"query": {"pages": {"1": {"imageinfo": [info]}}}}).encode()), W.Page("", 200, "image/png", png(mark()))]
    r = S.from_commons(web, S.Source(tmp_path, "commons"), "Q1", ["A.svg"])
    assert (r["status"], r["licence"], r["author"], r["page"]) == ("ok", "CC BY-SA 4.0", "Ann & Bo", info["descriptionurl"])
    web.get.side_effect = W.Busy("x")
    assert S.from_commons(web, S.Source(tmp_path, "commons"), "Q2", ["A.svg"]) is None
    assert not (tmp_path / "commons" / "Q2.json").exists()


def test_todays_logo_on_wikidata():
    def claim(v, rank="normal", **q):
        return {"rank": rank, "mainsnak": {"datavalue": {"value": v}}, "qualifiers": {k: [{"datavalue": {"value": {"time": t}}}] for k, t in q.items()}}

    e = {"claims": {"P154": [claim("old.svg", P582="+2001"), claim("a.svg", P580="+2001"), claim("b.svg", P580="+2019"), claim("bad.svg", "deprecated")]}}
    assert L._logo_files(e) == ["b.svg", "a.svg"]


@pytest.fixture
def world(tmp_path):
    def place(name, d, **t):
        return {"at": (1, 2), "name": name, "brand": name, "tags": {"brand": name, **t}}

    (tmp_path / "osm.geojson").write_text("{}")
    (tmp_path / "site.json").write_text("{}")
    by = {"acmepizza.com": [place("Acme Pizza", "a"), place("Acme Pizza", "a")], "bobs.com": [place("Bobs", "b")]}
    web = FakeWeb({
        SITE: html('<header><a href="/"><img class="logo" src="/l.png" alt="Acme Pizza"></a></header>'), SITE + "l.png": ("image/png", png(mark())),
        "https://www.bobs.com/": html('<header><a href="/"><img class="logo" src="/b.png" alt="Bobs"></a></header>'), "https://www.bobs.com/b.png": ("image/png", png(mark(ink=(0, 60, 120, 255)))),
    })

    def run(order=("website", "commons", "logo.dev"), choices=None, most=9):
        c = L.Client(L.Store(tmp_path / "cache"), None, 0, finder=S.Finder(tmp_path / "cache", list(order), most, web), order=list(order), choices=choices)
        with mock.patch.object(L, "survey", lambda *a, **k: by), mock.patch.object(L.ktx2, "encode_rgba", lambda *a: False):
            L.bake(tmp_path, tmp_path, c)
        f = tmp_path / "logos.json"
        return {x["id"]: x for x in json.loads(f.read_text())["logos"]} if f.exists() else {}

    return tmp_path, web, by, run


def test_a_bake_asks_once_a_brand_and_says_where_from(world):
    _, web, _, run = world
    got = run()
    assert {k: (v["from"], v["name"]) for k, v in got.items()} == {"acmepizza.com": ("website", "Acme Pizza"), "bobs.com": ("website", "Bobs")}
    assert web.log.count(SITE) == 1
    n = len(web.log)
    assert set(run()) == set(got) and len(web.log) == n


def test_the_budget_and_the_off_switch(world):
    _, web, _, run = world
    assert set(run(most=1)) == {"acmepizza.com"}  # the brand with the most signs
    assert run(order=()) == {}
    assert not any("bobs" in u for u in web.log)


def test_a_choice_by_hand_comes_first(world):
    root, web, _, run = world
    d = root / "logos"
    d.mkdir()
    (d / "bobs.com.png").write_bytes(png(mark(ink=(0, 200, 0, 255))))
    (d / "choices.json").write_text(json.dumps({"v": 1, "brands": {"acmepizza.com": {"off": True}, "bobs.com": {"file": "bobs.com.png"}}}))
    got = run(choices=L.Choices(d))
    assert {k: v["from"] for k, v in got.items()} == {"bobs.com": "hand"}
    assert web.log == []
    (d / "choices.json").write_text(json.dumps({"brands": {"bobs.com": {"file": "../../secret.png"}}}))
    assert L.Choices(d).picture("bobs.com") is None


def test_the_same_picture_on_two_sites_is_nobodys(world):
    _, web, _, run = world
    web.pages["https://www.bobs.com/b.png"] = web.pages[SITE + "l.png"]
    assert run() == {}


def test_what_logo_dev_was_paid_for_is_used_and_not_asked_again(world):
    root, web, _, run = world
    store = L.Store(root / "cache")
    store.root.mkdir()
    (store.root / "bobs.com.png").write_bytes(png(mark(back=(0, 0, 0, 0))))
    store.put("bobs.com", {"status": "ok", "file": "bobs.com.png"})
    assert {k: v["from"] for k, v in run().items()} == {"acmepizza.com": "website", "bobs.com": "logo.dev"}
    assert not any("bobs" in u for u in web.log)


def test_a_city_of_brands_all_get_their_place(tmp_path):
    names = [f"b{i}.com" for i in range(1000)]
    by = {d: [{"at": (0, 0), "name": d, "brand": d, "tags": {}}] for d in names}
    one = L.prepare(L.cut_out(mark((400, 100))))
    with mock.patch.object(L, "drawn", lambda by, cl: {d: ({"source": "website"}, one) for d in by}), mock.patch.object(L.ktx2, "encode_rgba", lambda *a: False), mock.patch.object(Image.Image, "save", lambda self, f, *a, **k: f.write(b"x")):
        kept = L.write(tmp_path, dict(list(by.items())[:500]), None)
        assert kept == 500
        assert 500 < L.write(tmp_path, by, None) < 1000
    doc = json.loads((tmp_path / "logos.json").read_text())
    assert [x["id"] for x in doc["logos"]] == names[: len(doc["logos"])]
    assert doc["size"][0] == L.ATLAS_W and doc["size"][1] <= L.ATLAS_H and doc["logos"][0]["at"][3] < L.CELL_H


def test_the_setting_for_the_order():
    for said, order in ((None, ["commons", "website", "logo.dev"]), ("none", []), ("commons, website", ["commons", "website"]), ("logo.dev,x", ["logo.dev"])):
        with mock.patch.dict(S.os.environ, {} if said is None else {"PIEDMONT_LOGO_SOURCES": said}):
            if said is None:
                S.os.environ.pop("PIEDMONT_LOGO_SOURCES", None)
            assert S.sources() == order


def test_old_marks_and_photographs_on_commons_are_passed_over(tmp_path):
    web = mock.Mock()
    names = ["1984TacoSign.svg", "1960s Logo.svg", "Shop, photograph by somebody.jpg", "Old logo.png"]
    r = S.from_commons(web, S.Source(tmp_path, "commons"), "Q1", names)
    assert r["status"] == "miss" and not web.get.called
    assert not any(S._BYGONE.search(f) for f in ("Chase logo 2007.svg", "Signet Logo.svg", "Goldman.svg", "Signs Now logo.svg", "Gucci logo.svg"))


def test_clear_corners_do_not_leave_black_specks():
    a = np.zeros((100, 300, 4), np.uint8)
    a[...] = (255, 102, 0, 255)
    a[30:70, 40:260] = (255, 255, 255, 255)
    a[45:55, 60:240] = (255, 102, 0, 255)
    for y, x in ((0, 0), (0, -4), (-4, 0), (-4, -4)):
        a[y:y + 4 or None, x:x + 4 or None] = 0  # rounded off, and black under the clear part
    c = L.prepare(L.cut_out(Image.fromarray(a, "RGBA")))
    assert c["box"] and c["px"][0, 0, 0] > 240 and c["px"][-1, -1, 0] > 240
    b = np.full((100, 300, 4), 255, np.uint8)
    b[30:70, 40:260, :3] = (200, 0, 0)
    b[45:55, 60:240, :3] = 255
    b[:, 0] = 0  # a clear column at the side, as many exports leave
    assert not L.prepare(L.cut_out(Image.fromarray(b, "RGBA")))["box"], "the white still goes"


def test_the_board_suits_the_letters_and_not_only_the_heavy_emblem():
    a = np.zeros((100, 400, 4), np.uint8)
    a[:, 160:240] = (0, 0, 0, 255)  # a heavy black block
    a[45:55, 0:150] = a[45:55, 250:400] = (255, 255, 255, 255)  # thin white words on both sides
    c = L.prepare(Image.fromarray(a, "RGBA"))
    assert c["dark"] and c["back"][0] < 0.1
