//! Where a building's one staircase stands, what it looks like and what of it is solid (`interiors/stairs.ts`). A flight
//! stands against a wall, the same place on every floor, so a floor has one well. Feet are held up by a plain slope
//! through the steps, which nobody sees.
use super::{cut::Hole, Boxed, Face};
use crate::building::{P, S};
use piedmont_core::Long;
use piedmont_engine::plan::within;

/// `at`: the middle of its foot; `up`: the way it climbs; `open`: the side with the rail, seen going up: 1 right, -1 left
#[derive(Clone, Copy, Debug)]
pub struct Place { pub at: P, pub up: P, pub open: f64 }
/// `from`, `to`: the rooms it joins; `above`, `below`: does another stand on top of it, or under it
#[derive(Clone, Copy, Debug)]
pub struct Stair { pub place: Place, pub from: usize, pub to: usize, pub w: f64, pub run: f64, pub z: P, pub above: bool, pub below: bool }
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Size { pub w: f64, pub riser: f64, pub tread: f64 }
pub const HOME: Size = Size { w: 1.0, riser: 0.19, tread: 0.25 };
pub const PUBLIC: Size = Size { w: 1.3, riser: 0.175, tread: 0.28 };
/// m kept clear at each end, and beside it for the way back round
pub const LANDING: f64 = 0.95;
const BESIDE: f64 = 0.85;
const RAIL: f64 = 0.92;
const THICK: f64 = 0.2;

