"""osm.geojson is read one feature at a time, so a Beltway-sized file is not parsed whole."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from piedmont_bake.osmjson import iter_features  # noqa: E402


class IterFeaturesTest(unittest.TestCase):
    def test_each_feature_comes_back_and_the_array_can_be_pretty(self):
        feats = [
            {"type": "Feature", "properties": {"building": "roof"}, "geometry": {"type": "Polygon", "coordinates": [[[0, 0], [1, 0], [1, 1], [0, 0]]]}},
            {"type": "Feature", "properties": {"railway": "rail", "bridge": "yes"}, "geometry": {"type": "LineString", "coordinates": [[0, 0], [2, 0]]}},
        ]
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "osm.geojson"
            p.write_text(json.dumps({"type": "FeatureCollection", "features": feats}, indent=2))
            self.assertEqual(list(iter_features(p)), feats)

    def test_an_empty_collection_yields_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "osm.geojson"
            p.write_text('{"type":"FeatureCollection","features":[]}')
            self.assertEqual(list(iter_features(p)), [])
