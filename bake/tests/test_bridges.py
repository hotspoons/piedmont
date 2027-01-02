"""A road is as high as its bridge, and not as low as what the bridge is over (`bridges.py`)."""
import json

import numpy as np
import pytest

from piedmont_bake.bridges import Bridges, deck_heights, with_records

S = np.arange(0.0, 400.0, 2.0)
LEAD = (np.arange(-40.0, 0.0, 2.0), np.full(20, 10.0))
TAIL = (np.arange(402.0, 440.0, 2.0), np.full(19, 14.0))
ARCH = 10 + 4 * S / 400 + 12 * np.sin(np.pi * S / 400)


def test_the_measured_deck_with_lorries_on_it_a_road_over_it_and_the_river_under_it():
    r = ARCH.copy()
    r[20:26] += 4.0  # a lorry
    r[90:100] = ARCH[90:100] + 7  # a road over it
    r[120:140] = -0.4  # the river, where the survey fell between two decks
    z = deck_heights(S, LEAD, TAIL, r)
    assert np.max(np.abs(z - ARCH)) < 0.7
    assert np.max(np.abs(np.diff(z)) / 2) < 0.13


def test_nothing_measured_runs_evenly_from_side_to_side():
    z = deck_heights(S, LEAD, TAIL, np.full(len(S), np.nan))
    assert np.all(np.diff(z) > -0.02)
    assert z[100] == pytest.approx(12.0, abs=0.3)


def test_half_measured_joins_what_there_is():
    r = ARCH.copy()
    r[100:] = np.nan
    z = deck_heights(S, LEAD, TAIL, r)
    assert z[80] == pytest.approx(ARCH[80], abs=0.3)
    assert z[150] == pytest.approx(np.interp(S[150], [S[99], 402], [ARCH[99], 14.0]), abs=0.6)


def test_a_road_that_starts_under_another_ones_deck_stays_under_it():
    r = np.full(len(S), 6.0)
    r[-20:] = 14.0  # the other's deck, over the last 40 m
    z = deck_heights(S, ([], []), ([], []), r)
    assert np.max(np.abs(z - 6.0)) < 0.3


def test_nothing_known_is_nothing_said():
    assert deck_heights(S, ([], []), ([], []), np.full(len(S), np.nan)) is None


class Flat:
    """a frame whose degrees are metres"""

    def from_wgs(self, x, y):
        return np.asarray(x, float), np.asarray(y, float)


def site(tmp_path, ways):
    (tmp_path / "osm.geojson").write_text(json.dumps({"features": [{"properties": {"highway": "primary", "bridge": b}, "geometry": {"type": "LineString", "coordinates": c}} for b, c in ways]}))
    return Bridges(tmp_path, Flat())


def test_only_a_bridge_the_road_is_on_counts(tmp_path):
    from shapely.geometry import LineString

    b = site(tmp_path, [("yes", [[100, 0], [150, 0]]), ("yes", [[160, 0], [200, 0]]), ("yes", [[300, -20], [300, 20]]), ("no", [[350, 0], [380, 0]]), ("yes", [[100, 9], [150, 9]])])
    assert b.spans(LineString([(0, 0), (500, 0)])) == [(100.0, 200.0)]


def test_a_road_ending_on_a_bridge_goes_by_the_road_that_goes_on(tmp_path):
    from shapely.geometry import LineString

    b, line, s = site(tmp_path, [("yes", [[100, 0], [200, 0]])]), LineString([(0, 0), (200, 0)]), np.arange(0.0, 201.0, 2.0)
    z = np.where(s < 100, 20.0, 5.0)
    assert b.grounded_ends(line, s, z) == [((0.0, 0.0), 20.0)]
    up, rec = b.lift(line, s, z, (None, 24.0))
    assert up[-1] == pytest.approx(24.0, abs=0.3) and np.all(np.diff(up) > -0.05)
    assert [r["kind"] for r in rec] == ["bridge"] and (rec[0]["s_start"], rec[0]["s_end"]) == (100.0, 200.0)


