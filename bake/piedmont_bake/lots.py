"""Car parks nobody has mapped, read off the air photo.

OSM has 98 `amenity=parking` areas in crofton-world, for a place with several hundred: behind every
other church, school and row of shops the viewer grew a lawn over the asphalt. The photo the bake
already holds shows them, so this asks it: which ground is grey, not green, flat, open to the sky,
and not a roof, a carriageway or a yard?

CONSERVATIVE ON PURPOSE. Grey ground is also a railway, a roof OSM never drew, a basketball court and
a dirt field in winter. So a patch only counts where something says cars go there: a service way that
is not a house's driveway runs into it, or it lies against a building that is not a house. And it has
to be wide: a lot is at least `WIDE_M` across, which takes out every drive and path on its own.
"""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np

CELL = 1.0
#: a patch narrower than this is a drive, a path or a photo's misfit along a road
WIDE_M = 8.0
MIN_M2 = 350.0
#: how far from a mapped building that is not a house, or from a service way, a lot may begin
NEAR_M = 25.0
#: and how far with a service way running into it: a farm's yard and a cabin's turning place have the way
#: and no such building
WAY_NEAR_M = 60.0
#: a lot is a room and not a passage: this share of it lies in its parts over `ROOM_M` across
ROOM_M = 13.0
ROOM_SHARE = 0.45
MAX_SLOPE = 0.09
#: how far over its lanes a deck still reaches: shoulders, parapets, and the strip between two decks
DECK_EDGE_M = 14.0
#: a world is read in blocks this wide, each with so much of its surroundings: no rule here looks further, and no lot
#: but the very widest is longer. Both are whole numbers of 0.6 m photo pixels, counted from the photo's own corner, so a
#: block reads the very pixels the whole would. A site up to `WHOLE_M` is one block
BLOCK_M = 4200
MARGIN_M = 900
WHOLE_M = 6000
#: where this share of the ground is roof the town is paved: see `_lots_in`
DOWNTOWN = 0.15

HOUSES = {"house", "detached", "terrace", "semidetached_house", "residential", "shed", "garage", "garages", "outbuilding", "bungalow", "cabin", "farm", "farm_auxiliary", "barn", "carport", "static_caravan", "hut", "roof"}
#: grey, flat and open, and not for cars
NOT_LEISURE = {"pitch", "playground", "swimming_pool", "track", "garden", "miniature_golf", "dog_park", "marina", "stadium", "ice_rink", "bleachers"}
NOT_LANDUSE = {"farmland", "meadow", "forest", "quarry", "cemetery", "railway", "construction", "landfill", "orchard", "basin", "reservoir", "plant_nursery", "farmyard"}
VENUE_LANDUSE = {"retail", "commercial", "industrial", "religious", "education", "institutional"}
VENUE_AMENITY = {"school", "place_of_worship", "restaurant", "fast_food", "bank", "college", "university", "hospital", "clinic", "fuel", "library", "community_centre", "fire_station", "post_office", "cinema", "kindergarten", "childcare", "townhall", "police", "social_facility", "car_wash", "car_rental", "pharmacy"}
#: half width of what is drawn, for ways whose lanes are not tagged
HALF_M = {"motorway": 12.0, "trunk": 11.0, "primary": 9.0, "secondary": 7.5, "tertiary": 6.0}


def grey_ground(rgb: np.ndarray) -> np.ndarray:
    """Asphalt and concrete in a leaf-on photo: no colour of their own, neither black nor white-hot.

    `rgb` is (3, h, w). Shade on asphalt goes blue and dark, so blue is allowed and black is not;
    bare soil is as flat as asphalt but red over blue by far more.
    """
    r, g, b = (rgb[i].astype(np.float32) for i in range(3))
    v = (r + g + b) / 3
    # as shares of the brightness: a cloud's shade halves the numbers, not the colour
    return (v > 50) & (v < 225) & (2 * g - r - b < 0.13 * v) & (r - b < 0.10 * v) & (b - r < 0.35 * v) & (np.abs(r - g) < 0.16 * v)


def dull_ground(rgb: np.ndarray) -> np.ndarray:
    """What asphalt looks like under a tree's shade, sun-bleached, or oiled: anything not green, black or white.

    Far too much on its own (soil, roofs, dead lawn), so it is only believed in SHOP GROUND: see `infer_lots`.
    """
    r, g, b = (rgb[i].astype(np.float32) for i in range(3))
    v = (r + g + b) / 3
    return (v > 36) & (v < 235) & (2 * g - r - b < 0.17 * v) & (r - b < 0.17 * v) & (b - r < 0.5 * v) & (np.abs(r - g) < 0.32 * v)


