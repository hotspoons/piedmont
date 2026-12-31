//! What lies on a map's ground and does not change: its roads, drives, walks, houses and what the land is used for.
//! `x` is metres east, `z` metres south. It is read once and shared by whoever stands on it and whoever draws it.
use piedmont_core::Long;
use crate::ends::End;
use crate::{bridge::{Bridges, Deck, Decks}, files::{looked, breath, Work}, lots::{Lot, Paved}, part::{Part, Poi}, power::Power, stand::Stood, tunnel::Dry};
use serde_json::Value;
use std::{collections::{HashMap, HashSet}, fmt::Write, ops::Deref, sync::{Arc, OnceLock}};

type P = [f64; 2];
/// A road's middle line, half the width of its asphalt, and how far right of the line the asphalt has its own middle.
/// `rank`: the less, the more a road counts; where two meet, the one that counts more keeps its shape. A drive or a walk
/// has the line and the width and nothing else.
#[derive(Clone, Default, Debug)]
pub struct Road { pub name: String, pub line: Vec<P>, pub half: f64, pub off: f64, pub rank: f64, pub lanes: f64, pub two_way: bool, pub kerbed: bool, /** a crossing with bars painted on it */ pub marked: bool, /** what the map calls it, and for the traffic its lanes, whether it is driven both ways, and how fast, m/s */ pub id: String, pub law: [f64; 3], /** where it is up in the air: none of that is on the ground, and `Ways` does not find it there */ pub decks: Vec<Arc<Deck>>, /** where it lies lower than the sea */ pub low: Vec<Dry>, /** the turning circles at its ends: their middle, the way one comes in, and how far round it is paved */ pub ends: Vec<End>, /** m: how far the island in the middle of a circle reaches, or 0 */ pub isle: f64, /** it is such a circle itself, and its line only says where the middle is */ pub round: bool, /** it is what is missing between the end of a street and the road that runs past it (`links`) */ pub link: bool, /** the bake has only this much of it, as what comes off another road: a street to look at and to drive on, and no way for the traffic */ pub stub: bool, /** crossings the map says it goes through and its line cuts short of: where they are, and the nearest point of the line */ pub missed: Vec<(P, P)> }
impl Road {
    /// a number of its own, the same whichever piece of a map it came from
    pub fn mark(&self) -> usize { self.line.first().map_or(0, |p| ((p[0] * 10.0) as i64 as u32).wrapping_mul(73_856_093) ^ ((p[1] * 10.0) as i64 as u32).wrapping_mul(19_349_663)) as usize }
    /// What is round at one of its ends, as a road of its own: whoever asks for the nearest pavement finds it there. The street counts more.
    fn circle(&self, e: &End) -> Road {
        // (a round end has the middle of the asphalt for its own, which is not always where the line is)
        let first = self.line.first().is_some_and(|p| (p[0] - e.at[0]).long(p[1] - e.at[1]) < 0.01);
        let aside = if e.circle { 0.0 } else if first { -self.off } else { self.off };
        Road { line: [-0.05, 0.05].map(|k| [e.at[0] + e.out[0] * k - e.out[1] * aside, e.at[1] + e.out[1] * k + e.out[0] * aside]).to_vec(), half: e.r, isle: e.isle, off: 0.0, rank: self.rank + 0.02, round: true, decks: vec![], low: vec![], ends: vec![], missed: vec![], ..self.clone() }
    }
    /// The bake rounds a sharp bend off, and a street that ends at the corner then ends some metres beside the road: as wide as it is, it goes on up to it.
    fn links(all: &[Arc<Road>]) -> Vec<Arc<Road>> {
        if all.iter().all(|r| r.missed.is_empty()) { return vec![] }
        let cell = |p: &P| [p[0], p[1]].map(|v| v.round() as i64);
        let mut ends: HashMap<[i64; 2], Vec<(P, usize)>> = HashMap::new();
        for (i, r) in all.iter().enumerate() { for p in [r.line[0], r.line[r.line.len() - 1]] { ends.entry(cell(&p)).or_default().push((p, i)) } }
        let mut out = vec![];
        for (k, (at, near)) in all.iter().enumerate().flat_map(|(k, r)| r.missed.iter().map(move |m| (k, m))) {
            let c = cell(at);
            let here = (-1..=1).flat_map(|x| (-1..=1).map(move |z| [c[0] + x, c[1] + z])).filter_map(|c| ends.get(&c)).flatten();
            // (the widest of those that end there, whatever order they are in)
            let widest = here.filter(|e| e.1 != k && (e.0[0] - at[0]).long(e.0[1] - at[1]) < 0.8).map(|e| &all[e.1]).max_by(|a, b| a.half.total_cmp(&b.half).then(b.rank.total_cmp(&a.rank)));
            if let Some(r) = widest { out.push(Arc::new(Road { line: vec![*at, *near], rank: r.rank + 0.03, decks: vec![], low: vec![], ends: vec![], missed: vec![], link: true, ..(**r).clone() })) }
        }
        out
    }
    /// as the traffic's network reads it
    pub fn say(&self, out: &mut String) {
        // (a round end and a link go by the name of their street: a junction on it would be looked for on them, and not on the street)
        if self.stub || self.round || self.link { return }
        let _ = write!(out, "R {} {} {} {} 3.6", self.id, self.law[0], self.law[1], self.law[2]);
        for p in &self.line { let _ = write!(out, " {} {}", p[0], 0.0 - p[1]); }
        out.push('\n');
    }
    pub fn length(&self) -> f64 { self.line.windows(2).map(|w| (w[1][0] - w[0][0]).long(w[1][1] - w[0][1])).sum() }
}
/// `branchLine` of world/farroads.ts, with the widths of tuning.ts: lanes, and a gutter at a kerb or else shoulders
pub(crate) fn road(b: &Value, line: Vec<P>) -> Road {
    // the road the map was baked along says what it is a stretch at a time; the first will do
    let t = if b["highway"].is_string() { b } else { &b["segments"][0]["tags"] };
    let highway = t["highway"].as_str().unwrap_or("");
    let num = |v: &Value| v.as_f64().or_else(|| v.as_str()?.trim().parse().ok()).filter(|n| *n > 0.0);
    let n = match &t["lanes"] { Value::Array(a) => a.iter().filter_map(num).reduce(f64::min), v => num(v) }.unwrap_or(2.0);
    let lanes = if n == 1.0 && !matches!(b["circle"], Value::Null | Value::Bool(false)) { 1.4 } else { n };
    let two_way = match t["oneway"].as_str().unwrap_or("") { "yes" | "-1" => false, "no" => true, _ => !["motorway", "motorway_link", "trunk_link", "primary_link"].contains(&highway) };
    let kerbed = ["residential", "living_street", "unclassified", "service", "tertiary", "tertiary_link"].contains(&highway) || b["kerb"] == true;
    let (half, off) = if kerbed { (lanes * 3.66 / 2.0 + 0.3, 0.0) } else if two_way { (lanes * 3.66 / 2.0 + 3.0, 0.0) } else { ((lanes * 3.66 + 3.0 + 1.2) / 2.0, 0.9) };
    // `precedenceOf` of world/roadsurface.ts: its class, a slip road half a place under it, then its length
    let class = ["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service"].iter().position(|c| *c == highway.trim_end_matches("_link")).unwrap_or(9);
    let name = ["name", "ref", "ident"].iter().find_map(|k| b[*k].as_str()).unwrap_or("").into();
    let (id, law) = law(b);
    let ends = crate::ends::of(b, &line, class, half);
    let n = |v: &Value| v.as_f64().unwrap_or(f64::NAN);
    let missed = b["junctions"].as_array().into_iter().flatten().filter_map(|j| {
        let p = [n(&j["x"]), -n(&j["y"])];
        let (to, at) = line.windows(2).map(|w| {
            let d = [w[1][0] - w[0][0], w[1][1] - w[0][1]];
            let t = (((p[0] - w[0][0]) * d[0] + (p[1] - w[0][1]) * d[1]) / (d[0] * d[0] + d[1] * d[1]).max(1e-9)).clamp(0.0, 1.0);
            let q = [w[0][0] + d[0] * t, w[0][1] + d[1] * t];
            ((q[0] - p[0]).long(q[1] - p[1]), q)
        }).min_by(|a, b| a.0.total_cmp(&b.0))?;
        (0.8..8.0).contains(&to).then_some((p, at))
    }).collect();
    let r = Road { name, line, half, off, lanes, two_way, kerbed, id, law, ends, missed, ..Road::default() };
    let length = b["length_m"].as_f64().unwrap_or_else(|| r.length());
    Road { rank: class as f64 + if highway.ends_with("_link") { 0.5 } else { 0.0 } - (length / 1e6).min(0.4), ..r }
}
/// what `networkOf` takes from a road besides its line
fn law(b: &Value) -> (String, [f64; 3]) {
    let limit = match b["highway"].as_str().unwrap_or("").trim_end_matches("_link") { "motorway" => 29.0, "trunk" => 24.0, "primary" => 20.0, "secondary" => 18.0, "tertiary" => 15.6, _ => 11.0 };
    let one = b["oneway"] == true || b["oneway"] == "yes";
    (b["id"].as_str().unwrap_or("").replace(' ', "_"), [b["lanes"].as_f64().unwrap_or(2.0), f64::from(!one), limit])
}
/// one of `Ways` near a place: which, how far past the edge of it (less than nothing: on it), the nearest point of its line, the way it runs there, and how far along it that is
#[derive(Clone, Copy, Debug)]
pub struct Hit { pub who: usize, pub d: f64, pub to: f64, pub at: P, pub dir: P }
const CELL: f64 = 32.0;
fn cell(v: f64) -> i32 { (v / CELL).floor() as i32 }
/// A stretch of a road, with all that is asked of it some hundred thousand times for a tile. `ends`: is it the first of its line, and the last?
#[derive(Clone, Copy)]
struct Stretch { who: u32, ends: [bool; 2], a: P, dir: P, len: f64, half: f64, off: f64, isle: f64 }
/// `wide`: how far an edge can be from its line here
#[derive(Default)]
struct Square { wide: f64, all: Vec<Stretch> }
/// What of the roads and paths comes near a block of ground, found once for whoever asks at many places in it (`Plan::close`)
pub struct Close(Vec<Stretch>);
impl Close {
    /// `Plan::edge_in` at a place in the block, for no more than the reach it was made for
    pub fn edge_in(&self, x: f64, z: f64, reach: f64) -> Option<f64> {
        looked(1 + self.0.len());
        let mut best: Option<f64> = None;
        for s in &self.0 {
            let (ux, uz) = (x - s.a[0], z - s.a[1]);
            let (along, right) = (ux * s.dir[0] + uz * s.dir[1], uz * s.dir[0] - ux * s.dir[1] - s.off);
            let past = along - along.clamp(0.0, s.len);
            let (to2, most) = (right * right + past * past, best.unwrap_or(reach) + s.half);
            if most < 0.0 || to2 > most * most { continue }
            let to = to2.sqrt();
            let d = if s.isle > 0.0 { (to - s.half).max(s.isle - to) } else { to - s.half };
            if best.is_none_or(|b| d < b) { best = Some(d) }
        }
        best
    }
}
/// m: how wide the squares are that buildings are kept by
const HOMES: f64 = 64.0;
fn square(v: f64) -> i32 { (v / HOMES).floor() as i32 }
/// squares by number: the numbers are small and nobody chose them to be alike, so they need little mixing
#[derive(Default, Clone, Copy)]
pub(crate) struct Mix(u64);
impl std::hash::Hasher for Mix {
    fn finish(&self) -> u64 { self.0 ^ (self.0 >> 29) }
    fn write(&mut self, b: &[u8]) { for b in b { self.write_i32(i32::from(*b)) } }
    fn write_i32(&mut self, v: i32) { self.0 = (self.0.rotate_left(23) ^ u64::from(v as u32)).wrapping_mul(0x9e37_79b9_7f4a_7c15) }
}
/// lines that can be asked what is near
#[derive(Default)]
pub struct Ways { all: Vec<Arc<Road>>, near: HashMap<(i32, i32), Square, std::hash::BuildHasherDefault<Mix>> }
impl Deref for Ways { type Target = [Arc<Road>]; fn deref(&self) -> &[Arc<Road>] { &self.all } }
impl Ways {
    pub fn new(all: Vec<Road>) -> Self { Self::between(all.into_iter().map(Arc::new).collect(), [f64::MIN; 2], [f64::MAX; 2]) }
    /// the same, and what is not between two corners is not found
    pub fn between(all: Vec<Arc<Road>>, from: P, to: P) -> Self {
        let mut near: HashMap<_, Square, _> = HashMap::default();
        for (r, road) in all.iter().enumerate() { let mut s = 0.0; for w in road.line.windows(2) {
            if !road.decks.is_empty() { let l = (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]); s += l; if road.decks.iter().any(|d| d.off_the_ground(s - l / 2.0)) { continue } }
            if (0..2).any(|k| w[0][k].max(w[1][k]) < from[k] || w[0][k].min(w[1][k]) > to[k]) { continue }
            let (lo, hi) = (|k: usize| cell(w[0][k].min(w[1][k])), |k: usize| cell(w[0][k].max(w[1][k])));
            let len = (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]).max(1e-9);
            let one = Stretch { who: r as u32, ends: [!road.round && w[0] == road.line[0], !road.round && w[1] == road.line[road.line.len() - 1]], a: w[0], dir: [(w[1][0] - w[0][0]) / len, (w[1][1] - w[0][1]) / len], len, half: road.half, off: road.off, isle: road.isle };
            for x in lo(0)..=hi(0) { for z in lo(1)..=hi(1) { let q: &mut Square = near.entry((x, z)).or_default(); q.wide = q.wide.max(road.half + road.off.abs()); q.all.push(one) } }
        } }
        Ways { all, near }
    }
    /// The squares within `reach` of the one a place is in, the nearest first or nearly, and how far off each begins at least.
    fn round(&self, x: f64, z: f64, reach: i32) -> impl Iterator<Item = (f64, &Square)> + '_ { (0..=reach).flat_map(move |r| self.ring(x, z, r)) }
    /// one ring of them, `r` squares off
    fn ring(&self, x: f64, z: f64, r: i32) -> impl Iterator<Item = (f64, &Square)> + '_ {
        let (cx, cz) = (cell(x), cell(z));
        let gap = move |v: f64, c: i32, i: i32| match i { 0 => 0.0, i if i < 0 => v - f64::from(c + i + 1) * CELL, _ => f64::from(c + i) * CELL - v };
        (-r..=r).flat_map(move |i| (-r..=r).step_by(if i.abs() == r { 1 } else { 2 * r.max(1) as usize }).map(move |k| (i, k))).filter_map(move |(i, k)| self.near.get(&(cx + i, cz + k)).map(|q| (gap(x, cx, i).max(gap(z, cz, k)), q)))
    }
    /// which have any of themselves in the squares within `reach` of a place
    pub fn within(&self, x: f64, z: f64, reach: f64) -> std::collections::BTreeSet<usize> { self.round(x, z, (reach / CELL).ceil() as i32).flat_map(|q| q.1.all.iter().map(|s| s.who as usize)).collect() }
    /// the one whose edge is nearest, among those that `may`, within 32 m of it
    pub fn edge(&self, x: f64, z: f64, may: impl Fn(usize) -> bool) -> Option<Hit> { self.nearest(x, z, CELL, may, true) }
    /// The same for who only wants to know of what lies within `reach` of its edge, 32 m at most. That is much less work: most who ask mean a metre or two, and ask some hundred thousand times for a tile.
    pub fn edge_in(&self, x: f64, z: f64, reach: f64, may: impl Fn(usize) -> bool) -> Option<Hit> { self.nearest(x, z, reach, may, true) }
    /// the same of what lies beside a road and not past its end: a road ends in the middle of the one it comes to, and is not beyond it
    pub fn beside(&self, x: f64, z: f64, may: impl Fn(usize) -> bool) -> Option<Hit> { self.nearest(x, z, CELL, may, false) }
    /// and that within `reach`
    pub fn beside_in(&self, x: f64, z: f64, reach: f64, may: impl Fn(usize) -> bool) -> Option<Hit> { self.nearest(x, z, reach, may, false) }
    fn nearest(&self, x: f64, z: f64, reach: f64, may: impl Fn(usize) -> bool, past: bool) -> Option<Hit> {
        let mut best: Option<Hit> = None;
        for (gap, q) in self.round(x, z, 1) {
            // (nothing in it can be nearer than what there is, or near enough)
            if gap - q.wide > best.map_or(reach, |b| b.d) { looked(1); continue }
            looked(1 + q.all.len());
            for s in &q.all {
                let (ux, uz) = (x - s.a[0], z - s.a[1]);
                let (along, right) = (ux * s.dir[0] + uz * s.dir[1], uz * s.dir[0] - ux * s.dir[1] - s.off);
                let on = along.clamp(0.0, s.len);
                let to2 = right * right + (along - on) * (along - on);
                let most = best.map_or(reach, |b| b.d) + s.half;
                if most < 0.0 || to2 > most * most { continue }
                if !past && (along < -0.01 && s.ends[0] || along > s.len + 0.01 && s.ends[1]) { continue }
                let (who, to) = (s.who as usize, to2.sqrt());
                let d = if s.isle > 0.0 { (to - s.half).max(s.isle - to) } else { to - s.half };
                if best.is_none_or(|b| d < b.d) && may(who) { best = Some(Hit { who, d, to, at: [s.a[0] + s.dir[0] * on, s.a[1] + s.dir[1] * on], dir: s.dir }) }
            }
        }
        best
    }
    /// the way one of them runs where its line is nearest to a place, if that is within `reach`
    pub fn line_of(&self, who: usize, p: P, reach: f64) -> Option<P> {
        looked(self.all[who].line.len());
        self.all[who].line.windows(2).filter_map(|w| {
            let (d, l) = ([w[1][0] - w[0][0], w[1][1] - w[0][1]], (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]).max(1e-9));
            let d = [d[0] / l, d[1] / l];
            let on = ((p[0] - w[0][0]) * d[0] + (p[1] - w[0][1]) * d[1]).clamp(0.0, l);
            let to = (w[0][0] + d[0] * on - p[0]).long(w[0][1] + d[1] * on - p[1]);
            (to <= reach).then_some((to, d))
        }).min_by(|a, b| a.0.total_cmp(&b.0)).map(|h| h.1)
    }
    /// the one whose line is nearest, within `reach` of it
    pub fn line(&self, x: f64, z: f64, reach: f64) -> Option<Hit> {
        let mut best: Option<Hit> = None;
        // (ring after ring of squares, until none of a ring can be nearer than what there is)
        for r in 0..=(reach / CELL).ceil() as i32 { if best.is_some_and(|b| f64::from(r - 1) * CELL > b.to) { break } for (gap, q) in self.ring(x, z, r) {
            if gap > best.map_or(reach, |b| b.to) { looked(1); continue }
            looked(1 + q.all.len());
            for s in &q.all {
                let on = ((x - s.a[0]) * s.dir[0] + (z - s.a[1]) * s.dir[1]).clamp(0.0, s.len);
                let at = [s.a[0] + s.dir[0] * on, s.a[1] + s.dir[1] * on];
                let to = (at[0] - x).long(at[1] - z);
                if to <= reach && best.is_none_or(|b| to < b.to) { best = Some(Hit { who: s.who as usize, d: to - s.half, to, at, dir: s.dir }) }
            }
        } }
        best
    }
}

