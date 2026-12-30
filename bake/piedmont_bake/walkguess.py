"""
Which street has a sidewalk that nobody mapped: asked of the streets it connects to.

A street is cut into BLOCKS at its crossings, and each side of a block has an answer of its own: yes where a sidewalk is
mapped beside it or its way is tagged with one, no where its way is tagged without, or none. A side without an answer
takes that of the streets of its own kind it can be walked to from within REACH_M, along streets and not across a main
road; the nearer has more to say. Where none of them has an answer, a street built up as only a town is has one, and any
other has none: better none than made up.
"""
from __future__ import annotations

import heapq
import math
from collections import defaultdict

import numpy as np

LANE_M, VERGE_M, WALK_M = 3.66, 2.0, 1.5
#: streets that are like each other
KIND = {"residential": 0, "living_street": 0, "unclassified": 0, "tertiary": 1, "secondary": 2, "primary": 2}
#: what is not crossed
MAIN = {"motorway", "trunk", "primary", "secondary"}
#: (chosen by the test in walkways.py: at 400 m it finds less and is right less often. Asking for more than one short
#: piece of evidence made it worse as well)
REACH_M = 1500.0
#: an answer this far off counts half
HALF_M = 300.0
#: this share of the SIDE_M to either side of a street under roofs is a town. Of the streets whose answer is known, 92 to
#: 96 % of those have a sidewalk, on six maps, and 65 % of those with next to nothing beside them.
TOWN, SIDE_M = 0.25, 40.0
STEP_M = 8.0
#: a mapped sidewalk this near to where one would lie is it
NEAR_M = 7.0
#: the other half of a divided street is within twice this
MEDIAN_M = 16.0
YES, NO, NONE = 1, -1, 0


def lanes(tags: dict, highway: str) -> int:
    for k in ("lanes", "lanes:forward"):
        try:
            n = int(str(tags.get(k, "")).split(";")[0])
            if 1 <= n <= 12:
                return n
        except (TypeError, ValueError):
            pass
    return 4 if highway in ("motorway", "trunk", "primary") else 2


def tagged(p: dict, side: str) -> int:
    """What a way's tags say of its own left or right."""
    v = str(p.get(f"sidewalk:{side}") or p.get("sidewalk:both") or "").lower()
    if v:
        return NO if v in ("no", "none") else YES
    v = str(p.get("sidewalk") or "").lower()
    if v in ("no", "none"):
        return NO
    if v in ("both", "yes", "separate"):
        return YES
    if v in ("left", "right"):
        return YES if v == side else NO
    return NONE


class Block:
    __slots__ = ("road", "kind", "main", "a", "b", "s0", "s1", "says", "name", "bare")

    def __init__(self, road, kind, main, a, b, s0, s1, name):
        self.road, self.kind, self.main, self.a, self.b, self.s0, self.s1, self.name = road, kind, main, a, b, s0, s1, name
        self.says = [NONE, NONE]  # left, right
        self.bare: list = [[(s0, s1)], [(s0, s1)]]  # where on each side nothing is mapped yet, and it is no median


def _key(p) -> tuple:
    return (round(p[0]), round(p[1]))


def blocks(roads: list[dict]) -> tuple[list[Block], set]:
    """(the blocks of all streets that may have a sidewalk, the nodes on main roads)."""
    # a node is where two roads have a point in common; a point may round to either side
    seen: dict = defaultdict(set)
    for i, r in enumerate(roads):
        for p in r["line"]:
            seen[_key(p)].add(i)

    def at(p):
        x, y = _key(p)
        best = None
        for dx in (0, -1, 1):
            for dy in (0, -1, 1):
                k = (x + dx, y + dy)
                if k in seen and (best is None or len(seen[k]) > len(seen[best])):
                    best = k
        return best

    out, main = [], set()
    for i, r in enumerate(roads):
        line = r["line"]
        if len(line) < 2:
            continue
        s = np.r_[0.0, np.cumsum([math.dist(a, b) for a, b in zip(line, line[1:])])]
        nodes = [at(p) for p in line]
        big = r["highway"] in MAIN
        if big:
            main.update(nodes)
        if r["highway"] not in KIND:
            continue
        last = 0
        for k in range(1, len(line)):
            if k < len(line) - 1 and len(seen[nodes[k]]) < 2:
                continue
            if s[k] - s[last] > 1:
                out.append(Block(i, KIND[r["highway"]], big, nodes[last], nodes[k], float(s[last]), float(s[k]), r.get("name") or r["id"]))
                last = k
    return out, main


