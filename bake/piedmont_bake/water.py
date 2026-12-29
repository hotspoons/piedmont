"""Streams, rivers, ponds and falls: OSM says where the water is, the lidar says how high.

OSM `waterway=*` lines in the road band are drawn from imagery and sit close to the channel:
measured 2026-09-21 on Little Catoctin Creek (South Mountain), the Monocacy tributary
(Frederick I-270) and Butterfly Branch (Braddock), the OSM line is within 3 m of the 1 m DTM's
low point 86-100 % of the time, median offset 0-1 m, and the DTM under the line is within 0.2 m of
that low point. So the line is moved into the lowest course near it, and then to the middle of the water the
laser found there (streambed.py, which also reads how wide it is, its banks and how rocky it runs).
A COURSE and not each vertex by itself (`_course`): over a river the laser saw flat water, the lowest cell of a
transect is noise, and vertices snapped one by one zigzagged from bank to bank (the Patuxent, 2026-12-28). Outside the lidar road band the
bare-earth DEM (300 m half-width) stands in; beyond that the vertex is dropped.

Width: where OSM has the banks as a polygon (`water=river`, `waterway=riverbank`), the water reaches
from bank to bank and each point carries its own width as a fourth number (`_banks`), up to `WIDE_M`;
a wider river stays an area. Else what the laser shows, again a fourth number of each point; where it shows no
banks, OSM's `width` (the Monocacy carries 20) or the usual one of the class (`WIDTHS`). A segment
tagged `tunnel=culvert` is kept for continuity but flagged so the viewer does not draw water
through the fill under the road.

FALLS. Water in the piedmont steps down over ledges; Bonnie Branch is the test. Along the snapped
line the height never rises in the flow direction (OSM draws waterways
downstream; a rise is DTM noise, a bridge deck or a road's fill, `under`), and any `FALL_WINDOW` (20 m) that drops more
than `FALL_DROP` (2 m) is a fall or rapid. Little Catoctin Creek's steepest 20 m drops 2.1 m.

Polygons (`natural=water`, `water=*`, `natural=wetland`) are flat at the median DTM inside them, one
round an island is cut into pieces without holes, and a river that falls is cut into reaches.

Output `water.json` (manifest key `water`): lines and areas with coordinates RELATIVE TO THE SITE
ORIGIN, z absolute (NAVD88).
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import rasterio
import shapely
from shapely.geometry import LineString, box, shape
from shapely.ops import transform as shp_transform

from . import streambed, write_atomic
from .geo import Frame
from .streambed import median as _median
from .streambed import soft as _soft

STEP_M = 5.0
SNAP_M = 6.0
FALL_WINDOW = 20.0
FALL_DROP = 2.0
WIDTHS = {"river": 12.0, "canal": 6.0, "stream": 2.5, "ditch": 1.2, "drain": 1.0, "tidal_channel": 6.0}
KINDS = tuple(WIDTHS)
#: water that runs, by its `water=` tag: its polygon is the banks of a line
RUNNING = ("river", "stream", "canal", "ditch", "tidal_channel")
#: m across: a wider river is a body of water with its own shores and not a ribbon along a line
WIDE_M = 90.0
#: a mapped river is left out where its ribbons lie over this much of it
COVERED = 0.8
#: m: how far off the line its polygon may still be, and the side of a reach of a wide river that falls
OFF_BANK_M = 12.0
REACH_M = 400.0


def _num(v) -> float | None:
    try:
        return float(str(v).split(";")[0].replace("m", "").strip())
    except (TypeError, ValueError):
        return None


def _course(Z: np.ndarray, offs: np.ndarray, stray: float = 0.004, bend: float = 0.12) -> np.ndarray:
    """The offset at each station of the lowest smooth way down the transects `Z` (stations x offsets).

    Dynamic programming: metres of height, plus a little for leaving the mapped line and more for
    swerving. In a real channel the height decides; on flat water nothing does and the line stays put.
    """
    cost = np.where(np.isfinite(Z), Z, np.nan)
    low = np.nanmin(np.where(np.isfinite(cost), cost, np.inf), axis=1)
    cost = np.where(np.isfinite(cost), cost - np.where(np.isfinite(low), low, 0.0)[:, None], 5.0)
    cost = np.minimum(cost, 5.0) + stray * offs[None, :] ** 2
    step = bend * (offs[:, None] - offs[None, :]) ** 2  # to x from
    total, back = cost[0].copy(), np.zeros(cost.shape, dtype=int)
    for i in range(1, len(cost)):
        way = total[None, :] + step
        back[i] = np.argmin(way, axis=1)
        total = way[np.arange(len(offs)), back[i]] + cost[i]
    j = np.zeros(len(cost), dtype=int)
    j[-1] = int(np.argmin(total))
    for i in range(len(cost) - 1, 0, -1):
        j[i - 1] = back[i, j[i]]
    return _soft(offs[j].astype(float), 1.5)


def _banks(P: np.ndarray, nrm: np.ndarray, tree, polys: list, width: float) -> tuple[np.ndarray, np.ndarray, set[int]] | None:
    """How far each station is to be moved to stand midway between the banks, and how far apart they are.

    None where no polygon holds the line. A side arm or the mouth of a creek opens a bank for a few
    stations; the median takes those out, or the river would bulge at each.
    """
    if tree is None:
        return None
    n = len(P)
    left, right, used = np.full(n, np.nan), np.full(n, np.nan), set()
    for i in range(n):
        a, b = P[i] - nrm[i] * WIDE_M, P[i] + nrm[i] * WIDE_M
        cut = LineString([a, b])
        best = None
        for k in tree.query(cut, predicate="intersects"):
            for g in getattr(cut.intersection(polys[k]), "geoms", None) or [cut.intersection(polys[k])]:
                if g.geom_type != "LineString" or g.is_empty:
                    continue
                t = np.array(g.coords) @ nrm[i] - P[i] @ nrm[i]
                lo, hi = float(t.min()), float(t.max())
                away = max(0.0, lo, -hi)
                if away <= OFF_BANK_M and hi - lo > 1.0 and (best is None or away < best[0]):
                    best = (away, lo, hi, int(k))
        if best and best[2] - best[1] <= WIDE_M:
            left[i], right[i] = best[1], best[2]
            used.add(best[3])
    have = np.isfinite(left)
    if have.sum() < 2:
        return None
    # past the end of the polygon it goes over to the usual width of its class
    left, right = np.where(have, left, -width / 2), np.where(have, right, width / 2)
    left, right = _soft(_median(left, 3), 1.5), _soft(_median(right, 3), 1.5)
    return (left + right) / 2, np.maximum(right - left, 1.0), used


def _covered(body, ribbons: list[tuple[np.ndarray, np.ndarray]]) -> float:
    """What part of a mapped river its ribbons (points, widths) lie over. A river wider than `WIDE_M` holds the line for a few
    stations only, and the ribbon there is no wider than a brook: then the polygon is the river."""
    strips = []
    for P, wide in ribbons:
        for k in range(len(P) - 1):
            if not np.array_equal(P[k], P[k + 1]):
                strips.append(LineString([P[k], P[k + 1]]).buffer(max(wide[k], wide[k + 1]) / 2 + 1.0, quad_segs=2))
    return body.intersection(shapely.union_all(strips)).area / body.area if strips else 0.0


def _whole(g) -> list:
    """A polygon as pieces without holes: cut through each island. A ring is all a water area can say."""
    if g.is_empty:
        return []
    if g.geom_type != "Polygon":
        return [q for p in getattr(g, "geoms", []) for q in _whole(p)]
    holes = [h for h in g.interiors if shapely.Polygon(h).area > 60]
    if not holes:
        return [shapely.Polygon(g.exterior)]
    x = shapely.Polygon(max(holes, key=lambda h: shapely.Polygon(h).area)).representative_point().x
    x0, y0, x1, y1 = g.bounds
    return _whole(g.intersection(box(x0 - 1, y0 - 1, x, y1 + 1))) + _whole(g.intersection(box(x, y0 - 1, x1 + 1, y1 + 1)))


class _Heights:
    """Ground height at arbitrary points: the lidar DTM first, the bare-earth DEM where it has no
    data, NaN beyond both.

    Two modes, because a road band and a region are different problems. A single-road site's DTM is
    a few hundred MB at most, so it is read once into an array and indexed. A NETWORK site's
    `lidar/dtm.vrt` covers 18 km square — 324 M cells, 1.3 GB — and must never be resident: over
    `LAZY_CELLS` the dataset is kept open and each `at()` call reads only the window its own points
    need. That makes the CALLER's access pattern the thing that matters: ask for a compact clump of
    points (one along-track chunk), not for one lateral offset down a whole 16 km road.
    """

    LAZY_CELLS = 40_000_000

    def __init__(self, site_dir: Path):
        self.srcs: list[tuple] = []
        for name in ("lidar/dtm.vrt", "lidar/dtm.tif", "dem_1m.tif", "dem_graded.tif"):
            p = site_dir / name
            # the graded ground (grade.py) is the earth but for the roads: it stands in where nothing else is left
            if not p.exists() or (name == "dem_graded.tif" and self.srcs):
                continue
            src = rasterio.open(p)
            # a pruned bake keeps the index of a mosaic whose pieces were thrown away
            if not all(Path(f).exists() for f in src.files):
                src.close()
                continue
            if src.width * src.height > self.LAZY_CELLS:
                self.srcs.append(("lazy", src, src.transform))
            else:
                arr = src.read(1).astype(np.float32)
                src.close()
                self.srcs.append(("array", arr, None))
                self.srcs[-1] = ("array", arr, rasterio.open(p).transform)

    def _read(self, kind, obj, tr, xs: np.ndarray, ys: np.ndarray) -> np.ndarray:
        if kind == "array":
            r, c = rasterio.transform.rowcol(tr, xs, ys)
            r, c = np.asarray(r), np.asarray(c)
            ok = (r >= 0) & (r < obj.shape[0]) & (c >= 0) & (c < obj.shape[1])
            v = np.full(ok.shape, np.nan, np.float32)
            v[ok] = obj[r[ok], c[ok]]
            return v
        # lazy: one window covering exactly the points asked for
        src = obj
        r, c = rasterio.transform.rowcol(tr, xs, ys)
        r, c = np.asarray(r), np.asarray(c)
        ok = (r >= 0) & (r < src.height) & (c >= 0) & (c < src.width)
        v = np.full(ok.shape, np.nan, np.float32)
        if not ok.any():
            return v
        r0, r1 = int(r[ok].min()), int(r[ok].max())
        c0, c1 = int(c[ok].min()), int(c[ok].max())
        win = rasterio.windows.Window(c0, r0, c1 - c0 + 1, r1 - r0 + 1)
        a = src.read(1, window=win).astype(np.float32)
        v[ok] = a[r[ok] - r0, c[ok] - c0]
        return v

    def at(self, xs, ys) -> np.ndarray:
        xs = np.atleast_1d(np.asarray(xs, dtype=float))
        ys = np.atleast_1d(np.asarray(ys, dtype=float))
        out = np.full(len(xs), np.nan, np.float32)
        for kind, obj, tr in self.srcs:
            need = np.isnan(out)
            if not need.any():
                break
            v = self._read(kind, obj, tr, xs[need], ys[need])
            v = np.where((v < -9000) | ~np.isfinite(v), np.nan, v)
            out[need] = v
        return out

    def bounds(self) -> tuple[float, float, float, float]:
        """The box round all of it."""
        bs = [rasterio.transform.array_bounds(*(o.shape if k == "array" else (o.height, o.width)), t) for k, o, t in self.srcs]
        return min(b[0] for b in bs), min(b[1] for b in bs), max(b[2] for b in bs), max(b[3] for b in bs)

    def close(self):
        for kind, obj, _ in self.srcs:
            if kind == "lazy":
                obj.close()


def _inside(hz: _Heights, g) -> np.ndarray:
    """The ground on a coarse lattice inside a polygon."""
    minx, miny, maxx, maxy = g.bounds
    step = max(1.0, np.sqrt(g.area) / 20)
    # a thin river in a great box: no more than a quarter of a million points are asked about
    step = max(step, np.sqrt((maxx - minx) * (maxy - miny) / 250_000))
    gx, gy = np.meshgrid(np.arange(minx, maxx, step), np.arange(miny, maxy, step))
    inside = shapely.contains_xy(g, gx.ravel(), gy.ravel())
    zs = hz.at(gx.ravel()[inside], gy.ravel()[inside]) if inside.any() else np.array([])
    return zs[np.isfinite(zs)]


def _rock_at(cache: Path | None, frame: Frame, x: float, y: float) -> tuple[str | None, float]:
    """The rock kit's type under a point and how much the ground there lets a stream be rocky (1 on rock, a
    quarter on the sand of the coastal plain, between them where nobody knows)."""
    if cache is None:
        return None, 0.8
    from . import geology
    from .cuts import rock_type

    lon, lat = frame.to_wgs(x, y)
    try:
        # to a hundredth of a degree: a kilometre is finer than the maps are, and neighbours share an answer
        units = geology._get({"lat": f"{lat:.2f}", "lng": f"{lon:.2f}"}, cache)["success"]["data"]
    except Exception:
        return None, 0.8
    # the map that is drawn finest says it; what a stream has cut through is under the loose cover that is named first
    said = [t for t in (rock_type(u.get("lith"), u.get("descrip")) for u in units) if t != "unknown"]
    hard = [t for t in said if t != "sand"]
    if not said:
        return None, 0.8
    if len(hard) * 2 >= len(said):
        return max(set(hard), key=hard.count), 1.0
    return "sand", 0.25


def measure(site_dir: Path, cache: Path | None = None, out_dir: Path | None = None) -> dict | None:
    """`cache`: where the geology is asked for and kept; without one every bed is of unknown rock.
    `out_dir`: where `water.json` goes, the site's own directory if not said."""
    osm_p = site_dir / "osm.geojson"
    if not osm_p.exists():
        return None
    site = json.loads((site_dir / "site.json").read_text())
    frame = Frame.at(site["lon"], site["lat"])
    ox, oy = site["frame"]["origin"]
    hz = _Heights(site_dir)
    if not hz.srcs:
        return None
    feats = json.loads(osm_p.read_text())["features"]
    offs = np.arange(-SNAP_M, SNAP_M + 0.5, 1.0)

    # a river's polygon goes on for a hundred kilometres past the map
    extent = hz.bounds()
    region = box(*extent)
    bodies = []  # (properties, kind, polygon in the site's metres)
    for f in feats:
        p = f["properties"]
        if f["geometry"]["type"] != "Polygon":
            continue
        if p.get("natural") == "water" or p.get("water"):
            kind = p.get("water") or "water"
        elif p.get("waterway") == "riverbank":
            kind = "river"
        elif p.get("natural") == "wetland":
            kind = "wetland"
        elif p.get("landuse") in ("reservoir", "basin"):
            kind = p.get("landuse")
        else:
            continue
        try:
            g = shp_transform(lambda lx, ly, lz=None: frame.from_wgs(lx, ly), shape(f["geometry"]))
            if not g.is_valid:
                g = g.buffer(0)
            if not region.contains(g):
                g = g.intersection(region)
        except Exception:
            continue
        if not g.is_empty and g.area >= 20:
            bodies.append((p, kind, g))
    running = [i for i, (_, kind, _) in enumerate(bodies) if kind in RUNNING]
    polys = [bodies[i][2] for i in running]
    for g in polys:
        shapely.prepare(g)
    tree = shapely.STRtree(polys) if polys else None
    banked: dict[int, list[int]] = {}  # body -> the lines that have their banks from it

    lines, rows = [], []
    for f in feats:
        p = f["properties"]
        kind = p.get("waterway")
        if kind not in KINDS or f["geometry"]["type"] != "LineString":
            continue
        c = np.array(f["geometry"]["coordinates"])
        if len(c) < 2:
            continue
        x, y = frame.from_wgs(c[:, 0], c[:, 1])
        ln = LineString(np.column_stack([x, y]))
        if ln.length < 5:
            continue
        n_st = max(2, int(round(ln.length / STEP_M)) + 1)
        ss = np.linspace(0.0, ln.length, n_st)
        P = np.array([ln.interpolate(v).coords[0] for v in ss])
        nrm = streambed.normals(P)
        Z = streambed.transects(hz, P, nrm, offs)
        have = np.isfinite(Z).any(axis=1)
        if have.sum() < 2:
            continue
        layer = str(p.get("layer", "0"))
        culvert = bool(p.get("tunnel") == "culvert" or (layer.lstrip("-").isdigit() and int(layer) < 0))
        tagged = _num(p.get("width"))
        width = tagged or WIDTHS[kind]
        # beyond the survey there is nothing to lay it in
        P, nrm, Z = P[have], nrm[have], Z[have]
        was = P.copy()
        # unless the banks are mapped, then the line is the middle of the water between them
        banks = None if culvert else _banks(P, nrm, tree, polys, width)
        wide = None
        if banks:
            shift, wide, used = banks
            for k in used:
                banked.setdefault(running[k], []).append(len(rows))
            P = P + nrm * shift[:, None]
            if len(P) > 4:
                ends = P[[0, -1]].copy()
                P = np.column_stack([_soft(P[:, 0], 1.0), _soft(P[:, 1], 1.0)])
                P[[0, -1]] = ends
        rock, sand, got = None, 0.8, None
        if not culvert:
            mid = P[len(P) // 2]
            rock, sand = _rock_at(cache, frame, float(mid[0]), float(mid[1]))
            got = streambed.measure_channel(P, hz, kind, width, _course, wide, 0.25 if rock == "sand" else sand)
        if got:
            P, z, wide = got["P"], got["z"], got["wide"]
        else:
            low = np.nanmin(Z, axis=1)
            z = np.minimum.accumulate(low)
        rows.append({"p": p, "kind": kind, "width": width, "culvert": culvert, "P": P, "z": z, "was": was,
                     "wide": wide if wide is not None else np.full(len(P), 0.0 if culvert else width), "sized": wide is not None,
                     "bed": streambed.fields(got, sand, rock) if got else {}, "open": [k for a, b in (got["under"] if got else []) for k in range(a, b + 1)]})

    # each was moved into its own channel: where two met, they meet again
    streambed.join(rows, [(q["was"][0], q["was"][-1]) for q in rows])

    for q in rows:
        p, P, zmin, culvert = q["p"], q["P"], q["z"], q["culvert"]
        sk = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
        # falls and rapids: maximal runs of 20 m windows that each drop more than FALL_DROP. A step
        # (grade > 0.25) is a fall, a long steep reach is rapids. Not under a culvert: the DTM there
        # is the road fill and the "drop" is the outlet.
        falls = []
        n_win = max(1, int(round(FALL_WINDOW / STEP_M)))
        if not culvert and len(zmin) > n_win:
            piped = set(q["open"])
            steep = np.array([zmin[i] - zmin[i + n_win] > FALL_DROP and not piped.intersection(range(i, i + n_win + 1)) for i in range(len(zmin) - n_win)])
            i = 0
            while i < len(steep):
                if not steep[i]:
                    i += 1
                    continue
                j0 = i
                while i < len(steep) and steep[i]:
                    i += 1
                j1 = min(len(zmin) - 1, i - 1 + n_win)
                drop = float(zmin[j0] - zmin[j1])
                length = float(sk[j1] - sk[j0])
                grade = drop / max(length, 1e-6)
                falls.append({"i0": int(j0), "i1": int(j1), "drop_m": round(drop, 2), "length_m": round(length, 1), "grade": round(grade, 3), "kind": "falls" if grade > 0.25 else "rapids"})
        lines.append({
            "id": f"water-{p.get('osm_id')}",
            "kind": q["kind"],
            "name": p.get("name"),
            "width_m": round(float(np.median(q["wide"])) if q["sized"] else q["width"], 1),
            "culvert": culvert,
            "intermittent": p.get("intermittent") == "yes",
            "length_m": round(float(sk[-1]), 1),
            "fall_m": round(float(zmin[0] - zmin[-1]), 2),
            "snap_offset_m": round(float(np.median(np.linalg.norm(P - q["was"], axis=1))), 1),
            "pts": [[round(float(x - ox), 1), round(float(y - oy), 1), round(float(h), 2), *([round(float(w), 1)] if q["sized"] else [])] for (x, y), h, w in zip(P, zmin, q["wide"])],
            "falls": falls,
            **q["bed"],
        })

    areas = []
    for n, (p, kind, body) in enumerate(bodies):
        # the ribbons are this river already
        if n in banked and _covered(body, [(rows[k]["P"], rows[k]["wide"]) for k in banked[n]]) >= COVERED:
            continue
        whole = _whole(body)
        if kind in RUNNING:
            # flat it would stand over one end of a long reach and under the other
            z = _inside(hz, body)
            if z.size > 20 and np.percentile(z, 95) - np.percentile(z, 5) > 1.0:
                x0, y0, x1, y1 = body.bounds
                whole = [q for g in whole for ix in np.arange(x0, x1, REACH_M) for iy in np.arange(y0, y1, REACH_M) for q in _whole(g.intersection(box(ix, iy, ix + REACH_M, iy + REACH_M)))]
        for i, g in enumerate(q for q in whole if q.area >= 20):
            # the water level: the median ground inside (sampled on a coarse lattice) — a pond's DTM is
            # the surface the laser saw, which is the water
            zs = _inside(hz, g)
            if zs.size == 0:
                continue
            ring = np.array(g.exterior.coords[:-1])
            areas.append({"id": f"water-{p.get('osm_id')}" + (f"#{i}" if i else ""), "kind": kind, "name": p.get("name") or p.get("waterway:name"), "area_m2": round(float(g.area), 1), "z": round(float(np.median(zs)), 2), "ring": [[round(float(x - ox), 1), round(float(y - oy), 1)] for x, y in ring]})

    n_falls = sum(sum(f["kind"] == "falls" for f in ln["falls"]) for ln in lines)
    n_rapids = sum(sum(f["kind"] == "rapids" for f in ln["falls"]) for ln in lines)
    out = {"thresholds": {"step_m": STEP_M, "snap_m": SNAP_M, "fall_window_m": FALL_WINDOW, "fall_drop_m": FALL_DROP, "widths": WIDTHS}, "lines": lines, "areas": areas, "summary": {"lines": len(lines), "length_m": round(sum(ln["length_m"] for ln in lines), 1), "falls": n_falls, "rapids": n_rapids, "areas": len(areas), "kinds": sorted({ln["kind"] for ln in lines})}}
    hz.close()
    write_atomic((out_dir or site_dir) / "water.json", json.dumps(out))
    return out


def name_wetlands(water: dict, feats: list[dict]) -> int:
    """A marsh with grass is not a swamp with trees: `wetland` of OSM beside the kind, on what the map says it of. How many."""
    of = {str(f["properties"].get("osm_id")): f["properties"]["wetland"] for f in feats if f["properties"].get("natural") == "wetland" and f["properties"].get("wetland")}
    n = 0
    for a in water.get("areas") or []:
        if a.get("kind") == "wetland" and (k := of.get(str(a.get("id", "")).removeprefix("water-").split("#")[0])):
            a["wetland"] = k
            n += 1
    return n


def held(web: Path) -> dict:
    """The water an exported world has now, from its manifest or its vector tiles."""
    m = json.loads((web / "manifest.json").read_text())
    vt = m.get("vt") or {}
    if not vt.get("cells"):
        return m.get("water") or {"lines": [], "areas": []}
    got: dict = {"lines": {}, "areas": {}}
    for c in vt["cells"]:
        w = json.loads((web / vt["dir"] / f"{c['x']}_{c['y']}.json").read_text()).get("water") or {}
        for leaf, seen in got.items():
            for q in w.get(leaf) or []:
                # a relation's pieces, and a way cut at the map's edge, share an id
                seen[(q["id"], str((q.get("pts") or q.get("ring") or [0])[0]))] = q
    return {leaf: list(seen.values()) for leaf, seen in got.items()}


def put(web: Path, water: dict) -> None:
    """Put the water (in the map's frame, `export._enu_water`) into an exported world.

    Only the water of the manifest, or of each vector tile that has or gets some, is touched, one file at a
    time and each whole: whatever else was written there since the water was measured stays. The coarse levels
    and what the manifest says of the tiles go with it.
    """
    from . import export, vtiles

    man = web / "manifest.json"
    m = json.loads(man.read_text())
    vt = m.get("vt") or {}
    if not vt.get("cells"):
        m["water"] = water
        write_atomic(man, json.dumps(m, separators=(",", ":")))
        return
    size = float(vt.get("size_m", 1000.0))
    want: dict[tuple[int, int], dict] = {}
    for ln in water["lines"]:
        for c in export._way_tiles(ln, "pts", size):
            want.setdefault(c, {}).setdefault("lines", []).append(ln)
    for ar in water["areas"]:
        if ar.get("ring"):
            x, y = ar["ring"][0][:2]
            want.setdefault((int(np.floor(x / size)), int(np.floor(y / size))), {}).setdefault("areas", []).append(ar)
    known, said = {(c["x"], c["y"]) for c in vt["cells"]}, False
    for c in sorted(known | set(want)):
        f = web / vt["dir"] / f"{c[0]}_{c[1]}.json"
        cell = json.loads(f.read_text()) if f.exists() else {}
        old = cell.get("water")
        new = want.get(c)
        if old == new:
            continue
        # `counts` goes by the leaf's name alone, and the power lines are `lines` too: so by the difference
        for leaf in ("lines", "areas"):
            more = len((new or {}).get(leaf) or []) - len((old or {}).get(leaf) or [])
            if more and "counts" in vt:
                vt["counts"][leaf] = vt["counts"].get(leaf, 0) + more
                said = True
        if new:
            cell["water"] = new
        else:
            cell.pop("water", None)
        write_atomic(f, json.dumps(cell, separators=(",", ":")))
    if set(want) - known:
        vt["cells"] = [{"x": x, "y": y} for x, y in sorted(known | set(want))]
        said = True
    if vtiles.put_water(web, vt, water) or said:
        write_atomic(man, json.dumps(m, separators=(",", ":")))


def main() -> None:
    import sys

    from .__main__ import CACHE, DATA

    slugs = sys.argv[1:] or [d.name for d in sorted((DATA / "sites").glob("*")) if d.is_dir()]
    for slug in slugs:
        r = measure(DATA / "sites" / slug, CACHE)
        if r is None:
            print(f"{slug:24s} no osm/heights")
            continue
        sm = r["summary"]
        print(f"{slug:24s} {sm['lines']:3d} lines {sm['length_m']:7.0f} m, {sm['falls']} falls, {sm['rapids']} rapids, {sm['areas']} areas, kinds {sm['kinds']}")
        for ln in r["lines"]:
            if ln["length_m"] >= 100 or ln["falls"]:
                print(f"    {ln['kind']:7s} {str(ln['name']):28s} {ln['length_m']:6.0f} m w {ln['width_m']:4.1f} fall {ln['fall_m']:+6.1f} snap {ln['snap_offset_m']} m {'CULVERT' if ln['culvert'] else ''} falls {[(f['kind'], f['drop_m'], f['length_m']) for f in ln['falls']]}")


if __name__ == "__main__":
    main()
