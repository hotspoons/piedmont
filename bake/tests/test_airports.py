import json

from piedmont_bake import airports as ap

A = {"id": "1", "ident": "KAAA", "icao_code": "KAAA", "type": "large_airport", "name": "A Field", "latitude_deg": "39.17", "longitude_deg": "-76.67", "elevation_ft": "146", "iso_country": "US", "scheduled_service": "yes"}
R = {"airport_ref": "1", "length_ft": "10503", "width_ft": "150", "closed": "0", "le_ident": "10", "le_latitude_deg": "39.17470169", "le_longitude_deg": "-76.68959808", "le_elevation_ft": "141", "le_displaced_threshold_ft": "550",
     "he_ident": "28", "he_latitude_deg": "39.17259979", "he_longitude_deg": "-76.65270233", "he_elevation_ft": "", "he_displaced_threshold_ft": ""}


def test_a_runway_in_metres_with_the_fields_height_where_its_own_is_missing():
    w = ap.runway(R, 44.5)
    assert w["length"] == 3201 and w["a"][2:] == [43.0, 168] and w["b"][2:] == [44.5, 0]


def test_closed_unplaced_and_misplaced_runways_are_left_out():
    assert ap.runway({**R, "closed": "1"}, 0) is None and ap.runway({**R, "he_latitude_deg": ""}, 0) is None and ap.runway({**R, "he_latitude_deg": "39.4"}, 0) is None


def test_far_fields_only_when_big_and_none_without_a_runway():
    small = {**A, "id": "2", "ident": "S1", "icao_code": "", "type": "small_airport", "name": "Tipton Army Airfield", "scheduled_service": "no"}
    rows = [{**R, "airport_ref": "2"}, R]
    assert [a["id"] for a in ap.around(39.0, -76.7, [A, small], rows)["airports"]] == ["KAAA", "S1"]
    assert ap.around(39.0, -76.7, [small], rows)["airports"][0]["military"]
    assert [a["id"] for a in ap.around(38.0, -76.7, [A, small], rows)["airports"]] == ["KAAA"]
    assert ap.around(39.0, -76.7, [A], [])["airports"] == [] and ap.around(20.0, -76.7, [A], rows)["airports"] == []


def test_the_tables_are_fetched_once(tmp_path, monkeypatch):
    (tmp_path / "manifest.json").write_text(json.dumps({"frame": {"anchor": {"lat": 39.0, "lon": -76.7}}}))
    asked = []

    class Got:
        ok, status_code = True, 200

        def __init__(self, rows):
            self.text = ",".join(f'"{k}"' for k in rows) + "\n" + ",".join(f'"{v}"' for v in rows.values()) + "\n"
            self.content = self.text.encode()

    monkeypatch.setattr(ap.net, "ask", lambda _s, _m, url, **_k: asked.append(url) or Got(A if "airports.csv" in url else {"id": "9", **R}))
    assert ap.bake(tmp_path, tmp_path) and ap.bake(tmp_path, tmp_path) and len(asked) == 2
    assert json.loads((tmp_path / "airports.json").read_text())["airports"][0]["runways"][0]["name"] == ["10", "28"]
