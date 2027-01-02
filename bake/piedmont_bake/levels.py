"""
Go over a finished map and list what is wrong with its levels.

    python -m piedmont_bake levels <slug|all> [--out DIR]      reads a map, writes nothing into it

A road, a ramp, a railway and a stream cross in plan far more often than they meet. Which one is on top, and by how
much, has to come out right for each, and nobody can look at them all: the Beltway map alone has thousands. This lists

    clearance   two lines cross without meeting and there is too little room between them
    order       the one the map calls the bridge is the lower one, or the one in the tunnel the higher
    unsorted    they cross at one height up in the air or on a bridge, and nothing says which is above
    grade       a stretch of road is steeper than its class is ever built
    step        two roads share a node and arrive at different heights
    railing     two decks at one level touch or nearly touch, and each has a parapet there
    buried      the ground of the finished map stands over the road (as the viewer has it; only where the bake graded it)
    tunnel      a road lies under the bare earth, and neither a tunnel nor a deck over it says why (only where the map kept its bare earth)
    open        a mapped tunnel's road goes neither under the earth nor under a deck

Each entry has its place (site metres, x east and y north), the roads and the size, so that it can be looked at. The
order of the entries, and every number, is the same whatever order the map lists its roads in.
"""
from __future__ import annotations

import json
import math
from collections import defaultdict
from pathlib import Path

import numpy as np

from .bridgedoc import FOOT, NO_RAIL, FinishedGround, _at, _cum, _Ground, _merge, _roads
from .bridges import _num
from .tiers import in_cutting, ROOM_M, SAME_M, bed, rank

#: a joint of the two within this of the crossing makes it a junction
JOINT_M = 3.0
#: the steepest a class of road is built, with what the lidar adds; ramps get two points more
GRADE = {"motorway": 0.08, "trunk": 0.09, "primary": 0.11, "secondary": 0.13, "tertiary": 0.16, "unclassified": 0.2, "residential": 0.22, "living_street": 0.22, "service": 0.28}
#: grades are measured over this length: shorter is noise, not a hill
GRADE_OVER_M = 20.0
STEP_M = 0.3
#: two decks whose edges are nearer than this have no room for two parapets
GAP_M = 1.6
KINDS = ("clearance", "order", "unsorted", "grade", "step", "railing", "buried", "tunnel", "open")


def steep(cum: np.ndarray, z: np.ndarray, limit: float) -> list[tuple[float, float, float]]:
    """The stretches of a profile steeper than `limit`: from, to, and the steepest in it."""
    if cum[-1] < GRADE_OVER_M:
        return []
    s = np.arange(0.0, cum[-1] - GRADE_OVER_M + 1e-6, 5.0)
    g = np.abs(np.interp(s + GRADE_OVER_M, cum, z) - np.interp(s, cum, z)) / GRADE_OVER_M
    out, run = [], None
    for a, v in zip([*s, np.inf], [*g, 0.0]):
        if v > limit:
            run = (run[0], a + GRADE_OVER_M, max(run[2], v)) if run else (a, a + GRADE_OVER_M, v)
        elif run and a > run[1]:
            out.append(tuple(float(q) for q in run))
            run = None
    return out


def judge(z_a: float, z_b: float, a: dict, b: dict) -> tuple[str, float] | None:
    """
    What is wrong where line `a` crosses line `b` and does not meet it. Each has `kind` (road, rail, path), and where it
    is mapped as such `bridge`, `tunnel` and `layer`.
    """
    gap = z_a - z_b
    up = (rank(a) > rank(b)) - (rank(a) < rank(b))
    if abs(gap) < SAME_M and up == 0:
        return "unsorted", round(abs(gap), 2)
    if up and up * gap < -0.5:
        return "order", round(up * gap, 2)
    low = b if (gap > 0 if not up else up > 0) else a
    if abs(gap) < ROOM_M[low["kind"]]:
        return "clearance", round(abs(gap), 2)
    return None


