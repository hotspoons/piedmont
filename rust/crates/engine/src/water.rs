//! The streams and ponds of a map as the bake measured them, and what stands at a place: is there water here, how high
//! does it stand and how deep is it (`world/waterindex.ts`). Site metres: x east, y north.
//! Not here: waves.
use crate::{files::breath, modes::Water, streams::{depth_at, mid_depth, Banks}};
use piedmont_core::jsmath::hypot;
use serde_json::Value;
use std::{collections::{HashMap, HashSet}, sync::Arc};

/// `pts`: east, north, the bed's height, and how wide; `falls`: from which of them to which, and whether it falls or only runs fast
#[derive(Debug)]
pub struct Stream { id: String, pub pts: Vec<[f64; 4]>, pub falls: Vec<(usize, usize, bool)>, /** where the channel was measured; its third number is then how high the water stands, and not its bed */ pub banks: Option<Banks> }
#[derive(Debug)]
pub struct Pond { id: String, pub ring: Vec<[f64; 2]>, pub z: f64, pub area: f64, /** a great lake follows the earth: how much lower than at its middle the middle of the map would be */ mid: Option<f64>, /** the map says it is a marsh or a swamp, and no open water */ pub wetland: bool }
/// how far the ground falls away with the earth
pub fn fall(x: f64, y: f64) -> f64 { -(x * x + y * y) / (2.0 * 6_371_000.0) }
impl Pond {
    pub fn has(&self, x: f64, y: f64) -> bool { let r = &self.ring; (0..r.len()).filter(|&i| { let ([bx, by], [ax, ay]) = (r[i], r[(i + r.len() - 1) % r.len()]); (ay > y) != (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax }).count() % 2 == 1 }
    /// how wide it is, nearly: the width of a strip with as much shore, m
    pub fn wide(&self) -> f64 { let n = self.ring.len(); 2.0 * self.area / (0..n).map(|i| { let (a, b) = (self.ring[i], self.ring[(i + 1) % n]); hypot(a[0] - b[0], a[1] - b[1]) }).sum::<f64>().max(1.0) }
    /// how high it stands there
    pub fn at(&self, x: f64, y: f64) -> f64 { self.z + STANDS * 0.5 + self.mid.map_or(0.0, |m| fall(x, y) - m) }
}
/// all the water of a map, or of a piece of one
#[derive(Debug, Default, Clone)]
pub struct Wet { pub streams: Vec<Arc<Stream>>, pub ponds: Vec<Arc<Pond>> }
impl Wet {
    /// `m`: the manifest's `water`
    pub fn read(m: &Value) -> Wet {
        let n = |v: &Value| v.as_f64().unwrap_or(0.0);
        let list = |k: &str| m[k].as_array().into_iter().flatten();
        let id = |v: &Value| v["id"].as_str().unwrap_or("").to_string();
        Wet {
            ponds: list("areas").filter_map(|a| {
                let ring: Vec<[f64; 2]> = a["ring"].as_array().into_iter().flatten().map(|p| [n(&p[0]), n(&p[1])]).collect();
                let (k, area) = (ring.len() as f64, n(&a["area_m2"]));
                (ring.len() > 2).then(|| Arc::new(Pond { id: id(a), z: n(&a["z"]), area, wetland: a["kind"] == "wetland", mid: (area > 1e6).then(|| fall(ring.iter().map(|p| p[0]).sum::<f64>() / k, ring.iter().map(|p| p[1]).sum::<f64>() / k)), ring }))
            }).collect(),
            streams: list("lines").filter(|l| l["culvert"] != true).filter_map(|l| {
                let pts: Vec<[f64; 4]> = l["pts"].as_array().into_iter().flatten().map(|v| [n(&v[0]), n(&v[1]), n(&v[2]), 0.6f64.max(v[3].as_f64().unwrap_or(n(&l["width_m"])))]).collect();
                let falls = l["falls"].as_array().into_iter().flatten().map(|f| (n(&f["i0"]) as usize, n(&f["i1"]) as usize, f["kind"] == "falls")).filter(|f| f.0 < f.1 && f.1 < pts.len()).collect();
                let up: Vec<u8> = l["banks"].as_array().into_iter().flatten().map(|v| n(v).clamp(0.0, 255.0) as u8).collect();
                let banks = (up.len() == pts.len() * 8).then(|| Banks {
                    up, rough: l["rough"].as_str().unwrap_or("").bytes().map(|b| b.saturating_sub(48)).collect(), bed: ["muddy", "sandy", "gravel", "rocky"].iter().position(|b| l["bed"] == *b).unwrap_or(0) as u8,
                    under: l["under"].as_array().into_iter().flatten().map(|u| (n(&u[0]) as usize, n(&u[1]) as usize)).collect(),
                });
                (pts.len() > 1).then(|| Arc::new(Stream { id: id(l), pts, falls, banks }))
            }).collect(),
        }
    }
    /// what of these pieces is between two corners, metres east and SOUTH; what crosses from one to the next is in both, and here once
    pub fn join<'a>(parts: impl Iterator<Item = &'a Wet>, lo: [f64; 2], hi: [f64; 2]) -> Wet {
        let over = |l: &mut dyn Iterator<Item = [f64; 2]>| { let mut b = [f64::MAX, f64::MAX, f64::MIN, f64::MIN]; for p in l { b = [b[0].min(p[0]), b[1].min(-p[1]), b[2].max(p[0]), b[3].max(-p[1])] } b[0] <= hi[0] && b[1] <= hi[1] && b[2] >= lo[0] && b[3] >= lo[1] };
        let (mut out, mut seen) = (Wet::default(), HashSet::new());
        // (a body in pieces has one name for all of them)
        let who = |id: &str, x: f64, y: f64| (id.to_string(), x.to_bits(), y.to_bits());
        for p in parts {
            out.ponds.extend(p.ponds.iter().filter(|a| over(&mut a.ring.iter().copied()) && seen.insert(who(&a.id, a.ring[0][0], a.ring[0][1]))).cloned());
            out.streams.extend(p.streams.iter().filter(|l| over(&mut l.pts.iter().map(|p| [p[0], p[1]])) && seen.insert(who(&l.id, l.pts[0][0], l.pts[0][1]))).cloned());
        }
        out
    }
    /// bytes it holds, nearly
    pub fn weight(&self) -> usize { self.ponds.iter().map(|p| 120 + p.ring.len() * 16).sum::<usize>() + self.streams.iter().map(|l| 120 + l.pts.len() * if l.banks.is_some() { 41 } else { 32 }).sum::<usize>() }
}

