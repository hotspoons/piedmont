//! What grows: a plant from its form, corner for corner as treegen.ts of the web game grows it. That one is forked from
//! @dgreenheck/ez-tree (MIT, Copyright (c) 2024 Daniel Greenheck; the text is in LICENSE-ez-tree beside this file).
//! Limbs grow out to the envelope of a crown; leaves are cards at real size; each card and small branch has a rank, and
//! the buffers are in its order, so that the first part of them is a thinner crown. Y is up, the foot is the origin.
use piedmont_core::Long;
use super::{Form, Profile};
use piedmont_engine::files::breath;

type V = [f64; 3];
const UP: V = [0.0, 1.0, 0.0];
fn add(a: V, b: V, k: f64) -> V { [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k] }
fn mul(a: V, k: f64) -> V { [a[0] * k, a[1] * k, a[2] * k] }
fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn sub(a: V, b: V) -> V { add(a, b, -1.0) }
fn cross(a: V, b: V) -> V { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
fn unit(a: V) -> V { let l = dot(a, a).sqrt(); if l > 0.0 { mul(a, 1.0 / l) } else { a } }
fn mix(a: V, b: V, k: f64) -> V { add(a, sub(b, a), k) }

/// the web game's own row of numbers
pub struct Rng(pub u32);
impl Rng {
    pub fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let s = self.0;
        let mut t = (s ^ (s >> 15)).wrapping_mul(1 | s);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        (t ^ (t >> 14)) as f64 / 4294967296.0
    }
    fn pm(&mut self, v: f64) -> f64 { (self.next() - 0.5) * 2.0 * v }
}

/// A corner of leaf or wood. `off`: from its own middle, along which it shrinks when the plant is thinned.
/// `rank`: 0 to 1, last to go first; `open`: how much sky it sees; `flex`: how far wind moves it; `own`: a number of its own.
#[derive(Clone, Copy, Default)]
pub struct Corner { pub at: [f32; 3], pub normal: [f32; 3], pub uv: [f32; 2], pub off: [f32; 3], pub rank: f32, pub open: f32, pub flex: f32, pub own: f32 }
/// shares of a crown the buffers can be drawn to
pub const BUCKETS: [f64; 4] = [1.0, 0.5, 0.25, 0.13];
#[derive(Default)]
pub struct Plant {
    pub leaves: Vec<Corner>, pub wood: Vec<Corner>,
    /// three to a triangle; those of the wood that follow `coarse` are the same wood in half the rings and half the sides
    pub leaf: Vec<u32>, pub bark: Vec<u32>, pub coarse: usize,
    /// how much of each list makes a share of the plant (`BUCKETS`); of the coarse wood, counted from `coarse`
    pub leaf_to: [usize; 4], pub bark_to: [usize; 4], pub coarse_to: [usize; 4],
    pub height: f64, pub radius: f64, pub cards: usize,
}

fn profile(p: Profile, t: f64) -> f64 {
    let u = t.clamp(0.0, 1.0);
    let up = |v: f64| v.max(0.0);
    match p {
        Profile::Dome => up(1.0 - u.powf(2.4)).powf(0.6) * (0.72 + 0.28 * (u * 4.0).min(1.0)),
        Profile::Round => up(1.0 - (2.0 * u - 0.9).powi(2) / 1.22).sqrt(),
        Profile::Cone => (1.0 - u).max(0.03) * (0.75 + 0.25 * (u * 6.0).min(1.0)),
        Profile::Spire => (1.0 - u).powf(0.8).max(0.03) * (0.85 + 0.15 * (u * 8.0).min(1.0)),
        Profile::Vase => (std::f64::consts::PI * (0.12 + 0.8 * u.powf(0.9))).sin().powf(0.8).max(0.05),
        Profile::Column => up(1.0 - u.powi(3)).powf(0.6) * (0.6 + 0.4 * (u * 3.0).min(1.0)),
        Profile::Flat => up(1.0 - u.powi(5)).sqrt() * (0.45 + 0.55 * u),
        Profile::Open => up(1.0 - (1.7 * u - 0.75).powi(2)).sqrt(),
    }
}

