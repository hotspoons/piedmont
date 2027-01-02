"""places.py: a state's boundary is many ways, and a town takes the smallest state that holds it."""
from piedmont_bake import places


def test_ways_of_a_boundary_join_into_one_ring():
    ways = [[(0.0, 0.0), (1.0, 0.0)], [(1.0, 0.0), (1.0, 1.0)], [(0.0, 1.0), (1.0, 1.0)], [(0.0, 0.0), (0.0, 1.0)]]
    rings = places._stitch(ways)
    assert len(rings) == 1
    assert places._inside(0.5, 0.5, rings[0])
    assert not places._inside(1.5, 0.5, rings[0])


def test_a_town_takes_the_smallest_state_round_it():
    dc = [[(-77.12, 38.79), (-76.91, 38.79), (-76.91, 39.00), (-77.12, 39.00)]]
    md = [[(-79.5, 37.9), (-75.0, 37.9), (-75.0, 39.7), (-79.5, 39.7)]]
    assert places._state_of(-77.03, 38.90, [("MD", md), ("DC", dc)]) == "DC"
    assert places._state_of(-77.20, 38.88, [("MD", md), ("DC", dc)]) == "MD"
    assert places._abbr("Virginia") == "VA"
    assert places._abbr("DC") == "DC"