/// m: a sheet goes on so far under its bank, so that the ground cuts it off and not the map's line (view/src/water.rs draws it so)
pub const PAST: f64 = 2.5;
/// m: from one line across a pond that is known to the next
const LINE: f64 = 0.5;
type P = [f64; 2];
/// a pond, and where each line from west to east, `LINE` apart, goes over its shore
struct Sheet { pond: Arc<Pond>, lo: P, hi: P, first: i64, rows: Vec<Vec<f32>> }
impl Sheet {
    fn has(&self, x: f64, z: f64) -> bool { usize::try_from((z / LINE).round() as i64 - self.first).ok().and_then(|k| self.rows.get(k)).is_some_and(|r| r.iter().filter(|v| f64::from(**v) < x).count() % 2 == 1) }
}
/// The water between two corners as it is DRAWN, for whoever must not stand in it: ponds and a little past the line the map has for them, the sea and what
/// the tide comes up, and streams nobody measured the banks of. (Those that were measured are `Beds`.) A wetland is none: there things stand in it.
/// Metres east and SOUTH.
#[derive(Default)]
pub struct Drawn { ponds: Vec<Sheet>, lines: Vec<[[f64; 4]; 2]>, by: Squares }
/// m: from so near `Drawn::dry` knows of water
pub const NEAR: f64 = 4.0;
/// Which of many things may come to each square of the ground, by the box round each: a wide tile has hundreds of brooks, and every tree asks at a dozen places
#[derive(Default)]
pub struct Squares { from: P, each: f64, wide: [usize; 2], has: Vec<Vec<u32>> }
impl Squares {
    /// so many to a side at most
    const MANY: f64 = 96.0;
    /// `least`: a square, m, unless that would be too many
    pub fn of(boxes: impl Iterator<Item = [P; 2]>, lo: P, hi: P, least: f64) -> Squares {
        let each = least.max((hi[0] - lo[0]).max(hi[1] - lo[1]) / Squares::MANY);
        // (whoever plants asks a few steps past the corners too)
        let from = lo.map(|v| v - each);
        let wide = [0, 1].map(|i| ((hi[i] + each - from[i]) / each).ceil().max(1.0) as usize);
        let mut has = vec![vec![]; wide[0] * wide[1]];
        for (n, [a, b]) in boxes.enumerate() {
            let at = |v: f64, i: usize| (((v - from[i]) / each).floor().max(0.0) as usize).min(wide[i] - 1);
            for k in at(a[1], 1)..=at(b[1], 1) { for i in at(a[0], 0)..=at(b[0], 0) { has[k * wide[0] + i].push(n as u32) } }
        }
        Squares { from, each, wide, has }
    }
    /// the square a place is in, by its number, and what may come there; none: it is outside, and nobody knows
    pub fn at(&self, x: f64, z: f64) -> Option<(usize, &[u32])> {
        let [i, k] = [(x - self.from[0]) / self.each, (z - self.from[1]) / self.each];
        (i >= 0.0 && k >= 0.0 && (i as usize) < self.wide[0] && (k as usize) < self.wide[1]).then(|| { let n = k as usize * self.wide[0] + i as usize; (n, &self.has[n][..]) })
    }
}
impl Drawn {
    pub async fn of(wet: &Wet, lo: P, hi: P) -> Drawn {
        let mut out = Drawn::default();
        let mut work = 0;
        for p in wet.ponds.iter().filter(|p| !p.wetland) {
            work += p.ring.len();
            if work > 2000 { work = 0; breath().await }
            let b = p.ring.iter().fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |b, q| [b[0].min(q[0]), b[1].min(-q[1]), b[2].max(q[0]), b[3].max(-q[1])]);
            if b[0] > hi[0] + PAST || b[2] < lo[0] - PAST || b[1] > hi[1] + PAST || b[3] < lo[1] - PAST { continue }
            let (first, last) = (((lo[1] - 2.0 * PAST).max(b[1]) / LINE).floor() as i64, ((hi[1] + 2.0 * PAST).min(b[3]) / LINE).ceil() as i64);
            let mut rows = vec![vec![]; (last - first + 1).max(0) as usize];
            for i in 0..p.ring.len() {
                if i % 256 == 255 { breath().await }
                let (a, b) = (p.ring[i], p.ring[(i + 1) % p.ring.len()]);
                let (az, bz) = (-a[1], -b[1]);
                for k in ((az.min(bz) / LINE).ceil() as i64).max(first)..=((az.max(bz) / LINE).floor() as i64).min(last) {
                    let z = k as f64 * LINE;
                    if (az > z) != (bz > z) { rows[(k - first) as usize].push((a[0] + (b[0] - a[0]) * (z - az) / (bz - az)) as f32) }
                }
            }
            out.ponds.push(Sheet { pond: p.clone(), lo: [b[0] - PAST, b[1] - PAST], hi: [b[2] + PAST, b[3] + PAST], first, rows });
        }
        for s in wet.streams.iter().filter(|s| s.banks.is_none()) {
            for w in s.pts.windows(2) {
                let by = w[0][3].max(w[1][3]) / 2.0;
                if w[0][0].min(w[1][0]) - by > hi[0] || w[0][0].max(w[1][0]) + by < lo[0] || (-w[0][1]).min(-w[1][1]) - by > hi[1] || (-w[0][1]).max(-w[1][1]) + by < lo[1] { continue }
                out.lines.push([w[0], w[1]]);
            }
        }
        breath().await;
        if !out.lines.is_empty() { out.by = Squares::of(out.lines.iter().map(|[a, b]| { let by = a[3].max(b[3]) / 2.0 + NEAR; [[a[0].min(b[0]) - by, (-a[1]).min(-b[1]) - by], [a[0].max(b[0]) + by, (-a[1]).max(-b[1]) + by]] }), lo, hi, 16.0) }
        out
    }
    /// Is there surely none within `NEAR` of a place, however the ground lies there? `lowest`: the lowest there is of it, streams apart. Most places are, and need not ask on.
    pub fn dry(&self, x: f64, z: f64, lowest: f64) -> bool {
        lowest > crate::site::SEA + 12.0 && !self.ponds.iter().any(|s| x > s.lo[0] - NEAR && x < s.hi[0] + NEAR && z > s.lo[1] - NEAR && z < s.hi[1] + NEAR)
            && (self.lines.is_empty() || self.by.at(x, z).is_some_and(|(_, some)| some.is_empty()))
    }
    /// how deep it is there, m, where the ground is so high; none where it is dry
    pub fn deep(&self, x: f64, z: f64, ground: f64) -> Option<f64> {
        let mut top = fall(x, z) + crate::site::SEA;
        for s in &self.ponds {
            if x < s.lo[0] || x > s.hi[0] || z < s.lo[1] || z > s.hi[1] { continue }
            let y = s.pond.at(x, -z);
            if y <= ground || y <= top { continue }
            if s.has(x, z) || (0..8).any(|i| { let (b, a) = (f64::from(i) * std::f64::consts::FRAC_PI_4).sin_cos(); s.has(x + a * PAST, z + b * PAST) }) { top = y }
        }
        let mut line = |[a, b]: &[[f64; 4]; 2]| {
            let (d, t) = near(x, -z, [a[0], a[1]], [b[0], b[1]]);
            if d < (a[3] + (b[3] - a[3]) * t) / 2.0 { top = top.max(a[2] + (b[2] - a[2]) * t + STANDS) }
        };
        match self.by.at(x, z) { Some((_, some)) => some.iter().for_each(|n| line(&self.lines[*n as usize])), None => self.lines.iter().for_each(line) }
        (top > ground).then_some(top - ground)
    }
}

