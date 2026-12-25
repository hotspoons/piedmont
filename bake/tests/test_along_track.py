"""The drawn line of a road and the line it was measured along are two different metres.

MD 450 at Patuxent River Road, 2026-12-25: the smoothing pulled a hairpin 24 m back down its own
leg, so the road stopped short of its junction, and the profile was then read 44 m out of step, so
one carriageway stood 2.2 m in the air on a 5 % hill.

    bake/.venv/bin/python -m unittest tests.test_along_track
"""
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from piedmont_bake import export, network  # noqa: E402


def hairpin(leg=200.0, gap=4.0, step=2.0):
    """East for `leg` metres, then back west, `gap` metres apart at the open end."""
    x = np.arange(0.0, leg, step)
    out = np.column_stack([x, np.interp(x, [0, leg], [0.0, gap / 2])])
    back = np.column_stack([x[::-1], np.interp(x[::-1], [0, leg], [gap, gap / 2])])
    return np.vstack([out, [[leg, gap / 2]], back])


class SmoothTest(unittest.TestCase):
    def test_the_tip_of_a_hairpin_stays_where_it_is(self):
        raw = hairpin()
        sm = export._smooth_on_line(raw)
        self.assertEqual(len(sm), len(raw))
        self.assertAlmostEqual(float(sm[:, 0].max()), 200.0, places=6)
        self.assertEqual(len(export._hairpins(raw)), 1)

    def test_a_bend_is_not_a_hairpin(self):
        a = np.linspace(0, np.pi / 2, 60)
        self.assertEqual(export._hairpins(np.column_stack([100 * np.sin(a), 100 * np.cos(a)])), [])


class AlongTrackTest(unittest.TestCase):
    def test_a_height_is_read_at_the_same_place_not_the_same_metre(self):
        # a zigzag the smoothing shortens a lot, climbing with x
        x = np.arange(0.0, 400.0, 2.0)
        raw = np.column_stack([x, 1.5 * np.sin(x / 6.0)])
        sm = export._smooth_on_line(raw)
        track = export.AlongTrack(raw, sm)
        cum = lambda p: np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))])  # noqa: E731
        s_raw, s_sm = cum(raw), cum(sm)
        self.assertGreater(s_raw[-1] - s_sm[-1], 5.0)  # the two metres really do differ here
        z = np.interp(track.to_raw(s_sm), s_raw, x * 0.05)
        np.testing.assert_allclose(z, sm[:, 0] * 0.05, atol=0.35)
        np.testing.assert_allclose(track.to_drawn(track.to_raw(s_sm)), s_sm, atol=1e-6)

    def test_records_move_and_keep_their_other_keys(self):
        track = export.AlongTrack([[0, 0], [0, 10], [10, 10]], [[0, 0], [0, 5], [5, 5]])
        self.assertEqual(track.record({"s_start": 10.0, "s_end": 20.0, "kind": "bridge", "s": None}), {"s_start": 5.0, "s_end": 10.0, "kind": "bridge", "s": None})


class SplitHairpinTest(unittest.TestCase):
    @staticmethod
    def way(wid, nodes, pts):
        return {"id": wid, "nodes": nodes, "geometry": [{"lon": -76.7 + x * 1e-5, "lat": 39.0 + y * 1e-5} for x, y in pts], "tags": {"oneway": "yes"}}

    def test_two_carriageways_joined_at_a_shared_node_are_two_roads(self):
        up = self.way(1, [10, 11], [(0, 0), (100, 0)])
        down = self.way(2, [11, 12], [(100, 0), (0, 10)])
        self.assertEqual([[w["id"] for w in c] for c in network.split_hairpins([up, down], {11: 3})], [[1], [2]])
        # nothing else at the tip: a turning loop, one road
        self.assertEqual(len(network.split_hairpins([up, down], {11: 2})), 1)

    def test_a_road_that_carries_on_is_not_split(self):
        a = self.way(1, [10, 11], [(0, 0), (100, 0)])
        b = self.way(2, [11, 12], [(100, 0), (200, 40)])
        self.assertEqual(len(network.split_hairpins([a, b], {11: 4})), 1)


if __name__ == "__main__":
    unittest.main()
