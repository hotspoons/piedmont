//! The shapes of what stands about a street, each made once (`world/furniture.ts`, `world/streetkit.ts`, `world/signs.ts`,
//! much abridged). x is to the right of whoever looks a thing in the face, y up, and z towards them; metres.
pub use crate::props::Shape;
use crate::letters::Signs;
use piedmont_render::Shapes;
use std::collections::HashMap;

type S = [f64; 3];
type P = [f64; 2];
const ZINC: S = [0.36, 0.38, 0.39];
/// the `mark` of a sign (shaders/dirt.wgsl)
const SHEETING: u8 = 6;
const POLE: S = [0.26, 0.275, 0.283];
const BLACK: S = [0.012, 0.012, 0.012];
const RED: S = [0.42, 0.012, 0.018];
const WHITE: S = [0.72, 0.72, 0.7];
const WOOD: S = [0.24, 0.15, 0.085];
const GREEN: S = [0.02, 0.07, 0.04];
const BLUE: S = [0.012, 0.045, 0.2];
const CONCRETE: S = [0.4, 0.385, 0.35];
const LIME: S = [0.55, 0.72, 0.03];

impl Shape<'_> {
    /// a flat face, its corners against the clock as it is seen, in linear light
    pub fn face(&mut self, at: &[S], tint: S) {
        self.tint = tint;
        let (u, v) = ([0, 1, 2].map(|i| at[1][i] - at[0][i]), [0, 1, 2].map(|i| at[2][i] - at[0][i]));
        let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        let l = n.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9);
        let ids: Vec<u32> = at.iter().map(|p| self.point(*p, n.map(|v| v / l))).collect();
        for k in 1..ids.len() - 1 { self.three([ids[0], ids[k], ids[k + 1]]) }
    }
    /// a box between two corners
    pub fn block(&mut self, a: S, b: S, tint: S) {
        let c = |x: usize, y: usize, z: usize| [[a[0], b[0]][x], [a[1], b[1]][y], [a[2], b[2]][z]];
        for f in [[c(0, 0, 1), c(1, 0, 1), c(1, 1, 1), c(0, 1, 1)], [c(1, 0, 0), c(0, 0, 0), c(0, 1, 0), c(1, 1, 0)], [c(1, 0, 1), c(1, 0, 0), c(1, 1, 0), c(1, 1, 1)], [c(0, 0, 0), c(0, 0, 1), c(0, 1, 1), c(0, 1, 0)], [c(0, 1, 1), c(1, 1, 1), c(1, 1, 0), c(0, 1, 0)], [c(0, 0, 0), c(1, 0, 0), c(1, 0, 1), c(0, 0, 1)]] { self.face(&f, tint) }
    }
    /// a round bar of `n` sides from one place to another, as thick as said at each end; the far end is closed
    pub fn tube(&mut self, a: S, b: S, r: P, n: usize, tint: S) {
        self.tint = tint;
        let d = [0, 1, 2].map(|i| b[i] - a[i]);
        let l = d.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9);
        let d = d.map(|v| v / l);
        let cross = |a: S, b: S| [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        let u = cross(d, if d[1].abs() < 0.8 { [0.0, 1.0, 0.0] } else { [1.0, 0.0, 0.0] });
        let l = u.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9);
        let u = u.map(|v| v / l);
        let w = cross(d, u);
        let out = |k: usize| { let (s, c) = (k as f64 * std::f64::consts::TAU / n as f64).sin_cos(); [0, 1, 2].map(|i| u[i] * c + w[i] * s) };
        let rings: Vec<[u32; 2]> = (0..n).map(|k| { let o = out(k); [self.point([0, 1, 2].map(|i| a[i] + o[i] * r[0]), o), self.point([0, 1, 2].map(|i| b[i] + o[i] * r[1]), o)] }).collect();
        for k in 0..n { let (p, q) = (rings[k], rings[(k + 1) % n]); self.three([p[0], q[0], q[1]]); self.three([p[0], q[1], p[1]]) }
        let end: Vec<S> = (0..n).map(|k| { let o = out(k); [0, 1, 2].map(|i| b[i] + o[i] * r[1]) }).collect();
        self.face(&end, tint);
    }
    /// a flat piece `n`-cornered or any other outline, looking at whoever reads it, and its bare back
    fn plate(&mut self, ring: &[P], z: f64, tint: S) { let f: Vec<S> = ring.iter().map(|p| [p[0], p[1], z]).collect(); self.face(&f, tint) }
    fn back(&mut self, ring: &[P], z: f64) { let s = std::mem::take(&mut self.mark); let f: Vec<S> = ring.iter().rev().map(|p| [p[0], p[1], z]).collect(); self.face(&f, ZINC); self.mark = s }
    /// words, in the middle at `m`, `h` high
    fn words(&mut self, s: &str, m: P, h: f64, z: f64, tint: S) {
        let cut: Vec<_> = s.chars().filter_map(|c| SIGNS.with(|s| s.cut(c))).collect();
        // (the letters of signs are narrow: no wider than three fifths of their height, taken together)
        let long = cut.iter().map(|c| c.1).sum::<f64>();
        let w = h * (0.62 * cut.len() as f64 / long.max(1e-6)).min(1.0);
        let mut x = m[0] - long * w / 2.0;
        for (pieces, wide) in cut { for q in pieces { self.plate(&q.map(|p| [x + p[0] * w, m[1] + (p[1] - 0.5) * h]), z, tint) } x += wide * w }
    }
}
thread_local! { static SIGNS: Signs = Signs::default() }
fn round(m: P, r: f64, n: usize, turn: f64) -> Vec<P> { (0..n).map(|k| { let (s, c) = ((k as f64 + turn) * std::f64::consts::TAU / n as f64).sin_cos(); [m[0] + c * r, m[1] + s * r] }).collect() }
fn rect(m: P, w: f64, h: f64) -> Vec<P> { vec![[m[0] - w / 2.0, m[1] - h / 2.0], [m[0] + w / 2.0, m[1] - h / 2.0], [m[0] + w / 2.0, m[1] + h / 2.0], [m[0] - w / 2.0, m[1] + h / 2.0]] }

