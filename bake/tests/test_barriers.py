"""export._barriers: the kinds of barrier a map takes from the source, with their names and heights."""
from __future__ import annotations

import json

from piedmont_bake import export
from piedmont_bake.geo import Frame

FRAME = Frame.at(-76.683, 39.004)


def test_a_jersey_barrier_is_not_a_wall(tmp_path):
    line = {"type": "LineString", "coordinates": [[-76.683, 39.004], [-76.682, 39.004]]}
    said = [{"barrier": "jersey_barrier"}, {"barrier": "jersey_barrier", "height": "1.1 m", "material": "concrete"}, {"barrier": "cable_barrier"}, {"barrier": "wall"}, {"barrier": "rope"}]
    (tmp_path / "osm.geojson").write_text(json.dumps({"features": [{"properties": p, "geometry": line} for p in said]}))
    x, y = FRAME.origin
    got = export._barriers(tmp_path, FRAME, x, y, (x - 500, y - 500, x + 500, y + 500))
    assert [(b["kind"], b["height_m"], b["material"]) for b in got] == [("jersey_barrier", 0.81, None), ("jersey_barrier", 1.1, "concrete"), ("cable_barrier", 0.75, None), ("wall", 1.8, None)]
