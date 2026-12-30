"""streambed.py: the channel read off the survey, and water put into a map that is already exported."""
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from piedmont_bake import streambed as S
from piedmont_bake import geology
from piedmont_bake.geo import Frame
from piedmont_bake.water import UNKNOWN, _course, _rock_at, held, put


class Survey:
    """A stream of a given width down the middle of a valley running east, a wiggle off the mapped line."""

    def __init__(self, width=6.0, off=1.5, fall=0.01, fill=None):
        self.width, self.off, self.fall, self.fill = width, off, fall, fill

    def at(self, x, y):
        x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
        d = np.maximum(0.0, np.abs(y - self.off) - self.width / 2)
        z = 40.0 - x * self.fall + d * 0.5
        if self.fill:
            z = np.where((x > self.fill[0]) & (x < self.fill[1]), 46.0, z)
        return z


LINE = np.column_stack([np.arange(0, 400.0, 5), np.zeros(80)])


class Channel(unittest.TestCase):
    def test_the_middle_the_width_and_the_banks_are_the_surveys(self):
        for width in (3.0, 6.0, 11.0):
            c = S.measure_channel(LINE, Survey(width), "stream", 4.0, _course)
            inner = slice(5, -5)
            self.assertLess(np.abs(c["P"][inner, 1] - 1.5).max(), 0.6)
            self.assertLess(np.abs(np.median(c["wide"][inner]) - width), 1.2, width)
            # half a metre up for each metre out, whichever side
            rise = np.diff(np.median(c["banks"][inner], axis=0), axis=1)
            self.assertTrue(np.allclose(rise, 0.5 * np.diff(S.BANK_AT), atol=0.35), rise)

    def test_it_never_runs_uphill(self):
        rng = np.random.default_rng(3)
        z = 10 - np.arange(200) * 0.01 + rng.normal(0, 0.2, 200)
        self.assertLessEqual(np.diff(S.falling(z)).max(), 1e-9)
        c = S.measure_channel(LINE, Survey(), "stream", 4.0, _course)
        self.assertLessEqual(np.diff(c["z"]).max(), 1e-9)

    def test_a_fill_across_it_is_a_run_underground(self):
        c = S.measure_channel(LINE, Survey(fill=(200, 230)), "stream", 4.0, _course)
        self.assertEqual(len(c["under"]), 1)
        a, b = c["under"][0]
        self.assertTrue(195 <= LINE[a, 0] <= 215 and 215 <= LINE[b, 0] <= 235, c["under"])
        # and the water goes on below it at the height it had
        self.assertLess(c["z"][a : b + 1].max(), 39.0)

    def test_a_tight_bend_does_not_fold_over_itself(self):
        a = np.linspace(0, np.pi, 12)
        P = np.column_stack([4 * np.sin(a), 4 * np.cos(a)])
        w = S.unfold(P, np.full(12, 14.0))
        inner = P - S.normals(P) * (w / 2)[:, None]
        outer = P + S.normals(P) * (w / 2)[:, None]
        way = np.diff(P, axis=0)
        for edge in (inner, outer):
            self.assertGreaterEqual((np.diff(edge, axis=0) * way).sum(axis=1).min(), -1e-6)

    def test_what_is_written_fits_the_line(self):
        c = S.measure_channel(LINE, Survey(), "stream", 4.0, _course)
        f = S.fields(c, 1.0, "schist")
        self.assertEqual(len(f["banks"]), 8 * len(c["P"]))
        self.assertTrue(all(isinstance(v, int) and v >= 0 for v in f["banks"]))
        self.assertEqual(len(f["rough"]), len(c["P"]))
        self.assertIn(f["bed"], ("rocky", "gravel", "sandy", "muddy"))


