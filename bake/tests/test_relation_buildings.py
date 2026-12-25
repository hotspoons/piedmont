"""osm.relation_buildings: a building with a courtyard is a relation, and used to be missing altogether."""
import unittest

from piedmont_bake.osm import relation_buildings


def way(ref, role, pts):
    return {"type": "way", "ref": ref, "role": role, "geometry": [{"lon": x, "lat": y} for x, y in pts]}


class RelationBuildings(unittest.TestCase):
    def test_outline_in_pieces_round_a_courtyard(self):
        el = {"type": "relation", "id": 7, "tags": {"type": "multipolygon", "building": "government", "name": "IRS"}, "members": [
            way(1, "outer", [(0, 0), (10, 0), (10, 10)]),
            way(2, "outer", [(10, 10), (0, 10), (0, 0)]),
            way(3, "inner", [(3, 3), (7, 3), (7, 7), (3, 7), (3, 3)]),
        ]}
        feats, outlines = relation_buildings([el])
        self.assertEqual(outlines, {1, 2})
        self.assertEqual(len(feats), 1)
        self.assertEqual(feats[0]["properties"]["name"], "IRS")
        self.assertEqual(len(feats[0]["geometry"]["coordinates"]), 2)

    def test_two_outlines_are_two_footprints(self):
        el = {"type": "relation", "id": 8, "tags": {"type": "multipolygon", "building": "yes"}, "members": [
            way(1, "outer", [(0, 0), (1, 0), (1, 1), (0, 1), (0, 0)]),
            way(2, "outer", [(5, 0), (6, 0), (6, 1), (5, 1), (5, 0)]),
        ]}
        feats, _ = relation_buildings([el])
        self.assertEqual(sorted(f["id"] for f in feats), ["relation/8", "relation/8#1"])

    def test_an_open_outline_or_another_kind_of_relation_is_nothing(self):
        open_ring = {"type": "relation", "id": 9, "tags": {"type": "multipolygon", "building": "yes"}, "members": [way(1, "outer", [(0, 0), (1, 0), (1, 1)])]}
        site = {"type": "relation", "id": 10, "tags": {"type": "site", "building": "yes"}, "members": [way(1, "outer", [(0, 0), (1, 0), (1, 1), (0, 0)])]}
        self.assertEqual(relation_buildings([open_ring, site])[0], [])


if __name__ == "__main__":
    unittest.main()
