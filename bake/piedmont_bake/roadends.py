"""Which drawn roads stop short of the junction they belong to?

    python -m piedmont_bake.roadends <site directory> [...]

A road end is SHORT when, in OSM, a drivable way carries on from its node that we do not draw and
that leads to another road we do: the leg of a traffic circle, the crossover of a dual carriageway.
On the ground that is a road which stops dead in a lawn, facing a kerb with no opening in it. Ways
that lead out of the world are not faults and are not counted.
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

from .network import CIRCLES, DRIVABLE


def _key(p) -> tuple[float, float]:
    return round(float(p[0]), 6), round(float(p[1]), 6)


def missing_links(ways: list[dict], drawn: set[int]) -> list[list[dict]]:
    """Runs of undrawn ways joining drawn ones. `ways`: {id, coords (lon/lat), tags}."""
    ours, others = [w for w in ways if w["id"] in drawn], [w for w in ways if w["id"] not in drawn]
    on_ours = {_key(p) for w in ours for p in w["coords"]}
    at: dict = {}
    for w in others:
        for p in w["coords"]:
            at.setdefault(_key(p), []).append(w["id"])
    by = {w["id"]: w for w in others}
    seen: set[int] = set()
    out = []
    for w in others:
        if w["id"] in seen:
            continue
        run, todo = [], [w["id"]]
        seen.add(w["id"])
        while todo:
            v = by[todo.pop()]
            run.append(v)
            for p in v["coords"]:
                k = _key(p)
                if k in on_ours:
                    continue  # past a road we draw it is another gap
                for o in at.get(k, []):
                    if o not in seen:
                        seen.add(o)
                        todo.append(o)
        if len({_key(p) for v in run for p in v["coords"]} & on_ours) >= 2:
            out.append(run)
    return out


def probe(site_dir: Path) -> dict:
    sp = json.loads((site_dir / "spine_utm.json").read_text())
    drawn = {s["osm_id"] for s in sp.get("segments", [])} | {i for s in sp.get("siblings", []) for i in s.get("osm_ids", [])}
    ways = []
    for f in json.loads((site_dir / "osm.geojson").read_text())["features"]:
        p, g = f["properties"], f["geometry"]
        if p.get("highway") not in DRIVABLE or g["type"] not in ("LineString", "Polygon"):
            continue
        ways.append({"id": p.get("osm_id"), "coords": g["coordinates"] if g["type"] == "LineString" else g["coordinates"][0], "tags": p})
    gaps = missing_links(ways, drawn)
    # the roads were asked for inside a square about the site: a way that leaves it is the world's edge
    site = json.loads((site_dir / "site.json").read_text())
    if not site.get("boundary") and site.get("radius_m"):
        R = float(site["radius_m"])
        dy, dx = R / 111_000, R / (111_320 * math.cos(math.radians(site["lat"])))
        inside = lambda p: abs(p[0] - site["lon"]) < dx and abs(p[1] - site["lat"]) < dy  # noqa: E731
        gaps = [r for r in gaps if all(inside(p) for v in r for p in v["coords"])]
    ends = {_key(w["coords"][e]) for w in ways if w["id"] in drawn for e in (0, -1)}
    short = {_key(p) for run in gaps for v in run for p in v["coords"]} & ends
    circles = {_key(p) for w in ways if w["tags"].get("junction") in CIRCLES for p in w["coords"]}
    at_circle = [r for r in gaps if any(_key(p) in circles for v in r for p in v["coords"])]
    return {"gaps": len(gaps), "road_ends_short": len(short), "at_circles": len(at_circle), "list": gaps}


def main() -> None:
    for d in sys.argv[1:]:
        r = probe(Path(d))
        print(f"{d}: {r['gaps']} missing links, {r['road_ends_short']} road ends stop short, {r['at_circles']} of the links at circles")
        for run in r["list"][:60]:
            print("   ", [v["id"] for v in run][:5], run[0]["tags"].get("name"), run[0]["tags"].get("highway"), [round(c, 5) for c in run[0]["coords"][0]])


if __name__ == "__main__":
    main()
