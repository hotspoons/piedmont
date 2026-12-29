"""A brand's logo without a paid service: from Wikimedia Commons, or off the brand's own front page.

`logos.py` decides who is a brand and which domain is theirs, and asks here before logo.dev.

COMMONS. Wikidata names a brand's logo file (P154); the brand's Wikidata id is in the map. That is
somebody's statement that this picture IS this brand's logo, and it comes with a licence and an author,
which are kept and shown in the credits.

THE WEBSITE. One page is read, the front one, and what it calls its logo is scored: a picture in the
header that links home, schema.org `logo`, then the icons a phone would show, `og:image` only when it is
called a logo, the favicon last. A few of the best are fetched and looked at. A photograph, a speck, a
payment mark or a sister brand's logo is refused, and when nothing is convincing there is no logo: a
lettered sign is better than a wrong one. Pages drawn by a script and sites that turn programs away are
misses; nothing is run and nobody is impersonated.

Everything asked for is kept, failures too: `cache/logos/{commons,website}/<name>.json` and the picture
beside it, for every map. A brand is asked for once, whatever it has shops.
"""
from __future__ import annotations

import base64
import hashlib
import html
import io
import json
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import quote, unquote_to_bytes, urljoin, urlsplit

from . import svgraster, webfetch, write_atomic

COMMONS = "https://commons.wikimedia.org/w/api.php"
PAGE_BYTES = 6 << 20
PICTURE_BYTES = 5 << 20
MAX_PIXELS = 20_000_000
KEEP_SIDE = 1200
MISS_DAYS, RETRY_DAYS = 180, 14
#: pictures fetched for one brand, and the least a logo must score
TRIES, ENOUGH, SURE = 5, 38, 78
WORKERS = 8

_LOGO = re.compile(r"logo|brand-?mark|word-?mark|navbar-?brand|site-?brand|site-?title", re.I)
_OTHER = re.compile(
    r"sponsor|partner|client|payment|visa\b|mastercard|amex|paypal|apple-?pay|app-?store|google-?play|play-?store|award|badge|seal\b|trust|\bbbb\b|certif|accredit|"
    r"facebook|instagram|twitter|linkedin|youtube|tiktok|pinterest|yelp|tripadvisor|affiliat|\bpress\b|featured|flag|cookie|onetrust|loader|loading|spinner|placeholder|\bhero|\bpromo|"
    r"search|cart|account|menu|close|arrow|chevron|hamburger|equal-?housing|fdic|ncua|holiday|christmas|anniversary|years",
    re.I,
)
#: a Commons file whose own name says it is a photograph, a street sign or a mark of long ago
_BYGONE = re.compile(r"[Pp]hoto|[Ss]tore ?front|\b[Ss]ign\b|[a-z]Sign(?![a-z])|\b(18|19)\d\d(?!\d)|\b([Oo]ld|[Ff]ormer|[Hh]istoric(al)?)\b")
_BLANK = re.compile(r"no-?_?(image|logo|photo)|placeholder|default-?_?(image|logo)|blank\.", re.I)
_HEAD = re.compile(r"(^|[\s_-])(header|masthead|navbar|topbar|top-bar|site-header|globalnav|nav)([\s_-]|$)", re.I)
_FOOT = re.compile(r"footer", re.I)
_VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
_CASE = {s.lower(): s for s in (
    "viewBox", "preserveAspectRatio", "clipPath", "clipPathUnits", "linearGradient", "radialGradient", "gradientTransform", "gradientUnits",
    "spreadMethod", "patternUnits", "patternContentUnits", "patternTransform", "maskUnits", "maskContentUnits", "foreignObject", "pathLength",
)}


