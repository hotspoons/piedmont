//! Car parks: where the bays go, which of them are planted, which are kept for wheelchairs, and where the lamps stand
//! (`world/parkinglayout.ts`, the plan of `world/parking.ts`, `world/lotlamps.ts`). A lot is a module repeated: a row, an
//! aisle, a row, and the next row's back against this one's. The module is fitted to the lot as a whole, on one axis, and
//! of the places the first row could start the one is taken that holds the most bays round the ways already there.
//! It is worked out once for a lot, whole, and kept with it: so all tiles it lies on agree.
use crate::{files::breath, part::Part, plan::{area, from_ring, within, Building, Plan}};
use piedmont_core::Long;
use std::{collections::HashMap, ops::Deref, sync::{Arc, OnceLock}};

type P = [f64; 2];
/// m, `PARKING_*` of tuning.ts: how wide and how deep a bay is, and the aisle before it
pub const WIDE: f64 = 2.6;
pub const DEEP: f64 = 5.4;
const AISLE: f64 = 6.5;
/// m²: a smaller one has no bays, and only one as large as the second has islands
const LEAST: f64 = 400.0;
const PLANTED: f64 = 2500.0;
/// this much of it on a road, and it is that road
const OVERLAP: f64 = 0.35;
/// bays: fewer make no row; and from one island to the next
const RUN: usize = 3;
const EACH: f64 = 14.0;
/// m: in a lot at least so long there is a way out at both ends of a row
const THROUGH: f64 = 45.0;
/// m: how far a building is looked for from a bay
const DOOR: f64 = 31.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mark { Plain, Wheelchair, /** the strip beside one, where nobody parks */ Hatched }
/// `into`: from the aisle into it; `open`: no other bay is behind it; `door`: m to the nearest building, up to `DOOR`
#[derive(Clone, Copy, Debug)]
pub struct Bay { pub at: P, pub into: P, pub open: bool, pub door: f64, pub mark: Mark }
/// planted, and kerbed: its middle, and half of it along the row and across
#[derive(Clone, Copy, Debug)]
pub struct Isle { pub at: P, pub half: P, /** how high the tree on it is, if there is one */ pub tree: Option<f64> }
#[derive(Default, Debug)]
pub struct Layout { /** the way the rows run */ pub along: P, pub bays: Vec<Bay>, pub lines: Vec<[P; 2]>, pub isles: Vec<Isle>, /** where lamps stand, and the way their heads reach */ pub poles: Vec<(P, P)>, /** how full it is, 0 to 1 */ pub busy: f64, /** it lies on a road, and is that road */ pub road: bool }

/// Open ground that is paved. `poured`: in concrete.
#[derive(Default, Debug)]
pub struct Lot { pub ring: Vec<P>, pub holes: Vec<Vec<P>>, pub poured: bool, pub lo: P, pub hi: P, laid: OnceLock<Layout> }
impl Deref for Lot { type Target = [P]; fn deref(&self) -> &[P] { &self.ring } }
impl Lot {
    /// (a roof or a basement is not ground to pave)
    pub fn new(mut ring: Vec<P>, mut holes: Vec<Vec<P>>, kind: &str, surface: &str) -> Option<Lot> {
        if matches!(kind, "multi-storey" | "underground" | "rooftop") { return None }
        for r in holes.iter_mut().chain([&mut ring]) { if r.len() > 1 && r.first() == r.last() { r.pop(); } }
        holes.retain(|h| h.len() > 2);
        if ring.len() < 3 { return None }
        let of = |f: fn(f64, f64) -> f64| [0, 1].map(|i| ring.iter().map(|p| p[i]).reduce(f).unwrap());
        Some(Lot { lo: of(f64::min), hi: of(f64::max), poured: surface.contains("concrete") || surface.contains("paving_stones"), ring, holes, laid: OnceLock::new() })
    }
    pub fn near(&self, lo: P, hi: P, by: f64) -> bool { (0..2).all(|i| self.lo[i] < hi[i] + by && self.hi[i] > lo[i] - by) }
    pub fn has(&self, x: f64, z: f64) -> bool { x >= self.lo[0] && x <= self.hi[0] && z >= self.lo[1] && z <= self.hi[1] && within(&self.ring, x, z) && !self.holes.iter().any(|h| within(h, x, z)) }
    /// how it is laid out, once somebody has seen to that
    pub fn laid(&self) -> Option<&Layout> { self.laid.get() }
    pub fn weight(&self) -> usize { 160 + (self.ring.len() + self.holes.iter().map(Vec::len).sum::<usize>()) * 16 + self.laid.get().map_or(0, |l| l.bays.len() * 64 + l.lines.len() * 32 + l.isles.len() * 48) }
    /// a number of its own, 0 to 1, by where it is
    pub fn own(&self) -> f64 { hash(&format!("lot:{:.1},{:.1}", self.ring[0][0], self.ring[0][1])) }
}