def lawn_ground(rgb: np.ndarray) -> np.ndarray:
    """Wide unpaved ground: warm or green, and ten metres across every way. A strip of turf between two
    aisles is not wide, and shade on asphalt is blue."""
    r, g, b = (rgb[i].astype(np.float32) for i in range(3))
    v = (r + g + b) / 3
    from scipy.ndimage import uniform_filter

    warm = ((np.minimum(r, g) - b) > 0.07 * v) | (2 * g - r - b > 0.13 * v)
    return _open(uniform_filter(warm.astype(np.float32), 5) > 0.6, 5.0)


def _small(m: np.ndarray, cells: float) -> np.ndarray:
    """the patches of `m` under so many cells"""
    from scipy.ndimage import label

    lab, n = label(m)
    return (np.bincount(lab.ravel(), minlength=n + 1) < cells)[lab] & m


def _disk(cells: float) -> np.ndarray:
    n = int(math.ceil(cells))
    y, x = np.mgrid[-n:n + 1, -n:n + 1]
    return x * x + y * y <= cells * cells + 0.25


def _open(m: np.ndarray, cells: float) -> np.ndarray:
    """opening by a disk, through distance transforms: the cost does not grow with the disk"""
    from scipy.ndimage import distance_transform_edt as edt

    core = edt(m) > cells
    return edt(~core) <= cells


def _close(m: np.ndarray, cells: float) -> np.ndarray:
    from scipy.ndimage import distance_transform_edt as edt

    return edt(edt(~m) <= cells) > cells


def _trimmed(poly, r: float = 2.5) -> list:
    """The photo's teeth off, outward and inward: a parked car or a tree's shadow at the rim is one."""
    g = poly.buffer(-r, join_style="mitre").buffer(2 * r, join_style="mitre").buffer(-r, join_style="mitre")
    # never out over what was refused: the closing may not run past the patch by more than a step
    g = g.intersection(poly.buffer(1.0, join_style="mitre"))
    return [p for p in getattr(g, "geoms", [g]) if p.geom_type == "Polygon" and p.area >= MIN_M2]


def _squared(poly, tol: float = 2.0):
    """The outline without the photo's staircase: simplified, then edges near the lot's own axis put on it."""
    from shapely.geometry import Polygon

    p = poly.simplify(tol)
    if p.is_empty or p.geom_type != "Polygon":
        return None
    r = p.minimum_rotated_rectangle
    if r.geom_type != "Polygon":
        return None
    c = list(r.exterior.coords)
    a = max(zip(c, c[1:]), key=lambda e: math.dist(*e))
    th = math.atan2(a[1][1] - a[0][1], a[1][0] - a[0][0])
    ct, st = math.cos(-th), math.sin(-th)

    def turn(q):
        return (q[0] * ct - q[1] * st, q[0] * st + q[1] * ct)

    def back(q):
        return (q[0] * ct + q[1] * st, -q[0] * st + q[1] * ct)

    pts = [turn(q) for q in p.exterior.coords[:-1]]
    n = len(pts)
    lines = []  # each side as a line n·x = d
    for i in range(n):
        a0, b0 = pts[i], pts[(i + 1) % n]
        dx, dy = b0[0] - a0[0], b0[1] - a0[1]
        ang = math.degrees(math.atan2(dy, dx)) % 90
        mx, my = (a0[0] + b0[0]) / 2, (a0[1] + b0[1]) / 2
        if min(ang, 90 - ang) < 16:
            nx, ny = (0.0, 1.0) if abs(dx) > abs(dy) else (1.0, 0.0)
        else:
            L = math.hypot(dx, dy) or 1.0
            nx, ny = -dy / L, dx / L
        lines.append((nx, ny, nx * mx + ny * my))
    out = []
    for i in range(n):
        (a1, b1, d1), (a2, b2, d2) = lines[i - 1], lines[i]
        det = a1 * b2 - a2 * b1
        q = pts[i]
        if abs(det) > 0.35:
            x, y = (d1 * b2 - d2 * b1) / det, (a1 * d2 - a2 * d1) / det
            if math.hypot(x - q[0], y - q[1]) < 3.0:
                q = (x, y)
        out.append(back(q))
    s = Polygon(out, [h.coords for h in p.interiors if Polygon(h).area > 25])
    if not s.is_valid:
        s = s.buffer(0)
    if s.geom_type != "Polygon" or abs(s.area - poly.area) > 0.2 * poly.area:
        return p
    return s


