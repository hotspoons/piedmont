"""Buildings, land use and points of interest, in road band coordinates, for autogen.

The editor agent's spec (bake/AUTOGEN.md §10). Per footprint, three things the browser
should never have to derive: the minimum rotated rectangle (a strip mall is long, a house is not,
and the long axis is the honest yaw on a corner lot), a height from the best source available,
and the road band position — along-track metre `s` and SIGNED lateral offset `lat` of the centroid
(positive = left of travel), because every placement rule is written against the road.

Height chain: OSM `height` → OSM `building:levels` × 3.2 → lidar DSM minus DTM over the footprint
(median of the top quartile, so a tree over one corner does not become the roof) → 6 m default,
with `height_src` recording which. Overture is not fetched in this pipeline yet; when it is, it
slots in ahead of OSM.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, Point, Polygon, shape
from shapely.ops import transform as shp_transform

from .geo import Frame
from .osmjson import iter_features

MIN_YARD = 60.0
MIN_AREA = 15.0
SIMPLIFY = 0.5
LEVEL_M = 3.2
DEFAULT_H = 6.0
POI_KEYS = ("amenity", "shop", "tourism", "office", "leisure", "craft", "healthcare")
# tagged, but not a place: parking bays and street furniture were 80% of the first run's POIs
POI_NOISE = {"amenity=parking_space", "amenity=parking", "amenity=bench", "amenity=waste_basket", "amenity=bicycle_parking", "amenity=vending_machine", "amenity=charging_station", "amenity=shelter", "amenity=loading_dock", "leisure=pitch", "leisure=picnic_table", "amenity=parking_entrance"}
#: a roof, a bridge, or anything OSM puts above or under the ground: the game stands every footprint on the earth
NOT_A_BUILDING = {"roof", "bridge"}
NOT_ON_THE_GROUND = {"roof", "bridge", "overhead", "underground"}


def on_the_ground(tags: dict) -> bool:
    """Whether this outline is a building that stands on the ground.

    `building=roof` is a cover, open at the sides: drawn as a solid it fills the road and the railway under it
    (Colesville Road at the Silver Spring tracks). A negative layer is under the ground. `layer` above 0 is not
    enough on its own: the Capitol and a thousand other buildings of this map carry it and still stand on the street.
    """
    if tags.get("building") in NOT_A_BUILDING:
        return False
    if str(tags.get("layer") or "0").startswith("-"):
        return False
    return tags.get("location") not in NOT_ON_THE_GROUND


def _to_site(geom, frame: Frame, ox: float, oy: float):
    return shp_transform(lambda x, y, z=None: (frame.from_wgs(x, y)[0] - ox, frame.from_wgs(x, y)[1] - oy), geom)


def _num(v) -> float | None:
    if v is None:
        return None
    try:
        s = str(v).strip().split(";")[0]
        if s.endswith("m"):
            s = s[:-1]
        if s.endswith("ft") or s.endswith("'"):
            return float(s.rstrip("ft'").strip()) * 0.3048
        return float(s)
    except ValueError:
        return None


#: metres a roof climbs across three cells: 12 in 12 is 2, and a little for noise
ROOF_STEP = 2.6
#: above this a height has to be the roof's beyond doubt
TALL = 12.5


def roof_height(top: np.ndarray, ground: np.ndarray, inside: np.ndarray, roof: np.ndarray | None) -> float | None:
    """How high a roof stands over its ground, from the survey's one metre cells: the middle of the top quarter.

    That is the ridge of a house and the deck of an office, under the chimneys and the plant. `roof` marks
    the cells where the survey met a building; where it knows them only they count, and a footprint it
    calls mostly something else was not there when it flew. A crown over a house still tops such a cell, so
    only cells that lie as a roof does count: leaves are metres up and down from one to the next. A house
    that is under trees altogether has no height here (half of Crofton's sheds were 25 m tall).
    """
    from scipy import ndimage

    seen = inside & (top > -9000)
    # the ground is not to be seen under a big roof: then it is the ground round about, all the window has
    known = ground > -9000
    base = ground[inside & known] if (inside & known).sum() >= max(4, 0.1 * inside.sum()) else ground[known]
    if seen.sum() < 8 or len(base) < 4:
        return None
    if roof is not None:
        if (seen & roof).sum() < max(8, 0.4 * seen.sum()):
            return None
        seen = seen & roof
    lies = seen & (ndimage.maximum_filter(top, 3) - ndimage.minimum_filter(np.where(seen, top, np.inf), 3) < ROOF_STEP)
    if lies.sum() < max(6, 0.2 * seen.sum()):
        return None
    covers = lies.sum() / seen.sum()
    h = top[lies] - float(np.median(base))
    got = float(np.median(h[h >= np.percentile(h, 75)]))
    # taller than a house, and most of it does not lie as a roof does: a closed crown with a flat patch or two
    return None if got > TALL and covers < 0.6 else got


#: footprints whose roof is worth asking the survey about: a row of shops, a hall, an office
ROOF_AREA = (300.0, 8000.0)


def roof_kind(z: np.ndarray, inside: np.ndarray) -> str | None:
    """What the survey's one metre surface says a roof is: "flat", "pitched", or "front".

    `front` is the American strip: a shingled slope along the shopfronts and a flat deck behind it.
    Measured over 845 long low footprints of crofton-world, a flat roof has under a tenth of itself on
    a slope (its parapet), a gabled one over eight tenths, and the shops at Davidsonville and Annapolis
    Road three tenths, with half of it level.
    """
    v = np.where(inside, z, np.nan).astype(float)
    gy, gx = np.gradient(v)
    s = np.hypot(gx, gy)
    s = s[np.isfinite(s)]
    if len(s) < 120:
        return None
    slope, level = float(((s > 0.25) & (s < 1.1)).mean()), float((s < 0.12).mean())
    if slope >= 0.6 and level < 0.2:
        return "pitched"
    if slope >= 0.2 and level >= 0.2:
        return "front"
    return "flat" if slope < 0.2 and level > 0.4 else None


def doubt_lone_towers(buildings: list[dict], reach: float = 150.0) -> int:
    """Take back a house's surveyed height when it stands far over all the houses round it.

    A dense crown can lie as smooth as a roof. In a city the neighbours are as tall and it stays; on a
    street of two floors a 25 m house is an oak. Returns how many were taken back.
    """
    from scipy.spatial import cKDTree

    known = [b for b in buildings if b["height_src"] != "default" and b["area_m2"] >= 60]
    if len(known) < 6:
        return 0
    tree = cKDTree([b["ring"][0] for b in known])
    lone = []
    for b in buildings:
        if b["height_src"] == "lidar" and b["height_m"] > TALL and b["area_m2"] < 400:
            near = [known[i]["height_m"] for i in tree.query_ball_point(b["ring"][0], reach) if known[i] is not b]
            if len(near) < 3 or b["height_m"] > 1.6 * float(np.median(near)):
                lone.append(b)
    for b in lone:
        b["height_m"], b["height_src"] = DEFAULT_H, "default"
    return len(lone)


def _cells(ds, x0: float, y0: float, x1: float, y1: float, empty: float) -> np.ndarray:
    """One metre cells of a north-up raster, `empty` past its edge. (rasterio's own `boundless` opens the
    whole mosaic again for every window: minutes, over a county of footprints.)"""
    from rasterio.windows import Window

    out = np.full((int(y1 - y0), int(x1 - x0)), empty, dtype=np.float32)
    c, r = round(x0 - ds.bounds.left), round(ds.bounds.top - y1)
    c0, r0, c1, r1 = max(c, 0), max(r, 0), min(c + out.shape[1], ds.width), min(r + out.shape[0], ds.height)
    if c1 > c0 and r1 > r0:
        out[r0 - r : r1 - r, c0 - c : c1 - c] = ds.read(1, window=Window(c0, r0, c1 - c0, r1 - r0))
    return out


class Roofs:
    """`roof_kind` and `roof_height` of a footprint in site metres, from whatever lidar surface the site has:
    one raster for a short site, a mosaic of tiles (.vrt) for a wide one."""

    def __init__(self, site_dir: Path, ox: float, oy: float):
        import rasterio

        def raster(name: str):
            p = next((q for q in (site_dir / "lidar" / f"{name}.vrt", site_dir / "lidar" / f"{name}.tif") if q.exists()), None)
            return rasterio.open(p) if p else None

        self.ds, self.o = raster("dsm"), (ox, oy)
        self.ground, self.marked = raster("dtm"), raster("building_n")

    def height(self, g: Polygon) -> float | None:
        if self.ds is None or self.ground is None:
            return None
        from rasterio.features import rasterize
        from rasterio.transform import from_origin
        from shapely.affinity import translate

        q = translate(g, *self.o)
        # off the walls, where a cell is half roof and half lawn; a shed is too small to spare it
        q = q if q.buffer(-0.7).area < 12 else q.buffer(-0.7)
        x0, y0, x1, y1 = np.floor(q.bounds[0]) - 6, np.floor(q.bounds[1]) - 6, np.ceil(q.bounds[2]) + 6, np.ceil(q.bounds[3]) + 6
        inside = rasterize([(q, 1)], out_shape=(int(y1 - y0), int(x1 - x0)), transform=from_origin(x0, y1, 1, 1)).astype(bool)
        h = roof_height(_cells(self.ds, x0, y0, x1, y1, -9999), _cells(self.ground, x0, y0, x1, y1, -9999), inside, None if self.marked is None else _cells(self.marked, x0, y0, x1, y1, 0) > 0)
        # a shed as tall as a house is the tree beside it
        return None if h is None or (g.area < 60 and h > 8) else h

    def of(self, g: Polygon) -> str | None:
        if self.ds is None or not ROOF_AREA[0] <= g.area <= ROOF_AREA[1]:
            return None
        from rasterio.features import rasterize
        from rasterio.transform import from_origin
        from shapely.affinity import translate

        q = translate(g, *self.o).buffer(-1.0)
        if q.is_empty:
            return None
        x0, y0, x1, y1 = np.floor(q.bounds[0]), np.floor(q.bounds[1]), np.ceil(q.bounds[2]), np.ceil(q.bounds[3])
        z = _cells(self.ds, x0, y0, x1, y1, -9999)
        return roof_kind(z, rasterize([(q, 1)], out_shape=z.shape, transform=from_origin(x0, y1, 1, 1)).astype(bool) & (z > -9000))


def derive(site_dir: Path) -> dict:
    site = json.loads((site_dir / "site.json").read_text())
    frame = Frame.at(site["lon"], site["lat"])
    ox, oy = site["frame"]["origin"]
    spine = json.loads((site_dir / "spine_utm.json").read_text())
    line = LineString([(x - ox, y - oy) for x, y in spine["coords"]])
    osm = site_dir / "osm.geojson"

    def road_band_pos(pt: Point) -> tuple[float, float]:
        s = line.project(pt)
        on = line.interpolate(s)
        ahead = line.interpolate(min(line.length, s + 1.0))
        dx, dy = ahead.x - on.x, ahead.y - on.y
        n = np.hypot(dx, dy) or 1.0
        # left of travel is (-dy, dx)
        lat = ((pt.x - on.x) * (-dy) + (pt.y - on.y) * dx) / n
        return round(float(s), 1), round(float(lat), 1)

    buildings: list[dict] = []
    landuse = []
    poi_feats = []
    roofs = Roofs(site_dir, ox, oy)
    # One pass: the Beltway file does not fit beside the footprints if it is parsed whole, three times.
    for f in iter_features(osm):
        p = f["properties"]
        kind = next((f"{k}={p[k]}" for k in POI_KEYS if k in p), None)
        if kind and kind not in POI_NOISE:
            poi_feats.append(f)
        if "landuse" in p and f["geometry"]["type"] == "Polygon":
            try:
                g = _to_site(shape(f["geometry"]), frame, ox, oy)
            except Exception:
                g = None
            if g is not None and not g.is_empty:
                # what is GROWN there, when OSM says (Rich, 2026-09-21: "there is a farm at the end of my
                # neighborhood where they grow usually corn and soy"). OSM tags it as `crop=maize;soybean`
                # or `produce=*` on the farmland way; row detection from NAIP is not worth it, so where OSM
                # is silent this stays null and the editor authors it.
                crop = p.get("crop") or p.get("produce") or p.get("trees")
                crops = [c.strip() for c in str(crop).split(";") if c.strip()] if crop else None
                landuse.append({"class": p["landuse"], "ring": [[round(x, 1), round(y, 1)] for x, y in g.simplify(1.0).exterior.coords[:-1]], "area_m2": round(float(g.area), 1), "crop": crops, "name": p.get("name")})
        if "building" not in p or f["geometry"]["type"] != "Polygon" or not on_the_ground(p):
            continue
        try:
            g = _to_site(shape(f["geometry"]), frame, ox, oy)
        except Exception:
            continue
        if not g.is_valid:
            g = g.buffer(0)
        if g.geom_type == "MultiPolygon":  # a self-crossing outline mended into pieces: the building is the big one
            g = max(g.geoms, key=lambda q: q.area)
        if g.is_empty or g.area < MIN_AREA:
            continue
        rect = g.minimum_rotated_rectangle
        rc = list(rect.exterior.coords)
        e1 = np.hypot(rc[1][0] - rc[0][0], rc[1][1] - rc[0][1])
        e2 = np.hypot(rc[2][0] - rc[1][0], rc[2][1] - rc[1][1])
        if e1 >= e2:
            w, d, yaw = e1, e2, np.degrees(np.arctan2(rc[1][1] - rc[0][1], rc[1][0] - rc[0][0]))
        else:
            w, d, yaw = e2, e1, np.degrees(np.arctan2(rc[2][1] - rc[1][1], rc[2][0] - rc[1][0]))
        yaw = float(yaw % 180.0)
        h = _num(p.get("height"))
        src = "osm"
        if h is None:
            lv = _num(p.get("building:levels"))
            if lv:
                h = lv * LEVEL_M
        if h is None:
            h = roofs.height(g)
            src = "lidar"
        if h is None or h < 2.0:
            h, src = DEFAULT_H, "default"
        roof = roofs.of(g)
        s, lat = road_band_pos(g.centroid)
        slim = g.simplify(SIMPLIFY)
        ring = [[round(x, 1), round(y, 1)] for x, y in slim.exterior.coords[:-1]]
        # its courtyards; a light well under MIN_YARD is roof as far as anyone outside can tell
        holes = [[[round(x, 1), round(y, 1)] for x, y in q.coords[:-1]] for q in slim.interiors if Polygon(q).area >= MIN_YARD]
        buildings.append({
            "ring": ring, **({"holes": holes} if holes else {}), "area_m2": round(float(g.area), 1),
            "rect": {"w": round(float(w), 1), "d": round(float(d), 1), "yaw_deg": round(yaw, 1)},
            "height_m": round(float(h), 1), "height_src": src, **({"roof": roof} if roof else {}), "s": s, "lat": lat,
            "tags": {k: v for k, v in p.items() if k in ("building", "name", "height", "building:levels", "addr:street", "roof:shape") or k in POI_KEYS},
            "_geom": g,
        })

    doubt_lone_towers(buildings)

    pois = []
    # POI → building containment used to be a linear scan of every footprint for every POI:
    # 8,137 POIs x 215,894 buildings on dc-metro = 1.76 billion `contains`, tens of minutes of the
    # 70 min `buildings` stage (dc-metro-take-2, 2026-10-05). Shape alone made that a predicate
    # walk, not a geometry walk.
    from shapely import STRtree

    tree = STRtree([b["_geom"] for b in buildings]) if buildings else None
    for f in poi_feats:
        p = f["properties"]
        kind = next((f"{k}={p[k]}" for k in POI_KEYS if k in p), None)
        try:
            g = _to_site(shape(f["geometry"]), frame, ox, oy)
        except Exception:
            continue
        c = g.centroid if not g.is_empty else None
        if c is None:
            continue
        s, lat = road_band_pos(c)
        bidx = next((int(i) for i in tree.query(c) if buildings[int(i)]["_geom"].contains(c)), None) if tree is not None else None
        pois.append({"x": round(c.x, 1), "y": round(c.y, 1), "s": s, "lat": lat, "kind": kind, "name": p.get("name"), "building": bidx})
        # a POI inside a footprint lends its tags to the building — the 85% tagged only building=yes
        if bidx is not None:
            for k in POI_KEYS:
                if k in p and k not in buildings[bidx]["tags"]:
                    buildings[bidx]["tags"][k] = p[k]
            if p.get("name") and "name" not in buildings[bidx]["tags"]:
                buildings[bidx]["tags"]["name"] = p["name"]

    for b in buildings:
        del b["_geom"]
    srcs: dict[str, int] = {}
    for b in buildings:
        srcs[b["height_src"]] = srcs.get(b["height_src"], 0) + 1
    return {"buildings": buildings, "landuse": landuse, "pois": pois, "summary": {"buildings": len(buildings), "height_src": srcs, "landuse": len(landuse), "pois": len(pois)}}
