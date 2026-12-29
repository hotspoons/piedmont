"""
Which line is above which, and how high each lies: worked out for a whole map at once, and nothing but numbers.

A road's height comes from the survey, road by road. Under a bridge that goes wrong: the survey looks from above, so the
road below gets the height of the deck over it, and two roads that cross are at one height. Nobody compared them. Here
every crossing of the map is compared, in two steps.

ORDER. For each place where two lines cross and do not meet (`Crossing`): who is above. In this order, first that answers:

    editor      somebody said so
    height      the measured heights are a whole crossing apart, whatever the tags say
    layer/tag   the map's own layer, bridge and tunnel tags
    lidar       the survey saw something over one of the two there
    height      there is a bridge, and the measured heights are clearly apart
    surface     both have the height of one deck, and one of them jumps up to it: that one is under it
    (none)      they are at one height and nothing says bridge: they meet there, and get one height

There is no limit to the tiers of a stack: each pair says its own. Pairs near each other can contradict (a over b, b over c,
c over a). Then the answers are taken strongest first, and one that would close such a ring is turned round.

HEIGHTS. All lines at once, by least squares over the points of every line: each point is pulled to its measured height, hard
where the road lies on solid ground, softly on a deck nobody measured, not at all where the reading is known to be of
something else. A shift is spread along the road so that it stays as smooth as it was. The conditions are: room under what
passes over, no steeper than the class of road is built, one height where roads share a node, and a tunnel under its
ground. A condition weighs thousands of times more than a pull, and where they cannot all be met the least is missed.

WHOLE ROADS. A road is cut where its lanes, its class or its way of travel change, and that is nothing the ground knows of.
So the pieces that run on into each other are one line (`whole`) when it is told who is above whom and what is a tunnel:
judged one by one, a tunnel cut in two was no longer long enough to be one, and came up to the street. For the heights they
are one line only where the survey gave both the same height at their joint (`EVEN_M`): where the two are metres apart, a line
as stiff as a road made waves of the step.

The same map gives the same answer: lines and crossings are put in the order of their names first, and the smallest sum of
squares is one point. It asks for no tiles: it is run on the whole map, so there is no edge for an answer to differ at.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

#: metres of air wanted over each: a lorry, a train, a person. The surfaces are compared, so a deck's own depth is in it
ROOM_M = {"road": 4.9, "rail": 6.2, "path": 3.0}
#: less than this apart and two lines are at one height
SAME_M = 1.5
#: a track that crosses a street at less than this (the sine of the angle) runs along it
ALONG_SIN = 0.5
#: solved for this much more than wanted, so that rounding, and a point of the line a few metres off, do not eat it
SPARE_M = 0.15
#: a road this far off the bare earth is not on it
OFF_M = 1.0
#: two crossings of a line this near each other are parts of one stack
STACK_M = 40.0
#: a line that climbs like this has jumped, not climbed
JUMP = 0.3
#: a shift dies away over about this much of the road
SPREAD_M = 40.0
#: earth over a tunnel's road: its headroom, and a roof
COVER_M = 6.0
#: a hole in the ground deeper than this and shorter than that is not what a road was built down into
PIT_M, PIT_LONG_M = 3.0, 200.0
#: a tunnel under one street is at least this long
UNDERPASS_M = 25.0
#: two ends on one spot are one road when it turns by no more than this there, degrees; the second: where more than two end
RUNS_ON_DEG, RUNS_ON_AMONG_DEG = 120.0, 30.0
#: two pieces no farther apart than this where they meet bend as one line
EVEN_M = 0.3
#: a tunnel longer than this with nothing over it is under the earth, whatever the earth looks like
TUBE_M = 150.0

GROUND, SURE, SOFT, NONE = 8.0, 1.0, 0.3, 0.02
STRENGTH = {"editor": 9, "layer": 5, "far": 4, "tag": 4, "lidar": 3, "height": 2, "cut": 2, "surface": 1}


@dataclass
class Line:
    """A road or a railway: points every ten metres or so, with the height the survey gave and the bare earth there."""

    id: str
    xy: np.ndarray
    z: np.ndarray
    earth: np.ndarray  # NaN where nobody knows
    kind: str = "road"
    half: float = 4.0
    grade: float = 0.1
    spans: list = field(default_factory=list)  # (from, to, {"bridge", "tunnel", "layer"}) in metres along it
    under: list = field(default_factory=list)  # (from, to) where the survey saw something over it
    fixed: bool = False  # its height is not ours to change
    seen: np.ndarray | None = None  # where on its bridges the surface was measured at this height
    cover: np.ndarray | None = None  # metres wanted between a tunnel's road and the earth over it, if not COVER_M

    def __post_init__(self):
        self.xy, self.z, self.earth = (np.asarray(v, float) for v in (self.xy, self.z, self.earth))
        self.cum = np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(self.xy[:, :2], axis=0).T))])

    def says(self, s: float) -> dict:
        on = [t for a, b, t in self.spans if a - 1 <= s <= b + 1]
        return {"kind": self.kind, "bridge": any(t.get("bridge") for t in on), "tunnel": any(t.get("tunnel") for t in on), "layer": max((float(t.get("layer") or 0) for t in on), key=lambda v: (abs(v), v), default=0.0)}

    def at(self, s: float, v=None) -> float:
        return float(np.interp(s, self.cum, self.z if v is None else v))

    def mask(self, of: str) -> np.ndarray:
        out = np.zeros(len(self.cum), bool)
        for a, b, t in self.spans:
            if t.get(of):
                out |= (self.cum >= a - 0.5) & (self.cum <= b + 0.5)
        return out

    def below(self) -> np.ndarray:
        """where the map gives it a layer under the ground"""
        out = np.zeros(len(self.cum), bool)
        for a, b, t in self.spans:
            if float(t.get("layer") or 0) < 0:
                out |= (self.cum >= a - 0.5) & (self.cum <= b + 0.5)
        return out


@dataclass
class Crossing:
    a: int
    s: float
    b: int
    t: float
    sin: float = 1.0
    say: str | None = None  # the id of the one above, if somebody said so
    over: int | None = None  # answered: a or b, or None where they meet
    so: str = ""

    @property
    def low(self) -> int:
        return self.b if self.over == self.a else self.a


def rank(q: dict) -> float:
    """what the map says of how high a line is, against whatever it crosses: its layer, and a bridge or a tunnel without one is one up or down"""
    kind = (1.0 if q.get("bridge") else 0.0) - (1.0 if q.get("tunnel") else 0.0)
    return float(q.get("layer") or kind) + 0.4 * kind


def _muddled(q: dict) -> bool:
    """a bridge under the ground, or a tunnel over it: such a tag says nothing"""
    return bool((q["bridge"] and q["tunnel"]) or (q["bridge"] and q["layer"] < 0) or (q["tunnel"] and q["layer"] > 0))


def _jump(l: Line, s: float) -> float:
    """how steeply a line leaves the height it has at `s`, at its steepest within a deck's width or two"""
    g = np.arange(s - 40.0, s + 40.1, 5.0)
    g = g[(g >= 0) & (g <= l.cum[-1])]
    return float(np.max(np.abs(np.diff(np.interp(g, l.cum, l.z))) / 5.0)) if len(g) > 1 else 0.0


