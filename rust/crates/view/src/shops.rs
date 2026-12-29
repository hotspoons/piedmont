//! The suburban row of shops (`world/stripmall.ts`): one floor and one roof line, whatever the hill behind it does. Where
//! the ground falls away under the low end the walk stays level and ends in a low wall. Many of them have a shingled roof
//! along the front with gables in it, siding over a white band with shallow arches, brick piers, and a covered walk with
//! the glass set back behind it. In the web game's frame: x east, y NORTH, z up. All that varies comes from where it stands.
use crate::{building::*, drives::{floor, Garage, Town}, house::{Build, Detail}};
use piedmont_core::Long;
use piedmont_engine::plan::{area as signed, Building};

/// A footprint by its front: `u` runs along it, left to right as read from the street, `n` out of it; how long it is and how deep.
#[derive(Clone, Copy, Debug)]
pub struct Front { pub o: P, pub u: P, pub n: P, pub l: f64, pub d: f64 }
impl Front {
    /// the long side that looks at the street; `yaw`: of the long axis, degrees from east
    fn of(ring: &[P], yaw: f64, street: Option<P>) -> Self {
        let (s, c) = yaw.to_radians().sin_cos();
        let mut u = [c, s];
        let m = [0, 1].map(|i| ring.iter().map(|p| p[i]).sum::<f64>() / ring.len() as f64);
        let mut n = [u[1], -u[0]];
        if street.is_some_and(|s| (s[0] - m[0]) * n[0] + (s[1] - m[1]) * n[1] < 0.0) { u = u.map(|v| -v); n = n.map(|v| -v) }
        let of = |d: P, f: fn(f64, f64) -> f64| ring.iter().map(|p| p[0] * d[0] + p[1] * d[1]).reduce(f).unwrap_or(0.0);
        let (u0, u1, v0, v1) = (of(u, f64::min), of(u, f64::max), of(n, f64::min), of(n, f64::max));
        Front { o: [u[0] * u0 + n[0] * v1, u[1] * u0 + n[1] * v1], u, n, l: u1 - u0, d: v1 - v0 }
    }
    pub fn at(&self, s: f64, out: f64) -> P { [0, 1].map(|i| self.o[i] + self.u[i] * s + self.n[i] * out) }
    /// how far out of the front a place is, and how far along it
    fn out(&self, p: P) -> f64 { (p[0] - self.o[0]) * self.n[0] + (p[1] - self.o[1]) * self.n[1] }
    /// the highest and the lowest ground along it, so far out
    fn ground(&self, ground: Ground, outs: &[f64]) -> Option<P> {
        let n = (self.l / 2.5).ceil().max(2.0);
        (0..=n as usize).flat_map(|i| outs.iter().map(move |o| (i, *o))).filter_map(|(i, o)| { let p = self.at(self.l * i as f64 / n, o); ground(p[0], p[1]) }).fold(None, |a: Option<P>, g| Some(a.map_or([g, g], |[h, l]| [h.max(g), l.min(g)])))
    }
}
/// the part of a ring where `side` is not more than nothing
fn clip(ring: &[P], side: impl Fn(P) -> f64) -> Vec<P> {
    let mut out: Vec<P> = vec![];
    for (i, a) in ring.iter().enumerate() {
        let b = ring[(i + 1) % ring.len()];
        let (da, db) = (side(*a), side(b));
        if da <= 0.0 { out.push(*a) }
        if (da < 0.0) != (db < 0.0) && (da - db).abs() > 1e-9 && da != 0.0 && db != 0.0 { let t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]) }
    }
    (0..out.len()).filter(|i| { let (p, q) = (out[*i], out[(i + 1) % out.len()]); (p[0] - q[0]).long(p[1] - q[1]) > 0.02 }).map(|i| out[i]).collect()
}

