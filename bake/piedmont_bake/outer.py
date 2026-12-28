"""The ground past the map's edge, out to the haze: elevation and pictures from above, nothing from OSM.

    python -m piedmont_bake outer <slug|all> [--reach 400] [--out DIR] [--install DIR]

It is the map's own quadtree carried on (outerplan.py): z13 for 12 km past the edge, z12 to 40 km and so
on down to z6, some 1,500 tiles. Written to `web/outer/<z>/<x>_<y>.{pack,ktx2}` with `web/outer/index.json`
(the shape of the manifest's `layers.pyramid`) and one small entry, `layers.outer`, in the manifest. The
format is described in docs/dev/terrain.md.

Heights     USGS 3DEP (bare earth, NAVD88, public domain), asked for at each level's own spacing; where it has
            nothing, Copernicus GLO-90/GLO-30; where that has nothing either, the sea, 0 m.
Pictures    ESA WorldCover's Sentinel-2 median of 2021, 10 m, the whole land surface without a cloud or a seam
            (CC BY 4.0). The finest level is sharper than that, and is NAIP from the map's own year.
Water       ESA WorldCover 2021 (CC BY 4.0): open water is painted one blue, which the viewer knows it by.

COLOUR. The two pictures are brought to the map's own: the composite's tones are fitted to NAIP over the map
and the ring round it, and what still differs, smoothed over some 400 m, is added near the map and fades out
over the ring. Then both go through the map's own grading (export.vivid). So the ground runs on across the
edge, and has no state lines in it farther out.

THE EDGE. The map's own tiles that reach past its data were filled with one flat tone. They are written again
here: the map's pixels where the map has them, this ground elsewhere, heights brought together at the line.
The viewer takes this file's tile where both have one. The map's own files are never touched.

Everything fetched is cached by its place on the quadtree, so neighbouring maps share it, and every finished
tile is noted in `outer/done.jsonl`, so a bake that is stopped goes on where it was.
"""
from __future__ import annotations

import hashlib
import io
import json
import math
import os
import shutil
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import from_bounds, from_origin
from rasterio.warp import Resampling, reproject

from . import BakeFault, cogrelay, horizon, ktx2, naip, net, progress, write_atomic
from .geo import Frame
from .naip_pc import GDAL_ENV, overview_level, retry
from .outerplan import BLOCK, DEM_PX, M_PER_DEG, REACH_M, RINGS, TEX_PX, ZMIN, block_bounds, blocks, cut_heights, gap_m, join, plan
from .pack import read_pack, write_pack
from .pyramid import Tile, tile_bounds

#: part of every tile's signature: a change here makes every tile again
VERSION = 3
WGS = "EPSG:4326"
S2 = "https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/rgbnir/2021/N{a:02d}/ESA_WorldCover_10m_2021_v200_{ns}{lat:02d}{ew}{lon:03d}_S2RGBNIR.tif"
COVER = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{ns}{lat:02d}{ew}{lon:03d}_Map.tif"
GLO = "https://copernicus-dem-{m}m.s3.amazonaws.com/Copernicus_DSM_COG_{s}_{ns}{lat:02d}_00_{ew}{lon:03d}_00_DEM/Copernicus_DSM_COG_{s}_{ns}{lat:02d}_00_{ew}{lon:03d}_00_DEM.tif"
#: open water, as written (sRGB): bluer than any ground is. terrain.md; world/outerground.ts reads it back
SEA = (20, 42, 56)
SEA_DEEP, SEA_RAMP_M = 3.0, 1_500.0
WATER_CLASS = 80
#: the composite is brought to NAIP's colours fully inside the map and not at all this far past it, metres
FADE_M = 9_000.0
#: how wide the two are smoothed before they are compared, metres
SMOOTH_M = 400.0
#: requests in the air at once, to any one service
JOBS = 4
#: blocks and tiles worked on at once
WORKERS = 8

SOURCES = {
    "dem": {"name": "USGS 3DEP", "licence": "public domain", "href": "https://www.usgs.gov/3d-elevation-program"},
    "glo": {"name": "Copernicus DEM GLO-90/GLO-30", "licence": "free with attribution", "href": "https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM"},
    "s2": {"name": "ESA WorldCover Sentinel-2 composite 2021", "licence": "CC BY 4.0", "href": "https://esa-worldcover.org/"},
    "cover": {"name": "ESA WorldCover 2021", "licence": "CC BY 4.0", "href": "https://esa-worldcover.org/"},
    "naip": {"name": "USDA NAIP", "licence": "public domain", "href": "https://naip-usdaonline.hub.arcgis.com/"},
}


# --- what is fetched ---------------------------------------------------------------------------------


