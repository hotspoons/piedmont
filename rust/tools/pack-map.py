"""A baked map with only what the native engine reads, small enough to go with a program.

    python3 rust/tools/pack-map.py data/sites/crofton-md <folder>      # writes <folder>/sites/crofton-md/web

The finest tiles stay, and of each its ground and its trees' heights (dem.png, chm.png) and its photograph; of the manifest the
parts the engine and its games ask for. The map plays as the whole one does. When the engine reads more, add it here.
"""

from __future__ import annotations

import json
import shutil
import struct
import sys
from pathlib import Path

# crates/engine/src: plan.rs, site.rs, water.rs; crates/script/src/lib.rs, "map"
READ = ["slug", "frame", "bbox", "spine", "branches", "buildings", "driveways", "stubs", "sidewalks", "parking", "landuse", "intersections", "water"]
FILES = ["dem.png", "chm.png"]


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


def trim(site: Path, to: Path) -> Path:
    web = site / "web" if (site / "web" / "manifest.json").exists() else site
    m = json.loads((web / "manifest.json").read_text())
    p = m["layers"]["pyramid"]
    tiles = [t for t in p["list"] if t["z"] == p["zmax"] and t.get("dem")]
    out = to / "sites" / m["slug"] / "web"
    shutil.rmtree(out, ignore_errors=True)
    fine = out / p["dir"] / str(p["zmax"])
    fine.mkdir(parents=True)
    small = {k: m[k] for k in READ if k in m} | {"layers": {"pyramid": {**p, "zmin": p["zmax"], "list": tiles}}}
    (out / "manifest.json").write_text(json.dumps(small, separators=(",", ":"), ensure_ascii=False))
    for t in tiles:
        at, name = web / p["dir"] / str(p["zmax"]), f"{t['x']}_{t['y']}"
        (fine / f"{name}.pack").write_bytes(pack((at / f"{name}.pack").read_bytes()))
        if (at / f"{name}.jpg").exists():
            shutil.copyfile(at / f"{name}.jpg", fine / f"{name}.jpg")
    return out


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    made = trim(Path(sys.argv[1]), Path(sys.argv[2]))
    print(f"{sum(f.stat().st_size for f in made.rglob('*') if f.is_file()) / 1e6:.1f} MB  {made}")
