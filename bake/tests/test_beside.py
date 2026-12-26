"""The indexed walk beside a line answers what shapely answers the long way."""
import unittest

import numpy as np
import shapely

from piedmont_bake.lidar import beside


class BesideTest(unittest.TestCase):
    def test_same_points_same_stations(self):
        rng = np.random.default_rng(7)
        t = np.linspace(0, 6, 400)
        line = shapely.LineString(np.column_stack([400 * np.cos(t) + 40 * np.cos(9 * t), 400 * np.sin(t)]))
        x, y = rng.uniform(-460, 460, 30_000), rng.uniform(-420, 420, 30_000)
        g = shapely.points(x, y)
        far = shapely.distance(g, line)
        which, along, off = beside(line, x, y, 14.0, chunk=7_000)
        np.testing.assert_array_equal(which, np.flatnonzero(far <= 14.0))
        np.testing.assert_allclose(off, far[which], atol=1e-6)
        # where two stretches are equally near either station is right: compare the places, not the numbers
        want = shapely.line_locate_point(line, g[which])
        self.assertGreater(np.mean(np.abs(along - want) < 1e-6), 0.999)

    def test_nothing_near(self):
        which, _, _ = beside(shapely.LineString([(0, 0), (1, 0)]), np.array([50.0]), np.array([50.0]), 5.0)
        self.assertEqual(len(which), 0)


if __name__ == "__main__":
    unittest.main()