class Sources:
    """The rasters, by block of the quadtree, each asked for once and kept under `<cache>/outer`."""

    def __init__(self, cache: Path):
        self.dir = Path(cache) / "outer"
        self.dir.mkdir(parents=True, exist_ok=True)
        self.there_file = self.dir / "there.json"
        self.there: dict[str, bool] = json.loads(self.there_file.read_text()) if self.there_file.exists() else {}
        self.lock = threading.Lock()
        self.gate = threading.Semaphore(JOBS)
        self.local = threading.local()
        #: which were used, for the credits
        self.used: set[str] = set()

    def session(self):
        if not hasattr(self.local, "s"):
            self.local.s = net.new_session()
        return self.local.s

    def exists(self, url: str) -> bool:
        """Is there such a file? Only a plain "no" counts as one: these sets have no file where there is only sea."""
        with self.lock:
            if url in self.there:
                return self.there[url]
        with self.gate:
            r = net.ask(self.session(), "get", url, headers={"Range": "bytes=0-0"}, timeout=60)
        if r.status_code not in (200, 206, 403, 404):
            raise BakeFault(f"outer: {url} answered HTTP {r.status_code}")
        with self.lock:
            self.there[url] = r.status_code < 400
            write_atomic(self.there_file, json.dumps(self.there, indent=0, sort_keys=True))
            return self.there[url]

    def degree_files(self, form: str, bounds, step: int, **kw) -> list[str]:
        w, s, e, n = bounds
        out = []
        for lat in range(math.floor(s / step) * step, math.ceil(n / step) * step, step):
            for lon in range(math.floor(w / step) * step, math.ceil(e / step) * step, step):
                u = form.format(a=abs(lat), lat=abs(lat), lon=abs(lon), ns="N" if lat >= 0 else "S", ew="E" if lon >= 0 else "W", **kw)
                if lat < 0:
                    u = u.replace(f"/N{abs(lat):02d}/", f"/S{abs(lat):02d}/")
                if self.exists(u):
                    out.append(u)
        return out

    def _warp(self, url: str, dst, transform, res: float, resampling, nodata, bands=1, dst_nodata=None) -> None:
        """One remote file onto `dst` (its cells over the file only), from the overview nearest to `res` degrees."""
        path = cogrelay.readable("/vsicurl/" + url)

        def once():
            with self.gate, rasterio.Env(**GDAL_ENV):
                with rasterio.open(path) as d:
                    lvl = overview_level(float(d.res[1]), d.overviews(1), res)
                with rasterio.open(path, **({"overview_level": lvl} if lvl is not None else {})) as d:
                    reproject(rasterio.band(d, bands), dst, dst_transform=transform, dst_crs=WGS, src_nodata=nodata,
                              dst_nodata=dst_nodata if dst_nodata is not None else nodata, resampling=resampling, init_dest_nodata=False)

        retry(once, url.rsplit("/", 1)[1])

    def _cached(self, path: Path, make):
        if not path.exists():
            a, transform = make()
            a = a if a.ndim == 3 else a[None]
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tif")
            with rasterio.open(tmp, "w", driver="GTiff", width=a.shape[2], height=a.shape[1], count=a.shape[0], dtype=a.dtype, crs=WGS,
                               transform=transform, compress="deflate", predictor=3 if a.dtype.kind == "f" else 1 if a.dtype.itemsize == 1 else 2, tiled=True) as d:
                d.write(a)
            os.replace(tmp, path)
        with rasterio.open(path) as d:
            a = d.read()
        return a[0] if a.shape[0] == 1 else a

    def heights(self, name: str, bounds, px: int):
        """`px` by `px` heights over lon/lat `bounds`, metres; NaN over the sea, where nobody has any."""
        res = (bounds[2] - bounds[0]) / px

        def make():
            with self.gate:
                r = horizon._get_with_retry(horizon.SERVICE, timeout=300, params={
                    "bbox": ",".join(f"{v:.10f}" for v in bounds), "bboxSR": 4326, "imageSR": 4326, "size": f"{px},{px}", "format": "tiff",
                    "pixelType": "F32", "noData": "-9999", "interpolation": "RSP_BilinearInterpolation", "f": "image"})
            r.raise_for_status()
            if not r.headers.get("content-type", "").startswith("image"):
                raise BakeFault(f"outer: 3DEP answered {r.headers.get('content-type')}: {r.text[:200]}")
            with rasterio.MemoryFile(r.content) as m, m.open() as d:
                b = d.bounds
                if d.shape != (px, px) or max(abs(b.left - bounds[0]), abs(b.top - bounds[3])) > res * 0.01:
                    raise BakeFault(f"outer: 3DEP answered {d.shape} at {tuple(b)} for {bounds}")
                a = d.read(1)
            a[(a < -500) | (a > 9000)] = np.nan
            gone = ~np.isfinite(a)
            if gone.any():
                far = res * M_PER_DEG > 60
                b = np.full((px, px), np.nan, np.float32)
                for u in self.degree_files(GLO, bounds, 1, m=90 if far else 30, s=30 if far else 10):
                    self._warp(u, b, from_bounds(*bounds, px, px), res, Resampling.average, None, dst_nodata=np.nan)
                a[gone] = b[gone]
            return a, from_bounds(*bounds, px, px)

        return self._cached(self.dir / "dem" / f"{name}.tif", make)

    def picture(self, z: int, bx: int, by: int):
        """The composite over a block, (3, n, n) reflectance x 10,000; 0 where it has none."""
        n, bounds = BLOCK * TEX_PX, block_bounds(z, bx, by)

        def make():
            a, t = np.zeros((3, n, n), np.uint16), from_bounds(*bounds, n, n)
            res = (bounds[2] - bounds[0]) / n
            for u in self.degree_files(S2, bounds, 1):
                self._warp(u, a, t, res, Resampling.average if res > 1.2e-4 else Resampling.cubic, 0, bands=[1, 2, 3])
            return a, t

        return self._cached(self.dir / "s2" / str(z) / f"{bx}_{by}.tif", make)

    def water(self, z: int, bx: int, by: int):
        """Of each cell of a block, how much is open water: 0 to 200, and 255 where the land cover says nothing."""
        n, bounds = BLOCK * TEX_PX, block_bounds(z, bx, by)

        def make():
            k = 2
            a, t = np.zeros((n * k, n * k), np.uint8), from_bounds(*bounds, n * k, n * k)
            for u in self.degree_files(COVER, bounds, 3):
                self._warp(u, a, t, (bounds[2] - bounds[0]) / (n * k), Resampling.nearest, 0)
            part = lambda m: m.reshape(n, k, n, k).mean(axis=(1, 3))  # noqa: E731
            wet = np.round(part(a == WATER_CLASS) * 200).astype(np.uint8)
            wet[part(a == 0) > 0.5] = 255
            return wet, from_bounds(*bounds, n, n)

        return self._cached(self.dir / "water" / str(z) / f"{bx}_{by}.tif", make)


