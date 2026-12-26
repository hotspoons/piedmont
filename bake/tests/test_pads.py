"""pads.py: a row of shops on a slope gets level ground, a wall where it is cut into the hill, and leaves the road alone."""
import numpy as np
from shapely.geometry import Polygon, box

from piedmont_bake import pads

X, Y = np.meshgrid(np.arange(-90, 90) + 0.5, np.arange(90, -90, -1) - 0.5)
ROW = box(-40, -12, 40, 12)


def test_a_five_metre_fall_becomes_one_floor():
    z = 50 + X * 0.06
    g, facts = pads.level_pad(z, X, Y, ROW, np.full(z.shape, 99.0))
    near = (np.abs(X) < 44) & (np.abs(Y) < 16)
    assert np.ptp(z[near]) > 5 and np.ptp(g[near]) < 0.01
    assert abs(facts["level"] - 50) < 0.1
    # it is the hill again a little way off, and nowhere on the lot in front steeper than a car park can be
    assert np.allclose(g[(np.abs(X) > 88)], z[(np.abs(X) > 88)], atol=1.2)
    gy, gx = np.gradient(g)
    lot = (np.abs(X) < 38) & (np.abs(Y) > 18) & (np.abs(Y) < 60)
    assert np.hypot(gx, gy)[lot].max() < 0.2
    # one wall, at the end cut into the hill, facing the shops
    assert len(facts["walls"]) == 1
    w = facts["walls"][0]
    assert all(abs(a[0] - 45) < 1e-6 for a in w["at"]) and w["to"][0] < -0.99
    assert 0.5 < max(w["up"]) <= pads.WALL_M + 0.12


def test_level_ground_and_a_hillside_are_left_alone():
    for k in (0.001, 0.3):
        assert pads.level_pad(50 + X * k, X, Y, ROW, np.full(X.shape, 99.0)) is None


def test_a_road_keeps_its_own_ground():
    z = 50 + X * 0.06
    give = np.where(Y < -20, 0.0, 99.0)
    g, _ = pads.level_pad(z, X, Y, ROW, give)
    assert np.array_equal(g[Y < -20], z[Y < -20])


class Flat:
    @staticmethod
    def from_wgs(x, y):
        return x, y


def poly(p: Polygon, **t):
    return {"geometry": {"type": "Polygon", "coordinates": [list(p.exterior.coords)]}, "properties": {"building": "yes", **t}}


def test_which_buildings_are_rows_of_shops():
    shop = {"geometry": {"type": "Point", "coordinates": [0, 0]}, "properties": {"shop": "books"}}
    aisle = {"geometry": {"type": "LineString", "coordinates": [[-30, -30], [30, -30]]}, "properties": {"service": "parking_aisle"}}
    n = lambda *f: len(pads.rows_of_shops([*f, aisle], Flat))
    assert len(pads.rows_of_shops([poly(ROW), shop], Flat)) == 0  # no lot, nobody graded one
    assert n(poly(ROW), shop) == 1 and n(poly(ROW, building="retail")) == 1
    assert n(poly(ROW)) == 0 and n(poly(ROW, building="house"), shop) == 0
    assert n(poly(box(-15, -12, 15, 12)), shop) == 0  # as deep as it is long
    assert n(poly(ROW), shop, poly(box(40, -12, 90, 12))) == 0  # a street of them
    assert n(poly(ROW), shop, poly(box(40, -5, 55, 5))) == 1  # an annex
