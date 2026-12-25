"""lots.py: a car park read off a photo, on a synthetic site of grass, asphalt and roofs."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from piedmont_bake import lots  # noqa: E402

GRASS, ASPHALT, SOIL = (92, 112, 74), (112, 114, 110), (120, 98, 72)


class Flat:
    """a frame whose degrees are metres"""

    def from_wgs(self, x, y):
        return x, y


def box(x0, y0, x1, y1):
    return [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]


class Lots(unittest.TestCase):
    def site(self, patches, features):
        import rasterio
        from rasterio.transform import from_origin

        d = Path(tempfile.mkdtemp())
        a = np.zeros((3, 400, 400), np.uint8)
        a[:] = np.array(GRASS, np.uint8)[:, None, None]
        for (x0, y0, x1, y1), c in patches:
            a[:, 400 - y1:400 - y0, x0:x1] = np.array(c, np.uint8)[:, None, None]
        with rasterio.open(d / "naip_1m.tif", "w", driver="GTiff", width=400, height=400, count=3, dtype="uint8", crs="EPSG:32618", transform=from_origin(0, 400, 1, 1)) as w:
            w.write(a)
        (d / "osm.geojson").write_text(json.dumps({"features": [{"properties": p, "geometry": {"type": t, "coordinates": c}} for p, t, c in features]}))
        return d

    def find(self, patches, features, mapped=()):
        return lots.infer_lots(self.site(patches, features), Flat(), (0, 0, 400, 400), list(mapped))

    SHOP = ({"building": "retail"}, "Polygon", box(100, 200, 160, 230))

    def test_a_lot_by_a_shop(self):
        got = self.find([((90, 140, 170, 195), ASPHALT)], [self.SHOP])
        self.assertEqual(len(got), 1)
        self.assertAlmostEqual(got[0]["poly"].area, 80 * 55, delta=350)
        # squared: the outline is the rectangle, not its pixels
        self.assertLessEqual(len(got[0]["poly"].exterior.coords), 7)

    def test_not_soil_not_a_house_drive_not_a_street(self):
        self.assertEqual(self.find([((90, 140, 170, 195), SOIL)], [self.SHOP]), [])
        self.assertEqual(self.find([((90, 140, 170, 195), ASPHALT)], [({"building": "house"}, "Polygon", box(100, 200, 116, 212))]), [])
        self.assertEqual(self.find([((0, 180, 400, 192), ASPHALT)], [self.SHOP, ({"highway": "secondary"}, "LineString", [[0, 186], [400, 186]])]), [])

    def test_not_what_is_mapped_already(self):
        from shapely.geometry import Polygon

        self.assertEqual(self.find([((90, 140, 170, 195), ASPHALT)], [self.SHOP], [Polygon(box(88, 138, 172, 197)[0])]), [])

    def test_not_downtown(self):
        blocks = [({"building": "office"}, "Polygon", box(x, y, x + 60, y + 60)) for x in (20, 120, 220, 320) for y in (20, 120, 220, 320)]
        self.assertEqual(self.find([((0, 0, 400, 400), ASPHALT)], blocks), [])


if __name__ == "__main__":
    unittest.main()