/// how far the ground may fall along a row before it is no longer one floor with a low wall at its end
const FALL: f64 = 2.2;
/// how far back the glass stands under the roof, and how far the walk runs out past it
const WALK_IN: f64 = 2.4;
const WALK_OUT: f64 = 1.6;
const KERB: f64 = 0.14;
const CLEAR: f64 = 2.85;
const TRIM: f64 = 0.42;
const FASCIA: f64 = 1.2;
const EAVE: f64 = 0.45;
const PITCH: f64 = 0.62;
const GABLE_OUT: f64 = 0.2;
const SIDINGS: [S; 6] = [[0.80, 0.72, 0.58], [0.86, 0.82, 0.72], [0.70, 0.72, 0.70], [0.74, 0.66, 0.55], [0.62, 0.68, 0.72], [0.88, 0.86, 0.82]];
const BRICKS: [S; 4] = [[0.62, 0.38, 0.30], [0.55, 0.32, 0.26], [0.68, 0.47, 0.36], [0.50, 0.30, 0.26]];
const ROOFS: [S; 4] = [[0.34, 0.27, 0.23], [0.30, 0.28, 0.27], [0.40, 0.31, 0.25], [0.27, 0.30, 0.30]];
const WHITE: S = [0.88, 0.88, 0.85];
const CONCRETE: S = [0.70, 0.68, 0.64];
const IRON: S = [0.13, 0.13, 0.14];
/// a drop off the walk's edge that is a wall and no longer a kerb, and one that wants a rail
const WALL: f64 = 0.6;
const RAIL: f64 = 0.75;
/// m2 of floor to one of ground (`Plan::density`): from here on a row of shops is one of a town's streets, with a parapet and a cornice, and none under shingles and gables
const TOWN: f64 = 0.9;
fn frac(x: f64) -> f64 { x - x.floor() }

/// The shingled kind. `walk`: its top; `soffit`: the underside of the covered walk; `gables`: their middles; `units`: where one shop ends and the next begins; `low`: along the walk's edge, and the ground there
#[derive(Clone, Debug)]
pub struct Village { pub f: Front, pub walk: f64, pub soffit: f64, pub eave: f64, rise: f64, pub gables: Vec<f64>, pub half: f64, units: Vec<f64>, low: Vec<P>, pub foot: f64, arched: bool, round: bool, pub siding: S, brick: S, roof: S, pub seed: f64, ring: Vec<P> }
/// a row of shops: how it stands, and what it is; `Town`: a plain one with a cornice
pub enum Row { Village(Box<Village>), Plain(Stand), Town(Stand) }

