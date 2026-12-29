"""roadgraph.py: roads are joined where the source has one node on both, and nowhere else; the file is what the docs say."""
from __future__ import annotations

import json
import struct

import numpy as np
import pytest

from piedmont_bake import roadgraph as R
from piedmont_bake.geo import Frame

FRAME = Frame.at(-76.683, 39.004)


def ll(x, y):
    e, n = FRAME.origin[0] + x, FRAME.origin[1] + y
    for _ in range(4):  # there is no way back from the site frame but to try
        a, b = FRAME.to_enu(e, n)
        e, n = e + x - float(a), n + y - float(b)
    lon, lat = FRAME.to_wgs(e, n)
    return [round(float(lon), 7), round(float(lat), 7)]


def utm(p):
    return [float(v) for v in FRAME.from_wgs(*p)]


@pytest.fixture
def make(tmp_path):
    """A map of roads {id: (points [x, y, z], tags of its way)} and the nodes they share {node: (x, y, [ids])}."""

    def go(roads, nodes, bridges=(), ways=()):
        d = tmp_path / "m"
        (d / "web").mkdir(parents=True)
        frame = {"kind": "enu", "epsg": int(FRAME.epsg), "origin": [float(v) for v in FRAME.origin]}
        (d / "site.json").write_text(json.dumps({"frame": frame}))
        feats, sibs, branches = [], [], []
        for i, (rid, (pts, tags)) in enumerate(roads.items()):
            lls = [ll(p[0], p[1]) for p in pts]
            tags = {"highway": "residential", **tags}
            feats.append({"properties": {"osm_type": "way", "osm_id": i + 1, **tags}, "geometry": {"type": "LineString", "coordinates": lls}})
            sibs.append({"id": rid, "osm_ids": [i + 1], "geometry": {"type": "LineString", "coordinates": [utm(p) for p in lls]}})
            cum = [0.0, *np.cumsum([np.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(pts, pts[1:])]).tolist()]
            js = []
            for n, (x, y, ids) in nodes.items():
                if rid in ids:
                    lon, lat = ll(x, y)
                    k = min(range(len(pts)), key=lambda k: np.hypot(pts[k][0] - x, pts[k][1] - y))
                    js.append({"node": n, "lon": lon, "lat": lat, "s": round(cum[k], 1)})
            branches.append({"id": rid, "name": rid.title(), "highway": tags["highway"], "oneway": tags.get("oneway"), "lanes": None, "coords": pts, "junctions": js, "structures": []})
        for i, (pts, tags) in enumerate(ways):
            feats.append({"properties": {"osm_type": "way", "osm_id": 900 + i, "highway": "residential", **tags}, "geometry": {"type": "LineString", "coordinates": [ll(*p) for p in pts]}})
        (d / "osm.geojson").write_text(json.dumps({"features": feats}))
        (d / "spine_utm.json").write_text(json.dumps({"siblings": sibs}))
        (d / "web" / "manifest.json").write_text(json.dumps({"bbox": [-2000, -2000, 2000, 2000], "branches": branches}))
        (d / "web" / "bridges.json").write_text(json.dumps({"bridges": list(bridges)}))
        return d

    return go


def table(d):
    R.bake(d)
    t = R.read((d / "web" / R.FILE).read_bytes())
    raw = t["text"].tobytes()
    t["said"] = lambda i: raw[t["text_at"][i] : t["text_at"][i + 1]].decode()
    return t


def at(t, x, y):
    return int(np.argmin(np.hypot(t["node_x"] / 10 - x, t["node_y"] / 10 - y)))


CROSS = {"main": ([[-500, 0, 10], [0, 0, 10], [500, 0, 10]], {"maxspeed": "50 mph"}), "side": ([[0, 0, 10], [0, 300, 12]], {})}


def test_a_side_road_joins_the_middle_of_another(make):
    t = table(make(CROSS, {7: (0, 0, ["main", "side"])}))
    assert (len(t["node_x"]), len(t["edge_from"])) == (4, 3)
    w = R.way(t, at(t, 0, 300), at(t, 500, 0))
    assert [t["said"](t["edge_road"][e]) for e in w[1]] == ["side", "main"]
    assert sorted(t["edge_kmh"].tolist()) == [40, 80, 80]
    assert t["node_main"].tolist() == [3] * 4