/// a flat ring cut into triangles by its ears
pub fn ears(ring: &[P]) -> Vec<[usize; 3]> {
    let cross = |a: P, b: P, c: P| (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let n = ring.len();
    let mut left: Vec<usize> = if area(ring) > 0.0 { (0..n).collect() } else { (0..n).rev().collect() };
    let mut out = vec![];
    while left.len() > 3 {
        let m = left.len();
        let ear = (0..m).find(|&i| {
            let (a, b, c) = (ring[left[(i + m - 1) % m]], ring[left[i]], ring[left[(i + 1) % m]]);
            cross(a, b, c) > 0.0 && !left.iter().enumerate().any(|(k, &p)| k != i && k != (i + 1) % m && k != (i + m - 1) % m && { let p = ring[p]; /* (where a hole is joined to its ring, corners lie on one another) */ p != a && p != b && p != c && cross(a, b, p) >= 0.0 && cross(b, c, p) >= 0.0 && cross(c, a, p) >= 0.0 })
        });
        let i = ear.unwrap_or(0);
        out.push([left[(i + m - 1) % m], left[i], left[(i + 1) % m]]);
        left.remove(i);
    }
    if left.len() == 3 { out.push([left[0], left[1], left[2]]) }
    out
}
/// how much a ring holds, less than nothing when it runs the other way round
pub fn area(ring: &[P]) -> f64 { (0..ring.len()).map(|i| { let (a, b) = (ring[i], ring[(i + 1) % ring.len()]); a[0] * b[1] - b[0] * a[1] }).sum::<f64>() / 2.0 }
pub fn within(ring: &[P], x: f64, z: f64) -> bool {
    let (mut within, n) = (false, ring.len());
    for i in 0..n { let (p, q) = (ring[i], ring[(i + 1) % n]); if (p[1] > z) != (q[1] > z) && x < (q[0] - p[0]) * (z - p[1]) / (q[1] - p[1]) + p[0] { within = !within } }
    within
}
/// how far a place is from the line of a ring
pub fn from_ring(ring: &[P], x: f64, z: f64) -> f64 {
    let n = ring.len();
    (0..n).map(|i| {
        let (p, q) = (ring[i], ring[(i + 1) % n]);
        let (dx, dz) = (q[0] - p[0], q[1] - p[1]);
        let t = (((x - p[0]) * dx + (z - p[1]) * dz) / (dx * dx + dz * dz).max(1e-9)).clamp(0.0, 1.0);
        (p[0] + dx * t - x).long(p[1] + dz * t - z)
    }).fold(f64::MAX, f64::min)
}
pub use piedmont_make::Building;
/// How high a building is that nobody measured: as high as one of its size and use would be, by where it stands
/// (world/househeight.ts). `x` and `y`: its first corner, east and north.
pub(crate) fn guessed(kind: &str, area: f64, given: f64, x: f64, y: f64) -> f64 {
    let at = |x: f64, y: f64| {
        let n = |v: f64, k: i32| ((v * 10.0 + 0.5).floor() as i32).wrapping_mul(k);
        let mix = |h: i32, by: u32, k: i32| (h ^ (h as u32 >> by) as i32).wrapping_mul(k);
        let h = mix(mix(n(x, 73_856_093) ^ n(y, 19_349_663), 15, 0x2c1b_3c6d), 12, 0x297a_2d39);
        f64::from((h ^ (h as u32 >> 15) as i32) as u32) / 4_294_967_296.0
    };
    let (u, v) = (at(x, y), at(y + 31.7, x - 11.3));
    if area < 45.0 || ["shed", "garage", "garages", "carport", "hut", "outbuilding"].contains(&kind) { return 2.6 + v * 0.8 }
    // a big one is a school, a shop or a warehouse, and its height is its own business
    if area > 420.0 || !["yes", "house", "detached", "residential", "semidetached_house", "terrace"].contains(&kind) { return given }
    if kind == "terrace" { 8.2 + v * 0.8 } else if u < 0.22 { 4.6 + v * 0.7 } else if u < 0.45 { 6.0 + v * 0.7 } else { 7.6 + v * 1.2 }
}

/// m: how far round a place `Floors::density` looks. A tile's plan goes 200 m past the tile, so whichever tile asks is told the same.
const ROUND: f64 = 180.0;
/// m: a storey, with what is between it and the next
const STOREY: f64 = 3.5;
/// How much is built where: the middle of every building and the floor area of all its storeys, m2, by squares.
#[derive(Default, Clone)]
pub struct Floors(HashMap<(i32, i32), Vec<[f64; 3]>, std::hash::BuildHasherDefault<Mix>>);
impl Floors {
    pub fn of<'a>(all: impl Iterator<Item = &'a Building>) -> Floors {
        let mut to: HashMap<_, Vec<[f64; 3]>, std::hash::BuildHasherDefault<Mix>> = HashMap::default();
        for b in all { to.entry((square(b.mid[0]), square(b.mid[1]))).or_default().push([b.mid[0], b.mid[1], b.area * (b.height / STOREY).max(1.0)]) }
        Floors(to)
    }
    /// How dense the town is round a place: m2 of floor to one of ground, streets and all, what is near counting most.
    /// One tower or mast makes no city: it is a small share of all that ground.
    pub fn density(&self, x: f64, z: f64) -> f64 {
        let on = |v: f64| square(v - ROUND)..=square(v + ROUND);
        let near = on(x).flat_map(|i| on(z).map(move |k| (i, k))).filter_map(|k| self.0.get(&k)).flatten();
        near.map(|b| b[2] * (1.0 - ((b[0] - x).powi(2) + (b[1] - z).powi(2)) / (ROUND * ROUND)).max(0.0)).sum::<f64>() / (std::f64::consts::PI * ROUND * ROUND / 2.0)
    }
}

