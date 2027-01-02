"""piedmont_bake — a strip of real road and everything the public record knows about it.

    python -m piedmont_bake sites                      # photos in ext/ref-driving -> sites.json
    python -m piedmont_bake fetch <slug|all> [opts]    # build data/sites/<slug>/ for each site
    python -m piedmont_bake report [slug]              # one-screen summary of what was found
    python -m piedmont_bake areas <slug|all>           # seed data/sites/<slug>/adjustments.json

A site directory is the contract with the game side:

    site.json          the photo fix(es), the frame (UTM EPSG + origin), the road band bbox
    spine.geojson      the carriageway we drove, trimmed to ±half-length, WGS84 (game reads
                       spine_utm.json — same line, metres, plus per-way OSM tags by along-track m)
    osm.geojson        every tagged feature in the road band, raw tags
    crossings.json     ways crossing the spine, with OSM's over/under guess
    dem_1m.tif         bare-earth DEM, 1 m, site frame
    naip.tif           30 cm imagery, site frame
    lidar/             road_band.laz + dtm/dsm/chm/deck rasters at 1 m
    profile.json       along-track: road z, ground beside the road at 5 offsets, canopy at 5
                       offsets, and structures (bridge/overpass) measured from bridge-deck returns
    geology.json       Macrostrat units under the spine
    preview.png        imagery with the spine, crossings and structures drawn on
    manifest.json      what was fetched, from where, when
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import time
from pathlib import Path

# NO BLAS / OpenMP / GDAL THREAD POOLS, SET BEFORE numpy IS IMPORTED.
#
# The long offline stages fan out across processes (network_tiles.profile_many, and the per-tile
# export and pyramid pools) and the near-road cloud is 20+ GiB, so those pools must FORK to inherit
# it copy-on-write rather than pickle it per task. But forking a process that has a BLAS thread pool
# alive is a deadlock: the child inherits the pool's locks with no thread to release them, and parks
# on a futex the first time it touches BLAS. That is exactly how `dc-metro-take-2` wedged on
# 2026-10-05 (image cc45ba1e): ~120 OpenBLAS/GDAL threads in the parent, 32 idle forked children,
# load average 0.01, 124 of 384 GiB used — a lock, not work, and 2.5 h of silence in `profile_many`.
#
# One thread here costs nothing: the parallelism the bake cares about is the PROCESS pool, and the
# numeric stages are elementwise or KD-tree (not BLAS). `PIEDMONT_BLAS_THREADS` is the escape hatch
# for a workstation that wants a threaded BLAS and does not fork.
_blas = os.environ.get("PIEDMONT_BLAS_THREADS", "1").strip() or "1"
for _v in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "GDAL_NUM_THREADS"):
    os.environ.setdefault(_v, _blas)

import numpy as np  # noqa: E402  (must come after the thread pool is pinned)

from . import BakeFault  # noqa: E402

HERE = Path(__file__).resolve().parent.parent
# In the container these point at the mounted volume; in the devcontainer at data.
DATA = Path(os.environ.get("PIEDMONT_DATA", HERE.parent / "data"))
CACHE = DATA / "cache"
SITES = Path(os.environ.get("PIEDMONT_SITES", HERE / "sites.json"))
PHOTOS = Path(os.environ.get("PIEDMONT_PHOTOS", HERE.parent / "ext" / "ref-driving"))


def cmd_sites(_: argparse.Namespace) -> None:
    from . import sites

    sites.main(PHOTOS, SITES)



def _resolve_route(site: dict, half_width: float) -> dict:
    """A `route` site resolves to a network site (a `boundary` from its `refs`); others pass through.

    One place, so `fetch`, `plan`, `shard` and `finalize` all see the SAME resolved boundary. The
    resolution is cached in `<site>/route.json` (see `routes.resolve`), so a re-run does not query
    Overpass again.
    """
    if site.get("kind") != "route":
        return site
    from . import routes
    from .geo import Frame

    frame = Frame.at(site["lon"], site["lat"])
    out = DATA / "sites" / site["slug"]
    out.mkdir(parents=True, exist_ok=True)
    hw = float(site.get("half_width_m", half_width))
    return routes.resolve(site, frame, CACHE / "overpass", out, hw)


def _keep_provenance(previous: dict | None, fresh: dict) -> dict:
    """A cached re-fetch returns {"file", "cached": true}; keep the first run's source tiles and
    dates under it instead of losing them (terrain-and-data agent, 2026-09-21)."""
    if fresh.get("cached") and previous and not previous.get("cached"):
        return {**previous, "cached": True}
    if fresh.get("cached") and previous:
        return {**previous, **fresh}
    return fresh

def fetch_site(site: dict, half_length: float, half_width: float, lidar_half_width: float, skip: set[str]) -> None:
    from shapely.geometry import mapping

    from . import dem, geo, geology, lidar, naip, osm

    site = _resolve_route(site, half_width)
    if site.get("kind") == "network":  # cadre §6: one region of roads as one world (terrain-and-data agent)
        from . import network

        network.fetch_site(site, half_width, lidar_half_width, skip, DATA, CACHE)
        return
    slug = site["slug"]
    out = DATA / "sites" / slug
    out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    print(f"=== {slug}  ({site['lat']:.5f}, {site['lon']:.5f})")
    frame = geo.Frame.at(site["lon"], site["lat"])
    # a partial re-run (--skip ...) updates the manifest it finds rather than forgetting the rest
    manifest: dict = json.loads((out / "manifest.json").read_text()) if (out / "manifest.json").exists() else {}
    manifest |= {"slug": slug, "frame": {"epsg": frame.epsg, "origin": frame.origin}, "fetched": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "params": {"half_length_m": half_length, "half_width_m": half_width, "lidar_half_width_m": lidar_half_width, "horizon_radius_m": float(os.environ.get("PIEDMONT_HORIZON_M", "30000"))}}

    sp = osm.spine(site, frame, CACHE / "overpass", half_length, half_length + 800)
    line = sp["line"]
    print(f"  spine   {sp['ident']}  {sp['length_m']} m, photo at s={sp['photo_s']} (snap {sp['snap_distance_m']} m), {len(sp['segments'])} ways, {len(sp['siblings'])} sibling chains")
    road_band = line.buffer(half_width, cap_style="flat")
    lidar_road_band = line.buffer(lidar_half_width, cap_style="flat")
    bbox = geo.snap_bbox(road_band.bounds)
    xs, ys = np.array(line.coords)[:, 0], np.array(line.coords)[:, 1]
    lon, lat = frame.to_wgs(xs, ys)
    (out / "spine.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {**sp["ident"], "photo_s": sp["photo_s"]}, "geometry": {"type": "LineString", "coordinates": np.column_stack([lon, lat]).round(7).tolist()}}]}))
    (out / "spine_utm.json").write_text(json.dumps({"epsg": frame.epsg, "coords": np.array(line.coords).round(2).tolist(), "photo_s": sp["photo_s"], "segments": sp["segments"], "siblings": [{**s, "geometry": s["geometry"]} for s in sp["siblings"]]}))
    manifest["spine"] = {k: v for k, v in sp.items() if k not in ("line", "segments", "siblings")}

    feats = osm.features(road_band, frame, CACHE / "overpass")
    (out / "osm.geojson").write_text(json.dumps(feats))
    osm.write_context(feats, out)
    cross = osm.crossings(line, feats, sp["ident"], frame, sp["segments"])
    (out / "crossings.json").write_text(json.dumps(cross, indent=1))
    print(f"  osm     {len(feats['features'])} features, {len(cross)} crossings: " + ", ".join(f"{c['kind']}@{c['s']:.0f}m {c['relation']}" for c in cross[:12]))
    manifest["osm"] = {"features": len(feats["features"]), "crossings": len(cross)}

    site_json = {**site, "frame": manifest["frame"], "bbox_utm": bbox, "road_band": mapping(road_band), "ident": sp["ident"]}
    (out / "site.json").write_text(json.dumps(site_json))

    if "dem" not in skip:
        manifest["dem"] = _keep_provenance(manifest.get("dem"), dem.fetch_dem(frame, bbox, out / "dem_1m.tif", CACHE))
    if "naip" not in skip:
        manifest["naip"] = _keep_provenance(manifest.get("naip"), naip.fetch_naip(frame, bbox, out / "naip.tif", CACHE))
    if "horizon" not in skip:
        from . import horizon

        manifest["horizon"] = _keep_provenance(manifest.get("horizon"), horizon.fetch_horizon(frame, out / "horizon_30m.tif", CACHE, radius_m=a_radius(manifest)))
    if "geology" not in skip:
        g = geology.along_spine(line, frame, site, CACHE, out)
        (out / "geology.json").write_text(json.dumps(g, indent=1))
        print(f"  geology {len(g['units'])} units; named: {', '.join(g['named_formations'][:6])}")
        manifest["geology"] = {"units": len(g["units"]), "named_formations": g["named_formations"]}
    if "flora" not in skip:
        from . import flora as flora_mod

        f = flora_mod.along_spine(line, frame, site, road_band, CACHE, out)
        top = ", ".join(f"{c['name']} {100 * c['share']:.0f}%" for c in f["evt"]["classes"][:3])
        # `mix`, not `sp`: `sp` is the spine, and the lidar block below still reads sp["segments"]
        mix = ", ".join(f"{f['canopy']['ref'][s['key']]['common']} {100 * s['weight']:.0f}%" for s in f["canopy"]["species"][:4])
        print(f"  flora   {len(f['evt']['classes'])} EVT classes: {top}")
        print(f"          canopy ({f['canopy']['coverage'] * 100:.0f}% basal-area cover): {mix}")
        print(f"          ground: " + ", ".join(f"{g['key']} {100 * g['weight']:.0f}%" for g in f["ground"]["classes"][:5]) + f"; summer rain {f['climate']['summer_dry'] * 100:.1f}% of annual")
        manifest["flora"] = {"classes": len(f["evt"]["classes"]), "species": len(f["canopy"]["species"]), "coverage": f["canopy"]["coverage"], "source": f["evt"]["source"], "fetched": f["fetched"]}

    if "lidar" not in skip:
        ldir = out / "lidar"
        ldir.mkdir(exist_ok=True)
        lbbox = geo.snap_bbox(lidar_road_band.bounds)
        pts, meta = lidar.fetch_points(frame, lbbox, CACHE, clip=lidar_road_band)
        if (out / "dem_1m.tif").exists():
            f = lidar.check_units(pts, out / "dem_1m.tif")
            if f != 1.0:
                pts["z"] = pts["z"] * f
            meta["z_factor"] = f
        meta["classification"] = lidar.classification_quality(pts)
        r = lidar.rasters(pts, lbbox, frame, lidar_road_band, ldir)
        hw = {seg.get("tags", {}).get("highway", "") for seg in sp.get("segments", [])}
        major = bool(hw & {"motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link"})
        over_s = [c["s"] for c in cross if c.get("relation") == "over"]
        prof = lidar.profile(line, r["dtm"], r["chm"], r["transform"], r["pts"], major_road=major, crossings_over_s=over_s)
        (out / "profile.json").write_text(json.dumps(prof))
        cls = r["classes"]
        print(f"  lidar   {r['points_in_road_band']:,} pts in road band; ground {cls.get('ground', 0):,} veg {cls.get('veg_high', 0) + cls.get('veg_med', 0) + cls.get('veg_low', 0):,} building {cls.get('building', 0):,} bridge_deck {cls.get('bridge_deck', 0):,}")
        for st in prof["structures"]:
            print(f"  struct  {st['kind']:8s} s={st['s_start']:.0f}..{st['s_end']:.0f} m ({st['length_m']} m)  clearance={st['clearance_m']}  above_ground={st['height_above_ground_m']}")
        manifest["lidar"] = {**meta, "points_in_road_band": r["points_in_road_band"], "classes": cls, "rasters": r["rasters"], "structures": prof["structures"]}
    try:
        from . import preview

        preview.render(out)
    except Exception as exc:  # a preview is a courtesy, never the reason a fetch fails
        print(f"  preview failed: {exc}")
    manifest["seconds"] = round(time.time() - t0, 1)
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1, default=str))
    if "surface" not in skip:
        try:
            from . import surface

            sf = surface.measure(out)
            if sf:
                print(f"  surface {sf['summary']}")
                manifest["surface"] = sf["summary"]
        except Exception as exc:
            print(f"  surface failed: {exc}")
    try:
        from . import export

        ex = export.export_site(out)
        export.write_index(DATA / "sites")
        print(f"  web     {', '.join(ex['layers'])} ({ex['bytes'] / 2**20:.1f} MiB)")
    except BakeFault:
        raise  # measured wrong: the job fails, the world is not published
    except Exception as exc:
        print(f"  web export failed: {exc}")
    # written again: the surface summary is measured after the first write above
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1, default=str))
    print(f"  done    {manifest['seconds']} s -> {out}")


def a_radius(manifest: dict) -> float:
    return float(manifest.get("params", {}).get("horizon_radius_m", 30000.0))


def cmd_fetch(a: argparse.Namespace) -> None:
    sites = json.loads(SITES.read_text())
    wanted = sites if a.slug == "all" else [s for s in sites if s["slug"] == a.slug]
    if not wanted:
        sys.exit(f"no site {a.slug!r}; run `python -m piedmont_bake sites` and pick from: {[s['slug'] for s in sites]}")
    skip = set(filter(None, a.skip.split(",")))
    for s in wanted:
        fetch_site(s, a.half_length, a.half_width, a.lidar_half_width, skip)


def cmd_context(a: argparse.Namespace) -> None:
    """Write `context.json` from an existing `osm.geojson`.

    The viewer builds its junction lane facts and minimap roads from `context.json` now, not the
    raw extract. A site baked before it existed can be backfilled here without a rebake — the whole
    point is that a tab stops pulling 389 MB of raw OSM to draw a handful of lanes.
    """
    from . import osm

    if a.slug == "all":
        sites = sorted(d for d in (DATA / "sites").glob("*") if (d / "osm.geojson").exists())
    else:
        sites = [DATA / "sites" / a.slug]
    for d in sites:
        gj = d / "osm.geojson"
        if not gj.exists():
            print(f"  {d.name}: no osm.geojson, skipped")
            continue
        prov = osm.write_context(json.loads(gj.read_text()), d)
        ctx = d / "context.json"
        print(f"  {d.name}: lanes={prov['lanes']} crossings={prov['crossings']} roads={prov['roads']} -> {ctx.stat().st_size / 1e6:.1f} MB (osm.geojson {gj.stat().st_size / 1e6:.0f} MB)", flush=True)


def cmd_footprints(a: argparse.Namespace) -> None:
    """Add the building RELATIONS (everything with a courtyard) to a site baked without them.

    One small Overpass request over the site's own area and a rewrite of `osm.geojson`; run
    `export <slug>` after it. A fresh bake fetches them itself (osm.py `features`).
    """
    from shapely.geometry import shape as _shape

    from . import osm
    from .geo import Frame as _Frame

    d = DATA / "sites" / a.slug
    site = json.loads((d / "site.json").read_text())
    frame = _Frame(site["frame"]["epsg"], tuple(site["frame"]["origin"]))
    area = _shape(site.get("region") or site["road_band"]).convex_hull
    fc = json.loads((d / "osm.geojson").read_text())
    n = osm.add_relation_buildings(fc, osm._poly_filter(area, frame), CACHE)
    tmp = d / "osm.geojson.tmp"
    tmp.write_text(json.dumps(fc))
    tmp.replace(d / "osm.geojson")
    print(f"  {a.slug}: {n} building relations; now run `export {a.slug}`", flush=True)


def cmd_waterways(a: argparse.Namespace) -> None:
    """Measure the water of an exported world again and put it in place, without exporting the rest.

    The banks and lakes OSM maps as relations are fetched (a fresh bake does that itself, osm.py
    `features`), `water.json` is written anew, and it goes into the manifest or the vector tiles,
    wherever the world keeps it.
    """
    from shapely.geometry import shape as _shape

    from . import export, osm, water
    from .geo import Frame as _Frame

    slugs = [a.slug] if a.slug != "all" else sorted(d.name for d in (DATA / "sites").glob("*") if (d / "web" / "manifest.json").exists())
    if a.stage or a.install or a.restore:
        return _waterways_staged(a, slugs)
    for slug in slugs:
        d = DATA / "sites" / slug
        man = d / "web" / "manifest.json"
        site = json.loads((d / "site.json").read_text())
        frame = _Frame(site["frame"]["epsg"], tuple(site["frame"]["origin"]))
        area = _shape(site.get("region") or site["road_band"]).convex_hull
        fc = json.loads((d / "osm.geojson").read_text())
        n = osm.add_relation_water(fc, osm._poly_filter(area, frame), CACHE / "overpass")
        tmp = d / "osm.geojson.tmp"
        tmp.write_text(json.dumps(fc))
        tmp.replace(d / "osm.geojson")
        w = water.measure(d, CACHE)
        if not w:
            print(f"  {slug}: no ground to measure water on, left alone", flush=True)
            continue
        out = json.loads(man.read_text())
        out["water"] = export._enu_water(frame, w, *site["frame"]["origin"])
        tmp = man.with_name("manifest.json.tmp")
        tmp.write_text(json.dumps(out, separators=(",", ":")))
        tmp.replace(man)
        if (out.get("vt") or {}).get("cells"):
            cmd_vectors(argparse.Namespace(slug=slug, force=False))
        banked = sum(1 for ln in w["lines"] if ln["pts"] and len(ln["pts"][0]) > 3)
        print(f"  {slug}: {n} pieces of water from relations; {w['summary']['lines']} lines, {banked} of them from bank to bank, {w['summary']['areas']} areas", flush=True)


def _waterways_staged(a: argparse.Namespace, slugs: list[str]) -> None:
    """`waterways --stage DIR` measures from what the world has and writes to DIR/<slug>, touching nothing else;
    `--install DIR` puts that into the world, keeping what was there in DIR/<slug>/was-<time>; `--restore DIR`
    puts the last one kept back. Each changes the water and nothing else."""
    import time

    from . import export, water, write_atomic
    from .geo import Frame as _Frame

    top = Path(a.stage or a.install or a.restore).resolve()
    for slug in slugs:
        d, keep = DATA / "sites" / slug, top / slug
        if a.stage:
            keep.mkdir(parents=True, exist_ok=True)
            site = json.loads((d / "site.json").read_text())
            t0 = time.time()
            w = water.measure(d, Path(a.cache) if a.cache else CACHE, keep)
            if not w:
                print(f"  {slug}: no ground to measure water on, left alone", flush=True)
                continue
            enu = export._enu_water(_Frame(site["frame"]["epsg"], tuple(site["frame"]["origin"])), w, *site["frame"]["origin"])
            write_atomic(keep / "water.enu.json", json.dumps(enu, separators=(",", ":")))
            beds = [ln["bed"] for ln in w["lines"] if ln.get("bed")]
            print(f"  {slug}: {w['summary']['lines']} lines, {w['summary']['length_m'] / 1000:.0f} km, {len(beds)} with a measured channel ({', '.join(f'{beds.count(b)} {b}' for b in sorted(set(beds)))}), {time.time() - t0:.0f} s, {(keep / 'water.enu.json').stat().st_size / 1e6:.1f} MB", flush=True)
            continue
        if a.restore:
            old = sorted(keep.glob("was-*"))
            if not old:
                print(f"  {slug}: nothing kept in {keep}", flush=True)
                continue
            src = old[-1]
        else:
            src = keep
            if not (src / "water.enu.json").exists():
                print(f"  {slug}: nothing staged in {keep}", flush=True)
                continue
        # what is there now is kept first, and only then written over
        was = keep / f"was-{time.strftime('%Y%m%d-%H%M%S')}" if a.install else None
        if was:
            was.mkdir(parents=True)
            if (d / "water.json").exists():
                write_atomic(was / "water.json", (d / "water.json").read_bytes())
            write_atomic(was / "water.enu.json", json.dumps(water.held(d / "web"), separators=(",", ":")))
        water.put(d / "web", json.loads((src / "water.enu.json").read_text()))
        if (src / "water.json").exists():
            write_atomic(d / "water.json", (src / "water.json").read_bytes())
        print(f"  {slug}: water of {src} is in" + (f"; what was there is in {was}" if was else ""), flush=True)


def cmd_vectors(a: argparse.Namespace) -> None:
    """Split the heavy spatial arrays out of an already-exported manifest into per-1 km vector tiles.

    A backfill for a world exported before `export._vector_tiles` grew each array — identical output
    to what a fresh `export_site` writes, so the viewer stops parsing them at load without a full
    rebake. It also upgrades a world tiled by an earlier, buildings-only backfill: the footprints are
    read back out of the existing tiles and re-tiled beside the furniture. Sites already on the
    current `vt.cells` schema, or small enough to stay inline, are skipped.

    It ALSO writes the coarse vector LODs (`vtiles.write_levels`) beside `vt/0` when the site carries
    a raster pyramid, exactly as a fresh `export_site` does — so a world baked before the LODs grew
    gains its overview bundle here, and one from before the ponds were in it gains those. `--force` re-tiles a site below the inline threshold, for the case
    where the coarse bundle is what is wanted.
    """
    from . import export, powerdoc, vtiles

    if a.slug == "all":
        sites = sorted(d for d in (DATA / "sites").glob("*") if (d / "web" / "manifest.json").exists())
    else:
        sites = [DATA / "sites" / a.slug]
    for d in sites:
        man = d / "web" / "manifest.json"
        if not man.exists():
            print(f"  {d.name}: no web/manifest.json, skipped")
            continue
        out = json.loads(man.read_text())
        vt = out.get("vt") or {}
        web = d / "web"
        # Reassemble whatever is already in tiles, then overlay the arrays still inline. A tree on
        # the buildings-only schema has footprints in tiles and furniture inline; a tree on the
        # current schema has both in tiles and nothing inline. `_load_tiled` is the one reader.
        arrays = export._load_tiled(web, vt) if vt.get("dir") else {}
        for name in export.TILED_ACTIVE:
            if name in export.TILED_NESTED:
                node = out.get(name)
                if node:
                    merged = arrays.setdefault(name, {})
                    for leaf in export.TILED_NESTED[name]:
                        if node.get(leaf):
                            merged[leaf] = node[leaf]
            else:
                inline = out.get(name)
                if inline:
                    arrays[name] = inline
        # Only the arrays the viewer streams today go back into tiles. An earlier run may have tiled
        # a broader set (this bug once shipped `water`/`landuse`/`pois` into the tiles while leaving
        # them inline); dropping them here re-tiles to exactly `TILED_ACTIVE` and stops the duplicate.
        arrays = {k: v for k, v in arrays.items() if k in export.TILED_ACTIVE}
        # a map from before the lines knew their towers learns them here, tiled or not
        if arrays.get("power"):
            arrays["power"] = powerdoc.hang(arrays["power"])
            if out.get("power"):
                out["power"] = {**out["power"], **arrays["power"]}
                man.write_text(json.dumps(out, separators=(",", ":")))
        # The coarse LODs come off the FULL arrays (before the threshold), so a site small enough to
        # keep its arrays inline still gets an overview bundle if it has a pyramid to key to.
        pyr = (out.get("layers") or {}).get("pyramid") or {}
        levels = {}
        if pyr.get("zmin") is not None and pyr.get("zmax") is not None:
            try:
                levels = vtiles.write_levels(web, arrays, pyr["zmin"], pyr["zmax"], vt.get("size_m", 1000.0))
            except Exception as exc:
                print(f"  {d.name}: coarse LODs SKIPPED: {exc.__class__.__name__}: {exc}")
        bs = arrays.get("buildings") or []
        if len(bs) < export.VECTOR_TILE_MIN and not getattr(a, "force", False):
            if levels:
                out["vt"] = {**vt, "size_m": vt.get("size_m", 1000.0), "dir": vt.get("dir", "vt/0"), "levels": levels}
                man.write_text(json.dumps(out, separators=(",", ":")))
                print(f"  {d.name}: {len(bs)} footprints left inline, {len(levels)} coarse levels written", flush=True)
            else:
                print(f"  {d.name}: {len(bs)} footprints, below the tiling threshold, left inline")
            continue
        out["vt"] = export._vector_tiles(web, arrays)
        if levels:
            out["vt"]["levels"] = levels
        export._empty_tiled(out)
        man.write_text(json.dumps(out, separators=(",", ":")))
        c = out["vt"]["counts"]
        lod = f", vt.levels z{'/'.join(sorted(levels, key=int))}" if levels else ""
        print(f"  {d.name}: {len(out['vt']['cells'])} tiles / {c.get('buildings', 0)} footprints, {c.get('sidewalks', 0)} walks{lod} -> {man.stat().st_size / 1e6:.1f} MB manifest", flush=True)


def cmd_plan(a: argparse.Namespace) -> None:
    """STEP 1 of a sharded bake: run the cheap global stages once and write `plan/shards.json`.

    This is the part of `fetch_site` that must NOT be per-shard — `roads()`, `dead_ends()` and the
    `write_vectors()` artifacts (`site.json`, `spine_utm.json`, `osm.geojson`, `crossings.json`) are
    properties of the whole network. Doing them once, in one small Job, is what lets every shard be
    a self-contained block with no shared mutable state.
    """
    from . import naip, network, shards
    from .geo import Frame

    sites = json.loads(SITES.read_text())
    wanted = sites if a.slug == "all" else [s for s in sites if s["slug"] == a.slug]
    if not wanted:
        sys.exit(f"no site {a.slug!r}")
    for site in wanted:
        site = _resolve_route(site, a.half_width)
        slug = site["slug"]
        out = DATA / "sites" / slug
        out.mkdir(parents=True, exist_ok=True)
        frame = Frame.at(site["lon"], site["lat"])
        R = network.roads(site, frame, CACHE / "overpass")
        print(f"  roads   {network.summary(R)}", flush=True)
        network.dead_ends(R["chains"], frame, CACHE / "overpass", float(site.get("radius_m", 9000)), site["lat"], site["lon"], clip=network.selection_polygon(site, frame))
        V = network.write_vectors(site, frame, R, out, a.half_width, CACHE / "overpass")
        tc = network.write_tilesets(out, frame, R, tuple(V["bbox"]))
        print(f"  tileset {tc['tilesets']} tile-sets: {tc['owned']} owned segments, {tc['context']} in halos", flush=True)
        plan = shards.build_plan(slug, tuple(V["bbox"]), R["chains"], R["primary"], max_side_m=a.max_side, max_shards=a.max_shards)
        # ONE SOURCE OF PHOTOGRAPHS FOR THE WHOLE WORLD. Alone, a block whose archive stumbled went on
        # with the other source, whose mosaic is of other years: tiles of another colour in the middle
        # of a world. Where the archive has a year for all of it, a block waits for it or fails.
        policy = naip.year_policy(frame, tuple(V["bbox"]))
        if naip.source_choice() == "auto" and policy is not None and policy.year is not None:
            plan["naip_source"] = "pc"
        shards.write_plan(out, plan)
        counts = [len(plan["tiles"][str(i)]) for i in range(plan["n"])]
        chains = [0] * plan["n"]
        for bi in plan["chains"].values():
            chains[bi] += 1
        w = plan["bbox"][2] - plan["bbox"][0]
        h = plan["bbox"][3] - plan["bbox"][1]
        print(f"  plan    {plan['n']} shards over {w / 1000:.1f} × {h / 1000:.1f} km -> {out / 'plan' / 'shards.json'}")
        for i, b in enumerate(plan["blocks"]):
            bw = b["bbox"][2] - b["bbox"][0]
            bh = b["bbox"][3] - b["bbox"][1]
            print(f"    shard {i:2d}  {bw / 1000:4.1f} × {bh / 1000:4.1f} km  tiles {counts[i]:3d}  chains {chains[i]:5d}")


def cmd_shard(a: argparse.Namespace) -> None:
    """STEP 2 of a sharded bake: the area stages for ONE block, into `sites/<slug>/shards/<i>/`."""
    from . import network, shards

    sites = json.loads(SITES.read_text())
    wanted = [s for s in sites if s["slug"] == a.slug]
    if not wanted:
        sys.exit(f"no site {a.slug!r}")
    source = (shards.read_plan(DATA / "sites" / a.slug) or {}).get("naip_source")
    if source:
        os.environ.setdefault("PIEDMONT_NAIP_SOURCE", source)
    skip = set(filter(None, a.skip.split(",")))
    network.fetch_shard(_resolve_route(wanted[0], a.half_width), a.index, a.half_width, a.lidar_half_width, skip, DATA, CACHE)


def cmd_world(a: argparse.Namespace) -> None:
    """A whole world from its entry in sites.json, in one command: plan, every block, finalize.

    Each step is a process of its own, so what a block took of the memory is given back. A block that is done is not done
    again when the command is repeated, unless the plan is another or `--fresh` is given. One that fails ends the bake
    before finalize, which would otherwise make a map with a hole in it.
    """
    import hashlib
    import subprocess
    from concurrent.futures import ThreadPoolExecutor

    from . import shards

    site = next((s for s in json.loads(SITES.read_text()) if s["slug"] == a.slug), None)
    if site is None:
        sys.exit(f"no site {a.slug!r} in {SITES}")
    out = DATA / "sites" / a.slug
    marks = out / "plan" / "done"
    run = lambda *args: subprocess.run([sys.executable, "-u", "-m", "piedmont_bake", *map(str, args)]).returncode
    key = hashlib.sha256(json.dumps([site, a.max_side, a.max_shards], sort_keys=True).encode()).hexdigest()[:16]
    if a.fresh or not (marks / f"plan-{key}").exists() or shards.read_plan(out) is None:
        if run("plan", a.slug, "--max-side", a.max_side, "--max-shards", a.max_shards):
            sys.exit("plan failed")
        marks.mkdir(parents=True, exist_ok=True)
        for old in marks.iterdir():
            old.unlink()
        (marks / f"plan-{key}").touch()
    n = shards.read_plan(out)["n"]
    if a.plan_only:
        return

    def block(i: int) -> int | None:
        if (marks / str(i)).exists():
            print(f"block {i + 1} of {n}: done before", flush=True)
            return None
        print(f"block {i + 1} of {n}", flush=True)
        if run("shard", a.slug, i, *(["--skip", a.skip] if a.skip else [])):
            return i
        (marks / str(i)).touch()
        return None

    with ThreadPoolExecutor(max(1, a.at_once)) as pool:
        bad = [i for i in pool.map(block, range(n)) if i is not None]
    if bad:
        sys.exit(f"blocks {bad} failed; the same command goes on from there")
    if run("finalize", a.slug, *([] if a.keep else ["--prune"])):
        sys.exit("finalize failed; the same command tries it again")
    if not a.keep:
        # (the blocks are gone, so nothing may be taken for done the next time)
        for old in marks.iterdir():
            old.unlink()
    print(f"{a.slug}: {out / 'web'}")


def cmd_finalize(a: argparse.Namespace) -> None:
    """STEP 3 of a sharded bake: union the shards' tiles/pyramid/vectors, stitch the primary, export.

    The parent site directory already holds the global artifacts the plan step wrote; this merges
    the per-shard trees into it, then runs the SAME `export.export_site` a single bake runs, so a
    sharded world and an unsharded one produce byte-identical manifests and web trees.
    """
    from . import export, shards

    slug = a.slug
    site_dir = DATA / "sites" / slug
    plan = shards.read_plan(site_dir)
    if plan is None:
        sys.exit(f"no plan for {slug!r}; run `piedmont_bake plan {slug}` first")
    parts = [shards.shard_dir(site_dir, i) for i in range(plan["n"])]
    present = [p for p in parts if p.exists()]
    if not present:
        sys.exit(f"no shard directories under {site_dir / 'shards'}")

    # The shards wrote `dem_1m.tif`/`naip_1m.tif`/`horizon_30m.tif` per BLOCK; the merged
    # `sites/<slug>/` needs the whole region's for `export_tiles`/`pyramid.bake`/`overview` — the
    # finalizer's job. Mosaic the shards' files with a VRT (instant, offline) rather than re-fetch:
    # `naip_tiled` keys on the call bbox, so a global fetch would redownload every tile the shards
    # already have. `lidar/` comes from the shards merged, but each shard's VRT names only its own
    # tiles: rebuild over the union or the merged world silently shrinks to one block.
    from shapely.geometry import box as _box

    from . import dem, horizon, network_tiles
    from .geo import Frame as _Frame

    site = json.loads((site_dir / "site.json").read_text())
    frame = _Frame(site["frame"]["epsg"], tuple(site["frame"]["origin"]))
    bbox = tuple(site["bbox_utm"])
    for name in ("dem_1m.tif", "naip_1m.tif", "horizon_30m.tif"):
        if (site_dir / name).exists():
            continue
        n = shards.mosaic_shard_raster(site_dir, present, name)
        if n:
            print(f"  mosaic  {name} from {n} shards", flush=True)
            continue
        if name == "dem_1m.tif":
            dem.fetch_dem(frame, bbox, site_dir / name, CACHE)
            print("  dem     global mosaic for the merged world", flush=True)
        elif name == "naip_1m.tif":
            network_tiles.naip_tiled(frame, bbox, _box(*bbox), site_dir / name, CACHE, res=network_tiles.NAIP_RES_M)
            print("  naip    global mosaic for the merged world", flush=True)
        else:
            horizon.fetch_horizon(frame, site_dir / name, CACHE, radius_m=30000.0)
            print("  horizon global horizon for the merged world", flush=True)

    # A world bake's canopy overview comes from the global model, which is an S3 stream; fetch it
    # once here rather than N times, and only if the lidar gave us no CHM of our own.
    if not (site_dir / "lidar" / "chm.tif").exists() and not (site_dir / "canopy_global.tif").exists():
        try:
            from . import canopy
            from .geo import Frame

            site = json.loads((site_dir / "site.json").read_text())
            frame = Frame(site["frame"]["epsg"], tuple(site["frame"]["origin"]))
            manifest = json.loads((site_dir / "manifest.json").read_text()) if (site_dir / "manifest.json").exists() else {}
            manifest["canopy"] = canopy.fetch_chm(frame, tuple(site["bbox_utm"]), site_dir / "canopy_global.tif", CACHE, res=2.0)
            (site_dir / "manifest.json").write_text(json.dumps(manifest, indent=1, default=str))
            print("  canopy  global CHM for the merged world")
        except Exception as exc:
            print(f"  canopy  global CHM unavailable: {exc}")

    # lidar by PLACE, the owner's copy of a seam tile first, and the primary's near-road cloud
    # from every block (shards.merge_lidar); the per-shard VRTs and markers are rebuilt below
    from shapely.geometry import LineString as _Line

    spine = json.loads((site_dir / "spine_utm.json").read_text()) if (site_dir / "spine_utm.json").exists() else None
    lm = shards.merge_lidar([(i, p) for i, p in enumerate(parts) if p.exists()], site_dir, plan, _Line(spine["coords"]) if spine and len(spine.get("coords") or []) > 1 else None)
    nt = lm["tiles"]
    print(f"  merge   lidar {lm['tiles']} tiles ({lm['seam_tiles']} on seams, {lm['filled_px']:,} px filled from a neighbour); primary near-road cloud {lm['near_points']:,} points", flush=True)
    nw = shards.merge_tree(present, site_dir, "web/tiles")
    npg = shards.merge_tree(present, site_dir, "web/pyr")
    nb = shards.merge_branches(present, site_dir)
    shards.merge_geology(present, site_dir)
    stitched = shards.stitch_profile(present, site_dir)
    print(f"  merge   {nt} lidar files, {nw} tiles, {npg} pyramid files, {nb} branches; primary {'stitched' if stitched else 'MISSING'}")
    # Every shard's `lidar/*.vrt` names only ITS OWN tiles, so the merge above leaves the merged
    # world with a VRT covering one block. Rebuild them over the union AFTER the tiles are merged
    # (doing it before mattered: it found no tiles and the world lost its point cloud).
    nv = shards.rebuild_lidar_vrts(site_dir)
    print(f"  merge   {nv} lidar VRTs rebuilt over the merged tiles")
    # Overview the merged rasters BEFORE anything downsamples them. `pyramid._sample` (coarse
    # tiles), `overview()` (8 m) and the canopy overview all read these VRTs decimated; without
    # overviews GDAL decodes every full-resolution pixel under each destination.
    ov = shards.add_overviews_all(site_dir)
    if ov:
        print(f"  ovr     {' '.join(f'{k}:{v}' for k, v in ov.items())}", flush=True)
    # surface.json is measured from the primary profile + rasters (a shard does not write it);
    # export_site reads it back for the manifest's `surface` block.
    try:
        from . import surface as _surface

        _sf = _surface.measure(site_dir)
        if _sf:
            print(f"  surface {_sf['summary']}", flush=True)
    except Exception as exc:
        print(f"  surface failed: {exc}")
    # The export decides tiles-vs-overview off `manifest["tiled"]`; a sharded world is always tiled.
    manifest = json.loads((site_dir / "manifest.json").read_text()) if (site_dir / "manifest.json").exists() else {}
    manifest["tiled"] = True
    (site_dir / "manifest.json").write_text(json.dumps(manifest, indent=1, default=str))
    ex = export.export_site(site_dir)
    export.write_index(DATA / "sites")
    print(f"  web     {', '.join(ex['layers'])} ({ex['bytes'] / 2**20:.1f} MiB) -> {site_dir / 'web'}")
    if a.prune:
        r = shards.prune_intermediates(site_dir, all=a.prune_all)
        print(f"  prune   freed {r['bytes'] / 2**30:.2f} GiB ({r['files']} files): {', '.join(r['removed']) or 'nothing'}")


def cmd_prune(a: argparse.Namespace) -> None:
    """Drop a finished bake's intermediates to reclaim the volume (see `shards.prune_intermediates`).

    Run it after a world is verified in the viewer: the manifest references only `web/`, so the
    shard trees, the merged point cloud and the mosaic overviews are dead weight. A sharded
    `finalize` does this itself when passed `--prune`.
    """
    from . import shards

    n, total = 0, 0
    for d in _sites(a.slug):
        n += 1
        r = shards.prune_intermediates(d, all=a.all, dry_run=a.dry_run)
        verb = "would free" if a.dry_run else "freed"
        detail = f": {', '.join(r['removed'])}" if r["removed"] else ""
        print(f"{d.name:24s} {verb} {r['bytes'] / 2**30:.2f} GiB ({r['files']} files){detail}")
        total += r["bytes"]
    if not n:
        sys.exit(f"no site matched {a.slug!r}")
    print(f"{'would free' if a.dry_run else 'freed'} {total / 2**30:.2f} GiB in total")


def cmd_report(a: argparse.Namespace) -> None:
    for d in sorted((DATA / "sites").glob("*")):
        m = d / "manifest.json"
        if not m.exists():
            continue
        j = json.loads(m.read_text())
        sp = j.get("spine", {})
        li = j.get("lidar", {})
        print(f"{j['slug']:24s} {sp.get('ident')} {sp.get('length_m')} m  osm {j.get('osm', {}).get('features')}  lidar {li.get('points_in_road_band', 0):,} pts  structures {len(li.get('structures', []))}  geology {j.get('geology', {}).get('named_formations')}")


def _sites(slug: str):
    for d in sorted((DATA / "sites").glob("*")):
        if (d / "site.json").exists() and (slug == "all" or d.name == slug):
            yield d


def cmd_export(a: argparse.Namespace) -> None:
    """
    Re-write web/ for one site or all of them.

    By default this writes straight into the live tree, which is fine on a laptop and wrong for a
    pipeline something is serving from: a viewer that reloads mid-export gets a manifest that does
    not match the rasters beside it. `--staged` builds into `web.staging` instead and leaves the
    served tree untouched until `piedmont_bake promote` swaps it in. `--promote` does both.
    """
    from . import export, shards, surface, swap

    if a.keep_water:
        os.environ["PIEDMONT_KEEP_WATER"] = "1"
    staged = a.staged or a.promote
    touched = []
    for d in _sites(a.slug):
        if not (d / "surface.json").exists() or a.resurface:
            sf = surface.measure(d)
            if sf:
                print(f"{d.name:24s} surface {sf['summary']}")
        # A tiled site's dem/naip/lidar live as merged VRTs; the export downsamples them for the
        # pyramid, the 8 m overview and the canopy mask. Overviews first, or every such read decodes
        # full-resolution pixels (see shards.add_overviews).
        shards.add_overviews_all(d)
        live = Path(a.out) if a.out else d / "web"
        target = swap.staging_dir(live) if staged else live
        if staged and target.exists():
            shutil.rmtree(target)
        ex = export.export_site(d, target)
        where = f"  -> {target.name}" if target != live else ""
        print(f"{d.name:24s} {', '.join(ex['layers'])}  {ex['bytes'] / 2**20:.1f} MiB{where}")
        touched.append((d, live, target))

    if staged and a.promote:
        for d, live, target in touched:
            _promote(d.name, live, target, a.allow_missing)
    if not staged or a.promote:
        print(export.write_index(DATA / "sites"))
    elif staged:
        print(f"{len(touched)} staged, nothing live yet — `piedmont_bake promote {a.slug}` to swap")


def _promote(name: str, live: Path, staged: Path, allow_missing: bool) -> bool:
    from . import swap

    gone = swap.missing_from(staged, live)
    if gone and not allow_missing:
        print(f"{name:24s} REFUSED: {len(gone)} file(s) in the live tree are absent from the staged one")
        for g in gone[:8]:
            print(f"    {g}")
        if len(gone) > 8:
            print(f"    ... and {len(gone) - 8} more")
        print("    re-run the export, or pass --allow-missing if the layer is meant to be gone")
        return False
    how = swap.swap_dir(live, staged)
    note = "atomic" if how == "exchange" else "brief gap" if how == "rename" else "first publish"
    extra = f", {len(gone)} dropped" if gone else ""
    print(f"{name:24s} LIVE ({note}{extra}) — previous tree kept at {staged.name}")
    return True


def cmd_compare(a: argparse.Namespace) -> None:
    """What the live map holds and the staged one has not (compare.py)."""
    from . import compare

    lost = 0
    for d in _sites(a.slug):
        old, new = Path(a.old) if a.old else d / "web", Path(a.new) if a.new else d / "web.staging"
        if not (old / "manifest.json").exists() or not (new / "manifest.json").exists():
            print(f"{d.name}: nothing to compare")
            continue
        found = compare.compare(old, new)
        print(compare.table(d.name, found, a.show), flush=True)
        lost += sum(q["how"] != "fewer" for q in found)
    if lost:
        raise SystemExit(1)


def cmd_wires(a: argparse.Namespace) -> None:
    """Hang the power lines of exported maps on their towers anew (powerdoc.py), in place, and nothing else in them."""
    from . import powerdoc

    if a.web and a.slug == "all":
        sys.exit("--web is one map: name it")
    for d in _sites(a.slug):
        web = Path(a.web) if a.web else d / "web"
        if not (web / "manifest.json").exists():
            print(f"{d.name}: no map")
            continue
        was, now = powerdoc.again(web, write=not a.dry_run)
        print(f"{d.name}: {was} m on another line's wires -> {now} m{' (nothing written)' if a.dry_run else ''}", flush=True)


def cmd_promote(a: argparse.Namespace) -> None:
    """Swap a staged export into place. The old tree is kept, so `rollback` is the same swap."""
    from . import export

    n = 0
    for d in _sites(a.slug):
        live = d / "web"
        staged = live.with_name(live.name + ".staging")
        if not staged.is_dir():
            continue
        n += _promote(d.name, live, staged, a.allow_missing)
    if n:
        print(export.write_index(DATA / "sites"))
    print(f"{n} site(s) promoted")


def cmd_rebake(a: argparse.Namespace) -> None:
    """Export, look over against the live map, and with --promote put live what passes (rebake.py)."""
    from . import export, rebake

    def make(d: Path, into: Path) -> None:
        cmd_export(argparse.Namespace(slug=d.name, resurface=False, staged=True, promote=False, keep_water=not a.measure_water, out=None, allow_missing=False))

    sites = [d for d in _sites(a.slug)]
    if not sites:
        sys.exit(f"no map {a.slug}")
    held = rebake.run(sites, make, (lambda name, live, staged: _promote(name, live, staged, a.anyway)) if a.promote else None, a.anyway, a.check)
    if a.promote and len(held) < len(sites):
        print(export.write_index(DATA / "sites"))
    if held:
        sys.exit(f"not passed: {', '.join(held)}")


def cmd_rollback(a: argparse.Namespace) -> None:
    """Undo a promote — the swap run a second time puts the previous tree back."""
    from . import export, swap

    n = 0
    for d in _sites(a.slug):
        live = d / "web"
        staged = live.with_name(live.name + ".staging")
        if not staged.is_dir():
            continue
        how = swap.swap_dir(live, staged)
        print(f"{d.name:24s} ROLLED BACK ({'atomic' if how == 'exchange' else 'brief gap'})")
        n += 1
    if n:
        print(export.write_index(DATA / "sites"))
    print(f"{n} site(s) rolled back")


def cmd_flora(a: argparse.Namespace) -> None:
    """Backfill flora.json onto sites that were baked before this layer existed."""
    from shapely.geometry import shape

    from . import flora as flora_mod
    from . import geo

    for d in sorted((DATA / "sites").glob("*")):
        if not (d / "site.json").exists() or (a.slug != "all" and d.name != a.slug):
            continue
        if (d / "flora.json").exists() and not a.overwrite:
            print(f"{d.name:24s} flora.json exists (--overwrite to redo)")
            continue
        site = json.loads((d / "site.json").read_text())
        frame = geo.Frame.at(site["lon"], site["lat"])
        t0 = time.time()
        # `region` is the WORLD on a site baked with world: true, and is the road band on
        # every other site -- so vegetation covers whatever that site decided its world is, and
        # trees stop being a function of how near a road you are (docs/dev/specs/PLAN-OPEN-WORLD.md).
        f = flora_mod.along_spine(None, frame, site, shape(site.get("region") or site["road_band"]), CACHE, d)
        top = ", ".join(f"{c['name']} {100 * c['share']:.0f}%" for c in f["evt"]["classes"][:3])
        sp = ", ".join(f"{f['canopy']['ref'][s['key']]['common']} {100 * s['weight']:.0f}%" for s in f["canopy"]["species"][:4])
        print(f"{d.name:24s} {time.time() - t0:5.0f}s  {len(f['evt']['classes'])} classes; {top}")
        print(f"{'':24s}        canopy ({f['canopy']['coverage'] * 100:.0f}% BA cover, {f['canopy']['rasters_with_data']}/{f['canopy']['rasters_here']} rasters): {sp}")
        print(f"{'':24s}        ground: " + ", ".join(f"{g['key']} {100 * g['weight']:.0f}%" for g in f["ground"]["classes"][:5]))
        # keep web/ in step without paying for a full re-export of the imagery and the height PNGs
        from . import export as export_mod

        export_mod.refresh_flora(d)


def cmd_areas(a: argparse.Namespace) -> None:
    from . import areas

    areas.main(DATA / "sites", a.slug, overwrite=a.overwrite, dry_run=a.dry_run)


def cmd_logos(a: argparse.Namespace) -> None:
    """Put the brands' logos on the signs of maps already baked: writes web/logos.* and nothing else."""
    from . import logos

    dirs = sorted(d for d in (DATA / "sites").glob("*") if (d / "web" / "manifest.json").exists()) if a.slug == "all" else [DATA / "sites" / a.slug]
    scope = a.scope or logos.scope_default()
    order = [x.strip() for x in a.sources.split(",")] if a.sources else None
    if order and not set(order) <= {"commons", "website", "logo.dev"}:
        sys.exit("--sources takes commons, website and logo.dev, separated by commas")
    cl = logos.client(CACHE, a.max, order, a.sites_max)
    if a.dry_run:
        logos.dry_run(dirs, cl, scope)
        return
    if a.out and len(dirs) != 1:
        sys.exit("--out takes one site")
    for d in dirs:
        print(d.name, flush=True)
        web = Path(a.out) if a.out else d / "web"
        web.mkdir(parents=True, exist_ok=True)
        logos.bake(d, web, cl, scope, a.only)


