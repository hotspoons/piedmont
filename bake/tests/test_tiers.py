"""Who is above whom, and how high: made-up crossings with a known answer (tiers.py), and the way back into a map (levelfit.py)."""
from __future__ import annotations

import random

import numpy as np
import pytest

from piedmont_bake.tiers import COVER_M, ROOM_M, Crossing, Line, solve, under_earth, whole

BRIDGE = {"bridge": True}


def road(id, heading, z=10.0, earth=10.0, spans=(), n=61, at=(0.0, 0.0), **more):
    """600 m of straight road through `at`, a point every ten metres; heights by number or by metres from the middle"""
    s = np.arange(n) * 10.0 - (n - 1) * 5.0
    d = np.array([np.cos(heading), np.sin(heading)])
    f = lambda v: np.array([v(q) if callable(v) else v for q in s], float)  # noqa: E731
    mid = (n - 1) * 5.0
    return Line(id, np.array(at) + s[:, None] * d, f(z), f(earth), spans=[(a + mid, b + mid, t) for a, b, t in spans], **more)


def cross(lines, i, k, s=None, t=None):
    return Crossing(i, 300.0 if s is None else s, k, 300.0 if t is None else t)


def star(lines):
    return [cross(lines, i, k) for i in range(len(lines)) for k in range(i + 1, len(lines))]


def mid(z, s=300.0):
    return float(np.interp(s, np.arange(len(z)) * 10.0, z))


def grades(z):
    return np.abs(np.diff(z)) / 10.0


def test_the_road_under_a_bridge_gets_its_own_height_back():
    """the survey read the deck for the road below: 26 m where it is 18"""
    deck = road("a", 0.0, 26.0, lambda s: 18.0 if abs(s) < 25 else 26.0, [(-25, 25, {"bridge": True, "layer": 1})])
    low = road("b", 1.5, lambda s: 26.0 if abs(s) < 12 else 18.0, 18.0)
    c = star([deck, low])
    a, b = solve([deck, low], c, [])
    assert c[0].over == 0 and c[0].so == "tag"
    assert np.abs(b - 18).max() < 0.2 and np.abs(a - 26).max() < 0.2


@pytest.mark.parametrize("tiers", [2, 3, 5])
def test_a_stack_has_room_between_all_its_tiers(tiers):
    """all of them measured at the top deck's height, and only the tags know the order"""
    ls = [road(f"r{k}", k * 0.6, 10.0, 10.0, [(-150, 150, {"bridge": k > 0, "layer": k})] if k else [], n=121) for k in range(tiers)]
    c = [cross(ls, i, k, 600.0, 600.0) for i in range(tiers) for k in range(i + 1, tiers)]
    z = [mid(v, 600.0) for v in solve(ls, c, [])]
    assert all(b - a >= ROOM_M["road"] - 0.01 for a, b in zip(z, z[1:])), z
    assert abs(z[0] - 10) < 6  # and the lowest is about where the ground is


def test_no_tags_and_the_survey_has_both_at_one_height():
    """neither is tagged; one runs level over the cutting, the other jumps up to it"""
    top = road("a", 0.0, 20.0, lambda s: 12.0 if abs(s) < 30 else 20.0)
    low = road("b", 1.4, lambda s: 20.0 if abs(s) < 10 else 12.0, 12.0)
    c = star([top, low])
    a, b = solve([top, low], c, [])
    assert c[0].over == 0 and c[0].so == "surface"
    assert mid(a) - mid(b) >= ROOM_M["road"] - 0.01 and mid(a) == pytest.approx(20, abs=0.3)


def test_no_tags_and_nothing_to_see_is_a_junction():
    a, b = road("a", 0.0, 10.4), road("b", 1.2, 10.0)
    c = star([a, b])
    za, zb = solve([a, b], c, [])
    assert c[0].over is None and mid(za) == pytest.approx(mid(zb), abs=0.01) and 10 < mid(za) < 10.4


def test_tags_that_say_two_things_give_way_to_the_measured_heights():
    """a bridge on layer -1; and tags that are wrong by a whole crossing"""
    muddled = road("a", 0.0, 17.0, 10.0, [(-30, 30, {"bridge": True, "layer": -1})])
    low = road("b", 1.4)
    c = star([muddled, low])
    solve([muddled, low], c, [])
    assert c[0].over == 0
    wrong = road("a", 0.0, 17.0, 10.0), road("b", 1.4, 10.0, 10.0, [(-20, 20, {"bridge": True, "layer": 1})])
    c = star(wrong)
    a, b = solve(list(wrong), c, [])
    assert c[0].over == 0 and c[0].so == "far" and mid(a) == pytest.approx(17, abs=0.1) and mid(b) == pytest.approx(10, abs=0.1)


