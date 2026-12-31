//! How well a place is kept (`world/upkeep.ts`): 0 is spotless, 0.44 an ordinary quiet street, 1 is let go. It comes from what the map says
//! of the land, from the road beside it and how busy that is, and from whose lot it is, which is mostly a number out of a hat: so one yard is
//! neat and the next is not. The shaders have it as `kept`, and `amount` of shaders/stuff.wgsl makes dirt, wear and weeds of it.
//! `x` is metres east, `z` metres south.
use crate::drives::Town;
use piedmont_engine::{files::{breath, looked}, plan::{area, Building, Plan}, site::Tile};
use std::collections::HashMap;

/// how much goes by on a road, by its class (`Road::rank`)
const BUSY: [f64; 10] = [1.0, 0.9, 0.75, 0.5, 0.28, 0.16, 0.05, 0.0, 0.14, 0.1];
/// m: how far from its walls a lot goes at most, and how wide the squares are that lots are found by
const REACH: f64 = 24.0;
const CELL: f64 = 32.0;

fn h32(a: i32, b: i32) -> f64 {
    let h = a.wrapping_mul(374_761_393) ^ b.wrapping_mul(668_265_263);
    let h = (h ^ (h as u32 >> 13) as i32).wrapping_mul(1_274_126_177);
    f64::from((h ^ (h as u32 >> 16) as i32) as u32) / 4_294_967_296.0
}
/// smooth, 0 to 1, over so many metres
fn slow(x: f64, z: f64, m: f64) -> f64 {
    let (u, v) = (x / m, z / m);
    let (i, j) = (u.floor(), v.floor());
    let ease = |t: f64| t * t * (3.0 - 2.0 * t);
    let (a, b, i, j) = (ease(u - i), ease(v - j), i as i32, j as i32);
    (h32(i, j) * (1.0 - a) + h32(i + 1, j) * a) * (1.0 - b) + (h32(i, j + 1) * (1.0 - a) + h32(i + 1, j + 1) * a) * b
}
/// what the land and the road make of a spot, before whose lot it is; `road`: the nearest one's rank, and metres to its edge
fn place(care: f64, road: Option<[f64; 2]>) -> f64 {
    // (a rank is its class less a little for its length, and half a class more on a slip road)
    let busy = road.map_or(0.0, |[rank, d]| BUSY[((rank - 0.05).round().max(0.0) as usize).min(9)] * (-d.max(0.0) / 38.0).exp());
    (0.44 + care + 0.3 * busy).clamp(0.0, 1.0)
}
/// how a building's own lot differs from what is round it, -0.5 to 0.5
fn lot(b: &Building) -> f64 {
    let n = b.ring.len() as f64;
    let mid = b.ring.iter().fold([0.0, 0.0], |a, p| [a[0] + p[0], a[1] - p[1]]).map(|v| (v / n + 0.5).floor() as i32);
    let (kind, size) = (b.tag("building"), area(&b.ring).abs());
    let mut v = (h32(mid[0], mid[1]) - 0.5) * 0.86;
    let year = [b.tag("start_date"), b.tag("building:start_date")].into_iter().find(|s| !s.is_empty()).and_then(year);
    if let Some(y) = year.filter(|y| *y > 1600.0) { v += ((1985.0 - y) / 400.0).clamp(-0.12, 0.14) }
    if ["industrial", "warehouse", "shed", "barn", "garage", "garages", "service", "farm_auxiliary", "hangar"].contains(&kind) { v += 0.12 }
    if ["church", "school", "civic", "government", "public", "hospital", "university", "hotel"].contains(&kind) || b.tag("amenity") == "place_of_worship" { v -= 0.12 }
    if ["house", "detached", "", "yes"].contains(&kind) { v += if size > 260.0 { -0.06 } else if size < 90.0 { 0.07 } else { 0.0 } }
    v.clamp(-0.5, 0.5)
}
/// the first four digits that follow one another
fn year(s: &str) -> Option<f64> { s.as_bytes().windows(4).find(|w| w.iter().all(u8::is_ascii_digit)).map(|w| w.iter().fold(0.0, |a, c| a * 10.0 + f64::from(c - b'0'))) }

