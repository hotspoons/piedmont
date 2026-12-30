//! A small made-up world in the middle of an ocean: four tiles that meet in one corner, where two blocks of the index meet
//! as well. A road goes through all of it, another meets it, a pond and a house lie across an edge. It is what is in
//! `example`, for the engine and the bake to be tested against, and the smallest thing that has every rule in it.
use crate::{block::Block, land::{Land, Part, Point, Role, Thing, BUILDING, JUNCTION, POND, ROAD}, parent, ground::Edge, root::Root, table::pack, File, Id, Tile, GROUND, INDEX, LAND, SIDE};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

/// the tile whose north-west corner is where all four meet; everything here is counted in steps from there
pub const MID: Id = (14, 12800, 4651);
/// dots to a side of its ground
const DOTS: usize = 32;
/// metres to a step, east and south
const STEP: [f64; 2] = [0.000_905_4, 0.001_163_4];
type Place = [i64; 2];
/// a piece of a line: its tile, its points, and how far along it begins and ends, m
type Cut = ((i64, i64), Vec<Place>, [f64; 2]);

/// cm: the ground, a slope with a hollow in it
pub fn height(p: Place) -> i32 {
    let [x, y] = p.map(|c| c as f64 / f64::from(SIDE));
    let pond = ((x - 0.4).powi(2) + y.powi(2)).sqrt();
    (3000.0 + 800.0 * x - 500.0 * y - (0.25 - pond).max(0.0) * 1200.0).round() as i32
}
fn cm(v: f64) -> f64 { (v * 100.0).round() / 100.0 }
fn long(a: Place, b: Place) -> f64 { ((b[0] - a[0]) as f64 * STEP[0]).hypot((b[1] - a[1]) as f64 * STEP[1]) }
fn tile_of(p: Place) -> (i64, i64) { (p[0].div_euclid(i64::from(SIDE)), p[1].div_euclid(i64::from(SIDE))) }
fn point(t: (i64, i64), p: Place, h: i32, cut: bool) -> Point { Point { u: (p[0] - t.0 * i64::from(SIDE)) as i32, v: (p[1] - t.1 * i64::from(SIDE)) as i32, h, cut } }

/// A line cut at the tiles' edges: each piece with its tile, its points, and how far along it begins and ends. Where it
/// crosses an edge both pieces have the same point, exactly on it.
pub fn cut_line(l: &[Place]) -> Vec<Cut> {
    let side = i64::from(SIDE);
    let mut out: Vec<Cut> = vec![];
    let mut gone = 0.0;
    for w in l.windows(2) {
        let (a, b) = (w[0], w[1]);
        let mut ps = vec![(0.0, a), (1.0, b)];
        for i in 0..2 {
            let (lo, hi) = (a[i].min(b[i]), a[i].max(b[i]));
            for k in lo.div_euclid(side) + 1..=(hi - 1).div_euclid(side) {
                let t = (k * side - a[i]) as f64 / (b[i] - a[i]) as f64;
                let mut p = [0; 2];
                p[i] = k * side;
                p[1 - i] = a[1 - i] + ((b[1 - i] - a[1 - i]) as f64 * t).round() as i64;
                ps.push((t, p));
            }
        }
        ps.sort_by(|a, b| a.0.total_cmp(&b.0));
        ps.dedup_by(|a, b| a.1 == b.1);
        for q in ps.windows(2) {
            let (p, r) = (q[0].1, q[1].1);
            // (its middle says whose it is; along an edge it is the one to the east or south)
            let t = tile_of([(p[0] + r[0]).div_euclid(2), (p[1] + r[1]).div_euclid(2)]);
            let end = gone + long(p, r);
            match out.last_mut() { Some(o) if o.0 == t => { o.1.push(r); o.2[1] = end } _ => out.push((t, vec![p, r], [gone, end])) }
            gone = end;
        }
    }
    out
}
/// What of a ring lies in a tile. The sides that the cut made are marked.
pub fn cut_ring(ring: &[Place], t: (i64, i64)) -> Vec<(Place, bool)> {
    let side = i64::from(SIDE);
    let edges = [(0, t.0 * side, 1), (0, (t.0 + 1) * side, -1), (1, t.1 * side, 1), (1, (t.1 + 1) * side, -1)];
    let mut r = ring.to_vec();
    for (i, at, way) in edges {
        let mut out: Vec<Place> = vec![];
        for (k, b) in r.iter().enumerate() {
            let a = r[(k + r.len() - 1) % r.len()];
            let has = |p: Place| (p[i] - at) * way >= 0;
            if has(a) != has(*b) { let f = (at - a[i]) as f64 / (b[i] - a[i]) as f64; let mut p = [at; 2]; p[1 - i] = a[1 - i] + ((b[1 - i] - a[1 - i]) as f64 * f).round() as i64; out.push(p) }
            if has(*b) { out.push(*b) }
        }
        out.dedup();
        if out.len() > 1 && out.first() == out.last() { out.pop(); }
        r = out;
    }
    if r.len() < 3 { return vec![] }
    (0..r.len()).map(|k| { let (a, b) = (r[k], r[(k + 1) % r.len()]); (a, edges.iter().any(|(i, at, _)| a[*i] == *at && b[*i] == *at)) }).collect()
}