def test_a_person_has_the_last_word():
    deck, low = road("a", 0.0, 17.0, 10.0, [(-30, 30, BRIDGE)]), road("b", 1.4)
    c = star([deck, low])
    c[0].say = "b"
    a, b = solve([deck, low], c, [])
    assert c[0].so == "editor" and mid(b) - mid(a) >= ROOM_M["road"] - 0.01


def test_twin_decks_stay_level_with_each_other():
    """two carriageways side by side over one road, one of them read a metre too high"""
    one, two = (road(i, 0.0, z, 10.0, [(-300, 300, {"bridge": True, "layer": 1})], at=(0.0, y)) for i, y, z in (("a", 0.0, 16.0), ("b", 12.0, 16.0)))
    low = road("c", np.pi / 2)
    c = [cross(None, 0, 2), Crossing(1, 300.0, 2, 312.0)]
    a, b, _ = solve([one, two, low], c, [])
    assert np.abs(a - b).max() < 0.05


def test_a_ramp_meets_its_deck_at_the_height_of_the_deck():
    deck = road("a", 0.0, 17.0, 10.0, [(-100, 100, {"bridge": True, "layer": 1})], seen=np.ones(61, bool))
    low = road("b", 1.5)
    ramp = Line("r", np.array([[300.0 - s, 40.0 - s * 0.13] for s in np.arange(0, 301, 10.0)]), np.full(31, 10.0), np.full(31, 10.0), spans=[(200.0, 310.0, BRIDGE)], grade=0.1)
    a, b, r = solve([deck, low, ramp], [cross(None, 0, 1)], [(0, 300.0, 2, float(ramp.cum[-1]))])
    assert r[-1] == pytest.approx(mid(a), abs=0.02) and mid(a) - mid(b) >= ROOM_M["road"] - 0.01
    assert (np.abs(np.diff(r)) / np.diff(ramp.cum)).max() <= 0.1 + 0.005


def test_a_tunnel_goes_under_the_water_and_its_road_is_no_steeper_than_a_road():
    """portals at 5 m, a river at 0 between them, and the survey saw only the water"""
    n = 201
    s = np.arange(n) * 10.0
    earth = np.where((s > 600) & (s < 1400), 0.0, 8.0)
    z = np.where((s < 200) | (s > 1800), 5.0, earth)
    tube = Line("a", np.column_stack([s, 0 * s]), z, np.where((s < 200) | (s > 1800), 5.0, earth), spans=[(200.0, 1800.0, {"tunnel": True, "layer": -1})], grade=0.06, cover=np.where((s > 600) & (s < 1400), 14.0, COVER_M))
    out, = solve([tube], [], [])
    assert out[(s > 650) & (s < 1350)].max() < -13.5 + 0.2
    assert grades(out).max() <= 0.066 and abs(out[5] - 5) < 0.6 and abs(out[-5] - 5) < 0.6


def test_a_road_over_a_tunnel_leaves_the_tunnel_below():
    tube = road("a", 0.0, 10.0, 10.0, [(-150, 150, {"tunnel": True, "layer": -1})])
    street = road("b", 1.5)
    c = star([tube, street])
    a, b = solve([tube, street], c, [])
    assert c[0].over == 1 and np.abs(b - 10).max() < 0.5 and mid(a) < 10 - ROOM_M["road"]


def test_a_road_under_a_deck_that_is_only_called_a_tunnel_stays_on_the_ground():
    deck = road("a", 0.0, 20.0, 10.0, [(-200, 200, {"bridge": True, "layer": 1})])
    low = road("b", 1.5, 10.0, 10.0, [(-30, 30, {"tunnel": True})])
    a, b = solve([deck, low], star([deck, low]), [])
    assert np.abs(b - 10).max() < 0.1 and np.abs(a - 20).max() < 0.1


