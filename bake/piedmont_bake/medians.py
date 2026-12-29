"""
The concrete barrier between the two halves of a motorway, where OpenStreetMap does not map it.

Few are mapped: dc-beltway has 3.7 km of them. Where the halves of a motorway run level and close there is one in the
real world, so it is put there, as `kind: "jersey_barrier"` like a mapped one and with `inferred: true`. It is a guess, so it
gives way to everything that is known: a barrier, a wall or a hedge mapped in the median, grass mapped there or green in the photograph,
a bridge (its railings are its own) and a tunnel.
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np

#: from lane edge to lane edge: nearer than NARROW there is no room for one, further than WIDE it is a median of grass
NARROW_M, WIDE_M = 1.0, 8.0
#: the halves are level with each other
LEVEL_M = 1.2
#: how far they may turn from running side by side, as a cosine
ALONG = 0.97
LANE_M, STEP_M, HIGH_M = 3.66, 2.0, 0.81
#: a gap this short is closed, and a piece shorter than this is left out
GAP_M, SHORT_M = 24.0, 60.0
#: something mapped this near the middle is what stands there
KNOWN_M = 4.0
#: the photograph is green (as in closedroads.py), over this much of a piece's length to either side
GREEN, GREEN_REACH_M = 0.07, 20.0


def _lanes(r: dict) -> float:
    try:
        return max(1.0, float(r.get("lanes") or 2))
    except (TypeError, ValueError):
        return 2.0


def middles(roads: list[dict]) -> list[np.ndarray]:
    """The middle lines `[[x, y, z]]`, a point every STEP_M, of the medians a barrier could stand in."""
    from shapely import STRtree
    from shapely.geometry import LineString

    R = [r for r in roads if r.get("highway") == "motorway" and r.get("oneway") == "yes" and len(r.get("coords") or []) > 1]
    if len(R) < 2:
        return []
    C = [np.asarray([p[:3] for p in r["coords"]], float) for r in R]
    cum = [np.r_[0.0, np.cumsum(np.hypot(*np.diff(c[:, :2], axis=0).T))] for c in C]
    L = [LineString(c[:, :2]) for c in C]
    tree = STRtree(L)

    def off(r, s):  # on a bridge or in a tunnel
        spans = [q for k in ("elev_s", "under_s", "over_s") for q in r.get(k) or []] + [(q["s_start"], q["s_end"]) for q in r.get("structures") or [] if q.get("kind") == "bridge"]
        return any(a - 2 <= s <= b + 2 for a, b in spans)

    def at(i, s):
        return np.array([np.interp(s, cum[i], C[i][:, k]) for k in range(3)])

    def way(i, s):
        v = at(i, min(s + 3, cum[i][-1]))[:2] - at(i, max(s - 3, 0.0))[:2]
        return v / max(math.hypot(*v), 1e-9)

    def partner(i, s):
        """(the half beside it on its left, metres along that, metres between their lines)"""
        p, d, best = at(i, s), way(i, s), None
        from shapely.geometry import Point

        q = Point(p[:2])
        for j in tree.query(q.buffer(WIDE_M + 12 * LANE_M)):
            j = int(j)
            if j == i:
                continue
            t = L[j].project(q)
            if not 0 < t < cum[j][-1]:
                continue
            o = at(j, t)
            v = o[:2] - p[:2]
            w = math.hypot(*v)
            # to its left: right-hand traffic; and the other way about where all drive on the left
            if w > 1 and np.dot(d, way(j, t)) < -ALONG and (best is None or w < best[2]):
                best = (j, t, w, d[0] * v[1] - d[1] * v[0])
        return best

    out = []
    for i, r in enumerate(R):
        run: list = []
        for s in np.arange(0.0, cum[i][-1], STEP_M):
            b = partner(i, s)
            ok = None
            if b is not None and b[3] > 0:
                j, t, w, _ = b
                # each pair once; and the two must mean each other
                back = partner(j, t)
                a, z = at(i, s), at(j, t)
                gap = w - (_lanes(r) + _lanes(R[j])) * LANE_M / 2
                if back is not None and back[0] == i and i < j and NARROW_M <= gap <= WIDE_M and abs(a[2] - z[2]) <= LEVEL_M and not off(r, s) and not off(R[j], t):
                    v = (z[:2] - a[:2]) / w
                    m = a[:2] + v * (_lanes(r) * LANE_M / 2 + gap / 2)
                    ok = [m[0], m[1], (a[2] + z[2]) / 2]
            run.append(ok)
        out += _pieces(run)
    return out


def _pieces(run: list) -> list[np.ndarray]:
    """The stretches of a row of points and Nones: short gaps closed, short stretches dropped."""
    have = [k for k, p in enumerate(run) if p is not None]
    out, here = [], []
    for k in have:
        if here and (k - here[-1]) * STEP_M > GAP_M:
            out.append(here)
            here = []
        here.append(k)
    if here:
        out.append(here)
    lines = []
    for ks in out:
        if (ks[-1] - ks[0]) * STEP_M < SHORT_M:
            continue
        p = np.array([run[k] for k in ks], float)
        lines.append(np.column_stack([np.interp(np.arange(ks[0], ks[-1] + 1), ks, p[:, c]) for c in range(3)]))
    return lines


def _utm(frame, pts: np.ndarray) -> np.ndarray:
    """Site metres back to the survey's: `Frame.to_enu` turned round, which is a turn by a degree and next to no stretch."""
    out = np.asarray(pts, float)[:, :2] + np.asarray(frame.origin)
    for _ in range(6):
        out = out + np.asarray(pts, float)[:, :2] - np.column_stack(frame.to_enu(out[:, 0], out[:, 1]))
    return out