def cmd_outer(a: argparse.Namespace) -> None:
    """The ground past the edge of maps already baked (outer.py); a bake makes it too."""
    from . import outer

    cache = Path(a.cache) if a.cache else CACHE
    for d in _sites(a.slug):
        web = d / "web"
        if not (web / "manifest.json").exists():
            continue
        print(f"{d.name}", flush=True)
        if a.install:
            print(f"  outer   installed; what was there before is in {outer.install(Path(a.install) / d.name, web)}", flush=True)
            continue
        if a.remove:
            outer.record(web, None)
            shutil.rmtree(web / "outer", ignore_errors=True)
            continue
        out = Path(a.out) / d.name if a.out else web
        reach = a.reach * 1000 if a.reach is not None else outer.reach_from_env()
        block = outer.bake(d, web, json.loads((web / "manifest.json").read_text()), cache, reach, out)
        if a.out and block:
            (out / "outer.json").write_text(json.dumps(block, indent=1))
        elif not a.out:
            outer.record(web, block)


def cmd_nightsky(a: argparse.Namespace) -> None:
    """City light and haze over maps already baked: writes web/nightsky.json and nothing else."""
    from . import nightsky

    for d in sorted((DATA / "sites").glob("*")) if a.slug == "all" else [DATA / "sites" / a.slug]:
        if (d / "web" / "manifest.json").exists():
            print(d.name, flush=True)
            nightsky.bake(d / "web", CACHE)


