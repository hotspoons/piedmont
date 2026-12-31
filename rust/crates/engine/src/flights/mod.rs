//! The air traffic over a place: none, or made up from the real airports round it (`flights/system.ts` of the web game).
//! What there is follows from place and moment; what is kept here is only how each lies in the air, which is eased, and
//! what somebody did to it. `view/src/aircraft.rs` draws `shown`, and the ears hear it.
pub mod airports;
pub mod kinds;
pub mod simulated;
pub mod track;

use crate::{arms::Blast, physics::{Layer, Physics}, weather::wind_at, World};
use airports::Airports;
use kinds::{Kind, Kinds, Sort};
use rapier3d::prelude::*;
use simulated::Simulated;
use std::{collections::BTreeMap, sync::Arc};
use track::{Pose as Flown, Track, LAT_M};

type V = [f64; 3];
/// one flight: there from a moment to another, ms since 1970
#[derive(Clone, Debug)]
pub struct Craft { pub kind: Arc<Kind>, pub track: Track, pub from: f64, pub until: f64 }

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Choice { #[default] Off, Simulated }
impl Choice {
    pub const ALL: [(&'static str, Choice); 2] = [("off", Choice::Off), ("simulated", Choice::Simulated)];
    pub fn named(s: &str) -> Option<Choice> { Self::ALL.iter().find(|c| c.0 == s).map(|c| c.1) }
}

/// One as it is to be drawn: the ground between its main wheels, how fast, its nose and what is up for it. `above`: over the nearest field;
/// `gear` and `flaps`: 0 in to 1 out; `show`: it comes and goes softly; `ailerons`: radians the right one is down and the left one up, `elevator`: down; `harm`: 0, or how badly it was hit, to 1; `age`: s since it was worked out, below zero never
#[derive(Clone, Debug)]
pub struct Shown { pub id: String, pub kind: Arc<Kind>, pub at: V, pub vel: V, pub nose: V, pub back: V, pub speed: f64, pub climb: f64, pub above: f64, pub ground: bool, pub bank: f64, pub pitch: f64, pub gear: f64, pub flaps: f64, pub show: f64, pub ailerons: f64, pub elevator: f64, pub harm: f64, pub age: f64 }
/// one that was shot down: it follows no track any more
#[derive(Clone, Debug)]
pub struct Falls { pub craft: Shown, pub spin: f64, pub age: f64 }
struct Body { id: String, body: RigidBodyHandle, parts: Vec<ColliderHandle> }

/// m from the eye within which one is worked out every picture; the others take turns
const NEAR: f64 = 25_000.0;
const TURNS: usize = 10;
/// m from the player within which the nearest few are solid
const SOLID: f64 = 700.0;
const BODIES: usize = 4;
/// s that what falls may take to come down
const FALLS: f64 = 90.0;

piedmont_tune::knobs! {
    /// how much of it there is, and what it leaves behind
    #[doc(hidden)]
    pub struct Numbers "flights", "Air traffic" in "flights" {
        amount: "Aircraft", "x", [0.0, 3.0, 0.1], 1.0, "How many simulated aircraft there are, relative to normal.";
        contrails: "Contrails", "x", [0.0, 2.0, 0.1], 1.0, "How dense the trails behind high jets are. They only form in cold air.";
        lights: "Aircraft lights", "x", [0.0, 3.0, 0.1], 1.0, "How bright navigation, strobe and landing lights are.";
    }
}

pub struct Flights { pub choice: Choice, pub numbers: Numbers, pub kinds: Kinds, pub fields: Airports, pub shown: BTreeMap<String, Shown>, pub falls: Vec<Falls>, sim: Simulated, /** those that are gone for good, until their time is over */ down: BTreeMap<String, f64>, last: Option<f64>, frame: usize, bodies: Vec<Body> }
impl Default for Flights { fn default() -> Self { Flights { choice: Choice::Off, numbers: Numbers::default(), kinds: Kinds::default(), fields: Airports::default(), shown: BTreeMap::new(), falls: vec![], sim: Simulated::default(), down: BTreeMap::new(), last: None, frame: 0, bodies: vec![] } } }

fn add(a: V, b: V, k: f64) -> V { [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k] }
fn unit(a: V) -> V { let l = a.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9); a.map(|v| v / l) }
pub fn cross(a: V, b: V) -> V { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
fn far(a: V, b: V) -> f64 { (0..3).map(|i| (a[i] - b[i]).powi(2)).sum::<f64>().sqrt() }
fn ease(a: f64, b: f64, dt: f64, s: f64) -> f64 { a + (b - a) * (1.0 - (-dt / s).exp()) }
fn vec(v: V) -> Vector { Vector::new(v[0] as f32, v[1] as f32, v[2] as f32) }

/// degrees east and north of a place of the scene, near enough to look for airports by
fn degrees(place: [f64; 2], at: V) -> [f64; 2] { [place[0] + at[0] / (LAT_M * place[1].to_radians().cos()), place[1] - at[2] / LAT_M] }

/// Once a picture; `dt`: real seconds, 0 for a picture on its own, for which everything is worked out.
pub fn tick(w: &mut World, dt: f64) {
    let mut f = std::mem::take(&mut w.flights);
    f.tick(w, dt);
    f.solid(w);
    f.drop_on(w, dt);
    w.flights = f;
}

impl Flights {
    /// what there is to be: as the player wants it, or else as whoever runs the world has it
    pub fn now(&self, w: &World) -> Choice { w.wishes.flights.unwrap_or(self.choice) }
    fn tick(&mut self, w: &World, dt: f64) {
        let Some(site) = w.site.as_ref().filter(|_| self.now(w) != Choice::Off) else { self.shown.clear(); self.sim = Simulated::default(); self.last = None; return };
        self.frame += 1;
        let (ms, eye) = (w.date, w.camera.eye);
        let wind = wind_at(&w.weather.air, 10.0);
        // (in a calm they use the runways as most winds want them)
        let from = if wind[0].hypot(wind[1]) < 0.3 { 270f64.to_radians() } else { (-wind[0]).atan2(wind[1]) };
        self.sim.tick(ms, degrees(site.place, eye), &self.fields, &self.kinds, from, self.numbers.amount);
        // they go by the world's clock, which can stand still, run or jump
        let gone = self.last.map_or(0.0, |l| (ms - l) / 1000.0);
        let step = if (0.0..60.0).contains(&gone) { gone } else { 0.0 };
        self.last = Some(ms);
        self.down.retain(|_, until| ms <= *until);
        let (mut turn, all) = (0, dt <= 0.0 || step != gone);
        for (id, c) in &self.sim.crafts {
            if ms < c.from || self.down.contains_key(id) { continue }
            let s = self.shown.entry(id.clone()).or_insert_with(|| Shown { id: id.clone(), kind: c.kind.clone(), at: [0.0; 3], vel: [0.0; 3], nose: [1.0, 0.0, 0.0], back: [0.0, 1.0, 0.0], speed: 0.0, climb: 0.0, above: 0.0, ground: false, bank: 0.0, pitch: 0.0, gear: 0.0, flaps: 0.0, show: if all { 1.0 } else { 0.0 }, ailerons: 0.0, elevator: 0.0, harm: 0.0, age: -1.0 });
            s.show = (s.show + dt / 3.0).min(1.0);
            if s.age >= 0.0 { s.age += step }
            let near = (s.at[0] - eye[0]).abs() < NEAR && (s.at[2] - eye[2]).abs() < NEAR;
            turn += 1;
            if near || all || s.age < 0.0 || (turn + self.frame) % TURNS == 0 { if let Some(p) = c.track.at(ms) { let age = s.age; work(s, &p, w, &self.fields, age); s.age = 0.0 } } else { s.at = add(s.at, s.vel, step) }
        }
        // what is no longer there goes on as it went, and fades
        let crafts = &self.sim.crafts;
        let down = &self.down;
        self.shown.retain(|id, s| {
            if down.contains_key(id) { return false }
            if crafts.contains_key(id) { return true }
            s.show -= dt / 3.0;
            s.at = add(s.at, s.vel, step);
            s.show > 0.0 && !all
        });
    }
    /// The nearest few are solid where the player is: a hull, wings and a fin that push what is in their way.
    fn solid(&mut self, w: &mut World) {
        let me = w.here();
        let mut near: Vec<(f64, &Shown)> = self.shown.values().map(|s| (far(s.at, me), s)).filter(|n| n.0 < SOLID).collect();
        near.sort_by(|a, b| a.0.total_cmp(&b.0));
        near.truncate(BODIES);
        self.bodies.retain(|b| { let keep = near.iter().any(|n| n.1.id == b.id); if !keep { w.physics.remove(b.body) } keep });
        for (_, s) in near {
            let (at, turn) = (vec(s.at), rotation(s));
            if let Some(b) = self.bodies.iter().find(|b| b.id == s.id) { if let Some(b) = w.physics.bodies.get_mut(b.body) { b.set_next_kinematic_position(Pose::from_parts(at, turn)) } continue }
            let (body, parts) = made(&mut w.physics, &s.kind, at, turn);
            self.bodies.push(Body { id: s.id.clone(), body, parts });
        }
    }
    /// whose collider this is
    pub fn owner(&self, c: ColliderHandle) -> Option<&str> { self.bodies.iter().find(|b| b.parts.contains(&c)).map(|b| b.id.as_str()) }
    /// Somebody hit it: past a limit it leaves its way and falls.
    pub fn hit(&mut self, id: &str, harm: f64) {
        let Some(s) = self.shown.get_mut(id) else { return };
        s.harm = (s.harm + harm / (s.kind.length / 20.0).clamp(0.5, 3.0)).min(1.0);
        if s.harm < 0.5 { return }
        let Some(craft) = self.shown.remove(id) else { return };
        self.down.insert(id.into(), self.sim.crafts.get(id).map_or(0.0, |c| c.until));
        let spin = if id.bytes().fold(0u8, |a, b| a ^ b) & 1 == 1 { 1.0 } else { -1.0 };
        self.falls.push(Falls { craft, spin, age: 0.0 });
    }
    /// what somebody shot at since the last picture, and what falls from it
    fn drop_on(&mut self, w: &mut World, dt: f64) {
        if self.shown.is_empty() && self.falls.is_empty() { return }
        // (a blast is new in the picture it is first seen in)
        let new: Vec<(V, f64)> = w.arms.fires.iter().filter(|f| f.2 <= dt.max(1e-9)).map(|f| (f.0, f.1)).collect();
        let mut struck: Vec<(String, f64)> = vec![];
        for (at, reach) in new { for s in self.shown.values() { let d = beside(s, at); if d < reach { struck.push((s.id.clone(), 1.6 * (1.0 - d / reach))) } } }
        for i in &w.physics.impacts { for c in [i.a, i.b] { if let Some(id) = self.owner(c) { struck.push((id.into(), i.impulse / 60_000.0)) } } }
        for (id, harm) in struck { self.hit(&id, harm) }
        if dt <= 0.0 { return }
        let mut down = vec![];
        self.falls.retain_mut(|f| {
            let s = &mut f.craft;
            f.age += dt;
            // it loses its lift little by little, rolls over, and its nose follows the way it goes
            let lift = (1.0 - f.age / 2.5).max(0.0);
            s.vel[1] -= 9.81 * (1.0 - lift) * dt;
            let drag = 1.0 - (0.02 * dt).min(0.5);
            s.vel = s.vel.map(|v| v * drag);
            if s.ground { s.vel[1] = 0.0; s.vel = s.vel.map(|v| v * (1.0 - (0.5 * dt).min(1.0))) } else {
                let along = unit(s.vel);
                s.nose = unit(add(s.nose, along, dt * 0.8));
                let right = cross(s.nose, s.back);
                s.back = unit(add(s.back, right, f.spin * 0.5 * dt * (1.0 - lift)));
                s.back = unit(add(s.back, s.nose, -(0..3).map(|i| s.back[i] * s.nose[i]).sum::<f64>()));
            }
            s.at = add(s.at, s.vel, dt);
            let floor = w.level(s.at[0], s.at[2], s.at[1] + 5.0).unwrap_or(-50.0);
            if s.at[1] <= floor || s.ground { down.push(([s.at[0], floor.max(s.at[1]), s.at[2]], s.kind.length)); return false }
            f.age < FALLS
        });
        for (at, long) in down { w.blast(at, Blast { reach: (long * 0.45).clamp(7.0, 26.0), push: 24.0, ..Blast::default() }); }
    }
}

/// m from a place to its hull or its wings, as two lines
fn beside(s: &Shown, p: V) -> f64 {
    let (k, right) = (&s.kind, cross(s.nose, s.back));
    let mid = add(s.at, s.back, k.axis);
    let q = add(p, mid, -1.0);
    let on = |a: V| (0..3).map(|i| q[i] * a[i]).sum::<f64>();
    let (x, y, z) = (on(s.nose), on(s.back), on(right));
    let hull = (x - x.clamp(k.length * (k.gear - 1.0), k.length * k.gear)).hypot(y.hypot(z)) - k.body / 2.0;
    let wing = x.hypot(y.hypot(z - z.clamp(-k.span / 2.0, k.span / 2.0))) - 1.0;
    hull.min(wing).max(0.0)
}
fn rotation(s: &Shown) -> Rotation {
    let q = crate::arms::basis(s.nose, s.back, cross(s.nose, s.back));
    Rotation::from_xyzw(q[0] as f32, q[1] as f32, q[2] as f32, q[3] as f32)
}
fn made(p: &mut Physics, k: &Kind, at: Vector, turn: Rotation) -> (RigidBodyHandle, Vec<ColliderHandle>) {
    let b = |half: V, mid: V| Physics::describe(ColliderBuilder::cuboid(half[0] as f32, half[1] as f32, half[2] as f32).translation(vec(mid)), Layer::Vehicle, true).active_collision_types(ActiveCollisionTypes::all());
    let mid = k.length * (k.gear - 0.5);
    let (body, hull) = p.carried(at, turn, b([k.length * 0.48, k.tall / 2.0, k.body / 2.0], [mid, k.axis, 0.0]));
    let mut parts = vec![hull];
    if k.rotor.is_none() {
        let chord = (k.wing.root + k.wing.tip) / 4.0;
        let x = k.length * (k.gear - k.wing.x) - chord - k.span / 4.0 * k.wing.sweep.to_radians().tan();
        parts.push(p.colliders.insert_with_parent(b([chord, 0.25, k.span / 2.0], [x, if k.wing.high { k.axis + k.tall * 0.4 } else { k.axis - k.tall * 0.25 }, 0.0]), body, &mut p.bodies));
        parts.push(p.colliders.insert_with_parent(b([k.length * 0.06, (k.height - k.axis) / 2.0, 0.2], [k.length * (k.gear - 0.92), (k.height + k.axis) / 2.0, 0.0]), body, &mut p.bodies));
    }
    (body, parts)
}

/// where it is, how it lies, and what hangs out of it
fn work(s: &mut Shown, p: &Flown, w: &World, fields: &Airports, dt: f64) {
    let Some(site) = &w.site else { return };
    let (k, first, a) = (s.kind.clone(), dt < 0.0, &site.anchor);
    let here = |h: f64| { let l = a.to_local(p.lon, p.lat, h); [l[0], l[2], -l[1]] };
    let base = site.ground(0.0, 0.0).unwrap_or(0.0);
    let field = fields.height([p.lon, p.lat], base);
    (s.ground, s.above, s.speed, s.climb) = (p.ground, p.alt - field, p.speed, p.climb);
    s.at = here(p.alt);
    // the ways up, north and east where it is: the earth is round, and two hundred miles off they lean
    let up = unit(add(here(p.alt + 1000.0), s.at, -1.0));
    let e = a.to_local(p.lon + 0.01, p.lat, p.alt);
    let north = unit(cross(up, unit(add([e[0], e[2], -e[1]], s.at, -1.0))));
    let east = cross(north, up);
    // On this map's own ground it stands on what is drawn, and comes down to that and not to the height a list gives its field.
    if s.above < 300.0 { if let Some(g) = w.ground(s.at[0], s.at[2]) {
        if p.ground { s.at[1] = g } else { s.at[1] = (s.at[1] + (g - here(field)[1]) * (1.0 - s.above.max(0.0) / 300.0)).max(g) }
    } }
    let (sn, cs) = p.track.sin_cos();
    let way = add(east.map(|v| v * sn), north, cs);
    s.vel = add(way.map(|v| v * p.speed), up, p.climb);
    // the lean a level turn needs, and the nose above the way it goes: more, the slower it flies
    let bank = if p.ground { 0.0 } else { (p.speed * p.turn / 9.81).atan().clamp(-0.56, 0.56) };
    let slow = ((k.vref * 1.7 - p.speed) / (k.vref * 0.7)).clamp(0.0, 1.0);
    let pitch = if p.ground { 0.0 } else if k.rotor.is_some() { -4f64.to_radians() * p.speed / k.cruise } else if p.speed > 5.0 { (p.climb.atan2(p.speed.max(20.0)) + (1.5 + 4.5 * slow).to_radians()).clamp(-0.12, 0.3) } else { 0.0 };
    let low = if p.climb < 1.0 { s.above < 620.0 } else { s.above < 70.0 };
    let gear = f64::from(u8::from(k.rotor.is_some() || k.fixed || p.ground || low && p.speed < k.vref * 1.9));
    let flaps = if k.rotor.is_some() || k.sort == Sort::Fighter { 0.0 } else if p.ground { if p.speed > 20.0 { 0.6 } else { 0.0 } } else if p.climb < 1.0 { if s.above < 900.0 && p.speed < k.vref * 1.9 { 1.0 } else if s.above < 1600.0 { 0.4 } else { 0.0 } } else if s.above < 500.0 { 0.35 } else { 0.0 };
    let to = |a: f64, b: f64, t: f64| if first { b } else { ease(a, b, dt, t) };
    let (bank0, pitch0) = (s.bank, s.pitch);
    (s.bank, s.pitch, s.gear, s.flaps) = (to(s.bank, bank, 1.4), to(s.pitch, pitch, 1.1), to(s.gear, gear, 2.5), to(s.flaps, flaps, 4.0));
    // what steers it moves as it begins to roll and to lift its nose, and holds the nose up while it is slow
    let rate = |a: f64, b: f64| if dt > 1e-6 { (b - a) / dt } else { 0.0 };
    let (roll, lift) = (rate(bank0, s.bank), rate(pitch0, s.pitch));
    (s.ailerons, s.elevator) = (to(s.ailerons, (-1.4 * roll).clamp(-0.35, 0.35), 0.25), to(s.elevator, (-2.5 * lift - if p.ground { 0.0 } else { 0.1 * slow }).clamp(-0.4, 0.3), 0.3));
    let ((sp, cp), (sb, cb), right) = (s.pitch.sin_cos(), s.bank.sin_cos(), cross(way, up));
    s.nose = add(way.map(|v| v * cp), up, sp);
    s.back = add(add(up.map(|v| v * cp), way, -sp).map(|v| v * cb), right, sb);
}
