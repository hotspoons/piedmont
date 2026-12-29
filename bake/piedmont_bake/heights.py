"""
How high the roads of a finished map are, against the lidar, and against the map before it.

    python -m piedmont_bake heights <slug|all> [--old DIR] [--new DIR] [--show 20]

A road is measured by what it is there: a DECK (the way is a bridge) by the measured surface, the GROUND by the bare
earth, a TUNNEL by nothing (the lidar sees what is over it, so it is only listed). Where the new map's road is more than
`MOVED_M` from the old one's, the lidar says which of the two is right. More than `HANDFUL` places where the new one is
farther off is a fault: on 2026-12-29 the Beltway's map had 58, flyovers pulled down to the ground under them, and
nothing else had noticed. It reads only.
"""
from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

import numpy as np

STEP_M = 4.0
#: less than this between the old road and the new is no move
MOVED_M = 0.5
#: the two have to differ by this in how far they are off, or neither is the better
CLEAR_M = 0.3
#: this near the lidar is right, whatever the other is
RIGHT_M = 0.6
#: a place that got worse counts from this much, or from half of it over this long a stretch
BAD_M, BAD_LONG_M = 1.0, 12.0
#: so many places may be worse
HANDFUL = 5
#: points of one road this near each other are one place
PLACE_M = 30.0
#: how far from each other the lines of the old road and the new may be and be the same road
SAME_LINE_M = 1.6
#: a deck that lies on the earth while the surface is this much over it has not been put up
SUNK_M = 3.0
KINDS = ("deck", "tunnel", "ground")


def _points(web: Path):
    """(x, y, z) every `STEP_M` of every road, which road, metres along it, and the roads"""
    from .bridgedoc import _roads

    web = Path(web)
    roads = [r for r in _roads(json.loads((web / "manifest.json").read_text()), web) if np.isfinite(r.c[:, 2]).any()]
    at = [np.arange(0.0, r.cum[-1] + 1e-6, STEP_M) for r in roads]
    p = [np.column_stack([np.interp(s, r.cum[ok := np.isfinite(r.c[:, 2])], r.c[ok, k]) for k in range(3)]) for r, s in zip(roads, at)]
    own = np.repeat(np.arange(len(roads)), [len(s) for s in at])
    return np.vstack(p) if p else np.zeros((0, 3)), own, np.concatenate(at) if at else np.zeros(0), roads


def _kinds(roads, own, at, site_dir: Path, frame) -> np.ndarray:
    """0 deck, 1 tunnel, 2 ground of each point"""
    from .levels import _spans_of

    osm = Path(site_dir) / "osm.geojson"
    out = np.full(len(own), 2)
    first = np.searchsorted(own, np.arange(len(roads) + 1))
    for i, spans in enumerate(_spans_of(roads, json.loads(osm.read_text())["features"] if osm.exists() else [], frame)):
        s, o = at[first[i] : first[i + 1]], out[first[i] : first[i + 1]]
        for k, of in ((0, "bridge"), (1, "tunnel")):
            for a, b, t in spans:
                if t.get(of):
                    o[(s >= a) & (s <= b)] = k
    return out


def old_heights(p, before) -> np.ndarray:
    """the old map's road at each point: of those whose line runs there, the one nearest in height; NaN for a new road"""
    from scipy.spatial import cKDTree

    out = np.full(len(p), np.nan)
    if not len(before) or not len(p):
        return out
    d, j = cKDTree(before[:, :2]).query(p[:, :2], k=min(8, len(before)), distance_upper_bound=SAME_LINE_M + STEP_M / 2)
    d, j = d.reshape(len(p), -1), j.reshape(len(p), -1)
    z = np.where(np.isfinite(d), before[np.minimum(j, len(before) - 1), 2], np.inf)
    near = np.argmin(np.abs(z - p[:, 2:3]), axis=1)
    got = z[np.arange(len(p)), near]
    return np.where(np.isfinite(got), got, np.nan)


def verdicts(new, old, seen) -> np.ndarray:
    """0 not moved, 1 better, 2 worse, 3 moved and neither is better, 4 moved and nothing was measured there"""
    a, b = np.abs(new - seen), np.abs(old - seen)
    out = np.where(a < b - CLEAR_M, 1, np.where((a > b + CLEAR_M) & (a > RIGHT_M), 2, 3))
    out = np.where(np.isfinite(seen), out, 4)
    return np.where(np.abs(new - old) > MOVED_M, out, 0)


def places(mask, own, at) -> list[np.ndarray]:
    """the marked points, road by road, those near each other together"""
    k = np.flatnonzero(mask)
    return [g for g in np.split(k, np.flatnonzero((np.diff(own[k]) != 0) | (np.diff(at[k]) > PLACE_M)) + 1) if len(g)] if len(k) else []


