"""A traffic circle and the short ways that lead on to it are roads: network.roads' rules, pure."""
import math
import sys
import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import LineString

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from piedmont_bake import lots, network, roadends


def way(i, nodes, **tags):
    return {"id": i, "nodes": nodes, "geometry": [{"lon": 0.0, "lat": 0.0} for _ in nodes], "tags": tags}


class Circles(unittest.TestCase):
    def test_a_short_way_between_two_roads_is_a_link_and_a_turning_head_is_not(self):
        leg, head, loop = way(1, [10, 11, 12]), way(2, [20, 21]), way(3, [10, 31, 10])
        uses = {10: 2, 11: 1, 12: 3, 20: 2, 21: 1, 31: 1}
        assert network._links([leg], uses)
        assert not network._links([head], uses)  # one end meets nothing
        assert not network._links([loop], uses)  # both ends are one place
        # a chain's own second way at the node does not make it a junction
        assert not network._links([way(4, [20, 40]), way(5, [40, 21])], {20: 2, 40: 2, 21: 1})

    def test_a_short_street_with_a_name_is_a_street(self):
        court, uses = [way(1, [10, 11], name="Made Up Court")], {10: 2, 11: 1}
        assert network._street(court, uses, 35.0)
        assert not network._street(court, uses, 12.0)  # a turning head
        assert not network._street([way(1, [10, 11])], uses, 35.0)  # a driveway somebody called a street
        assert not network._street(court, {10: 1, 11: 1}, 35.0)  # it comes off nothing

    def test_a_ring_comes_out_round_closed_and_as_big_as_it_was_drawn(self):
        a = np.linspace(0, 2 * math.pi, 9)
        raw, sm = network.smooth_ring(LineString(np.column_stack([100 + 10 * np.cos(a), 50 + 10 * np.sin(a)])))
        r = np.hypot(sm[:, 0] - 100, sm[:, 1] - 50)
        assert np.allclose(sm[0], sm[-1])
        assert len(sm) == len(raw)
        assert 9.2 < r.min() and r.max() - r.min() < 0.35

    def test_the_probe_finds_a_leg_that_is_not_drawn_and_not_a_way_out_of_the_world(self):
        w = [
            {"id": 1, "coords": [(0, 0), (1, 0)], "tags": {}},
            {"id": 2, "coords": [(2, 0), (3, 0), (2, 1), (2, 0)], "tags": {"junction": "roundabout"}},
            {"id": 3, "coords": [(1, 0), (1.5, 0)], "tags": {}},
            {"id": 4, "coords": [(1.5, 0), (2, 0)], "tags": {}},
            {"id": 5, "coords": [(3, 0), (9, 0)], "tags": {}},
        ]
        gaps = roadends.missing_links(w, {1, 2})
        assert [sorted(v["id"] for v in g) for g in gaps] == [[3, 4]]
        assert roadends.missing_links(w, {1, 2, 3, 4}) == []

    def test_a_lawn_is_wide_and_a_strip_of_turf_between_aisles_is_not(self):
        rgb = np.full((3, 80, 80), 90.0)
        rgb[:, 10:50, 10:50] = np.array([112, 114, 88.0])[:, None, None]
        rgb[:, 60:64, :] = np.array([112, 114, 88.0])[:, None, None]
        lawn = lots.lawn_ground(rgb)
        assert lawn[30, 30]
        assert not lawn[62, 40] and not lawn[5, 70]

    def test_the_legs_a_road_splits_into_start_as_wide_as_it(self):
        def road(lanes, *pts, oneway=None):
            return {"highway": "tertiary", "lanes": lanes, "oneway": oneway, "geometry": {"type": "LineString", "coordinates": [list(map(float, p)) for p in pts]}}

        main = road(2, (-200, 0), (0, 0))
        out, back = road(1, (0, 0), (30, 9), oneway="yes"), road(1, (30, -9), (0, 0), oneway="yes")
        assert network.forks([main, out, back]) == {(1, 0): 0, (2, -1): 0}
        # one narrower way going on is a joint, and a side street is a side street
        assert network.forks([main, out]) == {}
        assert network.forks([main, out, road(1, (0, 0), (0, 40))]) == {}


if __name__ == "__main__":
    unittest.main()
