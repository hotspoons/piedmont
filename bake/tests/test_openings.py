"""openings.py and the decks grade.py makes: a car gets through every junction, and no wall stands across a street, a drive or a path."""
from __future__ import annotations

import json

import numpy as np
import pytest

from piedmont_bake import grade, openings

EARTH = 10.0


def road(id, pts, junctions=(), **kw):
    return {"id": id, "highway": "residential", "lanes": 2, "oneway": None, "coords": [list(map(float, p)) for p in pts], "junctions": [{"node": n, "s": float(s), "x": 200.0, "y": 0.0} for n, s in junctions], "dead_ends": [], **kw}


def bank(high=5.0, **kw):
    """a street along x, `high` over the earth from 100 to 300, with slopes of 60 m at either end"""
    x = np.arange(0.0, 401.0, 10.0)
    z = EARTH + high * np.clip(np.minimum(x - 40, 360 - x) / 60, 0, 1)
    return road("main", np.column_stack([x, 0 * x, z]), [(7, 200.0)], **kw)


def side(high=5.0):
    """a street that joins it in the middle, from the north, and comes down to the earth"""
    y = np.arange(0.0, 121.0, 10.0)
    return road("side", np.column_stack([200 + 0 * y, y, EARTH + high * np.clip(1 - y / 100, 0, 1)]), [(7, 0.0)], length_m=120.0)


def world(*branches, **kw):
    return {"spine": {"coords": [[float(x), -900.0, EARTH] for x in range(0, 401, 10)], "length_m": 400.0, "segments": [{"osm_id": 1, "s_start": 0.0, "s_end": 400.0, "tags": {"highway": "primary", "lanes": "2"}}]},
            "siblings": [], "branches": list(branches), "intersections": {"list": []}, "structures": [], "driveways": [], "stubs": [], "bbox": [-50, -950, 450, 250], **kw}


def baked(man):
    m = grade.RoadModel(man, lambda x, z: np.full(np.shape(x), EARTH))
    m.annotate_decks(man)
    return man, m


def test_a_wall_across_a_street_is_found(tmp_path):
    man = world(bank(elev_s=[[60.0, 340.0]]), side())
    found = openings.look(man, tmp_path)
    assert found["junctions"] == 1
    assert [(q["id"], q["by"], q["of"]) for q in found["shut"]] == [("side", "parapet", "main")]
    assert openings.fault(found)
    (tmp_path / "manifest.json").write_text(json.dumps(man))
    assert len(openings.audit(tmp_path, tmp_path)["shut"]) == 1


def test_a_high_stretch_that_a_street_joins_is_a_bank(tmp_path):
    man, m = baked(world(bank(), side()))
    assert m.banks >= 1 and not man["branches"][0].get("elev_s")
    assert not openings.fault(openings.look(man, tmp_path))


@pytest.mark.parametrize("x, deck", [(332.0, False), (350.0, True)])
def test_a_street_that_joins_just_past_the_high_stretch_counts(x, deck):
    # it is high as far as 320 or 325, and the street comes in at its height
    main, z = bank(), EARTH + 5.0 * (360 - x) / 60
    main["junctions"] = [{"node": 7, "s": x, "x": x, "y": 0.0}]
    other = road("side", [[x, y, z] for y in range(0, 121, 10)])
    other["junctions"] = [{"node": 7, "s": 0.0, "x": x, "y": 0.0}]
    assert bool(baked(world(main, other))[0]["branches"][0].get("elev_s")) == deck


def test_a_high_stretch_nobody_joins_stays_a_deck():
    man, m = baked(world(bank()))
    assert m.banks == 0 and man["branches"][0]["elev_s"]


@pytest.mark.parametrize("kind", ["driveways", "trails"])
def test_a_drive_or_a_path_makes_it_a_bank_too(kind):
    end = [[200.0, float(y), EARTH] for y in range(0, 41, 10)]
    assert not baked(world(bank(), **{kind: [{"coords": end}]}))[0]["branches"][0].get("elev_s")
    # one that passes under it does not end there
    past = [[200.0, float(y), EARTH] for y in range(-40, 41, 10)]
    assert baked(world(bank(), **{kind: [{"coords": past}]}))[0]["branches"][0]["elev_s"]


def test_what_the_map_calls_a_bridge_stays_one_and_opens_for_the_street(tmp_path):
    man, m = baked(world(bank(structures=[{"kind": "bridge", "s_start": 120.0, "s_end": 280.0}]), side()))
    a, b = man["branches"][0]["elev_s"][0]
    assert a <= 121 and b >= 279
    assert m.stubs == 1 and man["branches"][1]["elev_s"][0][0] == 0.0 and man["branches"][1]["elev_s"][0][1] < 15
    assert not openings.fault(openings.look(man, tmp_path))


def test_a_road_over_another_stays_a_deck_there():
    man, _ = baked(world(bank(over_s=[[110.0, 140.0]]), side()))
    runs = man["branches"][0]["elev_s"]
    assert any(a <= 110 and b >= 140 for a, b in runs) and all(b < 190 or a > 210 for a, b in runs)


def test_a_drive_that_a_bridge_shuts_out_is_told_and_does_not_hold_the_map(tmp_path):
    man, _ = baked(world(bank(structures=[{"kind": "bridge", "s_start": 120.0, "s_end": 280.0}]), driveways=[{"coords": [[200.0, float(y), EARTH] for y in range(0, 41, 10)]}]))
    found = openings.look(man, tmp_path)
    assert [(q["kind"], q["of"], q["said"]) for q in found["drives"]] == [("driveways", "main", True)]
    assert not openings.fault(found)
    assert "a bridge" in openings.table("m", found)


def test_a_retaining_wall_on_the_paving_goes_and_one_under_a_bridge_stays():
    wall = lambda z: {"pts": [[float(x), 60.0, z, z + 2.0] for x in range(180, 221, 4)], "n": [0, 1]}
    man = world(side(high=0.0), walls=[wall(EARTH)])
    assert openings.clear_walls(man) > 0
    assert len(man["walls"]) == 2 and not any(196 < p[0] < 204 for w in man["walls"] for p in w["pts"])
    man = world(side(high=0.0), walls=[wall(EARTH - 8)])
    assert openings.clear_walls(man) == 0 and len(man["walls"][0]["pts"]) == 11
