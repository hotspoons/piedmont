"""One way of travel to a road: where a chain is cut, how a piece is turned, and what goes with it (travel.py)."""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from piedmont_bake import network, osm, travel  # noqa: E402
from piedmont_bake.geo import Frame  # noqa: E402

LAT, LON = 39.0, -76.7
M = 1 / 111_320.0


def way(i, a, b, *, back=False, **tags):
    """From node a to node b, 100 m of road to a node; `back`: drawn from b to a."""
    ks = list(range(a, b + 1))[:: -1 if back else 1]
    return {"id": i, "nodes": ks, "geometry": [{"lat": LAT + k * 100 * M, "lon": LON} for k in ks], "tags": {"highway": "primary", "name": "Laurel Bowie Road", **tags}}


#: MD 197: half of a divided road, closed up, the OTHER half of the next divided stretch (drawn against it), and a two-way road
MD197 = [way(10, 0, 5, oneway="yes", lanes="2"), way(11, 5, 12, lanes="2"), way(12, 12, 20, back=True, oneway="yes", lanes="2"), way(13, 20, 40, lanes="2")]


def roads(monkeypatch, ways, tmp_path, **site):
    monkeypatch.setattr(osm, "overpass", lambda q, cache: {"elements": ways})
    frame = Frame.at(LON, LAT)
    return network.roads({"slug": "t", "lat": LAT, "lon": LON, "radius_m": 9000, "all_streets": True, "primary": "Main Street", **site}, frame, tmp_path)


MAIN = way(1, 100, 180, name="Main Street")


def test_a_chain_is_cut_where_the_way_of_travel_changes(monkeypatch, tmp_path):
    R = roads(monkeypatch, [MAIN, *MD197], tmp_path)
    got = {c["id"]: c for c in R["chains"]}
    assert {k: c["oneway"] for k, c in got.items()} == {"r1": "no", "r10": "yes", "r11": "no", "r12": "yes", "r13": "no"}
    # every one-way piece runs with its traffic: r12 was drawn southward
    y = lambda c: [p[1] for p in c["line"].coords]  # noqa: E731
    assert y(got["r10"])[0] < y(got["r10"])[-1] and y(got["r12"])[0] > y(got["r12"])[-1]
    assert got["r12"]["part"][2] and got["r12"]["part"][0] == pytest.approx(1200, abs=10) and got["r12"]["part"][1] == pytest.approx(2000, abs=10)
    assert {c["of"] for k, c in got.items() if k != "r1"} == {"r10"}
    # and is joined to the next at the node where it was cut
    assert [(j["node"], round(j["s"], -1)) for j in got["r12"]["junctions"]] == [(20, 0), (12, 800)]


def test_a_cut_is_no_end_of_a_street(monkeypatch, tmp_path):
    R = roads(monkeypatch, [MAIN, *MD197], tmp_path)
    network.dead_ends(R["chains"], Frame.at(LON, LAT), tmp_path, 9000, LAT, LON)
    ends = {c["id"]: [d["node"] for d in c["dead_ends"]] for c in R["chains"]}
    assert ends == {"r1": [100, 180], "r10": [0], "r11": [], "r12": [], "r13": [40]}


def test_class_and_lanes_cut_too_but_not_for_a_turn_pocket(monkeypatch, tmp_path):
    ways = [MAIN, way(10, 0, 10, lanes="2"), way(11, 10, 11, lanes="4"), way(12, 11, 20, lanes="2"), way(13, 20, 30, lanes="5"), way(14, 30, 33, highway="secondary", lanes="5")]
    got = {c["id"]: (c["lanes"], c["highway"]) for c in roads(monkeypatch, ways, tmp_path)["chains"]}
    assert got == {"r1": (None, "primary"), "r10": (2, "primary"), "r13": (5, "primary"), "r14": (5, "secondary")}


def test_ways_without_lanes_go_with_the_one_beside_them():
    parts = travel.split([way(1, 0, 10, lanes="2"), way(2, 10, 30), way(3, 30, 40, lanes="2")])
    assert [[w["id"] for w in p] for p in parts] == [[1, 2, 3]]


