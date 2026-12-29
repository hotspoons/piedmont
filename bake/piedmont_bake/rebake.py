"""A baked map made anew with today's rules, looked over, and put live only if nothing went missing.

    python -m piedmont_bake rebake <slug|all> [--promote] [--anyway] [--check]

One map after the other: `export --staged --keep-water` into `web.staging`; the wires, if any hang on another line's
towers; `compare` with the live map; the `levels` audit of both. The live map is not touched. With `--promote` a map
that passes is swapped in, and the one before stays as `web.staging`: `rollback` puts it back. A map does not pass when
something is LOST, or when more roads than before cross without room, in the wrong order, or lie under the earth.
"""
from __future__ import annotations

import shutil
from pathlib import Path
from typing import Callable

#: what is wrong with a road's levels in a way one can see or crash into: there may not be more of it than before
HARD = ("clearance", "order", "unsorted", "step", "buried")


def worse(was: dict, now: dict) -> list[str]:
    """the kinds of `HARD` there are more of; what was not counted before is not compared"""
    return [f"{k}: {was[k]} -> {now[k]}" for k in HARD if was.get(k) is not None and now.get(k) is not None and now[k] > was[k]]


def look_over(site: Path, staged: Path, live: Path) -> list[str]:
    """Print what the staged map has against the live one, and give back why it should not go live."""
    from . import compare, heights, levels, openings, powerdoc, travel

    if powerdoc.again(staged, write=False)[0]:
        was, now = powerdoc.again(staged)
        print(f"{site.name}: {was} m on another line's wires -> {now} m", flush=True)
    rows, why = {}, []
    if (live / "manifest.json").exists():
        found = compare.compare(live, staged)
        print(compare.table(site.name, found), flush=True)
        lost = [q["what"] for q in found if q["how"] != "fewer"]
        if lost:
            why.append(f"lost: {', '.join(lost[:6])}{' ...' if len(lost) > 6 else ''}")
        rows["live"] = levels.audit(site, None, live)
    ways = travel.audit(site, staged)
    print(travel.table(site.name, ways), flush=True)
    if ways["wrong"]:
        why.append(f"{len(ways['wrong'])} roads do not go the way their ways go")
    lidar = heights.audit(site, staged, live if (live / "manifest.json").exists() else None)
    print(heights.table(site.name, lidar), flush=True)
    if bad := heights.fault(lidar):
        why.append(bad)
    way = openings.audit(site, staged)
    print(openings.table(site.name, way), flush=True)
    if bad := openings.fault(way):
        why.append(bad)
    rows["staged"] = levels.audit(site, None, staged)
    print(levels.table(rows), flush=True)
    if "live" in rows:
        why += worse(rows["live"]["counts"], rows["staged"]["counts"])
    return why


def run(sites: list[Path], export: Callable[[Path, Path], object], promote: Callable[[str, Path, Path], bool] | None, anyway: bool = False, check: bool = False) -> list[str]:
    """The maps that did not pass, or were not made. `export(site, into)`; `promote(name, live, staged)`, or None to leave it staged."""
    from . import swap

    held = []
    for d in sites:
        live = d / "web"
        staged = swap.staging_dir(live)
        try:
            if not check:
                if staged.exists():
                    print(f"{d.name}: {staged.name} from before is taken away", flush=True)
                    shutil.rmtree(staged)
                export(d, staged)
            if not (staged / "manifest.json").exists():
                raise FileNotFoundError(f"nothing in {staged}")
            why = look_over(d, staged, live)
        except Exception as exc:  # the next map is made all the same
            import traceback

            traceback.print_exc()
            print(f"{d.name}: FAILED, {exc.__class__.__name__}: {exc}", flush=True)
            held.append(d.name)
            continue
        if why:
            print(f"{d.name}: {'goes on' if anyway else 'HELD BACK'}, {'; '.join(why)}", flush=True)
        if why and not anyway:
            held.append(d.name)
        elif promote is None:
            print(f"{d.name}: staged in {staged}; `piedmont_bake promote {d.name}` puts it live", flush=True)
        elif promote(d.name, live, staged):
            print(f"{d.name}: `piedmont_bake rollback {d.name}` puts the one before back", flush=True)
        else:
            held.append(d.name)
    return held