def decide(a: Line, s: float, b: Line, t: float) -> tuple[int, str]:
    """(1, why) when `a` is above, (-1, why) when `b` is, (0, "") when they meet"""
    p, q = a.says(s), b.says(t)
    gap = a.at(s) - b.at(t)
    low = b if gap > 0 else a
    if low.kind == "rail" and low.fixed:
        top, u, m = (a, s, p) if gap > 0 else (b, t, q)
        if in_cutting(top.at(u), top.at(u, top.earth), low.at(t if gap > 0 else s), m, q if gap > 0 else p):
            return (1 if gap > 0 else -1), "cut"
    say = 0 if _muddled(p) or _muddled(q) else (rank(p) > rank(q)) - (rank(p) < rank(q))
    both = p["bridge"] and q["bridge"]  # of two decks the survey sees the upper one, and may have given its height to either
    if abs(gap) > ROOM_M[low.kind] - 1.0 and not p["tunnel"] and not q["tunnel"] and not (both and say * gap < 0):
        return (1 if gap > 0 else -1), ("far" if say * gap <= 0 else "layer" if p["layer"] != q["layer"] else "tag")
    if say:
        return say, "layer" if p["layer"] and q["layer"] else "tag"
    up = [l.at(v) - l.at(v, l.earth) for l, v in ((a, s), (b, t))]  # NaN when the earth is not known
    seen = [any(u - 2 <= v <= w + 2 for u, w in l.under) for l, v in ((a, s), (b, t))]
    if seen[0] != seen[1] and not (abs(gap) < SAME_M and max(up) < SAME_M):  # it sees trees too, over two roads on the ground
        return (-1 if seen[0] else 1), "lidar"
    if abs(gap) >= SAME_M and (p["bridge"] or q["bridge"]):
        return (1 if gap > 0 else -1), "height"  # with no bridge there a metre or two is a bad reading: nothing could pass under
    if min(up) > 3.0:
        j = _jump(a, s), _jump(b, t)
        if max(j) > JUMP and min(j) < JUMP / 2:
            return (-1 if j[0] > j[1] else 1), "surface"
    return 0, ""


