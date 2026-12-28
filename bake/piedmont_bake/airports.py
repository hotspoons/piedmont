"""The airfields round a map and their runways, for the aircraft that land there: `web/airports.json`.

    python -m piedmont_bake refresh <slug|all>      write it; every bake does it too

From OurAirports (https://ourairports.com/data/), which is in the public domain: two tables of the whole world, fetched
once and kept in the cache for a season. apps/game/src/flights/airports.ts reads the result. Big fields count from far
off, since their traffic is seen from there; small ones and heliports only near the map.
"""
from __future__ import annotations

import csv
import json
import math
import re
import time
from pathlib import Path

from . import net, write_atomic

SOURCE = "https://davidmegginson.github.io/ourairports-data/"
#: days a copy of the tables is good for
KEEP = 90
#: kilometres from the map's middle within which a field of each kind matters
REACH = {"large_airport": 170, "medium_airport": 120, "small_airport": 45, "heliport": 30}
SIZE = {"large_airport": "large", "medium_airport": "medium", "small_airport": "small", "heliport": "heliport"}
#: heliports are many (every hospital has one): the nearest are plenty
MOST = {"heliport": 12, "small_airport": 20}
MILITARY = re.compile(r"\b(Air Force|Air Base|Air Reserve|AFB|Naval Air|Naval Station|Army (?:Air|Heli)\w*|Marine Corps|RAF|Joint Base|Air National Guard|Military)\b", re.I)
FT = 0.3048


def table(name: str, cache: Path) -> list[dict]:
    """One of the world's tables, from the cache or fetched. An old copy is better than none."""
    kept = Path(cache) / "ourairports" / f"{name}.csv"
    if not kept.exists() or time.time() - kept.stat().st_mtime > KEEP * 86400:
        r = net.ask(net.new_session(), "get", f"{SOURCE}{name}.csv", tries=3, timeout=120)
        if r.ok and r.text.startswith('"id"'):
            kept.parent.mkdir(parents=True, exist_ok=True)
            write_atomic(kept, r.content)
        elif not kept.exists():
            raise OSError(f"OurAirports {name}: HTTP {r.status_code}")
    with kept.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def _n(text: str | None) -> float | None:
    try:
        v = float(text or "")
        return v if math.isfinite(v) else None
    except ValueError:
        return None


def km(lat: float, lon: float, lat2: float, lon2: float) -> float:
    a, b = math.radians(lat), math.radians(lat2)
    h = math.sin((b - a) / 2) ** 2 + math.cos(a) * math.cos(b) * math.sin(math.radians(lon2 - lon) / 2) ** 2
    return 12742 * math.asin(min(1, math.sqrt(h)))


def runway(row: dict, elev: float) -> dict | None:
    """A runway with both its ends, or None when it is closed or nobody wrote down where it is."""
    length = _n(row["length_ft"])
    ends = []
    for e in ("le", "he"):
        lat, lon = _n(row[f"{e}_latitude_deg"]), _n(row[f"{e}_longitude_deg"])
        if lat is None or lon is None:
            return None
        up = _n(row[f"{e}_elevation_ft"])
        ends.append([round(lon, 6), round(lat, 6), round(up * FT if up is not None else elev, 1), round((_n(row[f"{e}_displaced_threshold_ft"]) or 0) * FT)])
    if row["closed"] == "1" or not length:
        return None
    # a slip in the table puts an end in the next county
    if abs(km(ends[0][1], ends[0][0], ends[1][1], ends[1][0]) * 1000 - length * FT) > max(300, length * FT * 0.25):
        return None
    return {"a": ends[0], "b": ends[1], "name": [row["le_ident"], row["he_ident"]], "length": round(length * FT), "width": round((_n(row["width_ft"]) or 60) * FT)}


def around(lat: float, lon: float, airports: list[dict], runways: list[dict]) -> dict:
    near = []
    for a in airports:
        reach = REACH.get(a["type"])
        la, lo = _n(a["latitude_deg"]), _n(a["longitude_deg"])
        if reach is None or la is None or lo is None or abs(la - lat) > reach / 110:
            continue
        d = km(lat, lon, la, lo)
        if d <= reach:
            near.append((d, la, lo, a))
    near.sort(key=lambda t: t[0])
    ids = {a["id"] for *_, a in near}
    of: dict[str, list[dict]] = {}
    for r in runways:
        if r["airport_ref"] in ids:
            of.setdefault(r["airport_ref"], []).append(r)
    out, count = [], {}
    for _, la, lo, a in near:
        elev = (_n(a["elevation_ft"]) or 0) * FT
        ways = [w for w in (runway(r, elev) for r in of.get(a["id"], [])) if w]
        kind = a["type"]
        if (kind != "heliport" and not ways) or count.get(kind, 0) >= MOST.get(kind, 10**6):
            continue
        count[kind] = count.get(kind, 0) + 1
        out.append({
            "id": a["icao_code"] or a["ident"], "name": a["name"], "size": SIZE[kind], "lon": round(lo, 6), "lat": round(la, 6), "elev": round(elev, 1),
            "airline": a["scheduled_service"] == "yes", "military": bool(MILITARY.search(a["name"])), "country": a["iso_country"], "runways": [] if kind == "heliport" else ways,
        })
    return {"v": 1, "airports": out}


def bake(web: Path, cache: Path) -> bool:
    at = (json.loads((web / "manifest.json").read_text()).get("frame") or {}).get("anchor") or {}
    if "lat" not in at or "lon" not in at:
        return False
    doc = around(float(at["lat"]), float(at["lon"]), table("airports", cache), table("runways", cache))
    write_atomic(web / "airports.json", json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode())
    big = [a["id"] for a in doc["airports"] if a["airline"]]
    print(f"  airports {len(doc['airports'])}, with airlines: {', '.join(big[:6]) or 'none'}", flush=True)
    return True
