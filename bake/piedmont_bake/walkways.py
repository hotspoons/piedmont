"""Sidewalks for a town that has them on the ground and not in OpenStreetMap.

Rich, driving Crofton: "not seeing any sidewalks even though the entire triangle and the north
Crofton is fully covered - are these not in the OSM data?"

Measured, inside crofton-triangle's own road band:

    drivable ways                        854
      tagged `sidewalk=both|left|right`   50
      tagged `sidewalk=no`                 8
      no sidewalk tag at all             796      (93 %)
    separately mapped `footway=sidewalk` ways   47

So: no, they are not in the data. Forty-seven sidewalk ways for a hundred and forty kilometres of
street. This is not Crofton being unusual — it is what OSM coverage of American suburbia looks
like, because a mapper records what is worth recording and a sidewalk beside a subdivision street
is assumed. The same extract has 626 sidewalk ways once you widen it to the whole Crofton/
Crownsville region, and they cluster on the commercial strips where somebody surveyed.

Rich's answer, which is the right one: "can we add them to customizations and make a polygon around
both zones and line all roads with sidewalks?"

So a street without an answer of its own takes that of the streets like it that it connects to, along streets and not
across a main road, or of the town it stands in (walkguess.py). It was one polygon round every built-up area once, kept or dropped as a whole for
one mapped sidewalk in it: that guessed a hundred streets from one, and moved with every road that cut the area. Held
against streets whose answer was known and hidden from it, a tenth at a time, on ten maps, the area was right for 63 %
of the metres and this for 79 %; it finds 88 % of the sidewalks (70), and leaves alone 45 % of the streets tagged as
having none (41).

`sidewalk_zones.json` says what the map does not know: areas by name, with `sidewalks` true or false, for the streets in
them that nobody mapped. It adds to the rest. There is one beside the code for all maps, and a map may have its own.

A map's `silent_walks`, in the list of maps or in its site.json, is for a game that would rather have a sidewalk too many than a town without:
a street nobody mapped has one, whatever its neighbours say, where at least this share of the ground beside it is under roofs. Without the
setting nothing of this is done, and 0 is every such street. Of 30 places where the neighbours had taken a sidewalk away, on three maps in
December 2026, photographs showed one at 4 of the 11 with 0.15 and more under roofs, and at none of the 18 seen of the rest.

What is emitted goes into the manifest's existing `sidewalks` list with `source: "zone"`, so
`furniture.buildSidewalks` draws it with the kerb, the dropped kerb and the crossing logic it
already has, and a real OSM sidewalk always wins where there is one.
"""
from __future__ import annotations

import json
import math
import os
from pathlib import Path

from . import walkguess, write_atomic

# roads that get a sidewalk when they fall inside a zone. A trunk road does not: Crofton's western
# edge is Crain Highway, four lanes at 55 mph with a ditch, and lining it with concrete would be
# inventing a feature that is not there.
WALKABLE = {"residential", "unclassified", "living_street", "tertiary", "secondary", "primary"}

VERGE_M = 2.0             # kerb face to the near edge of the walk
WALK_W = 1.5
NEAR_EXISTING_M = 7.0     # an OSM sidewalk this close already covers this side
LANE_W = 3.66
LEG_M = 80.0              # a one-way this short that ends on a traffic circle is its leg


def named(site_dir: Path, frame) -> list[tuple]:
    """The areas somebody named: (polygon in site metres, has sidewalks), the map's own last, which so has the last word."""
    from shapely.geometry import Polygon

    out = []
    for p in (Path(__file__).parent / "sidewalk_zones.json", site_dir / "sidewalk_zones.json"):
        if not p.exists():
            continue
        for z in json.loads(p.read_text()).get("zones", []):
            ring = z.get("polygon") or []
            if len(ring) > 2:
                pts = [frame.to_enu(*frame.from_wgs(lon, lat)) for lon, lat in ring]
                out.append((Polygon([(float(e), float(n)) for e, n in pts]).buffer(0), z.get("sidewalks", True) is not False))
    return out


