"""USGS 3DEP 1 m DEM for the road band bbox, warped onto the site's UTM lattice.

Ported from trailworks `pipeline/ingest/sources.py::_fetch_1m` — the TNM API path only. Trailworks
also indexes the whole prd-tnm S3 bucket for API-free discovery; that is worth it when you bake a
state, not for nine road bands. Source GeoTIFFs are 10 km tiles at 300+ MB each and are cached so
neighbouring sites reuse them.

The DEM is the bare earth: bridges and trees are removed by the vendor. That is what makes it the
right reference for lidar.py — anything in the point cloud well above this surface is a structure
or a tree, and the road on a bridge is exactly where DEM and driving surface disagree.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import time
import uuid
from pathlib import Path

import requests

from . import cogrelay, net
from .geo import Frame
from . import rastercache

TNM = "https://tnmaccess.nationalmap.gov/api/v1/products"
session = net.new_session()


# The TNM API and rockyweb are a politeness-limited front for a public S3 bucket, and the bucket is
# the faster, calmer way to get the same bytes (trailworks learned this: pipeline/ingest/tnm_s3.py).
# Staged product URLs map onto the bucket by path; downloads try the bucket first and fall back to
# the catalogued URL when the object is not there (the LPC tree, for one, is not fully mirrored).
ROCKYWEB = "https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/"
PRD_TNM = "https://prd-tnm.s3.amazonaws.com/StagedProducts/"


def s3_mirror(url: str) -> str | None:
    return PRD_TNM + url[len(ROCKYWEB):] if url.startswith(ROCKYWEB) else None


def download(url: str, dest: Path, size: int | None = None) -> Path:
    """Fetch `url` to `dest`, reusing a complete copy and publishing it atomically.

    THE CACHE IS READWRITE-MANY AND EVERY BAKE HOLDS IT AT ONCE, so two jobs can legitimately want
    the same tile. Three rules make that safe WITHOUT a lock:

      * a PRIVATE temp per writer — a shared `dest.part` is the trap: two writers interleave into
        one file and the winner is a corrupt tile whose SIZE still matches, which the reuse check
        below would then trust for ever;
      * ONE atomic rename to publish — a reader sees either no `dest` or the whole of it, never a
        partial, because POSIX `rename` within one filesystem (and CephFS's) is atomic;
      * last-writer-wins is harmless because both writers produce the same bytes for the same URL.

    A `.part` left by a killed job is not ours to delete here (it may belong to a live writer);
    `sweep_partials` collects the abandoned ones at the top of a stage instead.
    """
    if dest.exists() and (size is None or dest.stat().st_size == size):
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(f"{dest.name}.{os.getpid()}.{uuid.uuid4().hex[:8]}.part")
    candidates = [u for u in (s3_mirror(url), url) if u]
    last: Exception | None = None
    try:
        for u in candidates:
            for attempt in range(3):
                try:
                    with session.get(u, stream=True, timeout=600) as r:
                        if r.status_code in (403, 404) and u != url:
                            break  # not on the bucket; try the catalogued URL
                        r.raise_for_status()
                        with open(tmp, "wb") as f:
                            for chunk in r.iter_content(1 << 20):
                                f.write(chunk)
                    os.replace(tmp, dest)
                    return dest
                except Exception as exc:  # a dropped connection mid-GB is ordinary; retry the same URL
                    last = exc
                    time.sleep(5 * (attempt + 1))
        raise RuntimeError(f"download failed for {url}: {last}")
    finally:
        tmp.unlink(missing_ok=True)


def sweep_partials(root: Path, max_age_s: float = 6 * 3600) -> int:
    """Delete abandoned `.part` temps under `root`, older than `max_age_s`. Returns how many.

    Each writer's temp is unique now, so a job that dies leaves its own behind and nothing ever
    overwrites it; without this they accumulate for the life of the shared volume. Age is the
    guard: a `.part` younger than the window may belong to a live writer and is left alone.
    """
    if not root.exists():
        return 0
    deadline = time.time() - max_age_s
    killed = 0
    for p in root.rglob("*.part"):
        try:
            if p.stat().st_mtime < deadline:
                p.unlink()
                killed += 1
        except OSError:
            pass  # another job swept it first, or it vanished; either way it is gone
    return killed


ONE_METRE = "Digital Elevation Model (DEM) 1 meter"

_TILE_RE = re.compile(r"x(\d+)y(\d+)", re.I)


def _tile_of(it: dict) -> tuple[int, int] | None:
    """The 10 km `x{n}y{m}` tile an item covers, or None when its name carries none.

    THIS, NOT THE BOUNDING BOX, is the key that identifies one tile across vintages: the boxes of
    two vintages of the same tile disagree in the third decimal (Sandy NCR `38.920` vs Fairfax
    `38.918`), so a bbox key would not merge them. Every vintage names the tile the same way.
    """
    for s in (it.get("title"), it.get("downloadURL")):
        m = _TILE_RE.search(s or "")
        if m:
            xy = (int(m.group(1)), int(m.group(2)))
            # A bucket item carries its zone: the same x/y names a different square in another zone.
            return (int(it["zone"]), *xy) if it.get("zone") else xy
    return None


def _older_vintages(items: list[dict], kept: list[dict]) -> list[dict]:
    """The products `_newest_per_tile` dropped, oldest first: the other vintages of the kept tiles."""
    chosen = {id(it) for it in kept}
    rest = [it for it in items if id(it) not in chosen]
    rest.sort(key=lambda it: it.get("publicationDate", ""))
    return rest


def valid_fraction(path: Path, nodata: float = -9999.0) -> float:
    """The share of a raster's cells that hold data (not `nodata`, not NaN)."""
    import numpy as np
    import rasterio

    with rasterio.open(path) as d:
        a = d.read(1)
    return float(np.mean((a != nodata) & ~np.isnan(a)))


def _newest_per_tile(items: list[dict]) -> list[dict]:
    """One product per tile — the newest — instead of every vintage overlapping the bbox.

    A multi-county bbox returns the same tile two to four times (Fairfax 2018, Sandy NCR 2014,
    NorthernVA B22, Central Processing D24), so the bake downloads and caches several copies of
    identical ground and 495's cached tiles look "not reused". `discover_1m` sorts oldest first so a
    later warp paints on top; keeping the last per tile preserves that — the newest dataset still
    wins — and drops only the copies it would have covered. Items with no tile name are kept, never
    guessed away.
    """
    newest: dict[tuple[int, int], dict] = {}
    unkeyed: list[dict] = []
    for it in items:  # oldest -> newest, so the last write per tile is the newest product
        t = _tile_of(it)
        if t is None:
            unkeyed.append(it)
        else:
            newest[t] = it
    kept = [*newest.values(), *unkeyed]
    kept.sort(key=lambda it: it.get("publicationDate", ""))
    return kept


#: The 1 m tiles are 10 km squares, and the file name carries the square: USGS_1M_12_x45y449_….
#: The project suffix is the part the name does not give away, so the bucket's own project lists
#: are the index. tnmaccess.nationalmap.gov is the catalogue those lists replace; it answered
#: HTTP 504 for minutes at a time during the Park City bake (2027-01-02).
BUCKET = "https://prd-tnm.s3.amazonaws.com/"
PROJECTS = "StagedProducts/Elevation/1m/Projects/"
INDEX_MAX_AGE_S = 14 * 24 * 3600
_TILE_FILE = re.compile(r"USGS_(?:1M_(\d+)_|1m_|one_meter_)x(\d+)y(\d+)_", re.I)


def _project_date(project: str) -> str:
    """A sortable date from the project name. D23 and B22 are 2023 and 2022; a bare 2018 is itself."""
    years = [int(y) for y in re.findall(r"(?:19|20)\d{2}", project)]
    years += [2000 + int(y) for y in re.findall(r"[DB](\d{2})(?:_|$)", project)]
    return f"{max(years)}-01-01" if years else ""


def _utm_zone(lon: float) -> int:
    return int((lon + 180.0) // 6.0) + 1


def _named_cells(x0: float, y0: float, x1: float, y1: float) -> set[tuple[int, int]]:
    """The USGS 1 m tile names whose squares meet this UTM box.

    The name's x is the tile's west edge, in units of 10 km: `x44` covers easting 440 000–450 000.
    The name's y is the tile's north edge: `y449` covers northing 4 480 000–4 490 000. Taking y as
    the northing divided by 10 km names the tile one row south, and a box above that tile's north
    edge then warps to nothing.
    """
    import math

    # The published squares overlap by a few metres; a box that only grazes an edge still needs that tile.
    x0, y0, x1, y1 = x0 - 10.0, y0 - 10.0, x1 + 10.0, y1 + 10.0
    xa, xb = math.floor(x0 / 10000.0), math.floor((x1 - 1e-6) / 10000.0)
    ya, yb = math.ceil(y0 / 10000.0 - 1e-9), math.ceil(y1 / 10000.0 - 1e-9)
    return {(int(x), int(y)) for x in range(int(xa), int(xb) + 1) for y in range(int(ya), int(yb) + 1)}


def cells_covering(w: float, s: float, e: float, n: float) -> set[tuple[int, int, int]]:
    """The 10 km cells, as (zone, x, y), whose squares meet this WGS84 box.

    A box that crosses a zone boundary is read in both zones: a tile on the line is published in each.
    """
    from pyproj import Transformer

    zones = {_utm_zone(w), _utm_zone(e), _utm_zone((w + e) / 2.0)}
    # within half a degree of a zone line, the neighbouring zone's copy of the edge tile counts too
    for lon in (w, e):
        edge = -180.0 + 6.0 * _utm_zone(lon)
        if abs(lon - edge) < 0.5 or abs(lon - (edge - 6.0)) < 0.5:
            zones.update({_utm_zone(lon) - 1, _utm_zone(lon) + 1})
    zones = {z for z in zones if 1 <= z <= 60}
    cells: set[tuple[int, int, int]] = set()
    steps = 12
    for zone in sorted(zones):
        tf = Transformer.from_crs(4326, 26900 + zone, always_xy=True)
        xs, ys = [], []
        for i in range(steps + 1):
            lon = w + (e - w) * i / steps
            for lat in (s, n, (s + n) / 2.0):
                x, y = tf.transform(lon, lat)
                xs.append(x)
                ys.append(y)
        x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
        cells.update((zone, x, y) for x, y in _named_cells(x0, y0, x1, y1))
    return cells


def _s3_text(url: str) -> str:
    r = session.get(url, timeout=60)
    r.raise_for_status()
    return r.text


def _project_names() -> list[str]:
    xml = _s3_text(f"{BUCKET}?list-type=2&prefix={PROJECTS}&delimiter=/")
    names = []
    for prefix in re.findall(r"<Prefix>([^<]+)</Prefix>", xml):
        if prefix != PROJECTS and prefix.startswith(PROJECTS):
            names.append(prefix[len(PROJECTS):].strip("/"))
    if not names:
        raise RuntimeError("the elevation bucket listed no 1 m projects")
    return names


def _project_tiles(project: str) -> list[str]:
    """Every tile URL a project publishes. The link list is one request; a missing list is a prefix listing."""
    link = f"{BUCKET}{PROJECTS}{project}/0_file_download_links.txt"
    r = session.get(link, timeout=60)
    if r.status_code == 200 and r.text.strip():
        return [line.strip() for line in r.text.splitlines() if line.strip().endswith(".tif")]
    xml = _s3_text(f"{BUCKET}?list-type=2&prefix={PROJECTS}{project}/TIFF/&max-keys=1000")
    return [BUCKET + key for key in re.findall(r"<Key>([^<]+\.tif)</Key>", xml)]


def bucket_index(cache: Path) -> dict[str, list[dict]]:
    """Cell key `zone/x/y` to every vintage of that tile on the bucket, cached under `cache`."""
    path = cache / "usgs1m" / "bucket-index.json"
    if path.exists() and time.time() - path.stat().st_mtime < INDEX_MAX_AGE_S:
        return json.loads(path.read_text())
    from concurrent.futures import ThreadPoolExecutor

    index: dict[str, list[dict]] = {}
    projects = _project_names()
    print(f"  dem     indexing {len(projects)} elevation projects on the bucket", flush=True)

    def one(project: str) -> tuple[str, list[str]]:
        try:
            return project, _project_tiles(project)
        except Exception as exc:  # one project's list missing is not the index failing
            print(f"  dem     {project}: no tile list ({exc})", flush=True)
            return project, []

    with ThreadPoolExecutor(16) as pool:
        for project, urls in pool.map(one, projects):
            date = _project_date(project)
            for url in urls:
                name = url.rsplit("/", 1)[-1]
                m = _TILE_FILE.search(name)
                if not m:
                    continue
                zone = int(m.group(1)) if m.group(1) else 0
                key = f"{zone}/{int(m.group(2))}/{int(m.group(3))}"
                index.setdefault(key, []).append({"title": name, "downloadURL": url, "publicationDate": date, "project": project})
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.part")
    tmp.write_text(json.dumps(index))
    tmp.replace(path)
    return index


def _tile_meta(cache: Path) -> dict:
    path = cache / "usgs1m" / "tile-meta.json"
    if path.exists():
        return json.loads(path.read_text())
    return {}


def _save_tile_meta(cache: Path, meta: dict) -> None:
    path = cache / "usgs1m" / "tile-meta.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.part")
    tmp.write_text(json.dumps(meta))
    tmp.replace(path)


def _crs_zone(url: str) -> int:
    """The UTM zone a tile is published in, read from its header. 0 when the header has none."""
    import rasterio

    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"):
        with rasterio.open("/vsicurl/" + url) as d:
            epsg = d.crs.to_epsg() if d.crs is not None else None
    if epsg is None:
        return 0
    if 26901 <= epsg <= 26960 or 32601 <= epsg <= 32660:
        return epsg % 100
    return 0


def _stamp(url: str) -> str:
    """The tile's own modification time. The bucket's Last-Modified is the day the copy was refreshed."""
    r = session.head(url, timeout=30)
    r.raise_for_status()
    raw = r.headers.get("x-amz-meta-mtime")
    if raw:
        return time.strftime("%Y-%m-%d", time.gmtime(float(raw)))
    return ""


def discover_1m_bucket(w: float, s: float, e: float, n: float, cache: Path) -> list[dict]:
    """The 1 m products covering this box, from the bucket index and the tile names.

    A cell name is not unique across the country: x45y449 exists in several zones. A file whose
    name carries the zone is kept only for that zone. An older file whose name does not is kept
    only when its header says this zone. The vintage order is the file's own modification time,
    which is the date the catalogue used to report.
    """
    index = bucket_index(cache)
    meta = _tile_meta(cache)
    dirty = False
    items = []
    seen = set()
    for zone, x, y in cells_covering(w, s, e, n):
        candidates = list(index.get(f"{zone}/{x}/{y}", []))
        for it in index.get(f"0/{x}/{y}", []):
            got = meta.get(it["downloadURL"], {})
            if "zone" not in got:
                got = {**got, "zone": _crs_zone(it["downloadURL"])}
                meta[it["downloadURL"]] = got
                dirty = True
            if int(got["zone"]) == zone:
                candidates.append(it)
        for it in candidates:
            if it["downloadURL"] in seen:
                continue
            got = meta.get(it["downloadURL"], {})
            if "date" not in got:
                got = {**got, "date": _stamp(it["downloadURL"])}
                meta[it["downloadURL"]] = got
                dirty = True
            seen.add(it["downloadURL"])
            items.append({**it, "zone": zone, "publicationDate": got["date"] or it.get("publicationDate", "")})
    if dirty:
        _save_tile_meta(cache, meta)
    items.sort(key=lambda it: it.get("publicationDate", ""))
    return items


def _cache_dir(cache: Path | None) -> Path:
    if cache is not None:
        return cache
    return Path(os.environ.get("PIEDMONT_DATA", "data")) / "cache"


def discover_1m(w: float, s: float, e: float, n: float, dataset: str = ONE_METRE, cache: Path | None = None) -> list[dict]:
    items: list[dict] = []
    if dataset == ONE_METRE:
        try:
            items = discover_1m_bucket(w, s, e, n, _cache_dir(cache))
            if items:
                print(f"  dem     {len(items)} bucket products over {len(cells_covering(w, s, e, n))} cells", flush=True)
        except Exception as exc:
            print(f"  dem     bucket index unavailable ({exc}); asking the elevation catalogue", flush=True)
            items = []
    if not items:
        items = net.ask_json(
            session, "get", TNM,
            params={"datasets": dataset, "bbox": f"{w},{s},{e},{n}", "prodFormats": "GeoTIFF", "outputFormat": "JSON", "max": 100},
            timeout=90,
        ).get("items", [])
    items.sort(key=lambda it: it.get("publicationDate", ""))  # newest LAST: gdalwarp paints later inputs on top
    kept = _newest_per_tile(items)
    discover_1m.last_items = items  # every vintage, for fetch_dem's coverage fallback
    if len(kept) < len(items):
        print(f"  dem     {len(items)} products -> {len(kept)} tiles (newest vintage per tile)", flush=True)
    return kept


discover_1m.last_items = []  # type: ignore[attr-defined]


# 3DEP's 1 m layer is the best bare earth there is and it does not cover everything: the Oregon
# coast at Ecola returns zero items and the site could not bake at all. 1/3 arc-second (~10 m) is
# seamless over CONUS, so fall down the ladder and record what we actually got.
LADDER = [
    (ONE_METRE, 1.0),
    ("National Elevation Dataset (NED) 1/9 arc-second", 3.0),
    ("National Elevation Dataset (NED) 1/3 arc-second", 10.0),
]

# ---------------------------------------------------------------------------------------------
# The rung below the ladder: the rest of the world.
#
# Every dataset above is USGS, which is to say the United States. A site anywhere else fell off the
# bottom with "no DEM coverage from TNM" and could not bake at all, which is why an Italian pass
# was blocked on elevation rather than on roads. Copernicus GLO-30 is global, free, anonymous, and
# served as cloud-optimised GeoTIFFs, so gdalwarp reads it over /vsicurl with no download step and
# the SAME warp that puts a USGS tile on the site lattice puts this there too.
#
# MEASURED, against geocoded positions and published pass heights (2026-09-22):
#
#   Stelvio pass    2757.9 m   published 2757   +0.9
#   Umbrail pass    2500.0 m   published 2501   -1.0
#
# The first attempt at this check sampled three points from memory and got -9999, +837 and -110;
# the DEM was right and my coordinates were wrong. Geocode the control, do not recall it.
#
# TWO THINGS THIS IS NOT, both recorded in the manifest so nothing downstream has to guess:
#
#  * It is 30 m, not 1 m. At 46.5 N a cell is ~21 x 30 m and a Stelvio hairpin is ~20 m across, so
#    the switchbacks that make the pass worth driving are below the sample spacing. The road
#    surface comes from OSM geometry draped on this, so a coarse DEM is a worse LANDSCAPE rather
#    than necessarily a worse road — but it is not 3DEP and the manifest says so.
#  * IT IS A SURFACE MODEL, NOT BARE EARTH. Canopy and buildings are in the elevation. Every other
#    DEM this pipeline has ever seen is a DTM with the trees removed by the vendor, and things
#    downstream assume that — `lidar.check_units` calibrates against it, and the profile's
#    cut-and-fill is ground relative to the road. Through woodland this surface IS the treetops.
#    `surface_model: true` in the manifest is the flag for anything that needs to care.
COP_DEM = "cop-dem-glo-30"
STAC_SEARCH = "https://earth-search.aws.element84.com/v1/search"
# The STAC asset href is an s3:// URI; the same object is public over https, which is what GDAL
# wants and what needs no credentials.
COP_S3 = "s3://copernicus-dem-30m/"
COP_HTTPS = "https://copernicus-dem-30m.s3.amazonaws.com/"


def discover_glo30(w: float, s: float, e: float, n: float) -> list[str]:
    """The GLO-30 COGs covering a bbox, as /vsicurl paths gdalwarp can open directly."""
    found = net.ask_json(
        session, "post", STAC_SEARCH,
        json={"collections": [COP_DEM], "bbox": [w, s, e, n], "limit": 100},
        timeout=90,
    )
    hrefs = []
    for feat in found.get("features", []):
        for asset in feat.get("assets", {}).values():
            href = asset.get("href", "")
            if not href.endswith(".tif"):
                continue
            if href.startswith(COP_S3):
                href = COP_HTTPS + href[len(COP_S3):]
            hrefs.append("/vsicurl/" + href)
    return sorted(set(hrefs))


# GDAL reads these over HTTP range requests. Without EMPTY_DIR it tries to list the "directory"
# beside every object, which on S3 is a full bucket listing per tile and takes minutes.
VSICURL_ENV = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif",
    "GDAL_HTTP_MAX_RETRY": "3",
    "GDAL_HTTP_RETRY_DELAY": "2",
}


