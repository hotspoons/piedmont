"""Is this site safe to publish? One command, every invariant a consumer relies on.

    .venv/bin/python -m piedmont_bake.verify [slug ...]      # all sites when no slug is given

Written after three bugs in one evening that a viewer would have rendered perfectly:

  * a literal `NaN` in `web/manifest.json` from a VRT's nodata — `JSON.parse` refuses the WHOLE
    file, so one bad number is a site that does not exist;
  * branch profiles keyed by POSITIONAL chain ids, which shifted when the chain set changed, so 21
    of 39 roads carried another road's grade;
  * a re-profile that matched the old file by those ids and wrote records with no `id` at all,
    which then took the manifest's entire `branches` block down.

and two more found by the checks themselves once they existed: a published centreline that leaves
the real road on a switchback, and a published centreline SHORTER than the line every along-track
`s` is measured on, which displaces every structure and authored interval near the far end.

None of those is visible by looking at the thing. They are all visible in thirty lines of checking,
so the checking lives here and runs before anyone believes a bake.

Exit code is the number of sites with errors, so it drops straight into a shell `&&` chain.
"""
from __future__ import annotations

import json
import math
from pathlib import Path


def _finite(v) -> bool:
    return not isinstance(v, float) or math.isfinite(v)


def _walk(o, path: str, bad: list[str], depth: int = 0) -> None:
    """Every number in the tree is finite. Depth-limited: a manifest is wide, not deep."""
    if len(bad) > 20 or depth > 12:
        return
    if isinstance(o, dict):
        for k, v in o.items():
            _walk(v, f"{path}.{k}", bad, depth + 1)
    elif isinstance(o, list):
        for i, v in enumerate(o[:5000]):
            _walk(v, f"{path}[{i}]", bad, depth + 1)
    elif not _finite(o):
        bad.append(path)