/// Is a building a row of shops, and which kind? None: it is not one, or its hill is too much for one.
pub fn row(b: &Building, i: usize, town: &Town, ground: Ground) -> Option<Row> {
    let (rect, height) = (b.rect?, b.height.max(2.4));
    if !(380.0..6000.0).contains(&b.area) || height >= 9.5 || b.ring.len() < 3 { return None }
    let ring = ccw(&b.ring.iter().map(|p| [p[0], -p[1]]).collect::<Vec<_>>());
    let seed = hash2(ring[0][0], ring[0][1]);
    if style_of(b, seed) != RETAIL { return None }
    let f = Front::of(&ring, rect[2], town.lane([b.mid[0], -b.mid[1]], 200.0));
    if f.l < 26.0 || !(9.0..=40.0).contains(&f.d) || f.l / f.d < 1.6 || signed(&ring).abs() <= 0.72 * f.l * f.d || town.attached(i) { return None }
    let shingled = match (b.tag("roof:shape"), b.roof) {
        ("", _) if ["supermarket", "warehouse", "industrial"].iter().any(|w| b.tag("building").contains(w)) || ["supermarket", "doityourself", "furniture", "wholesale"].iter().any(|w| b.tag("shop").contains(w)) => false,
        ("", 0) => frac(seed * 17.31) < 0.62,
        ("", r) => r != 1,
        (r, _) => r != "flat",
    };
    // (the web game has shingles there as well)
    let dense = b.tag("roof:shape").is_empty() && town.plan.density(b.mid[0], b.mid[1]) >= TOWN;
    if let Some(v) = (shingled && !dense).then(|| village(&ring, f, height, ground, seed)).flatten() { return Some(Row::Village(Box::new(v))) }
    let ([hi, lo], s) = (f.ground(ground, &[0.6])?, footing(&ring, ground, height, false)?);
    if hi - lo > FALL { return None }
    let base = hi + 0.1;
    let stand = Stand { base, foot: s.foot.min(base - 0.6), height: (s.base + s.height - base).max(3.0), grounds: s.grounds };
    Some(if dense { Row::Town(stand) } else { Row::Plain(stand) })
}
impl Build {
    /// The plan's `i`th building as it stands in its town: a row of shops, or by itself. The same corners in the same order whoever asks.
    pub fn stands(&mut self, b: &Building, i: usize, town: &Town, ground: Ground, detail: Detail) -> Option<Row> {
        let row = row(b, i, town, ground);
        let first = self.v.len();
        match &row {
            Some(Row::Village(v)) => v.build(self, detail == Detail::Whole),
            Some(Row::Plain(s)) => self.raise(b, ground, None, None, detail, Some(s.clone())),
            Some(Row::Town(s)) => {
                self.raise(b, ground, None, None, detail, Some(s.clone()));
                if detail == Detail::Whole { self.cornice(b, s) }
            }
            None => {
                let (street, garage) = if detail == Detail::Whole { let h = town.house(i); (h.street, h.garage.map(|g| Garage { z: floor(&b.ring.iter().map(|p| [p[0], -p[1]]).collect::<Vec<_>>(), &g, ground), ..g })) } else { (None, None) };
                self.building(b, ground, street, garage, detail)
            }
        }
        self.kept(first, b, town);
        row
    }
    /// A cornice round the top of a street's row, and a thinner moulding under it where the wall is high enough to have room for that over the names.
    fn cornice(&mut self, b: &Building, s: &Stand) {
        let (ring, top) = (ccw(&b.ring.iter().map(|p| [p[0], -p[1]]).collect::<Vec<_>>()), s.base + s.height);
        let stone = [[0.80, 0.77, 0.70], [0.66, 0.63, 0.57], [0.86, 0.85, 0.81], [0.42, 0.33, 0.28]][(frac(hash2(ring[0][0], ring[0][1]) * 13.7) * 4.0) as usize % 4];
        if s.height > 5.2 { self.band(&ring, 0.42, [top - 0.75, top - 0.05], stone); self.band(&ring, 0.14, [top - 1.05, top - 0.92], stone) } else { self.band(&ring, 0.3, [top - 0.3, top + 0.12], stone) }
    }
    /// says of all corners from `first` on how well the building they are of is kept: in the tint's fourth number, where 255 is that nobody said
    pub fn kept(&mut self, first: usize, b: &Building, town: &Town) {
        let k = (town.kept.at(&town.plan, b.mid[0], b.mid[1]) * 254.0).round() as u8;
        for v in &mut self.v[first..] { v.tint[3] = k }
    }
}
fn village(ring: &[P], f: Front, height: f64, ground: Ground, seed: f64) -> Option<Village> {
    let [hi, lo] = f.ground(ground, &[WALK_OUT, 0.4, -1.0, -WALK_IN])?;
    if hi - lo > FALL { return None }
    let foot = ring.iter().filter_map(|p| ground(p[0], p[1])).fold(lo, f64::min);
    let walk = hi + KERB;
    let piers = (f.l / (5.2 + 1.8 * frac(seed * 5.77))).round().max(3.0);
    let units: Vec<f64> = (0..=piers as usize).map(|i| f.l * i as f64 / piers).collect();
    let low = units.iter().map(|s| { let p = f.at(*s, WALK_OUT); [*s, ground(p[0], p[1]).unwrap_or(lo)] }).collect();
    let rise = (height - CLEAR - TRIM - FASCIA + 0.9).clamp(2.1, 3.1).min(f.d * 0.3);
    let wide = ((2.0 * rise) / (0.66 + 0.16 * frac(seed * 3.1))).clamp(6.2, 9.5);
    let soffit = walk + CLEAR;
    // a gable over each end of the row, and between them every thirty metres or so
    let (half, n) = (wide / 2.0 + 0.3, (f.l / (24.0 + 9.0 * frac(seed * 11.3))).round().max(1.0));
    let want: Vec<f64> = if f.l > wide * 2.6 { (0..=n as usize).map(|i| half + (f.l - 2.0 * half) * i as f64 / n).collect() } else { vec![f.l / 2.0] };
    let mut gables: Vec<f64> = vec![];
    for s in want { if gables.iter().all(|g| (g - s).abs() > wide + 2.0) { gables.push(s) } }
    let pick = |l: &[S], k: f64| l[(frac(seed * k) * l.len() as f64) as usize % l.len()];
    Some(Village { f, walk, soffit, eave: soffit + TRIM + FASCIA, rise, gables, half: wide / 2.0, units, low, foot: foot - 0.6, arched: frac(seed * 7.7) < 0.7, round: frac(seed * 23.9) < 0.65, siding: pick(&SIDINGS, 41.3), brick: pick(&BRICKS, 67.1), roof: pick(&ROOFS, 97.7), seed, ring: ring.to_vec() })
}

