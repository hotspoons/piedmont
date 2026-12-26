"""Brand logos for the signs: which shops are a known brand, and the brand's own mark, from logo.dev.

    python -m piedmont_bake logos <slug|all> --dry-run    count the brands and the cost; spends nothing
    python -m piedmont_bake logos <slug|all>              fetch what the cache lacks, write web/logos.*

`export` runs the same thing at its end, so a fresh map gets its logos by itself. It never fails a
bake: no key, no network, no credits and no logo all mean the sign keeps its lettering.

WHO GETS ONE. A wrong company's logo is worse than plain text, so a brand is turned into a domain only
on evidence somebody mapped: `brand:website`; `brand:wikidata` and the official website Wikidata
gives for it; or a website whose own name is the shop's name (`affinity`). A bare name is never
looked up. A site that belongs to the parent (Courtyard's page on marriott.com) is refused, because
the parent's logo is what would come back.

WHAT IT COSTS (logo.dev docs, read 2026-12-26). Files to keep must come from the REST API; their CDN
is for display only and its terms forbid copying from it. A brandmark (the wide lockup, what a shop
hangs over its door) is 3 credits and a square logo 2, at 1 cent a credit, billed once per domain
per day. "Not found" and "still indexing" are free, and so is the download. Hence:

  * one cache for every map, `$PIEDMONT_DATA/cache/logos/<domain>.json` and the image beside it.
    A hit is kept for good, a miss for MISS_DAYS. A rebake asks for nothing.
  * at most PIEDMONT_LOGO_MAX_REQUESTS API requests a run (default 100), one at a time, and the
    first 401, 402, 403, 429 or anything unexpected ends the asking for that run.
  * at most PIEDMONT_LOGO_MAX new logos a map, when it is set: the brands with the most signs first.
  * chains only, unless PIEDMONT_LOGO_SCOPE=all adds the shops known by their own website.

The key is $LOGO_DEV_SECRET_KEY (an `sk_` key) or the file $LOGO_DEV_SECRET_KEY_FILE names, read here
and written nowhere. A request carries a
domain and nothing else. The API has no generated monograms: a brand without a logo is a 404.
"""
from __future__ import annotations

import contextlib
import hashlib
import io
import json
import os
import re
import time
import unicodedata
from pathlib import Path
from urllib.parse import urlsplit

from . import ktx2, write_atomic

KEY_ENV = "LOGO_DEV_SECRET_KEY"
API = "https://api.logo.dev"
IMAGE_HOST = "img.logo.dev"
WIKIDATA = "https://www.wikidata.org/w/api.php"
AGENT = {"User-Agent": "map-bake/1.0"}
#: credits a request, by route, in the order they are tried
COST = {"brandmark": 3, "logo": 2}
MISS_DAYS = 180
WIKIDATA_DAYS = 365
MAX_BYTES = 3 << 20
MAX_SIDE = 2048

# --- which places can carry a sign ---------------------------------------------------------------
# The same two expressions as apps/game/src/world/shopsigns.ts (a test holds them together): a brand
# that is never drawn must never be paid for.
TRADES = r"^(shop=|tourism=(hotel|hostel|museum|gallery)|amenity=(restaurant|cafe|fast_food|bar|pub|bank|pharmacy|ice_cream|cinema|theatre|clinic|dentist|doctors|post_office|library|nightclub|veterinary|childcare))"
OFFICES = r"^(office=|amenity=(school|college|university|courthouse|townhall|police|fire_station))"
_SIGNED = re.compile(f"{TRADES}|{OFFICES}")