/// where the skin of a parent lies under a limb that leaves it
struct Skin { limb: std::sync::Arc<Vec<Ring>>, from: Ring, dir: V, wide: f64, reach: f64, t: f64, len: f64, r: f64 }
impl Skin {
    fn reach_of(from: &Ring, dir: V, wide: f64, e: V) -> f64 {
        let (we, wd, r) = (dot(e, from.d), dot(dir, from.d), from.r * 0.95);
        let (a, b, c) = ((1.0 - wd * wd).max(0.03), -we * wd * wide, wide * wide * (1.0 - we * we) - r * r);
        (-b + (b * b - a * c).max(0.0).sqrt()) / a
    }
    fn at(&self, e: V) -> V {
        let s0 = Self::reach_of(&self.from, self.dir, self.wide, e).min(self.reach);
        let s1 = s0 + (self.reach - s0) * self.t;
        add(if self.t > 0.0 { ring(&self.limb, s1 / self.len).p } else { add(self.from.p, self.dir, s1) }, e, self.r)
    }
}
#[derive(Clone, Default)]
struct Ring { p: V, d: V, r: f64, /** at a joint: the parent's axis there, how far to take its roundness, and where its skin lies */ joint: Option<std::sync::Arc<(V, f64, Skin)>> }
impl Plant {
    /// Leaves it a share of its foliage, 0 to 1, each card of that a little larger. Here alone a season takes leaves: the mesh, its shadow, the
    /// picture of it far off and the rays are all made of what is left, so none of them can have a leaf that another has not.
    pub fn shed(&mut self, share: f64) {
        if share >= 0.999 { return }
        debug_assert_eq!(self.leaves.len(), self.cards * 4);
        let n = (self.cards as f64 * share.max(0.0)).round() as usize;
        self.leaves.truncate(n * 4);
        self.leaf.truncate(n * 6);
        let more = (1.0 / share.max(1e-3).sqrt()).min(1.25) as f32;
        for (i, c) in self.leaves.iter_mut().enumerate() {
            c.rank = ((i / 4) as f32 + 0.5) / n as f32;
            for k in 0..3 { c.at[k] += c.off[k] * (more - 1.0); c.off[k] *= more }
        }
        self.cards = n;
        self.leaf_to = BUCKETS.map(|b| (n as f64 * b).ceil() as usize * 6);
    }
}
struct Branch { rings: Vec<Ring>, segs: usize, rank: f64, level: u8, flex: f64 }

