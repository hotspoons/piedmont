//! The player out of the car: on foot, on a horse, in the air, and what they get into and out of. `modes/player.ts`,
//! `modes/rides.ts` and the part of `main.ts` that joins them. The car itself stays `World::car`; there is one or the
//! other. What stands about with nobody in it is `World::left`.
use crate::{
    camera::{add, unit, Camera}, car::{dot, turn, Car, V}, modes::{self, air::axes, around::{Land, PhysicsAround}, boat, clamp, ease, place::{self, apart, beside_room, flat, over_side, place, water_room, From, Stood, REACH, STEP_OFF}, row::{Medium, Motion, Row}, wrap, Around, Intent, State, Water},
    mouth::Mouth, physics::{Layer, Physics}, site::Site, vehicles::{CarDef, Group}, fly::Fly, World,
};
use rapier3d::prelude::*;
use std::f64::consts::FRAC_PI_2;

/// the map as the modes ask it
/// and how high whoever asks is
pub struct Ground<'a>(pub Option<&'a Site>, pub f64);
impl Land for Ground<'_> {
    fn height(&self, x: f64, z: f64) -> Option<f64> { self.0?.level(x, z, self.1) }
    fn edge(&self, x: f64, z: f64) -> f64 { self.0.map_or(0.0, |s| s.edge(x, z).unwrap_or(f64::INFINITY)) }
    fn water(&self, x: f64, z: f64) -> Option<Water> { let s = self.0?; if s.under(x, z, self.1).is_some() { None } else { s.water(x, z) } }
    fn wave(&self, x: f64, z: f64) -> Option<f64> { self.0?.wave(x, z) }
    fn mire(&self, x: f64, z: f64) -> bool { self.0.is_some_and(|s| s.mire(x, z)) }
    fn drift(&self, x: f64, z: f64) -> [f64; 2] { self.0.map_or([0.0; 2], |s| s.drift(x, z)) }
}
/// The same for a boat that lies about: the wakes of others rock it too.
struct Rocked<'a>(Ground<'a>, &'a crate::wake::Wake, f64);
impl Land for Rocked<'_> {
    fn height(&self, x: f64, z: f64) -> Option<f64> { self.0.height(x, z) }
    fn edge(&self, x: f64, z: f64) -> f64 { self.0.edge(x, z) }
    fn water(&self, x: f64, z: f64) -> Option<Water> { self.0.water(x, z) }
    fn wave(&self, x: f64, z: f64) -> Option<f64> { self.0.wave(x, z).map(|h| h + self.1.height(x, z, self.2)) }
}
/// The same for somebody who moves about on it: where there is no ground at all it is so far down that they fall, and do not stand on nothing.
/// Past the map's own ground nobody who flies gets below what is drawn there: what is underfoot may still be on its way.
struct Bottomless<'a>(Ground<'a>, bool);
impl Land for Bottomless<'_> {
    fn height(&self, x: f64, z: f64) -> Option<f64> {
        let h = self.0.height(x, z);
        let seen = self.0.0.filter(|s| self.1 && !s.own(x, z)).and_then(|s| s.floor(x, z));
        match (h, seen) { (Some(h), Some(s)) => Some(h.max(s)), (h, s) => h.or(s).or_else(|| self.0.0.filter(|s| s.nothing(x, z)).map(|_| -1e6)) }
    }
    fn edge(&self, x: f64, z: f64) -> f64 { self.0.edge(x, z) }
    fn water(&self, x: f64, z: f64) -> Option<Water> { self.0.water(x, z) }
    fn wave(&self, x: f64, z: f64) -> Option<f64> { self.0.wave(x, z) }
    fn mire(&self, x: f64, z: f64) -> bool { self.0.mire(x, z) }
    fn drift(&self, x: f64, z: f64) -> [f64; 2] { self.0.drift(x, z) }
}
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum View { #[default] Behind, /** bolted to what flies: it is the world that rolls */ Locked, First }
/// the player in anything but a car
pub struct Rider {
    pub row: Row, pub state: State, was: State,
    /// what the player asks for in this picture
    pub want: Intent,
    pub view: View,
    /// what the rest of the world meets of them
    body: Option<RigidBodyHandle>, collider: Option<ColliderHandle>,
    /// the look away from straight ahead, for all but walkers; and how the camera hangs
    turn: [f64; 2], cam: [f64; 2], back: f64, snap: bool, hung: [V; 3],
    pub time: f64,
    /// somebody's own code has moved them in this picture, and the engine is not to
    pub moved: bool,
    pub mouth: Mouth,
}
/// a vehicle with nobody in it
pub enum Empty { Car(Box<(Car, CarDef)>), Mode(Box<(Row, State)>) }
pub struct Left { pub n: u32, pub what: Empty, pub stood: Stood, pub(crate) body: Option<RigidBodyHandle>, pub(crate) collider: ColliderHandle, /** the game's, and not one the player got off */ pub kept: bool, /** s it still runs from a bite, and which way */ pub(crate) flee: Option<(f64, f64)>, pub(crate) down: crate::knock::Knocked }
impl Left {
    pub fn id(&self) -> &str { match &self.what { Empty::Car(c) => &c.1.id, Empty::Mode(m) => &m.0.id } }
    pub fn name(&self) -> &str { match &self.what { Empty::Car(c) => &c.1.name, Empty::Mode(m) => &m.0.name } }
    pub fn solid(&self) -> ColliderHandle { self.collider }
    /// it stands on its own
    pub fn legs(&self) -> bool { matches!(&self.what, Empty::Mode(m) if matches!(m.0.motion, Motion::Legs(_))) }
    pub fn runs(&self) -> bool { self.flee.is_some() }
    fn verb(&self) -> &str { match &self.what { Empty::Car(c) => c.1.def["enter"].as_str().unwrap_or("Get in"), Empty::Mode(m) => m.0.board.as_ref().map_or("Get in", |b| &b.verb) } }
}
/// got into something, out of something, or changed in any way at all: `ModeEvent`
#[derive(Clone, Debug, PartialEq)]
pub struct Told { pub kind: &'static str, pub mode: String, pub was: String, pub vehicle: Option<String>, pub traffic: bool, pub at: V }
/// what the player may do about how they get about
#[derive(Clone, Debug)]
pub struct Rules { /** these and no others; none: whatever the library offers */ pub offer: Option<Vec<String>>, pub locked: bool, /** Tab and B change it */ pub keys: bool, /** a program hears the pad's cross first, and says what it leaves */ pub cross: bool, /** west, south, east and north, m: who has been in there does not get out of it. None: the world has no edge */ pub bounds: Option<[f64; 4]> }
impl Default for Rules { fn default() -> Self { Rules { offer: None, locked: false, keys: true, cross: false, bounds: None } } }

/// how much an aircraft is harmed by what it hits; 0: not at all
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Harm(pub f64);
impl Default for Harm { fn default() -> Self { Harm(1.0) } }
impl piedmont_tune::Tuned for Harm {
    fn id(&self) -> &'static str { "aircraft" }
    fn title(&self) -> &'static str { "Aircraft damage" }
    fn rows(&self) -> &'static [piedmont_tune::Row] { const { &[piedmont_tune::Row { key: "harm", name: "Crash damage", unit: "x", range: [0.0, 2.0, 0.1], base: 1.0, help: "Damage to an aircraft that hits the ground or a wall. At 1 it survives a hard landing and a dive wrecks it. At 0 nothing harms it.", scene: "crash" }] } }
    fn get(&self, key: &str) -> Option<f64> { (key == "harm").then_some(self.0) }
    fn set(&mut self, key: &str, v: f64) { if key == "harm" { self.0 = v } }
}
/// what is left of an aircraft goes up, and shoves what stands about
const WRECK: crate::arms::Blast = crate::arms::Blast { reach: 9.0, push: 12.0, lift: 0.8, harm: 0.5, energy: 1e6 };
/// more than this many got off and the oldest goes, once it is out of sight
const KEEP: usize = 6;
const OUT_OF_SIGHT: f64 = 250.0;
/// m/s: a car of the traffic that is no faster can be got into
const TAKE: f64 = 2.0;
/// s an animal runs from a bite, and how long before the end of that it slows down
const FLEES: f64 = 3.5;
const SLOWS: f64 = 0.8;

impl Rider {
    fn new(row: Row, state: State) -> Self {
        let view = if row.view.first { View::First } else { row.view.round[0].unwrap_or_default() };
        Rider { row, state, was: state, want: Intent::default(), view, body: None, collider: None, turn: [0.0; 2], cam: [0.0; 2], back: 0.0, snap: true, hung: [[0.0; 3]; 3], time: 0.0, moved: false, mouth: Mouth::default() }
    }
    /// on its own feet: a person, an animal, and a bird that has landed
    pub fn afoot(&self) -> bool { self.row.on_foot() || (self.state.grounded && matches!(&self.row.motion, Motion::Air(a) if a.legs.is_some())) }
    pub fn body(&self) -> Option<RigidBodyHandle> { self.body }
    /// they are somewhere else now, and were never between
    pub(crate) fn jump(&mut self, s: State) { (self.state, self.was, self.snap) = (s, s, true) }
    pub fn solid(&self) -> Option<ColliderHandle> { self.collider }
    /// between the last two steps, for drawing
    pub fn seen(&self, k: f64) -> State {
        let (a, b) = (&self.was, &self.state);
        let to = |a: f64, b: f64| a + (b - a) * k;
        let turn = |a: f64, b: f64| a + wrap(b - a) * k;
        State { at: [0, 1, 2].map(|i| to(a.at[i], b.at[i])), yaw: turn(a.yaw, b.yaw), heading: turn(a.heading, b.heading), pitch: turn(a.pitch, b.pitch), roll: turn(a.roll, b.roll), ..*b }
    }
    /// turn the view: the walker's head, or the camera round everything else
    pub fn look_by(&mut self, yaw: f64, pitch: f64) {
        const UP: f64 = std::f64::consts::FRAC_PI_4;
        let first = self.view == View::First;
        if self.row.on_foot() { self.state.look = [wrap(self.state.look[0] + yaw), clamp(self.state.look[1] + pitch, -1.35, if first { 1.35 } else { UP })] }
        else { self.turn = [wrap(self.turn[0] + yaw), clamp(self.turn[1] + pitch, -1.1, if first { 1.1 } else { UP })] }
    }
    pub fn next_view(&mut self) {
        let round = self.row.view.round;
        let next = round.iter().position(|v| *v == Some(self.view)).map_or(0, |i| i + 1);
        self.view = round.get(next).copied().flatten().or(round[0]).unwrap_or_default();
        (self.turn, self.snap) = ([0.0; 2], true);
    }
    fn carry(&mut self, p: &mut Physics) {
        let (b, at) = (&self.row.body, self.state.at);
        let to = |up: f64| Vector::new(at[0] as f32, (at[1] + b.height / 2.0 + up) as f32, at[2] as f32);
        if let Some(h) = self.body { p.bodies[h].set_next_kinematic_translation(to(0.05)); return }
        let layer = if self.row.mass > 150.0 { Layer::Vehicle } else { Layer::Character };
        let c = Physics::describe(ColliderBuilder::capsule_y((b.height / 2.0 - b.radius).max(0.05) as f32, b.radius as f32), layer, true);
        let (h, c) = p.carried(to(0.0), Rotation::IDENTITY, c);
        (self.body, self.collider) = (Some(h), Some(c));
    }
    fn drop(self, p: &mut Physics) { if let Some(b) = self.body { p.remove(b) } }
    /// where the camera goes: `look` in player.ts
    pub fn film(&mut self, c: &mut Camera, alpha: f64, dt: f64, around: &dyn Around, ground: &dyn Fn(f64, f64) -> Option<f64>) {
        let (s, v, foot) = (self.seen(alpha), self.row.view, self.row.on_foot());
        let air = self.row.medium == Medium::Air;
        // through a roll or a loop the view keeps the way it was going
        let yaw = if foot { s.look[0] } else { self.turn[0] + if self.row.scheme == "wing" { s.heading } else { s.yaw } };
        let way = |yaw: f64, pitch: f64| [yaw.sin() * pitch.cos(), pitch.sin(), -yaw.cos() * pitch.cos()];
        let [f, r, u] = axes(s.yaw, s.pitch, s.roll);
        if self.view == View::First {
            let (f, up) = if foot { (way(s.yaw, 0.0), [0.0, 1.0, 0.0]) } else { (f, u) };
            let mut eye = add(add(s.at, f, v.eye[0]), up, v.eye[1]);
            if foot && s.grounded && s.speed > 0.3 { eye[1] += (s.phase * std::f64::consts::TAU).sin().abs() * 0.035 * s.effort }
            let (aim, up) = if foot { (way(yaw, s.look[1]), [0.0, 1.0, 0.0]) } else {
                // the rider's head stays nearer level than the machine
                let k = if air { 1.0 } else { 0.55 };
                let up = if air || u[1] < 0.0 { u } else { unit([u[0] * k, 1.0 + (u[1] - 1.0) * k, u[2] * k]) };
                let (sy, cy) = self.turn[0].sin_cos();
                let a = add(f.map(|v| v * cy), r, sy);
                (unit(add(a.map(|v| v * self.turn[1].cos()), up, self.turn[1].sin())), up)
            };
            (c.eye, c.at, c.up, c.snap) = (eye, add(eye, aim, 20.0), up, false);
            return
        }
        let locked = self.view == View::Locked && air && !self.afoot();
        let winged = matches!(self.row.scheme.as_str(), "wing" | "flap");
        let pitch = if foot { s.look[1].min(std::f64::consts::FRAC_PI_4) } else { self.turn[1] + if winged { clamp(s.path * 0.8, -0.6, 0.6) } else { 0.0 } };
        let back = v.back * (1.0 + clamp(s.speed.abs() / 260.0, 0.0, 0.35)) * c.felt.back;
        if self.snap { (self.cam, self.back) = ([yaw, pitch], back) }
        let k = if foot { 1.0 } else { ease(5.5, dt) };
        self.cam = [wrap(self.cam[0] + wrap(yaw - self.cam[0]) * k), self.cam[1] + (pitch - self.cam[1]) * k];
        let (mut aim, mut up, mut look) = (way(self.cam[0], self.cam[1]), [0.0, 1.0, 0.0], [s.at[0], s.at[1] + v.look, s.at[2]]);
        if locked {
            // it comes round a little after the aircraft
            let k = if self.snap { 1.0 } else { ease(9.0, dt) };
            let part = |a: V, b: V| unit(add(a, add(b, a, -1.0), k));
            let (nose, over) = (part(self.hung[0], f), part(self.hung[1], u));
            let side = unit(crate::camera::cross(nose, over));
            self.hung = [nose, unit(crate::camera::cross(side, nose)), side];
            up = self.hung[1];
            let ([sy, sp], [cy, cp]) = (self.turn.map(f64::sin), self.turn.map(f64::cos));
            aim = add(add(side.map(|v| v * sy * cp), up, sp), nose, cy * cp);
            let mid = self.row.body.height * 0.5;
            look = add([s.at[0], s.at[1] + mid, s.at[2]], up, v.look - mid);
        }
        let eye = add(add(look, aim, -back), up, v.up);
        // nothing between the lens and the player: come in to where there is a clear view
        let d = add(eye, look, -1.0);
        let lens = modes::row::Body { radius: 0.22, height: 0.44, step: 0.0 };
        let clear = around.sweep([look[0], look[1] - lens.radius, look[2]], d, &lens, 0.0).filter(|h| h.t > 0.01).map_or(1.0, |h| h.t.max(0.12));
        let far = dot(d, d).sqrt() * clear;
        // in at once, and out again gently
        self.back = if far < self.back || self.snap { far } else { self.back + (far - self.back) * ease(4.0, dt) };
        let mut eye = add(look, unit(d), self.back);
        if let Some(w) = around.water(eye[0], eye[2]) { if eye[1] < w.y + 0.35 && s.at[1] > w.y - 2.5 { eye[1] = w.y + 0.35 } }
        if let Some(g) = ground(eye[0], eye[2]) { if eye[1] < g + 0.3 && s.at[1] > g - 1.0 { eye[1] = g + 0.3 } }
        (c.eye, c.at, c.up, c.snap) = (eye, add(look, aim, if foot { 6.0 } else { 4.0 }), up, false);
        self.snap = false;
    }
}

fn boxed(row: &Row, s: &State) -> Stood { let z = row.board.as_ref().map_or(row.size, |b| b.size); Stood { at: s.at, yaw: s.yaw, half: [z[0], z[1]], height: z[2] } }
/// what somebody got out of, or the game put there, takes up its place
fn stand(p: &mut Physics, n: u32, row: Row, mut s: State, kept: bool) -> Left {
    let stood = boxed(&row, &s);
    (s.vel, s.speed, s.slide, s.effort, s.grounded) = ([0.0; 3], 0.0, 0.0, 0.0, true);
    // on its stand, over to the left
    if let Motion::Wheels(w) = &row.motion { s.roll = if w.lean > 0.0 { -0.13 } else { 0.0 } }
    let c = ColliderBuilder::cuboid(stood.half[0] as f32, (stood.height / 2.0) as f32, stood.half[1] as f32).friction(0.6).restitution(0.3);
    let (body, collider) = p.carried(Vector::new(s.at[0] as f32, (s.at[1] + stood.height / 2.0) as f32, s.at[2] as f32), Rotation::from_rotation_y((FRAC_PI_2 - s.yaw) as f32), Physics::describe(c, Layer::Vehicle, true));
    Left { n, what: Empty::Mode(Box::new((row, s))), stood, body: Some(body), collider, kept, flee: None, down: Default::default() }
}
pub(crate) fn car_box(p: &Physics, car: &Car, def: &CarDef) -> Stood {
    let (at, q) = car.pose(p);
    let (f, d) = (turn(q, [1.0, 0.0, 0.0]), turn(q, [0.0, -car.contact_drop(), 0.0]));
    Stood { at: add(at, d, 1.0), yaw: f[2].atan2(f[0]) + FRAC_PI_2, half: [def.size[0] / 2.0, def.size[1] / 2.0], height: def.size[2] }
}

/// how far off water may be for whoever wants a boat, m
pub const SHORE: f64 = 300.0;
/// and for whoever begins in one
pub const COAST: f64 = 1500.0;
pub fn no_water(row: &Row) -> String { format!("no water near here for a {}", row.name.to_lowercase()) }
impl World {
    /// how the player gets about: a vehicle's id, or nothing in an empty world
    pub fn mode(&self) -> &str { self.rider.as_ref().map(|r| r.row.id.as_str()).or(self.car_def.as_ref().map(|d| d.id.as_str())).unwrap_or("") }
    /// what there is to choose from, in the library's order
    pub fn offered(&self) -> Vec<String> {
        match &self.rules.offer { Some(o) => self.library.sorted(self.library.ids().filter(|i| o.iter().any(|x| x == i)).map(String::from).collect()), None => self.library.tabs() }
    }
    /// The same without those that are somebody else there with the camera in their eyes: `camera` does that.
    fn round(&self) -> Vec<String> {
        let v = self.offered();
        let up = |i: &str| self.library.parent(i);
        let first = |i: &str| self.library.row(i).is_ok_and(|r| r.person && r.view.first);
        v.iter().filter(|i| !(first(i) && v.iter().any(|o| o != *i && !first(o) && (up(o).as_ref() == Some(i) || up(i).as_ref() == Some(o))))).cloned().collect()
    }
    pub(crate) fn may(&self, id: &str) -> bool { self.rules.offer.as_ref().is_none_or(|o| o.iter().any(|x| x == id)) }
    /// `f` with the world as the modes ask it; `skip` a collider it is not to see besides the player's own
    pub fn around<T>(&self, skip: Option<ColliderHandle>, f: impl FnOnce(&dyn Around) -> T) -> T {
        f(&PhysicsAround { physics: &self.physics, land: &Ground(self.site.as_ref(), self.here()[1]), skip: [self.rider.as_ref().and_then(|r| r.collider), skip] })
    }
    pub fn inside(&self, x: f64, z: f64) -> bool { self.site.as_ref().is_some_and(|s| s.inside(x, z, 0.0) && !s.doors.roomy(x, z)) }
    /// the lift somebody on foot stands at, if there is nothing to get into
    fn lift(&self) -> Option<(V, f64, bool)> { let r = self.rider.as_ref().filter(|r| self.fly.is_none() && r.row.person && r.state.grounded)?; self.site.as_ref()?.doors.lift(r.state.at) }
    fn lifted(&mut self) -> bool {
        if self.reach().is_some() { return false }
        let Some((at, yaw, _)) = self.lift() else { return false };
        if let Some(r) = &mut self.rider { (r.state.at, r.state.vel, r.state.yaw) = (at, [0.0; 3], yaw); r.state.look[0] = yaw }
        self.camera.snap = true;
        true
    }
    /// where a mode starts from
    pub fn whence(&self) -> From {
        if let Some(f) = &self.fly { return From { at: f.eye, yaw: f.yaw(), vel: [0.0; 3], exact: false } }
        if let Some(r) = &self.rider { return From { at: r.state.at, yaw: if r.row.on_foot() { r.state.look[0] } else { r.state.yaw }, vel: r.state.vel, exact: false } }
        let Some(c) = &self.car else { let (e, a) = (self.camera.eye, self.camera.at); return From { at: e, yaw: (a[0] - e[0]).atan2(-(a[2] - e[2])), vel: [0.0; 3], exact: false } };
        let (p, q) = self.car_pose();
        let f = turn(q, [1.0, 0.0, 0.0]);
        From { at: p, yaw: f[2].atan2(f[0]) + FRAC_PI_2, vel: f.map(|v| v * c.state.speed), exact: false }
    }
    fn tell(&mut self, kind: &'static str, was: &str, vehicle: Option<&str>, traffic: bool) { if !was.is_empty() { self.last_of.insert(self.library.group(was), was.into()); } let t = Told { kind, mode: self.mode().into(), was: was.into(), vehicle: vehicle.map(String::from), traffic, at: self.here() }; self.told.push(t) }
    /// nobody is in the car, or on whatever else it was: it is gone
    fn shed(&mut self) {
        if let Some(r) = self.rider.take() { r.drop(&mut self.physics) }
        if let Some(c) = self.car.take() { if let Some(d) = &self.car_def { self.worn.insert(d.id.clone(), c.state.damage); } c.free(&mut self.physics) }
        self.car_def = None;
    }
    /// Get about this way from now on. The ground there has to be loaded.
    pub fn set_mode(&mut self, id: &str, from: Option<From>) -> Result<(), String> {
        let (was, from) = (self.mode().to_string(), from.unwrap_or_else(|| self.whence()));
        if self.library.is_car(id) {
            let def = self.library.car(id, None)?;
            let mut car = Car::new(&mut self.physics, def.spec.clone(), def.profile.clone())?;
            self.shed();
            // (it is the one they were in last)
            car.state.damage = self.worn.get(id).copied().unwrap_or(0.0);
            (self.car, self.car_def) = (Some(car), Some(def));
            // (out of the air it comes down on a road, when there is one near)
            let road = self.fly.as_ref().and(self.site.as_ref()).and_then(|s| s.road_at(from.at[0], from.at[2], 60.0).map(|(r, _, p, d)| {
                let way = if d[0] * from.yaw.sin() - d[1] * from.yaw.cos() < 0.0 { -1.0 } else { 1.0 };
                let (d, o) = (d.map(|v| v * way), s.roads[r].half / 2.0);
                (p[0] - d[1] * o, p[1] + d[0] * o, d[1].atan2(d[0]))
            }));
            let (x, z, yaw) = road.unwrap_or((from.at[0], from.at[2], from.yaw - FRAC_PI_2));
            self.place(x, z, yaw);
        } else {
            let row = self.library.row(id)?;
            if let Motion::Other(m) = &row.motion { return Err(format!("{} moves by \"{m}\", which the native engine has not got", row.name)) }
            if row.medium == Medium::Water && self.around(None, |w| water_room(&row, from.at, w, SHORE)).is_none() { return Err(no_water(&row)) }
            // (its own body is not in its own way)
            let car = self.car.as_ref().map(|c| c.collider);
            let state = self.around(car, |w| place(&row, &from, w, &|x, z| self.inside(x, z)));
            self.shed();
            self.ride(row, state);
        }
        let flew = self.fly.take().is_some();
        if flew || was != id { self.tell("change", if flew { "" } else { &was }, None, false) }
        Ok(())
    }
    /// Nobody's eyes, or somebody's again. Whoever the player was waits where they were left.
    pub fn fly_free(&mut self, on: bool) {
        if self.fly.is_some() == on { return }
        let was = self.mode().to_string();
        if on { self.fly = Some(Fly::from(self.camera.eye, self.camera.at)) } else { self.fly = None; self.camera.snap = true }
        self.tell("change", if on { &was } else { "" }, None, false);
        if on { if let Some(t) = self.told.last_mut() { t.mode.clear() } }
    }
    fn ride(&mut self, row: Row, mut state: State) {
        state.look = [state.yaw, 0.0];
        if row.person { self.last_foot = row.id.clone() }
        // (what was said of the lamps goes with the vehicle it was said in; on foot that is still the one they got out of)
        if !row.person { self.lamps = None }
        let mut r = Rider::new(row, state);
        if let Some(v) = self.views.get(&r.row.id).filter(|v| r.row.view.round.contains(&Some(**v))) { r.view = *v }
        self.rider = Some(r);
    }
    /// a vehicle for the player to find; its number
    pub fn leave(&mut self, id: &str, at: [f64; 2], yaw: f64) -> Result<u32, String> {
        let y = self.ground(at[0], at[1]).ok_or("there is no ground there")?;
        self.count += 1;
        let n = self.count;
        if self.library.is_car(id) {
            let def = self.library.car(id, None)?;
            let mut car = Car::new(&mut self.physics, def.spec.clone(), def.profile.clone())?;
            car.place(&mut self.physics, [at[0], y + car.contact_drop() + 0.03, at[1]], yaw - FRAC_PI_2);
            self.park(n, car, def, true);
            return Ok(n)
        }
        let row = self.library.row(id)?;
        if row.board.is_none() { return Err(format!("nobody gets into a {}", row.name)) }
        let spot = if row.medium == Medium::Water { self.around(None, |w| water_room(&row, [at[0], y, at[1]], w, 60.0)).ok_or("there is no water there")? } else { [at[0], y, at[1]] };
        let l = stand(&mut self.physics, n, row, State::new(spot, yaw), true);
        self.left.push(l);
        Ok(n)
    }
    fn park(&mut self, n: u32, car: Car, def: CarDef, kept: bool) {
        car.park(&mut self.physics, true);
        self.left.push(Left { n, stood: car_box(&self.physics, &car, &def), collider: car.collider, what: Empty::Car(Box::new((car, def))), body: None, kept, flee: None, down: Default::default() });
    }
    /// one that `leave` made goes again, if nobody has taken it
    pub fn unleave(&mut self, n: u32) { if let Some(i) = self.left.iter().position(|l| l.n == n) { let l = self.left.remove(i); self.scrap(l) } }
    fn scrap(&mut self, l: Left) { match l.what { Empty::Car(c) => c.0.free(&mut self.physics), Empty::Mode(_) => if let Some(b) = l.body { self.physics.remove(b) } } }

    /// the nearest thing that can be got into from here: which, and what the key would do
    pub fn reach(&self) -> Option<(Near, String)> {
        let r = self.rider.as_ref().filter(|r| self.fly.is_none() && r.row.person && r.state.grounded && !self.rules.locked)?;
        let at = r.state.at;
        let left = self.left.iter().enumerate().filter(|(_, l)| self.may(l.id())).map(|(i, l)| (apart(at, &l.stood), Near::Left(i))).filter(|n| n.0 <= REACH).min_by(|a, b| a.0.total_cmp(&b.0));
        let road = self.traffic.as_ref().zip(self.site.as_ref()).filter(|_| self.may("drive")).and_then(|(t, s)| t.within(s, at, REACH, TAKE)).map(|(i, d)| (d, Near::Traffic(i)));
        let stood = self.car_at(at, REACH).filter(|_| self.may("drive")).map(|(d, k)| (d, Near::Parked(k)));
        let best = left.into_iter().chain(road).chain(stood).min_by(|a, b| a.0.total_cmp(&b.0))?;
        let text = match best.1 { Near::Left(i) => format!("{}: the {}", self.left[i].verb(), self.left[i].name().to_lowercase()), _ => "Get in: this car".into() };
        Some((best.1, text))
    }
    /// into the nearest thing within reach, as the key does
    pub fn board(&mut self) -> bool {
        let Some((near, _)) = self.reach() else { return false };
        let was = self.mode().to_string();
        let road = !matches!(near, Near::Left(_));
        match near {
            Near::Left(i) => {
                let l = self.left.remove(i);
                let said = self.lamps.filter(|_| l.n == self.lamps_of);
                self.shed();
                let up = if let Empty::Mode(m) = &l.what { Some(l.stood_up(m.1)) } else { None };
                match l.what {
                    Empty::Car(c) => { c.0.park(&mut self.physics, false); self.wheel(*c) }
                    Empty::Mode(m) => { if let Some(b) = l.body { self.physics.remove(b) } self.ride(m.0, up.unwrap_or(m.1)) }
                }
                self.lamps = said;
            }
            Near::Traffic(i) => {
                let (Some(t), Some(site)) = (&mut self.traffic, &self.site) else { return false };
                let s = t.seat(i, site);
                let Some(def) = t.cars.get(s.model).cloned() else { return false };
                let paint = t.paint(i, s.model);
                // (a motorcycle balances, which the car model does not)
                if def.def["class"] == "bike" {
                    let Ok(row) = self.library.row("motorcycle") else { return false };
                    t.take(i, &mut self.physics);
                    self.shed();
                    let mut state = State::new([s.at[0], s.at[1] + 0.03, s.at[2]], s.yaw + std::f64::consts::FRAC_PI_2);
                    state.grounded = true;
                    self.ride(row, state);
                } else {
                let Ok(mut car) = Car::new(&mut self.physics, def.spec.clone(), def.profile.clone()) else { return false };
                self.arms.dents.hand(t.body(i), car.body);
                t.take(i, &mut self.physics);
                car.place(&mut self.physics, [s.at[0], s.at[1] + car.contact_drop() + 0.03, s.at[2]], s.yaw);
                self.arms.bare = Some(car.body);
                self.shed();
                self.wheel((car, CarDef { id: "drive".into(), paint, ..def }));
                }
            }
            Near::Parked(k) => {
                // the one of the everyday cars that it is, in its paint
                let Some(half) = self.standing_half(k) else { return false };
                let off = |d: &CarDef| (d.size[0] / 2.0 - half[0]).abs() + (d.size[1] / 2.0 - half[2]).abs() + (d.size[2] / 2.0 - half[1]).abs();
                let Some(def) = self.library.everyday().into_iter().min_by(|a, b| off(a).total_cmp(&off(b))) else { return false };
                let Ok(mut car) = Car::new(&mut self.physics, def.spec.clone(), def.profile.clone()) else { return false };
                let was = self.standing.body(k);
                let Some((at, yaw, _, paint)) = self.take_car(k) else { car.free(&mut self.physics); return false };
                car.place(&mut self.physics, [at[0], at[1] + car.contact_drop() + 0.03, at[2]], yaw);
                self.shed();
                self.arms.dents.hand(was, car.body);
                let paint = crate::vehicles::colour(&format!("#{paint:06x}")).unwrap_or(def.paint);
                self.wheel((car, CarDef { id: "drive".into(), paint, ..def }));
            }
        }
        let now = self.mode().to_string();
        self.tell("enter", &was, Some(&now), road);
        self.tell("change", &was, Some(&now), road);
        true
    }
    /// somebody is at the wheel of it
    fn wheel(&mut self, c: (Car, CarDef)) {
        self.now = c.0.pose(&self.physics);
        self.was = self.now;
        self.lamps = None;
        (self.car, self.car_def, self.camera.snap) = (Some(c.0), Some(c.1), true);
    }
    /// out of whatever this is, onto your feet beside it; why not, when that is not to be
    pub fn alight(&mut self) -> Result<(), &'static str> {
        if self.rules.locked { return Err("this level keeps you where you are") }
        let id = self.mode().to_string();
        let feet: Vec<String> = self.offered().into_iter().filter(|i| self.library.row(i).is_ok_and(|r| r.person && r.on_foot())).collect();
        let foot = if feet.contains(&self.last_foot) { Some(self.last_foot.clone()) } else { feet.first().cloned() };
        let (stood, speed, water, skip) = if let (Some(c), Some(d)) = (&self.car, &self.car_def) { (car_box(&self.physics, c, d), c.state.speed, false, Some(c.collider)) }
            else if let Some(r) = self.rider.as_ref().filter(|r| r.row.board.is_some()) { if !r.state.grounded { return Err("land first") } (boxed(&r.row, &r.state), r.state.speed, r.row.medium == Medium::Water, None) }
            else { return Err("there is nothing to get out of") };
        let Some(row) = foot.and_then(|f| self.library.row(&f).ok()) else { return Err("this world is not for walking") };
        if speed.abs() > STEP_OFF { return Err("stop first") }
        let inside = |x: f64, z: f64| self.inside(x, z);
        let Some(spot) = self.around(skip, |w| if water { over_side(&row, &stood, w, &inside) } else { beside_room(&row, &stood, w, &inside) }) else { return Err("no room to get out here") };
        self.count += 1;
        let n = self.count;
        self.lamps_of = n;
        if let (Some(c), Some(d)) = (self.car.take(), self.car_def.take()) { self.park(n, c, d, false) }
        else if let Some(r) = self.rider.take() { let l = stand(&mut self.physics, n, r.row.clone(), r.state, false); r.drop(&mut self.physics); self.left.push(l) }
        let mut s = State::new(spot, stood.yaw);
        s.grounded = true;
        self.ride(row, s);
        self.tell("exit", &id, Some(&id), false);
        self.tell("change", &id, Some(&id), false);
        Ok(())
    }
    /// the key that is the way in and the way out
    pub fn in_or_out(&mut self) {
        if self.rules.locked { self.said.push("This level keeps you where you are".into()); return }
        if self.board() { return }
        if self.car.is_some() || self.rider.as_ref().is_some_and(|r| r.row.board.is_some()) { if let Err(e) = self.alight() { self.said.push(e.into()) } } else { self.said.push("nothing here to get into".into()) }
    }
    /// back onto its feet or its wheels, near where it is
    fn recover(&mut self) {
        if self.car.is_some() { let (p, q) = self.car_pose(); let f = turn(q, [1.0, 0.0, 0.0]); if let Some(c) = &self.car { self.arms.dents.mend(c.body) } self.place(p[0] - f[0] * 4.0, p[2] - f[2] * 4.0, f[2].atan2(f[0])); return }
        let Some(r) = &self.rider else { return };
        let (s, row) = (&r.state, r.row.clone());
        let from = From { at: [s.at[0] - s.yaw.sin() * 3.0, s.at[1] + 1.0, s.at[2] + s.yaw.cos() * 3.0], yaw: s.yaw, vel: [0.0; 3], exact: false };
        let to = self.around(None, |w| place(&row, &from, w, &|x, z| self.inside(x, z)));
        self.shed();
        self.ride(row, to);
    }
    /// what the keys ask, once a picture
    pub(crate) fn keys(&mut self, dt: f64) {
        self.say_and_show();
        self.board.hold = self.input.holding().map(|(what, part)| (if what == "fresh" { "a new one" } else { "back on the road" }, part));
        if self.input.tapped("fresh") && !self.paused && self.may_pick() { let id = self.mode().to_string(); match self.fresh(&id) { Ok(()) => { let s = format!("New: {}", self.name()); self.said.push(s) } Err(e) => self.said.push(e) } return }
        if self.input.tapped("freefly") && self.may_pick() { self.fly_free(self.fly.is_none()) }
        if !self.rules.cross && !self.paused { for i in 0..4 { if self.input.game[i] { self.cross(i) } } }
        if self.fly.is_some() {
            if self.input.tapped("drive") { let id = self.mode().to_string(); self.pick(&id) } else if self.input.tapped("walk") { let id = self.last_foot.clone(); self.pick(&id) }
            if let Some(mut f) = self.fly.take() { f.go(&self.flying, &self.input, dt, &|x, z| self.ground(x, z)); self.fly = Some(f) }
            if let Some(r) = &mut self.rider { r.want = Intent::default() }
            (self.board.prompt, self.input.door) = (None, false);
            return
        }
        if self.input.tapped("enter") { if !self.lifted() { self.in_or_out() } }
        else if self.input.tapped("recover") { self.recover() }
        else if self.input.tapped("drive") { self.next(self.input.is_down("ShiftLeft") || self.input.is_down("ShiftRight")) }
        else if self.input.tapped("kind") { self.kind(self.input.is_down("ShiftLeft") || self.input.is_down("ShiftRight")) }
        else if self.input.tapped("walk") && self.may_pick() {
            let to = if self.rider.as_ref().is_some_and(|r| r.row.person) { self.before_walk.clone() } else { self.before_walk = self.mode().into(); self.last_foot.clone() };
            self.pick(&to)
        }
        if self.input.tapped("camera") { if self.car.is_some() { self.seated = !self.seated; (self.camera.yaw, self.camera.pitch, self.camera.snap) = (0.0, 0.0, true) } else if let Some(r) = &mut self.rider { r.next_view(); let (id, v) = (r.row.id.clone(), r.view); self.views.insert(id, v); } }
        let (drag, stick) = (self.input.dragged(), self.input.look());
        if let Some(r) = &mut self.rider {
            r.time += dt;
            // the view comes home once it is under way and nobody is holding it
            if drag == [0.0; 2] && !r.row.on_foot() && r.state.speed.abs() > 2.0 { let k = (-1.2 * dt).exp(); r.turn = r.turn.map(|v| v * k) }
            r.look_by(drag[0] * 0.0032 + stick[0] * 2.6 * dt, drag[1] * 0.0032 + stick[1] * 1.9 * dt);
        } else {
            self.camera.yaw -= drag[0] * 0.004;
            self.camera.pitch = (self.camera.pitch - drag[1] * 0.003).clamp(-0.8, 0.8);
            let v = self.car.as_ref().map_or(0.0, |c| c.state.speed);
            if !self.paused { self.camera.settle(v, drag != [0.0; 2], dt) }
        }
        // (whatever they are in now, and not when the picture began)
        self.scheme();
        let want = self.input.intent();
        if let Some(r) = &mut self.rider { r.want = want }
        if !self.paused { self.beast(dt); self.fists(dt) }
        let near = self.reach();
        self.board.prompt = near.map(|n| n.1).or_else(|| self.lift().map(|l| if l.2 { "Lift: up to the roof" } else { "Lift: down to the lobby" }.into()));
        self.input.door = self.board.prompt.is_some();
    }
    fn may_pick(&mut self) -> bool {
        let may = self.rules.keys && !self.rules.locked;
        if !may { self.said.push("This level keeps you where you are".into()) }
        may
    }
    fn pick(&mut self, id: &str) { match self.set_mode(id, None) { Ok(()) => self.said.push(self.name().to_string()), Err(e) => self.said.push(e) } }
    /// where one is in a list; walking as one sees it oneself is where walking is
    fn nth(&self, o: &[String], id: &str) -> Option<usize> {
        let up = |i: &str| self.library.parent(i);
        o.iter().position(|i| i == id).or_else(|| o.iter().position(|i| up(i).as_deref() == Some(id) || up(id).as_ref() == Some(i)))
    }
    /// The next in the group of what they are in, or the one before. Where there is no other in it, as in a game that has a car and
    /// somebody on foot, it is the next group.
    pub fn next(&mut self, back: bool) {
        if !self.may_pick() { return }
        let here = self.library.group(self.mode());
        let o: Vec<String> = self.round().into_iter().filter(|i| self.library.group(i) == here).collect();
        let (n, i) = (o.len(), self.nth(&o, self.mode()));
        let to = (1..if i.is_some() { n } else { n + 1 }).map(|k| i.map_or(k - 1, |i| if back { (i + n - k) % n } else { (i + k) % n }));
        for k in to { if self.set_mode(&o[k], None).is_ok() { self.said.push(self.name().to_string()); self.firm(); return } }
        self.kind(back)
    }
    /// Another group: what they were in last of it, or else the first that can be had here. There may be no water.
    pub fn kind(&mut self, back: bool) {
        if !self.may_pick() { return }
        let (o, here) = (self.round(), self.library.group(self.mode()));
        let mut all: Vec<Group> = o.iter().map(|i| self.library.group(i)).chain([here]).collect();
        all.sort_unstable();
        all.dedup();
        let (n, i) = (all.len(), all.iter().position(|g| *g == here).unwrap_or(0));
        for k in 1..n {
            let g = all[if back { (i + n - k) % n } else { (i + k) % n }];
            let of: Vec<&String> = o.iter().filter(|i| self.library.group(i) == g).collect();
            let last = self.last_of.get(&g).and_then(|l| self.nth(&o, l)).map(|i| &o[i]).filter(|i| of.contains(i));
            let mut why = None;
            for id in last.into_iter().chain(of.iter().copied().filter(|i| Some(*i) != last)) {
                match self.set_mode(id, None) { Ok(()) => { let s = format!("{}: {}", g.name(), self.name()); self.said.push(s); self.firm(); return } Err(e) => { why.get_or_insert(e); } }
            }
            self.said.extend(why)
        }
        self.firm()
    }
    /// The switch is done, and whoever keeps the key down gets a new one besides.
    fn firm(&mut self) {
        if self.car.is_none() && !self.rider.as_ref().is_some_and(|r| r.row.board.is_some()) { return }
        let codes: Vec<String> = ["drive", "kind"].iter().flat_map(|a| [false, true].map(|pad| self.input.of(a, pad))).flatten().chain(["b12", "b14", "b15"].map(String::from)).collect();
        self.input.hold("fresh", &codes, self.input.patience)
    }
    /// A new vehicle of a kind on the nearest road, along its lane and clear of everything, with the player in it. What they
    /// were in stays where it is. A boat comes on the nearest water, and where there is no road it comes close by.
    pub fn fresh(&mut self, id: &str) -> Result<(), String> {
        let (is_car, was) = (self.library.is_car(id), self.mode().to_string());
        let def = if is_car { Some(self.library.car(id, None)?) } else { None };
        let row = if is_car { None } else { Some(self.library.row(id)?) };
        if let Some(r) = &row {
            if r.board.is_none() { return Err(format!("nobody gets into a {}", r.name.to_lowercase())) }
            if let Motion::Other(m) = &r.motion { return Err(format!("{} moves by \"{m}\", which the native engine has not got", r.name)) }
        }
        let size = def.as_ref().map(|d| [d.size[0] / 2.0, d.size[1] / 2.0, d.size[2]]).or_else(|| row.as_ref().and_then(|r| r.board.as_ref()).map(|b| b.size)).unwrap_or([2.3, 0.9, 1.5]);
        let from = self.whence();
        // what they are in now is to stay, and is in the way like anything else
        let mine = if let (Some(c), Some(d)) = (&self.car, &self.car_def) { Some(car_box(&self.physics, c, d)) } else { self.rider.as_ref().filter(|r| r.row.board.is_some()).map(|r| boxed(&r.row, &r.state)) };
        let (at, yaw) = match &row {
            Some(r) if r.medium == Medium::Water => {
                let aside = size[1] + mine.map_or(1.0, |m| m.half[1]) + 1.5;
                let beside = [from.at[0] + from.yaw.cos() * aside, from.at[1], from.at[2] + from.yaw.sin() * aside];
                (self.around(None, |w| water_room(r, beside, w, SHORE)).filter(|p| mine.is_none_or(|m| apart(*p, &m) > size[1])).ok_or_else(|| no_water(r))?, from.yaw)
            }
            _ => self.lane_room(from.at, from.yaw, size, mine).ok_or("no room near here for a new one")?,
        };
        // nothing can go wrong from here on but the car itself
        let car = def.as_ref().map(|d| Car::new(&mut self.physics, d.spec.clone(), d.profile.clone())).transpose()?;
        self.count += 1;
        let n = self.count;
        let down = |w: &World, at: V| w.around(None, |a| a.support(at[0], at[2], at[1] + 0.6)).filter(|y| at[1] - y > 0.5).unwrap_or(at[1]);
        if let (Some(mut c), Some(d)) = (self.car.take(), self.car_def.take()) {
            // (nothing is left hanging in the air)
            if c.state.grounded == 0 { let b = car_box(&self.physics, &c, &d); let y = down(self, b.at); if y < b.at[1] { c.place(&mut self.physics, [b.at[0], y + c.contact_drop() + 0.03, b.at[2]], b.yaw - FRAC_PI_2) } }
            self.park(n, c, d, false)
        } else if let Some(r) = self.rider.take() {
            if r.row.board.is_some() { let mut s = r.state; s.at[1] = if r.row.medium == Medium::Water { s.at[1] } else { down(self, s.at) }; (s.pitch, s.roll) = (0.0, 0.0); let l = stand(&mut self.physics, n, r.row.clone(), s, false); self.left.push(l) }
            r.drop(&mut self.physics)
        }
        self.fly = None;
        if let (Some(mut c), Some(d)) = (car, def) {
            c.place(&mut self.physics, [at[0], at[1] + c.contact_drop() + 0.03, at[2]], yaw - FRAC_PI_2);
            self.worn.remove(id);
            (self.camera.yaw, self.camera.pitch) = (0.0, 0.0);
            self.wheel((c, d))
        } else if let Some(r) = row { let mut s = State::new(at, yaw); s.grounded = true; self.ride(r, s) }
        if was != id { self.tell("change", &was, None, false) }
        Ok(())
    }
    /// Room for something so long, wide (half of each) and high in the lane of the nearest road, on the way one looks, and which way it stands there.
    fn lane_room(&self, at: V, yaw: f64, size: V, mine: Option<Stood>) -> Option<(V, f64)> {
        // m along the road from the nearest place on it, and from its edge, as the web game's (newcar.ts)
        const ALONG: [f64; 15] = [0.0, 8.0, -8.0, 12.0, -12.0, 16.0, -16.0, 22.0, -22.0, 30.0, -30.0, 40.0, -40.0, 55.0, -55.0];
        const EDGE: f64 = 1.8;
        let face = [yaw.sin(), -yaw.cos()];
        let mut spots: Vec<(V, f64)> = vec![];
        if let Some((s, (_, _, p, d))) = self.site.as_ref().and_then(|s| Some((s, s.road_at(at[0], at[2], 400.0)?))) {
            for along in ALONG {
                let Some((r, _, q, d)) = s.road_at(p[0] + d[0] * along, p[1] + d[1] * along, 12.0) else { continue };
                let way = if s.roads[r].two_way && d[0] * face[0] + d[1] * face[1] < 0.0 { -1.0 } else { 1.0 };
                let (d, o) = (d.map(|v| v * way), (s.roads[r].half - EDGE).max(0.0));
                let (x, z) = (q[0] - d[1] * o, q[1] + d[0] * o);
                if let Some(y) = s.ground(x, z) { spots.push(([x, y, z], d[1].atan2(d[0]) + FRAC_PI_2)) }
            }
        }
        // (and where there is no road, round about)
        for i in 0..40 {
            let (a, r) = (yaw - FRAC_PI_2 + f64::from(i) * 2.4, size[0] + 3.0 + f64::from(i) * 0.6);
            let (x, z) = (at[0] + a.cos() * r, at[2] + a.sin() * r);
            if let (false, Some(y)) = (self.inside(x, z), self.around(None, |w| w.support(x, z, at[1] + 1.0).filter(|y| w.water(x, z).is_none_or(|w| w.y < *y)))) { spots.push(([x, y, z], yaw)) }
        }
        let far = size[0].hypot(size[1]) + 0.6;
        let seats: Vec<V> = self.seats().iter().map(|s| s.at).collect();
        spots.into_iter().find(|(p, yaw)| {
            let f = [yaw.sin(), 0.0, -yaw.cos()];
            // its own middle line, in three places, against all that stands about
            let ends = [-0.8, 0.0, 0.8].map(|k| add(*p, f, size[0] * k));
            if self.left.iter().map(|l| &l.stood).chain(&mine).any(|b| flat(b.at, *p) < far + b.half[0] + b.half[1] && ends.iter().any(|e| apart(*e, b) < size[1] + 0.5)) { return false }
            if seats.iter().any(|s| flat(*s, *p) < far + 6.0) { return false }
            // and nothing solid from end to end, over the height of a kerb and what a road rises
            let body = modes::row::Body { radius: size[1].max(0.3), height: size[2].max(2.0 * size[1].max(0.3)), step: 0.3 };
            let (a, b) = (add(*p, f, -size[0]), f.map(|v| v * 2.0 * size[0]));
            let lift = 0.35 + size[0] * 0.12;
            self.around(None, |w| w.sweep(a, b, &body, lift).is_none() && w.sweep(add(a, b, 1.0), b.map(|v| -v), &body, lift).is_none())
        })
    }
    /// What a pad's cross does when no game has it: up is another group of vehicles, down is the map, left and right the vehicle before and the next.
    pub fn cross(&mut self, i: usize) {
        if self.input.taken(["b12", "b13", "b14", "b15"][i]) { return }
        // (up goes on by itself while it is held, for a game's menu)
        match i { 0 if self.input.went_down("b12") => self.kind(false), 1 => self.input.map = true, 2 | 3 => self.next(i == 2), _ => {} }
    }
    /// the presses that change what is seen and nothing else
    fn say_and_show(&mut self) {
        if self.input.tapped("interface") { self.board.hidden = !self.board.hidden }
        if self.input.tapped("objList") { self.board.folded = !self.board.folded }
        if (self.input.tapped("lights") || self.input.tapped("airLights")) && self.fly.is_none() && (self.car.is_some() || self.rider.as_ref().is_some_and(|r| r.row.lamps.is_some())) {
            let on = self.lit() <= 0.05;
            self.lamps = Some((on, self.night() > 0.5));
            self.said.push(if on { "Lights on" } else { "Lights off" }.into())
        }
    }
    pub(crate) fn scheme(&mut self) {
        let (s, a) = self.rider.as_ref().map_or(("car", false), |r| (r.row.scheme.as_str(), r.afoot()));
        if self.input.scheme != s { self.input.scheme = s.into() }
        self.input.afoot = a;
        self.input.beast = self.fly.is_none() && self.rider.as_ref().is_some_and(|r| r.row.animal);
    }
    /// what they are in, for a person to read
    pub fn name(&self) -> &str { if self.fly.is_some() { return "Free camera: V goes back" } self.rider.as_ref().map(|r| r.row.name.as_str()).or(self.car_def.as_ref().map(|d| d.name.as_str())).unwrap_or("") }

    /// the player's own step, for everything that is not a car
    pub(crate) fn walk(&mut self, dt: f64) {
        let World { rider: Some(r), physics, site, steep, harm, .. } = self else { return };
        r.was = r.state;
        // where there is no ground yet they wait for it
        if r.row.medium != Medium::Air && site.as_ref().is_some_and(|s| { let [x, _, z] = r.state.at; s.ground(x, z).is_none() && !s.nothing(x, z) }) { return }
        let around = PhysicsAround { physics, land: &Bottomless(Ground(site.as_ref(), r.state.at[1]), r.row.medium == Medium::Air), skip: [r.collider, None] };
        if !r.moved { modes::step(&r.row, &mut r.state, &Intent { steep: *steep, dumps: true, ..r.want }, dt, &around, r.view == View::First) }
        r.carry(physics);
        // what it takes when it meets the ground or a wall is on the scale of a car's damage; one that has taken it all goes up as if a missile had it
        let took = if r.moved { 0.0 } else { r.state.strike * harm.0 };
        if took <= 0.0 || r.state.damage >= 1.0 { return }
        r.state.damage = (r.state.damage + took).min(1.0);
        if r.state.damage >= 1.0 { let (at, name) = (r.state.at, r.row.name.to_lowercase()); self.said.push(format!("The {name} is wrecked")); self.blast(at, WRECK); }
    }
    /// Something that stands about on its legs runs straight away from a place. False: this one does not.
    pub(crate) fn startle(&mut self, n: u32, from: V) -> bool {
        let Some(l) = self.left.iter_mut().find(|l| l.n == n && l.legs() && !l.busy()) else { return false };
        l.flee = Some((FLEES, (l.stood.at[0] - from[0]).atan2(from[2] - l.stood.at[2])));
        true
    }
    /// boats lie on the water, and what was got off long ago and far away goes
    pub(crate) fn idle(&mut self, dt: f64) {
        let at = self.here();
        let World { left, physics, site, wake, time, steep, .. } = self;
        for l in left.iter_mut() {
            let (Some((t, yaw)), Empty::Mode(m)) = (l.flee, &mut l.what) else { continue };
            let (row, s, t) = (&m.0, &mut m.1, t - dt);
            s.look = [yaw, 0.0];
            // (it slows down before it stands)
            modes::step(row, s, &Intent { fwd: if t > SLOWS { 1.0 } else { 0.0 }, boost: true, steep: *steep, ..Intent::default() }, dt, &PhysicsAround { physics, land: &Ground(site.as_ref(), s.at[1]), skip: [Some(l.collider), None] }, false);
            l.flee = (t > 0.0 || !s.grounded && t > -5.0).then_some((t, yaw));
            if l.flee.is_none() { (s.vel, s.speed, s.slide, s.effort) = ([0.0; 3], 0.0, 0.0, 0.0) }
            (l.stood.at, l.stood.yaw) = (s.at, s.yaw);
            if let Some(b) = l.body.and_then(|b| physics.bodies.get_mut(b)) { b.set_next_kinematic_position(Pose::from_parts(Vector::new(s.at[0] as f32, (s.at[1] + l.stood.height / 2.0) as f32, s.at[2] as f32), Rotation::from_rotation_y((FRAC_PI_2 - s.yaw) as f32))) }
        }
        let ground = Rocked(Ground(site.as_ref(), at[1]), wake, *time);
        for l in left.iter_mut().filter(|l| !l.busy()) { if let Empty::Mode(m) = &mut l.what { if let (Motion::Boat(b), true) = (&m.0.motion, flat(l.stood.at, at) < 250.0) {
            boat::lie_afloat(b, &mut m.1, dt, &PhysicsAround { physics, land: &ground, skip: [Some(l.collider), None] });
        } } }
        if left.iter().filter(|l| !l.kept).count() > KEEP {
            let far = left.iter().enumerate().filter(|(_, l)| !l.kept && flat(l.stood.at, at) > OUT_OF_SIGHT).min_by_key(|(_, l)| l.n).map(|(i, _)| i);
            if let Some(i) = far { let l = self.left.remove(i); self.scrap(l) }
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Near { Left(usize), Traffic(usize), Parked(crate::parked::Key) }

/// the nearest standing room to a place, for people who are not the player
pub fn room(w: &World, at: V) -> Option<V> { let row = w.library.row("walk").ok()?; w.around(None, |a| place::standing_room(&row, at, a, &|x, z| w.inside(x, z), 25.0)) }
