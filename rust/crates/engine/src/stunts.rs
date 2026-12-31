//! Loops, corkscrews and jumps that stand on a map, and the curves that join them to its roads (`game/stunt/`). A piece is
//! a line through its own box, a function of 0 to 1 (`lane`); a fixture is a piece somewhere, turned; what joins two places
//! is a curve that leaves and arrives the way each is driven (`curve`). All of it is places in the site's metres, east,
//! north and up, until `surface` makes triangles of it: the same ones are drawn and driven on.
use crate::{car::{hypot3, turn, Car}, physics::{Layer, Physics}, World};
use rapier3d::prelude::{ColliderBuilder, RigidBodyHandle, Vector};
use serde_json::Value;
use std::{collections::BTreeMap, f64::consts::{FRAC_PI_2, PI, TAU}, sync::{atomic::{AtomicU64, Ordering}, Arc}};
pub mod list;
pub mod rule;

type V = [f64; 3];
/// the side of a piece's cell, how high one level is, half of the road, and the rounds of a loop and a corkscrew, m
pub const CELL: f64 = 40.0;
const LEVEL: f64 = 8.0;
pub const HALF: f64 = 5.0;
/// A loop is no circle. It bends more and more over `RISE` m, is as tight as `LOOP` over its top, and opens again as it bent: on
/// a circle all of the load is there at once, which is a blow, and the car has less of its speed left for the top. `ASIDE`: how
/// far to the side its way out is of its way in
const LOOP: f64 = 14.5;
const RISE: f64 = 40.0;
const ASIDE: f64 = 20.0;
const CORK: f64 = 14.0;
/// how much of the gap a curve's two ends reach into it, where nobody has said
const TIGHT: f64 = 0.8;
/// m: how far a joining curve keeps off the ground, and the longest flat piece of a surface
const CLEAR: f64 = 0.05;
/// m: how far one that lies on a road is over the ground, for the road is a little over it too
const LAID: f64 = 0.09;
const FACET: f64 = 0.5;
/// m: how far under the ground a way begins that comes out of it, and over how much of it: a wheel finds no lip there; and how far
/// to each side a way is made even
const SUNK: f64 = 0.01;
const OUT: f64 = 10.0;
const EVEN: f64 = 9.0;
/// Heights a way has to be over, as a car can take them: nowhere lower, its ends where they are, and no bump so short that it
/// is felt as one. `run`: how far along each is. (Over the straight line between the ends: the highest within so many metres,
/// and then twice the mean of what is within a third of that, so that what was highest is still under it.)
fn evened(need: &[f64], run: &[f64]) -> Vec<f64> {
    let (n, all) = (need.len(), run.last().copied().unwrap_or(0.0));
    if n < 3 || all <= 0.0 { return need.to_vec() }
    let line = |i: usize| need[0] + (need[n - 1] - need[0]) * run[i] / all;
    let near = |i: usize, much: f64| { let w = EVEN.min(run[i].min(all - run[i]) * 0.5) * much; run.partition_point(|r| *r < run[i] - w - 1e-9)..run.partition_point(|r| *r <= run[i] + w + 1e-9) };
    let mut h: Vec<f64> = (0..n).map(|i| near(i, 1.0).map(|k| need[k] - line(k)).fold(f64::MIN, f64::max)).collect();
    for _ in 0..2 { h = (0..n).map(|i| { let r = near(i, 0.3); h[r.clone()].iter().sum::<f64>() / r.len() as f64 }).collect() }
    h.iter().enumerate().map(|(i, h)| h + line(i)).collect()
}

fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn cross(a: V, b: V) -> V { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
fn long(a: V) -> f64 { hypot3(a[0], a[1], a[2]) }
fn unit(a: V) -> V { let l = long(a); if l > 1e-9 { a.map(|v| v / l) } else { [0.0, 0.0, 1.0] } }
fn less(a: V, b: V) -> V { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
fn ease(lo: f64, hi: f64, v: f64) -> f64 { let t = ((v - lo) / (hi - lo)).clamp(0.0, 1.0); t * t * (3.0 - 2.0 * t) }

/// the pieces there are, and how many cells each is long and wide
pub const PIECES: [(&str, f64, f64); 23] = [("bridge", 2.5, 1.0), ("turn", 2.0, 2.0), ("waves", 2.0, 1.0), ("table", 2.0, 1.0), ("start", 1.0, 1.0), ("straight", 1.0, 1.0), ("ramp", 1.0, 1.0), ("rampDown", 1.0, 1.0), ("hump", 1.0, 1.0), ("jump", 2.0, 1.0), ("curve", 1.0, 1.0), ("curve2", 2.0, 2.0), ("bank2", 4.0, 4.0), ("bank6", 6.0, 6.0), ("cross", 1.0, 1.0), ("loop", 2.0, 2.0), ("drawbridge", 1.0, 1.0), ("corkscrew", 4.0, 1.0), ("split", 2.0, 2.0), ("join", 2.0, 2.0), ("tunnel1", 1.0, 1.0), ("tunnel", 2.0, 1.0), ("tunnel2", 2.0, 2.0)];
/// how long a loop's round is, seen from the side, and how steep it is after so many metres of it, rad
const ROUND: f64 = TAU * LOOP + RISE;
fn steep(s: f64) -> f64 {
    let bent = |s: f64| s * s / (2.0 * RISE * LOOP);
    if s < RISE { bent(s) } else if s > ROUND - RISE { TAU - bent(ROUND - s) } else { bent(RISE) + (s - RISE) / LOOP }
}
/// where that is, along and up from where the round begins
fn rounded(s: f64) -> [f64; 2] {
    const N: usize = 256;
    const STEP: f64 = ROUND / N as f64;
    let add = |p: [f64; 2], a: f64, b: f64| { let k = [steep(a), steep((a + b) / 2.0), steep(b)].map(f64::sin_cos); let w = (b - a) / 6.0; [p[0] + w * (k[0].1 + 4.0 * k[1].1 + k[2].1), p[1] + w * (k[0].0 + 4.0 * k[1].0 + k[2].0)] };
    static AT: std::sync::OnceLock<Vec<[f64; 2]>> = std::sync::OnceLock::new();
    let at = AT.get_or_init(|| { let mut v = vec![[0.0; 2]]; for i in 0..N { v.push(add(v[i], i as f64 * STEP, (i + 1) as f64 * STEP)) } v });
    let i = ((s / STEP) as usize).min(N);
    add(at[i], i as f64 * STEP, s)
}
/// how long and how wide a piece is, m
/// is a place in there? The corners go round against the clock.
pub fn inside(q: &[[f64; 2]; 4], x: f64, y: f64) -> bool { (0..4).all(|i| { let (a, b) = (q[i], q[(i + 1) % 4]); (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0.0 }) }
pub fn size(piece: &str) -> Option<[f64; 2]> { PIECES.iter().find(|p| p.0 == piece).map(|p| [p.1 * CELL, p.2 * CELL]) }
/// how much of `bridge` each of its two leaves is
const LEAF: f64 = 0.4;
/// rad: how far `bank6` leans at most, and over how much of its way a bank comes up and goes down again, m
const STEEP: f64 = 0.95;
const LEANS: f64 = 38.0;
/// A quarter of a circle that leans inward (`bankedArc` and the ramps of its track in the arcade's stunt-pieces): the middle rises, so that the inner edge stays where it was.
fn banked(r: f64, most: f64, t: f64) -> (V, V) {
    let (a, d) = (t * FRAC_PI_2, t.min(1.0 - t) * FRAC_PI_2 * r);
    let (s, c) = (most * ease(0.0, LEANS, d)).sin_cos();
    ([r * a.sin(), HALF * s, CELL / 2.0 + r - r * a.cos()], [-a.sin() * s, c, a.cos() * s])
}
/// What a way is from side to side: flat, a tube that closes over it from each of its mouths, or with a wall that goes on
/// up from its outer edge as far as it leans. `bank.ts` and `TUBE_RADIUS` of the arcade's stunt-pieces.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shape { Flat, Tube, Bowl }
impl Shape {
    fn of(piece: &str) -> Shape { match piece { "tunnel1" | "tunnel" | "tunnel2" => Shape::Tube, "turn" | "bank6" => Shape::Bowl, _ => Shape::Flat } }
    /// how much there is of the tube or of the wall, `from` m from the nearer end, and which side the wall is on
    fn much(self, p: &Pose, from: f64) -> (f64, f64) {
        match self {
            Shape::Flat => (0.0, 0.0),
            Shape::Tube => (ease(0.0, MOUTH, from), 0.0),
            Shape::Bowl => { let r = frame(p).0[2]; (ease(0.0, 1.0, r.abs().min(1.0).asin() / 0.8), r.signum()) }
        }
    }
    /// how far the surface goes to the left and to the right, along itself
    fn reach(self, p: &Pose, from: f64) -> [f64; 2] {
        let (k, side) = self.much(p, from);
        match self {
            Shape::Flat => [-HALF, HALF],
            Shape::Tube => { let w = HALF + (PI * TUBE - HALF) * k; [-w, w] }
            Shape::Bowl => { let w = HALF + ((WALL - frame(p).0[2].abs().min(1.0).asin()).max(0.0) * CURL + RUN) * k; if side < 0.0 { [-w, HALF] } else { [-HALF, w] } }
        }
    }
    /// a place on the surface, so far right of the middle along it: how far right and up of the way it is, and how far it leans there, rad, to the left where that is more than nothing
    fn at(self, p: &Pose, from: f64, x: f64) -> (f64, f64, f64) {
        let (k, side) = self.much(p, from);
        match self {
            Shape::Tube if k > 1e-6 => { let r = TUBE / k; let (s, c) = (x / r).sin_cos(); (r * s, r * (1.0 - c), x / r) }
            Shape::Bowl if x * side > HALF && k > 1e-6 => {
                let (most, d) = ((WALL - frame(p).0[2].abs().min(1.0).asin()).max(0.0) * k, x * side - HALF);
                let a = (d / CURL).min(most);
                let past = d - a * CURL;
                (side * (HALF + CURL * a.sin() + past * a.cos()), CURL * (1.0 - a.cos()) + past * a.sin(), side * a)
            }
            _ => (x, 0.0, 0.0)
        }
    }
}
/// m: how wide a tunnel is from its middle, and over how much of its way it closes
const TUBE: f64 = 11.0;
const MOUTH: f64 = 18.0;
/// A wall stands so steep at its top, rad, comes to it on a round of so many metres, and goes on for so many
const WALL: f64 = 1.48;
const CURL: f64 = 8.0;
const RUN: f64 = 7.0;
/// m: how thick a tube and a wall are
const SHELL: f64 = 0.35;
/// the way the surface looks at a place that leans so far to the left
fn leant(p: &Pose, a: f64) -> V { let (r, u) = frame(p); let (s, c) = a.sin_cos(); [0, 1, 2].map(|i| u[i] * c - r[i] * s) }
/// a way with what it is across
#[derive(Clone, Debug)]
struct Lane { way: Vec<Pose>, shape: Shape, run: Vec<f64> }
impl Lane {
    fn new(way: Vec<Pose>, shape: Shape) -> Lane { let run = runs(&way); Lane { way, shape, run } }
    /// how far the i-th place is from the nearer end
    fn from(&self, i: usize) -> f64 { self.run[i].min(self.run[self.run.len() - 1] - self.run[i]) }
    /// a place of the surface over the i-th, so far right, `over` it, and the way it looks
    fn spot(&self, i: usize, x: f64, over: f64) -> (V, V) {
        let (p, (r, u)) = (&self.way[i], frame(&self.way[i]));
        let (out, lift, a) = self.shape.at(p, self.from(i), x);
        let n = leant(p, a);
        ([0, 1, 2].map(|k| p.at[k] + r[k] * out + u[k] * lift + n[k] * over), n)
    }
    /// how far off the surface somebody is who is nearest to the i-th place, and how far it leans there
    fn off(&self, i: usize, at: V) -> (f64, f64) {
        const N: usize = 64;
        let (p, (r, u)) = (&self.way[i], frame(&self.way[i]));
        let d = less(at, p.at);
        let (x, y, from) = (dot(d, r), dot(d, u), self.from(i));
        let [lo, hi] = self.shape.reach(p, from);
        (0..=N).map(|k| { let (o, l, a) = self.shape.at(p, from, lo + (hi - lo) * k as f64 / N as f64); ((o - x).hypot(l - y), a) }).min_by(|a, b| a.0.total_cmp(&b.0)).unwrap()
    }
    /// Triangles of what is driven on, each corner; between the edges in `n` parts
    fn driven(&self) -> Vec<V> {
        if self.shape == Shape::Flat { return strip(&finer(&self.way), -HALF, HALF, 0.0).into_iter().map(|v| v.0).collect() }
        let n = if self.shape == Shape::Tube { 56 } else { 20 };
        let row = |i: usize| { let [lo, hi] = self.shape.reach(&self.way[i], self.from(i)); (0..=n).map(|k| self.spot(i, lo + (hi - lo) * f64::from(k) / f64::from(n), 0.0).0).collect::<Vec<V>>() };
        let mut out = vec![];
        let mut last = row(0);
        for i in 1..self.way.len() {
            let now = row(i);
            for k in 0..n as usize { out.extend([last[k], last[k + 1], now[k], last[k + 1], now[k + 1], now[k]]) }
            last = now
        }
        out
    }
    /// everything of it that is seen
    fn faces(&self, kerbs: bool, ground: Ground) -> Vec<Face> {
        let mut out = if self.shape == Shape::Tube { vec![] } else { poured(&self.way, kerbs, Some(ground)) };
        if self.shape == Shape::Flat { return out }
        let n = if self.shape == Shape::Tube { 28 } else { 10 };
        // (a metre at a time: it is round from side to side, and hardly along it)
        let row = |i: usize| {
            let [mut lo, mut hi] = self.shape.reach(&self.way[i], self.from(i));
            if self.shape == Shape::Bowl { if hi > HALF { lo = HALF } else if lo < -HALF { hi = -HALF } else { (lo, hi) = (HALF, HALF) } }
            (0..=n).map(|k| { let x = lo + (hi - lo) * f64::from(k) / f64::from(n); let ((a, up), (b, _)) = (self.spot(i, x, 0.0), self.spot(i, x, -SHELL)); (a, b, up, x) }).collect::<Vec<_>>()
        };
        let mut at = 0;
        let mut last = row(0);
        while at + 1 < self.way.len() {
            let next = (at + 2).min(self.way.len() - 1);
            let (now, s, t) = (row(next), self.run[at], self.run[next]);
            for k in 0..n as usize {
                let (a, b, c, d) = (&last[k], &last[k + 1], &now[k + 1], &now[k]);
                if long(less(a.0, b.0)).max(long(less(c.0, d.0))) < 1e-3 { continue }
                out.push(Face { what: What::Lined, at: [a.0, b.0, c.0, d.0], way: [a.2, b.2, c.2, d.2], on: [[s, 0.0, 1.0, a.3], [s, 0.0, 1.0, b.3], [t, 0.0, 1.0, c.3], [t, 0.0, 1.0, d.3]] });
                out.push(Face { what: What::Under, at: [a.1, b.1, c.1, d.1], way: [a.2, b.2, c.2, d.2].map(|u| u.map(|v| -v)), on: [[s, HUNG, HUNG, a.3], [s, HUNG, HUNG, b.3], [t, HUNG, HUNG, c.3], [t, HUNG, HUNG, d.3]] })
            }
            // the edges, as thick as it is
            for k in [0, n as usize] {
                let (a, d) = (&last[k], &now[k]);
                let way = { let (o, i) = (if k == 0 { &last[1] } else { &last[k - 1] }, a); unit(less(i.0, o.0)) };
                out.push(Face { what: What::Side, at: [a.0, d.0, d.1, a.1], way: [way; 4], on: [[s, 0.0, HUNG, 0.0], [t, 0.0, HUNG, 0.0], [t, SHELL, HUNG, 0.0], [s, SHELL, HUNG, 0.0]] })
            }
            (last, at) = (now, next)
        }
        out
    }
}
/// The line a car takes through a piece, at 0 to 1 of it: a place in its box (along it, up, across it) and the way its
/// surface looks there.
pub fn lane(piece: &str, t: f64) -> (V, V) {
    const UP: V = [0.0, 1.0, 0.0];
    let h = CELL / 2.0;
    let arc = |r: f64| { let a = t * FRAC_PI_2; ([r * a.sin(), 0.0, h + r - r * a.cos()], UP) };
    match piece {
        "ramp" => ([t * CELL, LEVEL * ease(0.0, 1.0, t), h], UP),
        "rampDown" => ([t * CELL, LEVEL * (1.0 - ease(0.0, 1.0, t)), h], UP),
        "hump" => ([t * CELL, 3.5 * (PI * t).sin().powi(2), h], UP),
        // three low ones after each other, and one with a flat top
        "waves" => ([t * 2.0 * CELL, (3.0 * PI * t).sin().powi(2), h], UP),
        "table" => ([t * 2.0 * CELL, 3.2 * (ease(0.0, 0.32, t) - ease(0.68, 1.0, t)), h], UP),
        // still rising when it ends at 30 %; the line through the gap is only a guide
        "jump" => ([t * 2.0 * CELL, if t < 0.3 { ease(0.05, 0.42, t) * 3.6 } else if t < 0.7 { 3.0 * (1.0 - ease(0.3, 0.7, t)) } else { 0.0 }, h], UP),
        "curve" => arc(h),
        "curve2" | "tunnel2" => arc(CELL + h),
        "turn" => banked(CELL + h, 0.8, t),
        "bank2" => banked(3.0 * CELL + h, 0.55, t),
        "bank6" => banked(5.0 * CELL + h, STEEP, t),
        // two halves of a drawbridge over a gap; the line through it is only a guide
        "bridge" => { let k = (t.min(1.0 - t) / LEAF).min(1.0); ([t * 2.5 * CELL, 6.0 * ((k - 0.1) / 0.9).max(0.0).powi(2), h], UP) }
        // straight in, once round while it drifts sideways, so that the way out clears the way in, straight out
        "loop" => {
            let (round, wide) = (ROUND.hypot(ASIDE), rounded(ROUND)[0]);
            let before = CELL - wide / 2.0;
            let d = t * (2.0 * before + round);
            if d < before { return ([d, 0.0, CELL - ASIDE / 2.0], UP) }
            if d >= before + round { return ([d - round + wide, 0.0, CELL + ASIDE / 2.0], UP) }
            let u = (d - before) / round;
            let ([x, y], (s, c)) = (rounded(u * ROUND), steep(u * ROUND).sin_cos());
            // (it neither begins nor ends to drift at once: that would be a bend to be steered into)
            ([before + x, y, CELL + ASIDE * (u * u * u * (u * (u * 6.0 - 15.0) + 10.0) - 0.5)], [-s, c, 0.0])
        }
        "drawbridge" => ([t * CELL, 6.0 * ((t - 0.1) / 0.9).max(0.0).powi(2), h], UP),
        "corkscrew" => { let (s, c) = (TAU * ease(0.0, 1.0, t)).sin_cos(); ([t * 4.0 * CELL, CORK - CORK * c, h + CORK * s], [0.0, c, -s]) }
        _ => ([t * size(piece).map_or(CELL, |s| s[0]), 0.0, h], UP),
    }
}

/// a place on the way: where, which way it is driven there, and which way its surface looks
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pose { pub at: V, pub way: V, pub up: V }
impl Pose {
    /// its way on the map alone
    fn flat(&self) -> [f64; 2] { let l = self.way[0].hypot(self.way[1]); let l = if l > 0.0 { l } else { 1.0 }; [self.way[0] / l, self.way[1] / l] }
}
/// what an end of a fixture is joined to; nothing is a choice like the others
#[derive(Clone, Debug, PartialEq)]
pub enum End { None, Road { s: f64, chain: usize }, /** on the ground at a place, driven that way: the web's file has none of these */ Place { at: [f64; 2], yaw: f64 }, /** another one's way in or out */ Fixture { id: String, entry: bool } }
/// A piece at a place. `yaw`: anticlockwise from east, degrees; `kerbs`: red and white along its edges; `lies`: it goes
/// up and down with the ground under it, as a road does, and does not stand level.
#[derive(Clone, Debug, PartialEq)]
pub struct Fixture { pub id: String, pub name: String, pub piece: String, pub at: [f64; 2], pub yaw: f64, pub lift: f64, pub tight: f64, pub kerbs: bool, pub lies: bool, /** as in a mirror: what bends to the left bends to the right */ pub flip: bool, pub entry: End, pub exit: End }
/// the roads of a map: a place so many metres along one of them
pub type Way<'a> = &'a dyn Fn(f64, usize) -> Option<Pose>;
pub type Ground<'a> = &'a dyn Fn(f64, f64) -> f64;

impl Fixture {
    /// one of a stunts.json. A file of before there were ends says how far along a road (`entry_s`, `exit_s`, `chain`).
    pub fn read(v: &Value) -> Option<Fixture> {
        let n = |v: &Value| v.as_f64();
        let chain = n(&v["chain"]).unwrap_or(0.0) as usize;
        let end = |new: &Value, old: &Value, entry: bool| match new["kind"].as_str() {
            Some("road") => End::Road { s: n(&new["s"]).unwrap_or(f64::NAN), chain: n(&new["chain"]).unwrap_or(0.0) as usize },
            Some("place") => match (n(&new["at"][0]), n(&new["at"][1]), n(&new["yaw_deg"])) { (Some(x), Some(y), Some(yaw)) => End::Place { at: [x, y], yaw }, _ => End::None },
            // one comes in from somebody's way out, and goes out to somebody's way in
            Some("fixture") => End::Fixture { id: new["id"].as_str().unwrap_or("").into(), entry: new["port"].as_str().map_or(!entry, |p| p == "entry") },
            Some(_) => End::None,
            None => n(old).map_or(End::None, |s| End::Road { s, chain }),
        };
        let id: String = v["id"].as_str()?.into();
        Some(Fixture {
            name: v["name"].as_str().unwrap_or(&id).into(), id, piece: v["piece"].as_str()?.into(), at: [n(&v["at"][0])?, n(&v["at"][1])?], yaw: n(&v["yaw_deg"])?,
            lift: n(&v["lift_m"]).unwrap_or(0.0), tight: n(&v["tightness"]).unwrap_or(TIGHT), kerbs: v["style"] == "stuntin", lies: v["lies"] == true, flip: v["flip"] == true, entry: end(&v["entry"], &v["entry_s"], true), exit: end(&v["exit"], &v["exit_s"], false),
        })
    }
    fn turned(&self, x: f64, z: f64) -> [f64; 2] { let (s, c) = self.yaw.to_radians().sin_cos(); [x * c - z * s, x * s + z * c] }
    /// from a place in the piece's box to one on the map; `at` is its middle
    fn place(&self, p: V) -> V { let [w, h] = size(&self.piece).unwrap_or([0.0; 2]); let q = self.turned(p[0] - w / 2.0, (p[2] - h / 2.0) * self.way()); [self.at[0] + q[0], self.at[1] + q[1], self.lift + p[1]] }
    fn way(&self) -> f64 { if self.flip { -1.0 } else { 1.0 } }
    /// the corners of the ground it stands on, going round
    pub fn footprint(&self) -> [[f64; 2]; 4] { let [w, h] = size(&self.piece).unwrap_or([0.0; 2]); let [near, far] = if self.flip { [h, 0.0] } else { [0.0, h] }; [[0.0, near], [w, near], [w, far], [0.0, far]].map(|c| { let p = self.place([c[0], 0.0, c[1]]); [p[0], p[1]] }) }
    /// is this place on the ground it stands on?
    pub fn covers(&self, x: f64, y: f64) -> bool { inside(&self.footprint(), x, y) }
    /// the line through it, in `n` parts, standing on a height
    pub fn path(&self, n: usize, base: f64) -> Vec<Pose> {
        let e = 1.0 / (n as f64 * 4.0);
        (0..=n).map(|i| {
            let t = i as f64 / n as f64;
            let ((p, up), a, b) = (lane(&self.piece, t), lane(&self.piece, (t - e).max(0.0)).0, lane(&self.piece, (t + e).min(1.0)).0);
            let (mut at, d, u) = (self.place(p), self.turned(b[0] - a[0], (b[2] - a[2]) * self.way()), self.turned(up[0], up[2] * self.way()));
            at[2] += base;
            Pose { at, way: unit([d[0], d[1], b[1] - a[1]]), up: [u[0], u[1], up[1]] }
        }).collect()
    }
    /// The way through it as it stands on this ground. One that lies goes with it, but not into every hollow of it.
    pub fn stands(&self, n: usize, ground: Option<Ground>, base: f64) -> Vec<Pose> {
        let Some(g) = ground.filter(|_| self.lies) else { return self.path(n, base) };
        let mut p = self.path(n, 0.0);
        let metres = measure(&p);
        let real: Vec<f64> = p.iter().enumerate().map(|(i, p)| across(p, g, eased(i, n, metres))).collect();
        let run = runs(&p);
        let real: Vec<f64> = real.iter().zip(&run).map(|(h, r)| h - SUNK + (LAID + SUNK) * ease(0.0, OUT, r.min(metres - r))).collect();
        for (p, h) in p.iter_mut().zip(evened(&real, &run)) { p.at[2] += h }
        let was = p.clone();
        for i in 0..=n { let (a, b) = (was[i.saturating_sub(1)].at, was[(i + 1).min(n)].at); p[i].way = unit(less(b, a)) }
        p
    }
    /// The ground its own way goes over, and a little more: nothing else stands there.
    pub fn under(&self) -> [[f64; 2]; 4] {
        let ([w, _], z) = (size(&self.piece).unwrap_or([0.0; 2]), (0..=32).map(|i| lane(&self.piece, f64::from(i) / 32.0).0[2]));
        let (lo, hi) = z.fold((f64::MAX, f64::MIN), |a, z| (a.0.min(z), a.1.max(z)));
        let wide = match Shape::of(&self.piece) { Shape::Flat => HALF + 2.0, Shape::Tube => TUBE + 1.5, Shape::Bowl => HALF + 14.0 };
        let [lo, hi] = if self.flip { [hi + wide, lo - wide] } else { [lo - wide, hi + wide] };
        [[0.0, lo], [w, lo], [w, hi], [0.0, hi]].map(|c| { let p = self.place([c[0], 0.0, c[1]]); [p[0], p[1]] })
    }
    /// its way in, or its way out
    pub fn port(&self, entry: bool, base: f64) -> Pose { let p = self.path(32, base); if entry { p[0] } else { p[32] } }
    /// how long the way through it is, m
    pub fn length(&self) -> f64 { measure(&self.path(128, 0.0)) }
    /// The height it stands on: the highest ground under the way through it, for what is under the ground is a wall to a car.
    /// What comes to it is a little over the ground: then so is it.
    pub fn base(&self, ground: Ground) -> f64 { self.path(24, 0.0).iter().map(|p| across(p, ground, 1.0)).fold(ground(self.at[0], self.at[1]), f64::max) + if self.entry == End::None && self.exit == End::None { 0.0 } else { CLEAR } }
}
/// The highest ground from one edge of a way to the other, `much` (0 to 1) of what it is higher than under the middle: a way
/// begins and ends as high as what it comes from.
fn across(p: &Pose, ground: Ground, much: f64) -> f64 {
    let (a, mid) = (frame(p).0, ground(p.at[0], p.at[1]));
    [-HALF - 1.0, -HALF * 0.5, HALF * 0.5, HALF + 1.0].iter().map(|k| mid + (ground(p.at[0] + a[0] * k, p.at[1] + a[1] * k) - mid) * much).fold(mid, f64::max)
}
/// how much of that, for the i-th of n places on a way that is so long
fn eased(i: usize, n: usize, metres: f64) -> f64 { ease(0.0, 25.0, i.min(n - i) as f64 / n as f64 * metres) }
/// how far along a way each of its places is
fn runs(p: &[Pose]) -> Vec<f64> { let mut s = 0.0; (0..p.len()).map(|i| { if i > 0 { s += long(less(p[i].at, p[i - 1].at)) } s }).collect() }
fn measure(p: &[Pose]) -> f64 { p.windows(2).map(|w| long(less(w[1].at, w[0].at))).sum() }
fn parts(metres: f64) -> usize { if metres > 0.0 { ((metres / FACET).ceil() as usize).clamp(48, 2048) } else { 48 } }

/// a place on the curve from one pose to another: it leaves the first and comes to the second the way each is driven
pub fn curve(a: &Pose, b: &Pose, tight: f64, t: f64) -> Pose {
    let gap = (b.at[0] - a.at[0]).hypot(b.at[1] - a.at[1]);
    // (never further than the gap, or two pieces that touch would be joined by a loop)
    let l = (gap * tight).max(gap.min(CELL * 0.5));
    let (t2, t3) = (t * t, t * t * t);
    let (h, d) = ([2.0 * t3 - 3.0 * t2 + 1.0, t3 - 2.0 * t2 + t, 3.0 * t2 - 2.0 * t3, t3 - t2], [6.0 * t2 - 6.0 * t, 3.0 * t2 - 4.0 * t + 1.0, 6.0 * t - 6.0 * t2, 3.0 * t2 - 2.0 * t]);
    let (da, db) = (a.flat(), b.flat());
    let of = |k: [f64; 4], i: usize| k[0] * a.at[i] + k[1] * da[i] * l + k[2] * b.at[i] + k[3] * db[i] * l;
    let (s, rise) = (ease(0.0, 1.0, t), b.at[2] - a.at[2]);
    let (x, y) = (of(d, 0), of(d, 1));
    let way = if x.hypot(y) > 1e-9 { unit([x, y, rise * 6.0 * t * (1.0 - t)]) } else { a.way };
    Pose { at: [of(h, 0), of(h, 1), a.at[2] + rise * s], way, up: unit([0, 1, 2].map(|i| a.up[i] + (b.up[i] - a.up[i]) * s)) }
}
/// the whole curve; it stays over the ground, and its two ends stay where they are
pub fn join(a: &Pose, b: &Pose, tight: f64, ground: Option<Ground>) -> Vec<Pose> {
    let n = parts(long(less(b.at, a.at)));
    let mut out: Vec<Pose> = (0..=n).map(|i| curve(a, b, tight, i as f64 / n as f64)).collect();
    let Some(ground) = ground else { return out };
    let run = runs(&out);
    let metres = run[n];
    // (an end that is in the ground comes out of it slowly; the other is a piece's, which is over it)
    let sunk = |p: &Pose| p.at[2] < ground(p.at[0], p.at[1]);
    let ends = [sunk(a), sunk(b)];
    let need: Vec<f64> = out.iter().enumerate().map(|(i, p)| {
        if i == 0 || i == n { return p.at[2] }
        let from = ends[0].then_some(run[i]).into_iter().chain(ends[1].then_some(metres - run[i])).fold(OUT, f64::min);
        p.at[2].max(across(p, ground, eased(i, n, metres)) - SUNK + (CLEAR + SUNK) * ease(0.0, OUT, from))
    }).collect();
    for (p, h) in out.iter_mut().zip(evened(&need, &run)) { p.at[2] = h }
    let was = out.clone();
    for i in 1..n { out[i].way = unit(less(was[i + 1].at, was[i - 1].at)) }
    out
}
/// a fixture and what joins it: the way in, the way through and the way out, and what is wrong with them
#[derive(Clone, Debug, Default)]
pub struct Whole { pub approach: Vec<Pose>, pub through: Vec<Pose>, pub departure: Vec<Pose>, pub problems: Vec<String> }
pub fn connect(f: &Fixture, all: &[Fixture], road: Way, ground: Option<Ground>) -> Whole {
    let mut problems = vec![];
    let mut find = |e: &End, entry: bool| match e {
        End::None => None,
        End::Road { s, chain } => { let p = road(*s, *chain).map(|mut p| { if ground.is_some() { p.at[2] -= SUNK } p }); if p.is_none() { problems.push(format!("no road at {s:.0} m to {}", if entry { "enter from" } else { "leave to" })) } p }
        End::Place { at, yaw } => { let (s, c) = yaw.to_radians().sin_cos(); Some(Pose { at: [at[0], at[1], ground.map_or(0.0, |g| g(at[0], at[1]) - SUNK)], way: [c, s, 0.0], up: [0.0, 0.0, 1.0] }) }
        End::Fixture { id, entry: port } => {
            let o = all.iter().find(|o| o.id == *id && size(&o.piece).is_some());
            if o.is_none() { problems.push(format!("{} {id}, which is not there", if entry { "comes from" } else { "goes to" })) }
            o.map(|o| o.port(*port, ground.map_or(0.0, |g| o.base(g))))
        }
    };
    let (from, to) = (find(&f.entry, true), find(&f.exit, false));
    let base = ground.map_or(from.map_or(0.0, |p| p.at[2]), |g| f.base(g));
    // two that name each other are joined by one curve, and it is the one's that is come to
    let theirs = matches!(&f.exit, End::Fixture { id, entry: true } if all.iter().any(|o| o.id == *id && o.entry == End::Fixture { id: f.id.clone(), entry: false }));
    let approach = from.map_or(vec![], |p| join(&p, &f.port(true, base), f.tight, ground));
    let departure = to.filter(|_| !theirs).map_or(vec![], |p| join(&f.port(false, base), &p, f.tight, ground));
    for (p, what, end) in [(&approach, "approach", "entry"), (&departure, "exit", "exit")] {
        let Some(first) = p.first().map(Pose::flat) else { continue };
        if p.iter().any(|q| { let w = q.flat(); w[0] * first[0] + w[1] * first[1] < -0.2 }) { problems.push(format!("the {what} doubles back: turn the fixture round, or move its {end} to the other side of it")) }
    }
    Whole { approach, through: f.stands(parts(f.length()), ground, base), departure, problems }
}
/// across the way and square to its surface: the road is as wide everywhere, on its head too
fn frame(p: &Pose) -> (V, V) { let up = unit(less(p.up, p.way.map(|v| v * dot(p.up, p.way)))); (unit(cross(p.way, up)), up) }
/// A strip along a way as triangles, from `from` to `to` metres right of it and `over` it: every three places a triangle, and
/// with each the way it looks and how far along it is.
pub fn strip(path: &[Pose], from: f64, to: f64, over: f64) -> Vec<(V, V, f64)> {
    let mut out = vec![];
    let (mut run, mut last): (f64, Option<([V; 2], V)>) = (0.0, None);
    for (i, p) in path.iter().enumerate() {
        if i > 0 { run += long(less(p.at, path[i - 1].at)) }
        let (a, up) = frame(p);
        let edge = |k: f64| [0, 1, 2].map(|i| p.at[i] + a[i] * k + up[i] * over);
        let now = ([edge(from), edge(to)], up);
        if let Some((q, n)) = last { for (v, n) in [(q[0], n), (q[1], n), (now.0[0], up), (q[1], n), (now.0[1], up), (now.0[0], up)] { out.push((v, n, run)) } }
        last = Some(now);
    }
    out
}

/// how many pieces of what is driven on lie under one of what is seen
const FINER: usize = 5;
/// The same way in shorter pieces, round where it is round: at every edge of a hollow a wheel is thrown up a little, which costs speed.
fn finer(path: &[Pose]) -> Vec<Pose> {
    let mut out = vec![];
    for w in path.windows(2) {
        let [a, b] = [w[0], w[1]];
        let d = less(b.at, a.at);
        let (l, along) = (long(d), unit(d));
        out.push(a);
        // (a corner that is meant stays one)
        if l < 1e-6 || dot(a.way, along).min(dot(b.way, along)) < 0.98 { continue }
        for k in 1..FINER {
            let t = k as f64 / FINER as f64;
            let (t2, t3) = (t * t, t * t * t);
            let (h, g) = ([2.0 * t3 - 3.0 * t2 + 1.0, t3 - 2.0 * t2 + t, 3.0 * t2 - 2.0 * t3, t3 - t2], [6.0 * t2 - 6.0 * t, 3.0 * t2 - 4.0 * t + 1.0, 6.0 * t - 6.0 * t2, 3.0 * t2 - 2.0 * t]);
            let of = |k: [f64; 4]| [0, 1, 2].map(|i| k[0] * a.at[i] + k[1] * a.way[i] * l + k[2] * b.at[i] + k[3] * b.way[i] * l);
            out.push(Pose { at: of(h), way: unit(of(g)), up: unit([0, 1, 2].map(|i| a.up[i] + (b.up[i] - a.up[i]) * t)) })
        }
    }
    out.extend(path.last());
    out
}

/// what a face of a poured way is: its top with lines at the edges, or between kerbs; a side; what is seen from below; a kerb
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum What { Lined, Top, Side, Under, Kerb }
/// A face, four corners round. For each: how far along the way it is, how far under the upper edge, how high over what it
/// stands on (`HUNG`: it stands on nothing), and how far right of the middle
#[derive(Clone, Debug)]
pub struct Face { pub what: What, pub at: [V; 4], pub way: [V; 4], pub on: [[f64; 4]; 4] }
/// m: a way that is no higher over the ground than this is solid down to it; how thick it is elsewhere; and what `over` is there
const SOLID: f64 = 4.0;
const SLAB: f64 = 0.4;
const HUNG: f64 = 9.0;
/// a strip along a way, as `strip` has it
fn band(path: &[Pose], from: f64, to: f64, over: f64, what: What, out: &mut Vec<Face>) {
    let (mut run, mut last) = (0.0, None);
    for (i, p) in path.iter().enumerate() {
        if i > 0 { run += long(less(p.at, path[i - 1].at)) }
        let (a, up) = frame(p);
        let edge = |k: f64| [0, 1, 2].map(|i| p.at[i] + a[i] * k + up[i] * over);
        let now = (edge(from), edge(to), up, run);
        if let Some((l, r, n, s)) = last.replace(now) { out.push(Face { what, at: [l, r, now.1, now.0], way: [n, n, up, up], on: [[s, 0.0, 1.0, from], [s, 0.0, 1.0, to], [run, 0.0, 1.0, to], [run, 0.0, 1.0, from]] }) }
    }
}
/// A way as it is poured: its top, its kerbs, and its sides, which go down to the ground where that is near, and are those of a
/// slab where it is not. `ground`: metres up, east and north.
pub fn poured(path: &[Pose], kerbs: bool, ground: Option<Ground>) -> Vec<Face> {
    let mut out = vec![];
    band(path, -HALF, HALF, 0.0, if kerbs { What::Top } else { What::Lined }, &mut out);
    let (half, over) = if kerbs { (HALF + 0.8, 0.06) } else { (HALF, 0.0) };
    if kerbs { band(path, -half, -HALF, over, What::Kerb, &mut out); band(path, HALF, half, over, What::Kerb, &mut out) }
    // (how far along, right and up there, the two upper edges, and how high they are over the ground if it is near)
    let mut run = 0.0;
    let cut: Vec<_> = path.iter().enumerate().map(|(i, p)| {
        if i > 0 { run += long(less(p.at, path[i - 1].at)) }
        let (a, up) = frame(p);
        let top = [-half, half].map(|k| [0, 1, 2].map(|i| p.at[i] + a[i] * k + up[i] * over));
        let high = ground.filter(|_| up[2] > 0.5).map(|g| top.map(|t| t[2] - g(t[0], t[1]))).filter(|h| h.iter().all(|h| *h < SOLID));
        (run, a, up, top, high)
    }).collect();
    let mut before = None;
    for w in cut.windows(2) {
        let low = w[0].4.is_some() && w[1].4.is_some();
        // the lower edge: a little into the ground, or a slab's
        let foot = |c: &(f64, V, V, [V; 2], Option<[f64; 2]>), k: usize, low: bool| { let t = c.3[k]; match c.4.filter(|_| low) { Some(h) => { let d = h[k].max(0.0) + 0.3; ([t[0], t[1], t[2] - d], d, 0.0) } None => ([0, 1, 2].map(|i| t[i] - c.2[i] * SLAB), SLAB, HUNG) } };
        for (k, to) in [(0, -1.0), (1, 1.0)] {
            let (f, g) = (foot(&w[0], k, low), foot(&w[1], k, low));
            let x = half * to;
            out.push(Face { what: What::Side, at: [w[0].3[k], w[1].3[k], g.0, f.0], way: [w[0].1, w[1].1, w[1].1, w[0].1].map(|a| a.map(|v| v * to)), on: [[w[0].0, 0.0, f.1 + f.2, x], [w[1].0, 0.0, g.1 + g.2, x], [w[1].0, g.1, g.2, x], [w[0].0, f.1, f.2, x]] })
        }
        if !low {
            let q = [foot(&w[0], 0, false).0, foot(&w[0], 1, false).0, foot(&w[1], 1, false).0, foot(&w[1], 0, false).0];
            let on = |s: f64, x: f64| [s, HUNG, HUNG, x];
            out.push(Face { what: What::Under, at: q, way: [w[0].2, w[0].2, w[1].2, w[1].2].map(|u| u.map(|v| -v)), on: [on(w[0].0, -half), on(w[0].0, half), on(w[1].0, half), on(w[1].0, -half)] })
        }
        // where what is solid ends there is a wall across
        if before.is_some_and(|b| b != low) && w[0].4.is_some() {
            let c = &w[0];
            let (l, r) = (foot(c, 0, true), foot(c, 1, true));
            let way = cross(c.2, c.1);
            out.push(Face { what: What::Side, at: [c.3[0], c.3[1], r.0, l.0], way: [way; 4], on: [[0.0, 0.0, l.1, 0.0], [half * 2.0, 0.0, r.1, 0.0], [half * 2.0, r.1, 0.0, 0.0], [0.0, l.1, 0.0, 0.0]] })
        }
        before = Some(low)
    }
    out
}

/// what is wrong with a document: such a one is not stood up
fn check(all: &[Fixture], doc: &Value) -> Vec<String> {
    let mut bad = vec![];
    let n = doc["fixtures"].as_array().map_or(0, Vec::len);
    if all.len() < n { bad.push(format!("stunts: {} without an id, a piece, a place or a yaw", n - all.len())) }
    for (i, f) in all.iter().enumerate() {
        if size(&f.piece).is_none() { bad.push(format!("stunt {}: {} is not a piece there is", f.id, f.piece)) }
        if all[..i].iter().any(|o| o.id == f.id) { bad.push(format!("stunt {} is used twice", f.id)) }
        for (e, what) in [(&f.entry, "entry"), (&f.exit, "exit")] { if matches!(e, End::Fixture { id, .. } if *id == f.id) { bad.push(format!("stunt {} joins its {what} to itself", f.id)) } }
    }
    bad
}

/// a place that is laid bare; `road`: of the road as well
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bare { pub at: [[f64; 2]; 4], pub road: bool }
/// what the names of those by rule begin with
const RULED: &str = "rule";
piedmont_tune::knobs! {
    /// how many are put up by rule, on a square kilometre there is room for so many on
    pub struct Often "stunts", "Stunts" in "stunts" {
        low: "Stunts on roads", "per km²", [0.0, 12.0, 1.0], 5.0, "At most this many jumps, humps, waves, tables, tunnels and drawbridges on each square kilometer, where the roads have room. 0: none. Needs Stunts on in the menu, or a game that asks for them.";
        large: "Stunts beside roads", "per km²", [0.0, 6.0, 1.0], 3.0, "At most this many loops, corkscrews and banked turns on each square kilometer, where there is open ground. 0: none.";
    }
}
/// Those by rule: which squares of the map somebody has looked over, and what there is room for on each that nobody has chosen from yet.
#[derive(Default)]
struct Ruled { /** by these numbers */ often: Often, asked: BTreeMap<crate::site::Cell, bool>, found: Vec<(crate::site::Cell, Vec<rule::Spot>, usize)>, turn: u32, /** all of the map's are there (list.rs), and nobody has to look any more */ whole: bool, /** those that somebody was at when they came: they are stood up when nobody is there */ held: Vec<(String, [f64; 2])> }
/// m: how far off a square is looked over
const LOOKED: f64 = 1200.0;
/// m: none is put up nearer than this to who is there
const CLEAR_OF: f64 = 120.0;
/// Puts them on the map as somebody comes by, while the player wants them and the map has none of its own.
fn by_rule(w: &mut World) {
    let own = w.get::<Stunts>().is_some_and(|s| s.list.iter().any(|f| !f.id.starts_with(RULED)));
    // (a game that says how many there are has them, whatever the menu says)
    if !(w.wishes.stunts || w.turned().keys().any(|k| k.starts_with("stunts."))) || own || w.site.is_none() {
        if w.take::<Ruled>().is_none() || own { return }
        if let Some(s) = w.take::<Stunts>() { for u in s.up { w.physics.remove(u.body) } }
        w.cleared();
        return
    }
    let often = w.stunting;
    // another number: all of them anew
    if w.get::<Ruled>().is_some_and(|r| r.often != often) {
        w.take::<Ruled>();
        if let Some(s) = w.take::<Stunts>() { for u in s.up { w.physics.remove(u.body) } }
        w.cleared()
    }
    let mut r = w.take::<Ruled>().unwrap_or_else(|| Ruled { often, ..Ruled::default() });
    let at = w.seen_from();
    let near = |p: [f64; 2]| (p[0] - at[0]).hypot(-p[1] - at[2]) < CLEAR_OF;
    r.held.retain(|h| near(h.1));
    if r.whole { w.put(r); return }
    let Some(site) = &mut w.site else { return };
    let wide = site.square();
    let most = [often.low, often.large].map(|n| (n * (wide / 1000.0).powi(2)).round() as usize);
    let square = |p: [f64; 2]| ((p[0] / wide).floor() as i32, (p[1] / wide).floor() as i32);
    // (a list has as many as the rule takes by itself: the first of each square are what fewer would be, and for more somebody has to look)
    let usual = rule::Rule::default().most;
    if let Some(all) = site.listing().filter(|_| most[0] <= usual[0] && most[1] <= usual[1]).map(<[Fixture]>::to_vec) {
        let mut had = BTreeMap::new();
        let all = all.into_iter().filter(|f| { let n = had.entry((square(f.at), f.lies)).or_insert(0); *n += 1; *n <= most[usize::from(!f.lies)] });
        if w.get::<Stunts>().is_none() { w.put(Stunts::default()) }
        let s = w.get_mut::<Stunts>().unwrap();
        let new: Vec<_> = { let had: std::collections::HashSet<&str> = s.list.iter().map(|o| o.id.as_str()).collect(); all.filter(|f| !had.contains(f.id.as_str())).collect() };
        r.held = new.iter().filter(|f| near(f.at)).map(|f| (f.id.clone(), f.at)).collect();
        s.list.extend(new);
        (r.whole, r.found, r.asked) = (true, vec![], BTreeMap::new());
        w.put(r);
        return w.cleared()
    }
    r.found.extend(std::mem::take(&mut site.spots).into_iter().map(|(k, s)| (k, s, 0)));
    r.turn = r.turn.wrapping_add(1);
    // the nearest that nobody has looked over; one whose pieces are still to come is asked for again a little later
    if r.turn % 10 == 1 {
        let c = |v: f64| (v / wide).floor() as i32;
        let far = |k: &crate::site::Cell| { let m = [(f64::from(k.0) + 0.5) * wide, -(f64::from(k.1) + 0.5) * wide]; ((m[0] - at[0]).abs().max((m[1] - at[2]).abs()) - wide / 2.0).max(0.0) };
        let near = (c(at[0] - LOOKED)..=c(at[0] + LOOKED)).flat_map(|x| (c(-at[2] - LOOKED)..=c(-at[2] + LOOKED)).map(move |y| (x, y))).filter(|k| !r.asked.contains_key(k) && far(k) < LOOKED);
        let mut near: Vec<_> = near.collect();
        near.sort_by(|a, b| far(a).total_cmp(&far(b)).then(a.cmp(b)));
        if let Some(k) = near.into_iter().find(|k| site.look_over(*k)) { r.asked.insert(k, true); }
    }
    // a few places are looked at for a picture, and one is taken
    let mut new = None;
    let mut looks = 6;
    let list: Vec<([f64; 2], f64, bool)> = w.get::<Stunts>().map_or(vec![], |s| s.list.iter().map(|f| (f.at, rule::reach(&f.piece), f.lies)).collect());
    let site = w.site.as_ref().unwrap();
    let mut tried = 0;
    for (k, spots, next) in &mut r.found {
        tried += 1;
        // (those of other squares do not count: whichever is looked over first, the same ones stand)
        let here: Vec<_> = list.iter().filter(|f| square(f.0) == *k).map(|f| (f.0, f.1)).collect();
        let had = |lies: bool| list.iter().filter(|f| f.2 == lies && square(f.0) == *k).count();
        let full = [had(true) >= most[0], had(false) >= most[1]];
        while let Some(s) = spots.get(*next) {
            if full[usize::from(!s.lies)] { *next += 1; continue }
            if looks == 0 { break }
            looks -= 1;
            // (what is not known yet is waited for, and none rises where somebody is)
            if near([s.at[0], -s.at[1]]) { break }
            let Some(good) = list::judge(site, s, &here) else { break };
            *next += 1;
            if !good { continue }
            new = Fixture::read(&s.made);
            break
        }
        if new.is_some() || looks == 0 { break }
    }
    // (those that wait for something do not keep the others from their turn)
    r.found.rotate_left(tried);
    r.found.retain(|f| f.2 < f.1.len());
    w.put(r);
    let Some(f) = new else { return };
    if w.get::<Stunts>().is_none() { w.put(Stunts::default()) }
    w.get_mut::<Stunts>().unwrap().list.push(f);
    w.cleared()
}

/// one that stands
struct Stands { id: String, /** the ground under it was as fine as it gets */ fine: bool, /** what lies under the ways to it and from it */ joins: Vec<Bare>, lanes: Vec<Lane>, /** where the traffic goes over it */ guides: Vec<Vec<V>>, faces: Vec<Face>, body: RigidBodyHandle, /** lowest and highest corner of all of it */ span: [V; 2] }
/// the stunts of a world
#[derive(Default)]
pub struct Stunts { pub list: Vec<Fixture>, up: Vec<Stands>, roads: Vec<Vec<V>>, /** another number whenever something stands that did not */ pub stamp: u64 }
/// m: one is stood up when somebody is this near, and there is ground under all of it
const NEAR: f64 = 900.0;
/// m from the way: where a car is held to it with all of the force, and where no more; and how far ahead it looks, s and m
const HOLD: f64 = 6.0;
const RELEASE: f64 = 14.0;
const AHEAD: [f64; 3] = [1.1, 12.0, 90.0];
const ALIGN: f64 = 40.0;
const PULL: f64 = 11.0;
impl Stunts {
    /// every way there is a surface along, and whether it has kerbs
    pub fn lanes(&self) -> impl Iterator<Item = (&[Pose], bool)> { self.up.iter().flat_map(|s| s.lanes.iter().map(|l| (&l.way[..], self.list.iter().any(|f| f.id == s.id && f.kerbs)))) }
    /// everything of them that is seen
    pub fn faces(&self) -> impl Iterator<Item = &Face> { self.up.iter().flat_map(|s| &s.faces) }
    /// The nearest place of any way, at most 12 m off: which way, where in it, how far, and how far its surface leans there. (In a tube or on a wall it is the surface
    /// that is near and not the middle: three times that counts, so that nobody is held who only flies through.)
    fn near(&self, at: V) -> Option<Near<'_>> {
        let mut best: Option<Near> = None;
        for s in self.up.iter().filter(|s| (0..3).all(|i| at[i] > s.span[0][i] - 12.0 && at[i] < s.span[1][i] + 12.0)) { for l in &s.lanes {
            let Some((i, d)) = l.way.iter().map(|p| long(less(p.at, at))).enumerate().min_by(|a, b| a.1.total_cmp(&b.1)) else { continue };
            if d > if l.shape == Shape::Flat { 12.0 } else { 30.0 } { continue }
            let (far, lean) = if l.shape == Shape::Flat { (d, 0.0) } else { let (d, lean) = l.off(i, at); (d * 3.0, lean) };
            if far <= 12.0 && best.is_none_or(|b| far < b.far) { best = Some(Near { way: &l.way, i, far, lean }) }
        } }
        best
    }
    /// the ways of one: to it, through it and from it
    pub fn lanes_of<'a>(&'a self, id: &'a str) -> impl Iterator<Item = &'a [Pose]> { self.up.iter().filter(move |s| s.id == id).flat_map(|s| s.lanes.iter().map(|l| &l.way[..])) }
    /// does the one of this name stand, or is it still too far off?
    pub fn stands(&self, id: &str) -> bool { self.up.iter().any(|s| s.id == id) }
    /// is this what one is driven on?
    pub fn has(&self, body: RigidBodyHandle) -> bool { self.up.iter().any(|s| s.body == body) }
    /// is this on the surface of one?
    pub fn on(&self, at: V) -> bool { self.near(at).is_some_and(|n| n.far < HALF + 1.0) }
}
#[derive(Clone, Copy, Debug)]
struct Near<'a> { way: &'a [Pose], i: usize, far: f64, lean: f64 }
/// Which way the surface looks that a car is about to be on: along the way and not through the air, for a loop is over itself;
/// the near end of it counts five times the far one.
fn ahead(lane: &[Pose], from: usize, metres: f64, way: V, lean: f64) -> V {
    // (up and down counts too: the web game leaves it out, and on the front of a loop, where the way goes straight up, it
    // looks back down to the flat and lets go of the car)
    let step = if dot(lane[from].way, way) < 0.0 { -1 } else { 1 };
    let (mut run, mut i, mut sum) = (0.0, from, [0.0; 3]);
    while run < metres {
        let k = 1.0 - 0.8 * (run / metres);
        for (s, u) in sum.iter_mut().zip(if lean == 0.0 { lane[i].up } else { leant(&lane[i], lean) }) { *s += u * k }
        let Some(next) = i.checked_add_signed(step).filter(|n| *n < lane.len()) else { break };
        run += long(less(lane[next].at, lane[i].at));
        i = next;
    }
    unit(sum)
}
impl Car {
    /// Turns the car for a surface that looks `up`, where its wheels cannot, and presses it on: `align` a spring, `pull` in m/s² (`Vehicle.stick`).
    /// `with`: how the surface itself turns under it, rad/s. Whatever turns with a loop is not held back.
    pub fn stick(&self, p: &mut Physics, up: V, dt: f64, strength: f64, align: f64, pull: f64, with: V) {
        /// how much of the turning is left while all four wheels stand: more of it fights the tyres, which is a brake
        const FLOOR: f64 = 0.12;
        let u = turn(self.pose(p).1, [0.0, 1.0, 0.0]);
        let (axis, down) = (cross(u, up), (0..4).filter(|i| self.wheel(*i).1).count() as f64 / 4.0);
        let (sin, mass) = (long(axis), self.spec.mass);
        let b = &mut p.bodies[self.body];
        let to = |v: V| Vector::new(v[0] as f32, v[1] as f32, v[2] as f32);
        if sin > 1e-6 {
            let (n, w, gain) = (axis.map(|v| v / sin), b.angvel(), align * strength * (FLOOR + (1.0 - FLOOR) * (1.0 - down)));
            let along = dot(less([w.x, w.y, w.z].map(f64::from), with), n);
            let k = (sin.atan2(dot(u, up)) * gain - along * gain * 0.35) * mass * dt;
            b.apply_torque_impulse(to(n.map(|v| v * k)), true)
        }
        // (square to where it goes: what presses it on neither drives nor brakes it)
        let v = b.linvel();
        let v = [v.x, v.y, v.z].map(f64::from);
        let on = up.map(|u| -u * pull * strength * mass * dt);
        let along = if long(v) > 1.0 { dot(on, v) / dot(v, v) } else { 0.0 };
        b.apply_impulse(to([0, 1, 2].map(|i| on[i] - v[i] * along)), true)
    }
}
impl World {
    /// The stunts of this world from now on, as a stunts.json has them. Gives back what is wrong with them.
    pub fn set_stunts(&mut self, doc: &Value) -> Vec<String> {
        if let Some(s) = self.take::<Stunts>() { for s in s.up { self.physics.remove(s.body) } }
        let mut list: Vec<Fixture> = doc["fixtures"].as_array().into_iter().flatten().filter_map(Fixture::read).collect();
        let bad = check(&list, doc);
        list.retain(|f| size(&f.piece).is_some());
        if !list.is_empty() {
            let roads = if list.iter().any(|f| matches!(f.entry, End::Road { .. }) || matches!(f.exit, End::Road { .. })) { self.site.as_ref().map_or(vec![], |s| chains(&s.text)) } else { vec![] };
            self.put(Stunts { list, roads, ..Default::default() })
        }
        self.take::<Ruled>();
        self.cleared();
        bad
    }
    /// What nothing stands on and what the traffic goes over, after the list is another one; the ground is made again where it is not what it was.
    fn cleared(&mut self) {
        let bare: Vec<Bare> = self.get::<Stunts>().map_or(vec![], |s| s.list.iter().flat_map(|f| if f.id.starts_with(RULED) { let mut v = vec![Bare { at: f.under(), road: false }]; v.extend(s.up.iter().filter(|u| u.id == f.id).flat_map(|u| u.joins.iter().copied())); v } else { vec![Bare { at: f.footprint(), road: true }] }).collect());
        let ramps = self.get::<Stunts>().map_or(vec![], |s| s.up.iter().flat_map(|u| u.guides.iter().cloned()).collect());
        let Some(s) = &mut self.site else { return };
        s.ramps = Arc::new(ramps);
        if *s.bare == bare { return }
        let other: Vec<Bare> = bare.iter().filter(|b| !s.bare.contains(b)).chain(s.bare.iter().filter(|b| !bare.contains(b))).copied().collect();
        s.bare = Arc::new(bare);
        for b in other { let mid = [0, 1].map(|i| b.at.iter().map(|p| p[i]).sum::<f64>() / 4.0); let r = b.at.iter().map(|p| (p[0] - mid[0]).hypot(p[1] - mid[1])).fold(0.0, f64::max); let there: Vec<_> = s.off(mid[0], -mid[1], r).map(|k| k.0).collect(); for k in there { s.drawn.remove(&k); } }
    }
    pub fn stunts(&self) -> Option<&Stunts> { self.get() }
}
/// the roads of a manifest in the web's order: its spine, then its branches
fn chains(manifest: &str) -> Vec<Vec<V>> {
    let m: Value = serde_json::from_str(manifest).unwrap_or_default();
    let line = |b: &Value| -> Vec<V> { b["coords"].as_array().into_iter().flatten().filter_map(|c| Some([c[0].as_f64()?, c[1].as_f64()?, c[2].as_f64().unwrap_or(0.0)])).collect() };
    std::iter::once(line(&m["spine"])).chain(m["branches"].as_array().into_iter().flatten().map(line)).collect()
}
/// a place so far along a line, and the way it goes there
fn along(line: &[V], s: f64) -> Option<(V, [f64; 2])> {
    if s < 0.0 { return None }
    let mut run = 0.0;
    for w in line.windows(2) {
        let (dx, dy) = (w[1][0] - w[0][0], w[1][1] - w[0][1]);
        let l = dx.hypot(dy);
        if l > 0.0 && s <= run + l { let k = (s - run) / l; return Some(([w[0][0] + dx * k, w[0][1] + dy * k, w[0][2] + (w[1][2] - w[0][2]) * k], [dx / l, dy / l])) }
        run += l
    }
    None
}
/// Stands up what somebody has come near to, one for a picture.
pub(crate) fn build(w: &mut World, _: f64) {
    by_rule(w);
    // (a map may have a thousand of them: how near one is, is asked before anything that goes through them all)
    // one that was stood up on coarse ground is set right once the ground is as it is close by
    let fine = |w: &World, f: &Fixture| w.site.as_ref().is_none_or(|s| s.fine(f.at[0], -f.at[1]));
    if let Some(i) = w.get::<Stunts>().and_then(|s| s.up.iter().position(|u| !u.fine && s.list.iter().any(|f| f.id == u.id && fine(w, f)))) { let u = w.get_mut::<Stunts>().unwrap().up.remove(i); w.physics.remove(u.body) }
    let Some(s) = w.get::<Stunts>().filter(|s| s.up.len() < s.list.len()) else { return };
    let at = w.seen_from();
    let gap = std::cell::Cell::new(false);
    let made = {
        let ground = |x: f64, y: f64| w.ground(x, -y).unwrap_or_else(|| { gap.set(w.site.is_some()); 0.0 });
        let road = |d: f64, chain: usize| { let (p, way) = along(s.roads.get(chain).or(s.roads.first())?, d)?; Some(Pose { at: [p[0], p[1], ground(p[0], p[1])], way: [way[0], way[1], 0.0], up: [0.0, 0.0, 1.0] }) };
        let held = |id: &str| w.get::<Ruled>().is_some_and(|r| r.held.iter().any(|h| h.0 == id));
        s.list.iter().enumerate().filter(|(i, f)| (f.at[0] - at[0]).hypot(-f.at[1] - at[2]) < NEAR && !held(&f.id) && s.up.iter().all(|u| u.id != f.id) && !s.list[..*i].iter().any(|o| o.id == f.id)).find_map(|(i, f)| { gap.set(false); f.base(&ground); if gap.get() { return None } let c = connect(f, &s.list, &road, Some(&ground)); (!gap.get()).then_some((i, c)) })
    };
    let Some((which, c)) = made else { return };
    let mut bad: Vec<String> = c.problems.iter().map(|p| format!("stunt {}: {p}", s.list[which].id)).collect();
    let (id, fine) = (s.list[which].id.clone(), fine(w, &s.list[which]));
    // (the ground under what joins it, some ten metres at a time)
    let joins = [&c.approach, &c.departure].into_iter().flat_map(|l| { let n = (l.len() / 8).max(1); (0..l.len().saturating_sub(1)).step_by(n).map(move |i| [&l[i], &l[(i + n).min(l.len() - 1)]]) }).map(|e| { let [a, b] = e.map(|p| { let a = frame(p).0; [p.at, a] }); let side = |[p, a]: [V; 2], k: f64| [p[0] + a[0] * k, p[1] + a[1] * k]; let k = HALF + 1.5; Bare { at: [side(a, k), side(b, k), side(b, -k), side(a, -k)], road: false } }).collect();
    let f = &s.list[which];
    let shape = Shape::of(&f.piece);
    let guides = [&c.approach, &c.through, &c.departure].into_iter().filter(|p| p.len() > 1 && p.iter().all(|p| p.up[2] > 0.85)).map(|l| l.iter().map(|p| p.at).collect()).collect();
    let n = c.through.len();
    // (a bridge is two ways with nothing between them, but the open ends of both)
    let leaves = if f.piece == "bridge" { let k = (n as f64 * LEAF) as usize; vec![c.through[..=k].to_vec(), c.through[n - 1 - k..].to_vec()] } else { vec![c.through] };
    let caps: Vec<Face> = if let [a, b] = &leaves[..] { [(a.last().unwrap(), 1.0), (&b[0], -1.0)].map(|(p, to)| { let (r, u) = frame(p); let q = |x: f64, y: f64| [0, 1, 2].map(|i| p.at[i] + r[i] * x + u[i] * y); Face { what: What::Side, at: [q(-HALF, 0.0), q(HALF, 0.0), q(HALF, -SLAB), q(-HALF, -SLAB)], way: [p.way.map(|v| v * to); 4], on: [[0.0, 0.0, HUNG, 0.0], [HALF * 2.0, 0.0, HUNG, 0.0], [HALF * 2.0, SLAB, HUNG, 0.0], [0.0, SLAB, HUNG, 0.0]] } }).to_vec() } else { vec![] };
    let lanes: Vec<Lane> = std::iter::once(Lane::new(c.approach, Shape::Flat)).chain(leaves.into_iter().map(|l| Lane::new(l, shape))).chain([Lane::new(c.departure, Shape::Flat)]).filter(|l| l.way.len() > 1).collect();
    let (mut at, mut span): (Vec<Vector>, [V; 2]) = (vec![], [[f64::MAX; 3], [f64::MIN; 3]]);
    for v in lanes.iter().flat_map(Lane::driven) { at.push(Vector::new(v[0] as f32, v[2] as f32, -v[1] as f32)); for i in 0..3 { span[0][i] = span[0][i].min(v[i]); span[1][i] = span[1][i].max(v[i]) } }
    let faces: Vec<Face> = { let g = |x: f64, y: f64| w.ground(x, -y).unwrap_or(f64::MIN); let kerbs = s.list[which].kerbs; lanes.iter().flat_map(|l| l.faces(kerbs, &g)).chain(caps).collect() };
    // (what is solid is so for a car that comes from the side)
    for f in faces.iter().filter(|f| f.what == What::Side && f.on.iter().all(|o| o[2] < HUNG)) { for i in [0, 1, 2, 0, 2, 3] { let v = f.at[i]; at.push(Vector::new(v[0] as f32, v[2] as f32, -v[1] as f32)) } }
    let idx: Vec<[u32; 3]> = (0..at.len() as u32 / 3).map(|i| [i * 3, i * 3 + 1, i * 3 + 2]).collect();
    let body = match ColliderBuilder::trimesh(at, idx) { Ok(c) => w.physics.fixed([0.0; 3], Physics::describe(c.friction(1.1).user_data(crate::physics::CARRIES), Layer::Structure, false)), Err(e) => { bad.push(format!("a stunt cannot be driven on: {e}")); w.physics.fixed([0.0, -1.0e4, 0.0], ColliderBuilder::ball(0.1)) } };
    w.said.extend(bad);
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let s = w.get_mut::<Stunts>().unwrap();
    s.up.push(Stands { id, fine, joins, lanes, guides, faces, body, span });
    s.stamp = NEXT.fetch_add(1, Ordering::Relaxed);
    w.cleared()
}
/// Holds the player's car to a way it is on: nothing where the surface is level, and on its head all of it.
pub(crate) fn hold(w: &mut World, dt: f64) {
    if let Some(c) = &mut w.car { c.stands_on = None }
    let Some(s) = w.get::<Stunts>() else { return };
    let Some(c) = &w.car else { return };
    let (p, q) = c.pose(&w.physics);
    let Some(Near { way: lane, i, far: d, lean }) = s.near([p[0], -p[2], p[1]]) else { return };
    let strength = 1.0 - ease(HOLD, RELEASE, d);
    if strength <= 0.0 { return }
    let f = turn(q, [1.0, 0.0, 0.0]);
    let up = ahead(lane, i, (c.state.speed.abs() * AHEAD[0]).clamp(AHEAD[1], AHEAD[2]), [f[0], -f[2], f[1]], lean);
    let up = [up[0], up[2], -up[1]];
    let under = { let u = leant(&lane[i], lean); [u[0], u[2], -u[1]] };
    // (how it turns: from here to the next place of the way, as fast as that is come to)
    let (a, b) = (i.saturating_sub(1), (i + 1).min(lane.len() - 1));
    let v = c.velocity(&w.physics);
    let fast = dot([v[0], -v[2], v[1]], lane[i].way) / long(less(lane[b].at, lane[a].at)).max(0.01);
    let with = cross(leant(&lane[a], lean), leant(&lane[b], lean)).map(|v| v * fast);
    let with = [with[0], with[2], -with[1]];
    let World { car: Some(c), physics, .. } = w else { return };
    if d < HOLD { c.stands_on = Some(under) }
    c.stick(physics, up, dt, strength, ALIGN, (PULL * (1.0 - up[1]).clamp(0.0, 2.0)).min(9.81 * 2.5), with)
}

#[cfg(test)]
mod tests {
    //! `test/stunts.test.ts` with its numbers, and a car that is driven round a loop
    use super::*;
    use serde_json::json;
    fn one(more: Value) -> Fixture { let mut v = json!({ "id": "l1", "name": "Loop", "piece": "loop", "at": [1000, 500], "yaw_deg": 0 }); for (k, x) in more.as_object().unwrap() { v[k] = x.clone() } Fixture::read(&v).unwrap() }
    fn is(a: f64, b: f64) -> bool { (a - b).abs() < 5e-4 }
    fn road(y: f64) -> impl Fn(f64, usize) -> Option<Pose> { move |s, _| (0.0..=2000.0).contains(&s).then_some(Pose { at: [s, y, 0.0], way: [1.0, 0.0, 0.0], up: [0.0, 0.0, 1.0] }) }
    #[test]
    fn a_piece_somewhere() {
        let f = one(json!({}));
        assert_eq!(size("loop"), Some([80.0; 2]));
        assert!(size("nonesuch").is_none());
        let q = f.footprint();
        assert!(q.iter().all(|p| (is(p[0], 960.0) || is(p[0], 1040.0)) && (is(p[1], 460.0) || is(p[1], 540.0))));
        let (a, b) = (f.port(true, 0.0), f.port(false, 0.0));
        assert!(is(a.at[0], 960.0) && is(a.at[1], 490.0) && is(b.at[0], 1040.0) && is(b.at[1], 510.0) && is(a.way[0], 1.0) && is(b.way[0], 1.0));
        let a = one(json!({ "yaw_deg": 90 })).port(true, 0.0);
        assert!(is(a.way[1], 1.0) && is(a.at[0], 1010.0) && is(a.at[1], 460.0));
        assert!(is(one(json!({ "lift_m": 15 })).port(true, 0.0).at[2], 15.0));
        let p = f.path(96, 0.0);
        assert!(p.iter().map(|p| p.up[2]).fold(1.0, f64::min) < -0.9 && is(p[0].up[2], 1.0) && is(p[96].up[2], 1.0) && p.iter().map(|p| p.at[2]).fold(0.0, f64::max) > 28.0);
        assert!(f.length() > 40.0 + ROUND);
        // it bends no harder all at once: from one half metre to the next by a little, and the way out clears the way in
        let p = f.path(320, 0.0);
        let bend: Vec<f64> = p.windows(2).map(|w| dot(w[0].way, w[1].way).min(1.0).acos()).collect();
        assert!(bend.windows(2).all(|b| (b[1] - b[0]).abs() < 0.003), "{bend:?}");
        for (i, a) in p.iter().enumerate() { for b in p.iter().skip(i + 60) { assert!((a.at[2] - b.at[2]).abs() > 3.0 || (a.at[0] - b.at[0]).abs() > 1.0 || (a.at[1] - b.at[1]).abs() > 2.0 * HALF + 1.6) } }
        assert!(f.covers(1000.0, 500.0) && f.covers(1039.0, 500.0) && !f.covers(1041.0, 500.0));
        let t = one(json!({ "at": [0, 0], "yaw_deg": 45 }));
        assert!(t.covers(0.0, 55.0) && !t.covers(41.0, 41.0));
    }
    #[test]
    fn a_curve_between_two() {
        let (a, b) = (Pose { at: [0.0; 3], way: [1.0, 0.0, 0.0], up: [0.0, 0.0, 1.0] }, Pose { at: [200.0, 100.0, 20.0], way: [0.0, 1.0, 0.0], up: [0.0, 0.0, 1.0] });
        let p = join(&a, &b, 0.8, None);
        let n = p.len() - 1;
        assert!((0..3).all(|i| is(p[0].at[i], a.at[i]) && is(p[n].at[i], b.at[i])) && is(p[0].flat()[0], 1.0) && is(p[n].flat()[1], 1.0));
        assert!(p.windows(2).all(|w| w[0].flat()[0] * w[1].flat()[0] + w[0].flat()[1] * w[1].flat()[1] > 0.99));
        let rise = |i: usize| p[i + 1].at[2] - p[i].at[2];
        assert!(rise(0) < rise(n / 2) / 3.0);
        assert!(measure(&join(&a, &b, 0.4, None)) < measure(&join(&a, &b, 1.6, None)));
        // over a hill, and not through it
        let hill = |x: f64, _: f64| 30.0 * (-((x - 100.0) / 30.0).powi(2)).exp();
        assert!(join(&a, &b, 0.8, Some(&hill)).iter().all(|p| p.at[2] > hill(p.at[0], p.at[1]) - 0.1));
    }
    #[test]
    fn on_a_road_and_off_it() {
        let f = one(json!({ "entry_s": 800, "exit_s": 1200 }));
        assert_eq!(f.entry, End::Road { s: 800.0, chain: 0 });
        assert_eq!(one(json!({ "entry_s": 800, "chain": 3 })).entry, End::Road { s: 800.0, chain: 3 });
        let c = connect(&f, &[], &road(500.0), None);
        assert!(c.problems.is_empty(), "{:?}", c.problems);
        let (a, d) = (c.approach.last().unwrap(), c.departure.last().unwrap());
        assert!(is(c.approach[0].at[0], 800.0) && is(a.at[0], 960.0) && is(a.at[1], 490.0) && (a.way[0] - 1.0).abs() < 5e-3 && is(d.at[0], 1200.0) && is(d.at[1], 500.0));
        assert!(connect(&one(json!({ "yaw_deg": 180, "entry_s": 800, "exit_s": 1200 })), &[], &road(500.0), None).problems.join(" ").contains("doubles back"));
        assert!(connect(&one(json!({ "entry_s": 9000 })), &[], &road(500.0), None).problems.join(" ").contains("no road at 9000"));
        let open = connect(&one(json!({})), &[], &road(500.0), None);
        assert!(open.approach.is_empty() && open.departure.is_empty() && open.problems.is_empty() && open.through.len() > 8);
        // the surface is square to the way all round, and as wide as a road
        for q in open.through.iter() { let (a, up) = frame(q); assert!(dot(a, q.way).abs() < 0.026 && dot(up, q.way).abs() < 1e-6) }
        for t in strip(&open.through, -HALF, HALF, 0.0).chunks(6) { assert!((long(less(t[0].0, t[1].0)) - 10.0).abs() < 1e-3) }
        // one after the other in a field, and the curve between them is there once
        let (a, b) = (one(json!({ "id": "a", "exit": { "kind": "fixture", "id": "b" } })), one(json!({ "id": "b", "at": [1200, 560], "entry": { "kind": "fixture", "id": "a" } })));
        let all = [a.clone(), b.clone()];
        assert!(connect(&a, &all, &|_, _| None, None).departure.is_empty());
        let c = connect(&b, &all, &|_, _| None, None);
        assert!(c.problems.is_empty() && is(c.approach[0].at[0], a.port(false, 0.0).at[0]) && is(c.approach.last().unwrap().at[1], b.port(true, 0.0).at[1]));
        let near = one(json!({ "id": "b", "at": [1080.2, 520], "entry": { "kind": "fixture", "id": "a" } }));
        assert!(measure(&connect(&near, &[a, near.clone()], &|_, _| None, None).approach) < 0.5);
    }
    /// round a loop at a speed, with somebody at the wheel: how high it came, how far over it was turned, whether it came out, and how slow it was on the way
    fn round(fast: f64) -> (f64, f64, bool, f64) {
        let mut g = crate::Game::bare();
        let w = &mut g.world;
        w.physics.fixed([1000.0, -1.0, -500.0], Physics::describe(ColliderBuilder::cuboid(600.0, 1.0, 600.0), Layer::Terrain, false));
        w.enter("drive", None).unwrap();
        assert!(w.set_stunts(&json!({ "fixtures": [{ "id": "l", "piece": "loop", "at": [1000, 500], "yaw_deg": 0, "lift_m": 0.02 }] })).is_empty());
        w.place(930.0, -480.0, 0.0);
        w.car.as_ref().unwrap().shove(&mut w.physics, [fast, 0.0, 0.0], [0.0; 3]);
        let (mut high, mut head, mut out, mut slow) = (0.0f64, 1.0f64, false, f64::MAX);
        for _ in 0..60 * 12 {
            // a loop leads a whole lane to the side
            let (p, q) = g.world.car.as_ref().unwrap().pose(&g.world.physics);
            let on = g.world.stunts().and_then(|s| { let Near { way: l, i, .. } = s.near([p[0], -p[2], p[1]])?; l.get(i + 14).or(l.last()).map(|p| p.at) });
            let steer = on.map_or(0.0, |t| { let d = turn([-q[0], -q[1], -q[2], q[3]], [t[0] - p[0], t[2] - p[1], -t[1] - p[2]]); (d[2].atan2(d[0].max(1.0)) * 2.5).clamp(-1.0, 1.0) });
            let v = g.world.car.as_ref().unwrap().state.speed;
            g.world.hands = Some(crate::car::Controls { throttle: if v < fast { 1.0 } else { 0.0 }, steer, ..Default::default() });
            g.frame(1.0 / 60.0);
            high = high.max(p[1]);
            head = head.min(turn(q, [0.0, 1.0, 0.0])[1]);
            out |= high > 20.0 && p[0] > 1030.0 && p[1] < 3.0;
            if p[1] > 3.0 { slow = slow.min(v) }
            if out { break }
        }
        (high, head, out, slow)
    }
    /// The editor shows the pieces as they are here: `pieces.ts` and this have the places of one file. PIEDMONT_WRITE=1 writes it anew.
    #[test]
    fn the_editor_has_the_same_pieces() {
        const PLACES: usize = 24;
        let file = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../apps/game/test/fixtures/stunt-lanes.json");
        let mm = |v: f64| (v * 1e4).round() / 1e4 + 0.0;
        let all: serde_json::Map<_, _> = PIECES.iter().map(|(p, w, h)| (p.to_string(), json!({ "cells": [w, h], "places": (0..=PLACES).map(|i| { let (a, u) = lane(p, i as f64 / PLACES as f64); [a, u].concat().into_iter().map(mm).collect::<Vec<_>>() }).collect::<Vec<_>>() }))).collect();
        if std::env::var("PIEDMONT_WRITE").is_ok() { std::fs::write(file, Value::from(all.clone()).to_string() + "\n").unwrap() }
        let was: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        for (p, v) in &all {
            assert_eq!(was[p]["cells"][0].as_f64(), v["cells"][0].as_f64(), "{p}");
            for i in 0..=PLACES { for k in 0..6 { let of = |v: &Value| v["places"][i][k].as_f64().unwrap(); assert!((of(&was[p]) - of(v)).abs() < 1e-3, "{p} {i} {k}: it is another in the editor") } }
        }
    }
    /// Along a piece by itself, at a speed: how high it came, how far over it was turned, whether it came to the end, and how far off the middle it was at most
    fn along_one(piece: &str, fast: f64, aside: f64) -> (f64, f64, bool, f64) {
        let mut g = crate::Game::bare();
        let w = &mut g.world;
        w.physics.fixed([1000.0, -1.0, -500.0], Physics::describe(ColliderBuilder::cuboid(900.0, 1.0, 900.0), Layer::Terrain, false));
        w.enter("drive", None).unwrap();
        assert!(w.set_stunts(&json!({ "fixtures": [{ "id": "l", "piece": piece, "at": [1000, 500], "yaw_deg": 0, "lift_m": 0.02 }] })).is_empty());
        let a = Fixture::read(&json!({ "id": "l", "piece": piece, "at": [1000, 500], "yaw_deg": 0 })).unwrap().port(true, 0.0).at;
        w.place(a[0] - 25.0, -a[1], 0.0);
        w.car.as_ref().unwrap().shove(&mut w.physics, [fast, 0.0, 0.0], [0.0; 3]);
        let (mut high, mut head, mut wide, mut last) = (0.0f64, 1.0f64, 0.0f64, 0);
        for _ in 0..60 * 20 {
            let (p, q) = g.world.car.as_ref().unwrap().pose(&g.world.physics);
            let mut to = [p[0] + 20.0, p[1], p[2]];
            if let Some((l, i)) = g.world.stunts().and_then(|s| { let n = s.near([p[0], -p[2], p[1]])?; Some((n.way.to_vec(), n.i)) }) {
                (last, wide) = (last.max(i), wide.max(long(less(l[i].at, [p[0], -p[2], p[1]]))));
                if i + 3 >= l.len() { return (high, head, true, wide) }
                let t = l[(i + 28).min(l.len() - 1)];
                let r = frame(&t).0;
                to = [t.at[0] + r[0] * aside, t.at[2] + r[2] * aside, -(t.at[1] + r[1] * aside)];
            }
            let d = turn([-q[0], -q[1], -q[2], q[3]], [to[0] - p[0], to[1] - p[1], to[2] - p[2]]);
            let v = g.world.car.as_ref().unwrap().state.speed;
            g.world.hands = Some(crate::car::Controls { throttle: if v < fast { 1.0 } else { 0.0 }, steer: (d[2].atan2(d[0].max(1.0)) * 2.5).clamp(-1.0, 1.0), ..Default::default() });
            g.frame(1.0 / 60.0);
            (high, head) = (high.max(p[1]), head.min(turn(q, [0.0, 1.0, 0.0])[1]))
        }
        println!("{piece} at {fast}: came to {last}");
        (high, head, false, wide)
    }
    #[test]
    fn a_car_goes_through_a_tunnel_and_round_a_bank() {
        for (piece, fast) in [("tunnel1", 25.0), ("tunnel", 20.0), ("tunnel", 45.0), ("tunnel2", 25.0), ("turn", 22.0), ("turn", 38.0), ("bank2", 30.0), ("bank2", 50.0), ("bank6", 40.0), ("bank6", 65.0)] {
            let (high, head, out, wide) = along_one(piece, fast, 0.0);
            println!("{piece} at {fast}: {high:.1} m up, upright {head:.2}, {out}, {wide:.1} m off");
            assert!(out && wide < 14.0, "{piece} at {fast}: {high} {head} {out} {wide}")
        }
        // and along the wall of one, on its side
        let (high, head, out, _) = along_one("tunnel", 40.0, 9.0);
        assert!(out && high > 3.0 && head < 0.7, "{high} {head} {out}")
    }
    /// what is across a way hangs together: it is as long along itself as it says, and stands square to where it looks
    #[test]
    fn a_tube_closes_and_a_wall_goes_on() {
        for (piece, flip) in [("tunnel", false), ("tunnel2", false), ("turn", true), ("bank2", false), ("bank6", false), ("bank6", true)] {
            let f = one(json!({ "piece": piece, "flip": flip }));
            let l = Lane::new(f.path(200, 0.0), Shape::of(piece));
            for i in [0, 6, 20, 100, 170, 200] {
                let [lo, hi] = l.shape.reach(&l.way[i], l.from(i));
                let at = |k: i32| lo + (hi - lo) * f64::from(k) / 400.0;
                for k in 0..400 {
                    let ((a, n), (b, _)) = (l.spot(i, at(k), 0.0), l.spot(i, at(k + 1), 0.0));
                    let (d, w) = (less(b, a), at(1) - at(0));
                    assert!((long(d) - w).abs() < w * 0.01 && dot(d, n).abs() < w * 0.06, "{piece} {i} {k}: {} for {w}", long(d))
                }
                let (d, a) = l.off(i, l.spot(i, at(300), 0.0).0);
                assert!(d < 1.2 && (a - l.shape.at(&l.way[i], l.from(i), at(300)).2).abs() < 0.2, "{piece} {i}: {d} {a}");
            }
            // its ends are flat, as wide as a road; in its middle the one is closed, and the other leans to where it goes
            assert!([0, 200].iter().all(|i| l.shape.reach(&l.way[*i], l.from(*i)) == [-HALF, HALF] && l.way[*i].up[2] > 0.999));
            let (lo, hi) = { let [lo, hi] = l.shape.reach(&l.way[100], l.from(100)); (l.spot(100, lo, 0.0).0, l.spot(100, hi, 0.0).0) };
            if l.shape == Shape::Tube { assert!(long(less(lo, hi)) < 1e-6) } else { let to = less(l.way[101].way, l.way[99].way); assert!(dot(l.way[100].up, to) > 0.0 && lo[2].max(hi[2]) > 4.0, "{piece}"); assert!(lo[2].min(hi[2]) > -0.01) }
        }
    }
    #[test]
    fn a_car_goes_round_a_loop() {
        for v in [22.0, 26.0, 30.0, 38.0, 46.0, 52.0] { let (high, head, out, slow) = round(v); assert!(high > 28.0 && head < -0.8 && out && slow > 8.0, "{v}: {high} {head} {out} {slow}") }
    }
    #[test]
    fn no_edge_of_a_way_is_under_the_ground() {
        // a field that rises to one side, and a hump in it beside the way
        let g = |x: f64, y: f64| (y - 500.0) * 0.04 + 0.8 * (-((x - 1000.0).powi(2) + (y - 474.0).powi(2)) / 60.0).exp();
        for piece in [json!({ "entry": { "kind": "place", "at": [860, 468], "yaw_deg": 0 } }), json!({ "piece": "jump", "lies": true })] {
            let f = one(piece);
            let c = connect(&f, &[], &|_, _| None, Some(&g));
            let n = c.approach.len();
            for (i, p) in c.approach.iter().enumerate().filter(|(i, _)| *i > n / 4).map(|(i, p)| (i, p)).chain(c.through.iter().enumerate().filter(|(i, _)| (30..c.through.len() - 30).contains(i))) {
                let a = frame(p).0;
                for k in [-HALF, HALF] { let q = [0, 1, 2].map(|j| p.at[j] + a[j] * k); assert!(q[2] > g(q[0], q[1]) - 0.02, "{} {i} {k}: {} under {}", f.piece, q[2], g(q[0], q[1])) }
            }
            // and nowhere does it go up by a step
            for l in [&c.approach, &c.through] { assert!(l.windows(2).all(|w| (w[1].at[2] - w[0].at[2]).abs() < 0.35 + long(less(w[1].at, w[0].at)) * 0.9 || f.piece == "loop" && w[0].at[2] > 5.0)) }
        }
    }
    /// a field as fields are: it falls a little, and is uneven by a hand or two every few metres, but for the roads at `ends`
    fn field(x: f64, y: f64, ends: [f64; 2]) -> f64 { 0.02 * x + ease(4.0, 14.0, (x - ends[0]).min(ends[1] - x)) * (0.12 * (x * 0.9 + y * 0.3).sin() + 0.1 * (x * 0.37 - y * 0.6).sin() + 0.05 * (x * 2.1 + y).sin()) }
    /// how high the lip is that a wheel comes to where a way begins, m, and how hard it bends up or down, 1/m, over a metre and a half
    fn rough(l: &[Pose], ground: &dyn Fn(f64, f64) -> f64) -> (f64, f64) {
        let run: Vec<f64> = l.iter().scan((0.0, l[0].at), |s, p| { s.0 += long(less(p.at, s.1)); s.1 = p.at; Some(s.0) }).collect();
        let high = |d: f64| { let i = run.partition_point(|r| *r <= d).clamp(1, l.len() - 1); let k = (d - run[i - 1]) / (run[i] - run[i - 1]).max(1e-9); let mix = |a: f64, b: f64| a + (b - a) * k; let p: V = [0, 1, 2].map(|j| mix(l[i - 1].at[j], l[i].at[j])); p[2].max(ground(p[0], p[1])) };
        let all = run[run.len() - 1];
        let bend = (3..((all - 1.5) * 4.0) as usize).map(|i| { let d = i as f64 / 4.0; let w = 0.75; ((high(d + w) - 2.0 * high(d) + high(d - w)) / (w * w)).abs() }).fold(0.0, f64::max);
        (l[0].at[2] - ground(l[0].at[0], l[0].at[1]), bend)
    }
    #[test]
    fn a_way_has_no_bumps_of_its_own() {
        let mut bad = vec![];
        for (what, g) in [("a level field", &(|_, _| 0.0) as &dyn Fn(f64, f64) -> f64), ("a rough field", &|x, y| field(x, y, [860.0, 1110.0]))] {
            let f = one(json!({ "entry": { "kind": "place", "at": [860, 470], "yaw_deg": 0 }, "exit": { "kind": "place", "at": [1110, 530], "yaw_deg": 0 } }));
            let c = connect(&f, &[], &|_, _| None, Some(&g));
            // (on the way in as far as the round, for there it is to bend)
            let whole: Vec<Pose> = c.approach.iter().copied().chain(c.through.iter().skip(1).copied().take_while(|p| p.at[0] < 975.0)).collect();
            let mut back = c.departure.clone(); back.reverse();
            let bed = |x: f64, y: f64| if what == "a level field" { 0.0 } else { field(x, y, [960.0, 1040.0]) };
            let lies = Fixture { piece: "tunnel".into(), ..one(json!({ "lies": true })) }.stands(160, Some(&bed), 0.0);
            for (which, l, g) in [("the way in", &whole, g), ("the way out", &back, g), ("one that lies", &lies, &bed as &dyn Fn(f64, f64) -> f64)] {
                let (lip, bend) = rough(l, g);
                println!("{what}, {which}: a lip of {:.1} cm; bends by up to {bend:.3} a metre, which is {:.1} g at 25 m/s", lip * 100.0, bend * 625.0 / 9.81);
                if lip > 0.005 || bend > 0.045 { bad.push(format!("{what}, {which}: {lip} {bend}")) }
                // and it is over the ground from edge to edge, but where it comes out of it
                for (i, p) in l.iter().enumerate().skip(16).take(l.len() - 32) { let a = frame(p).0; for k in [-HALF, 0.0, HALF] { let q = [0, 1, 2].map(|j| p.at[j] + a[j] * k); if q[2] < g(q[0], q[1]) - 0.02 { bad.push(format!("{what}, {which}: {i} of {} is {:.2} m under the ground", l.len(), g(q[0], q[1]) - q[2])) } } }
            }
        }
        assert!(bad.is_empty(), "\n{}", bad.join("\n"));
    }
    #[test]
    fn a_way_is_solid_where_the_ground_is_near() {
        let f = one(json!({}));
        let all = poured(&f.path(96, 0.0), true, Some(&|_, _| 0.0));
        let of = |w: What| all.iter().filter(move |f| f.what == w);
        assert!(of(What::Top).count() == 96 && of(What::Kerb).count() == 192 && of(What::Lined).count() == 0);
        // on the ground there is a foot in it; on top a slab, which is seen from below; and a wall where the one becomes the other, there and back
        let foot = |f: &Face| f.at[2][2].min(f.at[3][2]);
        assert!(of(What::Side).filter(|f| f.on[2][2] < HUNG).all(|f| foot(f) < 0.0 && f.at[0][2] < SOLID + 0.1));
        assert!(of(What::Side).any(|f| f.on[2][2] == HUNG && foot(f) > 25.0) && of(What::Under).count() > 40);
        assert_eq!(of(What::Side).count(), 192 + 2);
        // in the air all of it is a slab, and without kerbs there are lines
        let all = poured(&f.path(96, 0.0), false, None);
        assert!(all.iter().filter(|f| f.what == What::Under).count() == 96 && all.iter().filter(|f| f.what == What::Lined).count() == 96);
    }
    #[test]
    fn what_is_wrong_with_a_document() {
        let mut w = World::default();
        let f = |id: &str, piece: &str| json!({ "id": id, "piece": piece, "at": [0, 0], "yaw_deg": 0 });
        let mut me = f("c", "loop");
        me["exit"] = json!({ "kind": "fixture", "id": "c" });
        let bad = w.set_stunts(&json!({ "fixtures": [f("a", "loop"), f("a", "jump"), f("b", "nonesuch"), me, { "id": "d" }] })).join("\n");
        for s in ["used twice", "not a piece", "to itself", "1 without"] { assert!(bad.contains(s), "{s}: {bad}") }
        assert_eq!(w.stunts().unwrap().list.len(), 3);
    }
}
