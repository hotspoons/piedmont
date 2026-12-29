import json

import numpy as np

from piedmont_bake import nightsky as ns

XML = """<ColorMapEntry rgb="0,0,160" transparent="true" value="[-999.9,-999.9]" nodata="true"/>
<ColorMapEntry rgb="7,7,7" transparent="false" value="[0,0.1)"/>
<ColorMapEntry rgb="200,200,200" transparent="false" value="[10,12)"/>
<ColorMapEntry rgb="255,255,255" transparent="false" value="[38.2,999999.0)"/>"""


def test_the_last_colour_is_a_bright_city_and_not_a_sun():
    keys, val = ns.colour_table(XML)
    assert len(keys) == 3 and sorted(val.tolist()) == [0.05, 11.0, ns.TOP]


def test_no_lamps_no_glow_and_a_near_city_counts_for_more():
    dark = np.full((300, 300), 0.3)
    assert ns.glow(dark) == 0.0
    near, far = dark.copy(), dark.copy()
    near[148:152, 160:164] = 40.0
    far[148:152, 270:274] = 40.0
    assert ns.glow(near) > 5 * ns.glow(far) > 0


def test_a_place_is_asked_about_once(tmp_path, monkeypatch):
    web = tmp_path / "web"
    web.mkdir()
    (web / "manifest.json").write_text(json.dumps({"frame": {"anchor": {"lat": 39.004, "lon": -76.683}}}))
    asked = []
    monkeypatch.setattr(ns, "ask", lambda *a: asked.append(a) or {"v": 1, "alr": 6.8, "aod": [0.1] * 12, "year": 2025})
    assert ns.bake(web, tmp_path) and ns.bake(web, tmp_path) and len(asked) == 1
    assert json.loads((web / "nightsky.json").read_text())["alr"] == 6.8


def test_no_answer_writes_nothing(tmp_path, monkeypatch):
    (tmp_path / "manifest.json").write_text(json.dumps({"frame": {"anchor": {"lat": 1, "lon": 2}}}))
    monkeypatch.setattr(ns, "ask", lambda *a: None)
    assert not ns.bake(tmp_path, tmp_path) and not (tmp_path / "nightsky.json").exists()
