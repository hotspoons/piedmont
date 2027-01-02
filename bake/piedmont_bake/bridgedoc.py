"""
What the game has to know of every bridge to build one: `web/bridges.json`.

    python -m piedmont_bake bridges <slug|all> [--out DIR]      for maps already baked; reads a finished map and its osm.geojson

`bridges.py` puts a road up to the height of its deck. This says what the deck stands over, how long and how high it
is, and what the map calls it, so that the game can choose what kind of bridge it is (apps/game/src/world/bridges/
bridgetype.ts has the rules; there are none here). Three kinds are in the list:

    road    a stretch of a road of the map, by the road's id and the metres along its drawn line
    path    a foot or cycle bridge, a bridge of a drive or a track: with its own line, heights and all
    rail    a railway's

A footway that runs along a road bridge is not a bridge of its own: it is that bridge's walk.

Everything is measured on the FINISHED map (`manifest.json`, or its vector tiles), in the metres the game uses, so it
is the same for a fresh export and for a map baked long ago. Where a road of such a map still lies on the bed of the
river, because it was exported before `bridges.py` was, the record carries the deck's heights (`lift`).
"""
from __future__ import annotations

import json
import math
from collections import defaultdict
from pathlib import Path

import numpy as np

from .bridges import JOIN_M, LEAD_M, NOT_A_DECK, SAME_M, _num, deck_heights

VERSION = 1
#: a mapped bridge this near the drawn line of a road (which is smoothed), and running with it, is that road's
NEAR_M = 7.0
#: what is not a railway a train could cross on
NO_RAIL = {"abandoned", "razed", "proposed", "construction", "platform", "platform_edge", "station", "dismantled"}
FOOT = ("footway", "path", "cycleway", "bridleway", "steps", "pedestrian")
DRIVE = ("service", "track")
#: lower than this under the deck it is the same level, not something passed over
UNDER_M = 2.8
#: a line of water without banks or a width
STREAM_M = {"river": 12.0, "canal": 8.0, "stream": 2.5, "ditch": 1.5, "drain": 1.5}
#: tags that say what a bridge is like, by the name they have in the file
TAGS = {"bridge:structure": "structure", "bridge": "bridge", "bridge:movable": "movable", "layer": "layer", "bridge:name": "name", "name": "name", "surface": "surface", "covered": "covered", "maxweight": "maxweight", "start_date": "built", "material": "material", "bridge:material": "material"}


def _cum(xy: np.ndarray) -> np.ndarray:
    return np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(xy[:, :2], axis=0).T))])


def _at(cum: np.ndarray, pts: np.ndarray, s) -> np.ndarray:
    return np.column_stack([np.interp(s, cum, pts[:, k]) for k in range(pts.shape[1])])


def road_half(highway: str | None, lanes, oneway=None) -> float:
    """Half a road's paving, near enough to know what is under it."""
    hw = highway or ""
    if isinstance(lanes, (list, tuple)):
        lanes = min((_num(v, 9) for v in lanes), default=2)
    n = _num(lanes, 1.0 if hw.endswith("_link") else 3.0 if hw in ("motorway", "trunk") else 2.0)
    return n * 3.66 / 2 + (2.1 if hw.split("_")[0] in ("motorway", "trunk", "primary") else 1.0)