def silent(site_dir: Path) -> float | None:
    """The map's `silent_walks`: from the list of maps, else from its own site.json, else none. What is no share is none either."""
    site_dir = Path(site_dir)
    for p in (Path(os.environ.get("PIEDMONT_SITES") or site_dir.parent.parent / "sites.json"), site_dir / "site.json"):
        if p.exists():
            d = json.loads(p.read_text())
            for r in d if isinstance(d, list) else [{**d, "slug": site_dir.name}]:
                v = r.get("silent_walks") if r.get("slug") == site_dir.name else None
                if isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v <= 1:
                    return float(v)
    return None


def _ways(site_dir: Path, frame) -> list[tuple]:
    """The streets as they are mapped, with their tags: a road of ours is many ways, and each may say another thing."""
    import numpy as np
    from shapely.geometry import LineString

    p = site_dir / "osm.geojson"
    if not p.exists():
        return []
    out = []
    for f in json.loads(p.read_text())["features"]:
        t, g = f["properties"], f["geometry"]
        if t.get("highway") in WALKABLE and g["type"] == "LineString" and len(g["coordinates"]) > 1:
            x, y = frame.to_enu(*frame.from_wgs(*np.asarray(g["coordinates"], float)[:, :2].T))
            out.append((LineString(np.column_stack([x, y])), t))
    return out


def circle_walks(roads: list[dict]) -> tuple[set, list]:
    """The walks round every traffic circle: ({road id that gets none of its own}, [centrelines]).

    A circle and the short one-way legs that feed it are one piece of pavement with islands in it.
    Offset one road at a time they came out with a walk on both sides of each: round the central
    island, over the splitters, across the mouths, in pieces that met nothing. The walk is the
    outline of the whole piece, one offset, broken where each street comes in; it ends exactly where
    that street's own two walks begin.
    """
    from shapely.geometry import LineString, Point
    from shapely.ops import linemerge, unary_union

    lines = {r["id"]: LineString(r["line"]) for r in roads if len(r["line"]) > 1}
    # one lane where nobody counted them, as network.roads has a ring and its short legs
    lone = {r["id"] for r in roads if not (r.get("tags") or {}).get("lanes") and (r.get("circle") or (str(r.get("oneway")) in ("yes", "-1", "1") and r["id"] in lines and lines[r["id"]].length < LEG_M))}
    half = {r["id"]: (1 if r["id"] in lone else walkguess.lanes(r.get("tags") or {}, r["highway"])) * LANE_W / 2 for r in roads}
    ways = [r for r in roads if r["id"] in lines and r["highway"] in WALKABLE]
    skip: set = set()
    out: list = []

    def meets(a, b, tol=2.5):
        return any(b.distance(Point(p)) < tol for p in (a.coords[0], a.coords[-1]))

    for c in ways:
        if not c.get("circle"):
            continue
        ring = lines[c["id"]]
        near = [r for r in ways if r is not c and not r.get("circle") and lines[r["id"]].distance(ring) < 80]
        legs = [r for r in near if lines[r["id"]].length < LEG_M and meets(lines[r["id"]], ring) and str(r.get("oneway")) in ("yes", "-1", "1")]
        own = {c["id"], *(r["id"] for r in legs)}
        core = unary_union([ring, *(lines[r["id"]] for r in legs)])
        mains = [r for r in near if r["id"] not in own and meets(lines[r["id"]], core)]
        skip |= own
        reach = VERGE_M + WALK_W / 2
        # what is drawn: a one-lane circle is 1.4 lanes wide (scene.ts), a leg one
        paved = unary_union([ring.buffer(max(half[c["id"]], 1.4 * LANE_W / 2)), *(lines[r["id"]].buffer(half[r["id"]]) for r in legs),
                             *(lines[r["id"]].buffer(half[r["id"]]).intersection(core.buffer(40)) for r in mains)])
        shapes = [g for g in getattr(paved, "geoms", [paved]) if g.intersects(ring)]
        # out and back in: the notch between a leg and the ring is not a corner anybody pours a walk into
        line = unary_union(shapes).buffer(reach + 4).buffer(-4)
        for g in getattr(line, "geoms", [line]):
            edge = LineString(g.exterior.coords)
            taken = unary_union([lines[r["id"]].buffer(half[r["id"]] + reach + 0.6, cap_style="flat") for r in mains]) if mains else None
            far = core.buffer(38)
            left = edge.intersection(far)
            if taken is not None:
                left = left.difference(taken)
            left = linemerge(left) if left.geom_type == "MultiLineString" else left
            out += [(c, p) for p in getattr(left, "geoms", [left]) if p.geom_type == "LineString" and p.length > 4]
    return skip, out