# --- colour ------------------------------------------------------------------------------------------


def tone(refl):
    """Reflectance to the 0..255 a camera would give it: exposed for sunlit ground, sRGB's own curve near enough."""
    return 255.0 * np.clip(refl.astype(np.float32) / 10_000.0 * 3.2, 0, 1) ** (1 / 2.2)


def grade(rgb, pivot: float):
    """export.vivid(1.3, 1.1) and the pyramid's warming, about one `pivot` and not each tile's own mean:
    (3, h, w) 0..255 in and out."""
    grey = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
    a = np.clip(grey + 1.3 * (rgb - grey), 0, 255)
    a = np.clip(pivot + 1.1 * (a - pivot), 0, 255)
    a[0] = np.minimum(255, a[0] * 1.06)
    a[2] *= 0.9
    return a


class Colour:
    """How the composite and NAIP are brought to the map's own colours (the module's note)."""

    def __init__(self, bbox, gain, offset, pivot: float, field, bounds):
        self.bbox, self.gain, self.offset, self.pivot = bbox, np.asarray(gain, np.float32), np.asarray(offset, np.float32), pivot
        #: (3, h, w) over `bounds`: NAIP less the fitted composite, smoothed
        self.field, self.bounds = field, bounds

    @classmethod
    def plain(cls, bbox):
        """No NAIP here at all: the composite as it is."""
        return cls(bbox, [1, 1, 1], [0, 0, 0], 95.0, None, bbox)

    @classmethod
    def fit(cls, bbox, comp, photo, land, bounds, cell_m: float, inside):
        """From the composite's tones and NAIP on one lattice over `bounds`; `land`: both are there and it is not water."""
        from scipy import ndimage

        if land.sum() < 500:
            return cls.plain(bbox)
        c, p = comp[:, land], photo[:, land]
        # the middle and the spread, by quantiles: a white roof is not to say how green a wood is
        q = lambda a: np.percentile(a, [16, 50, 84], axis=1)  # noqa: E731
        qc, qp = q(c), q(p)
        gain = np.clip((qp[2] - qp[0]) / np.maximum(qc[2] - qc[0], 1), 0.6, 1.7)
        offset = qp[1] - gain * qc[1]
        d = np.where(land, photo - (comp * gain[:, None, None] + offset[:, None, None]), 0)
        s = SMOOTH_M / cell_m
        wt = ndimage.gaussian_filter(land.astype(np.float32), s)
        field = np.stack([ndimage.gaussian_filter(b.astype(np.float32), s) for b in d]) / np.maximum(wt, 0.02)
        m = photo[:, inside & land] if (inside & land).sum() > 100 else p
        g = 0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2]
        return cls(bbox, gain, offset, float(g.mean()), field, bounds)

    def _at(self, bounds, n: int):
        """The field and how much of it holds, on an n x n lattice over `bounds`."""
        w, s, e, no = bounds
        lon = w + (np.arange(n) + 0.5) * (e - w) / n
        lat = no - (np.arange(n) + 0.5) * (no - s) / n
        cos = math.cos(math.radians((self.bbox[1] + self.bbox[3]) / 2))
        dx = np.maximum(0, np.maximum(self.bbox[0] - lon, lon - self.bbox[2])) * cos * M_PER_DEG
        dy = np.maximum(0, np.maximum(self.bbox[1] - lat, lat - self.bbox[3])) * M_PER_DEG
        t = np.clip(1 - np.hypot(dx[None, :], dy[:, None]) / FADE_M, 0, 1)
        near = (t * t * (3 - 2 * t)).astype(np.float32)
        if self.field is None or near.max() <= 0:
            return None, near
        from scipy import ndimage

        _, h, wd = self.field.shape
        fw, fs, fe, fn = self.bounds
        cols, rows = (lon - fw) / (fe - fw) * wd - 0.5, (fn - lat) / (fn - fs) * h - 0.5
        rc = np.meshgrid(rows, cols, indexing="ij")
        return np.stack([ndimage.map_coordinates(b, rc, order=1, mode="nearest") for b in self.field]), near

    def composite(self, refl, bounds):
        a = tone(refl) * self.gain[:, None, None] + self.offset[:, None, None]
        f, near = self._at(bounds, refl.shape[1])
        return a if f is None else a + f * near

    def photo(self, rgb, bounds):
        """NAIP, which is right at the map's edge and takes the composite's colours away from it."""
        f, near = self._at(bounds, rgb.shape[1])
        return rgb if f is None else rgb - f * (1 - near)


