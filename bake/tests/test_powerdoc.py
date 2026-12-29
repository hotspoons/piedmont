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


class Beside(unittest.TestCase):
    """Two lines side by side, twenty metres apart (bowie-md: 2.7 km of one hung on the towers of the other)."""

    def line(self, y, xs=range(0, 2001, 200)):
        return {"kind": "line", "voltage": "138000", "coords": [[x, y, 0] for x in xs]}

    def test_a_tower_on_one_line_is_not_taken_by_the_line_beside_it(self):
        d = powerdoc.hang({"supports": [pole(x, 0, "tower", 26.0) for x in range(0, 2001, 200)], "lines": [self.line(20), self.line(0)]})
        self.assertEqual(sorted(tuple({p[1] for p in ln["coords"]}) for ln in d["lines"]), [(0,), (20,)])
        self.assertEqual(powerdoc.fused(d), 0)
        self.assertEqual(powerdoc.hang(d), d)

    def test_nor_one_that_was_only_guessed_for_the_other(self):
        d = powerdoc.hang({"supports": [], "lines": [self.line(0), self.line(20)]})
        self.assertEqual(powerdoc.fused(d), 0)
        self.assertEqual(len(d["supports"]), 22)

    def test_a_row_of_towers_on_neither_goes_to_the_nearer(self):
        d = powerdoc.hang({"supports": [pole(x, 8, "tower", 26.0) for x in range(0, 2001, 200)], "lines": [self.line(0), self.line(20)]})
        self.assertEqual(powerdoc.fused(d), 0)
        self.assertEqual({p[1] for p in d["lines"][0]["coords"]}, {8})

    def test_a_double_circuit_shares_its_towers(self):
        d = powerdoc.hang({"supports": [pole(x, 0, "tower", 26.0) for x in range(0, 2001, 200)], "lines": [self.line(0), self.line(2)]})
        self.assertEqual([ln["coords"] for ln in d["lines"]][0], d["lines"][1]["coords"])
        self.assertEqual(len(d["supports"]), 11)
        self.assertEqual(powerdoc.fused(d), 0)  # the map has them on one row too

    def test_a_line_may_begin_at_the_free_tower_another_passes(self):
        d = powerdoc.hang({"supports": [pole(1000, 10, "tower", 26.0)], "lines": [self.line(0), {"kind": "line", "coords": [[1000, 22, 0], [1000, 300, 0], [1000, 600, 0]]}]})
        self.assertEqual(d["lines"][1]["coords"][0][:2], [1000, 10])

    def test_what_is_drawn_together_and_mapped_apart_is_counted(self):
        a, b = self.line(0), {**self.line(0), "mapped": self.line(20)["coords"]}
        self.assertGreater(powerdoc.fused({"lines": [a, b]}), 3900)

    def test_two_circuits_between_the_same_two_towers_share_the_span(self):
        a, b = ({"kind": "line", "voltage": "115000", "coords": [[0, 0, 0], [40, y, 0], [80, 0, 0]]} for y in (12, -12))
        d = powerdoc.hang({"supports": [pole(0, 0, "tower", 26.0), pole(80, 0, "tower", 26.0)], "lines": [a, b]})
        self.assertEqual([len(ln["coords"]) for ln in d["lines"]], [2, 2])
        self.assertEqual(powerdoc.fused(d), 0)

    def test_a_map_is_put_right_in_place(self):
        import json
        import tempfile
        from pathlib import Path

        a, b = self.line(500), {**self.line(500), "mapped": self.line(520)["coords"]}
        for ln in (a, b):
            ln["on"] = [["tower", 26.0, 0.0]] * 11
        power = {"lines": [a, b], "supports": [pole(x, 500, "tower", 26.0) for x in range(0, 2001, 200)]}
        with tempfile.TemporaryDirectory() as t:
            web = Path(t)
            (web / "vt/0").mkdir(parents=True)
            cells = {}
            for x in range(3):
                cells[x] = {"trails": [{"id": x, "coords": [[x * 1000 + 1, 1, 0], [x * 1000 + 9, 1, 0]]}],
                            "power": {"lines": [a, b], "supports": [s for s in power["supports"] if s["x"] // 1000 == x]}}
                (web / f"vt/0/{x}_0.json").write_text(json.dumps(cells[x]))
            (web / "manifest.json").write_text(json.dumps({"vt": {"dir": "vt/0", "size_m": 1000.0, "cells": [{"x": x, "y": 0} for x in range(3)], "counts": {"lines": 6 + 4, "supports": 11, "trails": 3}}}))
            was, now = powerdoc.again(web)
            self.assertGreater(was, 3900)
            self.assertEqual(now, 0)
            self.assertEqual(powerdoc.fused(powerdoc.of(web)[0]), 0)
            self.assertEqual(json.loads((web / "vt/0/1_0.json").read_text())["trails"], cells[1]["trails"])
            self.assertEqual(json.loads((web / "manifest.json").read_text())["vt"]["counts"], {"lines": 10, "supports": 22, "trails": 3})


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

    def test_the_whole_step_twice_is_once_whatever_the_order(self):
        import json
        import random

        roads = [[[20, -50, 6.0], [20, 50, 6.0]], [[30, -50, 8.0], [30, 50, 8.0]], [[-60, -50, 5.0], [-60, 50, 5.0]], [[300, -50, 14.0], [300, 90, 14.0]]]

        def step(d, roads):
            n = powerdoc.hang({"lines": d["lines"], "supports": d["supports"]})
            powerdoc.clear(n, roads)
            return json.loads(json.dumps(n))

        one = step({"supports": [pole(0, 0), pole(40, 0), pole(250, 0, "tower", 26.0), pole(420, 4, "tower", 26.0), pole(405, 30)],
                    "lines": [{"kind": "minor_line", "coords": [[-90, 0, 0], [0, 0, 0], [40, 0, 0], [90, 0, 0]]},
                              {"kind": "line", "coords": [[400, 30, 0], [440, 30, 0]]},  # a busbar: left out, whatever pole it had
                              {"kind": "minor_line", "coords": [[404, 40, 0], [404, 41, 0]]},
                              {"kind": "line", "voltage": "230000", "coords": [[250, 0, 0], [420, 0, 0], [700, 0, 0]]}]}, roads)
        self.assertTrue(any("mapped_m" in s for s in one["supports"]))
        self.assertEqual(step(one, roads), one)
        r = random.Random(3)
        mixed = {k: r.sample(one[k], len(one[k])) for k in one}
        self.assertEqual(step(mixed, r.sample(roads, len(roads))), one)


if __name__ == "__main__":
    unittest.main()