def cmd_refresh(a: argparse.Namespace) -> None:
    """The measured layers (measured.py) for maps already baked: small files in web/, and nothing else is touched."""
    from . import measured

    maps = sorted((DATA / "sites").glob("*")) if a.slug == "all" else [DATA / "sites" / a.slug]
    maps = [d for d in maps if (d / "web" / "manifest.json").exists()]
    if not maps:
        raise SystemExit(f"no baked map {a.slug}")
    missed = []
    for d in maps:
        print(d.name, flush=True)
        missed += [f"{d.name}: {m}" for m in measured.add(d / "web", CACHE)]
    if missed:
        raise SystemExit("could not get " + ", ".join(missed))


def cmd_levels(a: argparse.Namespace) -> None:
    """What is wrong with the levels of maps already baked: crossings, grades, joints, railings, tunnels. With --solve, of a copy with its levels put right."""
    from . import levelfit, levels

    maps = sorted((DATA / "sites").glob("*")) if a.slug == "all" else [DATA / "sites" / a.slug]
    maps = [d for d in maps if (d / "web" / "manifest.json").exists()]
    if not maps:
        raise SystemExit(f"no baked map {a.slug}")
    rows = {}
    for d in maps:
        web = levelfit.onto_copy(d, Path(a.solve) / d.name) if a.solve else None
        rows[d.name] = levels.audit(d, Path(a.out) if a.out else None, web)
        if len(maps) == 1:
            for kind, found in rows[d.name]["found"].items():
                for q in found[: a.show]:
                    print(f"  {kind:9} {q['size']:7.2f}  at {q['at'][0]:.0f}, {q['at'][1]:.0f}  {' x '.join(q['of'])}")
        else:
            print(f"  {d.name}", flush=True)
    print(levels.table(rows), flush=True)


