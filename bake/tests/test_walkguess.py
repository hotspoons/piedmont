"""Which street has a sidewalk that nobody mapped (walkguess.py), and what is laid there (walkways.build)."""
import json

from shapely.geometry import LineString

from piedmont_bake import walkguess as G
from piedmont_bake import walkways


class Frame:  # site metres all through
    def to_enu(self, x, y):
        return x, y

    def from_wgs(self, x, y):
        return x, y


def road(i, line, highway="residential", **k):
    return {"id": i, "name": i, "line": line, "highway": highway, "oneway": "no", "tags": {}, **k}


#: three streets off one, and a main road with two more beyond it
ROADS = [
    road("elm", [(0, 0), (0, 100), (0, 200), (0, 300)]),
    road("oak", [(0, 100), (150, 100)]),
    road("ash", [(0, 200), (150, 200)]),
    road("main", [(-300, 300), (0, 300), (300, 300)], "secondary"),
    road("far", [(0, 300), (0, 375), (0, 450)]),
    road("collector", [(0, 0), (-200, 0)], "tertiary"),
]


def says(ways=(), walks=(), roads=ROADS):
    B, main = G.blocks(roads)
    G.evidence(roads, B, [LineString(w) for w in walks], [(LineString(line), tags) for line, tags in ways])
    got = {}
    for b, a in zip(B, G.guess(B, main)):
        got.setdefault(roads[b.road]["id"], set()).add(tuple(a))
    return got


def test_a_street_is_cut_where_another_meets_it():
    B, main = G.blocks(ROADS)
    assert [round(b.s1 - b.s0) for b in B if ROADS[b.road]["id"] == "elm"] == [100, 100, 100]
    assert (0, 300) in main and (0, 100) not in main


def test_no_evidence_no_guess():
    assert all(a == {(0, 0)} for a in says().values())


def test_one_street_answers_for_those_like_it_and_not_across_the_main_road():
    got = says([(((0, 100), (150, 100)), {"sidewalk": "both"})])
    assert got["oak"] == got["elm"] == got["ash"] == {(1, 1)}
    assert got["far"] == {(0, 0)} and got["main"] == {(0, 0)}  # across it, and it itself
    assert got["collector"] == {(0, 0)}  # another kind of street


def test_a_mapped_sidewalk_is_an_answer_for_its_side():
    # on oak's left, 6.4 m from its middle
    got = says(walks=[((0, 106.4), (150, 106.4))])
    assert got["oak"] == {(1, 0)} or got["oak"] == {(1, 1)}
    assert got["ash"] == {(1, 1)}


def test_the_nearer_has_more_to_say():
    ways = [(((0, 100), (150, 100)), {"sidewalk": "no"}), (((0, 0), (0, 100)), {"sidewalk": "both"}), (((0, 100), (0, 200)), {"sidewalk": "both"})]
    got = says(ways)
    assert got["ash"] == {(1, 1)}
    assert got["oak"] == {(-1, -1)}  # its own word stands


def test_a_ways_left_is_the_roads_right_where_they_run_against_each_other():
    assert says([(((150, 100), (0, 100)), {"sidewalk": "left"})])["oak"] == {(-1, 1)}
    assert says([(((0, 100), (150, 100)), {"sidewalk:left": "separate", "sidewalk:right": "no"})])["oak"] == {(1, -1)}


def site(tmp_path, ways=(), zones=None):
    (tmp_path / "osm.geojson").write_text(json.dumps({"features": [
        {"properties": {"highway": "residential", **t}, "geometry": {"type": "LineString", "coordinates": [list(p) for p in line]}} for line, t in ways]}))
    if zones is not None:
        (tmp_path / "sidewalk_zones.json").write_text(json.dumps({"zones": zones}))
    return tmp_path


def laid(R):
    out: dict = {}
    for r in R["runs"]:
        out[r["road"], r["side"]] = out.get((r["road"], r["side"]), 0) + LineString([c[:2] for c in r["coords"]]).length
    return {k: round(v) for k, v in out.items()}


def test_what_is_mapped_is_not_laid_again(tmp_path):
    mapped = [{"kind": "sidewalk", "coords": [[0, 106.4, 0], [90, 106.4, 0]]}]
    got = laid(walkways.build(site(tmp_path, [(((0, 100), (150, 100)), {"sidewalk": "both"})]), Frame(), ROADS, mapped))
    assert got["oak", "right"] == 150
    assert 40 < got["oak", "left"] < 70  # the rest of it


