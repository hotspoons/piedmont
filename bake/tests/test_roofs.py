"""What a roof is, from the survey's surface (buildings.roof_kind)."""
import numpy as np

from piedmont_bake.buildings import roof_kind


def surface(f, w=70, d=24):
    y, x = np.mgrid[0:d, 0:w].astype(float)
    rng = np.random.default_rng(0)
    return f(x, y) + rng.normal(0, 0.02, x.shape), np.ones(x.shape, bool)


def test_flat_gabled_and_a_strip_with_a_shingled_front():
    assert roof_kind(*surface(lambda x, y: 60.0 + 0 * x)) == "flat"
    assert roof_kind(*surface(lambda x, y: 60 + 0.5 * (12 - abs(y - 12)))) == "pitched"
    assert roof_kind(*surface(lambda x, y: 60 + np.where(y < 5, 0.6 * y, np.where(y < 10, 0.6 * (10 - y), 0)))) == "front"


def test_a_row_that_steps_down_its_hill_is_still_flat():
    assert roof_kind(*surface(lambda x, y: 60 + np.floor(x / 20) * 0.9)) == "flat"


def test_nothing_to_go_on():
    z, m = surface(lambda x, y: 60 + 0 * x, 8, 8)
    assert roof_kind(z, m) is None
