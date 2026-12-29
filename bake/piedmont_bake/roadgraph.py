"""
Every road of a map as one graph, to find a way over: `web/roadgraph.bin`.

    python -m piedmont_bake routes <slug|all> [--out DIR]      for maps already baked; reads a finished map and its sources

The format is in docs/dev/roadgraph.md, for whoever reads it. What matters here is where the joints come from. Two roads
are joined where the SOURCE has one node on both (`junctions[].node`), never because they come near each other: that is
what keeps a bridge apart from the road under it, and a slip road joined to the motorway. What the source says of a way
(one-way, speed, bridge, closed to cars) is taken for the stretch it covers, not for the whole road: a road here is many
ways end to end, and they do not all agree.
"""
from __future__ import annotations

import json
import math
import re
import struct
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

from . import travel
from . import turns as turn_signs
from .bridgedoc import _roads
from .network import DRIVABLE, MIN_CHAIN_M, site_frame

VERSION = 1
MAGIC = b"PMRG"
FILE = "roadgraph.bin"
#: metres the coarse line may be off the drawn one
COARSE_M = 1.5
#: how near the edge of the map a road was cut off by it, and does not just end
EDGE_M = 150.0
#: a road that closes on itself in the source does so in the drawing too, if the two places are this near
LOOP_M = 6.0
#: km/h where no limit is mapped
KMH = {"motorway": 104, "motorway_link": 72, "trunk": 90, "trunk_link": 65, "primary": 72, "primary_link": 50, "secondary": 65, "secondary_link": 50,
       "tertiary": 56, "tertiary_link": 45, "residential": 40, "living_street": 24, "service": 24}
BRIDGE, TUNNEL, CIRCLE, LIMIT, CLOSED, UNDRAWN, WORKS = 1, 2, 4, 8, 16, 32, 64
TYPES = {"u1": 1, "i1": 2, "u4": 3, "i4": 4, "f4": 5}


def kmh(v) -> int | None:
    """A mapped speed limit in km/h, or None where it says none."""
    m = re.match(r"\s*(\d+(?:\.\d+)?)\s*(mph)?", str(v or ""))
    if not m:
        return None
    n = round(float(m[1]) * (1.609344 if m[2] else 1.0))
    return n if 5 <= n <= 200 else None


def ways_allowed(tags: dict) -> tuple[bool, bool]:
    """(along the way as it was drawn, against it)"""
    ow = str(tags.get("oneway") or "").lower()
    if ow in ("yes", "true", "1"):
        return True, False
    if ow in ("-1", "reverse"):
        return False, True
    if ow in ("no", "false", "0", "reversible", "alternating"):
        return True, True
    one = tags.get("junction") in ("roundabout", "circular") or tags.get("highway") == "motorway"
    return True, not one


def closed(tags: dict) -> bool:
    for k in ("motorcar", "motor_vehicle", "vehicle", "access"):
        if tags.get(k):
            return tags[k] in ("no", "private")
    return False


def _key(x: float, y: float) -> tuple[int, int]:
    return round(x * 20), round(y * 20)


class Source:
    """The mapped line of a road: its points, and which way each piece between two of them belongs to."""

    def __init__(self, xy, ways: list[tuple[np.ndarray, dict]]):
        self.xy = np.asarray(xy, float)[:, :2]
        self.cum = np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(self.xy, axis=0).T))])
        self.at: dict = defaultdict(list)
        for i, (x, y) in enumerate(self.xy.tolist()):
            self.at[_key(x, y)].append(i)
        self.of: list = [None] * (len(self.xy) - 1)
        for pts, tags in ways:
            hits = [self.hits(x, y) for x, y in pts.tolist()]
            for a, b in zip(hits, hits[1:]):
                for i in a:
                    for j in b:
                        if abs(i - j) == 1 and self.of[min(i, j)] is None:
                            self.of[min(i, j)] = (tags, j > i)

    def hits(self, x: float, y: float) -> list[int]:
        k = _key(x, y)
        if k in self.at:
            return self.at[k]
        # the same point can fall on either side of a rounding
        return [i for dx in (-1, 0, 1) for dy in (-1, 0, 1) for i in self.at.get((k[0] + dx, k[1] + dy), [])]


