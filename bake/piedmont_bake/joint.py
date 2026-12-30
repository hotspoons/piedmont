"""Maps that touch, joined: what each needs to be driven into from the others (rust/crates/engine/src/joined.rs).

Each map stays as it was baked, with an origin of its own. Beside it, in `web/joint/`, comes

* `around.json`: which maps there are besides, in the order they were named, with the numbers of their tiles. That is all a
  game reads of a map nobody is near.
* `ground.json`: what is there for all of the map: the lists of its tiles and of the ground round it, its bridges, and the
  road it was baked along. It is read once somebody comes near, and has nothing in it that lies on one square alone.
* `vt/0/`: the squares of a map whose manifest has everything in one piece. A map that is cut into squares has them already.

Nothing outside of `joint/` is written, and a map can be in any number of sets: the last one counts.
"""
from __future__ import annotations

import json
from pathlib import Path

FORMAT = "piedmont-joint-1"
#: what of the road a map was baked along is for the browser's game alone
_SPINE_LEAVES = ("profile", "structures", "lidar", "photos")


def _read(p: Path):
    return json.loads(p.read_text()) if p.exists() else None


def tiles(manifest: dict, outer: dict | None) -> tuple[int, dict[int, list[list[int]]], list[list[int]]]:
    """The finest level, the tiles by level that are all the map's own, and those of the finest that are partly its own.

    The rule is `Whole::read`'s: a tile that the index of the ground round the map has too is whole only there.
    """
    pyr = manifest["layers"]["pyramid"]
    finest = pyr["zmax"]
    past = {(e["z"], e["x"], e["y"]) for e in (outer or {}).get("list", []) if e.get("dem") and (e["z"] < finest or e.get("edge") is True)}
    own: dict[int, list[list[int]]] = {}
    edge: list[list[int]] = [[x, y] for z, x, y in sorted(past) if z == finest]
    for e in pyr["list"]:
        if isinstance(e.get("dem"), dict) and (e["z"], e["x"], e["y"]) not in past:
            own.setdefault(e["z"], []).append([e["x"], e["y"]])
    return finest, {z: sorted(v) for z, v in sorted(own.items())}, edge


def ground(web: Path, dest: Path) -> tuple[dict, dict]:
    """Write one map's `ground.json`, and its squares if it has none; what the others are told of it, and what it took."""
    from . import export

    m = _read(web / "manifest.json")
    outer = _read(web / "outer" / "index.json")
    vt = m.get("vt") or {}
    dest.mkdir(parents=True, exist_ok=True)
    if not vt.get("cells"):
        vt = export._vector_tiles(dest, export._tile_arrays(m))
        vt["dir"] = f"joint/{vt['dir']}"
    a = m["frame"]["anchor"]
    out = {
        "format": FORMAT,
        "slug": web.parent.name,
        "frame": {"anchor": a},
        "layers": {"pyramid": m["layers"]["pyramid"]},
        "spine": {k: v for k, v in (m.get("spine") or {}).items() if k not in _SPINE_LEAVES},
        "vt": {"dir": vt["dir"], "size_m": vt.get("size_m", 1000.0), "cells": vt["cells"]},
        "bridges": (_read(web / "bridges.json") or {}).get("bridges", []),
    }
    if outer:
        out["outer"] = outer
    text = json.dumps(out, separators=(",", ":"))
    (dest / "ground.json").write_text(text)
    finest, own, edge = tiles(m, outer)
    told = {"slug": out["slug"], "anchor": [a["lon"], a["lat"], a.get("h", 0.0)], "finest": finest, "tiles": own, "edge": edge}
    return told, {"ground": len(text), "squares": sum(f.stat().st_size for f in (dest / "vt" / "0").glob("*.json")) if (dest / "vt" / "0").exists() else 0}


def bake(sites: Path, slugs: list[str], out: Path | None = None) -> list[dict]:
    """Join these maps. `out`: another folder of maps to write the `web/joint/` of each into, where theirs is not to be touched."""
    out = out or sites
    told, took = [], []
    for s in slugs:
        t, k = ground(sites / s / "web", out / s / "web" / "joint")
        told.append(t)
        took.append({"slug": s, **k})
    for s, k in zip(slugs, took):
        text = json.dumps({"format": FORMAT, "maps": [t for t in told if t["slug"] != s]}, separators=(",", ":"))
        (out / s / "web" / "joint" / "around.json").write_text(text)
        k["around"] = len(text)
    return took
