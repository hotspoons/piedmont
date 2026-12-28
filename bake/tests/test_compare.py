"""compare.py: what a new bake lost is named; and water put into a map reaches its coarse tiles and its counts."""

import json
import tempfile
import unittest
from pathlib import Path

from piedmont_bake import vtiles
from piedmont_bake.compare import compare, table
from piedmont_bake.water import put


def pond(i, x, side=120.0):
    return {"id": f"p{i}", "kind": "pond", "z": 1.0, "ring": [[x, 0, 1], [x + side, 0, 1], [x + side, side, 1], [x, side, 1], [x, 0, 1]]}


def stream(i, x0, x1):
    return {"id": f"s{i}", "kind": "river", "name": "Run", "pts": [[x0, 500, 1], [x1, 500, 1]]}


def world(web: Path, water: dict):
    from piedmont_bake import export

    web.mkdir(parents=True)
    arrays = {"branches": [{"id": "r1", "highway": "motorway", "name": "A", "coords": [[0, 10, 1], [1900, 10, 1]]}],
              "power": {"lines": [{"id": "w1", "coords": [[0, 40, 1], [900, 40, 1]]}]}, "water": water}
    vt = export._vector_tiles(web, arrays)
    vt["levels"] = vtiles.write_levels(web, arrays, 10, 14)
    (web / "manifest.json").write_text(json.dumps({"slug": "m", "layers": {"dem": {"file": "dem.png"}}, "vt": vt}))
    (web / "dem.png").write_text("x")


ALL = {"lines": [stream(1, 0, 1900)], "areas": [pond(1, 100), pond(2, 1300), pond(3, 1600)]}
FEW = {"lines": [stream(1, 0, 1900)], "areas": [pond(1, 100)]}


class Compare(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old, self.new = Path(self.tmp.name) / "old", Path(self.tmp.name) / "new"
        self.addCleanup(self.tmp.cleanup)

    def test_two_the_same_lose_nothing(self):
        world(self.old, ALL)
        world(self.new, ALL)
        self.assertEqual(compare(self.old, self.new), [])
        self.assertIn("nothing lost", table("m", []))

    def test_ponds_layers_and_files_that_are_gone_are_named(self):
        world(self.old, ALL)
        world(self.new, FEW)
        (self.new / "dem.png").unlink()
        m = json.loads((self.new / "manifest.json").read_text())
        m["layers"] = {}
        (self.new / "manifest.json").write_text(json.dumps(m))
        got = {q["what"]: q for q in compare(self.old, self.new) if q["how"] == "LOST"}
        self.assertEqual(got["water.areas"]["of"], ["p2", "p3"])
        self.assertIn("field layers.dem", got)
        self.assertIn("file dem.png", got)
        self.assertTrue(any(k.startswith("vt/") and k.endswith("water.areas") for k in got))

    def test_water_put_in_reaches_the_coarse_tiles_and_the_counts(self):
        world(self.old, ALL)
        world(self.new, FEW)
        put(self.new, ALL)
        self.assertEqual(compare(self.old, self.new), [])
        a, b = (json.loads((w / "manifest.json").read_text())["vt"] for w in (self.old, self.new))
        self.assertEqual(a["counts"], b["counts"])
        self.assertEqual(a["levels"], b["levels"])
        for z in a["levels"]:
            for f in (self.old / "vt" / z).glob("*.json"):
                self.assertEqual(json.loads(f.read_text()), json.loads((self.new / "vt" / z / f.name).read_text()))

    def test_a_line_on_another_lines_wires_is_named(self):
        world(self.old, ALL)
        world(self.new, ALL)
        f = self.new / "vt/0/0_0.json"
        cell = json.loads(f.read_text())
        cell["power"]["lines"].append({"id": "w2", "coords": [[0, 40, 1], [900, 40, 1]], "mapped": [[0, 60, 1], [900, 60, 1]]})
        f.write_text(json.dumps(cell))
        got = [q for q in compare(self.old, self.new) if q["how"] == "wires"]
        self.assertEqual(len(got), 1)
        self.assertGreater(got[0]["now"], 1700)
        self.assertIn("another line's wires", table("m", got))

    def test_a_count_that_is_not_what_the_tiles_hold_is_named(self):
        world(self.old, ALL)
        world(self.new, ALL)
        m = json.loads((self.new / "manifest.json").read_text())
        m["vt"]["counts"]["areas"] = 1
        (self.new / "manifest.json").write_text(json.dumps(m))
        self.assertEqual([q["what"] for q in compare(self.old, self.new)], ["vt.counts.areas"])


if __name__ == "__main__":
    unittest.main()