def _ways(src: Source | None, a: float, b: float) -> list:
    """The source's ways under the stretch from a to b, in order."""
    if src is None:
        return []
    mid = (src.cum[1:] + src.cum[:-1]) / 2
    got = [src.of[i][0].get("osm_id") for i in np.nonzero((mid > a) & (mid < b))[0] if src.of[i] is not None]
    return [w for i, w in enumerate(got) if i == 0 or got[i - 1] != w]


def _facts(src: Source | None, a: float, b: float, road: dict) -> dict:
    """What is true of the stretch from a to b, source metres."""
    hw = road.get("highway") or "residential"
    tags0 = {"highway": hw, "oneway": road.get("oneway"), **({"junction": "circular"} if road.get("circle") else {})}
    parts = []
    if src is not None:
        mid = (src.cum[1:] + src.cum[:-1]) / 2
        for i in np.nonzero((mid > a) & (mid < b))[0]:
            if src.of[i] is not None:
                parts.append((float(src.cum[i + 1] - src.cum[i]), *src.of[i]))
    if not parts:
        parts = [(1.0, tags0, True)]
    # one-way for a few metres, as a gate or the mouth of a junction is drawn, does not make the block one-way (travel.py)
    runs: list = []
    for m, t, along in parts:
        p, q = ways_allowed(t)
        way = (p, q) if along else (q, p)
        if runs and runs[-1][0] == way:
            runs[-1][1] += m
        else:
            runs.append([way, m])
    long = [w for w, m in runs if m >= travel.TRAVEL_M] or [max(runs, key=lambda r: r[1])[0]]
    fwd, back = all(w[0] for w in long), all(w[1] for w in long)
    if not fwd and not back:  # two one-way ways nose to nose: what the road says as a whole
        fwd, back = ways_allowed(tags0)
        if not fwd and not back:
            fwd = back = True

    def most(f):
        c: Counter = Counter()
        for m, t, _ in parts:
            v = f(t)
            if v is not None:
                c[v] += m
        return c.most_common(1)[0][0] if c else None

    def lanes(t):
        n = str(t.get("lanes") or "").split(";")[0].strip()
        return int(n) if n.isdigit() and 0 < int(n) < 20 else None

    cls = most(lambda t: t.get("highway")) or hw
    limit = most(lambda t: kmh(t.get("maxspeed")))
    bridge = [(m, t) for m, t, _ in parts if t.get("bridge") not in (None, "no")]
    tunnel = [(m, t) for m, t, _ in parts if t.get("tunnel") not in (None, "no", "culvert")]
    layer = 0
    for _, t in sorted(bridge + tunnel, key=lambda p: -p[0]):
        if re.fullmatch(r"-?\d+", str(t.get("layer") or "")):
            layer = max(-9, min(9, int(t["layer"])))
            break
    own = road.get("lanes") if isinstance(road.get("lanes"), int) else None
    return {"oneway": 0 if fwd and back else 1 if fwd else 2, "class": cls, "lanes": most(lanes) or own or 0,
            "kmh": limit or KMH.get(cls, 48), "layer": layer,
            "flags": (BRIDGE if bridge else 0) | (TUNNEL if tunnel else 0) | (CIRCLE if road.get("circle") else 0) | (LIMIT if limit else 0) | (CLOSED if most(lambda t: closed(t)) else 0) | (WORKS if road.get("closed") else 0)}


