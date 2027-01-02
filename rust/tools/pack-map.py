"""A baked map with only what the native engine reads, small enough to go with a program.

    python3 rust/tools/pack-map.py data/sites/crofton-md <folder>      # writes <folder>/sites/crofton-md/web

Its tiles stay, and of each its ground and its trees' heights (dem.png, chm.png) and its photograph; its bridges and road graph; of the ground
round it what can be seen from anywhere on it; of the manifest the parts the engine and its games ask for. The map plays as
the whole one does: at the end the engine opens both and compares them at many places (crates/os/examples/same-map.rs), and this
fails if they differ. When the engine reads more, add it here. `--unchecked` leaves the comparison out, where there is no cargo.
"""

from __future__ import annotations

import json
import math
import os
import shutil
import struct
import subprocess
import sys
from pathlib import Path

# crates/engine/src: part.rs (KINDS), site.rs, bridge.rs, meet.rs; crates/script/src/lib.rs, "map"
READ = ["slug", "frame", "bbox", "spine", "branches", "buildings", "driveways", "stubs", "sidewalks", "parking", "landuse", "intersections", "water", "power", "street", "barriers", "signals", "vt",
        # the map on the screen and who made its data: crates/view/src/map, index.rs and credits.rs
        "trails", "rail", "pois", "lidar"]
FILES = ["dem.png", "chm.png"]
# m: where the ground goes lower than this, the map on the screen looks for the sea in it, and under its bridges too (view/src/map/sea.rs)
SEA = 0.25
# as they are: the bridges, the road graph a way is looked for in, what was measured of the place (view/src/dress.rs):
# its year of green, and how dark and clear its nights are; and the airfields round the map, for the air traffic
# (engine/src/flights/airports.rs)
WHOLE = ["bridges.json", "roadgraph.bin", "places.json", "greenness.json", "nightsky.json", "airports.json"]
# all stunts the engine puts up on the map by rule; not the stunts.json that people make
STUNTS = "stunts-by-rule.json"
# a tile is taken apart when it is nearer than so many of its sides (outer.rs, NEAR), and a little more
NEAR = 1.3 * 1.15 * 1.05


def pack(b: bytes, wanted: list[str]) -> bytes:
    """rust/crates/engine/src: a length, a JSON header with each file's offset and length, and the files"""
    n = struct.unpack_from("<I", b)[0]
    head = json.loads(b[4 : 4 + n])
    files, body = {}, b""
    for name in wanted:
        if at := head["files"].get(name):
            files[name] = [len(body), at[1]]
            body += b[4 + n + at[0] : 4 + n + at[0] + at[1]]
    text = json.dumps({**head, "files": files}, separators=(",", ":")).encode()
    text += b" " * (-(4 + len(text)) % 8)
    return struct.pack("<I", len(text)) + text + body


def cell(b: bytes) -> bytes:
    return json.dumps({k: v for k, v in json.loads(b).items() if k in READ}, separators=(",", ":"), ensure_ascii=False).encode()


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
        (out / f"{at}.pack").write_bytes(pack((web / f"{at}.pack").read_bytes(), FILES + (["bare.png"] if (t.get("bare") or {}).get("zmin", SEA) < SEA else [])))
        photo = next((f"{at}.{k}" for k in kinds if (web / f"{at}.{k}").exists()), None)
        if photo:
            shutil.copyfile(web / photo, out / photo)
    return {**index, "list": tiles}


def part(of: dict, keys: list[str]) -> dict:
    return {k: of[k] for k in keys if k in of}


def no_logos(d: Path) -> None:
    """Brands' logos are shown by our own page and are not ours to hand out: a package has the shops' names alone. `trim` takes none along,
    and whoever packs a program asks this of the whole folder when it is done (macos/app.py, windows/app.py)."""
    if found := sorted(str(f.relative_to(d)) for f in d.rglob("*") if f.name.lower().startswith("logos.")):
        raise SystemExit(f"brands' logos must not be handed out: {', '.join(found)}")


