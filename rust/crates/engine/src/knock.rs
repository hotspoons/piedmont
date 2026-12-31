//! What stands about can be knocked over: `modes/knock.ts`, the half of `modes/rides.ts` that belongs to it, and
//! `vehicle/stoodcars.ts`. Whatever the player got off costs nothing while it stands: a box that nothing moves. Whoever is
//! about to be reached by something heavy, by a blast or by a burst of rounds has a weight of its own by then, goes where
//! the solver takes it, and is a box again once it lies still. An animal gets up. A boat falls back into the water and
//! rights itself.
use crate::{
    arms::{basis, Blast}, camera::add, car::{hypot3, turn, Quat, V}, modes::{air::axes, around::PhysicsAround, ease, place::{flat, Stood}, row::{Medium, Motion, Row}, Around, State},
    physics::Physics, rides::{Empty, Ground, Left}, World,
};
use piedmont_core::Long;
use rapier3d::prelude::*;

/// s ahead that a mover is looked for; m/s that lays something on its side for certain; m from the player: past this there may be no ground under it
const AHEAD: f64 = 0.12;
const TOPPLES: f64 = 4.0;
const HOLD: f64 = 150.0;
/// s an animal lies where it fell, and s it takes to get up
const DOWN: f64 = 2.6;
const UP: f64 = 0.9;
/// rad: leaning more than this it has fallen over
const FELL: f64 = 0.35;
/// m/s of rounds that are warm in it at which it is knocked over
const LOOSE: f64 = 24.0;

/// knocked: s it has been, s it has lain still, whether it has left its place, and how upright it was
#[derive(Clone, Copy, Debug, Default)]
struct Fall { t: f64, still: f64, moved: bool, turn: f64 }
/// an animal on its side: below 0 it lies there, then it gets up
#[derive(Clone, Copy, Debug)]
struct Rise { t: f64, pitch: f64, roll: f64, from: V, to: f64 }
/// `again`: s until what is moved by hand may hit it again; `drift`: a boat that was pushed, m/s
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct Knocked { fall: Option<Fall>, rise: Option<Rise>, again: f64, drift: [f64; 2], heat: f64 }
/// something heavy on the move; `r`: half its width; `long`: from its middle to its nose; `carried`: kg, where it is no body of
/// the solver's that pushes: what it runs into has to be told
struct Mover { at: V, vel: [f64; 2], r: f64, long: f64, carried: Option<f64> }