def cmd_bridges(a: argparse.Namespace) -> None:
    """What every bridge stands over, for maps already baked: writes web/bridges.json (or --out DIR/<slug>/) and nothing else."""
    from . import bridgedoc

    maps = sorted((DATA / "sites").glob("*")) if a.slug == "all" else [DATA / "sites" / a.slug]
    maps = [d for d in maps if (d / "web" / "manifest.json").exists()]
    if not maps:
        raise SystemExit(f"no baked map {a.slug}")
    for d in maps:
        print(d.name, flush=True)
        bridgedoc.bake(d, out=Path(a.out) / d.name / "web" if a.out else None)


def cmd_places(a: argparse.Namespace) -> None:
    """Write the cities and towns of a baked map (web/places.json), without baking again."""
    from . import places

    maps = sorted((DATA / "sites").glob("*")) if a.slug == "all" else [DATA / "sites" / a.slug]
    maps = [d for d in maps if (d / "web" / "manifest.json").exists()]
    if not maps:
        raise SystemExit(f"no baked map {a.slug}")
    for d in maps:
        print(d.name, flush=True)
        places.bake(d, cache=CACHE)


def cmd_routes(a: argparse.Namespace) -> None:
    """All roads as one graph to find a way over, for maps already baked: writes web/roadgraph.bin (or --out DIR/<slug>/web/) and nothing else."""
    from . import roadgraph

    maps = sorted((DATA / "sites").glob("*")) if a.slug == "all" else [DATA / "sites" / a.slug]
    maps = [d for d in maps if (d / "web" / "manifest.json").exists()]
    if not maps:
        raise SystemExit(f"no baked map {a.slug}")
    failed = []
    for d in maps:
        print(d.name, flush=True)
        try:
            roadgraph.bake(d, out=Path(a.out) / d.name / "web" if a.out else None)
        except Exception as exc:
            failed.append(d.name)
            print(f"  routes  FAILED: {exc.__class__.__name__}: {exc}", flush=True)
    if failed:
        raise SystemExit(f"no road graph for {', '.join(failed)}")