/// the box round a building, and how its lot is kept
struct Lot { lo: [f64; 2], hi: [f64; 2], v: f64 }
/// whose lot a spot is on
#[derive(Default)]
pub struct Kept { lots: Vec<Lot>, at: HashMap<(i32, i32), Vec<u32>> }
impl Kept {
    pub fn new(plan: &Plan) -> Self {
        let mut k = Kept::default();
        let cell = |v: f64| (v / CELL).floor() as i32;
        for b in plan.buildings.iter().filter(|b| b.ring.len() > 2) {
            let of = |f: fn(f64, f64) -> f64| [0, 1].map(|i| b.ring.iter().map(|p| p[i]).reduce(f).unwrap_or(0.0));
            let l = Lot { lo: of(f64::min), hi: of(f64::max), v: lot(b) };
            for i in cell(l.lo[0] - REACH)..=cell(l.hi[0] + REACH) { for j in cell(l.lo[1] - REACH)..=cell(l.hi[1] + REACH) { k.at.entry((i, j)).or_default().push(k.lots.len() as u32) } }
            k.lots.push(l);
        }
        k
    }
    /// the lot's own share: the nearest building's, nothing where there is none
    fn lot(&self, x: f64, z: f64) -> f64 {
        let Some(at) = self.at.get(&((x / CELL).floor() as i32, (z / CELL).floor() as i32)) else { return 0.0 };
        let (mut best, mut v) = (REACH * REACH, 0.0);
        looked(at.len());
        for l in at.iter().map(|i| &self.lots[*i as usize]) {
            let d: f64 = [x, z].iter().zip(l.lo.iter().zip(&l.hi)).map(|(p, (lo, hi))| (lo - p).max(p - hi).max(0.0).powi(2)).sum();
            if d < best { (best, v) = (d, l.v) }
        }
        // it peters out at the end of its reach, and is sharp where it meets the neighbour's
        v * ((REACH - best.sqrt()) / 7.0).min(1.0)
    }
    /// `base`: of a place, by `base`
    fn sum(&self, x: f64, z: f64, base: f64) -> f64 { (base + self.lot(x, z) + (slow(x, z, 90.0) - 0.5) * 0.26 + (slow(x + 500.0, z, 23.0) - 0.5) * 0.12).clamp(0.0, 1.0) }
    /// how well one place is kept
    pub fn at(&self, plan: &Plan, x: f64, z: f64) -> f64 { self.sum(x, z, base(plan, x, z)) }
}
/// what is asked of the land and the roads at a place, which takes long: `Field` asks it once in a while
fn base(plan: &Plan, x: f64, z: f64) -> f64 { place(plan.care(x, z), plan.roads.line(x, z, 128.0).map(|h| [plan.roads[h.who].rank, h.d])) }

/// The same for many places near one another. What the land and the roads say is asked every 32 m, at the same places whoever asks, so two tiles agree where they meet.
pub struct Field<'a> { plan: &'a Plan, kept: &'a Kept, base: HashMap<(i32, i32), f64> }
impl<'a> Field<'a> {
    pub fn new(plan: &'a Plan, kept: &'a Kept) -> Self { Field { plan, kept, base: HashMap::new() } }
    pub fn at(&mut self, x: f64, z: f64) -> f64 {
        let (u, v) = (x / CELL, z / CELL);
        let (i, j) = (u.floor(), v.floor());
        let (a, b, plan) = (u - i, v - j, self.plan);
        let mut of = |i: f64, j: f64| *self.base.entry((i as i32, j as i32)).or_insert_with(|| base(plan, i * CELL, j * CELL));
        let base = (of(i, j) * (1.0 - a) + of(i + 1.0, j) * a) * (1.0 - b) + (of(i, j + 1.0) * (1.0 - a) + of(i + 1.0, j + 1.0) * a) * b;
        self.kept.sum(x, z, base)
    }
}