def mark(manifest: bytes) -> str:
    """which manifest it is, for the list of a map's stunts (crates/engine/src/stunts/list.rs, mark)"""
    h = 0xCBF29CE484222325
    for b in manifest:
        h = (h ^ b) * 0x100000001B3 & 0xFFFFFFFFFFFFFFFF
    return f"{h:016x}"


def stunts(web: Path, out: Path) -> None:
    """The list says which manifest it is of. The trimmed map has another one and the same stunts, so it is written anew; one
    that is of an older bake stays behind, and `__main__` has the engine make another."""
    if not (web / STUNTS).exists():
        return
    doc = json.loads((web / STUNTS).read_text())
    if doc.get("map") == mark((web / "manifest.json").read_bytes()):
        (out / STUNTS).write_text(json.dumps({**doc, "map": mark((out / "manifest.json").read_bytes())}, separators=(",", ":"), ensure_ascii=False))


def trim(site: Path, to: Path) -> Path:
    web = site / "web" if (site / "web" / "manifest.json").exists() else site
    m = json.loads((web / "manifest.json").read_text())
    p = m["layers"]["pyramid"]
    out = to / "sites" / m["slug"] / "web"
    shutil.rmtree(out, ignore_errors=True)
    if set(m) <= {*READ, "layers", "geology", "flora"}:
        # It is trimmed already, and goes along as it is: a second time would take away far ground, as the squares that the
        # ground round the map has too are no longer in its list, and what can be seen is reckoned from those.
        shutil.copytree(web, out)
        no_logos(out)
        return out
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
    small = {k: m[k] for k in READ if k in m} | {"layers": {"pyramid": own, **{k: part(m["layers"].get(k), v) for k, v in {"naip": ["source"], "outer": ["sources"]}.items() if m["layers"].get(k)}}}
    small |= {k: part(m[k], v) for k, v in {"geology": ["units"], "flora": ["canopy"]}.items() if m.get(k)}
    (out / "manifest.json").write_text(json.dumps(small, separators=(",", ":"), ensure_ascii=False))
    for f in WHOLE:
        if (web / f).exists():
            shutil.copyfile(web / f, out / f)
    stunts(web, out)
    # what lies on a large map is in files of a square kilometre each (site.rs, Cells)
    if vt := m.get("vt"):
        at = vt.get("dir", "vt/0")
        (out / at).mkdir(parents=True)
        for x, y in sorted({(c["x"], c["y"]) for k in ("cells", "buildings", "branch") for c in vt.get(k) or []}):
            (out / at / f"{x}_{y}.json").write_bytes(cell((web / at / f"{x}_{y}.json").read_bytes()))
        # and what of it is seen on the map from further off (map/index.rs, Level)
        for z, level in (vt.get("levels") or {}).items():
            (out / "vt" / z).mkdir(parents=True, exist_ok=True)
            for c in level.get("tiles") or []:
                shutil.copyfile(web / "vt" / z / f"{c['x']}_{c['y']}.json", out / "vt" / z / f"{c['x']}_{c['y']}.json")
    no_logos(out)
    return out


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--unchecked"]
    if len(args) != 2:
        raise SystemExit(__doc__)
    site = Path(args[0]).resolve()
    made = trim(site, Path(args[1]).resolve())
    if "--unchecked" not in sys.argv:
        # (for this machine, whatever the program is built for)
        env = {k: v for k, v in os.environ.items() if k not in ("CARGO_BUILD_TARGET", "RUSTFLAGS")}
        run = lambda what, *of: subprocess.run(["cargo", "run", "-q", "--profile", "play", "-p", "piedmont-os", "--example", what, "--", *map(str, of)], cwd=Path(__file__).resolve().parent.parent, env=env).returncode  # noqa: E731
        if run("same-map", site, made):
            raise SystemExit(f"{made} is not the same map as {site}")
        # (it leaves a list alone that is of this rule and this map)
        if run("stunts-by-rule", made):
            raise SystemExit(f"{made} has no list of its stunts")
    print(f"{sum(f.stat().st_size for f in made.rglob('*') if f.is_file()) / 1e6:.1f} MB  {made}")