/// `hash01` of visuals/pavement.ts: a stable 0 to 1 out of some words
pub fn hash(s: &str) -> f64 {
    let mut h = s.bytes().fold(2_166_136_261u32, |h, b| (h ^ u32::from(b)).wrapping_mul(16_777_619));
    h ^= h >> 15; h = h.wrapping_mul(2_246_822_519); h ^= h >> 13;
    f64::from(h) / 4_294_967_296.0
}

/// Lays out what lots there are between two corners, or near them. `parts`: a large map's pieces, for a lot that goes on past what `plan` knows of (`known`).
pub async fn lay(plan: &Plan, parts: &[Arc<Part>], lo: P, hi: P, known: [P; 2]) {
    for l in &plan.lots {
        if l.laid.get().is_some() || !l.near(lo, hi, 40.0) { continue }
        let whole = parts.is_empty() || (0..2).all(|i| l.lo[i] - 40.0 >= known[0][i] && l.hi[i] + 40.0 <= known[1][i]);
        let out = if whole { layout(l, plan).await } else { let more = Plan::join(parts, l.lo.map(|v| v - 40.0), l.hi.map(|v| v + 40.0)).await; layout(l, &more).await };
        // (somebody else may have been quicker, with the same)
        let _ = l.laid.set(out);
    }
}

