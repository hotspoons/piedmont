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

ZONES are polygons inside which every street is assumed to have a sidewalk. They are DERIVED, not
typed: buffer the residential network, union it, and keep the blobs. A subdivision is a dense mesh
of residential streets and a rural road is not, so the buffer closes up over the first and stays a
ribbon along the second; dropping everything under `MIN_ZONE_AREA` leaves exactly the built-up
areas. On crofton-triangle that is the Crofton triangle and the Crofton Mews/north Crofton pocket,
which are the two Rich named, found rather than guessed.

A ZONE NEEDS EVIDENCE. Density alone put sidewalks on every subdivision in the bake, and Rich,
who lives there: "neighborhoods to the south of 450 in the crofton map have sidewalks when they
shouldn't" (2026-09-26). Whether a 1970s subdivision was built with sidewalks is not something a
street mesh knows — but OSM does, thinly: where a neighbourhood has them, a mapper has usually
tagged at least one street `sidewalk=both` or drawn one `footway=sidewalk`. So each density blob is
first SPLIT along the arterials that bound real subdivisions (motorway/trunk/primary/secondary —
Defense Highway is the line here), and a part keeps its sidewalks only if some OSM sidewalk
evidence falls inside it. Measured on crofton-triangle before this rule: thirteen parts, of which
exactly two carry evidence — the triangle (244 streets, 49 tags, 8 sidewalk ways) and north
Crofton (182 streets, 2 sidewalk ways) — which are the two Rich named on day one. Every part south
of 450 has zero. The rule finds his answer instead of needing to be told it.

An authored `sidewalk_zones.json` beside the bake overrides the derivation completely, for the case
where the answer is local knowledge rather than geometry — a subdivision with sidewalks and no
mapper, for instance.

What is emitted goes into the manifest's existing `sidewalks` list with `source: "zone"`, so
`furniture.buildSidewalks` draws it with the kerb, the dropped kerb and the crossing logic it
already has, and a real OSM sidewalk always wins where there is one.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

# roads that get a sidewalk when they fall inside a zone. A trunk road does not: Crofton's western
# edge is Crain Highway, four lanes at 55 mph with a ditch, and lining it with concrete would be
# inventing a feature that is not there.
WALKABLE = {"residential", "unclassified", "living_street", "tertiary", "secondary", "primary"}

ZONE_BUFFER_M = 110.0     # half a Crofton block: closes a subdivision, not a rural road
ZONE_MIN_AREA_M2 = 250_000.0
ZONE_SIMPLIFY_M = 25.0
# the roads that bound a subdivision; a density blob is cut along them before evidence is counted
ZONE_SPLITTERS = {"motorway", "trunk", "primary", "secondary"}
ZONE_PART_MIN_M2 = 50_000.0   # slivers left by the cut are not neighbourhoods

VERGE_M = 2.0             # kerb face to the near edge of the walk
WALK_W = 1.5
NEAR_EXISTING_M = 7.0     # an OSM sidewalk this close already covers this side
LANE_W = 3.66
LEG_M = 80.0              # a one-way this short that ends on a traffic circle is its leg


def _lanes(tags: dict, highway: str) -> int:
    for k in ("lanes", "lanes:forward"):
        try:
            n = int(str(tags.get(k, "")).split(";")[0])
            if 1 <= n <= 12:
                return n
        except (TypeError, ValueError):
            pass
    return 4 if highway in ("motorway", "trunk", "primary") else 2


