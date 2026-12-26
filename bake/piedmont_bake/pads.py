"""A row of shops stands on level ground, because somebody graded its lot.

The 1 m DEM knows the hill, not the floor. At Davidsonville and Annapolis Road the ground falls 2.6 m
along an 82 m front, so one end had its doors in the lawn and the other stood on a wall (Rich,
2026-12-26: "they could have graded the lot a little more aggressively, and just had
a bit of a retaining wall on the south side").

So every long low building with shops in it gets a PAD: level under it and a walk's width round it, and
from there the ground runs back to the hill, gently in front and behind where the cars are, steeply past
the two ends. Where an end is cut into the hill the first metre and a half is a retaining wall. The pad
stops short of every public road, whose own profile was measured and stays.

`earth(site_dir)` is the DEM the exporter reads: `dem_graded.tif`, `dem_1m.tif` with the pads in it.
"""

from __future__ import annotations

import json
import math
import os
from pathlib import Path

import numpy as np

from .lots import HALF_M, HOUSES

#: what is a row of shops: as apps/game/src/world/stripmall.ts `isStrip`
AREA_M2 = (380.0, 6000.0)
LONG_M, DEEP_M, RATIO, FULL = 26.0, (9.0, 40.0), 1.6, 0.72
#: ground that falls less than this along the building needs nobody's bulldozer, and more is a hillside
FALL_M = (0.35, 9.0)
#: how far the level runs past the walls, and how the ground goes back to the hill: in front and behind, past the ends
LEVEL_M, FRONT_SLOPE, END_SLOPE = 5.0, 0.12, 0.5
WALL_M = 1.5
REACH_M = 45.0
#: a public road keeps its own ground this far past its edge, and so does a pad already laid; from there the
#: ground may be moved by `GIVE` of the distance
ROAD_CLEAR_M, GIVE = 3.0, 0.7
#: a lot was graded where there is a lot: a mapped car park or an aisle of one this near
LOT_M = 40.0
RULES = "6"


def rows_of_shops(feats: list, frame) -> list:
    """Footprints, in projected metres, of the long low buildings the map puts a shop, an office or a restaurant in."""
    from shapely.geometry import LineString, Point, Polygon
    from shapely.strtree import STRtree

    def trade(t: dict) -> bool:
        return bool(t.get("shop") or t.get("office") or t.get("craft") or t.get("amenity") in ("restaurant", "fast_food", "cafe", "bank", "pharmacy", "bar", "pub"))

    polys, tags, pts, lots = [], [], [], []
    for f in feats:
        t, g = f["properties"], f["geometry"]
        if g["type"] == "Point" and trade(t):
            pts.append(Point(*frame.from_wgs(*g["coordinates"][:2])))
        elif g["type"] == "LineString" and t.get("service") == "parking_aisle":
            lots.append(LineString([frame.from_wgs(*c[:2]) for c in g["coordinates"]]))
        elif g["type"] == "Polygon" and t.get("amenity") == "parking" and t.get("parking") in (None, "surface"):
            lots.append(Polygon([frame.from_wgs(*c[:2]) for c in g["coordinates"][0]]))
        elif g["type"] == "Polygon" and t.get("building") and t["building"] not in HOUSES:
            p = Polygon([frame.from_wgs(*c[:2]) for c in g["coordinates"][0]])
            if p.is_valid and p.area > 20:
                polys.append(p)
                tags.append(t)
    if not polys or not lots:
        return []
    shops, near, cars = STRtree(pts) if pts else None, STRtree(polys), STRtree(lots)
    out = []
    for i, (p, t) in enumerate(zip(polys, tags)):
        if not AREA_M2[0] < p.area < AREA_M2[1] or _num(t.get("building:levels"), 1) > 2:
            continue
        w, d = _sides(p)[2:]
        if w < LONG_M or not DEEP_M[0] <= d <= DEEP_M[1] or w / d < RATIO or p.area < FULL * w * d:
            continue
        if not (t["building"] in ("retail", "commercial") or trade(t) or (shops is not None and len(shops.query(p, "contains")))):
            continue
        if not len(cars.query(p, "dwithin", LOT_M)):
            continue
        # a wall shared with a neighbour its own size is a street in a town, which climbs its hill; an annex is not
        if any(j != i and polys[j].distance(p) < 0.5 and polys[j].area > 0.5 * p.area for j in near.query(p.buffer(1.0))):
            continue
        out.append(p)
    return out