/// m to the nearest building there is, up to `most`
struct Houses<'a>(Vec<(&'a Building, P, P)>);
impl Houses<'_> {
    fn far(&self, x: f64, z: f64, most: f64) -> f64 {
        self.0.iter().filter(|(_, lo, hi)| x > lo[0] - most && x < hi[0] + most && z > lo[1] - most && z < hi[1] + most).fold(most, |d, (b, ..)| if d <= 0.0 || within(&b.ring, x, z) { 0.0 } else { d.min(from_ring(&b.ring, x, z)) })
    }
}
/// what is known of each half metre of a lot
const IN: u8 = 1;
const OFF: u8 = 2;
const ROW: u8 = 4;
const WAY: u8 = 8;
const DOT: f64 = 0.5;
struct Dots { lo: P, w: usize, h: usize, at: Vec<u8> }
impl Dots {
    fn of(&self, x: f64, z: f64) -> u8 {
        let (i, k) = (((x - self.lo[0]) / DOT + 0.5).floor(), ((z - self.lo[1]) / DOT + 0.5).floor());
        if i < 0.0 || k < 0.0 || i >= self.w as f64 || k >= self.h as f64 { 0 } else { self.at[k as usize * self.w + i as usize] }
    }
    async fn new(l: &Lot, plan: &Plan, houses: &Houses<'_>, segs: &[(P, P, f64, bool)]) -> Dots {
        let [w, h] = [0, 1].map(|i| ((l.hi[i] - l.lo[i]) / DOT) as usize + 2);
        let mut d = Dots { lo: l.lo, w, h, at: vec![0; w * h] };
        // inside, a line at a time
        for k in 0..h {
            let z = l.lo[1] + k as f64 * DOT + 1e-7;
            let mut cuts: Vec<f64> = l.holes.iter().chain([&l.ring]).flat_map(|r| (0..r.len()).map(move |i| (r[i], r[(i + 1) % r.len()]))).filter(|(p, q)| (p[1] > z) != (q[1] > z)).map(|(p, q)| (q[0] - p[0]) * (z - p[1]) / (q[1] - p[1]) + p[0]).collect();
            cuts.sort_by(f64::total_cmp);
            for c in cuts.chunks_exact(2) { let of = |v: f64| (((v - l.lo[0]) / DOT).ceil().max(0.0) as usize).min(w); for i in of(c[0])..of(c[1]) { d.at[k * w + i] = IN } }
            if k % 64 == 63 { breath().await }
        }
        // where no bay may be for reasons outside the lot; most of it is nowhere near a street or a wall
        for k in (0..h).step_by(8) { for i in (0..w).step_by(8) {
            let mid = [l.lo[0] + (i as f64 + 3.5) * DOT, l.lo[1] + (k as f64 + 3.5) * DOT];
            let mine = |d: &Dots| (k..(k + 8).min(h)).any(|b| d.at[b * w + i..b * w + (i + 8).min(w)].iter().any(|v| *v > 0));
            if !mine(&d) || plan.kerb(mid[0], mid[1]).is_none_or(|e| e > 4.5) && houses.far(mid[0], mid[1], 4.5) >= 4.5 { continue }
            for b in k..(k + 8).min(h) { for a in i..(i + 8).min(w) {
                let (x, z) = (l.lo[0] + a as f64 * DOT, l.lo[1] + b as f64 * DOT);
                if d.at[b * w + a] > 0 && (plan.kerb(x, z).is_some_and(|e| e < 0.75) || houses.far(x, z, 1.0) < 1.0) { d.at[b * w + a] |= OFF }
            } }
            breath().await;
        } }
        for (n, (a, b, r, row)) in segs.iter().enumerate() {
            let e = [b[0] - a[0], b[1] - a[1]];
            let long = (e[0] * e[0] + e[1] * e[1]).max(1e-6);
            let of = |i: usize, n: usize| { let (x, y) = ((a[i].min(b[i]) - r - l.lo[i]) / DOT, (a[i].max(b[i]) + r - l.lo[i]) / DOT); (x.max(0.0) as usize)..((y.max(-1.0) + 1.0) as usize).min(n) };
            for k in of(1, h) { for i in of(0, w) {
                let v = [l.lo[0] + i as f64 * DOT - a[0], l.lo[1] + k as f64 * DOT - a[1]];
                let t = ((v[0] * e[0] + v[1] * e[1]) / long).clamp(0.0, 1.0);
                if (v[0] - e[0] * t).powi(2) + (v[1] - e[1] * t).powi(2) < r * r { d.at[k * w + i] |= if *row { ROW } else { WAY } }
            } }
            if n % 8 == 7 { breath().await }
        }
        d
    }
}

/// The way most of these lines run, read modulo a right angle: long sides decide. And how long they are together.
fn axis(lines: &[(P, P)]) -> (f64, f64) {
    let all: Vec<(f64, f64)> = lines.iter().map(|(p, q)| ((q[1] - p[1]).atan2(q[0] - p[0]), (q[0] - p[0]).long(q[1] - p[1]))).filter(|s| s.1 > 1e-6).collect();
    let (c, s) = all.iter().fold((0.0, 0.0), |(c, s), (a, n)| (c + n * n * (4.0 * a).cos(), s + n * n * (4.0 * a).sin()));
    let a = s.atan2(c) / 4.0;
    let (along, across) = all.iter().fold((0.0, 0.0), |(x, y), (b, n)| (x + n * (b - a).cos().abs(), y + n * (b - a).sin().abs()));
    (if along >= across { a } else { a + std::f64::consts::FRAC_PI_2 }, all.iter().map(|s| s.1).sum())
}

