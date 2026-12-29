"""What every power line hangs from.

OpenStreetMap maps a line as a way and its towers as nodes on it, and often only one of the two. The viewer used
to look for the towers itself, in the one vector tile it had open: a line that crosses four tiles found the towers of
one of them, guessed the height of the rest, and hung wires in the air beside the real ones. A line without a mapped
tower got wires and no tower at all.

So it is settled here, over the whole site: every vertex of a line says which support it hangs from (`on`: kind,
height, the way it faces), a line vertex with nothing mapped at it gets a support of its own (`inferred`) where one
could stand, and the vertices that are only a bend in the drawing are dropped. The same thing twice gives the same
answer, so a map that is already baked can be put through it again.
"""
from __future__ import annotations

import bisect
import itertools
import math

#: how near a support has to be to a vertex to be the one it hangs from, metres
REACH = 25.0
#: ... if it stands on no line. One that does is another line's: only a vertex this near is on it too (a double circuit)
SHARED = 3.0
#: a vertex without a support is one if it is at least this far from the last: high line, minor line
APART = {"line": 120.0, "minor_line": 25.0}
#: or this far, where the line turns by more than TURN degrees
APART_BEND = {"line": 45.0, "minor_line": 15.0}
TURN = 4.0
#: a high line this short with nothing mapped on it is a busbar inside a substation, not something on towers
BUSBAR = 150.0
#: what the bake writes for a tower with no height; the voltage says more
UNTAGGED_TOWER = 26.0


def volts(v) -> float:
    """The highest of "230000;115000"."""
    best = 0.0
    for x in str(v or "").split(";"):
        try:
            best = max(best, float(x))
        except ValueError:
            pass
    return best


def tower_height(tagged, v: float) -> float:
    if tagged and tagged != UNTAGGED_TOWER:
        return float(tagged)
    return 42.0 if v >= 345000 else 34.0 if v >= 200000 else UNTAGGED_TOWER