class _Reader(HTMLParser):
    """What a page says about its logo. It reads; nothing in the page is run."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack: list[tuple[str, dict]] = []
        self.images: list[dict] = []
        self.links: list[dict] = []
        self.metas: list[dict] = []
        self.data: list[str] = []
        self.svgs: list[dict] = []
        self.base: str | None = None
        self._svg: list[str] | None = None
        self._ld: list[str] | None = None
        self._pictures: list[str] = []

    def _around(self) -> dict:
        up = self.stack[-14:]
        names = " ".join(f"{a.get('class', '')} {a.get('id', '')}" for _, a in up)
        anchor = next((a for t, a in reversed(up) if t == "a"), None)
        return {
            "head": any(t in ("header", "nav") or a.get("role") == "banner" for t, a in self.stack) or bool(_HEAD.search(names)),
            "foot": any(t == "footer" for t, _ in self.stack) or bool(_FOOT.search(names)),
            "href": anchor.get("href") if anchor else None,
            "near": " ".join(f"{a.get('class', '')} {a.get('id', '')} {a.get('aria-label', '')} {a.get('title', '')}" for _, a in up[-3:]),
        }

    def handle_starttag(self, tag, attrs):
        a = {k: v or "" for k, v in attrs}
        if self._svg is not None:
            self._svg.append(_tag(tag, a, tag in _VOID))
        elif tag == "svg":
            self._svg = [_tag(tag, a, False)]
            self.svgs.append({**self._around(), "attrs": a, "text": ""})
        elif tag == "img":
            self.images.append({**self._around(), "attrs": a, "sets": self._pictures[-4:]})
        elif tag == "source" and self.stack and self.stack[-1][0] == "picture":
            self._pictures.append(a.get("srcset") or a.get("data-srcset") or "")
        elif tag == "picture":
            self._pictures = []
        elif tag == "link":
            self.links.append(a)
        elif tag == "meta":
            self.metas.append(a)
        elif tag == "base" and self.base is None:
            self.base = a.get("href")
        elif tag == "script" and "ld+json" in a.get("type", "").lower():
            self._ld = []
        if tag not in _VOID:
            self.stack.append((tag, a))

    def handle_startendtag(self, tag, attrs):
        if self._svg is not None:
            self._svg.append(_tag(tag, {k: v or "" for k, v in attrs}, True))
        else:
            self.handle_starttag(tag, attrs)
            if tag not in _VOID:
                self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if self._svg is not None:
            self._svg.append(f"</{_CASE.get(tag, tag)}>")
            if tag == "svg" and not any(t == "svg" for t, _ in self.stack[:-1]):
                self.svgs[-1]["text"] = "".join(self._svg)
                self._svg = None
        if tag == "script" and self._ld is not None:
            self.data.append("".join(self._ld))
            self._ld = None
        for i in range(len(self.stack) - 1, max(-1, len(self.stack) - 40), -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                break
        if tag == "picture":
            self._pictures = []

    def handle_data(self, data):
        if self._ld is not None:
            self._ld.append(data)
        elif self._svg is not None:
            self._svg.append(html.escape(data, quote=False))


def _tag(tag: str, attrs: dict, end: bool) -> str:
    said = "".join(f' {_CASE.get(k, k)}="{html.escape(v)}"' for k, v in attrs.items() if re.fullmatch(r"[a-z_][a-z0-9_.-]*|xlink:href", k))
    space = ' xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"' if tag == "svg" else ""
    said = said.replace(' xmlns="http://www.w3.org/2000/svg"', "") if space else said
    return f"<{_CASE.get(tag, tag)}{space}{said}{'/' if end else ''}>"


# --- what a page offers ------------------------------------------------------------------------------


def _own_words(brand: str, domain: str) -> set[str]:
    from .logos import _FILLER, _tokens

    label = domain.split(".")[0].replace("-", "")
    words = [t for t in _tokens(brand.replace("\u2019", "'")) if t not in _FILLER]
    return {w for w in [*words, "".join(words), label] if len(w) >= 3} | {"".join(words)}


def _says(text: str, words: set[str]) -> bool:
    flat = re.sub(r"[^a-z0-9]", "", text.lower().replace("'", "").replace("\u2019", ""))
    return any(w and w in flat for w in words)


_PLAIN = {
    "logo", "logos", "home", "homepage", "page", "header", "main", "site", "the", "image", "img", "icon", "svg", "png", "white", "black", "color", "colour", "desktop",
    "mobile", "company", "brand", "go", "to", "link", "back", "return", "of", "and", "for", "a", "our", "website", "store", "official", "primary", "horizontal", "dark", "light",
}


def _names_another(text: str, words: set[str]) -> bool:
    """An alt text that names somebody, and not this brand."""
    said = [w for w in re.findall(r"[a-z]{3,}", text.lower()) if w not in _PLAIN]
    return bool(said) and not _says(text, words)


def _largest(srcset: str) -> str | None:
    """The widest picture of a srcset, up to what is worth having."""
    best = None
    for m in re.finditer(r"(\S+?)(?:\s+(\d+(?:\.\d+)?)([wx]))?\s*(?:,\s|,$|$)", srcset.strip()):
        n = float(m.group(2) or 1) * (400 if m.group(3) != "w" else 1)
        if best is None or best[0] < n <= 1600:
            best = (n, m.group(1))
    return best[1] if best else None


def _objects(x, depth=0):
    if depth > 8:
        return
    if isinstance(x, dict):
        yield x
        x = list(x.values())
    if isinstance(x, list):
        for v in x[:200]:
            yield from _objects(v, depth + 1)


def candidates(page: str, url: str, brand: str, domain: str) -> list[dict]:
    """What the page may mean by its logo, best evidence first: {url | svg, score, why}."""
    r = _Reader()
    try:
        r.feed(page)
        r.close()
    except (AssertionError, ValueError, RecursionError):
        pass
    base = urljoin(url, r.base) if r.base else url
    words = _own_words(brand, domain)
    front = urlsplit(url)
    out: list[dict] = []

    def add(src: str | None, score: float, why: str, **more):
        if src and src.strip() and score > 0 and (src.startswith("data:") or not _BLANK.search(src.rsplit("/", 1)[-1])):
            src = src.strip()
            try:
                out.append({"url": src if src.startswith("data:") else urljoin(base, src), "score": score, "why": why, **more})
            except ValueError:
                pass

    def home(href: str | None) -> bool:
        if href is None:
            return False
        try:
            u = urlsplit(urljoin(url, href))
        except ValueError:
            return False
        return (u.hostname or "").removeprefix("www.") == (front.hostname or "").removeprefix("www.") and (u.path.rstrip("/") in ("", front.path.rstrip("/")) or bool(re.fullmatch(r"/([a-z]{2}([-_][a-z]{2})?|home|index\.\w+)(/home)?/?", u.path, re.I))) and not href.startswith("#")

    def placed(e: dict, own: str, name: str) -> tuple[float, str]:
        """How sure it is that something standing here, called this, is the site's own logo."""
        called = bool(_LOGO.search(own))
        beside = bool(_LOGO.search(e["near"]))
        goes = home(e["href"])
        mine = _says(own, words)
        other = _OTHER.search(own)
        if other and not _says(other.group(0), words):
            return 0, ""
        if e["head"] and not e["foot"]:
            s = 72 if goes and (called or beside) else 66 if called and mine else 60 if goes and mine else 58 if beside and mine else 46 if goes else 0
        elif goes and (called or beside or mine):
            s = 60 if not e["foot"] else 46
        else:
            s = 0  # elsewhere in a page "logo" is as often a partner's, an app's or a picture of the shop front
        if s and mine:
            s += 6
        if s and _names_another(name, words):
            s -= 30
        return s, f"{'header' if e['head'] else 'footer' if e['foot'] else 'page'}{', links home' if goes else ''}{', called a logo' if called or beside else ''}{', named' if mine else ''}"

    for order, e in enumerate(r.images[:400]):
        a = e["attrs"]
        srcs = [_largest(s) for s in [a.get("srcset", ""), a.get("data-srcset", ""), *e["sets"]] if s]
        plain = [a.get(k) for k in ("data-src", "data-lazy-src", "data-original", "src") if a.get(k)]
        vector = next((s for s in [*plain, *srcs] if s and re.search(r"\.svg($|\?)|^data:image/svg", s)), None)
        src = vector or next((s for s in [*srcs, *plain] if s and not re.match(r"data:image/gif", s)), None)
        file = "" if not src or src.startswith("data:") else urlsplit(src).path.rsplit("/", 1)[-1]
        alt = f"{a.get('alt', '')} {a.get('title', '')}".strip()
        s, why = placed(e, f"{a.get('class', '')} {a.get('id', '')} {alt} {file}", alt)
        if a.get("itemprop") == "logo":
            s, why = max(s, 64), "itemprop logo"
        add(src, s - min(8, order * 0.4), f"img: {why}", loose=not home(e["href"]) and a.get("itemprop") != "logo")
    whole = {i: e["text"] for i, e in enumerate(r.svgs) if e["text"]}
    for order, e in enumerate(r.svgs[:300]):
        if not e["text"]:
            continue
        a = e["attrs"]
        title = " ".join(re.findall(r"<title[^>]*>([^<]*)<", e["text"])[:1])
        name = f"{title} {a.get('aria-label', '')}".strip()
        s, why = placed(e, f"{a.get('class', '')} {a.get('id', '')} {name}", name)
        # one that only says "home" may be the little house
        if s and not (_LOGO.search(f"{a.get('class', '')} {a.get('id', '')} {name} {e['near']}") or _says(name, words)):
            s = 0
        if s:
            text = _with_parts(e["text"], whole)
            out.append({"svg": text, "score": s - 4 - min(8, order * 0.4), "why": f"inline svg: {why}", "url": url})
    for block in r.data[:40]:
        try:
            doc = json.loads(block)
        except (ValueError, RecursionError):
            continue
        for o in _objects(doc):
            logo = o.get("logo")
            if isinstance(logo, list) and logo:
                logo = logo[0]
            if isinstance(logo, dict):
                logo = logo.get("url") or logo.get("contentUrl")
            if isinstance(logo, list) and logo:
                logo = logo[0]
            if isinstance(logo, str):
                name = str(o.get("name") or "")
                add(logo, 62 - (30 if _names_another(name, words) else 0), "schema.org logo")
    for a in r.links:
        rel, href = a.get("rel", "").lower().split(), a.get("href")
        side = max([int(x) for x in re.findall(r"(\d+)x\d+", a.get("sizes", ""))[:8]], default=0)
        if "logo" in rel or a.get("itemprop") == "logo":
            add(href, 60, "link logo")
        elif any(x.startswith("apple-touch-icon") for x in rel):
            add(href, 48 + min(side, 180) / 180, "touch icon", icon=True)
        elif "icon" in rel:
            vector = bool(re.search(r"\.svg($|\?)", href or ""))
            add(href, 46 if vector else 45 if side >= 128 else 39 if side >= 64 else 34, "icon", icon=True)
        elif "manifest" in rel and href:
            add(href, 47, "manifest", manifest=True)
    for m in r.metas:
        what = (m.get("property") or m.get("name") or m.get("itemprop") or "").lower()
        src = m.get("content", "")
        if what == "logo" or what == "og:logo":
            add(src, 60, what)
        elif what in ("og:image", "og:image:secure_url", "twitter:image") and _LOGO.search(src.rsplit("/", 1)[-1]):
            add(src, 42, "og:image called a logo")
        elif what == "msapplication-tileimage":
            add(src, 40, "tile", icon=True)
    add(urljoin(url, "/favicon.ico"), 30, "favicon", icon=True)
    # several "logos" in the header that lead nowhere are products or sister brands, not the shop's own
    loose = [c for c in out if c.get("loose")]
    if len({re.sub(r"[^a-z]", "", c["url"].rsplit("/", 1)[-1].lower())[:24] for c in loose}) > 2:
        out = [c for c in out if not c.get("loose")]
    # the same picture may be said twice: the better evidence stands, and a second voice counts a little
    best: dict[str, dict] = {}
    for c in sorted(out, key=lambda c: -c["score"]):
        k = c.get("svg") or c["url"]
        if k in best:
            if best[k]["why"] != c["why"]:
                best[k]["score"] += 2
        else:
            best[k] = c
    return sorted(best.values(), key=lambda c: -c["score"])


