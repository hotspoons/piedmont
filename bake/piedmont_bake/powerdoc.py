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

import math

#: how near a support has to be to a vertex to be the one it hangs from, metres
REACH = 25.0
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

    def find(self, x: float, y: float):
        best, bd = None, REACH
        cx, cy = int(x // REACH), int(y // REACH)
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for s in self.cells.get((cx + i, cy + j), ()):
                    d = math.hypot(s["x"] - x, s["y"] - y)
                    if d < bd:
                        best, bd = s, d
        return best


def _turn(a, b, c) -> float:
    """Degrees the line turns by at b."""
    u, v = math.atan2(b[1] - a[1], b[0] - a[0]), math.atan2(c[1] - b[1], c[0] - b[0])
    return abs(math.degrees((v - u + math.pi) % (2 * math.pi) - math.pi))


def hang(power: dict | None) -> dict | None:
    """`{lines, supports}` with every line on its supports. The input is not changed."""
    if not power:
        return power
    supports = [dict(s) for s in power.get("supports") or [] if not s.get("inferred")]
    near = _Near(supports)
    lines, seen = [], set()
    # a line that has been through here is put back as it was mapped first
    raw = [{**ln, "coords": ln.get("mapped") or ln["coords"]} for ln in power.get("lines") or []]
    raw.sort(key=lambda ln: 0 if ln.get("kind") == "line" else 1)
    for ln in raw:
        pts = ln.get("coords") or []
        key = tuple((p[0], p[1]) for p in pts)
        if len(pts) < 2 or key in seen:
            continue
        seen.add(key)
        kind = ln.get("kind") if ln.get("kind") in APART else "minor_line"
        v = volts(ln.get("voltage"))
        found = [near.find(p[0], p[1]) for p in pts]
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
                s = {"kind": guess, "x": p[0], "y": p[1], "z": p[2] if len(p) > 2 else 0.0, "height_m": tall, "inferred": True}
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
        s.pop("_by", None)
    # an inferred support nobody ended up hanging from (its line was dropped) does not stand
    used = {(p[0], p[1]) for ln in out for p in ln["coords"]}
    return {**power, "lines": out, "supports": [s for s in supports if not s.get("inferred") or (s["x"], s["y"]) in used]}