def build(site_dir: Path, frame, roads: list[dict], existing: list[dict] | None, buildings: list[dict] | None = None) -> dict:
    """Sidewalk runs for every walkable street that has them by its own word or its neighbours', minus what is mapped."""
    from shapely.geometry import LineString, Polygon
    from shapely.ops import substring, unary_union
    from shapely.strtree import STRtree

    have = [LineString([(c[0], c[1]) for c in r["coords"]]) for r in (existing or []) if r.get("kind") == "sidewalk" and len(r.get("coords") or []) > 1]
    tree = STRtree(have) if have else None
    B, main = walkguess.blocks(roads)
    walkguess.evidence(roads, B, have, _ways(site_dir, frame))
    share = walkguess.roofs(roads, B, buildings or [])
    guessed = walkguess.guess(B, main, dense=set((share >= walkguess.TOWN).nonzero()[0].tolist()))
    said = walkguess.fill(guessed, share, silent(site_dir))
    areas = named(site_dir, frame)
    lines = {b.road: LineString(roads[b.road]["line"]) for b in B}
    counts = {"streets": 0, "sides": 0, "metres": 0.0, "known_km": 0.0, "guessed_km": 0.0, "silent_km": 0.0, "named_km": 0.0}
    want: dict = {}
    for b, answer, asked in zip(B, said, guessed):
        mid = lines[b.road].interpolate((b.s0 + b.s1) / 2)
        here = [has for area, has in areas if area.contains(mid)]
        for side in (0, 1):
            yes = answer[side] == walkguess.YES
            if b.says[side] == walkguess.NONE and here:
                yes = here[-1]
            if yes:
                want.setdefault((b.road, side), []).extend(b.bare[side])
                counts["known_km" if b.says[side] else "named_km" if here else "guessed_km" if asked[side] else "silent_km"] += (b.s1 - b.s0) / 1000

    runs = []
    round_circles, arcs = circle_walks(roads)
    # nor does any street's walk run on into a circle
    discs = unary_union([Polygon(r["line"]).buffer(1.4 * LANE_W / 2 + 1.0) for r in roads if r.get("circle") and len(r["line"]) > 3])
    for (i, side), spans in sorted(want.items()):
        r = roads[i]
        if r["id"] in round_circles:
            continue
        off = walkguess.lanes(r.get("tags") or {}, r["highway"]) * LANE_W / 2 + VERGE_M + WALK_W / 2
        whole: list = []
        for a, z in sorted(spans):
            if whole and a - whole[-1][1] < 1.0:
                whole[-1][1] = z
            else:
                whole.append([a, z])
        for a, z in whole:
            piece = substring(lines[i], a, z)
            if piece.geom_type != "LineString" or piece.length < 12.0:
                continue
            try:
                curve = piece.offset_curve(off if side == 0 else -off)
            except Exception:
                continue
            for part in getattr(curve, "geoms", [curve]):
                part = part if discs.is_empty else part.difference(discs)
                for q in getattr(part, "geoms", [part]):
                    if q.is_empty or q.length < 12.0:
                        continue
                    runs.append({"kind": "sidewalk", "width_m": WALK_W, "marked": False, "source": "zone", "road": r["id"], "side": ("left", "right")[side],
                                 "coords": [[round(x, 2), round(y, 2), 0.0] for x, y in q.coords]})
                    counts["sides"] += 1
                    counts["metres"] += q.length
    walked = {roads[i]["id"] for i, _ in want}
    for c, p in arcs:
        mid = p.interpolate(0.5, normalized=True)
        if c["id"] not in walked or (tree is not None and any(have[i].distance(mid) <= NEAR_EXISTING_M for i in tree.query(mid.buffer(NEAR_EXISTING_M)))):
            continue
        runs.append({"kind": "sidewalk", "width_m": WALK_W, "marked": False, "source": "zone", "road": c["id"], "side": "round",
                     "coords": [[round(x, 2), round(y, 2), 0.0] for x, y in p.simplify(0.05).coords]})
        counts["sides"] += 1
        counts["metres"] += p.length
    counts["streets"] = len(walked)
    return {"runs": runs, "zones": [list(a.exterior.coords) for a, has in areas if has and a.geom_type == "Polygon" and any(a.intersects(q) for q in lines.values())],
            "counts": {k: round(v, 1) for k, v in counts.items()}}