# --- names and domains ----------------------------------------------------------------------------
#: hosts where many businesses have a page: the logo there is the host's
SHARED = {
    "facebook.com", "instagram.com", "twitter.com", "x.com", "linkedin.com", "youtube.com", "tiktok.com", "yelp.com",
    "google.com", "goo.gl", "business.site", "blogspot.com", "wordpress.com", "wixsite.com", "weebly.com", "squarespace.com",
    "square.site", "squareup.com", "toasttab.com", "clover.com", "godaddysites.com", "myshopify.com", "webflow.io",
    "ubereats.com", "doordash.com", "grubhub.com", "opentable.com", "resy.com", "tripadvisor.com", "menufy.com", "chownow.com",
    "linktr.ee", "bit.ly", "tinyurl.com", "github.io", "wikipedia.org", "wikidata.org", "archive.org", "etsy.com", "ebay.com",
}
#: the shop's mapped domain, but what logo.dev has there is the company that owns it (seen on the sheet,
#: 2026-12-26): DSW wore "Designer Brands", T.J. Maxx "TJX", Chico's "Chico's FAS". They keep their lettering
PARENTS = {"designerbrands.com", "tjmaxx.com", "chicosfas.com"}
_TWO_PART = {"co", "com", "org", "net", "ac", "gov", "edu", "or", "ne"}
_FILLER = {"the", "of", "and", "a", "an", "at", "by", "in", "on", "for", "inc", "llc", "llp", "ltd", "co", "company", "corp"}
_TYPE = {
    "restaurant", "cafe", "coffee", "bar", "grill", "kitchen", "pub", "pizza", "deli", "bakery", "shop", "store", "market",
    "bank", "pharmacy", "hotel", "inn", "suites", "museum", "gallery", "theatre", "theater", "school", "elementary",
    "middle", "high", "college", "university", "library", "clinic", "dental", "center", "centre", "group", "office",
    "salon", "spa", "washington", "dc", "maryland", "md", "virginia", "va",
}
_LOCALE = re.compile(r"^([a-z]{2}([-_][a-z]{2})?|index\.\w+|home)$", re.I)


def host_of(url: str | None) -> str | None:
    """The host a tag names, or None if it is not a public domain name."""
    if not url:
        return None
    u = str(url).split(";")[0].strip()
    try:
        h = (urlsplit(u if "//" in u else "//" + u).hostname or "").rstrip(".").encode("idna").decode().lower()
    except (UnicodeError, ValueError):
        return None
    ok = re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,30}", h)
    return h if ok and len(h) <= 120 else None


def registrable(host: str) -> str:
    p = host.split(".")
    n = 3 if len(p) > 2 and len(p[-1]) == 2 and p[-2] in _TWO_PART else 2
    return ".".join(p[-n:])


def _tokens(name: str) -> list[str]:
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower().replace("'", "")
    s = re.sub(r"\b(\w)&(\w)\b|\b(at)&(t)\b", lambda m: "".join(filter(None, m.groups())), s).replace("&", " and ")
    return [t for t in re.split(r"[^a-z0-9]+", s.replace("`", "")) if t]


def affinity(name: str, domain: str) -> bool:
    """Is this domain named after this business? Most of the name in the domain AND most of the domain in the name."""
    label = re.sub(r"[^a-z0-9]", "", domain.split(".")[0])
    # a typographic apostrophe drops out in the ASCII fold, as a plain one does
    words = [t for t in _tokens(name.replace("\u2019", "'")) if t not in _FILLER]
    if not label or not words:
        return False
    whole = "".join(words)
    if len(label) >= 3 and (label == whole or label == "".join(w[0] for w in words)):
        return True
    own = [t for t in words if t not in _TYPE] or words
    # a type word counts against the match when it is what tells the brand from its parent
    named = sum(len(t) for t in words if t in own or t in ("inn", "suites", "garden"))
    hit = sum(len(t) for t in own if len(t) >= 3 and t in label)
    said = sum(len(t) for t in words if len(t) >= 3 and t in label)
    return hit >= 0.6 * named and hit > 0 and said >= 0.6 * len(label)