/// The same between two corners for whoever asks for every plant: it is smooth, so it is worked out every 32 m and read between those.
pub struct Dense { from: P, wide: usize, all: Vec<f32> }
const EVERY: f64 = 32.0;
impl Dense {
    pub async fn of(plan: &Plan, lo: P, hi: P) -> Dense {
        let n = [0, 1].map(|i| ((hi[i] - lo[i]) / EVERY).ceil() as usize + 1);
        let mut all = Vec::with_capacity(n[0] * n[1]);
        for k in 0..n[1] { for i in 0..n[0] { all.push(plan.density(lo[0] + i as f64 * EVERY, lo[1] + k as f64 * EVERY) as f32) } breath().await }
        Dense { from: lo, wide: n[0], all }
    }
    pub fn at(&self, x: f64, z: f64) -> f64 {
        let high = self.all.len() / self.wide;
        let (u, v) = (((x - self.from[0]) / EVERY).clamp(0.0, (self.wide - 1) as f64), ((z - self.from[1]) / EVERY).clamp(0.0, (high - 1) as f64));
        let (i, k) = ((u as usize).min(self.wide.saturating_sub(2)), (v as usize).min(high.saturating_sub(2)));
        let (a, b, get) = (u - i as f64, v - k as f64, |i: usize, k: usize| f64::from(self.all[k.min(high - 1) * self.wide + i.min(self.wide - 1)]));
        (get(i, k) * (1.0 - a) + get(i + 1, k) * a) * (1.0 - b) + (get(i, k + 1) * (1.0 - a) + get(i + 1, k + 1) * a) * b
    }
}
/// Where a town is paved from its kerbs to its houses, by `Plan::density`: at least that dense, and no more than so many metres from kerb to wall;
/// and how dense it is where the strip beside a kerb is paved with no house near.
pub const PAVED: [f64; 3] = [0.9, 12.0, 1.2];
/// m: that strip
pub const STRIP: f64 = 4.5;
/// m from kerb to wall: before shops it is paved with more room than before other houses, and anywhere so much further where the kerb bends away from a front that is paved
const FORE: f64 = 16.0;
const MORE: f64 = 4.0;
/// m: nothing further than that from its kerb is paved
pub const FRONT: f64 = FORE + MORE;
/// m: so far past the end of a front its pavement goes
pub const PAST: f64 = 1.5;
/// m: a walk so near a shop's wall has pavement up to that wall, where there is no street as well
const BESIDE: f64 = 5.0;
/// m: a pavement goes a little under the kerb or the walk that it comes to
const UNDER: f64 = 0.5;
/// What is before one side of a house: a pavement, and how far out of the wall it goes at some places along it; a lawn; or no street that it looks at
#[derive(Clone, Debug, PartialEq)]
enum Fore { Paved(Vec<f64>), Lawn, Aside }
/// The sides of a house in the order of its ring. `town`: does it stand where the town is dense
#[derive(Clone, Debug)]
pub struct Fronts { sides: Vec<Fore>, town: bool }
/// how a place lies before a house: m to its wall, whether it is paved, and the way that wall runs
#[derive(Clone, Copy, Debug)]
pub struct Before { pub wall: f64, pub paved: bool, pub run: P }
/// what is between numbers that stand in the middle of as many equal parts of a side
fn between(all: &[f64], part: f64) -> f64 { let at = part * all.len() as f64 - 0.5; let k = (at.max(0.0) as usize).min(all.len() - 1); let next = all[(k + 1).min(all.len() - 1)]; all[k] + (next - all[k]) * (at - k as f64).clamp(0.0, 1.0) }
impl Fronts {
    /// is it a town's, where the ground itself is paved as well, round the corners and up to the next house
    pub fn town(&self) -> bool { self.town }
    /// How far out of a side its pavement goes, at a part of its length; none: it has none.
    pub fn out(&self, side: usize, part: f64) -> Option<f64> { match &self.sides[side] { Fore::Paved(out) => Some(between(out, part)), _ => None } }
    /// `ring`: the house's; `kerb`: m from there to the nearest
    pub fn at(&self, ring: &[P], x: f64, z: f64, kerb: f64) -> Before {
        // (2 it is paved, 1 a lawn, 0 beside the house)
        let (mut wall, mut is, mut run) = (f64::MAX, 0, [1.0, 0.0]);
        for (i, side) in self.sides.iter().enumerate() {
            let (p, q) = (ring[i], ring[(i + 1) % ring.len()]);
            let l = (q[0] - p[0]).long(q[1] - p[1]).max(1e-6);
            let u = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
            let along = (x - p[0]) * u[0] + (z - p[1]) * u[1];
            let on = along.clamp(0.0, l);
            let d = (p[0] + u[0] * on - x).long(p[1] + u[1] * on - z);
            if d > wall + 0.01 { continue }
            // (a corner is as near to one side as to the other)
            let what = match side {
                Fore::Paved(out) => { if (along - on).abs() <= PAST && d <= between(out, on / l) + UNDER { 2 } else { 0 } }
                Fore::Lawn => 1,
                Fore::Aside => 0,
            };
            if d < wall - 0.01 || what > is { (is, run) = (what, u) }
            wall = wall.min(d);
        }
        if within(ring, x, z) { wall = 0.0 }
        Before { wall, paved: match is { 2 => true, 1 => false, _ => self.town && kerb + wall <= PAVED[1] }, run }
    }
}
/// is the strip beside a kerb paved, whatever is behind it?
pub fn strip(dense: f64, kerb: f64) -> bool { dense >= PAVED[2] && kerb <= STRIP }
/// Where the traffic of one arm of a junction stops: the point on the road's line, the way it drives there, and whether it is lights that stop it
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stop { pub at: P, pub dir: P, pub lights: bool }

