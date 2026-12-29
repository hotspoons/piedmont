"""What the game is told of a bridge: where on the road, how high, and over what (`bridgedoc.py`)."""
import json

import numpy as np
import pytest

from piedmont_bake import bridgedoc

rasterio = pytest.importorskip("rasterio")


class Flat:
    """a frame whose degrees, whose metres on the grid and whose own metres are one and the same"""

    def from_wgs(self, x, y):
        return np.asarray(x, float), np.asarray(y, float)

    def to_enu(self, x, y):
        return x, y

    def to_enu3(self, x, y, z):
        return x, y, z


def way(c, **t):
    return {"properties": {k.replace("__", ":"): v for k, v in t.items()}, "geometry": {"type": "LineString", "coordinates": c}}


@pytest.fixture
def site(tmp_path, monkeypatch):
    monkeypatch.setattr("piedmont_bake.network.site_frame", lambda d: Flat())
    monkeypatch.setattr("piedmont_bake.grade.enu_to_utm", lambda f, x, y: (x, y))

    def make(features, branches, earth=lambda x, y: np.full_like(x, 0.0), **man):
        web = tmp_path / "web"
        web.mkdir(exist_ok=True)
        x, y = np.meshgrid(np.arange(-299.5, 300), np.arange(299.5, -300, -1))
        z = earth(x, y).astype("float32")
        with rasterio.open(tmp_path / "dem_1m.tif", "w", driver="GTiff", width=600, height=600, count=1, dtype="float32", nodata=-9999, transform=rasterio.transform.from_origin(-300, 300, 1, 1)) as d:
            d.write(z, 1)
        (tmp_path / "osm.geojson").write_text(json.dumps({"features": features}))
        (web / "manifest.json").write_text(json.dumps({"bbox": [-300, -300, 300, 300], "branches": branches, **man}))
        return bridgedoc.of_map(tmp_path)["bridges"]

    return make


def road(rid, c, hw="primary", **k):
    return {"id": rid, "coords": c, "highway": hw, "lanes": 2, **k}


def test_a_road_over_a_road_a_railway_and_a_river(site):
    got = site(
        [
            way([[-60, 0], [60, 0]], highway="primary", bridge="yes", layer="1", bridge__structure="arch"),
            way([[-20, -90], [-20, 90]], railway="rail"),
            way([[30, -90], [30, 90]], waterway="river", width="20"),
        ],
        [road("up", [[-200, 0, 8], [200, 0, 8]]), road("low", [[0, -200, 0.1], [0, 200, 0.1]], "residential")],
    )
    assert [q["id"] for q in got] == ["up@140"]
    q = got[0]
    assert q["s"] == [140.0, 260.0] and q["length"] == 120 and q["high"] == pytest.approx(8, abs=0.1)
    assert q["tags"] == {"structure": "arch", "layer": 1}
    assert [u["on"] for u in q["under"]] == ["rail", "road", "water"]
    a, b = q["under"][1]["s"]
    assert (a + b) / 2 == pytest.approx(200, abs=0.5) and 8 < b - a < 14
    assert "lift" not in q


def test_a_road_that_lies_in_the_river_is_put_up(site):
    valley = lambda x, y: np.where(np.abs(x) < 40, 0.0, 10.0)  # noqa: E731
    c = [[float(x), 0.0, 0.1 if abs(x) < 40 else 10.1] for x in range(-200, 201, 5)]
    q = site([way([[-44, 0], [44, 0]], highway="primary", bridge="yes")], [road("up", c)], valley)[0]
    assert min(z for _, z in q["lift"]) > 9 and q["high"] > 9


def test_a_footway_beside_the_paving_is_the_bridges_walk_and_one_by_itself_a_bridge(site):
    got = site(
        [
            way([[-50, 0], [50, 0]], highway="primary", bridge="yes"),
            way([[-50, -7], [42, -7], [50, -25]], highway="footway", bridge="yes", width="2.5"),
            way([[-10, 100], [0, 100]], highway="footway", bridge="yes"),
            way([[0, 100], [15, 100]], highway="footway", bridge="yes", surface="wood"),
        ],
        [road("up", [[-200, 0, 6], [200, 0, 6]])],
    )
    assert [q["on"] for q in got] == ["road", "path"]
    assert got[0]["walk"] == {"right": 2.5}
    assert got[0]["walk_at"] == [[[-50, -7], [42, -7], [50, -25]]]
    assert got[1]["length"] == 25 and got[1]["tags"]["surface"] == "wood" and got[1]["line"][0][:2] == [-10, 100]


def test_a_bridge_of_a_road_the_map_does_not_have_is_left_out(site):
    assert site([way([[-50, 80], [50, 80]], highway="motorway", bridge="yes")], [road("up", [[-200, 0, 6], [200, 0, 6]])]) == []


def test_ways_are_chained_only_where_nothing_forks():
    w = lambda *c: {"c": np.array(c, float), "kind": "path", "t": {}}  # noqa: E731
    assert [len(r) for r in bridgedoc.chains([w((0, 0), (5, 0)), w((9, 0), (5, 0)), w((20, 0), (30, 0))])] == [2, 1]
    assert sorted(len(r) for r in bridgedoc.chains([w((0, 0), (5, 0)), w((5, 0), (9, 0)), w((5, 0), (5, 9))])) == [1, 1, 1]


def test_a_viaduct_is_an_arch_only_if_most_of_it_is():
    w = lambda m, **t: {"c": np.array([[0.0, 0.0], [m, 0.0]]), "t": t, "also": []}  # noqa: E731
    short = [w(20, bridge="yes", **{"bridge:structure": "arch"}), w(200, bridge="viaduct")]
    assert bridgedoc._tags_of(bridgedoc._mostly(short)) == {"bridge": "viaduct"}
    assert bridgedoc._tags_of(bridgedoc._mostly([short[0], w(15, bridge="yes")]))["structure"] == "arch"
