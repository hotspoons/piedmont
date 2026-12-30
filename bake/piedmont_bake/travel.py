"""
Which way the traffic goes on a road, and where one road has to become two because that changes.

OpenStreetMap ends a way wherever a tag changes. The bake joins the ways of one name end to end (`osm._chains`), and a
road has one `oneway`, one `highway` and one number of lanes. Those were read from its first way. MD 197 starts as one half of a divided road,
closes up, divides again and goes on as a two-way road: all 12 km were one-way (Rich, 2026-12-29). The joining also turns ways round to
fit, so the road ran against the traffic of the second divided stretch.

So a chain is cut where the way of travel changes, where the class does, and where the number of lanes does for a longer stretch;
and a one-way piece is turned to run with its traffic. `audit` holds the roads of a map against their ways.
"""
from __future__ import annotations

import json
import math
from itertools import groupby
from pathlib import Path

import numpy as np

#: a change shorter than this is how a junction was drawn, not a change of the road
TRAVEL_M, CLASS_M, LANES_M = 6.0, 30.0, 200.0
#: a cut for class or lanes does not lie in a turn of more degrees than this, but this many metres past it
CORNER_DEG, PAST_M = 45.0, (12.0, 60.0)
#: a bridge whose way so far after a point is turned by more than this from its way so far before it is two roads, if both are this long
HAIRPIN_DEG, HAIRPIN_OVER_M, HAIRPIN_M = 130.0, 12.0, 25.0
#: the audit lets this much of one road be wrong: what the three above leave
LEFT_M = {"travel": 2 * TRAVEL_M, "class": 3 * CLASS_M}


def heading(way: dict) -> int:
    """1: one-way along the way as it stands in its chain, -1: one-way against it, 0: both ways."""
    from .roadgraph import ways_allowed

    fwd, back = ways_allowed(way.get("tags") or {})
    return 0 if fwd and back else (1 if fwd else -1) * (-1 if way.get("flipped") else 1)


def _metres(way: dict) -> float:
    g = way["geometry"]
    k = math.cos(math.radians(g[0]["lat"]))
    return sum(math.hypot((b["lon"] - a["lon"]) * k, b["lat"] - a["lat"]) for a, b in zip(g, g[1:])) * 111_320.0


def _lanes(way: dict) -> int | None:
    n = str((way.get("tags") or {}).get("lanes") or "").split(";")[0].strip()
    return int(n) if n.isdigit() and 1 <= int(n) <= 12 else None


def _runs(ways: list[dict], of, short: float) -> list[list[dict]]:
    """`ways` in stretches of one value each. A stretch under `short` metres, or of no value (None), goes with the longer one beside it."""
    runs = [[v, sum(map(_metres, ws)), ws] for v, ws in ((v, list(g)) for v, g in groupby(ways, of))]
    while len(runs) > 1:
        weak = [k for k, r in enumerate(runs) if r[0] is None or r[1] < short]
        if not weak:
            break
        k = min(weak, key=lambda k: (runs[k][0] is not None, runs[k][1]))
        beside = [j for j in (k - 1, k + 1) if 0 <= j < len(runs)]
        j = max(beside, key=lambda j: (runs[j][0] is not None, runs[j][1]))
        a, b = min(j, k), max(j, k)
        runs[a:b + 1] = [[runs[j][0], runs[a][1] + runs[b][1], runs[a][2] + runs[b][2]]]
        # what now lies beside its like is one stretch
        i = 0
        while i + 1 < len(runs):
            if runs[i][0] == runs[i + 1][0]:
                runs[i:i + 2] = [[runs[i][0], runs[i][1] + runs[i + 1][1], runs[i][2] + runs[i + 1][2]]]
            else:
                i += 1
    return [r[2] for r in runs]


def one_way_round(ways: list[dict]) -> bool:
    """Whether they all have one way of travel, but for the few metres of how a junction was drawn."""
    return len(_runs(ways, heading, TRAVEL_M)) == 1


def turned(ways: list[dict]) -> list[dict]:
    """The same stretch the other way round."""
    return [{**w, "geometry": w["geometry"][::-1], "nodes": w["nodes"][::-1], "flipped": not w.get("flipped")} for w in reversed(ways)]


