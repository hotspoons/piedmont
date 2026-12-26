"""When it is green here: the year of the grass and of the trees, measured from orbit, anywhere on Earth.

WHY. The viewer's calendar was a table of Maryland dates moved by temperature. A table cannot say that a
Californian hill is green in February and straw by June, and one for every climate is a table nobody can
keep. The satellites have watched every quarter kilometre of land every sixteen days since 2000, so the
bake reads what this place did.

**MODIS vegetation indices** (MOD13Q1 v6.1, NASA LP DAAC: 250 m, every 16 days, global) give NDVI, how
green a pixel is. **ESA WorldCover** (2021, 10 m, global) says what stands in it. A pixel is hardly ever
one thing, so the two are UNMIXED: over a window round the site, each composite's NDVI is the sum of
each cover's share times that cover's own greenness, solved by least squares. The answer is one curve
for grass and one for trees, 23 numbers each, and no list of regions or species.

The median over five years is taken pixel by pixel first: cloud, smoke and snow come and go, the season
stays. Both sources are public and read without an account, through Microsoft's Planetary Computer.
Nothing about the site goes out but the box that is asked for.

Credits: MOD13Q1 v061 (NASA LP DAAC, no restrictions); ESA WorldCover 10 m 2021 v200 (CC BY 4.0,
contains modified Copernicus Sentinel data).
"""
from __future__ import annotations

import json
import math
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

PC = "https://planetarycomputer.microsoft.com/api"
YEARS = (2019, 2023)
#: half the window, metres: wide enough for some hundreds of pixels, narrow enough for one climate
HALF_M = 9000.0
#: WorldCover classes by what the viewer grows there
COVERS = {"trees": (10, 95), "grass": (30,), "shrub": (20, 100), "crop": (40,), "other": (50, 60, 70, 80, 90)}
#: a cover needs this many pixels' worth of ground before it has a curve of its own
LEAST_PIXELS = 12.0
#: day of the year each composite starts on
DAYS = [1 + 16 * k for k in range(23)]


def _json(url: str, body: dict | None = None) -> dict:
    req = urllib.request.Request(url, data=json.dumps(body).encode() if body else None,
                                 headers={"Content-Type": "application/json", "User-Agent": "map-bake"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def _crop(item: dict, asset: str, bbox: list[float], n: int) -> tuple[np.ndarray, np.ndarray]:
    """One band over the box at n by n, nearest pixel, and where it has data. The service cuts it out: twenty
    kilobytes, where the file it comes from is up to seventeen megabytes."""
    from rasterio.io import MemoryFile

    url = (f"{PC}/data/v1/item/bbox/{','.join(f'{v:.6f}' for v in bbox)}/{n}x{n}.tif"
           f"?collection={item['collection']}&item={item['id']}&assets={asset}&resampling=nearest")
    for go in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "map-bake"}), timeout=90) as r:
                body = r.read()
            break
        except OSError:
            if go == 4:
                raise
            time.sleep(2 ** go)
    with MemoryFile(body) as m, m.open() as src:
        return src.read(1), src.read(src.count) > 0


def _items(collection: str, bbox: list[float], when: str | None = None) -> list[dict]:
    body: dict = {"collections": [collection], "bbox": bbox, "limit": 500}
    if when:
        body["datetime"] = when
    out, url = [], f"{PC}/stac/v1/search"
    while True:
        page = _json(url, body)
        out += page["features"]
        nxt = next((l for l in page.get("links", []) if l["rel"] == "next"), None)
        if not nxt:
            return out
        url, body = nxt["href"], {**body, **nxt.get("body", {})}


def unmix(ndvi: np.ndarray, share: np.ndarray, least: float = LEAST_PIXELS) -> tuple[np.ndarray, np.ndarray]:
    """Each cover's own greenness, from pixels that are mixtures of covers.

    `ndvi` is (time, pixels), `share` (covers, pixels) summing to one. Returns (covers, time) with NaN for
    a cover there is too little of, and the pixels' worth of each cover."""
    much = share.sum(axis=1)
    have = much >= least
    out = np.full((share.shape[0], ndvi.shape[0]), np.nan)
    if not have.any():
        return out, much
    # what is too scarce to solve for is spread over the rest, or its greenness would be charged to them
    a = share[have].T
    clear = a.sum(axis=1) > 0.85
    for t in range(ndvi.shape[0]):
        ok = clear & np.isfinite(ndvi[t])
        if ok.sum() < 3 * have.sum():
            continue
        x, y = a[ok], ndvi[t][ok]
        # two rounds, the second without the pixels that fit nothing (a reservoir, a new estate)
        for _ in range(2):
            sol = np.linalg.lstsq(x, y, rcond=None)[0]
            miss = np.abs(x @ sol - y)
            keep = miss <= max(0.05, 2.5 * float(np.median(miss)))
            x, y = x[keep], y[keep]
        out[have, t] = np.clip(sol, -0.1, 1.0)
    return out, much


