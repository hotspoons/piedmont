"""A cell tower is not a tree: masts.py's rules, pure."""
import numpy as np

from piedmont_bake import masts


def wood(h=22.0, n=200, seed=1):
    """A stand of crowns about `h` tall, 9 m across, with gaps."""
    rng = np.random.default_rng(seed)
    c = np.zeros((n, n), np.float32)
    yy, xx = np.mgrid[0:n, 0:n]
    for _ in range(500):
        x, y, top = rng.uniform(0, n), rng.uniform(0, n), h * rng.uniform(0.75, 1.0)
        d = np.hypot(xx - x, yy - y)
        c = np.maximum(c, np.where(d < 5, top - 0.12 * d * d, 0))
    return c.astype(np.float32)


def test_a_lattice_mast_in_a_wood_is_cut_to_the_wood():
    c = wood()
    c[97:104, 97:104] = np.linspace(20, 76, 49).reshape(7, 7)
    out, cut = masts.despike(c)
    assert out[90:112, 90:112].max() < 26
    assert cut.sum() < 120
    same = ~cut
    assert np.array_equal(out[same], c[same])


def test_a_mast_in_a_field_leaves_nothing_behind():
    c = np.zeros((160, 160), np.float32)
    c[78:83, 78:83] = 60
    out, _ = masts.despike(c)
    assert out.max() == 0


def test_tall_woods_and_a_big_tree_alone_are_trees():
    tall = wood(46.0)
    assert not masts.despike(tall)[1].any()
    yy, xx = np.mgrid[0:160, 0:160]
    d = np.hypot(xx - 80, yy - 80)
    alone = np.where(d < 9, 41 - 0.2 * d * d, 0).astype(np.float32)
    assert not masts.despike(alone)[1].any()
    # one the survey saw through in places, thinly
    rng = np.random.default_rng(3)
    ragged = np.where(rng.random(alone.shape) < 0.35, alone * 0.2, alone).astype(np.float32)
    assert not masts.despike(ragged)[1].any()
    # and nothing under the height a tree can always have is even looked at
    pole = np.zeros((60, 60), np.float32)
    pole[30, 30] = 30
    assert not masts.despike(pole)[1].any()


def test_a_mapped_thing_clears_its_own_ground_and_no_more():
    c = np.full((100, 100), 20, np.float32)
    masts.clear(c, 1000.0, 2100.0, 1.0, [(1050.0, 2050.0, "mast"), (5000.0, 5000.0, "mast"), (1000.0, 2100.0, "pylon")])
    assert c[50, 50] == 0 and c[50, 57] == 0 and c[50, 61] == 20
    assert c[0, 0] == 0
    assert (c == 0).sum() < 330


def test_what_counts_as_a_mast():
    assert masts.is_mast({"man_made": "mast", "tower:type": "communication", "tower:construction": "lattice"})
    assert masts.is_mast({"man_made": "tower", "tower:construction": "monopole"})
    assert masts.is_mast({"man_made": "tower", "communication:mobile_phone": "yes"})
    assert not masts.is_mast({"man_made": "water_tower"})
    assert not masts.is_mast({"man_made": "tower", "tower:type": "observation"})
    assert not masts.is_mast({"man_made": "mast", "tower:type": "lighting"})
    assert not masts.is_mast({"man_made": "tower", "tower:type": "communication", "building": "yes"})


def test_its_height_is_the_maps_then_the_lidars_then_a_typical_one():
    assert masts.height_of(151.8, 80.0, 30.0, True) == (151.8, "tag")
    assert masts.height_of(None, 76.0, 22.0, True) == (76.0, "lidar")
    assert masts.height_of(None, 25.0, 24.0, True) == (masts.PHONE_M, "typical")
    assert masts.height_of(None, None, 0.0, False) == (24.0, "typical")
    # surveyed, and nothing is there
    assert masts.height_of(None, 1.0, 0.0, True) is None


def test_the_cleaned_canopy_is_made_once_and_by_two_at_once(tmp_path):
    import json
    from concurrent.futures import ProcessPoolExecutor

    import rasterio
    from rasterio.transform import from_origin

    from piedmont_bake import masts

    (tmp_path / "lidar").mkdir()
    (tmp_path / "site.json").write_text(json.dumps({"slug": "t"}))
    c = np.zeros((256, 256), np.float32)
    c[100:103, 100:103] = 70.0
    with rasterio.open(tmp_path / "lidar" / "chm.tif", "w", driver="GTiff", dtype="float32", count=1, width=256, height=256, crs="EPSG:32618",
                       transform=from_origin(350000, 4316000, 1, 1)) as f:
        f.write(c, 1)
    with ProcessPoolExecutor(4) as ex:
        outs = list(ex.map(masts.trees, [tmp_path] * 4))
    assert len(set(outs)) == 1
    with rasterio.open(outs[0]) as f:
        assert f.read(1).max() < 36
    was = outs[0].stat().st_mtime_ns
    assert masts.trees(tmp_path).stat().st_mtime_ns == was
    assert [p.name for p in (tmp_path / "lidar").glob("trees*")] == ["trees.tif"]


def test_no_trees_on_a_bridge(tmp_path):
    """A deck the survey did not label is 27 m of "canopy" along the middle of the river."""
    import json

    import rasterio
    from rasterio.transform import from_origin

    from piedmont_bake import masts
    from piedmont_bake.geo import Frame

    epsg, x0, y1 = 32618, 350000.0, 4316000.0
    frame = Frame(epsg, (x0, y1))
    line = [list(frame.to_wgs(x0 + x, y1 - 128.0)) for x in (0.0, 256.0)]
    (tmp_path / "lidar").mkdir()
    (tmp_path / "site.json").write_text(json.dumps({"slug": "t", "frame": {"epsg": epsg, "origin": [x0, y1]}}))
    (tmp_path / "osm.geojson").write_text(json.dumps({"features": [{"properties": {"highway": "motorway", "lanes": "3", "bridge": "yes"}, "geometry": {"type": "LineString", "coordinates": line}}]}))
    c = np.zeros((256, 256), np.float32)
    c[118:138] = 27.0  # the deck
    c[:80] = 20.0  # a wood on the bank
    with rasterio.open(tmp_path / "lidar" / "chm.tif", "w", driver="GTiff", dtype="float32", count=1, width=256, height=256, crs=f"EPSG:{epsg}",
                       transform=from_origin(x0, y1, 1, 1)) as f:
        f.write(c, 1)
    with rasterio.open(masts.trees(tmp_path)) as f:
        z = f.read(1)
    assert z[118:138, 2:-2].max() == 0
    assert z[:78].min() > 19
