"""closedroads.py: a road closed for works is drawn where it joins drawn roads at both ends and the ground shows it."""
from __future__ import annotations

import json

import numpy as np
import pytest
import rasterio
from rasterio.transform import from_origin

from piedmont_bake import closedroads as C
from piedmont_bake import network
from piedmont_bake.geo import Frame

FRAME = Frame.at(-76.683, 39.004)
E0, N0 = FRAME.origin
WORKS = {"highway": "construction", "construction": "primary", "oneway": "yes"}


def ll(p):
    lon, lat = FRAME.to_wgs(E0 + p[0], N0 + p[1])
    return [round(float(lon), 7), round(float(lat), 7)]


class Fine:
    def refuses(self, line, bridge):
        return None


@pytest.fixture
def make(tmp_path):
    """Two streets, A along y = 0 and B along y = 200, and what is closed between them."""

    def go(closed, **site):
        d = tmp_path / "sites" / "m"
        d.mkdir(parents=True, exist_ok=True)
        (d / "site.json").write_text(json.dumps({"slug": "m", "frame": {"epsg": int(FRAME.epsg), "origin": [E0, N0]}, **site}))
        feats, sibs, branches = [], [], []
        prim = {"line": network.LineString([(E0 - 300, N0), (E0 + 300, N0)])}
        for i, (rid, pts) in enumerate({"a": [(-300, 0), (0, 0), (300, 0)], "b": [(-300, 200), (0, 200), (300, 200)]}.items(), 1):
            feats.append({"properties": {"osm_id": i, "highway": "primary"}, "geometry": {"type": "LineString", "coordinates": [ll(p) for p in pts]}})
            c = {"id": f"r{i}", "ident": rid, "name": rid, "ref": None, "highway": "primary", "lanes": 2, "oneway": None, "length_m": 600.0, "junctions": [], "dead_ends": [], "line": network.LineString([(E0 + x, N0 + y) for x, y in pts])}
            if i == 1:
                spine = {"network": True, "coords": [[E0 + x, N0 + y] for x, y in pts], "segments": [{"osm_id": 1}], "primary": {"id": "r1", "ident": "a", "junctions": [], "dead_ends": []}}
            else:
                sibs.append({**{k: v for k, v in c.items() if k != "line"}, "osm_ids": [i], "geometry": network.mapping(c["line"])})
                branches.append(network.branch_record(c, prim, None))
        for i, (pts, tags) in enumerate(closed, 50):
            feats.append({"properties": {"osm_id": i, **WORKS, **tags}, "geometry": {"type": "LineString", "coordinates": [ll(p) for p in pts]}})
        (d / "osm.geojson").write_text(json.dumps({"features": feats}))
        (d / "spine_utm.json").write_text(json.dumps({**spine, "siblings": sibs}))
        (d / "branches.json").write_text(network.branches_doc(branches, FRAME))
        flat = np.full((1, 600, 800), 20.0, "float32")
        with rasterio.open(d / "dem_1m.tif", "w", driver="GTiff", width=800, height=600, count=1, dtype="float32", crs=f"EPSG:{int(FRAME.epsg)}", transform=from_origin(E0 - 400, N0 + 400, 1, 1), nodata=-9999) as f:
            f.write(flat)
        return d

    return go


def files(d):
    return [json.loads((d / n).read_text()) for n in ("osm.geojson", "spine_utm.json", "branches.json")]


RAMP = [([(0, 0), (30, 90)], {}), ([(30, 90), (0, 200)], {})]


def test_two_ways_become_one_road_that_joins_both(make):
    d = make(RAMP)
    out = C.apply(d, ground=Fine())
    assert [o["ways"] for o in out["opened"]] == [[50, 51]] and not out["refused"]
    fc, spine, doc = files(d)
    road = [s for s in spine["siblings"] if s.get("closed")][0]
    assert road["id"] == "r50" and road["highway"] == "primary" and [j["with"] for j in road["junctions"]] == [["a"], ["b"]]
    b = [b for b in doc["branches"] if b["id"] == "r50"][0]
    assert b["closed"] and abs(b["profile"]["road_z"][5] - 20) < 0.01
    # the drawn roads know the same node
    assert spine["primary"]["junctions"][0]["node"] == road["junctions"][0]["node"]
    assert doc["branches"][0]["junctions"][0]["node"] == road["junctions"][1]["node"]
    assert [f["properties"]["highway"] for f in fc["features"]] == ["primary"] * 4


def test_again_changes_nothing_and_off_takes_it_out(make):
    d = make(RAMP)
    before = files(d)
    C.apply(d, ground=Fine())
    once = files(d)
    C.apply(d, ground=Fine())
    assert files(d) == once
    (d / "site.json").write_text(json.dumps({**json.loads((d / "site.json").read_text()), "closed_roads": "as_mapped"}))
    assert C.apply(d, ground=Fine())["opened"] == []
    assert files(d) == before


def test_what_ends_in_nothing_or_is_small_or_joins_once_is_left_out(make):
    d = make([([(0, 0), (30, 90)], {}), ([(-300, 0), (-250, 60), (-280, 90), (-300, 0)], {}), ([(300, 0), (300, 200)], {"construction": "residential"}), ([(300, 0), (300, 200)], {"construction": "cycleway"})])
    out = C.apply(d, ground=Fine())
    assert out["opened"] == [] and {r["way"]: r["why"] for r in out["refused"]} == {50: "ends in nothing", 51: "joins a drawn road at one place only"}


def test_a_refused_piece_takes_its_chain_with_it(make):
    class Half:
        def refuses(self, line, bridge):
            return "the ground is not graded" if line.coords[0][1] - N0 > 50 else None

    out = C.apply(make(RAMP), ground=Half())
    assert out["opened"] == [] and {r["way"]: r["why"] for r in out["refused"]} == {51: "the ground is not graded", 50: "ends in nothing"}


def test_the_slope_under_a_bridge_end_is_not_the_road():
    s = np.arange(0, 200.0, 2)
    z = np.where(s < 100, 2.0, np.minimum(2.0 + (s - 100) * 0.5, 10.0))  # a deck to 100 m, then 16 m of slope
    got = C.open_ends(s, z, [(0.0, 100.0)])
    assert [g is None for g in got[50:62]] == [True] * 11 + [False] and got[70] == 10.0
    assert C.open_ends(s, z, []) == z.tolist()


def test_the_ground_tells_a_road_from_a_field_and_from_soil(make):
    d = make([])
    line = network.LineString([(E0, N0 + 5), (E0, N0 + 195)])
    rng = np.random.default_rng(3)

    def photo(rgb):
        with rasterio.open(d / "naip_1m.tif", "w", driver="GTiff", width=800, height=600, count=3, dtype="uint8", crs=f"EPSG:{int(FRAME.epsg)}", transform=from_origin(E0 - 400, N0 + 400, 1, 1)) as f:
            f.write(np.stack([np.full((600, 800), v, "uint8") for v in rgb]))

    photo((120, 122, 118))
    assert C.Ground(d).refuses(line, False) is None
    assert "deck" in C.Ground(d).refuses(line, True)
    photo((80, 110, 60))
    assert "green" in C.Ground(d).refuses(line, False)
    photo((170, 130, 100))
    assert "soil" in C.Ground(d).refuses(line, False)
    photo((120, 122, 118))
    with rasterio.open(d / "dem_1m.tif", "r+") as f:
        f.write((20 + rng.normal(0, 0.06, (1, 600, 800))).astype("float32"))
    assert "not graded" in C.Ground(d).refuses(line, False)