def test_a_bridge_does_not_join_the_road_under_it(make):
    d = make({"over": ([[-500, 0, 20], [0, 0, 20], [500, 0, 20]], {"bridge": "yes", "layer": "1"}), "under": ([[0, -500, 10], [0, 0, 10], [0, 500, 10]], {})}, {})
    t = table(d)
    assert R.way(t, at(t, -500, 0), at(t, 0, 500)) is None
    over = [i for i in range(len(t["edge_road"])) if t["said"](t["edge_road"][i]) == "over"]
    assert [int(t["edge_flags"][i]) & R.BRIDGE for i in over] == [R.BRIDGE] and t["edge_layer"][over[0]] == 1


def test_one_way_is_that_of_the_way_and_not_of_the_road_as_drawn(make):
    roads = {"a": ([[0, 0, 0], [400, 0, 0]], {"oneway": "-1"}), "b": ([[0, 0, 0], [0, 400, 0], [400, 0, 0]], {"oneway": "yes"})}
    t = table(make(roads, {1: (0, 0, ["a", "b"]), 2: (400, 0, ["a", "b"])}))
    p, q = at(t, 0, 0), at(t, 400, 0)
    assert [t["said"](t["edge_road"][e]) for e in R.way(t, q, p)[1]] == ["a"]
    assert [t["said"](t["edge_road"][e]) for e in R.way(t, p, q)[1]] == ["b"]


def test_a_few_one_way_metres_do_not_close_the_block():
    """Davis Avenue: 6 m at a gate are drawn one-way, the 170 m after them are not."""
    def facts(short):
        src = R.Source.__new__(R.Source)
        src.cum = np.array([0.0, short, 173.0])
        src.of = [({"highway": "residential", "oneway": "yes"}, True), ({"highway": "residential"}, True)]
        return R._facts(src, 0.0, 173.0, {"id": "a", "highway": "residential"})

    both = facts(5.6)
    one = facts(40.0)
    assert both != one, "a real one-way stretch still closes it"


def test_a_ring_is_closed(make):
    ring = [[100, 0, 0], [0, 100, 0], [-100, 0, 0], [0, -100, 0], [100, 0, 0]]
    t = table(make({"ring": (ring, {"oneway": "yes"}), "in": ([[300, 0, 0], [100, 0, 0]], {}), "off": ([[0, -100, 0], [0, -400, 0]], {})}, {1: (100, 0, ["ring", "in"]), 2: (0, -100, ["ring", "off"])}))
    assert R.way(t, at(t, 300, 0), at(t, 0, -400)) and R.way(t, at(t, 0, -400), at(t, 300, 0))


def test_a_short_way_nobody_draws_still_holds_two_roads_together(make):
    d = make({"a": ([[-300, 0, 5], [0, 0, 5]], {}), "b": ([[20, 0, 5], [300, 0, 5]], {})}, {}, ways=[([(0, 0), (20, 0)], {})])
    t = table(d)
    w = R.way(t, at(t, -300, 0), at(t, 300, 0))
    assert [int(t["edge_flags"][e]) & R.UNDRAWN for e in w[1]] == [0, R.UNDRAWN, 0]
    assert t["edge_road"][w[1][1]] == 0


def signs(d, *relations):
    """Turn restrictions of a map: (kind, from, at or [via], to), its roads by their name."""
    ids = {s["id"]: s["osm_ids"][0] for s in json.loads((d / "spine_utm.json").read_text())["siblings"]}
    said = [{"id": i, "kind": k, "from": [ids[a]], "to": [ids[b]], **({"via": [ids[v] for v in by]} if isinstance(by, list) else {"at": ll(*by)})} for i, (k, a, by, b) in enumerate(relations)]
    (d / "turns.json").write_text(json.dumps({"relations": said}))
    return d


def by(t, w):
    return [t["said"](t["edge_road"][e]) for e in w[1]]


STAR = {"west": ([[-300, 0, 0], [0, 0, 0]], {}), "east": ([[0, 0, 0], [300, 0, 0]], {}), "north": ([[0, 0, 0], [0, 300, 0]], {}), "round": ([[-300, 0, 0], [-300, 300, 0], [0, 300, 0]], {})}
STAR_AT = {1: (0, 0, ["west", "east", "north"]), 2: (-300, 0, ["west", "round"]), 3: (0, 300, ["north", "round"])}