def _green(site_dir: Path, frame, pts: np.ndarray) -> np.ndarray:
    """Is the photograph green round each point? Taken as the middle of what is seen a little way along, so that no car counts."""
    from .closedroads import Ground

    ground = Ground(site_dir)
    if "photo" not in ground.src:
        return np.zeros(len(pts), bool)
    rgb = ground._at("photo", _utm(frame, pts), 3)
    total = rgb.sum(axis=1)
    g = np.where(total > 0, (2 * rgb[:, 1] - rgb[:, 0] - rgb[:, 2]) / np.maximum(total, 1), np.nan)
    n = int(GREEN_REACH_M / STEP_M)
    wide = np.pad(g, n, mode="edge")
    return np.nan_to_num(np.nanmedian(np.lib.stride_tricks.sliding_window_view(wide, 2 * n + 1), axis=1)) > GREEN


def barriers(roads: list[dict], mapped: list[dict], grass: list, green=None) -> list[dict]:
    """The barriers to add. `grass`: polygons in site metres; `green(points)`: where the photograph is green."""
    from shapely import STRtree
    from shapely.geometry import LineString, Point

    known = [LineString([p[:2] for p in b["coords"]]) for b in mapped if len(b.get("coords") or []) > 1]
    tree, lawns = STRtree(known) if known else None, STRtree(grass) if grass else None
    out = []
    for line in middles(roads):
        bad = green(line) if green is not None else np.zeros(len(line), bool)
        run = []
        for p, no in zip(line, bad):
            q = Point(p[:2])
            no = bool(no) or (tree is not None and len(tree.query(q, predicate="dwithin", distance=KNOWN_M)) > 0) or (lawns is not None and len(lawns.query(q, predicate="within")) > 0)
            run.append(None if no else p.tolist())
        for piece in _pieces(run):
            out.append({"kind": "jersey_barrier", "height_m": HIGH_M, "material": "concrete", "inferred": True, "coords": [[round(float(v), 2) for v in p] for p in piece]})
    return out


def _grass(site_dir: Path, frame) -> list:
    """What is mapped as grass, in site metres."""
    import json

    from shapely.geometry import shape
    from shapely.ops import transform

    p = Path(site_dir) / "osm.geojson"
    if not p.exists():
        return []
    out = []
    for f in json.loads(p.read_text())["features"]:
        t, g = f["properties"], f["geometry"]
        if g["type"] in ("Polygon", "MultiPolygon") and (t.get("landuse") in ("grass", "meadow", "greenfield") or t.get("natural") in ("grassland", "scrub", "wood") or t.get("landcover") == "grass"):
            poly = transform(lambda x, y, z=None: frame.to_enu(*frame.from_wgs(np.asarray(x), np.asarray(y))), shape(g)).buffer(0)
            if not poly.is_empty:
                out.append(poly)
    return out


def bake(out: dict, site_dir: Path, frame) -> int:
    """Add them to a manifest's `barriers`, once the heights of the roads are known. Says how many metres."""
    mine = [b for b in out.get("barriers") or [] if not b.get("inferred")]
    spine = out.get("spine") or {}
    tags = (spine.get("segments") or [{}])[0].get("tags") or {}
    roads = [*(out.get("branches") or []), {**spine, **{k: tags.get(k) for k in ("highway", "oneway", "lanes")}, "structures": out.get("structures") or []}]
    more = barriers(roads, mine, _grass(site_dir, frame), lambda p: _green(site_dir, frame, p))
    out["barriers"] = mine + more
    long = sum(math.dist(a[:2], b[:2]) for q in more for a, b in zip(q["coords"], q["coords"][1:]))
    print(f"  median  {len(more)} concrete barriers between the halves of motorways, {long / 1000:.1f} km, that nobody mapped", flush=True)
    return round(long)