def own_domain(url: str | None, name: str, trust_root: bool) -> str | None:
    """
    The domain to ask for, given a url and the brand's name.

    `trust_root`: the url came from the brand's own record, so the front page of a domain is the
    brand's whatever it is called (dunkindonuts.com). A page or a subdomain of somebody's site is
    only the brand's when the domain is named after it.
    """
    h = host_of(url)
    if not h:
        return None
    d = registrable(h)
    if d in SHARED or h in SHARED:
        return None
    if affinity(name, d):
        return d
    if not trust_root:
        return None
    u = str(url).split(";")[0].strip()
    path = [p for p in urlsplit(u if "//" in u else "//" + u).path.split("/") if p]
    sub = h[: -len(d)].strip(".")
    return d if re.fullmatch(r"|www\d?|us|en|m", sub) and all(_LOCALE.match(p) for p in path) else None


# --- the cache --------------------------------------------------------------------------------------


def _read(p: Path) -> dict | None:
    try:
        d = json.loads(p.read_text())
        return d if isinstance(d, dict) else None
    except (OSError, ValueError):
        return None


class Store:
    """Everything ever fetched, for all maps. Domains and Q-ids are checked before they name a file."""

    def __init__(self, root: Path):
        self.root = Path(root)

    def get(self, domain: str) -> dict | None:
        """The answer on file, or None when it has to be asked (again)."""
        r = _read(self.root / f"{domain}.json")
        if r is None:
            return None
        if r.get("status") == "ok":
            return r if (self.root / str(r.get("file", "?"))).is_file() else None
        if r.get("status") == "miss":
            return r if time.time() - r.get("fetched", 0) < MISS_DAYS * 86400 else None
        return None

    def pending_url(self, domain: str) -> dict | None:
        """A lookup already paid for whose picture never arrived, while its link still works."""
        r = _read(self.root / f"{domain}.json")
        return r if r and r.get("status") == "url" and r.get("until", 0) > time.time() else None

    def put(self, domain: str, rec: dict) -> dict:
        rec = {"v": 1, "domain": domain, "fetched": int(time.time()), **rec}
        write_atomic(self.root / f"{domain}.json", json.dumps(rec, indent=1))
        return rec

    @contextlib.contextmanager
    def lock(self):
        """Two bakes at once must not both pay for the same brand."""
        import fcntl

        self.root.mkdir(parents=True, exist_ok=True)
        with open(self.root / ".lock", "w") as f:
            fcntl.flock(f, fcntl.LOCK_EX)
            yield


def official_sites(store: Store, qids: list[str], online: bool = True) -> dict[str, list[str]]:
    """Wikidata's official website (P856) for each brand, best first. Free, and cached like the rest."""
    out: dict[str, list[str]] = {}
    ask = []
    for q in dict.fromkeys(qids):
        r = _read(store.root / "wikidata" / f"{q}.json")
        if r and time.time() - r.get("fetched", 0) < WIKIDATA_DAYS * 86400:
            out[q] = r["urls"]
        else:
            ask.append(q)
    if ask and online:
        import requests

        try:
            for i in range(0, len(ask), 25):
                part = ask[i : i + 25]
                for wait in (1, 0):
                    r = requests.get(WIKIDATA, params={"action": "wbgetentities", "ids": "|".join(part), "props": "claims", "format": "json", "maxlag": 5}, headers=AGENT, timeout=40)
                    if r.status_code not in (429, 503) or not wait:
                        break
                    after = r.headers.get("Retry-After", "")
                    time.sleep(min(60, int(after)) if after.isdigit() else 10)
                r.raise_for_status()
                ents = r.json()["entities"]
                for q in part:
                    if q not in ents:
                        continue
                    urls = _websites(ents[q])
                    write_atomic(store.root / "wikidata" / f"{q}.json", json.dumps({"fetched": int(time.time()), "urls": urls}))
                    out[q] = urls
                if i + 25 < len(ask):
                    time.sleep(1)  # a free service, asked politely
        except (requests.RequestException, ValueError, KeyError) as exc:
            print(f"  logos   wikidata: {exc.__class__.__name__} {getattr(getattr(exc, 'response', None), 'status_code', '')}; brands it would have placed keep their lettering", flush=True)
    return out