def _sources(site_dir: Path, frame) -> tuple[dict, list]:
    """({road id: Source}, the short drivable ways that are in no road: the bake does not draw them)"""
    site_dir = Path(site_dir)
    sp_p, gj = site_dir / "spine_utm.json", site_dir / "osm.geojson"
    if not sp_p.exists():
        return {}, []
    sp = json.loads(sp_p.read_text())
    ways: dict[int, tuple] = {}
    if gj.exists():
        for f in json.loads(gj.read_text())["features"]:
            p, g = f["properties"], f["geometry"]
            if p.get("highway") and g["type"] == "LineString" and p.get("osm_id") and len(g["coordinates"]) > 1:
                ways[p["osm_id"]] = (g["coordinates"], p)
    used: set = set()

    def of(ids):
        out = []
        for i in ids:
            if i in ways:
                used.add(i)
                c = np.asarray([q[:2] for q in ways[i][0]], float)
                out.append((np.column_stack(frame.from_wgs(c[:, 0], c[:, 1])), ways[i][1]))
        return out

    src = {}
    if len(sp.get("coords") or []) > 1:
        src["spine"] = Source(sp["coords"], of([s.get("osm_id") for s in sp.get("segments") or []]))
    for s in sp.get("siblings") or []:
        g = s["geometry"]
        c = g["coordinates"] if g["type"] == "LineString" else [q for part in g["coordinates"] for q in part]
        if s.get("id") and len(c) > 1:
            src[s["id"]] = Source(c, of(s.get("osm_ids") or []))
    left = []
    for i, (c, t) in ways.items():
        if i in used or t.get("highway") not in DRIVABLE:
            continue
        c = np.asarray([q[:2] for q in c], float)
        xy = np.column_stack(frame.from_wgs(c[:, 0], c[:, 1]))
        if np.hypot(*np.diff(xy, axis=0).T).sum() < MIN_CHAIN_M:
            left.append((xy, t))
    return src, left


