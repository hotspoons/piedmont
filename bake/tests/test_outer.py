"""The outer world's planning, and the heights along its edges. No files, no network."""
import unittest

import numpy as np

from piedmont_bake import outerplan as P
from piedmont_bake.outer import grade
from piedmont_bake.pyramid import Tile, tile_bounds

CROFTON = (-76.75, 38.95, -76.62, 39.05)


class Plan(unittest.TestCase):
    def test_same_answer_every_time(self):
        self.assertEqual(P.plan(CROFTON), P.plan(CROFTON))
        self.assertEqual(len(P.plan(CROFTON)), len(set(P.plan(CROFTON))))

    def test_quads_are_closed(self):
        for reach in (15_000, 120_000, P.REACH_M):
            tiles = set(P.plan(CROFTON, reach))
            for t in tiles:
                kids = [k for k in tiles if k.z == t.z + 1 and k.parent() == t]
                self.assertIn(len(kids), (0, 4), t)
                if t.z > P.ZMIN:
                    self.assertIn(t.parent(), tiles)

    def test_reach(self):
        for reach in (15_000, 120_000, P.REACH_M):
            tiles = P.plan(CROFTON, reach)
            roots = [t for t in tiles if t.z == P.ZMIN]
            # whichever way: a point just within the reach is on a root tile
            for dlon, dlat in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                lon = (CROFTON[2] if dlon > 0 else CROFTON[0]) + dlon * (reach * 0.99) / (P.M_PER_DEG * 0.777)
                lat = (CROFTON[3] if dlat > 0 else CROFTON[1]) + dlat * (reach * 0.99) / P.M_PER_DEG
                self.assertTrue(any(b[0] <= lon <= b[2] and b[1] <= lat <= b[3] for b in (tile_bounds(t.z, t.x, t.y) for t in roots)))
        # the finest ring goes all the way round, as far as it says
        fine = [t for t in P.plan(CROFTON) if t.z == 13]
        far = max(P.gap_m(t, CROFTON) for t in fine)
        self.assertGreater(far, P.RINGS[0][1] * 0.8)
        self.assertEqual(P.plan(CROFTON, 0), [])

    def test_light(self):
        self.assertLess(len(P.plan(CROFTON)), 2200)

    def test_blocks_hold_every_tile_once(self):
        tiles = P.plan(CROFTON)
        got = [t for b in P.blocks(tiles).values() for t in b]
        self.assertEqual(sorted(got, key=str), sorted(tiles, key=str))
        for (z, bx, by), ts in P.blocks(tiles).items():
            w, s, e, n = P.block_bounds(z, bx, by)
            for t in ts:
                b = tile_bounds(t.z, t.x, t.y)
                self.assertTrue(w <= b[0] + 1e-9 and b[2] <= e + 1e-9 and s <= b[1] + 1e-9 and b[3] <= n + 1e-9)


class Heights(unittest.TestCase):
    def test_neighbours_have_the_same_numbers_on_their_edge(self):
        n = 16
        a = np.random.default_rng(1).normal(100, 20, (2 * n + 2, 2 * n + 2))
        nw, ne = P.cut_heights(a, 1, 1, n), P.cut_heights(a, 1, 1 + n, n)
        sw, se = P.cut_heights(a, 1 + n, 1, n), P.cut_heights(a, 1 + n, 1 + n, n)
        np.testing.assert_array_equal(nw[:, -1], ne[:, 0])
        np.testing.assert_array_equal(sw[:, -1], se[:, 0])
        np.testing.assert_array_equal(nw[-1], sw[0])
        np.testing.assert_array_equal(ne[-1], se[0])
        # and inside they are the cells themselves
        np.testing.assert_allclose(nw[1:-1, 1:-1], a[2 : n, 2 : n], rtol=1e-6)

    def test_no_step_at_the_line_between_two_surveys(self):
        n = 200
        inside = np.zeros((n, n), bool)
        inside[:, :100] = True
        ramp = np.tile(np.linspace(0, 40, n), (n, 1))
        out = P.join(inside, ramp, ramp + 7, (5.0, 5.0))
        np.testing.assert_array_equal(out[:, :100], ramp[:, :100])
        step = out[:, 100] - out[:, 99] - (ramp[:, 100] - ramp[:, 99])
        self.assertLess(np.abs(step).max(), 0.5)
        self.assertGreater((out - ramp)[:, -1].min(), 6.9)

    def test_all_or_nothing_inside(self):
        a, b = np.zeros((4, 4)), np.ones((4, 4))
        self.assertIs(P.join(np.ones((4, 4), bool), a, b, (1, 1)), a)
        self.assertIs(P.join(np.zeros((4, 4), bool), a, b, (1, 1)), b)


class Colour(unittest.TestCase):
    def test_a_tile_is_graded_the_same_whatever_is_beside_it(self):
        # about a fixed grey and not the tile's own mean: two tiles agree along the edge they share
        px = np.array([90.0, 100.0, 70.0]).reshape(3, 1, 1)
        dark, light = np.concatenate([px, px * 0.2], 2), np.concatenate([px, px * 2], 2)
        np.testing.assert_allclose(grade(dark, 80)[:, 0, 0], grade(light, 80)[:, 0, 0])


if __name__ == "__main__":
    unittest.main()