# --- a site ------------------------------------------------------------------------------------------


class Site:
    def __init__(self, site_dir: Path, manifest: dict, web: Path):
        site = json.loads((site_dir / "site.json").read_text())
        self.dir, self.web = site_dir, web
        self.frame = Frame(site["frame"]["epsg"], tuple(site["frame"]["origin"]))
        self.utm = tuple(site["bbox_utm"])
        self.bbox = self.frame.bbox_wgs(*self.utm)
        self.pyr = (manifest.get("layers") or {}).get("pyramid") or None
        self.own = {Tile(e["z"], e["x"], e["y"]): e for e in (self.pyr or {}).get("list", [])}

    def inside(self, bounds, n: int):
        """Which of n x n cells over `bounds` the map's own data covers, a cell's width in from its edge."""
        w, s, e, no = bounds
        lon, lat = np.meshgrid(w + (np.arange(n) + 0.5) * (e - w) / n, no - (np.arange(n) + 0.5) * (no - s) / n)
        x, y = self.frame.from_wgs(lon, lat)
        m = (no - s) / n * M_PER_DEG
        a, b, c, d = self.utm
        return (x > a + m) & (x < c - m) & (y > b + m) & (y < d - m)


def naip_mosaic(site: Site, work: Path, cache: Path, name: str, res: float, out_m: float, policy, hole: bool = False) -> Path | None:
    """NAIP over the map and `out_m` round it at `res` metres, in the map's own projection. None where there is none.
    `hole`: only the band past the map's edge."""
    path = work / f"{name}.tif"
    if path.exists():
        return path
    a, b, c, d = site.utm
    snap = lambda v, f: f(v / 100) * 100.0  # noqa: E731
    box = (snap(a - out_m, math.floor), snap(b - out_m, math.floor), snap(c + out_m, math.ceil), snap(d + out_m, math.ceil))
    if not naip.covered(site.frame, box):
        return None
    keep = (lambda q: not (q[0] > a + 50 and q[1] > b + 50 and q[2] < c - 50 and q[3] < d - 50)) if hole else None
    tiles = naip.plan_tiles(site.frame, box, res, cache, keep=keep, policy=policy)
    naip.fetch_tiles(site.frame, [t for _, _, t in tiles], label="outer", jobs=JOBS, policy=policy)
    w, h = int(round((box[2] - box[0]) / res)), int(round((box[3] - box[1]) / res))
    tmp = path.with_suffix(".part.tif")
    with rasterio.open(tmp, "w", driver="GTiff", width=w, height=h, count=3, dtype="uint8", crs=site.frame.crs, transform=from_origin(box[0], box[3], res, res),
                       compress="deflate", tiled=True, blockxsize=512, blockysize=512, BIGTIFF="IF_SAFER") as dst:
        for r0, c0, t in tiles:
            dst.write(np.moveaxis(naip.read_tile(t), -1, 0), window=((r0, r0 + t.h), (c0, c0 + t.w)))
    os.replace(tmp, path)
    return path


def whole(path: Path) -> bool:
    """Is there a raster here, and everything it is made of? A big map's is an index of shards, which may be cleared away."""
    if not path.exists():
        return False
    with rasterio.open(path) as d:
        return all(Path(f).exists() for f in d.files)


def sample(path: Path, bounds, n: int):
    """A mosaic's three bands on n x n cells over lon/lat `bounds`, float32, and where it has anything."""
    a = np.zeros((3, n, n), np.uint8)
    with rasterio.open(path) as d:
        res = (bounds[3] - bounds[1]) / n * M_PER_DEG
        lvl = overview_level(float(d.res[0]), d.overviews(1), res)
        coarse = res > d.res[0] * 1.5
    with rasterio.open(path, **({"overview_level": lvl} if lvl is not None else {})) as d:
        reproject(rasterio.band(d, [1, 2, 3]), a, dst_transform=from_bounds(*bounds, n, n), dst_crs=WGS, src_nodata=0, dst_nodata=0,
                  resampling=Resampling.average if coarse else Resampling.cubic, UNIFIED_SRC_NODATA="YES")
    return a.astype(np.float32), (a > naip.NAIP_BLANK_MAX).any(axis=0)