fn ring(rings: &[Ring], t: f64) -> Ring {
    let x = (t * (rings.len() as f64 - 1.0)).max(0.0).min(rings.len() as f64 - 1.001);
    let (i, k) = (x.floor() as usize, x - x.floor());
    let (a, c) = (&rings[i], &rings[i + 1]);
    Ring { p: mix(a.p, c.p, k), d: unit(mix(a.d, c.d, k)), r: a.r + (c.r - a.r) * k, joint: None }
}
fn sparse(r: &[Ring], n: usize) -> Vec<Ring> { r.iter().enumerate().filter(|(i, _)| i % n == 0 || *i == r.len() - 1).map(|(_, r)| r.clone()).collect() }
/// Sweep a path from `p` along `d`, turning by its own momentum, by gnarl and toward up or down.
#[allow(clippy::too_many_arguments)]
fn sweep(rnd: &mut Rng, p: V, d: V, len: f64, n: usize, r0: f64, r1: f64, gnarl: f64, lift: f64, power: f64) -> Vec<Ring> {
    let (mut q, mut dir, mut turn) = (p, unit(d), [0.0; 3]);
    (0..=n).map(|i| {
        let ring = Ring { p: q, d: dir, r: r0 + (r1 - r0) * (i as f64 / n as f64).powf(power), joint: None };
        q = add(q, dir, len / n as f64);
        // the turning has memory, so that a limb bends in elbows and does not shiver
        turn = mul(turn, 0.55);
        turn = add(turn, [rnd.pm(gnarl), rnd.pm(gnarl * 0.6), rnd.pm(gnarl)], 1.0);
        dir = unit(add(add(dir, turn, 1.0), UP, lift / n as f64));
        ring
    }).collect()
}
struct Seat { p: V, d: V, w: f64 }
fn seat(rnd: &mut Rng, seats: &mut Vec<Seat>, rings: &[Ring], from: f64, w: f64) {
    let n = (rings.len() as f64 * 1.5).round().max(3.0);
    for i in 0..n as usize { let c = ring(rings, from + (1.0 - from) * (i as f64 + rnd.next()) / n); seats.push(Seat { p: c.p, d: c.d, w }) }
}
/// how a crown shades itself: leaf in a coarse grid of the space it fills
struct Shade { grid: Vec<f32>, ext: f64, h: f64 }
const G: usize = 18;
impl Shade {
    fn cell(&self, p: V) -> Option<usize> {
        let g = G as f64;
        let (x, y, z) = ((((p[0] / self.ext) * 0.5 + 0.5) * g).floor(), (p[1] / (self.h * 1.04) * g).floor(), (((p[2] / self.ext) * 0.5 + 0.5) * g).floor());
        (x >= 0.0 && y >= 0.0 && z >= 0.0 && x < g && y < g && z < g).then(|| (y as usize * G + z as usize) * G + x as usize)
    }
    fn open(&self, p: V) -> f64 {
        const DIRS: [([f64; 3], f64); 9] = [([0.0, 1.0, 0.0], 3.0), ([0.7, 0.7, 0.0], 2.0), ([-0.7, 0.7, 0.0], 2.0), ([0.0, 0.7, 0.7], 2.0), ([0.0, 0.7, -0.7], 2.0), ([1.0, 0.0, 0.0], 1.0), ([-1.0, 0.0, 0.0], 1.0), ([0.0, 0.0, 1.0], 1.0), ([0.0, 0.0, -1.0], 1.0)];
        let step = self.ext / 6.0;
        let (mut sum, mut w) = (0.0, 0.0);
        for (d, k) in DIRS {
            let mut depth = 0.0;
            for i in 1..=7 { if let Some(c) = self.cell(add(p, d, step * i as f64)) { depth += self.grid[c] as f64 * step } }
            sum += k * (-0.5 * depth).exp();
            w += k;
        }
        sum / w
    }
}

