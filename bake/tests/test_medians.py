"""The concrete barrier between the halves of a motorway that nobody mapped (medians.py)."""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from piedmont_bake import medians  # noqa: E402
from piedmont_bake.geo import Frame  # noqa: E402


def road(rid, x, up, z=10.0, **k):
    """A half of a motorway, 1 km long at `x`, three lanes, northward or southward."""
    c = [[x, y, z] for y in range(0, 1001, 10)]
    return {"id": rid, "highway": "motorway", "oneway": "yes", "lanes": 3, "coords": c if up else c[::-1], **k}


# right-hand traffic: the northbound half is the eastern one; 3 lanes each are 10.98 m, so 14 m apart leaves 3 m
PAIR = [road("n", 14.0, True), road("s", 0.0, False)]


def test_one_barrier_down_the_middle():
    (b,) = medians.barriers(PAIR, [], [])
    c = np.array(b["coords"])
    assert (b["kind"], b["inferred"], b["material"]) == ("jersey_barrier", True, "concrete")
    assert np.allclose(c[:, 0], 7.0, atol=0.02) and np.allclose(c[:, 2], 10.0) and np.ptp(c[:, 1]) > 980


def test_it_stands_between_the_edges_when_one_half_is_wider():
    (b,) = medians.barriers([road("n", 14.0, True, lanes=4), road("s", 0.0, False, lanes=2)], [], [])
    assert np.allclose(np.array(b["coords"])[:, 0], (14 - 4 * 1.83 + 2 * 1.83) / 2, atol=0.02)


@pytest.mark.parametrize("other", [
    road("s", 0.0, False, z=12.0),                       # one half higher than the other
    road("s", -8.0, False),                              # a wide median
    road("s", 2.6, False),                               # no room
    road("s", 0.0, True),                                # both the same way: a road and its collector
    road("s", 28.0, False),                              # on the right: traffic would keep left
    road("s", 0.0, False, highway="trunk"),
    road("s", 0.0, False, elev_s=[[0, 1000]]),           # a bridge has its own railings
])
def test_where_there_is_none(other):
    assert medians.barriers([PAIR[0], other], [], []) == []


def test_what_is_mapped_there_wins():
    from shapely.geometry import box

    long = lambda bs: sum(abs(b["coords"][-1][1] - b["coords"][0][1]) for b in bs)  # noqa: E731
    rail = {"kind": "guard_rail", "coords": [[8, 0, 10], [8, 500, 10]]}
    assert long(medians.barriers(PAIR, [rail], [])) == pytest.approx(495, abs=8)
    assert long(medians.barriers(PAIR, [], [box(5, 0, 9, 700)])) == pytest.approx(299, abs=8)
    assert long(medians.barriers(PAIR, [], [], lambda p: p[:, 1] > 400)) == pytest.approx(400, abs=8)


def test_a_bridge_on_the_way_parts_it():
    n = {**PAIR[0], "structures": [{"kind": "bridge", "s_start": 400, "s_end": 500}]}
    assert len(medians.barriers([n, PAIR[1]], [], [])) == 2


def test_a_second_time_changes_nothing(tmp_path, monkeypatch):
    monkeypatch.setattr(medians, "_green", lambda d, f, p: np.zeros(len(p), bool))
    out = {"branches": PAIR, "barriers": [{"kind": "guard_rail", "coords": [[90, 0, 0], [90, 9, 0]]}]}
    m = medians.bake(out, tmp_path, Frame.at(-76.7, 39.0))
    was = [dict(b) for b in out["barriers"]]
    assert m > 980 and len(was) == 2 and medians.bake(out, tmp_path, Frame.at(-76.7, 39.0)) == m and out["barriers"] == was


def test_site_metres_and_back():
    f = Frame.at(-76.7, 39.0)
    p = np.array([[12000.0, -9000.0], [0.0, 0.0]])
    u = medians._utm(f, p)
    assert np.allclose(np.column_stack(f.to_enu(u[:, 0], u[:, 1])), p, atol=0.01)
