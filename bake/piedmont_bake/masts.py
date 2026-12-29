"""Radio masts and cell towers: what stands there, and no tree in its place.

Rich, 2026-12-25, on Patuxent River Road: a cell tower had come out as a 200 ft maple. The canopy
model is "unclassified lidar returns above ground" (lidar.py), so anything thin and tall that the
survey caught is canopy: the lattice mast there reads 76 m in a stand of 22 m trees. Two rules:

  * a mast or a pylon the map knows clears the canopy it stands in (`clear`), and is written to
    `manifest.masts` with its height, for the viewer to build (world/masts.ts);
  * whatever else sticks far out of the trees about it, and is narrower than a crown, is not a tree
    either (`despike`): a bird, a wire, a crane, a mast nobody mapped. It is cut to the canopy about
    it. NOTHING is built from it: a spike says something is tall there, not what it is.

    python -m piedmont_bake.masts <site directory>      what is mapped, and the spikes nobody mapped
"""
from __future__ import annotations

import json
import os
from pathlib import Path

import numpy as np

#: nothing on this side of the country grows past this unless what is round it does too
TALL_M = 36.0
#: ... and a crown stands no further than this above the stand it is in
ABOVE_M = 10.0
#: narrower than this is not a crown at that height
CROWN_M = 9
#: ... nor is what covers less than this halfway up from the trees about it to its top
THIN_M2 = 45.0
#: how much ground each kind of mapped thing takes out of the canopy, metres from its middle
CLEAR_M = {"mast": 9.0, "pylon": 7.0}
#: a phone mast with no height anywhere: tall enough to see over the trees
PHONE_M = 45.0
# Written into `trees.tif`; raise it when a rule here changes, and every site's is made again. (Not this file's
# date: an edit during an export made every worker think its canopy out of date, all at once.)
RULES = "2"