/// a row: where the side of it is that looks at the aisle, which way its bays point, and from which bay to which there are any
struct Row { v: f64, s: f64, runs: Vec<(usize, usize)> }
struct Fit { worth: f64, rows: Vec<Row>, u: P, from: f64, bays: usize }
/// `taken`: which of the marks of a place keep a bay from it
async fn fit(l: &Lot, base: f64, d: &Dots, taken: u8) -> Option<Fit> {
    let mut best: Option<Fit> = None;
    let pitch = 2.0 * DEEP + AISLE;
    for turn in [0.0, std::f64::consts::FRAC_PI_2] {
        let (uz, ux) = (base + turn).sin_cos();
        let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
        for p in &l.ring { for (i, v) in [p[0] * ux + p[1] * uz, p[1] * ux - p[0] * uz].into_iter().enumerate() { lo[i] = lo[i].min(v); hi[i] = hi[i].max(v) } }
        let at = |u: f64, v: f64| d.of(u * ux - v * uz, u * uz + v * ux);
        let free = |u: f64, v: f64| at(u, v) & (IN | taken) == IN;
        let open = |u: f64, v: f64| at(u, v) & IN > 0;
        let long = hi[0] - lo[0];
        let cols = (long / WIDE).floor() as usize;
        let from = lo[0] + (long - cols as f64 * WIDE) / 2.0;
        let u = |i: usize| from + i as f64 * WIDE;
        // against either side of the lot, and in steps between
        for q in 0..12 {
            let (mut rows, mut n) = (vec![], 0);
            let mut a = lo[1] - pitch + f64::from(q) * pitch / 12.0;
            while a < hi[1] {
                for s in [1.0, -1.0] {
                    let v = if s > 0.0 { a + AISLE } else { a };
                    if if s > 0.0 { v + DEEP < lo[1] || v > hi[1] } else { v < lo[1] || v - DEEP > hi[1] } { continue }
                    let ok: Vec<bool> = (0..cols).map(|i| { let l = u(i); open(l + WIDE / 2.0, v - s * AISLE * 0.8) && [l + 0.15, l + WIDE / 2.0, l + WIDE - 0.15].iter().all(|u| free(*u, v + s * 0.2) && free(*u, v + s * (DEEP - 0.1)) && free(*u, v + s * DEEP / 2.0)) }).collect();
                    let (mut runs, mut i) = (vec![], 0);
                    while i < cols {
                        if !ok[i] { i += 1; continue }
                        let j = (i..cols).find(|j| !ok[*j]).unwrap_or(cols);
                        let (mut from, mut to) = (i, j);
                        // somewhere to turn out of the aisle, at the ends of a row in a lot with room for it
                        if long > THROUGH && !free(u(i) - AISLE * 0.75, v - s * AISLE / 2.0) && open(u(i) + WIDE, v + s * (DEEP + AISLE * 0.5)) { from += 2 }
                        if long > THROUGH && !free(u(j) + AISLE * 0.75, v - s * AISLE / 2.0) && open(u(j) - WIDE, v + s * (DEEP + AISLE * 0.5)) { to -= 2.min(to) }
                        if to >= from + RUN { runs.push((from, to)); n += to - from }
                        i = j;
                    }
                    if !runs.is_empty() { rows.push(Row { v, s, runs }) }
                }
                a += pitch;
            }
            breath().await;
            // rows along the long side are what a lot has; across it only where that holds clearly more
            let worth = n as f64 * if turn > 0.0 { 1.0 } else { 1.15 };
            if best.as_ref().is_none_or(|b| worth > b.worth) { best = Some(Fit { worth, rows, u: [ux, uz], from, bays: n }) }
        }
    }
    best.filter(|b| !b.rows.is_empty())
}