def _read(path: Path, bbox, resampling, cell: float = CELL):
    import rasterio
    from rasterio.windows import from_bounds

    x0, y0, x1, y1 = bbox
    h, w = int(round((y1 - y0) / cell)), int(round((x1 - x0) / cell))
    with rasterio.open(path) as src:
        win = from_bounds(x0, y0, x1, y1, src.transform)
        return src.read(window=win, out_shape=(src.count, h, w), boundless=True, fill_value=0, resampling=resampling)


def roofs_over(polys: list, site_dir: Path, frame) -> list:
    """for each polygon the OSM buildings standing in it, a pavement's width wider, or None"""
    from shapely.geometry import shape
    from shapely.ops import transform as shp_transform
    from shapely.ops import unary_union
    from shapely.strtree import STRtree

    b = []
    from .export import _osm_features

    for f in _osm_features(site_dir):
        if f["properties"].get("building") and f["geometry"]["type"] in ("Polygon", "MultiPolygon"):
            g = shp_transform(lambda x, y, z=None: frame.from_wgs(x, y), shape(f["geometry"])).buffer(0)
            if not g.is_empty:
                b.append(g)
    if not b:
        return [None] * len(polys)
    tree = STRtree(b)
    out = []
    for p in polys:
        hit = [b[i] for i in tree.query(p) if b[i].intersects(p)]
        out.append(unary_union(hit).buffer(1.5, join_style="mitre") if hit else None)
    return out


def infer_lots(site_dir: Path, frame, bbox, mapped: list) -> list[dict]:
    """[{"poly": shapely Polygon in the raster's metres, "why": str}] — lots seen, not mapped."""
    photo = next((p for p in (site_dir / "naip_1m.tif", site_dir / "naip.tif") if p.exists()), None)
    gj = site_dir / "osm.geojson"
    if photo is None or not gj.exists():
        return []
    from shapely import STRtree, box, to_wkb
    from shapely.geometry import shape
    from shapely.ops import transform as shp_transform

    from . import pool
    from .export import _osm_features

    x0, y0 = math.floor(bbox[0]), math.floor(bbox[1])
    x1, y1 = math.ceil(bbox[2]), math.ceil(bbox[3])
    shops: list = []
    seeds, ways, off = [], [], [p.buffer(1.5) for p in mapped]
    roofs = []
    for f in _osm_features(site_dir):
        p, t = f["properties"], f["geometry"]["type"]
        hw = p.get("highway")
        want = p.get("building") or hw or p.get("amenity") or p.get("leisure") or p.get("landuse") or p.get("natural") or p.get("water") or p.get("shop") or p.get("railway") or p.get("aeroway") or p.get("sport") or p.get("man_made") == "bridge"
        if not want or t not in ("Polygon", "LineString", "MultiPolygon"):
            continue
        try:
            g = shp_transform(lambda x, y, z=None: frame.from_wgs(x, y), shape(f["geometry"]))
            if not g.is_valid:
                g = g.buffer(0)
        except Exception:
            continue
        if g.is_empty:
            continue
        if t == "LineString":
            if p.get("railway") in ("rail", "light_rail", "tram", "subway") and p.get("tunnel") != "yes":
                off.append(g.buffer(5.0))
            elif hw == "service":
                # through a lot and round it: what brings cars in, and part of the asphalt it crosses
                if p.get("name"):
                    off.append(g.buffer(6.0))  # a street in all but its tag: a business park's own road
                elif p.get("service") not in ("driveway", "alley", "emergency_access"):
                    ways.append(g.buffer(2.0))
            elif hw and hw not in ("footway", "path", "steps", "cycleway", "track", "pedestrian", "bridleway", "proposed", "construction", "platform"):
                try:
                    half = float(str(p.get("lanes")).split(";")[0]) * 1.8
                except ValueError:
                    half = HALF_M.get(hw.replace("_link", ""), 4.0)
                # a deck is grey, flat and wider than its lanes, and the photo does not say what it stands over
                off.append(g.buffer(half + (DECK_EDGE_M if p.get("bridge") not in (None, "no") else 1.5)))
            continue
        if p.get("man_made") == "bridge":
            off.append(g)
            continue
        b = p.get("building")
        if b:
            roofs.append(g)
            if b in HOUSES or (b == "yes" and g.area < 650):
                continue
            seeds.append(g)
        elif p.get("leisure") in NOT_LEISURE or p.get("landuse") in NOT_LANDUSE or p.get("natural") in ("water", "wetland", "beach", "sand") or p.get("water") or p.get("aeroway") or p.get("sport"):
            off.append(g)
        elif p.get("landuse") in VENUE_LANDUSE or p.get("amenity") in VENUE_AMENITY or p.get("shop"):
            seeds.append(g)
            if p.get("landuse") in ("retail", "commercial") or p.get("shop") or p.get("amenity") in ("fuel", "fast_food", "restaurant", "bank", "car_wash", "pharmacy"):
                shops.append(g)

    layers = {"seeds": seeds, "ways": ways, "off": off, "roofs": roofs, "shops": shops}
    if x1 - x0 <= WHOLE_M and y1 - y0 <= WHOLE_M:
        cores = [(x0, y0, x1, y1)]
    else:
        cores = [(x, max(y - BLOCK_M, y0), min(x + BLOCK_M, x1), y) for y in range(y1, y0, -BLOCK_M) for x in range(x0, x1, BLOCK_M)]
    trees = {k: STRtree(v) for k, v in layers.items()}

    def chunk(core):
        seen = (max(x0, core[0] - MARGIN_M), max(y0, core[1] - MARGIN_M), min(x1, core[2] + MARGIN_M), min(y1, core[3] + MARGIN_M))
        return (str(site_dir), photo.name, seen, core, {k: [to_wkb(v[i]) for i in sorted(trees[k].query(box(*seen)))] for k, v in layers.items()})

    # One block's WKB at a time when the pool is one worker: a world of many blocks used to keep
    # every block's geometries in the parent, and parking on an 18 km square was killed for it.
    jobs = pool.default_jobs(len(cores))
    if jobs <= 1:
        return [lot for core in cores for lot in _lots_in(chunk(core))]
    return [lot for got in pool.map_chunks(_lots_in, [chunk(core) for core in cores], "lots") for lot in got]


