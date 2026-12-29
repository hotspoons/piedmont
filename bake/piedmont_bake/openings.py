"""
Whether a car gets through every junction of a finished map: nothing solid may stand across a lane.

    python -m piedmont_bake openings <slug|all> [--new DIR] [--show 20]

A deck has a parapet along both edges, and it is open only where ANOTHER deck goes on beside it at the same height. A street
on the ground that joins a deck met the wall of it: at Traditions Boulevard in Bowie a bank four metres high was called a
bridge, and its parapet closed the two streets that join there. Here the parapets are laid out as the game lays them
(`bridge.rs`, `bridgework.rs`), and the walls and barriers of the map with them, and every lane is followed from every
junction for `REACH_M`. It reads only.
"""
from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

import numpy as np

#: a lane is followed so far from its junction
REACH_M = 25.0
#: a junction is where three or more ways leave: where two pieces of one road meet nobody joins
ARMS = 3
#: this near an end of a road is its end
END_M = 3.0
#: as the game has them (bridge.rs): a bridge of the map is a deck from this height, runs nearer than this are one, one that
#: all but reaches the end of its road goes to it, and how far out of the paving the parapet stands
HIGH_M, GAP_M, TO_END_M, OUT_M = 3.0, 12.0, 6.0, 0.35
#: between two decks nearer in height than this there is no wall
LEVEL_M = 1.2
#: from where to where over its road a car would hit something
CAR_M = (0.25, 1.4)
#: a drive or a path joins a road where it ends this near to the middle of it: they share a point in the map
ON_LINE_M = 1.5
#: how high a wall stands over its deck, and how deep the deck is
WALL_M, SLAB_M = 0.85, 0.4


def arms(junctions: dict[object, list[tuple[int, float]]], long) -> dict[object, list[tuple[int, float]]]:
    """Of `{node: [(road, metres along it)]}` the nodes where streets join: three ways or more leave there. `long(road)`: its length."""
    out = {}
    for n, l in junctions.items():
        at = {(i, round(s / END_M)): (i, s) for i, s in l}.values()
        if sum(1 if s < END_M or s > long(i) - END_M else 2 for i, s in at) >= ARMS:
            out[n] = list(at)
    return out


def decks(r: dict, said: list[dict], long: float) -> list[tuple[float, float]]:
    """From where to where a road is a deck, as the game has it. `r`: the road in the manifest; `said`: its bridges in bridges.json."""
    runs = sorted([(float(a), float(b)) for a, b in r.get("elev_s") or [] if b - a > 4] + [tuple(map(float, q["s"])) for q in said if ((q.get("high") or 0) >= HIGH_M or q.get("lift")) and q["s"][1] - q["s"][0] > 4])
    out: list[list[float]] = []
    for a, b in runs:
        if out and a < out[-1][1] + GAP_M:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return [(0.0 if a < TO_END_M else a, long if b > long - TO_END_M else min(b, long)) for a, b in out]


def loose_ends(man: dict) -> list[tuple[str, np.ndarray]]:
    """The drives and paths of a map as (kind, points), each once from either end: the point first where it may join a road."""
    out = []
    for k in ("driveways", "stubs", "trails", "sidewalks"):
        for q in man.get(k) or []:
            c = [[p[0], p[1], p[2] if len(p) > 2 and p[2] is not None else np.nan] for p in q.get("coords") or []]
            if len(c) > 1:
                p = np.asarray(c, float)
                out += [(k, p), (k, p[::-1])]
    return out


def _line(r, s: np.ndarray, off: float = 0.0) -> np.ndarray:
    """(x, y, z) at metres `s` along a road, `off` to the right of it"""
    s = np.asarray(s, float)
    p = np.column_stack([np.interp(s, r.cum, r.c[:, k]) for k in range(3)])
    a, b = np.clip(s - 1.0, 0, r.cum[-1]), np.clip(s + 1.0, 0, r.cum[-1])
    d = np.column_stack([np.interp(b, r.cum, r.c[:, k]) - np.interp(a, r.cum, r.c[:, k]) for k in (0, 1)])
    d /= np.maximum(1e-9, np.hypot(d[:, 0], d[:, 1]))[:, None]
    p[:, 0] += d[:, 1] * off
    p[:, 1] -= d[:, 0] * off
    return p


def audit(site_dir: Path, web: Path | None = None) -> dict:
    """`look` at a map as it lies on the disk."""
    from . import export

    web = Path(web or Path(site_dir) / "web")
    man = json.loads((web / "manifest.json").read_text())
    if (vt := man.get("vt") or {}).get("dir"):
        rest = export._load_tiled(web, vt)
        man.update({k: rest[k] for k in ("branches", "driveways", "stubs", "trails", "sidewalks") if not man.get(k) and rest.get(k)})
    return look(man, web)


