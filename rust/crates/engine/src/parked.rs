//! Cars that stand still, in the bays of a lot and at the kerb (`world/parkedcars.ts`, `world/parking.ts`), and what
//! becomes of one that is run into or driven off (`game/traffic/loosecars.ts`). Who is parked where comes from the place
//! alone. Near the player each is a sleeping body of a car's weight; one that was moved is loose from then on and lies where
//! it was left. Its place is filled again when the player is `back` metres from it and does not look that way: no clock
//! counts for that. Where a stunt or the start of a race wants the room nobody parks at all.
use crate::{car::{turn, Quat, V}, files::breath, lots::{hash, Mark}, modes::place::{apart, Stood}, physics::{Layer, Physics}, plan::{Plan, Ways}, race::Session, site::Tile, stand::What, stunts::{Fixture, self, Stunts}, World};
use piedmont_core::Long;
use rapier3d::prelude::*;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

type P = [f64; 2];
/// a coupe, a sedan, and something higher: half their length, height and width, m
pub const SIZES: [V; 3] = [[2.22, 0.65, 0.95], [2.38, 0.735, 0.92], [2.34, 0.86, 0.96]];
/// what Americans buy, as screen colours: white, black, the greys, then the rest; and the share of all up to each
pub const PAINTS: [(u32, f64); 9] = [(0xe4e5e4, 0.25), (0x14161a, 0.45), (0x55595e, 0.62), (0xa9adb0, 0.75), (0x1f3557, 0.84), (0x7c1417, 0.91), (0x2f4a3a, 0.94), (0x8b7a5e, 0.97), (0x9fb4c4, 1.0)];
/// kg
const WEIGHT: f32 = 1500.0;
/// m from the player: here they are solid, and are let go a little further; and one that came loose lies still from so far off
const NEAR: f64 = 45.0;
const GONE: f64 = 62.0;
const STILL: f64 = 150.0;
/// m: moved so far it is loose; and no further than the second drivers still go round it where it was
const MOVED: f64 = 0.06;
const BESIDE: f64 = 0.8;
/// so many are remembered; over that the one furthest off is forgotten first, also while it still rolls, but none that is nearer than `back` or seen
const MOST: usize = 400;
/// m: from further off a parked car is not drawn
pub const SEEN: f64 = 700.0;
/// m: two places so near each other are the same one, worked out twice; in the next bay the next car is 2.5 m away
const SAME: f64 = 1.2;
/// m of the way to a stunt and from it, and before and behind the line of a race, that are kept free; and how far a car's middle keeps from all of it
const RUN: [f64; 2] = [100.0, 70.0];
const LINE: [f64; 2] = [45.0, 30.0];
const ASIDE: f64 = 2.6;
/// steps from one look at where stunts and races are to the next
const LOOKS: u32 = 30;
piedmont_tune::knobs! {
    for Standing "parked", "Parked cars" in "town" {
        back: "Come back from", "m", [50.0, 3000.0, 5.0], 305.0, "A parked car or one of the traffic that was hit stays as it lies until you are this far from it and look another way.";
    }
}
/// m: one that went no further than this in a second lies still
const REST: f64 = 0.03;
/// m/s below which one that has gone nowhere for a second is still, as the physics counts it
const CALM: f32 = 0.3;
/// made solid in one step at most
const STEP: usize = 6;

/// `at`: under the middle of it; `kind`: of `SIZES`; `kerb`: along which road, how far along its line, and how far to the right
#[derive(Clone, Debug)]
pub struct Parked { pub at: V, pub turn: Quat, pub kind: u8, pub paint: u32, pub kerb: Option<(String, f64, f64)> }
pub type Key = [i32; 2];
impl Parked {
    fn new(at: V, yaw: f64, pitch: f64, roll: f64, seed: f64, kerb: Option<(String, f64, f64)>) -> Parked {
        let (k, p) = ((seed * 7.13).fract(), (seed * 31.7).fract());
        Parked { at, turn: turned(yaw, pitch, roll), kind: if k < 0.44 { 1 } else if k < 0.94 { 2 } else { 0 }, paint: PAINTS.iter().find(|s| p < s.1).unwrap_or(&PAINTS[8]).0, kerb }
    }
    /// what it is known by, whichever tile it came with
    pub fn key(&self) -> Key { [self.at[0], self.at[2]].map(|v| (v * 50.0).round() as i32) }
    pub fn half(&self) -> V { SIZES[usize::from(self.kind)] }
}
/// some of them that stand together: seen from afar they are looked at as one
pub struct Group { pub mid: P, pub r: f64, pub cars: Vec<Parked> }
/// the nose from east to south, up, and the right side down
fn turned(yaw: f64, pitch: f64, roll: f64) -> Quat {
    let ((sy, cy), (sp, cp), (sr, cr)) = ((-yaw / 2.0).sin_cos(), (pitch / 2.0).sin_cos(), (roll / 2.0).sin_cos());
    // about up, then across, then along
    let a = [sy * sp, sy * cp, cy * sp, cy * cp];
    [a[3] * sr + a[0] * cr, a[1] * cr + a[2] * sr, a[2] * cr - a[1] * sr, a[3] * cr - a[0] * sr]
}
pub fn yaw_of(q: Quat) -> f64 { let f = turn(q, [1.0, 0.0, 0.0]); f[2].atan2(f[0]) }