def test_the_primary_is_the_longest_piece_and_keeps_its_lanes(monkeypatch, tmp_path):
    ways = [way(1, 0, 20, name="Main Street", lanes="2"), way(2, 20, 30, name="Main Street", lanes="4"), way(3, 30, 34, name="Main Street", oneway="yes")]
    R = roads(monkeypatch, ways, tmp_path)
    assert R["primary"]["id"] == "r1" and R["primary"]["length_m"] == pytest.approx(3000, abs=10) and R["primary"] in R["chains"]


def test_a_circle_runs_with_its_traffic(monkeypatch, tmp_path):
    k = [(0, 0), (20, 0), (20, 20), (0, 20)]
    pt = lambda n: {"lat": LAT + 0.05 + k[n % 4][1] * M, "lon": LON + k[n % 4][0] * M * 1.28}  # noqa: E731
    ring = {"id": 5, "nodes": [1000, 1001, 1002, 1003, 1000], "geometry": [pt(n) for n in range(5)], "tags": {"highway": "residential", "junction": "roundabout"}}
    c = next(c for c in roads(monkeypatch, [MAIN, ring], tmp_path)["chains"] if c["circle"])
    assert c["oneway"] == "yes" and c["lanes"] == 1 and c["name"] is None


def test_no_cut_for_lanes_in_a_corner(monkeypatch, tmp_path):
    """Generals Highway turns 83 degrees where its third lane begins."""
    a = way(10, 0, 10, lanes="2")
    b = {"id": 11, "nodes": [10, *range(300, 340)], "tags": {**a["tags"], "lanes": "3"},
         "geometry": [{"lat": LAT + 1000 * M, "lon": LON + 20 * j * M * 1.2868} for j in range(41)]}
    got = {c["id"]: c for c in roads(monkeypatch, [MAIN, a, b], tmp_path)["chains"]}
    assert {k: c["lanes"] for k, c in got.items()} == {"r1": None, "r10": 2, "r11": 3}
    assert got["r10"]["length_m"] == pytest.approx(1020, abs=3) and got["r11"]["length_m"] == pytest.approx(780, abs=3)
    assert [j["node"] for j in got["r11"]["junctions"]] == [300] and 300 in [j["node"] for j in got["r10"]["junctions"]]


@pytest.mark.parametrize("bridge", ["yes", "no"])
def test_a_bridge_that_doubles_back_is_two_roads(monkeypatch, tmp_path, bridge):
    """Dorothea Dix Avenue: two ramps meet on a bridge, and are one way in OSM."""
    a = way(10, 0, 10, bridge=bridge, oneway="yes")
    # its nose is drawn round
    back = [{"lat": LAT + v * M, "lon": LON + u * M * 1.2868} for u, v in [(2, 1003), (6, 1004), (9, 1003), (11, 1000), *[(11, 1000 - 100 * j) for j in range(1, 6)]]]
    w = {**a, "nodes": [*a["nodes"], *range(300, 309)], "geometry": [*a["geometry"], *back]}
    got = [c for c in roads(monkeypatch, [MAIN, w], tmp_path)["chains"] if not c["id"].startswith("r1_") and c["id"] != "r1"]
    assert sorted(c["length_m"] for c in got) == pytest.approx([505, 1005] if bridge == "yes" else [1510], abs=8)
    if bridge == "yes":
        assert len({c["id"] for c in got}) == 2 and len(set.intersection(*[{j["node"] for j in c["junctions"]} for c in got])) == 1


def test_two_roads_joined_at_both_ends_are_no_circle(monkeypatch, tmp_path):
    """The inner and the outer half of Dupont Circle: both run from west to east, so together they go round nothing."""
    def half(i, r, ks):
        pts = [(-60.0, 0.0), *[(r * np.cos(a), r * np.sin(a)) for a in np.linspace(np.pi, 2 * np.pi, 9)[1:-1]], (60.0, 0.0)]
        return {"id": i, "nodes": ks, "geometry": [{"lat": LAT + 0.05 + y * M, "lon": LON + x * M * 1.2868} for x, y in pts],
                "tags": {"highway": "primary", "name": "Dupont Circle", "oneway": "yes", "lanes": "2"}}

    ways = [half(50, 45.0, [2000, *range(2001, 2008), 2008]), half(51, 60.0, [2000, *range(2011, 2018), 2008])]
    got = [c for c in roads(monkeypatch, [MAIN, *ways], tmp_path)["chains"] if c["id"] != "r1"]
    assert len(got) == 2 and not any(c["circle"] for c in got) and {c["oneway"] for c in got} == {"yes"}
    for c in got:
        x = [p[0] for p in c["line"].coords]
        assert x[0] < x[-1]