def look(man: dict, web: Path) -> dict:
    """
    `{"junctions", "lanes", "decks", "shut": [{"id", "name", "at", "by", "of", "node"}], "drives": [...]}`: the lanes
    something stands across, and the drives and paths a parapet closes, with why there is one (`said`: the map calls it a bridge).
    """
    from scipy.spatial import cKDTree
    from shapely import STRtree
    from shapely.geometry import LineString

    from .bridgedoc import _roads

    roads = [r for r in _roads(man, web) if len(r.c) > 1 and np.isfinite(r.c[:, 2]).all()]
    of = defaultdict(list)
    if (web / "bridges.json").exists():
        for q in json.loads((web / "bridges.json").read_text())["bridges"]:
            if q.get("on") == "road" and q.get("road"):
                of[q["road"]].append(q)
    rec = [(man.get("spine") or {}) if r.id == "spine" else r.src for r in roads]

    # --- the parapets: a piece every five metres, and those with another deck beside them left out
    cuts, walls = [], []
    for i, r in enumerate(roads):
        for a, b in decks(rec[i], of.get(r.id, []), float(r.cum[-1])):
            s = np.linspace(a, b, max(2, int(np.ceil((b - a) / 5.0)) + 1))
            cuts.append((i, s, of.get(r.id, [])))
    mid = [(_line(roads[i], np.arange(s[0], s[-1] + 0.5, 1.0)), roads[i].half, i) for i, s, _ in cuts]
    if mid:
        p, own = np.vstack([m[0] for m in mid]), np.repeat([m[2] for m in mid], [len(m[0]) for m in mid])
        half = np.repeat([m[1] for m in mid], [len(m[0]) for m in mid])
        tree, most = cKDTree(p[:, :2]), float(half.max()) + 1.0

        def beside(q, i) -> bool:
            k = np.asarray(tree.query_ball_point(q[:2], most), int)
            k = k[own[k] != i]
            return bool(len(k) and ((np.hypot(p[k, 0] - q[0], p[k, 1] - q[1]) < half[k] + 0.6) & (np.abs(p[k, 2] - q[2]) < LEVEL_M)).any())

        for i, s, recs in cuts:
            for side, name in ((-1, "left"), (1, "right")):
                w = max([float((q.get("walk") or {}).get(name) or 0) for q in recs if q["s"][0] < s[-1] and q["s"][1] > s[0]], default=0.0)
                l = _line(roads[i], s, side * (roads[i].half + (0.3 + w if w else OUT_M)))
                l[:, 2] = np.interp(s, roads[i].cum, roads[i].c[:, 2])
                shut = [not beside(q, i) for q in l]
                walls += [("parapet", roads[i].id, l[k], l[k + 1], WALL_M) for k in range(len(l) - 1) if shut[k] and shut[k + 1]]
    for q in man.get("walls") or []:
        walls += [("retaining wall", None, np.array([*a[:2], a[2]]), np.array([*b[:2], b[2]]), max(a[3] - a[2], 0.5)) for a, b in zip(q["pts"], q["pts"][1:])]

    # --- the lanes
    nodes = defaultdict(list)
    for i, r in enumerate(roads):
        for j in (man.get("junctions") if r.id == "spine" else r.src.get("junctions")) or []:
            if j.get("node") is not None and j.get("s") is not None:
                nodes[j["node"]].append((i, min(max(float(j["s"]), 0.0), float(r.cum[-1]))))
    joins = arms(nodes, lambda i: float(roads[i].cum[-1]))
    tree = STRtree([LineString([a[:2], b[:2]]) for _, _, a, b, _ in walls]) if walls else None
    shut, lanes = [], 0
    for n, l in joins.items():
        for i, s0 in l:
            r = roads[i]
            one = r.id == "spine" or str(rec[i].get("oneway")).lower() in ("yes", "true", "1", "-1")
            for way in (-1, 1):
                to = float(np.clip(s0 + way * REACH_M, 0, r.cum[-1]))
                if abs(to - s0) < 2:
                    continue
                s = np.linspace(s0, to, max(2, int(abs(to - s0) / 2.5) + 1))
                hit = None
                for off in ((0.0,) if one else (-r.half / 2, r.half / 2)):
                    lanes += 1
                    if tree is None or hit:
                        continue
                    c = _line(r, s, off)
                    ln = LineString(c[:, :2])
                    for k in tree.query(ln, predicate="crosses"):
                        what, whose, a, b, high = walls[int(k)]
                        x = ln.intersection(LineString([a[:2], b[:2]])).centroid
                        u = float(np.hypot(x.x - a[0], x.y - a[1]) / max(1e-9, np.hypot(*(b - a)[:2])))
                        z, road = float(a[2] + (b[2] - a[2]) * u), float(c[int(np.hypot(c[:, 0] - x.x, c[:, 1] - x.y).argmin()), 2])
                        if z - SLAB_M < road + CAR_M[1] and z + high > road + CAR_M[0]:
                            hit = {"id": r.id, "name": r.name, "at": [round(x.x, 1), round(x.y, 1)], "by": what, "of": whose, "node": n}
                            break
                if hit and not any(q["id"] == hit["id"] and np.hypot(q["at"][0] - hit["at"][0], q["at"][1] - hit["at"][1]) < 8 for q in shut[-12:]):
                    shut.append(hit)
    # --- the drives and paths that end on a deck: they lie on the bare earth, so the parapet of that deck counts at any height
    drives, wall_of = [], defaultdict(list)
    for k, w in enumerate(walls):
        if w[0] == "parapet":
            wall_of[w[1]].append(k)
    if mid and wall_of:
        flat = cKDTree(p[:, :2])
        for kind, c in loose_ends(man):
            d, k = flat.query(c[0, :2])
            r = roads[own[k]]
            if d > ON_LINE_M or r.id not in wall_of:
                continue
            ln = LineString(c[:, :2])
            for h in wall_of[r.id]:
                a, b = walls[h][2], walls[h][3]
                x = ln.intersection(LineString([a[:2], b[:2]]))
                if x.is_empty or np.hypot(x.centroid.x - c[0, 0], x.centroid.y - c[0, 1]) > REACH_M:
                    continue
                q = {"kind": kind, "of": r.id, "name": r.name, "at": [round(x.centroid.x, 1), round(x.centroid.y, 1)],
                     "said": any(v.get("kind") == "bridge" for v in ((man if r.id == "spine" else r.src).get("structures") or []) if v["s_start"] - 6 <= r.line.project(x.centroid) <= v["s_end"] + 6)}
                if not any(o["of"] == q["of"] and np.hypot(o["at"][0] - q["at"][0], o["at"][1] - q["at"][1]) < 3 for o in drives):
                    drives.append(q)
                break
    return {"junctions": len(joins), "lanes": lanes, "decks": len(cuts), "shut": shut, "drives": drives}


