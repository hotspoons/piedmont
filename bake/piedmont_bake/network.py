"""A network site: one interconnected region of roads baked as one world (cadre doc §6).

    sites.json entry:
      { "slug": "crofton-crownsville", "kind": "network", "region": "crofton-crownsville",
        "primary": "Chesterfield Road", "lat": 39.0, "lon": -76.62, "radius_m": 9000,
        "roads": ["Chesterfield Road", "MD 450", ...], "photos": [], "note": "..." }

Where a single-road site trims one carriageway to ±3.2 km of a photo, a network keeps EVERY way
in the region whose `name` or `ref` is in `roads`, chains each identity into carriageways
(osm._chains), and emits:

    spine_utm.json   coords    = the PRIMARY road's longest chain, whole (Chesterfield carries the
                                 jump and the photo point); photo_s = the site point projected on it
                     segments  = per way along the primary, as today
                     siblings  = every other chain, in the EXISTING schema (osm_ids, tags, geometry)
                                 PLUS additive keys: name, ref, highway, lanes, oneway, length_m,
                                 junctions [{node, lon, lat, x, y, s, with:[names]}] — OSM nodes shared
                                 with other chains; lon/lat is the position, x/y its ENU in the
                                 frame the file is tagged with (see `place_junctions`)
                     junctions = the primary's own, roads = the identities found, network = true
    site.json        road band  = the UNION of every chain buffered `half_width_m` (150 m) — the
                                 region is ~12 km across, its bbox is mostly fields nobody drives
    osm.geojson      features inside that union's hull (osm.features)
    crossings.json   for the primary (osm.crossings); a branch meeting it is a `merge`/`grade`

Rasters, lidar, profile and export for a network are in `network_bake` below, called from
__main__.fetch_site when `site["kind"] == "network"`; the rasters cover the world region (the drawn
boundary, or the bbox -- see `world_lidar_area` for the point cloud) and the web layers go out as
1 km tiles (export_tiles). The single-road modules are reused where a
function takes a line: profile per chain, cuts/rock/water per chain.
"""
from __future__ import annotations

import json
import math
import re
import time
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, MultiLineString, Point, Polygon, box as shp_box, mapping
from shapely.ops import linemerge, unary_union

from . import BakeFault, netsets, osm, travel, write_atomic
from . import progress
from .geo import Frame, snap_bbox

REF_RE = re.compile(r"^(MD|US|I|VA|PA|CA|OR|ME)[ -]?\d+[A-Z]?( Alt| Bus| Scenic| Toll)?$")
MIN_CHAIN_M = 50.0  # a stub shorter than this (a turning head, a mis-tagged driveway) is dropped; a 75 m cul-de-sac is a road Rich lives on (main, 2026-09-21)


#: OSM's two words for a traffic circle
CIRCLES = ("roundabout", "circular")


def _links(chain: list[dict], uses: dict[int, int]) -> bool:
    """Does a short chain JOIN two roads? Then it is not a turning head, however short it is.

    The leg of a traffic circle is 20 m of one-way street between the ring and the road it splits
    from, and so is the crossover of a dual carriageway. `MIN_CHAIN_M` dropped them with the turning
    heads: the ring at Underwood and Mount Tabor Road met NO road, so its kerb ran unbroken across
    every approach and the verge grew on the ones that were not drawn. `uses` counts ways per node.
    """
    own: dict[int, int] = {}
    for w in chain:
        for nid in set(w["nodes"]):
            own[nid] = own.get(nid, 0) + 1
    a, b = chain[0]["nodes"][0], chain[-1]["nodes"][-1]
    return a != b and all(uses.get(n, 0) > own[n] for n in (a, b))


def _ident(tags: dict, refs: set[str], names: set[str]) -> str | None:
    ref = tags.get("ref")
    if ref:
        for r in str(ref).split(";"):
            if r.strip() in refs:
                return r.strip()
    nm = tags.get("name")
    if nm in names:
        return nm
    # alt names: OSM sometimes has the road under alt_name/official_name
    for k in ("alt_name", "official_name", "old_name"):
        v = tags.get(k)
        if v and v in names:
            return v
    return None


def _chain_lanes(chain: list[dict], frame: Frame) -> int | None:
    """
    How many lanes does this chain have? The count most of its LENGTH actually carries, as a NUMBER.

    A chain is many OSM ways joined end to end, and they disagree: a road crosses a junction where
    turn pockets make one 40-metre way four lanes wide while the two kilometres either side are
    two. The old rule kept every distinct value as a sorted set of STRINGS and handed the whole
    list downstream -- so the viewer, which takes the minimum, drew Annapolis Road (a primary
    arterial, tagged 1, 2, 3 and 4 along its length) as ONE LANE. The same shape is most of why
    Rich's Route 3 renders as two.

    Weighted by metres, so a short turn pocket cannot outvote the road it is attached to, and
    returned as an int so nothing downstream has to guess at the type. None when OSM says nothing,
    which is the honest answer for 93 % of residential streets and is what the highway-class
    fallback is for.

    Per-station lane counts, with the taper through the junction, are the real answer and a bigger
    job; see docs/dev/specs/LANES-AND-SIGNALS.md. This is the number that is right for most of the
    road rather than the number that is right for none of it.
    """
    metres: dict[int, float] = {}
    for wy in chain:
        raw = str(wy.get("tags", {}).get("lanes", "")).split(";")[0].strip()
        try:
            n = int(raw)
        except (TypeError, ValueError):
            continue
        if not 1 <= n <= 12:
            continue
        pts = [(p["lon"], p["lat"]) for p in wy.get("geometry", [])]
        if len(pts) < 2:
            continue
        x, y = frame.from_wgs(np.array([p[0] for p in pts]), np.array([p[1] for p in pts]))
        length = float(np.hypot(np.diff(x), np.diff(y)).sum())
        metres[n] = metres.get(n, 0.0) + length
    if not metres:
        return None
    return max(metres.items(), key=lambda kv: kv[1])[0]


def _chain_line(chain: list[dict], frame: Frame) -> LineString:
    coords: list[tuple[float, float]] = []
    for wy in chain:
        pts = [(p["lon"], p["lat"]) for p in wy["geometry"]]
        if coords and coords[-1] == pts[0]:
            pts = pts[1:]
        coords.extend(pts)
    lon = np.array([c[0] for c in coords])
    lat = np.array([c[1] for c in coords])
    x, y = frame.from_wgs(lon, lat)
    return LineString(np.column_stack([x, y]))


def _road(ways: list[dict], ident: str, ring: bool, frame: Frame) -> dict:
    """The record of a road made of these ways, which have one way of travel and run with it."""
    ln, t = _chain_line(ways, frame), travel.tags(ways)
    one = ring or travel.most(ways, travel.heading) != 0
    return {
        "ident": ident, "circle": ring, "ways": ways, "line": ln, "length_m": round(float(ln.length), 1),
        "name": None if ring else travel.most(ways, lambda w: w.get("tags", {}).get("name")), "ref": travel.most(ways, lambda w: w.get("tags", {}).get("ref")),
        "highway": travel.most(ways, lambda w: w.get("tags", {}).get("highway")), "tags": t,
        # a circle and a one-way link are one lane where nobody says otherwise, not a street's two
        "lanes": _chain_lanes(ways, frame) or (1 if ring or (ln.length < MIN_CHAIN_M and one) else None),
        "oneway": "yes" if one else "no",
        "nodes": {nid for w in ways for nid in w["nodes"]},
    }


def _pieces(c: dict, frame: Frame, lanes: bool) -> list[dict]:
    """
    A chain as the roads it is: cut where the way of travel, the class or the number of lanes changes (travel.py), each
    one-way piece with its traffic. `part`: (from, to, turned), metres along the chain, for what was measured along the whole of it.
    """
    # a closed line whose ways do not all go round the same way is no circle: at Dupont Circle the inner and the outer road
    # of its south side, joined at both ends
    if c["circle"] and not travel.one_way_round(c["ways"]):
        c = {**c, "circle": False}
    parts = [c["ways"]] if c["circle"] else travel.split(c["ways"], lanes)
    out, s = [], 0.0
    for k, ways in enumerate(parts):
        turn = travel.most(ways, travel.heading) < 0
        p = _road(travel.turned(ways) if turn else ways, c["ident"], c["circle"], frame)
        # the ends the cut made are no ends of a street
        cut = (k > 0, k < len(parts) - 1)
        out.append({**p, "of": c, "part": (s, s + p["line"].length, turn), "cut": cut[::-1] if turn else cut})
        s += p["line"].length
    return out


def split_hairpins(chain: list[dict], uses: dict[int, int]) -> list[list[dict]]:
    """
    Cut a chain where it doubles back through a node that a third way also uses.

    `osm._chains` joins ways by shared end nodes and never looks at the heading. Where a two-way
    road splits around an island, the two one-way halves share their end node with it, and whichever
    pair is left when the two-way road has been claimed is joined through the point: MD 450 at
    Patuxent River Road came out as ONE road that runs up the hill, turns 170 degrees in its own
    width and comes back down — a U-turn drawn in asphalt where the real road simply continues.
    Two carriageways are two roads. A one-way loop with nothing else at its tip (a divided
    residential dead end) really is one road and is left alone.
    """
    def heading(w: dict, end: bool):
        g = [(p["lon"] * np.cos(np.radians(p["lat"])), p["lat"]) for p in w["geometry"]]
        a, b = (g[-2], g[-1]) if end else (g[0], g[1])
        v = np.array([b[0] - a[0], b[1] - a[1]])
        return v / max(float(np.hypot(*v)), 1e-12)

    out: list[list[dict]] = [[]]
    for i, w in enumerate(chain):
        if i and len(w["geometry"]) > 1 and len(chain[i - 1]["geometry"]) > 1:
            node = w["nodes"][0]
            if uses.get(node, 0) >= 3 and float(heading(chain[i - 1], True) @ heading(w, False)) < -0.5:
                out.append([])
        out[-1].append(w)
    return out


#: every highway kind a car can drive on, for `all_streets` sites
DRIVABLE = (
    "motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
    "living_street", "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link",
)

UNNAMED = "«unnamed»"


def selection_polygon(site: dict, frame: Frame):
    """The drawn boundary, in the site frame, or None when the world is still a centre and a radius.

    The bake used to throw this away and take the square around the smallest circle that contained
    it. A long rectangle became a square on its diagonal, and everything outside the drawing was
    fetched anyway. When a boundary is present it is the world: roads, imagery and the region.
    """
    ring = site.get("boundary") or []
    if not isinstance(ring, list) or len(ring) < 3:
        return None
    pts = []
    for p in ring:
        if isinstance(p, (list, tuple)) and len(p) >= 2:
            x, y = frame.from_wgs(float(p[0]), float(p[1]))
            pts.append((float(x), float(y)))
    if len(pts) < 3:
        return None
    poly = Polygon(pts)
    if not poly.is_valid:
        poly = poly.buffer(0)
    if poly.is_empty or poly.geom_type != "Polygon" or poly.area <= 0:
        return None
    return poly


def name_roads(chains: list[dict]) -> None:
    """
    Give each road its id, that of its smallest way. A way can be cut in two (travel.py moves a cut out of a corner), and then
    both roads would have the same one, and one of them the other's junctions and heights: nine pairs on the Beltway's map.
    The road with the most of that way keeps it, and the other is called by its next way, or by the place of the cut.
    """
    want: dict[int, list[dict]] = {}
    for c in chains:
        want.setdefault(min(w["id"] for w in c["ways"]), []).append(c)
    used = set(want)
    for way, cs in sorted(want.items()):
        much = lambda c: (-sum(len(w["nodes"]) for w in c["ways"] if w["id"] == way), min(c["ways"][0]["nodes"][0], c["ways"][-1]["nodes"][-1]), len(c["ways"]))  # noqa: B023, E731
        for k, c in enumerate(sorted(cs, key=much) if len(cs) > 1 else cs):
            i = way if k == 0 else next((i for i in sorted({w["id"] for w in c["ways"]}) if i not in used), None)
            c["id"] = f"r{i}" if i is not None else f"r{way}_{k}"
            used.add(i)