def test_a_street_that_jumps_onto_the_tracks_over_it_comes_down_again():
    """the earth of the map has the tracks in it as well: neither says where the street is, but its ends do"""
    up = lambda s: 15.0 if abs(s) < 60 else 9.0  # noqa: E731
    tracks = road("w", 1.5, 15.0, 15.0, [(-300, 300, {"bridge": True, "layer": 1})], kind="rail")
    street = road("b", 0.0, up, up)
    a, b = solve([tracks, street], star([tracks, street]), [])
    assert np.abs(b - 9).max() < 1.2 and mid(a) - mid(b) >= ROOM_M["road"] - 0.01


def test_a_ring_of_answers_is_broken_the_same_way_every_time():
    """a over b, b over c, c over a, all at one spot: the weakest answer turns round"""
    def make():
        ls = [road(i, k * 1.0, z, 10.0, [(-60, 60, BRIDGE)]) for k, (i, z) in enumerate((("a", 16.0), ("b", 18.0), ("c", 20.0)))]
        c = star(ls)
        c[0].say, c[2].say = "a", "b"  # a over b, b over c, and c is measured over a
        return ls, c

    ls, c = make()
    z = [mid(v) for v in solve(ls, c, [])]
    assert c[1].over == 0 and c[1].so == "ring" and z[0] > z[1] > z[2]


def test_a_spiral_ramp_passes_over_itself_and_its_road():
    """one line may be under another here and over it further on: that is no ring"""
    ls = [road("a", 0.0, 10.0, 10.0, [(100, 300, {"bridge": True, "layer": 1})]), road("b", 0.3, 10.0, 10.0, [(-300, -100, {"bridge": True, "layer": 1})])]
    c = [Crossing(0, 450.0, 1, 450.0), Crossing(0, 150.0, 1, 150.0)]
    a, b = solve(ls, c, [])
    assert [q.over for q in c] == [0, 1] and "ring" not in {q.so for q in c}
    assert mid(a, 450) - mid(b, 450) > 4.8 and mid(b, 150) - mid(a, 150) > 4.8


def test_the_order_of_the_input_changes_nothing():
    rnd = random.Random(4)
    spec = [(f"r{k}", rnd.uniform(0, 3.1), rnd.uniform(9, 12), rnd.choice([0, 0, 1, 2]), (rnd.uniform(-80, 80), rnd.uniform(-80, 80))) for k in range(9)]
    pairs = [(i, k, rnd.uniform(250, 350), rnd.uniform(250, 350)) for i in range(9) for k in range(i + 1, 9) if rnd.random() < 0.6]
    ties = [(0, 100.0, 5, 0.0), (3, 600.0, 7, 200.0)]

    def run(seed):
        to = list(range(9))
        random.Random(seed).shuffle(to)
        ls = [None] * 9
        for i, (d, h, z, layer, at) in enumerate(spec):
            ls[to[i]] = road(d, h, z, 10.0, [(-90, 90, {"bridge": True, "layer": layer})] if layer else [], at=at)
        cs = [Crossing(to[k], t, to[i], s) if random.Random(seed + i).random() < 0.5 else Crossing(to[i], s, to[k], t) for i, k, s, t in pairs]
        random.Random(seed + 1).shuffle(cs)
        z = solve(ls, cs, [(to[i], s, to[k], t) for i, s, k, t in reversed(ties)])
        return {ls[i].id: z[i] for i in range(9)}

    one = run(1)
    for seed in (2, 3):
        other = run(seed)
        assert all(np.array_equal(one[k], other[k]) for k in one)


def test_a_road_that_nothing_is_wrong_with_stays_where_it_is():
    r = road("a", 0.0, lambda s: 10 + 3 * np.sin(s / 90), lambda s: 10 + 3 * np.sin(s / 90))
    z, = solve([r], [], [])
    assert np.abs(z - r.z).max() < 1e-6