def verify(site_dir: Path) -> dict:
    slug = site_dir.name
    errors: list[str] = []
    warnings: list[str] = []
    web = site_dir / "web" / "manifest.json"
    if not web.exists():
        return {"slug": slug, "errors": ["no web/manifest.json"], "warnings": [], "ok": False}
    raw = web.read_text()

    # 1. a browser must be able to read it at all
    for token in ("NaN", "Infinity", "-Infinity"):
        if f": {token}" in raw or f"{token}," in raw or f"[{token}" in raw:
            errors.append(f"literal {token} in the manifest: JSON.parse refuses the entire file")
            break
    try:
        m = json.loads(raw)
    except Exception as exc:
        return {"slug": slug, "errors": errors + [f"unparseable: {exc}"], "warnings": [], "ok": False}
    nonfinite: list[str] = []
    _walk(m, "", nonfinite)
    if nonfinite:
        errors.append(f"{len(nonfinite)} non-finite number(s), first at {nonfinite[0]}")

    # 2. the bake that produced it actually finished
    if not (site_dir / "manifest.json").exists():
        errors.append("web/ was exported but manifest.json is absent: this is a partial bake and will load with no trees or structures")

    # 3. the layers it claims exist on disk
    layers = m.get("layers") or {}
    if not layers:
        errors.append("no layers at all")
    for name, L in layers.items():
        if name == "tiles":
            tdir = site_dir / "web" / (L.get("dir") or "tiles/0")
            # the dem/chm rasters moved INSIDE the per-tile pack (format "pack-1"); only a bake
            # older than that still writes loose <x>_<y>.dem.png beside it
            packed = L.get("format") == "pack-1"
            def _has(t):
                stem = tdir / f"{t['x']}_{t['y']}"
                return stem.with_suffix(".pack").exists() if packed else stem.with_suffix(".dem.png").exists()

            missing = [f"{t['x']}_{t['y']}" for t in L.get("list", []) if not _has(t)]
            if missing:
                errors.append(f"{len(missing)} tile(s) listed with no {'pack' if packed else 'dem.png'} on disk, e.g. {missing[0]}")
            noz = [t for t in L.get("list", []) if not (t.get("dem") or {}).get("zscale")]
            if noz:
                errors.append(f"{len(noz)} tile(s) with no dem.zmin/zscale: heights cannot be decoded")
            if not L.get("list"):
                errors.append("layers.tiles has an empty list")
        elif isinstance(L, dict) and L.get("file") and not (site_dir / "web" / L["file"]).exists():
            errors.append(f"layer {name} names {L['file']}, which is not on disk")

    # 4. a network's roads are keyed consistently, and every road is a road
    if m.get("network"):
        branches = m.get("branches") or []
        ids = [b.get("id") for b in branches]
        if any(i is None for i in ids):
            errors.append(f"{sum(1 for i in ids if i is None)} branch(es) with no id")
        if len(ids) != len(set(ids)):
            errors.append("duplicate branch ids: profiles cannot be attributed")
        sp = site_dir / "spine_utm.json"
        if sp.exists():
            spine = json.loads(sp.read_text())
            sib = {s.get("id"): s.get("ident") for s in spine.get("siblings", [])}
            mism = [(b.get("id"), b.get("ident"), sib.get(b.get("id"))) for b in branches if b.get("id") in sib and b.get("ident") != sib[b.get("id")]]
            if mism:
                errors.append(f"{len(mism)} branch(es) whose ident disagrees with spine_utm.json, e.g. {mism[0]} — a profile is on the wrong road")
            dropped = [i for i in sib if i not in set(ids)]
            if dropped:
                warnings.append(f"{len(dropped)} road(s) in spine_utm.json are not in the manifest's branches")
        noprof = [b.get("ident") for b in branches if not b.get("profile")]
        if noprof:
            warnings.append(f"{len(noprof)} branch(es) with no profile (no road grade), e.g. {noprof[0]}")
        for b in branches:
            zs = [c[2] for c in (b.get("coords") or [])]
            if zs and max(zs) - min(zs) > 200:
                warnings.append(f"branch {b.get('ident')} spans {max(zs) - min(zs):.0f} m of height: check its profile")

    # 5. the published centreline against the road it was measured from
    spine = m.get("spine") or {}
    if not spine.get("coords"):
        errors.append("no spine coords")
    sp_p = site_dir / "spine_utm.json"
    if spine.get("coords") and sp_p.exists():
        try:
            import shapely
            from shapely.geometry import LineString

            site = json.loads((site_dir / "site.json").read_text())
            ox, oy = site["frame"]["origin"]
            rawline = LineString(json.loads(sp_p.read_text())["coords"])
            pub = [[c[0] + ox, c[1] + oy] for c in spine["coords"]]
            publine = LineString(pub)
            # (a) how far the DRAWN road sits from the real one. Smoothing is bounded per vertex,
            # but a long segment between two clamped vertices can still chord across a bend.
            dev = shapely.distance(shapely.points([q[0] for q in pub], [q[1] for q in pub]), rawline)
            if float(dev.max()) > 3.0:
                warnings.append(f"the published centreline leaves the real road by up to {float(dev.max()):.1f} m (smoothing); it reads as the road beside its own trace in the air photo")
            # (b) every `s` in this manifest is measured on the RAW line and resolved as arclength
            # along the PUBLISHED one, so a length mismatch displaces every structure and interval.
            drift = publine.length - rawline.length
            if rawline.length > 0 and abs(drift) / rawline.length > 0.002:
                worst = abs(drift)
                warnings.append(f"published centreline is {drift:+.1f} m ({100 * drift / rawline.length:+.2f} %) against the line every `s` is measured on: features near the far end are displaced by up to {worst:.0f} m")
        except Exception as exc:
            warnings.append(f"could not compare the centreline against spine_utm.json ({exc})")
    if (m.get("lidar") or {}).get("dataset") is None:
        warnings.append("no lidar: no trees, no structures, no cut faces")
    # flora: the viewer picks a tree species and a ground cover from this, and gets neither the
    # regional palette nor the fallback right if the shares do not add up or the grid is not the
    # size the manifest claims. A missing block is a warning (old bakes); a broken one is an error.
    fl = m.get("flora")
    if fl is None:
        warnings.append("no flora: every tree falls back to the mid-Atlantic hardwood mix and the ground to plain grass")
    else:
        classes = (fl.get("evt") or {}).get("classes") or []
        if not classes:
            errors.append("flora has no EVT classes")
        share = sum(c.get("share", 0) for c in classes)
        if not 0.98 <= share <= 1.02:
            errors.append(f"flora EVT class shares sum to {share:.3f}, not 1")
        lay = (m.get("layers") or {}).get("flora")
        if lay is None:
            warnings.append("flora has no class grid: species and ground cover are uniform over the whole site")
        else:
            png = site_dir / "web" / lay["file"]
            if not png.exists():
                errors.append(f"flora layer {lay['file']} is in the manifest but not on disk")
            else:
                try:
                    from PIL import Image

                    with Image.open(png) as im:
                        if list(im.size) != list(lay["size"]):
                            errors.append(f"flora grid is {im.size} but the manifest says {tuple(lay['size'])}")
                except Exception as exc:
                    errors.append(f"flora grid unreadable: {exc}")
        ref = (fl.get("canopy") or {}).get("ref") or {}
        for c in classes:
            for sp in c.get("species", []):
                if sp["key"] not in ref:
                    errors.append(f"flora class {c['value']} names species {sp['key']!r} that is not in canopy.ref")
                    break
        if not (fl.get("climate") or {}).get("ppt_mm"):
            warnings.append("flora has no climate: the ground cover cannot cure on the right months")

    for key in ("cuts", "rock", "water"):
        v = m.get(key)
        if v is not None and not isinstance(v, dict):
            errors.append(f"{key} is not an object")

    # --- everything in ONE frame ---------------------------------------------------------------
    #
    # The frame conversion rewrote every coordinate, and a layer left behind in the old frame
    # RENDERS PERFECTLY while being wrong — it is simply rotated by the grid convergence, about
    # 1.06 deg in Maryland, which puts a feature 18 mm out per metre from the origin. That is the
    # third bug of this shape in this tree (asked for by the street-spice lane), so it gets a check
    # rather than another pair of eyes.
    #
    # The test needs no ground truth: a junction belongs to its own road, so its distance to that
    # road's own polyline is near zero in a consistent frame and grows LINEARLY with distance from
    # the origin in a rotated one. Fitting that slope separates a frame error from ordinary slop.
    if m.get("frame", {}).get("kind") == "enu":

        num = den = 0.0
        worst = 0.0
        n_j = 0
        for b in m.get("branches") or []:
            cs = b.get("coords") or []
            if len(cs) < 2:
                continue
            for j in b.get("junctions") or []:
                jx, jy = j.get("x"), j.get("y")
                if jx is None or jy is None:
                    continue
                d = min(math.hypot(c[0] - jx, c[1] - jy) for c in cs)
                r = math.hypot(jx, jy)
                num += r * d
                den += r * r
                worst = max(worst, d)
                n_j += 1
        if n_j >= 8 and den > 0:
            slope = num / den  # metres of offset per metre from the origin
            rot = math.sin(math.radians(abs(m["frame"].get("utm_convergence_deg") or 0.0)))
            # half the convergence signature is far outside anything ordinary slop produces
            if rot > 0 and slope > rot * 0.5:
                errors.append(
                    f"branches[].junctions look like they are still in the OLD frame: offset grows "
                    f"{slope * 1000:.1f} mm per metre from the origin (a {abs(m['frame']['utm_convergence_deg']):.2f} deg "
                    f"rotation would give {rot * 1000:.0f}), worst {worst:.0f} m over {n_j} junctions. "
                    f"this manifest was exported before junctions were placed from the node's lon/lat under the "
                    f"export frame (network.place_junctions); a re-export lands them on their roads or stops with a FrameFault."
                )
            elif worst > 60:
                warnings.append(f"a junction sits {worst:.0f} m from its own road's polyline over {n_j} junctions")

    # 9. a signal mast stands on the road it actually governs
    #
    # `export._signals` used to read `n["ways"][0]` -- one arbitrary way of however many meet at a
    # signal node -- so a mast at Route 3 and Johns Hopkins Road was built from Johns Hopkins Road:
    # two lanes, its bearing, and nothing at all on Route 3. Nothing could see that from the
    # manifest alone, because the mast was internally consistent; it was consistent with the WRONG
    # ROAD. The manifest already holds every road's polyline, so the two halves can be made to
    # agree with each other.
    #
    # The road a mast governs is not simply the nearest one -- at a junction two roads cross within
    # metres -- it is the one running ALONG the mast's own direction of travel. That is what makes
    # this a check and not a coin toss.
    #
    # WHAT is compared. A mast written since 2026-12-11 names its road (`road`, `road_ref`: the OSM
    # way it was built from), so the check compares ROADS. It used to compare lane counts, and that
    # failed every Maryland world with masts on the right road: a signal node sits on the short way
    # through the junction, tagged with the junction's width (Robert Crain Highway is `lanes=5` on
    # the 82 m way under the signal), while a branch carries its length-weighted majority (3). On
    # crofton-md 29 of the 38 "wrong" masts were exactly that. An older mast without `road` still
    # gets the lane comparison, which is the best that file can be asked.
    masts = ((m.get("signals") or {}).get("masts")) or []
    branches = list(m.get("branches") or [])
    # the primary is not a branch, but masts stand on it too; a bake since 2026-12-11 names it in
    # `spine` (id/ident/name/ref), an older one is still a road to measure bearing against
    sp = m.get("spine") or {}
    if isinstance(sp, dict) and sp.get("coords"):
        branches.append({**{k: sp.get(k) for k in ("id", "ident", "name", "ref")}, "coords": sp["coords"], "lanes": None})
    if masts and branches:
        def _seg_dist(px, py, a, b) -> float:
            dx, dy = b[0] - a[0], b[1] - a[1]
            L2 = dx * dx + dy * dy
            t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((px - a[0]) * dx + (py - a[1]) * dy) / L2))
            return math.hypot(px - a[0] - t * dx, py - a[1] - t * dy)

        def _seg_bearing(a, b) -> float:
            return math.degrees(math.atan2(b[0] - a[0], b[1] - a[1])) % 360.0

        def _idents(name, ref, rid=None, ident=None) -> set[str]:
            out = {f"#{rid}"} if rid is not None else set()
            for nm in (name, ident):
                if isinstance(nm, str) and nm.strip():
                    out.add(nm.strip().lower())
            if isinstance(ref, str):
                out |= {r.strip().lower() for r in ref.split(";") if r.strip()}
            return out

        wrong: list[str] = []
        checked = 0
        by_road = 0
        for mast in masts:
            mx, my, want = mast.get("x"), mast.get("y"), mast.get("travel_deg")
            if not all(isinstance(v, (int, float)) for v in (mx, my, want)):
                continue
            named = "road" in mast or "road_ref" in mast or "road_id" in mast
            mine = _idents(mast.get("road"), mast.get("road_ref"), mast.get("road_id"))
            if named and not mine:
                continue  # an unnamed way: nothing to compare a road against
            best = None  # (bearing error, lanes, label, idents)
            # every road running along the mast within the tolerance, not only the closest: a road
            # that changes its name at the junction (Johns Hopkins Road becomes Evergreen Road at
            # MD 175) has both names collinear through the node, and either is the mast's own road
            along: set[str] = set()
            for br in branches:
                lanes = br.get("lanes")
                theirs = _idents(br.get("name"), br.get("ref"), br.get("id"), br.get("ident"))
                if named and not theirs:
                    continue
                if not named and not isinstance(lanes, int):
                    continue
                cs = br.get("coords") or []
                for i in range(len(cs) - 1):
                    a, b = cs[i], cs[i + 1]
                    if min(a[0], b[0]) - 25 > mx or max(a[0], b[0]) + 25 < mx or min(a[1], b[1]) - 25 > my or max(a[1], b[1]) + 25 < my:
                        continue
                    if _seg_dist(mx, my, a, b) > 25:
                        continue
                    bear = _seg_bearing(a, b)
                    # either way along a two-way road: the mast may face with it or against it
                    err = min(abs((bear - want + 180) % 360 - 180), abs((bear + 180 - want + 180) % 360 - 180))
                    if err <= 20.0:
                        along |= theirs
                    if best is None or err < best[0]:
                        best = (err, lanes, br.get("name") or br.get("ref") or br.get("id"), theirs)
            # only where the road is unambiguous: 20 degrees is well inside the angle between any
            # two arms of a junction and well outside the wobble of a polyline vertex
            if best and best[0] <= 20.0:
                checked += 1
                if named:
                    by_road += 1
                    if not (mine & along):
                        wrong.append(f"a mast built from {mast.get('road') or mast.get('road_ref')} faces along {best[2]}")
                elif best[1] != mast.get("lanes"):
                    wrong.append(f"{best[2]} is {best[1]} lanes, its mast says {mast.get('lanes')}")
        what = "stand on a different road from the one they face along" if by_road else \
            "carry a different lane count from the road they stand on and face along"
        if checked >= 4 and len(wrong) > max(1, checked // 10):
            errors.append(
                f"{len(wrong)} of {checked} signal masts {what}, e.g. {wrong[0]}. That is the signature of a mast "
                f"built from the wrong arm of its junction (export._signals)."
            )
        elif wrong:
            warnings.append(f"{len(wrong)} of {checked} signal masts {what}, e.g. {wrong[0]}")

    return {"slug": slug, "errors": errors, "warnings": warnings, "ok": not errors}


def main() -> None:
    import sys

    from .__main__ import DATA

    slugs = sys.argv[1:] or [d.name for d in sorted((DATA / "sites").glob("*")) if d.is_dir()]
    bad = 0
    for slug in slugs:
        d = DATA / "sites" / slug
        if not d.is_dir():
            continue
        r = verify(d)
        mark = "ok  " if r["ok"] else "FAIL"
        extra = f" ({len(r['warnings'])} warning{'s' if len(r['warnings']) != 1 else ''})" if r["warnings"] else ""
        print(f"{mark} {r['slug']:26s}{extra}")
        for e in r["errors"]:
            print(f"       ERROR   {e}")
        for w in r["warnings"]:
            print(f"       warning {w}")
        bad += 0 if r["ok"] else 1
    print(f"\n{len(slugs) - bad}/{len(slugs)} sites safe to publish")
    raise SystemExit(bad)


if __name__ == "__main__":
    main()