def test_forward_and_backward_are_those_of_the_piece():
    w = way(1, 0, 5, back=True, **{"lanes:forward": "1", "lanes:backward": "2", "turn:lanes:forward": "left"})
    there = osm._chains([way(9, -5, 0), w])[0]
    assert there[1]["flipped"]
    t = travel.tags(there[1:])
    assert (t["lanes:forward"], t["lanes:backward"], t["turn:lanes:backward"]) == ("2", "1", "left")


# --- what was measured along the whole of it -------------------------------------------------------------------------------

S = np.arange(0.0, 1001.0, 2.0)
PROFILE = {"step_m": 2.0, "s": S.tolist(), "road_z": (S / 10).tolist(), "ground_rel": {"left_8": (S * 0 + 1).tolist(), "right_8": (S * 0 - 1).tolist()},
           "structures": [{"kind": "bridge", "s_start": 380.0, "s_end": 460.0, "length_m": 80.0}, {"kind": "gantry", "s_start": 700.0, "s_end": 700.0, "length_m": 2.0}]}


@pytest.mark.parametrize("turn", [False, True])
def test_a_piece_keeps_the_heights_it_had(turn):
    q = travel.part_of_profile(PROFILE, 401.0, 900.5, turn)
    s, z = np.array(q["s"]), np.array(q["road_z"])
    assert s[0] == 0 and s[-1] == pytest.approx(499.5) and len(s) == len(z)
    was = 900.5 - s if turn else 401.0 + s
    assert np.allclose(z, was / 10, atol=2e-3)


def test_the_two_sides_of_a_joint_have_one_height():
    a, b = travel.part_of_profile(PROFILE, 0, 333.3, False), travel.part_of_profile(PROFILE, 333.3, 1000, True)
    assert a["road_z"][-1] == b["road_z"][-1] == pytest.approx(33.33)


def test_left_and_right_change_places_when_it_is_turned():
    assert travel.part_of_profile(PROFILE, 0, 100, True)["ground_rel"]["left_8"][0] == -1
    assert travel.part_of_profile(PROFILE, 0, 100, False)["ground_rel"]["left_8"][0] == 1


def test_a_hole_in_the_profile_stays_one():
    p = {**PROFILE, "road_z": [None if 200 <= v <= 300 else v / 10 for v in S]}
    z = travel.part_of_profile(p, 100, 500, False)["road_z"]
    assert z[70] is None and z[0] == 10.0 and z[-1] == 50.0


def test_spans_move_are_cut_and_turn():
    f = lambda *a: [(q["kind"], q["s_start"], q["s_end"], q["length_m"]) for q in travel.part_of_spans(PROFILE["structures"], *a)]  # noqa: E731
    assert f(400, 1000, False) == [("bridge", 0.0, 60.0, 60.0), ("gantry", 300.0, 300.0, 2.0)]
    assert f(400, 1000, True) == [("gantry", 300.0, 300.0, 2.0), ("bridge", 540.0, 600.0, 60.0)]
    # on the joint: in one of the two pieces, not in both
    assert len(f(0, 700, False)) + len(f(700, 1000, False)) == 2


def test_points_move_and_turn():
    assert [q["s"] for q in travel.part_of_points([{"s": 10}, {"s": 60}, {"s": 200}], 50, 150, True)] == [90]


def test_a_street_cut_where_its_class_changes_is_one_line_through_the_joint():
    r = lambda *pts, **k: {"highway": "tertiary", "oneway": "no", "ident": "Oak Lane", "geometry": {"type": "LineString", "coordinates": [list(map(float, p)) for p in pts]}, **k}  # noqa: E731
    a, b = r((-200, 0), (0, 0)), r((0, 0), (190, 60), highway="secondary")
    assert network.end_joints([a, b]) == {(0, -1): (1, 0), (1, 0): (0, -1)}
    side = r((0, 0), (0, 100), ident="Elm Lane", highway="residential")
    assert network.end_joints([a, b, side]) == {}


def test_nothing_new_is_asked_for(tmp_path):
    with osm.nothing_new(), pytest.raises(osm.NotCached):
        osm.overpass("way(1);out;", tmp_path)