/// the numbers of the shapes; `mast`: a signal's by its lanes, 1 to 6, with an arm of a metre that is drawn out, and its head
#[derive(Default)]
pub struct Kit {
    /** `markers/forms.rs` */ pub marks: crate::markers::forms::Forms, pub rocks: [u32; 4], /** `litter.rs` */ pub litter: [u32; 10], pub stop: u32, pub give_way: u32, pub school: u32, pub school_end: u32, pub exit: u32, pub limits: Vec<(u8, u32)>, pub mast: u32, pub arm: u32, pub head: u32, pub lens: u32,
    pub bench: u32, pub bin: u32, pub hydrant: u32, pub bus_stop: u32, pub shelter: u32, pub bollard: u32, pub rack: u32, pub table: u32, pub flagpole: u32, pub fountain: u32, pub post_box: u32, pub machine: u32, pub clock: u32, pub stone: u32,
    /** a street sign's post, its plate a metre each way, and its letters: capitals a metre high, with how wide each is; no shape: nothing to draw */ pub pole: u32, pub blade: u32, pub letters: HashMap<char, (u32, f64)>,
    /** two metres of each kind of `Run` */ pub runs: [u32; 10], /** a sleeper, across x */ pub tie: u32,
    /** each kind of street lamp, for when it has been run down */ pub lamps: [u32; 4], /** and a wooden pole of a power line, a metre high */ pub utility: u32, /** a piece of torn wood, a metre high and wide, with a point */ pub splinter: u32, /** what goes round the south side of a trunk a metre thick each way from its middle, a metre high with ragged ends: burnt bark, and the narrower wood under it */ pub wounds: [u32; 2],
    /** a launcher, a gun and a missile, an arm in two pieces, and what is held (`arms.rs`) */ pub arms: [u32; 10], /** and what an animal leaves */ pub heap: u32,
}
/// how high a signal's arm is, and the middle of its head under it
pub const ARM: f64 = 6.15;
pub const HEAD: f64 = 5.5;
/// where the lowest name of a street sign begins
pub const POLE_HIGH: f64 = 2.9;
/// where the three lenses of a head are, from the red one down
pub const LENSES: [f64; 3] = [0.33, 0.0, -0.33];

fn one(s: &mut Shapes, f: impl FnOnce(&mut Shape)) -> u32 { let mut o = Shape::new(s); f(&mut o); o.done() }
/// a sign on its post: what is on the plate, and the plate's outline
fn sign(s: &mut Shapes, high: f64, f: impl FnOnce(&mut Shape)) -> u32 { one(s, |o| { o.finish = [120, 120, 0]; o.block([-0.025, -0.4, -0.025], [0.025, high, 0.025], ZINC); (o.finish, o.mark) = ([130, 0, 0], SHEETING); f(o) }) }