class TileEarth:
    """
    The bare earth out of a finished map's own 1 km tiles (web/tiles/0, 2 m a pixel), asked like a raster in UTM.

    They are cut before the roads are graded into the ground, and they stay when the shards they came from are thrown
    away: they are what is left of the earth of a large map.
    """

    name = "tiles"

    def __init__(self, site_dir: Path, web: Path | None = None):
        from .network_tiles import TILE_M, _tile_grid

        web = Path(web or Path(site_dir) / "web")
        self.x0, self.y0, _ = _tile_grid(Path(site_dir))
        block = (json.loads((web / "manifest.json").read_text()).get("layers") or {}).get("tiles") or {}
        self.dir, self.size, self.kept = web / block.get("dir", "tiles/0"), TILE_M, {}
        self.has = {(t["x"], t["y"]): t["dem"] for t in block.get("list") or [] if t.get("dem")}
        if self.x0 is None or not self.has:
            raise FileNotFoundError("no tiles")

    def _where(self, xy):
        """the points in tiles, east and north"""
        return (xy[:, 0] - self.x0) / self.size, (xy[:, 1] - self.y0) / self.size

    def _tile(self, k):
        if k not in self.kept:
            import io

            from PIL import Image

            from .pack import read_pack

            if len(self.kept) > 400:
                self.kept.clear()
            z = None
            if k in self.has:
                q = np.asarray(Image.open(io.BytesIO(read_pack(self.dir / f"{k[0]}_{k[1]}.pack")[1]["dem.png"])).convert("RGB")).astype(np.float32)
                z = (q[..., 0] * 256 + q[..., 1]) * self.has[k]["zscale"] + self.has[k]["zmin"]
            self.kept[k] = z
        return self.kept[k]

    def sample(self, xy):
        """one (height,) for each point, as rasterio gives them; -9999 where there is none"""
        xy = np.asarray(xy, float).reshape(-1, 2)
        fx, fy = self._where(xy)
        tx, ty = np.floor(fx).astype(int), np.floor(fy).astype(int)
        out = np.full(len(xy), -9999.0)
        for k in sorted(set(zip(tx.tolist(), ty.tolist()))):
            z = self._tile(k)
            if z is None:
                continue
            m = (tx == k[0]) & (ty == k[1])
            n = z.shape[0]
            c, r = (fx[m] - k[0]) * n - 0.5, (1 - (fy[m] - k[1])) * n - 0.5  # the first row is the north one
            c0, r0 = np.clip(np.floor(c).astype(int), 0, n - 2), np.clip(np.floor(r).astype(int), 0, n - 2)
            u, v = np.clip(c - c0, 0, 1), np.clip(r - r0, 0, 1)
            out[m] = (z[r0, c0] * (1 - u) + z[r0, c0 + 1] * u) * (1 - v) + (z[r0 + 1, c0] * (1 - u) + z[r0 + 1, c0 + 1] * u) * v
        return out[:, None]


class FinishedGround(TileEarth):
    """The ground the viewer stands on, with the roads graded into it: the finest level of a finished map's pyramid."""

    def __init__(self, web: Path, frame):
        web = Path(web)
        block = (json.loads((web / "manifest.json").read_text()).get("layers") or {}).get("pyramid") or {}
        self.z, self.frame, self.kept = max(block.get("graded_levels") or [0]), frame, {}
        self.dir = web / block.get("dir", "pyr") / str(self.z)
        self.has = {(t["x"], t["y"]): t["dem"] for t in block.get("list") or [] if t["z"] == self.z and t.get("dem")}
        if not block.get("graded") or not self.has:
            raise FileNotFoundError("no graded pyramid")

    def _where(self, xy):
        lon, lat = (np.asarray(v, float) for v in self.frame.to_wgs(xy[:, 0], xy[:, 1]))
        # rows are counted from the south here, as those of the tiles are
        return (lon + 180) / 360 * 2 ** (self.z + 1), (lat + 90) / 180 * 2**self.z

    def _tile(self, k):
        return super()._tile((k[0], 2**self.z - 1 - k[1]))