def roads(site: dict, frame: Frame, cache: Path) -> dict:
    """Every chain of every road we want, with junctions, the primary picked out.

    Two ways to say which roads. A `roads` LIST names them, which is what the first network site
    did — Crofton/Crownsville is 18 named roads over a 9 km radius, chosen by hand. That is also a
    ceiling nobody could see: the viewer drew 18 of the 10 593 drivable ways in that extract, so
    most of the street furniture built off the OSM data had no road to belong to and was correctly
    dropped (112 of 205 signal masts, and 20 491 sidewalk stations with no kerb).

    `all_streets: true` takes every drivable way in the radius instead. Identity is then the way's
    own name, or its ref, or `UNNAMED` — and since chains are split by CONNECTIVITY, two unrelated
    "Oak Court"s stay two chains and a run of unnamed links still joins into one.
    """
    wanted = list(site.get("roads") or [])
    all_streets = bool(site.get("all_streets"))
    refs = {r for r in wanted if REF_RE.match(r)}
    names = {r for r in wanted if r not in refs}
    ox, oy = frame.origin
    R = float(site.get("radius_m", 9000))
    sel = selection_polygon(site, frame)
    if sel is not None:
        minx, miny, maxx, maxy = sel.bounds
        pad = 40.0  # a road that crosses the edge still arrives, then the polygon drops it
        w, s, e, n = frame.bbox_wgs(minx - pad, miny - pad, maxx + pad, maxy + pad)
    else:
        w, s, e, n = frame.bbox_wgs(ox - R, oy - R, ox + R, oy + R)
    esc = lambda v: v.replace("(", "\\(").replace(")", "\\)").replace(".", "\\.")  # noqa: E731
    parts = []
    if all_streets:
        parts.append(f'way({s},{w},{n},{e})[highway~"^({"|".join(DRIVABLE)})$"];')
    else:
        if names:
            parts.append(f'way({s},{w},{n},{e})[highway][name~"^({"|".join(esc(x) for x in sorted(names))})$"];')
            parts.append(f'way({s},{w},{n},{e})[highway][alt_name~"^({"|".join(esc(x) for x in sorted(names))})$"];')
        if refs:
            parts.append(f'way({s},{w},{n},{e})[highway][ref~"(^|;)({"|".join(esc(x) for x in sorted(refs))})(;|$)"];')
    if not parts:
        raise RuntimeError(f"site {site.get('slug')} names no roads and is not all_streets")
    q = f"[out:json][timeout:300];({''.join(parts)});out geom;"
    ways = [x for x in osm.overpass(q, cache)["elements"] if x.get("geometry") and x.get("nodes")]
    # A circle is a road of its own. Its ways are often split where a leg joins and named after
    # whichever road the mapper followed round it, so chained by name the ring came apart into the
    # tails of its own approaches.
    by: dict[tuple[str, bool], list[dict]] = {}
    for wy in ways:
        t = wy.get("tags", {})
        if t.get("highway") in ("footway", "path", "cycleway", "pedestrian", "steps", "bridleway", "service", "track", "proposed", "construction"):
            continue
        if all_streets:
            ident = t.get("name") or (str(t.get("ref")).split(";")[0].strip() if t.get("ref") else None) or UNNAMED
        else:
            ident = _ident(t, refs, names)
        if ident:
            ring = t.get("junction") in CIRCLES
            by.setdefault((UNNAMED if ring else ident, ring), []).append(wy)
    chains: list[dict] = []
    # how many drivable ways use each node: a hairpin through a shared node is a junction, not a bend
    uses: dict[int, int] = {}
    for ws in by.values():
        for wy in ws:
            for nid in set(wy["nodes"]):
                uses[nid] = uses.get(nid, 0) + 1
    for (ident, ring), ws in by.items():
        whole = osm._chains(ws)
        for c in whole if ring else (part for w2 in whole for part in split_hairpins(w2, uses)):
            ln = _chain_line(c, frame)
            if ln.length < MIN_CHAIN_M and not (ln.length >= 6 and (ring or _links(c, uses))):
                continue
            chains.append(_road(c, ident, ring, frame))
    if sel is not None:
        chains = [c for c in chains if c["line"].intersects(sel)]
    if not chains:
        raise RuntimeError(f"no ways for roads {wanted} within {R:.0f} m of {site['lat']},{site['lon']}")
    # the primary: the longest chain of the primary identity (or the longest chain of all)
    prim_id = site.get("primary")
    prim_cands = [c for c in chains if c["ident"] == prim_id] or chains
    primary = max(prim_cands, key=lambda c: c["length_m"])
    # one way of travel and one class to a road (travel.py); the primary is the longest piece of what was the longest road
    whole, chains = primary, [p for c in chains for p in _pieces(c, frame, c is not primary)]
    primary = max((p for p in chains if p["of"] is whole), key=lambda p: p["length_m"])
    for c in chains:
        c["of"], c["of_m"] = f"r{min(w['id'] for w in c['of']['ways'])}", c["of"]["line"].length
    # STABLE IDS, not positional. Chain ids key the branch profiles in branches.json, and numbering
    # them by enumeration meant that lowering MIN_CHAIN_M from 120 m to 50 m — two extra chains,
    # inserted in the middle — renumbered everything after them: 21 of Crofton's 39 branches ended
    # up carrying a DIFFERENT road's grade, silently. An id derived from the chain's own smallest
    # OSM way id survives any change to the chain SET, and changes only when that chain's own ways
    # change — in which case the stale profile fails to match and is recomputed, which is the safe
    # failure rather than the silent one.
    name_roads(chains)
    # junctions: nodes shared between chains; position from any way's geometry that carries the node
    node_xy: dict[int, tuple[float, float]] = {}
    node_ll: dict[int, tuple[float, float]] = {}
    for c in chains:
        for wy in c["ways"]:
            for nid, g in zip(wy["nodes"], wy["geometry"]):
                if nid not in node_xy:
                    x, y = frame.from_wgs(g["lon"], g["lat"])
                    node_xy[nid] = (float(x), float(y))
                    node_ll[nid] = (float(g["lon"]), float(g["lat"]))
    owners: dict[int, set[str]] = {}
    for c in chains:
        for nid in c["nodes"]:
            owners.setdefault(nid, set()).add(c["id"])
    by_id = {c["id"]: c for c in chains}
    for c in chains:
        js = []
        for nid in c["nodes"]:
            others = owners.get(nid, set()) - {c["id"]}
            if others:
                x, y = node_xy[nid]
                lon, lat = node_ll[nid]
                # `lon`/`lat` are the junction's POSITION; `x`/`y` are a convenience in the frame
                # this file is tagged with (docs/dev/frames.md: WGS84 is the authority, ENU is a render
                # frame). A reader places the junction from lon/lat under whatever frame it
                # holds — see `place_junctions` for why the ENU pair alone was not enough.
                js.append({"node": nid, "x": round(float(frame.to_enu(x, y)[0]), 1), "y": round(float(frame.to_enu(x, y)[1]), 1), "lon": round(lon, 7), "lat": round(lat, 7), "s": round(float(c["line"].project(Point(x, y))), 1), "with": sorted(by_id[o]["ident"] for o in others)})
        js.sort(key=lambda j: j["s"])
        c["junctions"] = js
    found = sorted({c["ident"] for c in chains})
    missing = sorted(set(wanted) - set(found))
    return {"chains": chains, "primary": primary, "found": found, "missing": missing, "ways": len(ways)}


DEAD_END_RADIUS = {"residential": 9.0, "unclassified": 9.0, "tertiary": 9.0, "living_street": 8.0, "service": 6.0}
DEAD_END_DEFAULT = 9.0
BOUNDARY_M = 60.0  # an end this close to the query box was CLIPPED by us, not built as a dead end
# How many chain-end ids go in one `node(id:…)` lookup. Every chain end in the world is one id and
# the query carries the whole list in its POST body; dc-maryland-nova-suburbs sent ~110k ids, past
# the 1 MB nginx default on overpass-na, which answered HTTP 413 and left the bake to a public
# mirror (2026-10-11). A chunk this size is ~200 KB and a handful of small id lookups; it also holds
# on a mirror with a smaller cap than ours.
DEAD_END_ID_CHUNK = 20000


def dead_ends(chains: list[dict], frame: Frame, cache: Path, radius_m: float, site_lat: float, site_lon: float, clip=None) -> None:
    """Mark each chain end as a cul-de-sac, a true dead end, or neither (Rich, 2026-09-21).

    "If a street dead ends, assume a cul de sac, make it so this can be overridden into a true dead
    end." So the bake says which ends are ends, and uses OSM's own answer where OSM has one.

    MEASURED on arrowhead-farms-network, because the first version found 1 end in a neighbourhood
    that is almost entirely cul-de-sacs, and both reasons were mine:

      * 8 of its 21 end nodes carry `highway=turning_circle` — OSM marks the bulb explicitly, and
        that tag should decide the question on its own.
      * every bulb also has DRIVEWAYS on it (`highway=service`), 2 to 4 of them. Counting any
        highway way as "this end meets another road" suppressed every one. Only a way a car could
        route through counts: service roads, tracks, footways and paths do not make a junction.
        And the comparison has to be against OUR WAYS at that node, not our chain-END records —
        a node where two of our own ways meet is still one road.

    Radius is to the pavement EDGE: 9 m for a residential bulb (the 18 m diameter US standard),
    6 m for a service road. Written onto each chain as `dead_ends`; nothing else moves.
    """
    ROUTABLE = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"}
    ends: dict[int, list[tuple[dict, float]]] = {}
    for c in chains:
        ways = c["ways"]
        for node, s_at, cut in zip((ways[0]["nodes"][0], ways[-1]["nodes"][-1]), (0.0, float(c["line"].length)), c.get("cut") or (False, False)):
            if cut:
                continue  # the road goes on under another number: a cut made here, not an end
            ends.setdefault(node, []).append((c, s_at))
    node_tags: dict[int, dict] = {}
    node_routable: dict[int, set[int]] = {}
    if ends:
        # `id:` takes COMMAS (semicolons are a syntax error and every mirror 400s), and the ways go
        # out as `body` — ids AND nodes AND tags — because the node list says which end a way
        # touches and the tags say whether it is a road or somebody's driveway.
        #
        # IN BATCHES, because the whole list in one query is over a megabyte on a big world and a
        # front end with a 1 MB body cap answers 413 (see DEAD_END_ID_CHUNK). Same query per chunk,
        # elements merged; a node or way the chunks share is simply seen twice.
        ordered = sorted(ends)
        try:
            for i in range(0, len(ordered), DEAD_END_ID_CHUNK):
                ids = ",".join(str(n) for n in ordered[i:i + DEAD_END_ID_CHUNK])
                q = f"[out:json][timeout:180];node(id:{ids})->.e;.e out tags;way(bn.e)[highway];out body;"
                for el in osm.overpass(q, cache)["elements"]:
                    if el["type"] == "node":
                        node_tags[el["id"]] = el.get("tags", {})
                        continue
                    if el.get("tags", {}).get("highway") not in ROUTABLE:
                        continue
                    for nid in el.get("nodes", []) or []:
                        if nid in ends:
                            node_routable.setdefault(nid, set()).add(el["id"])
        except osm.NotCached:
            raise
        except Exception as exc:  # a dead end we cannot confirm is better than a failed bake
            print(f"  ends    overpass failed ({exc}); assuming every unshared end is a cul-de-sac")
    ox, oy = frame.origin
    for c in chains:
        c["dead_ends"] = []
    n_osm = n_assumed = 0
    for node, owners in ends.items():
        t = node_tags.get(node, {})
        osm_bulb = t.get("highway") in ("turning_circle", "turning_loop")
        for c, s_at in owners:
            # Any ROUTABLE way at this node other than THIS CHAIN's own ways makes it a junction —
            # including one of our own roads, which is the usual case: a cul-de-sac's inner end
            # sits MID-WAY along the street it comes off, so that street never appears as an "end"
            # here. Excluding every road in the network (the first fix) put a bulb on the joined end
            # of almost every street in the neighbourhood.
            own = {w["id"] for w in c["ways"]}
            if c.get("circle") or c["line"].is_ring:
                continue  # a ring starts where it ends: neither is an end
            if not osm_bulb and (node_routable.get(node, set()) - own):
                continue
            p = c["line"].interpolate(s_at)
            # clipped by the selection, or by the radius square when there is no selection: the
            # road continues and our world does not, so it is not a cul-de-sac. Where OSM marks the bulb
            # the road ends there, however near the edge (68 of them on crofton-bowie-md had none)
            if osm_bulb:
                pass
            elif clip is not None:
                if p.distance(clip.boundary) < BOUNDARY_M or not clip.covers(p):
                    continue
            elif min(abs(p.x - (ox - radius_m)), abs(p.x - (ox + radius_m)), abs(p.y - (oy - radius_m)), abs(p.y - (oy + radius_m))) < BOUNDARY_M:
                continue
            rad = DEAD_END_RADIUS.get(c["highway"] or "", DEAD_END_DEFAULT)
            c["dead_ends"].append({
                "s": round(s_at, 1), "kind": "cul_de_sac", "radius_m": round(rad, 1),
                "source": "osm" if osm_bulb else "assumed", **({"osm": t["highway"]} if osm_bulb else {}), "node": node,
                "x": round(float(frame.to_enu(p.x, p.y)[0]), 1), "y": round(float(frame.to_enu(p.x, p.y)[1]), 1),
            })
            if osm_bulb:
                n_osm += 1
            else:
                n_assumed += 1
    print(f"  ends    {n_osm + n_assumed} dead ends ({n_osm} marked by OSM, {n_assumed} assumed cul-de-sacs)", flush=True)