const LAP: f64 = 8.0;
const SHINGLE: f64 = 10.0;
/// What a face is covered with: the numbers of its kind, what is measured along it (a place, a way, and how much more), and how wide and high its wall is and where that begins
#[derive(Clone, Copy)]
struct On { kind: [f64; 4], along: (P, P, f64), wide: f64, high: f64, base: f64 }
/// draws one; places are given along the front, out of it, and up
struct Hand<'a> { b: &'a mut Build, v: &'a Village }
impl Hand<'_> {
    fn p(&self, s: f64, out: f64, z: f64) -> S { let q = self.v.f.at(s, out); [q[0], q[1], z] }
    /// a flat piece, turned to look along `n`: along the front, out of it, up
    fn face(&mut self, at: &[S], n: S, tint: S, on: Option<On>) { let q: Vec<S> = at.iter().map(|p| self.p(p[0], p[1], p[2])).collect(); let (u, o) = (self.v.f.u, self.v.f.n); self.lay(q, [u[0] * n[0] + o[0] * n[1], u[1] * n[0] + o[1] * n[1], n[2]], tint, on) }
    fn lay(&mut self, mut q: Vec<S>, n: S, tint: S, on: Option<On>) {
        let (a, b) = ([0, 1, 2].map(|i| q[1][i] - q[0][i]), [0, 1, 2].map(|i| q[2][i] - q[0][i]));
        if (a[1] * b[2] - a[2] * b[1]) * n[0] + (a[2] * b[0] - a[0] * b[2]) * n[1] + (a[0] * b[1] - a[1] * b[0]) * n[2] < 0.0 { q.reverse() }
        let Some(on) = on else { return self.b.plain(&q, tint) };
        self.b.face(&q, tint, |i| ([(q[i][0] - on.along.0[0]) * on.along.1[0] + (q[i][1] - on.along.0[1]) * on.along.1[1] + on.along.2, on.wide, on.high, on.base], on.kind, [-1e4, 0.0]));
    }
    fn lap(&self, along: bool) -> Option<On> { let f = &self.v.f; Some(On { kind: [LAP, self.v.seed, 1.0, 0.0], along: (f.o, if along { f.u } else { f.n }, 200.0), wide: 1.0, high: 0.0, base: self.v.foot }) }
    #[allow(clippy::too_many_arguments)]
    fn block(&mut self, s: P, o: P, z: P, tint: S, lapped: bool) {
        let (u, w) = if lapped { (self.lap(true), self.lap(false)) } else { (None, None) };
        let ([a, b], [i, x], [lo, hi]) = (s, o, z);
        self.face(&[[a, x, lo], [b, x, lo], [b, x, hi], [a, x, hi]], OUT, tint, u);
        self.face(&[[a, i, lo], [b, i, lo], [b, i, hi], [a, i, hi]], BACK, tint, u);
        self.face(&[[a, i, lo], [a, x, lo], [a, x, hi], [a, i, hi]], LEFT, tint, w);
        self.face(&[[b, i, lo], [b, x, lo], [b, x, hi], [b, i, hi]], RIGHT, tint, w);
        self.face(&[[a, i, hi], [b, i, hi], [b, x, hi], [a, x, hi]], UP, tint, None);
        self.face(&[[a, i, lo], [b, i, lo], [b, x, lo], [a, x, lo]], DOWN, tint, None);
    }
}
const OUT: S = [0.0, 1.0, 0.0];
const BACK: S = [0.0, -1.0, 0.0];
const LEFT: S = [-1.0, 0.0, 0.0];
const RIGHT: S = [1.0, 0.0, 0.0];
const UP: S = [0.0, 0.0, 1.0];
const DOWN: S = [0.0, 0.0, -1.0];

