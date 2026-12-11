"""verify's check 9: a signal mast stands on the road it faces along.

A mast that names its road (`road`/`road_ref`, written by export._signals) is checked by ROAD, so a
mast whose junction way is tagged wider than the road's majority width is not an error -- that was
every Maryland world on 2026-12-11. A mast built from the wrong arm still is. An older mast without
the names keeps the lane-count comparison.
"""
import json
import tempfile
import unittest
from pathlib import Path

from piedmont_bake.verify import verify

# two roads crossing at the origin: Main Street north-south (3 lanes), Side Road east-west (2)
BRANCHES = [
    {"id": 1, "name": "Main Street", "ref": "MD 3", "lanes": 3, "coords": [[0, -200], [0, -10], [0, 10], [0, 200]]},
    {"id": 2, "name": "Side Road", "ref": None, "lanes": 2, "coords": [[-200, 0], [-10, 0], [10, 0], [200, 0]]},
]


def _mast(x, y, travel, lanes, road=None, ref=None, named=True):
    m = {"x": x, "y": y, "z": 0, "yaw_deg": (travel + 180) % 360, "travel_deg": travel, "arm_m": 5, "lanes": lanes,
         "junction": 2, "tagged": False}
    if named:
        m["road"], m["road_ref"] = road, ref
    return m


def _run(masts, spine=None, branches=None):
    with tempfile.TemporaryDirectory() as d:
        site = Path(d) / "x"
        (site / "web").mkdir(parents=True)
        (site / "manifest.json").write_text("{}")
        (site / "web" / "manifest.json").write_text(json.dumps({"branches": BRANCHES if branches is None else branches, "spine": spine or {}, "signals": {"masts": masts}}))
        r = verify(site)
    return [e for e in r["errors"] + r["warnings"] if "signal masts" in e], r


class MastRoadCheckTest(unittest.TestCase):
    def test_a_wide_junction_way_on_the_right_road_is_not_an_error(self):
        # every mast says 5 lanes (the junction way's tag) against the roads' 3 and 2
        masts = [_mast(0, -5, 0, 5, "Main Street", "MD 3") for _ in range(3)] + \
                [_mast(-5, 0, 90, 5, "Side Road") for _ in range(3)]
        msgs, _ = _run(masts)
        self.assertEqual(msgs, [])

    def test_a_ref_alone_identifies_the_road(self):
        masts = [_mast(0, -5, 0, 3, None, "MD 3;US 301") for _ in range(5)]
        msgs, _ = _run(masts)
        self.assertEqual(msgs, [])

    def test_masts_built_from_the_wrong_arm_are_an_error(self):
        # facing along Main Street, built from Side Road
        masts = [_mast(0, -5, 0, 2, "Side Road") for _ in range(5)]
        msgs, r = _run(masts)
        self.assertTrue(any("different road" in e for e in r["errors"]), msgs)

    def test_an_unnamed_way_is_not_counted(self):
        masts = [_mast(0, -5, 0, 2, None, None) for _ in range(5)]
        msgs, _ = _run(masts)
        self.assertEqual(msgs, [])

    def test_an_older_mast_without_names_keeps_the_lane_check(self):
        masts = [_mast(0, -5, 0, 2, named=False) for _ in range(5)]
        msgs, r = _run(masts)
        self.assertTrue(any("lane count" in e for e in r["errors"]), msgs)

    def test_a_far_side_mast_with_a_per_direction_count_is_matched_by_road_id(self):
        # intersections.py: the pole stands PAST the centre, 18 m up Main Street, carrying the
        # approach's per-direction lanes (2 of Main Street's 3); its road is the chain's id
        masts = [{**_mast(4, 18, 0, 2, named=False), "road_id": 1, "road": None, "road_ref": None} for _ in range(5)]
        msgs, _ = _run(masts)
        self.assertEqual(msgs, [])

    def test_a_road_id_on_the_wrong_chain_is_an_error(self):
        masts = [{**_mast(4, 18, 0, 2, named=False), "road_id": 2, "road": None, "road_ref": None} for _ in range(5)]
        msgs, r = _run(masts)
        self.assertTrue(any("different road" in e for e in r["errors"]), msgs)

    def test_a_mast_on_the_primary_chain_is_matched_by_the_spine(self):
        # bowie-md: the primary (MD 197, id r6142224) is the spine, not a branch; its chain has no
        # name or ref, only an ident, and far-side masts on it carry road_id = the chain id
        spine = {"id": "r6142224", "ident": "MD 197", "coords": [[0, -200], [0, -10], [0, 10], [0, 200]]}
        side_only = [BRANCHES[1]]
        masts = [{**_mast(4, 18, 0, 2, named=False), "road_id": "r6142224", "road": "MD 197", "road_ref": None} for _ in range(5)]
        msgs, _ = _run(masts, spine=spine, branches=side_only)
        self.assertEqual(msgs, [])
        # and export._signals' masts on it, named by the OSM way (whose ref is the spine's ident)
        masts = [_mast(0, -5, 0, 5, "Laurel Bowie Road", "MD 197") for _ in range(5)]
        msgs, _ = _run(masts, spine=spine, branches=side_only)
        self.assertEqual(msgs, [])

    def test_a_mast_facing_along_the_primary_but_built_from_a_branch_is_still_an_error(self):
        spine = {"id": "r6142224", "ident": "MD 197", "coords": [[0, -200], [0, -10], [0, 10], [0, 200]]}
        masts = [{**_mast(4, 18, 0, 2, named=False), "road_id": 2, "road": "Side Road", "road_ref": None} for _ in range(5)]
        msgs, r = _run(masts, spine=spine, branches=[BRANCHES[1]])
        self.assertTrue(any("different road" in e for e in r["errors"]), msgs)


if __name__ == "__main__":
    unittest.main()