def _websites(entity: dict) -> list[str]:
    got = []
    for c in (entity.get("claims") or {}).get("P856", []):
        v = ((c.get("mainsnak") or {}).get("datavalue") or {}).get("value")
        if not isinstance(v, str) or c.get("rank") == "deprecated" or "P582" in (c.get("qualifiers") or {}):
            continue
        h = host_of(v) or ""
        got.append((c.get("rank") != "preferred", _abroad(registrable(h)), len(got), v))
    return [g[3] for g in sorted(got)]


# --- the brands of one map ---------------------------------------------------------------------------


def places(site_dir: Path) -> list[dict]:
    """Every named place that stands in a building and can carry a sign, with its ENU position and raw tags."""
    from shapely import STRtree
    from shapely.geometry import shape

    from .buildings import POI_KEYS, POI_NOISE, _to_site
    from .export import _enu
    from .geo import Frame

    site = json.loads((site_dir / "site.json").read_text())
    # the stored frame, as export has it, so a place lands exactly where the map put it
    fr = site.get("frame")
    frame = Frame(fr["epsg"], tuple(fr["origin"])) if fr else Frame.at(site["lon"], site["lat"])
    feats = json.loads((site_dir / "osm.geojson").read_text())["features"]
    walls, cand = [], []
    for f in feats:
        p = f["properties"]
        built = "building" in p and f["geometry"]["type"] == "Polygon"
        kind = next((f"{k}={p[k]}" for k in POI_KEYS if k in p), "")
        named = bool(p.get("name")) and kind not in POI_NOISE and bool(_SIGNED.match(kind) or built)
        if not built and not named:
            continue
        try:
            g = shape(f["geometry"])
            if built:
                walls.append(g)
            if named and not g.is_empty:
                cand.append((g.centroid, built, p))
        except Exception:
            continue
    tree = STRtree(walls) if walls else None
    out = []
    for c, built, p in cand:
        if not built and (tree is None or not len(tree.query(c, predicate="intersects"))):
            continue
        q = _to_site(c, frame, 0.0, 0.0)
        out.append({"at": _enu(frame, q.x, q.y, 1), "name": p["name"], "tags": p})
    return out


def resolve(found: list[dict], sites: dict[str, list[str]], scope: str = "brands") -> dict[str, list[dict]]:
    """domain -> the places that are that brand. Whatever is in doubt is left out."""
    by: dict[str, list[dict]] = {}
    for pl in found:
        t = pl["tags"]
        q = _qid(t)
        brand = t.get("brand") or pl["name"]
        if brand.strip().lower() in ("independent", "none", "no", "yes", "local"):
            continue  # somebody said it is not a chain, whatever the other tags say
        d = own_domain(t.get("brand:website"), brand, True)
        if not d:
            of_brand = [own_domain(u, brand, True) for u in sites.get(q or "", [])]
            of_place = own_domain(t.get("website") or t.get("contact:website"), brand, False) if t.get("brand") or q or scope == "all" else None
            # Wikidata lists a chain's site in every country; the map's own link settles which is meant here
            had = [x for x in [*of_brand[:1], of_place, *of_brand[1:]] if x]
            d = min(had, key=_abroad, default=None)
        if d and d not in PARENTS:
            by.setdefault(d, []).append({**pl, "brand": brand, "id": q or brand})
    for d, ps in list(by.items()):
        # two brands on one domain: it is the logo of the one it is named after, not of the other
        if len({p["id"] for p in ps}) > 1:
            by[d] = [p for p in ps if affinity(p["brand"], d)]
            if not by[d]:
                del by[d]
    return dict(sorted(by.items(), key=lambda kv: (-len(kv[1]), kv[0])))


