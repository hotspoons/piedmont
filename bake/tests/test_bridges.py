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


def test_its_own_deck_does_not_cross_over_it():
    mine = [{"kind": "bridge", "s_start": 100.0, "s_end": 300.0, "deck_z_max": 30.0}]
    old = [{"kind": "gantry", "s_start": 150.0, "s_end": 150.0, "deck_z_min": 29.0}, {"kind": "overpass", "s_start": 200.0, "s_end": 210.0, "deck_z_min": 36.0}, {"kind": "overpass", "s_start": 400.0, "s_end": 410.0, "deck_z_min": 29.0}]
    assert [r["s_start"] for r in with_records(old, mine)] == [100.0, 200.0, 400.0]