def _with_parts(text: str, svgs: dict[int, str]) -> str:
    """An inline drawing that borrows a part kept elsewhere in the page gets that part put in."""
    need = {x for x in re.findall(r"href=\"#([^\"]+)\"", text) if f'id="{x}"' not in text}
    more = ""
    for x in list(need)[:4]:
        for t in svgs.values():
            m = re.search(rf'<(symbol|g|path)\b[^>]*\bid="{re.escape(x)}".*?</\1>', t, re.S)
            if m:
                more += m.group(0)
                if m.group(1) == "symbol" and 'viewBox="' not in text.split(">", 1)[0]:
                    vb = re.search(r'viewBox="[^"]*"', m.group(0).split(">", 1)[0])
                    if vb:
                        text = text.replace("<svg", f"<svg {vb.group(0)}", 1)
                break
    if not more:
        return text
    head, _, rest = text.partition(">")
    return f"{head}><defs>{more}</defs>{rest}"


# --- looking at a picture ------------------------------------------------------------------------------


def picture(body: bytes):
    """An sRGB RGBA picture of sane size, or None. What it is is read off the bytes, not off its name."""
    from PIL import Image, ImageCms

    head = body[:1024].lstrip(b"\xef\xbb\xbf \r\n\t").lower()
    if head.startswith((b"<svg", b"<?xml", b"<!--", b"<!doctype svg")):
        body = svgraster.raster(body) or b""
    if not body or len(body) > PICTURE_BYTES:
        return None
    try:
        im = Image.open(io.BytesIO(body), formats=["PNG", "JPEG", "WEBP", "GIF", "ICO", "AVIF"])
        if im.width * im.height > MAX_PIXELS or max(im.size) > 8192 or min(im.size) < 8:
            return None
        im.seek(0)
        icc = im.info.get("icc_profile")
        if icc and im.mode in ("RGB", "RGBA", "CMYK"):
            try:
                im = ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(io.BytesIO(icc)), ImageCms.createProfile("sRGB"), outputMode="RGBA" if im.mode == "RGBA" else "RGB")
            except (ImageCms.PyCMSError, OSError, ValueError):
                pass
        im = im.convert("RGBA")
        im.thumbnail((KEEP_SIDE, KEEP_SIDE), Image.LANCZOS)
        return im
    except Exception:
        return None


