"""rebake.py: a map goes live only when nothing is lost and its levels are no worse; the live one is not touched before."""
from __future__ import annotations

import json

import pytest

from piedmont_bake import compare, heights, levels, openings, powerdoc, rebake, swap, travel

NONE = {k: 0 for k in levels.KINDS}


@pytest.fixture
def site(tmp_path, monkeypatch):
    d = tmp_path / "m"
    (d / "web").mkdir(parents=True)
    (d / "web" / "manifest.json").write_text('"old"')
    said = {"found": [], "live": NONE, "staged": NONE}
    monkeypatch.setattr(powerdoc, "again", lambda web, write=True: (0, 0))
    monkeypatch.setattr(compare, "compare", lambda a, b: said["found"])
    monkeypatch.setattr(travel, "audit", lambda s, web: {"roads": 1, "unknown_m": 0, "wrong": said.get("travel", [])})
    q = {"m": 0, "seen_m": 0, "moved_m": 0, "off": None, "off_before": None, "worse": 0}
    monkeypatch.setattr(heights, "audit", lambda s, web, old=None: {"measured": True, "kinds": {k: q for k in heights.KINDS}, "worse": said.get("heights", []), "slight": [], "neither": [], "unseen": [], "sunk": [], "sunk_before": 0, "better": 0})
    monkeypatch.setattr(openings, "audit", lambda s, web: {"junctions": 1, "lanes": 2, "decks": 0, "shut": said.get("openings", []), "drives": []})
    monkeypatch.setattr(levels, "audit", lambda s, out, web: {"roads": 1, "km": 1, "crossings": 1, "counts": said["live" if web.name == "web" else "staged"]})
    return d, said


def make(d, into):
    into.mkdir()
    (into / "manifest.json").write_text('"new"')


def put(name, live, staged):
    swap.swap_dir(live, staged)
    return True


def now(d, of="web"):
    return json.loads((d / of / "manifest.json").read_text())


def test_it_is_staged_and_the_live_map_stays(site):
    d, _ = site
    assert rebake.run([d], make, None) == []
    assert (now(d), now(d, "web.staging")) == ("old", "new")


def test_what_passes_goes_live_and_the_one_before_is_kept(site):
    d, _ = site
    assert rebake.run([d], make, put) == []
    assert (now(d), now(d, "web.staging")) == ("new", "old")


@pytest.mark.parametrize("what", ["lost", "levels", "travel", "heights", "openings"])
def test_what_is_worse_is_held_back_unless_told(site, what):
    d, said = site
    if what == "lost":
        said["found"] = [{"how": "LOST", "what": "water.areas", "was": 3, "now": 0, "of": ["p1"]}]
    elif what == "travel":
        said["travel"] = [{"id": "r1", "name": "Oak Lane", "what": "two-way, called one-way", "m": 900}]
    elif what == "openings":
        said["openings"] = [{"id": "r1", "name": "Oak Lane", "at": [0, 0], "by": "parapet", "of": "r2", "node": 1}]
    elif what == "heights":
        said["heights"] = [{"id": "r1", "name": None, "highway": "motorway_link", "kind": "deck", "m": 168, "at": [0, 0], "old": 51.2, "new": 42.4, "lidar": 51.2, "earth": 31.6}] * 6
    else:
        said["staged"] = {**NONE, "clearance": 2}
    assert rebake.run([d], make, put) == ["m"]
    assert now(d) == "old"
    assert rebake.run([d], make, put, anyway=True, check=True) == []
    assert now(d) == "new"


def test_a_few_less_and_a_count_nobody_made_before_do_not_hold_it(site):
    d, said = site
    said["found"] = [{"how": "fewer", "what": "buildings", "was": 900, "now": 899, "of": ["b"]}]
    said["live"], said["staged"] = {**NONE, "buried": None}, {**NONE, "buried": 4, "grade": 9}
    assert rebake.run([d], make, put) == []


def test_one_that_fails_does_not_stop_the_next(site, tmp_path):
    d, _ = site
    bad = tmp_path / "bad"
    bad.mkdir()

    def some(s, into):
        if s is bad:
            raise RuntimeError("no source")
        make(s, into)

    assert rebake.run([bad, d], some, put) == ["bad"]
    assert now(d) == "new"