def test_without_a_surface_a_real_deck_stays_and_a_held_fill_does_not(tmp_path):
    """A pruned map has no lidar surface. The ends of a bridge are on the ground again, so the deck
    cannot be a line between them. A span already at a deck's height keeps it; a span the old fill
    held tens of metres up is put at a road's clearance."""
    import numpy as np
    import rasterio
    from rasterio.transform import from_origin
    from shapely.geometry import LineString

    n = 80
    with rasterio.open(tmp_path / "dem_1m.tif", "w", driver="GTiff", height=n, width=n, count=1, dtype="float32",
                       crs="EPSG:32618", transform=from_origin(0.0, float(n), 1.0, 1.0), nodata=-9999.0) as dst:
        dst.write(np.full((n, n), 10.0, np.float32), 1)
    b = site(tmp_path, [("yes", [[20, 10], [50, 10]])])
    line, s = LineString([(0, 10), (70, 10)]), np.arange(0.0, 71.0, 2.0)
    kept, _ = b.lift(line, s, np.where((s >= 20) & (s <= 50), 19.0, 10.0))
    assert np.median(kept[(s >= 20) & (s <= 50)]) == pytest.approx(19.0, abs=0.2)
    lowered, _ = b.lift(line, s, np.where((s >= 20) & (s <= 50), 40.0, 10.0))
    assert np.median(lowered[(s >= 20) & (s <= 50)]) == pytest.approx(15.5, abs=0.2)
    # a span the map puts above something, whose profile was put back on the earth, is a deck again
    (tmp_path / "osm.geojson").write_text(json.dumps({"features": [{"properties": {"highway": "primary", "bridge": "yes", "layer": "1"}, "geometry": {"type": "LineString", "coordinates": [[20, 10], [50, 10]]}}]}))
    above, _ = Bridges(tmp_path, Flat()).lift(line, s, np.full(len(s), 10.0))
    assert np.median(above[(s >= 20) & (s <= 50)]) == pytest.approx(15.5, abs=0.2)


def test_without_a_surface_a_deck_over_a_creek_does_not_follow_the_creek(tmp_path):
    """The earth under a bridge is the creek, not the deck. A clearance over that earth at every station
    laid Pennsylvania Avenue on Rock Creek and Potomac Parkway."""
    import numpy as np
    import rasterio
    from rasterio.transform import from_origin
    from shapely.geometry import LineString

    n = 80
    earth = np.full((n, n), 13.0, np.float32)
    earth[:, 28:48] = 1.0
    with rasterio.open(tmp_path / "dem_1m.tif", "w", driver="GTiff", height=n, width=n, count=1, dtype="float32",
                       crs="EPSG:32618", transform=from_origin(0.0, float(n), 1.0, 1.0), nodata=-9999.0) as dst:
        dst.write(earth, 1)
    (tmp_path / "osm.geojson").write_text(json.dumps({"features": [{"properties": {"highway": "primary", "bridge": "yes", "layer": "1"}, "geometry": {"type": "LineString", "coordinates": [[20, 10], [55, 10]]}}]}))
    line, s = LineString([(0, 10), (70, 10)]), np.arange(0.0, 71.0, 2.0)
    z = np.where((s < 20) | (s > 55), 13.0, 1.0)
    up, _ = Bridges(tmp_path, Flat()).lift(line, s, z)
    deck = up[(s >= 24) & (s <= 50)]
    assert float(np.min(deck)) > 11.0
    assert float(np.max(deck) - np.min(deck)) < 1.5


def test_a_tunnel_is_not_raised_to_the_earth_over_it(tmp_path):
    """The bare earth over a tunnel is the street. Raising the road to it lays the tunnel on the street."""
    import numpy as np
    import rasterio
    from rasterio.transform import from_origin
    from shapely.geometry import LineString

    from piedmont_bake.export import lift_to_dem

    n = 40
    with rasterio.open(tmp_path / "dem_1m.tif", "w", driver="GTiff", height=n, width=n, count=1, dtype="float32",
                       crs="EPSG:32618", transform=from_origin(0.0, float(n), 1.0, 1.0), nodata=-9999.0) as dst:
        dst.write(np.full((n, n), 20.0, np.float32), 1)
    (tmp_path / "osm.geojson").write_text(json.dumps({"features": [{"properties": {"highway": "primary", "tunnel": "yes", "layer": "-1"}, "geometry": {"type": "LineString", "coordinates": [[5, 10], [30, 10]]}}]}))
    line, s = LineString([(0, 10), (35, 10)]), np.arange(0.0, 36.0, 1.0)
    pts = np.array([line.interpolate(v).coords[0] for v in s])
    z = np.where((s >= 5) & (s <= 30), 13.0, 20.0)
    up = lift_to_dem(z, pts, tmp_path / "dem_1m.tif", Bridges(tmp_path, Flat()).under_earth(line, s))
    assert np.max(np.abs(up[(s >= 8) & (s <= 27)] - 13.0)) < 0.2
    assert np.max(np.abs(up[s < 3] - 20.0)) < 0.2


def test_its_own_deck_does_not_cross_over_it():
    mine = [{"kind": "bridge", "s_start": 100.0, "s_end": 300.0, "deck_z_max": 30.0}]
    old = [{"kind": "gantry", "s_start": 150.0, "s_end": 150.0, "deck_z_min": 29.0}, {"kind": "overpass", "s_start": 200.0, "s_end": 210.0, "deck_z_min": 36.0}, {"kind": "overpass", "s_start": 400.0, "s_end": 410.0, "deck_z_min": 29.0}]
    assert [r["s_start"] for r in with_records(old, mine)] == [100.0, 200.0, 400.0]
