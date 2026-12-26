"""Where does a world show that it was baked in pieces?

    python -m piedmont_bake.seams <slug> [...]

A seam is a straight line with a jump along it: in the height, or in the photograph's colour. Real
ground has jumps too (a kerb, a wall, a roof's shadow), but not all along a line that runs due
north, and not more of them on that line than on the lines beside it. So every line where two
pieces meet (the blocks of a sharded bake, the 10 km squares the elevation surveys come in, the
kilometre tiles) is cut into short stretches, and each stretch's jump is held against the jumps of
its neighbours a few metres either side.

It reads the merged rasters, so it runs after `finalize` and before anything is published, and
prints the places (UTM metres) for somebody to go and look. A map baked in one piece
(Crofton, Columbia; 2026-12-26) has a jump in some 0.1 % of its stretches of height and 0.3 % of its
photograph: a real wall or roof edge that happens to lie on a line. More than that is a seam.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

STRETCH = 48        # samples along the line that are judged together
BESIDE = (-9, -6, 6, 9)  # the lines it is held against, in cells
#: the least jump worth telling, and how many times its neighbours' it must be
HEIGHT = (0.06, 4.0)
COLOUR = (7.0, 3.0)
SURVEY_M = 10_000.0


def jumps(a: np.ndarray, at: int) -> np.ndarray:
    """The signed jump between columns at-1 and at of `a` (rows x columns), the slope of the ground
    either side taken off, for each stretch of STRETCH rows. NaN where most of a stretch has no data."""
    c = a[:, at - 3:at + 3].astype(np.float64)
    step = (c[:, 3] - c[:, 2]) - 0.5 * ((c[:, 2] - c[:, 0]) / 2 + (c[:, 5] - c[:, 3]) / 2)
    n = len(step) // STRETCH
    s = step[:n * STRETCH].reshape(n, STRETCH)
    with np.errstate(all="ignore"):
        out = np.nanmedian(s, axis=1) if n else np.zeros(0)
    if n:
        out[np.isnan(s).mean(axis=1) > 0.5] = np.nan
    return out


def judge(a: np.ndarray, at: int, least: float, times: float) -> tuple[np.ndarray, np.ndarray]:
    """(the jump of each stretch on the line, whether it is a seam)"""
    on = jumps(a, at)
    ref = np.array([np.abs(jumps(a, at + d)) for d in BESIDE])
    with np.errstate(all="ignore"):
        usual = np.nan_to_num(np.nanmax(ref, axis=0)) if len(on) else on
    return on, np.nan_to_num(np.abs(on)) > np.maximum(least, times * usual)


def lines_of(site_dir: Path, bounds) -> list[tuple[str, str, float]]:
    """(what meets here, "x" or "y", the coordinate) of every line where two pieces meet."""
    x0, y0, x1, y1 = bounds
    out: dict[tuple[str, float], str] = {}
    plan = site_dir / "plan" / "shards.json"
    if plan.exists():
        for b in json.loads(plan.read_text())["blocks"]:
            for ax, v in (("x", b["bbox"][0]), ("y", b["bbox"][1]), ("x", b["bbox"][2]), ("y", b["bbox"][3])):
                out.setdefault((ax, round(v, 2)), "blocks")
    for ax, lo, hi in (("x", x0, x1), ("y", y0, y1)):
        for k in range(int(np.ceil(lo / SURVEY_M)), int(np.floor(hi / SURVEY_M)) + 1):
            out.setdefault((ax, k * SURVEY_M), "survey squares")
    man = site_dir / "web" / "manifest.json"
    if man.exists():
        t = (json.loads(man.read_text()).get("layers") or {}).get("tiles") or {}
        if t.get("list"):
            org = json.loads((site_dir / "site.json").read_text()).get("bbox_utm")
            if org:
                for ax, lo, hi in (("x", x0, x1), ("y", y0, y1)):
                    base = org[0] if ax == "x" else org[1]
                    for k in range(1, int((hi - lo) / t["size_m"]) + 1):
                        out.setdefault((ax, round(base + k * t["size_m"], 2)), "tiles")
    return [(what, ax, v) for (ax, v), what in sorted(out.items())]


def look(raster: Path, lines, least: float, times: float) -> dict:
    """Every stretch of every line, on one raster."""
    import rasterio
    from rasterio.windows import Window

    found, stats = [], {}
    with rasterio.open(raster) as d:
        res, nod = d.res[0], d.nodata
        for what, ax, v in lines:
            at = (v - d.bounds.left) / res if ax == "x" else (d.bounds.top - v) / res
            at = int(round(at))
            size = d.width if ax == "x" else d.height
            if at < 14 or at > size - 14:
                continue
            w = Window(at - 13, 0, 26, d.height) if ax == "x" else Window(0, at - 13, d.width, 26)
            a = d.read(window=w).astype(np.float32)
            blank = (a == nod).any(axis=0) if nod is not None else np.zeros(a.shape[1:], bool)
            if d.count >= 3:
                blank |= (a[:3] <= 2).all(axis=0)
                a = a[:3]
            a[:, blank] = np.nan
            judged = [judge(b if ax == "x" else b.T, 13, least, times) for b in a]
            on = np.max([np.abs(np.nan_to_num(j[0])) for j in judged], axis=0)
            bad = np.any([j[1] for j in judged], axis=0)
            s = stats.setdefault(what, {"stretches": 0, "seams": 0, "worst": 0.0})
            s["stretches"] += int(len(on)); s["seams"] += int(bad.sum())
            for i in np.flatnonzero(bad):
                s["worst"] = max(s["worst"], round(float(on[i]), 3))
                mid = (i + 0.5) * STRETCH * res
                p = (v, d.bounds.top - mid) if ax == "x" else (d.bounds.left + mid, v)
                found.append({"what": what, "line": f"{ax}={v:.0f}", "east": round(float(p[0]), 1), "north": round(float(p[1]), 1), "jump": round(float(on[i]), 3)})
    found.sort(key=lambda f: -f["jump"])
    return {"by_line": stats, "found": found}


def survey(site_dir: Path) -> dict:
    import rasterio

    out = {}
    for name, files, (least, times) in (("height", ("dem_1m.tif",), HEIGHT), ("photograph", ("naip_1m.tif", "naip.tif"), COLOUR)):
        p = next((site_dir / f for f in files if (site_dir / f).exists()), None)
        if p is None:
            continue
        with rasterio.open(p) as d:
            lines = lines_of(site_dir, d.bounds)
        out[name] = look(p, lines, least, times)
    return out


def main() -> None:
    from .sitesdoc import DATA

    for slug in sys.argv[1:]:
        site_dir = DATA / "sites" / slug
        got = survey(site_dir)
        for name, r in got.items():
            for what, s in r["by_line"].items():
                print(f"{slug}: {name} across {what}: {s['seams']} of {s['stretches']} stretches jump (worst {s['worst']})")
            for f in r["found"][:12]:
                print(f"    {f['what']} {f['line']}: {f['jump']} at utm {f['east']}, {f['north']}")
        (site_dir / "seams.json").write_text(json.dumps(got, indent=1))


if __name__ == "__main__":
    main()
