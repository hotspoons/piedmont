"""water.py: which sort of wetland an area is, as OSM says it."""
from piedmont_bake.water import name_wetlands


def test_a_marsh_is_told_from_a_swamp_and_the_rest_is_left_alone():
    say = lambda i, **k: {"properties": {"osm_id": i, "natural": "wetland", **k}}  # noqa: E731
    water = {"areas": [{"id": "water-5", "kind": "wetland"}, {"id": "water-6#2", "kind": "wetland"}, {"id": "water-7", "kind": "wetland"}, {"id": "water-5", "kind": "pond"}]}
    assert name_wetlands(water, [say(5, wetland="marsh"), say(6, wetland="swamp"), say(7)]) == 2
    assert [a.get("wetland") for a in water["areas"]] == ["marsh", "swamp", None, None]