/// m over the ground that paving lies, which is what they stand on
const PAVING: f64 = 0.03;
/// Who is parked on a tile. `made`: the drives that no map has.
pub async fn all(t: &Tile, plan: &Plan, made: &Ways) -> Vec<Group> {
    let mut out: HashMap<(i32, i32), Vec<Parked>> = HashMap::new();
    let c = [t.spot(0.0, 0.0), t.spot(1.0, 0.0), t.spot(0.0, 1.0), t.spot(1.0, 1.0)];
    let (lo, hi) = ([0, 1].map(|i| c.iter().fold(f64::MAX, |v, p| v.min(p[i]))), [0, 1].map(|i| c.iter().fold(f64::MIN, |v, p| v.max(p[i]))));
    let mut put = |p: Parked| out.entry(((p.at[0] / 60.0).floor() as i32, (p.at[2] / 60.0).floor() as i32)).or_default().push(p);
    for l in &plan.lots {
        let Some(how) = l.laid().filter(|_| l.near(lo, hi, 0.0)) else { continue };
        for (i, b) in how.bays.iter().enumerate() {
            if i % 64 == 63 { breath().await }
            if b.mark == Mark::Hatched || t.ground(b.at[0], b.at[1]).is_none() { continue }
            let h = hash(&format!("car:{:.1},{:.1}", b.at[0], b.at[1]));
            // a lot fills from the door outwards
            if h > how.busy * if b.door < 14.0 { 1.5 } else if b.door < 31.0 { 1.2 } else { 0.8 } * if b.mark == Mark::Plain { 1.0 } else { 0.5 } { continue }
            let u = hash(&format!("car2:{:.1},{:.1}", b.at[0], b.at[1]));
            // one in five backs in; nobody is quite square to the lines
            let n = if u < 0.2 { [-b.into[0], -b.into[1]] } else { b.into };
            let p = [0, 1].map(|i| b.at[i] + how.along[i] * (u - 0.5) * 0.24 - b.into[i] * 0.25 * (u * 7.0).fract());
            let y = |a: f64, r: f64| t.beside(p[0] + n[0] * a - n[1] * r, p[1] + n[1] * a + n[0] * r);
            let (Some(yn), Some(yt), Some(yl), Some(yr)) = (y(1.4, 0.0), y(-1.4, 0.0), y(0.0, -0.8), y(0.0, 0.8)) else { continue };
            put(Parked::new([p[0], (yn + yt) / 2.0 + PAVING, p[1]], n[1].atan2(n[0]) - ((u * 13.0).fract() - 0.5) * 0.05, (yn - yt).atan2(2.8), (yl - yr).atan2(1.6), (h * 977.3 + u).fract(), None));
        }
        breath().await;
    }
    // what keeps a kerb clear, and how far each way
    let clear: Vec<(P, f64)> = plan.stood.stands.iter().filter_map(|s| Some((s.at, match s.what { What::Hydrant => 6.0, What::BusStop | What::Shelter => 14.0, _ => return None })))
        .chain(plan.walks.iter().filter(|w| w.marked).map(|w| { let l = &w.line; let m = l[l.len() / 2]; (if l.len() == 2 { [(l[0][0] + l[1][0]) / 2.0, (l[0][1] + l[1][1]) / 2.0] } else { m }, 7.0 + w.length() / 2.0) }))
        .filter(|s| (0..2).all(|i| s.0[i] > lo[i] - 60.0 && s.0[i] < hi[i] + 60.0)).collect();
    for i in 0..plan.roads.len() { breath().await; for p in kerb(t, plan, made, i, &clear, lo, hi).await { put(p) } }
    let mut all: Vec<_> = out.into_iter().collect();
    all.sort_by_key(|g| g.0);
    all.into_iter().map(|(_, cars)| {
        let n = cars.len() as f64;
        let mid = [cars.iter().map(|c| c.at[0]).sum::<f64>() / n, cars.iter().map(|c| c.at[2]).sum::<f64>() / n];
        Group { mid, r: cars.iter().map(|c| (c.at[0] - mid[0]).long(c.at[2] - mid[1])).fold(0.0, f64::max), cars }
    }).collect()
}
/// Is it a city's street there? Large buildings close to both sides of it, or towers all round. The web game asks this of
/// a whole road; here it is asked of a stretch, or two tiles that know different ends of one would not agree.
pub(crate) fn city(plan: &Plan, p: P, d: P, half: f64) -> bool {
    let (mut side, mut towers) = ([false; 2], 0);
    for b in plan.homes(p[0], p[1], 120.0) {
        let near = || crate::plan::from_ring(&b.ring, p[0], p[1]);
        if b.height >= 15.0 && (b.mid[0] - p[0]).long(b.mid[1] - p[1]) < 80.0 { towers += 1 }
        if (b.area >= 400.0 || b.height >= 12.0) && near() < half + 30.0 { side[usize::from((b.mid[0] - p[0]) * d[1] - (b.mid[1] - p[1]) * d[0] > 0.0)] = true }
    }
    side == [true; 2] || towers >= 4
}
/// Who has parked along a road (`kerbSpots`). Downtown the kerb is mostly full; in a subdivision there is a car every few
/// houses. Nobody parks near a corner, across a drive, or on a road that is too narrow to pass.
async fn kerb(t: &Tile, plan: &Plan, made: &Ways, who: usize, clear: &[(P, f64)], lo: P, hi: P) -> Vec<Parked> {
    const BAY: f64 = 6.4;
    const EACH: f64 = 25.0;
    let (r, mut out) = (&plan.roads[who], vec![]);
    let class = r.rank.ceil();
    // (a ramp is half a class under its road)
    if !r.kerbed || !(4.0..=7.0).contains(&class) || (0.05..0.55).contains(&r.rank.fract()) || r.half < 3.6 { return out }
    if !r.line.windows(2).any(|w| (0..2).all(|i| w[0][i].min(w[1][i]) < hi[i] && w[0][i].max(w[1][i]) > lo[i])) { return out }
    let long = r.length();
    // a road that goes somewhere, whatever the map calls it: nobody at the kerb, but in a town
    let through = long > 1200.0 || long > 600.0 && ["road", "highway", "parkway", "pike", "boulevard"].contains(&r.name.rsplit(' ').next().unwrap_or("").to_lowercase().as_str());
    // where cars on both sides would leave one lane between them, people keep to one side of the street
    let sole = if r.id.bytes().fold(0i32, |h, b| h.wrapping_mul(31).wrapping_add(i32::from(b))) & 1 == 1 { 1.0 } else { -1.0 };
    let mut towns: HashMap<i64, bool> = HashMap::new();
    let mut at = 0.0;
    for w in r.line.windows(2) {
        let l = (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]);
        let from = at;
        at += l;
        if l < 1e-9 || !(0..2).all(|i| w[0][i].min(w[1][i]) < hi[i] + 8.0 && w[0][i].max(w[1][i]) > lo[i] - 8.0) { continue }
        let d = [(w[1][0] - w[0][0]) / l, (w[1][1] - w[0][1]) / l];
        let on = |s: f64| [w[0][0] + d[0] * (s - from), w[0][1] + d[1] * (s - from)];
        let right = [-d[1], d[0]];
        let mut n = (from / BAY).ceil();
        while n * BAY < at {
            let (s, k) = (n * BAY, n);
            n += 1.0;
            let p = on(s);
            if s < 12.0 || s > long - 12.0 || (0..2).any(|i| p[i] < lo[i] - 8.0 || p[i] > hi[i] + 8.0) || r.decks.iter().any(|d| d.has(s)) { continue }
            // (the die first: it is cheap, and says no to most)
            let seeds = [-1.0, 1.0].map(|side| ((k * 12.9898 + side * 4.1 + long * 0.731 + r.id.len() as f64 * 3.3).sin() * 43758.5453).rem_euclid(1.0));
            if seeds.iter().all(|s| *s > 0.66 * if r.half < 5.0 { 2.0 } else { 1.0 }) { continue }
            let e = (s / EACH).floor() as i64;
            let town = [e, e + 1].iter().all(|e| *towns.entry(*e).or_insert_with(|| { let q = on((*e as f64 * EACH).clamp(from, at)); city(plan, q, d, r.half) }));
            if !town && (class == 4.0 || through) || town && r.half < 5.0 { continue }
            let full = if town { 0.66 } else { 0.07 } * if r.half < 5.0 { 2.0 } else { 1.0 };
            if plan.roads.edge_in(p[0], p[1], 11.0, |w| w != who).is_some_and(|h| h.d < 11.0) { continue }
            for (side, seed) in [-1.0, 1.0].into_iter().zip(seeds) {
                if seed > full || r.half < 5.0 && side != sole { continue }
                let u = (seed * 91.7).fract();
                let o = r.off + side * (r.half - 1.22 - 0.12 * u);
                let by = (u - 0.5) * 0.7;
                let q = [0, 1].map(|i| p[i] + right[i] * o + d[i] * by);
                if t.ground(q[0], q[1]).is_none() { continue }
                // a drive or a side street crosses the walk here: it would be blocked
                let b = [0, 1].map(|i| p[i] + right[i] * (r.off + side * (r.half + 1.6)));
                if [-3.6, -1.8, 0.0, 1.8, 3.6].iter().any(|k| { let c = [b[0] + d[0] * k, b[1] + d[1] * k]; plan.edge_in(c[0], c[1], 0.4).is_some_and(|e| e < 0.4) || made.edge_in(c[0], c[1], 0.4, |_| true).is_some_and(|h| h.d < 0.4) }) { continue }
                if clear.iter().any(|(c, m)| (c[0] - b[0]).long(c[1] - b[1]) < *m) { continue }
                // keep right: the nose points the way that side drives
                let n = d.map(|v| v * side);
                let y = |k: f64| t.beside(q[0] + n[0] * k, q[1] + n[1] * k);
                let (Some(yn), Some(yt), Some(mid)) = (y(1.4), y(-1.4), t.beside(p[0], p[1])) else { continue };
                if ((yn + yt) / 2.0 - mid).abs() > 1.5 { continue }
                out.push(Parked::new([q[0], (yn + yt) / 2.0 + PAVING, q[1]], n[1].atan2(n[0]) - (u - 0.5) * 0.03, (yn - yt).atan2(2.8), 0.0, (seed * 577.3).fract(), Some((r.id.clone(), s + by, o))));
            }
            if k as i64 % 4 == 3 { breath().await }
        }
    }
    out
}