/// m from a point to an upright box, all three ways; 0 inside it
fn gap(p: V, b: &Stood) -> f64 {
    let (s, c, x, z) = (b.yaw.sin(), b.yaw.cos(), p[0] - b.at[0], p[2] - b.at[2]);
    let out = |v: f64, half: f64| (v.abs() - half).max(0.0);
    hypot3(out(x * s - z * c, b.half[0]), out(x * c + z * s, b.half[1]), out(p[1] - b.at[1] - b.height / 2.0, b.height / 2.0))
}
/// will this be on it within `ahead` seconds, its own nose counted?
fn reaches(m: &Mover, b: &Stood, ahead: f64) -> bool {
    let v = m.vel[0].long(m.vel[1]);
    if v < 0.3 || (m.at[1] - b.at[1]).abs() > b.height + 1.2 { return false }
    let go = m.long / v + ahead;
    let far = b.half[0] + v * go + m.r + 1.0;
    if (b.at[0] - m.at[0]).abs() > far || (b.at[2] - m.at[2]).abs() > far { return false }
    let n = (v * go / 0.4).ceil().max(2.0) as u32;
    (0..=n).any(|i| { let t = go * f64::from(i) / f64::from(n); gap([m.at[0] + m.vel[0] * t, m.at[1].clamp(b.at[1], b.at[1] + b.height), m.at[2] + m.vel[1] * t], b) < m.r + 0.2 })
}
/// what a blast there gives it, m/s, by how near its side is
fn blown(at: V, s: &Stood, b: &Blast, kg: f64) -> Option<(V, f64)> {
    let k = 1.0 - gap(at, s) / b.reach.max(0.1);
    if k <= 0.0 { return None }
    let d = [s.at[0] - at[0], s.at[1] + s.height / 2.0 - at[1], s.at[2] - at[2]];
    let l = hypot3(d[0], d[1], d[2]);
    let u = if l < 1e-3 { [0.0, 1.0, 0.0] } else { [d[0] / l, d[1] / l + b.lift, d[2] / l] };
    let (n, f) = (hypot3(u[0], u[1], u[2]).max(1e-9), b.push * crate::arms::share(kg) * k);
    Some((u.map(|v| v / n * f), f))
}
/// a body's turn as yaw, pitch and roll: its nose is its x, its right side its z
fn attitude([x, y, z, w]: Quat) -> [f64; 3] {
    let f = [1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + w * z), 2.0 * (x * z - w * y)];
    [f[0].atan2(-f[2]), f[1].clamp(-1.0, 1.0).asin(), (-2.0 * (y * z - w * x)).atan2(1.0 - 2.0 * (x * x + z * z))]
}
fn vec(v: V) -> Vector { Vector::new(v[0] as f32, v[1] as f32, v[2] as f32) }
fn of(v: Vector) -> V { [v.x, v.y, v.z].map(f64::from) }
fn posed(at: V, [yaw, pitch, roll]: [f64; 3]) -> Pose { let [f, r, u] = axes(yaw, pitch, roll); let q = basis(f, u, r); Pose::from_parts(vec(at), Rotation::from_xyzw(q[0] as f32, q[1] as f32, q[2] as f32, q[3] as f32)) }
/// half of what turns about its middle and not about its feet, as it is drawn
fn mid(row: &Row) -> f64 { if row.medium == Medium::Air { row.body.height * 0.5 } else { 0.0 } }
fn fell(s: &State) -> bool { s.pitch.abs() > FELL || s.roll.abs() > FELL }

impl Left {
    /// it falls, lies there or gets up: nobody else moves it meanwhile
    pub fn busy(&self) -> bool { self.down.fall.is_some() || self.down.rise.is_some() }
    /// it lies on its side
    pub fn lies(&self) -> bool { matches!(&self.what, Empty::Mode(m) if fell(&m.1)) }
    /// whoever gets on stands it up first
    pub(crate) fn stood_up(&self, mut s: State) -> State {
        if self.busy() || fell(&s) { (s.at, s.pitch, s.roll, s.vel) = (self.stood.at, 0.0, 0.0, [0.0; 3]) }
        s
    }
    /// Its box where it stands: upright, whatever stand it leans on; and as it lies, if it fell.
    fn settle(&self, p: &mut Physics) {
        let (Empty::Mode(m), Some(b)) = (&self.what, self.body) else { return };
        let (row, s, h) = (&m.0, &m.1, self.stood.height / 2.0);
        let pose = if fell(s) {
            let ([_, _, u], k) = (axes(s.yaw, s.pitch, s.roll), mid(row));
            posed([s.at[0] + u[0] * (h - k), s.at[1] + k + u[1] * (h - k), s.at[2] + u[2] * (h - k)], [s.yaw, s.pitch, s.roll])
        } else { posed(add(self.stood.at, [0.0, h, 0.0], 1.0), [self.stood.yaw, 0.0, 0.0]) };
        if let Some(b) = p.bodies.get_mut(b) { b.set_position(pose, true) }
        p.show(self.collider)
    }
    /// it has a weight from now on
    fn rouse(&mut self, p: &mut Physics) {
        let Empty::Mode(m) = &self.what else { return };
        if self.down.fall.is_some() { return }
        let kg = m.0.mass as f32;
        self.settle(p);
        if let Some(b) = self.body.and_then(|b| p.bodies.get_mut(b)) { b.set_body_type(RigidBodyType::Dynamic, true); b.set_angular_damping(3.0); b.set_linear_damping(0.8) }
        // (a shunt: steel hardly bounces off steel)
        if let Some(c) = p.colliders.get_mut(self.collider) { c.set_mass(kg); c.set_restitution(0.15); c.set_friction(0.9) }
        (self.down.rise, self.down.fall, self.flee) = (None, Some(Fall::default()), None);
    }
    fn rest(&mut self, p: &mut Physics) {
        if let Some(b) = self.body.and_then(|b| p.bodies.get_mut(b)) { b.set_linvel(Vector::ZERO, false); b.set_angvel(Vector::ZERO, false); b.set_body_type(RigidBodyType::KinematicPositionBased, true) }
        if let Some(c) = p.colliders.get_mut(self.collider) { c.set_restitution(0.3); c.set_friction(0.6) }
        self.down.fall = None
    }
    /// hard enough to turn over
    fn tumble(&self, p: &mut Physics) { if let Some(b) = self.body.and_then(|b| p.bodies.get_mut(b)) { b.set_angular_damping(0.6); b.set_linear_damping(0.05) } if let Some(c) = p.colliders.get_mut(self.collider) { c.set_restitution(0.3) } }
}

