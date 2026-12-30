//! What the inside of a vehicle is put together from: sheets that are bent over lines, tubes, things that were turned on a
//! lathe, pads without a sharp edge, and strokes on a dial. Every corner knows which stuff it is of and how much of the sky it sees.
use crate::figures::models::{about, times};
use piedmont_engine::car::{turn, Quat, V};
use piedmont_render::{Inside, Point};
use std::f64::consts::{FRAC_PI_2, PI, TAU};

pub const STILL: Quat = [0.0, 0.0, 0.0, 1.0];
pub fn add(a: V, b: V) -> V { [a[0] + b[0], a[1] + b[1], a[2] + b[2]] }
pub fn sub(a: V, b: V) -> V { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
pub fn by(a: V, k: f64) -> V { a.map(|v| v * k) }
pub fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
pub fn cross(a: V, b: V) -> V { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
pub fn unit(a: V) -> V { by(a, 1.0 / dot(a, a).sqrt().max(1e-12)) }
pub fn lerp(a: f64, b: f64, t: f64) -> f64 { a + (b - a) * t }
pub fn mid(a: V, b: V, t: f64) -> V { [0, 1, 2].map(|i| lerp(a[i], b[i], t)) }
pub fn smooth(a: f64, b: f64, x: f64) -> f64 { let t = ((x - a) / (b - a)).clamp(0.0, 1.0); t * t * (3.0 - 2.0 * t) }
/// leaned back by so much about the way to the right: what looked back along x then looks up as well
pub fn tilt(a: f64) -> Quat { about(2, a) }
pub fn yaw(a: f64) -> Quat { about(1, a) }
pub fn then(a: Quat, b: Quat) -> Quat { times(a, b) }

/// What something is made of: its colour as light, how rough, how much of a metal, how much of a light, and its grain, by the numbers of cabin.wgsl
#[derive(Clone, Copy, Debug)]
pub struct Stuff { pub tint: V, pub rough: f64, pub metal: f64, pub glow: f64, pub kind: u8 }
const fn stuff(tint: V, rough: f64, metal: f64, kind: u8) -> Stuff { Stuff { tint, rough, metal, glow: 0.0, kind } }
pub const HARD: Stuff = stuff([0.022, 0.023, 0.025], 0.62, 0.0, 0);
pub const SOFT: Stuff = stuff([0.030, 0.031, 0.034], 0.66, 0.0, 1);
pub const LEATHER: Stuff = stuff([0.026, 0.026, 0.028], 0.48, 0.0, 1);
pub const CLOTH: Stuff = stuff([0.055, 0.058, 0.064], 0.95, 0.0, 2);
pub const LINING: Stuff = stuff([0.42, 0.41, 0.385], 0.97, 0.0, 9);
pub const CARPET: Stuff = stuff([0.018, 0.018, 0.020], 1.0, 0.0, 8);
pub const SHINY: Stuff = stuff([0.006, 0.006, 0.007], 0.10, 0.0, 3);
pub const CHROME: Stuff = stuff([0.62, 0.63, 0.65], 0.16, 1.0, 3);
pub const SATIN: Stuff = stuff([0.36, 0.37, 0.39], 0.36, 1.0, 3);
pub const RUBBER: Stuff = stuff([0.010, 0.010, 0.011], 0.85, 0.0, 0);
pub const FACE: Stuff = stuff([0.007, 0.0075, 0.009], 0.55, 0.0, 3);
pub const MIRROR: Stuff = stuff([0.8, 0.8, 0.8], 0.02, 1.0, 5);
/// what is written on a dial, with a lamp behind it at night
pub const MARK: Stuff = Stuff { tint: [0.78, 0.78, 0.74], rough: 0.8, metal: 0.0, glow: 1.0, kind: 6 };
pub const NEEDLE: Stuff = Stuff { tint: [0.85, 0.09, 0.02], rough: 0.6, metal: 0.0, glow: 1.0, kind: 6 };
impl Stuff {
    pub const fn of(self, tint: V) -> Stuff { Stuff { tint, ..self } }
    pub const fn rough(self, rough: f64) -> Stuff { Stuff { rough, ..self } }
    pub const fn glow(self, glow: f64) -> Stuff { Stuff { glow, ..self } }
}

/// `eye`: what is seen is seen from there; `part`: what is made now belongs to that one, and moves with it
pub struct Kit { pub eye: V, pub part: u8, corners: Vec<Point>, at: Vec<(V, V)>, idx: Vec<u32>, glass: Vec<u32>, pub panes: Vec<([V; 4], f32)>, pub boxes: Vec<[V; 2]>, pub wipers: Vec<(V, f64)>, pub lean: [V; 2], /** where the parts turn, so that light falls on them as they stand at first */ pub rest: Vec<(V, Quat)> }
impl Kit {
    pub fn new(eye: V) -> Kit { Kit { eye, part: 0, corners: vec![], at: vec![], idx: vec![], glass: vec![], panes: vec![], boxes: vec![], wipers: vec![], lean: [[0.0, 0.0, 1.0], [0.0, 1.0, 0.0]], rest: vec![] } }
    /// Whatever is made in `f` moves by itself: it is made about its own middle, and stands at `at`, turned by `q`. Gives back its number.
    pub fn moves(&mut self, at: V, q: Quat, f: impl FnOnce(&mut Kit)) -> usize {
        self.rest.push((at, q));
        let was = std::mem::replace(&mut self.part, self.rest.len() as u8);
        f(self);
        self.part = was;
        self.rest.len() - 1
    }
    pub fn len(&self) -> usize { self.idx.len() / 3 }
    fn point(&mut self, s: &Stuff, p: V, n: V) -> u32 {
        let b = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
        let m = n.map(|v| (v.clamp(-1.0, 1.0) * 127.0).round() as i8);
        self.corners.push(Point { at: p.map(|v| v as f32), n: [m[0], m[1], m[2], self.part as i8], tint: [b(s.tint[0].max(0.0).sqrt()), b(s.tint[1].max(0.0).sqrt()), b(s.tint[2].max(0.0).sqrt()), 255], finish: [b(s.rough), b(s.metal), b(s.glow), s.kind] });
        self.at.push((p, n));
        self.corners.len() as u32 - 1
    }
    fn three(&mut self, a: u32, b: u32, c: u32) { self.idx.extend([a, b, c]) }
    /// how far corners are from the eye does not matter for a part that moves: it is about its own middle
    fn seen_from(&self) -> V { if self.part == 0 { return self.eye } let (at, q) = self.rest[self.part as usize - 1]; turn([-q[0], -q[1], -q[2], q[3]], sub(self.eye, at)) }
    /// A sheet over rows of points; it is smooth, and looks to whoever sits there. `out`: or away from there
    pub fn sheet(&mut self, s: &Stuff, rows: &[Vec<V>], out: Option<V>) {
        let (n, m) = (rows.len(), rows[0].len());
        let at = |j: usize, i: usize| rows[j][i];
        let mut way = vec![[0.0; 3]; n * m];
        for j in 0..n - 1 { for i in 0..m - 1 {
            let c = cross(sub(at(j + 1, i + 1), at(j, i)), sub(at(j, i + 1), at(j + 1, i)));
            for k in [j * m + i, j * m + i + 1, (j + 1) * m + i, (j + 1) * m + i + 1] { way[k] = add(way[k], c) }
        } }
        // (rows that end where they began are one skin)
        for j in 0..n { if dot(sub(at(j, 0), at(j, m - 1)), sub(at(j, 0), at(j, m - 1))) < 1e-12 { let w = add(way[j * m], way[j * m + m - 1]); (way[j * m], way[j * m + m - 1]) = (w, w) } }
        for i in 0..m { if dot(sub(at(0, i), at(n - 1, i)), sub(at(0, i), at(n - 1, i))) < 1e-12 { let w = add(way[i], way[(n - 1) * m + i]); (way[i], way[(n - 1) * m + i]) = (w, w) } }
        let eye = self.seen_from();
        let side: f64 = (0..n * m).map(|k| { let p = at(k / m, k % m); let v = match out { Some(o) => sub(p, o), None => sub(eye, p) }; dot(way[k], unit(v)) }).sum();
        let sign = if side < 0.0 { -1.0 } else { 1.0 };
        let ids: Vec<u32> = (0..n * m).map(|k| self.point(s, at(k / m, k % m), by(unit(way[k]), sign))).collect();
        for j in 0..n - 1 { for i in 0..m - 1 { let (a, b, c, d) = (ids[j * m + i], ids[j * m + i + 1], ids[(j + 1) * m + i + 1], ids[(j + 1) * m + i]); self.three(a, b, c); self.three(a, c, d) } }
    }
    /// a flat face with straight edges, bulging outward, from its corners in order
    pub fn plate(&mut self, s: &Stuff, pts: &[V]) {
        let mut n = unit(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])));
        if dot(n, sub(self.seen_from(), pts[0])) < 0.0 { n = by(n, -1.0) }
        let ids: Vec<u32> = pts.iter().map(|p| self.point(s, *p, n)).collect();
        for i in 1..ids.len() - 1 { self.three(ids[0], ids[i], ids[i + 1]) }
    }
    /// a pane one sees through; `kind`: 0 the windscreen, which has wipers, 2 any other; 1: one that is dry
    pub fn pane(&mut self, tint: V, cover: f64, kind: u8, rows: &[Vec<V>]) {
        let from = self.idx.len();
        let first = self.corners.len();
        self.sheet(&Stuff { tint, rough: 0.05, metal: 0.0, glow: 0.0, kind }, rows, None);
        for c in &mut self.corners[first..] { c.tint[3] = (cover * 255.0) as u8 }
        for a in &mut self.at[first..] { a.1 = [9.0; 3] }
        self.glass.extend(self.idx.split_off(from));
    }
    /// A rod along a way, `r` thick at each part of it, round or flattened: `flat` of its height
    pub fn tube(&mut self, s: &Stuff, way: &[V], r: &dyn Fn(f64) -> f64, n: usize, closed: bool) {
        let m = way.len();
        let ahead = |i: usize| if closed { unit(sub(way[(i + 1) % m], way[(i + m - 1) % m])) } else { unit(sub(way[(i + 1).min(m - 1)], way[i.saturating_sub(1)])) };
        let t0 = ahead(0);
        let mut u = unit(cross(t0, if t0[1].abs() < 0.8 { [0.0, 1.0, 0.0] } else { [1.0, 0.0, 0.0] }));
        let mut ids: Vec<Vec<u32>> = vec![];
        let rings = if closed { m + 1 } else { m };
        for j in 0..rings {
            let (p, t) = (way[j % m], ahead(j % m));
            u = unit(sub(u, by(t, dot(u, t))));
            let w = cross(t, u);
            let k = r(j as f64 / (rings - 1).max(1) as f64);
            ids.push((0..=n).map(|i| { let (s_, c) = (i as f64 / n as f64 * TAU).sin_cos(); let o = add(by(u, c), by(w, s_)); self.point(s, add(p, by(o, k)), o) }).collect());
        }
        for j in 0..rings - 1 { for i in 0..n { let (a, b, c, d) = (ids[j][i], ids[j][i + 1], ids[j + 1][i + 1], ids[j + 1][i]); self.three(a, b, c); self.three(a, c, d) } }
        if closed { return }
        for (j, sign) in [(0, -1.0), (m - 1, 1.0)] {
            let o = by(ahead(j), sign);
            let c = self.point(s, way[j], o);
            let rim: Vec<u32> = ids[j].iter().map(|i| self.at[*i as usize].0).collect::<Vec<_>>().into_iter().map(|p| self.point(s, p, o)).collect();
            for i in 0..n { self.three(c, rim[i], rim[i + 1]) }
        }
    }
    pub fn rod(&mut self, s: &Stuff, a: V, b: V, r: f64) { self.tube(s, &[a, b], &|_| r, 10, false) }
    /// Turned on a lathe: about `axis` through `at`, `line` says how far out and how far along; its corners are round where `line` is
    pub fn lathe(&mut self, s: &Stuff, at: V, axis: V, line: &[[f64; 2]], n: usize) {
        let t = unit(axis);
        let u = unit(cross(t, if t[1].abs() < 0.8 { [0.0, 1.0, 0.0] } else { [1.0, 0.0, 0.0] }));
        let w = cross(t, u);
        for l in line.windows(2) {
            let ([r0, h0], [r1, h1]) = (l[0], l[1]);
            let k = (r1 - r0).hypot(h1 - h0).max(1e-9);
            let (nr, nh) = ((h1 - h0) / k, -(r1 - r0) / k);
            let ring = |me: &mut Kit, r: f64, h: f64| (0..=n).map(|i| { let (s_, c) = (i as f64 / n as f64 * TAU).sin_cos(); let o = add(by(u, c), by(w, s_)); me.point(s, add(add(at, by(t, h)), by(o, r)), add(by(o, nr), by(t, nh))) }).collect::<Vec<u32>>();
            let (a, b) = (ring(self, r0, h0), ring(self, r1, h1));
            for i in 0..n { if r0 > 1e-6 { self.three(a[i], a[i + 1], b[i + 1]) } if r1 > 1e-6 { self.three(a[i], b[i + 1], b[i]) } }
        }
    }
    /// A box about `at` whose edges are all round by `r`; `half` its half sizes
    pub fn pad(&mut self, s: &Stuff, at: V, half: V, r: f64, q: Quat) {
        let r = r.min(half[0]).min(half[1]).min(half[2]);
        let k = if r > 0.02 { 4 } else if r > 0.006 { 2 } else { 1 };
        let round = |i: usize| i as f64 / k as f64 * FRAC_PI_2;
        // (from the bottom up, and round: each quarter begins where the last one ended, on its own side of the box)
        let ups: Vec<(f64, f64)> = (0..=k).map(|i| (round(i) - FRAC_PI_2, -1.0)).chain((0..=k).map(|i| (round(i), 1.0))).collect();
        let sides: Vec<(f64, f64, f64)> = (0..4).flat_map(|c| { let (sx, sz) = [(1.0, 1.0), (-1.0, 1.0), (-1.0, -1.0), (1.0, -1.0)][c]; (0..=k).map(move |i| (c as f64 * FRAC_PI_2 + round(i), sx, sz)) }).collect();
        let ids: Vec<Vec<u32>> = ups.iter().map(|(a, sy)| sides.iter().chain([&sides[0]]).map(|(b, sx, sz)| {
            let n = [a.cos() * b.cos(), a.sin(), a.cos() * b.sin()];
            let p = [sx * (half[0] - r) + n[0] * r, sy * (half[1] - r) + n[1] * r, sz * (half[2] - r) + n[2] * r];
            self.point(s, add(at, turn(q, p)), turn(q, n))
        }).collect()).collect();
        for j in 0..ids.len() - 1 { for i in 0..ids[0].len() - 1 { let (a, b, c, d) = (ids[j][i], ids[j][i + 1], ids[j + 1][i + 1], ids[j + 1][i]); self.three(a, b, c); self.three(a, c, d) } }
        for j in [0, ids.len() - 1] { let c: Vec<u32> = (0..4).map(|c| ids[j][c * (k + 1)]).collect(); self.three(c[0], c[1], c[2]); self.three(c[0], c[2], c[3]) }
    }
    /// a stroke on a flat face: from `a` to `b` in the face's own two ways, `w` wide
    pub fn stroke(&mut self, s: &Stuff, f: &Flat, a: [f64; 2], b: [f64; 2], w: f64) {
        let (d, l) = ([b[0] - a[0], b[1] - a[1]], (b[0] - a[0]).hypot(b[1] - a[1]).max(1e-9));
        let o = [-d[1] / l * w / 2.0, d[0] / l * w / 2.0];
        let ids: Vec<u32> = [[a[0] + o[0], a[1] + o[1]], [b[0] + o[0], b[1] + o[1]], [b[0] - o[0], b[1] - o[1]], [a[0] - o[0], a[1] - o[1]]].iter().map(|p| { let q = f.on(*p); self.point(s, q, f.n) }).collect();
        self.three(ids[0], ids[1], ids[2]); self.three(ids[0], ids[2], ids[3]);
    }
    /// a filled shape on a flat face, bulging outward
    pub fn fill(&mut self, s: &Stuff, f: &Flat, pts: &[[f64; 2]]) {
        let ids: Vec<u32> = pts.iter().map(|p| { let q = f.on(*p); self.point(s, q, f.n) }).collect();
        for i in 1..ids.len() - 1 { self.three(ids[0], ids[i], ids[i + 1]) }
    }
    pub fn disc(&mut self, s: &Stuff, f: &Flat, at: [f64; 2], r: f64, n: usize) { let p: Vec<[f64; 2]> = (0..n).map(|i| { let (y, x) = (i as f64 / n as f64 * TAU).sin_cos(); [at[0] + x * r, at[1] + y * r] }).collect(); self.fill(s, f, &p) }
    /// letters on a flat face, about `at`, so high
    pub fn write(&mut self, s: &Stuff, f: &Flat, at: [f64; 2], high: f64, text: &str) {
        let wide = letters::wide(text) * high;
        letters::strokes(text, &mut |a, b| self.stroke(s, f, [at[0] - wide / 2.0 + a[0] * high, at[1] + (a[1] - 0.5) * high], [at[0] - wide / 2.0 + b[0] * high, at[1] + (b[1] - 0.5) * high], high * 0.13))
    }
    /// triangles that were made elsewhere, with corners and ways of their own
    pub fn faces(&mut self, s: &dyn Fn(usize) -> Stuff, at: &[V], n: &[V], faces: &[[usize; 3]]) {
        let mut own = std::collections::HashMap::new();
        for f in faces { for v in f { let i = *own.entry(*v).or_insert_with(|| self.point(&s(*v), at[*v], n[*v])); self.idx.push(i) } }
    }
    /// the same of what is seen through, as `pane`
    pub fn through(&mut self, tint: V, cover: f64, kind: u8, at: &[V], n: &[V], faces: &[[usize; 3]]) {
        let (from, first) = (self.idx.len(), self.corners.len());
        self.faces(&|_| Stuff { tint, rough: 0.05, metal: 0.0, glow: 0.0, kind }, at, n, faces);
        for c in &mut self.corners[first..] { c.tint[3] = (cover * 255.0) as u8 }
        for a in &mut self.at[first..] { a.1 = [9.0; 3] }
        self.glass.extend(self.idx.split_off(from));
    }
    /// How much of the sky each corner sees: rays from it over the half round it, and those count that leave by a pane and meet no box before.
    pub fn done(mut self, id: u64) -> Inside {
        const RAYS: usize = 28;
        let ways: Vec<V> = (0..RAYS).map(|i| { let (u, a) = ((i as f64 + 0.5) / RAYS as f64, i as f64 * 2.399_963); let r = u.sqrt(); [r * a.cos(), r * a.sin(), (1.0 - u).sqrt()] }).collect();
        let panes: Vec<(V, V, [V; 4], f64)> = self.panes.iter().map(|(q, k)| { let n = unit(cross(sub(q[1], q[0]), sub(q[3], q[0]))); (q[0], n, [0, 1, 2, 3].map(|i| cross(n, unit(sub(q[(i + 1) % 4], q[i])))), f64::from(*k)) }).collect();
        for (c, (p, n)) in self.corners.iter_mut().zip(&self.at) {
            if n[0] > 5.0 { continue }
            let (mut p, mut n) = (*p, *n);
            if c.n[3] > 0 { let (at, q) = self.rest[c.n[3] as usize - 1]; (p, n) = (add(at, turn(q, p)), turn(q, n)) }
            let u = unit(cross(n, if n[1].abs() < 0.8 { [0.0, 1.0, 0.0] } else { [1.0, 0.0, 0.0] }));
            let w = cross(n, u);
            let p = add(p, by(n, 0.012));
            let mut sum = 0.0;
            for d in &ways {
                let d = add(add(by(u, d[0]), by(w, d[1])), by(n, d[2]));
                let mut most = 0.0f64;
                for (i, (a, m, e, k)) in panes.iter().enumerate() {
                    let along = dot(*m, d); if along.abs() < 1e-6 { continue }
                    let t = dot(*m, sub(*a, p)) / along; if t <= 0.0 { continue }
                    let at = add(p, by(d, t));
                    if (0..4).all(|j| dot(e[j], sub(at, self.panes[i].0[j])) >= 0.0) { most = most.max(*k) }
                }
                if most > 0.0 && !self.boxes.iter().any(|b| shut(b, p, d)) { sum += most * if d[1] > 0.0 { 1.0 } else { 0.55 } }
            }
            c.tint[3] = (sum / RAYS as f64 * 255.0).round().min(255.0) as u8;
        }
        let glass = self.idx.len() as u32;
        let mut idx = self.idx; idx.extend(self.glass);
        Inside { id, corners: self.corners, idx, glass, panes: self.panes, boxes: self.boxes, wipers: self.wipers, lean: self.lean }
    }
}
fn shut(b: &[V; 2], p: V, d: V) -> bool {
    if (0..3).all(|i| p[i] > b[0][i] - 0.03 && p[i] < b[1][i] + 0.03) { return false }
    let (mut from, mut to) = (0.0f64, f64::MAX);
    for i in 0..3 { let (a, c) = ((b[0][i] - p[i]) / d[i], (b[1][i] - p[i]) / d[i]); from = from.max(a.min(c)); to = to.min(a.max(c)) }
    to > from
}
/// A flat face to write on: its middle, the ways to its right and up it as it is read, and the way it looks
#[derive(Clone, Copy, Debug)]
pub struct Flat { pub at: V, pub u: V, pub v: V, pub n: V }
impl Flat {
    /// one that looks back at who sits behind it, leaned back by `lean`
    pub fn back(at: V, lean: f64) -> Flat { let q = tilt(-lean); Flat { at, u: [0.0, 0.0, 1.0], v: turn(q, [0.0, 1.0, 0.0]), n: turn(q, [-1.0, 0.0, 0.0]) } }
    pub fn on(&self, p: [f64; 2]) -> V { add(self.at, add(by(self.u, p[0]), by(self.v, p[1]))) }
    /// the same, so much nearer to who reads it
    pub fn over(&self, h: f64) -> Flat { Flat { at: add(self.at, by(self.n, h)), ..*self } }
    pub fn moved(&self, p: [f64; 2]) -> Flat { Flat { at: self.on(p), ..*self } }
    /// the turn that lays x to its right, y up it and z along the way it looks
    pub fn turn(&self) -> Quat { piedmont_engine::arms::basis(self.u, self.v, cross(self.u, self.v)) }
}
/// Letters as a few strokes each, in a box one high and 0.6 wide: what is on dials, and on the glass before a pilot.
pub mod letters {
    const STEP: f64 = 0.78;
    pub fn wide(s: &str) -> f64 { let n = s.chars().map(step).sum::<f64>(); (n - (STEP - 0.6)).max(0.0) }
    fn step(c: char) -> f64 { match c { '.' => 0.34, ' ' => 0.5, '1' => 0.6, 'I' => 0.42, _ => STEP } }
    /// each stroke by its two ends
    pub fn strokes(s: &str, f: &mut dyn FnMut([f64; 2], [f64; 2])) {
        let mut x = 0.0;
        for c in s.chars() {
            for l in lines(c).split(' ') {
                let p: Vec<[f64; 2]> = l.as_bytes().chunks_exact(2).map(|q| [f64::from(q[0] - b'0') * 0.15, f64::from(q[1] - b'0') / 8.0]).collect();
                for w in p.windows(2) { f([x + w[0][0], w[0][1]], [x + w[1][0], w[1][1]]) }
            }
            x += step(c);
        }
    }
    /// by columns 0 to 4 and rows 0 to 8, two digits a point, a space between strokes
    fn lines(c: char) -> &'static str {
        match c.to_ascii_uppercase() {
            '0' => "100107183847413010", '1' => "062820", '2' => "07183847450040", '3' => "0718384745344341301001 1434", '4' => "30380242", '5' => "480805354441301001", '6' => "4738180701103041433404", '7' => "084810", '8' => "14050718384745341403011030414334", '9' => "0110304147381807051444", 'A' => "0006284640 0343", 'B' => "00083847453404 3443413000", 'C' => "4738180701103041", 'D' => "00082846422000", 'E' => "48080040 0434", 'F' => "480800 0434", 'G' => "47381807011030414424", 'H' => "0008 4048 0444", 'I' => "1018", 'J' => "4841301001", 'K' => "0008 4804 1540", 'L' => "080040", 'M' => "0008244840", 'N' => "00084048", 'O' => "100107183847413010", 'P' => "00083847453404", 'Q' => "100107183847413010 2240", 'R' => "00083847453404 2440", 'S' => "473818070514344341301001", 'T' => "0848 2820", 'U' => "080110304148", 'V' => "082048", 'W' => "0810243048", 'X' => "0048 0840", 'Y' => "082448 2420", 'Z' => "08480040",
            '-' => "0444", '+' => "0444 2226", '.' => "1011", '/' => "0048", '%' => "0048 0717 3141", '\'' => "2826", ':' => "2223 2526", _ => "",
        }
    }
    #[test]
    fn every_letter_stays_in_its_box() {
        for c in "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-+./%:".chars() {
            let mut n = 0;
            strokes(&c.to_string(), &mut |a, b| { n += 1; for p in [a, b] { assert!(p[0] >= 0.0 && p[0] <= 0.601 && p[1] >= 0.0 && p[1] <= 1.0, "{c} {p:?}") } });
            assert!(n > 0, "{c}");
        }
    }
}
pub const HALF_TURN: f64 = PI;
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_pad_is_as_large_as_was_said_and_light_comes_in_by_the_panes() {
        let mut k = Kit::new([-1.0, 0.0, 0.0]);
        k.pad(&HARD, [0.0; 3], [0.2, 0.1, 0.3], 0.03, STILL);
        k.panes.push(([[1.0, -1.0, -1.0], [1.0, -1.0, 1.0], [1.0, 1.0, 1.0], [1.0, 1.0, -1.0]], 1.0));
        let i = k.done(1);
        for a in 0..3 { let m = i.corners.iter().map(|c| c.at[a].abs()).fold(0.0, f32::max); assert!((m - [0.2, 0.1, 0.3][a]).abs() < 1e-5, "{a} {m}") }
        // what looks at the pane is lit, what looks away from it is not
        let of = |s: f32| i.corners.iter().filter(|c| f32::from(c.n[0]) * s > 120.0).map(|c| u32::from(c.tint[3])).max().unwrap();
        assert!(of(1.0) > 60 && of(-1.0) == 0, "{} {}", of(1.0), of(-1.0));
    }
}
