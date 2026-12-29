"""The roads against the lidar: which of two maps is nearer to it (`heights.py`)."""
import numpy as np

from piedmont_bake import heights


def test_the_lidar_says_which_of_two_heights_is_right():
    new = np.array([57.0, 75.0, 60.0, 60.0, 60.0, 60.4])
    old = np.array([75.0, 57.0, 60.3, 70.0, 70.0, 59.7])
    seen = np.array([75.1, 75.1, 90.0, 65.0, np.nan, 60.0])
    assert heights.verdicts(new, old, seen).tolist() == [2, 1, 0, 3, 4, 3]


def test_the_old_road_is_the_one_on_the_same_line_and_not_the_one_under_it():
    old = np.array([[0.0, 0.0, 5.0], [0.0, 1.0, 20.0], [100.0, 0.0, 9.0]])
    got = heights.old_heights(np.array([[0.0, 0.0, 19.0], [0.0, 0.0, 6.0], [50.0, 0.0, 9.0]]), old)
    assert got[:2].tolist() == [20.0, 5.0] and np.isnan(got[2])


def test_points_of_one_road_near_each_other_are_one_place():
    own, at = np.array([0] * 40 + [1] * 5), np.r_[np.arange(40) * 4.0, np.arange(5) * 4.0]
    mask = np.zeros(45, bool)
    mask[[1, 2, 5, 30, 39, 40]] = True
    assert [g.tolist() for g in heights.places(mask, own, at)] == [[1, 2, 5], [30], [39], [40]]


def test_more_than_a_handful_is_a_fault():
    assert heights.fault({"worse": [0] * heights.HANDFUL}) is None
    assert heights.fault({"worse": [0] * (heights.HANDFUL + 1)})