def _num(v, d: float) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return d


def _sides(p):
    """(centre, unit vector along the long side, long, short) of a footprint's tightest rectangle."""
    r = list(p.minimum_rotated_rectangle.exterior.coords)
    a, b = np.subtract(r[1], r[0]), np.subtract(r[2], r[1])
    if np.hypot(*a) < np.hypot(*b):
        a, b = b, a
    c = np.mean(r[:4], axis=0)
    return c, a / np.hypot(*a), float(np.hypot(*a)), float(np.hypot(*b))


def allowed(along: np.ndarray, across: np.ndarray, wall: bool = True) -> np.ndarray:
    """How far the ground may stand off the level, `along` metres past an end and `across` past a side of the pad."""
    a, c = np.maximum(0, along), np.maximum(0, across)
    # behind the wall the hill is back within a cell or two, then goes on as a bank
    up = np.minimum(WALL_M, a * 1.2) + END_SLOPE * np.maximum(0, a - WALL_M / 1.2) if wall else END_SLOPE * a
    return up + FRONT_SLOPE * c


def level_pad(z: np.ndarray, x: np.ndarray, y: np.ndarray, poly, give: np.ndarray) -> tuple[np.ndarray, dict] | None:
    """The ground round one row with its pad in it, and where its walls stand; None where there is nothing to do.

    `z`, `x`, `y` are a block of cells; `give` is how many metres each may be moved: none on a road.
    """
    c, u, L, D = _sides(poly)
    s, v = (x - c[0]) * u[0] + (y - c[1]) * u[1], -(x - c[0]) * u[1] + (y - c[1]) * u[0]
    ds, dv = np.abs(s) - L / 2, np.abs(v) - D / 2
    rim = (np.maximum(ds, dv) > 1.0) & (np.maximum(ds, dv) < 7.0) & np.isfinite(z)
    if rim.sum() < 60:
        return None
    lo, hi = np.percentile(z[rim], [5, 95])
    if not FALL_M[0] <= hi - lo <= FALL_M[1]:
        return None
    level = float(np.median(z[rim]))
    along, across = ds - LEVEL_M, dv - LEVEL_M
    room = allowed(along, across)
    # a fill has no wall: it goes down as a bank
    down = allowed(along, across, wall=False)
    g = np.clip(z, level - down, level + room)
    fade = np.clip((REACH_M - np.maximum(along, across)) / 12.0, 0, 1)
    out = np.where(np.isfinite(z), z + np.clip((g - z) * fade, -give, give), z)
    walls = []
    for e in (-1, 1):
        t = np.arange(-D / 2 - LEVEL_M, D / 2 + LEVEL_M + 0.1, 2.0)
        top = []
        for q in t:
            wx, wy = c + u * e * (L / 2 + LEVEL_M + 1.4) + np.array([-u[1], u[0]]) * q
            i = np.argmin((x - wx) ** 2 + (y - wy) ** 2)
            top.append(float(out.flat[i]) - level)
        run = [(q, h) for q, h in zip(t, top) if h > 0.45]
        if len(run) >= 3:
            at = [c + u * e * (L / 2 + LEVEL_M) + np.array([-u[1], u[0]]) * q for q, _ in run]
            walls.append({"at": [[float(a[0]), float(a[1])] for a in at], "up": [round(min(WALL_M, h) + 0.12, 2) for _, h in run], "to": [float(-u[0] * e), float(-u[1] * e)]})
    return out, {"level": level, "fall": float(hi - lo), "walls": walls}


