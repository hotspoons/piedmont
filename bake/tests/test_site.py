"""What goes online (rust/tools/site.py): the maps' files by what is in them, no brand's logo, and search engines kept away."""

import hashlib
import importlib.util
import json
import struct
import tempfile
import unittest
from pathlib import Path
from unittest import mock

TOOLS = Path(__file__).resolve().parents[2] / "rust" / "tools"


@unittest.skipUnless((TOOLS / "site.py").exists(), "the engine's tools are not here")
class Site(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("site_tool", TOOLS / "site.py")
        self.tool = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.tool)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.at = Path(tmp.name)
        (self.at / "built").mkdir()
        (self.at / "built" / "index.html").write_text("<p>")
        (self.at / "built" / "main.js.map").write_text("{}")

    def town(self, ground: bytes) -> Path:
        web = self.at / "town" / "web"
        (web / "p" / "3").mkdir(parents=True, exist_ok=True)
        head = json.dumps({"files": {"dem.png": [0, len(ground)]}}).encode()
        (web / "p" / "3" / "1_2.pack").write_bytes(struct.pack("<I", len(head)) + head + ground)
        pyramid = {"dir": "p", "zmax": 3, "list": [{"z": 3, "x": 1, "y": 2, "dem": True}]}
        (web / "manifest.json").write_text(json.dumps({"slug": "town", "logos": "logos.json", "layers": {"pyramid": pyramid}}))
        (web / "roadgraph.bin").write_bytes(b"roads")
        (web / "logos.webp").write_bytes(b"a brand's")
        (web / "greenness.json").write_text("{}")
        (web / "nightsky.json").write_text("{\"a\":1}")
        return web.parent

    def stage(self, ground: bytes) -> dict:
        # (the crates' licences take cargo, and the look for what is private takes the repository's history)
        with mock.patch.object(self.tool.mac.licences, "third", return_value="theirs"), mock.patch.object(self.tool.mac.guard, "search") as search:
            self.tool.stage(self.at / "built", self.at / "out", [self.town(ground)])
        search.assert_called_once_with(self.at / "out")
        return json.loads((self.at / "out" / "page" / "sites" / "town" / "web" / "index.json").read_text())["files"]

    def test_what_goes_up(self):
        first = self.stage(b"ground")
        by, page = self.at / "out" / "by", self.at / "out" / "page"
        self.assertEqual(sorted(first), ["greenness.json", "manifest.json", "nightsky.json", "p/3/1_2.pack", "roadgraph.bin"])
        for name, h in first.items():
            f = by / h[:2] / (h + Path(name).suffix)
            self.assertEqual(hashlib.sha256(f.read_bytes()).hexdigest()[:24], h)
        self.assertEqual(sorted(str(f.relative_to(page)) for f in page.rglob("*") if f.is_file()), ["LICENSE.txt", "NOTICE.txt", "THIRD-PARTY.txt", "favicon.ico", "index.html", "robots.txt", "sites/CREDITS.txt", "sites/index.json", "sites/town/courses.json", "sites/town/points.json", "sites/town/stunts.json", "sites/town/web/index.json", "sites/town/zones.json", "version.json"])
        self.assertIs(json.loads((page / "sites" / "town" / "web" / "index.json").read_text())["whole"], True)
        self.assertEqual((page / "sites" / "town" / "courses.json").read_text(), "null")
        self.assertIn("Disallow: /\n", (page / "robots.txt").read_text())
        self.assertEqual(json.loads((page / "sites" / "index.json").read_text()), {"sites": [{"slug": "town", "layers": ["pyramid"]}]})
        # baked again: what did not change is the same file, and what no map names any more is gone
        second = self.stage(b"other ground")
        self.assertEqual(first["roadgraph.bin"], second["roadgraph.bin"])
        self.assertEqual({f.stem for f in by.rglob("*") if f.is_file()}, set(second.values()))


if __name__ == "__main__":
    unittest.main()
