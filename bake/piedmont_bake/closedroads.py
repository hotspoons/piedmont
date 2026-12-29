"""
Roads that are closed for works, drawn as the open roads they are when nobody digs there.

OpenStreetMap maps such a road as `highway=construction` with `construction=<its class>`, and the bake draws no
road under construction: the ramp from the Roosevelt Bridge to US 50 west was gone while it was rebuilt. The same
tag stands on roads that were never built yet, so the map's word is not enough. A way is opened when

  * its class is tertiary or larger, or a link of those,
  * the chain of such ways it is in joins drawn roads at both ends, and
  * the survey and the photograph both show a road along it (`Ground`).

What cannot be told is left out. The site's `closed_roads` says which it is to be: "open" (the default) or
"as_mapped", which draws none of them.

It works on what a finished bake keeps (osm.geojson, spine_utm.json, branches.json), at the start of every export,
and can be run again: what it put in before is taken out first. Every road it
puts in carries `closed: true`, for the cones and signs that could stand there; the way in osm.geojson `closed_for_works`.
"""
from __future__ import annotations

import json
import os
from collections import defaultdict
from pathlib import Path

import numpy as np

from . import write_atomic

CLASSES = {c + e for c in ("motorway", "trunk", "primary", "secondary", "tertiary") for e in ("", "_link")}
CHOICES = ("open", "as_mapped")
#: m along the way between two readings, and how far each side of the line they go
STEP_M, HALF_M = 3.0, 2.0
#: Measured on dc-beltway (2026-12-29), the middle reading of 260 open roads and of 67 lines 22 m beside one.
#: How far the bare earth is from a plane, 6 x 4 m: roads 0.017 m, 95 % under 0.029; beside them 0.036.
ROUGH_M = 0.032
#: How green the photograph is, (2G - R - B) / (R + G + B): roads 0.017, 95 % under 0.058; beside them 0.152.
GREEN = 0.07
#: (B - R) / (R + G + B): bare soil is redder than any paving
RED = -0.05
#: m of canopy over the line from which the photograph shows the tree and not the road
CROWN_M = 2.0
#: a road climbs less than this
GRADE = 0.14
#: a deck in the survey: this far over the earth, and this even across
DECK_UP_M, DECK_ROUGH_M = 1.5, 0.15
#: how far past the end of a bridge the bare earth can still be the slope of its abutment, and how steep that is
ABUTMENT_M, ABUTMENT_GRADE = 30.0, 0.1
#: how much of a way has to have been surveyed
SEEN = 0.6


def _k(p) -> tuple[float, float]:
    return round(float(p[0]), 7), round(float(p[1]), 7)


def choice(site_dir: Path) -> str:
    """The map's setting: from the list of maps, else from its own site.json, else open."""
    site_dir = Path(site_dir)
    for p in (Path(os.environ.get("PIEDMONT_SITES") or site_dir.parent.parent / "sites.json"), site_dir / "site.json"):
        if p.exists():
            d = json.loads(p.read_text())
            for r in d if isinstance(d, list) else [{**d, "slug": site_dir.name}]:
                if r.get("slug") == site_dir.name and r.get("closed_roads") in CHOICES:
                    return r["closed_roads"]
    return "open"


def joined(ways: dict[int, list], drawn: set) -> dict[int, str]:
    """{way: why it is left out}: those whose chain does not reach a drawn road at both ends."""
    left, why = dict(ways), {}
    while True:
        at: dict = defaultdict(set)
        for i, c in left.items():
            for p in c:
                at[_k(p)].add(i)
        loose = [i for i, c in left.items() if any(_k(p) not in drawn and at[_k(p)] == {i} for p in (c[0], c[-1]))]
        if not loose:
            break
        for i in loose:
            why[i] = "ends in nothing"
            del left[i]
    # a ring of them that hangs on one point goes nowhere either
    seen: set = set()
    for i in list(left):
        if i in seen:
            continue
        group, todo, on = {i}, [i], set()
        while todo:
            for p in left[todo.pop()]:
                on |= {_k(p)} & drawn
                more = at[_k(p)] - group
                group |= more
                todo += more
        seen |= group
        if len(on) < 2:
            why |= {k: "joins a drawn road at one place only" for k in group}
    return why