def build(site_dir: Path, web: Path | None = None, turns: list | None = None) -> dict:
    """The graph as plain lists: {"nodes": [[x, y, z]], "edges": [{...}], "pieces": ..., "main": ...}. `turns`: what turns.py has of the map."""
    site_dir = Path(site_dir)
    web = Path(web or site_dir / "web")
    man = json.loads((web / "manifest.json").read_text())
    frame = site_frame(site_dir)
    src, left = _sources(site_dir, frame)
    roads = _roads(man, web)

    # one name for a node, whether it is met by its number or by its place
    by_place: dict = {}
    met: dict = {}
    for r in roads:
        js = (man.get("junctions") if r.id == "spine" else r.src.get("junctions")) or []
        with_ll = [j for j in js if j.get("lon") is not None and j.get("node") is not None]
        if with_ll:
            x, y = frame.from_wgs(np.array([j["lon"] for j in with_ll], float), np.array([j["lat"] for j in with_ll], float))
            for j, px, py in zip(with_ll, x.tolist(), y.tolist()):
                by_place.setdefault(_key(px, py), j["node"])
                met.setdefault(r.id, []).append((j["node"], px, py, float(j.get("s") or 0.0)))

    def named(x, y):
        k = _key(x, y)
        return by_place.get(k, k)

    # the short ways nobody draws, where they hold two roads together
    ends = Counter(_key(*p) for xy, _ in left for p in {tuple(xy[0].tolist()), tuple(xy[-1].tolist())})
    wanted = {_key(x, y) for xy, _ in left for x, y in xy.tolist()}
    on_road: dict = defaultdict(list)
    if wanted:
        for rid, s in src.items():
            for k, idx in s.at.items():
                if k in wanted:
                    on_road[k].append((rid, idx))
    links = []
    for xy, t in left:
        stop = [i for i, p in enumerate(xy.tolist()) if _key(*p) in on_road or (i in (0, len(xy) - 1) and ends[_key(*p)] > 1)]
        links += [(xy[a : b + 1], t) for a, b in zip(stop, stop[1:])]
    extra: dict = defaultdict(list)
    for xy, _ in links:
        for p in (xy[0].tolist(), xy[-1].tolist()):
            for rid, _ in on_road.get(_key(*p), []):
                extra[rid].append((named(*p), *p, None))

    node_no: dict = {}
    seen_at: list[list] = []
    edges: list[dict] = []

    def node(k, xyz) -> int:
        n = node_no.setdefault(k, len(node_no))
        if n == len(seen_at):
            seen_at.append([])
        if xyz is not None:
            seen_at[n].append(xyz)
        return n

    for r in roads:
        rid = (r.src or {}).get("id") or r.id
        road = r.src if r.id != "spine" else {**((r.src.get("segments") or [{}])[0].get("tags") or {}), "lanes": None}
        s, long = src.get(r.id), float(r.cum[-1])
        c = r.c[:, :3]
        c = np.column_stack([c[:, :2], np.nan_to_num(c[:, 2])])
        stops: list[tuple[float, float, object]] = []  # source metres, drawn metres, node
        if s is not None and s.cum[-1] > 0:
            known, hit = {0.0: 0.0, float(s.cum[-1]): long}, []
            for n, x, y, at in met.get(r.id, []) + extra.get(r.id, []):
                idx = sorted(set(s.hits(x, y)))
                if not idx and at is not None:
                    hit.append((at * float(s.cum[-1]) / max(long, 1e-6), n))
                for i in idx:
                    hit.append((float(s.cum[i]), n))
                if len(idx) == 1 and at is not None and 0 < idx[0] < len(s.xy) - 1:
                    known[float(s.cum[idx[0]])] = min(max(at, 0.0), long)
            raw = np.array(sorted(known))
            drawn = np.maximum.accumulate(np.array([known[v] for v in raw]))
            for i in (0, len(s.xy) - 1):  # its ends, and where an end closes on the road itself
                x, y = s.xy[i].tolist()
                hit.append((float(s.cum[i]), named(x, y)))
                p = r.c[0 if i == 0 else -1]
                for j in s.hits(x, y):  # a small loop can be smoothed away in the drawing: then it is a dead end
                    d = np.interp(s.cum[j], raw, drawn)
                    if j != i and math.hypot(np.interp(d, r.cum, c[:, 0]) - p[0], np.interp(d, r.cum, c[:, 1]) - p[1]) < LOOP_M:
                        hit.append((float(s.cum[j]), named(x, y)))
            stops = [(a, float(np.interp(a, raw, drawn)), n) for a, n in sorted(set(hit), key=lambda h: h[0])]
        else:
            hit2 = [(at, n) for n, _, _, at in met.get(r.id, [])]
            for v, i in ((0.0, 0), (long, -1)):
                if not any(abs(a - v) < 0.6 for a, _ in hit2):
                    hit2.append((v, (r.id, i)))
            stops = [(min(max(a, 0.0), long),) * 2 + (n,) for a, n in sorted(hit2, key=lambda h: h[0])]
        put = [node(n, [np.interp(d, r.cum, c[:, k]) for k in range(3)]) for _, d, n in stops]
        for (a, d0, _), (b, d1, _), i, j in zip(stops, stops[1:], put, put[1:]):
            if i == j and d1 - d0 < 1.0:
                continue
            edges.append({"from": i, "to": j, "len": max(d1 - d0, 0.1), "s0": d0, "s1": d1, "road": rid,
                          "name": None if r.name == "«unnamed»" else r.name if r.id != "spine" else road.get("name"), "ref": road.get("ref"),
                          "pts": _coarse(c, r.cum, d0, d1), "ways": _ways(s, a, b), **_facts(s, a, b, road)})
    for xy, t in links:
        i, j = node(named(*xy[0].tolist()), None), node(named(*xy[-1].tolist()), None)
        e, n = frame.to_enu(xy[:, 0], xy[:, 1])
        for k, p in ((i, 0), (j, -1)):
            if not seen_at[k]:
                seen_at[k].append([float(e[p]), float(n[p]), None])
        long = float(np.hypot(*np.diff(xy, axis=0).T).sum())
        f = _facts(Source(xy, [(xy, t)]), -1.0, long + 1, t)
        edges.append({"from": i, "to": j, "len": max(long, 0.1), "s0": 0.0, "s1": long, "road": None, "name": t.get("name"), "ref": t.get("ref"),
                      "pts": [[float(a), float(b), None] for a, b in zip(e[1:-1], n[1:-1])], "ways": [t.get("osm_id")], **f, "flags": f["flags"] | UNDRAWN})
    nodes = []
    for at in seen_at:
        z = [p[2] for p in at if p[2] is not None]
        nodes.append([float(np.median([p[0] for p in at])), float(np.median([p[1] for p in at])), float(np.median(z)) if z else None])
    _heights(site_dir, frame, nodes, edges)
    g = {"nodes": nodes, "edges": edges, "roads": len(roads), "no_source": sum(1 for r in roads if r.id not in src), "links": len(links)}

    def node_at(lon: float, lat: float) -> int | None:
        x, y = (float(v) for v in frame.from_wgs(lon, lat))
        k = _key(x, y)
        near = sorted(((dx, dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1)), key=lambda d: abs(d[0]) + abs(d[1]))
        return next((node_no[m] for m in ((lambda q: by_place.get(q, q))((k[0] + dx, k[1] + dy)) for dx, dy in near) if m in node_no), None)

    g["turns_known"] = turns is not None
    g["barred"], g["turns"] = turn_signs.barred(turns or [], edges, node_at)
    g.update(_parts(len(nodes), edges))
    return g