/// how the ground beside a road looks (world/zoning.ts)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Zone { Kept, Rural }
/// how land is looked after of which nobody says what it is (`placeOf` of world/upkeep.ts)
pub(crate) const UNSAID: f64 = 0.02;
/// what a field grows
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Crop { Corn, Soy, Wheat, Hay }
/// `zone`: none where it only says how it is looked after, which is `care`: the higher, the less; `crop`: what is in rows on it, none where it is no field
#[derive(Debug)]
pub struct Land { pub(crate) zone: Option<Zone>, pub(crate) care: f64, pub crop: Option<Crop>, pub ring: Vec<P>, pub lo: P, pub hi: P, pub(crate) size: f64 }

#[derive(Default)]
pub struct Plan {
    pub roads: Ways,
    /// drives, alleys and the ends of side streets: asphalt to a tyre, and no road to anybody else. They are 0.4 m wider than they are drawn
    pub paths: Ways,
    pub walks: Ways,
    pub decks: Decks, pub power: Power, pub stood: Stood,
    /// what is walked on and railways, each with what it is made of as its name
    pub trails: Ways,
    /// open ground that is paved
    pub lots: Vec<Arc<Lot>>, paved: Paved,
    /// who is in the buildings
    pub pois: Vec<Arc<Poi>>,
    pub stops: Vec<Stop>,
    pub buildings: Vec<Arc<Building>>, /** which of them stand where, by squares */ homes: HashMap<(i32, i32), Vec<u32>, std::hash::BuildHasherDefault<Mix>>, /** and which reach into each square, with the box round each */ boxes: HashMap<(i32, i32), Vec<(u32, [f64; 4])>, std::hash::BuildHasherDefault<Mix>>, pub floors: Floors, land: Vec<Arc<Land>>,
    /** in which of them somebody trades */ trades: HashSet<u32>, /** what is before each, once somebody has asked; none: nothing that is paved */ fronts: Vec<OnceLock<Option<Fronts>>>,
}
/// is the same way in two files? Then one of them is enough
fn who(r: &Road) -> (u64, u64, usize) { let k = |p: &P| (p[0].to_bits().rotate_left(17) ^ p[1].to_bits()).wrapping_mul(0x9e37_79b9_7f4a_7c15); (k(&r.line[0]), k(&r.line[r.line.len() - 1]), r.line.len()) }
impl Plan {
    /// roads and who is beside them, and nothing else
    pub fn sparse(roads: Ways, pois: Vec<Arc<Poi>>) -> Plan { Plan { roads, pois, ..Plan::default() } }
    pub fn read(m: &Value) -> Plan { Self::of(vec![Arc::new(Part::of(m, &Bridges::default()))]) }
    /// all of a map that is one piece
    pub fn of(all: Vec<Arc<Part>>) -> Plan { Work::new(None, move |_| async move { Plan::join(&all, [f64::MIN; 2], [f64::MAX; 2]).await }).make(Ok(vec![])).finish() }
    /// What pieces of a map have between two corners, west and north first. Lines that go on past them are whole, and are only found within them.
    pub async fn join(parts: &[Arc<Part>], lo: P, hi: P) -> Plan {
        let over = |l: &[P]| { let mut b = [f64::MAX, f64::MAX, f64::MIN, f64::MIN]; for p in l { b = [b[0].min(p[0]), b[1].min(p[1]), b[2].max(p[0]), b[3].max(p[1])] } b[0] <= hi[0] && b[1] <= hi[1] && b[2] >= lo[0] && b[3] >= lo[1] };
        let mut ways = [const { vec![] }; 4];
        for (k, to) in ways.iter_mut().enumerate() {
            let mut seen = HashSet::new();
            for p in parts { for r in [&p.roads, &p.paths, &p.walks, &p.trails][k] { if over(&r.line) && (parts.len() == 1 || seen.insert(who(r))) { to.push(r.clone()) } } breath().await }
        }
        let (mut lots, mut buildings, mut land) = (vec![], vec![], vec![]);
        for p in parts {
            lots.extend(p.lots.iter().filter(|l| l.near(lo, hi, 0.0)).cloned());
            buildings.extend(p.buildings.iter().filter(|b| (0..2).all(|i| b.mid[i] >= lo[i] && b.mid[i] <= hi[i])).cloned());
            land.extend(p.land.iter().filter(|l| (0..2).all(|i| l.lo[i] - 40.0 <= hi[i] && l.hi[i] + 40.0 >= lo[i])).cloned());
            breath().await;
        }
        // the smaller first: a lawn in a quarter says more of itself than the quarter does
        land.sort_by(|a: &Arc<Land>, b| a.size.total_cmp(&b.size));
        let [mut roads, paths, walks, trails] = ways;
        // (a tunnel's road is in every piece it goes through, and the street over its end may be in one of them only)
        if parts.len() > 1 { for r in &mut roads {
            if r.decks.iter().all(|d| d.under.is_none()) { continue }
            let same: Vec<&Arc<Road>> = parts.iter().flat_map(|p| &p.roads).filter(|o| o.id == r.id && who(o) == who(r)).collect();
            let decks: Vec<Arc<Deck>> = r.decks.iter().map(|d| {
                let over = [0, 1].map(|k| same.iter().flat_map(|o| &o.decks).filter(|o| o.under == d.under && o.s == d.s).map(|o| o.over[k]).fold(d.over[k], f64::min));
                if over == d.over { d.clone() } else { Arc::new(Deck { over, ..(**d).clone() }) }
            }).collect();
            if decks.iter().zip(&r.decks).any(|(a, b)| !Arc::ptr_eq(a, b)) { *r = Arc::new(Road { decks, ..(**r).clone() }) }
            breath().await
        } }
        let mut ends: Vec<(Arc<Road>, End)> = vec![];
        for i in 0..roads.len() { if roads[i].stub { if let Some(r) = crate::ends::met(&roads[i], &roads) { roads[i] = Arc::new(r) } breath().await } }
        // (a street that the map says nothing of but that it ends, and which ends on another one, only meets that)
        for i in 0..roads.len() {
            let on = |e: &End| !e.circle && roads.iter().enumerate().any(|(k, o)| k != i && o.id != roads[i].id && o.line.windows(2).any(|w| (0..2).all(|k| w[0][k].min(w[1][k]) - o.half < e.at[k] && w[0][k].max(w[1][k]) + o.half > e.at[k]) && from_ring(w, e.at[0], e.at[1]) < o.half));
            // (nor has it one where a lane goes on from there, or a car park lies before it: a kerb would shut that off)
            let goes_on = |e: &End| !e.circle && {
                let q = [e.at[0] + e.out[0] * 2.0, e.at[1] + e.out[1] * 2.0];
                lots.iter().any(|l: &Arc<Lot>| l.has(q[0], q[1])) || paths.iter().any(|o| o.name != "driveway" && o.line.windows(2).any(|w| from_ring(w, e.at[0], e.at[1]) < o.half.max(roads[i].half * 0.6)))
            };
            let on = |e: &End| on(e) || goes_on(e);
            if roads[i].ends.iter().any(on) { let left = roads[i].ends.iter().filter(|e| !on(e)).copied().collect(); roads[i] = Arc::new(Road { ends: left, ..(*roads[i]).clone() }) }
            if !roads[i].ends.is_empty() { breath().await }
        }
        for r in &roads { for e in &r.ends {
            if (0..2).any(|i| e.at[i] < lo[i] - 60.0 || e.at[i] > hi[i] + 60.0) { continue }
            // (a circle on a street that goes on is the end of both its halves)
            if e.circle && ends.iter().any(|o| o.1.circle && (o.1.at[0] - e.at[0]).long(o.1.at[1] - e.at[1]) < 2.0) { continue }
            // (every house of the pieces, or a circle at the border would be another size from the other side)
            ends.push((r.clone(), e.fitted(r.half, parts.iter().flat_map(|p| p.buildings.iter().map(|b| &**b)))));
            breath().await
        } }
        for (r, e) in ends.iter_mut().filter(|e| e.1.isle > 0.0) {
            let i = roads.iter().position(|o| o.id == r.id && o.ends.iter().any(|o| o.at == e.at));
            match (e.before(r, &roads), i) { (Some(cut), Some(i)) => roads[i] = Arc::new(cut), _ => e.isle = 0.0 }
            breath().await
        }
        let circles: Vec<_> = ends.iter().map(|(r, e)| Arc::new(r.circle(e))).collect();
        let mut walks = walks;
        if ends.iter().any(|e| e.1.circle) {
            let known = Ways::between(walks.clone(), lo, hi);
            breath().await;
            let (more, cut) = crate::ends::walks(&ends, &known).await;
            for (i, r) in cut { walks[i] = Arc::new(r) }
            walks.extend(more.into_iter().map(Arc::new));
        }
        if !walks.is_empty() && roads.iter().any(|r| r.stub && r.kerbed) {
            let [r, p, w] = [&roads, &paths, &walks].map(|l| Ways::between(l.clone(), lo, hi));
            breath().await;
            let more = crate::ends::along(&r, &p, &w, &lots, &buildings).await;
            walks.extend(more.into_iter().map(Arc::new));
        }
        let links = Road::links(&roads);
        roads.extend(circles);
        roads.extend(links);
        let mut up: Vec<Arc<Deck>> = roads.iter().flat_map(|r: &Arc<Road>| r.decks.iter().cloned()).collect();
        up.extend(parts.iter().flat_map(|p| p.loose.iter().cloned()));
        up.retain(|d| d.rows.iter().any(|r| (0..2).all(|i| r.p[i] >= lo[i] && r.p[i] <= hi[i])));
        breath().await;
        // (a line is in every piece it goes through)
        let (mut power, mut seen) = (Power::default(), HashSet::new());
        let near = |p: &P| (0..2).all(|i| p[i] >= lo[i] - 600.0 && p[i] <= hi[i] + 600.0);
        let once = |p: &P| [p[0].to_bits(), p[1].to_bits()];
        for p in parts {
            power.supports.extend(p.power.supports.iter().filter(|s| near(&s.at) && (parts.len() == 1 || seen.insert([once(&s.at), [0; 2]]))).cloned());
            power.spans.extend(p.power.spans.iter().filter(|s| near(&s.ends[0].at) && (parts.len() == 1 || seen.insert([once(&s.ends[0].at), once(&s.ends[1].at)]))).cloned());
        }
        breath().await;
        let (mut stood, mut seen) = (Stood::default(), HashSet::new());
        for p in parts {
            stood.stands.extend(p.stood.stands.iter().filter(|s| near(&s.at) && (parts.len() == 1 || seen.insert([once(&s.at), [s.what as u64, s.yaw.unwrap_or(0.0).to_bits()]]))));
            stood.barriers.extend(p.stood.barriers.iter().filter(|b| over(&b.line) && (parts.len() == 1 || seen.insert([once(&b.line[0]), once(&b.line[b.line.len() - 1])]))).cloned());
            stood.names.extend(p.stood.names.iter().filter(|j| (0..2).all(|i| j.at[i] >= lo[i] - 60.0 && j.at[i] <= hi[i] + 60.0) && (parts.len() == 1 || seen.insert([once(&j.at), [1; 2]]))).cloned());
        }
        let mut pois = vec![];
        for p in parts { pois.extend(p.pois.iter().filter(|q| (0..2).all(|i| q.at[i] >= lo[i] && q.at[i] <= hi[i]) && (parts.len() == 1 || seen.insert([once(&q.at), [q.name.len() as u64, 2]]))).cloned()) }
        let mut stops: Vec<Stop> = vec![];
        for p in parts { stops.extend(p.stops.iter().filter(|s| (0..2).all(|i| s.at[i] >= lo[i] - 60.0 && s.at[i] <= hi[i] + 60.0) && (parts.len() == 1 || seen.insert([once(&s.at), once(&s.dir)])))) }
        breath().await;
        let mut homes: HashMap<(i32, i32), Vec<u32>, std::hash::BuildHasherDefault<Mix>> = HashMap::default();
        for (i, b) in buildings.iter().enumerate() { homes.entry((square(b.mid[0]), square(b.mid[1]))).or_default().push(i as u32) }
        breath().await;
        let mut boxes: HashMap<(i32, i32), Vec<(u32, [f64; 4])>, std::hash::BuildHasherDefault<Mix>> = HashMap::default();
        for (i, b) in buildings.iter().enumerate() {
            if i % 256 == 255 { breath().await }
            if b.ring.is_empty() { continue }
            let c = b.ring.iter().fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |c, p| [c[0].min(p[0]), c[1].min(p[1]), c[2].max(p[0]), c[3].max(p[1])]);
            for k in square(c[0])..=square(c[2]) { for l in square(c[1])..=square(c[3]) { boxes.entry((k, l)).or_default().push((i as u32, c)) } }
        }
        breath().await;
        let trades = pois.iter().filter(|p| p.trade).flat_map(|p| { let at = [p.at[0], -p.at[1]]; boxes.get(&(square(at[0]), square(at[1]))).into_iter().flatten().filter(move |(_, c)| at[0] >= c[0] && at[0] <= c[2] && at[1] >= c[1] && at[1] <= c[3]).map(move |b| (at, b.0)) }).filter(|(at, i)| within(&buildings[*i as usize].ring, at[0], at[1])).map(|h| h.1).collect();
        let fronts = buildings.iter().map(|_| OnceLock::new()).collect();
        let mut decks = Decks::new(up);
        decks.dry = roads.iter().flat_map(|r| r.low.iter().copied()).collect();
        let floors = Floors::of(buildings.iter().map(|b| &**b));
        breath().await;
        let mut out = Plan { paved: Paved::of(&lots, lo, hi), lots, pois, stops, buildings, homes, boxes, floors, land, trades, fronts, power, stood, decks, ..Plan::default() };
        for (to, from) in [(&mut out.roads, roads), (&mut out.paths, paths), (&mut out.walks, walks), (&mut out.trails, trails)] { *to = Ways::between(from, lo, hi); breath().await }
        out
    }
    /// How the land is kept there; none: nobody says. Town goes on for 40 m past the last house plot.
    pub fn zone(&self, x: f64, z: f64) -> Option<Zone> {
        let near = |l: &&Arc<Land>, by: f64| x >= l.lo[0] - by && x <= l.hi[0] + by && z >= l.lo[1] - by && z <= l.hi[1] + by;
        self.land.iter().filter(|l| l.zone.is_some() && near(l, 0.0)).find(|l| within(&l.ring, x, z)).or_else(|| self.land.iter().filter(|l| l.zone == Some(Zone::Kept) && near(l, 40.0)).find(|l| from_ring(&l.ring, x, z) < 40.0)).and_then(|l| l.zone)
    }
    /// the fields there are, the smaller first
    pub fn fields(&self) -> impl Iterator<Item = (&Land, Crop)> { self.land.iter().filter_map(|l| Some((&**l, l.crop?))) }
    /// how the land there is looked after, from -0.3, a golf course, to 0.36, a dump: what is said of the smallest that is there
    pub fn care(&self, x: f64, z: f64) -> f64 { self.land.iter().find(|l| (0..2).all(|i| [x, z][i] >= l.lo[i] && [x, z][i] <= l.hi[i]) && within(&l.ring, x, z)).map_or(UNSAID, |l| l.care) }
    /// the nearest road within `reach`: which, how far from its middle, the point on it and the way it runs there
    pub fn road_at(&self, x: f64, z: f64, reach: f64) -> Option<(usize, f64, P, P)> { self.roads.line(x, z, reach).map(|h| (h.who, h.to, h.at, h.dir)) }
    /// the buildings whose middle is within `r` of a place, or a little further
    pub fn homes(&self, x: f64, z: f64, r: f64) -> impl Iterator<Item = &Building> { (square(x - r)..=square(x + r)).flat_map(move |i| (square(z - r)..=square(z + r)).map(move |k| (i, k))).filter_map(|k| self.homes.get(&k)).flatten().map(|i| &*self.buildings[*i as usize]) }
    /// how dense the town is round a place: `Floors::density`
    pub fn density(&self, x: f64, z: f64) -> f64 { self.floors.density(x, z) }
    /// Do people go in there to buy something? What is large and low and of which nobody says what it is looks as if they did.
    fn sells(&self, i: usize) -> bool {
        let b = &self.buildings[i];
        let kind = b.tag("building");
        let said = ["amenity", "office", "tourism"].iter().any(|k| !b.tag(k).is_empty());
        self.trades.contains(&(i as u32)) || !b.tag("shop").is_empty() || crate::part::trade(&format!("amenity={}", b.tag("amenity"))) || ["retail", "commercial", "supermarket", "shop", "restaurant", "mall"].contains(&kind)
            || matches!(kind, "" | "yes") && !said && b.area > 600.0 && (3.2..9.5).contains(&b.height)
    }
    /// What is before each side of a house, where any of it may be paved. That is settled for a whole front, whatever jogs it has, and not a place at a time:
    /// kerb and wall are never quite parallel, and what is paved up to so many metres is torn to pieces where they are about that far apart.
    pub fn fronts(&self, i: usize) -> Option<&Fronts> {
        self.fronts.get(i)?.get_or_init(|| {
            let b = &self.buildings[i];
            let (town, sells, n) = (self.density(b.mid[0], b.mid[1]) >= PAVED[0], self.sells(i), b.ring.len());
            if !town && !sells || n < 3 { return None }
            let most = if sells { FORE } else { PAVED[1] };
            let round = area(&b.ring).signum();
            // (each side: the way it looks, and every three metres how far the kerb before it is, and the walk before a shop)
            type Outs = Vec<Option<f64>>;
            let looks: Vec<(P, Outs, Outs)> = (0..n).map(|i| {
                let (p, q) = (b.ring[i], b.ring[(i + 1) % n]);
                let l = (q[0] - p[0]).long(q[1] - p[1]).max(1e-6);
                let out = [(q[1] - p[1]) / l * round, (p[0] - q[0]) / l * round];
                let many = (l / 3.0).ceil().max(1.0) as usize;
                let at = |k: usize| { let t = (k as f64 + 0.5) / many as f64; [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t] };
                let before = |at: P, h: Hit| { let to = [h.at[0] - at[0], h.at[1] - at[1]]; (to[0] * out[0] + to[1] * out[1] > 0.6 * to[0].long(to[1])).then_some(h.d.max(0.0)) };
                let kerbs = (0..many).map(|k| { let at = at(k); before(at, self.roads.edge_in(at[0], at[1], FRONT, |w| self.roads[w].kerbed)?) }).collect();
                let walks = if sells { (0..many).map(|k| { let at = at(k); let near = |w: &Ways, which: &dyn Fn(&Road) -> bool| before(at, w.edge_in(at[0], at[1], BESIDE, |i| which(&w[i]))?); near(&self.walks, &|r| r.name != "crossing").or_else(|| near(&self.trails, &|r| r.name == "paved")) }).collect() } else { vec![] };
                (out, kerbs, walks)
            }).collect();
            let faces = |l: &Outs| l.iter().flatten().count() * 2 >= l.len().max(1);
            // (where one looks past the end of what is before it, it is as far there as at the next place)
            let whole = |l: &Outs, most: f64| Fore::Paved((0..l.len()).map(|i| (0..l.len()).filter_map(|k| Some((k.abs_diff(i), l[k].filter(|d| *d <= most)?))).min_by_key(|h| h.0).map_or(0.0, |h| h.1)).collect());
            let sides = looks.iter().map(|(out, kerbs, walks)| {
                let mut is = Fore::Aside;
                if faces(kerbs) {
                    let (mut all, mut near) = (0, 0);
                    for (_, l, _) in looks.iter().filter(|(o, l, _)| o[0] * out[0] + o[1] * out[1] > 0.9 && faces(l)) { all += l.len(); near += l.iter().flatten().filter(|d| **d <= most).count() }
                    if near * 2 >= all { return whole(kerbs, most + MORE) }
                    is = Fore::Lawn;
                }
                if faces(walks) { whole(walks, BESIDE) } else { is }
            }).collect::<Vec<_>>();
            (town || sides.iter().any(|s| matches!(s, Fore::Paved(_)))).then_some(Fronts { sides, town })
        }).as_ref()
    }
    /// is the ground of a town paved there, and no lawn?
    pub fn floored(&self, x: f64, z: f64) -> bool { self.floored_at(x, z, self.density(x, z)) }
    /// the same for whoever knows already how dense the town is there and asks about many places
    pub fn floored_at(&self, x: f64, z: f64, dense: f64) -> bool {
        let on = |v: f64| square(v - FRONT)..=square(v + FRONT);
        let near = || on(x).flat_map(|i| on(z).map(move |k| (i, k))).filter_map(|k| self.boxes.get(&k)).flatten().filter(|(_, c)| x > c[0] - FRONT && x < c[2] + FRONT && z > c[1] - FRONT && z < c[3] + FRONT).map(|b| b.0 as usize);
        let any = near().any(|i| self.fronts(i).is_some());
        if !any && dense < PAVED[2] { return false }
        let kerb = self.roads.edge_in(x, z, FRONT, |w| self.roads[w].kerbed).map_or(99.0, |h| h.d.max(0.0));
        // (what stands nearest has it)
        strip(dense, kerb) || any && near().map(|i| { let r = &self.buildings[i].ring; self.fronts(i).map_or_else(|| (if within(r, x, z) { 0.0 } else { from_ring(r, x, z) }, false), |f| { let b = f.at(r, x, z, kerb); (b.wall, b.paved) }) }).min_by(|a, b| a.0.total_cmp(&b.0)).is_some_and(|f| f.1)
    }
    /// in a house, or within `pad` of its walls
    pub fn inside(&self, x: f64, z: f64, pad: f64) -> bool {
        let on = |v: f64| square(v - pad)..=square(v + pad);
        on(x).flat_map(|i| on(z).map(move |k| (i, k))).filter_map(|k| self.boxes.get(&k)).flatten().filter(|(_, c)| x > c[0] - pad && x < c[2] + pad && z > c[1] - pad && z < c[3] + pad)
            .any(|(i, _)| { let r = &self.buildings[*i as usize].ring; within(r, x, z) || (pad > 0.0 && from_ring(r, x, z) < pad) })
    }
    /// metres past the edge of the nearest pavement, less than nothing on it; none: nowhere near one
    pub fn edge(&self, x: f64, z: f64) -> Option<f64> { match (self.kerb(x, z), self.paths.edge(x, z, |_| true).map(|h| h.d)) { (Some(a), Some(b)) => Some(a.min(b)), (a, b) => a.or(b) } }
    /// the same within `reach`, which is less work (`Ways::edge_in`)
    pub fn edge_in(&self, x: f64, z: f64, reach: f64) -> Option<f64> { let road = self.kerb_in(x, z, reach); self.paths.edge_in(x, z, road.unwrap_or(reach), |_| true).map(|h| h.d).or(road) }
    /// All whose edge is within `reach` of some place between two corners, as `edge_in` would find it: 20 m at most
    pub fn close(&self, lo: P, hi: P, reach: f64) -> Close {
        let mut out: Vec<Stretch> = vec![];
        let (mid, by) = ([0, 1].map(|i| (lo[i] + hi[i]) / 2.0), (hi[0] - lo[0]).long(hi[1] - lo[1]) / 2.0 + reach + 0.01);
        for ways in [&self.roads, &self.paths] { for i in cell(lo[0] - CELL)..=cell(hi[0] + CELL) { for k in cell(lo[1] - CELL)..=cell(hi[1] + CELL) {
            let Some(q) = ways.near.get(&(i, k)) else { continue };
            looked(1 + q.all.len());
            for s in &q.all {
                let (ux, uz) = (mid[0] - s.a[0], mid[1] - s.a[1]);
                let (along, right) = (ux * s.dir[0] + uz * s.dir[1], uz * s.dir[0] - ux * s.dir[1] - s.off);
                if right.long(along - along.clamp(0.0, s.len)) > by + s.half { continue }
                // (a long one is in several squares)
                if !out.iter().any(|o| o.a == s.a && o.dir == s.dir && o.len == s.len && o.half == s.half && o.off == s.off && o.isle == s.isle) { out.push(*s) }
            }
        } } }
        Close(out)
    }
    /// is it a car park there?
    pub fn parked(&self, x: f64, z: f64) -> bool { self.paved.has(x, z) }
    /// the same of roads alone, whatever drives and alleys there are
    pub fn kerb(&self, x: f64, z: f64) -> Option<f64> { self.roads.edge(x, z, |_| true).map(|h| h.d) }
    /// and that within `reach`
    pub fn kerb_in(&self, x: f64, z: f64, reach: f64) -> Option<f64> { self.roads.edge_in(x, z, reach, |_| true).map(|h| h.d) }
}