def test_a_barred_turn_is_driven_round(make):
    d = make({**STAR, "far": ([[-600, 0, 0], [-300, 0, 0]], {})}, {**STAR_AT, 2: (-300, 0, ["west", "round", "far"])})
    t = table(d)
    assert t["turn_known"].tolist() == [0] and by(t, R.way(t, at(t, -600, 0), at(t, 0, 300))) != []
    t = table(signs(d, ("no_left_turn", "west", (0, 0), "north")))
    assert t["turn_known"].tolist() == [1] and len(t["turn_from"]) == 1
    assert t["turn_node"][0] == at(t, 0, 0)
    assert by(t, R.way(t, at(t, -600, 0), at(t, 0, 300))) == ["far", "round"]
    assert by(t, R.way(t, at(t, 0, 300), at(t, -600, 0))) in (["north", "west", "far"], ["round", "far"])  # the other way is free


def test_only_straight_on_bars_the_rest(make):
    t = table(signs(make(STAR, STAR_AT), ("only_straight_on", "west", (0, 0), "east")))
    assert [(t["said"](t["edge_road"][a]), t["said"](t["edge_road"][b])) for a, b in zip(t["turn_from"], t["turn_to"])] == [("west", "north")]


def test_no_u_turn_over_the_way_between(make):
    """A divided road: over the short way between its halves one may cross or come in, and not go back."""
    roads = {"out": ([[-300, 0, 0], [0, 0, 0]], {"oneway": "yes"}), "on": ([[0, 0, 0], [300, 0, 0]], {"oneway": "yes"}), "gap": ([[0, 0, 0], [0, 30, 0]], {}),
             "back": ([[0, 30, 0], [-300, 30, 0]], {"oneway": "yes"}), "from": ([[300, 30, 0], [0, 30, 0]], {"oneway": "yes"}), "side": ([[0, 30, 0], [0, 300, 0]], {}), "end": ([[300, 0, 0], [300, 30, 0]], {})}
    d = make(roads, {1: (0, 0, ["out", "on", "gap"]), 2: (0, 30, ["gap", "back", "from", "side"]), 3: (300, 0, ["on", "end"]), 4: (300, 30, ["end", "from"])})
    t = table(d)
    assert by(t, R.way(t, at(t, -300, 0), at(t, -300, 30))) == ["out", "gap", "back"]
    t = table(signs(d, ("no_u_turn", "out", ["gap"], "back")))
    assert len(t["turn_from"]) == 0 and t["turn_run_at"].tolist() == [0, 3]
    assert by(t, R.way(t, at(t, -300, 0), at(t, 0, 300))) == ["out", "gap", "side"]
    # past the gap, turned at the far end, or up the side street to its end and back; never straight over
    assert by(t, R.way(t, at(t, -300, 0), at(t, -300, 30))) == ["out", "gap", "side", "side", "back"] or by(t, R.way(t, at(t, -300, 0), at(t, -300, 30))) == ["out", "on", "end", "from", "back"]


def test_signs_that_leave_no_way_on_are_not_believed(make):
    t = table(signs(make(STAR, STAR_AT), ("no_left_turn", "west", (0, 0), "north"), ("no_straight_on", "west", (0, 0), "east")))
    assert len(t["turn_from"]) == 0


def test_what_of_the_relations_is_taken():
    from piedmont_bake import turns

    way = lambda role, i: {"type": "way", "ref": i, "role": role}  # noqa: E731
    line = [way("from", 1), {"type": "node", "ref": 9, "role": "via"}, way("to", 2)]
    rel = lambda i, tags, members=line: {"type": "relation", "id": i, "tags": tags, "members": members}  # noqa: E731
    got = turns.parse([rel(1, {"restriction": "no_left_turn"}), rel(2, {"restriction": "no_left_turn", "except": "bicycle;motorcar"}), rel(3, {"restriction:conditional": "no_left_turn @ (Mo-Fr)"}),
                       rel(4, {"restriction": "no_u_turn"}, [way("from", 1), way("via", 5), way("to", 2)]), rel(5, {"restriction": "no_u_turn"}, [way("from", 1), way("to", 2)]), {"type": "node", "id": 9, "lon": -76.7, "lat": 39.0}])
    assert got == [{"id": 1, "kind": "no_left_turn", "from": [1], "to": [2], "at": [-76.7, 39.0]}, {"id": 4, "kind": "no_u_turn", "from": [1], "to": [2], "via": [5]}]


