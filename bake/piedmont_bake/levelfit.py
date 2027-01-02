"""
The levels of a map's roads, put right as the last thing before its ground is graded to them.

`export.py` calls `fit` once every road has its own profile and the junctions are placed, and before the pyramid, so
that the ground, the vector tiles, `bridges.json` and the game all read one answer. `tiers.py` works it out; this
gathers what it needs from the map and writes the heights back. It also runs on a finished map, onto a copy:

    python -m piedmont_bake levels <slug|all> --solve DIR      writes DIR/<slug>/, then audits that; the map is only read

What it decided is in `web/levels.json`: who is above whom at every crossing and what said so, and the heights of the
railways' decks. A person can say otherwise in the editor (Structures, Kinds), which writes `<site>/structures.json`:

    {"items": [{"kind": "level_order", "over": "r5965373", "under": "r5973741", "x": -3750, "y": 10977}]}

`over` and `under` are roads' ids (a railway's is w and its way), and x and y (site metres, east and north) are only
needed where the two cross more than once. The next bake follows it.
"""
from __future__ import annotations

import json
import math
from collections import defaultdict
from pathlib import Path

import numpy as np

from .bridgedoc import NO_RAIL, NOT_A_DECK, _at, _cum, _Ground, _merge, _normals, _num, _roads, chains, deck_of
from .levels import _along, _enu, _joints, _points, _spans_of, grade_of, met
from .tiers import COVER_M, Crossing, Line, _runs, bed, buried, no_underpass, solve

VERSION = 1
EDITS = "structures.json"
#: two roads that share a node this near where their lines cross do not cross, they join: a ramp's line runs over its road's first
JOIN_M, JOIN_ALONG_M = 15.0, 60.0
#: how far a junction's own metres may be from those of the road's points
DRIFT_M = 25.0
#: how deep under open water a tunnel's road is
UNDER_WATER_M = 14.0


def _water(features, frame):
    from shapely import STRtree
    from shapely.geometry import Polygon

    out = []
    for f in features:
        t, g = f["properties"], f["geometry"]
        if (t.get("natural") == "water" or t.get("waterway") == "riverbank") and g["type"] in ("Polygon", "MultiPolygon"):
            for poly in [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]:
                if len(poly[0]) > 3:
                    p = Polygon(_enu(frame, poly[0]))
                    out.append(p if p.is_valid else p.buffer(0))
    return STRtree(out)


def joint_at(r, j: dict) -> float:
    """
    Metres along a road's points where a junction is. Its own `s` is of the curve the points were taken from, which is
    longer in every bend: five metres after a kilometre of Audrey Lane, and on its hill that was a step of 0.4 m.
    """
    from shapely.geometry import Point

    s = float(r.line.project(Point(j["x"], j["y"])))
    if r.id == "spine" or j.get("s") is None or abs(s - float(j["s"])) < DRIFT_M:
        return s
    # the road comes by there twice: the nearest of what is about where it says
    at = np.arange(max(0.0, float(j["s"]) - DRIFT_M), min(float(r.cum[-1]), float(j["s"]) + DRIFT_M) + 1e-6, 0.5)
    return float(at[np.argmin(np.hypot(*(_at(r.cum, r.c[:, :2], at) - [j["x"], j["y"]]).T))]) if len(at) else min(float(j["s"]), float(r.cum[-1]))