def _spans_of(roads, features, frame) -> list[list[tuple[float, float, dict]]]:
    """for each road of the map, the metres of it that are a mapped bridge or tunnel, with the layer"""
    from shapely import STRtree
    from shapely.geometry import LineString

    tree, out = STRtree([r.line for r in roads]), [[] for _ in roads]
    for f in features:
        t, g = f["properties"], f["geometry"]
        if g["type"] != "LineString" or not t.get("highway") or t["highway"] in FOOT or len(g["coordinates"]) < 2:
            continue
        br, tn = t.get("bridge") not in (None, "no"), t.get("tunnel") not in (None, "no", "culvert", "building_passage")
        if not (br or tn or _num(t.get("layer"), 0)):
            continue
        ln = LineString(_enu(frame, g["coordinates"]))
        at = [ln.interpolate(v) for v in np.linspace(0, ln.length, max(3, int(ln.length / 8) + 1))]
        best = None
        for i in tree.query(ln.buffer(7), predicate="intersects"):
            r = roads[i]
            off = [r.line.distance(p) for p in at]
            a, b = stretch([r.line.project(p) for p in at], ln.length)
            if max(off) > 7 or b - a < 0.8 * ln.length:
                continue
            score = (float(np.mean(off)) + (0 if r.highway == t["highway"] else 1.5), r.id)
            if best is None or score < best[0]:
                best = (score, i, a, b)
        if best:
            out[best[1]].append((best[2], best[3], {"bridge": br, "tunnel": tn, "layer": _num(t.get("layer"), 0)}))
    return out


def stretch(at: list[float], long: float) -> tuple[float, float]:
    """
    From where to where a way of `long` metres lies on a road, by its points' places along that. A street that comes back
    on its other carriageway has some of them there: H Street's bridge was 778 metres long that way, and reached round
    the end of the street, over the crossing on the ground. The longest run of points next to each other counts.
    """
    q = np.sort(np.asarray(at, float))
    cut = np.flatnonzero(np.diff(q) > 2 * long / max(1, len(q) - 1) + 14) + 1
    runs = np.split(q, cut)
    best = max(runs, key=lambda v: v[-1] - v[0])
    return float(best[0]), float(best[-1])


def _enu(frame, c) -> np.ndarray:
    x, y = frame.from_wgs(*np.asarray(c, float)[:, :2].T)
    return np.column_stack([np.asarray(v) for v in frame.to_enu(np.asarray(x), np.asarray(y))])


def _along(a, u: float, b, v: float) -> float:
    """how nearly two lines run the same way where they cross: 1 is along each other, 0 is square"""
    d, e = (np.subtract(q.interpolate(min(q.length, w + 5)).coords[0], q.interpolate(max(0.0, w - 5)).coords[0]) for q, w in ((a, u), (b, v)))
    return abs(float(np.dot(d, e))) / max(1e-9, float(np.hypot(*d) * np.hypot(*e)))


def met(roads, tree):
    """every place where two of the roads' lines cross or touch: (one, metres along it, other, metres along that, the point)"""
    for i, r in enumerate(roads):
        for k in sorted(int(q) for q in tree.query(r.line, predicate="intersects")):
            if k > i:
                for p in _points(r.line.intersection(roads[k].line)):
                    yield i, r.line.project(p), k, roads[k].line.project(p), p


def grade_of(highway: str | None) -> float:
    hw = highway or ""
    return GRADE.get(hw.removesuffix("_link"), 0.28) + (0.02 if hw.endswith("_link") else 0)


def _points(x) -> list:
    out = []
    for p in getattr(x, "geoms", [x]):
        if not p.is_empty:
            out.append(p.interpolate(0.5, normalized=True) if p.geom_type == "LineString" else p)
    return [p for p in out if p.geom_type == "Point"]