def test_the_heights_go_back_into_all_that_says_how_high_a_road_is():
    from piedmont_bake.bridgedoc import _roads
    from piedmont_bake.levelfit import _write

    man = {"spine": {"coords": [[0, 0, 5.0], [100, 0, 5.0]]}, "branches": [{"id": "r1", "coords": [[0.0, 0.0, 10.0], [50.0, 0.0, 10.0], [100.0, 0.0, 10.0]], "junctions": [{"x": 50, "y": 0, "s": 50.0, "z": 10.0}],
           "profile": {"s": [0.0, 25.0, 50.0], "road_z": [10.0, 10.0, 10.0]}, "structures": [{"kind": "bridge", "s_start": 40.0, "s_end": 60.0, "deck_z_min": 10.0, "deck_z_max": 10.2}, {"kind": "overpass", "s_start": 40.0, "s_end": 60.0, "deck_z_min": 16.0}]}]}
    r = _roads(man, None)[1]
    _write(man, r, r.c[:, 2].copy(), np.array([10.0, 12.0, 10.0]))
    b = man["branches"][0]
    assert [c[2] for c in b["coords"]] == [10.0, 12.0, 10.0] and b["junctions"][0]["z"] == 12.0 and b["profile"]["road_z"] == [10.0, 11.0, 12.0]
    assert b["structures"][0]["deck_z_max"] == 12.2 and b["structures"][1]["deck_z_min"] == 16.0


def test_the_bake_follows_what_was_said_in_the_editor(tmp_path):
    import json

    from piedmont_bake.levelfit import _told

    ls = [road("r1", 0.0), road("r2", 1.0)]
    cs = [Crossing(0, 300.0, 1, 300.0), Crossing(0, 500.0, 1, 100.0)]
    (tmp_path / "structures.json").write_text(json.dumps({"version": 1, "items": [{"kind": "bridge_type", "bridge": "r1@3"}, {"kind": "level_order", "over": "r2", "under": "r1", "x": 1, "y": 0}]}))
    _told(tmp_path, ls, cs)
    assert [c.say for c in cs] == ["r2", None]


def test_a_few_metres_under_one_street_are_an_underpass():
    from piedmont_bake.tiers import no_underpass

    assert no_underpass([[200.0, 210.0]], [(195.0, 218.0)]) == []
    assert no_underpass([[200.0, 210.0]], []) == [[200.0, 210.0]]  # nothing passes over: a hill
    assert no_underpass([[200.0, 260.0]], [(195.0, 218.0)]) == [[200.0, 260.0]]


def test_a_building_pit_is_not_what_a_road_was_built_down_into():
    """eight metres down and up again in a hundred, on the day of the survey, with nothing over it (South Bell Street)"""
    pit = lambda s: 4.0 if abs(s) < 45 else 9.8 if 45 < s < 55 else 13.0  # noqa: E731  # one reading on its slope
    a, b = solve([road("a", 0.0, pit, pit), road("b", 1.5, 13.0, 13.0, at=(60.0, 0.0))], [], [(0, 360.0, 1, 300.0)])
    assert np.abs(a - 13).max() < 0.3 and np.abs(b - 13).max() < 0.1


def test_a_building_pit_with_a_corner_in_it_is_one_pit():
    """20th Street goes into the hole, turns the corner in it as South Bell Street, and comes out of it"""
    a, b = road("a", 0.0, 13.0, 13.0, n=31), road("b", 1.5, 13.0, 13.0, n=31)
    a.z[-5:], b.z[:6] = 4.0, 4.0
    y, z = solve([a, b], [], [(0, 300.0, 1, 0.0)])
    assert min(y.min(), z.min()) > 12.7


def test_a_trench_between_two_tunnels_is_no_building_pit():
    """Connecticut Avenue comes up for 70 m between its two tunnels under Dupont Circle"""
    tube = {"tunnel": True, "layer": -1}
    low = lambda s: 22.0 if abs(s) < 36 or abs(s) > 175 else 27.0  # noqa: E731
    a, = solve([road("a", 0.0, low, low, [(-170, -40, tube), (40, 170, tube)])], [], [])
    assert np.abs(a[27:34] - 22).max() < 1.0


def test_ground_heaped_up_between_bridges_over_a_road_buries_nothing():
    """Ohio Drive under four decks is called a tunnel, and the earth guessed between them is two metres too high"""
    deck = road("a", 1.5, 6.6, 3.5, [(-30, 30, {"bridge": True, "layer": 1})])
    low = lambda s: 3.8 if abs(s) < 15 else 1.8  # noqa: E731
    street = road("b", 0.0, low, low, [(-24, 24, {"tunnel": True, "layer": -1})])
    c = star([deck, street])
    a, b = solve([deck, street], c, [])
    assert c[0].over == 0 and np.abs(b - 1.8).max() < 0.4 and mid(a) - mid(b) >= ROOM_M["road"] - 0.01