def _stations(roads: list[dict], B: list[Block]):
    from shapely import line_interpolate_point, linestrings

    L = {b.road: None for b in B}
    for i in L:
        L[i] = linestrings(np.asarray(roads[i]["line"], float)[:, :2])
    who, s = [], []
    for n, b in enumerate(B):
        k = max(1, int(round((b.s1 - b.s0) / STEP_M)))
        for q in range(k):
            who.append(n)
            s.append(b.s0 + (q + 0.5) * (b.s1 - b.s0) / k)
    who, s = np.asarray(who), np.asarray(s)
    lines = np.asarray([L[B[n].road] for n in who], object)
    a, z = line_interpolate_point(lines, np.maximum(s - 2, 0)), line_interpolate_point(lines, s + 2)
    from shapely import get_x, get_y

    p = np.column_stack([(get_x(a) + get_x(z)) / 2, (get_y(a) + get_y(z)) / 2])
    d = np.column_stack([get_x(z) - get_x(a), get_y(z) - get_y(a)])
    d /= np.maximum(np.hypot(d[:, 0], d[:, 1]), 1e-9)[:, None]
    return who, p, d


def _beside(p, d, lines, reach):
    """For each point the nearest line within reach that runs along `d`: (its index or -1, 1 or -1 for the same way or against)."""
    from shapely import STRtree, get_x, get_y, line_interpolate_point, line_locate_point, points

    hit, sign, best = np.full(len(p), -1), np.zeros(len(p)), np.full(len(p), np.inf)
    if not len(lines) or not len(p):
        return hit, sign
    lines = np.asarray(lines, object)
    q = points(p)
    i, j = STRtree(lines).query(q, predicate="dwithin", distance=reach)
    at = line_locate_point(lines[j], q[i])
    a, z = line_interpolate_point(lines[j], np.maximum(at - 2, 0)), line_interpolate_point(lines[j], at + 2)
    v = np.column_stack([get_x(z) - get_x(a), get_y(z) - get_y(a)])
    c = (v * d[i]).sum(axis=1) / np.maximum(np.hypot(v[:, 0], v[:, 1]), 1e-9)
    m = line_interpolate_point(lines[j], at)
    far = np.hypot(get_x(m) - p[i, 0], get_y(m) - p[i, 1])
    for n in np.where(np.abs(c) > 0.85)[0]:
        if far[n] < best[i[n]]:
            best[i[n]], hit[i[n]], sign[i[n]] = far[n], j[n], np.sign(c[n])
    return hit, sign


def evidence(roads: list[dict], B: list[Block], walks: list, ways: list[tuple]) -> None:
    """Fills in what each side `says`, and where it is `bare`. `walks`: the mapped sidewalks as lines; `ways`: (line, tags) as mapped."""
    from shapely import linestrings

    if not B:
        return
    who, p, d = _stations(roads, B)
    hit, sign = _beside(p, d, [w[0] for w in ways], 2.5)
    off = np.array([lanes(roads[b.road].get("tags") or {}, roads[b.road]["highway"]) * LANE_M / 2 + VERGE_M + WALK_M / 2 for b in B])[who]
    left = np.column_stack([-d[:, 1], d[:, 0]])
    n, first = np.bincount(who, minlength=len(B)), np.searchsorted(who, np.arange(len(B)))
    # the other half of a divided street, to its left: between the two nobody walks
    half = {i for i, r in enumerate(roads) if str(r.get("oneway")) in ("yes", "1", "true") and len(r["line"]) > 1 and not r.get("circle")}
    halves, median = [linestrings(np.asarray(roads[i]["line"], float)[:, :2]) for i in sorted(half)], np.zeros(len(p), bool)
    one = np.array([b.road in half for b in B])[who]
    if halves and one.any():
        other, way = _beside(p[one] + left[one] * MEDIAN_M, d[one], halves, MEDIAN_M - 1)
        median[one] = (other >= 0) & (way < 0)
    for side in (0, 1):
        there, _ = _beside(p + left * (off * (1 if side == 0 else -1))[:, None], d, walks, NEAR_M)
        says = np.zeros(len(p), int)
        for k in np.where(hit >= 0)[0]:
            says[k] = tagged(ways[hit[k]][1], ("left", "right")[side if sign[k] > 0 else 1 - side])
        yes = np.bincount(who, (there >= 0) | (says == YES), minlength=len(B)) / np.maximum(n, 1)
        no = np.bincount(who, (there < 0) & (says == NO), minlength=len(B)) / np.maximum(n, 1)
        full = (there >= 0) | (median & (side == 0) & (says != YES))
        for i, b in enumerate(B):
            b.says[side] = YES if yes[i] >= 0.5 else NO if no[i] >= 0.5 else NONE
            here, step = full[first[i]:first[i] + n[i]], (b.s1 - b.s0) / n[i]
            if here.any():
                b.bare[side] = [(b.s0 + k * step, b.s0 + (k + 1) * step) for k in np.where(~here)[0]]