def earth(site_dir: Path) -> Path:
    """The site's ground with its pads in it: `dem_graded.tif` (and `pads.json` beside it), made when out of date."""
    src, out, osm = site_dir / "dem_1m.tif", site_dir / "dem_graded.tif", site_dir / "osm.geojson"
    if not (src.exists() and osm.exists() and (site_dir / "spine_utm.json").exists()):
        return src
    import rasterio

    site = json.loads((site_dir / "site.json").read_text())
    if "frame" not in site:
        return src
    olds = [src, osm, site_dir / "spine_utm.json"]
    if out.exists() and out.stat().st_mtime >= max(p.stat().st_mtime for p in olds):
        with rasterio.open(out) as was:
            if was.tags().get("RULES") == RULES:
                return out
    from rasterio.windows import Window
    from shapely import distance, points
    from shapely.geometry import LineString, box
    from shapely.strtree import STRtree

    from .geo import Frame

    frame = Frame(site["frame"]["epsg"], tuple(site["frame"]["origin"]))
    rows = rows_of_shops(json.loads(osm.read_text())["features"], frame)
    sp = json.loads((site_dir / "spine_utm.json").read_text())
    ways = [(LineString([c[:2] for c in sp["coords"]]), 9.0)]
    ways += [(LineString([c[:2] for c in b["geometry"]["coordinates"]]), HALF_M.get(b.get("highway"), 5.0)) for b in sp.get("siblings") or [] if len(b["geometry"]["coordinates"]) > 1]
    tree = STRtree([w for w, _ in ways])
    tmp = site_dir / f"dem_graded.{os.getpid()}.part.tif"
    pads, laid = [], []
    with rasterio.open(src) as ds:
        prof = {"driver": "GTiff", "dtype": ds.dtypes[0], "count": 1, "width": ds.width, "height": ds.height, "crs": ds.crs, "transform": ds.transform, "nodata": ds.nodata,
                "tiled": True, "blockxsize": 512, "blockysize": 512, "compress": "deflate", "BIGTIFF": "IF_SAFER"}
        with rasterio.open(tmp, "w+", **prof) as dst:
            dst.update_tags(RULES=RULES)
            for r in range(0, ds.height, 2048):
                for q in range(0, ds.width, 2048):
                    w = Window(q, r, min(2048, ds.width - q), min(2048, ds.height - r))
                    dst.write(ds.read(1, window=w), 1, window=w)
            T = ds.transform
            for p in rows:
                b = p.buffer(LEVEL_M + REACH_M + 12).bounds
                c0, c1 = max(0, int((b[0] - T.c) / T.a)), min(ds.width, int((b[2] - T.c) / T.a) + 1)
                r0, r1 = max(0, int((b[3] - T.f) / T.e)), min(ds.height, int((b[1] - T.f) / T.e) + 1)
                if c1 - c0 < 30 or r1 - r0 < 30:
                    continue
                w = Window(c0, r0, c1 - c0, r1 - r0)
                raw = dst.read(1, window=w)
                z = np.where((raw == ds.nodata) | (raw < -9000), np.nan, raw).astype(float)
                x, y = np.meshgrid(T.c + (np.arange(c0, c1) + 0.5) * T.a, T.f + (np.arange(r0, r1) + 0.5) * T.e)
                give = np.full(z.shape, 99.0)
                at = points(x, y)
                for k in tree.query(box(*b)):
                    line, half = ways[k]
                    give = np.minimum(give, GIVE * np.maximum(0, distance(at, line) - half - ROAD_CLEAR_M))
                for q in laid:
                    if q.distance(p) < 2 * REACH_M:
                        give = np.minimum(give, GIVE * np.maximum(0, distance(at, q) - LEVEL_M))
                made = level_pad(z, x, y, p, give)
                if not made:
                    continue
                dst.write(np.where(np.isfinite(z), made[0], raw).astype(raw.dtype), 1, window=w)
                pads.append(made[1])
                laid.append(p)
            dst.build_overviews([2, 4, 8, 16], rasterio.enums.Resampling.average)
    tmp.replace(out)
    (site_dir / "pads.json").write_text(json.dumps(pads))
    print(f"  pads    {len(pads)} of {len(rows)} rows of shops stand on graded ground, {sum(len(p['walls']) for p in pads)} retaining walls", flush=True)
    return out


def walls(site_dir: Path, frame, up_at) -> list[dict]:
    """The retaining walls for the manifest, in the viewer's metres: `pts` [x, y, ground at the foot, top], `n` the way it faces."""
    p = site_dir / "pads.json"
    if earth(site_dir).name != "dem_graded.tif" or not p.exists():
        return []
    out = []
    for pad in json.loads(p.read_text()):
        for w in pad["walls"]:
            at = np.array(w["at"])
            e, n = frame.to_enu(at[:, 0], at[:, 1])
            z = up_at(np.asarray(e), -np.asarray(n))
            if not np.isfinite(z).all():
                continue
            foot = float(np.min(z))
            out.append({"pts": [[round(float(a), 2), round(float(b), 2), round(foot, 2), round(foot + h, 2)] for a, b, h in zip(np.asarray(e), np.asarray(n), w["up"])], "n": [round(v, 3) for v in w["to"]]})
    return out