def sea_mask(wet, comp_there, z):
    """0..1 open water on the picture's lattice; what neither the land cover nor the composite knows is sea if it is low."""
    m = wet.astype(np.float32) / 200.0
    m[wet == 255] = 0
    m[(wet == 255) & (~np.isfinite(z) | (z < 2))] = 1
    m[~comp_there & (~np.isfinite(z) | (z < 1))] = 1
    return np.clip(m, 0, 1)


def paint(rgb, colour: Colour, sea):
    """Graded, the water laid on it, as uint8 (h, w, 3)."""
    a = grade(np.clip(rgb, 0, 255), colour.pivot)
    blue = np.array(SEA, np.float32)[:, None, None]
    # a little of the picture's own light and dark: shoals and the sediment off a river's mouth
    lum = a.mean(axis=0)
    shade = 1 + 0.25 * np.clip((lum - 70) / 70, -0.5, 0.6)
    a = a * (1 - sea) + blue * shade * sea
    return np.moveaxis(np.clip(np.round(a), 0, 255).astype(np.uint8), 0, -1)


def lift(a, n: int):
    """A small lattice drawn out to n x n, bilinear about the cells' middles."""
    from scipy import ndimage

    k = a.shape[0] / n
    at = (np.arange(n) + 0.5) * k - 0.5
    return ndimage.map_coordinates(a, np.meshgrid(at, at, indexing="ij"), order=1, mode="nearest")


def png(a) -> bytes:
    b = io.BytesIO()
    Image.fromarray(a, "RGB").save(b, "PNG", optimize=True)
    return b.getvalue()


def decode(data: bytes, enc: dict):
    a = np.asarray(Image.open(io.BytesIO(data)).convert("RGB")).astype(np.float64)
    return enc["zmin"] + (a[..., 0] * 256 + a[..., 1]) * enc["zscale"]