def look(im) -> tuple[float, str]:
    """What the picture itself says for or against being a logo. (-100, why) refuses it."""
    import numpy as np

    from .logos import cut_out, prepare

    a = np.asarray(cut_out(im))
    ink = a[..., 3] > 128
    if ink.mean() < 0.004:
        return -100, "empty"
    ys, xs = np.flatnonzero(ink.any(axis=1)), np.flatnonzero(ink.any(axis=0))
    w, h = int(xs[-1] - xs[0]) + 1, int(ys[-1] - ys[0]) + 1
    if h < 24 or w < 48 or (w < 1.6 * h and h < 56):
        return -100, "too small"
    if not 0.4 < w / h < 14:
        return -100, "not the shape of a sign"
    seen = a[ink][:, :3]
    # a logo is a few flat colours and the blends between them; a photograph is never the same twice
    bins = np.bincount((seen[:, 0] >> 4).astype(int) << 8 | (seen[:, 1] >> 4).astype(int) << 4 | seen[:, 2] >> 4, minlength=4096)
    few = np.sort(bins)[::-1][:12].sum() / len(seen)
    many = int((bins > len(seen) * 0.0005).sum())
    full = ink[ys[0] : ys[-1] + 1, xs[0] : xs[-1] + 1].mean() > 0.97
    if few < 0.45 or (few < 0.6 and many > 150) or (full and few < 0.75 and many > 90):
        return -100, "a photograph"
    if prepare(im) is None:
        return -100, "nothing in it"
    s = 0.0
    s += 8 if 1.5 <= w / h <= 8 else 0
    s += 4 if h >= 90 else 0 if h >= 48 else -6
    s -= 8 if few < 0.7 else 0
    return s, f"{w}x{h}"