pub fn kit(s: &mut Shapes, rocks: [u32; 4]) -> Kit {
    let mut k = Kit { rocks, ..Kit::default() };
    k.stop = sign(s, 2.75, |o| {
        let ring = |r: f64| round([0.0, 2.45], r, 8, 0.5);
        o.back(&ring(0.41), 0.03);
        o.plate(&ring(0.41), 0.032, WHITE); o.plate(&ring(0.385), 0.034, RED); o.words("STOP", [0.0, 2.45], 0.25, 0.037, WHITE);
    });
    k.give_way = sign(s, 2.6, |o| {
        let ring = |r: f64| vec![[0.0, 2.35 - r], [r * 0.95, 2.35 + r * 0.6], [-r * 0.95, 2.35 + r * 0.6]];
        o.back(&ring(0.5), 0.03); o.plate(&ring(0.5), 0.032, RED); o.plate(&ring(0.27), 0.035, WHITE);
    });
    for (k, end) in [(&mut k.school, false), (&mut k.school_end, true)] { *k = sign(s, 2.9, |o| {
        if end { let r = rect([0.0, 2.4], 0.6, 0.75); o.back(&r, 0.03); o.plate(&r, 0.032, WHITE); for (i, w) in ["END", "SCHOOL"].iter().enumerate() { o.words(w, [0.0, 2.55 - 0.28 * i as f64], 0.09, 0.036, BLACK) } return }
        let ring = |g: f64| vec![[-0.38 + g, 2.1 + g], [0.38 - g, 2.1 + g], [0.38 - g, 2.5], [0.0, 2.88 - g * 1.4], [-0.38 + g, 2.5]];
        o.back(&ring(0.0), 0.03); o.plate(&ring(0.0), 0.032, BLACK); o.plate(&ring(0.02), 0.034, LIME);
        for x in [-0.12, 0.13] { o.plate(&round([x, 2.62], 0.05, 8, 0.0), 0.037, BLACK); o.plate(&[[x - 0.07, 2.32], [x + 0.07, 2.32], [x + 0.05, 2.56], [x - 0.05, 2.56]], 0.037, BLACK); for l in [-0.045, 0.02] { o.plate(&rect([x + l + 0.012, 2.24], 0.035, 0.18), 0.037, BLACK) } }
    }) }
    k.exit = sign(s, 2.6, |o| { let r = |g: f64| rect([0.0, 2.3], 1.5 - g, 0.7 - g); o.back(&r(0.0), 0.03); o.plate(&r(0.0), 0.032, WHITE); o.plate(&r(0.05), 0.034, [0.0, 0.13, 0.06]); o.words("EXIT", [0.0, 2.3], 0.36, 0.037, WHITE) });
    k.limits = [15u8, 20, 25, 30, 35, 40, 45, 50, 55, 60].iter().map(|v| (*v, sign(s, 2.6, |o| {
        let r = |g: f64| rect([0.0, 2.3], 0.61 - g, 0.76 - g);
        o.back(&r(0.0), 0.03); o.plate(&r(0.0), 0.032, WHITE); o.plate(&r(0.03), 0.034, BLACK); o.plate(&r(0.055), 0.036, WHITE);
        o.words("SPEED", [0.0, 2.56], 0.1, 0.039, BLACK); o.words("LIMIT", [0.0, 2.42], 0.1, 0.039, BLACK); o.words(&v.to_string(), [0.0, 2.16], 0.3, 0.039, BLACK);
    }))).collect();
    // a signal: its pole, a metre of its arm (out to the left) and one of its heads
    k.mast = one(s, |o| { o.finish = [120, 60, 0]; o.tube([0.0, -0.5, 0.0], [0.0, 6.4, 0.0], [0.16, 0.11], 10, POLE); o.tube([0.0, -0.3, 0.0], [0.0, 0.35, 0.0], [0.3, 0.26], 8, POLE) });
    k.arm = one(s, |o| { o.finish = [120, 60, 0]; o.tube([0.0, ARM, 0.0], [-1.0, ARM, 0.0], [0.1, 0.055], 8, POLE); o.tube([0.0, ARM - 1.2, 0.0], [-0.55, ARM, 0.0], [0.04, 0.04], 5, POLE) });
    k.head = one(s, |o| {
        o.finish = [150, 0, 0];
        o.block([-0.17, -0.53, -0.1], [0.17, 0.53, 0.1], [0.55, 0.36, 0.02]);
        o.block([-0.25, -0.62, -0.115], [0.25, 0.62, -0.1], BLACK);
        o.block([-0.03, 0.53, -0.03], [0.03, 0.62, 0.03], POLE);
        for (y, dim) in LENSES.iter().zip([[0.06, 0.003, 0.003], [0.055, 0.03, 0.002], [0.002, 0.035, 0.02]]) {
            o.plate(&round([0.0, *y], 0.125, 12, 0.0), 0.102, dim);
            // the hood over it, open below
            let arc: Vec<P> = (0..=6).map(|k| { let (s, c) = (std::f64::consts::PI * (k as f64 / 6.0 * 1.3 - 0.15)).sin_cos(); [c * 0.14, y + s * 0.14] }).collect();
            for w in arc.windows(2) { o.face(&[[w[1][0], w[1][1], 0.1], [w[0][0], w[0][1], 0.1], [w[0][0], w[0][1], 0.3], [w[1][0], w[1][1], 0.27]], BLACK); o.face(&[[w[0][0], w[0][1], 0.1], [w[1][0], w[1][1], 0.1], [w[1][0], w[1][1], 0.27], [w[0][0], w[0][1], 0.3]], BLACK) }
        }
    });
    k.lens = one(s, |o| { (o.slot, o.finish) = (1, [120, 0, 255]); o.plate(&round([0.0, 0.0], 0.12, 12, 0.0), 0.108, WHITE) });
    k.bench = one(s, |o| {
        o.finish = [170, 0, 0];
        for (y, z) in [(0.44, 0.2), (0.44, 0.07), (0.44, -0.06)] { o.block([-0.85, y, z - 0.055], [0.85, y + 0.035, z + 0.055], WOOD) }
        for (y, z) in [(0.6, -0.19), (0.75, -0.23)] { o.block([-0.85, y, z - 0.02], [0.85, y + 0.11, z + 0.02], WOOD) }
        for x in [-0.72, 0.72] { o.block([x - 0.025, -0.1, 0.16], [x + 0.025, 0.44, 0.21], BLACK); o.block([x - 0.025, -0.1, -0.22], [x + 0.025, 0.86, -0.17], BLACK); o.block([x - 0.025, 0.4, -0.2], [x + 0.025, 0.44, 0.2], BLACK); o.block([x - 0.025, 0.62, -0.2], [x + 0.025, 0.65, 0.2], BLACK) }
    });
    k.bin = one(s, |o| { o.finish = [140, 0, 0]; o.tube([0.0, -0.1, 0.0], [0.0, 0.86, 0.0], [0.24, 0.29], 12, GREEN); o.tube([0.0, 0.86, 0.0], [0.0, 1.02, 0.0], [0.3, 0.15], 12, BLACK) });
    k.hydrant = one(s, |o| {
        o.finish = [110, 0, 0];
        let c = [0.5, 0.03, 0.02];
        o.tube([0.0, -0.1, 0.0], [0.0, 0.06, 0.0], [0.17, 0.17], 10, c); o.tube([0.0, 0.06, 0.0], [0.0, 0.58, 0.0], [0.11, 0.11], 10, c); o.tube([0.0, 0.56, 0.0], [0.0, 0.6, 0.0], [0.15, 0.15], 10, c); o.tube([0.0, 0.6, 0.0], [0.0, 0.74, 0.0], [0.12, 0.04], 10, c); o.tube([0.0, 0.74, 0.0], [0.0, 0.8, 0.0], [0.03, 0.03], 5, c);
        o.tube([0.0, 0.4, 0.0], [0.0, 0.4, 0.2], [0.075, 0.075], 8, c); for x in [-0.19, 0.19] { o.tube([0.0, 0.44, 0.0], [x, 0.44, 0.0], [0.055, 0.055], 8, c) }
    });
    let pole = |o: &mut Shape| { o.finish = [120, 100, 0]; o.block([-0.03, -0.4, -0.03], [0.03, 2.75, 0.03], ZINC); (o.finish, o.mark) = ([130, 0, 0], SHEETING); let r = |g: f64| rect([0.0, 2.45], 0.42 - g, 0.6 - g); o.back(&r(0.0), -0.036); o.plate(&r(0.0), 0.034, WHITE); o.plate(&r(0.03), 0.036, BLUE); o.words("BUS", [0.0, 2.52], 0.15, 0.04, WHITE); o.back(&r(0.0), 0.033) };
    k.bus_stop = one(s, |o| pole(o));
    k.shelter = one(s, |o| {
        o.finish = [100, 60, 0];
        for (x, z) in [(-1.7, -0.6), (1.7, -0.6), (-1.7, 0.6), (1.7, 0.6)] { o.block([x - 0.04, -0.3, z - 0.04], [x + 0.04, 2.35, z + 0.04], BLACK) }
        o.block([-1.85, 2.35, -0.75], [1.85, 2.45, 0.75], [0.05, 0.055, 0.06]);
        for y in [0.35, 1.25, 2.1] { o.block([-1.7, y, -0.62], [1.7, y + 0.05, -0.58], BLACK) }
        // (its glass is left out: nothing here can be seen through)
        for x in [-0.85, 0.0, 0.85] { o.block([x - 0.02, 0.35, -0.62], [x + 0.02, 2.1, -0.58], BLACK) }
        o.finish = [170, 0, 0];
        o.block([-1.1, 0.42, -0.5], [1.1, 0.47, -0.15], WOOD); for x in [-0.9, 0.9] { o.block([x - 0.03, -0.1, -0.4], [x + 0.03, 0.42, -0.25], BLACK) }
    });
    k.bollard = one(s, |o| { o.finish = [150, 0, 0]; o.tube([0.0, -0.2, 0.0], [0.0, 0.9, 0.0], [0.085, 0.085], 10, [0.05, 0.052, 0.055]); o.tube([0.0, 0.9, 0.0], [0.0, 0.96, 0.0], [0.085, 0.04], 10, [0.05, 0.052, 0.055]); o.tube([0.0, 0.72, 0.0], [0.0, 0.8, 0.0], [0.088, 0.088], 10, WHITE) });
    k.rack = one(s, |o| { o.finish = [90, 160, 0]; for i in 0..3 { let z = f64::from(i) * 0.8 - 0.8; let arc: Vec<P> = [[-0.35, -0.1], [-0.35, 0.62], [-0.25, 0.8], [0.0, 0.86], [0.25, 0.8], [0.35, 0.62], [0.35, -0.1]].to_vec(); for w in arc.windows(2) { o.tube([w[0][0], w[0][1], z], [w[1][0], w[1][1], z], [0.028, 0.028], 6, ZINC) } } });
    k.table = one(s, |o| {
        o.finish = [180, 0, 0];
        for z in [-0.3, -0.1, 0.1, 0.3] { o.block([-0.9, 0.72, z - 0.09], [0.9, 0.76, z + 0.09], WOOD) }
        for z in [-0.72, 0.72] { o.block([-0.9, 0.42, z - 0.13], [0.9, 0.46, z + 0.13], WOOD) }
        for x in [-0.65, 0.65] { o.tube([x, -0.1, 0.62], [x, 0.72, 0.15], [0.05, 0.05], 4, WOOD); o.tube([x, -0.1, -0.62], [x, 0.72, -0.15], [0.05, 0.05], 4, WOOD); o.block([x - 0.025, 0.36, -0.8], [x + 0.025, 0.42, 0.8], WOOD) }
    });
    k.flagpole = one(s, |o| {
        o.finish = [80, 160, 0];
        o.tube([0.0, -0.4, 0.0], [0.0, 9.0, 0.0], [0.07, 0.035], 8, [0.6, 0.6, 0.6]); o.tube([0.0, 9.0, 0.0], [0.0, 9.12, 0.0], [0.07, 0.03], 8, [0.5, 0.35, 0.08]);
        o.finish = [230, 0, 0];
        // stripes that hang in a light air, and the blue corner
        let wave = |x: f64| 0.09 * (x * 3.2).sin() * x.min(1.0);
        for row in 0..13 { for i in 0..6 {
            let (x0, x1) = (0.04 + f64::from(i) * 0.38, 0.04 + f64::from(i + 1) * 0.38);
            let (y0, y1) = (8.85 - f64::from(row + 1) * 0.1, 8.85 - f64::from(row) * 0.1);
            let t = if row < 7 && i < 2 { [0.02, 0.03, 0.13] } else if row % 2 == 0 { [0.45, 0.02, 0.03] } else { WHITE };
            let c = [[x0, y0 - x0 * 0.12, wave(x0)], [x1, y0 - x1 * 0.12, wave(x1)], [x1, y1 - x1 * 0.12, wave(x1)], [x0, y1 - x0 * 0.12, wave(x0)]];
            o.face(&c, t); o.face(&[c[1], c[0], c[3], c[2]], t);
        } }
    });
    k.fountain = one(s, |o| { o.finish = [180, 0, 0]; o.tube([0.0, -0.3, 0.0], [0.0, 0.5, 0.0], [2.0, 2.0], 20, CONCRETE); o.finish = [15, 0, 0]; o.tube([0.0, 0.4, 0.0], [0.0, 0.51, 0.0], [1.75, 1.75], 20, [0.05, 0.1, 0.11]); o.finish = [180, 0, 0]; o.tube([0.0, 0.3, 0.0], [0.0, 1.3, 0.0], [0.22, 0.14], 10, CONCRETE); o.tube([0.0, 1.25, 0.0], [0.0, 1.42, 0.0], [0.25, 0.7], 14, CONCRETE) });
    k.post_box = one(s, |o| { o.finish = [100, 0, 0]; for x in [-0.2, 0.2] { for z in [-0.18, 0.18] { o.block([x - 0.02, -0.1, z - 0.02], [x + 0.02, 0.2, z + 0.02], BLUE) } } o.block([-0.26, 0.18, -0.25], [0.26, 1.0, 0.25], BLUE); let arc: Vec<P> = (0..=8).map(|k| { let (s, c) = (std::f64::consts::PI * k as f64 / 8.0).sin_cos(); [c * 0.25, 1.0 + s * 0.25] }).collect(); for w in arc.windows(2) { o.face(&[[-0.26, w[0][1], w[0][0]], [0.26, w[0][1], w[0][0]], [0.26, w[1][1], w[1][0]], [-0.26, w[1][1], w[1][0]]], BLUE) } for x in [0.26, -0.26] { let mut f: Vec<S> = arc.iter().map(|p| [x, p[1], p[0]]).collect(); if x > 0.0 { f.reverse(); f.rotate_right(1) } o.face(&f, BLUE) } o.plate(&rect([0.0, 0.62], 0.3, 0.12), 0.252, WHITE) });
    k.machine = one(s, |o| { o.finish = [110, 0, 0]; o.block([-0.4, -0.05, -0.3], [0.4, 1.75, 0.3], [0.09, 0.1, 0.11]); o.finish = [30, 0, 30]; o.plate(&rect([-0.08, 1.05], 0.5, 1.1), 0.302, [0.1, 0.16, 0.22]) });
    k.clock = one(s, |o| { o.finish = [110, 0, 0]; o.tube([0.0, -0.3, 0.0], [0.0, 3.3, 0.0], [0.12, 0.07], 10, GREEN); o.tube([0.0, 3.75, -0.13], [0.0, 3.75, 0.13], [0.45, 0.45], 20, GREEN); o.finish = [90, 0, 40]; o.plate(&round([0.0, 3.75], 0.38, 20, 0.0), 0.135, WHITE); o.plate(&rect([0.0, 3.87], 0.03, 0.26), 0.14, BLACK); o.plate(&rect([0.09, 3.75], 0.2, 0.03), 0.14, BLACK) });
    k.stone = one(s, |o| { o.finish = [190, 0, 0]; o.block([-0.7, -0.3, -0.45], [0.7, 0.25, 0.45], CONCRETE); o.block([-0.5, 0.25, -0.2], [0.5, 1.35, 0.2], [0.27, 0.26, 0.25]); o.finish = [90, 180, 0]; o.plate(&rect([0.0, 0.85], 0.7, 0.5), 0.205, [0.12, 0.08, 0.04]) });
    k.pole = one(s, |o| { o.finish = [120, 120, 0]; o.block([-0.0275, -0.4, -0.0275], [0.0275, POLE_HIGH + 0.02, 0.0275], ZINC); o.block([-0.011, POLE_HIGH, -0.011], [0.011, POLE_HIGH + 0.59, 0.011], ZINC) });
    k.blade = one(s, |o| { (o.finish, o.slot, o.mark) = ([130, 0, 0], 1, SHEETING); o.block([-0.5; 3], [0.5; 3], WHITE) });
    k.splinter = one(s, |o| { (o.slot, o.finish) = (1, [235, 0, 0]); let (a, b, c, t) = ([-0.5, 0.0, 0.5], [0.5, 0.0, 0.5], [0.0, 0.0, -0.5], [0.1, 1.0, 0.0]); for f in [[a, b, t], [b, c, t], [c, a, t]] { o.face(&f, WHITE) } });
    k.wounds = [false, true].map(|torn| one(s, |o| wound(o, torn)));
    // (a space is as wide as it is, and nothing to draw)
    k.letters = (32u8..127).map(char::from).chain('\u{c0}'..='\u{ff}').chain(['\u{2019}', '\u{2013}', '\u{bd}']).filter_map(|c| {
        let (pieces, wide) = SIGNS.with(|s| s.cut(c))?;
        Some((c, (if pieces.is_empty() { 0 } else { one(s, |o| { (o.finish, o.mark) = ([130, 0, 0], SHEETING); for q in &pieces { o.plate(q, 0.0, [0.52, 0.52, 0.5]) } }) }, wide)))
    }).collect();
    k.tie = one(s, |o| { (o.slot, o.finish) = (1, [235, 0, 0]); o.block([-0.12, -0.1, -1.3], [0.12, 0.07, 1.3], WHITE) });
    // two metres of what runs along the ground, a metre high: x from 0 to 1, drawn out to where the next begins
    let run = |s: &mut Shapes, f: &dyn Fn(&mut Shape)| one(s, |o| { o.finish = [190, 0, 0]; f(o) });
    let post = |o: &mut Shape, x: f64, r: f64, t: S| o.block([x - r / 2.0, -0.4, -r], [x + r / 2.0, 1.02, r], t);
    k.runs = [
        run(s, &|o| { post(o, 0.0, 0.05, WOOD); for i in 0..12 { let x = f64::from(i) / 12.0; let t = WOOD.map(|v| v * (0.85 + 0.3 * crate::street::own(i as usize))); o.block([x + 0.003, 0.03, 0.02], [x + 0.08, 0.97 + 0.03 * f64::from(i % 2), 0.04], t) } for y in [0.2, 0.8] { o.block([0.0, y, -0.02], [1.0, y + 0.06, 0.02], WOOD) } }),
        run(s, &|o| { o.finish = [130, 120, 0]; post(o, 0.0, 0.03, ZINC); o.block([0.0, 0.97, -0.018], [1.0, 1.0, 0.018], ZINC); for i in 0..10 { let x = f64::from(i) / 10.0; o.tube([x, 0.02, 0.0], [x + 0.3f64.min(1.0 - x), 0.97, 0.0], [0.004, 0.004], 3, ZINC); o.tube([x + 0.1, 0.02, 0.0], [(x - 0.2).max(0.0), 0.97, 0.0], [0.004, 0.004], 3, ZINC) } }),
        run(s, &|o| { o.finish = [120, 0, 0]; post(o, 0.0, 0.035, BLACK); for y in [0.1, 0.9] { o.block([0.0, y, -0.018], [1.0, y + 0.03, 0.018], BLACK) } for i in 1..14 { let x = f64::from(i) / 14.0; o.block([x - 0.005, 0.05, -0.009], [x + 0.005, 0.99, 0.009], BLACK) } }),
        run(s, &|o| { post(o, 0.0, 0.07, WOOD); for y in [0.3, 0.75] { o.block([0.0, y, -0.03], [1.0, y + 0.1, 0.03], WOOD) } }),
        run(s, &|o| { let t = [0.33, 0.3, 0.26]; o.mark = 4; o.block([0.0, -0.4, -0.14], [1.0, 0.94, 0.14], t); o.mark = 3; o.block([0.0, 0.94, -0.18], [1.0, 1.0, 0.18], CONCRETE) }),
        run(s, &|o| { o.mark = 3; o.block([0.0, -0.4, -0.18], [1.0, 1.0, 0.18], CONCRETE) }),
        run(s, &|o| { o.finish = [250, 0, 0]; let lump = |x: f64, y: f64| 0.03 * ((x * 37.0).sin() + (y * 23.0 + x * 11.0).sin()); let t = |i: f64| [0.025, 0.06, 0.012].map(|v| v * (0.75 + 0.5 * ((i * 7.7).sin() * 0.5 + 0.5)));
            for i in 0..8 { let (a, b) = (f64::from(i) / 8.0, f64::from(i + 1) / 8.0); let edge = |x: f64| if x == 0.0 || x == 1.0 { 0.0 } else { lump(x, 0.0) }; for (z, k) in [(1.0, 0), (-1.0, 1)] { let c = |x: f64, y: f64, w: f64| [x, y + edge(x), z * (w + edge(x))]; let mut put = |f: [S; 4], i: f64| { let f = if k == 0 { f } else { [f[1], f[0], f[3], f[2]] }; o.face(&f, t(i)) }; put([c(a, -0.2, 0.32), c(b, -0.2, 0.32), c(b, 0.5, 0.42), c(a, 0.5, 0.42)], f64::from(i)); put([c(a, 0.5, 0.42), c(b, 0.5, 0.42), c(b, 0.93, 0.3), c(a, 0.93, 0.3)], f64::from(i) + 3.0); put([c(a, 0.93, 0.3), c(b, 0.93, 0.3), [b, 1.0 + edge(b), 0.0], [a, 1.0 + edge(a), 0.0]], f64::from(i) + 5.0) } } }),
        run(s, &|o| { o.finish = [110, 140, 0]; post(o, 0.0, 0.06, ZINC); for (y0, y1, z0, z1) in [(0.55, 0.66, 0.06, 0.1), (0.66, 0.72, 0.1, 0.07), (0.72, 0.78, 0.07, 0.1), (0.78, 0.9, 0.1, 0.06)] { o.face(&[[0.0, y0, z0], [1.0, y0, z0], [1.0, y1, z1], [0.0, y1, z1]], ZINC); o.face(&[[1.0, y0, z0 - 0.005], [0.0, y0, z0 - 0.005], [0.0, y1, z1 - 0.005], [1.0, y1, z1 - 0.005]], ZINC) } }),
        // concrete, wide at its foot and thin at its head; and three cables on posts that give way
        run(s, &|o| {
            o.mark = 5;
            const SIDE: [P; 4] = [[-0.4, 0.3], [0.1, 0.3], [0.36, 0.19], [1.0, 0.08]];
            for w in SIDE.windows(2) {
                let ([y0, z0], [y1, z1]) = (w[0], w[1]);
                for f in [[[0.0, y0, z0], [1.0, y0, z0], [1.0, y1, z1], [0.0, y1, z1]], [[1.0, y0, -z0], [0.0, y0, -z0], [0.0, y1, -z1], [1.0, y1, -z1]], [[1.0, y0, z0], [1.0, y0, -z0], [1.0, y1, -z1], [1.0, y1, z1]], [[0.0, y0, -z0], [0.0, y0, z0], [0.0, y1, z1], [0.0, y1, -z1]]] { o.face(&f, CONCRETE) }
            }
            o.face(&[[0.0, 1.0, 0.08], [1.0, 1.0, 0.08], [1.0, 1.0, -0.08], [0.0, 1.0, -0.08]], CONCRETE)
        }),
        run(s, &|o| { o.finish = [120, 130, 0]; post(o, 0.0, 0.035, ZINC); for y in [0.6, 0.77, 0.94] { o.tube([0.0, y, 0.045], [1.0, y, 0.045], [0.012, 0.012], 4, ZINC) } }),
    ];
    k
}