def fault(found: dict) -> str | None:
    """why this map may not go live, or None"""
    return f"something solid stands across {len(found['shut'])} streets where they join another" if found["shut"] else None


def clear_walls(man: dict) -> int:
    """Takes out of the map's retaining walls what stands on the paving of a road, in place. How many pieces. What stands under a bridge stays."""
    from shapely import STRtree
    from shapely.geometry import LineString

    from .bridgedoc import road_half

    if not man.get("walls"):
        return 0
    roads = [r for r in man.get("branches") or [] if len(r.get("coords") or []) > 1]
    pts = [r["coords"] for r in roads]
    lines, half = [LineString([c[:2] for c in r["coords"]]) for r in roads], [road_half(r.get("highway"), r.get("lanes"), r.get("oneway")) for r in roads]
    if len((man.get("spine") or {}).get("coords") or []) > 1:
        t = ((man["spine"].get("segments") or [{}])[0].get("tags")) or {}
        pts.append(man["spine"]["coords"])
        lines.append(LineString([c[:2] for c in man["spine"]["coords"]]))
        half.append(road_half(t.get("highway"), t.get("lanes"), t.get("oneway")))
    tree, most = STRtree(lines), max(half, default=0.0) + 0.5
    out, gone = [], 0

    def on(k: int, piece, a, b) -> bool:
        if lines[k].distance(piece) >= half[k] + 0.5:
            return False
        c = np.asarray(pts[k], float)
        if c.shape[1] < 3:
            return True
        m = np.asarray(piece.centroid.coords[0])
        z = c[int(np.hypot(c[:, 0] - m[0], c[:, 1] - m[1]).argmin()), 2]
        return min(a[2], b[2]) < z + CAR_M[1] and max(a[3], b[3]) > z + CAR_M[0]

    for w in man["walls"]:
        run = [w["pts"][0]]
        for a, b in zip(w["pts"], w["pts"][1:]):
            piece = LineString([a[:2], b[:2]])
            if any(on(int(k), piece, a, b) for k in tree.query(piece.buffer(most))):
                gone += 1
                if len(run) > 1:
                    out.append({**w, "pts": run})
                run = [b]
            else:
                run.append(b)
        if len(run) > 1:
            out.append({**w, "pts": run})
    man["walls"] = out
    return gone


def check(site_dir: Path, web: Path | None = None) -> dict:
    """The audit, printed, as an export ends; `rebake` and `openings` hold a map with a fault back."""
    found = audit(site_dir, web)
    print(table(Path(site_dir).name, found), flush=True)
    if why := fault(found):
        print(f"  openings FAULT, not to go live as it is: {why}", flush=True)
    return found


def table(name: str, found: dict, show: int = 12) -> str:
    rows = [f"  openings {name}: {found['junctions']} junctions, {found['lanes']} lanes away from them, {found['decks']} decks; something solid stands across {len(found['shut'])} streets, at {len({q['node'] for q in found['shut']})} junctions"]
    rows += [f"          {q['id']} {q['name'] or ''} at {q['at'][0]:.0f}, {q['at'][1]:.0f}: a {q['by']}" + (f" of {q['of']}" if q["of"] else "") for q in found["shut"][:show]]
    if len(found["shut"]) > show:
        rows.append(f"          ... and {len(found['shut']) - show} more")
    if of := found.get("drives"):
        rows.append(f"          drives and paths a parapet closes: {sum(q['said'] for q in of)} on what the map calls a bridge, {sum(not q['said'] for q in of)} on what is only high")
        rows += [f"            {q['kind']} at {q['at'][0]:.0f}, {q['at'][1]:.0f} on {q['of']} {q['name'] or ''}: {'a bridge' if q['said'] else 'only high'}" for q in of[:show]]
    return "\n".join(rows)