def audit(site_dir: Path, web: Path | None = None, old: Path | None = None) -> dict:
    """`{"measured", "kinds": {kind: {...}}, "worse": [...], "slight": [...], "neither": [...], "unseen": [...], "better": n, "sunk": [...], "sunk_before": n}`"""
    from .bridgedoc import _Ground, _normals
    from .network import site_frame

    site_dir = Path(site_dir)
    frame = site_frame(site_dir)
    ground = _Ground(site_dir, frame)
    p, own, at, roads = _points(Path(web or site_dir / "web"))
    kind = _kinds(roads, own, at, site_dir, frame)
    earth = ground.at("earth", p[:, :2])
    top = np.full(len(p), np.nan)
    first = np.searchsorted(own, np.arange(len(roads) + 1))
    for i in np.unique(own[kind == 0]):
        q = slice(first[i], first[i + 1])
        on = kind[q] == 0
        top[np.flatnonzero(on) + first[i]] = ground.top(p[q][on, :2], _normals(p[q][:, :2])[on], 2.5)
    seen = np.where(kind == 0, top, np.where(kind == 2, earth, np.nan))
    was = old_heights(p, _points(Path(old))[0]) if old else np.full(len(p), np.nan)
    said = verdicts(p[:, 2], was, seen)

    def row(g, by) -> dict:
        k = g[int(np.argmax(np.abs(np.nan_to_num(by[g]))))]
        r = roads[own[k]]
        num = lambda v: None if not np.isfinite(v) else round(float(v), 1)  # noqa: E731
        return {"id": r.id, "name": r.name, "highway": r.highway, "kind": KINDS[kind[k]], "m": round(float(at[g[-1]] - at[g[0]] + STEP_M)), "at": [round(float(v), 1) for v in p[k, :2]],
                "old": num(was[k]), "new": num(p[k, 2]), "lidar": num(seen[k]), "earth": num(earth[k])}

    listed = {n: sorted((row(g, p[:, 2] - was) for g in places(said == v, own, at)), key=lambda q: -abs(q["new"] - q["old"])) for n, v in (("worse", 2), ("neither", 3), ("unseen", 4))}
    more = lambda q: abs(q["new"] - q["lidar"]) - abs(q["old"] - q["lidar"])  # noqa: E731
    listed["slight"] = [q for q in listed["worse"] if not (more(q) >= BAD_M or (more(q) >= BAD_M / 2 and q["m"] >= BAD_LONG_M))]
    listed["worse"] = [q for q in listed["worse"] if q not in listed["slight"]]
    flat = lambda z: (kind == 0) & (top - earth > SUNK_M) & (np.abs(z - earth) < 1.0)  # noqa: E731
    long = lambda gs: [g for g in gs if at[g[-1]] - at[g[0]] >= 12]  # noqa: E731
    kinds = {}
    for k, name in enumerate(KINDS):
        on, both = (kind == k) & np.isfinite(seen), (kind == k) & np.isfinite(seen) & np.isfinite(was)
        kinds[name] = {"m": int((kind == k).sum() * STEP_M), "seen_m": int(on.sum() * STEP_M), "moved_m": int(((kind == k) & (said > 0)).sum() * STEP_M),
                       "off": round(float(np.mean(np.abs(p[on, 2] - seen[on]) > 1.0) * 100), 2) if on.any() else None,
                       "off_before": round(float(np.mean(np.abs(was[both] - seen[both]) > 1.0) * 100), 2) if both.any() else None,
                       "worse": sum(q["kind"] == name for q in listed["worse"])}
    return {"measured": bool(np.isfinite(top).any()) or not (kind == 0).any(), "kinds": kinds, **listed, "better": len(places(said == 1, own, at)),
            "sunk": sorted((row(g, top - earth) for g in long(places(flat(p[:, 2]), own, at))), key=lambda q: -q["m"]), "sunk_before": len(long(places(flat(was), own, at))) if old else None}


def fault(found: dict) -> str | None:
    """why this map may not go live, or None"""
    n = len(found["worse"])
    return f"{n} places are farther from the lidar than they were ({HANDFUL} may be)" if n > HANDFUL else None


def table(name: str, found: dict, show: int = 12) -> str:
    n = {k: len(found[k]) for k in ("worse", "neither", "unseen", "sunk")}
    rows = [f"  heights {name}: against the map before, {found['better']} places better, {n['worse']} worse and {len(found['slight'])} slightly, {n['neither']} moved and neither, {n['unseen']} moved and not measured; {n['sunk']} decks lie on the ground" + (f" (were {found['sunk_before']})" if found["sunk_before"] is not None else "")]
    if not found["measured"]:
        rows.append("          this map's lidar surface is gone: its decks were NOT looked at")
    for k, q in found["kinds"].items():
        if q["m"]:
            rows.append(f"          {k:7}{q['m'] / 1000:8.1f} km, {q['seen_m'] / 1000:.1f} measured, {q['moved_m'] / 1000:.1f} moved; more than 1 m off: {'-' if q['off_before'] is None else q['off_before']} -> {'-' if q['off'] is None else q['off']} %; {q['worse']} places worse")
    for what in ("worse", "neither", "unseen", "sunk"):
        rows += [f"          {what:8}{q['id']} {q['name'] or q['highway'] or ''}, {q['kind']}, {q['m']} m at {q['at'][0]:.0f}, {q['at'][1]:.0f}: old {q['old']} new {q['new']} lidar {q['lidar']} earth {q['earth']}" for q in found[what][:show]]
        if n[what] > show:
            rows.append(f"          {what:8}... and {n[what] - show} more")
    return "\n".join(rows)


def check(site_dir: Path, web: Path | None = None, old: Path | None = None) -> dict:
    """The audit, printed, as an export ends. The map is there to be looked at all the same: `rebake` and `heights` hold it back."""
    site_dir = Path(site_dir)
    found = audit(site_dir, web, old)
    print(table(site_dir.name, found), flush=True)
    if why := fault(found):
        print(f"  heights FAULT, not to go live as it is: {why}", flush=True)
    return found
