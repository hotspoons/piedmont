"""The audit of a map's levels: what it calls wrong, and that it says the same whatever order the map is in."""
import json
import random

import numpy as np
import pytest

from piedmont_bake import levels

ROAD = {"kind": "road"}


@pytest.mark.parametrize(
    "za, zb, a, b, want",
    [
        (66.4, 59.2, {"bridge": True, "layer": 1}, {}, None),  # the Beltway over Connecticut Avenue
        (59.2, 66.4, {}, {"bridge": True, "layer": 1}, None),
        (62.0, 59.2, {"bridge": True}, {}, "clearance"),
        (59.0, 62.0, {"bridge": True}, {}, "order"),
        (59.0, 59.3, {}, {}, "unsorted"),
        (59.0, 59.3, {"bridge": True}, {}, "clearance"),
        (66.0, 59.0, {}, {}, None),  # nothing is mapped and the ground says it plainly
        (62.0, 59.0, {}, {}, "clearance"),
        (50.0, 57.0, {"tunnel": True, "layer": -1}, {}, None),
        (58.0, 57.0, {"tunnel": True, "layer": -1}, {}, "order"),
        (73.0, 66.0, {"bridge": True, "layer": 2}, {"bridge": True, "layer": 1}, None),
        (66.0, 60.0, {}, {"kind": "rail"}, "clearance"),  # a train is higher than a lorry
        (66.0, 60.0, {"kind": "rail", "bridge": True}, {}, None),
    ],
)
def test_what_is_wrong_at_a_crossing(za, zb, a, b, want):
    bad = levels.judge(za, zb, {**ROAD, **a}, {**ROAD, **b})
    assert (bad and bad[0]) == want
    turned = levels.judge(zb, za, {**ROAD, **b}, {**ROAD, **a})
    assert turned == bad


def test_a_steep_stretch_is_found_whole_and_noise_is_not():
    s = np.arange(0, 400, 5.0)
    z = np.interp(s, [0, 100, 160, 400], [0, 2, 14, 16])
    z[10] += 0.6  # a car on the road when the plane went over
    (one,) = levels.steep(s, z, 0.1)
    assert one[0] <= 100 and one[1] >= 160 and one[2] == pytest.approx(0.2, abs=0.01)
    assert levels.steep(s[:3], z[:3], 0.1) == []


@pytest.fixture
def site(tmp_path, monkeypatch):
    """Five roads through one point, a tier each, and a ramp that joins the top one half a metre low; and one buried."""

    class Frame:
        def from_wgs(self, x, y):
            return np.asarray(x), np.asarray(y)

        def to_enu(self, x, y):
            return x, y

    monkeypatch.setattr("piedmont_bake.network.site_frame", lambda d: Frame())

    def line(k, z):
        a = k * np.pi / 5
        return [[float(np.cos(a) * r), float(np.sin(a) * r), z] for r in range(-200, 201, 20)]

    def make(z, shuffle=None):
        br = [{"id": f"r{k}", "highway": "primary", "coords": line(k, h), "junctions": []} for k, h in enumerate(z)]
        br.append({"id": "ramp", "highway": "primary_link", "coords": [[200, 0, z[0] + 0.5], [260, 40, z[0] + 0.5], [320, 80, z[0] + 0.5]], "junctions": []})
        ways = [{"type": "Feature", "properties": {"highway": "primary", "osm_id": k, **({"bridge": "yes", "layer": str(k)} if k else {})}, "geometry": {"type": "LineString", "coordinates": [p[:2] for p in line(k, 0)[7:14]]}} for k in range(len(z))]
        if shuffle is not None:
            random.Random(shuffle).shuffle(br)
            random.Random(shuffle + 1).shuffle(ways)
        d = tmp_path / f"m{shuffle}"
        (d / "web").mkdir(parents=True, exist_ok=True)
        (d / "web" / "manifest.json").write_text(json.dumps({"branches": br, "bbox": [-400, -400, 400, 400]}))
        (d / "osm.geojson").write_text(json.dumps({"features": ways}))
        return levels.of_map(d)

    return make


def test_five_tiers_in_order_are_in_order(site):
    doc = site([0, 6, 12, 18, 24])
    assert doc["crossings"] == 10
    assert {k: v for k, v in doc["counts"].items() if v} == {"step": 1}
    assert doc["found"]["step"][0]["of"] == ["r0", "ramp"] and doc["found"]["step"][0]["size"] == 0.5
    # there is no lidar beside this map: what needs it is not said to be right
    assert doc["counts"]["buried"] is None and doc["counts"]["tunnel"] is None


def test_the_same_whatever_order_the_map_is_in(site):
    z = [0, 6, 9, 18, 13]
    docs = [json.dumps(site(z, k)) for k in range(4)]
    assert len(set(docs)) == 1
    n = json.loads(docs[0])["counts"]
    assert n["clearance"] == 2 and n["order"] == 1  # 9 over 6, 13 over 9; and the fifth tier under the fourth


def test_a_node_beside_the_spine_is_not_a_node_of_the_spine():
    from types import SimpleNamespace

    from piedmont_bake.levels import _joints

    # a loop ramp leaves the Beltway and ends on the avenue under it, five metres from the Beltway's line
    off, end = {"node": 1, "x": 0.0, "y": 0.0, "s": 0.0, "with": ["Beltway"]}, {"node": 2, "x": 5.0, "y": 20.0, "s": 480.0, "with": ["Avenue"]}
    man = {"spine": {"id": "r9", "ident": "Beltway"}, "junctions": [], "branches": [{"id": "ramp", "junctions": [off, end]}]}
    roads = [SimpleNamespace(id="spine"), SimpleNamespace(id="ramp")]
    assert [[j["node"] for j in js] for js in _joints(man, roads)] == [[1], [1, 2]]
    man["junctions"] = [{**off, "node": 3, "x": 90.0}]
    assert {j["node"] for j in _joints(man, roads)[0]} == {1, 3}