def write_spine(R: dict, frame: Frame, out: Path) -> list[dict]:
    """spine_utm.json and spine.geojson, and nothing else; gives back the primary's segments."""
    prim = R["primary"]
    line: LineString = prim["line"]
    photo_s = float(line.project(Point(*frame.origin)))
    segs = []
    acc = 0.0
    for wy in prim["ways"]:
        ln = osm._way_line(wy, frame)
        segs.append({"osm_id": wy["id"], "s_start": round(acc, 1), "s_end": round(acc + ln.length, 1), "tags": travel.tags([wy])})
        acc += ln.length
    siblings = []
    for c in R["chains"]:
        if c is prim:
            continue
        siblings.append({
            "osm_ids": [wy["id"] for wy in c["ways"]], "tags": c["tags"], "geometry": mapping(c["line"]),
            "id": c["id"], "name": c["name"], "ref": c["ref"], "ident": c["ident"], "highway": c["highway"], "lanes": c["lanes"], "oneway": c["oneway"],
            "length_m": c["length_m"], "junctions": c["junctions"], "dead_ends": c.get("dead_ends", []),
            **({"circle": True} if c.get("circle") else {}),
        })
    (out / "spine_utm.json").write_text(json.dumps({
        "epsg": frame.epsg, "coords": np.array(line.coords).round(2).tolist(), "photo_s": round(photo_s, 1), "segments": segs, "siblings": siblings,
        "network": True, "primary": {"id": prim["id"], "ident": prim["ident"], "length_m": prim["length_m"], "junctions": prim["junctions"], "dead_ends": prim.get("dead_ends", [])}, "roads": R["found"],
    }))
    xs, ys = np.array(line.coords)[:, 0], np.array(line.coords)[:, 1]
    lon, lat = frame.to_wgs(xs, ys)
    (out / "spine.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {"name": prim["ident"], "photo_s": round(photo_s, 1)}, "geometry": {"type": "LineString", "coordinates": np.column_stack([lon, lat]).round(7).tolist()}}]}))
    return segs


def write_vectors(site: dict, frame: Frame, R: dict, out: Path, half_width: float, cache: Path) -> dict:
    """spine_utm.json / spine.geojson / site.json / osm.geojson / crossings.json for a network."""
    ox, oy = frame.origin
    prim = R["primary"]
    line: LineString = prim["line"]
    site_pt = Point(*frame.origin)
    photo_s = float(line.project(site_pt))
    segs = write_spine(R, frame, out)
    road_band = unary_union([c["line"].buffer(half_width, cap_style="flat") for c in R["chains"]])
    #
    # THE ROAD BAND IS NOT THE WORLD.
    #
    # `road band` means "near a road" and keeps meaning it: the lidar profile along each chain, the
    # near-road point accounting, structures and clearances all want it. But clipping the IMAGERY,
    # the LIDAR and the VEGETATION to it is what makes trees stop 150 m from the tarmac -- Rich,
    # 2026-09-27: "proximity to a road shouldn't really dictate tree mappings and ground textures
    # -- let's build the full world out for a given network."
    #
    # So `region` is the world: the rectangle the network spans plus a margin, so you do not drive
    # to a hard edge the moment you leave the outermost street. A rectangle rather than the
    # network's convex hull because a hull gives a world ragged diagonal edges for nothing, and
    # measured on crofton-triangle the bbox is only 1.29x the hull.
    #
    # `world` is still what adds the margin and widens the OSM query to the region's hull. The
    # REGION itself is the bbox for every network now, not the road band (Rich, 2026-10-10: "remove
    # the strip logic and have full world trees"): the world editor never sets `world`, so its
    # radius-drawn worlds (dc-metro-take-2) had their imagery and their point cloud cut to a band
    # along the roads. See docs/dev/specs/PLAN-OPEN-WORLD.md.
    #
    world = bool(site.get("world"))
    margin = float(site.get("world_margin_m", 300.0))
    sel = selection_polygon(site, frame)
    if sel is not None:
        # the drawing is the world. No margin, and no square around the circle that contained it.
        bbox = snap_bbox(sel.bounds)
        region = sel
    else:
        bbox = snap_bbox(road_band.buffer(margin).bounds if world else road_band.bounds)
        region = shp_box(*bbox)
    ident = {"ref": prim["ref"]} if prim["ref"] else {"name": prim["ident"]}
    site_json = {**site, "frame": {"epsg": frame.epsg, "origin": frame.origin}, "bbox_utm": bbox, "road_band": mapping(road_band), "region": mapping(region), "world": world, "ident": ident}
    (out / "site.json").write_text(json.dumps(site_json))
    feats = osm.features(sel if sel is not None else (region.convex_hull if world else road_band.convex_hull), frame, cache)
    (out / "osm.geojson").write_text(json.dumps(feats))
    osm.write_context(feats, out)
    cross = osm.crossings(line, feats, ident, frame, segs)
    (out / "crossings.json").write_text(json.dumps(cross, indent=1))
    return {"road_band": road_band, "region": region, "world": world, "bbox": bbox, "segments": segs, "crossings": cross, "features": len(feats["features"]), "ident": ident, "photo_s": photo_s}


def _segment_record(frame: Frame, piece: dict, chain: dict, length_m: float, primary_id: str | None) -> dict:
    """One tile-set's segment of a chain: the cut geometry plus the chain facts a consumer needs.

    The geometry is WGS84 lon/lat — the authority (docs/dev/frames.md), so a reader places it under
    whatever frame it holds and the ENU origin never has to travel. `s0`/`s1` are the segment's
    along-ORIGINAL-chain metres, so a profile keyed by `s` still lines up after the cut.
    """
    g: LineString = piece["geom"]
    a = np.asarray(g.coords, dtype=float)
    lon, lat = frame.to_wgs(a[:, 0], a[:, 1])
    s0, s1 = float(piece["s0"]), float(piece["s1"])
    js = [j for j in chain.get("junctions", []) if s0 - 0.5 <= float(j.get("s", 0.0)) <= s1 + 0.5]
    de = [d for d in chain.get("dead_ends", []) if s0 - 0.5 <= float(d.get("s", 0.0)) <= s1 + 0.5]
    return {
        "chain": str(chain["id"]), "ident": chain["ident"], "name": chain["name"], "ref": chain["ref"],
        "highway": chain["highway"], "lanes": chain["lanes"], "oneway": chain["oneway"],
        "primary": primary_id is not None and str(chain["id"]) == str(primary_id),
        "s0": round(s0, 1), "s1": round(s1, 1), "length_m": round(float(g.length), 1),
        # cut_start/cut_end say this end is a SEAM, not a real road end: the neighbour's segment
        # carries the same point, which is what makes a walked route cross the seam with no gap.
        "cut_start": s0 > 0.5, "cut_end": s1 < length_m - 0.5,
        "geometry": np.column_stack([lon, lat]).round(7).tolist(),
        "junctions": js, "dead_ends": de,
    }


def build_tilesets(frame: Frame, chains: list[dict], bbox, set_m: float = netsets.DEFAULT_SET_M,
                   halo_m: float = netsets.DEFAULT_HALO_M, primary_id: str | None = None) -> dict:
    """The per-tile-set network artifact: every chain cut at the seams, grouped by the tile-set that
    owns each piece, with the neighbouring pieces inside the halo as read-only context.

    Phase 1 of [PLAN-TILED-NETWORK]. This is written BESIDE the global `spine_utm.json`, which stays
    the rollup every current consumer and the shards still read. Nothing consumes this yet: it is the
    decomposition the later phases move the junction model, the profiles and the pyramid onto, and it
    is what makes "no road is one geometry longer than a tile-set" checkable in one place.
    """
    sets = netsets.tilesets(bbox, set_m)
    assigned = netsets.assign(chains, sets, halo_m)
    by_id = {str(c["id"]): c for c in chains}
    docs = []
    for s in sets:
        idx = int(s["index"])
        a = assigned[idx]
        owned, context = [], []
        for p in a["owned"]:
            c = by_id[str(p["chain"])]
            owned.append(_segment_record(frame, p, c, float(c["length_m"]), primary_id))
        for p in a["context"]:
            c = by_id[str(p["chain"])]
            context.append(_segment_record(frame, p, c, float(c["length_m"]), primary_id))
        docs.append({
            "index": idx, "ix": int(s["ix"]), "iy": int(s["iy"]),
            "bbox": [float(v) for v in s["bbox"]],
            "halo": [float(v) for v in netsets.halo_rect(s["bbox"], halo_m)],
            "owned": owned, "context": context,
        })
    return {
        "frame": frame_tag(frame), "set_m": float(set_m), "halo_m": float(halo_m),
        "tilesets": docs,
        "counts": {"tilesets": len(docs), "owned": sum(len(d["owned"]) for d in docs),
                   "context": sum(len(d["context"]) for d in docs)},
    }


def write_tilesets(out: Path, frame: Frame, R: dict, bbox, set_m: float = netsets.DEFAULT_SET_M,
                   halo_m: float = netsets.DEFAULT_HALO_M) -> dict:
    """Write `tilesets/<i>/roads.json` per tile-set and a `tilesets/index.json` rollup."""
    doc = build_tilesets(frame, R["chains"], bbox, set_m, halo_m, primary_id=R["primary"]["id"])
    root = out / "tilesets"
    root.mkdir(parents=True, exist_ok=True)
    index = []
    for d in doc["tilesets"]:
        tdir = root / str(d["index"])
        tdir.mkdir(parents=True, exist_ok=True)
        (tdir / "roads.json").write_text(json.dumps({
            **d, "frame": doc["frame"], "set_m": doc["set_m"], "halo_m": doc["halo_m"],
        }, separators=(",", ":")))
        index.append({"index": d["index"], "ix": d["ix"], "iy": d["iy"], "bbox": d["bbox"],
                      "owned": len(d["owned"]), "context": len(d["context"])})
    (root / "index.json").write_text(json.dumps({
        "frame": doc["frame"], "set_m": doc["set_m"], "halo_m": doc["halo_m"],
        "tilesets": index, "counts": doc["counts"],
    }, indent=1))
    return doc["counts"]


def summary(R: dict) -> str:
    prim = R["primary"]
    return f"{len(R['chains'])} chains from {R['ways']} ways; primary {prim['ident']} {prim['length_m']} m with {len(prim['junctions'])} junctions; roads {R['found']}; missing {R['missing']}"


# --- the bake ----------------------------------------------------------------------------------


def branch_record(c: dict, prim: dict, bp: dict | None) -> dict:
    """One `branches.json` entry (fetch_site's `branch_rec`, hoisted so a shard can reuse it)."""
    return {"id": c["id"], "ident": c["ident"], "name": c["name"], "ref": c["ref"], "highway": c["highway"], "lanes": c["lanes"], "oneway": c["oneway"], "length_m": c["length_m"], "s_on_primary": round(float(prim["line"].project(c["line"].interpolate(0.5, normalized=True))), 1), "junctions": c["junctions"], "dead_ends": c.get("dead_ends", []), "profile": {"step_m": bp["step_m"], "s": bp["s"], "road_z": bp["road_z"]} if bp else None, "structures": bp["structures"] if bp else []}


# --- where a junction IS ------------------------------------------------------------------------
#
# `junctions[].x/y` in spine_utm.json and branches.json are ENU metres about the frame origin the
# file was written with, and the file used to say only `"frame": "enu"` — which frame, it did not
# say. That was enough until the origin moved: crofton-triangle's vectors were written on 2026-09-26
# about sites.json's centre (354269, 4318567) and the world editor's site.json of 2026-10-02 put the
# origin at (355342, 4318965), 1.14 km away. `export_site` builds its frame from site.json, so a
# re-export read x/y written about one origin as if they were about the other: every junction
# 1,082 m from its road, the viewer's junction meet finding nothing (0 met, 604 without a target).
# The on-read "repair" that was here measured which of two readings — ENU as-is, or UTM-relative
# converted — lay nearer the road and chose the nearer; with the origin wrong BOTH readings were a
# kilometre out, and it chose the one 1,068 m off over the one 1,082 m off and said "converted".
#
# So no reader takes a frame-relative number on trust any more. A junction's POSITION is the OSM
# node's lon/lat (`roads` writes it; docs/dev/frames.md: WGS84 is the authority), and a file from before that
# key still carries `s`, the station along the chain's own ABSOLUTE-UTM polyline, which is the same
# vertex to 5 cm (the rounding of `s`). Either is placed under whatever frame the reader holds, so
# reading twice is reading once. The tag is kept, with its origin, because it is what a reader that
# still consumed x/y could check against — and so the next person to open the file can see which
# ENU it means. Placement is then ASSERTED: a junction belongs to its own road by construction, so
# one more than JUNCTION_OFF_ROAD_M from its polyline is a wrong input, not a warning.

JUNCTION_OFF_ROAD_M = 1.0


class FrameFault(BakeFault):
    """A junction that could not be placed on its own road — an input in the wrong frame."""


def frame_tag(frame: Frame) -> dict:
    """The `frame` block an intermediate (spine_utm.json, branches.json) is written under."""
    return {"kind": "enu", "epsg": int(frame.epsg), "origin": [float(frame.origin[0]), float(frame.origin[1])]}


def branches_doc(branches: list[dict], frame: Frame | dict | None) -> str:
    """`branches.json`'s text: the frame tag (from a Frame, or a tag copied from another file) and
    the records. The one place the file's shape is spelled out."""
    tag = frame_tag(frame) if isinstance(frame, Frame) else (frame or "enu")
    return json.dumps({"frame": tag, "branches": branches})


def site_frame(site_dir: Path) -> Frame:
    """The frame a site's intermediates are read under: site.json's, which is what export_site
    uses; manifest.json's for a site from before site.json carried one."""
    for name in ("site.json", "manifest.json"):
        p = site_dir / name
        if p.exists():
            fr = (json.loads(p.read_text()).get("frame") or {})
            if fr.get("origin"):
                return Frame(int(fr["epsg"]), (float(fr["origin"][0]), float(fr["origin"][1])))
    raise FrameFault(f"{site_dir.name}: neither site.json nor manifest.json records a frame")


def place_junctions(frame: Frame, junctions: list[dict], line_utm, what: str = "a road") -> list[dict]:
    """
    Every junction of one road with `x`/`y` in `frame`, placed from what the record MEANS.

    `lon`/`lat` when the record has them (every file written since this function), else the chain's
    own polyline at station `s` (every file before it — the vertex the node was, to the rounding of
    `s`), else the stored x/y as a last resort. `line_utm` is the road's absolute-UTM polyline — the
    sibling's `geometry`, the spine's `coords` — the one thing in these files that never depended on
    an origin. Then the placement is measured, because a junction that is not on its own road is
    not a junction: a record further than JUNCTION_OFF_ROAD_M from the polyline raises FrameFault
    with the numbers, so a re-export of a file in the wrong frame fails here and not in the viewer.
    """
    out: list[dict] = []
    if not junctions:
        return out
    ln = line_utm if isinstance(line_utm, LineString) else (LineString(line_utm) if line_utm is not None and len(line_utm) >= 2 else None)
    pe = pn = None
    if ln is not None:
        a = np.asarray(ln.coords, dtype=float)
        pe, pn = frame.to_enu(a[:, 0], a[:, 1])
        pe, pn = np.asarray(pe, dtype=float), np.asarray(pn, dtype=float)
    worst = 0.0
    for j in junctions:
        if j.get("lon") is not None and j.get("lat") is not None:
            ux, uy = frame.from_wgs(float(j["lon"]), float(j["lat"]))
            how = "lon/lat"
        elif ln is not None and j.get("s") is not None:
            p = ln.interpolate(min(max(float(j["s"]), 0.0), ln.length))
            ux, uy = p.x, p.y
            how = "s"
        else:
            ux = uy = None
            how = "x/y"
        if ux is None:
            e, n = float(j["x"]), float(j["y"])
        else:
            ee, nn = frame.to_enu([float(ux)], [float(uy)])  # vectorised, like every caller of to_enu
            e, n = float(np.asarray(ee).ravel()[0]), float(np.asarray(nn).ravel()[0])
        if pe is not None:
            d = float(np.hypot(pe - e, pn - n).min())
            worst = max(worst, d)
            if d > JUNCTION_OFF_ROAD_M:
                raise FrameFault(
                    f"junction node {j.get('node')} of {what} placed from {how} lands {d:.1f} m from its own road "
                    f"(limit {JUNCTION_OFF_ROAD_M} m): the record's frame does not match the one being exported under "
                    f"(origin {frame.origin[0]:.0f}, {frame.origin[1]:.0f}); the vectors need a revector")
        out.append({**j, "x": round(e, 1), "y": round(n, 1)})
    return out


def lidar_reads_region(site: dict) -> bool:
    """Whether a network bake reads the point cloud over its whole region (the default) or only
    over its streets (`"lidar_area": "streets"` in the site file, for a single long highway through
    open country, where the region's bbox is a hundred times the road)."""
    return str(site.get("lidar_area", "region")).strip().lower() != "streets"


def world_lidar_area(site: dict, region, streets):
    """The area a tiled network bake reads and rasterises the point cloud over: the world region
    and the streets together (a chain's tail can leave a drawn boundary, and its profile still
    needs ground), or the streets alone when the site asks for that (`lidar_reads_region`).

    The streets stay the ROAD BAND whichever it is (`road_band` in network_tiles.lidar_tiled): the
    survey, its depth and the near-road cloud are chosen over them, so the profiles and structures
    are the same.
    """
    if not lidar_reads_region(site) or region is None or region.is_empty:
        area = streets
    else:
        area = unary_union([region, streets])
    # A world with nothing to read (an empty region AND no streets) answers None, so its caller
    # skips lidar instead of asking `snap_bbox` for the bounds of an empty geometry.
    return None if area is None or area.is_empty else area


def fetch_site(site: dict, half_width: float, lidar_half_width: float, skip: set[str], data: Path, cache: Path) -> None:
    """A network site through the single-image pipeline: the union road band's bbox is the raster
    extent (fine for a neighbourhood; the 18 km Crofton region goes through the tiled path). Every
    branch gets its own lidar profile (road grade, structures) into branches.json; export.py turns
    those into the manifest's `branches`."""
    from shapely.geometry import LineString

    from . import dem, geology, horizon, lidar, naip

    slug = site["slug"]
    lidar_half_width = min(lidar_half_width, half_width)  # §6: ±150 m per road for every layer
    out = data / "sites" / slug
    out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    asked = "every drivable street" if site.get("all_streets") else f"roads {len(site.get('roads') or [])}"
    print(f"=== {slug}  network ({site['lat']:.5f}, {site['lon']:.5f}) {asked}")
    frame = Frame.at(site["lon"], site["lat"])
    manifest: dict = json.loads((out / "manifest.json").read_text()) if (out / "manifest.json").exists() else {}
    manifest |= {"slug": slug, "world": bool(site.get("world")), "kind": "network", "frame": {"epsg": frame.epsg, "origin": frame.origin}, "fetched": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "params": {"half_width_m": half_width, "lidar_half_width_m": lidar_half_width, "radius_m": site.get("radius_m"), "horizon_radius_m": 30000.0}}
    R = roads(site, frame, cache / "overpass")
    print(f"  roads   {summary(R)}", flush=True)
    dead_ends(R["chains"], frame, cache / "overpass", float(site.get("radius_m", 9000)), site["lat"], site["lon"], clip=selection_polygon(site, frame))
    V = write_vectors(site, frame, R, out, half_width, cache / "overpass")
    road_band = V["road_band"]
    region = V["region"]
    world = V["world"]
    bbox = V["bbox"]
    tc = write_tilesets(out, frame, R, bbox)
    print(f"  tileset {tc['tilesets']} tile-sets: {tc['owned']} owned segments, {tc['context']} in halos", flush=True)
    #
    # THE STREETS ARE `lidar_road_band`; THE POINT CLOUD IS READ OVER THE WORLD (world_lidar_area).
    #
    # Everything road-local -- the DTM under the carriageway, bridge-deck clearances, structures,
    # the along-track profile -- is still decided by the streets: the survey and its depth are
    # chosen over them and the near-road cloud is the points inside them. The rasters (DTM, DSM,
    # CHM, deck and building counts) cover the whole region, so the canopy no longer stops at a
    # band along the roads with the global model painted between.
    #
    # The streets-only read of 2026-09 died twice on a four-gigabyte machine at 2.45x the ground;
    # what made that fatal (every point held, the accumulators allocated up front, an unbounded
    # reader queue) is streamed now: points go into 1 km tile accumulators batch by batch, and only
    # the near-road ones are kept. dc-metro-take-2 shard 5, full block: see the commit message.
    lidar_road_band = unary_union([c["line"].buffer(lidar_half_width, cap_style="flat") for c in R["chains"]])
    print(f"  osm     {V['features']} features, {len(V['crossings'])} crossings on the primary; bbox {(bbox[2] - bbox[0]) / 1000:.1f} × {(bbox[3] - bbox[1]) / 1000:.1f} km, road band {road_band.area / 1e6:.1f} km²" + (f", WORLD {region.area / 1e6:.1f} km² ({region.area / max(road_band.area, 1):.2f}x)" if world else ""), flush=True)
    prim = R["primary"]
    # `tiled` on the site is the editor's default: every world it bakes is cut into tiles,
    # however small. The 6 km test remains for a site file that never said, so an old
    # definition of a large world still tiles.
    asked = bool(site.get("tiled"))
    tiled = asked or max(bbox[2] - bbox[0], bbox[3] - bbox[1]) > 6000.0
    manifest["tiled"] = tiled
    if tiled:
        why = "editor bake" if asked else "bbox over 6 km"
        print(f"  tiled   {why}: rasters over the region, cut into 1 km tiles", flush=True)
    manifest["spine"] = {"ident": V["ident"], "nearest_way": prim["ways"][0]["id"], "snap_distance_m": round(float(prim["line"].distance(Point(*frame.origin))), 1), "photo_s": round(V["photo_s"], 1), "length_m": prim["length_m"], "trimmed": [False, False], "network": True, "roads": R["found"], "roads_missing": R["missing"], "chains": len(R["chains"])}
    manifest["osm"] = {"features": V["features"], "crossings": len(V["crossings"])}

    if "dem" not in skip:
        manifest["dem"] = dem.fetch_dem(frame, bbox, out / "dem_1m.tif", cache)
    if "naip" not in skip:
        if tiled:
            from . import network_tiles

            # the file keeps its name (several readers key off it); the resolution is NAIP_RES_M
            fresh = network_tiles.naip_tiled(frame, bbox, region, out / "naip_1m.tif", cache, res=network_tiles.NAIP_RES_M)
        else:
            fresh = naip.fetch_naip(frame, bbox, out / "naip.tif", cache)
        # a cached raster returns {"cached": true}; keep the first run's sources and items under it
        prev = manifest.get("naip")
        manifest["naip"] = {**prev, **fresh} if fresh.get("cached") and isinstance(prev, dict) else fresh
    #
    # THE CANOPY OF A WORLD COMES FROM THE GLOBAL MODEL, NOT FROM THE POINT CLOUD.
    #
    # `network_tiles` has read `canopy_global.tif` for a while and nothing has ever written it, so
    # the fill path it describes has never once run. That is what makes a world's trees stop at the
    # road band: the lidar CHM is rasterised only in a band along the roads, and outside that band
    # "no lidar" was written as "0 m canopy", which the tree planter reads as "no trees".
    #
    # The Meta/WRI global model is the same product at the same resolution for the whole planet,
    # and `canopy.fetch_chm` streams it out of S3 through gdalwarp -- so it costs an HTTP fetch of
    # a precomputed raster and a few hundred megabytes of output, against the tens of gigabytes of
    # LAZ that the point cloud needs. It is also the only canopy available outside the United
    # States at all.
    #
    # At 2 m rather than 1: the viewer plants from a CHM it reads on a 4 m lattice, and 112 km2 at
    # 1 m is 450 MB of Float32 to produce a picture nothing samples that finely.
    #
    if "horizon" not in skip:
        manifest["horizon"] = horizon.fetch_horizon(frame, out / "horizon_30m.tif", cache, radius_m=30000.0)
    if "geology" not in skip:
        # units under every chain, merged: the primary first so `samples` keep their meaning
        g = geology.along_spine(prim["line"], frame, site, cache, out)
        units = {u["map_id"]: u for u in g["units"]}
        for c in R["chains"]:
            if c is prim:
                continue
            g2 = geology.along_spine(c["line"], frame, site, cache, out, step_m=500.0)
            for u in g2["units"]:
                units.setdefault(u["map_id"], u)
        g["units"] = list(units.values())
        g["named_formations"] = sorted({u["strat_name"] for u in units.values() if u.get("strat_name")})
        (out / "geology.json").write_text(json.dumps(g, indent=1))
        print(f"  geology {len(g['units'])} units; named: {', '.join(g['named_formations'][:6])}")
        manifest["geology"] = {"units": len(g["units"]), "named_formations": g["named_formations"]}
    branches: list[dict] = []

    def branch_rec(c: dict, bp: dict | None) -> dict:
        return branch_record(c, prim, bp)

    #
    # NO LIDAR IS NOT A FAILED BAKE.
    #
    # TNM is the USGS's index, so it stops at the United States border. Rich drew a world over
    # Monte Bondone on 2026-09-27; the bake ran roads, OSM, GLO-30 elevation, Sentinel-2 imagery,
    # horizon and geology, and then died in this stage with `no TNM lidar for this region` and a
    # Job backoff limit. Every earlier stage was already on disk and correct.
    #
    # So the point cloud is now OPTIONAL and the profiles fall back to the elevation model. What
    # is lost is real and worth naming: bridge decks and overpasses (read from classified returns,
    # not inferrable from a surface), and the accuracy of the road itself, because GLO-30 is a 30 m
    # SURFACE model that includes the trees and the roofs. What is kept is a world with its roads
    # at the right height instead of at sea level.
    #
    no_lidar: str | None = None
    if "lidar" in skip or not tiled:
        meta = None
    else:
        from . import network_tiles

        ldir = out / "lidar"
        larea = world_lidar_area(site, region, lidar_road_band)
        if larea is None or larea.is_empty:
            # Nothing to read the point cloud over; `snap_bbox` on empty bounds would be NaN.
            no_lidar = "nothing to read the point cloud over"
            meta = None
        else:
            lbbox = snap_bbox(larea.bounds)
            try:
                meta = network_tiles.lidar_tiled(frame, lbbox, larea, R["chains"], ldir, cache, road_band=lidar_road_band)
            except network_tiles.NoLidarHere as exc:
                no_lidar = str(exc)
                meta = None
    if no_lidar is None and "lidar" not in skip and tiled:
        pts = meta.pop("pts")
        idx = {c["id"]: i + 1 for i, c in enumerate(R["chains"])}
        over_s = network_tiles.crossings_over(out)
        with progress.heartbeat("profile", f"primary {prim['ident']} {prim['line'].length / 1000:.0f} km"):
            prof = network_tiles.profile_tiled(prim["line"], ldir, pts, idx[prim["id"]], crossings_over_s=over_s)
        (out / "profile.json").write_text(json.dumps(prof))
        cls = meta["classes"]
        print(f"  lidar   {meta['points_in_road_band']:,} pts in road band over {len(meta['tiles']['list'])} km tiles; ground {cls.get('ground', 0):,} veg {cls.get('veg_high', 0) + cls.get('veg_med', 0) + cls.get('veg_low', 0):,} building {cls.get('building', 0):,} bridge_deck {cls.get('bridge_deck', 0):,}; {meta['near_road_points']:,} near-road points kept", flush=True)
        for st in prof["structures"]:
            print(f"  struct  {st['kind']:8s} s={st['s_start']:.0f}..{st['s_end']:.0f} m ({st['length_m']} m)  clearance={st['clearance_m']}  above_ground={st['height_above_ground_m']}")
        manifest["lidar"] = {**meta, "structures": prof["structures"]}
        # Every branch is an independent profile, and there are 10,137 of them here — so they are
        # fanned out across processes. `profile_many` groups the cloud once (the old loop rescanned
        # all 669 M points per chain) and forks, so the cloud is shared copy-on-write, not pickled.
        others = [c for c in R["chains"] if c is not prim]
        tasks = [(idx[c["id"]], c["ident"], c["line"], None) for c in others]
        for c, bp in zip(others, network_tiles.profile_many(tasks, ldir, pts)):
            branches.append(branch_rec(c, bp))
        print(f"  branch  {len(branches)} branches profiled, {sum(len(b['structures']) for b in branches)} structures on them", flush=True)
    elif no_lidar:
        # Elevation-derived profiles: the road is where the DEM says, and there are no structures.
        from . import network_tiles

        print(f"  lidar   none here ({no_lidar}); road profiles from the elevation model instead", flush=True)
        dem_p = out / "dem_1m.tif"
        if not dem_p.exists():
            print("  lidar   and no elevation model either — every branch would sit at sea level, so this bake stops", flush=True)
            raise RuntimeError("no lidar and no DEM: nothing can say how high the roads are")
        prof = network_tiles.profile_from_dem(prim["line"], dem_p)
        (out / "profile.json").write_text(json.dumps(prof))
        manifest["lidar"] = {"source": "none", "why": no_lidar, "profiles_from": "dem", "structures": []}
        failed = 0
        for c in R["chains"]:
            if c is prim:
                continue
            try:
                bp = network_tiles.profile_from_dem(c["line"], dem_p)
            except Exception as exc:
                if failed == 0:
                    print(f"  branch  {c['ident']} profile failed: {exc}")
                failed += 1
                bp = None
            branches.append(branch_rec(c, bp))
        print(f"  branch  {len(branches)} branches profiled from the DEM, {failed} failed; no structures (a surface model has no bridge decks)", flush=True)
    elif "lidar" not in skip:
        # the single-image path: the whole road band's points in memory, as for a single road.
        # STILL THE STREETS ONLY, on purpose: this path holds every point at once (lidar.rasters),
        # so the region's points would be the region's memory. Only a hand-written site under 6 km
        # with no `tiled` gets here -- the editor marks every bake tiled -- and its canopy past the
        # band comes from the global model (fetched below for `world` sites).
        ldir = out / "lidar"
        ldir.mkdir(exist_ok=True)
        lbbox = snap_bbox(lidar_road_band.bounds)
        try:
            pts, meta = lidar.fetch_points(frame, lbbox, cache, clip=lidar_road_band)
        except Exception as exc:
            # the same border, on the path a small site takes. lidar.py raises its own message
            # rather than NoLidarHere, so the test is on what it says.
            if "no lidar" not in str(exc).lower() and "no tnm" not in str(exc).lower():
                raise
            from . import network_tiles

            print(f"  lidar   none here ({exc}); road profiles from the elevation model instead", flush=True)
            dem_p = out / "dem_1m.tif"
            if not dem_p.exists():
                raise RuntimeError("no lidar and no DEM: nothing can say how high the roads are") from exc
            prof = network_tiles.profile_from_dem(prim["line"], dem_p)
            (out / "profile.json").write_text(json.dumps(prof))
            manifest["lidar"] = {"source": "none", "why": str(exc), "profiles_from": "dem", "structures": []}
            pbr = progress.Progress("branch", max(0, len(R["chains"]) - 1))
            for c in R["chains"]:
                if c is prim:
                    continue
                try:
                    branches.append(branch_rec(c, network_tiles.profile_from_dem(c["line"], dem_p)))
                except Exception:
                    branches.append(branch_rec(c, None))
                pbr.tick()
            pbr.close()
            print(f"  branch  {len(branches)} branches profiled from the DEM; no structures", flush=True)
            pts = None
        if pts is not None:  # the lidar half; the DEM fallback above already wrote its profiles
            if (out / "dem_1m.tif").exists():
                f = lidar.check_units(pts, out / "dem_1m.tif")
                if f != 1.0:
                    pts["z"] = pts["z"] * f
                meta["z_factor"] = f
            meta["classification"] = lidar.classification_quality(pts)
            r = lidar.rasters(pts, lbbox, frame, lidar_road_band, ldir)
            over_s = [c["s"] for c in V["crossings"] if c.get("relation") == "over"]
            with progress.heartbeat("profile", f"primary {prim['ident']} {prim['line'].length / 1000:.0f} km"):
                prof = lidar.profile(prim["line"], r["dtm"], r["chm"], r["transform"], r["pts"], crossings_over_s=over_s)
            (out / "profile.json").write_text(json.dumps(prof))
            cls = r["classes"]
            print(f"  lidar   {r['points_in_road_band']:,} pts in road band; ground {cls.get('ground', 0):,} veg {cls.get('veg_high', 0) + cls.get('veg_med', 0) + cls.get('veg_low', 0):,} building {cls.get('building', 0):,} bridge_deck {cls.get('bridge_deck', 0):,}")
            for st in prof["structures"]:
                print(f"  struct  {st['kind']:8s} s={st['s_start']:.0f}..{st['s_end']:.0f} m ({st['length_m']} m)  clearance={st['clearance_m']}  above_ground={st['height_above_ground_m']}")
            manifest["lidar"] = {**meta, "points_in_road_band": r["points_in_road_band"], "classes": cls, "rasters": r["rasters"], "structures": prof["structures"]}
            pbr = progress.Progress("branch", max(0, len(R["chains"]) - 1))
            for c in R["chains"]:
                if c is prim:
                    continue
                branches.append(branch_rec(c, lidar.profile(c["line"], r["dtm"], r["chm"], r["transform"], r["pts"])))
                pbr.tick()
            pbr.close()
            print(f"  branch  {len(branches)} branches profiled, {sum(len(b['structures']) for b in branches)} structures on them", flush=True)
    else:
        # A partial re-run with lidar skipped ("a partial re-run updates the manifest it finds
        # rather than forgetting the rest") used to write every branch with profile: null and the
        # export then put all 427 of crofton-triangle's side streets at z = 0 — sea level, 40 m
        # under the terrain, with the verges grading down to them as walls (2026-09-26, after an
        # imagery-only re-fetch). The profiles the previous run computed are kept, keyed by id.
        had: dict[str, dict] = {}
        old_p = out / "branches.json"
        if old_p.exists():
            try:
                for b in (json.loads(old_p.read_text()).get("branches") or []):
                    if b.get("profile") and b.get("id"):
                        had[b["id"]] = b
            except Exception as exc:
                print(f"  branch  could not read the previous branches.json: {exc}")
        # A FIRST bake with lidar skipped has no previous run to keep from, and dc-core (2026-10-29,
        # the agent box killed for memory in the lidar stage) came out with every branch at z = 0
        # under a 10-27 m DEM: 10th Street a trench between grass walls, the car "sunk below the
        # street line". The elevation model is on disk by now, so a branch with no previous profile
        # takes its profile from the DEM, exactly as the no-lidar path does; and so does the
        # primary when no profile.json exists yet.
        from . import network_tiles

        dem_p = out / "dem_1m.tif"
        if not (out / "profile.json").exists() and dem_p.exists():
            (out / "profile.json").write_text(json.dumps(network_tiles.profile_from_dem(prim["line"], dem_p)))
            print("  lidar   skipped and no previous profile: the primary's profile from the elevation model", flush=True)
        kept = 0
        from_dem = 0
        failed = 0
        for c in R["chains"]:
            if c is prim:
                continue
            prev = had.get(c["id"])
            bp = {"step_m": prev["profile"].get("step_m", 2.0), "s": prev["profile"]["s"], "road_z": prev["profile"]["road_z"], "structures": prev.get("structures") or []} if prev else None
            if bp:
                kept += 1
            elif dem_p.exists():
                try:
                    bp = network_tiles.profile_from_dem(c["line"], dem_p)
                    from_dem += 1
                except Exception as exc:
                    if failed == 0:
                        print(f"  branch  {c['ident']} profile from the DEM failed: {exc}")
                    failed += 1
                    bp = None
            branches.append(branch_rec(c, bp))
        if had or from_dem or failed:
            print(f"  branch  lidar skipped: kept {kept} of {len(branches)} branch profiles from the previous run, {from_dem} from the elevation model, {failed} failed", flush=True)
    #
    # THE GLOBAL CANOPY, AND WHEN IT IS NEEDED.
    #
    # This used to run only for a site marked `world`, and before the lidar stage -- so it could
    # not know whether there was a lidar canopy to fall back FROM. The world editor does not set
    # that flag (Rich's Monte Bondone came through as a plain `kind: network`), and outside the
    # United States there is no lidar canopy at all, so a bake there got no canopy from either
    # source. The viewer gates its whole distance field on having one: no canopy is a site that
    # comes up with nothing on it (export.py).
    #
    # So the test is now what it always meant: fetch the global model when this site is a world,
    # or when the point cloud did not give us a canopy of our own.
    #
    have_lidar_chm = (out / "lidar" / "chm.tif").exists() or (out / "lidar" / "chm.vrt").exists()
    # ...and for every TILED bake: its lidar now covers the region, but a survey's edge, a river or
    # the far side of a state line can still leave ground with no lidar at all, and that is what
    # the global model fills (export_tiles, pyramid, overview). The editor never sets `world`, so
    # gating on it alone meant its bakes with lidar never fetched the fallback.
    if (world or tiled or no_lidar or not have_lidar_chm) and "canopy" not in skip:
        from . import canopy

        try:
            manifest["canopy"] = canopy.fetch_chm(frame, tuple(bbox), out / "canopy_global.tif", cache, res=2.0)
        except Exception as exc:
            # not fatal: a world without trees is worse than a world, but it is still a world
            print(f"  canopy  global CHM unavailable: {exc}", flush=True)
    (out / "branches.json").write_text(branches_doc(branches, frame))
    manifest["branches"] = {"count": len(branches), "structures": sum(len(b["structures"]) for b in branches)}
    try:
        from . import preview

        preview.render(out)
    except Exception as exc:
        print(f"  preview failed: {exc}")
    if "surface" not in skip:
        try:
            from . import surface

            sf = surface.measure(out)
            if sf:
                print(f"  surface {sf['summary']}")
                manifest["surface"] = sf["summary"]
        except Exception as exc:
            print(f"  surface failed: {exc}")
    manifest["seconds"] = round(time.time() - t0, 1)
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1, default=str))
    try:
        from . import export

        ex = export.export_site(out)
        export.write_index(data / "sites")
        print(f"  web     {', '.join(ex['layers'])} ({ex['bytes'] / 2**20:.1f} MiB)")
    except Exception as exc:
        import traceback

        traceback.print_exc()
        print(f"  web export failed: {exc}")
    print(f"  done    {manifest['seconds']} s -> {out}")