fn png(w: usize, dots: impl Fn(usize, usize) -> [u8; 3]) -> Vec<u8> {
    use std::io::Write;
    let mut raw = vec![];
    for r in 0..w { raw.push(0); for c in 0..w { raw.extend(dots(c, r)) } }
    let mut z = flate2::write::ZlibEncoder::new(vec![], flate2::Compression::best());
    z.write_all(&raw).expect("memory takes it");
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let size = (w as u32).to_be_bytes();
    for (name, body) in [(b"IHDR", [&size[..], &size, &[8, 2, 0, 0, 0]].concat()), (b"IDAT", z.finish().expect("memory takes it")), (b"IEND", vec![])] {
        let mut crc = flate2::Crc::new();
        crc.update(name);
        crc.update(&body);
        out.extend((body.len() as u32).to_be_bytes());
        out.extend(name);
        out.extend(body);
        out.extend(crc.sum().to_be_bytes());
    }
    out
}
/// The ground of a tile, and its lowest height in cm. What the survey gives is a height for the middle of each dot. The
/// outermost dots stand on the edge and are as high as the middle between the dots on either side of it.
fn ground(t: (i64, i64)) -> (Vec<u8>, i32) {
    let n = DOTS as i64;
    let dot = |c: i64, r: i64| { let at = |o: i64, i: i64| o * i64::from(SIDE) + (2 * i + 1) * i64::from(SIDE) / (2 * n); i64::from(height([at(t.0, c), at(t.1, r)])) };
    // which dots of the survey one of the picture is made of; -1 and n: the second row beyond the edge
    let of = |i: i64| match i { -1 => vec![-2], 0 => vec![-1, 0], i if i == n - 1 => vec![n - 1, n], i if i == n => vec![n + 1], i => vec![i] };
    let mm = |c: i64, r: i64| { let (cs, rs) = (of(c), of(r)); let sum: i64 = cs.iter().flat_map(|c| rs.iter().map(|r| dot(*c, *r))).sum(); (sum * 10).div_euclid((cs.len() * rs.len()) as i64) as i32 };
    let cm = |c: usize, r: usize| (mm(c as i64, r as i64) + 5).div_euclid(10);
    let low = (0..DOTS * DOTS).map(|i| cm(i % DOTS, i / DOTS)).min().expect("it has some");
    let dem = png(DOTS, |c, r| { let v = (cm(c, r) - low) as u16; [(v >> 8) as u8, v as u8, 0] });
    let (row, col) = (|r: i64| (0..n).map(|c| mm(c, r)).collect::<Vec<_>>(), |c: i64| (0..n).map(|r| mm(c, r)).collect::<Vec<_>>());
    let edge = Edge { on: [row(0), row(n - 1), col(0), col(n - 1)], past: [row(-1), row(n), col(-1), col(n)] }.write();
    let head = json!({ "rev": 1, "files": { "dem.png": [0, dem.len()], "edge.bin": [dem.len(), edge.len()] } }).to_string();
    ([&(head.len() as u32).to_le_bytes()[..], head.as_bytes(), &dem, &edge].concat(), low)
}
fn object(v: Value) -> Map<String, Value> { match v { Value::Object(o) => o, _ => Map::new() } }