def test_a_cut_with_a_street_over_it_stays_a_cut():
    cut = lambda s: 4.0 if abs(s) < 45 else 13.0  # noqa: E731
    lines = [road("a", 0.0, cut, cut), road("b", 1.5, 13.0, 4.0, [(-60, 60, BRIDGE)])]
    a, b = solve(lines, star(lines), [])
    assert mid(a) < 13 - ROOM_M["road"] and abs(mid(b) - 13) < 0.5


def test_a_street_over_tracks_in_a_cutting_nobody_measured_stays_on_the_ground():
    """the map has them cross and no word of a bridge; the earth beside them says two metres down, which is no train's room"""
    street, tracks = road("a", 0.0, 10.0, 10.0), road("w", 1.5, 8.0, 8.0, kind="rail", fixed=True)
    c = star([street, tracks])
    a, _ = solve([street, tracks], c, [])
    assert c[0].over == 0 and c[0].so == "cut" and np.abs(a - 10).max() < 0.05
    # with a bridge there it is known who gives way
    street.spans = [(270.0, 330.0, BRIDGE)]
    c = star([street, tracks])
    a, _ = solve([street, tracks], c, [])
    assert c[0].so != "cut" and mid(a) >= 8 + ROOM_M["rail"] - 0.01


def test_a_tunnel_that_runs_into_a_street_comes_up_to_it():
    """200 m under the ground, and at its end a street on the ground, which has to stay there"""
    s = np.arange(21) * 10.0
    tube = Line("a", np.column_stack([s, 0 * s]), np.full(21, 10.0), np.full(21, 10.0), spans=[(0.0, 200.0, {"tunnel": True, "layer": -1})], grade=0.16)
    street = road("b", 1.5, 10.0, 10.0, at=(200.0, 0.0))
    a, b = solve([tube, street], [], [(0, 200.0, 1, 300.0)])
    assert np.abs(b - 10).max() < 0.3 and a[:12].max() < 10 - COVER_M + 0.5
    assert grades(a).max() <= 0.17


def test_a_junction_is_where_it_is_and_not_where_the_longer_curve_had_it():
    from piedmont_bake.bridgedoc import _roads
    from piedmont_bake.levelfit import joint_at

    line = [[0.0, 0.0, 0.0], [100.0, 0.0, 0.0], [200.0, 0.0, 0.0], [200.0, 30.0, 0.0], [100.0, 1.0, 0.0]]
    r = _roads({"spine": {"coords": [[0, 0, 0], [1, 0, 0]]}, "branches": [{"id": "r1", "coords": line}]}, None)[1]
    assert joint_at(r, {"x": 60, "y": 0.2, "s": 66.0}) == pytest.approx(60, abs=0.1)
    assert joint_at(r, {"x": 60, "y": 0.2}) == pytest.approx(60, abs=0.1)
    # it comes by the same spot again on its way back
    assert joint_at(r, {"x": 100, "y": 0.4, "s": float(r.cum[-1]) + 3}) == pytest.approx(float(r.cum[-1]), abs=1)



def test_a_streetcar_in_the_street_is_not_something_under_its_bridge():
    """H Street: the street has the tags of its bridge, the track in it has none"""
    street = road("a", 0.0, 12.6, 12.6, [(-100, 100, {"bridge": True, "layer": 1})])
    track = road("t", 0.02, 12.65, 12.65, kind="rail", fixed=True)
    c = [Crossing(0, 300.0, 1, 300.0, 0.02)]
    z = solve([street, track], c, [])
    assert c[0].over is None and np.abs(z[0] - 12.6).max() < 0.1
    # a railway across it, at the same height for the survey, is still under the bridge
    c = [Crossing(0, 300.0, 1, 300.0, 0.95)]
    assert mid(solve([street, road("t", 1.4, 12.65, 12.65, kind="rail", fixed=True)], c, [])[0]) > 18
    # unless the survey saw the street itself there from above: then the track curves across it
    street = road("a", 0.0, 12.6, 12.6, [(-100, 100, {"bridge": True, "layer": 1})], seen=np.ones(61, bool))
    c = [Crossing(0, 300.0, 1, 300.0, 0.77)]
    assert np.abs(solve([street, road("t", 0.9, 12.65, 12.65, kind="rail", fixed=True)], c, [])[0] - 12.6).max() < 0.1