impl World {
    /// is there ground that something can fall on?
    fn bed(&self, at: V) -> bool { self.site.is_none() || self.terrain.has(at[0], at[2]) }
    /// m/s given to something that stands about, from outside the solver
    fn push(&mut self, i: usize, v: V) {
        let bed = self.bed(self.left[i].stood.at);
        let World { left, physics, .. } = self;
        let l = &mut left[i];
        let how = hypot3(v[0], v[1], v[2]);
        let Empty::Mode(m) = &l.what else {
            let n = l.n;
            l.down.again = 0.4;
            if bed { self.loosen(n, v, if how > TOPPLES { (how * 0.35).min(4.0) } else { 0.0 }); }
            return
        };
        let wet = m.0.medium == Medium::Water;
        if wet && how < TOPPLES * 1.5 && l.down.fall.is_none() { l.down.drift = [l.down.drift[0] + v[0], l.down.drift[1] + v[2]]; return }
        if !bed && !wet { return }
        l.rouse(physics);
        if how > TOPPLES { l.tumble(physics) }
        // (one that is only nudged slides on its feet: what is tall and narrow would trip over them)
        else if let Some(c) = physics.colliders.get_mut(l.collider) { c.set_friction((1.2 * l.stood.half[1] / l.stood.height).min(0.9) as f32) }
        l.down.again = 0.4;
        let Some(b) = l.body.and_then(|b| physics.bodies.get_mut(b)) else { return };
        b.set_linvel(b.linvel() + vec(v), true);
        // (by its number: the same blast throws the same thing the same way)
        let (h, spin) = (l.n.wrapping_mul(2_654_435_761), (how * 0.45).min(5.0));
        b.set_angvel(vec([3, 11, 19].map(|s| (f64::from(h >> s & 255) / 255.0 - 0.5) * spin)), true)
    }
    /// a blast, for what stands about on no wheels of a car's: how many it reached, by their bodies
    pub(crate) fn topple(&mut self, at: V, b: &Blast) -> Vec<RigidBodyHandle> {
        let all: Vec<(usize, V)> = self.left.iter().enumerate().filter(|(_, l)| l.down.fall.is_none()).filter_map(|(i, l)| { let Empty::Mode(m) = &l.what else { return None }; Some((i, blown(at, &l.stood, b, m.0.mass).filter(|b| b.1 > 1.0)?.0)) }).collect();
        all.into_iter().filter_map(|(i, v)| { self.push(i, v); self.left[i].body }).collect()
    }
    /// A round landed in something that stands about: one rocks it, a burst knocks it over. False: it is none of those.
    pub(crate) fn shot_at(&mut self, c: ColliderHandle, dir: V, push: f64) -> bool {
        let Some(i) = self.left.iter().position(|l| l.solid() == c) else { return false };
        let l = &mut self.left[i];
        let (k, up) = match &l.what { Empty::Mode(m) => ((1500.0 / m.0.mass.max(1.0)).sqrt().min(3.0), 0.3), Empty::Car(_) => (1.0, 0.2) };
        l.down.heat += push * k;
        let f = push * k * if l.down.heat >= LOOSE { 1.0 } else { 0.2 };
        self.push(i, [dir[0] * f, dir[1] * f + f * up, dir[2] * f]);
        true
    }
    /// everything heavy that is under way near what stands about
    fn heavies(&self) -> Vec<Mover> {
        let mut out = vec![];
        let own = |b: &RigidBody, long: f64, r: f64| { let v = b.linvel(); Mover { at: of(b.translation()), vel: [f64::from(v.x), f64::from(v.z)], r, long, carried: None } };
        if let Some(c) = &self.car { out.push(own(&self.physics.bodies[c.body], c.spec.half_length, 1.0)) }
        if let Some(r) = self.rider.as_ref().filter(|r| r.row.mass > 150.0) { out.push(Mover { at: add(r.state.at, [0.0, 0.6, 0.0], 1.0), vel: [r.state.vel[0], r.state.vel[2]], r: r.row.body.radius, long: r.row.board.as_ref().map_or(1.2, |b| b.size[0]), carried: Some(r.row.mass) }) }
        for f in &self.arms.flung { if let Some(b) = self.physics.bodies.get(f.body).filter(|b| !b.is_sleeping()) { out.push(own(b, f.half[0], 1.0)) } }
        for l in self.standing.loose.values() { if let Some(b) = l.body().and_then(|b| self.physics.bodies.get(b)).filter(|b| !b.is_sleeping()) { out.push(own(b, l.car.half()[0], 1.0)) } }
        if let (Some(t), Some(s)) = (&self.traffic, &self.site) {
            for (i, c) in t.t.d.cars.iter().enumerate() {
                if c.out || c.v.abs() < 0.3 || !self.left.iter().any(|l| (l.stood.at[0] - c.x).abs() < 30.0 && (l.stood.at[2] + c.y).abs() < 30.0) { continue }
                let q = t.seat(i, s);
                if q.seen { out.push(Mover { at: add(q.at, [0.0, 0.6, 0.0], 1.0), vel: [q.yaw.cos() * c.v, q.yaw.sin() * c.v], r: 1.6, long: 2.4, carried: None }) }
            }
        }
        out.retain(|m| m.vel[0].long(m.vel[1]) >= 0.3);
        out
    }
    /// something heavy on its way: the solver has them meet, or it is told what it was given by what is not the solver's
    fn meet(&mut self, i: usize, m: &Mover) {
        let l = &self.left[i];
        let loose = match &l.what { Empty::Car(_) => self.arms.rolls(l.n), Empty::Mode(_) => l.down.fall.is_some() };
        if loose && (m.carried.is_none() || l.down.again > 0.0) || !reaches(m, &l.stood, AHEAD) { return }
        let (kg, wet) = match &l.what { Empty::Car(c) => (c.0.spec.mass, false), Empty::Mode(m) => (m.0.mass, m.0.medium == Medium::Water) };
        let v = m.vel[0].long(m.vel[1]);
        if let Some(by) = m.carried {
            let k = by / (by + kg) * 1.2;
            return self.push(i, [m.vel[0] * k, if matches!(l.what, Empty::Car(_)) { 0.0 } else { v * k * 0.12 }, m.vel[1] * k])
        }
        if wet && v <= TOPPLES || !wet && !self.bed(l.stood.at) { return }
        let n = l.n;
        if let Empty::Car(_) = &l.what { self.loosen(n, [0.0; 3], 0.0); } else { let World { left, physics, .. } = self; left[i].rouse(physics) }
    }
    /// what stands about, once a step
    pub(crate) fn knocked(&mut self, dt: f64) {
        if self.left.is_empty() { return }
        let here = self.here();
        let movers = self.heavies();
        for i in 0..self.left.len() {
            let l = &mut self.left[i];
            l.down.heat *= (-dt * 2.0).exp();
            l.down.again -= dt;
            let near = flat(l.stood.at, here);
            if near < HOLD { for m in &movers { self.meet(i, m) } }
            let d = &self.left[i].down;
            if d.fall.is_some() { self.falling(i, dt, near) } else if d.rise.is_some() { self.rising(i, dt) } else if d.drift != [0.0; 2] { self.drifts(i, dt) }
        }
    }
    /// the solver has it: where it is now, until it lies still
    fn falling(&mut self, i: usize, dt: f64, near: f64) {
        let bed = self.bed(self.left[i].stood.at);
        let World { left, physics: p, site, .. } = self;
        let l = &mut left[i];
        let (Some(mut f), Some(h)) = (l.down.fall, l.body) else { return };
        let Some(b) = p.bodies.get(h) else { l.down.fall = None; return };
        let (r, c, v) = (b.rotation(), of(b.translation()), of(b.linvel()));
        let q = [r.x, r.y, r.z, r.w].map(f64::from);
        let (a, u) = (attitude(q), turn(q, [0.0, 1.0, 0.0]));
        let (hx, hy, hz) = (l.stood.half[0], l.stood.height / 2.0, l.stood.half[1]);
        let foot = add(c, u, -hy);
        f.t += dt;
        let off = add(foot, l.stood.at, -1.0);
        if !f.moved && hypot3(off[0], off[1], off[2]) < 0.06 && a[1].abs() + a[2].abs() < 0.06 {
            // missed
            l.down.fall = Some(f);
            if f.t > 1.0 { l.rest(p); l.settle(p) }
            return
        }
        f.moved = true;
        let sp = hypot3(v[0], v[1], v[2]);
        let turns = (u[1] - f.turn).abs() / dt;
        f.turn = u[1];
        l.down.fall = Some(f);
        if sp > TOPPLES { l.tumble(p) }
        // the upright box round it as it lies: under its middle, at its lowest
        let (ahead, right) = (turn(q, [1.0, 0.0, 0.0]), turn(q, [0.0, 0.0, 1.0]));
        l.stood.at = [c[0], c[1] - u[1].abs() * hy - ahead[1].abs() * hx - right[1].abs() * hz, c[2]];
        l.stood.yaw = a[0];
        let Empty::Mode(m) = &mut l.what else { return };
        let (row, s) = (&m.0, &mut m.1);
        let k = mid(row);
        ([s.yaw, s.pitch, s.roll], s.heading, s.look) = (a, a[0], [a[0], 0.0]);
        s.at = [foot[0] + u[0] * k, foot[1] + (u[1] - 1.0) * k, foot[2] + u[2] * k];
        let ground = Ground(site.as_ref(), l.stood.at[1]);
        let around = PhysicsAround { physics: p, land: &ground, skip: [Some(l.collider), None] };
        let water = if row.medium == Medium::Water { around.water(l.stood.at[0], l.stood.at[2]) } else { None };
        f.still = if sp < 0.25 && turns < 0.15 { f.still + dt } else { 0.0 };
        l.down.fall = Some(f);
        let mut splash = false;
        if let Some(w) = water.filter(|w| f.t > 0.25 && v[1] <= 0.5 && l.stood.at[1] < w.y) {
            l.down.drift = [v[0] * 0.5, v[2] * 0.5];
            s.at = [l.stood.at[0], l.stood.at[1].min(w.y), l.stood.at[2]];
            splash = true
        }
        if !splash && f.still < 0.5 && f.t < 25.0 && near < HOLD && (water.is_some() || bed) { return }
        // it has come to rest, or there is nothing left to rest on
        if water.is_some() { l.stood.at = s.at; l.rest(p); l.settle(p); return }
        let floor = around.support(l.stood.at[0], l.stood.at[2], l.stood.at[1] + l.stood.height + 0.5).unwrap_or(l.stood.at[1]);
        if matches!(row.motion, Motion::Legs(_)) || (l.stood.at[1] - floor).abs() > 1.5 || near >= HOLD { l.down.rise = Some(Rise { t: if fell(s) { -DOWN } else { UP * 0.6 }, pitch: s.pitch, roll: s.roll, from: s.at, to: floor }) }
        l.rest(p);
    }
    /// an animal gets to its feet
    fn rising(&mut self, i: usize, dt: f64) {
        let World { left, physics, .. } = self;
        let l = &mut left[i];
        let (Some(r), Empty::Mode(m)) = (&mut l.down.rise, &mut l.what) else { return };
        r.t += dt;
        if r.t < 0.0 { return }
        let x = (r.t / UP).min(1.0);
        let (k, s) = (x * x * (3.0 - 2.0 * x), &mut m.1);
        (s.pitch, s.roll) = (r.pitch * (1.0 - k), r.roll * (1.0 - k));
        let to = [l.stood.at[0], r.to, l.stood.at[2]];
        s.at = [0, 1, 2].map(|i| r.from[i] + (to[i] - r.from[i]) * k);
        if x < 1.0 { return }
        l.stood.at = s.at;
        l.down.rise = None;
        l.settle(physics)
    }
    /// pushed, a boat slides off and the water stops it; not on to the land
    fn drifts(&mut self, i: usize, dt: f64) {
        let World { left, physics, site, .. } = self;
        let l = &mut left[i];
        let (d, Empty::Mode(m)) = (l.down.drift, &mut l.what) else { return };
        let n = d[0].long(d[1]);
        let (x, z) = (m.1.at[0] + d[0] * dt, m.1.at[2] + d[1] * dt);
        let ground = Ground(site.as_ref(), m.1.at[1]);
        let around = PhysicsAround { physics, land: &ground, skip: [Some(l.collider), None] };
        if n < 0.05 || around.water(x + d[0] / n * l.stood.half[0], z + d[1] / n * l.stood.half[0]).is_none() { l.down.drift = [0.0; 2]; return }
        (m.1.at[0], m.1.at[2], l.stood.at[0], l.stood.at[2]) = (x, z, x, z);
        l.down.drift = d.map(|v| v * (1.0 - ease(0.9, dt)));
        l.settle(physics)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_turn_and_back() {
        for a in [[0.4, 0.2, -0.6], [-2.4, -1.1, 1.2], [3.0, 0.0, 0.1]] {
            let r = posed([0.0; 3], a).rotation;
            let b = attitude([r.x, r.y, r.z, r.w].map(f64::from));
            for i in 0..3 { assert!((a[i] - b[i]).abs() < 1e-5, "{a:?} {b:?}") }
        }
    }
    #[test]
    fn who_is_about_to_be_reached() {
        let b = Stood { at: [10.0, 0.0, 0.0], yaw: 0.0, half: [1.2, 0.4], height: 1.6 };
        let m = |x: f64, z: f64, v: f64| Mover { at: [x, 0.6, z], vel: [v, 0.0], r: 1.0, long: 2.2, carried: None };
        assert!(reaches(&m(5.0, 0.0, 15.0), &b, AHEAD) && !reaches(&m(-5.0, 0.0, 15.0), &b, AHEAD) && !reaches(&m(5.0, 3.0, 15.0), &b, AHEAD) && !reaches(&m(15.0, 0.0, 15.0), &b, AHEAD));
        // one that stands beside it is not
        assert!(!reaches(&m(8.0, 0.0, 0.0), &b, AHEAD));
        let (v, f) = blown([8.0, 0.0, 0.0], &b, &Blast { push: 30.0, lift: 1.1, ..Blast::default() }, 1500.0).unwrap();
        assert!(v[0] > 5.0 && v[1] > 5.0 && f > 20.0 && blown([30.0, 0.0, 0.0], &b, &Blast { push: 30.0, lift: 1.1, ..Blast::default() }, 1500.0).is_none(), "{v:?} {f}");
    }
}