class Rock(unittest.TestCase):
    def said(self, answer):
        """What `_rock_at` makes of an answer of the geology service, or of its failing."""
        def get(params, cache):
            if isinstance(answer, Exception):
                raise answer
            return answer
        was, geology._get = geology._get, get
        try:
            return _rock_at(Path("."), Frame.at(-100.0, 40.0), 0.0, 0.0)
        finally:
            geology._get = was

    def units(self, *lith):
        return {"success": {"data": [{"lith": q} for q in lith]}}

    def test_what_nobody_knows_is_no_rock_and_stops_nothing(self):
        for a in (OSError("no network"), {}, {"success": None}, {"success": {"data": None}}, {"success": {"data": ["?"]}}, self.units(), self.units(None, "")):
            self.assertEqual(self.said(a), (None, UNKNOWN), a)
        self.assertEqual(_rock_at(None, None, 0.0, 0.0), (None, UNKNOWN))
        self.assertLessEqual(UNKNOWN, self.said(self.units("sand"))[1])

    def test_rock_and_sand_are_what_they_were(self):
        self.assertEqual(self.said(self.units("schist")), ("schist", 1.0))
        self.assertEqual(self.said(self.units("sand, clay", "silt")), ("sand", 0.25))
        # what the largest map lists of the Potomac Group
        self.assertEqual(self.said(self.units("Major:{sand}, Minor:{gravel,silt,clay}")), ("sand", 0.25))

    def test_a_steep_stream_is_rocky_on_rock_alone(self):
        def bed(sand, rock):
            f = S.fields(S.measure_channel(LINE, Survey(fall=0.03), "stream", 4.0, _course, None, sand), sand, rock)
            return f["bed"], f["rocky"]
        self.assertEqual(bed(1.0, "schist"), ("rocky", 1.0))
        self.assertEqual(bed(UNKNOWN, None), ("sandy", UNKNOWN))


class Installed(unittest.TestCase):
    def line(self, x, **more):
        return {"id": f"w{x}", "kind": "stream", "culvert": False, "pts": [[x, 10.0, 5.0, 3.0], [x + 5, 10.0, 4.9, 3.0]], **more}

    def test_tiles_get_their_water_and_keep_the_rest(self):
        with tempfile.TemporaryDirectory() as d:
            web = Path(d)
            (web / "vt/0").mkdir(parents=True)
            old = self.line(100)
            (web / "manifest.json").write_text(json.dumps({"vt": {"dir": "vt/0", "size_m": 1000, "cells": [{"x": 0, "y": 0}, {"x": 1, "y": 0}]}}))
            (web / "vt/0/0_0.json").write_text(json.dumps({"siblings": [1], "water": {"lines": [old]}}))
            (web / "vt/0/1_0.json").write_text(json.dumps({"siblings": [2]}))
            self.assertEqual(held(web), {"lines": [old], "areas": []})
            new = {"lines": [self.line(100, banks=[1] * 16), self.line(1200, banks=[2] * 16)], "areas": []}
            put(web, new)
            self.assertEqual(json.loads((web / "vt/0/0_0.json").read_text())["siblings"], [1])
            got = held(web)
            self.assertEqual(sorted(q["id"] for q in got["lines"]), ["w100", "w1200"])
            self.assertEqual(got["lines"][0]["banks"], [1] * 16)
            put(web, {"lines": [old], "areas": []})
            self.assertEqual(held(web)["lines"], [old])
            self.assertNotIn("water", json.loads((web / "vt/0/1_0.json").read_text()))

    def test_a_link_to_somebody_elses_file_is_replaced_and_not_written_through(self):
        with tempfile.TemporaryDirectory() as d:
            web = Path(d) / "web"
            web.mkdir()
            live = Path(d) / "live.json"
            live.write_text(json.dumps({"water": {"lines": [], "areas": []}}))
            (web / "manifest.json").symlink_to(live)
            put(web, {"lines": [self.line(1)], "areas": []})
            self.assertEqual(json.loads(live.read_text())["water"]["lines"], [])
            self.assertEqual(len(held(web)["lines"]), 1)


if __name__ == "__main__":
    unittest.main()