def in_cutting(road: float, earth: float, rail: float, says: dict, rail_says: dict) -> bool:
    """
    A street on the ground, and a railway under it that no tag puts on a level: it runs in a cutting the survey does not
    see for the street's own deck. How deep is a guess from the earth farther off, so the street is not raised for it.
    """
    plain = not any(q.get(k) for q in (says, rail_says) for k in ("bridge", "tunnel", "layer"))
    return plain and road - rail >= SAME_M and abs(road - earth) < SAME_M


def in_street(a: Line, s: float, b: Line, t: float, sin: float) -> bool:
    """
    A streetcar's track at the height of the street, which the survey saw from above with nothing over it, or which it
    runs along: it lies in the street, and goes over the bridge with it. The track seldom has the tags of the bridge, and
    H Street was put six metres over its own streetcar for that.
    """
    road, u, rail, v = (b, t, a, s) if a.kind == "rail" else (a, s, b, t)
    if rail.kind != "rail" or not rail.fixed or road.kind == "rail" or abs(road.at(u) - rail.at(v)) >= SAME_M:
        return False
    q, p = rail.says(v), road.says(u)
    if any(q[k] for k in ("bridge", "tunnel", "layer")) or p["tunnel"] or p["layer"] < 0:
        return False
    return sin <= ALONG_SIN or (road.seen is not None and bool(road.seen[int(np.argmin(np.abs(road.cum - u)))]))


def order(lines: list[Line], crossings: list[Crossing]) -> None:
    """Answer every crossing (`over`, `so`), so that no stack stands on itself."""
    for c in crossings:
        a, b = lines[c.a], lines[c.b]
        if c.say in (a.id, b.id):
            c.over, c.so = (c.a if c.say == a.id else c.b), "editor"
            continue
        up, c.so = (0, "") if in_street(a, c.s, b, c.t, c.sin) else decide(a, c.s, b, c.t)
        c.over = None if not up else c.a if up > 0 else c.b
    at: dict[int, list] = {}  # line -> (metres along it, the line below, metres along that) of the answers kept
    size = {id(c): abs(lines[c.a].at(c.s) - lines[c.b].at(c.t)) for c in crossings}
    for c in sorted((c for c in crossings if c.over is not None), key=lambda c: (-STRENGTH[c.so], -round(size[id(c)], 3), lines[c.a].id, lines[c.b].id, round(c.s, 2), round(c.t, 2))):
        for turn in (False, True):
            top, bottom = ((c.a, c.s), (c.b, c.t)) if c.over == c.a else ((c.b, c.t), (c.a, c.s))
            if not _leads(at, bottom, top):
                break
            if turn or c.so == "editor":
                break
            c.over, c.so = bottom[0], "ring"
        at.setdefault(top[0], []).append((top[1], *bottom))


def _leads(at, start, goal) -> bool:
    """can one go down from `start` to `goal`, from each line to one it passes over near by?"""
    todo, been = [start], set()
    while todo:
        i, s = todo.pop()
        if i == goal[0] and abs(s - goal[1]) <= STACK_M:
            return True
        for u, k, t in at.get(i, ()):
            if abs(u - s) <= STACK_M and (k, t) not in been:
                been.add((k, t))
                todo.append((k, t))
    return False


def _heads(l: Line, end: int) -> np.ndarray:
    """which way a line leaves from its first point (0) or its last (-1), inward, over ten metres or so"""
    long = float(l.cum[-1])
    at = (0.0, min(10.0, long)) if end == 0 else (long, max(0.0, long - 10.0))
    p, q = (np.array([np.interp(s, l.cum, l.xy[:, k]) for k in (0, 1)]) for s in at)
    return (q - p) / max(1e-9, float(np.hypot(*(q - p))))