def merge_into(out: dict, site_dir: Path, frame) -> dict | None:
    """Append these sidewalks to the manifest's `sidewalks`, and record the areas somebody named."""
    from . import intersections

    roads = intersections._roads(site_dir, frame)
    if not roads:
        return None
    mapped = [q for q in out.get("sidewalks") or [] if q.get("source") != "zone"]
    R = build(site_dir, frame, roads, mapped, out.get("buildings"))
    out["sidewalks"] = mapped + R["runs"]
    out["sidewalk_zones"] = [[[round(x, 1), round(y, 1)] for x, y in z] for z in R["zones"]]
    return R["counts"]


def again(site_dir: Path, web: Path) -> dict | None:
    """The same for a map that is exported already, in place, and nothing else in it."""
    from . import export

    site = json.loads((site_dir / "site.json").read_text())
    frame = export.Frame(site["frame"]["epsg"], tuple(site["frame"]["origin"]))
    man = web / "manifest.json"
    m = json.loads(man.read_text())
    tiled = bool((m.get("vt") or {}).get("cells"))
    names = ("sidewalks", "sidewalk_zones")
    has = export._load_tiled(web, m["vt"]) if tiled else m
    out = {k: has.get(k) or [] for k in (*names, "buildings")}
    counts = merge_into(out, site_dir, frame)
    del out["buildings"]
    if counts is None:
        return None
    if not tiled:
        m.update(out)
        write_atomic(man, json.dumps(m, separators=(",", ":")))
        return counts
    size, want = float(m["vt"].get("size_m", 1000.0)), {}
    for k in names:
        for it in out[k]:
            for c in export._way_tiles(it, export._WAY_COORDS[k], size):
                want.setdefault(c, {}).setdefault(k, []).append(it)
    known = {(c["x"], c["y"]) for c in m["vt"]["cells"]}
    for c in sorted(known | set(want)):
        f = web / m["vt"]["dir"] / f"{c[0]}_{c[1]}.json"
        cell = json.loads(f.read_text()) if f.exists() else {}
        new = {k: v for k, v in cell.items() if k not in names} | want.get(c, {})
        if new != cell:
            write_atomic(f, json.dumps(new, separators=(",", ":")))
    m["vt"]["cells"] = [{"x": x, "y": y} for x, y in sorted(known | set(want))]
    for k in names:
        if k in (m["vt"].get("counts") or {}):
            m["vt"]["counts"][k] = sum(len(v.get(k, [])) for v in want.values())
    write_atomic(man, json.dumps(m, separators=(",", ":")))
    return counts
