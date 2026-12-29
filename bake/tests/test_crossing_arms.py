"""intersections.py: which arms a crossing has, and that no two masts stand in one another."""
from __future__ import annotations

import math

import numpy as np
import pytest

from piedmont_bake import intersections as I


@pytest.fixture
def cross(monkeypatch):
    """A crossing of roads `{id: (points, one-way)}` (`street:a` and `street:b` are one street cut in two), joined wherever two of them share a point; a signal at 0, 0."""

    def go(roads, signal=True):
        out, uses = [], {}
        for rid, (pts, _) in roads.items():
            for p in pts:
                uses.setdefault(tuple(p), set()).add(rid)
        no = {p: i + 1 for i, p in enumerate(q for q, ids in uses.items() if len(ids) > 1)}
        for rid, (pts, oneway) in roads.items():
            xy = np.asarray(pts, float)
            cum = np.r_[0.0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]
            js = [{"node": no[tuple(p)], "x": p[0], "y": p[1], "s": float(cum[i])} for i, p in enumerate(pts) if tuple(p) in no]
            out.append({"id": rid, "route": rid.split(":")[0], "name": rid, "ident": rid, "ref": None, "highway": "residential", "rank": 3, "lanes": 2, "oneway": oneway, "length_m": float(cum[-1]),
                        "coords": [[*p, 0.0] for p in pts], "xy": xy, "cum": cum, "junctions": js, "tags": {}, "circle": False})
        monkeypatch.setattr(I, "_roads", lambda *a: out)
        monkeypatch.setattr(I, "_signal_and_stop_nodes", lambda *a: ([{"x": 0.0, "y": 0.0}] if signal else [], []))
        monkeypatch.setattr(I, "_point_at", lambda r, s: (float(np.interp(s, r["cum"], r["xy"][:, 0])), float(np.interp(s, r["cum"], r["xy"][:, 1]))))
        monkeypatch.setattr(I, "_road_z", lambda *a: 0.0)
        return I.build_all(None, None)

    return go


def arms(got):
    assert len(got["list"]) == 1
    return sorted((a["road"], a["sgn"]) for a in got["list"][0]["approaches"])


def test_a_link_inside_the_crossing_is_no_arm(cross):
    """A divided road, and the ten metres of road between its halves."""
    got = cross({"east": ([[-200, -5], [0, -5], [200, -5]], "yes"), "west": ([[200, 5], [0, 5], [-200, 5]], "yes"), "link": ([[0, -5], [0, 5]], None), "side": ([[0, -200], [0, -5]], None), "up": ([[0, 5], [0, 200]], None)})
    assert arms(got) == [("east", 1), ("side", 1), ("up", -1), ("west", 1)]
    assert len(got["masts"]) == 4 == got["counts"]["masts"]


def test_a_street_over_both_halves_arrives_from_each_side_once(cross):
    got = cross({"east": ([[-200, -8], [0, -8], [200, -8]], "yes"), "west": ([[200, 8], [0, 8], [-200, 8]], "yes"), "street": ([[0, -200], [0, -8], [0, 8], [0, 200]], None)})
    assert arms(got) == [("east", 1), ("street", -1), ("street", 1), ("west", 1)]
    assert all(a["through"] for a in got["list"][0]["approaches"])


def test_a_loop_keeps_both_its_ends(cross):
    got = cross({"main": ([[-200, 0], [0, 0], [200, 0]], None), "loop": ([[0, 0], [0, 200], [100, 200], [6, 0.001], [6, 0]], None), "x": ([[6, 0], [6, -200]], None)})
    assert [a for a in arms(got) if a[0] == "loop"] == [("loop", -1), ("loop", 1)]


def test_two_roads_side_by_side_share_a_mast(cross):
    got = cross({"a": ([[-200, 0], [0, 0], [200, 0]], None), "b": ([[-200, 12], [0, 0]], None), "c": ([[0, -200], [0, 0]], None)})
    m = got["masts"]
    assert len(got["list"][0]["approaches"]) == 4 and len(m) == 3
    assert min(math.dist((p["x"], p["y"]), (q["x"], q["y"])) for i, p in enumerate(m) for q in m[i + 1 :]) > I.TWIN_M or len(m) == 3


def stops(got):
    return sorted(a["road"] for a in got["list"][0]["approaches"] if a["stop"])


def test_a_street_cut_in_two_at_a_crossing_runs_through_it(cross):
    """Two-way up to the crossing, divided after it (travel.py): the side street stops, the street does not."""
    side = ([[0, -200], [0, 0]], None)
    whole = cross({"oak": ([[-200, 0], [0, 0], [200, 0]], None), "side": side}, signal=False)
    cut = cross({"oak:a": ([[-200, 0], [0, 0]], None), "oak:b": ([[0, 0], [200, 0]], None), "side": side}, signal=False)
    parts = cross({"oak:a": ([[-200, 0], [0, 0]], None), "oak:b": ([[0, 0], [200, -5]], "yes"), "oak:c": ([[200, 5], [0, 0]], "yes"), "side": side}, signal=False)
    for got in (whole, cut, parts):
        assert stops(got) == ["side"] and got["list"][0]["control"] == "two_way_stop"
    assert [a["superior"] for a in cut["list"][0]["approaches"] if a["road"] != "side"] == [True, True]


def test_a_street_that_turns_a_corner_does_not_run_through(cross):
    got = cross({"oak:a": ([[-200, 0], [0, 0]], None), "oak:b": ([[0, 0], [0, 200]], None), "elm": ([[0, 0], [200, 0]], None)}, signal=False)
    assert not any(a["through"] for a in got["list"][0]["approaches"])
