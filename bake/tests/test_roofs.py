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


def test_a_roof_is_as_high_as_its_ridge_and_not_as_the_tree_over_it():
    from piedmont_bake.buildings import roof_height

    n = 14
    x = np.arange(n)[None, :].repeat(n, 0)
    top = 100.0 + 5.0 + 2.5 * (1 - np.abs(x - 6.5) / 6.5)  # eaves at 5 m, ridge at 7.5
    ground, inside, roof = np.full((n, n), 100.0), np.ones((n, n), bool), np.ones((n, n), bool)
    house = roof_height(top, ground, inside, roof)
    assert 6.8 < house < 7.5
    top[:7, :7], roof[:7, :7] = 118.0, False
    assert abs(roof_height(top, ground, inside, roof) - house) < 0.3
    assert roof_height(top, ground, inside, None) > house + 5


def test_a_house_the_survey_never_saw_has_no_height():
    from piedmont_bake.buildings import roof_height

    n = 12
    flat, inside = np.full((n, n), 100.0), np.ones((n, n), bool)
    assert roof_height(flat, flat, inside, np.zeros((n, n), bool)) is None
    assert roof_height(np.full((n, n), -9999.0), flat, inside, None) is None


def test_a_lone_tall_house_is_a_tree_and_a_row_of_them_is_a_city():
    from piedmont_bake.buildings import DEFAULT_H, doubt_lone_towers

    def street(heights):
        return [{"ring": [[20.0 * i, 0.0]], "area_m2": 150.0, "height_m": h, "height_src": "lidar"} for i, h in enumerate(heights)]

    suburb = street([7, 8, 7.5, 24, 8, 7, 8, 9])
    assert doubt_lone_towers(suburb) == 1 and suburb[3]["height_m"] == DEFAULT_H and suburb[3]["height_src"] == "default"
    assert doubt_lone_towers(street([15, 16, 14, 18, 15, 17, 16, 15])) == 0