def _plain_edge(im) -> bool:
    import numpy as np

    from .logos import _ground

    return _ground(np.asarray(im))[1] > 0.9


# --- the two sources ---------------------------------------------------------------------------------------


class Source:
    """A shelf of the cache: what was found under a name, or that nothing was, and when."""

    def __init__(self, root: Path, name: str):
        self.root, self.name = Path(root) / name, name

    def get(self, key: str) -> dict | None:
        from .logos import _read

        r = _read(self.root / f"{key}.json")
        if r is None:
            return None
        if r.get("status") == "ok":
            return r if (self.root / f"{key}.png").is_file() else None
        days = MISS_DAYS if r.get("status") == "miss" else RETRY_DAYS
        return r if time.time() - r.get("fetched", 0) < days * 86400 else None

    def put(self, key: str, rec: dict, im=None) -> dict:
        self.root.mkdir(parents=True, exist_ok=True)
        if im is not None:
            b = io.BytesIO()
            im.save(b, "PNG", optimize=True)
            write_atomic(self.root / f"{key}.png", b.getvalue())
            rec = {**rec, "status": "ok", "file": f"{key}.png", "size": list(im.size)}
        rec = {"v": 1, "key": key, "source": self.name, "fetched": int(time.time()), **rec}
        write_atomic(self.root / f"{key}.json", json.dumps(rec, indent=1, ensure_ascii=False))
        return rec