def split(chain: list[dict], lanes: bool = True) -> list[list[dict]]:
    """The chain in pieces, each of one way of travel and one class, in the order of the chain. Not turned yet."""
    out = []
    for a in _runs(chain, heading, TRAVEL_M):
        for b in _runs(a, lambda w: (w.get("tags") or {}).get("highway"), CLASS_M):
            out += _runs(b, _lanes, LANES_M) if lanes else [b]
    for k in range(1, len(out)):
        if most(out[k - 1], heading) == most(out[k], heading):
            out[k - 1], out[k] = _past_the_corner(out[k - 1], out[k])
    return [q for p in out for q in _at_hairpins(p)]


def _at_hairpins(ways: list[dict]) -> list[list[dict]]:
    """
    A bridge that goes back the way it came is two roads that meet there, as two ramps do at their merge. As
    one it lies beside itself, and the parapet of its one half stands across the other.
    """
    if any(len(w.get("nodes") or []) != len(w["geometry"]) for w in ways):
        return [ways]
    k = math.cos(math.radians(ways[0]["geometry"][0]["lat"]))
    # every point once: (which way, which of its points), and where it is in metres
    ps = [(n, i) for n, w in enumerate(ways) for i in range(1 if n else 0, len(w["geometry"]))]
    xy = np.array([[ways[n]["geometry"][i]["lon"] * k, ways[n]["geometry"][i]["lat"]] for n, i in ps]) * 111_320.0
    s = np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(xy, axis=0).T))])
    at = lambda v: np.column_stack([np.interp(v, s, xy[:, j]) for j in (0, 1)])  # noqa: E731
    way = lambda v: np.arctan2(v[:, 1], v[:, 0])  # noqa: E731
    by = lambda a, b: np.degrees(np.abs((way(b) - way(a) + np.pi) % (2 * np.pi) - np.pi))  # noqa: E731
    # it goes back if its way so far after a point is against its way so far before it: the nose is often drawn round, with
    # many points; and the cut is where it is sharpest
    o = HAIRPIN_OVER_M
    turn = by(xy - at(s - o), at(s + o) - xy)
    turn[by(at(s - o) - at(s - 2 * o), at(s + 2 * o) - at(s + o)) < HAIRPIN_DEG] = 0.0
    turn[(s < HAIRPIN_M) | (s > s[-1] - HAIRPIN_M)] = 0.0
    for q, (n, i) in enumerate(ps):
        if (ways[n].get("tags") or {}).get("bridge", "no") == "no":
            turn[q] = 0.0
    q = int(np.argmax(turn))
    if turn[q] < HAIRPIN_DEG / 2:
        return [ways]
    (n, i), w = ps[q], ways[ps[q][0]]
    last = i == len(w["geometry"]) - 1
    a = [*ways[:n], w if last else {**w, "geometry": w["geometry"][:i + 1], "nodes": w["nodes"][:i + 1]}]
    b = [*([] if last else [{**w, "geometry": w["geometry"][i:], "nodes": w["nodes"][i:]}]), *ways[n + 1:]]
    return [*_at_hairpins(a), *_at_hairpins(b)]


def _long(ways: list[dict]) -> float:
    return sum(map(_metres, ways))


def _past_the_corner(a: list[dict], b: list[dict]) -> tuple[list[dict], list[dict]]:
    """
    A street that turns a corner where its lanes change is cut at the next point after the corner: the corner is rounded
    as part of one road, and a car goes round it as it does anywhere else.
    """
    p, w = a[-1]["geometry"], b[0]
    g = w["geometry"]
    if len(p) < 2 or len(g) < 3 or len(w["nodes"]) != len(g):
        return a, b
    k = math.cos(math.radians(g[0]["lat"]))
    way = lambda q, r: math.atan2(r["lat"] - q["lat"], (r["lon"] - q["lon"]) * k)  # noqa: E731
    turn = abs((way(g[0], g[1]) - way(p[-2], p[-1]) + math.pi) % (2 * math.pi) - math.pi)
    if math.degrees(turn) <= CORNER_DEG:
        return a, b
    for i in range(1, len(g) - 1):
        if PAST_M[0] <= _metres({"geometry": g[:i + 1]}) <= PAST_M[1] and _metres({"geometry": g[i:]}) >= PAST_M[0]:
            head, tail = ({**w, "geometry": g[s], "nodes": w["nodes"][s]} for s in (slice(0, i + 1), slice(i, None)))
            return [*a, head], [tail, *b[1:]]
    return a, b


def most(ways: list[dict], of):
    """What most of the length has."""
    sums: dict = {}
    for w in ways:
        v = of(w)
        sums[v] = sums.get(v, 0.0) + _metres(w)
    return max(sums, key=sums.get)