def fetch_shard(site: dict, index: int, half_width: float, lidar_half_width: float, skip: set[str], data: Path, cache: Path) -> None:
    """A sharded bake's step 2: the area stages for ONE block, into `sites/<slug>/shards/<index>/`.

    The global Network (`roads`, `dead_ends`, `site.json`, `spine_utm.json`, `osm.geojson`,
    `crossings.json`) is already on disk from `piedmont_bake plan`; this re-derives `R` through the same
    cached Overpass call so chain identity matches, keeps the primary plus the chains the plan
    assigned to this block, and runs the same tiled pipeline over a block-sized bbox. The primary is
    profiled WHOLE against this block's rasters with `fill=False`, so its out-of-block stations stay
    NaN for the finalizer's stitch — see `shards.stitch_profile`.

    The manifest/export are the finalizer's, not a shard's: a shard writes the raw rasters and the
    per-block vectors, and nothing global.
    """
    from . import dem, geology, horizon
    from . import shards as shardlib

    slug = site["slug"]
    lidar_half_width = min(lidar_half_width, half_width)
    out = data / "sites" / slug
    plan = shardlib.read_plan(out)
    if plan is None:
        raise RuntimeError(f"no plan for {slug!r}: run `piedmont_bake plan {slug}` first")
    sdir = shardlib.shard_dir(out, index)
    sdir.mkdir(parents=True, exist_ok=True)
    gj = json.loads((out / "site.json").read_text())
    frame = Frame(gj["frame"]["epsg"], tuple(gj["frame"]["origin"]))
    t0 = time.time()
    print(f"=== {slug}  shard {index}/{plan['n']}")

    R = roads(site, frame, cache / "overpass")
    prim = R["primary"]
    assigned = {cid for cid, b in plan["chains"].items() if int(b) == index}
    shard_chains = [prim] + [c for c in R["chains"] if c is not prim and str(c["id"]) in assigned]
    # road index is the chain's POSITION in the list lidar_tiled sees, so the shard's own ordered
    # list is its own index map — the primary is always 1.
    idx = {c["id"]: i + 1 for i, c in enumerate(shard_chains)}
    prim_idx = idx[prim["id"]]
    print(f"  shard   {len(shard_chains) - 1} chains assigned, primary {prim['ident']} {prim['line'].length / 1000:.0f} km")

    block = plan["blocks"][index]["bbox"]
    margin = max(lidar_half_width, half_width) + shardlib.DEFAULT_MARGIN_M
    bbox = snap_bbox((block[0] - margin, block[1] - margin, block[2] + margin, block[3] + margin))
    region = shp_box(*bbox)
    road_band = unary_union([c["line"].buffer(half_width, cap_style="flat") for c in shard_chains])
    # the PRIMARY only over this block and its margin; the assigned chains whole (shards.lidar_area)
    lidar_road_band = shardlib.lidar_area(prim["line"], [c["line"] for c in shard_chains if c is not prim], block, margin, lidar_half_width)
    # and the point cloud over the tiles this block owns, in the world (shards.world_lidar_area)
    sel = selection_polygon(site, frame)
    larea = shardlib.world_lidar_area(plan, index, sel if sel is not None else shp_box(*plan["bbox"]), lidar_road_band) if lidar_reads_region(site) else lidar_road_band

    if "dem" not in skip:
        dem.fetch_dem(frame, bbox, sdir / "dem_1m.tif", cache)
    naip_meta = None
    if "naip" not in skip:
        from . import network_tiles

        # kept in the shard's manifest: which source and which NAIP items/years fed this block
        # the YEAR is chosen over the whole world's bbox, not this block's, so every shard agrees
        naip_meta = network_tiles.naip_tiled(frame, bbox, region, sdir / "naip_1m.tif", cache, res=network_tiles.NAIP_RES_M, area=tuple(gj["bbox_utm"]) if gj.get("bbox_utm") else None)
    if "horizon" not in skip:
        horizon.fetch_horizon(frame, sdir / "horizon_30m.tif", cache, radius_m=30000.0)
    if "geology" not in skip:
        g = geology.along_spine(prim["line"], frame, site, cache, sdir, step_m=250.0)
        units = {u["map_id"]: u for u in g["units"]}
        for c in shard_chains:
            if c is prim:
                continue
            g2 = geology.along_spine(c["line"], frame, site, cache, sdir, step_m=500.0)
            for u in g2["units"]:
                units.setdefault(u["map_id"], u)
        (sdir / "geology.json").write_text(json.dumps({**g, "units": list(units.values()), "named_formations": sorted({u["strat_name"] for u in units.values() if u.get("strat_name")})}, indent=1))
        print(f"  geology {len(units)} units", flush=True)

    branches: list[dict] = []
    no_lidar: str | None = None
    if "lidar" in skip:
        meta = None
    elif larea is None or larea.is_empty:
        # This block owns no part of the world and carries no streets: there is no point cloud to
        # read, and `snap_bbox(larea.bounds)` would be NaN. Fall through to the elevation model.
        no_lidar = "no owned tiles inside the world and no streets"
        meta = None
    else:
        from . import network_tiles

        ldir = sdir / "lidar"
        lbbox = snap_bbox(larea.bounds)
        try:
            # tiles named on the WORLD's grid, so the finalizer's merge by file name is by place
            gx, gy, _ = shardlib.tile_grid(tuple(plan["bbox"]))
            meta = network_tiles.lidar_tiled(frame, lbbox, larea, shard_chains, ldir, cache, origin=(gx, gy), road_band=lidar_road_band)
        except network_tiles.NoLidarHere as exc:
            no_lidar = str(exc)
            meta = None
    if no_lidar is None and meta is not None:
        pts = meta.pop("pts")
        from . import network_tiles

        with progress.heartbeat("profile", f"primary {prim['ident']} {prim['line'].length / 1000:.0f} km"):
            prof = network_tiles.profile_tiled(prim["line"], ldir, pts, prim_idx, fill=False, crossings_over_s=network_tiles.crossings_over(out))
        # which stations are THIS block's: the stitch takes each station from its owner
        prof["owned"] = shardlib.owner_runs(shardlib.profile_owner(prim["line"], prof["s"], plan["blocks"]), index)
        (sdir / "profile.json").write_text(json.dumps(prof))
        manifest_lidar = meta
        others = [c for c in shard_chains if c is not prim]
        tasks = [(idx[c["id"]], c["ident"], c["line"], None) for c in others]
        for c, bp in zip(others, network_tiles.profile_many(tasks, ldir, pts)):
            branches.append(branch_record(c, prim, bp))
        print(f"  branch  {len(branches)} branches profiled, {sum(len(b['structures']) for b in branches)} structures", flush=True)
    elif no_lidar:
        from . import network_tiles

        dem_p = sdir / "dem_1m.tif"
        if not dem_p.exists():
            raise RuntimeError("no lidar and no DEM: nothing can say how high the roads are")
        prof = network_tiles.profile_from_dem(prim["line"], dem_p, fill=False)
        if prof.get("s"):
            prof["owned"] = shardlib.owner_runs(shardlib.profile_owner(prim["line"], prof["s"], plan["blocks"]), index)
        (sdir / "profile.json").write_text(json.dumps(prof))
        manifest_lidar = {"source": "none", "why": no_lidar, "profiles_from": "dem", "structures": []}
        for c in shard_chains:
            if c is prim:
                continue
            try:
                branches.append(branch_record(c, prim, network_tiles.profile_from_dem(c["line"], dem_p)))
            except Exception:
                branches.append(branch_record(c, prim, None))
        print(f"  branch  {len(branches)} branches from the DEM", flush=True)
    else:
        prof = None
        manifest_lidar = {}

    (sdir / "branches.json").write_text(branches_doc(branches, frame))
    manifest = {"slug": slug, "kind": "network", "tiled": True, "shard": index, "world": bool(site.get("world")),
                "frame": {"epsg": frame.epsg, "origin": frame.origin},
                "bbox_utm": list(bbox), "lidar": manifest_lidar, "naip": naip_meta,
                "branches": {"count": len(branches), "structures": sum(len(b["structures"]) for b in branches)},
                "seconds": round(time.time() - t0, 1)}
    (sdir / "manifest.json").write_text(json.dumps(manifest, indent=1, default=str))
    print(f"  done    shard {index} {manifest['seconds']} s -> {sdir}")



