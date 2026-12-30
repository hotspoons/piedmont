//! Rock that stands out of the ground on steep slopes, and where OpenStreetMap marks some (docs/dev/regions.md). How steep it is the
//! ground says that is drawn (`Slopes`), and the steep places that the bake lists (bake/piedmont_bake/rock.py: open ones and road cuts,
//! none in the woods); from how steep on that is rock, and how many stones it has, the region says. What people heaped up or walled can
//! be as steep as a cliff, so there is none on that (`Plan::made`), however steep it is.
use crate::{plan::{from_ring, within, Plan}, regions::{Regions, Slope}, site::Tile};
use serde_json::Value;
use std::collections::HashMap;

type P = [f64; 2];
/// m between two places where a stone may lie, and how many of them have one
const STEP: f64 = 1.3;
const SHARE: f64 = 0.4;
/// stones on one outcrop at most, nearly: a large one has them farther apart
const MOST: f64 = 500.0;
/// m past any pavement, and from a house
const CLEAR: f64 = 2.0;

/// `ring`: metres east and south; `slope`: degrees, not a number where nobody measured it; `marked`: OpenStreetMap says it is rock, and then it is, whatever its slope.
/// `many`: how many stones it has against the usual, and `tint`: their colour, as light: both after `settle`
#[derive(Clone, Debug)]
pub struct Outcrop { pub ring: Vec<P>, pub lo: P, pub hi: P, pub slope: f64, pub rock: Option<String>, pub marked: bool, pub many: f64, pub tint: [f64; 3] }
/// one of them: `size` in metres, `own`: a number from 0 to 1 that is its own
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stone { pub at: P, pub size: f64, pub own: f64, pub tint: [f64; 3] }

/// a stable 0 to 1 out of a place of the grid
fn own(i: i64, k: i64, n: u32) -> f64 {
    let mut h = (i as u32).wrapping_mul(73_856_093) ^ (k as u32).wrapping_mul(19_349_663) ^ n.wrapping_mul(83_492_791);
    h = (h ^ (h >> 13)).wrapping_mul(0x5bd1_e995);
    h = (h ^ (h >> 15)).wrapping_mul(0x27d4_eb2d);
    f64::from(h ^ (h >> 14)) / 4_294_967_296.0
}
impl Outcrop {
    /// one of `rock.polygons` in a map
    pub fn read(v: &Value) -> Option<Outcrop> {
        let ring: Vec<P> = v["ring"].as_array()?.iter().filter_map(|p| Some([p[0].as_f64()?, -p[1].as_f64()?])).collect();
        if ring.len() < 3 { return None }
        let edge = |f: fn(f64, f64) -> f64, o: f64| [0, 1].map(|k| ring.iter().map(|p| p[k]).fold(o, f));
        let (lo, hi) = (edge(f64::min, f64::INFINITY), edge(f64::max, f64::NEG_INFINITY));
        Some(Outcrop { lo, hi, ring, slope: v["slope_deg"].as_f64().unwrap_or(f64::NAN), rock: v["rock_type"].as_str().map(String::from), marked: v["marked"] == true, many: 0.0, tint: [0.1; 3] })
    }
    /// Asks the region what this is there.
    pub fn settle(&mut self, r: &Regions) {
        let s = r.slope(self.rock.as_deref(), [(self.lo[0] + self.hi[0]) / 2.0, -(self.lo[1] + self.hi[1]) / 2.0]);
        self.many = if self.marked { s.many.max(1.0) } else if self.slope > s.from { s.many } else { 0.0 };
        self.tint = s.tint;
    }
    /// The stones of it, the same ones every time.
    pub fn stones(&self, plan: &Plan) -> Vec<Stone> {
        if self.many <= 0.0 { return vec![] }
        let cell = |v: f64| (v / STEP).floor() as i64;
        let (a, b) = (self.lo.map(cell), self.hi.map(cell));
        let share = SHARE * self.many * (MOST / (((b[0] - a[0] + 1) * (b[1] - a[1] + 1)) as f64 * SHARE)).min(1.0);
        let mut out = vec![];
        for i in a[0]..=b[0] { for k in a[1]..=b[1] {
            if own(i, k, 0) >= share { continue }
            let at @ [x, z] = [(i as f64 + own(i, k, 1)) * STEP, (k as f64 + own(i, k, 2)) * STEP];
            if !within(&self.ring, x, z) || plan.edge_in(x, z, CLEAR).is_some_and(|d| d < CLEAR) || plan.inside(x, z, CLEAR) || !self.marked && plan.made(x, z) { continue }
            // many small ones and few that are big, and none as large as what it lies on
            let c = own(i, k, 3);
            let size = (0.35 + 1.5 * c * c * c).min(0.3 + 0.35 * (self.hi[0] - self.lo[0]).min(self.hi[1] - self.lo[1]));
            out.push(Stone { at, size, own: own(i, k, 4), tint: self.tint.map(|v| v * (0.75 + 0.5 * own(i, k, 5))) });
        } }
        out
    }
    /// is it, or some of it, between two corners?
    pub fn near(&self, lo: P, hi: P) -> bool { (0..2).all(|i| self.lo[i] <= hi[i] && self.hi[i] >= lo[i]) }
    /// m from its edge
    pub fn off(&self, x: f64, z: f64) -> f64 { if within(&self.ring, x, z) { 0.0 } else { from_ring(&self.ring, x, z) } }
}