def tags(ways: list[dict]) -> dict:
    """The tags of the longest way, forward and backward as the piece runs and not as that way was drawn."""
    w = max(ways, key=_metres)
    t = dict(w.get("tags") or {})
    if w.get("flipped"):
        there = {"forward": "backward", "backward": "forward"}
        t = {":".join(there.get(p, p) for p in k.split(":")): v for k, v in t.items()}
    one = most(ways, heading)
    if t.get("oneway") or one:
        t["oneway"] = "yes" if one else "no"
    return t


# --- what was measured along a road, for a piece of it ------------------------------------------------------------------

def part_of_profile(p: dict | None, a: float, b: float, turn: bool) -> dict | None:
    """The profile from `a` to `b` metres of the road it was read along, as the profile of that piece; `turn`: read from `b` back."""
    if not p or not p.get("s"):
        return p
    step = float(p.get("step_m") or 2.0)
    at = np.asarray(p["s"], float)
    s = np.arange(0.0, max(b - a, step / 2), step)
    if b - a - s[-1] > 0.05:
        s = np.append(s, b - a)  # the joint itself: the two pieces have one height there
    from_ = b - s if turn else a + s

    def cut(v):
        v = np.array([np.nan if q is None else q for q in v], float)
        ok = np.isfinite(v)
        z = np.interp(from_, at[ok], v[ok]) if ok.any() else np.full(len(s), np.nan)
        # a hole stays a hole
        near = np.clip(np.searchsorted(at, from_), 0, len(at) - 1)
        z[~ok[near] & ~ok[np.maximum(near - 1, 0)]] = np.nan
        return [None if math.isnan(q) else round(float(q), 3) for q in z]

    out: dict = {}
    for k, v in p.items():
        if k == "s":
            out[k] = np.round(s, 2).tolist()
        elif k == "structures":
            out[k] = part_of_spans(v, a, b, turn)
        elif isinstance(v, list) and len(v) == len(at):
            out[k] = cut(v)
        elif isinstance(v, dict):
            sides = {"left": "right", "right": "left"} if turn else {}
            out[k] = {"_".join(sides.get(w, w) for w in name.split("_")): cut(q) if isinstance(q, list) and len(q) == len(at) else q for name, q in v.items()}
        else:
            out[k] = v
    return out


def part_of_spans(spans: list[dict] | None, a: float, b: float, turn: bool) -> list[dict]:
    """The things standing from `s_start` to `s_end`, for the piece from `a` to `b`: moved, cut at its ends, in its order."""
    out = []
    for q in spans or []:
        s0, s1 = float(q["s_start"]), float(q["s_end"])
        # one point of a gantry on a joint belongs to the piece that starts there
        if s1 < a or s0 > b or (s1 > s0 and (s1 <= a or s0 >= b)) or (s0 == s1 == b):
            continue
        t0, t1 = max(s0, a), min(s1, b)
        t0, t1 = (b - t1, b - t0) if turn else (t0 - a, t1 - a)
        cut = (t1 - t0) < (s1 - s0) - 0.05
        out.append({**q, "s_start": round(t0, 1), "s_end": round(t1, 1), **({"length_m": round(t1 - t0, 1)} if cut and "length_m" in q else {})})
    return sorted(out, key=lambda q: q["s_start"])


def part_of_points(points: list[dict] | None, a: float, b: float, turn: bool) -> list[dict]:
    """The same for things at one `s`."""
    return sorted(({**q, "s": round(b - q["s"] if turn else q["s"] - a, 1)} for q in points or [] if a <= q["s"] <= b), key=lambda q: q["s"])


# --- the audit ------------------------------------------------------------------------------------------------------------

ONE = ("yes", "true", "1")


