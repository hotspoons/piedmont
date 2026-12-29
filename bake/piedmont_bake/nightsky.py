"""How dark the night sky is over a map, and how hazy its air: `web/nightsky.json`.

    python -m piedmont_bake nightsky <slug|all>      ask (once a place) and write; `export` does it too

Two public NASA services, no key:

  * city light: the lights within 300 km, from the night radiance of VIIRS (Black Marble, moonlight and
    cloud taken out) as NASA GIBS draws it. Every light counts by distance ** -(2.3 * (distance / 350 km)
    ** 0.28), the form of Duriscoe et al. 2018 (JQSRT 214, 133-145), and the sum over 562.72 is `alr`: how
    many times the sky's own light the cities add. The exponent is from memory of the paper, not a copy of
    it in hand; test_nightsky.py holds the result to places whose skies are known. The picture stops at
    38 nW, so the middle of a big city comes out some way too dark, long after its stars are gone.
  * haze: aerosol optical depth at 550 nm, the mean of each month over 25 years (NASA POWER).

What that hides is the game's to say (apps/game/src/visuals/skyglow.ts). No answer, no file: the game
then takes the map for a dark place, as it always did.
"""
from __future__ import annotations

import datetime as dt
import io
import json
import math
import re
from pathlib import Path

from . import write_atomic

GIBS = "https://gibs.earthdata.nasa.gov"
LAYER = "VIIRS_NOAA20_GapFilled_BRDF_Corrected_DayNightBand_Radiance"
COLOURS = f"{GIBS}/colormaps/v1.3/VIIRS_DayNightBand_At_Sensor_Radiance.xml"
POWER = "https://power.larc.nasa.gov/api/temporal/climatology/point"
AGENT = {"User-Agent": "map-bake/1.0"}
MONTHS = ("JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC")
REACH_KM, PX = 300.0, 600
#: what the map's last colour, "38.2 and up", is taken for; and under this it is not a lamp (nW/cm2/sr)
TOP, FLOOR = 90.0, 0.5
#: nights without snow on the ground, spring to autumn: the middle one of them is the light that is always on
NIGHTS = ("04-28", "05-27", "09-24", "10-22", "11-19")


def colour_table(xml: str):
    """The picture's colours as sorted keys, and the radiance each stands for."""
    import numpy as np

    got: dict[int, float] = {}
    for m in re.finditer(r"<ColorMapEntry ([^>]*)/>", xml):
        a = dict(re.findall(r'(\w+)="([^"]*)"', m[1]))
        if a.get("transparent") == "true" or "value" not in a:
            continue
        v = [float(x) for x in re.findall(r"-?\d+(?:\.\d+)?", a["value"])][:2]
        if v:
            r, g, b = (int(x) for x in a["rgb"].split(","))
            got[r << 16 | g << 8 | b] = TOP if v[-1] > 1e5 else sum(v) / len(v)
    keys = np.array(sorted(got), dtype=np.int64)
    return keys, np.array([got[int(k)] for k in keys])


def radiance(png: bytes, table):
    import numpy as np
    from PIL import Image

    a = np.asarray(Image.open(io.BytesIO(png), formats=["PNG"]).convert("RGBA")).astype(np.int64)
    k = a[..., 0] << 16 | a[..., 1] << 8 | a[..., 2]
    i = np.clip(np.searchsorted(table[0], k), 0, len(table[0]) - 1)
    return np.where((table[0][i] == k) & (a[..., 3] > 0), table[1][i], np.nan)


def glow(rad, reach_km: float = REACH_KM) -> float:
    """City light over the sky's own, at the middle of a square of radiance `2 * reach_km` across."""
    import numpy as np

    n = len(rad)
    px = 2 * reach_km / n
    c = (np.arange(n) + 0.5) * px - reach_km
    x, y = np.meshgrid(c, c)
    d = np.maximum(np.hypot(x, y), px / 2)
    lit = np.where(np.nan_to_num(rad) < FLOOR, 0.0, np.nan_to_num(rad))
    return float((lit * d ** (-2.3 * (d / 350.0) ** 0.28) * (d < reach_km)).sum() * px * px / 562.72)


def ask(lat: float, lon: float, year: int) -> dict | None:
    import numpy as np
    import requests

    table = colour_table(requests.get(COLOURS, headers=AGENT, timeout=30).text)
    if len(table[0]) < 50:
        return None
    dy = REACH_KM / 111.2
    dx = dy / max(0.1, math.cos(math.radians(lat)))
    q = {"SERVICE": "WMS", "REQUEST": "GetMap", "VERSION": "1.1.1", "LAYERS": LAYER, "STYLES": "", "FORMAT": "image/png", "TRANSPARENT": "true",
         "SRS": "EPSG:4326", "BBOX": f"{lon - dx:.3f},{lat - dy:.3f},{lon + dx:.3f},{lat + dy:.3f}", "WIDTH": PX, "HEIGHT": PX}
    nights = []
    for day in NIGHTS:
        r = requests.get(f"{GIBS}/wms/epsg4326/best/wms.cgi", params={**q, "TIME": f"{year}-{day}"}, headers=AGENT, timeout=60)
        if r.ok and r.content.startswith(b"\x89PNG"):
            a = radiance(r.content, table)
            if np.isfinite(a).mean() > 0.3:
                nights.append(a)
    if len(nights) < 3:
        return None
    import warnings

    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)  # sea that no night saw is all NaN, and stays dark
        alr = glow(np.nanmedian(np.stack(nights), axis=0))
    r = requests.get(POWER, params={"parameters": "AOD_55", "community": "RE", "longitude": f"{lon:.2f}", "latitude": f"{lat:.2f}", "format": "JSON"}, headers=AGENT, timeout=60)
    by = r.json()["properties"]["parameter"]["AOD_55"]
    aod = [float(by[m]) for m in MONTHS]
    if not all(0 <= v < 5 for v in aod):
        return None
    return {"v": 1, "alr": round(alr, 3), "aod": aod, "year": year}


def bake(web: Path, cache: Path) -> bool:
    """Write the map's nightsky.json; one question a place (to a hundredth of a degree), kept for good."""
    at = (json.loads((web / "manifest.json").read_text()).get("frame") or {}).get("anchor") or {}
    if "lat" not in at or "lon" not in at:
        return False
    lat, lon = round(float(at["lat"]), 2), round(float(at["lon"]), 2)
    kept = Path(cache) / "nightsky" / f"{lat:.2f}_{lon:.2f}.json"
    if kept.exists():
        doc = json.loads(kept.read_text())
    else:
        doc = ask(lat, lon, dt.date.today().year - 1)
        if not doc:
            print("  sky     no answer: skipped", flush=True)
            return False
        kept.parent.mkdir(parents=True, exist_ok=True)
        write_atomic(kept, json.dumps(doc).encode())
    write_atomic(web / "nightsky.json", json.dumps(doc, separators=(",", ":")).encode())
    print(f"  sky     cities add {doc['alr']:.2f} times the sky's own light ({22 - 2.5 * math.log10(1 + doc['alr']):.1f} mag), haze {min(doc['aod']):.2f} to {max(doc['aod']):.2f}", flush=True)
    return True