/// stones to a square metre where rock comes through
const THICK: f64 = 0.2;
/// on one tile at most
const MANY: usize = 1800;
/// m: how high a slope is at least, over the four posts round a place; the bank of a brook is steep too
const HIGH: f32 = 4.0;
/// m: squares that have one answer of the region
const ASK: f64 = 250.0;
/// m from the edge of what was surveyed
const EDGE: f64 = 40.0;
/// How far rock comes through at a place, 0 to 1: in some stretches of a slope, and not in others.
fn through(x: f64, z: f64) -> f64 {
    let at = |step: f64, n: u32| {
        let (u, v) = (x / step, z / step);
        let (i, k) = (u.floor() as i64, v.floor() as i64);
        let ease = |t: f64| t * t * (3.0 - 2.0 * t);
        let (a, b) = (ease(u - u.floor()), ease(v - v.floor()));
        (own(i, k, n) * (1.0 - a) + own(i + 1, k, n) * a) * (1.0 - b) + (own(i, k + 1, n) * (1.0 - a) + own(i + 1, k + 1, n) * a) * b
    };
    let v = ((at(22.0, 11) * 0.6 + at(8.0, 12) * 0.4 - 0.36) / 0.26).clamp(0.0, 1.0);
    v * v * (3.0 - 2.0 * v)
}
/// The stones on the slopes of one tile's own ground, row after row of its posts, so that whoever makes them can rest in between.
pub struct Slopes<'a> { t: &'a Tile, plan: &'a Plan, r: &'a Regions, /** the upward part of a normal under which it is worth asking */ up: f32, /** m2 to a post */ each: f64, told: HashMap<(i32, i32), Slope>, out: Vec<(f64, Stone)> }
impl<'a> Slopes<'a> {
    /// none: nothing here is rock, however steep
    pub fn of(t: &'a Tile, plan: &'a Plan, r: &'a Regions) -> Option<Slopes<'a>> {
        let from = r.steepest()?;
        let (o, a, b) = (t.spot(0.0, 0.0), t.spot(1.0, 0.0), t.spot(0.0, 1.0));
        let all = ((a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])).abs();
        Some(Slopes { t, plan, r, up: from.to_radians().cos() as f32, each: all / ((t.mesh.cols - 1) * (t.mesh.rows - 1)) as f64, told: HashMap::new(), out: vec![] })
    }
    pub fn rows(&self) -> std::ops::Range<usize> { 2..self.t.mesh.rows.saturating_sub(2) }
    pub fn row(&mut self, k: usize) {
        let (m, cols) = (&self.t.mesh, self.t.mesh.cols);
        for i in 2..cols.saturating_sub(2) {
            let n = k * cols + i;
            let up = m.norm[n * 3 + 1];
            if up >= self.up { continue }
            let [px, pz] = [m.pos[n * 3], m.pos[n * 3 + 2]].map(f64::from);
            // (its number goes by where it is, so that it is the same one every time)
            let (a, b) = ((px * 8.0).round() as i64, (pz * 8.0).round() as i64);
            let c = own(a, b, 6);
            if c >= THICK * self.each * through(px, pz) * 10.0 { continue }
            let cell = [px, pz].map(|v| (v / ASK).floor());
            let r = self.r;
            let s = *self.told.entry((cell[0] as i32, cell[1] as i32)).or_insert_with(|| r.slope(None, [(cell[0] + 0.5) * ASK, -(cell[1] + 0.5) * ASK]));
            if f64::from(up).acos().to_degrees() <= s.from || c >= THICK * self.each * through(px, pz) * s.many || !r.surveyed([px, -pz], EDGE) { continue }
            let (lo, hi) = (-2i64..=2).flat_map(|v| (-2i64..=2).map(move |u| (u, v))).map(|(u, v)| m.pos[((k as i64 + v) as usize * cols + (i as i64 + u) as usize) * 3 + 1]).fold((f32::MAX, f32::MIN), |(l, h), y| (l.min(y), h.max(y)));
            if hi - lo < HIGH || self.plan.made(px, pz) { continue }
            let far = self.each.sqrt();
            let at = [px + (own(a, b, 1) - 0.5) * far, pz + (own(a, b, 2) - 0.5) * far];
            let big = own(a, b, 3);
            self.out.push((own(a, b, 7), Stone { at, size: 0.5 + 2.3 * big * big * big, own: own(a, b, 4), tint: s.tint.map(|v| v * (0.75 + 0.5 * own(a, b, 5))) }));
        }
    }
    pub fn done(mut self) -> Vec<Stone> {
        self.out.sort_by(|a, b| a.0.total_cmp(&b.0));
        self.out.truncate(MANY);
        self.out.into_iter().map(|s| s.1).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{bridge::Bridges, part::Part, plan::Road, regions::By};
    use serde_json::json;
    use std::sync::Arc;

    /// a square of 60 m round a place, as the bake writes it
    fn square(x: f64, y: f64, more: Value) -> Value {
        let mut v = json!({ "ring": [[x - 30.0, y - 30.0], [x + 30.0, y - 30.0], [x + 30.0, y + 30.0], [x - 30.0, y + 30.0]] });
        for (k, o) in more.as_object().unwrap() { v[k] = o.clone() }
        v
    }
    fn map(m: Value, more: &[(By, Value)]) -> Plan {
        let mut p = Part::of(&m, &Bridges::read(None, &m));
        p.settle(&Regions::of([-77.6, 39.0], [0.0; 4], &Value::Null, more));
        Plan::of(vec![Arc::new(p)])
    }
    fn count(p: &Plan) -> Vec<usize> { p.outcrops.iter().map(|o| o.stones(p).len()).collect() }

    #[test]
    fn rock_stands_only_where_it_is_steep_or_marked() {
        let one = |v: Value, more: &[(By, Value)]| count(&map(json!({ "rock": { "polygons": [square(0.0, 0.0, v)] } }), more))[0];
        assert!(one(json!({ "slope_deg": 46.0, "rock_type": "schist" }), &[]) > 100);
        for flat in [json!({ "slope_deg": 45.0, "rock_type": "schist" }), json!({ "slope_deg": 31.0, "rock_type": "schist" }), json!({ "rock_type": "schist" }), json!({ "slope_deg": "steep", "rock_type": "schist" })] { assert_eq!(one(flat.clone(), &[]), 0, "{flat}") }
        // a steep bank of sand is earth
        assert_eq!(one(json!({ "slope_deg": 60.0, "rock_type": "sand" }), &[]), 0);
        // what OpenStreetMap marks stays, flat or of sand
        for v in [json!({ "marked": true }), json!({ "marked": true, "slope_deg": 3.0, "rock_type": "sand" })] { assert!(one(v, &[]) > 100) }
        // a game may have it otherwise
        let game = [(By::Game, json!({ "id": "piedmont", "slope": { "from": 25.0, "many": 0.5 } }))];
        let few = one(json!({ "slope_deg": 31.0, "rock_type": "schist" }), &game);
        assert!(few > 30 && few < one(json!({ "slope_deg": 46.0, "rock_type": "schist" }), &[]));
    }
    #[test]
    fn an_interchange_has_none_however_steep_its_fills_are() {
        // a motorway to the east, a ramp up from it that goes over a road, and a small road far off to the west; steep hard rock all over
        let polygons: Vec<Value> = (-6..=6).flat_map(|i| (-3..=3).map(move |k| square(f64::from(i) * 60.0, f64::from(k) * 60.0, json!({ "slope_deg": 60.0, "rock_type": "granite" })))).collect();
        let line = |a: [f64; 2], b: [f64; 2]| (0..=40).map(|i| { let t = f64::from(i) / 40.0; [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 5.0] }).collect::<Vec<_>>();
        let roads = json!([
            { "id": "m", "highway": "motorway", "lanes": 3, "oneway": true, "coords": line([250.0, -250.0], [250.0, 250.0]) },
            { "id": "r", "highway": "motorway_link", "lanes": 1, "oneway": true, "coords": line([240.0, -200.0], [40.0, 200.0]), "elev_s": [[180.0, 260.0]] },
            { "id": "s", "highway": "residential", "lanes": 2, "coords": line([-250.0, -250.0], [-250.0, 250.0]) },
        ]);
        let all = |marked: bool| {
            let mut polygons = polygons.clone();
            if marked { for p in &mut polygons { p["marked"] = true.into() } }
            let p = map(json!({ "branches": roads, "rock": { "polygons": polygons } }), &[]);
            assert!(!p.decks.all.is_empty() && p.roads.iter().filter(|r| r.ramp()).count() == 1);
            let s: Vec<Stone> = p.outcrops.iter().flat_map(|o| o.stones(&p)).collect();
            s
        };
        // (measured here on the lines themselves, all of the ramp and its bridge too, and not by the function that is tested)
        let off = |s: &Stone, a: [f64; 2], b: [f64; 2]| line(a, b).windows(2).map(|w| from_ring(&[[w[0][0], -w[0][1]], [w[1][0], -w[1][1]]], s.at[0], s.at[1])).fold(f64::MAX, f64::min);
        let plain = all(false);
        assert!(plain.len() > 1000, "{}", plain.len());
        for s in &plain {
            assert!(off(s, [240.0, -200.0], [40.0, 200.0]) > 59.0, "beside a ramp: {s:?}");
            assert!(off(s, [250.0, -250.0], [250.0, 250.0]) > 25.0, "beside a motorway: {s:?}");
            assert!(off(s, [-250.0, -250.0], [-250.0, 250.0]) > 3.66 + 15.0, "beside a street: {s:?}");
        }
        // a street's own bank is shorter, and what is marked stays at the ramp too, but on no pavement
        assert!(plain.iter().any(|s| off(s, [-250.0, -250.0], [-250.0, 250.0]) < 25.0));
        let marked = all(true);
        assert!(marked.iter().any(|s| off(s, [240.0, -200.0], [40.0, 200.0]) < 30.0) && marked.iter().all(|s| off(s, [250.0, -250.0], [250.0, 250.0]) > 6.0));
    }
    /// A hillside that goes up to the east from 20 m west of the middle, so many degrees steep and so many metres high.
    fn hill(deg: f64, high: f64) -> Tile {
        use piedmont_core::{geo::{tile_bounds, Anchor, TileFrame}, terrain::Raster};
        const N: usize = 121;
        let (z, key) = (16, (37_610, 46_970));
        let [w, s, e, n] = tile_bounds(z, key.0, key.1);
        let anchor = Anchor::new((w + e) / 2.0, (s + n) / 2.0, 0.0);
        let wide = 2.0 * anchor.to_local(e, (s + n) / 2.0, 0.0)[0];
        let data = (0..N * N).map(|i| ((((i % N) as f64 + 0.5) / N as f64 - 0.5) * wide + 20.0).max(0.0).mul_add(deg.to_radians().tan(), 0.0).min(high) as f32).collect();
        crate::files::Work::new(None, move |_| async move { Tile::of(key, Raster { w: N, h: N, data }, &TileFrame { bounds: [w, s, e, n], anchor }, None, None, true).await }).make(Ok(vec![])).finish()
    }
    fn lies(t: &Tile, p: &Plan, place: [f64; 2], bbox: [f64; 4], more: &[(By, Value)]) -> Vec<Stone> {
        let r = Regions::of(place, bbox, &Value::Null, more);
        let Some(mut s) = Slopes::of(t, p, &r) else { return vec![] };
        for k in s.rows() { s.row(k) }
        s.done()
    }
    /// far into the piedmont, and far into the coastal plain
    const HARD: [f64; 2] = [-77.6, 39.0];
    const SOFT: [f64; 2] = [-76.4, 38.9];
    const ALL: [f64; 4] = [-1000.0, -1000.0, 1000.0, 1000.0];
    #[test]
    fn the_ground_itself_is_rock_where_it_is_steep_and_high_and_hard() {
        let none = Plan::default();
        let (steep, less) = (hill(55.0, 30.0), hill(43.0, 30.0));
        let s = lies(&steep, &none, HARD, ALL, &[]);
        assert!(s.len() > 200, "{}", s.len());
        // on the slope, and not at its foot or on top of it
        assert!(s.iter().all(|s| s.at[0] > -23.0 && s.at[0] < -20.0 + 30.0 / 55f64.to_radians().tan() + 3.0));
        assert_eq!(s, lies(&steep, &none, HARD, ALL, &[]));
        assert_eq!(lies(&less, &none, HARD, ALL, &[]).len(), 0, "43 degrees");
        assert_eq!(lies(&hill(55.0, 2.5), &none, HARD, ALL, &[]).len(), 0, "the bank of a brook");
        assert_eq!(lies(&steep, &none, SOFT, ALL, &[]).len(), 0, "sand");
        assert_eq!(lies(&steep, &none, HARD, [30.0, -1000.0, 1000.0, 1000.0], &[]).len(), 0, "past what was surveyed");
        // a game may have it otherwise
        assert!(lies(&less, &none, HARD, ALL, &[(By::Game, json!({ "id": "piedmont", "slope": { "from": 40.0 } }))]).len() > 200);
        assert_eq!(lies(&steep, &none, HARD, ALL, &[(By::Game, json!({ "id": "piedmont", "slope": { "many": 0.0 } }))]).len(), 0);
    }
    #[test]
    fn a_slope_that_somebody_made_has_none() {
        let t = hill(55.0, 30.0);
        let ring = |x: f64, y: f64, w: f64, d: f64| json!([[x - w / 2.0, y - d / 2.0], [x + w / 2.0, y - d / 2.0], [x + w / 2.0, y + d / 2.0], [x - w / 2.0, y + d / 2.0]]);
        let of = |m: Value| lies(&t, &Plan::read(&m), HARD, ALL, &[]);
        let wild = of(json!({})).len();
        // each at the foot of its northern half; a stone in the southern one is as it was
        for (what, m, off) in [
            ("a car park", json!({ "parking": [{ "kind": "surface", "surface": "asphalt", "ring": ring(-40.0, 70.0, 40.0, 140.0) }] }), 5.0),
            ("a street", json!({ "branches": [{ "id": "a", "highway": "residential", "lanes": 2, "coords": [[-26.0, 0.0], [-26.0, 200.0]] }] }), -11.1),
            ("a railway", json!({ "rail": [{ "kind": "rail", "coords": [[-24.0, 0.0], [-24.0, 200.0]] }] }), -11.0),
            ("a house", json!({ "buildings": [{ "ring": ring(-32.0, 70.0, 20.0, 140.0), "area_m2": 2800, "height_m": 9 }] }), -2.1),
            ("a quarry", json!({ "landuse": [{ "class": "quarry", "ring": ring(0.0, 70.0, 100.0, 140.0) }] }), 50.0),
        ] {
            let s = of(m);
            assert!(s.len() < wild && s.len() * 3 > wild, "{what}: {} of {wild}", s.len());
            assert!(s.iter().all(|s| s.at[1] > -2.0 || s.at[0] > off - 1.5), "{what}: {:?}", s.iter().find(|s| s.at[1] <= -2.0 && s.at[0] <= off - 1.5));
        }
    }
    #[test]
    fn a_ramp_is_told_from_a_road() {
        let of = |h: &str, l: f64| crate::plan::road(&json!({ "highway": h, "length_m": l }), vec![[0.0; 2], [100.0, 0.0]]);
        for l in [50.0, 5000.0, 400_000.0, 9e6] {
            for h in ["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "service"] { assert!(!of(h, l).ramp(), "{h} {l}") }
            for h in ["motorway_link", "trunk_link", "primary_link", "secondary_link"] { assert!(of(h, l).ramp(), "{h} {l}") }
        }
        assert!(of("motorway", 9e6).large() && of("trunk", 50.0).large() && !of("primary", 9e6).large() && !Road::default().ramp());
    }
    /// The largest map there is: hundreds of steep places, some of them right beside ramps.
    #[test]
    #[ignore = "reads a baked map: PIEDMONT_SITES, a folder with dc-beltway"]
    fn on_a_real_map_no_rock_is_at_an_interchange() {
        let web = std::path::PathBuf::from(std::env::var("PIEDMONT_SITES").unwrap_or("/workspace/piedmont/data/sites".into())).join("dc-beltway/web");
        let read = |f: std::path::PathBuf| -> Value { serde_json::from_slice(&std::fs::read(&f).unwrap_or_else(|e| panic!("{}: {e}", f.display()))).unwrap() };
        let m = read(web.join("manifest.json"));
        let a = &m["frame"]["anchor"];
        let of = |more: &[(By, Value)]| Regions::of([a["lon"].as_f64().unwrap(), a["lat"].as_f64().unwrap()], std::array::from_fn(|i| m["bbox"][i].as_f64().unwrap_or(0.0)), &m["geology"]["units"], more);
        let up = Bridges::read(std::fs::read_to_string(web.join("bridges.json")).ok().as_deref(), &m);
        let files: Vec<Value> = std::fs::read_dir(web.join(m["vt"]["dir"].as_str().unwrap())).unwrap().map(|f| f.unwrap().path()).filter(|f| f.extension().is_some_and(|e| e == "json")).map(read).collect();
        // every ramp as it is written
        let mut ramps: Vec<Vec<P>> = files.iter().flat_map(|f| f["branches"].as_array().into_iter().flatten()).filter(|b| b["highway"].as_str().is_some_and(|h| h == "motorway_link" || h == "trunk_link")).map(|b| b["coords"].as_array().unwrap().iter().map(|p| [p[0].as_f64().unwrap(), -p[1].as_f64().unwrap()]).collect()).collect();
        ramps.retain(|r| r.len() > 1);
        // (as it is, and as if all of it were hard rock, so that there is something to keep away)
        let hard = [(By::Game, json!({ "id": "coastal-plain", "slope": { "many": 1.0 } }))];
        let run = |r: &Regions| {
            let (mut stones, mut stood, mut nearest) = (0, 0, f64::MAX);
            for f in files.iter().filter(|f| f["rock"]["polygons"].as_array().is_some_and(|p| !p.is_empty())) {
                let mut p = Part::of(f, &up);
                p.settle(r);
                let plan = Plan::of(vec![Arc::new(p)]);
                for o in &plan.outcrops {
                    let s = o.stones(&plan);
                    assert!(s.is_empty() || o.slope > 45.0, "{o:?}");
                    stood += usize::from(!s.is_empty());
                    stones += s.len();
                    for q in &s { for w in ramps.iter().flat_map(|r| r.windows(2)) { if (0..2).all(|i| w[0][i].min(w[1][i]) < q.at[i] + 90.0 && w[0][i].max(w[1][i]) > q.at[i] - 90.0) { nearest = nearest.min(from_ring(w, q.at[0], q.at[1])) } } }
                }
            }
            (stones, stood, nearest)
        };
        let (own, all) = (run(&of(&[])), run(&of(&hard)));
        println!("{} ramps. As it is: {} stones on {} outcrops, the nearest {:.0?} m from a ramp. As if all were hard: {} on {}, {:.0} m", ramps.len(), own.0, own.1, (own.2 < 1e9).then_some(own.2), all.0, all.1, all.2);
        assert!(ramps.len() > 500 && all.0 > 200 && all.1 > own.1);
        // (a file knows the ramps of its own square and those that go into it)
        assert!(own.2 > 60.0 && all.2 > 60.0);
    }
}