/// `card`: the size of a twig, metres; `detail`: 1 for a tree; `cover`: how much of a card its leaves fill.
pub async fn grow(f: &Form, card: f64, seed: u32, detail: f64, cover: f64) -> Plant {
    use std::f64::consts::PI;
    let rnd = &mut Rng(seed);
    let small = detail <= 0.25;
    let h = f.height;
    let y0 = h * f.base;
    let (mut branches, mut seats): (Vec<Branch>, Vec<Seat>) = Default::default();
    let envelope = |y: f64| f.crown * profile(f.profile, (y - y0) / (h - y0).max(0.01));
    let stems = f.stems as f64;
    let round = |v: f64| (v + 0.5).floor();
    let mut started = false;
    for s in 0..f.stems {
        let lean = if f.stems > 1 { 0.28 + rnd.next() * 0.3 } else if f.fork >= 0.85 { 0.012 } else { 0.03 };
        let az0 = s as f64 / stems * PI * 2.0 + rnd.next();
        let foot = if f.stems > 1 { [az0.cos() * f.trunk * 1.6, 0.0, az0.sin() * f.trunk * 1.6] } else { [0.0; 3] };
        let tall = h * if f.stems > 1 { 0.78 + 0.2 * rnd.next() } else { 1.0 };
        let straight = f.palm || f.fork >= 1.0;
        let mut trunk = sweep(rnd, [foot[0], -0.7, foot[2]], [az0.cos() * lean, 1.0, az0.sin() * lean], tall * if f.palm { 1.0 } else { 0.97 } + 0.7, if straight { 22 } else { 20 }, f.trunk * 1.12, f.trunk * if f.palm { 0.8 } else { 0.07 },
            f.gnarl * if f.palm { 0.03 } else if f.fork >= 0.85 { 0.014 } else { 0.07 }, if f.fork >= 0.85 { 0.9 } else { 0.25 }, if f.palm { 1.0 } else { 0.82 });
        // a stem that forks hands most of its wood to the limbs there
        if !straight { for r in &mut trunk { let t = r.p[1] / tall; if t > f.fork { r.r *= 1.0 - 0.5 * ((t - f.fork) / 0.14).min(1.0) } } }
        branches.push(Branch { rings: if small { sparse(&trunk, 3) } else { trunk.clone() }, segs: if small { 4 } else { 2 * round(9.0 * detail).max(7.0) as usize }, rank: 0.0, level: 0, flex: 0.05 });
        if f.palm { seats.push(Seat { p: trunk[trunk.len() - 1].p, d: UP, w: 1.0 }); started = true; continue }
        seat(rnd, &mut seats, &trunk, 0.86, 0.6);
        let nl = round(f.limbs / stems).max(2.0);
        let mut az = rnd.next() * PI * 2.0;
        for i in 0..nl as usize {
            breath().await;
            let mut u = (i as f64 + 0.25 + rnd.next() * 0.5) / nl;
            if f.whorl > 0 {
                let w = f.whorl as f64;
                u = ((i as f64 / w).floor() + 0.3 + rnd.next() * 0.12) / (nl / w).ceil();
                az += PI * 2.0 / w + rnd.pm(0.35) + if i % f.whorl as usize == 0 { 0.6 } else { 0.0 };
            } else { az += 2.39996 + rnd.pm(0.45) }
            // limbs leave a forking stem below the crown they fill, and an upright stem level with it
            let yb = if straight { y0 + (h * 0.98 - y0) * u } else { y0 * 0.82 + (h * (f.fork + 0.12).max(0.6) - y0 * 0.82) * u };
            let from = ring(&trunk, ((yb + 0.7) / (tall + 0.7)).min(0.97));
            let ang = (f.angle[0] + (f.angle[1] - f.angle[0]) * u) * PI / 180.0 + rnd.pm(0.13);
            let dir = [az.cos() * ang.sin(), ang.cos(), az.sin() * ang.sin()];
            // walk out until the envelope is met: that is how long this limb is
            let (mut probe, mut pd, mut len, step) = (from.p, dir, 0.0, (f.crown / 14.0).max(0.1));
            while len < h {
                probe = add(probe, pd, step);
                pd = unit(add(pd, UP, f.lift * step / f.crown));
                len += step;
                let e = envelope((y0 + 0.02 * h).max(probe[1]));
                if probe[1] > h * 0.985 || (probe[0] - foot[0] * 0.5).long(probe[2] - foot[2] * 0.5) > e { break }
            }
            len = (len * (0.8 + rnd.next() * 0.28)).max(f.crown * 0.12).min(f.crown * 1.35);
            let r0 = (f.trunk * if straight { 0.2 } else { 0.42 } * (len / f.crown).min(1.3).sqrt()).max(0.006).min(from.r * 0.72);
            let limb = std::sync::Arc::new(sweep(rnd, from.p, dir, len, 9, r0, (r0 * 0.14).max(0.004), f.gnarl * 0.2, f.lift * len / f.crown, 0.8));
            // The joint: the limb's first ring lies ON the parent's skin, an ellipse wider than the limb, and the next draw it in.
            let (dir0, wide) = (unit(dir), (r0 * 1.45).min(from.r * 0.86));
            let e1 = unit(cross(dir0, from.d));
            let e2 = cross(e1, dir0);
            let far = |e: V| Skin::reach_of(&from, dir0, wide, e);
            let reach = (far(e2).max(far(mul(e2, -1.0))).max(far(e1)) + r0 * 1.8).min(len * 0.45);
            let mut whole: Vec<Ring> = [0.0, 0.22, 0.55, 1.0].into_iter().map(|t: f64| {
                let c = ring(&limb, reach * t / len);
                let k = (1.0 - t) * (1.0 - t);
                let r = c.r + (wide - c.r) * k;
                let axis = add(from.p, from.d, dot(sub(c.p, from.p), from.d));
                Ring { p: c.p, d: c.d, r, joint: Some(std::sync::Arc::new((axis, k, Skin { limb: limb.clone(), from: from.clone(), dir: dir0, wide, reach, t, len, r }))) }
            }).collect();
            whole.extend(limb.iter().enumerate().filter(|(j, _)| *j as f64 * len / 9.0 > reach * 1.15).map(|(_, r)| r.clone()));
            let segs = if small { 3 } else { 2 * round(if straight { 2.5 } else { 4.5 } * detail).max(if straight { 2.0 } else { 4.0 }) as usize };
            branches.push(Branch { rings: if small { sparse(&limb, 3) } else { whole }, segs, rank: 0.02 + 0.06 * rnd.next(), level: 1, flex: 0.35 });
            seat(rnd, &mut seats, &limb, if straight { 0.3 } else { 0.55 }, 1.0);
            let ns = round(f.subs * (0.6 + 0.5 * (len / f.crown))).max(1.0);
            for k in 0..ns as usize {
                let t = if straight { 0.22 } else { 0.3 } + (k as f64 + rnd.next() * 0.7) / ns * 0.68;
                let c = ring(&limb, t);
                let mut side = unit(cross(c.d, UP));
                if dot(side, side) < 0.1 { side = [1.0, 0.0, 0.0] }
                let up2 = unit(cross(side, c.d));
                let roll = if f.whorl > 0 || straight { (if k % 2 == 1 { 0.0 } else { PI }) + rnd.pm(0.5) } else { k as f64 * 2.39996 + rnd.pm(0.4) };
                let out = add(mul(side, roll.cos()), up2, roll.sin());
                let d2 = unit(add(mul(c.d, 0.62), out, 0.8));
                let l2 = len * f.sub_length * (1.15 - 0.6 * t) * (0.75 + rnd.next() * 0.5);
                let r2 = (r0 * 0.4).max(0.004).min(c.r * 0.75);
                let twig = sweep(rnd, c.p, d2, l2, 5, r2, (r2 * 0.25).max(0.0025), f.gnarl * 0.26, f.lift * l2 / f.crown * 1.1, 1.0);
                branches.push(Branch { rings: if small { sparse(&twig, 3) } else { twig.clone() }, segs: round(4.0 * detail).max(3.0) as usize, rank: 0.12 + 0.86 * rnd.next(), level: 2, flex: 0.7 });
                seat(rnd, &mut seats, &twig, 0.3, 0.7);
                // the third order: the fine wood that carries the leaves and fills the space between limbs
                let nt = round(f.twigs * (0.5 + 0.7 * (l2 / (f.crown * 0.4)).min(1.4))).max(2.0);
                for q in 0..nt as usize {
                    let c3 = ring(&twig, 0.2 + (q as f64 + rnd.next()) / nt * 0.78);
                    let a3 = q as f64 * 2.39996 + rnd.pm(0.5);
                    let mut s3 = cross(c3.d, UP);
                    if dot(s3, s3) < 0.05 { s3 = [1.0, 0.0, 0.0] }
                    let s3 = unit(s3);
                    let o3 = add(mul(s3, a3.cos()), cross(s3, c3.d), a3.sin());
                    let d3 = unit(add(mul(c3.d, 0.55), o3, 0.85));
                    let l3 = (l2 * 0.5 * (0.6 + rnd.next() * 0.7)).max(card * 0.5);
                    let tw = sweep(rnd, c3.p, d3, l3, 2, (r2 * 0.4).max(0.0035).min(c3.r * 0.8), 0.002, f.gnarl * 0.34, f.lift * l3 / f.crown, 1.0);
                    let rank = if small { 0.0 } else { 0.3 + 0.7 * rnd.next() };
                    seat(rnd, &mut seats, &tw, 0.15, 1.0);
                    if !small { branches.push(Branch { rings: tw, segs: 3, rank, level: 3, flex: 0.9 }) }
                }
            }
        }
        for _ in 0..f.stubs {
            let c = ring(&trunk, f.base * (0.35 + 0.65 * rnd.next()));
            let a = rnd.next() * PI * 2.0;
            let d = [a.cos(), rnd.pm(0.25), a.sin()];
            let len = f.crown * (0.12 + 0.3 * rnd.next());
            let rings = sweep(rnd, c.p, d, len, 4, 0.022, 0.006, f.gnarl * 0.3, -0.1, 1.0);
            branches.push(Branch { rings, segs: 4, rank: 0.2 + 0.7 * rnd.next(), level: 2, flex: 0.2 });
        }
        started = true;
    }
    debug_assert!(started);

    // Twigs. Leaf area, not a count of cards: about five layers of leaf over the ground the crown covers, whatever share of a card a twig fills.
    let footprint = PI * f.crown * (f.crown + (h - y0) * 0.45);
    let want = footprint * 4.2 * (f.cards / 2600.0) / (card * card * 0.92 * cover);
    let n = round(if f.palm { f.cards } else { want.clamp(12.0, 7500.0) });
    let mut total = 0.0;
    let cum: Vec<f64> = seats.iter().map(|s| { total += s.w; total }).collect();
    let centre = [0.0, y0 + (h - y0) * 0.42, 0.0];
    struct Card { p: V, d: V, n: V, size: f64 }
    let mut cards: Vec<Card> = (0..n as usize).map(|i| {
        if f.palm {
            // fronds by the golden angle: young ones stand up, old ones hang against the stem
            let (age, a) = ((i as f64 + 0.5) / n, i as f64 * 2.39996);
            let el = 1.3 - f.hang * age;
            let d = [a.cos() * el.cos(), el.sin(), a.sin() * el.cos()];
            let up = unit(add(add(UP, d, -d[1]), [rnd.pm(0.35), 0.0, rnd.pm(0.35)], 1.0));
            return Card { p: add(seats[0].p, UP, -0.4 * age), d, n: up, size: card * (0.85 + 0.3 * rnd.next()) }
        }
        // one draw to each equal slice of the whole weight, so that the crown has no holes by chance
        let x = (i as f64 + rnd.next()) / n * total;
        let s = &seats[cum.partition_point(|c| *c < x).min(cum.len() - 1)];
        let out = unit(sub(s.p, centre));
        let d = unit(add(add(s.d, out, 0.45), [rnd.pm(0.75), rnd.pm(0.6) - f.hang * 1.3, rnd.pm(0.75)], 1.0));
        // a spray holds its face to the light: up and out, with plenty of disorder
        let v = add(mul(out, 0.6), [rnd.pm(0.8), 0.75 + rnd.pm(0.6), rnd.pm(0.8)], 1.0);
        let mut v = unit(add(v, d, -dot(v, d)));
        if dot(v, v) <= 0.5 { v = unit(add([1.0, 0.0, 0.0], d, -d[0])) }
        Card { p: s.p, d, n: v, size: card * (0.72 + 0.5 * rnd.next()) }
    }).collect();
    // in no order: then the first of them, however many, are a fair sample of the crown
    for i in (1..cards.len()).rev() { let j = (rnd.next() * (i + 1) as f64).floor() as usize; cards.swap(i, j) }
    breath().await;

    let ext = cards.iter().fold(f.crown, |e, c| e.max(c.p[0].long(c.p[2]) + c.size * 0.6));
    let mut shade = Shade { grid: vec![0.0; G * G * G], ext, h };
    let volume = (2.0 * ext / G as f64).powi(2) * (h * 1.04 / G as f64);
    for c in &cards { if let Some(k) = shade.cell(add(c.p, c.d, c.size * 0.45)) { shade.grid[k] = (shade.grid[k] as f64 + c.size * c.size * 0.42 / volume) as f32 } }

    let mut out = Plant { radius: ext, cards: cards.len(), leaves: Vec::with_capacity(cards.len() * 4), leaf: Vec::with_capacity(cards.len() * 6), ..Default::default() };
    let mut top = 0.0f64;
    let f3 = |v: V| v.map(|v| v as f32);
    for (i, c) in cards.iter().enumerate() {
        if i % 256 == 255 { breath().await }
        let (side, mid) = (unit(cross(c.d, c.n)), add(c.p, c.d, c.size * 0.5));
        let o = shade.open(mid);
        let (u0, v0, flip) = ((i % 2) as f64 * 0.5, ((i >> 1) % 2) as f64 * 0.5, if rnd.next() < 0.5 { -1.0 } else { 1.0 });
        let (flex, own) = ((mid[0].long(mid[2]) / f.crown.max(0.3) * 0.7 + 0.3).min(1.0), rnd.next());
        for k in 0..4 {
            let (a, up) = (if k == 0 || k == 3 { -1.0 } else { 1.0 }, if k < 2 { 0.0 } else { 1.0 });
            let mut v = add(add(c.p, side, a * c.size * 0.5), c.d, up * c.size);
            // the tip of a spray bows under its own weight
            v[1] -= up * c.size * if f.palm { 0.35 } else { 0.1 };
            top = top.max(v[1]);
            // the crown is a volume: its normal is the envelope's, with some of the card's own
            let mut bent = sub(v, centre);
            bent[1] *= f.crown / ((h - y0) * 0.55).max(0.5);
            let bent = unit(add(mul(unit(bent), 0.8), c.n, 0.45));
            out.leaves.push(Corner { at: f3(v), normal: f3(bent), uv: [(u0 + (a * flip * 0.5 + 0.5) * 0.5) as f32, (v0 + up * 0.5) as f32], off: f3(sub(v, mid)), rank: ((i as f64 + 0.5) / cards.len() as f64) as f32, open: o as f32, flex: flex as f32, own: own as f32 });
        }
        let b = i as u32 * 4;
        out.leaf.extend([b, b + 1, b + 2, b, b + 2, b + 3]);
    }
    out.leaf_to = BUCKETS.map(|b| (cards.len() as f64 * b).ceil() as usize * 6);

    // the wood, by rank
    branches.sort_by(|a, b| a.rank.total_cmp(&b.rank));
    let mut coarse: Vec<u32> = vec![];
    let mut ends: Vec<(f64, usize, usize)> = vec![];
    let flare = (f.trunk * 3.2).max(0.35);
    let lobes = 5.0 + (rnd.next() * 3.0).floor();
    let phase = rnd.next() * 6.0;
    for (nth, b) in branches.iter().enumerate() {
        if nth % 16 == 15 { breath().await }
        let base = out.wood.len() as u32;
        // a frame carried along the path, so that the bark does not twist
        let d0 = b.rings[0].d;
        let mut x = add([1.0, 0.0, 0.0], d0, -d0[0]);
        if dot(x, x) < 0.05 { x = add([0.0, 0.0, 1.0], d0, -d0[2]) }
        x = unit(x);
        // bark is laid in metres round and along, a whole number of times round
        let times = round(b.rings[0].r * 6.28 / 0.9).max(1.0);
        let mut along = rnd.next();
        let full;
        let rings: &[Ring] = if b.level == 0 && !small {
            full = std::iter::once(b.rings[0].clone()).chain([0.0, 0.1, 0.22, 0.4, 0.7].map(|q| ring(&b.rings, (q * flare * 1.6 + 0.7) / (h + 0.7)))).chain(b.rings.iter().filter(|r| r.p[1] > flare * 1.7).cloned()).collect::<Vec<_>>();
            &full
        } else { &b.rings };
        for (i, r) in rings.iter().enumerate() {
            if i > 0 { let d = sub(r.p, rings[i - 1].p); along += dot(d, d).sqrt() / 0.9 }
            x = unit(add(x, r.d, -dot(x, r.d)));
            let z = cross(r.d, x);
            let o = shade.open(r.p);
            let fl = if b.level == 0 && !f.palm { (-r.p[1].max(0.0) / (flare * 0.42)).exp() } else { 0.0 };
            // the ground shades the foot of the trunk
            let foot = if b.level == 0 { 0.45 + 0.55 * (r.p[1].max(0.0) / 0.6).min(1.0) } else { 1.0 };
            for s in 0..=b.segs {
                let th = s as f64 / b.segs as f64 * PI * 2.0;
                let lobe = (th * lobes + phase).cos() * 0.5 + 0.5;
                let rad = r.r * (1.0 + fl * (f.flare + f.buttress * lobe * lobe));
                let mut n = add(mul(x, th.cos()), z, th.sin());
                let off = mul(n, rad);
                let p = match &r.joint { Some(j) => j.2.at(n), None => add(r.p, off, 1.0) };
                n = unit(add(n, UP, fl * 0.5));
                if let Some(j) = &r.joint { n = unit(add(mul(n, 1.0 - j.1), unit([p[0] - j.0[0], 0.0, p[2] - j.0[2]]), j.1)) }
                out.wood.push(Corner { at: f3(p), normal: f3(n), uv: [(s as f64 / b.segs as f64 * times) as f32, along as f32], off: f3(off), rank: b.rank as f32, open: (o * foot) as f32, flex: (b.flex * i as f64 / rings.len() as f64) as f32, own: phase as f32 });
            }
        }
        let (row, last) = (b.segs as u32 + 1, rings.len() - 1);
        for i in 0..last as u32 { for s in 0..b.segs as u32 { let p = base + i * row + s; out.bark.extend([p, p + 1, p + row, p + 1, p + row + 1, p + row]) } }
        // the same branch where it is a pixel or two wide: every other ring, and every other side where four remain
        let by = if b.segs >= 8 { 2 } else { 1 };
        for i in (0..last).step_by(2) { for s in (0..b.segs as u32).step_by(by as usize) {
            let (p, q) = (base + i as u32 * row + s, base + last.min(i + 2) as u32 * row + s);
            coarse.extend([p, p + by, q, p + by, q + by, q]);
        } }
        top = top.max(b.rings[b.rings.len() - 1].p[1]);
        ends.push((b.rank, out.bark.len(), coarse.len()));
    }
    let to = BUCKETS.map(|b| *ends.iter().rev().find(|e| b >= 1.0 || e.0 <= b).unwrap_or(&ends[0]));
    (out.bark_to, out.coarse_to, out.coarse, out.height) = (to.map(|e| e.1), to.map(|e| e.2), out.bark.len(), top);
    out.bark.extend(coarse);
    out
}
/// The same species where it stands among others: a taller, narrower crown that starts high.
pub fn forest(f: &Form) -> Form {
    let conifer = f.fork >= 1.0;
    Form { height: f.height * 1.12, trunk: f.trunk * 0.74, base: f.base.max((f.base + if conifer { 0.2 } else { 0.3 }).min(0.62)), crown: f.crown * if conifer { 0.82 } else { 0.56 }, fork: if conifer { 1.0 } else { f.fork.max(0.62) },
        limbs: (f.limbs * if conifer { 0.8 } else { 1.0 } + 0.5).floor(), angle: [f.angle[0] * 0.82, f.angle[1] * 0.9], gnarl: f.gnarl * 0.55, lift: f.lift + 0.25, cards: (f.cards * 0.62 + 0.5).floor(), stubs: f.stubs + 5, ..*f }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_same_trees_as_the_page() {
        for line in include_str!("../../tests/fixtures/trees.txt").lines() {
            let mut w = line.split(' ');
            let (id, stand) = (w.next().unwrap(), w.next().unwrap() == "1");
            let want: Vec<f64> = w.map(|v| v.parse().unwrap()).collect();
            let s = super::super::species::SPECIES.iter().find(|s| s.id == id).unwrap();
            let form = if stand { forest(&s.form) } else { s.form };
            let p = piedmont_engine::files::Work::new(None, move |_| async move { grow(&form, s.twig.card, 7, 1.0, 0.4).await }).make(Ok(vec![])).finish();
            let mut got = vec![p.cards as f64, p.leaves.len() as f64, p.wood.len() as f64, p.coarse as f64, p.height, p.radius];
            let sum = |c: &[Corner], f: &dyn Fn(&Corner) -> Vec<f32>| { let mut v = vec![0.0; f(&c[0]).len()]; for c in c { for (v, a) in v.iter_mut().zip(f(c)) { *v += a as f64 } } v };
            for (c, four) in [(&p.leaves, true), (&p.wood, false)] {
                got.extend(sum(c, &|c| c.at.to_vec()));
                got.extend(sum(c, &|c| c.normal.to_vec()));
                got.extend(sum(c, &|c| if four { vec![c.rank, c.open, c.flex, c.own] } else { vec![c.rank, c.open, c.flex] }));
            }
            assert_eq!(got.len(), want.len());
            for (i, (g, w)) in got.iter().zip(&want).enumerate() { assert!((g - w).abs() < 0.02 + w.abs() * 1e-5, "{id} {stand}: number {i} is {g}, the page's {w}") }
        }
    }
}