def _enu_cols(frame, pts, zs=None, nd: int = 2) -> list:
    """Nx2 UTM -> [[e, n(, z)], ...] in the site's ENU frame. Mirrors export._enu_cols; kept local
    so network.py does not have to import export.py. With `zs` the third column is the ENU UP
    (see export._enu_cols / Frame.to_enu3), so a branch road curves with the terrain it crosses."""
    if zs is None:
        e, n = frame.to_enu(pts[:, 0], pts[:, 1])
        cols = [np.asarray(e), np.asarray(n)]
    else:
        e, n, u = frame.to_enu3(pts[:, 0], pts[:, 1], np.nan_to_num(np.asarray(zs, dtype=float)))
        cols = [np.asarray(e), np.asarray(n), np.asarray(u)]
    return np.column_stack(cols).round(nd).tolist()


#: two ways that meet end to end are one road through the node when they turn less than this there
JOINT_TURN_DEG = 50.0
#: how far a leg may turn from the road it splits off and still be the road going on
FORK_TURN_DEG = 50.0
#: how much of the neighbour the smoothing reads: four sigma of `_smooth_on_line` at 2 m a sample
JOINT_REACH_M = 120.0


def _sib_coords(sib: dict) -> list:
    g = sib["geometry"]
    parts = [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]
    return [c for part in parts for c in part]