def of_map(site_dir: Path, web: Path | None = None) -> dict:
    from shapely import STRtree
    from shapely.geometry import LineString, Point

    from .network import site_frame

    site_dir = Path(site_dir)
    web = Path(web or site_dir / "web")
    man = json.loads((web / "manifest.json").read_text())
    if not man.get("branches") and (man.get("vt") or {}).get("dir"):
        seen, branches = set(), []
        vt = man["vt"]
        d = web / vt.get("dir", "vt/0")
        for c in vt.get("cells") or []:
            f = d / f"{c['x']}_{c['y']}.json"
            if not f.exists():
                continue
            for b in json.loads(f.read_text()).get("branches") or []:
                key = b.get("id") or id(b)
                if key in seen:
                    continue
                seen.add(key)
                branches.append(b)
        man["branches"] = branches
    frame, ground = site_frame(site_dir), _Ground(site_dir, site_frame(site_dir))
    osm = site_dir / "osm.geojson"
    from .osmjson import iter_features

    def features():
        return iter_features(osm) if osm.exists() else iter(())
    roads = sorted(_roads(man, web), key=lambda r: r.id)
    for r in roads:  # heights are there for all but a point or two
        z = r.c[:, 2]
        r.c[:, 2] = np.interp(r.cum, r.cum[np.isfinite(z)], z[np.isfinite(z)]) if np.isfinite(z).any() else 0.0
    # a map from before the bridges has its roads on the bed of the river, and the heights beside them
    doc = web / "bridges.json"
    recs = json.loads(doc.read_text())["bridges"] if doc.exists() else []
    lifts = defaultdict(list)
    for q in recs:
        if q.get("lift") and q.get("road"):
            lifts[q["road"]].append(np.asarray(q["lift"], float))
    for r in roads:
        for q in lifts.get(r.id, []):
            on = (r.cum >= q[0, 0]) & (r.cum <= q[-1, 0])
            r.c[on, 2] = np.interp(r.cum[on], q[:, 0], q[:, 1])
    said, index = _spans_of(roads, features(), frame), {r.id: k for k, r in enumerate(roads)}
    for q in recs:  # what the records know and the ways do not (a bridge made of several)
        i = index.get(q.get("road"))
        if i is not None:
            said[i].append((q["s"][0], q["s"][1], {"bridge": True, "tunnel": False, "layer": q.get("tags", {}).get("layer", 0)}))

    def here(i: int, s: float) -> dict:
        on = [t for a, b, t in said[i] if a - 1 <= s <= b + 1]
        return {"kind": "road", "bridge": any(t["bridge"] for t in on), "tunnel": any(t["tunnel"] for t in on), "layer": max((t["layer"] for t in on), key=abs, default=0)}

    found: dict[str, list] = {k: [] for k in KINDS}
    roofs: list[list[float]] = [[] for _ in roads]  # where along each road another passes over it: the earth there may be that one's deck

    def put(kind, x, y, of, size, **more):
        found[kind].append({"at": [round(float(x), 1), round(float(y), 1)], "of": sorted(of), "size": round(float(size), 2), **more})

    # --- where they cross, and where they meet --------------------------------------------------------
    tree, crossings, meets = STRtree([r.line for r in roads]), 0, 0
    joints = [np.asarray([[j["x"], j["y"]] for j in js], float).reshape(-1, 2) for js in _joints(man, roads)]
    nodes = [{j["node"]: (j["x"], j["y"]) for j in js if j.get("node") is not None} for js in _joints(man, roads)]

    def shared(i, k, p) -> bool:
        """they have a node in common, near there"""
        return any(math.dist(nodes[q][n], (p.x, p.y)) < 2 * JOINT_M for n in nodes[i].keys() & nodes[k].keys() for q in (i, k))

    for i, u, k, v, p in met(roads, tree):
        r, o = roads[i], roads[k]
        za, zb = np.interp(u, r.cum, r.c[:, 2]), np.interp(v, o.cum, o.c[:, 2])
        end = min(u, r.cum[-1] - u) < JOINT_M or min(v, o.cum[-1] - v) < JOINT_M
        both = all(len(j) and np.hypot(*(j - [p.x, p.y]).T).min() < JOINT_M for j in (joints[i], joints[k]))
        if end or both:
            meets += 1
            if STEP_M < abs(za - zb) < SAME_M * 2 and not (here(i, u)["bridge"] != here(k, v)["bridge"] and not end):
                put("step", p.x, p.y, (r.id, o.id), abs(za - zb))
            continue
        bad = judge(za, zb, here(i, u), here(k, v))
        if bad and bad[0] == "unsorted" and (_along(r.line, u, o.line, v) > 0.94 or shared(i, k, p)):
            meets += 1  # a ramp running into its road, whose lines cross a little before the joint
            continue
        if bad and bad[0] == "unsorted" and not any(t["bridge"] or t["tunnel"] or t["layer"] for t in (here(i, u), here(k, v))):
            low = float(ground.at("earth", np.array([[p.x, p.y]]))[0])
            if not max(za, zb) - low > SAME_M:
                meets += 1  # both on the ground, and no bridge: a junction whose node one of the two does not have
                continue
        crossings += 1
        if abs(za - zb) > 3:
            roofs[k if za > zb else i].append(v if za > zb else u)
        if bad:
            put(bad[0], p.x, p.y, (r.id, o.id), bad[1])
    rails = []
    for f in features():
        t, g = f["properties"], f["geometry"]
        if g["type"] == "LineString" and t.get("railway") and t["railway"] not in NO_RAIL and not t.get("highway") and len(g["coordinates"]) > 1:
            rails.append((LineString(_enu(frame, g["coordinates"])), t))
    decks = [(LineString([v[:2] for v in q["line"]]), np.asarray(q["line"], float)) for q in recs if q["on"] == "rail" and len(q.get("line") or []) > 1]
    dtree = STRtree([d[0] for d in decks])
    for ln, t in rails:
        br, tn = t.get("bridge") not in (None, "no"), t.get("tunnel") not in (None, "no")
        on_earth = None
        for i in sorted(tree.query(ln, predicate="intersects")):
            r = roads[i]
            for p in _points(ln.intersection(r.line)):
                u = r.line.project(p)
                z, me = float(np.interp(u, r.cum, r.c[:, 2])), here(i, u)
                if tn:
                    continue  # nobody has measured how deep it lies
                over = [k for k in dtree.query(p.buffer(4), predicate="intersects")]
                if over:
                    flat, line = decks[min(over, key=lambda k: (decks[k][0].distance(p), k))]  # tracks lie side by side
                    zr = float(np.interp(flat.project(p), _cum(line), line[:, 2]))
                else:
                    if on_earth is None:
                        on_earth = rail_bed(ln, ground)
                    zr = float(np.interp(ln.project(p), *on_earth))
                    low = float(ground.at("earth", np.array([[p.x, p.y]]))[0])
                    if abs(z - zr) < SAME_M and abs(z - low) < SAME_M and not br and not me["tunnel"] and not _num(t.get("layer"), 0):
                        continue  # a level crossing, or a track in its street, where a bridge comes down to the ground
                    if in_cutting(z, low, zr, me, {"bridge": br, "layer": _num(t.get("layer"), 0)}):
                        continue  # nor this
                if not math.isfinite(zr) or (abs(zr - z) < SAME_M and not br and not me["bridge"] and not me["tunnel"]):
                    continue  # a level crossing
                crossings += 1
                if zr > z + 3:
                    roofs[i].append(u)
                bad = judge(z, zr, me, {"kind": "rail", "bridge": br, "tunnel": False, "layer": _num(t.get("layer"), 0)})
                if bad:
                    put(bad[0], p.x, p.y, (r.id, f"w{t.get('osm_id')}"), bad[1])

    # --- each road by itself --------------------------------------------------------------------------
    graded = None
    try:
        finished = FinishedGround(web or site_dir / "web", frame)
        graded = _Ground(site_dir, frame)
        graded.src = {"earth": finished}
    except (OSError, ValueError):
        pass  # not graded: the viewer does it as it goes
    bare = ground.src.get("earth") is not None and "graded" not in Path(ground.src["earth"].name).name
    for i, r in enumerate(roads):
        for a, b, g in steep(r.cum, r.c[:, 2], grade_of(r.highway)):
            x, y = _at(r.cum, r.c[:, :2], [(a + b) / 2])[0]
            put("grade", x, y, (r.id,), g, s=[round(a), round(b)])
        s = np.arange(0.0, r.cum[-1], 5.0)
        if not len(s):
            continue
        line, state = _at(r.cum, r.c, s), [here(i, v) for v in s]
        up, down = np.array([q["bridge"] for q in state]), np.array([q["tunnel"] for q in state])
        near = np.convolve(up, np.ones(7), "same") > 0 if len(up) > 7 else up
        if graded is not None:
            over = graded.at("earth", line[:, :2]) - line[:, 2]
            _runs(put, "buried", r, s, line, np.isfinite(over) & (over > 0.5) & ~near & ~down, over)
        if bare:
            depth = ground.at("earth", line[:, :2]) - line[:, 2]
            roof = np.zeros(len(s), bool)
            for q in [*roofs[i], *[v for z in r.structures if z.get("kind") == "overpass" for v in np.arange(z["s_start"], z["s_end"] + 5, 5)]]:
                roof |= np.abs(s - q) < 25
            _runs(put, "tunnel", r, s, line, np.isfinite(depth) & (depth > 2.0) & ~near & ~down & ~roof, depth)
            for a, b in _merge([(p, q) for p, q, t in said[i] if t["tunnel"]], 5):
                on = (s >= a) & (s <= b)
                if b - a > 30 and on.any() and not roof[on].any() and not np.nanmax(np.where(np.isfinite(depth[on]), depth[on], -99)) > 3:
                    x, y = _at(r.cum, r.c[:, :2], [(a + b) / 2])[0]
                    put("open", x, y, (r.id,), b - a)

    # --- parapets with a deck on their other side -----------------------------------------------------
    for i, r in enumerate(roads):
        for a, b in _merge([(p, q) for p, q, t in said[i] if t["bridge"]], 5):
            s = np.arange(a, b + 0.01, 4.0)
            line = _at(r.cum, r.c, s)
            d = np.gradient(line[:, :2], axis=0) if len(s) > 1 else np.array([[1.0, 0.0]])
            d /= np.maximum(np.hypot(*d.T), 1e-9)[:, None]
            for side in (-1, 1):
                edge = line[:, :2] + side * np.column_stack([d[:, 1], -d[:, 0]]) * r.half
                bad = np.zeros(len(s), bool)
                with_ = set()
                for n, (x, y) in enumerate(edge):
                    p = Point(x, y)
                    for k in tree.query(p.buffer(14), predicate="intersects"):
                        o = roads[k]
                        if k == i:
                            continue
                        v = o.line.project(p)
                        gap = o.line.distance(p) - o.half
                        if gap < GAP_M and abs(np.interp(v, o.cum, o.c[:, 2]) - line[n, 2]) < SAME_M and here(k, v)["bridge"]:
                            bad[n] = True
                            with_.add(o.id)
                if bad.sum() * 4 >= 8 and min(with_) > r.id:  # once for the two of them
                    x, y = edge[bad][bad.sum() // 2]
                    put("railing", x, y, (r.id, *with_), bad.sum() * 4)
    for v in found.values():
        v.sort(key=lambda q: (-q["size"], q["of"], q["at"]))
    return {"roads": len(roads), "km": round(sum(r.cum[-1] for r in roads) / 1000, 1), "crossings": crossings, "meets": meets,
            "counts": {k: (None if (k == "buried" and graded is None) or (k in ("tunnel", "open") and not bare) else len(v)) for k, v in found.items()}, "found": found}


def _runs(put, kind, r, s, line, bad, size) -> None:
    """each stretch of ten metres or more, at its worst place"""
    k = 0
    while k < len(bad):
        if not bad[k]:
            k += 1
            continue
        j = k
        while j + 1 < len(bad) and bad[j + 1]:
            j += 1
        if j - k >= 2:
            w = k + int(np.argmax(size[k : j + 1]))
            put(kind, line[w, 0], line[w, 1], (r.id,), size[w], s=[round(float(s[k])), round(float(s[j]))])
        k = j + 1


def _joints(man: dict, roads) -> list[list[dict]]:
    """each road's junctions, in the order of `roads`"""
    by = {b.get("id"): b.get("junctions") or [] for b in man.get("branches") or []}
    # the spine's own, and what a branch says meets it by name. Not every node near it: a ramp ends on the avenue
    # under the Beltway five metres from the Beltway's own line, and the two roads were tied to one height there
    spine = man.get("spine") or {}
    own, me = man.get("junctions"), {spine.get("ident"), spine.get("id")} - {None}
    every = {(round(j["x"], 1), round(j["y"], 1)): j for js in by.values() for j in js if (own is None and not me) or me & set(j.get("with") or [])}
    every.update({(round(j["x"], 1), round(j["y"], 1)): {k: v for k, v in j.items() if k != "s"} for j in own or []})
    by["spine"] = list(every.values())
    return [by.get(r.id, []) for r in roads]


def rail_bed(ln, ground) -> tuple[np.ndarray, np.ndarray]:
    """(metres along, height) of a railway on the ground: what the solver takes it for, too"""
    s = np.linspace(0, ln.length, max(2, int(ln.length / 10) + 1))
    return s, bed(s, ground.at("earth", _at(_cum(c := np.asarray(ln.coords, float)[:, :2]), c, s)))


def audit(site_dir: Path, out: Path | None = None, web: Path | None = None) -> dict:
    doc = of_map(site_dir, web)
    if out:
        out.mkdir(parents=True, exist_ok=True)
        (out / f"{Path(site_dir).name}.json").write_text(json.dumps(doc, indent=1))
    return doc


def table(rows: dict[str, dict]) -> str:
    head = ["map", "roads", "km", "cross", *KINDS]
    body = [[k, d["roads"], d["km"], d["crossings"], *("-" if d["counts"][q] is None else d["counts"][q] for q in KINDS)] for k, d in rows.items()]
    wide = [max(len(str(r[i])) for r in [head, *body]) for i in range(len(head))]
    return "\n".join("  ".join(str(v).ljust(w) if i == 0 else str(v).rjust(w) for i, (v, w) in enumerate(zip(r, wide))) for r in [head, *body])
