//! The few shapes every aircraft is put together from (`visuals/aircraftparts.ts`): a hull of rings, a wing of sections, a
//! box, a wheel, a disc. Nose along +x, up +y, right +z, metres.
use piedmont_render::{Airframe, Rivet};
use std::f64::consts::TAU;

pub type V3 = [f64; 3];
/// what a face is painted with
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Paint { Body, Tail, Belly, Engine, Metal, Glass, Dark, Wing = 8 }
/// what a piece does: stays, folds away with the gear, turns down with the flaps, spins about x (a propeller), y or z (rotors), or steers
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Does { Stay, Gear, Flap, SpinX, SpinY, SpinZ, AileronRight, AileronLeft, Elevator, Rudder }
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Axis { X, Y, Z }
/// one ring of a hull: where, half its width and half its height, and its middle
#[derive(Clone, Copy)]
pub struct Ring { pub x: f64, pub w: f64, pub h: f64, pub y: f64, pub z: f64 }
pub fn ring(x: f64, w: f64, h: f64, y: f64) -> Ring { Ring { x, w, h, y, z: 0.0 } }
/// one section of a wing: its front edge, how deep it is, how thick (share of that), and which way its upper side looks
#[derive(Clone, Copy)]
pub struct Section { pub at: V3, pub chord: f64, pub thick: f64, pub up: V3 }
pub fn section(at: V3, chord: f64, thick: f64, up: V3) -> Section { Section { at, chord, thick, up } }

fn sub(a: V3, b: V3) -> V3 { std::array::from_fn(|i| a[i] - b[i]) }
fn dot(a: V3, b: V3) -> f64 { (0..3).map(|i| a[i] * b[i]).sum() }
use piedmont_engine::flights::cross;
fn unit(a: V3) -> V3 { let l = dot(a, a).sqrt(); if l > 0.0 { a.map(|v| v / l) } else { a } }
/// a wing's outline from the front edge over the top to the back and under again: share of the chord, share of the thickness
const AIRFOIL: [[f64; 2]; 10] = [[0.0, 0.0], [0.025, 0.3], [0.12, 0.56], [0.35, 0.62], [0.7, 0.34], [1.0, 0.02], [0.7, -0.2], [0.35, -0.38], [0.12, -0.36], [0.025, -0.22]];
/// the side of it that has a sharp edge
const BACK: usize = 5;
/// far from any window
const NONE: [f64; 2] = [0.0, 99.0];
type Paints<'a> = Option<&'a dyn Fn(usize, usize) -> Paint>;
type Windows<'a> = Option<&'a dyn Fn(V3) -> [f64; 2]>;