def _plain(markup, most: int = 120) -> str:
    text = html.unescape(re.sub(r"<[^>]*>", " ", str(markup or "")))
    return re.sub(r"\s+", " ", text).strip()[:most]


def from_commons(web: webfetch.Web, shelf: Source, qid: str, files: list[str]) -> dict | None:
    """The logo Wikidata names for a brand, as Commons draws it, with its licence and author. None: not now."""
    why = "no logo on Wikidata" if not files else "only old marks and photographs on Wikidata"
    for f in [f for f in files if not _BYGONE.search(f)][:2]:
        try:
            q = f"{COMMONS}?action=query&prop=imageinfo&iiprop=url%7Cextmetadata%7Csize%7Csha1&iiurlwidth=960&format=json&titles={quote('File:' + f, safe='')}"
            page = web.get(q, 1 << 20, "application/json", robots=False)
            if page.status != 200:
                return shelf.put(qid, {"status": "retry", "why": f"Commons: HTTP {page.status}"})
            info = next(iter(json.loads(page.body)["query"]["pages"].values()))["imageinfo"][0]
            pic = web.get(info.get("thumburl") or info["url"], PICTURE_BYTES, "image/*")
            if pic.status != 200:
                return shelf.put(qid, {"status": "retry", "why": f"Commons: HTTP {pic.status}"})
        except webfetch.Busy:
            return None
        except webfetch.Unreachable as exc:
            return shelf.put(qid, {"status": "retry", "why": f"Commons: {exc}"})
        except (webfetch.Refused, ValueError, KeyError, IndexError, TypeError, StopIteration):
            why = "no such file on Commons"
            continue
        im = picture(pic.body)
        if im is None:
            why = "not a usable picture"
            continue
        s, why = look(im)
        if s > -100 and pic.body.startswith(b"\xff\xd8") and not _plain_edge(im):
            s, why = -100, "a photograph"
        if s <= -100:
            continue
        m = info.get("extmetadata") or {}
        said = {k: _plain((m.get(n) or {}).get("value")) for k, n in (("licence", "LicenseShortName"), ("licenceUrl", "LicenseUrl"), ("author", "Artist"))}
        if not said["licenceUrl"].startswith("http"):
            said["licenceUrl"] = ""
        return shelf.put(qid, {"url": info["url"], "page": info.get("descriptionurl"), "title": f, **said, "sha256": hashlib.sha256(pic.body).hexdigest()}, im)
    return shelf.put(qid, {"status": "miss", "why": why})