def whole(lines: list[Line], crossings: list[Crossing], ties, step: float = np.inf) -> tuple[list[Line], list[tuple[int, np.ndarray]]]:
    """
    The lines with those that run on into each other put together, and for each old one which new one it is in and which
    of that one's points are its own, in its own order. Two that cross each other are left apart: a line has no order with itself.
    `step`: put together only where the heights of the two are no farther apart.
    """
    lead: dict = {}  # an end of a line -> another on the same spot, down to the first of them

    def first(e):
        while lead.setdefault(e, e) != e:
            e = lead[e]
        return e

    def end_at(n: int, v: float):
        l = lines[n]
        return None if l.fixed or l.kind != "road" or len(l.cum) < 2 else (n, 0) if v < 0.5 else (n, -1) if v > l.cum[-1] - 0.5 else None

    for i, s, k, t in ties:
        p, q = end_at(i, s), end_at(k, t)
        if p and q and p[0] != q[0]:
            lead[max(first(p), first(q))] = min(first(p), first(q))
    spots: dict = {}
    for e in lead:
        spots.setdefault(first(e), []).append(e)
    pairs = []
    for ends in spots.values():
        for x, a in enumerate(ends := sorted(ends, key=lambda e: (lines[e[0]].id, e[1]))):
            for b in ends[x + 1:]:
                if a[0] == b[0] or abs(lines[a[0]].z[a[1]] - lines[b[0]].z[b[1]]) > step or np.hypot(*(lines[a[0]].xy[a[1], :2] - lines[b[0]].xy[b[1], :2])) > 1.0:
                    continue
                turn = float(np.degrees(np.arccos(np.clip(-_heads(lines[a[0]], a[1]) @ _heads(lines[b[0]], b[1]), -1, 1))))
                if turn <= (RUNS_ON_DEG if len(ends) == 2 else RUNS_ON_AMONG_DEG):
                    pairs.append((round(turn + (15.0 if lines[a[0]].grade != lines[b[0]].grade else 0.0), 3), lines[a[0]].id, lines[b[0]].id, a, b))
    group = list(range(len(lines)))
    meets: dict[int, set] = {}
    for c in crossings:
        meets.setdefault(c.a, set()).add(c.b)
        meets.setdefault(c.b, set()).add(c.a)
    members = {i: [i] for i in group}
    on: dict = {}
    for *_, a, b in sorted(pairs):
        g, h = group[a[0]], group[b[0]]
        if a in on or b in on or g == h or any(q in meets.get(p, ()) for p in members[g] for q in members[h]):
            continue
        on[a], on[b] = b, a
        for q in members.pop(h):
            group[q] = g
            members[g].append(q)
    out: list[Line] = []
    to: list = [None] * len(lines)
    for i, l in enumerate(lines):
        if to[i] is not None:
            continue
        if len(members[group[i]]) == 1:
            to[i] = (len(out), np.arange(len(l.cum)))
            out.append(l)
            continue
        run = min((q for q in members[group[i]] if (q, 0) not in on or (q, -1) not in on), key=lambda q: lines[q].id)
        chain, end = [], 0 if (run, 0) not in on else -1
        while run is not None:
            chain.append((run, end))
            run, end = on.get((run, -1 if end == 0 else 0), (None, 0))
        n, at = 0, []
        for q, e in chain:  # each one's first point is the last of the one before
            m = len(lines[q].cum)
            at.append(np.arange(m) + n if e == 0 else np.arange(m)[::-1] + n)
            n += m - 1
        col = lambda f, fill: np.concatenate([(v if e == 0 else v[::-1])[0 if k == 0 else 1:] for k, (q, e) in enumerate(chain) for v in [np.full(len(lines[q].cum), fill) if f(lines[q]) is None else f(lines[q])]])  # noqa: E731
        ls = [lines[q] for q, _ in chain]
        w = Line(min(q.id for q in ls), col(lambda q: q.xy, 0.0), col(lambda q: q.z, 0.0), col(lambda q: q.earth, np.nan), "road", max(q.half for q in ls), max(q.grade for q in ls),
                 seen=None if all(q.seen is None for q in ls) else col(lambda q: q.seen, False), cover=None if all(q.cover is None for q in ls) else col(lambda q: q.cover, COVER_M))
        for (q, _), k in zip(chain, at):
            to[q] = (len(out), k)
            for a, b, *t in lines[q].spans:
                w.spans.append((*sorted(_onto(lines[q], w, k, v) for v in (a, b)), *t))
            for a, b in lines[q].under:
                w.under.append(tuple(sorted(_onto(lines[q], w, k, v) for v in (a, b))))
        w.spans.sort(key=lambda v: v[:2])
        w.under.sort()
        out.append(w)
    return out, to


def _onto(part: Line, w: Line, k: np.ndarray, s: float) -> float:
    """metres along the whole line of what is `s` metres along a part of it"""
    return float(np.interp(s, part.cum, w.cum[k]))


def _on_whole(lines, crossings, ties, step: float = np.inf):
    """(the whole lines, `to` of `whole`, the crossings told in them)"""
    ls, to = whole(lines, crossings, ties, step)
    at = lambda i, s: (to[i][0], _onto(lines[i], ls[to[i][0]], to[i][1], s))  # noqa: E731
    cs = []
    for c in crossings:
        (a, s), (b, t) = at(c.a, c.s), at(c.b, c.t)
        say = ls[a].id if c.say == lines[c.a].id else ls[b].id if c.say == lines[c.b].id else None
        cs.append(Crossing(a, s, b, t, c.sin, say, None if c.over is None else a if c.over == c.a else b, c.so))
    return ls, to, cs, at


def under_earth(lines: list[Line], crossings: list[Crossing], ties) -> list[np.ndarray]:
    """`buried`, of whole roads, told for each piece"""
    ls, to, cs, _ = _on_whole(lines, crossings, ties)
    deep = buried(ls, cs)
    return [deep[w][k] for w, k in to]