class Ground:
    """Does the survey, and the photograph, show a road here?"""

    def __init__(self, site_dir: Path):
        import rasterio

        self.src = {}
        for name, files in (("earth", ("dem_1m.tif",)), ("photo", ("naip_1m.tif", "naip.tif")), ("top", ("lidar/dsm.vrt", "lidar/dsm.tif")), ("crown", ("lidar/chm.vrt", "lidar/chm.tif"))):
            for f in files:
                if (Path(site_dir) / f).exists():
                    try:
                        self.src[name] = rasterio.open(Path(site_dir) / f)
                        break
                    except Exception:
                        pass

    def _at(self, name: str, q: np.ndarray, bands: int = 1) -> np.ndarray:
        shape = q.shape[:-1] + ((bands,) if bands > 1 else ())
        if name not in self.src:
            return np.full(shape, np.nan)
        z = np.array([v[:bands] for v in self.src[name].sample(q.reshape(-1, 2))], float)
        z[z < -9000] = np.nan
        return z.reshape(shape)

    def refuses(self, line, bridge: bool) -> str | None:
        """None where a road is, else the reason it is not one."""
        if not {"earth", "photo"} <= set(self.src):
            return "no survey or photograph kept"
        s = np.arange(min(1.0, line.length / 4), line.length, min(STEP_M, line.length / 5))
        P = np.array([line.interpolate(v).coords[0][:2] for v in s])
        d = np.gradient(P, axis=0)
        d /= np.maximum(np.hypot(*d.T), 1e-9)[:, None]
        n = np.column_stack([-d[:, 1], d[:, 0]])
        across, along = np.arange(-HALF_M, HALF_M + 0.1), np.arange(-3.0, 3.1)
        row = P[:, None, :] + n[:, None, :] * across[None, :, None]
        rgb = np.median(self._at("photo", row, 3), axis=1)
        rgb[rgb.sum(axis=1) <= 0] = np.nan
        total = rgb.sum(axis=1)
        green, red = (2 * rgb[:, 1] - rgb[:, 0] - rgb[:, 2]) / total, (rgb[:, 2] - rgb[:, 0]) / total
        mid = self._at("earth", P)
        if bridge:
            top = self._at("top", row)
            ok = np.isfinite(top).all(axis=1)
            if ok.mean() < SEEN:
                return "the deck was not surveyed"
            up = np.median(top[ok], axis=1) - np.where(np.isfinite(mid[ok]), mid[ok], -np.inf)
            if np.median(up) < DECK_UP_M:
                return f"no deck in the survey ({np.median(up):.1f} m over the earth)"
            tilt = np.column_stack([np.ones(len(across)), across])
            off = np.sqrt(np.mean((top[ok] @ (np.eye(len(across)) - tilt @ np.linalg.pinv(tilt)).T) ** 2, axis=1))
            if np.median(off) > DECK_ROUGH_M:
                return f"what stands there is no deck ({np.median(off):.2f} m uneven)"
        else:
            patch = P[:, None, None, :] + d[:, None, None, :] * along[None, :, None, None] + n[:, None, None, :] * across[None, None, :, None]
            z = self._at("earth", patch).reshape(len(P), -1)
            ok = np.isfinite(z).all(axis=1)
            if ok.mean() < SEEN:
                return "the ground was not surveyed"
            X = np.array([[1.0, a, b] for a in along for b in across])
            off = np.sqrt(np.mean((z[ok] @ (np.eye(len(X)) - X @ np.linalg.pinv(X)).T) ** 2, axis=1))
            if np.median(off) > ROUGH_M:
                return f"the ground is not graded ({np.median(off) * 100:.1f} cm uneven)"
            if len(P) > 2 and np.nanmedian(np.abs(np.gradient(mid, s))) > GRADE:
                return "too steep"
        crown = self._at("crown", P)
        bare = np.isfinite(green) & (bridge | ~(np.nan_to_num(crown) > CROWN_M))
        if bare.mean() < 0.3:
            return "trees hide it in the photograph"
        if np.median(green[bare]) > GREEN:
            return f"green in the photograph ({np.median(green[bare]):.2f})"
        if np.median(red[bare]) < RED:
            return f"bare soil in the photograph ({np.median(red[bare]):.2f})"
        return None


def open_ends(s: list, z: list, bridges: list[tuple[float, float]]) -> list:
    """The profile without the readings where the bare earth slopes down under the end of a bridge: the survey smears the
    abutment over 10 to 20 m, and a road read there would dip before every deck. None there; the export draws it through."""
    s, z = np.asarray(s, float), np.asarray(z, float)
    steep = np.abs(np.gradient(z, s)) > ABUTMENT_GRADE if len(s) > 2 else np.zeros(len(s), bool)
    gone = np.zeros(len(s), bool)
    for a, b in bridges:
        for past in (s - b, a - s):
            hit = past[steep & (past >= 0) & (past <= ABUTMENT_M)]
            if len(hit):
                gone |= (past >= 0) & (past <= hit.max() + 4.0)
    return [None if g else round(float(v), 2) for g, v in zip(gone, z)]