pub struct Shape { pub out: Airframe, pub paint: Paint, pub does: Does, pub about: V3 }
impl Default for Shape { fn default() -> Self { Shape { out: Airframe::default(), paint: Paint::Body, does: Does::Stay, about: [0.0; 3] } } }
impl Shape {
    pub fn point(&mut self, p: V3, n: V3, paint: Paint, win: [f64; 2]) -> u32 {
        let f = |v: V3| v.map(|v| v as f32);
        self.out.corners.push(Rivet { at: f(p), n: f(n), pivot: f(self.about), how: [f32::from(paint as u8), f32::from(self.does as u8)], win: win.map(|v| v as f32) });
        self.out.corners.len() as u32 - 1
    }
    /// its own corners, one flat side
    pub fn face(&mut self, p: &[V3]) {
        let n = unit(cross(sub(p[1], p[0]), sub(p[2], p[0])));
        let i: Vec<u32> = p.iter().map(|q| self.point(*q, n, self.paint, NONE)).collect();
        for k in 2..i.len() { self.out.idx.extend([i[0], i[k - 1], i[k]]) }
    }
    /// a skin over rings of points, all alike; `paints` paints each patch, `windows` gives a point its place among them
    fn skin(&mut self, rings: &[Vec<V3>], sharp: Option<usize>, paints: Paints, windows: Windows) {
        let (r_, s_) = (rings.len(), rings[0].len());
        let norm = |r: usize, s: usize, after: bool| {
            let along = sub(rings[(r + 1).min(r_ - 1)][s], rings[r.saturating_sub(1)][s]);
            let (next, last, me) = (rings[r][(s + 1) % s_], rings[r][(s + s_ - 1) % s_], rings[r][s]);
            let round = if sharp == Some(s) { if after { sub(next, me) } else { sub(me, last) } } else { sub(next, last) };
            let n = cross(round, along);
            if dot(n, n).sqrt() > 1e-9 { unit(n) } else { unit(sub(me, rings[(r + 1).min(r_ - 1)][s])) }
        };
        // whichever way round the points were given, the skin looks out: its corners against the middle of their ring
        let mut outward = 0.0;
        for (r, ring) in rings.iter().enumerate() {
            let mid: V3 = std::array::from_fn(|i| ring.iter().map(|p| p[i]).sum::<f64>() / s_ as f64);
            for (s, p) in ring.iter().enumerate() { outward += dot(norm(r, s, true), sub(*p, mid)) }
        }
        let out = if outward < 0.0 { -1.0 } else { 1.0 };
        for r in 0..r_ - 1 {
            for s in 0..s_ {
                let (t, paint) = ((s + 1) % s_, paints.map_or(self.paint, |f| f(r, s)));
                let mut q = |r: usize, s: usize, after| { let p = rings[r][s]; self.point(p, norm(r, s, after).map(|v| v * out), paint, windows.map_or(NONE, |f| f(p))) };
                let (a, b, c, d) = (q(r, s, true), q(r, t, false), q(r + 1, t, false), q(r + 1, s, true));
                for t in [[a, b, c], [a, c, d]] { let t = self.right(t); self.out.idx.extend(t) }
            }
        }
    }
    /// a triangle the way round that looks where its corners' normals do
    fn right(&self, [a, b, c]: [u32; 3]) -> [u32; 3] {
        let p = |i: u32| self.out.corners[i as usize].at.map(f64::from);
        let g = cross(sub(p(b), p(a)), sub(p(c), p(a)));
        if [a, b, c].iter().map(|i| dot(self.out.corners[*i as usize].n.map(f64::from), g)).sum::<f64>() < 0.0 { [a, c, b] } else { [a, b, c] }
    }
    /// rings from the nose back; side 0 is the top, and they go round by the right
    pub fn hull(&mut self, rings: &[Ring], sides: usize) { self.hull_with(rings, sides, None, None) }
    pub fn hull_with(&mut self, rings: &[Ring], sides: usize, paints: Paints, windows: Windows) {
        let rings: Vec<Vec<V3>> = rings.iter().map(|q| (0..sides).map(|s| { let (sin, cos) = (s as f64 / sides as f64 * TAU).sin_cos(); [q.x, q.y + cos * q.h, q.z + sin * q.w] }).collect()).collect();
        self.skin(&rings, None, paints, windows)
    }
    /// from the root out
    pub fn wing(&mut self, sections: &[Section]) {
        let rings: Vec<Vec<V3>> = sections.iter().map(|s| AIRFOIL.iter().map(|[x, y]| { let (d, h) = (x * s.chord, y * s.thick * s.chord); [s.at[0] - d + s.up[0] * h, s.at[1] + s.up[1] * h, s.at[2] + s.up[2] * h] }).collect()).collect();
        self.skin(&rings, Some(BACK), None, None);
        let last = sections.len() - 1;
        let mut tip = rings[last].clone();
        if dot(cross(sub(tip[3], tip[0]), sub(tip[7], tip[0])), sub(sections[last].at, sections[last - 1].at)) < 0.0 { tip.reverse() }
        for k in 1..tip.len() - 1 { self.face(&[tip[0], tip[k], tip[k + 1]]) }
    }
    /// A plate that turns about its front edge, seen from both sides: from `a` to `b` along that edge, and behind them its back edge
    pub fn plate(&mut self, [a, b]: [V3; 2], [a2, b2]: [V3; 2], up: V3, does: Does) {
        let was = (self.does, self.about);
        self.does = does;
        for k in [1.0, -1.0] {
            let n = [(a, a), (b, b), (b2, b), (a2, a)].map(|(p, about)| { self.about = about; self.point(p, up.map(|v| v * k), self.paint, NONE) });
            for t in [[n[0], n[1], n[2]], [n[0], n[2], n[3]]] { let t = self.right(t); self.out.idx.extend(t) }
        }
        (self.does, self.about) = was
    }
    pub fn cube(&mut self, [x, y, z]: V3, [sx, sy, sz]: V3) {
        let p = |i: f64, j: f64, k: f64| [x + i * sx / 2.0, y + j * sy / 2.0, z + k * sz / 2.0];
        for f in [
            [p(1.0, -1.0, -1.0), p(1.0, 1.0, -1.0), p(1.0, 1.0, 1.0), p(1.0, -1.0, 1.0)], [p(-1.0, -1.0, 1.0), p(-1.0, 1.0, 1.0), p(-1.0, 1.0, -1.0), p(-1.0, -1.0, -1.0)],
            [p(-1.0, 1.0, -1.0), p(-1.0, 1.0, 1.0), p(1.0, 1.0, 1.0), p(1.0, 1.0, -1.0)], [p(-1.0, -1.0, 1.0), p(-1.0, -1.0, -1.0), p(1.0, -1.0, -1.0), p(1.0, -1.0, 1.0)],
            [p(-1.0, -1.0, 1.0), p(1.0, -1.0, 1.0), p(1.0, 1.0, 1.0), p(-1.0, 1.0, 1.0)], [p(1.0, -1.0, -1.0), p(-1.0, -1.0, -1.0), p(-1.0, 1.0, -1.0), p(1.0, 1.0, -1.0)],
        ] { self.face(&f) }
    }
    /// a thin strut from one place to another
    pub fn rod(&mut self, a: V3, b: V3, r: f64) {
        let d = unit(sub(b, a));
        let s = unit(cross(d, if d[1].abs() > 0.8 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] }));
        let t = cross(d, s);
        let round = |p: V3| -> [V3; 4] { std::array::from_fn(|i| { let (q, c) = (i as f64 / 4.0 * TAU).sin_cos(); std::array::from_fn(|k| p[k] + (s[k] * c + t[k] * q) * r) }) };
        let (a, b) = (round(a), round(b));
        for i in 0..4 { let j = (i + 1) % 4; self.face(&[a[i], a[j], b[j], b[i]]) }
    }
    /// a flat round plate across x, seen from both sides
    pub fn disc(&mut self, c: V3, r: f64, sides: usize) {
        let mut rim: Vec<V3> = (0..sides).map(|i| { let (s, k) = (i as f64 / sides as f64 * TAU).sin_cos(); [c[0], c[1] + k * r, c[2] + s * r] }).collect();
        self.face(&rim);
        rim.reverse();
        self.face(&rim)
    }
    /// a wheel on an axle across the aircraft
    pub fn wheel(&mut self, c: V3, r: f64, w: f64) {
        const S: usize = 12;
        let rim = |z: f64| -> Vec<V3> { (0..S).map(|i| { let (s, k) = (i as f64 / S as f64 * TAU).sin_cos(); [c[0] + k * r, c[1] + s * r, z] }).collect() };
        let (mut left, right) = (rim(c[2] - w / 2.0), rim(c[2] + w / 2.0));
        for i in 0..S { let j = (i + 1) % S; self.face(&[left[i], left[j], right[j], right[i]]) }
        self.face(&right);
        left.reverse();
        self.face(&left)
    }
    /// a propeller's or a rotor's blades, each from `from` of the way out
    pub fn blades(&mut self, hub: V3, d: f64, n: u32, chord: f64, axis: Axis, from: f64) {
        let was = (self.does, self.about, self.paint);
        (self.does, self.about, self.paint) = (match axis { Axis::X => Does::SpinX, Axis::Y => Does::SpinY, Axis::Z => Does::SpinZ }, hub, Paint::Dark);
        for i in 0..n {
            let ((s, c), r0, r1, w) = ((f64::from(i) / f64::from(n) * TAU).sin_cos(), d / 2.0 * from, d / 2.0, chord / 2.0);
            // out along u, across along v, both in the plane of the turning
            let at = |r: f64, q: f64| { let (u, v) = (c * r - s * q, s * r + c * q); match axis { Axis::X => [hub[0], hub[1] + u, hub[2] + v], Axis::Y => [hub[0] + u, hub[1], hub[2] + v], Axis::Z => [hub[0] + u, hub[1] + v, hub[2]] } };
            let mut p = [at(r0, -w), at(r1, -w * 0.7), at(r1, w * 0.7), at(r0, w)];
            self.face(&p);
            p.reverse();
            self.face(&p)
        }
        (self.does, self.about, self.paint) = was
    }
}