async fn layout(l: &Lot, plan: &Plan) -> Layout {
    let size = l.hi[0] - l.lo[0];
    let step = (size.long(l.hi[1] - l.lo[1]) / 12.0).clamp(2.0, 12.0);
    let (mut all, mut on) = (0, 0);
    let mut x = l.lo[0];
    while x <= l.hi[0] { let mut z = l.lo[1]; while z <= l.hi[1] { if within(&l.ring, x, z) { all += 1; on += usize::from(plan.kerb(x, z).is_some_and(|e| e < 0.0)) } z += step } breath().await; x += step }
    if all >= 4 && on as f64 > OVERLAP * all as f64 { return Layout { road: true, ..Layout::default() } }
    let much = area(&l.ring).abs();
    let edges: Vec<(P, P)> = (0..l.ring.len()).map(|i| (l.ring[i], l.ring[(i + 1) % l.ring.len()])).collect();
    let (rim, _) = axis(&edges);
    if much < LEAST { return Layout { along: [rim.cos(), rim.sin()], ..Layout::default() } }

    let boxed = |b: &Building| (0..2).map(|i| b.ring.iter().fold((f64::MAX, f64::MIN), |(a, c), p| (a.min(p[i]), c.max(p[i])))).collect::<Vec<_>>();
    let mut houses = Houses(vec![]);
    for (i, b) in plan.buildings.iter().enumerate() {
        if i % 256 == 255 { breath().await }
        if (0..2).any(|i| b.mid[i] < l.lo[i] - 300.0 || b.mid[i] > l.hi[i] + 300.0) { continue }
        let e = boxed(b);
        if (0..2).all(|i| e[i].0 < l.hi[i] + DOOR && e[i].1 > l.lo[i] - DOOR) { houses.0.push((b, [e[0].0, e[1].0], [e[0].1, e[1].1])) }
    }
    // the ways that the map has through it: where the rows leave them be, they are its aisles
    let mut segs: Vec<(P, P, f64, bool)> = vec![];
    for (i, w) in plan.paths.iter().enumerate() {
        if i % 64 == 63 { breath().await }
        if matches!(w.name.as_str(), "driveway" | "alley" | "") || !w.line.iter().any(|p| (0..2).all(|i| p[i] > l.lo[i] - 30.0 && p[i] < l.hi[i] + 30.0)) { continue }
        for s in w.line.windows(2) { let m = [(s[0][0] + s[1][0]) / 2.0, (s[0][1] + s[1][1]) / 2.0]; if [m, s[0], s[1]].iter().any(|p| within(&l.ring, p[0], p[1])) { segs.push((s[0], s[1], w.half - 0.3, w.name == "parking_aisle")) } }
    }
    let (way, long) = axis(&segs.iter().map(|s| (s.0, s.1)).collect::<Vec<_>>());
    let base = if long > 60.0 { way } else { rim };
    let dots = Dots::new(l, plan, &houses, &segs).await;
    // Ways that agree with no module would leave half the lot bare; then the lot's own rows make the aisles.
    let free = if segs.is_empty() { None } else { fit(l, base, &dots, OFF).await };
    let mut plan_ = fit(l, base, &dots, OFF | ROW | WAY).await;
    let few = |p: &Option<Fit>| free.as_ref().is_some_and(|f| (p.as_ref().map_or(0, |p| p.bays) as f64) < 0.65 * f.bays as f64);
    if few(&plan_) { plan_ = fit(l, base, &dots, OFF | WAY).await; if few(&plan_) { plan_ = free } }
    drop(dots);
    let Some(f) = plan_ else { return Layout { along: [rim.cos(), rim.sin()], ..Layout::default() } };
    let mut out = draw(&f, much >= PLANTED, &houses).await;
    let mid = [0, 1].map(|i| l.ring.iter().map(|p| p[i]).sum::<f64>() / l.ring.len() as f64);
    out.busy = 0.22 + 0.4 * hash(&format!("busy:{:.0},{:.0}", mid[0], mid[1]));
    let clear = |p: P| plan.kerb(p[0], p[1]).is_none_or(|e| e > 1.0) && houses.far(p[0], p[1], 1.2) >= 1.2;
    let has = poles(&mut out, clear);
    for (i, s) in out.isles.iter_mut().enumerate() { let h = hash(&format!("isle:{:.1},{:.1}", s.at[0], s.at[1])); if h < 0.55 && !has.contains(&i) { s.tree = Some(5.0 + h * 6.0) } }
    out
}
async fn draw(f: &Fit, planted: bool, houses: &Houses<'_>) -> Layout {
    let [ux, uz] = f.u;
    let at = |u: f64, v: f64| [u * ux - v * uz, u * uz + v * ux];
    let col = |i: usize| f.from + i as f64 * WIDE;
    let mut out = Layout { along: f.u, ..Layout::default() };
    for r in &f.rows {
        let back = r.v + r.s * DEEP;
        let twin = f.rows.iter().find(|q| q.s == -r.s && (q.v + q.s * DEEP - back).abs() < 0.2);
        let behind = |i: usize| twin.is_some_and(|t| t.runs.iter().any(|(a, b)| i >= *a && i < *b));
        for &(from, to) in &r.runs {
            // planted at its ends, and in the middle of a long row
            let mut isle = vec![];
            if planted && to - from >= 8 { let parts = ((to - from) as f64 / EACH).round(); isle = vec![from, to - 1]; for k in 1..parts as usize { isle.push(from + ((to - from - 1) as f64 * k as f64 / parts).round() as usize) } }
            for i in from..to {
                let l = col(i);
                if isle.contains(&i) { out.isles.push(Isle { at: at(l + WIDE / 2.0, r.v + r.s * (DEEP / 2.0 + 0.2)), half: [WIDE / 2.0 - 0.2, DEEP / 2.0 - 0.2], tree: None }); continue }
                let p = at(l + WIDE / 2.0, r.v + r.s * DEEP / 2.0);
                out.bays.push(Bay { at: p, into: [-uz * r.s, ux * r.s], open: !behind(i), door: houses.far(p[0], p[1], DOOR), mark: Mark::Plain });
                out.lines.push([at(l, r.v), at(l, back)]);
                if i + 1 == to || isle.contains(&(i + 1)) { out.lines.push([at(l + WIDE, r.v), at(l + WIDE, back)]) }
                if r.s > 0.0 && behind(i) { out.lines.push([at(l, back), at(l + WIDE, back)]) }
            }
            breath().await;
        }
    }
    // by the door, one in twenty-five is kept for a wheelchair, each with the strip beside it
    let n = out.bays.len();
    if n >= 8 {
        let want = n.div_ceil(25).min(8) * 2;
        let from = [6.0, 12.0, 20.0, DOOR].iter().find_map(|d| out.bays.iter().position(|b| b.door < *d)).unwrap_or(0);
        for (k, b) in out.bays[from..].iter_mut().take(want).enumerate() { b.mark = if k % 2 == 0 { Mark::Wheelchair } else { Mark::Hatched } }
    }
    out
}
/// Lamps on the islands first, then between the noses of two rows; which islands have one.
fn poles(l: &mut Layout, clear: impl Fn(P) -> bool) -> Vec<usize> {
    const REACH: f64 = 24.0;
    const APART: f64 = 26.0;
    let (mut out, mut has): (Vec<(P, P)>, _) = (vec![], vec![]);
    if l.bays.len() < 10 { return has }
    let across = [-l.along[1], l.along[0]];
    let near = |out: &[(P, P)], p: P, r: f64| out.iter().any(|o| (o.0[0] - p[0]).long(o.0[1] - p[1]) < r);
    for (i, s) in l.isles.iter().enumerate() { if !near(&out, s.at, APART) && clear(s.at) { out.push((s.at, across)); has.push(i) } }
    for b in &l.bays {
        if near(&out, b.at, REACH) { continue }
        let p = [0, 1].map(|i| b.at[i] + b.into[i] * DEEP / 2.0 + l.along[i] * WIDE / 2.0);
        if !near(&out, p, APART * 0.8) && clear(p) { out.push((p, across)) }
    }
    l.poles = out;
    has
}