def _way_ends(sibs: list[dict]) -> dict[tuple[float, float], list]:
    """{node: [(road, end, the way it leaves the node)]} for every end that is the end of a street."""
    from shapely.geometry import LineString

    ends: dict[tuple[float, float], list] = {}
    for i, sib in enumerate(sibs):
        c = _sib_coords(sib)
        if len(c) < 2:
            continue
        ln = LineString(c)
        if ln.length < 4 or math.dist(c[0][:2], c[-1][:2]) < 1:
            continue  # a ring has no ends
        for e, s in ((0, min(15.0, ln.length / 2)), (-1, ln.length - min(15.0, ln.length / 2))):
            q, p = ln.interpolate(s), c[e]
            if any(math.dist(v[:2], p[:2]) < 0.5 for v in (c[1:] if e == 0 else c[:-1])):
                continue  # the ball of a court closes on its own stem: not the end of a street
            d = math.hypot(q.x - p[0], q.y - p[1]) or 1.0
            ends.setdefault((round(p[0], 1), round(p[1], 1)), []).append((i, e, (q.x - p[0]) / d, (q.y - p[1]) / d))
    return ends


def forks(sibs: list[dict]) -> dict[tuple[int, int], int]:
    """{(leg, end): the wider road it splits off}: where one road's end goes on as two narrower ways.

    The approach to a traffic circle, a road closing up from a divided one. Each leg starts on the
    node at its own width, so the road's edge stepped in by a lane there, with no kerb across the
    step and the verge's grass standing in it. The legs start as wide as the road they come from
    (`fork_lanes`) and the viewer draws them in.
    """
    out: dict = {}
    limit = -math.cos(math.radians(FORK_TURN_DEG))
    for at in _way_ends(sibs).values():
        for a in at:
            wide = sibs[a[0]].get("lanes")
            if not isinstance(wide, int):
                continue
            legs = [b for b in at if b[0] != a[0] and isinstance(sibs[b[0]].get("lanes"), int) and sibs[b[0]]["lanes"] < wide and a[2] * b[2] + a[3] * b[3] < limit]
            if len(legs) >= 2:
                # a boulevard that divides is not a road narrowing: its halves stand apart at once
                out.update({b[:2]: a[0] for b in legs if wide - sibs[b[0]]["lanes"] <= 2})
    return out


