"""A planted seam is found, and rough ground is not called one."""
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from piedmont_bake import seams


def world(d: Path, step: float) -> None:
    import rasterio
    from rasterio.transform import from_origin

    rng = np.random.default_rng(1)
    y, x = np.mgrid[0:960, 0:960]
    z = 40 + 6 * np.sin(x / 90) + 0.05 * y + rng.normal(0, 0.03, x.shape)
    z[:, 480:] += step
    z[500:520, 100:300] += 3  # a building's pad: a real edge, not on a line where pieces meet
    with rasterio.open(d / "dem_1m.tif", "w", driver="GTiff", width=960, height=960, count=1, dtype="float32", nodata=-9999, transform=from_origin(100, 1060, 1, 1)) as f:
        f.write(z.astype("float32"), 1)
    (d / "plan").mkdir()
    (d / "plan" / "shards.json").write_text(json.dumps({"blocks": [{"bbox": [100, 100, 580, 1060]}, {"bbox": [580, 100, 1060, 1060]}]}))


class SeamsTest(unittest.TestCase):
    def of(self, step: float) -> dict:
        with tempfile.TemporaryDirectory() as d:
            world(Path(d), step)
            return seams.survey(Path(d))["height"]

    def test_a_step_where_two_blocks_meet_is_found_all_along(self):
        got = self.of(0.2)
        self.assertEqual(got["by_line"]["blocks"], {"stretches": 20, "seams": 20, "worst": got["by_line"]["blocks"]["worst"]})
        self.assertAlmostEqual(got["found"][0]["jump"], 0.2, delta=0.05)
        self.assertEqual(got["found"][0]["east"], 580)

    def test_ground_with_no_step_has_no_seam(self):
        self.assertEqual(self.of(0.0)["found"], [])


if __name__ == "__main__":
    unittest.main()