class _Ground:
    """The bare earth and the measured surface, asked and answered in the map's own metres."""

    def __init__(self, site_dir: Path, frame):
        self.frame, self.src = frame, {}
        import rasterio

        # the earth of a map whose shards were thrown away is still in its tiles, and with the roads cut into it in its graded ground
        for name, files in (("earth", ("dem_1m.tif", "tiles", "dem_graded.tif")), ("top", ("lidar/dsm.vrt", "lidar/dsm.tif"))):
            for f in files:
                if f == "tiles":
                    try:
                        self.src[name] = TileEarth(site_dir)
                        break
                    except Exception:
                        continue
                if (site_dir / f).exists():
                    try:
                        src = rasterio.open(site_dir / f)
                        if any(q.endswith((".tif", ".tiff")) and not Path(q).exists() for q in src.files[1:]):
                            continue  # a list of tiles that were pruned
                        self.src[name] = src
                        break
                    except Exception:
                        pass

    def at(self, name: str, en: np.ndarray) -> np.ndarray:
        from .grade import enu_to_utm

        out = np.full(len(en), np.nan)
        src = self.src.get(name)
        if src is None or not len(en):
            return out
        x, y = enu_to_utm(self.frame, en[:, 0], en[:, 1])
        try:
            z = np.fromiter((v[0] for v in src.sample(np.column_stack([x, y]))), float, len(en))
        except Exception:
            return out
        ok = z > -9000
        if ok.any():
            out[ok] = np.asarray(self.frame.to_enu3(x[ok], y[ok], z[ok])[2])
        return out

    def top(self, en: np.ndarray, nrm: np.ndarray, reach: float) -> np.ndarray:
        """the surface under each point: the middle of five readings across"""
        across = np.linspace(-reach, reach, 5)
        q = (en[:, None, :] + nrm[:, None, :] * across[None, :, None]).reshape(-1, 2)
        z = self.at("top", q).reshape(len(en), -1)
        out = np.full(len(en), np.nan)
        many = np.isfinite(z).sum(1) >= 3
        if many.any():
            out[many] = np.nanmedian(z[many], axis=1)
        return out


def _normals(en: np.ndarray) -> np.ndarray:
    d = np.gradient(en, axis=0) if len(en) > 1 else np.array([[1.0, 0.0]])
    d = d / np.maximum(np.hypot(*d.T), 1e-9)[:, None]
    return np.column_stack([-d[:, 1], d[:, 0]])


class _Road:
    def __init__(self, rid: str, coords, highway, lanes, name, structures, src: dict | None = None):
        self.src = src
        self.id, self.highway, self.lanes, self.name = rid, highway, lanes, name
        self.c = np.asarray([[v[0], v[1], v[2] if len(v) > 2 and v[2] is not None else np.nan] for v in coords], float)
        self.cum = _cum(self.c)
        self.structures = structures or []
        from shapely.geometry import LineString

        self.line = LineString(self.c[:, :2])
        self.half = road_half(highway, lanes)


def _roads(man: dict, web: Path) -> list[_Road]:
    vt = man.get("vt") or {}
    br = list(man.get("branches") or [])
    if not br and vt.get("dir"):
        # Only the roads. Loading every tiled array of a Beltway map is the buildings and the furniture as well, and that does not fit.
        seen, br = set(), []
        d = Path(web) / vt.get("dir", "vt/0")
        for c in vt.get("cells") or []:
            f = d / f"{c['x']}_{c['y']}.json"
            if not f.exists():
                continue
            for b in json.loads(f.read_text()).get("branches") or []:
                key = b.get("id") or id(b)
                if key in seen:
                    continue
                seen.add(key)
                br.append(b)
    out = []
    sp = man.get("spine") or {}
    if len(sp.get("coords") or []) > 1:
        t = (sp.get("segments") or [{}])[0].get("tags") or {}
        out.append(_Road("spine", sp["coords"], t.get("highway"), t.get("lanes"), sp.get("name") or t.get("name"), man.get("structures"), sp))
    for b in br:
        if len(b.get("coords") or []) > 1:
            r = _Road(b.get("id") or f"b{len(out)}", b["coords"], b.get("highway"), b.get("lanes"), b.get("name") or b.get("ref"), b.get("structures"), b)
            if r.line.length > 1:
                out.append(r)
    return out


def _merge(spans: list[tuple[float, float]], gap: float) -> list[list[float]]:
    out: list[list[float]] = []
    for a, b in sorted(spans):
        if out and a - out[-1][1] < gap:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return out