def test_a_baked_map_is_made_again_with_the_heights_it_had(monkeypatch, tmp_path):
    """`revector` on a site as the old bake left it: one road for all of MD 197, its profile rising a metre in ten."""
    import json

    frame = Frame.at(LON, LAT)
    whole = lambda ways: network._chain_line(osm._chains(ways)[0], frame)  # noqa: E731
    d = tmp_path / "sites" / "t"
    d.mkdir(parents=True)
    main, road = whole([MAIN]), whole(MD197)
    prof = lambda ln: {"step_m": 2.0, "s": (s := np.arange(0, ln.length, 2.0)).tolist(), "road_z": (s / 10).tolist()}  # noqa: E731
    rec = lambda rid, ln: {"id": rid, "length_m": round(ln.length, 1), "junctions": [], "dead_ends": []}  # noqa: E731
    geo = {"type": "LineString", "coordinates": [list(p) for p in road.coords]}
    (d / "site.json").write_text(json.dumps({"frame": {"epsg": frame.epsg, "origin": list(frame.origin)}, "lat": LAT, "lon": LON}))
    (d / "spine_utm.json").write_text(json.dumps({"epsg": frame.epsg, "network": True, "coords": [list(p) for p in main.coords], "segments": [{"osm_id": 1}], "primary": rec("r1", main),
                                                  "siblings": [{**rec("r10", road), "osm_ids": [10, 11, 12, 13], "geometry": geo}]}))
    (d / "branches.json").write_text(network.branches_doc([{**rec("r10", road), "profile": prof(road), "structures": [{"kind": "bridge", "s_start": 1300.0, "s_end": 1350.0, "length_m": 50.0}]}], frame))
    (d / "profile.json").write_text(json.dumps({**prof(main), "structures": []}))

    def made(ways):
        monkeypatch.setattr(osm, "overpass", lambda q, cache: {"elements": ways})
        site = {"slug": "t", "lat": LAT, "lon": LON, "radius_m": 9000, "all_streets": True, "primary": "Main Street"}
        network.revector(site, tmp_path, tmp_path / "cache")
        spine = {s["id"]: LineString(s["geometry"]["coordinates"]) for s in json.loads((d / "spine_utm.json").read_text())["siblings"]}
        return spine, {b["id"]: b for b in json.loads((d / "branches.json").read_text())["branches"]}

    from shapely.geometry import LineString, Point

    lines, got = made([MAIN, *MD197])
    assert set(got) == {"r10", "r11", "r12", "r13"} and [got[k]["oneway"] for k in sorted(got)] == ["yes", "no", "yes", "no"]
    for k, b in got.items():
        s, z = np.array(b["profile"]["s"]), np.array(b["profile"]["road_z"])
        assert s[-1] == pytest.approx(lines[k].length, abs=2.1)
        was = [road.project(Point(lines[k].interpolate(v))) / 10 for v in s]
        assert np.abs(z - was).max() < 0.25, k
    # the bridge stands where it stood, seen from the other end
    (q,), n = got["r12"]["structures"], lines["r12"]
    assert road.project(n.interpolate(q["s_start"])) == pytest.approx(1350, abs=1) and road.project(n.interpolate(q["s_end"])) == pytest.approx(1300, abs=1)
    # once more changes nothing, and neither does an answer in which the road begins later
    lines2, again = made([MAIN, *MD197])
    assert again == got
    _, later = made([MAIN, *MD197[1:]])
    assert {k: later[k]["profile"] for k in later} == {k: got[k]["profile"] for k in ("r11", "r12", "r13")}