def _heights(site_dir: Path, frame, nodes: list, edges: list[dict]) -> None:
    """Heights for what no drawn road gives one: a node takes the bare earth, or the nearest height known; the points of
    a link lie on the straight line between its ends."""
    dark = [i for i, p in enumerate(nodes) if p[2] is None]
    if dark:
        from scipy.spatial import cKDTree

        from .bridgedoc import _Ground

        en = np.array([nodes[i][:2] for i in dark], float)
        z = _Ground(site_dir, frame).at("earth", en)
        lit = np.array([p for p in nodes if p[2] is not None], float).reshape(-1, 3)
        if len(lit) and not np.isfinite(z).all():
            z = np.where(np.isfinite(z), z, lit[cKDTree(lit[:, :2]).query(en)[1], 2])
        for i, v in zip(dark, np.nan_to_num(z).tolist()):
            nodes[i][2] = v
    for e in edges:
        if any(p[2] is None for p in e["pts"]):
            line = np.array([nodes[e["from"]][:2], *(p[:2] for p in e["pts"]), nodes[e["to"]][:2]], float)
            cum = np.r_[0.0, np.cumsum(np.hypot(*np.diff(line, axis=0).T))]
            for p, v in zip(e["pts"], np.interp(cum[1:-1], [0.0, max(cum[-1], 0.1)], [nodes[e["from"]][2], nodes[e["to"]][2]]).tolist()):
                p[2] = v if p[2] is None else p[2]


def _coarse(c: np.ndarray, cum: np.ndarray, a: float, b: float) -> list:
    """The points between, as few as keep the line within COARSE_M."""
    from shapely.geometry import LineString

    mid = c[(cum > a + 0.05) & (cum < b - 0.05)]
    if not len(mid):
        return []
    ends = [[np.interp(v, cum, c[:, k]) for k in range(3)] for v in (a, b)]
    return [list(p) for p in LineString(np.vstack([ends[:1], mid, ends[1:]])).simplify(COARSE_M, preserve_topology=False).coords[1:-1]]