def gather(man: dict, site_dir: Path, frame, web: Path) -> tuple[list[Line], list[Crossing], list, list, dict]:
    """(lines, crossings, ties, the roads of the first lines, {line: railway bridge})"""
    from scipy.spatial import cKDTree
    from shapely import STRtree
    from shapely.geometry import LineString, Point

    ground = _Ground(site_dir, frame)
    osm = site_dir / "osm.geojson"
    from .osmjson import iter_features

    def features():
        return iter_features(osm) if osm.exists() else iter(())

    roads = sorted(_roads(man, web), key=lambda r: r.id)
    said = _spans_of(roads, features(), frame)
    index = {r.id: i for i, r in enumerate(roads)}
    en = np.vstack([r.c[:, :2] for r in roads]) if roads else np.zeros((0, 2))
    earth = ground.at("earth", en)
    lines, k = [], 0
    wet = _water(features(), frame)
    for i, r in enumerate(roads):
        n = len(r.cum)
        e = earth[k : k + n]
        k += n
        z = r.c[:, 2]
        ok = np.isfinite(z)
        z = np.interp(r.cum, r.cum[ok], z[ok]) if ok.any() else np.nan_to_num(e)
        spans = [(float(a), float(b), t) for a, b, t in said[i]]
        # a bridge the survey labelled, or one made of several ways
        spans += [(float(q["s_start"]), float(q["s_end"]), {"bridge": True}) for q in r.structures if q.get("kind") == "bridge"]
        ln = Line(r.id, r.c[:, :2], z, e, "road", r.half, grade_of(r.highway), spans, [(float(q["s_start"]), float(q["s_end"])) for q in r.structures if q.get("kind") == "overpass"])
        br, tn = ln.mask("bridge"), ln.mask("tunnel")
        if br.any() and ground.src.get("top") is not None:
            ln.seen = np.zeros(n, bool)
            top = ground.top(r.c[br, :2], _normals(r.c[:, :2])[br], 2.5)
            ln.seen[br] = np.abs(np.where(np.isfinite(top), top, 1e6) - z[br]) < 1.0
        if tn.any():
            ln.cover = np.where([bool(q) and len(wet.query(Point(*p), predicate="within")) > 0 for q, p in zip(tn, r.c[:, :2])], UNDER_WATER_M, 6.0)
        lines.append(ln)

    # --- one node, one height -------------------------------------------------------------------------
    nodes: dict = defaultdict(list)
    mine: list[dict] = [{} for _ in roads]  # node -> metres along the road
    for i, js in enumerate(_joints(man, roads)):
        for j in js:
            s = joint_at(roads[i], j)
            if j.get("node") is not None and np.hypot(*(_at(roads[i].cum, roads[i].c[:, :2], [s])[0] - [j["x"], j["y"]])) < 6:
                nodes[j["node"]].append((i, s))
                mine[i].setdefault(j["node"], []).append(s)
    ties = []
    for at in nodes.values():
        at.sort()
        ties += [(*at[0], *q) for q in at[1:] if q[0] != at[0][0]]
    ends = [(i, e) for i in range(len(roads)) for e in (0, -1)]
    if len(ends) > 1:  # the ends of two roads on one spot, whether or not a node of both is written down
        q = np.array([roads[i].c[e, :2] for i, e in ends])
        for a, b in sorted(cKDTree(q).query_pairs(0.5)):
            (i, e), (o, g) = ends[a], ends[b]
            if i != o and abs(roads[i].c[e, 2] - roads[o].c[g, 2]) < 3:
                ties.append((i, 0.0 if e == 0 else float(roads[i].cum[-1]), o, 0.0 if g == 0 else float(roads[o].cum[-1])))

    # --- where they cross -----------------------------------------------------------------------------
    crossings = []
    tree = STRtree([r.line for r in roads])
    for i, u, o, v, p in met(roads, tree):
        near = [max(min(abs(q - u) for q in mine[i][n]), min(abs(q - v) for q in mine[o][n])) for n in mine[i].keys() & mine[o].keys()]
        along = _along(roads[i].line, u, roads[o].line, v)
        if near and min(near) < (JOIN_ALONG_M if along > 0.9 else JOIN_M):
            continue
        crossings.append(Crossing(i, float(u), o, float(v), math.sqrt(max(0.0, 1 - along * along))))
    rail_of: dict[int, dict] = {}
    ways, box = [], man.get("bbox")
    for f in features():
        t, g = f["properties"], f["geometry"]
        if g["type"] != "LineString" or not t.get("railway") or t["railway"] in NO_RAIL or t.get("highway") or len(g["coordinates"]) < 2 or t.get("tunnel") not in (None, "no"):
            continue
        w = {"c": _enu(frame, g["coordinates"]), "t": t, "id": f"w{t.get('osm_id') or f.get('id')}", "kind": "rail", "also": []}
        if t.get("bridge") and t["bridge"] not in NOT_A_DECK:
            ways.append(w)
            continue
        ln = LineString(w["c"])
        hit = tree.query(ln, predicate="intersects")
        if len(hit):
            s = np.linspace(0, ln.length, max(2, int(ln.length / 10) + 1))
            c = _at(_cum(w["c"]), w["c"], s)
            e = ground.at("earth", c)
            if np.isfinite(e).any():
                _rail(roads, lines, crossings, tree, Line(w["id"], c, bed(s, e), e, "rail", 2.5, 0.04, [(0.0, float(ln.length), {"layer": _num(t.get("layer"), 0)})], fixed=True))
    for run in chains(ways):
        q = deck_of(run, ground, box)
        if q is None:
            continue
        s, at, spans = q["s"], 0.0, []
        for w in run:
            m = float(_cum(w["c"])[-1])
            spans.append((at, at + m, {"bridge": True, "layer": _num(w["t"].get("layer"), 0)}))
            at += m
        l = Line(q["id"], q["en"], q["z"], ground.at("earth", q["en"]), "rail", q["wide"] / 2, 0.04, spans, seen=np.ones(len(s), bool))
        if _rail(roads, lines, crossings, tree, l):
            rail_of[len(lines) - 1] = q
    return lines, crossings, ties, roads, rail_of


