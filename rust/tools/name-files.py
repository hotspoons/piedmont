"""A baked map with every file named by what is in it, for a host that has files and nothing else (Cloudflare R2, any web server).

    python3 rust/tools/name-files.py data/sites/crofton-md <folder>     # writes <folder>/sites/crofton-md/web

A file `pyr/14/9400_4640.pack` becomes `by/3f/3f09....pack`. `index.json` says which is which. It is the only name whose bytes
ever change, and the only file to be asked for afresh:

    index.json   Cache-Control: no-cache
    by/*         Cache-Control: public, max-age=31536000, immutable

Two bakes can lie side by side: files that did not change are the same file, a player in the middle of a drive keeps the
old ones, and going back is putting back one index. The folder is added to, and nothing is ever taken out of `by`; copy `by`
first and `index.json` last. A map that was not named this way plays as before: both hosts take the plain names if there is no index.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from pathlib import Path

#: what no engine in Rust reads: the pages', editors' and other viewers' files, and a photograph that is there packed too
KINDS = {".json", ".pack", ".ktx2", ".jpg", ".bin"}
PARTS = ["manifest.json", "bridges.json", "stunts-by-rule.json", "roadgraph.bin", "places.json", "greenness.json", "nightsky.json", "airports.json", "outer", "pyr", "vt"]


def wanted(web: Path) -> list[Path]:
    m = json.loads((web / "manifest.json").read_text())
    tiles = (m["layers"].get("pyramid") or {}).get("dir")
    if not tiles:
        raise SystemExit("this map has no pyramid of tiles, which the engine in Rust needs")
    out = []
    for part in dict.fromkeys([*PARTS, tiles.split("/")[0]]):
        at = web / part
        found = [at] if at.is_file() else sorted(p for p in at.rglob("*") if p.is_file())
        out += [p for p in found if p.suffix in KINDS and not (p.suffix == ".jpg" and p.with_suffix(".ktx2").exists())]
    return out


def name(site: Path, to: Path) -> tuple[Path, int, int]:
    web = site / "web" if (site / "web" / "manifest.json").exists() else site
    slug = json.loads((web / "manifest.json").read_text())["slug"]
    out = to / "sites" / slug / "web"
    files, new, size = {}, 0, 0
    for p in wanted(web):
        b = p.read_bytes()
        h = hashlib.sha256(b).hexdigest()[:24]
        at = out / "by" / h[:2] / (h + p.suffix)
        files[p.relative_to(web).as_posix()] = h
        size += len(b)
        if not at.exists():
            at.parent.mkdir(parents=True, exist_ok=True)
            part = at.with_suffix(f".{os.getpid()}.part")
            part.write_bytes(b)
            part.replace(at)
            new += 1
    text = json.dumps({"format": "piedmont-files-1", "map": slug, "files": files}, separators=(",", ":"))
    part = out / f"index.{os.getpid()}.part"
    part.write_text(text)
    part.replace(out / "index.json")
    return out, new, size


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    made, new, size = name(Path(sys.argv[1]), Path(sys.argv[2]))
    print(f"{size / 1e6:.0f} MB, {new} new files, an index of {(made / 'index.json').stat().st_size / 1e3:.0f} kB  {made}")