class _Near:
    def __init__(self, supports):
        self.cells: dict = {}
        for s in supports:
            self.add(s)

    def add(self, s) -> None:
        self.cells.setdefault((int(s["x"] // REACH), int(s["y"] // REACH)), []).append(s)

    def find(self, x: float, y: float, may=None):
        """the nearest to a point; `may(support, distance)`: is it to be had?"""
        best, bd = None, REACH
        cx, cy = int(x // REACH), int(y // REACH)
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for s in self.cells.get((cx + i, cy + j), ()):
                    d = math.hypot(s["x"] - x, s["y"] - y)
                    if d < bd and (may is None or may(s, d)):
                        best, bd = s, d
        return best


def _turn(a, b, c) -> float:
    """Degrees the line turns by at b."""
    u, v = math.atan2(b[1] - a[1], b[0] - a[0]), math.atan2(c[1] - b[1], c[0] - b[0])
    return abs(math.degrees((v - u + math.pi) % (2 * math.pi) - math.pi))


def _whose(lines: list, supports: list) -> None:
    """
    Which line each support is of (`_of`): the one it stands on, else the nearest with a vertex in reach (`_free`).
    Two lines that run side by side both reached for one row of towers, and hung on the same wires for kilometres.
    """
    from shapely import STRtree
    from shapely.geometry import LineString, Point

    flat = [LineString([(p[0], p[1]) for p in ln["coords"]]) for ln in lines]
    tree = STRtree(flat)
    for s in supports:
        at = Point(s["x"], s["y"])
        # by the vertices: the way passes near a tower at the middle of a span only by chance
        near = sorted((min(math.hypot(p[0] - s["x"], p[1] - s["y"]) for p in lines[k]["coords"]), int(k)) for k in tree.query(at.buffer(REACH), predicate="intersects"))
        on = [k for k in tree.query(at.buffer(SHARED), predicate="intersects")]
        s["_of"] = int(min(on)) if on else near[0][1] if near and near[0][0] < REACH else None
        s["_free"] = not on


def fused(power: dict | None, apart: float = 5.0, stretch: float = 60.0) -> int:
    """
    Metres of line that are drawn on the wires of another line, where the map has the two more than `apart` from each
    other: `stretch` metres and more at a time. 0 is right. Two lines the map brings to the same two supports share
    that span, however each is drawn between them.
    """
    if not power or not power.get("lines"):
        return 0
    from shapely import STRtree
    from shapely.geometry import LineString, Point

    lines = [ln for ln in power["lines"] if len(ln.get("coords") or []) > 1]
    drawn = [LineString([p[:2] for p in ln["coords"]]) for ln in lines]
    mapped = [LineString([p[:2] for p in ln.get("mapped") or ln["coords"]]) for ln in lines]
    tree, step, total = STRtree(drawn), 10.0, 0.0

    def apart_at(i: int, j: int, s: float, p) -> bool:
        if mapped[j].distance(mapped[i].interpolate(mapped[i].project(p))) <= apart:
            return False
        k = min(bisect.bisect_right(cum[i], s), len(cum[i]) - 1)
        ends = [Point(c[:2]) for c in lines[i]["coords"][k - 1:k + 1]]
        return any(m.distance(e) > apart for m in (mapped[i], mapped[j]) for e in ends)

    cum = [list(itertools.accumulate((math.dist(a[:2], b[:2]) for a, b in zip(ln["coords"], ln["coords"][1:])), initial=0.0)) for ln in lines]
    for i, d in enumerate(drawn):
        run = 0.0
        for k in range(int(d.length // step) + 2):
            p = d.interpolate(k * step) if k * step <= d.length else None
            on = p is not None and any(j != i and apart_at(i, j, k * step, p) for j in tree.query(p.buffer(1.0), predicate="intersects"))
            if on:
                run += step
            else:
                total += run if run >= stretch else 0.0
                run = 0.0
    return round(total)


def put(web, power: dict) -> bool:
    """Put `{lines, supports}` into an exported map, its manifest or its tiles, and nothing else. Says whether anything changed."""
    import json

    from . import export, write_atomic

    man = web / "manifest.json"
    m = json.loads(man.read_text())
    vt = m.get("vt") or {}
    if not vt.get("cells"):
        new = {**(m.get("power") or {}), **power}
        if new == m.get("power"):
            return False
        m["power"] = new
        write_atomic(man, json.dumps(m, separators=(",", ":")))
        return True
    size, want = float(vt.get("size_m", 1000.0)), {}
    for ln in power["lines"]:
        for c in export._way_tiles(ln, "coords", size):
            want.setdefault(c, {}).setdefault("lines", []).append(ln)
    for s in power["supports"]:
        want.setdefault((math.floor(s["x"] / size), math.floor(s["y"] / size)), {}).setdefault("supports", []).append(s)
    known, changed, said = {(c["x"], c["y"]) for c in vt["cells"]}, False, False
    for c in sorted(known | set(want)):
        f = web / vt["dir"] / f"{c[0]}_{c[1]}.json"
        cell = json.loads(f.read_text()) if f.exists() else {}
        old, new = cell.get("power"), want.get(c)
        if old == new:
            continue
        for leaf in ("lines", "supports"):  # the water has `lines` too: so by the difference
            more = len((new or {}).get(leaf) or []) - len((old or {}).get(leaf) or [])
            if more and "counts" in vt:
                vt["counts"][leaf] = vt["counts"].get(leaf, 0) + more
                said = True
        if new:
            cell["power"] = new
        else:
            cell.pop("power", None)
        write_atomic(f, json.dumps(cell, separators=(",", ":")))
        changed = True
    if set(want) - known:
        vt["cells"] = [{"x": x, "y": y} for x, y in sorted(known | set(want))]
        said = True
    if said:
        write_atomic(man, json.dumps(m, separators=(",", ":")))
    return changed


def of(web) -> tuple[dict | None, list]:
    """the power lines of an exported map, and the lines of its roads"""
    import json

    from . import export

    m = json.loads((web / "manifest.json").read_text())
    has = export._load_tiled(web, m["vt"]) if (m.get("vt") or {}).get("cells") else {}
    roads = [(m.get("spine") or {}).get("coords") or [], *(b.get("coords") or [] for b in has.get("branches") or m.get("branches") or [])]
    return has.get("power") or m.get("power"), [c for c in roads if c]


def again(web, write: bool = True) -> tuple[int, int]:
    """Hang the lines of an exported map anew, from what the map says of them. (`fused` before, after)"""
    power, roads = of(web)
    if not power or not power.get("lines"):
        return 0, 0
    new = hang({"lines": power["lines"], "supports": power.get("supports") or []})
    clear(new, roads)
    if write:
        put(web, new)
    return fused(power), fused(new)


def _as_mapped(s: dict) -> dict:
    """A support as the map has it: before a voltage or a road made it taller, and before a line turned it."""
    s = {k: v for k, v in s.items() if k not in ("yaw", "mapped_m")} | {"height_m": s.get("mapped_m", s.get("height_m"))}
    return s | {"_was": s["height_m"]}


def hang(power: dict | None) -> dict | None:
    """
    `{lines, supports}` with every line on its supports. The input is not changed. What comes out can go in again
    and gives the same: it says what the map had (`mapped` on a line, `mapped_m` on a support made taller), and
    neither the order of things nor a line that is left out has a say in the rest.
    """
    if not power:
        return power
    todo, seen = [], set()
    # a line that has been through here is put back as it was mapped first
    raw = [{**{k: v for k, v in ln.items() if k not in ("mapped", "on")}, "coords": ln.get("mapped") or ln["coords"]} for ln in power.get("lines") or []]
    raw.sort(key=lambda ln: (0 if ln.get("kind") == "line" else 1, [list(p[:2]) for p in ln["coords"]]))
    for ln in raw:
        pts = ln.get("coords") or []
        key = tuple((p[0], p[1]) for p in pts)
        if len(pts) < 2 or key in seen:
            continue
        seen.add(key)
        todo.append(ln)
    while True:
        out = _hang(power, todo)
        if len(out["lines"]) == len(todo):
            return out
        # a line left out has claimed supports all the same: again without it, as the next run would have it
        stays = {tuple((p[0], p[1]) for p in ln.get("mapped") or ln["coords"]) for ln in out["lines"]}
        todo = [ln for ln in todo if tuple((p[0], p[1]) for p in ln["coords"]) in stays]


def _hang(power: dict, todo: list) -> dict:
    supports = [_as_mapped(s) for s in power.get("supports") or [] if not s.get("inferred")]
    supports.sort(key=lambda s: (s["x"], s["y"], s["kind"]))
    near = _Near(supports)
    lines = []
    _whose(todo, supports)
    for n, ln in enumerate(todo):
        pts = ln["coords"]
        kind = ln.get("kind") if ln.get("kind") in APART else "minor_line"
        v = volts(ln.get("voltage"))
        # an end may come in to a free tower that is another line's: where one begins and the other goes on
        found = [near.find(p[0], p[1], lambda s, d, end=i in (0, len(pts) - 1): d <= SHARED or s["_of"] == n or (end and s["_free"])) for i, p in enumerate(pts)]
        length = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(pts, pts[1:]))
        if kind == "line" and length < BUSBAR and not any(found):
            continue
        kinds = [s["kind"] for s in found if s]
        guess = max(sorted(set(kinds)), key=kinds.count) if kinds else "pole" if kind == "minor_line" or 0 < v < 100000 else "tower"
        heights = sorted(s["height_m"] for s in found if s and s["kind"] == guess)
        tall = heights[len(heights) // 2] if heights else 9.5 if kind == "minor_line" else 16.0 if guess == "pole" else 18.0 if guess == "portal" else UNTAGGED_TOWER
        stand, at = [], []
        for i, p in enumerate(pts):
            s = found[i]
            if s is None:
                if stand:
                    gap = math.hypot(p[0] - stand[-1]["x"], p[1] - stand[-1]["y"])
                    bends = 0 < i < len(pts) - 1 and _turn(pts[i - 1], p, pts[i + 1]) > TURN
                    if gap < (APART_BEND if bends else APART)[kind]:
                        continue
                    # and not just short of one that is mapped
                    if any(f and math.hypot(p[0] - f["x"], p[1] - f["y"]) < APART_BEND[kind] for f in found[i + 1:i + 3]):
                        continue
                s = {"kind": guess, "x": p[0], "y": p[1], "z": p[2] if len(p) > 2 else 0.0, "height_m": tall, "inferred": True, "_of": n, "_free": False}
                supports.append(s)
                near.add(s)
            if stand and s is stand[-1]:
                continue
            stand.append(s)
            at.append(i)
        if len(stand) < 2:
            continue
        for s in stand:
            if s["kind"] == "tower":
                s["height_m"] = max(s["height_m"], tower_height(s["height_m"], v))
        for i, s in enumerate(stand):
            if s.get("yaw") is not None and s.get("_by"):
                continue
            a, b = stand[max(0, i - 1)], stand[min(len(stand) - 1, i + 1)]
            la, lb = math.hypot(s["x"] - a["x"], s["y"] - a["y"]) or 1.0, math.hypot(b["x"] - s["x"], b["y"] - s["y"]) or 1.0
            dx = (s["x"] - a["x"]) / la + (b["x"] - s["x"]) / lb
            dy = (s["y"] - a["y"]) / la + (b["y"] - s["y"]) / lb
            if math.hypot(dx, dy) > 1e-3:
                # the viewer's angle: about its up axis, zero along +z, and its z is minus our y
                s["yaw"], s["_by"] = round(math.atan2(dx, -dy), 4), True
        lines.append(({**ln, "mapped": pts}, stand))
    out = []
    for ln, stand in lines:
        ln["coords"] = [[s["x"], s["y"], s["z"]] for s in stand]
        ln["on"] = [[s["kind"], s["height_m"], s.get("yaw") or 0.0] for s in stand]
        if [list(p) for p in ln["mapped"]] == ln["coords"]:
            del ln["mapped"]
        out.append(ln)
    for s in supports:
        if s.get("_was") not in (None, s["height_m"]):
            s["mapped_m"] = s["_was"]
        for k in ("_by", "_of", "_free", "_was"):
            s.pop(k, None)
    # an inferred support nobody ended up hanging from (its line was dropped) does not stand
    used = {(p[0], p[1]) for ln in out for p in ln["coords"]}
    return {**power, "lines": out, "supports": [s for s in supports if not s.get("inferred") or (s["x"], s["y"]) in used]}


#: how high the lowest wire hangs on a support of height 1 (the viewer's HANG, power.ts), and its sag there
LOWEST = {"tower": 0.625, "portal": 0.8, "pole": 0.81}
SAG, SAG_MAX = 0.035, 6.0
#: a wire over a road leaves this much room: high line, minor line
OVER_ROAD = {"line": 9.0, "minor_line": 6.5}
#: and nothing is made taller than this for it
TALLEST = {"tower": 75.0, "portal": 32.0, "pole": 27.0}


def clear(power: dict | None, roads: list) -> int:
    """
    Makes the supports beside a road tall enough for their wires to pass clear over it. `roads` are the lines of all
    roads, `[[x, y, z], ...]`, at the heights they are drawn at: a motorway on its bridge stands where a pole of the
    usual height ends. Changes `power`; says how many supports grew.
    """
    if not power or not power.get("lines") or not roads:
        return 0
    import numpy as np
    from shapely import STRtree
    from shapely.geometry import LineString

    roads = [c for c in roads if len(c) > 1]
    flat = [LineString([(p[0], p[1]) for p in c]) for c in roads]
    tree = STRtree(flat)
    cum = {}
    grown: dict = {}
    for ln in sorted((q for q in power["lines"] if q.get("on")), key=lambda q: (q["coords"][0][0], q["coords"][0][1], len(q["coords"]))):
        kind = ln.get("kind") if ln.get("kind") in OVER_ROAD else "minor_line"
        at = ln["coords"]
        tall = [max(o[1], grown.get((p[0], p[1]), 0.0)) for o, p in zip(ln["on"], at)]
        low = [LOWEST.get(o[0], 0.8) for o in ln["on"]]
        most = [max(o[1], TALLEST.get(o[0], 30.0)) for o in ln["on"]]
        for i in range(len(at) - 1):
            a, b = at[i], at[i + 1]
            span = math.hypot(b[0] - a[0], b[1] - a[1])
            if not 1 <= span <= 600:  # the viewer hangs no wire there
                continue
            wire = LineString([(a[0], a[1]), (b[0], b[1])])
            over_roads = []
            for k in tree.query(wire, predicate="intersects"):
                hit = wire.intersection(flat[k])
                for p in getattr(hit, "geoms", [hit]):
                    x, y = p.coords[0][:2]
                    t = math.hypot(x - a[0], y - a[1]) / span
                    if k not in cum:
                        c = np.asarray([q[:3] for q in roads[k]], float)
                        cum[k] = (np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(c[:, :2], axis=0).T))]), c[:, 2])
                    over_roads.append((t, float(np.interp(flat[k].project(p.centroid), *cum[k]))))
            # along the wire, whatever order the roads came in: what one asks for is there for the next
            for t, z in sorted(over_roads):
                drop = min(SAG_MAX, span * SAG) * 4 * t * (1 - t)
                lack = z + OVER_ROAD[kind] - ((a[2] + low[i] * tall[i]) * (1 - t) + (b[2] + low[i + 1] * tall[i + 1]) * t - drop)
                if lack <= 0:
                    continue
                # the nearer support does the more of it; where it can do no more, the other one does the rest
                wa, wb = (1 - t) * low[i], t * low[i + 1]
                up = min(most[i] - tall[i], lack * wa / (wa * wa + wb * wb))
                over = min(most[i + 1] - tall[i + 1], max(0.0, lack - up * wa) / wb) if wb > 1e-6 else 0.0
                up = min(most[i] - tall[i], max(up, (lack - over * wb) / wa)) if wa > 1e-6 else 0.0
                tall[i] = min(most[i], math.ceil((tall[i] + up) * 2) / 2)
                tall[i + 1] = min(most[i + 1], math.ceil((tall[i + 1] + over) * 2) / 2)
        for p, o, h in zip(at, ln["on"], tall):
            if h > o[1]:
                grown[(p[0], p[1])] = max(h, grown.get((p[0], p[1]), 0.0))
    # one support, one height, whoever hangs from it
    for ln in power["lines"]:
        for p, o in zip(ln["coords"], ln.get("on") or []):
            o[1] = max(o[1], grown.get((p[0], p[1]), 0.0))
    for s in power.get("supports") or []:
        h = max(s.get("height_m") or 0.0, grown.get((s["x"], s["y"]), 0.0))
        if h != s.get("height_m"):
            if not s.get("inferred"):
                s.setdefault("mapped_m", s.get("height_m"))
            s["height_m"] = h
    return len(grown)
