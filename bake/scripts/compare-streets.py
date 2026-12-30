"""What two bakes of one map have of streets, in metres and not in entries, and where the newer one has lost any:

    python3 bake/scripts/compare-streets.py OLD/web NEW/web [--squares 20] [--limit 0.02]

A walk that was two entries and is one now is no loss. So every two metres of the old bake are looked for in the new one: they are
LOST where it has nothing of that kind within REACH. `kerbed` are the roads whose class has a kerb, and what the bake has only as the
stub of a street. Metres are counted once, however many squares a line is written in. Squares are said by number, and nothing is
said by name. Ends with 1 where more than LIMIT of the walks or of the kerbed streets of the map is lost.
"""
from __future__ import annotations

import argparse
import collections
import gzip
import json
import math
import sys
from pathlib import Path

STEP = 2.0
#: m within which the new bake must have something: a walk may have moved by a verge, a road by half a lane
REACH = {"walk": 3.0, "crossing": 4.0, "kerbed": 3.0, "road": 3.0, "drive": 3.0, "trail": 3.0}
KERBED = ("residential", "living_street", "unclassified", "tertiary", "tertiary_link")
SQUARE = 1000.0


def kind_of(key: str, o: dict) -> str | None:
    if key == "sidewalks":
        k = o.get("kind") or "sidewalk"
        return {"sidewalk": "walk", "crossing": "crossing"}.get(k, "trail")
    if key in ("branches", "stubs"):
        hw = o.get("highway")
        if hw in ("track", "service"):
            return "drive"
        return "kerbed" if hw in KERBED else "road"
    return {"driveways": "drive", "trails": "trail"}.get(key)


def docs(web: Path):
    for f in [web / "manifest.json", web / "manifest.json.gz", *sorted((web / "vt/0").glob("*.json*"))]:
        if f.exists():
            raw = f.read_bytes()
            yield json.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)


def places(web: Path) -> dict[str, list[tuple[float, float]]]:
    """a place in every STEP of every line of each kind, a line that several squares have only once"""
    out: dict[str, list] = collections.defaultdict(list)
    seen = set()
    for d in docs(web):
        for key in ("sidewalks", "branches", "stubs", "driveways", "trails"):
            v = d.get(key)
            for o in v if isinstance(v, list) else []:
                c, kind = o.get("coords") or [], kind_of(key, o)
                if len(c) < 2 or kind is None:
                    continue
                mark = (key, len(c), *c[0][:2], *c[-1][:2])
                if mark in seen:
                    continue
                seen.add(mark)
                over = 0.0
                for a, b in zip(c, c[1:]):
                    n = math.hypot(b[0] - a[0], b[1] - a[1])
                    while over < n:
                        t = over / n
                        out[kind].append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
                        over += STEP
                    over -= n
    return out


class Near:
    def __init__(self, pts, reach: float):
        self.r, self.at = reach, collections.defaultdict(list)
        for p in pts:
            self.at[int(p[0] // reach), int(p[1] // reach)].append(p)

    def has(self, p) -> bool:
        x, y = int(p[0] // self.r), int(p[1] // self.r)
        return any((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 <= self.r ** 2 for i in (-1, 0, 1) for j in (-1, 0, 1) for q in self.at.get((x + i, y + j), ()))


def compare(old: dict, new: dict) -> dict[str, dict]:
    """of each kind: metres before and after, lost, new, and lost by square"""
    out = {}
    for kind, reach in REACH.items():
        a, b = old.get(kind, []), new.get(kind, [])
        was, now = Near(a, reach), Near(b, reach)
        gone = [p for p in a if not now.has(p)]
        by = collections.Counter((int(p[0] // SQUARE), int(p[1] // SQUARE)) for p in gone)
        out[kind] = {"old": len(a) * STEP, "new": len(b) * STEP, "lost": len(gone) * STEP, "added": sum(not was.has(p) for p in b) * STEP,
                     "squares": {k: n * STEP for k, n in by.most_common()}, "gone": gone}
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("old", type=Path)
    ap.add_argument("new", type=Path)
    ap.add_argument("--squares", type=int, default=10)
    ap.add_argument("--limit", type=float, default=0.02)
    a = ap.parse_args(argv)
    got, bad = compare(places(a.old), places(a.new)), False
    print(f"{'kind':<10}{'old m':>10}{'new m':>10}{'lost m':>10}{'added m':>10}")
    for kind, g in got.items():
        print(f"{kind:<10}{g['old']:>10.0f}{g['new']:>10.0f}{g['lost']:>10.0f}{g['added']:>10.0f}")
    for kind in ("walk", "kerbed"):
        g = got[kind]
        if g["lost"] > a.limit * max(g["old"], 1.0):
            bad = True
            print(f"WARNING: {g['lost']:.0f} m of {kind} are gone, {100 * g['lost'] / g['old']:.1f}% of them. Most in: " + ", ".join(f"{x}_{y} {m:.0f} m" for (x, y), m in list(g["squares"].items())[:a.squares]))
    return int(bad)


if __name__ == "__main__":
    sys.exit(main())