impl Village {
    /// The siding a name is on, at a place along the front: how far out it stands, and what its covering is measured by there
    pub fn siding_at(&self, s: f64) -> (f64, [f64; 4]) {
        match self.gables.iter().find(|g| (*g - s).abs() < self.half) {
            Some(g) => (GABLE_OUT, [s - (g - self.half), 2.0 * self.half, self.eave - self.soffit - TRIM, self.foot]),
            None => (0.0, [s, self.f.l, FASCIA, self.foot]),
        }
    }
    /// where along the front the siding is one flat face: each gable, and what is between them clear of their roofs
    pub fn faces(&self) -> Vec<P> {
        let (mut all, mut from) = (vec![], 0.0);
        for g in &self.gables { all.extend([[from, g - self.half - 0.35], [g - self.half, g + self.half]]); from = g + self.half + 0.35 }
        all.push([from, self.f.l]);
        all.retain(|f| f[1] - f[0] > 1.0);
        all
    }
    /// `whole`: with its rails, its arches and the windows in its gables
    pub fn build(&self, b: &mut Build, whole: bool) {
        let mut d = Hand { b, v: self };
        let (f, seed, top, l) = (&self.f, self.seed, self.walk, self.f.l);
        let (soffit, eave, rise) = (self.soffit, self.eave, self.rise);
        let (lap, side) = (d.lap(true), d.lap(false));
        // the walk: one level slab a kerb's height over the lot, and a wall where the lot falls away from it
        d.face(&[[0.0, -WALK_IN, top], [l, -WALK_IN, top], [l, WALK_OUT, top], [0.0, WALK_OUT, top]], UP, CONCRETE, None);
        for w in self.low.windows(2) {
            let ([s0, g0], [s1, g1]) = (w[0], w[1]);
            let drop = top - g0.min(g1);
            let wall = drop > WALL;
            d.face(&[[s0, WALK_OUT, g0 - 0.4], [s1, WALK_OUT, g1 - 0.4], [s1, WALK_OUT, top], [s0, WALK_OUT, top]], OUT, if wall { self.brick } else { CONCRETE }, lap.filter(|_| wall));
            if !whole { continue }
            if wall { d.block([s0, s1], [WALK_OUT - 0.3, WALK_OUT + 0.05], [top - 0.02, top + 0.08], CONCRETE, false) }
            if drop > RAIL {
                for z in [0.5, 1.0] { d.block([s0, s1], [WALK_OUT - 0.17, WALK_OUT - 0.12], [top + z, top + z + 0.05], IRON, false) }
                let n = ((s1 - s0) / 1.8).round().max(1.0);
                for k in 0..=n as usize { let s = (s0 + (s1 - s0) * k as f64 / n).clamp(s0 + 0.03, s1 - 0.03); d.block([s - 0.025, s + 0.025], [WALK_OUT - 0.17, WALK_OUT - 0.12], [top, top + 1.05], IRON, false) }
            }
        }
        for (s, g, n) in [(0.0, self.low[0][1], LEFT), (l, self.low[self.low.len() - 1][1], RIGHT)] {
            let wall = top - g > WALL;
            d.face(&[[s, -WALK_IN, g - 0.4], [s, WALK_OUT, g - 0.4], [s, WALK_OUT, top], [s, -WALK_IN, top]], n, if wall { self.brick } else { CONCRETE }, side.filter(|_| wall));
        }
        let run = rise / PITCH;
        let (ridge, deck, back) = (eave + rise, eave + 0.25, EAVE - 2.0 * run);
        // the shops: brick and glass on one floor, all their heads in one line
        for (i, w) in self.units.windows(2).enumerate() {
            let (wide, high) = (w[1] - w[0], soffit - 0.3 - top + 1.05);
            let on = On { kind: [f64::from(RETAIL), frac(seed + i as f64 * 0.137), high, 3.8], along: (f.at(w[0], 0.0), f.u, 0.0), wide, high, base: top };
            d.face(&[[w[0], -WALK_IN, top - 0.2], [w[1], -WALK_IN, top - 0.2], [w[1], -WALK_IN, soffit], [w[0], -WALK_IN, soffit]], OUT, self.brick, Some(on));
        }
        d.face(&[[0.0, -WALK_IN, soffit], [l, -WALK_IN, soffit], [l, 0.0, soffit], [0.0, 0.0, soffit]], DOWN, WHITE, None);
        // the piers, from the walk to the band
        let n = self.units.len() - 1;
        let piers: Vec<f64> = self.units.iter().enumerate().map(|(i, s)| if i == 0 { s + 0.3 } else if i == n { s - 0.3 } else { *s }).collect();
        for s in &piers {
            d.block([s - 0.27, s + 0.27], [-0.62, -0.08], [top - 0.3, soffit], self.brick, true);
            if whole { d.block([s - 0.33, s + 0.33], [-0.68, -0.02], [soffit - 0.2, soffit], WHITE, false) }
        }
        // the white band over them, with a shallow arch between each pair
        d.block([0.0, l], [-0.68, 0.05], [soffit, soffit + TRIM], WHITE, false);
        if whole { for w in piers.windows(2) {
            let (a, c, n) = (w[0] + 0.27, w[1] - 0.27, if self.arched { 8 } else { 1 });
            let drop = |t: f64| if self.arched { 0.06 + 0.42 * (2.0 * t - 1.0).powi(2) } else { 0.24 };
            for k in 0..n {
                let (t0, t1) = (f64::from(k) / f64::from(n), f64::from(k + 1) / f64::from(n));
                let (s0, s1, lo0, lo1) = (a + (c - a) * t0, a + (c - a) * t1, soffit - drop(t0), soffit - drop(t1));
                d.face(&[[s0, 0.0, lo0], [s1, 0.0, lo1], [s1, 0.0, soffit], [s0, 0.0, soffit]], OUT, WHITE, None);
                d.face(&[[s0, -0.14, lo0], [s1, -0.14, lo1], [s1, 0.0, lo1], [s0, 0.0, lo0]], DOWN, WHITE, None);
            }
        } }
        // the siding over it, where the names go, and its returns round the ends
        let wide = |from: f64, wide: f64, high: f64| Some(On { kind: [LAP, seed, 1.0, 0.0], along: (f.at(from, 0.0), f.u, 0.0), wide, high, base: self.foot });
        d.face(&[[0.0, 0.0, soffit + TRIM], [l, 0.0, soffit + TRIM], [l, 0.0, eave], [0.0, 0.0, eave]], OUT, self.siding, wide(0.0, l, FASCIA));
        for (s, n) in [(0.0, LEFT), (l, RIGHT)] {
            d.face(&[[s, -WALK_IN, soffit], [s, 0.0, soffit], [s, 0.0, eave], [s, -WALK_IN, eave]], n, self.siding, side);
            // the end of the roof
            d.face(&[[s, EAVE, eave], [s, EAVE - run, ridge], [s, back, eave]], n, self.siding, side);
            let o = s + n[0] * 0.12;
            for e in [EAVE, back] { d.face(&[[o, e, eave - 0.24], [o, EAVE - run, ridge - 0.24], [o, EAVE - run, ridge + 0.03], [o, e, eave + 0.03]], n, WHITE, None) }
        }
        // the roof: up from the eave to a ridge and down behind it to a flat deck, as they are really built
        let tile = On { kind: [SHINGLE, seed, 1f64.long(PITCH) / PITCH, 0.0], along: (f.o, f.u, 200.0), wide: 1.0, high: 0.0, base: self.foot };
        let (gw, up) = (self.half, [0.0, PITCH, 1.0]);
        let gh = (rise - 0.05).min(gw * 0.76);
        let strip = |d: &mut Hand, a: f64, c: f64, from: f64| {
            if c - a < 0.02 { return }
            d.face(&[[a, from, eave + (EAVE - from) * PITCH], [c, from, eave + (EAVE - from) * PITCH], [c, EAVE - run, ridge], [a, EAVE - run, ridge]], up, self.roof, Some(tile));
            if from == EAVE {
                d.face(&[[a, EAVE, eave - 0.2], [c, EAVE, eave - 0.2], [c, EAVE, eave + 0.02], [a, EAVE, eave + 0.02]], OUT, WHITE, None);
                d.face(&[[a, 0.0, eave - 0.2], [c, 0.0, eave - 0.2], [c, EAVE, eave - 0.2], [a, EAVE, eave - 0.2]], DOWN, WHITE, None);
            }
        };
        let mut s = -0.12;
        for g in &self.gables { strip(&mut d, s, g - gw, EAVE); strip(&mut d, g - gw, g + gw, 0.0); s = g + gw }
        strip(&mut d, s, l + 0.12, EAVE);
        d.face(&[[-0.12, EAVE - run, ridge], [l + 0.12, EAVE - run, ridge], [l + 0.12, back, eave], [-0.12, back, eave]], [0.0, -PITCH, 1.0], self.roof, Some(tile));
        // the gables: siding to a point, white boards up the rakes, a window in the peak
        for g in self.gables.iter().copied() {
            let (z, o, k) = (soffit + TRIM, GABLE_OUT, gh / gw);
            let far = o + 0.42;
            d.face(&[[g - gw, o, z], [g + gw, o, z], [g + gw, o, eave], [g - gw, o, eave]], OUT, self.siding, wide(g - gw, 2.0 * gw, eave - z));
            d.face(&[[g - gw, o, eave], [g + gw, o, eave], [g, o, eave + gh]], OUT, self.siding, lap);
            for (e, n) in [(-1.0, LEFT), (1.0, RIGHT)] {
                d.face(&[[g + e * gw, 0.0, z], [g + e * gw, o, z], [g + e * gw, o, eave], [g + e * gw, 0.0, eave]], n, self.siding, side);
                // its own two slopes, back to where they run into the roof
                let (x, zl, hit) = (g + e * (gw + 0.35), eave - 0.35 * k, EAVE - gh / PITCH);
                let tile = On { kind: [SHINGLE, seed, 1f64.long(k) / k, 0.0], along: (f.o, f.n, 200.0), ..tile };
                d.face(&[[x, far, zl], [g, far, eave + gh], [g, hit, eave + gh], [x, EAVE, zl]], [e * k, 0.0, 1.0], self.roof, Some(tile));
                d.face(&[[x, far, zl - 0.3], [g, far, eave + gh - 0.3], [g, far, eave + gh + 0.03], [x, far, zl + 0.03]], OUT, WHITE, None);
                d.face(&[[x, far, zl - 0.3], [x, o - 0.2, zl - 0.3], [x, o - 0.2, zl + 0.03], [x, far, zl + 0.03]], n, WHITE, None);
                d.face(&[[x, o, zl - 0.02], [g, o, eave + gh - 0.02], [g, far, eave + gh - 0.02], [x, far, zl - 0.02]], [-e * k, 0.0, -1.0], WHITE, None);
            }
            d.face(&[[g - gw, 0.0, z], [g + gw, 0.0, z], [g + gw, o, z], [g - gw, o, z]], DOWN, WHITE, None);
            if !whole { continue }
            let zc = eave + gh * 0.36;
            if self.round { for (r, by, c) in [(0.62, 0.03, WHITE), (0.46, 0.05, [0.10, 0.12, 0.14])] {
                let p: Vec<S> = (0..14).map(|i| { let (s, c) = (f64::from(i) * std::f64::consts::PI / 7.0).sin_cos(); [g + r * c, o + by, zc + r * s] }).collect();
                d.face(&p, OUT, c, None);
            } } else { for (w, h, by, c) in [(0.5, 0.62, 0.03, WHITE), (0.38, 0.5, 0.05, [0.45, 0.45, 0.43])] { d.face(&[[g - w, o + by, zc - h], [g + w, o + by, zc - h], [g + w, o + by, zc + h], [g - w, o + by, zc + h]], OUT, c, None) } }
        }
        // the body behind: a plain brick box with a flat roof the street never sees
        let body = clip(&self.ring, |q| f.out(q) + WALK_IN);
        for (i, a) in body.iter().enumerate() {
            let c = body[(i + 1) % body.len()];
            // (the glass is there)
            if [*a, c].iter().all(|p| (f.out(*p) + WALK_IN).abs() < 0.02) { continue }
            let w = (c[0] - a[0]).long(c[1] - a[1]).max(1e-6);
            let n = [(c[1] - a[1]) / w, -(c[0] - a[0]) / w, 0.0];
            let on = On { kind: [LAP, seed, 1.0, 0.0], along: (*a, [-n[1], n[0]], 0.0), wide: w, high: 0.0, base: self.foot };
            d.lay(vec![[a[0], a[1], self.foot], [c[0], c[1], self.foot], [c[0], c[1], deck + 0.3], [a[0], a[1], deck + 0.3]], n, self.brick, Some(on));
        }
        if body.len() > 2 { d.b.deck(&body, deck, [0.40, 0.39, 0.37]) }
    }
}