def _abroad(domain: str) -> bool:
    return not domain.endswith((".com", ".org", ".us", ".net", ".gov", ".edu")) or domain.count(".") > 1


def _qid(t: dict) -> str | None:
    q = str(t.get("brand:wikidata") or "").split(";")[0].strip()
    return q if re.fullmatch(r"Q\d{1,12}", q) else None


# --- asking logo.dev -------------------------------------------------------------------------------------


class Client:
    """One run's worth of requests: counted, one at a time, and over at the first refusal."""

    def __init__(self, store: Store, key: str | None, cap: int, api: str | None = None):
        self.store, self.key, self.left = store, key, cap
        self.api = (api or os.environ.get("PIEDMONT_LOGO_API") or API).rstrip("/")
        self.made = self.credits = 0
        self.balance: str | None = None
        self.stopped: str | None = None if key else f"no key (${KEY_ENV})"

    def fetch(self, domain: str) -> dict | None:
        """The brand's record, from the cache or from logo.dev; None when it could not be asked."""
        rec = self.store.get(domain)
        if rec or self.stopped:
            return rec
        import requests

        try:
            with self.store.lock():
                rec = self.store.get(domain)  # another bake may have just paid for it
                if rec:
                    return rec
                waiting = self.store.pending_url(domain)
                return self._download(domain, waiting) if waiting else self._ask(domain)
        except requests.RequestException as exc:
            # the class only: the text of a proxy's error can carry the request
            self.stopped = f"network: {exc.__class__.__name__}"
            return None

    def _ask(self, domain: str) -> dict | None:
        import requests

        for kind in COST:
            if self.left <= 0:
                self.stopped = "the request cap for this run"
                return None
            self.left -= 1
            self.made += 1
            r = requests.get(f"{self.api}/v2/brands/{kind}", params={"domain": domain}, headers={**AGENT, "Authorization": f"Bearer {self.key}"}, timeout=30, allow_redirects=False)
            paid = r.headers.get("Credits-Charged") == "1"
            if paid:
                self.credits += COST[kind]
            self.balance = r.headers.get("Credits-Remaining", self.balance)
            if r.status_code == 202:
                return None  # being indexed for the first time: free, and the next bake asks again
            if r.status_code not in (200, 404):
                self.stopped = f"HTTP {r.status_code}"
                return None
            try:
                data = r.json()["data"]
                if r.status_code == 200:
                    rec = {"status": "url", "kind": kind, "url": str(data["url"]), "until": int(time.time()) + 20 * 3600, "etag": data.get("etag"), "brand_id": data.get("brand_id")}
                    return self._download(domain, self.store.put(domain, rec))
                # "not_found" is said both of a brand they do not know and of one that only lacks this
                # kind of picture (td.com, 2026-12-26); only the second is billed, and may have the other
                if data.get("status") == "not_found" and not paid:
                    break
            except (ValueError, KeyError, TypeError, AttributeError):
                self.stopped = "an answer that is not the documented one"
                return None
        return self.store.put(domain, {"status": "miss"})

    def _download(self, domain: str, rec: dict) -> dict | None:
        """The picture behind the signed link. The link is the credential: the key is not sent."""
        import requests

        u = urlsplit(rec["url"])
        fake = urlsplit(self.api)
        if not ((u.scheme == "https" and u.netloc == IMAGE_HOST) or (self.api != API and (u.scheme, u.netloc) == (fake.scheme, fake.netloc))):
            return self.store.put(domain, {"status": "miss", "why": "link to another host"})
        r = requests.get(rec["url"], params={"size": 800, "format": "png"}, headers=AGENT, timeout=30, allow_redirects=False, stream=True)
        with r:
            if r.status_code != 200:
                self.stopped = f"download HTTP {r.status_code}"
                return None
            body = r.raw.read(MAX_BYTES + 1, decode_content=True)
        img = decode(body)
        if img is None:
            return self.store.put(domain, {"status": "miss", "why": "not a usable picture"})
        write_atomic(self.store.root / f"{domain}.png", body)
        return self.store.put(domain, {"status": "ok", **{k: rec.get(k) for k in ("kind", "etag", "brand_id")}, "file": f"{domain}.png", "size": list(img.size), "sha256": hashlib.sha256(body).hexdigest()})


