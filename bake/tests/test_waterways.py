"""water.py: a river lies between its banks and does not zigzag over flat water."""
import unittest

import numpy as np
import shapely
from shapely.geometry import Polygon, box

from piedmont_bake.osm import is_water, relation_areas
from piedmont_bake.water import COVERED, _banks, _course, _covered, _whole

OFFS = np.arange(-6.0, 6.5, 1.0)


class Course(unittest.TestCase):
    def test_flat_water_with_noise_stays_on_the_mapped_line(self):
        rng = np.random.default_rng(1)
        shift = _course(8.0 + rng.normal(0, 0.03, (200, len(OFFS))), OFFS)
        self.assertLess(np.abs(np.diff(shift)).max(), 0.6)
        self.assertLess(np.abs(shift).mean(), 1.5)

    def test_a_real_channel_beside_the_line_is_found(self):
        Z = np.repeat(np.minimum(1.5, np.abs(OFFS - 4.0) * 0.5)[None, :], 60, axis=0)
        self.assertTrue(np.allclose(_course(Z, OFFS), 4.0, atol=0.3))

    def test_a_station_with_no_ground_does_not_break_it(self):
        Z = np.zeros((20, len(OFFS)))
        Z[7] = np.nan
        self.assertTrue(np.isfinite(_course(Z, OFFS)).all())


class Banks(unittest.TestCase):
    def test_midway_and_as_wide_as_the_water(self):
        P = np.column_stack([np.arange(0, 200.0, 5), np.zeros(40)])
        nrm = np.tile([0.0, 1.0], (40, 1))
        river = [box(-50, -5, 260, 15)]
        shift, wide, used = _banks(P, nrm, shapely.STRtree(river), river, 12.0)
        self.assertTrue(np.allclose(shift, 5, atol=0.1) and np.allclose(wide, 20, atol=0.1))
        self.assertEqual(used, {0})

    def test_the_mouth_of_a_creek_does_not_make_it_bulge(self):
        P = np.column_stack([np.arange(0, 200.0, 5), np.zeros(40)])
        nrm = np.tile([0.0, 1.0], (40, 1))
        river = [box(-50, -10, 260, 10).union(box(98, 0, 104, 60))]
        _, wide, _ = _banks(P, nrm, shapely.STRtree(river), river, 12.0)
        self.assertLess(wide.max(), 22)

    def test_a_river_wider_than_its_ribbon_stays(self):
        """The Potomac above Little Falls: 30 stations between banks, then 200 m of water and a ribbon 12 m wide."""
        P = np.column_stack([np.arange(0, 1000.0, 5), np.zeros(200)])
        river = box(0, -20, 150, 20).union(box(150, -100, 995, 100))
        nrm = np.tile([0.0, 1.0], (200, 1))
        shift, wide, used = _banks(P, nrm, shapely.STRtree([river]), [river], 12.0)
        self.assertEqual(used, {0})
        self.assertLess(_covered(river, [(P, wide)]), 0.2)
        brook = box(0, -10, 995, 10)
        shift, wide, used = _banks(P, nrm, shapely.STRtree([brook]), [brook], 12.0)
        self.assertGreater(_covered(brook, [(P + nrm * shift[:, None], wide)]), COVERED)

    def test_no_polygon_is_none(self):
        self.assertIsNone(_banks(np.zeros((3, 2)), np.ones((3, 2)), None, [], 12.0))


class Export(unittest.TestCase):
    def test_the_width_comes_through_to_the_map(self):
        from piedmont_bake.export import _enu_water
        from piedmont_bake.geo import Frame

        frame = Frame.at(-76.68, 39.0)
        out = _enu_water(frame, {"lines": [{"pts": [[0, 0, 5.0, 14.5], [5, 0, 5.0, 15.0]]}, {"pts": [[0, 0, 5.0], [5, 0, 5.0]]}]}, *frame.origin)
        self.assertEqual([p[3] for p in out["lines"][0]["pts"]], [14.5, 15.0])
        self.assertEqual(len(out["lines"][1]["pts"][0]), 3)


class Areas(unittest.TestCase):
    def test_an_island_is_cut_out(self):
        g = Polygon([(0, 0), (100, 0), (100, 100), (0, 100)], [[(40, 40), (60, 40), (60, 60), (40, 60)]])
        parts = _whole(g)
        self.assertAlmostEqual(sum(p.area for p in parts), 9600, delta=1)
        self.assertFalse(any(list(p.interiors) for p in parts))
        self.assertFalse(any(p.contains(shapely.Point(50, 50)) for p in parts))

    def test_a_river_mapped_in_pieces_is_one_water(self):
        way = lambda ref, pts: {"type": "way", "ref": ref, "role": "outer", "geometry": [{"lon": x, "lat": y} for x, y in pts]}
        el = {"type": "relation", "id": 3, "tags": {"type": "multipolygon", "natural": "water", "water": "river"},
              "members": [way(1, [(0, 0), (10, 0), (10, 1)]), way(2, [(10, 1), (0, 1), (0, 0)])]}
        feats, _ = relation_areas([el], is_water)
        self.assertEqual([f["properties"]["water"] for f in feats], ["river"])


if __name__ == "__main__":
    unittest.main()
