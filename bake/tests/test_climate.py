import json

from piedmont_bake import climate as cl


def answer(**over):
    by = {"T2M": 10.0, "T2M_RANGE": 9.0, "T2MDEW": 4.0, "SLP": 101.7, "WS10M": 4.0, "WD10M": 280.0, "PRECTOTCORR": 3.0, "CLOUD_AMT": 58.0, **over}
    return {"properties": {"parameter": {k: {m: v for m in (*cl.MONTHS, "ANN")} for k, v in by.items()}}}


def test_the_year_is_in_the_games_units():
    d = cl.year(answer())
    assert d["hi"][6] == 14.5 and d["lo"][6] == 5.5 and d["p"][0] == 1017 and d["cloud"][0] == 0.58
    assert all(len(d[k]) == 12 for k in cl.SANE)


def test_a_gap_is_no_climate():
    assert cl.year(answer(PRECTOTCORR=-999.0)) is None and cl.year(answer(T2M_RANGE=-999.0)) is None


def test_a_place_is_asked_about_once_and_only_roughly(tmp_path, monkeypatch):
    web = tmp_path / "web"
    web.mkdir()
    (web / "manifest.json").write_text(json.dumps({"frame": {"anchor": {"lat": 39.004, "lon": -76.683}}}))
    asked = []
    monkeypatch.setattr(cl, "ask", lambda *a: asked.append(a) or cl.year(answer()))
    assert cl.bake(web, tmp_path) and cl.bake(web, tmp_path) and asked == [(39.0, -76.7)]
    assert json.loads((web / "climate.json").read_text())["rain"][0] == 3


def test_no_answer_writes_nothing(tmp_path, monkeypatch):
    (tmp_path / "manifest.json").write_text(json.dumps({"frame": {"anchor": {"lat": 1, "lon": 2}}}))
    monkeypatch.setattr(cl, "ask", lambda *a: None)
    assert not cl.bake(tmp_path, tmp_path) and not (tmp_path / "climate.json").exists()