def test_a_way_nobody_draws_has_the_height_of_the_earth(make):
    """Two links in a row: the node between them is on no drawn road, and was at height 0."""
    roads = {"a": ([[-300, 0, 50], [0, 0, 50]], {}), "b": ([[80, 0, 60], [300, 0, 60]], {})}
    ways = [([(0, 0), (40, 0)], {}), ([(40, 0), (60, 0), (80, 0)], {})]
    d = make(roads, {}, ways=ways)
    t = table(d)
    assert t["node_z"][at(t, 40, 0)] / 10 in (50, 60)  # no earth here: the nearest road's
    assert t["node_z"].min() >= 500 and t["point_z"].min() >= 500

    import rasterio
    from rasterio.transform import from_origin

    e, n = FRAME.origin
    with rasterio.open(d / "dem_1m.tif", "w", driver="GTiff", width=80, height=80, count=1, dtype="float32", crs=f"EPSG:{int(FRAME.epsg)}", transform=from_origin(e - 400, n + 400, 10, 10), nodata=-9999) as out:
        out.write(np.full((1, 80, 80), 53.0, "float32"))
    t = table(d)
    assert abs(t["node_z"][at(t, 40, 0)] / 10 - 53) < 0.11
    assert t["node_z"][at(t, 0, 0)] == 500 and t["node_z"][at(t, 80, 0)] == 600


def test_the_coarse_line_stays_near_the_drawn_one(make):
    x = np.linspace(0, 1000, 101)
    pts = np.column_stack([x, 80 * np.sin(x / 120), x / 50]).round(2).tolist()
    d = make({"bend": (pts, {})}, {})
    t = table(d)
    from shapely.geometry import LineString, Point

    line = LineString([[t["node_x"][t["edge_from"][0]] / 10, t["node_y"][t["edge_from"][0]] / 10], *zip(t["point_x"] / 10, t["point_y"] / 10), [t["node_x"][t["edge_to"][0]] / 10, t["node_y"][t["edge_to"][0]] / 10]])
    assert max(line.distance(Point(p[:2])) for p in pts) < R.COARSE_M + 0.1
    assert 3 < len(t["point_x"]) < 40


def test_a_bridge_not_joined_is_found(make):
    span = {"id": "x@0", "on": "road", "road": "b", "s": [0.0, 50.0], "class": "residential", "at": [600, 0]}
    d = make({**CROSS, "b": ([[600, 0, 9], [700, 0, 9]], {})}, {7: (0, 0, ["main", "side"])}, bridges=[span])
    q = R.bake(d)
    assert [b["id"] for b in q["loose"]] == ["x@0"] and len(q["pieces"]) == 1


def test_the_file_is_what_the_docs_say(make):
    d = make(CROSS, {7: (0, 0, ["main", "side"])})
    R.bake(d)
    b = (d / "web" / R.FILE).read_bytes()
    assert b[:4] == b"PMRG" and struct.unpack_from("<III", b, 4)[::2] == (1, len(b))
    n = struct.unpack_from("<I", b, 8)[0]
    size = {1: 1, 2: 1, 3: 4, 4: 4, 5: 4}
    names = []
    for i in range(n):
        name, kind, off, count = struct.unpack_from("<16sIII", b, 16 + 28 * i)
        names.append(name.rstrip(b"\0").decode())
        assert off % 4 == 0 and off + size[kind] * count <= len(b)
    doc = (R.Path(__file__).parents[2] / "docs" / "dev" / "roadgraph.md").read_text()
    assert [v for v in names if f"`{v}`" not in doc] == []
    t = R.read(b)
    assert t["edge_pts"][0] == 0 and t["edge_pts"][-1] == len(t["point_x"]) and len(t["edge_pts"]) == len(t["edge_from"]) + 1
