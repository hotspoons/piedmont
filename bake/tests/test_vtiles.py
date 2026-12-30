"""vtiles: coarse vector tiles tiled beside `vt/0`, layer by layer.

`vectorlod` is the reduction; this is the tiling around it — gather the four distance-reading layers
from the manifest arrays, assign each feature to every coarse site-metre cell it crosses, reduce per
cell, and write `web/vt/<z>/<ix>_<iy>.json` as a partial manifest. Synthetic features, no bake.

    bake/.venv/bin/python -m unittest discover -s tests
"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from piedmont_bake import vtiles as vt  # noqa: E402


def seg(x0, y0, x1, y1):
    return [[float(x0), float(y0)], [float(x1), float(y1)]]


def road(cls, x0, x1, y=0.0, name=None, ref=None):
    return {"highway": cls, "name": name, "ref": ref, "coords": seg(x0, y, x1, y)}


class CellTest(unittest.TestCase):
    def test_a_level_is_a_quadtree_z_off_the_leaf(self):
        self.assertEqual(vt.cell_m_for(14), 1000.0)
        self.assertEqual(vt.cell_m_for(13), 2000.0)
        self.assertEqual(vt.cell_m_for(12), 4000.0)
        self.assertEqual(vt.cell_m_for(11), 8000.0)
        self.assertEqual(vt.cell_m_for(8), 64000.0)

    def test_the_cell_size_scales_with_the_base(self):
        self.assertEqual(vt.cell_m_for(11, 2000.0), 16000.0)


class GatherTest(unittest.TestCase):
    def test_the_four_sources_map_to_the_four_layers(self):
        arrays = {
            "branches": [road("motorway", 0, 100, ref="I 95")],
            "trails": [{"kind": "path", "name": "Patuxent Trail", "coords": seg(0, 0, 100, 0)}],
            "rail": [{"kind": "rail", "name": "CSX", "coords": seg(0, 0, 100, 0)}],
            "water": {"lines": [{"kind": "river", "name": "Patuxent", "pts": seg(0, 0, 100, 0)}]},
        }
        out = vt.gather(arrays)
        self.assertEqual(out["roads"][0]["highway"], "motorway")
        self.assertEqual(out["trails"][0]["kind"], "path")
        self.assertEqual(out["rail"][0]["kind"], "rail")
        self.assertEqual(out["streams"][0]["kind"], "river")

    def test_a_one_point_or_missing_source_contributes_nothing(self):
        out = vt.gather({"branches": [{"highway": "motorway", "coords": [[0.0, 0.0]]}], "water": {}})
        self.assertEqual(out["roads"], [])
        self.assertEqual(out["streams"], [])

    def test_an_empty_arrays_dict_is_all_empty_layers(self):
        out = vt.gather({})
        self.assertEqual(set(out), {*vt.vectorlod.LAYERS, vt.AREAS})
        self.assertTrue(all(v == [] for v in out.values()))


class AssignTest(unittest.TestCase):
    def test_a_short_feature_lands_in_the_cell_that_contains_it(self):
        feats = vt.gather({"branches": [road("motorway", 500, 1500, 500, ref="I 95")]})
        cells = vt.assign(feats, 14)  # 1 km cells
        self.assertIn((0, 0), cells)
        self.assertIn("roads", cells[(0, 0)])

    def test_a_long_feature_is_in_every_cell_it_crosses(self):
        feats = vt.gather({"branches": [road("motorway", 0, 25000, ref="I 95")]})
        cells = vt.assign(feats, 11)  # 8 km cells: x in 0..3
        self.assertEqual(sorted(c[0] for c in cells), [0, 1, 2, 3])
        for c in cells.values():
            self.assertEqual(len(c["roads"]), 1)

    def test_no_features_is_no_cells(self):
        self.assertEqual(vt.assign(vt.gather({}), 10), {})


class BuildLevelTest(unittest.TestCase):
    def test_a_coarse_tile_drops_minor_and_unnamed_roads(self):
        arrays = {"branches": [
            road("motorway", 0, 50000, ref="I 95"),
            road("residential", 0, 50000, name="Oak Ct"),
            road("primary", 0, 50000),  # right class, no name/ref
        ]}
        cells = vt.build_level(vt.gather(arrays), 10)
        docs = [d for cell in cells.values() for d in cell.get("branches", [])]
        self.assertTrue(docs)
        self.assertEqual({d.get("ref") for d in docs}, {"I 95"})

    def test_a_coarse_tile_is_a_partial_manifest_in_site_metres(self):
        arrays = {"branches": [road("motorway", 0, 50000, y=1000, ref="I 95")]}
        cells = vt.build_level(vt.gather(arrays), 10)
        cell = next(iter(cells.values()))
        self.assertIn("branches", cell)
        doc = cell["branches"][0]
        self.assertEqual(doc["highway"], "motorway")
        self.assertIn("coords", doc)
        for x, y in doc["coords"]:
            self.assertLess(abs(x), 200000.0)
            self.assertLess(abs(y), 200000.0)

    def test_streams_are_nested_under_water_lines(self):
        arrays = {"water": {"lines": [{"kind": "river", "name": "Patuxent", "pts": seg(0, 0, 50000, 0)}]}}
        cells = vt.build_level(vt.gather(arrays), 10)
        docs = [d for cell in cells.values() for d in cell.get("water", {}).get("lines", [])]
        self.assertTrue(docs)
        self.assertEqual({d["kind"] for d in docs}, {"river"})

    def test_a_lake_is_kept_where_it_shows_and_in_every_cell_it_crosses(self):
        def square(x, y, side):
            return [[x, y], [x + side, y], [x + side, y + side], [x, y + side], [x, y]]
        arrays = {"water": {"areas": [
            {"id": "lake", "kind": "water", "name": "Lake Artemesia", "z": 9.5, "ring": square(7000.0, 100.0, 2000.0)},
            {"id": "pond", "kind": "water", "name": None, "z": 3.0, "ring": square(100.0, 100.0, 20.0)},
            {"id": "bad", "kind": "water", "ring": [[0.0, 0.0], [1.0, 1.0]]},
        ]}}
        cells = vt.build_level(vt.gather(arrays), 11)  # 8 km cells: the lake lies across two
        self.assertEqual(sorted(cells), [(0, 0), (1, 0)])
        for cell in cells.values():
            self.assertEqual([a["id"] for a in cell["water"]["areas"]], ["lake"])
        lake = cells[(0, 0)]["water"]["areas"][0]
        self.assertEqual((lake["name"], lake["z"], lake["area_m2"]), ("Lake Artemesia", 9.5, 4000000.0))
        self.assertGreaterEqual(len(lake["ring"]), 4)
        self.assertNotIn("lines", cells[(0, 0)]["water"])

    def test_the_leaf_level_keeps_everything(self):
        arrays = {"branches": [road("residential", 0, 500, name="Oak Ct")]}
        cells = vt.build_level(vt.gather(arrays), 14)
        docs = [d for cell in cells.values() for d in cell.get("branches", [])]
        self.assertEqual(len(docs), 1)
        self.assertEqual(docs[0]["name"], "Oak Ct")

    def test_an_empty_cell_is_dropped(self):
        arrays = {"branches": [road("residential", 0, 500, name="Oak Ct")]}
        self.assertEqual(vt.build_level(vt.gather(arrays), 10), {})


class LevelsTest(unittest.TestCase):
    def test_coarse_levels_stop_below_the_finest_full_level(self):
        self.assertEqual(vt.levels_for(9, 14), [9, 10, 11, 12, 13])
        self.assertEqual(vt.levels_for(11, 14), [11, 12, 13])

    def test_a_leaf_only_pyramid_gets_no_coarse_bundle(self):
        self.assertEqual(vt.levels_for(14, 14), [])

    def test_the_streets_of_a_town_are_there_until_they_are_too_far_off_to_be_drawn(self):
        arrays = {"branches": [road("residential", 0, 500, name="Oak Ct"), road("residential", 0, 90, y=50, name="Elm Ct"), road("service", 0, 500, y=90), road("primary_link", 0, 300, y=70)]}
        kinds = {z: sorted(b["highway"] for c in vt.build_level(vt.gather(arrays), z).values() for b in c.get("branches", [])) for z in (11, 12, 13)}
        self.assertEqual(kinds, {11: [], 12: ["primary_link", "residential"], 13: ["primary_link", "residential", "residential"]})


class AgainTest(unittest.TestCase):
    def test_a_baked_map_gets_its_coarse_levels_from_its_own_squares(self):
        with tempfile.TemporaryDirectory() as tmp:
            web, out = Path(tmp) / "a", Path(tmp) / "b"
            long = road("residential", 0, 1900, name="Oak St")
            m = {"slug": "x", "layers": {"pyramid": {"zmin": 12, "zmax": 14}}, "vt": {"dir": "vt/0", "size_m": 1000.0, "cells": [{"x": 0, "y": 0}, {"x": 1, "y": 0}]}}
            (web / "vt" / "0").mkdir(parents=True)
            (web / "manifest.json").write_text(json.dumps(m))
            for x in (0, 1):
                (web / "vt" / "0" / f"{x}_0.json").write_text(json.dumps({"branches": [long], "buildings": [{"ring": []}]}))
            index = vt.again(web, out)
            self.assertEqual(sorted(index), ["12", "13"])
            # the street is in two squares and yet once in the coarse one
            cell = json.loads((out / "vt" / "13" / "0_0.json").read_text())
            self.assertEqual([len(cell["branches"]), list(cell)], [1, ["branches"]])
            self.assertEqual(json.loads((out / "manifest.json").read_text())["vt"]["levels"], index)
            self.assertEqual(json.loads((web / "manifest.json").read_text()), m)


class WriteLevelsTest(unittest.TestCase):
    def test_it_writes_a_bundle_per_level_and_an_index(self):
        arrays = {"branches": [road("motorway", 0, 50000, ref="I 95")]}
        with tempfile.TemporaryDirectory() as tmp:
            web = Path(tmp)
            index = vt.write_levels(web, arrays, 11, 11)
            self.assertIn("11", index)
            self.assertEqual(index["11"]["cell_m"], 8000.0)
            self.assertGreater(index["11"]["count"], 0)
            row = index["11"]["tiles"][0]
            f = web / "vt" / "11" / f"{row['x']}_{row['y']}.json"
            self.assertTrue(f.exists())
            cell = json.loads(f.read_text())
            self.assertIn("branches", cell)
            self.assertIn("coords", cell["branches"][0])

    def test_nothing_to_write_is_no_index_and_no_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            web = Path(tmp)
            self.assertEqual(vt.write_levels(web, {}, 11, 11), {})
            self.assertFalse((web / "vt").exists())

    def test_a_rewrite_replaces_the_level_rather_than_accumulating(self):
        arrays = {"branches": [road("motorway", 0, 50000, ref="I 95")]}
        with tempfile.TemporaryDirectory() as tmp:
            web = Path(tmp)
            first = vt.write_levels(web, arrays, 11, 11)
            second = vt.write_levels(web, arrays, 11, 11)
            self.assertEqual(first, second)
            self.assertEqual(len(list((web / "vt" / "11").glob("*.json"))), len(second["11"]["tiles"]))


if __name__ == "__main__":
    unittest.main()
