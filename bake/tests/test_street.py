"""`export._street`: the street's objects from OSM nodes — trees, lamps, benches, subway entrances.

Downtown DC maps 1 963 street trees, 191 lamps and 272 benches in 1.2 km and the bake carried none
of them to the viewer; subway entrances were never even queried (docs/dev/specs/PLAN-CITY-SWARM.md).
These pin the vocabulary (`street_kind`), the tag subset, the height parsing and the bbox clip.
"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from piedmont_bake import export  # noqa: E402
from piedmont_bake.geo import Frame  # noqa: E402

LON, LAT = -77.03, 38.899  # 10th & Pennsylvania NW


def pt(lon: float, lat: float, fid: str, **tags) -> dict:
    return {"type": "Feature", "id": fid, "properties": tags,
            "geometry": {"type": "Point", "coordinates": [lon, lat]}}


class StreetKindTest(unittest.TestCase):
    def test_vocabulary(self):
        self.assertEqual(export.street_kind({"natural": "tree", "genus": "Quercus"}), "tree")
        self.assertEqual(export.street_kind({"highway": "street_lamp"}), "lamp")
        self.assertEqual(export.street_kind({"railway": "subway_entrance"}), "subway_entrance")
        self.assertEqual(export.street_kind({"amenity": "waste_basket"}), "bin")
        self.assertEqual(export.street_kind({"emergency": "fire_hydrant"}), "hydrant")
        self.assertEqual(export.street_kind({"barrier": "kerb", "kerb": "lowered"}), "kerb")

    def test_an_artwork_that_is_also_a_memorial_is_an_artwork(self):
        self.assertEqual(export.street_kind({"tourism": "artwork", "historic": "memorial"}), "artwork")

    def test_not_a_street_object(self):
        self.assertIsNone(export.street_kind({"shop": "bakery"}))
        self.assertIsNone(export.street_kind({"highway": "crossing"}))  # crossings.json has those
        self.assertIsNone(export.street_kind({}))

    def test_length_tags(self):
        self.assertEqual(export._tag_m("12"), 12.0)
        self.assertEqual(export._tag_m("10 m"), 10.0)
        self.assertIsNone(export._tag_m("tall"))
        self.assertIsNone(export._tag_m(None))


class StreetExportTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.site = Path(self._tmp.name)
        self.frame = Frame.at(LON, LAT)
        cx, cy = self.frame.from_wgs(LON, LAT)
        self.bbox = (cx - 500, cy - 500, cx + 500, cy + 500)
        d = 0.001  # ~90 m
        feats = [
            pt(LON + d, LAT, "node/1", natural="tree", genus="Platanus", species="Platanus x acerifolia",
               height="14", diameter_crown="9", leaf_type="broadleaved", source="survey"),
            pt(LON, LAT + d, "node/2", highway="street_lamp", lamp_type="electric", support="pole"),
            pt(LON - d, LAT, "node/3", railway="subway_entrance", name="Metro Center", wheelchair="no"),
            pt(LON, LAT - d, "node/4", amenity="bench", backrest="yes"),
            pt(LON + d, LAT + d, "node/5", tourism="artwork", artwork_type="statue", historic="memorial"),
            pt(LON - d, LAT - d, "node/6", shop="bakery", name="Not a street object"),
            pt(LON + 0.02, LAT, "node/7", natural="tree"),  # ~1.7 km east: outside the bbox
            {"type": "Feature", "id": "way/8", "properties": {"natural": "tree_row"},
             "geometry": {"type": "LineString", "coordinates": [[LON, LAT], [LON + d, LAT]]}},
        ]
        (self.site / "osm.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}))

    def tearDown(self):
        self._tmp.cleanup()

    def run_street(self) -> list[dict]:
        return export._street(self.site, self.frame, 0.0, 0.0, self.bbox)

    def test_kinds_inside_the_bbox(self):
        out = self.run_street()
        self.assertEqual(sorted(o["kind"] for o in out), ["artwork", "bench", "lamp", "subway_entrance", "tree"])
        self.assertEqual({o["id"] for o in out}, {"node/1", "node/2", "node/3", "node/4", "node/5"})
        for o in out:  # ENU metres about the frame origin, which is the site centre
            self.assertLess(abs(o["x"]), 200, o)
            self.assertLess(abs(o["y"]), 200, o)
            self.assertEqual(o["z"], 0.0)  # no DEM in this site: the ground is the datum

    def test_tree_carries_its_measurements_and_only_the_tags_worth_carrying(self):
        tree = next(o for o in self.run_street() if o["kind"] == "tree")
        self.assertEqual(tree["h_m"], 14.0)
        self.assertEqual(tree["crown_m"], 9.0)
        self.assertEqual(tree["tags"]["genus"], "Platanus")
        self.assertEqual(tree["tags"]["leaf_type"], "broadleaved")
        self.assertNotIn("source", tree["tags"])

    def test_subway_entrance_keeps_its_name(self):
        e = next(o for o in self.run_street() if o["kind"] == "subway_entrance")
        self.assertEqual(e["tags"], {"name": "Metro Center", "wheelchair": "no"})

    def test_no_measurement_no_key(self):
        bench = next(o for o in self.run_street() if o["kind"] == "bench")
        self.assertNotIn("h_m", bench)
        self.assertEqual(bench["tags"], {"backrest": "yes"})

    def test_no_geojson_is_no_objects(self):
        (self.site / "osm.geojson").unlink()
        self.assertEqual(self.run_street(), [])

    def test_street_is_tiled(self):
        self.assertIn("street", export.TILED_FLAT)
        self.assertIn("street", export.TILED_ACTIVE)


if __name__ == "__main__":
    unittest.main()