def buried(lines: list[Line], crossings: list[Crossing]) -> list[np.ndarray]:
    """
    Which points lie under the earth. Not all that is tagged a tunnel does: a road on the ground under a wide deck, or
    under a building, is called one too. It does if a street on the ground passes over it (a bridge is none, over a short one), if the earth stands over its
    mouths, or if it is long and nothing up in the air explains it.
    """
    over: dict[int, list] = {}
    for c in crossings:
        if c.over is not None:
            lo, u, v = (c.a, c.s, c.t) if c.low == c.a else (c.b, c.t, c.s)
            over.setdefault(lo, []).append((u, lines[c.over].at(v) - lines[lo].at(u, lines[lo].earth), lines[c.over].says(v)["bridge"]))
    out = []
    for i, l in enumerate(lines):
        yes = np.zeros(len(l.cum), bool)
        for a, b in _tubes(l):
            on = (l.cum >= a - 0.5) & (l.cum <= b + 0.5) & np.isfinite(l.earth)
            if not on.any():
                continue
            up = [np.inf if deck and b - a <= TUBE_M else h for u, h, deck in over.get(i, []) if a - 5 <= u <= b + 5]
            hill = float(np.max(l.earth[on] - np.interp(l.cum[on], [a, b], [l.at(max(0.0, a - 10), l.earth), l.at(min(l.cum[-1], b + 10), l.earth)])))
            if hill > 3.0 or any(h < 3.0 for h in up) or (not up and b - a > TUBE_M):
                yes |= on
        out.append(yes)
    return out


def no_underpass(runs: list, beneath: list) -> list:
    """
    The runs under the earth that are tunnels. Ten metres of one under a street are an underpass: the street is a deck,
    and the cut is open on both sides. `beneath`: from where to where the road lies under decks.
    """
    return [q for q in runs if q[1] - q[0] >= UNDERPASS_M or not any(a < q[1] + 20 and b > q[0] - 20 for a, b in beneath)]


def _tubes(l: Line) -> list[list[float]]:
    out: list[list[float]] = []
    for a, b, t in sorted((q for q in l.spans if q[2].get("tunnel")), key=lambda q: q[:2]):
        if out and a - out[-1][1] < 5:
            out[-1][1] = max(b, out[-1][1])
        else:
            out.append([a, b])
    return out


def cliffs(l: Line, way: int = 1) -> list[tuple[int, int]]:
    """from which point to which a line stands on something it jumped up to and drops off again: no road does. `way` -1: lies in a hole"""
    d = way * np.diff(l.z) / np.maximum(np.diff(l.cum), 0.5)
    out, up = [], None
    for k, v in enumerate(d):
        if v > JUMP:
            up = k + 1 if up is None else up
        elif v < -JUMP and up is not None:
            j = k
            while j + 1 < len(d) and d[j + 1] < -JUMP:
                j += 1
            while up > 1 and d[up - 2] > JUMP / 2:  # the foot of the jump, between two points, is as wrong as the rest
                up -= 1
            while j + 2 < len(l.cum) and d[j + 1] < -JUMP / 2:
                j += 1
            out.append((up, j))
            up = None
    return out