/// Every road: the one the map was baked along, which the manifest keeps apart, and the rest.
fn branches(m: &Value) -> impl Iterator<Item = &Value> { std::iter::once(&m["spine"]).chain(m["branches"].as_array().into_iter().flatten()) }
/// `networkOf` in tools/twin.ts, and the same text
pub fn network_of(m: &Value) -> String {
    let mut out = String::from("W 3.6\n");
    let word = |v: &Value| v.as_str().unwrap_or("").replace(' ', "_");
    let n = |v: &Value| v.as_f64().unwrap_or(0.0);
    for b in branches(m) {
        let Some(c) = b["coords"].as_array().filter(|c| c.len() > 1) else { continue };
        let (id, [lanes, two, limit]) = law(b);
        let _ = write!(out, "R {id} {lanes} {two} {limit} 3.6");
        for p in c { let _ = write!(out, " {} {}", n(&p[0]), n(&p[1])); }
        out.push('\n');
    }
    for j in m["intersections"]["list"].as_array().into_iter().flatten() {
        let control = j["control"].as_str().filter(|c| !c.is_empty()).unwrap_or("none");
        let _ = writeln!(out, "J {} {} {control} -", n(&j["x"]), n(&j["y"]));
        for a in j["approaches"].as_array().into_iter().flatten() {
            let _ = writeln!(out, "A {} {} {} {} {} {} {}", word(&a["road"]), n(&a["s"]), n(&a["sgn"]), i32::from(a["stop"] == true), i32::from(a["superior"] == true), n(&a["stop_x"]), n(&a["stop_y"]));
        }
        if control == "signals" { for p in j["phases"].as_array().into_iter().flatten() {
            let arms: Vec<String> = p["arms"].as_array().into_iter().flatten().map(|a| a.to_string()).collect();
            let _ = writeln!(out, "P 20 4 2 {}", arms.join(","));
        } }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_tunnel_hears_of_the_street_over_it_from_whichever_piece_has_it() {
        let b = |x: f64, y: f64| serde_json::json!({ "id": format!("a{x}"), "highway": "residential", "lanes": 2, "coords": [[x, -50.0, y], [x, 50.0, y]] });
        let t = serde_json::json!({ "id": "r1", "highway": "primary", "lanes": 2, "under_s": [[40.0, 100.0]], "coords": (0..21).map(|i| [f64::from(i) * 10.0, 0.0, 0.0]).collect::<Vec<_>>() });
        let piece = |l: Vec<Value>| Arc::new(Part::of(&serde_json::json!({ "branches": l }), &Bridges::default()));
        for all in [vec![piece(vec![t.clone()]), piece(vec![t.clone(), b(106.0, 6.0)])], vec![piece(vec![t.clone(), b(106.0, 6.0)]), piece(vec![t.clone()])]] {
            let p = Plan::of(all);
            assert_eq!(p.decks.all.iter().map(|d| d.over).collect::<Vec<_>>(), [[f64::MAX, 6.0]]);
            assert!(!p.decks.mouths.iter().any(|m| m.has([104.0, 5.8, 0.0])) && p.decks.mouths.iter().any(|m| m.has([104.0, 4.0, 0.0])));
        }
    }
    #[test]
    fn a_town_is_as_dense_as_all_that_is_built_there() {
        let b = |x: f64, z: f64, area: f64, height: f64| Building { mid: [x, z], area, height, ..Building::default() };
        let of = |all: &[Building]| Floors::of(all.iter()).density(0.0, 0.0);
        let rows = |step: i32, area: f64, high: f64| (-10..=10).flat_map(|i| (-10..=10).map(move |k| (i, k))).map(|(i, k)| b(f64::from(i * step), f64::from(k * step), area, high)).collect::<Vec<_>>();
        // half of the ground is built on, six storeys high: three; houses in gardens; a mast, and a tower by itself
        let (city, homes) = (of(&rows(40, 800.0, 21.0)), of(&rows(40, 120.0, 7.0)));
        assert!((city - 3.0).abs() < 0.1 && (homes - 0.15).abs() < 0.01, "{city} {homes}");
        assert!(of(&[b(20.0, 0.0, 30.0, 150.0)]) < 0.05 && of(&[b(20.0, 0.0, 900.0, 60.0)]) < 0.4);
        // what is further off than a tile's plan reaches does not count, or two tiles would not agree
        assert_eq!(of(&[b(181.0, 0.0, 9e5, 90.0)]), 0.0);
    }
    #[test]
    fn an_l_shaped_roof_is_whole() {
        let r = [[0.0, 0.0], [4.0, 0.0], [4.0, 2.0], [2.0, 2.0], [2.0, 4.0], [0.0, 4.0]];
        let area = |r: &[[f64; 2]]| ears(r).iter().map(|t| { let [a, b, c] = t.map(|i| r[i]); ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).abs() / 2.0 }).sum::<f64>();
        assert!((area(&r) - 12.0).abs() < 1e-9);
        let back: Vec<_> = r.iter().rev().copied().collect();
        assert!((area(&back) - 12.0).abs() < 1e-9);
    }
    /// A street from west to east, its kerb at z = 4, and one house south of it: from a wall that runs `skew` m further from the kerb over its 60 m.
    fn fronted(far: f64, skew: f64, kind: &str, pois: serde_json::Value) -> Plan {
        let y = -(3.96 + far);
        Plan::read(&serde_json::json!({
            "spine": { "id": "a", "name": "A", "highway": "residential", "lanes": 2, "coords": (-20..=20).map(|i| [f64::from(i) * 10.0, 0.0]).collect::<Vec<_>>() },
            "buildings": [{ "ring": [[-30.0, y + skew / 2.0], [30.0, y - skew / 2.0], [30.0, y - 20.0], [-30.0, y - 20.0]], "area_m2": 1200, "height_m": 6, "rect": { "w": 60, "d": 20, "yaw_deg": 0 }, "tags": { "building": kind } }],
            "pois": pois,
        }))
    }
    /// how much of what is before the middle of the wall, from its kerb to it, is paved
    fn paved(p: &Plan, far: f64) -> f64 {
        let all: Vec<bool> = (-28..=28).flat_map(|x| (1..10).map(move |k| (f64::from(x), f64::from(k) / 10.0))).map(|(x, k)| p.floored(x, 3.96 + far * k)).collect();
        all.iter().filter(|p| **p).count() as f64 / all.len() as f64
    }
    #[test]
    fn a_front_is_paved_whole_or_not_at_all() {
        // (as far from the kerb as the rule goes, and not quite along it: a place at a time that was half of it, torn)
        let none = || serde_json::json!([]);
        assert_eq!(paved(&fronted(FORE - 0.5, 1.6, "retail", none()), FORE - 1.5), 1.0);
        assert_eq!(paved(&fronted(FORE + 0.5, 1.6, "retail", none()), FORE - 0.5), 0.0);
        // no further than the front goes, and nothing behind it or beside it
        let p = fronted(8.0, 0.0, "retail", none());
        assert!(p.floored(30.0 + PAST - 0.1, 8.0) && !p.floored(30.0 + PAST + 0.5, 8.0) && !p.floored(34.0, 20.0) && !p.floored(0.0, 34.0));
    }
    #[test]
    fn what_is_before_a_shop_is_paved_and_a_lawn_is_not() {
        let at = |kind: &str, pois| paved(&fronted(9.0, 0.0, kind, pois), 9.0);
        let trade = serde_json::json!([{ "kind": "shop=books", "name": "Books", "x": 5, "y": -20 }]);
        assert_eq!([at("retail", serde_json::json!([])), at("apartments", trade), at("apartments", serde_json::json!([])), at("school", serde_json::json!([]))], [1.0, 1.0, 0.0, 0.0]);
    }
    #[test]
    fn a_front_has_no_pavement_across_its_street() {
        // (a verge behind the kerb of the other side is no further from the wall than the rule goes)
        let p = fronted(5.0, 0.0, "retail", serde_json::json!([]));
        assert!(p.floored(0.0, 6.0) && !p.floored(0.0, -5.0));
    }
    #[test]
    fn a_shop_is_paved_up_to_the_walk_before_it() {
        let of = |kind: &str| Plan::read(&serde_json::json!({
            "spine": { "id": "a", "name": "A", "highway": "residential", "lanes": 2, "coords": [[-200, 100], [200, 100]] },
            "buildings": [{ "ring": [[-30, 0], [30, 0], [30, -20], [-30, -20]], "area_m2": 1200, "height_m": 6, "tags": { "building": kind } }],
            "sidewalks": [{ "kind": "sidewalk", "width_m": 1.6, "coords": [[-40, 4], [40, 4]] }],
        }));
        let (shop, school) = (of("retail"), of("school"));
        assert!((-28..=28).all(|x| shop.floored(f64::from(x), -1.0) && shop.floored(f64::from(x), -3.0) && !shop.floored(f64::from(x), -5.5) && !school.floored(f64::from(x), -1.0)));
        assert!(!shop.floored(0.0, 21.0) && !shop.floored(33.0, 10.0));
    }
}