def end_joints(sibs: list[dict]) -> dict[tuple[int, int], tuple[int, int]]:
    """{(road, end): (road, end)}, end 0 or -1: which way carries on where another stops.

    OSM ends a way wherever a tag changes, so a street is often two ways end to end. Each was
    smoothed alone, pinned to the shared node and mirrored past it, and the street came out with a
    corner there: the edge line of Crofton Parkway broke at Duke of Kent Drive. Two ends are joined
    when each is the other's straightest continuation, they are the same class and both one-way or
    both not (a divided road closing into one is a fork, not a joint), and a one-way runs on.
    """
    # one street cut where its class or its way of travel changes (travel.py), and nothing else there
    goes_on = lambda a, b: a.get("ident") not in (None, UNNAMED) and a.get("ident") == b.get("ident")  # noqa: E731
    ends = _way_ends(sibs)
    one = [str(sib.get("oneway")) in ("yes", "1", "-1", "True") for sib in sibs]
    out: dict = {}
    limit = -math.cos(math.radians(JOINT_TURN_DEG))
    for at in ends.values():
        best = {}
        for a in at:
            fits = [(a[2] * b[2] + a[3] * b[3], b[:2]) for b in at
                    if b[0] != a[0] and sibs[a[0]].get("highway") == sibs[b[0]].get("highway") and one[a[0]] == one[b[0]] and not (one[a[0]] and a[1] == b[1])
                    or b[0] != a[0] and len(at) == 2 and goes_on(sibs[a[0]], sibs[b[0]])]
            if fits and min(fits)[0] < limit:
                best[a[:2]] = min(fits)[1]
        out.update({a: b for a, b in best.items() if best.get(b) == a})
    return out


def smooth_ring(ln):
    """(raw, smoothed) for a closed ring, 2 m a sample, smoothed ROUND the join and given back the
    radius the smoothing took: a mapper's octagon comes out a circle, of the size it was drawn."""
    from scipy.ndimage import gaussian_filter1d

    n = max(12, int(round(ln.length / 2.0)))
    raw = np.array([ln.interpolate(v).coords[0][:2] for v in np.linspace(0.0, ln.length, n + 1)])
    if math.dist(raw[0], raw[-1]) > 0.5:
        return raw, raw.copy()  # a piece of one, not a ring
    sm = gaussian_filter1d(raw[:-1], 2.0, axis=0, mode="wrap")
    c = Polygon(raw[:-1]).centroid
    c = np.array([c.x, c.y])
    sm = c + (sm - c) * (np.hypot(*(raw[:-1] - c).T).mean() / np.hypot(*(sm - c).T).mean())
    return raw, np.vstack([sm, sm[:1]])


def smooth_joined(raw, before=None, after=None):
    """`_smooth_on_line` for a way whose neighbours carry it on: `before` and `after` are their
    samples, running outward from the shared node. An end with a neighbour is smoothed through the
    node like any other point of the road; an end without one stays where OSM put it."""
    from .export import _smooth_on_line

    parts = [np.asarray(before)[::-1]] if before is not None and len(before) else []
    n0 = len(parts[0]) if parts else 0
    parts.append(np.asarray(raw))
    if after is not None and len(after):
        parts.append(np.asarray(after))
    sm = np.array(_smooth_on_line(np.vstack(parts)), dtype=float)[n0 : n0 + len(raw)]
    if not n0:
        sm[0] = raw[0]
    if len(parts) == (1 if not n0 else 2):
        sm[-1] = raw[-1]
    return sm


def export_branches(site_dir: Path, frame) -> list[dict] | None:
    """The manifest's `branches` (cadre §6 / main's 011): every non-primary chain with coords
    [x, y, z] every 10 m (Gaussian-smoothed like the spine, z from its own lidar profile), its
    junctions with z, and its profile/structures. None for a single-road site."""
    sp_p, br_p = site_dir / "spine_utm.json", site_dir / "branches.json"
    if not (sp_p.exists() and br_p.exists()):
        return None
    spine = json.loads(sp_p.read_text())
    if not spine.get("network"):
        return None
    from scipy.ndimage import gaussian_filter1d
    from shapely.geometry import LineString

    _bj = json.loads(br_p.read_text())
    _br = _bj["branches"]
    # `junctions[].x/y` go into the manifest beside `coords`, which is converted from the sibling's
    # absolute-UTM geometry under THIS frame. The junctions are not read from the file's frame at
    # all — they are placed from the node's lon/lat (or the chain's own polyline at `s`) under the
    # same frame, and asserted onto the road (`place_junctions`, and the history above it: three
    # on-read "repairs" preceded this, each measuring the wrong thing). Reading the file twice is
    # reading it once.
    by_id = {b["id"]: b for b in _br if b.get("id")}
    by_pos = _br  # a branches.json written before chains carried ids: its order is the sibling order

    out = []
    from .bridges import of_site, with_records

    spans = of_site(site_dir, frame)
    sibs = spine.get("siblings", [])
    # how high the roads are where they meet, from those that are on the ground there: a road can end on a bridge
    ground_at: dict = {}
    profiles: list = [None] * len(sibs)  # each road's own line and profile
    for si, sib in enumerate(sibs) if spans.ways else []:
        q = (by_id.get(sib.get("id")) or (by_pos[si] if not by_id and si < len(by_pos) else None) or {}).get("profile")
        c = _sib_coords(sib)
        if q and q.get("s") and len(c) > 1:
            profiles[si] = (LineString([v[:2] for v in c]), q["s"], np.array([np.nan if v is None else v for v in q["road_z"]], dtype=float))
            for (x, y), zz in spans.grounded_ends(*profiles[si]):
                ground_at.setdefault((round(x, 1), round(y, 1)), []).append(zz)
    joints = end_joints(sibs)
    split = forks(sibs)

    def onward(end) -> list | None:
        """the neighbour's own 2 m samples from the shared node outward, the node left out"""
        if end not in joints:
            return None
        k, e = joints[end]
        c = _sib_coords(sibs[k])
        nl = LineString(c if e == 0 else c[::-1])
        return [nl.interpolate(v).coords[0][:2] for v in np.arange(2.0, min(JOINT_REACH_M, nl.length), 2.0)]

    def smoothed(si: int):
        ln = LineString([c[:2] for c in _sib_coords(sibs[si])])
        if sibs[si].get("circle"):
            return smooth_ring(ln)
        fine = np.arange(0.0, ln.length, 2.0).tolist() + [ln.length]
        raw = np.array([ln.interpolate(v).coords[0] for v in fine])
        sm = smooth_joined(raw, onward((si, 0)), onward((si, -1)))
        # A CLOSED way — a cul-de-sac ring, start and end on the same node — collapses under the
        # smoothing: Nancarles Drive (59 m, r351763585) came out as two identical points on
        # 2026-09-26 and its zero-length curve took the whole viewer down. If smoothing lost more
        # than half the length, it was not smoothing, and the raw densified line is kept.
        if LineString(sm).length < max(1.0, 0.5 * ln.length):
            sm = raw.copy()
        return raw, sm

    ends_at: dict = {}
    for si in {i for i, _ in joints}:
        sm = smoothed(si)[1]
        ends_at[(si, 0)], ends_at[(si, -1)] = sm[0], sm[-1]
    for si, sib in enumerate(sibs):
        b = by_id.get(sib.get("id")) or (by_pos[si] if not by_id and si < len(by_pos) else None) or {}
        if not b:  # a road with no profile is still a road: emit it and say so, never drop it
            print(f"  branches no profile for {sib.get('ident')} ({sib.get('id')}) — emitted with profile: null; run `python -m piedmont_bake.network_tiles <slug>` to compute it")
        coords = _sib_coords(sib)
        if len(coords) < 2:
            continue
        ln = LineString(coords)
        placed = place_junctions(frame, b.get("junctions") or [], ln, what=f"{sib.get('ident')} ({sib.get('id')})")
        from .export import AlongTrack, lift_to_dem

        raw, sm = smoothed(si)
        # the two roads of a joint end on ONE point: what little they differ by is eased out over 20 m
        for e in (0, -1):
            if (si, e) in joints:
                gap = (ends_at[(si, e)] + ends_at[joints[(si, e)]]) / 2 - sm[e]
                far = np.arange(len(sm)) * 2.0
                sm += np.clip(1 - (far if e == 0 else far[::-1]) / 20.0, 0, 1)[:, None] * gap
        ln2 = LineString(sm)
        track = AlongTrack(raw, sm)  # the profile, junctions and structures are in RAW metres
        # a circle and its legs turn on 10-20 m radii: at 10 m a point the ring is a hexagon
        step = 3.0 if sib.get("circle") or ln2.length < MIN_CHAIN_M else 10.0
        s_d = np.arange(0.0, ln2.length - step / 4, step).tolist() + [ln2.length]
        # the viewer's spline leaves its last point along the last chord: a short one at a joint, so
        # that the two roads leave it in one direction
        if ln2.length > 20:
            s_d = sorted({*s_d, *([2.0] if (si, 0) in joints else []), *([ln2.length - 2.0] if (si, -1) in joints else [])})
            s_d = [v for k, v in enumerate(s_d) if k in (0, len(s_d) - 1) or v == 2.0 or v == ln2.length - 2.0 or min(v - s_d[k - 1], s_d[k + 1] - v) > 0.5]
        pts = np.array([ln2.interpolate(v).coords[0] for v in s_d])
        prof, decks = b.get("profile"), []
        if prof and prof.get("s"):
            pz, decks = np.array([np.nan if v is None else v for v in prof["road_z"]], dtype=float), []
            if profiles[si]:  # a bridge that goes on in the next road is worked out whole, and each takes its part
                whole, ws, wz, off = spans.across(si, profiles, joints)
                wz, decks = spans.lift(whole, ws, wz, [float(np.median(g)) if (g := ground_at.get((round(c[0], 1), round(c[1], 1)))) else None for c in (whole.coords[0], whole.coords[-1])], (off, off + ln.length))
                pz = wz[(k0 := int(np.searchsorted(ws, off - 0.25))) : k0 + len(pz)]
                decks = [{**d, "s_start": round(d["s_start"] - off, 1), "s_end": round(d["s_end"] - off, 1)} for d in decks]
            good = np.isfinite(pz)
            zs = np.interp(track.to_raw(s_d), np.asarray(prof["s"], dtype=float)[good], pz[good]) if good.any() else np.zeros(len(s_d))
        else:
            zs = np.zeros(len(s_d))
        zs = lift_to_dem(np.nan_to_num(zs, nan=0.0, posinf=0.0, neginf=0.0), pts, site_dir / "dem_1m.tif")
        s_d_a = np.asarray(s_d, dtype=float)
        coords_curved = _enu_cols(frame, pts, zs)
        # The branch grade, the junctions and the deck heights are all measured on the SAME road,
        # so they have to land on the SAME curve as the coords — interpolate the converted coords
        # back rather than converting the profile a second way (it must not disagree by the
        # curvature the branch is now expressed in).
        spine_zb = np.asarray([c[2] for c in coords_curved], dtype=float)

        def _curve_on_branch(values, ss):
            out = []
            for v, sv in zip(values, ss):
                x = float(np.interp(sv, s_d_a, pts[:, 0]))
                y = float(np.interp(sv, s_d_a, pts[:, 1]))
                out.append(round(float(frame.to_enu3(x, y, float(v))[2]), 2))
            return out

        js = []
        for j in (track.record(j) for j in placed):
            z = None
            if prof and prof.get("s"):
                z = float(np.interp(j["s"], s_d_a, spine_zb))
            js.append({**j, "z": None if z is None or not np.isfinite(z) else round(z, 2)})
        structs = []
        for st0 in with_records(b.get("structures"), decks):
            st = track.record(st0)
            smid = 0.5 * (float(st.get("s_start", 0.0)) + float(st.get("s_end", st.get("s_start", 0.0))))
            for k in ("deck_z_min", "deck_z_max"):
                if st.get(k) is not None:
                    st[k] = _curve_on_branch([st[k]], [smid])[0]
            structs.append(st)
        prof_road_z = None
        if prof and prof.get("s"):
            prof_s = track.to_drawn(prof["s"])
            prof_road_z = np.round(np.interp(prof_s, s_d_a, spine_zb), 2)
        out.append({
            "id": b["id"], "name": b.get("name"), "ref": b.get("ref"), "ident": b.get("ident"), "highway": b.get("highway"), "lanes": b.get("lanes"), "oneway": b.get("oneway"), "length_m": b.get("length_m"),
            "coords": coords_curved,
            "junctions": js, "dead_ends": [track.record(d) for d in (sib.get("dead_ends") or b.get("dead_ends") or [])], "s_on_primary": b.get("s_on_primary"),
            "profile": {"s": np.round(prof_s, 1)[::5].tolist(), "road_z": prof_road_z[::5].tolist()} if prof_road_z is not None else None,
            "structures": structs, "surface": None, **({"circle": True} if sib.get("circle") else {}), **({"closed": True} if sib.get("closed") else {}),
        })
        # where a narrower way carries the road on, the viewer tapers to it (props.laneEnds)
        ends = [sibs[joints[(si, e)][0]].get("lanes") if (si, e) in joints else None for e in (0, -1)]
        if isinstance(b.get("lanes"), int) and any(isinstance(n, int) and n < b["lanes"] for n in ends):
            out[-1]["end_lanes"] = ends
        # ... and where a wider one splits in two, each leg starts as wide as it was
        if (si, 0) in split or (si, -1) in split:
            out[-1]["fork_lanes"] = [sibs[split[(si, e)]].get("lanes") if (si, e) in split else None for e in (0, -1)]
    return out