def wanted(lines: list[Line], crossings: list[Crossing], deep_in: list[np.ndarray] | None = None) -> tuple[list[np.ndarray], list[np.ndarray]]:
    """The height each point is pulled to, and how hard: the survey's, except where that read something else."""
    pull, hard = [], []
    deep_in = deep_in or buried(lines, crossings)
    lows: dict[int, list] = {}
    tops: dict[int, list] = {}
    for c in crossings:
        if c.over is not None:
            top = c.over
            (u, v) = (c.s, c.t) if c.over == c.b else (c.t, c.s)  # along the lower, along the upper
            lows.setdefault(c.low, []).append((u, top, v, c.sin))
            tops.setdefault(top, []).append(v)
    for i, l in enumerate(lines):
        m, w = l.z.copy(), np.full(len(l.z), SURE)
        if l.fixed:
            pull.append(m)
            hard.append(w)
            continue
        br, tn = l.mask("bridge"), deep_in[i]
        off = np.where(np.isfinite(l.earth), l.z - l.earth, 0.0)
        w[br] = SOFT if l.seen is None else np.where(l.seen[br], SURE, SOFT)
        w[~br & np.isfinite(l.earth) & (np.abs(off) <= OFF_M)] = GROUND  # a deck gives way before the ground does
        bad = tn.copy()
        # up in the air with nothing under it that says so: the deck over it was read, or it is a bridge the map does not have
        up = (off > OFF_M) & ~br & ~tn
        marks = sorted([(u, -1) for u, *_ in lows.get(i, [])] + [(v, 1) for v in tops.get(i, [])] + [((a + b) / 2, -1) for a, b in l.under])
        for a, b in _runs(up):
            near = [q for q in marks if l.cum[a] - 12 <= q[0] <= l.cum[b] + 12]
            if not near or max(_jump(l, l.cum[a]), _jump(l, l.cum[b])) < JUMP:
                continue
            at = np.array([q[0] for q in near])
            sign = np.array([q[1] for q in near])[np.argmin(np.abs(l.cum[a:b + 1, None] - at[None, :]), axis=1)]
            m[a:b + 1] = np.where(sign < 0, l.earth[a:b + 1], m[a:b + 1])
            w[a:b + 1] = SOFT
        # the map has it below the ground, in the open or under a plaza, and the survey a storey over it: that was the roof
        roof = (off > OFF_M) & ~br & ~tn & l.below()
        bad |= roof
        # under the ground with no tunnel there: the survey had nothing, or the ground was made higher since
        deep = (off < -OFF_M) & ~br & ~tn
        for u, *_ in lows.get(i, []):
            deep &= np.abs(l.cum - u) > STACK_M  # but the earth right under a deck is a guess
        m[deep] = l.earth[deep]
        # jumped up and down again with something over it there, or too short for anything: that something was read
        for a, b in cliffs(l):
            lo = any(l.cum[a] - 12 <= u <= l.cum[b] + 12 for u, *_ in lows.get(i, [])) or any(u <= l.cum[b] + 12 and v >= l.cum[a] - 12 for u, v in l.under)
            hi = br[a:b + 1].any() or any(l.cum[a] - 12 <= v <= l.cum[b] + 12 for v in tops.get(i, []))
            if (lo and l.cum[b] - l.cum[a] < 250 and not br[a:b + 1].any()) or (not hi and l.cum[b] - l.cum[a] < 40):
                bad[a:b + 1] = True
        # fell into a hole and came out again, with no street over it and no tunnel, nor one that opens into it: a building pit in the week of the survey
        for a, b in cliffs(l, -1):
            if a < 1 or b + 1 >= len(l.cum) or l.cum[b] - l.cum[a] > PIT_LONG_M or min(l.z[a - 1], l.z[b + 1]) - np.median(l.z[a:b + 1]) < PIT_M:
                continue
            if not any(l.cum[a] - 20 <= u <= l.cum[b] + 20 for u, *_ in lows.get(i, [])) and not any(u <= l.cum[b] + 20 and v >= l.cum[a] - 20 for u, v in l.under) and not (tn | br)[a - 1:b + 2].any():
                bad[a:b + 1] = True
        # right under a deck, at about the height of it
        for u, k, v, sin in lows.get(i, []):
            reach = lines[k].half / max(0.3, sin) + 7.0
            on = np.abs(l.cum - u) <= reach
            bad |= on & (m > lines[k].at(v) - ROOM_M[l.kind] + 1.0)
        for a, b in l.under:
            bad |= (l.cum >= a - 5) & (l.cum <= b + 5) & (off > OFF_M) & ~br & (m == l.z)
        ok = ~bad & np.isfinite(m)
        if ok.any():
            m[~ok] = np.interp(l.cum[~ok], l.cum[ok], m[ok])
            w[~ok] = NONE
        else:
            m, w = np.nan_to_num(l.z.copy()), np.full(len(l.z), NONE)
        pull.append(m)
        hard.append(w)
    return pull, hard


def _runs(on: np.ndarray) -> list[tuple[int, int]]:
    e = np.flatnonzero(np.diff(np.concatenate([[0], on.astype(int), [0]])))
    return [(int(a), int(b) - 1) for a, b in zip(e[::2], e[1::2])]


