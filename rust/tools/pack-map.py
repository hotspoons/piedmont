"""A baked map with only what the native engine reads, small enough to go with a program.

    python3 rust/tools/pack-map.py data/sites/crofton-md <folder>      # writes <folder>/sites/crofton-md/web

Its tiles stay, and of each its ground and its trees' heights (dem.png, chm.png) and its photograph; its bridges; of the ground
round it what can be seen from anywhere on it; of the manifest the parts the engine and its games ask for. The map plays as
the whole one does. When the engine reads more, add it here.
"""

from __future__ import annotations

import json
import math
import shutil
import struct
import sys
from pathlib import Path

# crates/engine/src: plan.rs, part.rs, meet.rs, power.rs, site.rs, water.rs; crates/script/src/lib.rs, "map"
READ = ["slug", "frame", "bbox", "spine", "branches", "buildings", "driveways", "stubs", "sidewalks", "parking", "landuse", "intersections", "water", "power"]
FILES = ["dem.png", "chm.png"]
# a tile is taken apart when it is nearer than so many of its sides (outer.rs, NEAR), and a little more
NEAR = 1.3 * 1.15 * 1.05


def pack(b: bytes) -> bytes:
    """rust/crates/engine/src: a length, a JSON header with each file's offset and length, and the files"""
    n = struct.unpack_from("<I", b)[0]
    head = json.loads(b[4 : 4 + n])
    files, body = {}, b""
    for name in FILES:
        if at := head["files"].get(name):
            files[name] = [len(body), at[1]]
            body += b[4 + n + at[0] : 4 + n + at[0] + at[1]]
    text = json.dumps({**head, "files": files}, separators=(",", ":")).encode()
    text += b" " * (-(4 + len(text)) % 8)
    return struct.pack("<I", len(text)) + text + body


def bounds(z: int, x: int, y: int) -> list[float]:
    side = 180 / 2**z
    return [-180 + x * side, 90 - (y + 1) * side, -180 + (x + 1) * side, 90 - y * side]


def seen(e: dict, box: list[float]) -> bool:
    """can it be asked for from somewhere on the map? Only if the one it is a quarter of is taken apart there"""
    if e["z"] == 0:
        return True
    w, s, east, n = bounds(e["z"] - 1, e["x"] // 2, e["y"] // 2)
    k = math.cos(math.radians((box[1] + box[3]) / 2))
    far = math.hypot(max(0.0, w - box[2], box[0] - east) * k, max(0.0, s - box[3], box[1] - n))
    return far < (n - s) * NEAR


def copy(web: Path, out: Path, index: dict, tiles: list[dict]) -> dict:
    """the files of some tiles, and the index that names only those"""
    kinds = [k for k in (index.get("texture_ktx2"), index.get("texture")) if k]
    for t in tiles:
        at = f"{index['dir']}/{t['z']}/{t['x']}_{t['y']}"
        (out / at).parent.mkdir(parents=True, exist_ok=True)
        (out / f"{at}.pack").write_bytes(pack((web / f"{at}.pack").read_bytes()))
        photo = next((f"{at}.{k}" for k in kinds if (web / f"{at}.{k}").exists()), None)
        if photo:
            shutil.copyfile(web / photo, out / photo)
    return {**index, "list": tiles}


def trim(site: Path, to: Path) -> Path:
    web = site / "web" if (site / "web" / "manifest.json").exists() else site
    m = json.loads((web / "manifest.json").read_text())
    p = m["layers"]["pyramid"]
    out = to / "sites" / m["slug"] / "web"
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    past, theirs = web / "outer" / "index.json", set()
    if past.exists():
        o = json.loads(past.read_text())
        boxes = [bounds(t["z"], t["x"], t["y"]) for t in p["list"] if t["z"] == p["zmax"]]
        box = [min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)]
        list_ = [t for t in o["list"] if t.get("dem") and (t.get("edge") or t["z"] < p["zmax"] and seen(t, box))]
        # (where both have a tile the second is the one that is read)
        theirs = {(t["z"], t["x"], t["y"]) for t in list_}
        (out / "outer").mkdir()
        (out / "outer" / "index.json").write_text(json.dumps(copy(web, out, o, list_), separators=(",", ":")))
    own = copy(web, out, p, [t for t in p["list"] if t.get("dem") and (t["z"], t["x"], t["y"]) not in theirs])
    small = {k: m[k] for k in READ if k in m} | {"layers": {"pyramid": own}}
    (out / "manifest.json").write_text(json.dumps(small, separators=(",", ":"), ensure_ascii=False))
    if (web / "bridges.json").exists():
        shutil.copyfile(web / "bridges.json", out / "bridges.json")
    return out


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    made = trim(Path(sys.argv[1]), Path(sys.argv[2]))
    print(f"{sum(f.stat().st_size for f in made.rglob('*') if f.is_file()) / 1e6:.1f} MB  {made}")
