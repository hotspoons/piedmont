"""One walk round a traffic circle, broken where the streets come in (walkways.circle_walks)."""
import math

from shapely.geometry import LineString, Point, Polygon

from piedmont_bake import walkways

RING = [(20 * math.cos(a), 20 * math.sin(a)) for a in [i * math.pi / 24 for i in range(49)]]


def road(i, line, oneway="no", **k):
    return {"id": i, "line": line, "highway": "residential", "oneway": oneway, "tags": {}, **k}


ROADS = [
    road("ring", RING, "yes", circle=True),
    road("west", [(-200, 0), (-50, 0)]),
    road("in", [(-50, 0), (-19.3, -5.2)], "yes"),
    road("out", [(-19.3, 5.2), (-50, 0)], "yes"),
    road("north", [(0, 20), (0, 200)]),
]


def test_the_walk_goes_round_the_outside_once():
    skip, arcs = walkways.circle_walks(ROADS)
    assert skip == {"ring", "in", "out"}
    assert len(arcs) == 2  # two streets, two stretches between them
    island = Polygon(RING).buffer(-1)
    ring = LineString(RING)
    for _, p in arcs:
        assert not p.intersects(island)
        assert p.distance(ring) > walkways.LANE_W / 2 + walkways.VERGE_M
        for r in ROADS[1:]:
            assert p.distance(LineString(r["line"])) > walkways.LANE_W / 2


def test_it_meets_the_streets_own_walks():
    _, arcs = walkways.circle_walks(ROADS)
    ends = [Point(p.coords[k]) for _, p in arcs for k in (0, -1)]
    off = walkways.LANE_W + walkways.VERGE_M + walkways.WALK_W / 2
    for q in (Point(-50, off), Point(-50, -off)):
        assert min(e.distance(q) for e in ends) < 1.5


def test_no_circle_no_change():
    assert walkways.circle_walks(ROADS[1:]) == (set(), [])