def heights(lines: list[Line], crossings: list[Crossing], ties: list[tuple[int, float, int, float]], deep_in: list[np.ndarray] | None = None) -> list[np.ndarray]:
    """The height of every point of every line. `ties`: (line, metres along, line, metres along) of one node; `deep_in`: `buried`, if known."""
    from scipy.sparse import coo_matrix, diags
    from scipy.sparse.linalg import splu

    if not lines:
        return []
    deep_in = deep_in or buried(lines, crossings)
    pull, hard = wanted(lines, crossings, deep_in)
    n0 = np.concatenate([[0], np.cumsum([len(l.cum) for l in lines])])
    m, w = np.concatenate(pull), np.concatenate(hard)
    n = len(m)
    step = np.concatenate([np.gradient(l.cum) if len(l.cum) > 1 else [1.0] for l in lines])
    w = w * np.maximum(step, 0.5)
    w[np.concatenate([np.full(len(l.cum), l.fixed) for l in lines])] = 1e7

    # --- stiffness: how much the shift bends
    rows = []
    for k, l in enumerate(lines):
        if len(l.cum) > 2 and not l.fixed:
            h = np.maximum(np.diff(l.cum), 0.5)
            a, b = h[:-1], h[1:]
            i = n0[k] + np.arange(len(a))
            scale = np.sqrt(SPREAD_M**4 / 4 * (a + b) / 2)
            rows.append((i, scale * 2 / (a * (a + b)), -scale * 2 / (a * b), scale * 2 / (b * (a + b))))
    if rows:
        i, p, q, r = (np.concatenate(v) for v in zip(*rows))
        k = np.arange(len(i))
        B = coo_matrix((np.concatenate([p, q, r]), (np.tile(k, 3), np.concatenate([i, i + 1, i + 2]))), shape=(len(i), n)).tocsr()
        stiff = (B.T @ B).tocsc()
    else:
        stiff = coo_matrix((n, n)).tocsc()

    # --- the conditions: J z >= c, weighed by rho; both ways for a tie
    J, need, rho = [], [], []

    def point(i: int, s: float):
        l = lines[i]
        if len(l.cum) == 1:
            return [(n0[i], 1.0)]
        k = int(np.clip(np.searchsorted(l.cum, s, "right") - 1, 0, len(l.cum) - 2))
        t = float(np.clip((s - l.cum[k]) / max(1e-9, l.cum[k + 1] - l.cum[k]), 0, 1))
        return [(n0[i] + k, 1 - t), (n0[i] + k + 1, t)]

    def add(plus, minus, c, r):
        J.append([*plus, *[(k, -v) for k, v in minus]])
        need.append(c)
        rho.append(r)

    for c in crossings:
        if c.over is None or c.so == "cut":
            continue
        (hi, u), (lo, v) = ((c.a, c.s), (c.b, c.t)) if c.over == c.a else ((c.b, c.t), (c.a, c.s))
        add(point(hi, u), point(lo, v), ROOM_M[lines[lo].kind] + SPARE_M, 1e5)
    same = [*ties, *[(c.a, c.s, c.b, c.t) for c in crossings if c.over is None and "rail" not in (lines[c.a].kind, lines[c.b].kind)]]
    for i, s, k, t in same:
        p, q = point(i, s), point(k, t)
        add(p, q, 0.0, 1e6)
        add(q, p, 0.0, 1e6)
    few = len(J)
    r = np.repeat(np.arange(few), [len(q) for q in J]) if few else np.zeros(0, int)
    c = np.array([k for q in J for k, _ in q], int)
    v = np.array([x for q in J for _, x in q], float)
    parts = [coo_matrix((v, (r, c)), shape=(few, n))]
    needs, rhos = [np.array(need, float)], [np.array(rho, float)]
    ga, gl = [], []
    out_of = _daylight(lines, ties, deep_in)
    for k, l in enumerate(lines):
        if len(l.cum) > 1 and not l.fixed:
            h = np.diff(l.cum)
            lim = np.full(len(h), l.grade)
            # a hill that is there is there, however the class is built elsewhere
            solid = hard[k] == GROUND
            real = np.abs(np.diff(pull[k])) / np.maximum(h, 0.5)
            lim = np.where(solid[1:] & solid[:-1], np.maximum(lim, np.minimum(real, 1.5 * l.grade)), lim)
            ga.append(n0[k] + np.arange(len(h)))
            gl.append(lim * h * 0.97 + 0.01)
            for sgn, of, r_ in ((-1.0, "tunnel", 300.0), (1.0, "bridge", 100.0)):
                on = (deep_in[k] if of == "tunnel" else l.mask(of)) & np.isfinite(l.earth)
                if of == "tunnel":
                    on &= ~_near_ends(l, 12.0)
                g = np.flatnonzero(on)
                if len(g):
                    e = l.earth[g] - np.minimum(COVER_M if l.cover is None else l.cover[g], out_of[k][g]) if of == "tunnel" else l.earth[g]
                    parts.append(coo_matrix((np.full(len(g), sgn), (np.arange(len(g)), n0[k] + g)), shape=(len(g), n)))
                    needs.append(sgn * e)
                    rhos.append(np.full(len(g), r_))
    if ga:
        g, lim = np.concatenate(ga), np.concatenate(gl)
        k = np.arange(len(g))
        D = coo_matrix((np.concatenate([np.ones(len(g)), -np.ones(len(g))]), (np.concatenate([k, k]), np.concatenate([g + 1, g]))), shape=(len(g), n))
        parts += [D, -D]
        needs += [-lim, -lim]
        rhos += [np.full(len(g), 2e4)] * 2
    from scipy.sparse import vstack

    A = vstack(parts).tocsr()
    need_, rho_ = np.concatenate(needs), np.concatenate(rhos)

    base = (stiff + diags(w)).tocsc()

    def cost(d):
        short = np.maximum(need_ - A @ (m + d), 0)
        return 0.5 * float(d @ (base @ d)) + 0.5 * float(rho_ @ (short * short))

    # --- which conditions bite is found by trying: a few rounds, and each only ever gets better
    d = np.zeros(n)
    now, last = cost(d), None
    for _ in range(60):
        on = A @ (m + d) < need_
        if last is not None and np.array_equal(on, last):
            break
        last = on
        a = A[on]
        ar = a.multiply(rho_[on][:, None]).tocsr()
        new = splu((base + a.T @ ar).tocsc(), permc_spec="MMD_AT_PLUS_A", options={"SymmetricMode": True}, diag_pivot_thresh=0.01).solve(ar.T @ (need_[on] - a @ m))
        t = 1.0
        while t > 1e-3:
            c_ = cost(d + t * (new - d))
            if c_ < now:
                break
            t /= 2
        else:
            break
        d, now = d + t * (new - d), c_
    out = m + d
    return [l.z.copy() if l.fixed else out[n0[k]:n0[k + 1]] for k, l in enumerate(lines)]


