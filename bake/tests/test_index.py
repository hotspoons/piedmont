"""sites/index.json carries the written name of a map, and none where there is none."""
import json

from piedmont_bake import export


def _site(sites, slug, own=None):
    web = sites / slug / "web"
    web.mkdir(parents=True)
    (web / "manifest.json").write_text(json.dumps({"slug": slug, "ident": None, "spine": {"length_m": 1.0}, "structures": [], "geology": {"named_formations": []}, "layers": {}, "photos": []}))
    if own is not None:
        (sites / slug / "site.json").write_text(json.dumps(own))


def _names(sites):
    return {e["slug"]: e.get("name") for e in json.loads(export.write_index(sites).read_text())["sites"]}


def test_name_from_the_list_and_from_the_map(tmp_path):
    sites = tmp_path / "sites"
    _site(sites, "a-md", {"slug": "a-md"})
    _site(sites, "b-md", {"slug": "b-md", "name": "B, its own"})
    _site(sites, "c-md")
    (tmp_path / "sites.json").write_text(json.dumps([{"slug": "a-md", "name": "A and more"}, {"slug": "b-md", "name": "B"}, {"slug": "c-md"}, {"slug": "gone", "name": "Not baked"}]))
    assert _names(sites) == {"a-md": "A and more", "b-md": "B, its own", "c-md": None}
    assert "name" not in json.loads((sites / "index.json").read_text())["sites"][2]


def test_no_list_is_no_name(tmp_path):
    _site(tmp_path / "sites", "a-md")
    assert _names(tmp_path / "sites") == {"a-md": None}