const CELL: f64 = 64.0;
/// `WATER_DEPTH` in tuning.ts: how high a stream stands over its bed
pub const STANDS: f64 = 0.25;
enum Item { Area(Arc<Pond>), Line { a: [f64; 3], b: [f64; 3], half: [f64; 2], /** what it runs over, where that was measured */ bed: Option<u8> } }
#[derive(Default)]
pub struct Waters { items: Vec<Item>, grid: HashMap<(i32, i32), Vec<u32>> }
impl Waters {
    pub fn of(all: &Wet) -> Self {
        let mut w = Waters::default();
        for a in &all.ponds {
            let edge = |f: fn(f64, f64) -> f64, k: usize, o: f64| a.ring.iter().map(|p| p[k]).fold(o, f);
            let (lo, hi) = ([0, 1].map(|k| edge(f64::min, k, f64::INFINITY)), [0, 1].map(|k| edge(f64::max, k, f64::NEG_INFINITY)));
            w.put(Item::Area(a.clone()), lo, hi);
        }
        for l in &all.streams {
            for (i, s) in l.pts.windows(2).enumerate() {
                if l.banks.as_ref().is_some_and(|b| b.piped(i) || b.piped(i + 1)) { continue }
                let ([a, b], half) = ([s[0], s[1]].map(|v| [v[0], v[1], v[2]]), [s[0][3] / 2.0, s[1][3] / 2.0]);
                let r = half[0].max(half[1]);
                w.put(Item::Line { a, b, half, bed: l.banks.as_ref().map(|b| b.bed) }, [0, 1].map(|k| a[k].min(b[k]) - r), [0, 1].map(|k| a[k].max(b[k]) + r));
            }
        }
        w
    }
    fn put(&mut self, i: Item, lo: [f64; 2], hi: [f64; 2]) {
        let (n, c) = (self.items.len() as u32, |v: f64| (v / CELL).floor() as i32);
        for x in c(lo[0])..=c(hi[0]) { for y in c(lo[1])..=c(hi[1]) { self.grid.entry((x, y)).or_default().push(n) } }
        self.items.push(i);
    }
    /// how high the pond there stands, and how wide it is
    pub fn wide(&self, x: f64, y: f64) -> Option<(f64, f64)> { self.grid.get(&((x / CELL).floor() as i32, (y / CELL).floor() as i32))?.iter().find_map(|i| match &self.items[*i as usize] { Item::Area(p) if p.has(x, y) => Some((p.at(x, y), p.wide())), _ => None }) }
    /// the way the water runs there, east and north, where it is a stream's
    pub fn runs(&self, x: f64, y: f64) -> Option<[f64; 2]> {
        self.grid.get(&((x / CELL).floor() as i32, (y / CELL).floor() as i32))?.iter().find_map(|i| match &self.items[*i as usize] {
            Item::Line { a, b, half, .. } => { let (d, t) = near(x, y, [a[0], a[1]], [b[0], b[1]]); let (dx, dy) = (b[0] - a[0], b[1] - a[1]); let l = hypot(dx, dy); (l > 0.0 && d < half[0] + (half[1] - half[0]) * t).then(|| [dx / l, dy / l]) }
            Item::Area(_) => None,
        })
    }
    pub fn at(&self, x: f64, y: f64) -> Option<Water> {
        let mut best: Option<Water> = None;
        let mut deeper = |y: f64, depth: f64| if best.is_none_or(|b| depth > b.depth) { best = Some(Water { y, depth, under: false }) };
        for i in self.grid.get(&((x / CELL).floor() as i32, (y / CELL).floor() as i32)).into_iter().flatten() {
            match &self.items[*i as usize] {
                Item::Area(p) => {
                    let ring = &p.ring;
                    // how far inside, by the nearest bank
                    let (mut inside, mut d) = (false, f64::INFINITY);
                    for i in 0..ring.len() {
                        let ([bx, by], [ax, ay]) = (ring[i], ring[(i + ring.len() - 1) % ring.len()]);
                        if (ay > y) != (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax { inside = !inside }
                        d = d.min(near(x, y, [ax, ay], [bx, by]).0);
                    }
                    if inside { deeper(p.at(x, y), 3f64.min(d * 0.5)) }
                }
                Item::Line { a, b, half, bed } => {
                    let (d, t) = near(x, y, [a[0], a[1]], [b[0], b[1]]);
                    let h = half[0] + (half[1] - half[0]) * t;
                    if let Some(bed) = bed { if d < h { deeper(a[2] + (b[2] - a[2]) * t, depth_at(mid_depth(h * 2.0, *bed), d / h)) } }
                    else if d < h { deeper(a[2] + (b[2] - a[2]) * t + STANDS, 2.5f64.min(h * 0.25) * (1.0 - (d / h) * (d / h))) }
                }
            }
        }
        best
    }
}
fn near(x: f64, y: f64, a: [f64; 2], b: [f64; 2]) -> (f64, f64) {
    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
    let l = dx * dx + dy * dy;
    let t = (((x - a[0]) * dx + (y - a[1]) * dy) / if l == 0.0 { 1.0 } else { l }).clamp(0.0, 1.0);
    (hypot(x - a[0] - dx * t, y - a[1] - dy * t), t)
}
#[test]
fn a_pond_is_wet_as_far_as_it_is_drawn() {
    let wet = Wet::read(&serde_json::json!({ "areas": [{ "ring": [[0, 0], [40, 0], [40, 40], [0, 40]], "z": 5 }, { "kind": "wetland", "ring": [[100, 0], [140, 0], [140, 40], [100, 40]], "z": 5 }] }));
    let d = crate::files::Work::new(None, move |_| async move { Drawn::of(&wet, [-50.0, -100.0], [200.0, 50.0]).await }).make(Ok(vec![])).finish();
    // (z is south: the pond is north of the middle)
    assert!(d.deep(20.0, -20.0, 5.0).is_some_and(|d| (d - 0.125).abs() < 1e-9), "its middle");
    assert!(d.deep(-2.0, -20.0, 5.0).is_some() && d.deep(-2.0, -20.0, 5.2).is_none(), "under its bank, and on it");
    assert!(d.deep(-3.0, -20.0, 5.0).is_none() && d.deep(20.0, 20.0, 5.0).is_none(), "beside it");
    assert!(d.deep(120.0, -20.0, 5.0).is_none(), "a wetland");
    assert!(d.deep(-40.0, 20.0, -1.0).is_some_and(|d| d > 1.0), "the sea");
}
#[test]
fn squares_leave_no_stream_out() {
    let mut seed = 7u32;
    let mut some = |to: f64| { seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223); f64::from(seed >> 8) / 16_777_216.0 * to };
    let lines: Vec<_> = (0..60).map(|_| { let (x, y) = (some(700.0) - 100.0, some(700.0) - 600.0); let mut one = || serde_json::json!([x + some(80.0) - 40.0, y + some(80.0) - 40.0, 10.0 + some(5.0), 1.0 + some(12.0)]); serde_json::json!({ "pts": [one(), one(), one()] }) }).collect();
    let wet = Wet::read(&serde_json::json!({ "lines": lines }));
    let mut d = crate::files::Work::new(None, move |_| async move { Drawn::of(&wet, [0.0, 0.0], [500.0, 500.0]).await }).make(Ok(vec![])).finish();
    let spots: Vec<P> = (0..20_000).map(|_| [some(560.0) - 30.0, some(560.0) - 30.0]).collect();
    let ask = |d: &Drawn| spots.iter().map(|p| d.deep(p[0], p[1], 9.0)).collect::<Vec<_>>();
    let with = ask(&d);
    let round = |p: &P| (0..16).any(|i| { let (b, a) = (f64::from(i) * std::f64::consts::FRAC_PI_8).sin_cos(); d.deep(p[0] + a * NEAR * 0.99, p[1] + b * NEAR * 0.99, 99.0 - 90.0).is_some() });
    let dry: Vec<_> = spots.iter().filter(|p| d.dry(p[0], p[1], 99.0)).collect();
    assert!(dry.len() > 1000 && !dry.iter().any(|p| d.deep(p[0], p[1], 9.0).is_some() || round(p)));
    assert!(!spots.iter().any(|p| d.dry(p[0], p[1], 1.0)), "the sea may be anywhere low");
    d.by = Squares::default();
    assert!(with == ask(&d) && with.iter().filter(|v| v.is_some()).count() > 500);
}
#[test]
fn a_pond_and_a_stream() {
    let w = Waters::of(&Wet::read(&serde_json::json!({ "areas": [{ "ring": [[0, 0], [40, 0], [40, 40], [0, 40]], "z": 5 }], "lines": [{ "pts": [[100, 0, 1, 8], [200, 0, 2, 8]], "width_m": 3 }, { "culvert": true, "pts": [[0, 100, 1], [9, 100, 1]], "width_m": 3 }] })));
    assert_eq!(w.at(4.0, 20.0), Some(Water { y: 5.125, depth: 2.0, under: false }));
    assert_eq!(w.at(150.0, 0.0), Some(Water { y: 1.75, depth: 1.0, under: false }));
    assert!(w.at(150.0, 5.0).is_none() && w.at(5.0, 100.0).is_none() && w.at(-1.0, 20.0).is_none());
}
#[test]
fn a_lake_in_two_pieces_is_one() {
    let w = Wet::read(&serde_json::json!({ "areas": [{ "id": "a", "ring": [[0, 0], [2000, 0], [2000, 2000]], "z": 5, "area_m2": 2e6 }] }));
    assert_eq!(Wet::join([&w, &w].into_iter(), [100.0, -500.0], [200.0, 0.0]).ponds.len(), 1);
    assert!(Wet::join([&w].into_iter(), [100.0, 10.0], [200.0, 20.0]).ponds.is_empty());
    // and it is lower the farther it is from the map's middle
    assert!(w.ponds[0].at(2000.0, 2000.0) < w.ponds[0].at(0.0, 0.0) - 0.6);
}
#[test]
fn a_wetland_is_told_from_a_pond() {
    let w = Wet::read(&serde_json::json!({ "areas": [{ "kind": "wetland", "ring": [[0, 0], [9, 0], [9, 9]], "z": 5 }, { "kind": "pond", "ring": [[0, 0], [9, 0], [9, 9]], "z": 5 }, { "ring": [[0, 0], [9, 0], [9, 9]], "z": 5 }] }));
    assert_eq!(w.ponds.iter().map(|p| p.wetland).collect::<Vec<_>>(), [true, false, false]);
}