def _take_out(spine: dict, branches: list[dict]) -> bool:
    """Everything an earlier run put in, out again."""
    n = len(spine.get("siblings") or []) + len(branches)
    spine["siblings"] = [s for s in spine.get("siblings") or [] if not s.get("closed")]
    branches[:] = [b for b in branches if not b.get("closed")]
    for r in (spine.get("primary") or {}, *spine["siblings"], *branches):
        if any(j.get("closed") for j in r.get("junctions") or []):
            r["junctions"] = [j for j in r["junctions"] if not j.get("closed")]
        if "dead_ends_mapped" in r:
            r["dead_ends"] = r.pop("dead_ends_mapped")
    return n != len(spine["siblings"]) + len(branches)


def apply(site_dir: Path, setting: str | None = None, ground=None) -> dict | None:
    """Open the closed roads of a network site, or take them out again. {opened, refused}, or None where there is nothing to do."""
    from shapely.geometry import LineString, Point, mapping

    from . import network, osm, travel

    site_dir = Path(site_dir)
    paths = [site_dir / n for n in ("osm.geojson", "spine_utm.json", "branches.json")]
    if not all(p.exists() for p in paths):
        return None
    raw = paths[0].read_text()
    # the file is up to half a gigabyte, and most maps have none
    if '"construction"' not in raw:
        return None
    fc = json.loads(raw)
    del raw
    ways: dict[int, dict] = {}
    for f in fc["features"]:
        p, g = f["properties"], f["geometry"]
        if g["type"] == "LineString" and p.get("osm_id") and len(g["coordinates"]) > 1 and p.get("construction") in CLASSES and (p.get("highway") == "construction" or p.get("closed_for_works")):
            ways[p["osm_id"]] = f
    if not ways:
        return None
    spine, doc = json.loads(paths[1].read_text()), json.loads(paths[2].read_text())
    if not spine.get("network"):
        return None
    branches = doc["branches"]
    had = _take_out(spine, branches)
    was_open = {i for i, f in ways.items() if f["properties"].get("closed_for_works")}
    for f in ways.values():
        f["properties"]["highway"] = "construction"
        f["properties"].pop("closed_for_works", None)

    frame = network.site_frame(site_dir)
    setting = setting or choice(site_dir)
    refused: dict[int, str] = {}
    left: dict[int, dict] = {}
    # which point of the map is on which drawn road, and the number of its node where a junction has said it
    owners: dict = defaultdict(set)
    node: dict = {}
    if setting == "open":
        line_of = {f["properties"]["osm_id"]: f["geometry"]["coordinates"] for f in fc["features"] if f["geometry"]["type"] == "LineString" and f["properties"].get("highway") and f["properties"].get("osm_id")}
        prim_id = (spine.get("primary") or {}).get("id")
        for rid, ids in [(prim_id, [s.get("osm_id") for s in spine.get("segments") or []])] + [(s.get("id"), s.get("osm_ids") or []) for s in spine["siblings"]]:
            for i in ids:
                for p in line_of.get(i) or []:
                    owners[_k(p)].add(rid)
        for r in (spine.get("primary") or {}, *spine["siblings"]):
            for j in r.get("junctions") or []:
                if j.get("lon") is not None and j.get("node") is not None:
                    node[_k((j["lon"], j["lat"]))] = j["node"]
        lines = {i: f["geometry"]["coordinates"] for i, f in ways.items()}
        refused = joined(lines, set(owners))
        ground = ground or Ground(site_dir)
        for i in sorted(set(lines) - set(refused)):
            x, y = frame.from_wgs(*np.asarray(lines[i], float)[:, :2].T)
            t = ways[i]["properties"]
            no = ground.refuses(LineString(np.column_stack([x, y])), t.get("bridge") not in (None, "no"))
            if no:
                refused[i] = no
        # with those gone, others can end in nothing
        refused |= joined({i: c for i, c in lines.items() if i not in refused}, set(owners))
        left = {i: f for i, f in ways.items() if i not in refused}

    chains = []
    groups: dict = defaultdict(list)
    for i, f in sorted(left.items()):
        t = f["properties"]
        t["highway"], t["closed_for_works"] = t["construction"], True
        c = f["geometry"]["coordinates"]
        nodes = [node.setdefault(_k(p), -(i * 10000 + n)) for n, p in enumerate(c)]
        groups[(t["highway"], t.get("oneway"), t.get("name"))].append({"id": i, "nodes": nodes, "geometry": [{"lon": p[0], "lat": p[1]} for p in c], "tags": {k: v for k, v in t.items() if k not in ("osm_type", "osm_id")}})
    for ws in groups.values():
        for c in (travel.turned(p) if travel.most(p, travel.heading) < 0 else p for chain in osm._chains(ws) for p in travel.split(chain, False)):
            t = travel.tags(c)
            ln = network._chain_line(c, frame)
            chains.append({"id": f"r{min(w['id'] for w in c)}", "ways": c, "line": ln, "length_m": round(float(ln.length), 1), "name": t.get("name"), "ref": t.get("ref"),
                           "ident": t.get("name") or (str(t["ref"]).split(";")[0].strip() if t.get("ref") else None) or network.UNNAMED,
                           "highway": t["highway"], "lanes": network._chain_lanes(c, frame), "oneway": t.get("oneway"), "dead_ends": []})

    # where they meet the drawn roads and each other
    for c in chains:
        c["at"] = {_k((g["lon"], g["lat"])): n for w in c["ways"] for n, g in zip(w["nodes"], w["geometry"])}
        for k in c["at"]:
            owners[k].add(c["id"])
    records = {b["id"]: [b] for b in branches}
    for s in spine["siblings"]:
        records.setdefault(s["id"], []).append(s)
    if spine.get("primary"):
        records.setdefault(spine["primary"]["id"], []).append(spine["primary"])
    ident = {i: r[0].get("ident") for i, r in records.items()} | {c["id"]: c["ident"] for c in chains}
    lines_utm = {s["id"]: LineString(s["geometry"]["coordinates"]) for s in spine["siblings"] if s["geometry"]["type"] == "LineString"}
    if spine.get("primary"):
        lines_utm[spine["primary"]["id"]] = LineString(spine["coords"])

    def junction(k, line, rid) -> dict:
        x, y = frame.from_wgs(*k)
        e, n = frame.to_enu(x, y)
        return {"node": node[k], "x": round(float(e), 1), "y": round(float(n), 1), "lon": k[0], "lat": k[1], "s": round(float(line.project(Point(x, y))), 1), "with": sorted(str(ident[o]) for o in owners[k] - {rid})}

    for c in chains:
        c["junctions"] = sorted((junction(k, c["line"], c["id"]) for k in c["at"] if len(owners[k]) > 1), key=lambda j: j["s"])
        for k in c["at"]:
            for rid in owners[k]:
                for r in records.get(rid, []):
                    if rid in lines_utm and not any(j.get("node") == node[k] for j in r.get("junctions") or []):
                        r["junctions"] = sorted([*(r.get("junctions") or []), {**junction(k, lines_utm[rid], rid), "closed": True}], key=lambda j: j["s"])
                    # a street that ended where the works began goes on
                    ends = r.get("dead_ends") or []
                    stay = [d for d in ends if d.get("node") != node[k] and not (d.get("x") is not None and np.hypot(d["x"] - float(frame.to_enu(*frame.from_wgs(*k))[0]), d["y"] - float(frame.to_enu(*frame.from_wgs(*k))[1])) < 0.5)]
                    if len(stay) < len(ends):
                        r.setdefault("dead_ends_mapped", ends)
                        r["dead_ends"] = stay
    prim = {"line": LineString(spine["coords"])}
    for c in chains:
        prof = network.dem_profile(c["line"], site_dir / "dem_1m.tif")
        spans = [sorted(float(c["line"].project(Point(*frame.from_wgs(g["lon"], g["lat"])))) for g in (w["geometry"][0], w["geometry"][-1])) for w in c["ways"] if w["tags"].get("bridge") not in (None, "no")]
        prof["road_z"] = open_ends(prof["s"], prof["road_z"], spans)
        spine["siblings"].append({"osm_ids": [w["id"] for w in c["ways"]], "tags": c["ways"][0]["tags"], "geometry": mapping(c["line"]), "closed": True,
                                  **{k: c[k] for k in ("id", "name", "ref", "ident", "highway", "lanes", "oneway", "length_m", "junctions", "dead_ends")}})
        branches.append({**network.branch_record(c, prim, {**prof, "structures": []}), "closed": True})

    if had or chains:
        write_atomic(paths[1], json.dumps(spine))
        write_atomic(paths[2], json.dumps(doc))
    if was_open != set(left):
        write_atomic(paths[0], json.dumps(fc))
    out = {
        "setting": setting,
        "opened": [{"id": c["id"], "ways": [w["id"] for w in c["ways"]], "highway": c["highway"], "name": c["name"], "to": c["ways"][0]["tags"].get("destination:ref") or c["ways"][0]["tags"].get("destination"), "length_m": c["length_m"], "opens": c["ways"][0]["tags"].get("opening_date")} for c in chains],
        "refused": [{"way": i, "highway": ways[i]["properties"]["construction"], "name": ways[i]["properties"].get("name"), "why": w, "at": _k(ways[i]["geometry"]["coordinates"][0])} for i, w in sorted(refused.items())],
    }
    write_atomic(site_dir / "closed_roads.json", json.dumps(out, indent=1))
    print(f"  closed  {setting}: {len(chains)} roads of {len(left)} ways drawn open, {sum(c['length_m'] for c in chains) / 1000:.2f} km; {len(refused)} ways left out", flush=True)
    return out