@pytest.fixture
def baked(tmp_path):
    """A small baked map: MD 197 as four roads, right; `web(roads)` writes its manifest."""
    import json

    frame, d = Frame.at(LON, LAT), tmp_path / "m"
    (d / "web").mkdir(parents=True)
    (d / "site.json").write_text(json.dumps({"frame": {"epsg": frame.epsg, "origin": list(frame.origin)}, "lat": LAT, "lon": LON}))
    R = {f"r{w['id']}": network._road(p := travel.turned([w]) if travel.heading(w) < 0 else [w], "x", False, frame) for w in [dict(w) for w in osm._chains(MD197)[0]]}
    main = network._road([MAIN], "Main Street", False, frame)
    (d / "osm.geojson").write_text(json.dumps({"features": [{"properties": {"osm_id": w["id"], **w["tags"]}, "geometry": {"type": "LineString", "coordinates": [[g["lon"], g["lat"]] for g in w["geometry"]]}} for w in [MAIN, *MD197]]}))
    geo = lambda c: {"type": "LineString", "coordinates": [list(p) for p in c["line"].coords]}  # noqa: E731
    (d / "spine_utm.json").write_text(json.dumps({"epsg": frame.epsg, "network": True, "coords": geo(main)["coordinates"], "segments": [{"osm_id": 1}], "siblings": [{"id": k, "osm_ids": [int(k[1:])], "geometry": geo(c)} for k, c in R.items()]}))
    enu = lambda c: [[*map(float, frame.to_enu(*p)), 0.0] for p in c["line"].coords]  # noqa: E731

    def web(change=lambda b: b):
        br = [q for k, c in R.items() if (q := change({"id": k, "name": "Laurel Bowie Road", "highway": c["highway"], "oneway": c["oneway"], "lanes": 2, "coords": enu(c)}))]
        (d / "web" / "manifest.json").write_text(json.dumps({"spine": {"coords": enu(main), "segments": [{"tags": {"highway": "primary", "oneway": "no"}}]}, "branches": br}))
        return {(w["id"], w["what"]) for w in travel.audit(d)["wrong"]}

    return d, web


def test_the_audit_passes_a_map_that_is_right(baked):
    d, web = baked
    assert web() == set() and travel.audit(d)["roads"] == 5


@pytest.mark.parametrize("rid,change,what", [
    ("r11", {"oneway": "yes"}, "two-way, called one-way"),
    ("r12", {"oneway": "no"}, "one-way, called two-way"),
    ("r12", {"oneway": "-1"}, "one-way, the other way round"),
    ("r13", {"highway": "residential"}, "class"),
    ("r12", "turn", "drawn from its other end"),
    ("r13", "drop", "not in the map"),
])
def test_the_audit_finds(baked, rid, change, what):
    from piedmont_bake import BakeFault

    d, web = baked
    spoil = lambda b: b if b["id"] != rid else None if change == "drop" else {**b, "coords": b["coords"][::-1]} if change == "turn" else {**b, **change}  # noqa: E731
    assert web(spoil) == {(rid, what)}
    with pytest.raises(BakeFault, match="do not go the way"):
        travel.check(d)


def test_a_bulb_osm_marks_is_one_at_the_edge_of_the_map_too(monkeypatch, tmp_path):
    from shapely.geometry import LineString, box

    f = Frame.at(LON, LAT)
    ox, oy = f.origin
    chains = [{"id": f"r{k}", "ways": [{"id": k, "nodes": [2 * k, 2 * k + 1]}], "line": LineString([(ox, oy + 50 * k), (ox + 499, oy + 50 * k)]), "highway": "residential"} for k in (1, 2)]
    monkeypatch.setattr(network.osm, "overpass", lambda q, cache: {"elements": [{"type": "node", "id": 3, "tags": {"highway": "turning_loop"}}]})
    network.dead_ends(chains, f, tmp_path, 9000, LAT, LON, clip=box(ox - 300, oy - 300, ox + 500, oy + 300))
    assert [(d["node"], d["source"], d.get("osm")) for c in chains for d in c["dead_ends"]] == [(2, "assumed", None), (3, "osm", "turning_loop"), (4, "assumed", None)]


def test_two_halves_of_one_way_are_two_names():
    """way 2 was cut: the rest of it is a road of its own, and what it was cut from has other ways to be called by"""
    from piedmont_bake.network import name_roads

    way = lambda i, *nodes: {"id": i, "nodes": list(nodes)}  # noqa: E731
    a, b, c = {"ways": [way(3, 1, 2), way(5, 2, 4), way(2, 4, 6)]}, {"ways": [way(2, 6, 7, 8, 9)]}, {"ways": [way(1, 20, 21)]}
    name_roads([a, b, c])
    assert [q["id"] for q in (a, b, c)] == ["r3", "r2", "r1"]
    a, b = {"ways": [way(2, 4, 6)]}, {"ways": [way(2, 6, 7, 8, 9)]}
    name_roads([b, a])
    assert (a["id"], b["id"]) == ("r2_1", "r2")
