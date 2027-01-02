"""The small-site lidar path reads the cloud in batches and never holds it whole.

    bake/.venv/bin/python -m unittest discover -s bake/tests
"""
from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
from shapely.geometry import box

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from piedmont_bake import lidar  # noqa: E402
from piedmont_bake.geo import Frame  # noqa: E402

FRAME = Frame.at(-76.685, 39.007)
OX, OY = FRAME.origin


def _part(x, y, z, cls):
    n = len(x)
    return {
        "x": np.asarray(x, float), "y": np.asarray(y, float), "z": np.asarray(z, float),
        "cls": np.asarray(cls, np.uint8),
        "rn": np.ones(n, np.uint8), "nr": np.ones(n, np.uint8), "i": np.full(n, 100, np.uint16),
    }


class StreamRastersTest(unittest.TestCase):
    def test_batches_become_rasters_and_a_road_reads_only_its_own_points(self):
        # two batches along a road at y = OY, and one point 40 m off it that the profile must not see
        batches = [
            ("a", _part([OX + 10, OX + 20, OX + 30], [OY, OY + 1, OY + 40], [10, 11, 12], [2, 2, 2])),
            ("b", _part([OX + 40, OX + 50], [OY, OY + 2], [13, 14], [2, 6])),
        ]
        band = box(OX, OY - 5, OX + 60, OY + 5)
        bbox = (OX, OY - 5, OX + 60, OY + 5)

        def fake(*_a, **_k):
            yield from batches

        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "lidar"
            with mock.patch.object(lidar, "point_batches", fake):
                meta, r = lidar.stream_rasters(FRAME, bbox, Path(tmp), band, band, out)
            self.assertEqual(meta["points"], 4)
            self.assertEqual(r["points_in_road_band"], 4)
            self.assertTrue((out / "dtm.tif").exists())
            self.assertTrue((out / "road_band.laz").exists())
            self.assertFalse((out / "band.spill").exists())
            from shapely.geometry import LineString
            near = lidar.points_beside_laz(out / "road_band.laz", LineString([(OX, OY), (OX + 60, OY)]))
            self.assertEqual(len(near["x"]), 4)
            self.assertTrue(np.all(np.abs(near["y"] - OY) < 14))


if __name__ == "__main__":
    unittest.main()