def _parts(n: int, edges: list[dict]) -> dict:
    """Which piece each node is in, and how it stands to the main part under the one-way rules."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import breadth_first_order, connected_components

    if not n:
        return {"piece": [], "main": []}
    pairs = [(e["from"], e["to"]) for e in edges if e["oneway"] != 2] + [(e["to"], e["from"]) for e in edges if e["oneway"] != 1]
    i, j = np.array(pairs or [(0, 0)]).T
    m = coo_matrix((np.ones(len(i)), (i, j)), shape=(n, n)).tocsr()
    _, weak = connected_components(m, directed=False)
    order = np.argsort(-np.bincount(weak), kind="stable")
    rank = np.empty_like(order)
    rank[order] = np.arange(len(order))
    _, strong = connected_components(m, directed=True, connection="strong")
    root = int(np.nonzero(strong == np.argmax(np.bincount(strong)))[0][0])
    main = np.zeros(n, int)
    main[breadth_first_order(m, root, return_predecessors=False)] |= 1
    main[breadth_first_order(m.T.tocsr(), root, return_predecessors=False)] |= 2
    return {"piece": rank[weak].tolist(), "main": main.tolist()}


def pack(g: dict) -> bytes:
    """The file, as docs/dev/roadgraph.md has it."""
    text: dict = {"": 0}

    def word(v) -> int:
        return text.setdefault(str(v or ""), len(text))

    N, E = g["nodes"], g["edges"]
    dm = lambda v: int(round(v * 10))  # noqa: E731
    classes: dict = {}
    for e in E:
        classes.setdefault(e["class"], len(classes))
    pts = [p for e in E for p in e["pts"]]
    tables = [(f"node_{k}", "i4", [dm(p[i]) for p in N]) for i, k in enumerate("xyz")]
    tables += [("node_piece", "u4", g["piece"]), ("node_main", "u1", g["main"])]
    tables += [("edge_from", "u4", [e["from"] for e in E]), ("edge_to", "u4", [e["to"] for e in E]), ("edge_len", "f4", [e["len"] for e in E]),
               ("edge_oneway", "u1", [e["oneway"] for e in E]), ("edge_class", "u1", [classes[e["class"]] for e in E]), ("edge_lanes", "u1", [e["lanes"] for e in E]),
               ("edge_kmh", "u1", [e["kmh"] for e in E]), ("edge_flags", "u1", [e["flags"] for e in E]), ("edge_layer", "i1", [e["layer"] for e in E]),
               ("edge_name", "u4", [word(e["name"]) for e in E]), ("edge_ref", "u4", [word(e["ref"]) for e in E]), ("edge_road", "u4", [word(e["road"]) for e in E]),
               ("edge_s0", "f4", [e["s0"] for e in E]), ("edge_s1", "f4", [e["s1"] for e in E]),
               ("edge_pts", "u4", np.concatenate([[0], np.cumsum([len(e["pts"]) for e in E], dtype=int)]))]
    tables += [(f"point_{k}", "i4", [dm(p[i]) for p in pts]) for i, k in enumerate("xyz")]
    barred = g.get("barred") or {}
    pairs, runs = [q for q in barred if len(q) == 2], [q for q in barred if len(q) > 2]
    tables += [("turn_known", "u1", [1 if g.get("turns_known") else 0]), ("turn_from", "u4", [q[0] for q in pairs]), ("turn_to", "u4", [q[1] for q in pairs]), ("turn_node", "u4", [barred[q] for q in pairs]),
               ("turn_run_at", "u4", np.concatenate([[0], np.cumsum([len(q) for q in runs], dtype=int)])), ("turn_run", "u4", [e for q in runs for e in q])]
    tables += [("class_name", "u4", [word(c) for c in classes])]
    said = [t.encode() for t in text]
    tables += [("text_at", "u4", np.concatenate([[0], np.cumsum([len(t) for t in said], dtype=int)])), ("text", "u1", np.frombuffer(b"".join(said), np.uint8))]
    at, head, body = 16 + 28 * len(tables), b"", b""
    parts = []
    for name, kind, values in tables:
        a = np.asarray(values, dtype="<" + kind)
        raw = a.tobytes()
        head += struct.pack("<16sIII", name.encode(), TYPES[kind], at, len(a))
        raw += b"\0" * (-len(raw) % 4)
        parts.append(raw)
        at += len(raw)
    body = b"".join(parts)
    return MAGIC + struct.pack("<III", VERSION, len(tables), at) + head + body


def read(data: bytes) -> dict:
    """{table: array}, for the checks and the tests; `text` stays bytes."""
    if data[:4] != MAGIC:
        raise ValueError("not a road graph")
    version, n, size = struct.unpack_from("<III", data, 4)
    if version != VERSION or size != len(data):
        raise ValueError(f"road graph version {version}, {len(data)} of {size} bytes")
    kinds = {v: k for k, v in TYPES.items()}
    out = {}
    for i in range(n):
        name, kind, at, count = struct.unpack_from("<16sIII", data, 16 + 28 * i)
        out[name.rstrip(b"\0").decode()] = np.frombuffer(data, "<" + kinds[kind], count, at)
    return out


def way(t: dict, a: int, b: int, signs: bool = True) -> tuple[float, list[int]] | None:
    """(seconds, edges) of the quickest way from node a to node b in a file that was read, or None. `signs`: no turn that is barred."""
    import heapq

    if "_out" not in t:
        out: dict = defaultdict(list)
        cost = t["edge_len"] / np.maximum(t["edge_kmh"], 5) * 3.6
        for e, (i, j, o, c) in enumerate(zip(t["edge_from"].tolist(), t["edge_to"].tolist(), t["edge_oneway"].tolist(), cost.tolist())):
            if o != 2:
                out[i].append((j, c, e))
            if o != 1:
                out[j].append((i, c, e))
        t["_out"] = out
        run, at = t.get("turn_run", np.zeros(0, int)).tolist(), t.get("turn_run_at", np.zeros(1, int)).tolist()
        t["_barred"] = {*zip(t["turn_from"].tolist(), t["turn_to"].tolist()), *(tuple(run[i:j]) for i, j in zip(at, at[1:]))}
        # how far into a barred run a driver can be
        t["_into"] = {q[:k] for q in t["_barred"] for k in range(1, len(q))}
    barred, into = (t["_barred"], t["_into"]) if signs else (set(), set())
    # a state: the node, the edge it was come to by, and as much of the way there as a barred run begins with
    start = (a, -1, ())
    best, prev, heap, done = {start: 0.0}, {}, [(0.0, start)], set()
    while heap:
        d, st = heapq.heappop(heap)
        if st in done:
            continue
        done.add(st)
        n, by, had = st
        if n == b:
            path = []
            while st in prev:
                path.append(st[1])
                st = prev[st]
            return d, path[::-1]
        on = t["_out"].get(n, [])
        for m, c, e in on:
            if e == by and len(on) > 1:
                continue  # no turning back but at a dead end
            run = (*had, e)
            if any(run[k:] in barred for k in range(len(run) - 1)):
                continue
            to = (m, e, next((run[k:] for k in range(len(run)) if run[k:] in into), ()))
            if d + c < best.get(to, math.inf):
                best[to] = d + c
                prev[to] = st
                heapq.heappush(heap, (d + c, to))
    return None


def look_over(g: dict, site_dir: Path, web: Path) -> dict:
    """What does not hang together: the small pieces, one-way roads that lead nowhere, bridges not joined on both banks."""
    from shapely.geometry import Point, Polygon, box
    from shapely.prepared import prep

    site_dir, web = Path(site_dir), Path(web)
    N, E, frame = g["nodes"], g["edges"], site_frame(site_dir)
    man = json.loads((web / "manifest.json").read_text())
    area = box(*man["bbox"]) if man.get("bbox") else None
    site_p = site_dir / "site.json"
    ring = (json.loads(site_p.read_text()).get("boundary") if site_p.exists() else None) or []
    if len(ring) > 2:
        e, n = frame.to_enu(*frame.from_wgs(np.array([p[0] for p in ring], float), np.array([p[1] for p in ring], float)))
        poly = Polygon(np.column_stack([e, n])).buffer(0)
        if not poly.is_empty:
            area = poly if area is None else poly.intersection(area)
    inner = prep(area.buffer(-EDGE_M)) if area is not None else None
    inside = [inner is None or inner.contains(Point(p[0], p[1])) for p in N]
    pieces: dict = defaultdict(lambda: {"edges": 0, "km": 0.0, "roads": Counter(), "at_edge": False, "at": None})
    for e in E:
        k = g["piece"][e["from"]]
        if k:
            p = pieces[k]
            p["edges"] += 1
            p["km"] += e["len"] / 1000
            p["roads"][f"{e['class']} {e['name'] or e['ref'] or e['road']}"] += e["len"]
            p["at_edge"] |= not (inside[e["from"]] and inside[e["to"]])
            p["at"] = p["at"] or [round(v) for v in N[e["from"]][:2]]
    one = [e for e in E if g["piece"][e["from"]] == 0 and inside[e["from"]] and inside[e["to"]] and not (g["main"][e["from"]] == 3 and g["main"][e["to"]] == 3)]
    of_road = defaultdict(list)
    for e in E:
        of_road[e["road"]].append(e)
    loose, spans = [], 0
    doc = web / "bridges.json"
    spine = (man.get("spine") or {}).get("id")
    for b in (json.loads(doc.read_text())["bridges"] if doc.exists() else []):
        if b.get("on") != "road":
            continue
        s0, s1 = b["s"]
        over = [e for e in of_road.get(spine if b["road"] == "spine" else b["road"], []) if e["s1"] > s0 and e["s0"] < s1]
        spans += 1
        a, z = (min(over, key=lambda e: e["s0"]), max(over, key=lambda e: e["s1"])) if over else (None, None)
        if not over or any(g["piece"][n] or not g["main"][n] for n in (a["from"], z["to"])):
            loose.append({"id": b["id"], "class": b.get("class"), "at": b.get("at"), "at_edge": bool(over) and not (inside[a["from"]] and inside[z["to"]])})
    return {"pieces": sorted(pieces.values(), key=lambda p: -p["km"]), "one_way_only": one, "bridges": spans, "loose": loose}


def bake(site_dir: Path, web: Path | None = None, out: Path | None = None, cache: Path | None = None) -> dict:
    """Write `roadgraph.bin` for one map, into its web/ or into `out`, and say what does not hang together. `cache`: where the
    answers of the source are kept; with it the turn restrictions are asked for if the map has none yet."""
    site_dir = Path(site_dir)
    web = Path(web or site_dir / "web")
    g = build(site_dir, web, turn_signs.of(site_dir, site_frame(site_dir), cache, keep=out is None))
    data = pack(g)
    to = Path(out or web) / FILE
    to.parent.mkdir(parents=True, exist_ok=True)
    tmp = to.with_suffix(".tmp")
    tmp.write_bytes(data)
    tmp.replace(to)
    q = look_over(g, site_dir, web)
    inner = [p for p in q["pieces"] if not p["at_edge"]]
    print(f"  routes  {len(g['nodes'])} nodes, {len(g['edges'])} edges of {g['roads']} roads ({sum(e['len'] for e in g['edges']) / 1000:.0f} km), {len(data) / 1e6:.2f} MB; "
          f"{g['links']} short links nobody draws" + (f"; {g['no_source']} roads without their source" if g["no_source"] else ""), flush=True)
    print(f"  routes  {1 + len(q['pieces'])} pieces: {len(q['pieces']) - len(inner)} small ones at the edge of the map, {len(inner)} inside it ({sum(p['km'] for p in inner):.1f} km); "
          f"{len(q['one_way_only'])} edges inside it only one way in or out ({sum(e['len'] for e in q['one_way_only']) / 1000:.1f} km); "
          f"{len(q['loose'])} of {q['bridges']} road bridges not joined on both banks ({sum(b['at_edge'] for b in q['loose'])} at the edge)", flush=True)
    print("  turns   " + (f"{len(g['barred'])} barred, {sum(len(q) > 2 for q in g['barred'])} of them over a way between; of the signs " + ", ".join(f"{n} {k}" for k, n in g["turns"].most_common()) if g["turns_known"] else "not known"), flush=True)
    for p in inner[:8]:
        print(f"  routes    piece at {p['at']}: {p['km']:.2f} km, " + ", ".join(k for k, _ in p["roads"].most_common(3)), flush=True)
    for b in [b for b in q["loose"] if not b["at_edge"]][:8]:
        print(f"  routes    bridge {b['id']} ({b['class']}) at {b['at']}", flush=True)
    return {"graph": g, "bytes": len(data), **q}