def zones(roads: list[dict], authored: Path | None = None, frame=None, existing: list[dict] | None = None) -> list:
    """The polygons inside which a street is assumed to have a sidewalk.

    `roads` are the drawn roads with an ENU `line`. Returns shapely polygons in ENU metres.
    """
    from shapely.geometry import LineString, Point, shape
    from shapely.ops import unary_union

    if authored is not None and authored.exists() and frame is not None:
        js = json.loads(authored.read_text())
        out = []
        for z in js.get("zones", []):
            ring = z.get("polygon") or []
            if len(ring) < 3:
                continue
            pts = []
            for lon, lat in ring:
                x, y = frame.from_wgs(lon, lat)
                e, n = frame.to_enu(x, y)
                pts.append((float(e), float(n)))
            out.append(shape({"type": "Polygon", "coordinates": [pts + [pts[0]]]}))
        if out:
            return out

    dense = [LineString(r["line"]) for r in roads if r["highway"] in ("residential", "living_street", "unclassified") and len(r["line"]) > 1]
    if not dense:
        return []
    blob = unary_union([ln.buffer(ZONE_BUFFER_M, resolution=4) for ln in dense])
    polys = list(getattr(blob, "geoms", [blob]))
    blobs = []
    for p in polys:
        if p.area < ZONE_MIN_AREA_M2:
            continue
        # shrink back by most of the buffer so the zone hugs the streets rather than ballooning
        q = p.buffer(-ZONE_BUFFER_M * 0.55).buffer(ZONE_BUFFER_M * 0.25)
        for r in getattr(q, "geoms", [q]):
            if r.is_empty or r.area < ZONE_MIN_AREA_M2 * 0.5:
                continue
            blobs.append(r.simplify(ZONE_SIMPLIFY_M))
    return _with_evidence(blobs, roads, existing)


def _with_evidence(blobs: list, roads: list[dict], existing: list[dict] | None) -> list:
    """Cut each blob along the arterials and keep the parts OSM says have sidewalks.

    Evidence is a walkable street tagged `sidewalk=both|left|right` or a mapped `footway=sidewalk`
    way with its midpoint inside the part. One is enough: the question is whether the subdivision
    was built with sidewalks, and a single tagged street answers it.
    """
    from shapely.geometry import LineString
    from shapely.ops import unary_union

    if not blobs:
        return []
    splitters = [LineString(r["line"]).buffer(2.0) for r in roads if r["highway"] in ZONE_SPLITTERS and len(r["line"]) > 1]
    cut = unary_union(splitters) if splitters else None
    marks = []
    for r in roads:
        tags = r.get("tags") or {}
        if r["highway"] in WALKABLE and str(tags.get("sidewalk") or "").lower() in ("both", "left", "right") and len(r["line"]) > 1:
            marks.append(LineString(r["line"]).interpolate(0.5, normalized=True))
    for e in existing or []:
        cs = e.get("coords") or []
        if e.get("kind") == "sidewalk" and len(cs) > 1:
            marks.append(LineString([(c[0], c[1]) for c in cs]).interpolate(0.5, normalized=True))
    out = []
    for b in blobs:
        pieces = b.difference(cut) if cut is not None else b
        for part in getattr(pieces, "geoms", [pieces]):
            if part.is_empty or part.area < ZONE_PART_MIN_M2:
                continue
            if any(part.contains(m) for m in marks):
                out.append(part)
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
    half = {r["id"]: (1 if r["id"] in lone else _lanes(r.get("tags") or {}, r["highway"])) * LANE_W / 2 for r in roads}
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


