"""Rock that OpenStreetMap marks goes into the map beside what was measured, and never stops a bake."""
import json
import tempfile
import unittest
from pathlib import Path

from piedmont_bake.geo import Frame
from piedmont_bake.rock import with_marked

LON, LAT = -77.0, 39.0


class Marked(unittest.TestCase):
    def site(self, features, **more):
        d = Path(tempfile.mkdtemp())
        x, y = Frame.at(LON, LAT).from_wgs(LON, LAT)
        (d / "site.json").write_text(json.dumps({"lon": LON, "lat": LAT, "frame": {"origin": [x, y]}, **more}))
        if features is not None:
            (d / "osm.geojson").write_text(json.dumps({"features": features}))
        return d

    def feature(self, kind, how, coords):
        return {"type": "Feature", "properties": {"natural": kind}, "geometry": {"type": how, "coordinates": coords}}

    def test_an_area_a_line_and_a_point_are_rock(self):
        e = 0.0002
        d = self.site([
            self.feature("bare_rock", "Polygon", [[[LON, LAT], [LON + e, LAT], [LON + e, LAT + e], [LON, LAT + e], [LON, LAT]]]),
            self.feature("cliff", "LineString", [[LON, LAT], [LON + e, LAT]]),
            self.feature("stone", "Point", [LON, LAT]),
            self.feature("wood", "Polygon", [[[LON, LAT], [LON + e, LAT], [LON + e, LAT + e], [LON, LAT]]]),
        ])
        was = {"polygons": [{"id": "a", "ring": [], "slope_deg": 50}], "summary": {"count": 1}}
        got = with_marked(was, d)
        self.assertEqual([p.get("marked", False) for p in got["polygons"]], [False, True, True, True])
        self.assertEqual((got["summary"]["marked"], len(was["polygons"])), (3, 1))
        # some 17 m by 22 m, at the middle of the map
        self.assertAlmostEqual(got["polygons"][1]["area_m2"], 17.3 * 22.2, delta=12)
        self.assertLess(max(abs(v) for p in got["polygons"][3]["ring"] for v in p), 2.0)

    def test_what_cannot_be_read_changes_nothing(self):
        was = {"polygons": [], "summary": {}}
        self.assertIs(with_marked(was, self.site(None)), was)
        self.assertIs(with_marked(was, Path("/nowhere")), was)
        self.assertIsNone(with_marked(None, self.site([])))
        odd = {"type": "Feature", "properties": {"natural": "cliff"}, "geometry": {"type": "LineString", "coordinates": "x"}}
        self.assertIs(with_marked(was, self.site([odd, {"properties": None}])), was)

    def test_it_is_there_without_any_measured(self):
        self.assertEqual(len(with_marked(None, self.site([self.feature("rock", "Point", [LON, LAT])]))["polygons"]), 1)


if __name__ == "__main__":
    unittest.main()
