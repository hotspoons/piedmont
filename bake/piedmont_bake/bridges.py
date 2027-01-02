"""
The height of a road where the map says it is on a BRIDGE.

A road's profile is the bare earth under its line, and the bare earth has no bridges in it. `lidar.profile`
finds a deck where the survey labelled one (class 17) or where the ground drops away for a few dozen metres;
a long bridge nobody labelled stayed on the bed of the river. The Woodrow Wilson Bridge, 1.7 km, was one, and
on the Capital Beltway's map 3 285 ways are tagged as bridges.

So the map's own `bridge` tag says WHERE, and the measured surface (the lidar's first returns, `dsm`) says HOW
HIGH. The surface also has lorries, trusses and other roads' decks in it, so a reading counts only if a road
could have got there from the two ends, and then only if it agrees with the readings along the road from it.
Where the survey has nothing (a hole over water, or no lidar at all) the deck runs evenly from what is known
on one side to what is known on the other.

It works on what a finished bake keeps, so an export is enough to put it right: no points are read again.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np

#: a `bridge` that is no deck for a road to stand on
NOT_A_DECK = {"no", "boardwalk", "low_water_crossing", "abandoned", "proposed", "razed"}
#: how far the way may lie from the road's line, metres: they are the same line before it is smoothed
ON_LINE_M = 2.5
#: the steepest a deck climbs from its end, and how far off that a reading may be
GRADE_MAX, SLACK_M = 0.08, 1.2
#: how far below the straight line between its ends a deck may be, a metre from the nearer of them
SAG = 0.02
#: two bridges closer together than this are one: the slab between them is no ground either
JOIN_M = 14.0
#: how much of the road past each end takes part, so that the deck meets it without a step
LEAD_M = 40.0
#: a deck this near the profile is there already
SAME_M = 0.6


#: past the paving: the parapet, and the metre or two a raster smears an edge over
EDGE_M = 2.5


def _num(v, d):
    try:
        return float(str(v).split(";")[0].split()[0])
    except (ValueError, IndexError):
        return d


def half_width(t: dict) -> float:
    """From a bridge's line to the edge of its deck, metres, by its tags."""
    if t.get("railway"):
        return 2.5 * max(1.0, _num(t.get("tracks"), 1.0))
    if t["highway"] in ("footway", "path", "cycleway", "pedestrian", "steps", "bridleway", "track"):
        return max(1.5, _num(t.get("width"), 3.0) / 2)
    big = t["highway"].split("_")[0] in ("motorway", "trunk")
    lanes = _num(t.get("lanes"), 1.0 if t["highway"].endswith("_link") else 3.0 if big else 2.0)
    return max(_num(t.get("width"), 0.0), lanes * 3.6) / 2 + (3.0 if big else 1.5)


def decks(site_dir: Path, frame) -> list:
    """The ground every mapped bridge covers, whoever crosses it: nothing grows there, however high the survey found it to be."""
    from shapely.geometry import LineString, Polygon

    from .osmjson import iter_features

    out, p = [], Path(site_dir) / "osm.geojson"
    for f in iter_features(p) if p.exists() else []:
        t, g = f["properties"], f["geometry"]
        area = t.get("man_made") == "bridge"
        if not area and not (t.get("bridge") and t["bridge"] not in NOT_A_DECK and (t.get("highway") or t.get("railway"))):
            continue
        c = g["coordinates"][0] if g["type"] == "Polygon" else g["coordinates"] if g["type"] == "LineString" else []
        if len(c) < 2:
            continue
        pts = np.column_stack(frame.from_wgs(*np.asarray(c, float)[:, :2].T))
        if g["type"] == "Polygon" or (area and len(c) > 3 and c[0] == c[-1]):
            out.append(Polygon(pts).buffer(EDGE_M))
        elif not area:
            out.append(LineString(pts).buffer(half_width(t) + EDGE_M, cap_style="flat"))
    return [q for q in out if not q.is_empty]


def _local_line(s0, s, z, w, sigma):
    """A straight line fitted about each of `s0` to (s, z), weighted by a bell of `sigma` metres."""
    out = np.empty(len(s0))
    for k in range(0, len(s0), 256):
        d = s[None, :] - s0[k:k + 256, None]
        g = np.exp(-0.5 * (d / sigma) ** 2) * w[None, :] + 1e-12 * np.exp(-np.abs(d) / 200.0)
        m0, m1, m2 = g.sum(1), (g * d).sum(1), (g * d * d).sum(1)
        t0, t1 = (g * z).sum(1), (g * d * z).sum(1)
        det = m0 * m2 - m1 * m1
        flat = det < 1e-6 * m0 * m0 * sigma * sigma
        out[k:k + 256] = np.where(flat, t0 / m0, (m2 * t0 - m1 * t1) / np.where(flat, 1.0, det))
    return out