fn steps(rise: f64, riser: f64) -> f64 { (rise / riser).round().max(2.0) }
pub fn run_for(rise: f64, s: Size) -> f64 { (steps(rise, s.riser) - 1.0) * s.tread }
impl Place {
    /// `u` to the right of its middle going up and `v` along it from its foot
    pub fn on(&self, u: f64, v: f64) -> P { [self.at[0] + self.up[0] * v + self.up[1] * u, self.at[1] + self.up[1] * v - self.up[0] * u] }
    /// and back: right of its middle, and along
    pub fn of(&self, p: P) -> P { let d = [p[0] - self.at[0], p[1] - self.at[1]]; [d[0] * self.up[1] - d[1] * self.up[0], d[0] * self.up[0] + d[1] * self.up[1]] }
}
/// The best place along the walls for a flight this long: its foot a few steps in from the door, off the windows, with a
/// way round it. `shut`: outlines it may not touch; `doors`: where, the way out and how wide.
pub async fn find(ring: &[P], shut: &[Vec<P>], doors: &[(P, P, f64)], windows: &[(P, f64)], w: f64, run: f64) -> Option<Place> {
    let (mut best, mut least) = (None, f64::INFINITY);
    let long = run + 2.0 * LANDING;
    for i in 0..ring.len() {
        let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
        let len = (b[0] - a[0]).long(b[1] - a[1]);
        if len < long { continue }
        let u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
        let n = ((len - long) / 0.4).floor().min(40.0);
        for way in [1.0, -1.0] { piedmont_engine::files::breath().await; for k in 0..=n as usize {
            let foot = LANDING + if n > 0.0 { (len - long) * k as f64 / n } else { 0.0 };
            let t = if way > 0.0 { foot } else { len - foot };
            let s = Place { at: [a[0] + u[0] * t - u[1] * (w / 2.0), a[1] + u[1] * t + u[0] * (w / 2.0)], up: u.map(|v| v * way), open: -way };
            // from the wall to the far side of the way round
            let (u0, u1, nv) = (-s.open * (w / 2.0 - 0.04), s.open * (w / 2.0 + BESIDE), (long / 0.45).ceil());
            let ok = (0..=nv as usize).all(|j| [0.0, 0.35, 0.7, 1.0].iter().all(|f| { let p = s.on(u0 + (u1 - u0) * f, -LANDING + 0.04 + (long - 0.08) * j as f64 / nv); within(ring, p[0], p[1]) && !shut.iter().any(|h| within(h, p[0], p[1])) }));
            if !ok { continue }
            // nobody who has just come in stands against it
            let near = |d: &(P, P, f64)| { let x = [d.0[0] - d.1[0], d.0[1] - d.1[1]]; let q = s.of(x); let q = s.on(q[0].clamp(-w / 2.0, w / 2.0), q[1].clamp(0.0, run)); (q[0] - x[0]).long(q[1] - x[1]) < d.2 / 2.0 + 0.75 };
            if doors.iter().any(near) { continue }
            let mut c = doors.first().map_or(0.0, |d| ((d.0[0] - s.at[0]).long(d.0[1] - s.at[1]) - 3.0).abs());
            for (q, wide) in windows {
                let d = [q[0] - a[0], q[1] - a[1]];
                let (along, off, lo) = (d[0] * u[0] + d[1] * u[1], (d[0] * u[1] - d[1] * u[0]).abs(), if way > 0.0 { t } else { t - run });
                if off < 0.6 && along + wide / 2.0 > lo && along - wide / 2.0 < lo + run { c += 1.5 }
            }
            if c < least { (least, best) = (c, Some(s)) }
        } }
    }
    best
}
impl Stair {
    /// the well it leaves in the floor above and the ceiling under that: right through, to cut with
    pub fn well(&self) -> Hole { let p = self.place.on(0.0, self.run / 2.0); Hole { c: [p[0], p[1], 0.0], n: self.place.up, half: [self.w / 2.0, 1e5, self.run / 2.0] } }
    fn at(&self, u: f64, v: f64, z: f64) -> S { let p = self.place.on(u, v); [p[0], p[1], z] }
    /// an upright bar `t` thick between two places along it, each with from how high to how high
    fn bar(&self, out: &mut Vec<Face>, u: f64, t: f64, a: S, b: S, tint: S) {
        let (h, d) = (t / 2.0, self.place.up);
        let p = |du: f64, v: f64, z: f64| self.at(u + du, v, z);
        for k in [-1.0, 1.0] { out.push(Face::new(&[p(k * h, a[0], a[1]), p(k * h, b[0], b[1]), p(k * h, b[0], b[2]), p(k * h, a[0], a[2])], [d[1] * k, -d[0] * k, 0.0], tint)) }
        out.push(Face::new(&[p(-h, a[0], a[2]), p(h, a[0], a[2]), p(h, b[0], b[2]), p(-h, b[0], b[2])], [0.0, 0.0, 1.0], tint));
        for (q, k) in [(a, -1.0), (b, 1.0)] { out.push(Face::new(&[p(-h, q[0], q[1]), p(h, q[0], q[1]), p(h, q[0], q[2]), p(-h, q[0], q[2])], [d[0] * k, d[1] * k, 0.0], tint)) }
    }
    /// `tints`: of the treads, the trim and the wall under it
    pub fn faces(&self, ceiling: f64, size: Size, [wood, trim, wall]: [S; 3]) -> Vec<Face> {
        let (mut out, [z0, z1], d) = (vec![], self.z, self.place.up);
        let n = steps(z1 - z0, size.riser);
        let (r, g, h) = ((z1 - z0) / n, self.run / (n - 1.0), self.w / 2.0);
        let p = |u: f64, v: f64, z: f64| self.at(u, v, z);
        let under = |v: f64| if self.below { z0 + r / g * v - THICK } else { z0 };
        let side = |k: f64| [d[1] * k, -d[0] * k, 0.0];
        for i in 0..n as usize {
            let (v, z) = (i as f64 * g, z0 + i as f64 * r);
            out.push(Face::new(&[p(-h, v, z), p(h, v, z), p(h, v, z + r), p(-h, v, z + r)], [-d[0], -d[1], 0.0], trim));
            if i + 1 == n as usize { break }
            out.push(Face::new(&[p(-h, v, z + r), p(h, v, z + r), p(h, v + g, z + r), p(-h, v + g, z + r)], [0.0, 0.0, 1.0], wood));
            for k in [-1.0, 1.0] { out.push(Face::new(&[p(k * h, v, under(v)), p(k * h, v + g, under(v + g)), p(k * h, v + g, z + r), p(k * h, v, z + r)], side(k), wall)) }
        }
        if self.below { out.push(Face::new(&[p(-h, 0.0, under(0.0)), p(h, 0.0, under(0.0)), p(h, self.run, under(self.run)), p(-h, self.run, under(self.run))], [0.0, 0.0, -1.0], wall)) }
        else { out.push(Face::new(&[p(-h, self.run, z0), p(h, self.run, z0), p(h, self.run, z1), p(-h, self.run, z1)], [d[0], d[1], 0.0], wall)) }
        // the edges of the well, from the ceiling up to the floor over it
        for k in [-1.0, 1.0] { out.push(Face::new(&[p(k * h, 0.0, ceiling), p(k * h, self.run, ceiling), p(k * h, self.run, z1), p(k * h, 0.0, z1)], side(-k), trim)) }
        out.push(Face::new(&[p(-h, 0.0, ceiling), p(h, 0.0, ceiling), p(h, 0.0, z1), p(-h, 0.0, z1)], [d[0], d[1], 0.0], trim));
        // the rail up the flight, a post a step, and round the well on the floor it comes out on
        let (u, top) = (self.place.open * (h - 0.05), |v: f64| z0 + r + r / g * v);
        self.bar(&mut out, u, 0.06, [0.0, top(0.0) + RAIL - 0.07, top(0.0) + RAIL], [self.run, top(self.run) + RAIL - 0.07, top(self.run) + RAIL], wood);
        for i in 0..n as usize - 1 { let (v, z) = ((i as f64 + 0.5) * g, z0 + (i as f64 + 1.0) * r); self.bar(&mut out, u, 0.03, [v - 0.015, z, top(v) + RAIL - 0.07], [v + 0.015, z, top(v) + RAIL - 0.07], trim) }
        let (over, m) = (self.place.open * (h + 0.05), (self.run / 0.28).ceil());
        self.bar(&mut out, over, 0.06, [0.0, z1 + RAIL - 0.07, z1 + RAIL], [self.run, z1 + RAIL - 0.07, z1 + RAIL], wood);
        for i in 0..=m as usize { let v = 0.015 + (self.run - 0.03) * i as f64 / m; self.bar(&mut out, over, 0.03, [v - 0.015, z1, z1 + RAIL - 0.07], [v + 0.015, z1, z1 + RAIL - 0.07], trim) }
        if !self.above {
            self.bar(&mut out, 0.0, self.w + 0.1, [-0.08, z1 + RAIL - 0.07, z1 + RAIL], [-0.02, z1 + RAIL - 0.07, z1 + RAIL], wood);
            let k = (self.w / 0.28).ceil();
            for i in 0..=k as usize { self.bar(&mut out, -h + self.w * i as f64 / k, 0.03, [-0.065, z1, z1 + RAIL - 0.07], [-0.035, z1, z1 + RAIL - 0.07], trim) }
        }
        out
    }
    /// what carries whoever goes up it: one slope, from half a step before its foot to the floor above
    pub fn ramp(&self, size: Size) -> [S; 4] { let h = self.w / 2.0; [self.at(-h, -size.tread / 2.0, self.z[0]), self.at(h, -size.tread / 2.0, self.z[0]), self.at(h, self.run, self.z[1]), self.at(-h, self.run, self.z[1])] }
    /// its rails, and what is under the lowest of them
    pub fn solids(&self) -> Vec<Boxed> {
        let (mut out, h, [z0, z1]) = (vec![], self.w / 2.0, self.z);
        let mut put = |u: P, v: P, z: P| out.push(Boxed { c: self.place.on((u[0] + u[1]) / 2.0, (v[0] + v[1]) / 2.0), u: self.place.up, half: [(v[1] - v[0]) / 2.0, (u[1] - u[0]) / 2.0], z });
        let rail = |at: f64| if self.place.open > 0.0 { [at, at + 0.05] } else { [-at - 0.05, -at] };
        const N: usize = 5;
        for i in 0..N {
            let f = |i: usize| i as f64 / N as f64;
            put(rail(h - 0.05), [self.run * f(i), self.run * f(i + 1)], [if self.below { z0 + (z1 - z0) * f(i) - THICK } else { z0 }, z0 + (z1 - z0) * f(i + 1) + RAIL])
        }
        put(rail(h), [0.0, self.run], [z1 - THICK, z1 + RAIL]);
        if !self.above { put([-h, h], [-0.08, -0.02], [z1 - THICK, z1 + RAIL]) }
        // under the lowest is a cupboard nobody goes into
        if !self.below { put([-h, h], [self.run - 0.06, self.run - 0.01], [z0, z1 - THICK]) }
        out
    }
}
