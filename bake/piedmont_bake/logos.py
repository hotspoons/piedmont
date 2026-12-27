"""Brand logos for the signs: which shops are a known brand, and the brand's own mark.

    python -m piedmont_bake logos <slug|all> --dry-run    count the brands and the cost; spends nothing
    python -m piedmont_bake logos <slug|all>              fetch what the cache lacks, write web/logos.*

`export` runs the same thing at its end, so a fresh map gets its logos by itself. It never fails a
bake: no key, no network, no credits and no logo all mean the sign keeps its lettering.

WHO GETS ONE. A wrong company's logo is worse than plain text, so a brand is turned into a domain only
on evidence somebody mapped: `brand:website`; `brand:wikidata` and the official website Wikidata
gives for it; or a website whose own name is the shop's name (`affinity`). A bare name is never
looked up. A site that belongs to the parent (Courtyard's page on marriott.com) is refused, because
the parent's logo is what would come back.

WHERE FROM. $PIEDMONT_LOGO_SOURCES, in order: `commons` (the logo Wikidata names for the brand),
`website` (the brand's own front page), both free (sitelogos.py), then `logo.dev`, which is paid for and
needs a key. A brand that has a picture on file from any of them is not asked for again; where several
have one, the order decides. Before all of them comes what somebody chose by hand in the editor
(`Choices`): their own picture, or no logo at all.

WHAT LOGO.DEV COSTS (logo.dev docs, read 2026-12-26). Files to keep must come from the REST API; their CDN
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
from collections import Counter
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
    return _wikidata(store, qids, online, "urls")


def official_logos(store: Store, qids: list[str], online: bool = True) -> dict[str, list[str]]:
    """The files on Wikimedia Commons that Wikidata calls each brand's logo (P154), today's first."""
    return _wikidata(store, qids, online, "logos")


def _wikidata(store: Store, qids: list[str], online: bool, what: str) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    ask = []
    for q in dict.fromkeys(qids):
        r = _read(store.root / "wikidata" / f"{q}.json")
        if r and what in r and time.time() - r.get("fetched", 0) < WIKIDATA_DAYS * 86400:
            out[q] = r[what]
        else:
            ask.append(q)
    if ask and online:
        import requests

        try:
            for i in range(0, len(ask), 25):
                part = ask[i : i + 25]
                for wait in (1, 1, 1, 0):
                    # a server that is behind says so with a 200 and an `error`; the last try does not ask it to
                    r = requests.get(WIKIDATA, params={"action": "wbgetentities", "ids": "|".join(part), "props": "claims", "format": "json", **({"maxlag": 5} if wait else {})}, headers=AGENT, timeout=40)
                    if not wait or not (r.status_code in (429, 503) or "maxlag" in r.headers.get("Mediawiki-Api-Error", "")):
                        break
                    after = r.headers.get("Retry-After", "")
                    time.sleep(min(60, int(after)) if after.isdigit() else 10)
                r.raise_for_status()
                ents = r.json()["entities"]
                for q in part:
                    if q not in ents:
                        continue
                    rec = {"fetched": int(time.time()), "urls": _websites(ents[q]), "logos": _logo_files(ents[q])}
                    write_atomic(store.root / "wikidata" / f"{q}.json", json.dumps(rec))
                    out[q] = rec[what]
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


def _logo_files(entity: dict) -> list[str]:
    got = []
    for c in (entity.get("claims") or {}).get("P154", []):
        v = ((c.get("mainsnak") or {}).get("datavalue") or {}).get("value")
        quals = c.get("qualifiers") or {}
        if not isinstance(v, str) or c.get("rank") == "deprecated" or "P582" in quals:
            continue
        since = ((((quals.get("P580") or [{}])[0].get("datavalue") or {}).get("value")) or {}).get("time", "")
        got.append((c.get("rank") == "preferred", since, len(got), v))
    return [g[3] for g in sorted(got, reverse=True)]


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
            of_place = own_domain(t.get("website") or t.get("contact:website") or t.get("url"), brand, False) if t.get("brand") or q or scope == "all" else None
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


class Choices:
    """What somebody decided by hand, for every map: `$PIEDMONT_DATA/logos/choices.json`, written by the editor.

    `{"v": 1, "brands": {"<domain>": {"off": true} | {"file": "<name>"}}}`, the pictures beside it."""

    def __init__(self, root: Path | None):
        self.root = Path(root) if root else None
        got = (_read(self.root / "choices.json") or {}).get("brands") if self.root else None
        self.brands = got if isinstance(got, dict) else {}

    def off(self, domain: str) -> bool:
        c = self.brands.get(domain)
        return isinstance(c, dict) and c.get("off") is True

    def picture(self, domain: str):
        from . import sitelogos

        name = (self.brands.get(domain) or {}).get("file") if isinstance(self.brands.get(domain), dict) else None
        if not isinstance(name, str) or not re.fullmatch(r"[a-z0-9][a-z0-9.-]{0,150}\.(png|jpg|webp|svg)", name):
            return None
        try:
            return sitelogos.picture((self.root / name).read_bytes())
        except OSError:
            return None


class Client:
    """One run's worth of requests: counted, one at a time, and over at the first refusal.

    `finder` holds the free sources (none: logo.dev alone), `order` all of them as the setting has them."""

    def __init__(self, store: Store, key: str | None, cap: int, api: str | None = None, finder=None, order: list[str] | None = None, choices: Choices | None = None):
        self.store, self.key, self.left = store, key, cap
        self.finder, self.order, self.choices = finder, order if order is not None else ["logo.dev"], choices or Choices(None)
        self.api = (api or os.environ.get("PIEDMONT_LOGO_API") or API).rstrip("/")
        self.made = self.credits = 0
        self.balance: str | None = None
        self.stopped: str | None = None if key else f"no key (${KEY_ENV})"

    def pick(self, domain: str, qid: str | None) -> dict | None:
        """The logo on file for a brand, from the first source that has one."""
        for s in self.order:
            rec = self.store.get(domain) if s == "logo.dev" else self.finder.on_file(s, domain, qid) if self.finder else None
            if rec and rec["status"] == "ok":
                return {"source": "logo.dev", **rec}
        return None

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
ATLAS_W, ATLAS_H = 2048, 4096
#: a map with more brands than the sheet holds gets them all a little smaller, and not some of them
TALL = (CELL_H, 80, 64, 48)


def _linear(c):
    import numpy as np

    c = np.asarray(c, dtype=float) / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def _ground(a):
    """The colour round the edge of a picture that fills its frame, and how much of the edge is that colour."""
    import numpy as np

    edge = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]]).astype(int)
    solid = edge[edge[:, 3] >= 250][:, :3]
    bg = np.median(solid if len(solid) else edge[:, :3], axis=0)
    return bg, float((np.abs(solid - bg).max(axis=1) < 14).mean()) if len(solid) else 0.0


def _filled(im):
    """
    A picture that fills its frame, but for rounded corners or a faint line at its side, with those
    filled in its own colour: what a file keeps under a clear pixel is most often black. One that is
    really cut out comes back as it was.
    """
    import numpy as np
    from PIL import Image

    a = np.asarray(im.convert("RGBA"))
    share = (a[..., 3] < 250).mean()
    if not 0 < share <= 0.02:
        return im
    k = a[..., 3:].astype(float) / 255
    out = np.full_like(a, 255)
    out[..., :3] = (a[..., :3] * k + _ground(a)[0] * (1 - k)).round()
    return Image.fromarray(out, "RGBA")


def cut_out(im):
    """
    Take away a plain white, pale grey or black background; anything else comes back as it was.

    A colour round the edge is part of the mark (a red tile with white letters), and so is
    transparency somebody drew. The background goes from the border inwards, and out of the holes of
    letters; the white inside a badge stays. An edge pixel is part ink, part background: it becomes
    the ink's own colour with that much cover, so no pale rim is left on a dark board.
    """
    import numpy as np
    from PIL import Image
    from scipy import ndimage

    im = _filled(im)
    a = np.asarray(im.convert("RGBA"))
    if min(a.shape[:2]) < 8 or (a[..., 3] < 250).mean() > 0.02:
        return im
    rgb = a[..., :3].astype(float)
    edge = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]])
    bg = np.median(edge, axis=0)
    neutral = bg.max() - bg.min() < 12 and (bg.min() > 225 or bg.max() < 30)
    if not neutral or (np.abs(edge - bg).max(axis=1) < 16).mean() < 0.97:
        return im
    far = np.abs(rgb - bg).max(axis=2)
    plain = far < 18
    part, n = ndimage.label(plain)
    rim = np.unique(np.concatenate([part[0], part[-1], part[:, 0], part[:, -1]]))
    gone = np.isin(part, rim[rim > 0])
    if gone.all():
        return im
    # what is left stands in pieces; a piece that is a solid shape with a drawing in it is a badge
    ink = ~plain
    whole = ~gone
    piece, m = ndimage.label(whole, np.ones((3, 3)))
    ys, xs = np.nonzero(whole)
    span = (ys.max() - ys.min() + 1) * (xs.max() - xs.min() + 1)
    for i, at in enumerate(ndimage.find_objects(piece), 1):
        here = piece[at] == i
        holes = here & plain[at]
        ids = np.unique(part[at][holes])
        if not len(ids):
            continue
        area, box = here.sum(), here.size
        wide, tall = here.shape[1], here.shape[0]
        badge = area / box > 0.68 and ((len(ids) >= 3 and area > 0.12 * span) or (area > 0.5 * span and max(wide, tall) > 0.7 * max(xs.max() - xs.min(), ys.max() - ys.min()) and len(ids) >= 3))
        if not badge:
            gone[at] |= holes
    # the soft edge: how far each pixel beside the cut is from the background, measured against the ink it borders
    near = ndimage.binary_dilation(gone, iterations=2) & ~gone
    deep = ndimage.binary_erosion(~gone, iterations=2) & ink
    solid = deep if deep.any() else ink & ~near if (ink & ~near).any() else ink
    away, idx = ndimage.distance_transform_edt(~solid, return_indices=True)
    full = rgb[tuple(idx)]
    # a hairline has no inside: there its own darkest neighbour is the ink
    size = 5
    peak = ndimage.maximum_filter(far, size)
    top = ndimage.maximum_filter(np.where(near | ~gone, far, 0), size)
    where = away > 3
    if where.any():
        # index of the strongest pixel in reach, by comparing against the local peak
        strong = ink & (far >= peak - 1)
        if strong.any():
            _, j = ndimage.distance_transform_edt(~strong, return_indices=True)
            full = np.where(where[..., None], rgb[tuple(j)], full)
    reach = np.maximum(np.abs(full - bg).max(axis=2), 1)
    cover = np.where(gone, 0.0, np.where(near, np.clip(far / np.minimum(reach, np.maximum(top, 1)), 0, 1), 1.0))
    out = np.empty_like(a)
    out[..., :3] = np.where((near & (cover < 0.98))[..., None], full, rgb).round()
    out[..., 3] = (cover * 255).round()
    return Image.fromarray(out, "RGBA")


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

    im = _filled(im)
    a = np.asarray(im)
    clear = float((a[..., 3] < 250).mean()) > 0.02
    if clear:
        ink = a[..., 3] > 24
    else:
        bg, even = _ground(a)
        flat = even > 0.9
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
        # counted along the width, so that thin letters weigh as much as the heavy emblem beside them
        lum = _linear(a[..., :3]) @ np.array([0.2126, 0.7152, 0.0722]) * ALBEDO
        there = ink.sum(axis=0)
        reads = []
        for b in (LIGHT[1], DARK[1]):
            clearly = ((np.maximum(lum, b) + 0.05) / (np.minimum(lum, b) + 0.05) > 1.8) & ink
            reads.append(float((clearly.sum(axis=0)[there > 0] / there[there > 0]).mean()))
        back = LIGHT if reads[0] >= reads[1] - 0.1 else DARK
        # `back` always counts as readable: it is the better of the two
        light, dark = bool(reads[0] > 0.75 or back is LIGHT), bool(reads[1] > 0.75 or back is DARK)
    else:
        px[..., 3] = 255
        back = tuple(float(v) * ALBEDO for v in _linear(bg))
        light = dark = False
    return {"px": px, "light": light, "dark": dark, "box": not clear, "back": [round(float(v), 4) for v in back]}


def _shrunk(px, k: float):
    import numpy as np
    from PIL import Image

    h, w = px.shape[:2]
    size = max(4, round(w * k)), max(4, round(h * k))
    # colour and cover apart: the colour already runs on under the clear part
    rgb = np.asarray(Image.fromarray(px[..., :3].copy(), "RGB").resize(size, Image.LANCZOS))
    return np.dstack([rgb, np.asarray(Image.fromarray(px[..., 3].copy(), "L").resize(size, Image.LANCZOS))])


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


def _brand(ps: list[dict]) -> tuple[str | None, str]:
    """The Wikidata id and the name most of a domain's places give."""
    qids = Counter(q for q in (_qid(p["tags"]) for p in ps) if q).most_common(1)
    names = Counter(p["brand"] for p in ps).most_common(1)
    return (qids[0][0] if qids else None), (names[0][0] if names else "")