/// What a blast leaves on a trunk of radius 1, a metre high, on the side that looks south. Burnt: tongues of soot that lie on
/// the bark, darkest in the middle. `torn`: a hollow. The trunk behind it is whole, so nothing can go into it: instead the bark
/// stands far out round it, broken off unevenly, and the light wood within is a dish: it rises to the edge, so that its upper
/// part looks down and its lower one up, and it is the darker the nearer to the edge, most of all under the upper one.
fn wound(o: &mut Shape, torn: bool) {
    // (its colours are its own: one given where it is put would take the place of all of them)
    (o.slot, o.finish) = (0, [240, 0, 0]);
    let (half, n, rows) = if torn { (0.8, 18, 12) } else { (1.35, 18, 5) };
    let die = |i: usize, k: f64| ((i as f64 * 12.9898 + k * 78.233).sin() * 43758.5453).rem_euclid(1.0);
    // (every other tongue is a long one)
    let end = |i: usize, up: bool| {
        let t = i as f64 / n as f64 * 2.0 - 1.0;
        let k = 0.5 * (1.0 - t * t).max(0.0).sqrt() * (if i % 2 == 0 { 0.8 } else { 0.55 } + 0.2 * die(i, if up { 1.0 } else { 2.0 }));
        if up { 0.5 + k } else { 0.5 - k }
    };
    let deep = |i: usize, j: usize| i.min(n - i).min(j).min(rows - j);
    // (how far from the middle, 1 at the edge, and how far up, -1 to 1)
    let off = |i: f64, j: f64| { let (u, v) = (i / n as f64 * 2.0 - 1.0, j / rows as f64 * 2.0 - 1.0); ((u * u + v * v).sqrt().min(1.0), v) };
    let at = |i: usize, j: usize| {
        let even = (i as f64 + if i == 0 || i == n { 0.0 } else { (die(i, 3.0) - 0.5) * 0.5 }) / n as f64 * 2.0 - 1.0;
        // (its side walls are steep)
        let a = half * if !torn { even } else { match i { 0 => -1.0, 1 => -0.94, 2 => -0.84, i if i == n => 1.0, i if i + 1 == n => 0.94, i if i + 2 == n => 0.84, _ => even * 0.95 } };
        let (lo, hi) = (end(i, false), end(i, true));
        // (the lip is as wide everywhere, and what is within it shares the rest)
        let t = match j { 0 => 0.0, 1 => 0.05, j if j + 1 == rows => 0.95, j if j == rows => 1.0, j => 0.1 + 0.8 * (j - 2) as f64 / (rows - 4) as f64 };
        let r = if !torn { 1.0 } else { match deep(i, j) { 0 => 0.86, 1 => 1.12 + 0.18 * die(i * 7 + j, 4.0), 2 => 1.06, _ => 0.985 + 0.2 * off(i as f64, j as f64).0.powi(2) + 0.035 * die(i, 5.0) + 0.015 * die(i + j * 31, 6.0) } };
        [a.sin() * r, lo + (hi - lo) * t, a.cos() * r]
    };
    for i in 0..n { for j in 0..rows {
        let k = deep(i, j).min(deep(i + 1, j + 1)).min(deep(i, j + 1)).min(deep(i + 1, j));
        let shade = die(i, 7.0) * 0.7 + die(i + j * 17, 8.0) * 0.3;
        let tint = if !torn { [0.055, 0.049, 0.043].map(|v| v * if k == 0 { 0.6 + 0.4 * shade } else { 0.22 + 0.2 * shade }) } else { match k {
            // the bark outside, its dark inner side, the shade at its foot, and the wood
            0 => [0.085, 0.075, 0.066].map(|v| v * (0.7 + 0.6 * shade)),
            1 => [0.075, 0.045, 0.025].map(|v| v * (0.7 + 0.6 * shade)),
            2 => [0.13, 0.072, 0.035].map(|v| v * (0.75 + 0.5 * shade)),
            _ => { let (q, v) = off(i as f64 + 0.5, j as f64 + 0.5); let d = (0.62 + 0.38 * shade) * (1.0 - 0.6 * q * q - 0.45 * v.max(0.0)).max(0.15); [0.52 * d, 0.33 * d * (0.9 + 0.1 * shade), 0.17 * d * (0.8 + 0.2 * shade)] }
        } };
        o.face(&[at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], tint)
    } }
}