class Bake:
    def __init__(self, site: Site, src: Sources, work: Path, cache: Path):
        self.site, self.src, self.out = site, src, work / "outer"
        self.work, self.cache = work, cache
        self.exe = ktx2.encoder()

    # -- colour
    def calibrate(self) -> None:
        site, z = self.site, 12
        policy = naip.year_policy(site.frame, site.utm) if naip.covered(site.frame, site.utm) else None
        self.ring = naip_mosaic(site, self.work, self.cache, "naip_ring", 4.8, RINGS[0][1] + 3_000, policy)
        self.band = naip_mosaic(site, self.work, self.cache, "naip_band", 2.4, 1_500, policy, hole=True) if self.ring and site.pyr else None
        if not self.ring:
            self.colour = Colour.plain(site.bbox)
            return
        self.src.used.add("naip")
        near = blocks([t for t in plan(site.bbox, FADE_M, ((z, FADE_M),), z)])
        bxs, bys = [k[1] for k in near], [k[2] for k in near]
        n, k = BLOCK * TEX_PX, 8
        m = n // k
        nx, ny = max(bxs) - min(bxs) + 1, max(bys) - min(bys) + 1
        comp, photo = np.zeros((3, ny * m, nx * m), np.float32), np.zeros((3, ny * m, nx * m), np.float32)
        land, inside = np.zeros((ny * m, nx * m), bool), np.zeros((ny * m, nx * m), bool)
        # the map's own picture where there is one: it is what the edge has to agree with
        own = next((p for p in (site.dir / "naip_1m.tif", site.dir / "naip.tif") if whole(p)), None)
        for bx in range(min(bxs), max(bxs) + 1):
            for by in range(min(bys), max(bys) + 1):
                b = block_bounds(z, bx, by)
                refl, wet = self.src.picture(z, bx, by), self.src.water(z, bx, by)
                p, there = sample(self.ring, b, n // 2)
                if own:
                    q, has = sample(own, b, n // 2)
                    has &= site.inside(b, n // 2)
                    p[:, has], there = q[:, has], there | has
                r, c = (by - min(bys)) * m, (bx - min(bxs)) * m
                at = (slice(r, r + m), slice(c, c + m))
                small = lambda a, f: a.reshape(m, f, m, f).mean(axis=(1, 3))  # noqa: E731
                t = tone(refl)
                comp[(slice(None), *at)] = [small(x, k) for x in t]
                photo[(slice(None), *at)] = [small(x, k // 2) for x in p]
                land[at] = (small((refl > 0).all(axis=0), k) == 1) & (small(there, k // 2) == 1) & (small((wet > 4).astype(np.float32), k) == 0)
                inside[at] = site.inside(b, m)
        w0, _, _, n0 = block_bounds(z, min(bxs), min(bys))
        _, s0, e0, _ = block_bounds(z, max(bxs), max(bys))
        self.colour = Colour.fit(site.bbox, comp, photo, land, (w0, s0, e0, n0), (n0 - s0) * M_PER_DEG / (ny * m), inside)
        c = self.colour
        print(f"  outer   colours fitted over {land.sum() / land.size:.0%} of {nx}x{ny} blocks: gain {np.round(c.gain, 2).tolist()} offset {np.round(c.offset, 1).tolist()} pivot {c.pivot:.0f}", flush=True)

    def sink(self, bounds, n: int):
        """How far under sea level the sea is laid, metres, on an n x n lattice: SEA_DEEP from SEA_RAMP_M off the map."""
        w, s, e, no = bounds
        lon, lat = w + (np.arange(n) + 0.5) * (e - w) / n, no - (np.arange(n) + 0.5) * (no - s) / n
        bw, bs, be, bn = self.site.bbox
        dx = np.maximum(0, np.maximum(bw - lon, lon - be)) * math.cos(math.radians((bs + bn) / 2))
        dy = np.maximum(0, np.maximum(bs - lat, lat - bn))
        return SEA_DEEP * np.clip(np.hypot(dx[None, :], dy[:, None]) * M_PER_DEG / SEA_RAMP_M, 0, 1)

    # -- one block of tiles
    def block(self, key, tiles: list[Tile]) -> list[dict]:
        z, bx, by = key
        b = block_bounds(z, bx, by)
        n, pad = BLOCK * DEM_PX, 2
        d = (b[2] - b[0]) / n * pad
        h = self.src.heights(f"{z}/{bx}_{by}", (b[0] - d, b[1] - d, b[2] + d, b[3] + d), n + 2 * pad).astype(np.float64)
        refl, wet = self.src.picture(z, bx, by), self.src.water(z, bx, by)
        core = np.where(np.isfinite(h), h, -9.0)[pad:-pad, pad:-pad]
        there = (refl > 0).any(axis=0)
        sea = sea_mask(wet, there, lift(core, BLOCK * TEX_PX))
        rgb = self.colour.composite(refl, b)
        if z >= RINGS[0][0] and self.ring:
            p, has = sample(self.ring, b, BLOCK * TEX_PX)
            rgb = np.where(has, self.colour.photo(p, b), rgb)
        img = paint(rgb, self.colour, sea)
        # the sea is level: the survey's own ripples, and the holes in it, are not there to be drawn. It lies a
        # little under the game's own sheet of water, which reaches 30 km from the map: level with it, the two show
        # through each other. At the map's edge it is at the map's own level
        at = np.minimum(((np.arange(n) + 0.5) * TEX_PX / DEM_PX).astype(int), BLOCK * TEX_PX - 1)
        wide = np.pad(sea[np.ix_(at, at)], pad, mode="edge") > 0.5
        h = np.where(~np.isfinite(h) | (wide & (h < 1.5) & (h > -5)), np.minimum(np.nan_to_num(h, nan=0.0), 0.0) - self.sink((b[0] - d, b[1] - d, b[2] + d, b[3] + d), n + 2 * pad), h)
        out = []
        for t in tiles:
            r, c = t.y - by * BLOCK, t.x - bx * BLOCK
            e = {"z": t.z, "x": t.x, "y": t.y}
            self.write(e, {}, {"dem": cut_heights(h, pad + r * DEM_PX, pad + c * DEM_PX)}, img[r * TEX_PX : (r + 1) * TEX_PX, c * TEX_PX : (c + 1) * TEX_PX])
            out.append(e)
        return out

    # -- a tile of the map's own that reaches past its data
    def edge(self, t: Tile) -> dict:
        site, own, n = self.site, self.site.own[t], TEX_PX
        b = tile_bounds(t.z, t.x, t.y)
        inside = site.inside(b, n)
        if t.z == 14:  # four to a request
            q = t.parent()
            a = self.src.heights(f"edge/{q.z}/{q.x}_{q.y}", tile_bounds(q.z, q.x, q.y), n * 2)
            r, c = (t.y & 1) * n, (t.x & 1) * n
            h = a[r : r + n, c : c + n]
        else:
            h = self.src.heights(f"edge/{t.z}/{t.x}_{t.y}", b, n * 2 if t.z == 13 else n)
            if t.z == 13:
                h = h.reshape(n, 2, n, 2).mean(axis=(1, 3))
        h = np.nan_to_num(h.astype(np.float64), nan=0.0)
        px = ((b[2] - b[0]) / n * M_PER_DEG * math.cos(math.radians((b[1] + b[3]) / 2)), (b[3] - b[1]) / n * M_PER_DEG)
        # the picture: the composite of the block this lies in, or the photo of the band
        z = min(t.z, 13)
        up = t.z - z
        tx, ty = t.x >> up, t.y >> up
        bx, by, m = tx // BLOCK, ty // BLOCK, n >> up
        r, c = ((ty - by * BLOCK) << up) * m + (t.y & up) * m, ((tx - bx * BLOCK) << up) * m + (t.x & up) * m
        cut = lambda a: a[..., r : r + m, c : c + m].repeat(1 << up, -1).repeat(1 << up, -2)  # noqa: E731
        refl, wet = cut(self.src.picture(z, bx, by)), cut(self.src.water(z, bx, by))
        sea = sea_mask(wet, (refl > 0).any(axis=0), h)
        h = np.where((sea > 0.5) & (h < 1.5) & (h > -5), np.minimum(h, 0.0) - self.sink(b, n), h)
        _, files = read_pack(site.web / site.pyr["dir"] / str(t.z) / f"{t.x}_{t.y}.pack")
        planes, keep = {}, {}
        for name in ("dem", "bare"):
            if f"{name}.png" in files and own.get(name):
                planes[name] = join(inside, decode(files[f"{name}.png"], own[name]), h, px)
        if "chm.png" in files:
            keep["chm.png"] = files["chm.png"]
        rgb = self.colour.composite(refl, b)
        if t.z >= 13 and self.ring:
            for mosaic in (self.ring, self.band):
                if mosaic:
                    p, has = sample(mosaic, b, n)
                    rgb = np.where(has, self.colour.photo(p, b), rgb)
        img = paint(rgb, self.colour, sea).astype(np.float32)
        jpg = site.web / site.pyr["dir"] / str(t.z) / f"{t.x}_{t.y}.{site.pyr.get('texture', 'jpg')}"
        if jpg.exists():
            img = np.where(inside[..., None], np.asarray(Image.open(jpg).convert("RGB")), img)
        e = {k: v for k, v in own.items() if k not in ("naip_fill", "naip_blank", "pack", "dem", "bare")} | {"edge": True}
        self.write(e, keep, planes, np.round(img).astype(np.uint8))
        return e

    def write(self, e: dict, files: dict, planes: dict, img) -> None:
        from .export import _encode_height

        parts = dict(files)
        for name, z in planes.items():
            rgb, zmin, scale = _encode_height(z)
            parts[f"{name}.png"] = png(rgb)
            e[name] = {"zmin": zmin, "zscale": scale}
        d = self.out / str(e["z"])
        d.mkdir(parents=True, exist_ok=True)
        e["pack"] = write_pack(d / f"{e['x']}_{e['y']}.pack", parts, rev=VERSION)
        jpg = d / f"{e['x']}_{e['y']}.jpg"
        Image.fromarray(np.ascontiguousarray(img), "RGB").save(jpg, quality=95 if self.exe else 80, subsampling=0 if self.exe else 2)
        if self.exe:
            made = ktx2.encode(jpg, self.exe, force=True)
            if made[0] != "ok":
                raise BakeFault(f"outer: no texture could be made for {e['z']}/{e['x']}_{e['y']}")
            e["photo"] = made[2]
            jpg.unlink()
        else:
            e["photo"] = jpg.stat().st_size
        e["naip"] = True

    # -- all of it
    def run(self, reach_m: float, sign: str, jobs: int) -> dict:
        self.out.mkdir(parents=True, exist_ok=True)
        done_file, sign_file = self.out / "done.jsonl", self.out / "sign"
        if not (sign_file.exists() and sign_file.read_text() == sign):
            done_file.unlink(missing_ok=True)
            write_atomic(sign_file, sign)
        done: dict[Tile, dict] = {}
        if done_file.exists():
            for line in done_file.read_text().splitlines():
                try:
                    e = json.loads(line)
                except ValueError:
                    continue  # the line it was stopped in
                if (self.out / str(e["z"]) / f"{e['x']}_{e['y']}.pack").exists():
                    done[Tile(e["z"], e["x"], e["y"])] = e
        site = self.site
        whole = {t for t, e in site.own.items() if not e.get("empty")}
        edges = sorted((t for t in whole if not site.inside(tile_bounds(t.z, t.x, t.y), 64).all()), key=lambda t: (t.z, t.x, t.y))
        want = [t for t in plan(site.bbox, reach_m) if t not in whole]
        todo = [("block", k, [t for t in v if t not in done]) for k, v in sorted(blocks(want).items())] + [("edge", t, [t]) for t in edges if t not in done]
        todo = [q for q in todo if q[2]]
        print(f"  outer   {len(want)} tiles past the map and {len(edges)} on its edge; {len(done)} there already", flush=True)
        lock = threading.Lock()
        with progress.Progress("outer", sum(len(q[2]) for q in todo)) as p, ThreadPoolExecutor(jobs) as ex, open(done_file, "a") as log:
            def one(q):
                es = self.block(q[1], q[2]) if q[0] == "block" else [self.edge(q[1])]
                with lock:
                    for e in es:
                        done[Tile(e["z"], e["x"], e["y"])] = e
                        log.write(json.dumps(e) + "\n")
                    log.flush()
                    p.tick(len(es))
            for f in [ex.submit(one, q) for q in todo]:
                f.result()
        keep = set(want) | set(edges)
        entries = [done[t] for t in sorted(keep, key=lambda t: (t.z, t.x, t.y))]
        for f in self.out.glob("*/*.*"):  # what an earlier plan left
            x, _, y = f.stem.partition("_")
            if Tile(int(f.parent.name), int(x), int(y)) not in keep:
                f.unlink()
        self.src.used |= {"dem", "s2", "cover"}
        if any("copernicus" in u and v for u, v in self.src.there.items()):
            self.src.used.add("glo")
        tex = {"texture_ktx2": "ktx2"} if self.exe else {"texture": "jpg"}
        zmin = min(e["z"] for e in entries)
        index = {"scheme": "geo-quadtree", "zmin": zmin, "zmax": max(e["z"] for e in entries), "px": TEX_PX, "dir": "outer", "format": "pack-1", **tex,
                 "reach_m": reach_m, "water": list(SEA), "sources": sorted(self.src.used), "list": entries}
        write_atomic(self.out / "index.json", json.dumps(index, separators=(",", ":")))
        size = sum(e["pack"] + e["photo"] for e in entries)
        return {"file": "outer/index.json", "zmin": zmin, "zmax": index["zmax"], "reach_m": reach_m, "tiles": len(entries), "bytes": size,
                "sources": [{"id": k, **SOURCES[k]} for k in index["sources"]]}


def signature(site: Site) -> str:
    """What the tiles were made from: another map or other code makes them again."""
    own = sorted((e["z"], e["x"], e["y"], e.get("pack", 0)) for e in site.own.values())
    return hashlib.sha256(json.dumps([VERSION, RINGS, DEM_PX, TEX_PX, site.utm, own], default=str).encode()).hexdigest()[:16]


def reach_from_env() -> float:
    """$PIEDMONT_OUTER_KM: how far a bake's outer world goes, kilometres; 0 is none."""
    v = os.environ.get("PIEDMONT_OUTER_KM", "").strip()
    return float(v) * 1000 if v else REACH_M


def bake(site_dir: Path, web: Path, manifest: dict, cache: Path, reach_m: float = REACH_M, out: Path | None = None, jobs: int = WORKERS) -> dict | None:
    """Make `outer/` in `out` (default `web`) for the exported map in `web`; the manifest's `layers.outer`, or None."""
    if reach_m <= 0:
        return None
    t0 = time.perf_counter()
    site, target = Site(Path(site_dir), manifest, Path(web)), Path(out or web)
    target.mkdir(parents=True, exist_ok=True)
    live = Path(site_dir) / "web" / "outer"
    if not (target / "outer").exists() and live.is_dir() and live.parent != target:
        shutil.copytree(live, target / "outer")  # a staged export starts from what is there
    b = Bake(site, Sources(cache), target, Path(cache))
    b.work = Path(cache) / "outer" / "naip" / hashlib.sha256(repr((site.frame.epsg, site.utm)).encode()).hexdigest()[:12]
    b.work.mkdir(parents=True, exist_ok=True)
    b.calibrate()
    block = b.run(reach_m, signature(site), jobs)
    print(f"  outer   {block['tiles']} tiles z{block['zmin']}..z{block['zmax']} to {reach_m / 1000:g} km, {block['bytes'] / 2**20:.0f} MiB in {time.perf_counter() - t0:.0f} s", flush=True)
    return block


def record(web: Path, block: dict | None) -> None:
    """Put `layers.outer` into an exported manifest, or take it out, and touch nothing else in it."""
    f = Path(web) / "manifest.json"
    m = json.loads(f.read_text())
    if block is None:
        m["layers"].pop("outer", None)
    else:
        m["layers"]["outer"] = block
    write_atomic(f, json.dumps(m, separators=(",", ":")))


def install(baked: Path, web: Path) -> Path:
    """Put a copy baked elsewhere (`--out`) into a live `web/`, keeping what was there; where that is."""
    block = json.loads((baked / "outer.json").read_text())
    index = json.loads((baked / "outer" / "index.json").read_text())
    ext = index.get("texture_ktx2") or index["texture"]
    for e in index["list"]:
        for x in ("pack", ext):
            if not (baked / "outer" / str(e["z"]) / f"{e['x']}_{e['y']}.{x}").exists():
                raise BakeFault(f"outer: {baked} lacks {e['z']}/{e['x']}_{e['y']}.{x}; nothing was installed")
    keep = web.parent / f"outer.before.{time.strftime('%Y%m%dT%H%M%S')}"
    keep.mkdir()
    shutil.copy2(web / "manifest.json", keep / "manifest.json")
    fresh = web / ".outer.new"
    shutil.rmtree(fresh, ignore_errors=True)
    shutil.copytree(baked / "outer", fresh)
    if (web / "outer").exists():
        os.replace(web / "outer", keep / "outer")
    os.replace(fresh, web / "outer")
    record(web, block)
    return keep
