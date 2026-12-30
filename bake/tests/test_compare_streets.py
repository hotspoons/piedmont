"""Two bakes of a map are held against each other by metres on the ground: scripts/compare-streets.py."""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("compare_streets", Path(__file__).resolve().parents[1] / "scripts/compare-streets.py")
cs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cs)


def bake(root: Path, name: str, walks, squares=1) -> Path:
    web = root / name
    (web / "vt/0").mkdir(parents=True)
    (web / "manifest.json").write_text("{}")
    doc = {"sidewalks": [{"kind": "sidewalk", "coords": w} for w in walks], "branches": [{"highway": "residential", "coords": [[0, 0], [400, 0]]}]}
    for i in range(squares):
        (web / f"vt/0/{i}_0.json").write_text(json.dumps(doc))
    return web


class CompareStreets(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.root = Path(d.name)
        self.old = bake(self.root, "old", [[[0, 6], [200, 6]], [[200, 6], [400, 6]]])

    def test_two_walks_that_are_one_now_are_no_loss(self):
        new = bake(self.root, "new", [[[0, 6.5], [400, 6.5]]], squares=3)
        got = cs.compare(cs.places(self.old), cs.places(new))
        self.assertEqual((got["walk"]["old"], got["walk"]["new"], got["walk"]["lost"]), (400, 400, 0))
        self.assertEqual(cs.main([str(self.old), str(new)]), 0)

    def test_a_walk_that_is_gone_is_told_in_metres(self):
        new = bake(self.root, "new", [[[0, 6], [200, 6]]])
        got = cs.compare(cs.places(self.old), cs.places(new))
        self.assertAlmostEqual(got["walk"]["lost"], 200, delta=6)
        self.assertEqual(got["kerbed"]["lost"], 0)
        self.assertEqual(cs.main([str(self.old), str(new)]), 1)


if __name__ == "__main__":
    unittest.main()