def test_a_named_area_adds_to_the_rest_and_does_not_overrule_the_map(tmp_path):
    ways = [(((0, 100), (150, 100)), {"sidewalk": "both"}), (((0, 300), (0, 375)), {"sidewalk": "no"})]
    ring = [[-50, 310], [50, 310], [50, 500], [-50, 500]]
    roads = [*ROADS, road("beyond", [(0, 450), (140, 450)]), road("lane", [(0, 375), (40, 375)])]
    got = laid(walkways.build(site(tmp_path, ways, [{"name": "beyond main", "polygon": ring}]), Frame(), roads, []))
    assert ("oak", "left") in got and ("ash", "left") in got  # as without it
    assert ("lane", "left") in got  # by the area alone
    assert got["far", "left"] == 75  # only the half that is not tagged as having none
    got = laid(walkways.build(site(tmp_path, ways, [{"name": "ash", "sidewalks": False, "polygon": [[10, 190], [140, 190], [140, 210], [10, 210]]}]), Frame(), ROADS, []))
    assert ("ash", "left") not in got and ("oak", "left") in got


def test_nobody_walks_between_the_halves_of_a_divided_street(tmp_path):
    roads = [road("up", [(0, 0), (0, 300)], oneway="yes"), road("down", [(-14, 300), (-14, 0)], oneway="yes"), road("side", [(0, 0), (100, 0)])]
    got = laid(walkways.build(site(tmp_path, [(((0, 0), (100, 0)), {"sidewalk": "both"})]), Frame(), roads, []))
    assert ("up", "right") in got and ("up", "left") not in got


def test_a_street_in_a_town_has_one_where_no_neighbour_answers(tmp_path):
    rows = [{"ring": [[x, y], [x + 10, y], [x + 10, y + 20], [x, y + 20]]} for x in range(0, 150, 10) for y in (110, 70)]
    got = laid(walkways.build(site(tmp_path), Frame(), ROADS, [], rows))
    assert got["oak", "left"] == got["oak", "right"] == 150
    assert not any(k[0] in ("far", "collector") for k in got)
    got = laid(walkways.build(site(tmp_path, [(((0, 200), (150, 200)), {"sidewalk": "no"})]), Frame(), ROADS, [], rows))
    assert not got  # the neighbour's word goes before it


def test_silent_walks_gives_a_built_up_street_one_whatever_its_neighbours_say(tmp_path, monkeypatch):
    monkeypatch.delenv("PIEDMONT_SITES", raising=False)
    here = tmp_path / "sites" / "made-up"
    here.mkdir(parents=True)
    # oak has a row of houses on both sides, ash is tagged as having no sidewalk, and nobody has mapped the rest
    rows = [{"ring": [[x, y], [x + 10, y], [x + 10, y + 20], [x, y + 20]]} for x in range(0, 150, 10) for y in (110, 70)]
    ways = [(((0, 200), (150, 200)), {"sidewalk": "no"})]

    def got(where=None, **k):
        for p in (tmp_path / "sites.json", here / "site.json"):
            p.unlink(missing_ok=True)
        if where:
            where.write_text(json.dumps([{"slug": "another", "silent_walks": 0}, {"slug": "made-up", **k}] if where.name == "sites.json" else k))
        R = walkways.build(site(here, ways), Frame(), ROADS, [], rows)
        return laid(R), R["counts"]["silent_km"]

    off = got()
    assert off == ({}, 0)
    # not set, no share, or more than there is of roofs: as without it
    for v in (None, True, "0.15", -1, 2, 1):
        assert got(here / "site.json", silent_walks=v) == off, v
    for where in (tmp_path / "sites.json", here / "site.json"):
        walks, km = got(where, silent_walks=0.15)
        assert walks["oak", "left"] == walks["oak", "right"] == 150 and km > 0.2
        assert not any(k[0] in ("ash", "far", "collector") for k in walks)
    # and with 0 every street has one, but that which is tagged as having none
    walks, _ = got(here / "site.json", silent_walks=0)
    assert {k[0] for k in walks} == {"elm", "oak", "main", "far", "collector"}


def test_a_house_here_and_there_is_no_town(tmp_path):
    rows = [{"ring": [[x, 115], [x + 10, 115], [x + 10, 125], [x, 125]]} for x in range(0, 150, 40)]
    assert not laid(walkways.build(site(tmp_path), Frame(), ROADS, [], rows))
