"""The cities and towns a map lies in: `web/places.json`.

The map view names the city and the state of where the player is and of a mark they drop. Those
names are OpenStreetMap place nodes, with the state from the administrative boundary round each.
A map already baked can be given the file without baking again:

    python -m piedmont_bake places <slug|all>
"""
from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

from .geo import Anchor
from .network import site_frame
from .osm import overpass

#: what people mean by the city they are in, and how readily one of them is chosen over another
RANK = {"city": 5, "borough": 4, "town": 4, "municipality": 4, "village": 3, "hamlet": 2, "suburb": 2}
#: degrees past the map, so a town just outside it still names the edge
PAD = 0.12
STATES = {
    "Alabama": "AL", "Alaska": "AK", "Arizona": "AZ", "Arkansas": "AR", "California": "CA", "Colorado": "CO",
    "Connecticut": "CT", "Delaware": "DE", "District of Columbia": "DC", "Florida": "FL", "Georgia": "GA",
    "Hawaii": "HI", "Idaho": "ID", "Illinois": "IL", "Indiana": "IN", "Iowa": "IA", "Kansas": "KS",
    "Kentucky": "KY", "Louisiana": "LA", "Maine": "ME", "Maryland": "MD", "Massachusetts": "MA",
    "Michigan": "MI", "Minnesota": "MN", "Mississippi": "MS", "Missouri": "MO", "Montana": "MT",
    "Nebraska": "NE", "Nevada": "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM",
    "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", "Ohio": "OH", "Oklahoma": "OK",
    "Oregon": "OR", "Pennsylvania": "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD",
    "Tennessee": "TN", "Texas": "TX", "Utah": "UT", "Vermont": "VT", "Virginia": "VA", "Washington": "WA",
    "West Virginia": "WV", "Wisconsin": "WI", "Wyoming": "WY",
}


def _anchor(site_dir: Path, man: dict) -> Anchor:
    a = (man.get("frame") or {}).get("anchor") or {}
    if a.get("lon") is not None:
        return Anchor(float(a["lon"]), float(a["lat"]))
    lon, lat = site_frame(site_dir).anchor
    return Anchor(lon, lat)


def _box(anchor: Anchor, bbox: list) -> tuple[float, float, float, float]:
    """south, west, north, east, a little past the map."""
    lat0, lon0 = anchor.lat, anchor.lon
    south = lat0 + float(bbox[1]) / 111_320.0 - PAD
    north = lat0 + float(bbox[3]) / 111_320.0 + PAD
    west = lon0 + float(bbox[0]) / (111_320.0 * max(0.2, math.cos(math.radians(lat0)))) - PAD
    east = lon0 + float(bbox[2]) / (111_320.0 * max(0.2, math.cos(math.radians(lat0)))) + PAD
    return south, west, north, east


def _abbr(name: str | None) -> str:
    if not name:
        return ""
    name = name.strip()
    if len(name) == 2 and name.isalpha():
        return name.upper()
    return STATES.get(name, "")


def _inside(lon: float, lat: float, ring: list[tuple[float, float]]) -> bool:
    inside = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1 + 1e-18) + x1:
            inside = not inside
    return inside


def _key(p: tuple[float, float]) -> tuple[float, float]:
    return round(p[0], 7), round(p[1], 7)


def _stitch(ways: list[list[tuple[float, float]]]) -> list[list[tuple[float, float]]]:
    """Join ways that share an end into closed rings. A state boundary is many short ways, not one ring."""
    unused = [list(w) for w in ways if len(w) >= 2]
    rings = []
    while unused:
        ring = unused.pop()
        grown = True
        while grown:
            grown = False
            end, start = _key(ring[-1]), _key(ring[0])
            for i, w in enumerate(unused):
                a, b = _key(w[0]), _key(w[-1])
                if end == a:
                    ring.extend(w[1:])
                elif end == b:
                    ring.extend(reversed(w[:-1]))
                elif start == b:
                    ring = w[:-1] + ring
                elif start == a:
                    ring = list(reversed(w[1:])) + ring
                else:
                    continue
                unused.pop(i)
                grown = True
                break
        if len(ring) > 3 and _key(ring[0]) == _key(ring[-1]):
            rings.append(ring)
        elif len(ring) > 3:
            rings.append(ring)
    return rings