def fetch_dem(frame: Frame, bbox: tuple[float, float, float, float], out: Path, cache: Path) -> dict:
    swept = sweep_partials(cache / "usgs1m")
    if swept:
        print(f"  dem     swept {swept} abandoned .part file(s)", flush=True)
    # only a cached DEM that COVERS this bbox is reused; see rastercache.py for the wall it built
    if rastercache.reuse(out, frame.crs, bbox, "dem"):
        # A lattice of the right extent can still be empty: the cell name one row off warps to nodata,
        # and the extent check would keep that file for every later run.
        if valid_fraction(out) >= 0.01:
            return {"file": out.name, "cached": True}
        print("  dem     cached lattice has no heights; fetching again", flush=True)
        out.unlink()
    w, s, e, n = frame.bbox_wgs(*bbox)
    items, native = [], 1.0
    for dataset, res in LADDER:
        items = discover_1m(w, s, e, n, dataset, cache)
        if items:
            native = res
            if res > 1.0:
                print(f"  dem     no 1 m coverage here; {dataset} (~{res:g} m) upsampled to the 1 m lattice", flush=True)
            break
    xmin, ymin, xmax, ymax = bbox
    warp = [
        "gdalwarp", "-q", "-overwrite", "-t_srs", frame.crs, "-te", str(xmin), str(ymin), str(xmax), str(ymax),
        "-tr", "1", "1", "-r", "bilinear", "-dstnodata", "-9999", "-ot", "Float32",
        "-co", "COMPRESS=DEFLATE", "-co", "TILED=YES", "-co", "PREDICTOR=3",
    ]

    if not items:
        # Off the bottom of the US ladder: the rest of the world. Read straight from the COGs —
        # there is no download step because there is nothing a 30 m tile gains by being on disk,
        # and the warp windows out the few hundred cells this site actually covers.
        cogs = discover_glo30(w, s, e, n)
        if not cogs:
            raise RuntimeError(
                f"no DEM coverage for this bbox: TNM has nothing at 1 m, 1/9 or 1/3 arc-second, "
                f"and Copernicus GLO-30 returned no tiles for {w:.4f},{s:.4f},{e:.4f},{n:.4f}"
            )
        print(f"  dem     outside the USGS ladder; Copernicus GLO-30 (30 m SURFACE model) from {len(cogs)} tile(s)", flush=True)
        subprocess.run([*warp, *map(cogrelay.readable, cogs), str(out)], check=True, env={**os.environ, **VSICURL_ENV})
        return {
            "file": out.name,
            "native_res_m": 30.0,
            # The flag that matters: this is a DSM. Canopy and buildings are IN it.
            "surface_model": True,
            "source": "Copernicus DEM GLO-30",
            "sources": [{"title": c.rsplit("/", 1)[-1]} for c in cogs],
        }

    def fetch(its: list[dict]) -> list[Path]:
        got = []
        for it in its:
            name = it["downloadURL"].rsplit("/", 1)[1]
            print(f"  dem     {name} ({it.get('sizeInBytes', 0) / 2**20:.0f} MiB, {it.get('publicationDate')})", flush=True)
            got.append(download(it["downloadURL"], cache / "usgs1m" / name, it.get("sizeInBytes")))
        return got

    tiles = fetch(items)
    subprocess.run([*warp, *[str(t) for t in tiles], str(out)], check=True)
    # A PRODUCT IS BOUNDED BY ITS PROJECT, NOT ITS TILE. The newest vintage of x32y431 over downtown
    # Washington is MD_Central_Processing_D24, which stops at the Maryland line: the tile covers the
    # District, the product's cells there are nodata, and the bake wrote a DEM of nothing (the
    # spine at z = -0.1, the sea over it; dc-downtown, 2026-10-29). The older vintages of the same
    # tile (Sandy NCR 2014) do cover it. So after the warp, if the lattice has holes, the dropped
    # vintages are fetched too and painted UNDER the newest (oldest first, gdalwarp paints later
    # inputs on top where they have data) — the download saving stays for the ordinary tile.
    covered = valid_fraction(out)
    older = _older_vintages(discover_1m.last_items, items) if covered < 0.999 else []
    if older:
        print(f"  dem     {covered * 100:.1f} % of the lattice has data from the newest vintage(s); adding {len(older)} older product(s) underneath", flush=True)
        tiles = [*fetch(older), *tiles]
        subprocess.run([*warp, *[str(t) for t in tiles], str(out)], check=True)
        covered = valid_fraction(out)
        items = [*older, *items]
    if covered < 0.01:
        raise RuntimeError(f"the elevation tiles left {out} with no heights ({covered * 100:.1f} % of the lattice)")
    if covered < 0.5:
        print(f"  dem     WARNING: only {covered * 100:.1f} % of the lattice has data after every vintage", flush=True)
    return {
        "file": out.name,
        "native_res_m": native,
        "surface_model": False,
        "coverage": round(covered, 4),
        "sources": [{"title": it["title"], "date": it.get("publicationDate")} for it in items],
    }