def roofs(roads: list[dict], B: list[Block], buildings: list[dict]) -> np.ndarray:
    """For each block the share of the SIDE_M to either side of it that is under roofs."""
    from shapely import STRtree, points
    from shapely.geometry import LineString
    from shapely.ops import substring

    at, roof = [], []
    for b in buildings:
        ring = b.get("ring") or []
        if len(ring) > 2:
            x, y = np.asarray([p[0] for p in ring], float), np.asarray([p[1] for p in ring], float)
            # one great hall is not a town
            roof.append(min(abs(float(np.dot(x - x[0], np.roll(y - y[0], -1)) - np.dot(np.roll(x - x[0], -1), y - y[0]))) / 2, 3000.0))
            at.append((x.mean(), y.mean()))
    if not at or not B:
        return np.zeros(len(B))
    lines = {b.road: LineString(roads[b.road]["line"]) for b in B}
    i, j = STRtree(points(at)).query(np.asarray([substring(lines[b.road], b.s0, b.s1) for b in B], object), predicate="dwithin", distance=SIDE_M)
    under = np.bincount(i, np.asarray(roof)[j], minlength=len(B))
    return under / np.array([(b.s1 - b.s0 + SIDE_M) * 2 * SIDE_M for b in B])


def town(roads: list[dict], B: list[Block], buildings: list[dict]) -> set:
    """The blocks that are built up as only a town is."""
    return set(np.flatnonzero(roofs(roads, B, buildings) >= TOWN).tolist())


def fill(said: list[list[int]], share, silent: float | None) -> list[list[int]]:
    """The same answers, and a sidewalk on every side that has none for want of an answer, where at least `silent` of the ground beside it
    is under roofs. A side that is tagged as having none keeps its word. None: the answers as they are."""
    if silent is None:
        return said
    return [[YES if v == NONE and s >= silent else v for v in a] for a, s in zip(said, share)]


def guess(B: list[Block], main: set, says=None, only=None, dense=frozenset()) -> list[list[int]]:
    """An answer for each side of each block: its own, or that of the streets like it round about, or of the town (`dense`); NONE is no sidewalk."""
    says = says or [b.says for b in B]
    at = defaultdict(list)
    for i, b in enumerate(B):
        at[b.a].append(i)
        at[b.b].append(i)
    out = [list(s) for s in says]
    for i, b in enumerate(B):
        if (only is not None and i not in only) or NONE not in says[i]:
            continue
        # the streets it leads to, by how far it is to walk
        cost, heap, been, vote = {b.a: 0.0, b.b: 0.0}, [(0.0, b.a), (0.0, b.b)], {i}, 0.0
        heard = False
        while heap:
            c, n = heapq.heappop(heap)
            if c > cost.get(n, 1e18):
                continue
            # not over a main road, nor along it to the street across
            if n in main and not b.main:
                continue
            for j in at[n]:
                q = B[j]
                if j in been:
                    continue
                long = q.s1 - q.s0
                been.add(j)
                if q.kind == b.kind and any(says[j]):
                    heard = True
                    vote += sum(says[j]) / 2 * min(long, 200.0) * 0.5 ** (c / HALF_M)
                far = c + long
                o = q.b if q.a == n else q.a
                if far < REACH_M and far < cost.get(o, 1e18):
                    cost[o] = far
                    heapq.heappush(heap, (far, o))
        for side in (0, 1):
            if says[i][side] == NONE and (vote > 0 or (not heard and i in dense)):
                out[i][side] = YES
    return out