def _rings(rel: dict) -> list[list[tuple[float, float]]]:
    ways = []
    for m in rel.get("members") or []:
        if m.get("role") not in ("outer", "") or m.get("type") != "way":
            continue
        geom = m.get("geometry") or []
        way = [(float(p["lon"]), float(p["lat"])) for p in geom if "lon" in p and "lat" in p]
        if len(way) > 1:
            ways.append(way)
    return _stitch(ways)


def _area(ring: list[tuple[float, float]]) -> float:
    return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1])))


def _state_of(lon: float, lat: float, states: list[tuple[str, list]]) -> str:
    hit = [(min((_area(ring) for ring in rings if _inside(lon, lat, ring)), default=None), abbr) for abbr, rings in states]
    hit = [(area, abbr) for area, abbr in hit if area is not None]
    return min(hit)[1] if hit else ""


def _cached_bounds(cache: Path) -> dict:
    """State boundaries already fetched for another map, when Overpass will not answer again."""
    seen, elements = set(), []
    for hit in cache.glob("*.json"):
        try:
            doc = json.loads(hit.read_text())
        except (OSError, ValueError):
            continue
        for rel in doc.get("elements") or []:
            tags = rel.get("tags") or {}
            if rel.get("type") != "relation" or tags.get("admin_level") != "4" or tags.get("boundary") != "administrative":
                continue
            if rel.get("id") in seen or not rel.get("members"):
                continue
            seen.add(rel["id"])
            elements.append(rel)
    return {"elements": elements}


def bake(site_dir: Path, web: Path | None = None, cache: Path | None = None) -> dict:
    """Write `places.json` for one map and return what was written."""
    site_dir = Path(site_dir)
    web = Path(web or site_dir / "web")
    man = json.loads((web / "manifest.json").read_text())
    anchor = _anchor(site_dir, man)
    south, west, north, east = _box(anchor, man.get("bbox") or [-1000, -1000, 1000, 1000])
    cache = Path(cache or site_dir.parent.parent / "cache")
    box = f"{south:.4f},{west:.4f},{north:.4f},{east:.4f}"
    places = overpass(
        f'[out:json][timeout:90];node["place"~"^({"|".join(RANK)})$"]({box});out;',
        cache,
    )
    bounds_q = f'[out:json][timeout:120];relation["boundary"="administrative"]["admin_level"="4"]({box});out geom;'
    # A busy mirror sometimes answers 200 with no relations. Cached, that would leave every town without a state.
    hit = cache / f"{hashlib.sha1(bounds_q.encode()).hexdigest()[:16]}.json"
    cached = json.loads(hit.read_text()) if hit.exists() else {}
    bounds = cached if cached.get("elements") else _cached_bounds(cache)
    if not (bounds.get("elements") or []):
        try:
            bounds = overpass(bounds_q, cache)
        except Exception as exc:
            print(f"  places  states: {exc.__class__.__name__}", flush=True)
            bounds = {"elements": []}
    if not (bounds.get("elements") or []):
        hit.unlink(missing_ok=True)
        hit.with_name(hit.name + ".upstream").unlink(missing_ok=True)
        raise RuntimeError("no state boundary came back for this map")
    states = []
    for rel in bounds.get("elements") or []:
        tags = rel.get("tags") or {}
        abbr = _abbr(tags.get("ref") or tags.get("ISO3166-2", "").split("-")[-1] or tags.get("name"))
        rings = _rings(rel)
        if abbr and rings:
            states.append((abbr, rings))
    towns = []
    for el in places.get("elements") or []:
        tags = el.get("tags") or {}
        name, kind = tags.get("name"), tags.get("place")
        if not name or kind not in RANK or el.get("lat") is None:
            continue
        lon, lat = float(el["lon"]), float(el["lat"])
        east_m, north_m, _ = anchor.to_local(lon, lat, 0.0)
        state = _abbr(tags.get("is_in:state") or tags.get("addr:state")) or _state_of(lon, lat, states)
        towns.append({"name": name, "kind": kind, "state": state, "rank": RANK[kind], "at": [round(float(east_m), 1), round(float(north_m), 1)]})
    towns.sort(key=lambda t: (-t["rank"], t["name"]))
    doc = {"v": 1, "towns": towns}
    (web / "places.json").write_text(json.dumps(doc, separators=(",", ":")))
    print(f"  places  {len(towns)} towns, {sum(1 for t in towns if t['state'])} with a state -> web/places.json", flush=True)
    return doc
