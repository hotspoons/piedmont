//! Loops, corkscrews and jumps that stand on a map, and the curves that join them to its roads (`game/stunt/`). A piece is
//! a line through its own box, a function of 0 to 1 (`lane`); a fixture is a piece somewhere, turned; what joins two places
//! is a curve that leaves and arrives the way each is driven (`curve`). All of it is places in the site's metres, east,
//! north and up, until `surface` makes triangles of it: the same ones are drawn and driven on.
use crate::{car::{hypot3, turn, Car}, physics::{Layer, Physics}, World};
use rapier3d::prelude::{ColliderBuilder, RigidBodyHandle, Vector};
use serde_json::Value;
use std::{f64::consts::{FRAC_PI_2, PI, TAU}, sync::atomic::{AtomicU64, Ordering}};

type V = [f64; 3];
/// the side of a piece's cell, how high one level is, half of the road, and the rounds of a loop and a corkscrew, m
pub const CELL: f64 = 40.0;
const LEVEL: f64 = 8.0;
pub const HALF: f64 = 5.0;
const LOOP: f64 = 18.0;
const CORK: f64 = 14.0;
/// how much of the gap a curve's two ends reach into it, where nobody has said
const TIGHT: f64 = 0.8;
/// m: how far a joining curve keeps off the ground, and the longest flat piece of a surface
const CLEAR: f64 = 0.05;
const FACET: f64 = 0.5;

fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn cross(a: V, b: V) -> V { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
fn long(a: V) -> f64 { hypot3(a[0], a[1], a[2]) }
fn unit(a: V) -> V { let l = long(a); if l > 1e-9 { a.map(|v| v / l) } else { [0.0, 0.0, 1.0] } }
fn less(a: V, b: V) -> V { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
fn ease(lo: f64, hi: f64, v: f64) -> f64 { let t = ((v - lo) / (hi - lo)).clamp(0.0, 1.0); t * t * (3.0 - 2.0 * t) }

/// the pieces there are, and how many cells each is long and wide
pub const PIECES: [(&str, f64, f64); 19] = [("start", 1.0, 1.0), ("straight", 1.0, 1.0), ("ramp", 1.0, 1.0), ("rampDown", 1.0, 1.0), ("hump", 1.0, 1.0), ("jump", 2.0, 1.0), ("curve", 1.0, 1.0), ("curve2", 2.0, 2.0), ("bank2", 4.0, 4.0), ("bank6", 6.0, 6.0), ("cross", 1.0, 1.0), ("loop", 2.0, 2.0), ("drawbridge", 1.0, 1.0), ("corkscrew", 4.0, 1.0), ("split", 2.0, 2.0), ("join", 2.0, 2.0), ("tunnel1", 1.0, 1.0), ("tunnel", 2.0, 1.0), ("tunnel2", 2.0, 2.0)];
/// how long and how wide a piece is, m
/// is a place in there? The corners go round against the clock.
pub fn inside(q: &[[f64; 2]; 4], x: f64, y: f64) -> bool { (0..4).all(|i| { let (a, b) = (q[i], q[(i + 1) % 4]); (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0.0 }) }
pub fn size(piece: &str) -> Option<[f64; 2]> { PIECES.iter().find(|p| p.0 == piece).map(|p| [p.1 * CELL, p.2 * CELL]) }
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
        // still rising when it ends at 30 %; the line through the gap is only a guide
        "jump" => ([t * 2.0 * CELL, if t < 0.3 { ease(0.05, 0.42, t) * 3.6 } else if t < 0.7 { 3.0 * (1.0 - ease(0.3, 0.7, t)) } else { 0.0 }, h], UP),
        "curve" => arc(h),
        "curve2" | "tunnel2" => arc(CELL + h),
        "bank2" => arc(3.0 * CELL + h),
        "bank6" => arc(5.0 * CELL + h),
        // straight in, a whole circle that drifts one cell sideways so that the way out clears the way in, straight out
        "loop" => {
            let round = (TAU * LOOP).hypot(CELL);
            let d = t * (2.0 * CELL + round);
            if d < CELL { return ([d, 0.0, h], UP) }
            if d >= CELL + round { return ([d - round, 0.0, h + CELL], UP) }
            let u = (d - CELL) / round;
            let (s, c) = (u * TAU).sin_cos();
            ([CELL + LOOP * s, LOOP - LOOP * c, h + CELL * ease(0.0, 1.0, u)], [-s, c, 0.0])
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
pub enum End { None, Road { s: f64, chain: usize }, /** another one's way in or out */ Fixture { id: String, entry: bool } }
/// A piece at a place. `yaw`: anticlockwise from east, degrees; `kerbs`: red and white along its edges.
#[derive(Clone, Debug, PartialEq)]
pub struct Fixture { pub id: String, pub name: String, pub piece: String, pub at: [f64; 2], pub yaw: f64, pub lift: f64, pub tight: f64, pub kerbs: bool, pub entry: End, pub exit: End }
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
            // one comes in from somebody's way out, and goes out to somebody's way in
            Some("fixture") => End::Fixture { id: new["id"].as_str().unwrap_or("").into(), entry: new["port"].as_str().map_or(!entry, |p| p == "entry") },
            Some(_) => End::None,
            None => n(old).map_or(End::None, |s| End::Road { s, chain }),
        };
        let id: String = v["id"].as_str()?.into();
        Some(Fixture {
            name: v["name"].as_str().unwrap_or(&id).into(), id, piece: v["piece"].as_str()?.into(), at: [n(&v["at"][0])?, n(&v["at"][1])?], yaw: n(&v["yaw_deg"])?,
            lift: n(&v["lift_m"]).unwrap_or(0.0), tight: n(&v["tightness"]).unwrap_or(TIGHT), kerbs: v["style"] == "stuntin", entry: end(&v["entry"], &v["entry_s"], true), exit: end(&v["exit"], &v["exit_s"], false),
        })
    }
    fn turned(&self, x: f64, z: f64) -> [f64; 2] { let (s, c) = self.yaw.to_radians().sin_cos(); [x * c - z * s, x * s + z * c] }
    /// from a place in the piece's box to one on the map; `at` is its middle
    fn place(&self, p: V) -> V { let [w, h] = size(&self.piece).unwrap_or([0.0; 2]); let q = self.turned(p[0] - w / 2.0, p[2] - h / 2.0); [self.at[0] + q[0], self.at[1] + q[1], self.lift + p[1]] }
    /// the corners of the ground it stands on, going round
    pub fn footprint(&self) -> [[f64; 2]; 4] { let [w, h] = size(&self.piece).unwrap_or([0.0; 2]); [[0.0, 0.0], [w, 0.0], [w, h], [0.0, h]].map(|c| { let p = self.place([c[0], 0.0, c[1]]); [p[0], p[1]] }) }
    /// is this place on the ground it stands on?
    pub fn covers(&self, x: f64, y: f64) -> bool { inside(&self.footprint(), x, y) }
    /// the line through it, in `n` parts, standing on a height
    pub fn path(&self, n: usize, base: f64) -> Vec<Pose> {
        let e = 1.0 / (n as f64 * 4.0);
        (0..=n).map(|i| {
            let t = i as f64 / n as f64;
            let ((p, up), a, b) = (lane(&self.piece, t), lane(&self.piece, (t - e).max(0.0)).0, lane(&self.piece, (t + e).min(1.0)).0);
            let (mut at, d, u) = (self.place(p), self.turned(b[0] - a[0], b[2] - a[2]), self.turned(up[0], up[2]));
            at[2] += base;
            Pose { at, way: unit([d[0], d[1], b[1] - a[1]]), up: [u[0], u[1], up[1]] }
        }).collect()
    }
    /// its way in, or its way out
    pub fn port(&self, entry: bool, base: f64) -> Pose { let p = self.path(32, base); if entry { p[0] } else { p[32] } }
    /// how long the way through it is, m
    pub fn length(&self) -> f64 { measure(&self.path(128, 0.0)) }
    /// The height it stands on: the highest ground under the way through it, for what is under the ground is a wall to a car.
    pub fn base(&self, ground: Ground) -> f64 { self.path(24, 0.0).iter().map(|p| ground(p.at[0], p.at[1])).fold(ground(self.at[0], self.at[1]), f64::max) }
}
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
    for p in &mut out[1..n] { p.at[2] = p.at[2].max(ground(p.at[0], p.at[1]) + CLEAR) }
    // (where it meets the ground is a corner, and a corner is a jump)
    for _ in 0..2 { let was: Vec<f64> = out.iter().map(|p| p.at[2]).collect(); for i in 1..n { out[i].at[2] = (was[i - 1] + was[i] * 2.0 + was[i + 1]) / 4.0 } }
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
        End::Road { s, chain } => { let p = road(*s, *chain); if p.is_none() { problems.push(format!("no road at {s:.0} m to {}", if entry { "enter from" } else { "leave to" })) } p }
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
    Whole { approach, through: f.path(parts(f.length()), base), departure, problems }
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

/// one that stands
struct Stands { which: usize, lanes: Vec<Vec<Pose>>, body: RigidBodyHandle, /** lowest and highest corner of all of it */ span: [V; 2] }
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
    pub fn lanes(&self) -> impl Iterator<Item = (&[Pose], bool)> { self.up.iter().flat_map(|s| s.lanes.iter().map(|l| (&l[..], self.list[s.which].kerbs))) }
    /// the nearest place of any way, at most 12 m off: which way, where in it, and how far
    fn near(&self, at: V) -> Option<(&[Pose], usize, f64)> {
        let mut best: Option<(&[Pose], usize, f64)> = None;
        for s in self.up.iter().filter(|s| (0..3).all(|i| at[i] > s.span[0][i] - 12.0 && at[i] < s.span[1][i] + 12.0)) { for l in &s.lanes { for (i, p) in l.iter().enumerate() {
            let d = long(less(p.at, at));
            if d <= 12.0 && best.is_none_or(|b| d < b.2) { best = Some((l, i, d)) }
        } } }
        best
    }
    /// is this what one is driven on?
    pub fn has(&self, body: RigidBodyHandle) -> bool { self.up.iter().any(|s| s.body == body) }
    /// is this on the surface of one?
    pub fn on(&self, at: V) -> bool { self.near(at).is_some_and(|n| n.2 < HALF + 1.0) }
}
/// Which way the surface looks that a car is about to be on: along the way and not through the air, for a loop is over itself;
/// the near end of it counts five times the far one.
fn ahead(lane: &[Pose], from: usize, metres: f64, way: V) -> V {
    // (up and down counts too: the web game leaves it out, and on the front of a loop, where the way goes straight up, it
    // looks back down to the flat and lets go of the car)
    let step = if dot(lane[from].way, way) < 0.0 { -1 } else { 1 };
    let (mut run, mut i, mut sum) = (0.0, from, [0.0; 3]);
    while run < metres {
        let k = 1.0 - 0.8 * (run / metres);
        for (s, u) in sum.iter_mut().zip(lane[i].up) { *s += u * k }
        let Some(next) = i.checked_add_signed(step).filter(|n| *n < lane.len()) else { break };
        run += long(less(lane[next].at, lane[i].at));
        i = next;
    }
    unit(sum)
}
impl Car {
    /// Turns the car for a surface that looks `up`, where its wheels cannot, and presses it on: `align` a spring, `pull` in m/s² (`Vehicle.stick`).
    pub fn stick(&self, p: &mut Physics, up: V, dt: f64, strength: f64, align: f64, pull: f64) {
        /// how much of the turning is left while all four wheels stand: more of it fights the tyres, which is a brake
        const FLOOR: f64 = 0.12;
        let u = turn(self.pose(p).1, [0.0, 1.0, 0.0]);
        let (axis, down) = (cross(u, up), (0..4).filter(|i| self.wheel(*i).1).count() as f64 / 4.0);
        let (sin, mass) = (long(axis), self.spec.mass);
        let b = &mut p.bodies[self.body];
        let to = |v: V| Vector::new(v[0] as f32, v[1] as f32, v[2] as f32);
        if sin > 1e-6 {
            let (n, w, gain) = (axis.map(|v| v / sin), b.angvel(), align * strength * (FLOOR + (1.0 - FLOOR) * (1.0 - down)));
            let along = f64::from(w.x) * n[0] + f64::from(w.y) * n[1] + f64::from(w.z) * n[2];
            let k = (sin.atan2(dot(u, up)) * gain - along * gain * 0.35) * mass * dt;
            b.apply_torque_impulse(to(n.map(|v| v * k)), true)
        }
        b.apply_impulse(to(up.map(|v| -v * pull * strength * mass * dt)), true)
    }
}
impl World {
    /// The stunts of this world from now on, as a stunts.json has them. Gives back what is wrong with them.
    pub fn set_stunts(&mut self, doc: &Value) -> Vec<String> {
        if let Some(s) = self.take::<Stunts>() { for s in s.up { self.physics.remove(s.body) } }
        let mut list: Vec<Fixture> = doc["fixtures"].as_array().into_iter().flatten().filter_map(Fixture::read).collect();
        let bad = check(&list, doc);
        list.retain(|f| size(&f.piece).is_some());
        // (what lay there is made again without what they stand on)
        if let Some(s) = &mut self.site { let bare: Vec<_> = list.iter().map(Fixture::footprint).collect(); if *s.bare != bare { s.bare = std::sync::Arc::new(bare); s.drawn.clear() } }
        if !list.is_empty() {
            let roads = if list.iter().any(|f| matches!(f.entry, End::Road { .. }) || matches!(f.exit, End::Road { .. })) { self.site.as_ref().map_or(vec![], |s| chains(&s.text)) } else { vec![] };
            self.put(Stunts { list, roads, ..Default::default() })
        }
        bad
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
    let Some(s) = w.get::<Stunts>().filter(|s| s.up.len() < s.list.len()) else { return };
    let at = w.seen_from();
    let gap = std::cell::Cell::new(false);
    let made = {
        let ground = |x: f64, y: f64| w.ground(x, -y).unwrap_or_else(|| { gap.set(w.site.is_some()); 0.0 });
        let road = |d: f64, chain: usize| { let (p, way) = along(s.roads.get(chain).or(s.roads.first())?, d)?; Some(Pose { at: [p[0], p[1], ground(p[0], p[1])], way: [way[0], way[1], 0.0], up: [0.0, 0.0, 1.0] }) };
        s.list.iter().enumerate().filter(|(i, f)| s.up.iter().all(|u| u.which != *i) && (f.at[0] - at[0]).hypot(-f.at[1] - at[2]) < NEAR).find_map(|(i, f)| { gap.set(false); f.base(&ground); if gap.get() { return None } let c = connect(f, &s.list, &road, Some(&ground)); (!gap.get()).then_some((i, c)) })
    };
    let Some((which, c)) = made else { return };
    let mut bad: Vec<String> = c.problems.iter().map(|p| format!("stunt {}: {p}", s.list[which].id)).collect();
    let lanes: Vec<Vec<Pose>> = [c.approach, c.through, c.departure].into_iter().filter(|p| p.len() > 1).collect();
    let (mut at, mut span): (Vec<Vector>, [V; 2]) = (vec![], [[f64::MAX; 3], [f64::MIN; 3]]);
    for (v, ..) in lanes.iter().flat_map(|l| strip(l, -HALF, HALF, 0.0)) { at.push(Vector::new(v[0] as f32, v[2] as f32, -v[1] as f32)); for i in 0..3 { span[0][i] = span[0][i].min(v[i]); span[1][i] = span[1][i].max(v[i]) } }
    let idx: Vec<[u32; 3]> = (0..at.len() as u32 / 3).map(|i| [i * 3, i * 3 + 1, i * 3 + 2]).collect();
    let body = match ColliderBuilder::trimesh(at, idx) { Ok(c) => w.physics.fixed([0.0; 3], Physics::describe(c.friction(1.1), Layer::Structure, false)), Err(e) => { bad.push(format!("a stunt cannot be driven on: {e}")); w.physics.fixed([0.0, -1.0e4, 0.0], ColliderBuilder::ball(0.1)) } };
    w.said.extend(bad);
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let s = w.get_mut::<Stunts>().unwrap();
    s.up.push(Stands { which, lanes, body, span });
    s.stamp = NEXT.fetch_add(1, Ordering::Relaxed);
}
/// Holds the player's car to a way it is on: nothing where the surface is level, and on its head all of it.
pub(crate) fn hold(w: &mut World, dt: f64) {
    let Some(s) = w.get::<Stunts>() else { return };
    let Some(c) = &w.car else { return };
    let (p, q) = c.pose(&w.physics);
    let Some((lane, i, d)) = s.near([p[0], -p[2], p[1]]) else { return };
    let strength = 1.0 - ease(HOLD, RELEASE, d);
    if strength <= 0.0 { return }
    let f = turn(q, [1.0, 0.0, 0.0]);
    let up = ahead(lane, i, (c.state.speed.abs() * AHEAD[0]).clamp(AHEAD[1], AHEAD[2]), [f[0], -f[2], f[1]]);
    let up = [up[0], up[2], -up[1]];
    let World { car: Some(c), physics, .. } = w else { return };
    c.stick(physics, up, dt, strength, ALIGN, (PULL * (1.0 - up[1]).clamp(0.0, 2.0)).min(9.81 * 2.5))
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
        assert!(is(a.at[0], 960.0) && is(a.at[1], 480.0) && is(b.at[0], 1040.0) && is(b.at[1], 520.0) && is(a.way[0], 1.0) && is(b.way[0], 1.0));
        let a = one(json!({ "yaw_deg": 90 })).port(true, 0.0);
        assert!(is(a.way[1], 1.0) && is(a.at[0], 1020.0) && is(a.at[1], 460.0));
        assert!(is(one(json!({ "lift_m": 15 })).port(true, 0.0).at[2], 15.0));
        let p = f.path(96, 0.0);
        assert!(p.iter().map(|p| p.up[2]).fold(1.0, f64::min) < -0.9 && is(p[0].up[2], 1.0) && is(p[96].up[2], 1.0) && p.iter().map(|p| p.at[2]).fold(0.0, f64::max) > 30.0);
        assert!(f.length() > 80f64.hypot(40.0) + TAU * 17.0);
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
        assert!(is(c.approach[0].at[0], 800.0) && is(a.at[0], 960.0) && is(a.at[1], 480.0) && (a.way[0] - 1.0).abs() < 5e-3 && is(d.at[0], 1200.0) && is(d.at[1], 500.0));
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
        let near = one(json!({ "id": "b", "at": [1080.2, 540], "entry": { "kind": "fixture", "id": "a" } }));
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
            let on = g.world.stunts().and_then(|s| { let (l, i, _) = s.near([p[0], -p[2], p[1]])?; l.get(i + 14).or(l.last()).map(|p| p.at) });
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
    #[test]
    fn a_car_goes_round_a_loop() {
        for v in [22.0, 26.0, 30.0, 38.0, 46.0, 52.0] { let (high, head, out, slow) = round(v); assert!(high > 30.0 && head < -0.8 && out && slow > 8.0, "{v}: {high} {head} {out} {slow}") }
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