# --- pictures -----------------------------------------------------------------------------------------------


def decode(body: bytes):
    """An RGBA image, or None. The type is read off the bytes, and only a PNG of sane size is decoded."""
    from PIL import Image

    if len(body) > MAX_BYTES or not body.startswith(b"\x89PNG\r\n\x1a\n"):
        return None
    try:
        im = Image.open(io.BytesIO(body), formats=["PNG"])
        if max(im.size) > MAX_SIDE or min(im.size) < 8:
            return None
        return im.convert("RGBA")
    except Exception:
        return None


#: the two boards a cut-out logo can stand on, as linear reflectance
LIGHT, DARK = (0.50, 0.49, 0.45), (0.012, 0.014, 0.016)
#: what of a logo's own colour the sign reflects (white paint, not a lamp); logosigns.ts has the same
ALBEDO = 0.62
CELL_W, CELL_H, GUTTER = 384, 96, 8
ATLAS_W, ATLAS_H = 2048, 2048


def _linear(c):
    import numpy as np

    c = np.asarray(c, dtype=float) / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def prepare(im) -> dict | None:
    """
    Trim a logo, size it for the sheet, and say what it has to stand on.

    A transparent logo is cut out: `light` / `dark` say which boards it reads on. One with its own
    flat background is a panel of that colour (`box`), so the board can be painted to match and no
    edge shows. A picture with nothing in it is None.
    """
    import numpy as np
    from PIL import Image
    from scipy import ndimage

    a = np.asarray(im)
    clear = float((a[..., 3] < 250).mean()) > 0.02
    if clear:
        ink = a[..., 3] > 24
    else:
        edge = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])[:, :3].astype(int)
        bg = np.median(edge, axis=0)
        flat = (np.abs(edge - bg).max(axis=1) < 14).mean() > 0.9
        ink = np.abs(a[..., :3].astype(int) - bg).max(axis=2) > 20 if flat else np.ones(a.shape[:2], bool)
    ys, xs = np.flatnonzero(ink.any(axis=1)), np.flatnonzero(ink.any(axis=0))
    if not len(ys) or ink.mean() < 0.002:
        return None
    box = [int(xs[0]), int(ys[0]), int(xs[-1]) + 1, int(ys[-1]) + 1]
    seen = a[ink][:, :3]
    if box[2] - box[0] < 8 or box[3] - box[1] < 8:
        return None
    if ink[box[1] : box[3], box[0] : box[2]].mean() > 0.985 and seen.std(axis=0).max() < 4:
        return None  # one flat rectangle: nobody's logo
    if not clear:
        m = round(0.12 * (box[3] - box[1]))  # a panel keeps a margin of its own colour
        box = [max(0, box[0] - m), max(0, box[1] - m), min(a.shape[1], box[2] + m), min(a.shape[0], box[3] + m)]
    im = im.crop(box)
    k = min(CELL_W / im.width, CELL_H / im.height)
    im = im.resize((max(4, round(im.width * k)), max(4, round(im.height * k))), Image.LANCZOS)
    px = np.asarray(im).copy()
    if clear:
        # the colour runs on under the transparent part, so a mip never drags a dark fringe in
        solid = px[..., 3] > 200
        if not solid.any():
            solid = px[..., 3] == px[..., 3].max()
        i = ndimage.distance_transform_edt(~solid, return_distances=False, return_indices=True)
        px[..., :3] = np.where(solid[..., None], px[..., :3], px[..., :3][tuple(i)])
        lum = _linear(seen) @ np.array([0.2126, 0.7152, 0.0722]) * ALBEDO
        reads = [float((((np.maximum(lum, b) + 0.05) / (np.minimum(lum, b) + 0.05)) > 1.8).mean()) for b in (LIGHT[1], DARK[1])]
        back = LIGHT if reads[0] >= reads[1] - 0.1 else DARK
        # `back` always counts as readable: it is the better of the two
        light, dark = bool(reads[0] > 0.75 or back is LIGHT), bool(reads[1] > 0.75 or back is DARK)
    else:
        px[..., 3] = 255
        back = tuple(float(v) * ALBEDO for v in _linear(bg))
        light = dark = False
    return {"px": px, "light": light, "dark": dark, "box": not clear, "back": [round(float(v), 4) for v in back]}