def drawn(by: dict[str, list[dict]], cl: Client) -> dict[str, tuple]:
    """domain -> (what is known of its logo, the picture ready for the sheet)."""
    recs = {d: cl.pick(d, _brand(ps)[0]) for d, ps in by.items() if not cl.choices.off(d)}
    # the same picture on two brands' sites is their host's, or their web designer's
    seen: dict[str, set[str]] = {}
    for d, r in recs.items():
        if r and r["source"] == "website":
            seen.setdefault(r["sha256"], set()).add("".join(_tokens(_brand(by[d])[1])))
    out = {}
    for d, rec in recs.items():
        im = cl.choices.picture(d)
        if im is not None:
            rec = {"source": "hand"}
        elif rec is None or (rec["source"] == "website" and len(seen[rec["sha256"]]) > 1):
            continue
        else:
            root = cl.store.root if rec["source"] == "logo.dev" else cl.finder.shelves[rec["source"]].root
            im = decode((root / rec["file"]).read_bytes())
        # logo.dev's panels are drawn as they come; the rest may bring the paper they were printed on
        c = prepare(im if rec["source"] == "logo.dev" else cut_out(im)) if im is not None else None
        if c:
            out[d] = (rec, c)
    return out


def write(web: Path, by: dict[str, list[dict]], cl: Client) -> int:
    """web/logos.{json,webp,ktx2} from the cache. Returns how many brands are on the sheet."""
    from PIL import Image

    got = drawn(by, cl)
    names, recs, cells = list(got), [r for r, _ in got.values()], [c for _, c in got.values()]
    if not cells:
        for f in FILES:
            (web / f).unlink(missing_ok=True)
        return 0
    for tall in TALL:
        if tall < CELL_H:
            cells = [{**c, "px": _shrunk(c["px"], tall / CELL_H)} for _, c in got.values()]
        sheet, at = pack(cells)
        if all(at):
            break
    while not all(at):  # past a few hundred brands the rarest go back to lettering
        cells = cells[: len(cells) * 9 // 10]
        sheet, at = pack(cells)
    img = Image.fromarray(sheet, "RGBA")
    buf = io.BytesIO()
    img.save(buf, "WEBP", quality=92, method=6, exact=True)
    write_atomic(web / "logos.webp", buf.getvalue())
    squeezed = ktx2.encode_rgba(img, web / "logos.ktx2")
    logos, spots = [], []
    for d, rec, c, r in zip(names, recs, cells, at):
        if not r:
            continue
        for p in by[d]:
            spots.append([*p["at"], p["name"], len(logos)])
        # where it came from goes with it: the credits and the editor say so
        said = {k: rec[k] for k in ("page", "title", "licence", "licenceUrl", "author") if rec.get(k)}
        logos.append({"id": d, "name": _brand(by[d])[1], "from": rec["source"], **said, "at": r, "box": c["box"], "light": c["light"], "dark": c["dark"], "back": c["back"]})
    doc = {"v": 1, "rev": hashlib.sha256(buf.getvalue()).hexdigest()[:10], "file": "logos.webp", "size": [sheet.shape[1], sheet.shape[0]], "logos": logos, "places": spots}
    if squeezed:
        doc["ktx2"] = "logos.ktx2"
    # last, so a reader never sees a list without its sheet
    write_atomic(web / "logos.json", json.dumps(doc, separators=(",", ":"), ensure_ascii=False))
    return len(logos)


# --- a run --------------------------------------------------------------------------------------------------


def client(cache: Path, cap: int | None = None, order: list[str] | None = None, sites: int | None = None) -> Client:
    from . import sitelogos

    # a logo is one request, or two where only the square one exists
    most = new_logos_max()
    n = cap if cap is not None else int(os.environ.get("PIEDMONT_LOGO_MAX_REQUESTS") or (100 if most is None else max(100, 2 * most)))
    root, order = Path(cache) / "logos", sitelogos.sources() if order is None else order
    return Client(Store(root), key() if "logo.dev" in order else None, max(0, n), finder=sitelogos.finder(root, order, sites), order=order, choices=Choices(Path(cache).parent / "logos"))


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
    # with nobody to ask there is nothing to look a website up for, unless the cache already has it
    free = bool(cl.finder and cl.finder.order and cl.finder.left > 0)
    by = survey(site_dir, cl.store, scope or scope_default(), online=free or bool(cl.key))
    before = cl.made, cl.credits
    most, got = new_logos_max(), 0

    def wanting() -> dict[str, tuple]:
        return {d: b for d, b in ((d, _brand(ps)) for d, ps in by.items() if only in (None, d))
                if not cl.choices.off(d) and d not in cl.choices.brands and cl.pick(d, b[0]) is None}

    if free:
        had = cl.finder.asked
        try:
            cl.finder.ask([{"domain": d, "qid": q, "brand": n} for d, (q, n) in wanting().items()], lambda qs: official_logos(cl.store, qs))
        except Exception as exc:  # never a bake's trouble
            print(f"  logos   the free sources stopped: {exc.__class__.__name__}", flush=True)
        if cl.finder.asked > had:
            print(f"  logos   looked for {cl.finder.asked - had} brands on Commons and their own websites, {len(wanting())} still without", flush=True)
    for d in wanting() if "logo.dev" in cl.order else ():
        had = cl.store.get(d)
        if had is None and most is not None and got >= most:
            continue
        rec = cl.fetch(d)
        got += had is None and rec is not None and rec["status"] == "ok"
    n = write(web, by, cl)
    print(f"  logos   {len(by)} brands: {n} with a logo; logo.dev: {cl.made - before[0]} requests, {cl.credits - before[1]} credits"
          f"{f' ({got} new, the most allowed a map)' if most is not None and got >= most else ''}{f', {cl.balance} left' if cl.balance else ''}{f' (stopped: {cl.stopped})' if cl.stopped and (cl.key or not free) else ''}", flush=True)
    return n


def dry_run(dirs: list[Path], cl: Client, scope: str) -> dict:
    """What a run would ask for and, were logo.dev to be asked for all of it, cost. Asks nobody for a logo."""
    every: dict[str, int] = {}
    for d in dirs:
        if not (d / "osm.geojson").exists():
            continue
        by = survey(d, cl.store, scope, online=True)
        new = [k for k in by if cl.pick(k, _brand(by[k])[0]) is None and k not in cl.choices.brands and not (cl.store.get(k) and cl.order == ["logo.dev"])]
        for k in new:
            every[k] = every.get(k, 0) + len(by[k])
        print(f"{d.name:24s} {len(by):4d} brands on {sum(map(len, by.values())):4d} signs, {len(new):4d} not in the cache: {_price(len(new))}")
    print(f"{'together':24s} {len(every):4d} to ask: {_price(len(every))}")
    return every


def _price(n: int) -> str:
    lo, hi = n * COST["brandmark"], n * sum(COST.values())
    return f"{lo} credits (${lo / 100:.2f}), at most {hi} (${hi / 100:.2f})"