def _data(url: str) -> bytes:
    head, _, rest = url.partition(",")
    raw = unquote_to_bytes(rest[: PICTURE_BYTES * 2])
    try:
        return base64.b64decode(raw + b"==") if head.endswith("base64") else raw
    except ValueError:
        return b""


def _icons(web: webfetch.Web, c: dict) -> list[dict]:
    """The largest plain icon of a web app manifest."""
    page = web.get(c["url"], 1 << 20, "application/manifest+json,application/json,*/*;q=0.5")
    try:
        icons = json.loads(page.body.decode("utf-8-sig"))["icons"] if page.status == 200 else []
        sized = [(max([int(x) for x in re.findall(r"(\d+)x", str(i.get("sizes", "")))], default=0), i["src"]) for i in icons if isinstance(i, dict) and "monochrome" not in str(i.get("purpose", ""))]
        side, src = max(sized)
        return [{**c, "manifest": False, "icon": True, "url": urljoin(page.url, src), "why": "manifest icon"}] if side >= 96 else []
    except (ValueError, KeyError, TypeError, AttributeError):
        return []


def from_website(web: webfetch.Web, shelf: Source, domain: str, brand: str) -> dict:
    """The logo a brand's own front page shows, or why there is none."""
    from .logos import affinity, registrable

    page, why, again = None, "", False
    for u in (f"https://www.{domain}/", f"https://{domain}/", f"http://www.{domain}/"):
        try:
            page = web.get(u, PAGE_BYTES, "text/html,application/xhtml+xml")
            if page.status == 200:
                break
            why, again, page = f"HTTP {page.status}", page.status >= 500 or page.status == 429, None
            if not again:
                break  # it answered, and the answer is no
        except webfetch.Refused as exc:
            why, again = str(exc), False
            break
        except webfetch.Unreachable as exc:
            why, again = str(exc), True
    if page is None:
        return shelf.put(domain, {"status": "retry" if again else "miss", "why": why})
    now = registrable(urlsplit(page.url).hostname or "")
    if now != domain and not affinity(brand, now) and now.split(".")[0] != domain.split(".")[0]:
        return shelf.put(domain, {"status": "miss", "why": f"it leads to {now}"})
    text = page.body.decode("utf-8", "replace")
    if "html" not in page.type and "<html" not in text[:4000].lower():
        return shelf.put(domain, {"status": "miss", "why": "not a web page"})
    if re.search(r"<title[^>]*>[^<]*(access denied|just a moment|attention required|are you a robot|domain (is )?for sale|coming soon|parked)", text[:20000], re.I):
        return shelf.put(domain, {"status": "miss", "why": "turned away, or nobody home"})
    best, tried, todo = None, [], candidates(text, page.url, brand, domain)[:16]
    fetched = 0
    while todo and fetched < TRIES:
        c = todo.pop(0)
        if best and c["score"] + 12 <= best[0]:
            break
        try:
            if c.get("manifest"):
                todo = sorted([*_icons(web, c), *todo], key=lambda c: -c["score"])
                continue
            if "svg" in c:
                body = c["svg"].encode()
            elif c["url"].startswith("data:"):
                body = _data(c["url"])
            else:
                fetched += 1
                got = web.get(c["url"], PICTURE_BYTES, "image/svg+xml,image/png,image/webp,image/*;q=0.8")
                body = got.body if got.status == 200 else b""
        except (webfetch.Refused, webfetch.Unreachable) as exc:
            tried.append(f"{c['why']}: {exc}")
            continue
        im = picture(body)
        s, said = look(im) if im is not None else (-100, "not a usable picture")
        total = c["score"] + s
        tried.append(f"{c['why']}: {said}, {total:.0f}" if s > -100 else f"{c['why']}: {said}")
        if s > -100 and total >= ENOUGH and (best is None or total > best[0]):
            best = (total, c, im, body)
        if best and best[0] >= SURE:
            break
    if best is None:
        return shelf.put(domain, {"status": "miss", "why": "no convincing logo", "tried": tried})
    total, c, im, body = best
    at = c["url"] if not c["url"].startswith("data:") and "svg" not in c else page.url
    return shelf.put(domain, {"url": at, "page": page.url, "how": c["why"], "score": round(total, 1), "tried": tried, "sha256": hashlib.sha256(body).hexdigest()}, im)