def test_a_road_the_map_has_under_the_ground_does_not_lie_on_the_roof_over_it():
    """the ramp under a plaza: layer -1, no tunnel said, and the survey has the plaza"""
    ramp = road("r", 0.0, lambda s: 15.6 if -100 < s < 100 else 6.0, 6.0, [(-110, 110, {"layer": -1})])
    assert np.abs(solve([ramp], [], [])[0] - 6.0).max() < 0.3


def cut(l, k, turned=False):
    """a line as two, the second from point `k` on, and from its far end if `turned`"""
    s = float(l.cum[k])
    part = lambda q, a, b: [(max(u, a) - a, min(v, b) - a, *t) for u, v, *t in q if min(v, b) - max(u, a) > 0]  # noqa: E731
    one = Line(l.id + "1", l.xy[: k + 1], l.z[: k + 1], l.earth[: k + 1], l.kind, l.half, l.grade, part(l.spans, 0.0, s))
    two = Line(l.id + "2", l.xy[k:], l.z[k:], l.earth[k:], l.kind, l.half, l.grade, part(l.spans, s, float(l.cum[-1])))
    if turned:
        long = float(two.cum[-1])
        two = Line(two.id, two.xy[::-1], two.z[::-1], two.earth[::-1], two.kind, two.half, two.grade, [(long - b, long - a, t) for a, b, t in two.spans])
    return one, two


@pytest.mark.parametrize("turned", [False, True])
def test_a_tunnel_cut_in_two_lies_as_deep_as_whole(turned):
    """200 m with nothing over it is a tunnel, and so are its two halves, though each is short enough to be none"""
    all_ = road("a", 0.0, 10.0, 10.0, [(-100, 100, {"tunnel": True})])
    deep, = solve([all_], [], [])
    one, two = cut(all_, 30, turned)
    tie = (0, float(one.cum[-1]), 1, float(two.cum[-1]) if turned else 0.0)
    a, b = solve([one, two], [], [tie])
    assert deep.min() < 10 - COVER_M + 0.5
    assert np.allclose(np.concatenate([a, (b[::-1] if turned else b)[1:]]), deep, atol=0.01)
    u, v = under_earth([one, two], [], [tie])
    assert u.sum() == v.sum() == 11


def test_a_step_between_two_pieces_makes_no_waves():
    """Tecumseh Drive came to its corner at 33.3 m and Onondaga Drive left it at 30.1: the ground there is right, and stays"""
    a, b = road("a", 0.0, 30.0, 30.0, n=31), road("b", 0.0, 30.0, 30.0, n=31, at=(300.0, 0.0))
    a.z[-5:] = 33.3
    y, z = solve([a, b], [], [(0, 300.0, 1, 0.0)])
    assert len(whole([a, b], [], [(0, 300.0, 1, 0.0)])[0]) == 1 and len(whole([a, b], [], [(0, 300.0, 1, 0.0)], 0.3)[0]) == 2
    assert z.min() > 29.5 and y[-1] == pytest.approx(z[0], abs=0.05)


def test_a_crossing_is_told_in_the_pieces_it_is_on():
    deck = road("d", 0.0, 26.0, lambda s: 18.0 if abs(s) < 25 else 26.0, [(-25, 25, {"bridge": True, "layer": 1})])
    one, two = cut(deck, 20)
    low = road("b", 1.5, lambda s: 26.0 if abs(s) < 12 else 18.0, 18.0)
    c = [Crossing(1, 100.0, 2, 300.0)]
    z = solve([one, two, low], c, [(0, 200.0, 1, 0.0)])
    assert c[0].over == 1 and c[0].so == "tag" and len(z[0]) == 21 and np.abs(z[2] - 18).max() < 0.2


def test_what_turns_back_or_crosses_itself_is_not_one_road():
    a, b, c = road("a", 0.0, n=11), road("b", 0.0, n=11, at=(100.0, 0.0)), road("c", 2.6, n=11, at=(107.0, 26.0))
    ls, to = whole([a, b, c], [], [(0, 100.0, 1, 0.0), (1, 100.0, 2, 0.0)])
    assert len(ls) == 2 and to[0][0] == to[1][0] != to[2][0] and len(ls[to[0][0]].cum) == 21
    assert len(whole([a, b, c], [Crossing(0, 50.0, 1, 50.0)], [(0, 100.0, 1, 0.0)])[0]) == 3