def audit(site_dir: Path, web: Path | None = None) -> dict:
    """
    The roads of a map against the ways they are made of: `{"roads", "unknown_m", "wrong": [...]}`.

    Three things have to say the same: the ways as mapped, the road in the manifest (its `oneway`, its class and the way its
    line runs) and `roadgraph.bin`, which the navigation and the traffic go by.
    """
    from . import roadgraph
    from .bridgedoc import _roads
    from .network import site_frame

    site_dir = Path(site_dir)
    web = Path(web or site_dir / "web")
    man = json.loads((web / "manifest.json").read_text())
    frame = site_frame(site_dir)
    src, _ = roadgraph._sources(site_dir, frame)
    seg = ((man.get("spine") or {}).get("segments") or [{}])[0].get("tags") or {}
    # of a large map they are in its vector tiles, and not in the manifest
    roads = [("spine" if r.id == "spine" else r.id, {**seg, "coords": r.c.tolist()} if r.id == "spine" else r.src) for r in _roads(man, web)]
    there_are = {rid for rid, _ in roads}
    # a road that nobody looked at has not passed
    wrong = [{"id": rid, "name": None, "what": "not in the map", "m": round(float(s.cum[-1]))} for rid, s in src.items() if rid not in there_are and s.cum[-1] > 50]
    unknown = 0.0
    drawn: dict = {}
    for rid, r in roads:
        s, c = src.get(rid), r.get("coords") or []
        if s is None or len(c) < 2:
            continue
        said = 1 if str(r.get("oneway")).lower() in ONE else -1 if str(r.get("oneway")) in ("-1", "reverse") else 0
        drawn[rid] = said
        # the line in the manifest runs the way the mapped line does
        e, n = frame.to_enu(s.xy[[0, -1], 0], s.xy[[0, -1], 1])
        there, back = math.dist(c[0][:2], (e[0], n[0])), math.dist(c[0][:2], (e[1], n[1]))
        if there > back + 1:
            wrong.append({"id": rid, "name": r.get("name"), "what": "drawn from its other end", "m": round(float(s.cum[-1]))})
        bad: dict = {}
        for i, w in enumerate(s.of):
            m = float(s.cum[i + 1] - s.cum[i])
            if w is None:
                unknown += m
                continue
            is_ = heading({"tags": w[0], "flipped": not w[1]})
            if is_ != said and not r.get("circle"):
                k = "two-way, called one-way" if not is_ else "one-way, called two-way" if not said else "one-way, the other way round"
                bad[k] = bad.get(k, 0.0) + m
            if (w[0].get("highway") or "") != (r.get("highway") or "") and not r.get("circle"):
                bad["class"] = bad.get("class", 0.0) + m
        for k, m in bad.items():
            if m > LEFT_M["class" if k == "class" else "travel"]:
                wrong.append({"id": rid, "name": r.get("name"), "what": k, "m": round(m)})
    if "spine" in drawn and (man.get("spine") or {}).get("id"):
        drawn[man["spine"]["id"]] = drawn["spine"]
    graph = web / "roadgraph.bin"
    if graph.exists():
        for rid, m in _graph_against(roadgraph.read(graph.read_bytes()), drawn).items():
            if m > LEFT_M["travel"]:
                wrong.append({"id": rid, "name": None, "what": "the road graph has another way of travel", "m": round(m)})
    return {"roads": len(drawn), "unknown_m": round(unknown), "wrong": sorted(wrong, key=lambda w: -w["m"])}


def check(site_dir: Path, web: Path | None = None) -> dict:
    """The audit, printed; a map with a fault is a `BakeFault`."""
    from . import BakeFault

    found = audit(site_dir, web)
    print(table(Path(site_dir).name, found), flush=True)
    if found["wrong"]:
        raise BakeFault(f"{Path(site_dir).name}: {len(found['wrong'])} roads do not go the way their ways go. A map baked before 2026-12-29 first needs `python -m piedmont_bake.network {Path(site_dir).name}`")
    return found


def _graph_against(t: dict, drawn: dict) -> dict:
    """{road: metres on which the graph lets the traffic go another way than the road says}"""
    at, text = np.asarray(t["text_at"]).tolist(), bytes(np.asarray(t["text"]))
    names = [text[i:j].decode() for i, j in zip(at, at[1:])]
    out: dict = {}
    for road, one, m in zip(np.asarray(t["edge_road"]).tolist(), np.asarray(t["edge_oneway"]).tolist(), np.asarray(t["edge_len"]).tolist()):
        rid = names[road] if 0 <= road < len(names) else None
        said = drawn.get(rid)
        if said is not None and {0: 0, 1: 1, 2: -1}[one] != said:
            out[rid] = out.get(rid, 0.0) + m
    return out


def table(name: str, found: dict) -> str:
    kinds: dict = {}
    for w in found["wrong"]:
        n, m = kinds.get(w["what"], (0, 0))
        kinds[w["what"]] = (n + 1, m + w["m"])
    rows = [f"  travel  {name}: {found['roads']} roads against their ways, {len(found['wrong'])} faults; {found['unknown_m'] / 1000:.1f} km of ways are not in osm.geojson"]
    rows += [f"          {n} roads, {m / 1000:.1f} km: {k}" for k, (n, m) in sorted(kinds.items())]
    return "\n".join(rows + [f"          {w['id']} {w['name'] or ''}: {w['what']}, {w['m']} m" for w in found["wrong"][:12]])