class Finder:
    """The free sources for one run, in the order the setting gives them."""

    def __init__(self, root: Path, order: list[str], most: int, web: webfetch.Web | None = None):
        self.order = [s for s in order if s in ("commons", "website")]
        self.shelves = {s: Source(root, s) for s in ("commons", "website")}
        self.left, self.web, self.asked = most, web, 0

    def key(self, source: str, domain: str, qid: str | None) -> str | None:
        return qid if source == "commons" else domain

    def on_file(self, source: str, domain: str, qid: str | None) -> dict | None:
        k = self.key(source, domain, qid)
        return self.shelves[source].get(k) if k else None

    def ask(self, wanted: list[dict], logos_of) -> None:
        """Fill the cache for these brands ({domain, qid, brand}), the most wanted first, several hosts at a time.

        `logos_of(qids)` gives the files Wikidata names. A brand stops at its first source with a logo."""
        todo = [w for w in wanted if self._missing(w)][: max(0, self.left)]
        if not todo or not self.order:
            return
        self.left -= len(todo)
        self.asked += len(todo)
        self.web = self.web or webfetch.Web()
        files = logos_of([w["qid"] for w in todo if w["qid"]]) if "commons" in self.order else {}

        def one(w):
            for s in self.order:
                rec = self.on_file(s, w["domain"], w["qid"])
                try:
                    if rec is None and s == "commons" and w["qid"] in files:
                        rec = from_commons(self.web, self.shelves[s], w["qid"], files[w["qid"]])
                    elif rec is None and s == "website":
                        rec = from_website(self.web, self.shelves[s], w["domain"], w["brand"])
                except Exception as exc:  # one odd page must not cost the others theirs
                    print(f"  logos   {w['domain']}: {exc.__class__.__name__}", flush=True)
                    if s == "website":
                        self.shelves[s].put(w["domain"], {"status": "retry", "why": exc.__class__.__name__})
                    continue
                if rec and rec["status"] == "ok":
                    return

        with ThreadPoolExecutor(WORKERS) as pool:
            list(pool.map(one, todo))

    def _missing(self, w: dict) -> bool:
        for s in self.order:
            if self.key(s, w["domain"], w["qid"]) is None:
                continue
            rec = self.on_file(s, w["domain"], w["qid"])
            if rec is None:
                return True
            if rec["status"] == "ok":
                return False
        return False


def sources() -> list[str]:
    """The order of sources: $PIEDMONT_LOGO_SOURCES, separated by commas; `none` for lettering only."""
    said = os.environ.get("PIEDMONT_LOGO_SOURCES")
    if said is None or not said.strip():
        return ["commons", "website", "logo.dev"]
    return [s for s in dict.fromkeys(x.strip().lower() for x in said.split(",")) if s in ("commons", "website", "logo.dev")]


def finder(root: Path, order: list[str], most: int | None = None) -> Finder:
    """`most`: brands to look for in a run ($PIEDMONT_LOGO_SITES_MAX, 600)."""
    v = os.environ.get("PIEDMONT_LOGO_SITES_MAX", "").strip()
    return Finder(root, order, max(0, most) if most is not None else int(v) if v.isdigit() else 600)