def _rail(roads, lines, crossings, tree, l: Line) -> bool:
    from shapely.geometry import LineString

    ln, n, new = LineString(l.xy), len(lines), []
    for i in sorted(int(q) for q in tree.query(ln, predicate="intersects")):
        for p in _points(ln.intersection(roads[i].line)):
            along = _along(roads[i].line, u := roads[i].line.project(p), ln, v := ln.project(p))
            new.append(Crossing(i, float(u), n, float(v), math.sqrt(max(0.0, 1 - along * along))))
    if new:
        lines.append(l)
        crossings.extend(new)
    return bool(new)


def _told(site_dir: Path, lines, crossings) -> None:
    """what a person said of a crossing"""
    p = Path(site_dir) / EDITS
    for e in json.loads(p.read_text()).get("items", []) if p.exists() else []:
        if e.get("kind") != "level_order":
            continue
        fit_ = [c for c in crossings if {lines[c.a].id, lines[c.b].id} == {e.get("over"), e.get("under")}]
        if e.get("x") is not None and e.get("y") is not None and fit_:
            fit_ = [min(fit_, key=lambda c: math.dist(_at(lines[c.a].cum, lines[c.a].xy, [c.s])[0], (e["x"], e["y"])))]
        for c in fit_:
            c.say = e["over"]
        if not fit_:
            print(f"  levels  {EDITS}: {e.get('over')} and {e.get('under')} do not cross", flush=True)


def fit(man: dict, site_dir: Path, frame, web: Path) -> dict:
    """Put the heights of `man`'s roads right, in place, and give back what `levels.json` holds."""
    site_dir = Path(site_dir)
    lines, crossings, ties, roads, rail_of = gather(man, site_dir, frame, Path(web))
    _told(site_dir, lines, crossings)
    new = solve(lines, crossings, ties)
    moved, most, where = 0.0, 0.0, None
    for i, r in enumerate(roads):
        was = np.where(np.isfinite(r.c[:, 2]), r.c[:, 2], new[i])
        d = new[i] - was
        k = int(np.argmax(np.abs(d)))
        moved += float(np.sum((np.abs(d) > 0.3) * np.gradient(r.cum)))
        if abs(d[k]) > abs(most):
            most, where = float(d[k]), (r.id, [round(float(v), 1) for v in r.c[k, :2]])
        _write(man, r, was, np.round(new[i], 2))
    # where each road passes over another, and where it lies under the earth: what the ground is graded by (grade.py)
    spans, beneath = defaultdict(list), defaultdict(list)
    for c in crossings:
        if c.over is not None and c.over < len(roads):
            (u, lo, v) = (c.s, c.b, c.t) if c.over == c.a else (c.t, c.a, c.s)
            if lines[c.over].at(u, new[c.over]) - lines[lo].at(v, new[lo]) > 3:
                reach = lines[lo].half / max(0.3, c.sin) + 3
                spans[c.over].append((max(0.0, u - reach), min(float(lines[c.over].cum[-1]), u + reach)))
                wide = lines[c.over].half / max(0.3, c.sin)
                beneath[lo].append((v - wide, v + wide))
    deep = buried(lines, crossings)
    for i, r in enumerate(roads):
        for k in ("over_s", "under_s"):
            r.src.pop(k, None)
        if spans[i]:
            r.src["over_s"] = [[round(a, 1), round(b, 1)] for a, b in _merge(spans[i], 1)]
        runs = [[round(float(r.cum[a]), 1), round(float(r.cum[b]), 1)] for a, b in _runs(deep[i] & (lines[i].earth - new[i] > COVER_M - 1.5)) if b > a]
        runs = no_underpass(runs, beneath[i])
        if runs:
            r.src["under_s"] = runs
    rows, meets = [], 0
    for c in crossings:
        a, b = lines[c.a], lines[c.b]
        if c.over is None:
            meets += 1
            continue
        (hi, u), (lo, v) = ((c.a, c.s), (c.b, c.t)) if c.over == c.a else ((c.b, c.t), (c.a, c.s))
        x, y = _at(a.cum, a.xy, [c.s])[0]
        rows.append({"over": lines[hi].id, "under": lines[lo].id, "at": [round(float(x), 1), round(float(y), 1)], "so": c.so,
                     "gap": round(lines[hi].at(u, new[hi]) - lines[lo].at(v, new[lo]), 2), "was": round(lines[hi].at(u) - lines[lo].at(v), 2)})
    rows.sort(key=lambda q: (q["over"], q["under"], q["at"]))
    why = defaultdict(int)
    for q in rows:
        why[q["so"]] += 1
    print(f"  levels  {len(rows)} crossings in order ({', '.join(f'{v} by {k}' for k, v in sorted(why.items()))}), {meets} at one height, {len(ties)} joints; {moved / 1000:.1f} km of road moved by more than 0.3 m, at most {most:.1f} m" + (f" ({where[0]} at {where[1][0]:.0f}, {where[1][1]:.0f})" if where else ""), flush=True)
    named = {k for q in rows for k in (q["over"], q["under"])}
    return {"version": VERSION, "crossings": rows, "meets": meets, "names": {r.id: r.name for r in roads if r.name and r.id in named}, "rails": {q["id"]: np.round(new[i], 2).tolist() for i, q in rail_of.items()}}


