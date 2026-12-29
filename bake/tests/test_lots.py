"""lots.py: a car park read off a photo, on a synthetic site of grass, asphalt and roofs."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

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

    def test_in_blocks_as_in_one_piece(self):
        # a lot across the corner where four blocks meet, and one well inside a block: each once, and whole
        patches = [((165, 160, 245, 235), ASPHALT), ((20, 20, 90, 80), ASPHALT)]
        features = [({"building": "retail"}, "Polygon", box(170, 240, 240, 262)), ({"building": "retail"}, "Polygon", box(25, 85, 85, 105))]
        whole = self.find(patches, features)
        with mock.patch.multiple(lots, BLOCK_M=200, MARGIN_M=100, WHOLE_M=300):
            parts = self.find(patches, features)
        key = lambda x: x["poly"].wkt  # noqa: E731
        self.assertEqual(len(whole), 2)
        self.assertEqual(sorted(map(key, whole)), sorted(map(key, parts)))

    def test_a_town_of_roofs_does_not_silence_its_suburb(self):
        roofs = [({"building": "office"}, "Polygon", box(x, y, x + 40, y + 40)) for x in range(205, 400, 50) for y in range(205, 400, 50)]
        shop = ({"building": "retail"}, "Polygon", box(25, 85, 85, 105))
        patches = [((20, 20, 90, 80), ASPHALT), ((200, 200, 400, 400), ASPHALT)]
        self.assertEqual(self.find(patches, [*roofs, shop]), [])
        with mock.patch.multiple(lots, BLOCK_M=200, MARGIN_M=20, WHOLE_M=300):
            self.assertEqual(len(self.find(patches, [*roofs, shop])), 1)

    def test_not_soil_not_a_house_drive_not_a_street(self):
        self.assertEqual(self.find([((90, 140, 170, 195), SOIL)], [self.SHOP]), [])
        self.assertEqual(self.find([((90, 140, 170, 195), ASPHALT)], [({"building": "house"}, "Polygon", box(100, 200, 116, 212))]), [])
        self.assertEqual(self.find([((0, 180, 400, 192), ASPHALT)], [self.SHOP, ({"highway": "secondary"}, "LineString", [[0, 186], [400, 186]])]), [])

    def test_not_what_is_mapped_already(self):
        from shapely.geometry import Polygon

        self.assertEqual(self.find([((90, 140, 170, 195), ASPHALT)], [self.SHOP], [Polygon(box(88, 138, 172, 197)[0])]), [])

    def test_not_the_deck_of_a_bridge(self):
        # two decks side by side over a river, with a bridge keeper's house on one of them
        ways = lambda **p: [({"highway": "motorway", "lanes": "3", **p}, "LineString", [[0, y], [400, y]]) for y in (150, 185)]  # noqa: E731
        house = ({"building": "office"}, "Polygon", box(100, 192, 130, 215))
        self.assertEqual(len(self.find([((0, 140, 400, 195), ASPHALT)], [house, *ways()])), 1)
        self.assertEqual(self.find([((0, 140, 400, 195), ASPHALT)], [house, *ways(bridge="yes")]), [])

    def test_not_downtown(self):
        blocks = [({"building": "office"}, "Polygon", box(x, y, x + 60, y + 60)) for x in (20, 120, 220, 320) for y in (20, 120, 220, 320)]
        self.assertEqual(self.find([((0, 0, 400, 400), ASPHALT)], blocks), [])


if __name__ == "__main__":
    unittest.main()


def test_an_overview_beside_a_raster_changes_nothing(tmp_path):
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.transform import from_origin

    from piedmont_bake import lots

    a = np.zeros((64, 64), np.float32)
    a[1::4, 1::4] = 1
    p = tmp_path / "building_n.tif"
    with rasterio.open(p, "w", driver="GTiff", width=64, height=64, count=1, dtype="float32", crs="EPSG:26918", transform=from_origin(0, 64, 1, 1)) as dst:
        dst.write(a, 1)
    before = lots._read(p, (0, 0, 64, 64), Resampling.nearest, 2.0)
    with rasterio.open(p, "r+") as dst:
        dst.build_overviews([2, 4], Resampling.average)
    assert (lots._read(p, (0, 0, 64, 64), Resampling.nearest, 2.0) == before).all()