/// One that was moved: where it stood, and where it is now.
pub struct Loose { pub car: Parked, pub at: V, pub turn: Quat, body: Option<RigidBodyHandle>, /** where it has been, more or less, for so many steps */ rest: (V, u32), /** while it has no body: how it is dented */ pub(crate) dents: Option<[f32; 16]> }
impl Loose { pub fn body(&self) -> Option<RigidBodyHandle> { self.body } }
/// Which of them are more than a picture.
pub struct Standing { /** m from the player: from there a place is filled again */ pub back: f64, armed: BTreeMap<Key, (Parked, RigidBodyHandle)>, pub loose: BTreeMap<Key, Loose>, /** driven off by somebody: nobody else parks there */ taken: BTreeSet<Key>, looked: Option<([f64; 2], u64, usize)>, told: Option<(u64, usize, u32, u64)>, changes: u64, /** where nobody parks, and who would */ kept: Vec<Kept>, /** the stunts these were worked out from, and what came of them */ ways: (Vec<Fixture>, Vec<Kept>), barred: HashSet<Key>, of: Option<(u64, usize)>, turn: u32 }
impl Default for Standing { fn default() -> Self { Standing { back: 305.0, armed: BTreeMap::new(), loose: BTreeMap::new(), taken: BTreeSet::new(), looked: None, told: None, changes: 0, kept: vec![], ways: (vec![], vec![]), barred: HashSet::new(), of: None, turn: 0 } } }
/// does one of these have this place, or one so near that it is the same?
fn has<T>(all: &BTreeMap<Key, T>, k: &Key) -> bool { !all.is_empty() && all.range([k[0] - NEXT, i32::MIN]..=[k[0] + NEXT, i32::MAX]).any(|o| same(o.0, k)) }
/// `SAME` as keys count
const NEXT: i32 = (SAME * 50.0) as i32;
fn same(a: &Key, b: &Key) -> bool { let d = [0, 1].map(|i| (i64::from(a[i]) - i64::from(b[i])).pow(2)); d[0] + d[1] <= i64::from(NEXT).pow(2) }
/// A place that is kept free, metres east and north: all within `by` of these four corners and what is between them.
#[derive(Clone, Debug, PartialEq)]
struct Kept { at: [P; 4], by: f64, mid: P, r: f64 }
impl Kept {
    fn new(at: [P; 4], by: f64) -> Kept { let mid = [0, 1].map(|i| at.iter().map(|p| p[i]).sum::<f64>() / 4.0); Kept { at, by, mid, r: at.iter().map(|p| (p[0] - mid[0]).long(p[1] - mid[1])).fold(0.0, f64::max) + by } }
    /// so far on from a place, or back, and so far to both sides
    fn along(p: P, way: P, [back, on]: [f64; 2], wide: f64) -> Kept { let q = |a: f64, r: f64| [p[0] + way[0] * a - way[1] * r, p[1] + way[1] * a + way[0] * r]; Kept::new([q(-back, -wide), q(on, -wide), q(on, wide), q(-back, wide)], ASIDE) }
    fn has(&self, x: f64, z: f64) -> bool {
        let y = -z;
        if (x - self.mid[0]).long(y - self.mid[1]) > self.r { return false }
        let mut turned = self.at; turned.reverse();
        stunts::inside(&self.at, x, y) || stunts::inside(&turned, x, y) || (0..4).any(|i| {
            let (a, b) = (self.at[i], self.at[(i + 1) % 4]);
            let v = [b[0] - a[0], b[1] - a[1]];
            let t = (((x - a[0]) * v[0] + (y - a[1]) * v[1]) / (v[0] * v[0] + v[1] * v[1]).max(1e-9)).clamp(0.0, 1.0);
            (x - a[0] - v[0] * t).long(y - a[1] - v[1] * t) < self.by
        })
    }
}
impl Standing {
    /// is its place empty?
    pub fn left(&self, k: &Key) -> bool { has(&self.loose, k) || self.gone(k) }
    /// was it driven off, or does nobody park there?
    fn gone(&self, k: &Key) -> bool { self.barred.contains(k) || !self.taken.is_empty() && self.taken.range([k[0] - NEXT, i32::MIN]..=[k[0] + NEXT, i32::MAX]).any(|o| same(o, k)) }
    pub(crate) fn body(&self, k: Key) -> Option<RigidBodyHandle> { self.loose.get(&k).and_then(|l| l.body) }
    pub fn solid(&self) -> usize { self.armed.len() + self.loose.values().filter(|l| l.body.is_some()).count() }
}
fn body(p: &mut Physics, at: V, q: Quat, half: V) -> RigidBodyHandle {
    let up = turn(q, [0.0, half[1], 0.0]);
    let pose = Pose::from_parts(Vector::new((at[0] + up[0]) as f32, (at[1] + up[1]) as f32, (at[2] + up[2]) as f32), Rotation::from_xyzw(q[0] as f32, q[1] as f32, q[2] as f32, q[3] as f32));
    let b = p.bodies.insert(RigidBodyBuilder::dynamic().pose(pose).angular_damping(0.6).linear_damping(0.1).sleeping(true));
    // (it stands with its brakes on, and slides)
    let c = p.colliders.insert_with_parent(Physics::describe(ColliderBuilder::cuboid(half[0] as f32, half[1] as f32, half[2] as f32).mass(WEIGHT).friction(0.7).restitution(0.15), Layer::Vehicle, true), b, &mut p.bodies);
    p.show(c);
    b
}
/// where the ground under a body is that was made by `body`
fn pose(p: &Physics, b: RigidBodyHandle, half: V) -> (V, Quat) {
    let o = &p.bodies[b];
    let (t, r) = (o.translation(), o.rotation());
    let q = [r.x, r.y, r.z, r.w].map(f64::from);
    let up = turn(q, [0.0, half[1], 0.0]);
    ([f64::from(t.x) - up[0], f64::from(t.y) - up[1], f64::from(t.z) - up[2]], q)
}
fn boxed(at: V, q: Quat, half: V) -> Stood { Stood { at, yaw: yaw_of(q) + std::f64::consts::FRAC_PI_2, half: [half[0], half[2]], height: half[1] * 2.0 } }