def pack(cells: list[dict]):
    """Shelves of logos on one RGBA sheet. Returns (sheet, [x, y, w, h] per cell or None if it did not fit)."""
    import numpy as np

    at: list[list[int] | None] = [None] * len(cells)
    x = y = shelf = 0
    for i in sorted(range(len(cells)), key=lambda i: (-cells[i]["px"].shape[0], i)):
        h, w = cells[i]["px"].shape[:2]
        if x + w + 2 * GUTTER > ATLAS_W:
            x, y, shelf = 0, y + shelf, 0
        if y + h + 2 * GUTTER > ATLAS_H:
            continue
        at[i] = [x + GUTTER, y + GUTTER, w, h]
        x += w + 2 * GUTTER
        shelf = max(shelf, h + 2 * GUTTER)
    rows = max([y + shelf, 4])
    sheet = np.zeros(((rows + 3) // 4 * 4, ATLAS_W, 4), np.uint8)
    for c, r in zip(cells, at):
        if r:
            g = GUTTER
            pad = np.pad(c["px"], ((g, g), (g, g), (0, 0)), mode="edge")
            if not c["box"]:  # colour runs into the gutter, cover does not
                pad[:g, :, 3] = pad[-g:, :, 3] = pad[:, :g, 3] = pad[:, -g:, 3] = 0
            sheet[r[1] - g : r[1] + r[3] + g, r[0] - g : r[0] + r[2] + g] = pad
    return sheet, at


FILES = ("logos.json", "logos.webp", "logos.ktx2")


def write(web: Path, by: dict[str, list[dict]], store: Store) -> int:
    """web/logos.{json,webp,ktx2} from the cache. Returns how many brands are on the sheet."""
    from PIL import Image

    names, cells = [], []
    for d in by:
        rec = store.get(d)
        if not rec or rec["status"] != "ok":
            continue
        im = decode((store.root / rec["file"]).read_bytes())
        c = prepare(im) if im is not None else None
        if c:
            names.append(d)
            cells.append(c)
    if not cells:
        for f in FILES:
            (web / f).unlink(missing_ok=True)
        return 0
    sheet, at = pack(cells)
    img = Image.fromarray(sheet, "RGBA")
    buf = io.BytesIO()
    img.save(buf, "WEBP", quality=92, method=6, exact=True)
    write_atomic(web / "logos.webp", buf.getvalue())
    squeezed = ktx2.encode_rgba(img, web / "logos.ktx2")
    logos, spots = [], []
    for d, c, r in zip(names, cells, at):
        if not r:
            continue
        for p in by[d]:
            spots.append([*p["at"], p["name"], len(logos)])
        logos.append({"id": d, "at": r, "box": c["box"], "light": c["light"], "dark": c["dark"], "back": c["back"]})
    doc = {"v": 1, "rev": hashlib.sha256(buf.getvalue()).hexdigest()[:10], "file": "logos.webp", "size": [sheet.shape[1], sheet.shape[0]], "logos": logos, "places": spots}
    if squeezed:
        doc["ktx2"] = "logos.ktx2"
    # last, so a reader never sees a list without its sheet
    write_atomic(web / "logos.json", json.dumps(doc, separators=(",", ":"), ensure_ascii=False))
    return len(logos)


# --- a run --------------------------------------------------------------------------------------------------


def client(cache: Path, cap: int | None = None) -> Client:
    # a logo is one request, or two where only the square one exists
    most = new_logos_max()
    n = cap if cap is not None else int(os.environ.get("PIEDMONT_LOGO_MAX_REQUESTS") or (100 if most is None else max(100, 2 * most)))
    return Client(Store(Path(cache) / "logos"), key(), max(0, n))


def key() -> str | None:
    k = os.environ.get(KEY_ENV)
    f = os.environ.get(KEY_ENV + "_FILE")
    if not k and f:
        try:
            k = Path(f).read_text().strip()
        except OSError as exc:
            print(f"  logos   the key file could not be read ({exc.__class__.__name__}): no new logos", flush=True)
    return k or None


def new_logos_max() -> int | None:
    """How many logos one map may download, or None for no limit of its own."""
    v = os.environ.get("PIEDMONT_LOGO_MAX", "").strip()
    return max(0, int(v)) if v.isdigit() else None


def survey(site_dir: Path, store: Store, scope: str, online: bool) -> dict[str, list[dict]]:
    found = places(site_dir)
    return resolve(found, official_sites(store, [q for q in (_qid(p["tags"]) for p in found) if q], online), scope)


def scope_default() -> str:
    return "all" if os.environ.get("PIEDMONT_LOGO_SCOPE", "brands").strip().lower() == "all" else "brands"


def bake(site_dir: Path, web: Path, cl: Client, scope: str | None = None, only: str | None = None) -> int:
    """Fetch what is missing (within the client's cap) and write the map's sheet."""
    if not (site_dir / "osm.geojson").exists() or not (site_dir / "site.json").exists():
        print("  logos   no osm.geojson: skipped", flush=True)
        return 0
    # with no key there is nothing to look a website up for, unless the cache already has it
    by = survey(site_dir, cl.store, scope or scope_default(), online=bool(cl.key))
    before = cl.made, cl.credits
    most, got = new_logos_max(), 0
    for d in by:
        if only is not None and d != only:
            continue
        had = cl.store.get(d)
        if had is None and most is not None and got >= most:
            continue
        rec = cl.fetch(d)
        got += had is None and rec is not None and rec["status"] == "ok"
    n = write(web, by, cl.store)
    recs = [cl.store.get(d) for d in by]
    print(f"  logos   {len(by)} brands: {n} with a logo, {sum(1 for r in recs if r and r['status'] == 'miss')} without, "
          f"{sum(1 for r in recs if r is None)} not asked; {cl.made - before[0]} requests, {cl.credits - before[1]} credits"
          f"{f' ({got} new, the most allowed a map)' if most is not None and got >= most else ''}{f', {cl.balance} left' if cl.balance else ''}{f' (stopped: {cl.stopped})' if cl.stopped else ''}", flush=True)
    return n


def dry_run(dirs: list[Path], store: Store, scope: str) -> dict:
    """What a run would ask for and cost, over these maps together. Asks logo.dev nothing."""
    every: dict[str, int] = {}
    for d in dirs:
        if not (d / "osm.geojson").exists():
            continue
        by = survey(d, store, scope, online=True)
        new = [k for k in by if store.get(k) is None]
        for k in new:
            every[k] = every.get(k, 0) + len(by[k])
        print(f"{d.name:24s} {len(by):4d} brands on {sum(map(len, by.values())):4d} signs, {len(new):4d} not in the cache: {_price(len(new))}")
    print(f"{'together':24s} {len(every):4d} to ask: {_price(len(every))}")
    return every


def _price(n: int) -> str:
    lo, hi = n * COST["brandmark"], n * sum(COST.values())
    return f"{lo} credits (${lo / 100:.2f}), at most {hi} (${hi / 100:.2f})"