def build(site_dir: Path, frame, roads: list[dict], existing: list[dict] | None) -> dict:
    """Sidewalk runs for every walkable street inside a zone, minus what OSM already maps."""
    from shapely.geometry import LineString, MultiLineString, Point, Polygon
    from shapely.ops import unary_union
    from shapely.strtree import STRtree

    Z = zones(roads, site_dir / "sidewalk_zones.json", frame, existing)
    if not Z:
        return {"runs": [], "zones": [], "counts": {"zones": 0}}
    area = unary_union(Z)

    # what OSM already gives us, so a zone never doubles a real sidewalk
    have = [LineString([(c[0], c[1]) for c in r["coords"]]) for r in (existing or []) if r.get("kind") == "sidewalk" and len(r.get("coords") or []) > 1]
    tree = STRtree(have) if have else None

    runs = []
    round_circles, arcs = circle_walks(roads)
    # nor does any street's walk run on into a circle
    discs = unary_union([Polygon(r["line"]).buffer(1.4 * LANE_W / 2 + 1.0) for r in roads if r.get("circle") and len(r["line"]) > 3])
    counts = {"zones": len(Z), "zone_area_km2": round(area.area / 1e6, 2), "roads_in_zone": 0,
              "roads_skipped_tagged_no": 0, "sides": 0, "sides_already_mapped": 0, "metres": 0.0}
    for r in roads:
        if r["highway"] not in WALKABLE or len(r["line"]) < 2 or r["id"] in round_circles:
            continue
        ln = LineString(r["line"])
        if not area.intersects(ln.interpolate(0.5, normalized=True)):
            continue
        tags = r.get("tags") or {}
        sw = str(tags.get("sidewalk") or "").lower()
        if sw == "no" or str(tags.get("sidewalk:both") or "").lower() == "no":
            counts["roads_skipped_tagged_no"] += 1
            continue
        counts["roads_in_zone"] += 1
        # OSM's own answer wins where it has one; otherwise both sides, which is what a subdivision
        # built after 1960 actually has
        sides = {"left": True, "right": True}
        if sw == "left":
            sides["right"] = False
        elif sw == "right":
            sides["left"] = False
        if str(tags.get("sidewalk:left") or "").lower() == "no":
            sides["left"] = False
        if str(tags.get("sidewalk:right") or "").lower() == "no":
            sides["right"] = False

        off = _lanes(tags, r["highway"]) * LANE_W / 2 + VERGE_M + WALK_W / 2
        for side, want in sides.items():
            if not want:
                continue
            try:
                curve = ln.offset_curve(off if side == "left" else -off)
            except Exception:
                continue
            parts = list(getattr(curve, "geoms", [curve]))
            parts = [q for p in parts for q in getattr(p.difference(discs), "geoms", [p.difference(discs)])] if not discs.is_empty else parts
            for part in parts:
                cs = list(part.coords)
                if len(cs) < 2 or part.length < 12.0:
                    continue
                # already mapped? test the middle of the candidate against real sidewalk ways
                if tree is not None:
                    mid = part.interpolate(0.5, normalized=True)
                    idx = tree.query(mid.buffer(NEAR_EXISTING_M))
                    if len(idx) and min(have[i].distance(mid) for i in idx) <= NEAR_EXISTING_M:
                        counts["sides_already_mapped"] += 1
                        continue
                runs.append({
                    "kind": "sidewalk", "width_m": WALK_W, "marked": False, "source": "zone",
                    "road": r["id"], "side": side,
                    "coords": [[round(x, 2), round(y, 2), 0.0] for x, y in cs],
                })
                counts["sides"] += 1
                counts["metres"] += part.length
    for c, p in arcs:
        mid = p.interpolate(0.5, normalized=True)
        if not area.intersects(p) or str((c.get("tags") or {}).get("sidewalk") or "").lower() == "no":
            continue
        if tree is not None and any(have[i].distance(mid) <= NEAR_EXISTING_M for i in tree.query(mid.buffer(NEAR_EXISTING_M))):
            counts["sides_already_mapped"] += 1
            continue
        runs.append({"kind": "sidewalk", "width_m": WALK_W, "marked": False, "source": "zone", "road": c["id"], "side": "round",
                     "coords": [[round(x, 2), round(y, 2), 0.0] for x, y in p.simplify(0.05).coords]})
        counts["sides"] += 1
        counts["metres"] += p.length
    counts["metres"] = round(counts["metres"])
    return {"runs": runs, "zones": [list(z.exterior.coords) for z in Z], "counts": counts}


def merge_into(out: dict, site_dir: Path, frame) -> dict | None:
    """Append zone sidewalks to the manifest's `sidewalks`, and record the zones themselves."""
    from . import intersections

    roads = intersections._roads(site_dir, frame)
    if not roads:
        return None
    R = build(site_dir, frame, roads, out.get("sidewalks"))
    if not R["runs"]:
        return R["counts"]
    out["sidewalks"] = (out.get("sidewalks") or []) + R["runs"]
    out["sidewalk_zones"] = [[[round(x, 1), round(y, 1)] for x, y in z] for z in R["zones"]]
    return R["counts"]