def _write(man: dict, r, was: np.ndarray, now: np.ndarray) -> None:
    """the new heights of one road, into all that says how high it is"""
    for c, z in zip(r.src["coords"], now):
        if len(c) > 2:
            c[2] = float(z)
    d = now - was
    if not np.any(np.abs(d) > 0.005):
        return
    spine = r.id == "spine"
    prof = man.get("profile") if spine else r.src.get("profile")
    if prof and prof.get("s") and prof.get("road_z"):
        prof["road_z"] = np.round(np.interp(prof["s"], r.cum, now), 2).tolist()
    for j in r.src.get("junctions") or []:
        if j.get("z") is not None and j.get("s") is not None:
            j["z"] = round(float(np.interp(j["s"], r.cum, now)), 2)
    for q in r.structures:
        if q.get("kind") == "bridge":  # the road's own deck; what crosses over it is another's
            at = 0.5 * (float(q["s_start"]) + float(q["s_end"]))
            for k in ("deck_z_min", "deck_z_max"):
                if q.get(k) is not None:
                    q[k] = round(float(q[k]) + float(np.interp(at, r.cum, d)), 2)


def bake(man: dict, site_dir: Path, frame, web: Path) -> None:
    """`fit`, and `web/levels.json` beside the manifest"""
    doc = fit(man, site_dir, frame, web)
    (Path(web) / "levels.json").write_text(json.dumps(doc, separators=(",", ":")))


def onto_copy(site_dir: Path, to: Path) -> Path:
    """A finished map's manifest with its levels put right, in `to`, with the bridges listed anew: enough to audit it."""
    from . import bridgedoc
    from .network import site_frame

    web, to = Path(site_dir) / "web", Path(to)
    to.mkdir(parents=True, exist_ok=True)
    man = json.loads((web / "manifest.json").read_text())
    if not man.get("branches") and (man.get("vt") or {}).get("dir"):
        # Only the roads. Every tiled array of a Beltway map is the buildings and the furniture as well, and that does not fit.
        seen, br = set(), []
        d = web / man["vt"].get("dir", "vt/0")
        for c in man["vt"].get("cells") or []:
            f = d / f"{c['x']}_{c['y']}.json"
            if not f.exists():
                continue
            for b in json.loads(f.read_text()).get("branches") or []:
                key = b.get("id") or id(b)
                if key in seen:
                    continue
                seen.add(key)
                br.append(b)
        man["branches"] = br
    lifts = web / "bridges.json"
    roads = {r.id: r for r in _roads(man, web)}
    for q in json.loads(lifts.read_text())["bridges"] if lifts.exists() else []:
        r = roads.get(q.get("road"))
        if q.get("lift") and r is not None:  # a map from before bridges.py: its roads lie on the bed of the river
            up = np.asarray(q["lift"], float)
            for c, s in zip(r.src["coords"], r.cum):
                if up[0, 0] <= s <= up[-1, 0]:
                    c[2] = round(float(np.interp(s, up[:, 0], up[:, 1])), 2)
    bake(man, site_dir, site_frame(Path(site_dir)), to)
    (to / "manifest.json").write_text(json.dumps(man, separators=(",", ":")))
    bridgedoc.bake(site_dir, to)
    return to