/// Lots by squares, for whoever asks what is under a wheel.
#[derive(Default)]
pub struct Paved(HashMap<(i32, i32), Vec<Arc<Lot>>>);
const SQUARE: f64 = 64.0;
impl Paved {
    pub fn of(lots: &[Arc<Lot>], lo: P, hi: P) -> Paved {
        let c = |v: f64| (v / SQUARE).floor() as i32;
        let mut m: HashMap<_, Vec<_>> = HashMap::new();
        for l in lots { for x in c(l.lo[0].max(lo[0]))..=c(l.hi[0].min(hi[0])) { for z in c(l.lo[1].max(lo[1]))..=c(l.hi[1].min(hi[1])) { m.entry((x, z)).or_default().push(l.clone()) } } }
        Paved(m)
    }
    pub fn has(&self, x: f64, z: f64) -> bool { self.0.get(&((x / SQUARE).floor() as i32, (z / SQUARE).floor() as i32)).is_some_and(|l| l.iter().any(|l| l.has(x, z))) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::files::Work;
    fn laid(m: serde_json::Value) -> Arc<Lot> {
        let p = Plan::read(&m);
        Work::new(None, move |_| async move { lay(&p, &[], [-500.0; 2], [500.0; 2], [[f64::MIN; 2], [f64::MAX; 2]]).await; p.lots[0].clone() }).make(Ok(vec![])).finish()
    }
    fn lot(w: f64, h: f64) -> serde_json::Value { serde_json::json!([[0, 0], [w, 0], [w, h], [0, h]]) }
    #[test]
    fn a_lot_is_filled_with_rows() {
        let l = laid(serde_json::json!({ "parking": [{ "kind": "surface", "ring": lot(100.0, 60.0) }], "buildings": [{ "ring": [[0, 62], [100, 62], [100, 90], [0, 90]], "height_m": 6, "area_m2": 2800 }] }));
        let p = l.laid().unwrap();
        // (some 28 m² of a lot to a bay is what is built)
        assert!(p.bays.len() > 120 && p.bays.len() < 260, "{}", p.bays.len());
        assert!(p.isles.len() >= 8 && p.poles.len() >= 4);
        assert!(p.bays.iter().all(|b| l.has(b.at[0], b.at[1])));
        for (i, a) in p.bays.iter().enumerate() { for b in &p.bays[..i] { assert!((a.at[0] - b.at[0]).long(a.at[1] - b.at[1]) > WIDE - 0.01) } }
        // those for wheelchairs are by the wall
        let kept: Vec<_> = p.bays.iter().filter(|b| b.mark == Mark::Wheelchair).collect();
        assert!(!kept.is_empty() && kept.iter().all(|b| b.door < 12.0));
    }
    #[test]
    fn a_way_through_it_is_kept_clear() {
        let l = laid(serde_json::json!({ "parking": [{ "kind": "surface", "ring": lot(80.0, 40.0) }], "driveways": [{ "service": "service", "width_m": 5, "coords": [[40, -20, 0], [40, 60, 0]] }] }));
        let p = l.laid().unwrap();
        assert!(p.bays.len() > 40 && p.bays.iter().all(|b| (b.at[0] - 40.0).abs() > 2.6), "{}", p.bays.len());
    }
    #[test]
    fn what_is_no_ground_or_is_a_road_has_none() {
        assert!(Plan::read(&serde_json::json!({ "parking": [{ "kind": "multi-storey", "ring": lot(100.0, 60.0) }] })).lots.is_empty());
        let l = laid(serde_json::json!({ "parking": [{ "kind": "surface", "ring": lot(100.0, 10.0) }], "branches": [{ "id": "a", "highway": "primary", "lanes": 4, "coords": [[-50, 5, 0], [150, 5, 0]] }] }));
        assert!(l.laid().unwrap().road);
        assert_eq!(hash("lot:1.0,2.0"), hash("lot:1.0,2.0"));
    }
}