def smooth(c: np.ndarray) -> np.ndarray:
    """A year is a ring: fill what is missing from its neighbours and take the jitter off."""
    n = len(c)
    ok = np.isfinite(c)
    if ok.sum() < n * 0.6:
        return np.full(n, np.nan)
    i = np.arange(n)
    full = np.interp(i, np.concatenate([i[ok] - n, i[ok], i[ok] + n]), np.tile(c[ok], 3))
    return 0.25 * np.roll(full, 1) + 0.5 * full + 0.25 * np.roll(full, -1)


def for_place(lat: float, lon: float, cache: Path, half_m: float = HALF_M) -> dict | None:
    """The year at a place, or None where there is no land to watch."""
    key = cache / "greenness" / f"{lat:.2f}_{lon:.2f}_{int(half_m)}.json"
    if key.exists():
        return json.loads(key.read_text())
    dlat, dlon = half_m / 111_320, half_m / (111_320 * max(0.1, math.cos(math.radians(lat))))
    bbox = [lon - dlon, lat - dlat, lon + dlon, lat + dlat]
    n = int(round(2 * half_m / 250))
    items = [i for i in _items("modis-13Q1-061", bbox, f"{YEARS[0]}-01-01/{YEARS[1]}-12-31") if i["id"].startswith("MOD")]
    if not items:
        return None

    def ndvi(item: dict) -> tuple[int, np.ndarray]:
        doy = int(item["id"].split(".")[1][5:8])
        a, there = _crop(item, "250m_16_days_NDVI", bbox, n)
        x = np.where(there, a, np.nan).astype(float)
        x[(x < -2000) | (x > 10000)] = np.nan
        return min(22, (doy - 1) // 16), x / 10000

    with ThreadPoolExecutor(12) as pool:
        by: list[list[np.ndarray]] = [[] for _ in DAYS]
        for k, a in pool.map(ndvi, items):
            by[k].append(a)
        fine = 10
        cover = np.zeros((n * fine, n * fine), np.uint8)
        for item in _items("esa-worldcover", bbox, "2021-01-01/2021-12-31"):
            a, there = _crop(item, "map", bbox, n * fine)
            cover = np.where((cover == 0) & there, a, cover)
    with np.errstate(all="ignore"):
        import warnings
        warnings.simplefilter("ignore", RuntimeWarning)
        stack = np.stack([np.nanmedian(np.stack(b), axis=0) if b else np.full((n, n), np.nan) for b in by]).reshape(len(DAYS), -1)
    known = (cover > 0).reshape(n, fine, n, fine).mean(axis=(1, 3)).ravel()
    share = np.stack([np.isin(cover, c).reshape(n, fine, n, fine).mean(axis=(1, 3)).ravel() for c in COVERS.values()])
    curves, much = unmix(stack[:, known > 0.99], share[:, known > 0.99])
    out: dict = {"days": DAYS, "source": f"MOD13Q1 v061 (NASA LP DAAC) {YEARS[0]}-{YEARS[1]}, unmixed by ESA WorldCover 2021", "window_m": 2 * half_m,
                 "pixels": {k: round(float(m)) for k, m in zip(COVERS, much)}}
    for name, c in zip(COVERS, curves):
        c = smooth(c)
        if name != "other" and np.isfinite(c).all():
            out[name] = [round(float(v), 3) for v in c]
    key.parent.mkdir(parents=True, exist_ok=True)
    key.write_text(json.dumps(out))
    return out


def bake(web: Path, cache: Path) -> bool:
    """Write `web/greenness.json`, the place's year. The map is the same map without it."""
    at = (json.loads((web / "manifest.json").read_text()).get("frame") or {}).get("anchor") or {}
    if "lat" not in at or "lon" not in at:
        print("  green   SKIPPED: the map does not say where it is", flush=True)
        return False
    got = for_place(float(at["lat"]), float(at["lon"]), cache)
    if not got or not (got.get("grass") or got.get("trees")):
        print("  green   nothing grows here that a satellite can see", flush=True)
        return False
    part = web / "greenness.json.part"
    part.write_text(json.dumps({"v": 1, **got}, separators=(",", ":")))
    part.replace(web / "greenness.json")
    told = [f"{k} greenest day {DAYS[int(np.argmax(got[k]))] + 8}, {min(got[k]):.2f} to {max(got[k]):.2f}" for k in ("grass", "trees") if k in got]
    print("  green   " + "; ".join(told), flush=True)
    return True
