import copy
import unittest

from piedmont_bake import powerdoc


def pole(x, y, kind="pole", h=9.5):
    return {"kind": kind, "x": x, "y": y, "z": 1.0, "height_m": h}


class Hang(unittest.TestCase):
    def test_a_line_knows_each_support_and_its_height(self):
        d = powerdoc.hang({"supports": [pole(0, 0, "tower", 26.0), pole(300, 0, "tower", 26.0)],
                           "lines": [{"kind": "line", "voltage": "230000;115000", "coords": [[1, 0, 0], [299, 1, 0]]}]})
        ln = d["lines"][0]
        self.assertEqual([o[:2] for o in ln["on"]], [["tower", 34.0]] * 2)
        self.assertEqual(ln["coords"][1][:2], [300, 0])
        self.assertEqual({s["height_m"] for s in d["supports"]}, {34.0})
        self.assertAlmostEqual(abs(d["supports"][0]["yaw"]), 1.5708, 3)

    def test_what_is_not_mapped_gets_a_support_of_its_own(self):
        pts = [[x, 0, 0] for x in range(0, 1000, 10)]
        d = powerdoc.hang({"supports": [], "lines": [{"kind": "line", "voltage": "115000", "coords": pts}]})
        self.assertEqual(len(d["supports"]), len(d["lines"][0]["coords"]))
        self.assertTrue(all(s["inferred"] and s["kind"] == "tower" for s in d["supports"]))
        xs = [p[0] for p in d["lines"][0]["coords"]]
        self.assertTrue(all(b - a >= 120 for a, b in zip(xs, xs[1:])))

    def test_a_busbar_and_a_second_copy_go(self):
        ln = {"kind": "line", "coords": [[0, 0, 0], [40, 0, 0]]}
        mi = {"kind": "minor_line", "coords": [[0, 0, 0], [60, 0, 0]]}
        d = powerdoc.hang({"supports": [], "lines": [ln, mi, copy.deepcopy(mi)]})
        self.assertEqual([x["kind"] for x in d["lines"]], ["minor_line"])

    def test_every_wire_has_something_standing_at_both_ends_and_twice_is_once(self):
        src = {"supports": [pole(0, 0), pole(200, 5)],
               "lines": [{"kind": "minor_line", "coords": [[0, 1, 0], [40, 0, 0], [44, 0, 0], [90, 30, 0], [200, 0, 0], [203, 9, 0]]}]}
        d = powerdoc.hang(src)
        at = {(s["x"], s["y"]) for s in d["supports"]}
        for ln in d["lines"]:
            self.assertEqual(len(ln["on"]), len(ln["coords"]))
            self.assertTrue(all((p[0], p[1]) in at for p in ln["coords"]))
        self.assertEqual(powerdoc.hang(d), d)


class ClearTest(unittest.TestCase):
    """The wires over a road: clear of it at the height it is drawn at."""

    def low(self, d, t=0.5):
        (a, b), (p, q) = d["lines"][0]["coords"][:2], d["lines"][0]["on"][:2]
        span = abs(b[0] - a[0])
        f = powerdoc.LOWEST["pole"]
        return (a[2] + f * p[1]) * (1 - t) + (b[2] + f * q[1]) * t - min(6.0, span * 0.035) * 4 * t * (1 - t)

    def street(self):
        return powerdoc.hang({"supports": [pole(0, 0), pole(40, 0)], "lines": [{"kind": "minor_line", "coords": [[0, 0, 0], [40, 0, 0]]}]})

    def test_a_deck_six_metres_up_gets_taller_poles_beside_it(self):
        d = self.street()
        n = powerdoc.clear(d, [[[20, -50, 6.0], [20, 50, 6.0]]])
        self.assertEqual(n, 2)
        self.assertGreaterEqual(self.low(d), 6.0 + powerdoc.OVER_ROAD["minor_line"] - 1e-6)
        self.assertEqual([s["height_m"] for s in d["supports"]], [o[1] for o in d["lines"][0]["on"]])
        self.assertEqual(powerdoc.clear(d, [[[20, -50, 6.0], [20, 50, 6.0]]]), 0)  # and that is enough

    def test_a_street_on_the_ground_changes_nothing(self):
        d = self.street()
        was = copy.deepcopy(d)
        self.assertEqual(powerdoc.clear(d, [[[20, -50, 0.0], [20, 50, 0.0]]]), 0)
        self.assertEqual(d, was)


if __name__ == "__main__":
    unittest.main()