def _lots_in(chunk) -> list[dict]:
    """The lots of one block. Every block sees a strip of its neighbours, and a lot belongs to the block its first cell
    lies in, so one on the line between two is read whole and once."""
    from rasterio.enums import Resampling
    from rasterio.features import rasterize, shapes
    from rasterio.transform import from_origin
    from scipy.ndimage import distance_transform_edt as edt
    from scipy.ndimage import label, uniform_filter
    from shapely import from_wkb
    from shapely.geometry import shape

    site_dir, photo, box, core, layers = chunk
    site_dir = Path(site_dir)
    photo = site_dir / photo
    seeds, ways, off, roofs, shops = ([from_wkb(g) for g in layers[k]] for k in ("seeds", "ways", "off", "roofs", "shops"))
    x0, y0, x1, y1 = box
    tr = from_origin(x0, y1, CELL, CELL)
    shp = (int(round((y1 - y0) / CELL)), int(round((x1 - x0) / CELL)))

    def burn(gs, grow=0.0):
        gs = [(g.buffer(grow) if grow else g, 1) for g in gs if not g.is_empty]
        return rasterize(gs, out_shape=shp, transform=tr, fill=0, dtype=np.uint8).astype(bool) if gs else np.zeros(shp, bool)

    # DOWNTOWN IS PAVED. Where a sixth of the ground is roof, grey flat ground is a plaza, a forecourt or a
    # roof garden: tried on dc-core, most of what came back was one of those. Asked of each block of a world, whose
    # suburbs would otherwise answer for its downtown.
    def mine(g):
        c = g.centroid
        return core[0] <= c.x < core[2] and core[1] <= c.y < core[3]

    if sum(g.area for g in roofs if mine(g)) > DOWNTOWN * (core[2] - core[0]) * (core[3] - core[1]):
        return []
    rgb = _read(photo, box, Resampling.average)[:3]
    grey = grey_ground(rgb)
    dull, lawn = dull_ground(rgb), lawn_ground(rgb)
    bright = rgb.mean(axis=0, dtype=np.float32)
    del rgb
    # cars and paint are specks in it, and a lone grey pixel is not a lot
    ok = uniform_filter(grey.astype(np.float32), 5) > 0.5
    # SHOP GROUND: by a way that brings customers in, on a shop's own land. There what is not green is
    # asphalt, whatever shade, oil and parked cars make of its colour, and a tree stands in an island
    ground = np.zeros(shp, bool)
    if shops and ways:
        near_way = edt(~burn(ways)) * CELL < 30.0
        ground = near_way & (edt(~burn(shops)) * CELL < 12.0) & ~lawn
        ok |= ground & (uniform_filter(dull.astype(np.float32), 5) > 0.5)
    dem = site_dir / "dem_1m.tif"
    if dem.exists():
        z = _read(dem, box, Resampling.average)[0].astype(np.float32)
        z = uniform_filter(np.where(z < -9000, 0, z), 7)
        gy, gx = np.gradient(z)
        ok &= np.hypot(gx, gy) / CELL < MAX_SLOPE
        del z, gx, gy
    roof = burn(roofs, 1.5)
    blocked = burn(off) | roof
    li = site_dir / "lidar"
    for name, top in (("building_n", 0), ("chm", 2.5)):
        p = next((q for q in (li / f"{name}.vrt", li / f"{name}.tif") if q.exists()), None)
        if p is None:
            continue
        a = _read(p, box, Resampling.nearest)[0]
        if name == "building_n":
            blocked |= _open(a > 0, 2.0)  # a roof OSM has not drawn; a lone return is a car or a lamp
        else:
            tall = _open(a > top, 2.5)  # a crown, or a roof with no class: a row of cars is lower
            blocked |= tall & ~(ground & _small(tall, 160.0 / CELL / CELL))
            ok |= ground & tall & ~blocked
        del a
    ok &= ~blocked
    ok = _close(ok, 2.5) & ~blocked
    if ground.any():
        ok |= ground & _close(ok & ground, 4.5) & ~blocked
        # and up to the shop: the strip along its front lies in its own shade, black in the photo
        ok |= ground & _close((ok & ground) | roof, 5.5) & ~blocked
    # the wide part, and then the corners the disk could not reach into
    ok &= edt(~_open(ok, WIDE_M / 2)) <= 2.5
    ok = _open(ok, 2.0)
    lab, n = label(ok)
    if not n:
        return []
    size = np.bincount(lab.ravel(), minlength=n + 1)
    near_seed = edt(~burn(seeds)) * CELL if seeds else np.full(shp, 1e9, np.float32)
    seed_d = np.full(n + 1, 1e9)
    np.minimum.at(seed_d, lab.ravel(), near_seed.ravel())
    way = np.bincount(lab.ravel(), weights=burn(ways).ravel(), minlength=n + 1)
    room = np.bincount(lab.ravel(), weights=_open(ok, ROOM_M / 2).ravel(), minlength=n + 1)
    keep = np.zeros(n + 1, bool)
    # wet soil is as grey as asphalt and darker; with no way into it, it has to be bright enough to be one
    light = np.bincount(lab.ravel(), weights=bright.ravel(), minlength=n + 1) / np.maximum(size, 1)
    # the cell each patch begins at: the same one in every block that sees all of it
    first = np.zeros(n + 1, np.int64)
    flat = lab.ravel()
    at = np.flatnonzero(flat)
    first[flat[at[::-1]]] = at[::-1]
    for i in range(1, n + 1):
        if not (core[0] <= x0 + (first[i] % shp[1]) * CELL < core[2] and core[1] < y1 - (first[i] // shp[1]) * CELL <= core[3]):
            continue
        keep[i] = size[i] * CELL * CELL >= MIN_M2 and room[i] > ROOM_SHARE * size[i] and ((seed_d[i] < NEAR_M and (way[i] > 12 or light[i] > 78)) or (way[i] > 12 and seed_d[i] < WAY_NEAR_M))
    out = []
    pick = keep[lab]
    lab = np.where(pick, lab, 0).astype(np.int32)
    for g, v in shapes(lab, mask=pick, transform=tr):
        poly = shape(g)
        # a planted island stays a hole; a car's shadow does not
        from shapely.geometry import Polygon

        poly = Polygon(poly.exterior, [h for h in poly.interiors if Polygon(h).area > 25])
        for part in _trimmed(poly):
            q = _squared(part)
            if q is not None and q.area >= MIN_M2:
                out.append({"poly": q, "why": "service" if way[int(v)] > 12 else "building"})
    return out