def _drivable(s, z):
    """The most readings one road could have run through: no step between any two next to each other in it. Which ones, as a mask."""
    n = len(s)
    best, prev = np.ones(n, int), np.full(n, -1)
    for i in range(1, n):
        ds = s[i] - s[:i]
        can = np.abs(z[i] - z[:i]) <= 0.09 * ds + 0.15
        if can.any():
            j = int(np.argmax(np.where(can, best[:i] * 1e6 - ds, -1)))  # the longest, and of those the nearest
            best[i], prev[i] = best[j] + 1, j
    keep, i = np.zeros(n, bool), int(np.argmax(best))
    while i >= 0:
        keep[i] = True
        i = prev[i]
    return keep


#: a deck with nothing measured stands this far over the ground it crosses
CLEAR_M = 5.5


def deck_over(s, before, after, earth, reading):
    """
    A deck where the survey has no surface left. It runs from one end to the other, and it is raised only as far as
    the ground in the middle of the span needs. Setting every station to the earth under it plus a clearance follows
    a creek down, and Pennsylvania Avenue's bridge over Rock Creek was laid on the parkway that way.
    """
    earth = np.asarray(earth, float)
    line = deck_heights(s, before, after, reading)
    if line is None:
        if not np.isfinite(earth).any():
            return None
        line = np.where(np.isfinite(earth), earth + CLEAR_M, np.nan)
    n = len(earth)
    mid = earth[n // 4 : max(n // 4 + 1, (3 * n) // 4)] if n else earth
    if np.isfinite(mid).any() and np.isfinite(line).any():
        need = float(np.nanmax(mid)) + CLEAR_M
        line = np.where(np.isfinite(line) & (line < need), need, line)
    return line


def deck_heights(s, before, after, reading):
    """
    The deck's height at each of `s` (metres along the road, even steps), or None when nothing is known.

    `before` and `after`: ([s…], [z…]) of the road on solid ground at either end, empty where the road ends on
    the bridge. `reading`: the measured surface at `s`, NaN for none.
    """
    s, r = np.asarray(s, float), np.asarray(reading, float).copy()
    ends = [(np.asarray(e[0], float), np.asarray(e[1], float)) for e in (before, after)]
    near = [(e[0][-1 if i == 0 else 0], float(np.median(e[1][-5:] if i == 0 else e[1][:5]))) for i, e in enumerate(ends) if len(e[0])]
    for at, z in near:
        d = np.abs(s - at) * GRADE_MAX + SLACK_M
        r[(r > z + d) | (r < z - d)] = np.nan
    if len(near) == 2:  # a deck hangs little below the line between its ends; what does is the ground under it
        (a, za), (b, zb) = near
        r[r < np.interp(s, [a, b], [za, zb]) - SLACK_M - SAG * np.minimum(s - a, b - s).clip(0)] = np.nan
    ok = np.isfinite(r)
    # what stands on the deck, or crosses over it, is not the deck
    if ok.any():
        ok[np.flatnonzero(ok)[~_drivable(s[ok], r[ok])]] = False
    for off in (1.8, 1.0, 0.6):
        if ok.sum() < 6:
            break
        fit = _local_line(s[ok], s[ok], r[ok], np.ones(int(ok.sum())), 30.0)
        ok[np.flatnonzero(ok)[np.abs(r[ok] - fit) > off]] = False
    if ok.sum() < 6:
        ok[:] = False
    ks = np.concatenate([ends[0][0], s[ok], ends[1][0]])
    kz = np.concatenate([ends[0][1], r[ok], ends[1][1]])
    if len(ks) == 0:
        return None
    # an even grade over what was not measured, then the whole of it as smooth as a road is
    grid = np.concatenate([ends[0][0], s, ends[1][0]])
    even = np.interp(grid, ks, kz)
    return _local_line(s, grid, even, np.ones(len(grid)), 9.0)


class Bridges:
    """Every bridge a road is on, of one site."""

    def __init__(self, site_dir: Path, frame):
        from shapely import STRtree
        from shapely.geometry import LineString

        self.dir, self.ways, self.layers, self.tubes = Path(site_dir), [], [], []
        from .osmjson import iter_features

        p = self.dir / "osm.geojson"
        for f in iter_features(p) if p.exists() else []:
            t, g = f["properties"], f["geometry"]
            if not (t.get("highway") and g["type"] == "LineString" and len(g["coordinates"]) > 1):
                continue
            if t.get("bridge") and t["bridge"] not in NOT_A_DECK:
                x, y = frame.from_wgs(*np.asarray(g["coordinates"], float)[:, :2].T)
                self.ways.append(LineString(np.column_stack([x, y])))
                try:
                    self.layers.append(int(float(t.get("layer") or 0)))
                except (TypeError, ValueError):
                    self.layers.append(0)
            if t.get("tunnel") not in (None, "no", "culvert", "building_passage"):
                x, y = frame.from_wgs(*np.asarray(g["coordinates"], float)[:, :2].T)
                self.tubes.append(LineString(np.column_stack([x, y])))
        self.tree = STRtree(self.ways)
        self.tube_tree = STRtree(self.tubes) if self.tubes else None
        self.src = None
        for name in ("lidar/dsm.vrt", "lidar/dsm.tif"):
            if (self.dir / name).exists():
                import rasterio

                self.src = rasterio.open(self.dir / name)
                break

    def spans(self, line) -> list[tuple[float, float]]:
        """The stretches of a road's line (metres along it) that are bridges, in order."""
        from shapely.geometry import Point

        out = []
        for i in self.tree.query(line.buffer(ON_LINE_M), predicate="intersects"):
            w = self.ways[i]
            n = max(2, int(w.length / 5) + 1)
            pts = [w.interpolate(v) for v in np.linspace(0, w.length, n)]
            if max(line.distance(p) for p in pts) > ON_LINE_M:
                continue  # it crosses, or runs beside
            at = [line.project(p) for p in (Point(w.coords[0]), Point(w.coords[-1]))]
            if abs(at[1] - at[0]) > 0.8 * w.length:
                out.append((min(at), max(at)))
        merged: list[list[float]] = []
        for a, b in sorted(out):
            if merged and a - merged[-1][1] < JOIN_M:
                merged[-1][1] = max(b, merged[-1][1])
            else:
                merged.append([a, b])
        return [(a, b) for a, b in merged if b - a > 2]

    def tube_spans(self, line) -> list[tuple[float, float]]:
        """The stretches of a road's line that the map calls a tunnel."""
        from shapely.geometry import Point

        if self.tube_tree is None:
            return []
        out = []
        for i in self.tube_tree.query(line.buffer(ON_LINE_M), predicate="intersects"):
            w = self.tubes[i]
            n = max(2, int(w.length / 5) + 1)
            pts = [w.interpolate(v) for v in np.linspace(0, w.length, n)]
            if max(line.distance(p) for p in pts) > ON_LINE_M:
                continue
            at = [line.project(p) for p in (Point(w.coords[0]), Point(w.coords[-1]))]
            if abs(at[1] - at[0]) > 0.8 * w.length:
                out.append((min(at), max(at)))
        return out

    def under_earth(self, line, s) -> np.ndarray:
        """Stations of a tunnel: the bare earth is the ground over the road, and the road stays under it."""
        s = np.asarray(s, float)
        on = np.zeros(len(s), bool)
        for a, b in self.tube_spans(line):
            on |= (s >= a - 0.5) & (s <= b + 0.5)
        return on

    def layer_of(self, line, a: float, b: float) -> int:
        """The highest OSM layer of a bridge way this span is on. 0 when the map does not say it is above."""
        from shapely.geometry import Point

        mid = line.interpolate((a + b) / 2)
        best = 0
        for i in self.tree.query(mid.buffer(ON_LINE_M), predicate="intersects"):
            if self.ways[i].distance(Point(mid)) <= ON_LINE_M:
                best = max(best, self.layers[i])
        return best

    def surface(self, xy, normal):
        """The measured surface under each point: the middle of five readings across the lane."""
        if self.src is None:
            return np.full(len(xy), np.nan)
        across = np.array([-2.5, -1.25, 0.0, 1.25, 2.5])
        q = (xy[:, None, :] + normal[:, None, :] * across[None, :, None]).reshape(-1, 2)
        z = np.fromiter((v[0] for v in self.src.sample(q)), float, len(q)).reshape(len(xy), -1)
        z[z < -9000] = np.nan
        many = np.isfinite(z).sum(1) >= 3
        out = np.full(len(xy), np.nan)
        if many.any():
            out[many] = np.nanmedian(z[many], axis=1)
        return out

    def earth(self, xy, else_z):
        """The bare earth under each point."""
        from .export import sample_earth

        z = sample_earth(self.dir / "dem_1m.tif", xy)
        return np.where(np.isfinite(z), z, else_z)

    def grounded_ends(self, line, s, z):
        """((x, y), height) of each end of a road that is not on a bridge: what a road that ends ON one, there, can go by."""
        from .export import lift_to_dem

        spans, z, out = self.spans(line), np.asarray(z, float), []
        for at, k in ((0.0, 0), (line.length, -1)):
            if np.isfinite(z[k]) and not any(a - 1 <= at <= b + 1 for a, b in spans):
                xy = line.coords[k][:2]
                out.append((xy, float(lift_to_dem(np.array([z[k]]), np.array([xy]), self.dir / "dem_1m.tif")[0])))
        return out

    def lift(self, line, s, z, ends=(None, None)) -> tuple[np.ndarray, list[dict]]:
        """
        A road's profile (`z` at `s` along `line`) with its bridges put up, and a record of each. `ends`: how high
        the road's own first and last points are known to be from the roads that go on from there, or None.
        """
        from .export import lift_to_dem

        s, z = np.asarray(s, float), np.asarray(z, float).copy()
        spans, records = self.spans(line), []
        if not spans:
            return z, records
        # some of a road can have no profile, or a flat one, past the edge of what was surveyed with it: it is on the ground there
        z = lift_to_dem(z, np.array([line.interpolate(v).coords[0][:2] for v in s]), self.dir / "dem_1m.tif", self.under_earth(line, s))
        solid = np.isfinite(z)
        for a, b in spans:
            solid &= (s < a) | (s > b)
        for a, b in spans:
            on = (s >= a) & (s <= b)
            if on.sum() < 2:
                continue
            lead, tail = solid & (s < a) & (s >= a - LEAD_M), solid & (s > b) & (s <= b + LEAD_M)
            xy = np.array([line.interpolate(v).coords[0][:2] for v in s[on]])
            d = np.gradient(xy, axis=0)
            d /= np.maximum(np.hypot(*d.T), 1e-9)[:, None]
            before, after = (s[lead], z[lead]), (s[tail], z[tail])
            if not lead.any() and ends[0] is not None and a < 5:
                before = ([s[0] - 1.0], [ends[0]])
            if not tail.any() and ends[1] is not None and b > line.length - 5:
                after = ([s[-1] + 1.0], [ends[1]])
            reading = self.surface(xy, np.column_stack([-d[:, 1], d[:, 0]]))
            if not np.isfinite(reading).any():
                # No surface left to measure: a pruned map has thrown the lidar away. The ends are on the
                # ground again, so a straight deck between them would lie on the road or the water under it.
                # A short span that already stands a deck's height keeps that height; one held tens of metres
                # up by the old fill is put at a road's clearance instead.
                earth = self.earth(xy, z[on])
                stand = float(np.nanmedian(z[on] - earth))
                if stand > 12.0 or (stand < 3.0 and self.layer_of(line, a, b) >= 1):
                    # No surface: a span held tens of metres up, or one put back on the earth, is a deck again.
                    # The deck runs between its ends and clears the ground in the middle. The earth under a
                    # bridge over a creek is the creek, and a deck set to that earth at every station dives into it.
                    deck = deck_over(s[on], before, after, earth, reading)
                elif stand >= 3.0:
                    deck = z[on].copy()
                else:
                    deck = deck_heights(s[on], before, after, reading)
            else:
                deck = deck_heights(s[on], before, after, reading)
            if deck is None:
                continue
            if not np.max(np.abs(deck - z[on])) <= SAME_M:
                z[on] = deck
            records.append({
                "kind": "bridge", "source": "osm+surface", "s_start": round(float(a), 1), "s_end": round(float(b), 1), "length_m": round(float(b - a), 1),
                "deck_z_min": round(float(deck.min()), 2), "deck_z_max": round(float(deck.max()), 2), "clearance_m": None,
                "height_above_ground_m": round(float(np.median(np.clip(deck - self.earth(xy, deck), 0, 1e3))), 2),
            })
        return z, records


_kept: dict = {}


def of_site(site_dir: Path, frame) -> Bridges:
    """The site's bridges, read once an export."""
    p = Path(site_dir) / "osm.geojson"
    key = (str(site_dir), p.stat().st_mtime if p.exists() else 0)
    if key not in _kept:
        _kept.clear()
        _kept[key] = Bridges(site_dir, frame)
    return _kept[key]


def with_records(structures: list[dict] | None, mine: list[dict]) -> list[dict]:
    """The survey's own structures and these: a bridge both know is the survey's, and nothing 'crosses over' a road from its own deck."""
    old = list(structures or [])
    out = [r for r in old if not (r.get("kind") in ("gantry", "overpass") and any(m["s_start"] - 2 <= r["s_start"] and r["s_end"] <= m["s_end"] + 2 and (r.get("deck_z_min") is None or r["deck_z_min"] < m["deck_z_max"] + 3) for m in mine))]
    out += [m for m in mine if not any(r.get("kind") == "bridge" and r["s_start"] <= m["s_start"] + 6 and r["s_end"] >= m["s_end"] - 6 for r in old)]
    return sorted(out, key=lambda r: r["s_start"])