/// How well each place on one tile is kept, asked once for them all: whoever makes something there reads it off, some hundred thousand times.
/// `n`: how many to a side; `from`, `to`: the tile's first corner, and what a metre east and a metre south are in squares of it
pub struct Map { n: usize, from: [f64; 2], to: [[f64; 2]; 2], pub all: Vec<f32> }
impl Map {
    pub async fn of(t: &Tile, town: &Town) -> Map {
        let n = if t.fine { 128 } else { 16 };
        let (o, a, b) = (t.spot(0.0, 0.0), t.spot(1.0, 0.0), t.spot(0.0, 1.0));
        let [a, b] = [a, b].map(|p| [0, 1].map(|i| (p[i] - o[i]) / n as f64));
        let det = a[0] * b[1] - a[1] * b[0];
        let (mut field, mut all) = (Field::new(&town.plan, &town.kept), Vec::with_capacity(n * n));
        for k in 0..n * n {
            let (x, y) = ((k % n) as f64 + 0.5, (k / n) as f64 + 0.5);
            all.push(field.at(o[0] + a[0] * x + b[0] * y, o[1] + a[1] * x + b[1] * y) as f32);
            if k % 256 == 255 { breath().await }
        }
        Map { n, from: o, to: [[b[1] / det, -b[0] / det], [-a[1] / det, a[0] / det]], all }
    }
    pub fn at(&self, x: f64, z: f64) -> f32 {
        let d = [x - self.from[0], z - self.from[1]];
        let [u, v] = self.to.map(|t| (t[0] * d[0] + t[1] * d[1] - 0.5).clamp(0.0, (self.n - 1) as f64 - 1e-3));
        let (i, k) = (u as usize, v as usize);
        let (a, b) = ((u - i as f64) as f32, (v - k as f64) as f32);
        let of = |i: usize, k: usize| self.all[k * self.n + i];
        (of(i, k) * (1.0 - a) + of(i + 1, k) * a) * (1.0 - b) + (of(i, k + 1) * (1.0 - a) + of(i + 1, k + 1) * a) * b
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn house(ring: &[[f64; 2]], tags: &[(&str, &str)]) -> Building { Building { ring: ring.iter().map(|p| [p[0], -p[1]]).collect(), tags: tags.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(), ..Building::default() } }
    fn town() -> Vec<Building> {
        let square = |x: f64, y: f64, w: f64| [[x, y], [x + w, y], [x + w, y + w], [x, y + w]];
        vec![house(&square(10.0, 20.0, 12.0), &[("building", "house")]), house(&square(40.0, 20.0, 18.0), &[("start_date", "c. 1890")]), house(&square(-60.0, -30.0, 30.0), &[("building", "warehouse")]), house(&square(-20.0, 70.0, 8.0), &[("building", "yes")]), house(&square(90.0, -80.0, 25.0), &[("building", "church"), ("building:start_date", "2015-04")])]
    }
    /// what `lotOf`, `slowNoise`, `placeOf` and `UpkeepField.at` of the web game say (rust/tools/kept-fixtures.mjs)
    #[test]
    fn it_is_the_pages_number() {
        let f: serde_json::Value = serde_json::from_str(include_str!("../tests/fixtures/kept.json")).unwrap();
        let n = |v: &serde_json::Value| v.as_f64().unwrap();
        let same = |a: f64, b: &serde_json::Value, what: &str| assert!((a - n(b)).abs() < 1e-9, "{what}: {a} and not {b}");
        for (b, v) in town().iter().zip(f["lots"].as_array().unwrap()) { same(lot(b), v, "lot") }
        for r in f["noise"].as_array().unwrap() { same(slow(n(&r[0]), n(&r[1]), n(&r[2])), &r[3], "noise") }
        for r in f["places"].as_array().unwrap() { same(place(n(&r[0]), Some([n(&r[1]), n(&r[2])])), &r[3], "place") }
        let mut plan = Plan::default();
        plan.buildings = town().into_iter().map(std::sync::Arc::new).collect();
        let k = Kept::new(&plan);
        for r in f["at"].as_array().unwrap() { same(k.sum(n(&r[0]), n(&r[1]), n(&r[2])), &r[3], "at") }
        assert!(f["at"].as_array().unwrap().len() > 100);
    }
    #[test]
    fn many_places_and_one_agree() {
        let mut plan = Plan::default();
        plan.buildings = town().into_iter().map(std::sync::Arc::new).collect();
        let k = Kept::new(&plan);
        let mut f = Field::new(&plan, &k);
        for i in 0..400 { let (x, z) = (f64::from(i % 20) * 11.0 - 100.0, f64::from(i / 20) * 11.0 - 100.0); assert!((f.at(x, z) - k.at(&plan, x, z)).abs() < 1e-9) }
    }
}