impl World {
    /// every parked car whose place is within `r` of here and that is still in it
    pub fn parked(&self, x: f64, z: f64, r: f64) -> impl Iterator<Item = &Parked> {
        self.site.iter().flat_map(move |s| s.within_reach(x, z, r)).filter_map(|t| t.cars.get()).flatten().filter(move |g| (g.mid[0] - x).long(g.mid[1] - z) < g.r + r).flat_map(|g| &g.cars).filter(move |c| (c.at[0] - x).long(c.at[2] - z) < r && !self.standing.left(&c.key()))
    }
    /// Those within `r` of a place are more than a picture from now on: something goes off there.
    pub(crate) fn rouse_cars(&mut self, at: P, r: f64) {
        let r = r + 3.0;
        let next: Vec<Parked> = self.parked(at[0], at[1], r).filter(|c| !has(&self.standing.armed, &c.key())).cloned().collect();
        for c in next { let b = body(&mut self.physics, c.at, c.turn, c.half()); self.standing.armed.insert(c.key(), (c, b)); }
        let World { physics, standing: s, arms, .. } = self;
        for l in s.loose.values_mut().filter(|l| l.body.is_none() && (l.at[0] - at[0]).long(l.at[2] - at[1]) < r) { let b = body(physics, l.at, l.turn, l.car.half()); arms.dents.give(b, l.dents.take()); l.body = Some(b) }
    }
    /// A blast at `at` reached so far: whoever stood there was struck, also one that comes down again just where it stood.
    pub(crate) fn unpark(&mut self, at: V, r: f64) {
        let World { physics, standing: s, .. } = self;
        let all: Vec<Key> = s.armed.iter().filter(|(_, (_, b))| { let p = physics.bodies[*b].translation(); (0..3).map(|i| (f64::from(p[i]) - at[i]).powi(2)).sum::<f64>().sqrt() < r }).map(|a| *a.0).collect();
        for k in all { let Some((car, b)) = s.armed.remove(&k) else { continue }; let (at, turn) = pose(physics, b, car.half()); s.loose.insert(k, Loose { car, at, turn, body: Some(b), dents: None, rest: Default::default() }); s.changes += 1 }
    }
    /// Could the player see a car there? What stands in between is not asked, and the picture is taken for as wide as any is.
    pub(crate) fn sees(&self) -> impl Fn(V) -> bool + use<> {
        const WIDE: f64 = 2.4;
        let (eye, c) = (self.camera.eye, &self.camera);
        let ahead = [0, 1, 2].map(|i| c.at[i] - c.eye[i]);
        let l = ahead.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9);
        let least = ((c.fov.to_radians() / 2.0).tan() * WIDE).atan().cos();
        move |p| { let d = [0, 1, 2].map(|i| p[i] - eye[i]); let far = d.iter().map(|v| v * v).sum::<f64>().sqrt(); far < SEEN && (0..3).map(|i| d[i] * ahead[i]).sum::<f64>() > least * l * far }
    }
    /// Where stunts are, the ways to them and from them, and where races start: whoever comes later, nobody is parked there.
    fn keep_free(&mut self) {
        self.standing.turn = self.standing.turn.wrapping_add(1);
        let mut new = None;
        if self.standing.turn % LOOKS == 1 {
            // (a map may have a thousand, and they stay where they are)
            let list = self.get::<Stunts>().map_or(&[][..], |s| &s.list);
            let ways = (list != self.standing.ways.0).then(|| {
                let mut all = vec![];
                for f in list {
                    all.push(Kept::new(f.under(), ASIDE));
                    // (one may be driven either way)
                    for (entry, back) in [(true, RUN), (false, [RUN[1], RUN[0]])] { let p = f.port(entry, 0.0); let l = p.way[0].long(p.way[1]); if l > 1e-6 { all.push(Kept::along([p.at[0], p.at[1]], [p.way[0] / l, p.way[1] / l], if entry { [back[0], 0.0] } else { [0.0, back[1]] }, stunts::HALF)) } }
                }
                (list.to_vec(), all)
            });
            if let Some(w) = ways { self.standing.ways = w }
            let mut all = self.standing.ways.1.clone();
            if self.get::<Stunts>().is_some() {
                if let Some(site) = &self.site { all.extend(site.bare.iter().map(|b| Kept::new(b.at, ASIDE))) }
            }
            for c in self.get::<Session>().iter().flat_map(|s| &s.courses) {
                if let Some(e) = &c.entry { all.push(Kept::new([e.at; 4], e.r + ASIDE)) }
                if let Some(g) = c.start() { all.push(Kept::along(g.mid(), g.way(), LINE, g.wide() / 2.0)) }
            }
            if all != self.standing.kept { new = Some(all) }
        }
        let Some(site) = &self.site else { return };
        let of = (site.changes, site.tiles.values().filter(|t| t.cars.get().is_some()).count());
        if new.is_none() && self.standing.of == Some(of) { return }
        let sees = self.sees();
        let at = self.here();
        let World { site: Some(site), physics, standing: s, .. } = self else { return };
        let other = new.is_some();
        if let Some(n) = new { s.kept = n }
        s.of = Some(of);
        let kept = |x: f64, z: f64| s.kept.iter().any(|k| k.has(x, z));
        let barred: HashSet<Key> = if s.kept.is_empty() { HashSet::new() } else { site.tiles.values().filter_map(|t| t.cars.get()).flatten().flat_map(|g| &g.cars).filter(|c| kept(c.at[0], c.at[2])).map(Parked::key).collect() };
        // (what somebody threw there lies there, unless the stunt came after it and nobody sees it go)
        let lying: Vec<Key> = if other { s.loose.iter().filter(|(_, l)| kept(l.at[0], l.at[2]) && (l.at[0] - at[0]).long(l.at[2] - at[2]) > 100.0 && !sees(l.at)).map(|l| *l.0).collect() } else { vec![] };
        for k in lying { if let Some(b) = s.loose.remove(&k).and_then(|l| l.body) { physics.remove(b) } s.taken.insert(k); s.changes += 1 }
        if barred == s.barred { return }
        s.barred = barred;
        s.changes += 1;
        let Standing { armed, barred, .. } = s;
        armed.retain(|k, (_, b)| { let keep = !barred.contains(k); if !keep { physics.remove(*b) } keep });
        s.looked = None;
    }
    /// what of them is solid, once a step
    pub(crate) fn standing(&mut self) {
        self.keep_free();
        let (at, sees) = (self.here(), self.sees());
        let mark = self.site.as_ref().map(|s| (s.changes, s.tiles.values().filter(|t| t.cars.get().is_some()).count()));
        let Some((changes, n)) = mark else { return };
        let away = |p: V| (p[0] - at[0]).long(p[2] - at[2]);
        let World { physics, standing: s, arms, .. } = self;
        // who was run into
        let moved: Vec<Key> = s.armed.iter().filter(|(_, (c, b))| !physics.bodies[*b].is_sleeping() && { let p = pose(physics, *b, c.half()).0; (p[0] - c.at[0]).long(p[2] - c.at[2]) > MOVED }).map(|a| *a.0).collect();
        for k in moved { if let Some((car, b)) = s.armed.remove(&k) { let (at, turn) = pose(physics, b, car.half()); s.loose.insert(k, Loose { car, at, turn, body: Some(b), dents: None, rest: Default::default() }); s.changes += 1 } }
        for l in s.loose.values_mut() {
            let far = away(l.at);
            if let Some(b) = l.body {
                let was = (l.at[0] - l.car.at[0]).long(l.at[2] - l.car.at[2]) < BESIDE;
                (l.at, l.turn) = pose(physics, b, l.car.half());
                if was != ((l.at[0] - l.car.at[0]).long(l.at[2] - l.car.at[2]) < BESIDE) { s.changes += 1 }
                // (Who is under the ground fell through it where it was let go of, and would fall for ever: it lies where that was.)
                if let Some(g) = self.site.as_ref().filter(|_| physics.bodies[b].linvel().y < -5.0).and_then(|s| s.level(l.at[0], l.at[2], l.at[1])).filter(|g| l.at[1] < g - 1.0) {
                    (l.at[1], l.turn, l.dents, l.body) = (g, l.car.turn, arms.dents.take(b), None);
                    physics.remove(b);
                    continue
                }
                // (On uneven ground a box trembles for ever, a few cm/s, and the physics never says that it lies still: for one that has
                // gone nowhere for a second it asks less. It must not be put to sleep from here: all that touch each other sleep together
                // or not at all, and one that sleeps among those awake falls, for its weight still counts and what it lies on does not.)
                let o = &mut physics.bodies[b];
                let gone = (0..3).map(|i| (l.at[i] - l.rest.0[i]).powi(2)).sum::<f64>();
                if gone > REST * REST || o.angvel().length() > 0.3 { l.rest = (l.at, 0) } else { l.rest.1 += 1 }
                let calm = if l.rest.1 >= 60 { CALM } else { RigidBodyActivation::default_normalized_linear_threshold() };
                if !o.is_sleeping() && o.activation().normalized_linear_threshold != calm { o.activation_mut().normalized_linear_threshold = calm }
                // (one that was thrown there comes to rest first)
                if far > STILL && physics.bodies[b].is_sleeping() { l.dents = arms.dents.take(b); physics.remove(b); l.body = None }
            } else if far < STILL - 20.0 && self.terrain.has(l.at[0], l.at[2]) { let b = body(physics, l.at, l.turn, l.car.half()); arms.dents.give(b, l.dents.take()); l.body = Some(b) }
        }
        let back = s.back;
        if s.loose.len() > MOST { if let Some(k) = s.loose.iter().filter(|l| [l.1.at, l.1.car.at].iter().all(|p| away(*p) > back && !sees(*p))).max_by(|a, b| away(a.1.at).total_cmp(&away(b.1.at))).map(|l| *l.0) { if let Some(b) = s.loose.remove(&k).and_then(|l| l.body) { arms.dents.take(b); physics.remove(b) } s.changes += 1 } }
        // nobody sees a place filled again, nor who stood there go
        let filled: Vec<Key> = s.loose.iter().filter(|(_, l)| l.body.is_none_or(|b| physics.bodies[b].is_sleeping()) && [l.car.at, l.at].iter().all(|p| away(*p) > back && !sees(*p))).map(|l| *l.0).collect();
        for k in filled { if let Some(b) = s.loose.remove(&k).and_then(|l| l.body) { arms.dents.take(b); physics.remove(b) } s.changes += 1 }

        if s.looked.is_some_and(|(p, c, t)| (c, t) == (changes, n) && (p[0] - at[0]).long(p[1] - at[2]) < 3.0) { return }
        // (one that was only shot at stands where it stood, and has holes)
        let mut holed = vec![];
        s.armed.retain(|k, (c, b)| { let keep = away(c.at) < GONE || !physics.bodies[*b].is_sleeping(); if !keep { if let Some(d) = arms.dents.take(*b) { holed.push((*k, Loose { car: c.clone(), at: c.at, turn: c.turn, body: None, dents: Some(d), rest: Default::default() })) } physics.remove(*b) } keep });
        if !holed.is_empty() { s.changes += 1; s.loose.extend(holed) }
        let mut next: Vec<(f64, Parked)> = self.parked(at[0], at[2], NEAR).filter(|c| !has(&self.standing.armed, &c.key())).map(|c| (away(c.at), c.clone())).collect();
        next.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut whole = next.len() <= STEP;
        for (_, c) in next.into_iter().take(STEP) {
            if !self.terrain.has(c.at[0], c.at[2]) { whole = false; continue }
            // (whoever begins here, or came out of the air, is not put into a car)
            let stood = boxed(c.at, c.turn, c.half());
            let k = c.key();
            if self.car.is_some() && apart(at, &stood) < 0.95 { self.standing.taken.insert(k); self.standing.changes += 1; continue }
            let b = body(&mut self.physics, c.at, c.turn, c.half());
            self.standing.armed.insert(k, (c, b));
        }
        self.standing.looked = whole.then_some(([at[0], at[2]], changes, n));
    }
    /// The drivers know who stands along their roads.
    pub(crate) fn tell_drivers(&mut self) {
        let World { site: Some(site), traffic: Some(t), standing: s, .. } = self else { return };
        let mark = (site.changes, site.tiles.values().filter(|t| t.cars.get().is_some()).count(), t.streets, s.changes);
        if s.told == Some(mark) { return }
        s.told = Some(mark);
        let ids: HashMap<&str, usize> = t.t.d.net.roads.iter().enumerate().map(|(i, r)| (r.id.as_str(), i)).collect();
        let mut all = vec![vec![]; t.t.d.net.roads.len()];
        for c in site.tiles.values().filter_map(|t| t.cars.get()).flatten().flat_map(|g| &g.cars) {
            let Some((road, along, o)) = &c.kerb else { continue };
            let k = c.key();
            if s.gone(&k) || has(&s.loose, &k) && !s.loose.iter().any(|(o, l)| same(o, &k) && (l.at[0] - c.at[0]).long(l.at[2] - c.at[2]) < BESIDE) { continue }
            if let Some(i) = ids.get(road.as_str()) { all[*i].push((*along, *o)) }
        }
        t.t.d.parked = all;
    }
    /// the nearest of them that somebody at a place can reach
    pub(crate) fn car_at(&self, at: V, reach: f64) -> Option<(f64, Key)> {
        let s = &self.standing;
        s.armed.iter().map(|(k, (c, _))| (k, boxed(c.at, c.turn, c.half()))).chain(s.loose.iter().filter(|l| turn(l.1.turn, [0.0, 1.0, 0.0])[1] > 0.7).map(|(k, l)| (k, boxed(l.at, l.turn, l.car.half())))).map(|(k, b)| (apart(at, &b), *k)).filter(|n| n.0 <= reach).min_by(|a, b| a.0.total_cmp(&b.0))
    }
    pub(crate) fn standing_half(&self, k: Key) -> Option<V> { let s = &self.standing; s.armed.get(&k).map(|a| &a.0).or_else(|| s.loose.get(&k).map(|l| &l.car)).map(Parked::half) }
    /// Who was struck or pushed there, or lies there, is whole and in its bay again.
    pub(crate) fn mend_cars(&mut self, near: impl Fn(P) -> bool) {
        let World { physics, standing: s, arms, .. } = self;
        let had = s.loose.len();
        s.loose.retain(|_, l| { let keep = !near([l.car.at[0], l.car.at[2]]) && !near([l.at[0], l.at[2]]); if !keep { if let Some(b) = l.body { arms.dents.take(b); physics.remove(b) } } keep });
        for (c, b) in s.armed.values() { if near([c.at[0], c.at[2]]) { arms.dents.mend(*b) } }
        if s.loose.len() != had { s.changes += 1; s.looked = None }
    }
    /// Somebody has it from now on: where it is, its half sizes, and its paint.
    pub(crate) fn take_car(&mut self, k: Key) -> Option<(V, f64, V, u32)> {
        let s = &mut self.standing;
        let (car, b, at, q) = if let Some((c, b)) = s.armed.remove(&k) { let (a, q) = (c.at, c.turn); (c, Some(b), a, q) } else { let l = s.loose.remove(&k)?; (l.car, l.body, l.at, l.turn) };
        if let Some(b) = b { self.physics.remove(b) }
        self.standing.taken.insert(k);
        self.standing.changes += 1;
        Some((at, yaw_of(q), car.half(), car.paint))
    }
    /// how much room there is to the right of a road's line for whoever comes along `d` at `p`, m: up to the cars that are parked there
    pub(crate) fn room_beside(&self, p: P, d: P, most: f64) -> f64 {
        self.parked(p[0], p[1], 14.0).filter_map(|c| { let v = [c.at[0] - p[0], c.at[2] - p[1]]; let (a, o) = (v[0] * d[0] + v[1] * d[1], v[1] * d[0] - v[0] * d[1]); (a.abs() < 12.0 && o > 0.0 && o < most + 2.5).then_some(o - c.half()[2] - 1.35) }).fold(most, f64::min)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_car_leans_as_its_ground_does() {
        for (yaw, pitch, roll) in [(0.4, 0.1, 0.0), (-2.0, 0.0, 0.2), (3.0, -0.15, -0.1)] {
            let q = turned(yaw, pitch, roll);
            let (f, r) = (turn(q, [1.0, 0.0, 0.0]), turn(q, [0.0, 0.0, 1.0]));
            assert!((yaw_of(q) - yaw).abs() < 1e-9 && (f[1] - pitch.sin()).abs() < 1e-9, "{f:?}");
            assert!((r[1] + roll.sin() * pitch.cos()).abs() < 1e-9, "{r:?}");
        }
    }
    /// a body that is made for a car stands where the car does, asleep, and gives the same place back
    #[test]
    fn it_stays_where_it_is_put() {
        let mut p = Physics::default();
        let (at, q) = ([3.0, 1.0, -4.0], turned(0.7, 0.05, 0.02));
        let b = body(&mut p, at, q, SIZES[1]);
        for _ in 0..60 { p.step() }
        let (a, _) = pose(&p, b, SIZES[1]);
        assert!(p.bodies[b].is_sleeping() && (0..3).all(|i| (a[i] - at[i]).abs() < 1e-4), "{a:?}");
    }
}
