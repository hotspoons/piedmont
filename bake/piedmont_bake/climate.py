"""A place's ordinary year, for the weather the game makes up: `web/climate.json`.

    python -m piedmont_bake refresh <slug|all>      ask (once a place) and write; every bake does it too

Twelve monthly means over 25 years from NASA POWER, no key: temperature and how far a day swings, dew point,
pressure at sea level, wind and where it comes from, rain and cloud. apps/game/src/weather/climate.ts reads it.
No answer, no file: the game then works a climate out from the latitude alone.

POWER's own "monthly maximum" temperature is the hottest moment of 25 years, not a usual afternoon (40 C for a
Maryland July), so a day's high and low are the mean and half its daily range either way.
"""
from __future__ import annotations

import json
from pathlib import Path

from . import net, write_atomic

POWER = "https://power.larc.nasa.gov/api/temporal/climatology/point"
MONTHS = ("JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC")
ASK = "T2M,T2M_RANGE,T2MDEW,SLP,WS10M,WD10M,PRECTOTCORR,CLOUD_AMT"
#: what a number has to lie between to be weather; POWER marks a gap with -999
SANE = {"t": (-70, 50), "hi": (-70, 60), "lo": (-80, 50), "dew": (-80, 35), "p": (950, 1070), "wind": (0, 40), "from": (0, 360), "rain": (0, 60), "cloud": (0, 1)}


def year(answer: dict) -> dict | None:
    """The file, from POWER's answer; None when a month is missing."""
    by = answer["properties"]["parameter"]
    get = lambda name: [float(by[name][m]) for m in MONTHS]
    t, swing = get("T2M"), get("T2M_RANGE")
    if min(swing) < 0:
        return None
    doc = {
        "t": t, "hi": [a + b / 2 for a, b in zip(t, swing)], "lo": [a - b / 2 for a, b in zip(t, swing)], "dew": get("T2MDEW"),
        "p": [v * 10 for v in get("SLP")], "wind": get("WS10M"), "from": get("WD10M"), "rain": get("PRECTOTCORR"), "cloud": [v / 100 for v in get("CLOUD_AMT")],
    }
    if any(not lo <= v <= hi for k, (lo, hi) in SANE.items() for v in doc[k]):
        return None
    return {"v": 1, **{k: [round(x, 2) for x in v] for k, v in doc.items()}}


def ask(lat: float, lon: float) -> dict | None:
    r = net.ask(net.new_session(), "get", POWER, tries=3, json_body=True, timeout=60,
                params={"parameters": ASK, "community": "RE", "longitude": f"{lon:.2f}", "latitude": f"{lat:.2f}", "format": "JSON"})
    return year(r.json()) if r.ok else None


def bake(web: Path, cache: Path) -> bool:
    """Write the map's climate.json; one question a place (to a twentieth of a degree), kept for good."""
    at = (json.loads((web / "manifest.json").read_text()).get("frame") or {}).get("anchor") or {}
    if "lat" not in at or "lon" not in at:
        return False
    lat, lon = (round(round(float(at[k]) * 20) / 20, 2) for k in ("lat", "lon"))
    kept = Path(cache) / "climate" / f"{lat:.2f}_{lon:.2f}.json"
    if kept.exists():
        doc = json.loads(kept.read_text())
    else:
        doc = ask(lat, lon)
        if not doc:
            print("  climate no answer: skipped", flush=True)
            return False
        kept.parent.mkdir(parents=True, exist_ok=True)
        write_atomic(kept, json.dumps(doc).encode())
    write_atomic(web / "climate.json", json.dumps(doc, separators=(",", ":")).encode())
    print(f"  climate {min(doc['t']):.0f} to {max(doc['t']):.0f} C, {sum(doc['rain']) * 30.4:.0f} mm of rain a year", flush=True)
    return True