def stand_height(c: np.ndarray, res: float, reach: float = 40.0) -> np.ndarray:
    """How tall the trees about each cell are: the 90th percentile of the canopy within `reach` metres."""
    from scipy import ndimage

    k = max(1, int(round(8.0 / res)))
    h, w = c.shape
    pad = np.pad(c, ((0, -h % k), (0, -w % k)), mode="edge")
    # the median of a block, so that a spike does not vote for itself
    blocks = np.median(pad.reshape(pad.shape[0] // k, k, pad.shape[1] // k, k), axis=(1, 3))
    size = 2 * max(1, int(round(reach / (k * res)))) + 1
    ref = ndimage.percentile_filter(blocks, 90, size=size, mode="nearest")
    return np.repeat(np.repeat(ref, k, 0), k, 1)[:h, :w]


def despike(c: np.ndarray, res: float = 1.0) -> tuple[np.ndarray, np.ndarray]:
    """The canopy with everything that is too tall and too thin to be a tree cut down to what is round it.

    Returns the canopy and the mask of the cells that were cut.
    """
    from scipy import ndimage

    if not (c > TALL_M).any():
        return c, np.zeros(c.shape, bool)
    size = max(3, int(round(CROWN_M / res)) | 1)
    # a crown is full of holes the survey looked straight down: they are closed first
    opened = np.minimum(c, ndimage.grey_opening(ndimage.grey_closing(c, size=(3, 3)), size=(size, size)))
    ref = np.maximum(opened, stand_height(c, res))
    seed = (c > TALL_M) & (c > ref + ABOVE_M)
    if not seed.any():
        return c, seed
    # A CROWN COVERS GROUND. Halfway from the trees about it to its own top a tree is still metres
    # across; a mast is a few cells. (Without this 190 ragged tulip poplars of crofton-world were cut.)
    r = max(1, int(round(7.0 / res)))
    lab, _ = ndimage.label(ndimage.binary_dilation(seed, iterations=max(1, int(round(3.0 / res)))))
    for i, sl in enumerate(ndimage.find_objects(lab)):
        on = (lab[sl] == i + 1) & seed[sl]
        v = np.where(on, c[sl], -1)
        y, x = (int(k) + o.start for k, o in zip(np.unravel_index(int(v.argmax()), v.shape), sl))
        about = c[max(0, y - r):y + r + 1, max(0, x - r):x + r + 1]
        if (about > (c[y, x] + ref[y, x]) / 2).sum() * res * res > THIN_M2:
            seed[sl][on] = False
    if not seed.any():
        return c, seed
    # the rest of the same thing: a lattice mast is hit all the way down
    near = ndimage.binary_dilation(seed, iterations=max(1, int(round(6.0 / res))))
    cut = near & (c > opened + 2.0)
    out = c.copy()
    out[cut] = opened[cut]
    return out, cut


def clear(c: np.ndarray, x0: float, y1: float, res: float, things: list[tuple[float, float, str]]) -> None:
    """Take the canopy off the ground each mapped thing stands on, in place. (x0, y1) is the raster's top left."""
    h, w = c.shape
    for x, y, kind in things:
        r = CLEAR_M[kind]
        c0, c1 = int((x - r - x0) / res), int((x + r - x0) / res) + 1
        r0, r1 = int((y1 - y - r) / res), int((y1 - y + r) / res) + 1
        if c1 <= 0 or r1 <= 0 or c0 >= w or r0 >= h:
            continue
        c0, r0 = max(0, c0), max(0, r0)
        jj, ii = np.meshgrid(np.arange(c0, min(w, c1)), np.arange(r0, min(h, r1)))
        on = np.hypot(x0 + (jj + 0.5) * res - x, y1 - (ii + 0.5) * res - y) <= r
        c[ii[on], jj[on]] = 0.0


def is_mast(p: dict) -> bool:
    """A thing that carries aerials. A water tower, a lookout, a bell tower and a floodlight are not."""
    if p.get("man_made") not in ("mast", "tower", "communications_tower") or p.get("building"):
        return False
    kind = p.get("tower:type")
    phone = any(str(k).startswith("communication:") and v == "yes" for k, v in p.items())
    return phone or kind == "communication" or p["man_made"] == "communications_tower" or (kind is None and p.get("tower:construction") in ("lattice", "monopole", "guyed_lattice", "guyed_tube", "guyed_mast"))


def height_of(tagged: float | None, top: float | None, around: float, phone: bool) -> tuple[float, str] | None:
    """A mast's height and how it is known: the map's, else the lidar's, else what one like it has.

    `top` is the highest return within a few metres and `around` the trees' own height near it. None
    when the survey looked at the spot and there is nothing standing there.
    """
    if tagged and 4 <= tagged <= 700:
        return float(tagged), "tag"
    if top is not None and top > max(12.0, around + 6.0):
        return float(top), "lidar"
    if top is not None and top < 6.0:
        return None
    return (PHONE_M if phone else max(24.0, around + 4.0)), "typical"


def features(site_dir: Path, frame, bbox) -> list[tuple[float, float, str, dict]]:
    """Every mapped mast and pylon in projected metres: (x, y, kind, tags)."""
    p = site_dir / "osm.geojson"
    if not p.exists():
        return []
    out = []
    for f in json.loads(p.read_text())["features"]:
        if f["geometry"]["type"] != "Point":
            continue
        t = f["properties"]
        kind = "mast" if is_mast(t) else "pylon" if t.get("power") == "tower" else None
        if kind is None:
            continue
        try:
            x, y = frame.from_wgs(*f["geometry"]["coordinates"][:2])
        except Exception:
            continue
        if bbox[0] <= x <= bbox[2] and bbox[1] <= y <= bbox[3]:
            out.append((float(x), float(y), kind, {**t, "id": f.get("id") or t.get("osm_id")}))
    return out


def _raster(d: Path, name: str):
    import rasterio

    for ext in ("vrt", "tif"):
        if (d / f"{name}.{ext}").exists():
            return rasterio.open(d / f"{name}.{ext}")
    return None


def mapped(site_dir: Path, frame, bbox) -> list[dict]:
    """The masts to build, in projected metres."""
    from rasterio.windows import from_bounds

    dsm, dtm, chm = (_raster(site_dir / "lidar", n) for n in ("dsm", "dtm", "chm"))
    out = []
    for x, y, kind, t in features(site_dir, frame, bbox):
        if kind != "mast":
            continue

        def read(ds, r):
            return ds.read(1, window=from_bounds(x - r, y - r, x + r, y + r, ds.transform), boundless=True, fill_value=-9999).astype(np.float64)

        top, around = None, 0.0
        if dsm is not None and dtm is not None:
            hi, lo = read(dsm, 6), read(dtm, 12)
            if (hi > -9000).any() and (lo > -9000).any():
                top = float(hi.max() - np.median(lo[lo > -9000]))
                if chm is not None:
                    c = read(chm, 30)
                    c = c[c > 3]
                    around = float(np.percentile(c, 90)) if len(c) > 60 else 0.0
        phone = any(str(k).startswith("communication:mobile") and v == "yes" for k, v in t.items()) or t.get("tower:construction") == "monopole"
        try:
            tagged = float(str(t.get("height", "")).rstrip("m ").strip())
        except ValueError:
            tagged = None
        got = height_of(tagged, top, around, phone)
        if got is None:
            continue
        made = t.get("tower:construction")
        out.append({"id": t["id"], "x": x, "y": y, "h_m": round(got[0], 1), "from": got[1], "phone": phone, **({"made": str(made)} if made else {})})
    for ds in (dsm, dtm, chm):
        if ds is not None:
            ds.close()
    return out


def trees(site_dir: Path) -> Path:
    """The site's lidar canopy with only trees in it, no masts and no bridges: `lidar/trees.tif`, written when it is out of date.

    Everything that hands canopy to the viewer (the tiles, the pyramid, the overview, a small site's
    one image) reads this and not `chm`, so a tower is taken out once. Without a lidar canopy it is
    a path that does not exist, as `chm`'s would be.
    """
    from . import bridges
    from .geo import Frame

    d = site_dir / "lidar"
    out = d / "trees.tif"
    ds = _raster(d, "chm")
    if ds is None:
        return out
    src = Path(ds.name)
    olds = [q for q in (src, site_dir / "osm.geojson") if q.exists()]
    import rasterio

    if out.exists() and out.stat().st_mtime >= max(q.stat().st_mtime for q in olds):
        with rasterio.open(out) as was:
            if was.tags().get("RULES") == RULES:
                ds.close()
                return out
    from rasterio.windows import Window

    site = json.loads((site_dir / "site.json").read_text())
    b = ds.bounds
    from rasterio.features import geometry_mask
    from rasterio.transform import from_origin
    from shapely import STRtree
    from shapely.geometry import box

    over: list = []  # bridges: a deck the survey did not label stands over the river like a wood
    things = []  # what the map names; a site with no map still loses its spikes
    if "frame" in site and (site_dir / "osm.geojson").exists():
        frame = Frame(site["frame"]["epsg"], tuple(site["frame"]["origin"]))
        things = [(x, y, k) for x, y, k, _ in features(site_dir, frame, (b.left, b.bottom, b.right, b.top))]
        over = bridges.decks(site_dir, frame)
    tree = STRtree(over)
    res, n, pad = float(ds.res[0]), 1024, 48
    prof = {"driver": "GTiff", "dtype": "float32", "count": 1, "width": ds.width, "height": ds.height, "crs": ds.crs, "transform": ds.transform,
            "tiled": True, "blockxsize": 512, "blockysize": 512, "compress": "deflate", "predictor": 3, "BIGTIFF": "IF_SAFER"}
    tmp = d / f"trees.{os.getpid()}.part.tif"  # a worker of its own may be here too: each its own file, the last in wins
    cut = 0
    with rasterio.open(tmp, "w", **prof) as dst:
        dst.update_tags(RULES=RULES)
        for r in range(0, ds.height, n):
            for q in range(0, ds.width, n):
                h, w = min(n, ds.height - r), min(n, ds.width - q)
                c = ds.read(1, window=Window(q - pad, r - pad, w + 2 * pad, h + 2 * pad), boundless=True, fill_value=0).astype(np.float32)
                c = np.nan_to_num(c, nan=0.0)
                c, m = despike(c, res)
                cut += int(m[pad:pad + h, pad:pad + w].sum())
                clear(c, ds.transform.c + (q - pad) * res, ds.transform.f - (r - pad) * res, res, things)
                x0, y1 = ds.transform.c + q * res, ds.transform.f - r * res
                under = [over[i] for i in tree.query(box(x0, y1 - h * res, x0 + w * res, y1), predicate="intersects")]
                if under:
                    on = geometry_mask(under, (h, w), from_origin(x0, y1, res, res), all_touched=True, invert=True)
                    c[pad:pad + h, pad:pad + w][on] = 0.0
                dst.write(c[pad:pad + h, pad:pad + w], 1, window=Window(q, r, w, h))
        dst.build_overviews([2, 4, 8, 16], rasterio.enums.Resampling.average)
    ds.close()
    tmp.replace(out)
    print(f"  canopy  {len(things)} masts and pylons and {len(over)} bridges cleared, {cut:,} cells of other spikes cut", flush=True)
    return out


def main() -> None:
    import argparse

    from scipy import ndimage

    from .geo import Frame

    a = argparse.ArgumentParser(prog="python -m piedmont_bake.masts")
    a.add_argument("site", type=Path)
    s = a.parse_args().site
    ds = _raster(s / "lidar", "chm")
    site = json.loads((s / "site.json").read_text())
    b = tuple(site["bbox_utm"])
    frame = Frame(site["frame"]["epsg"], tuple(site["frame"]["origin"]))
    made = mapped(s, frame, b)
    for m in made:
        print(f"mast {m['id']} {m['h_m']:6.1f} m ({m['from']}) {m.get('made', '-')}{' phone' if m['phone'] else ''}  at {m['x']:.0f} {m['y']:.0f}")
    known = np.array([(x, y) for x, y, _, _ in features(s, frame, b)] or [(0, 0)])
    n, cut, loose = 1000, 0, []
    for r in range(0, ds.height, n):
        for q in range(0, ds.width, n):
            from rasterio.windows import Window

            c = np.nan_to_num(ds.read(1, window=Window(q - 48, r - 48, n + 96, n + 96), boundless=True, fill_value=0))
            _, m = despike(c.astype(np.float32))
            lab, k = ndimage.label(m, np.ones((3, 3)))
            for i, sl in enumerate(ndimage.find_objects(lab)):
                on = lab[sl] == i + 1
                cy, cx = sl[0].start + int(np.argwhere(on)[:, 0].mean()), sl[1].start + int(np.argwhere(on)[:, 1].mean())
                if not (48 <= cy < n + 48 and 48 <= cx < n + 48) or c[sl][on].max() < TALL_M:
                    continue
                cut += 1
                x, y = ds.transform.c + q - 48 + cx, ds.transform.f - (r - 48 + cy)
                if on.sum() >= 12 and np.hypot(known[:, 0] - x, known[:, 1] - y).min() > 25:
                    loose.append((float(c[sl][on].max()), int(on.sum()), x, y))
    print(f"{len(made)} masts to build; {cut} spikes cut from the canopy, {len(loose)} of them as big as a mast with nothing mapped there")
    for top, area, x, y in sorted(loose, reverse=True):
        lon, lat = frame.to_wgs(x, y)
        print(f"  {top:4.0f} m, {area:3d} m2 at {lat:.5f} {lon:.5f}")


if __name__ == "__main__":
    main()