def cmd_stunts(a: argparse.Namespace) -> None:
    """The list of the stunts the engine puts up by rule, for maps already baked: writes web/stunts-by-rule.json and nothing else."""
    from . import stunts

    maps = sorted((DATA / "sites").glob("*")) if a.slug == "all" else [DATA / "sites" / a.slug]
    maps = [d for d in maps if (d / "web" / "manifest.json").exists()]
    if not maps:
        raise SystemExit(f"no baked map {a.slug}")
    failed = []
    for d in maps:
        print(d.name, flush=True)
        if not stunts.bake(d / "web"):
            failed.append(d.name)
    if failed:
        raise SystemExit(f"no list of stunts for {', '.join(failed)}")


def cmd_publish(a: argparse.Namespace) -> None:
    from . import publish

    publish.sync(DATA / "sites", a.slug, a.prefix, dry_run=a.dry_run)


def main() -> None:
    from . import progress

    progress.install_timestamps()  # every bake line gets a UTC clock, so "how long on this stage?" is answerable
    p = argparse.ArgumentParser(prog="piedmont_bake")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("sites").set_defaults(fn=cmd_sites)
    f = sub.add_parser("fetch")
    f.add_argument("slug")
    f.add_argument("--half-length", type=float, default=3219.0, help="metres along the road each way from the photo (default 2 miles)")
    f.add_argument("--half-width", type=float, default=300.0, help="OSM/DEM/NAIP road band half-width, metres")
    f.add_argument("--lidar-half-width", type=float, default=200.0, help="point-cloud road band half-width, metres")
    f.add_argument("--skip", default="", help="comma list of dem,naip,lidar,geology,horizon,surface")
    f.set_defaults(fn=cmd_fetch)
    sub.add_parser("report").set_defaults(fn=cmd_report)
    ctx = sub.add_parser("context", help="write the compact context.json the viewer reads, from an existing osm.geojson")
    ctx.add_argument("slug", nargs="?", default="all")
    ctx.set_defaults(fn=cmd_context)
    fp = sub.add_parser("footprints", help="add the buildings OSM maps as relations (courtyards) to an existing site")
    fp.add_argument("slug")
    fp.set_defaults(fn=cmd_footprints)
    ww = sub.add_parser("waterways", help="fetch the river banks again and measure the water of an exported world anew, in place")
    ww.add_argument("slug", nargs="?", default="all")
    ww.add_argument("--stage", metavar="DIR", help="measure with what the world has and write to DIR/<slug> only")
    ww.add_argument("--install", metavar="DIR", help="put what was staged in DIR into the world; what was there is kept beside it")
    ww.add_argument("--restore", metavar="DIR", help="put back what the last --install from DIR replaced")
    ww.add_argument("--cache", metavar="DIR", help="with --stage: where the geology answers are kept, not the shared cache")
    ww.set_defaults(fn=cmd_waterways)
    vec = sub.add_parser("vectors", help="split the heavy spatial arrays out of an exported manifest into per-1 km vector tiles")
    vec.add_argument("slug", nargs="?", default="all")
    vec.add_argument("--force", action="store_true", help="re-tile even a site below the inline threshold")
    vec.set_defaults(fn=cmd_vectors)
    ex = sub.add_parser("export", help="(re)write web/ layers + sites/index.json for the viewer")
    ex.add_argument("slug", nargs="?", default="all")
    ex.add_argument("--resurface", action="store_true", help="re-measure surface.json even if present")
    ex.add_argument("--staged", action="store_true", help="build into web.staging and leave the served tree alone")
    ex.add_argument("--promote", action="store_true", help="build staged, then swap it live (implies --staged)")
    ex.add_argument("--keep-water", action="store_true", help="take the water from the site's water.json as it is, and do not measure it again")
    ex.add_argument("--out", help="write this ONE site's layers to an explicit directory instead of web/")
    ex.add_argument("--allow-missing", action="store_true", help="promote even if the staged tree drops files the live one has")
    ex.set_defaults(fn=cmd_export)
    cp = sub.add_parser("compare", help="name what the live map holds and its staged bake has not: layers, fields, files, ponds, roads; exit status 1 if something is lost")
    cp.add_argument("slug", nargs="?", default="all")
    cp.add_argument("--old", metavar="DIR", help="the web/ to go by, instead of the site's own")
    cp.add_argument("--new", metavar="DIR", help="the web/ to look at, instead of the site's web.staging")
    cp.add_argument("--show", type=int, default=5, help="how many of what is gone to name")
    cp.set_defaults(fn=cmd_compare)
    wi = sub.add_parser("wires", help="hang the power lines of an exported map on their towers anew, in place, without a full export")
    wi.add_argument("slug", nargs="?", default="all")
    wi.add_argument("--web", metavar="DIR", help="the web/ to change, instead of the site's own")
    wi.add_argument("--dry-run", action="store_true", help="only say how many metres hang on another line's wires, before and after")
    wi.set_defaults(fn=cmd_wires)
    pr = sub.add_parser("promote", help="swap a staged export live (atomic where the filesystem allows)")
    pr.add_argument("slug", nargs="?", default="all")
    pr.add_argument("--allow-missing", action="store_true")
    pr.set_defaults(fn=cmd_promote)
    rk = sub.add_parser("rebake", help="make baked maps anew with today's rules: export staged, wires, compare with the live map, levels audit; --promote puts live what passes")
    rk.add_argument("slug", help="one map, or all")
    rk.add_argument("--promote", action="store_true", help="put it live if nothing is lost and its levels are no worse; the one before is kept, for rollback")
    rk.add_argument("--check", action="store_true", help="do not export: look over the web.staging that is there")
    rk.add_argument("--anyway", action="store_true", help="let it pass although something is lost or worse")
    rk.add_argument("--measure-water", action="store_true", help="measure the water again too, instead of keeping the map's water.json")
    rk.set_defaults(fn=cmd_rebake)
    rb = sub.add_parser("rollback", help="put the previous tree back — the promote swap, run again")
    rb.add_argument("slug", nargs="?", default="all")
    rb.set_defaults(fn=cmd_rollback)
    fl = sub.add_parser("flora", help="fetch LANDFIRE EVT + FIA species + Daymet for baked sites")
    fl.add_argument("slug", nargs="?", default="all")
    fl.add_argument("--overwrite", action="store_true")
    fl.set_defaults(fn=cmd_flora)
    ar = sub.add_parser("areas", help="propose adjustment-area polygons into <site>/adjustments.json")
    ar.add_argument("slug", nargs="?", default="all")
    ar.add_argument("--overwrite", action="store_true", help="replace the file instead of appending missing ids")
    ar.add_argument("--dry-run", action="store_true")
    ar.set_defaults(fn=cmd_areas)
    lg = sub.add_parser("logos", help="fetch the known brands' logos and write web/logos.* (Commons, the brand's website, logo.dev with LOGO_DEV_SECRET_KEY)")
    lg.add_argument("slug", nargs="?", default="all")
    lg.add_argument("--dry-run", action="store_true", help="count the brands and the credits; asks logo.dev nothing")
    lg.add_argument("--max", type=int, help="most logo.dev requests this run (default $PIEDMONT_LOGO_MAX_REQUESTS or 100; 0: spend nothing)")
    lg.add_argument("--sources", help="who is asked, in order: commons,website,logo.dev (default $PIEDMONT_LOGO_SOURCES, or all three)")
    lg.add_argument("--sites-max", type=int, help="most brands to look for on Commons and their websites (default $PIEDMONT_LOGO_SITES_MAX or 600; 0: cache only)")
    lg.add_argument("--scope", choices=("brands", "all"), help="chains only (default), or also shops known by their own website")
    lg.add_argument("--only", help="ask for this one domain and no other")
    lg.add_argument("--out", help="write one site's files to this directory instead of its web/")
    lg.set_defaults(fn=cmd_logos)
    ou = sub.add_parser("outer", help="make the coarse ground past a map's edge, out to the haze: elevation and imagery, no OSM (web/outer)")
    ou.add_argument("slug", nargs="?", default="all")
    ou.add_argument("--reach", type=float, help="kilometres past the edge (default $PIEDMONT_OUTER_KM or 400; 0: none)")
    ou.add_argument("--out", help="write <DIR>/<slug>/ and leave the site alone")
    ou.add_argument("--install", metavar="DIR", help="put what --out wrote there into the site's web/, keeping the old manifest and tiles beside it")
    ou.add_argument("--remove", action="store_true", help="take the outer world out of the site again")
    ou.add_argument("--cache", help="keep what is fetched here instead of in the data directory's cache/")
    ou.set_defaults(fn=cmd_outer)
    ns = sub.add_parser("nightsky", help="measure the city light and the haze over a map and write web/nightsky.json (NASA, no key)")
    ns.add_argument("slug", nargs="?", default="all")
    ns.set_defaults(fn=cmd_nightsky)
    rf = sub.add_parser("refresh", help="add the measured layers (night sky, the year of grass and trees, climate, airfields) to maps already baked, without baking again")
    rf.add_argument("slug", nargs="?", default="all")
    rf.set_defaults(fn=cmd_refresh)
    bg = sub.add_parser("bridges", help="list what every bridge of a baked map stands over (web/bridges.json), without baking again")
    bg.add_argument("slug", nargs="?", default="all")
    bg.add_argument("--out", help="write to DIR/<slug>/web/ instead of the map's own web/")
    bg.set_defaults(fn=cmd_bridges)
    sr = sub.add_parser("stunts", help="write the list of all stunts the engine puts up on a baked map by rule (web/stunts-by-rule.json), without baking again")
    sr.add_argument("slug", help="a map, or all")
    sr.set_defaults(fn=cmd_stunts)
    pl = sub.add_parser("places", help="write the cities and towns of a baked map (web/places.json), without baking again")
    pl.add_argument("slug", nargs="?", default="all")
    pl.set_defaults(fn=cmd_places)
    rg = sub.add_parser("routes", help="write all roads of a baked map as one graph to find a way over (web/roadgraph.bin), without baking again")
    rg.add_argument("slug", nargs="?", default="all")
    rg.add_argument("--out", help="write to DIR/<slug>/web/ instead of the map's own web/")
    rg.set_defaults(fn=cmd_routes)
    lv = sub.add_parser("levels", help="list what is wrong with the levels of a baked map: crossings without room, wrong order, steep grades, steps at joints, railings between decks, buried roads, tunnels; reads only")
    lv.add_argument("slug", nargs="?", default="all")
    lv.add_argument("--out", help="write everything found to DIR/<slug>.json")
    lv.add_argument("--show", type=int, default=8, help="how many of each kind to print for one map")
    lv.add_argument("--solve", metavar="DIR", help="put the levels right first, on a copy in DIR/<slug>/, and go over that")
    lv.set_defaults(fn=cmd_levels)
    pub = sub.add_parser("publish", help="sync data/sites to an S3-compatible bucket (R2); env PIEDMONT_S3_* / AWS_*")
    pub.add_argument("slug", nargs="?", default="all")
    pub.add_argument("--prefix", default=os.environ.get("PIEDMONT_S3_PREFIX", "piedmont"))
    pub.add_argument("--dry-run", action="store_true")
    pub.set_defaults(fn=cmd_publish)
    pl = sub.add_parser("plan", help="sharded bake step 1: one global plan (<= 8 km blocks) for a large world")
    pl.add_argument("slug", nargs="?", default="all")
    pl.add_argument("--half-width", type=float, default=300.0, help="OSM/DEM/NAIP road band half-width, metres")
    pl.add_argument("--max-side", type=float, default=8000.0, help="maximum shard side, metres")
    pl.add_argument("--max-shards", type=int, default=16, help="cap on the number of shards")
    pl.set_defaults(fn=cmd_plan)
    sh = sub.add_parser("shard", help="sharded bake step 2: one block's area stages")
    sh.add_argument("slug")
    sh.add_argument("index", type=int)
    sh.add_argument("--half-width", type=float, default=300.0, help="OSM/DEM/NAIP road band half-width, metres")
    sh.add_argument("--lidar-half-width", type=float, default=200.0, help="point-cloud road band half-width, metres")
    sh.add_argument("--skip", default="", help="comma list of dem,naip,lidar,geology,horizon")
    sh.set_defaults(fn=cmd_shard)
    wo = sub.add_parser("world", help="a whole world in one command: plan, every block, finalize; goes on where it stopped")
    wo.add_argument("slug")
    wo.add_argument("--at-once", type=int, default=1, help="blocks side by side; each may take 15 to 50 GB of memory")
    wo.add_argument("--max-side", type=float, default=8000.0, help="maximum side of a block, metres; smaller needs less memory")
    wo.add_argument("--max-shards", type=int, default=36, help="cap on the number of blocks")
    wo.add_argument("--skip", default="", help="comma list of dem,naip,lidar,geology,horizon")
    wo.add_argument("--plan-only", action="store_true", help="only ask for the roads and say how many blocks there are")
    wo.add_argument("--keep", action="store_true", help="keep the intermediates")
    wo.add_argument("--fresh", action="store_true", help="do everything again")
    wo.set_defaults(fn=cmd_world)
    fn = sub.add_parser("finalize", help="sharded bake step 3: union the shards and export the world")
    fn.add_argument("slug")
    fn.add_argument("--prune", action="store_true", help="drop the intermediates once web/ is written")
    fn.add_argument("--prune-all", action="store_true", help="also drop the merged rasters (re-export inputs)")
    fn.set_defaults(fn=cmd_finalize)
    pr = sub.add_parser("prune", help="drop a finished bake's intermediates (shards/, lidar/, overviews)")
    pr.add_argument("slug", nargs="?", default="all")
    pr.add_argument("--all", action="store_true", help="also drop the merged rasters (re-export inputs)")
    pr.add_argument("--dry-run", action="store_true")
    pr.set_defaults(fn=cmd_prune)
    a = p.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