def _tags_of(ts: list[dict]) -> dict:
    out: dict = {}
    for t in ts:
        for k, to in TAGS.items():
            v = t.get(k)
            if v and to not in out and not (to == "bridge" and v == "yes") and not (to == "covered" and v == "no"):
                out[to] = str(v)[:80]
    if "layer" in out:
        out["layer"] = int(max(_num(t.get("layer"), 0) for t in ts))
    return out


def _mostly(ways: list[dict]) -> list[dict]:
    """The tags of the ways a bridge is made of, and of their outlines; what a viaduct is made as, only if most of it is."""
    m = [float(_cum(w["c"])[-1]) for w in ways]
    of = [[w["t"], *w["also"]] for w in ways]
    out = [dict(t) for ts in of for t in ts]
    for k in ("bridge:structure", "bridge"):
        long: dict = defaultdict(float)
        for v, ts in zip(m, of):
            for u in {t[k] for t in ts if t.get(k)} - {"yes"}:
                long[u] += v
        for t in out:
            if t.get(k) not in (None, "yes") and long[t[k]] < 0.45 * sum(m):
                t.pop(k)
    return out


def chains(ways: list[dict]) -> list[list[dict]]:
    """Ways that carry one line on, end to end and of one kind, in order; each is {'c': coords, 'kind': …, 't': tags}."""
    ends = defaultdict(list)
    for i, w in enumerate(ways):
        for e in (0, -1):
            ends[(w["kind"], tuple(np.round(w["c"][e], 1)))].append((i, e))
    used, out = set(), []
    for i in range(len(ways)):
        if i in used:
            continue
        used.add(i)
        run = [ways[i]]
        for side in (-1, 0):  # on past its end, then back past its start
            while True:
                w = run[-1] if side == -1 else run[0]
                here = ends[(w["kind"], tuple(np.round(w["c"][side], 1)))]
                nxt = [(j, e) for j, e in here if j not in used]
                if len(here) != 2 or len(nxt) != 1:
                    break
                j, e = nxt[0]
                used.add(j)
                c = ways[j]["c"]
                turned = {**ways[j], "c": c if (e == 0) == (side == -1) else c[::-1]}
                run = [*run, turned] if side == -1 else [turned, *run]
        out.append(run)
    return out


def deck_of(run: list[dict], ground: _Ground, box=None) -> dict | None:
    """The line and the height of a bridge that is no road's, made of one or more ways end to end; None past the map's edge."""
    c = np.vstack([run[0]["c"], *[w["c"][1:] for w in run[1:]]])
    c = c[np.concatenate([[True], np.hypot(*np.diff(c, axis=0).T) > 0.05])]
    if len(c) < 2 or _cum(c)[-1] < 3:
        return None
    mid = _at(_cum(c), c, [_cum(c)[-1] / 2])[0]
    if box and not (box[0] <= mid[0] <= box[2] and box[1] <= mid[1] <= box[3]):
        return None
    kind, t = run[0]["kind"], run[0]["t"]
    if kind == "rail":
        wide = 4.4 * max(1.0, _num(t.get("tracks"), 1.0))
    elif kind == "drive":
        wide = _num(t.get("width"), max(1.0, _num(t.get("lanes"), 1.0)) * 3.2 + 0.6)
    else:
        wide = _num(t.get("width"), 3.0 if t.get("highway") == "cycleway" else 2.4)
    cum = _cum(c)
    s = np.linspace(0, cum[-1], max(3, int(cum[-1] / 6) + 1))
    en = _at(cum, c, s)
    # what it leans on at either end: the earth, along the way it goes
    lead = []
    for e, k in ((0, 1), (-1, -2)):
        d = (en[e] - en[k]) / max(1e-6, math.hypot(*(en[e] - en[k])))
        far = np.arange(2.0, 14.0, 2.0)
        q = en[e] + d * far[:, None]
        z = ground.at("earth", q)
        ok = np.isfinite(z)
        lead.append((np.sort((-far if e == 0 else cum[-1] + far)[ok]), z[ok][::-1] if e == 0 else z[ok]))
    z = deck_heights(s, lead[0], lead[1], ground.top(en, _normals(en), max(0.6, wide / 4)))
    return None if z is None else {"id": f"{run[0]['id']}", "length": float(cum[-1]), "wide": wide, "en": en, "s": s, "z": z}


