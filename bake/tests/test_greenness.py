import json

import numpy as np

from piedmont_bake import greenness as g


def test_two_covers_are_told_apart_in_pixels_that_hold_both():
    rng = np.random.default_rng(1)
    t = np.arange(23) / 23 * 2 * np.pi
    truth = np.stack([0.6 - 0.25 * np.cos(t), 0.4 + 0.2 * np.cos(t)])  # one green in summer, one in winter
    a = rng.random(400)
    share = np.stack([a, 1 - a])
    seen = truth.T @ share + rng.normal(0, 0.02, (23, 400))
    seen[:, :20] = 0.0  # a reservoir
    got, much = g.unmix(seen, share)
    assert np.abs(got - truth).max() < 0.04 and much.sum() == 400


def test_what_is_hardly_there_has_no_curve():
    share = np.stack([np.full(100, 0.95), np.full(100, 0.05)])
    got, _ = g.unmix(np.full((23, 100), 0.5), share)
    assert np.isfinite(got[0]).all() and np.isnan(got[1]).all()


def test_a_year_is_a_ring():
    c = np.array([0.5] * 23)
    c[0] = c[22] = np.nan
    assert np.allclose(g.smooth(c), 0.5)
    c[:12] = np.nan
    assert np.isnan(g.smooth(c)).all()


def test_the_map_gets_its_year(tmp_path, monkeypatch):
    (tmp_path / "manifest.json").write_text(json.dumps({"frame": {"anchor": {"lat": 39.0, "lon": -76.7}}}))
    monkeypatch.setattr(g, "for_place", lambda *a: {"days": g.DAYS, "grass": [0.5] * 23})
    assert g.bake(tmp_path, tmp_path)
    assert json.loads((tmp_path / "greenness.json").read_text())["v"] == 1
    monkeypatch.setattr(g, "for_place", lambda *a: None)
    (tmp_path / "greenness.json").unlink()
    assert not g.bake(tmp_path, tmp_path) and not (tmp_path / "greenness.json").exists()