def _daylight(lines: list[Line], ties, deep_in: list[np.ndarray]) -> list[np.ndarray]:
    """
    For each point the most earth there can be over it: a tunnel that runs into a street on the ground (another line, so
    its own end says nothing) has none there, and goes down from it no faster than its class. The service tunnel under
    L'Enfant Plaza had its six metres right up to the street, and pulled street and ramps five metres down.
    """
    out = [np.full(len(l.cum), np.inf) for l in lines]
    for i, s, k, t in [*ties, *[(k, t, i, s) for i, s, k, t in ties]]:
        a, b = lines[i], lines[k]
        n, m = int(np.argmin(np.abs(a.cum - s))), int(np.argmin(np.abs(b.cum - t)))
        if deep_in[i][n] and not deep_in[k][m] and abs(b.z[m] - b.earth[m]) <= OFF_M and not b.says(t)["bridge"]:
            out[i] = np.minimum(out[i], np.maximum(0.0, np.abs(a.cum - s) - 5.0) * a.grade * 0.9)
    return out


def _near_ends(l: Line, reach: float) -> np.ndarray:
    """within `reach` of a tunnel's mouth: there it comes out of its hill"""
    out = np.zeros(len(l.cum), bool)
    for a, b in _tubes(l):
        for e in (a, b):
            if 5 < e < l.cum[-1] - 5:  # a road that ends in the tunnel goes on in it as another
                out |= np.abs(l.cum - e) < reach
    return out


def bed(s: np.ndarray, earth: np.ndarray) -> np.ndarray:
    """A railway's height by the earth under it. No train climbs onto a road: where the earth jumps up under its line, that is a deck over it."""
    low = np.where(np.isfinite(earth), earth, np.inf)
    return np.min(low[None, :] + 0.04 * np.abs(s[:, None] - s[None, :]), axis=1)


def solve(lines: list[Line], crossings: list[Crossing], ties: list[tuple[int, float, int, float]]) -> list[np.ndarray]:
    """Order, of whole roads, then heights. The lines are put in the order of their ids first; the answer comes back in the order given."""
    by = sorted(range(len(lines)), key=lambda i: lines[i].id)
    to = {old: new for new, old in enumerate(by)}
    ls = [lines[i] for i in by]
    for c in crossings:
        c.a, c.b = to[c.a], to[c.b]
        if c.a > c.b:
            c.a, c.s, c.b, c.t = c.b, c.t, c.a, c.s
    cs = sorted(crossings, key=lambda c: (c.a, c.b, c.s, c.t))
    ts = sorted((to[i], s, to[k], t) if to[i] < to[k] else (to[k], t, to[i], s) for i, s, k, t in ties)
    ws, part, wc, _ = _on_whole(ls, cs, ts)
    order(ws, wc)
    for c, w in zip(cs, wc):
        c.over, c.so = None if w.over is None else c.a if w.over == part[c.a][0] else c.b, w.so
    deep = buried(ws, wc)
    hs, bit, hc, at = _on_whole(ls, cs, ts, EVEN_M)
    deep_in = [np.zeros(len(h.cum), bool) for h in hs]
    for (w, k), (h, m) in zip(part, bit):
        deep_in[h][m] |= deep[w][k]
    ht = [(*p, *q) for i, s, k, t in ts for p, q in [(at(i, s), at(k, t))] if p[0] != q[0] or abs(p[1] - q[1]) > 1.0]
    z = heights(hs, hc, ht, deep_in)
    z = [z[h][m].copy() for h, m in bit]
    for c in crossings:
        c.a, c.b, c.over = by[c.a], by[c.b], None if c.over is None else by[c.over]
    out: list = [None] * len(lines)
    for new, old in enumerate(by):
        out[old] = z[new]
    return out
