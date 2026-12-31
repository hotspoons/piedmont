"""The page and its maps as they go online, in one folder: what services/worldeditor/deploy-rust.mjs uploads.

    python3 rust/tools/site.py <page> <folder> <map> [<map> ...]     # <page>: what build-web.sh made; a map: its baked directory

    <folder>/page    the static files: the page, its licences, robots.txt, version.json (which commit this is: $VERSION),
                     sites/index.json (the maps there are), and of each map sites/<map>/web/index.json, which says how its
                     files are called, and that there are no others: the page then asks for none that is not there
    <folder>/by      the maps' files, each named by what is in it (tools/name-files.py), once for all maps

The maps are trimmed to what the engine reads (tools/pack-map.py): no bake's sources and no brands' logos. Search engines are
asked to stay away. One that is trimmed already goes along as it is. If it was trimmed before there was `MEASURED`, what was measured
of its place comes from the same map in $MEASURED, a folder of baked maps; without that, what is missing is said. It stops when something private is in it (tools/private.py). `<folder>/by` is added to and what is no longer
named is taken out of it, so that a map that was baked again costs only what changed.
"""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
TARGET = "wasm32-unknown-unknown"
# what people may put beside a map (web/main.ts, beside): asked for at every start, so it is there and says nothing
BESIDE = ["courses.json", "stunts.json", "points.json", "zones.json", "menu.json", "tuning.json"]
# what was measured of a map's place (view/src/dress.rs): the game has a common year of green and a common night where it is missing,
# and no air traffic without the airfields (engine/src/papers.rs)
MEASURED = ["greenness.json", "nightsky.json", "airports.json"]
ROBOTS = "User-agent: *\nDisallow: /\n"


def load(name: str, at: Path):
    spec = importlib.util.spec_from_file_location(name, at)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


mac = load("macos_app", TOOLS / "macos" / "app.py")  # the maps' credits, the packer, the licences and the look for what is private
files = load("name_files", TOOLS / "name-files.py")


def measured(web: Path, maps: str | None) -> None:
    """what was measured of the place and `web` has not, from the map of that place in the folder `maps`"""
    m = json.loads((web / "manifest.json").read_text())
    for f in MEASURED:
        if (web / f).exists():
            continue
        at = Path(maps) / m["slug"] / "web" if maps else None
        if not at or not (at / f).exists():
            print(f"{m['slug']}: without {f}{f', which {at} has not either' if at else ' (MEASURED=<folder of baked maps> may have it)'}")
            continue
        other = json.loads((at / "manifest.json").read_text())
        if any(other.get(k) != m.get(k) for k in ("bbox", "frame")):
            raise SystemExit(f"{at} is a map of another place than {m['slug']} here: its {f} is not taken")
        shutil.copyfile(at / f, web / f)
        print(f"{m['slug']}: {f} from {at}")


def put(page: Path, by: Path, sites: list[Path], named: dict[str, str]) -> list[dict]:
    """each map: its files into `by`, its index beside the page; what the page's list of maps has"""
    page.joinpath("sites").mkdir(parents=True, exist_ok=True)
    out, used = [], set()
    with tempfile.TemporaryDirectory(dir=by.parent) as t:
        for site in sites:
            web = mac.pack_map.trim(site, Path(t) / "trim")
            measured(web, os.environ.get("MEASURED"))
            # (the folder `by` is one for all maps: the one that is there is filled)
            made = Path(t) / "named" / "sites" / web.parent.name / "web"
            made.mkdir(parents=True)
            by.mkdir(parents=True, exist_ok=True)
            (made / "by").symlink_to(by.resolve(), target_is_directory=True)
            files.name(web, Path(t) / "named")
            index = json.loads((made / "index.json").read_text())
            slug = index["map"]
            used |= {h + Path(f).suffix for f, h in index["files"].items()}
            at = page / "sites" / slug / "web"
            at.mkdir(parents=True)
            (at / "index.json").write_text(json.dumps({**index, "whole": True}, separators=(",", ":")))
            for f in BESIDE:
                (at.parent / f).write_text("null")
            out.append({"slug": slug, "layers": ["pyramid"], **({"name": named[slug]} if slug in named else {})})
    for f in by.rglob("*"):
        if f.is_file() and f.name not in used:
            f.unlink()
    return out


def stage(built: Path, to: Path, sites: list[Path]) -> None:
    page, by = to / "page", to / "by"
    shutil.rmtree(page, ignore_errors=True)
    shutil.copytree(built, page, ignore=shutil.ignore_patterns("*.map"))
    maps = put(page, by, sites, dict(json.loads((TOOLS / "maps.json").read_text())))
    (page / "sites" / "index.json").write_text(json.dumps({"sites": maps}, separators=(",", ":")))
    (page / "sites" / "CREDITS.txt").write_text(mac.CREDITS)
    (page / "robots.txt").write_text(ROBOTS)
    (page / "version.json").write_text(json.dumps({"version": os.environ.get("VERSION", "unnamed")}))
    # (every browser asks for it)
    (page / "favicon.ico").write_bytes(mac.picture(64))
    (page / "LICENSE.txt").write_text(mac.licences.own(mac.MAKER))
    shutil.copyfile(TOOLS.parents[1] / "NOTICE", page / "NOTICE.txt")
    (page / "THIRD-PARTY.txt").write_text(mac.licences.third(TARGET, [], [], "sites/CREDITS.txt", "sounds/CREDITS.md", "piedmont-web"))
    mac.pack_map.no_logos(to)
    mac.guard.search(to)


if __name__ == "__main__":
    if len(sys.argv) < 4:
        raise SystemExit(__doc__)
    out = Path(sys.argv[2]).resolve()
    out.mkdir(parents=True, exist_ok=True)
    stage(Path(sys.argv[1]).resolve(), out, [Path(s).resolve() for s in sys.argv[3:]])
    for part in ("page", "by"):
        all_ = [f.stat().st_size for f in (out / part).rglob("*") if f.is_file()]
        print(f"{part}: {len(all_)} files, {sum(all_) / 1e6:.1f} MB")