def of_map(site_dir: Path, web: Path | None = None) -> dict:
    """Every bridge of one finished map."""
    from shapely import STRtree
    from shapely.geometry import LineString, Point, Polygon

    from .network import site_frame

    site_dir = Path(site_dir)
    web = Path(web or site_dir / "web")
    man = json.loads((web / "manifest.json").read_text())
    frame = site_frame(site_dir)
    osm = site_dir / "osm.geojson"
    from .osmjson import iter_features

    features = iter_features(osm) if osm.exists() else []
    ground = _Ground(site_dir, frame)
    roads, box = _roads(man, web), man.get("bbox")

    def enu(c) -> np.ndarray:
        x, y = frame.from_wgs(*np.asarray(c, float)[:, :2].T)
        return np.column_stack([np.asarray(v) for v in frame.to_enu(np.asarray(x), np.asarray(y))])

    ways, outlines, rails, paths, water = [], [], [], [], []
    for f in features:
        t, g = f["properties"], f["geometry"]
        kind = g["type"]
        if kind not in ("LineString", "Polygon", "MultiPolygon"):
            continue
        hw, rw, wet = t.get("highway"), t.get("railway"), t.get("waterway")
        if wet or t.get("natural") == "water":
            if t.get("tunnel") not in (None, "no") and kind == "LineString":
                continue
            if kind == "LineString" and wet in STREAM_M:
                if len(g["coordinates"]) > 1:
                    water.append((LineString(enu(g["coordinates"])), _num(t.get("width"), STREAM_M[wet])))
            elif kind != "LineString":
                for poly in ([g["coordinates"]] if kind == "Polygon" else g["coordinates"]):
                    if len(poly[0]) > 3:
                        p = Polygon(enu(poly[0]), [enu(h) for h in poly[1:] if len(h) > 3])
                        water.append((p if p.is_valid else p.buffer(0), 0.0))
            continue
        if t.get("man_made") == "bridge":
            ring = g["coordinates"][0] if kind == "Polygon" else g["coordinates"] if kind == "LineString" else g["coordinates"][0][0]
            if len(ring) > 3:
                p = Polygon(enu(ring))
                outlines.append((p if p.is_valid else p.buffer(0), t))
            continue
        if kind != "LineString" or len(g["coordinates"]) < 2 or not (hw or rw):
            continue
        rail = bool(rw) and rw not in NO_RAIL and not hw
        if not hw and not rail:
            continue
        if t.get("bridge") and t["bridge"] not in NOT_A_DECK:
            if rail or hw not in ("proposed", "construction", "razed", "abandoned"):
                ways.append({"c": enu(g["coordinates"]), "t": t, "id": f"w{t.get('osm_id') or f.get('id')}",
                             "kind": "rail" if rail else "path" if hw in FOOT else "drive" if hw in DRIVE else "road"})
        elif t.get("tunnel") in (None, "no") and not str(t.get("layer") or "0").startswith("-"):
            if rail:
                rails.append((LineString(enu(g["coordinates"])), 2.6 * max(1.0, _num(t.get("tracks"), 1.0)), rw))
            elif hw in FOOT or hw in DRIVE:
                paths.append((LineString(enu(g["coordinates"])), 1.6 if hw in FOOT else 2.4, hw))
    otree = STRtree([o[0] for o in outlines])
    for w in ways:  # what a bridge is made as is often said of its outline and not of the way over it
        mid = LineString(w["c"]).interpolate(0.5, normalized=True)
        w["also"] = [outlines[i][1] for i in otree.query(mid, predicate="within")]

    # --- the roads' bridges ---------------------------------------------------------------------------
    rtree = STRtree([r.line for r in roads])

    def ride(w) -> tuple[int, float, float] | None:
        """the road this way is a piece of, and from where to where along it"""
        ln = LineString(w["c"])
        at = [ln.interpolate(v) for v in np.linspace(0, ln.length, max(3, int(ln.length / 8) + 1))]
        best = None
        for i in rtree.query(ln.buffer(NEAR_M), predicate="intersects"):
            r = roads[i]
            off = [r.line.distance(p) for p in at]
            if max(off) > NEAR_M:
                continue
            a, b = r.line.project(at[0]), r.line.project(at[-1])
            if abs(b - a) < 0.8 * ln.length:
                continue
            score = float(np.mean(off)) + (0 if (r.highway or "") == w["t"].get("highway") else 1.5)
            if best is None or score < best[0]:
                best = (score, i, min(a, b), max(a, b))
        return best and best[1:]

    spans: dict[int, list] = defaultdict(list)
    loose = []
    for w in ways:
        if w["kind"] == "rail" or w["kind"] == "path":
            loose.append(w)
            continue
        on = ride(w)
        if on:
            spans[on[0]].append((on[1], on[2], w))
        elif w["kind"] == "drive":  # a road the map does not have needs no bridge
            loose.append(w)
    out = []
    for i, r in enumerate(roads):
        known = [(float(q["s_start"]), float(q["s_end"])) for q in r.structures if q.get("kind") == "bridge"]
        for a, b in _merge([*[(q[0], q[1]) for q in spans.get(i, [])], *known], JOIN_M):
            a, b = max(0.0, a), min(float(r.cum[-1]), b)
            if b - a < 2:
                continue
            mine = [q[2] for q in spans.get(i, []) if q[1] > a and q[0] < b]
            out.append({"id": f"{r.id}@{a:.0f}", "on": "road", "road": r.id, "_r": r, "s": [round(a, 1), round(b, 1)], "class": r.highway,
                        "tags": _tags_of(_mostly(mine)), "_measured": any(k[0] < b and k[1] > a for k in known)})

    # --- walks along them, and the bridges that are nobody's road -------------------------------------
    btree = STRtree([LineString(_at(q["_r"].cum, q["_r"].c[:, :2], np.linspace(*q["s"], max(2, int((q["s"][1] - q["s"][0]) / 6))))) for q in out]) if out else None
    alone = []
    for w in loose:
        ln, walk = LineString(w["c"]), None
        if w["kind"] == "path" and btree is not None:
            at = [ln.interpolate(v) for v in np.linspace(0, ln.length, max(3, int(ln.length / 6)))]
            for k in btree.query(ln.buffer(12), predicate="intersects"):
                q = out[k]
                r = q["_r"]
                s = np.array([r.line.project(p) for p in at])
                on = (s > q["s"][0] - 6) & (s < q["s"][1] + 6)
                d = np.array([r.line.distance(p) for p in at])
                # beside the paving, all along what of it is on this bridge
                # (a walk leaves its bridge at the ends: a fifth of it may be further off)
                if on.mean() < 0.6 or abs(s[-1] - s[0]) < 0.75 * ln.length or np.percentile(d[on], 80) > r.half + 6.5:
                    continue
                m = float(np.median(s))
                (x0, y0), (x1, y1) = _at(r.cum, r.c[:, :2], [max(0, m - 3), m + 3])
                p = ln.interpolate(ln.project(Point((x0 + x1) / 2, (y0 + y1) / 2)))
                right = (p.x - x0) * (y1 - y0) - (p.y - y0) * (x1 - x0) > 0
                walk = (float(d[on].mean()), q, "right" if right else "left")
                break
        if walk:
            _, q, side = walk
            q.setdefault("walk", {})[side] = max(q.get("walk", {}).get(side, 0), round(min(4.0, max(1.5, _num(w["t"].get("width"), 1.8))), 1))
            # where it is: a walk on the ground may run right under the deck, and it must not be taken for this one
            q.setdefault("walk_at", []).append([[round(float(x), 1), round(float(y), 1)] for x, y in np.asarray(w["c"])[:, :2]])
        else:
            alone.append(w)
    solved = json.loads((web / "levels.json").read_text()).get("rails", {}) if (web / "levels.json").exists() else {}
    for run in chains(alone):
        q = deck_of(run, ground, box)
        if q is None:
            continue
        kind, t = run[0]["kind"], run[0]["t"]
        if q["id"] in solved and len(solved[q["id"]]) == len(q["z"]):
            q["z"] = np.asarray(solved[q["id"]], float)  # as high as the roads it crosses leave it (levelfit.py)
        out.append({"id": q["id"], "on": "rail" if kind == "rail" else "path", "road": None, "class": t.get("railway") if kind == "rail" else t.get("highway"), "s": [0, round(q["length"], 1)],
                    "width": round(float(min(30.0, q["wide"])), 1), "tags": _tags_of(_mostly(run)), "_line": np.column_stack([q["en"], q["z"]]), "_s": q["s"]})

    # --- how high, and over what ----------------------------------------------------------------------
    rail_tree, path_tree, wet_tree = (STRtree([q[0] for q in many]) for many in (rails, paths, water))
    tops = [(LineString(q["_line"][:, :2]), q) for q in out if q["on"] == "rail"]
    top_tree = STRtree([q[0] for q in tops])
    for q in out:
        r = q.get("_r")
        if r is not None:
            a, b = q["s"]
            s = np.linspace(a, b, max(3, int((b - a) / 6) + 1))
            line = _at(r.cum, r.c, s)
            earth = ground.at("earth", line[:, :2])
            low = np.nanmedian(np.abs(line[:, 2] - earth)) < 1.0 if np.isfinite(earth).any() else False
            if not q["_measured"]:
                # a map from before bridges.py: the road lies on what the bridge is over
                out_s = [(r.cum >= a - LEAD_M) & (r.cum < a), (r.cum > b) & (r.cum <= b + LEAD_M)]
                ends = [(r.cum[m], r.c[m, 2]) for m in out_s]
                top = ground.top(line[:, :2], _normals(line[:, :2]), 2.5)
                z = deck_heights(s, ends[0], ends[1], top) if len(ends[0][0]) or len(ends[1][0]) else None
                if z is not None and (np.isfinite(top).sum() > 5 or low) and np.nanmax(z - line[:, 2]) > SAME_M:
                    line[:, 2] = z
                    q["lift"] = [[round(float(u), 1), round(float(v), 2)] for u, v in zip(s, z)]
            q["length"] = round(b - a, 1)
        else:
            line, s = q["_line"], q["_s"]
            earth = ground.at("earth", line[:, :2])
            q["length"] = q["s"][1]
        q["_line"], q["_s"], q["_earth"] = line, s, earth
    for q in out:
        r, line, s, earth = q.get("_r"), q["_line"], q["_s"], q["_earth"]
        ln = LineString(line[:, :2])
        half = r.half if r is not None else q["width"] / 2
        under = []

        def cross(other: LineString, half_other: float):
            """where the other's line passes under this one: the middle and half the length of deck it takes, for each"""
            x = ln.intersection(other)
            for p in getattr(x, "geoms", [x]):
                if p.is_empty:
                    continue
                m = p.interpolate(0.5, normalized=True) if p.geom_type == "LineString" else p
                if m.geom_type != "Point":
                    continue
                u, v = ln.project(m), other.project(m)
                d0 = np.subtract(ln.interpolate(min(ln.length, u + 2)).coords[0], ln.interpolate(max(0, u - 2)).coords[0])
                d1 = np.subtract(other.interpolate(min(other.length, v + 2)).coords[0], other.interpolate(max(0, v - 2)).coords[0])
                cos = abs(float(np.dot(d0, d1))) / max(1e-6, float(np.hypot(*d0) * np.hypot(*d1)))
                sin = max(0.25, math.sqrt(max(0.0, 1 - cos * cos)))
                yield u, v, min(60.0, half_other / sin + half * cos / sin)

        def add(kind, u, w, z=None, cls=None):
            under.append({"on": kind, "s": [round(float(s[0] + max(0.0, u - w)), 1), round(float(s[0] + min(ln.length, u + w)), 1)], **({"z": round(float(z), 1)} if z is not None and np.isfinite(z) else {}), **({"class": cls} if cls else {})})

        for i in rtree.query(ln, predicate="intersects"):
            o = roads[i]
            if o is r:
                continue
            for u, v, w in cross(o.line, o.half):
                z = float(np.interp(v, o.cum, o.c[:, 2]))
                if z < np.interp(u, s - s[0], line[:, 2]) - UNDER_M:
                    add("road", u, w, z, o.highway)
        for many, tree, kind in ((rails, rail_tree, "rail"), (paths, path_tree, "path")):
            for i in tree.query(ln, predicate="intersects"):
                for u, _, w in cross(many[i][0], many[i][1]):
                    z = float(np.interp(u, s - s[0], earth))
                    if not z > np.interp(u, s - s[0], line[:, 2]) - UNDER_M:
                        add(kind, u, w, z, many[i][2])
        for i in top_tree.query(ln, predicate="intersects"):
            o = tops[i][1]
            if o is q:
                continue
            for u, v, w in cross(tops[i][0], o["width"] / 2):
                z = float(np.interp(v, o["_s"], o["_line"][:, 2]))
                if z < np.interp(u, s - s[0], line[:, 2]) - UNDER_M:
                    add("rail", u, w, z, o["class"])
        for i in wet_tree.query(ln, predicate="intersects"):
            shape, wide = water[i]
            if wide:
                for u, _, w in cross(shape, wide / 2):
                    add("water", u, w)
            else:
                x = ln.intersection(shape)
                for p in getattr(x, "geoms", [x]):
                    if p.geom_type == "LineString" and p.length > 1:
                        u = (ln.project(Point(p.coords[0])) + ln.project(Point(p.coords[-1]))) / 2
                        add("water", u, p.length / 2)
        gap = np.clip(line[:, 2] - earth, 0, 1e3)
        q["high"] = round(float(np.nanmax(gap)), 1) if np.isfinite(gap).any() else 0.0
        # one piece of water, not one for each line and polygon of it
        wet = _merge([tuple(v["s"]) for v in under if v["on"] == "water"], 4)
        q["under"] = sorted([v for v in under if v["on"] != "water"] + [{"on": "water", "s": v} for v in wet], key=lambda v: v["s"][0])
        q["at"] = [round(float(v), 1) for v in _at(s, line[:, :2], [(s[0] + s[-1]) / 2])[0]]
        if r is None:
            q["line"] = np.round(line, 2).tolist()
    rows = []
    for q in out:
        rows.append({k: v for k, v in q.items() if not k.startswith("_") and v not in (None, {}, [])})
    rows.sort(key=lambda q: q["id"])
    return {"version": VERSION, "bridges": rows}


def bake(site_dir: Path, web: Path | None = None, out: Path | None = None) -> dict:
    """Write `bridges.json` for one map, into its web/ or into `out`."""
    web = Path(web or Path(site_dir) / "web")
    doc = of_map(site_dir, web)
    to = Path(out or web) / "bridges.json"
    to.parent.mkdir(parents=True, exist_ok=True)
    tmp = to.with_name(to.name + ".tmp")
    tmp.write_text(json.dumps(doc, separators=(",", ":"), allow_nan=False))
    tmp.replace(to)
    n = defaultdict(int)
    for q in doc["bridges"]:
        n[q["on"]] += 1
    print(f"  bridges {n['road']} of roads ({sum('lift' in q for q in doc['bridges'])} put up), {n['path']} of paths and drives, {n['rail']} of railways, {to.stat().st_size / 1e3:.0f} kB", flush=True)
    return doc
