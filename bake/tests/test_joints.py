"""A street that is two OSM ways end to end is one line through the shared node (network.end_joints)."""
from __future__ import annotations

import math
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from piedmont_bake import network  # noqa: E402


def way(*pts, highway="tertiary", oneway="yes"):
    return {"highway": highway, "oneway": oneway, "geometry": {"type": "LineString", "coordinates": [list(map(float, p)) for p in pts]}}


def samples(pts):
    from shapely.geometry import LineString

    ln = LineString(pts)
    return np.array([ln.interpolate(v).coords[0] for v in np.arange(0.0, ln.length + 0.01, 2.0)])


class EndJointsTest(unittest.TestCase):
    A = way((-200, 0), (0, 0))
    B = way((0, 0), (190, 60))

    def test_two_ways_of_one_street_are_joined(self):
        side = way((0, 0), (0, 100), oneway=None)
        self.assertEqual(network.end_joints([self.A, self.B, side]), {(0, -1): (1, 0), (1, 0): (0, -1)})

    def test_what_is_not_the_same_road_is_left_alone(self):
        for other in (way((0, 0), (0, 100)), way((190, 60), (0, 0)), way((0, 0), (190, 60), oneway=None), way((0, 0), (190, 60), highway="trunk")):
            self.assertEqual(network.end_joints([self.A, other]), {})

    def test_the_ball_of_a_court_is_not_an_end(self):
        court = way((200, 0), (0, 0), (-30, 20), (-60, 0), (-30, -20), (0, 0), oneway=None)
        street = way((0, 0), (190, 60), oneway=None)
        self.assertNotIn((0, -1), network.end_joints([court, street]))


class SmoothJoinedTest(unittest.TestCase):
    def test_the_bend_at_the_node_is_shared_out(self):
        a, b = samples([(-200, 0), (0, 0)]), samples([(0, 0), (190, 60)])
        sa, sb = network.smooth_joined(a, None, b[1:]), network.smooth_joined(b, a[::-1][1:], None)
        self.assertLess(math.dist(sa[-1], sb[0]), 0.1)
        turn = lambda u, v: abs(math.degrees(math.atan2(u[1], u[0]) - math.atan2(v[1], v[0])))
        self.assertLess(turn(sa[-1] - sa[-2], sb[1] - sb[0]), 2.0)  # 17.5 degrees in the map
        self.assertTrue(np.allclose(sa[0], a[0]) and np.allclose(sb[-1], b[-1]))
        self.assertEqual((len(sa), len(sb)), (len(a), len(b)))

    def test_an_end_with_nothing_beyond_it_stays_on_its_node(self):
        a = samples([(-200, 0), (-50, 30), (0, 0)])
        s = network.smooth_joined(a)
        self.assertTrue(np.allclose(s[0], a[0]) and np.allclose(s[-1], a[-1]))


if __name__ == "__main__":
    unittest.main()
