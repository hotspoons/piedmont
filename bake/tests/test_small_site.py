"""A map of a few streets, its rasters single files (dem_1m.tif, naip.tif, no `tiled`), is exported as the same kind of map as a large one."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
import pytest
import rasterio
from rasterio.transform import from_origin

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from piedmont_bake import export, ktx2, logos, measured, outer  # noqa: E402
from piedmont_bake.geo import Frame  # noqa: E402

EPSG, OX, OY, HALF = 32618, 354000.0, 4325400.0, 300.0


def _raster(path, a, dtype):
    a = a[None] if a.ndim == 2 else a
    with rasterio.open(path, "w", driver="GTiff", width=a.shape[2], height=a.shape[1], count=a.shape[0], dtype=dtype, crs=f"EPSG:{EPSG}", transform=from_origin(OX - HALF, OY + HALF, 1, 1)) as f:
        f.write(a.astype(dtype))


def _small_site(root: Path) -> Path:
    d = root / "sites" / "small"
    d.mkdir(parents=True)
    box = [OX - HALF, OY - HALF, OX + HALF, OY + HALF]
    lon, lat = Frame(EPSG, (OX, OY)).bbox_wgs(*box)[:2]
    (d / "site.json").write_text(json.dumps({"slug": "small", "lat": lat, "lon": lon, "bbox_utm": box, "frame": {"epsg": EPSG, "origin": [OX, OY]}}))
    (d / "manifest.json").write_text(json.dumps({"slug": "small", "kind": "network", "tiled": False}))
    (d / "osm.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": []}))
    (d / "crossings.json").write_text("[]")
    street = [[OX - 250 + 50 * k, OY] for k in range(11)]
    (d / "spine_utm.json").write_text(json.dumps({"coords": street, "photo_s": 0, "segments": [{"s_start": 0, "s_end": 500, "tags": {"highway": "residential", "lanes": "2"}}], "siblings": []}))
    n = int(2 * HALF)
    _raster(d / "dem_1m.tif", np.full((n, n), 40.0) + np.arange(n) * 0.01, "float32")
    _raster(d / "naip.tif", np.full((3, n, n), 120), "uint8")
    return d


def _export_small(root: Path) -> Path:
    d = _small_site(root)
    web = root / "web"
    with mock.patch.object(outer, "bake", lambda *a, **k: None), mock.patch.object(logos, "bake", lambda *a, **k: None), mock.patch.object(measured, "add", lambda *a, **k: []), mock.patch.object(ktx2, "encode_dir", lambda *a, **k: {"status": "none"}):
        export.export_site(d, web)
    return web


@pytest.fixture
def web(tmp_path, monkeypatch):
    # nothing is asked of anybody
    monkeypatch.setattr(outer, "bake", lambda *a, **k: None)
    monkeypatch.setattr(logos, "bake", lambda *a, **k: None)
    monkeypatch.setattr(measured, "add", lambda *a, **k: [])
    monkeypatch.setattr(ktx2, "encode_dir", lambda *a, **k: {"status": "none"})
    d = _small_site(tmp_path)
    export.export_site(d, tmp_path / "web")
    return tmp_path / "web"


def test_a_small_site_has_a_pyramid_like_any_other(web):
    m = json.loads((web / "manifest.json").read_text())
    p = m["layers"]["pyramid"]
    full = [t for t in p["list"] if not t.get("empty")]
    assert full and {t["z"] for t in full} == set(range(p["zmin"], p["zmax"] + 1))
    for t in full:
        assert t["dem"] and t["naip"]
        at = web / p["dir"] / str(t["z"]) / f"{t['x']}_{t['y']}"
        assert at.with_suffix(".pack").exists() and at.with_suffix(".jpg").exists()
    # and still what a viewer without it reads
    assert {"dem", "naip"} <= set(m["layers"])


class SmallSiteExport(unittest.TestCase):
    def test_the_written_manifest_lists_the_pyramid(self):
        """The spill that lets a large map export on a small machine reads the manifest back.
        The pyramid baked after that has to be in the file the engine opens, not only in a leftover dict."""
        web = _export_small(Path(tempfile.mkdtemp()))
        layers = json.loads((web / "manifest.json").read_text())["layers"]
        self.assertIn("pyramid", layers)
        self.assertEqual(layers["pyramid"]["dir"], "pyr")
        self.assertTrue(layers["pyramid"]["list"])
