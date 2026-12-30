"""A map that goes into a program that is handed out has no brand's logo in it (rust/tools/pack-map.py)."""

import ast
import importlib.util
import json
import struct
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[2] / "rust" / "tools"


@unittest.skipUnless((TOOLS / "pack-map.py").exists(), "the engine's tools are not here")
class PackMap(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("pack_map", TOOLS / "pack-map.py")
        self.pack = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.pack)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.at = Path(tmp.name)

    def site(self) -> Path:
        web = self.at / "town" / "web"
        (web / "p" / "3").mkdir(parents=True)
        head = json.dumps({"files": {"dem.png": [0, 3]}}).encode()
        (web / "p" / "3" / "1_2.pack").write_bytes(struct.pack("<I", len(head)) + head + b"dem")
        (web / "p" / "3" / "1_2.webp").write_bytes(b"photograph")
        pyramid = {"dir": "p", "zmax": 3, "texture": "webp", "list": [{"z": 3, "x": 1, "y": 2, "dem": True}]}
        (web / "manifest.json").write_text(json.dumps({"slug": "town", "pois": [{"name": "A Shop"}], "logos": "logos.json", "layers": {"pyramid": pyramid}}))
        for f in ("logos.json", "logos.webp", "logos.ktx2"):
            (web / f).write_bytes(b"a brand's")
        return web.parent

    def test_the_names_stay_and_the_logos_do_not(self):
        out = self.pack.trim(self.site(), self.at / "app")
        self.assertEqual(sorted(str(f.relative_to(out)) for f in out.rglob("*") if f.is_file()), ["manifest.json", "p/3/1_2.pack", "p/3/1_2.webp"])
        m = json.loads((out / "manifest.json").read_text())
        self.assertEqual(m["pois"], [{"name": "A Shop"}])
        self.assertNotIn("logos", m)
        self.pack.no_logos(self.at / "app")

    def test_one_that_is_trimmed_goes_along_as_it_is(self):
        once = self.pack.trim(self.site(), self.at / "app")
        # (far ground that would not be asked for by the squares that are left)
        (once / "far.pack").write_bytes(b"far")
        twice = self.pack.trim(once.parent, self.at / "again")
        files = lambda d: {str(f.relative_to(d)): f.read_bytes() for f in d.rglob("*") if f.is_file()}  # noqa: E731
        self.assertEqual(files(twice), files(once))

    def test_a_package_with_one_is_refused(self):
        for f in ("logos.json", "logos.webp", "Logos.KTX2"):
            with self.subTest(f):
                d = self.at / f / "sites" / "town" / "web"
                d.mkdir(parents=True)
                (d / f).write_bytes(b"")
                with self.assertRaises(SystemExit):
                    self.pack.no_logos(self.at / f)

    def test_both_packers_look_for_them_last(self):
        for system in ("macos", "windows"):
            with self.subTest(system):
                tree = ast.parse((TOOLS / system / "app.py").read_text())
                last = next(f for f in tree.body if isinstance(f, ast.FunctionDef) and f.name == "bundle").body[-1]
                self.assertIn("no_logos(", ast.unparse(last))


if __name__ == "__main__":
    unittest.main()