/// Every file of it, by its name. `world.json` is the last, as it is when a world is published.
pub fn world() -> Result<Vec<(String, Vec<u8>)>, String> {
    let k = |x: f64| (x * f64::from(SIDE)) as i64;
    let mut lands: BTreeMap<(i64, i64), Land> = (-1..1).flat_map(|x| (-1..1).map(move |y| (x, y))).map(|t| (t, Land::new((MID.0, (i64::from(MID.1) + t.0) as u32, (i64::from(MID.2) + t.1) as u32)))).collect();
    for l in lands.values_mut() { l.about = object(json!({ "sources": { "osm": "made up", "survey": "made up" } })) }
    // Long Road from the west edge to the east one, through the south-west, the north-west and the north-east tile; Short Road meets it at node 3
    let meet = [k(0.5), k(-0.45)];
    let long_road = [vec![[k(-1.0), k(0.2)], [k(-0.3), k(-0.1)], [k(0.1), k(-0.4)], meet], vec![meet, [k(0.8), k(-0.5)], [k(1.0), k(-0.5)]]];
    let short_road = vec![meet, [k(0.55), k(-0.8)], [k(0.5), k(-1.0)]];
    let len = |l: &[Place]| l.windows(2).map(|w| long(w[0], w[1])).sum::<f64>();
    let first = len(&long_road[0]);
    let roads = [("r101/1/3", "Long Road", "secondary", &long_road[0], 0.0, first + len(&long_road[1])), ("r101/3/4", "Long Road", "secondary", &long_road[1], first, first + len(&long_road[1])), ("r102/3/5", "Short Road", "residential", &short_road, 0.0, len(&short_road))];
    for (id, name, highway, line, from, way) in roads {
        let end = from + len(line);
        for (t, ps, s) in cut_line(line) {
            let s = s.map(|s| cm(from + s));
            // (node 3 is the only junction: it lies at the end of the first stretch and at the beginning of the others)
            let next = if id == "r101/1/3" { json!([null, cm(end - s[1])]) } else { json!([cm(s[0] - from), null]) };
            let joints = if id == "r101/1/3" { (s[1] == cm(end)).then_some(s[1]) } else { (s[0] == cm(from)).then_some(s[0]) }.map(|s| json!({ "node": 3, "s": s, "with": roads.iter().map(|r| r.0).filter(|r| *r != id).collect::<Vec<_>>() }));
            let facts = json!({ "name": name, "highway": highway, "lanes": 2, "oneway": "no", "s": s, "of": [cm(from), cm(end)], "way_m": cm(way), "next_m": next, "kerb": false, "elev_s": [], "under_s": [], "joints": joints.into_iter().collect::<Vec<_>>(), "ends": [] });
            let points = ps.iter().map(|p| point(t, *p, height(*p), false)).collect();
            let l = lands.get_mut(&t).ok_or("a road leaves the world")?;
            l.things.push(Thing { kind: ROAD, builds: true, id: id.into(), facts: object(facts), parts: vec![Part { role: Role::Line, points }] })
        }
    }
    let t = tile_of(meet);
    let places = [meet, [k(0.49), k(-0.4488)], [k(0.51), k(-0.4517)], [k(0.5015), k(-0.46)]];
    let approach = |road: &str, s: f64, sgn: i32, at: usize, stop: bool, bearing: i32| json!({ "road": road, "s": cm(s), "sgn": sgn, "lanes": 1, "width_m": 3.6, "bearing": bearing, "through": !stop, "superior": !stop, "stop": stop, "at": at });
    let facts = json!({ "nodes": [3], "control": "stop", "superior": "r101/1/3", "circle": false, "phases": [], "cycle_s": 0, "blades": [{ "text": "Long Rd", "full": "Long Road", "yaw": 8 }, { "text": "Short Rd", "full": "Short Road", "yaw": 83 }], "approaches": [approach("r101/1/3", first, 1, 1, false, 82), approach("r101/3/4", first, -1, 2, false, 259), approach("r102/3/5", 0.0, -1, 3, true, 187)], "corners": [] });
    lands.get_mut(&t).ok_or("the junction is outside")?.things.push(Thing { kind: JUNCTION, builds: true, id: "x3".into(), facts: object(facts), parts: vec![Part { role: Role::Places, points: places.iter().map(|p| point(t, *p, height(*p), false)).collect() }] });
    // The pond is cut: each tile has its part. The house is not: both have all of it, and the one where its middle is builds it.
    let pond = [[k(0.25), k(-0.1)], [k(0.5), k(-0.12)], [k(0.6), k(0.05)], [k(0.4), k(0.13)], [k(0.22), k(0.06)]];
    let level = pond.iter().map(|p| height(*p)).min().expect("it has a shore");
    let area = |r: &[Place]| cm((0..r.len()).map(|i| { let (a, b) = (r[i], r[(i + 1) % r.len()]); (a[0] * b[1] - b[0] * a[1]) as f64 }).sum::<f64>().abs() / 2.0 * STEP[0] * STEP[1]);
    let house = [[k(-0.01), k(0.5)], [k(0.006), k(0.5)], [k(0.006), k(0.508)], [k(-0.01), k(0.508)]];
    let mid = tile_of([(house[0][0] + house[2][0]).div_euclid(2), (house[0][1] + house[2][1]).div_euclid(2)]);
    for (t, l) in &mut lands {
        let r = cut_ring(&pond, *t);
        if !r.is_empty() {
            let of = tile_of([(k(0.22) + k(0.6)) / 2, (k(-0.12) + k(0.13)) / 2]);
            l.things.push(Thing { kind: POND, builds: *t == of, id: "s201".into(), facts: object(json!({ "kind": "pond", "name": "Made Pond", "area_m2": area(&pond), "level": f64::from(level) / 100.0 })), parts: vec![Part { role: Role::Ring, points: r.iter().map(|(p, cut)| point(*t, *p, level, *cut)).collect() }] })
        }
        if house.iter().any(|p| tile_of(*p) == *t) {
            let facts = json!({ "tags": { "building": "house" }, "area_m2": area(&house), "height_m": 6.4, "height_src": "default", "roof": "pitched" });
            l.things.push(Thing { kind: BUILDING, builds: *t == mid, id: "b301".into(), facts: object(facts), parts: vec![Part { role: Role::Ring, points: house.iter().map(|p| point(*t, *p, height(*p), false)).collect() }] })
        }
    }

    let mut out: Vec<(String, Vec<u8>)> = vec![];
    let put = |out: &mut Vec<(String, Vec<u8>)>, kind: u8, bytes: Vec<u8>| { let f = File::of(kind, &bytes); out.push((f.path().expect("a known kind"), bytes)); f };
    let mut leaves: BTreeMap<Id, Block> = BTreeMap::new();
    for (t, l) in &mut lands {
        let (g, low) = ground(*t);
        let raw = l.write()?;
        // (one of them is packed, so that a reader meets both)
        let files = vec![put(&mut out, GROUND, g), put(&mut out, LAND, if *t == (0, -1) { pack(&raw) } else { raw })];
        let of = (9, l.of.1 >> 5, l.of.2 >> 5);
        let b = leaves.entry(of).or_insert_with(|| Block::new(of));
        b.tiles.insert(l.of, Tile { low: low * 10, step: 10_000, files, ..Tile::default() });
        signposts(&mut b.tiles, l.of, 9);
    }
    let of = (4, MID.1 >> 10, MID.2 >> 10);
    let mut over = Block::new(of);
    for (id, b) in &leaves { over.tiles.insert(*id, Tile { files: vec![put(&mut out, INDEX, b.write()?)], ..Tile::default() }); signposts(&mut over.tiles, *id, 4) }
    let mut top = BTreeMap::from([(of, Tile { files: vec![put(&mut out, INDEX, over.write()?)], ..Tile::default() })]);
    signposts(&mut top, of, -1);
    let start = crate::lonlat(MID, (k(-0.3)) as i32, k(-0.1) as i32);
    let more = json!({ "heights": "none", "made": "2027-01-01T00:00:00Z", "road_lift_mm": 100, "starts": [{ "name": "Long Road", "lon": (start[0] * 1e6).round() / 1e6, "lat": (start[1] * 1e6).round() / 1e6, "yaw": 40 }], "layers": [], "credits": [{ "of": "all", "line": "Made up", "licence": "Apache-2.0", "href": "" }] });
    out.push(("world.json".into(), Root::write(&top, object(more))?));
    Ok(out)
}
/// the tiles over one, down from level `above`, without ground
fn signposts(tiles: &mut BTreeMap<Id, Tile>, id: Id, above: i32) { let mut at = parent(id); while let Some(p) = at.filter(|p| p.0 as i32 > above) { tiles.entry(p).or_default(); at = parent(p) } }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lines_and_rings_meet_at_an_edge() {
        let side = i64::from(SIDE);
        let v = cut_line(&[[-side / 2, 10], [side / 2, 30]]);
        assert_eq!((v.len(), v[0].1[1], v[1].1[0], v[0].0, v[1].0), (2, [0, 20], [0, 20], (-1, 0), (0, 0)));
        assert_eq!(v[0].2[1], v[1].2[0]);
        // through a corner, and along an edge
        assert_eq!(cut_line(&[[-9, -9], [9, 9]]).iter().map(|p| p.0).collect::<Vec<_>>(), [(-1, -1), (0, 0)]);
        assert_eq!(cut_line(&[[0, 5], [0, 9]])[0].0, (0, 0));
        assert_eq!(cut_line(&[[-5, 5], [0, 5], [9, 5]]).len(), 2);
        let r = [[-10, 10], [10, 10], [10, 30], [-10, 30]];
        assert_eq!(cut_ring(&r, (0, 0)), [([0, 10], false), ([10, 10], false), ([10, 30], false), ([0, 30], true)]);
        assert!(cut_ring(&r, (3, 0)).is_empty());
    }
}