def dem_profile(line, dem_path: Path, step: float = 2.0) -> dict:
    """{step_m, s, road_z} along a line, from the bare-earth DEM, holes filled along the line."""
    import rasterio
    from scipy.ndimage import gaussian_filter1d

    s = np.arange(0.0, line.length, step)
    with rasterio.open(dem_path) as src:
        z = np.array([v[0] for v in src.sample([line.interpolate(float(v)).coords[0][:2] for v in s])], dtype=float)
    ok = np.isfinite(z) & (z > -9000)
    if not ok.any():
        return {"step_m": step, "s": s.round(1).tolist(), "road_z": [0.0] * len(s)}
    z = gaussian_filter1d(np.interp(s, s[ok], z[ok]), 2.0, mode="nearest")
    return {"step_m": step, "s": s.round(1).tolist(), "road_z": z.round(2).tolist()}


def read_along(c: dict, lines: dict, owner: dict) -> tuple[str, float, float, bool] | None:
    """
    (road, from, to, turned): which stretch of a road there was before is the road `c`. `lines`: {road: its line then},
    `owner`: {way: the road it was in}. The cut says it, when the chain is the one there was. When the answer in the cache is
    not the one the map was baked from, a chain can have the same number and another beginning: then its line is looked for on theirs.
    """
    was = lines.get(c["of"])
    if was is not None and abs(was.length - c["of_m"]) <= 1.0 and was.distance(Point(c["line"].coords[0])) < 0.5:
        return (c["of"], *c["part"])
    for rid in dict.fromkeys(owner.get(w["id"]) for w in c["ways"]):
        ln = lines.get(rid)
        if ln is None or any(ln.distance(Point(p)) > 0.5 for p in c["line"].coords):
            continue
        a, b = ln.project(Point(c["line"].coords[0])), ln.project(Point(c["line"].coords[-1]))
        if abs(abs(b - a) - c["line"].length) <= 2.0:
            return rid, min(a, b), max(a, b), b < a
    return None


def revector(site: dict, data: Path, cache: Path, into: Path | None = None) -> dict:
    """
    The roads of a baked network site made again from the ways it was baked from, by today's rules.

    A rule that lives before the rasters (dead ends, where a road is cut, a road added to the list) must not cost a new bake:
    Crofton's was 8.7 hours. Every answer it used is cached, so this is seconds, and it asks nobody: an answer that is not
    there any more stops it. Rewrites `spine_utm.json`, `spine.geojson`, `branches.json`, and where the primary changed what
    was read along it (`profile.json`, `crossings.json`; `surface.json` goes, the export measures it again). Rasters stay
    as they are. A road keeps the profile that was read along it, a piece of a road its part of that. `into`: the site
    directory to write, when it is not the one in `data`. Follow it with `piedmont_bake export <slug>`.
    """
    slug = site["slug"]
    out = Path(into or data / "sites" / slug)
    # the site's STORED frame, the one export_site reads under — not one re-derived from the
    # sites.json centre, which is where crofton-triangle's two origins came from (place_junctions)
    try:
        frame = site_frame(out)
    except FrameFault:
        frame = Frame.at(site["lon"], site["lat"])
    old = json.loads((out / "spine_utm.json").read_text())
    drawn = [s for s in old.get("siblings", []) if s.get("id") and not s.get("closed") and s["geometry"]["type"] == "LineString"]
    lines = {s["id"]: LineString(s["geometry"]["coordinates"]) for s in drawn}
    owner = {i: s["id"] for s in drawn for i in s.get("osm_ids") or []}
    if (old.get("primary") or {}).get("id"):
        lines[old["primary"]["id"]] = LineString(old["coords"])
        owner |= {g["osm_id"]: old["primary"]["id"] for g in old.get("segments") or []}
    with osm.nothing_new():
        R = roads(site, frame, cache / "overpass")
        print(f"  roads   {len(R['chains'])} roads, there were {len(old.get('siblings', [])) + 1}", flush=True)
        try:
            dead_ends(R["chains"], frame, cache / "overpass", float(site.get("radius_m", 9000)), site["lat"], site["lon"], clip=selection_polygon(site, frame))
        except osm.NotCached:
            print("  ends    what stands at the ends of the roads is not cached: they stay as they were", flush=True)
            ends = {r.get("id"): r.get("dead_ends_mapped") or r.get("dead_ends") for r in (old.get("primary") or {}, *old.get("siblings", []))}
            for c in R["chains"]:
                at = read_along(c, lines, owner)
                c["dead_ends"] = travel.part_of_points(ends.get(at[0]), *at[1:]) if at else []
    prim, was = R["primary"], old.get("primary") or {}
    on = read_along(prim, lines, owner)
    if was.get("id") and (on is None or on[0] != was["id"]):
        raise BakeFault(f"{slug}: the primary was {was['id']}, and {prim['id']} is no piece of it: what was measured along it does not fit, bake the map again")

    had = {b["id"]: b for b in json.loads((out / "branches.json").read_text())["branches"] if b.get("id") and not b.get("closed")}
    prof = json.loads((out / "profile.json").read_text()) if (out / "profile.json").exists() else None
    if was.get("id") and prof:
        had[was["id"]] = {"length_m": was["length_m"], "profile": {k: prof[k] for k in ("step_m", "s", "road_z")}, "structures": prof.get("structures") or []}
    branches, fresh, cut = [], 0, 0
    for c in R["chains"]:
        if c is prim:
            continue
        at = read_along(c, lines, owner)
        b = had.get(at[0]) if at else None
        if b and b.get("profile"):
            _, s0, s1, turn = at
            whole = s0 < 0.05 and not turn and s1 > float(b["length_m"]) - 1.0
            bp = {**(b["profile"] if whole else travel.part_of_profile(b["profile"], s0, s1, turn)), "structures": (b.get("structures") or []) if whole else travel.part_of_spans(b.get("structures"), s0, s1, turn)}
            cut += s0 > 0 or turn
        else:
            # a road that is new takes its grade from the 1 m elevation model; the next bake reads its own
            bp, fresh = {**dem_profile(c["line"], out / "dem_1m.tif"), "structures": []}, fresh + 1
        branches.append(branch_record(c, prim, bp))
    s0, s1, turn = on[1:] if on else (0.0, prim["line"].length, False)
    if (s0, turn) != (0.0, False) or abs(s1 - float(was.get("length_m") or s1)) > 1.0:
        print(f"  primary {s0:.0f} to {s1:.0f} m of what it was{', turned' if turn else ''}", flush=True)
        if prof:
            write_atomic(out / "profile.json", json.dumps(travel.part_of_profile(prof, s0, s1, turn)))
        if (out / "crossings.json").exists():
            write_atomic(out / "crossings.json", json.dumps(travel.part_of_points(json.loads((out / "crossings.json").read_text()), s0, s1, turn), indent=1))
        (out / "surface.json").unlink(missing_ok=True)
    write_spine(R, frame, out)
    write_atomic(out / "branches.json", branches_doc(branches, frame))
    print(f"  roads   {cut} are a later or a turned piece of one there was, {fresh} have their grade from the elevation model", flush=True)
    m_p = out / "manifest.json"
    if m_p.exists():
        m = json.loads(m_p.read_text())
        m["spine"] = {**m.get("spine", {}), "length_m": prim["length_m"], "roads": R["found"], "roads_missing": R["missing"], "chains": len(R["chains"]), "dead_ends": sum(len(c.get("dead_ends", [])) for c in R["chains"])}
        m["revectored"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        write_atomic(m_p, json.dumps(m, indent=1, default=str))
    return {"roads": len(R["chains"]), "were": len(had), "cut": cut, "fresh": fresh}


def main() -> None:
    """python -m piedmont_bake.network <slug>... [--into DIR]: `revector`, for one site into another directory"""
    import argparse

    from .__main__ import DATA, SITES, CACHE

    p = argparse.ArgumentParser(description=revector.__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("slug", nargs="+")
    p.add_argument("--into", help="the site directory to write (one slug only)")
    a = p.parse_args()
    if a.into and len(a.slug) > 1:
        p.error("--into takes one slug")
    sites = {s["slug"]: s for s in json.loads(SITES.read_text())}
    for slug in a.slug:
        print(f"=== {slug} revector")
        print(" ", revector(sites[slug], DATA, CACHE, a.into))


if __name__ == "__main__":
    main()
