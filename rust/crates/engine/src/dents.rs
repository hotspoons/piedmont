//! Dents: the panel moves where it was hit, deeper with every knock (`visuals/dents.ts` and the engine's `Deformable`).
//! The web game moves the corners of a copy of the car. Here every car keeps how deep it is pressed in at sixteen places,
//! and the card moves the corners of the one shape they all share (shaders/dent.wgsl). What is solid stays the box it was.
use crate::{car::V, physics::Physics, World};
use rapier3d::prelude::*;
use std::collections::HashMap;

/// m for each N s: 10 m/s that 1400 kg lose make a dent of a quarter of a metre
const DEEP: f64 = 1.8e-5;
/// m: no panel moves further
pub const MOST: f64 = 0.35;
/// N s: a kerb and a hedge dent nothing; and nor does what lies on something, by its weight: so many m/s of it
const LEAST: f64 = 800.0;
const LIES: f64 = 0.4;
/// Where they are, in halves of the car from its middle (ahead, up, right): three across the front, three across the back,
/// three along the left and along the right from the front on, two on the roof, the bonnet and the boot. dent.wgsl has the same.
/// None is on the floor, which nobody sees.
const PLACES: [V; 16] = [
    [1.0, -0.1, -0.6], [1.0, -0.1, 0.0], [1.0, -0.1, 0.6], [-1.0, -0.1, -0.6], [-1.0, -0.1, 0.0], [-1.0, -0.1, 0.6],
    [0.6, -0.1, -1.0], [0.0, -0.1, -1.0], [-0.6, -0.1, -1.0], [0.6, -0.1, 1.0], [0.0, -0.1, 1.0], [-0.6, -0.1, 1.0],
    [0.1, 1.0, 0.0], [-0.4, 1.0, 0.0], [0.72, 0.35, 0.0], [-0.82, 0.4, 0.0],
];
/// from this one on they face up
const UP: usize = 12;
/// how deep each car is pressed in at each of the places, m, by its body
/// `much`: `Crash::deep`
pub struct Dents { all: HashMap<RigidBodyHandle, [f32; 16]>, steps: u32, much: f64 }
impl Default for Dents { fn default() -> Self { Dents { all: HashMap::new(), steps: 0, much: 1.0 } } }

/// a place in the world in halves of the body from its middle, no further out than its skin; and those halves, m
fn within(p: &Physics, body: RigidBodyHandle, at: V) -> Option<(V, V)> {
    let b = p.bodies.get(body)?;
    let c = p.colliders.get(*b.colliders().first()?)?;
    let q = *b.position() * c.position_wrt_parent().copied().unwrap_or(Pose::IDENTITY);
    let (l, a) = (q.inverse_transform_point(Vector::new(at[0] as f32, at[1] as f32, at[2] as f32)), c.shape().compute_local_aabb());
    let (m, h) = (a.center(), a.half_extents());
    let h = [h.x, h.y, h.z].map(f64::from);
    let o = [l.x - m.x, l.y - m.y, l.z - m.z].map(f64::from);
    if !o.iter().all(|v| v.is_finite()) || h.iter().any(|v| *v < 0.05) { return None }
    let u = [0, 1, 2].map(|i| o[i] / h[i]);
    // (what is further out is drawn in towards the middle, so that it keeps its side)
    let far = u.iter().fold(1.0f64, |a, v| a.max(v.abs()));
    Some((u.map(|v| v / far), h))
}
impl Dents {
    /// presses a car in at a place in the world, `deep` m where it is deepest
    pub(crate) fn press(&mut self, p: &Physics, body: RigidBodyHandle, at: V, deep: f64) {
        let deep = deep * self.much;
        let Some((u, h)) = within(p, body, at).filter(|_| deep > 1e-3) else { return };
        let off = PLACES.map(|c| (0..3).map(|i| ((u[i] - c[i]) * h[i]).powi(2)).sum::<f64>().sqrt());
        // (From below nothing takes the blow for the floor: a side gives as far as it is near the floor's edge, and what faces up not at all.)
        let floor = u[1] < 0.0 && -u[1] >= u[0].abs().max(u[2].abs());
        let edge = if floor { ((u[0].abs().max(u[2].abs()) - 0.6) / 0.4).clamp(0.0, 1.0) } else { 1.0 };
        let near = off.iter().copied().fold(f64::MAX, f64::min) * edge;
        for (d, off) in self.all.entry(body).or_insert([0.0; 16]).iter_mut().zip(off).take(if floor { UP } else { 16 }) {
            let k = ((near + 0.35) / (off + 0.35)).powi(2);
            if k > 0.12 { *d = (f64::from(*d) + deep * k).min(MOST) as f32 }
        }
    }
    /// straight again: R, on the web too
    pub(crate) fn mend(&mut self, body: RigidBodyHandle) { self.all.remove(&body); }
    /// the same car goes by another body from now on
    pub(crate) fn hand(&mut self, was: Option<RigidBodyHandle>, now: RigidBodyHandle) { if let Some(d) = was.and_then(|b| self.all.remove(&b)) { self.all.insert(now, d); } }
    /// Its body goes, and the car does not: how it is dented is for whoever keeps a record of it (`Loose`, `Roads`), and comes back with its next body.
    pub(crate) fn take(&mut self, body: RigidBodyHandle) -> Option<[f32; 16]> { self.all.remove(&body) }
    pub(crate) fn give(&mut self, body: RigidBodyHandle, d: Option<[f32; 16]>) { if let Some(d) = d { self.all.insert(body, d); } }
    /// after the world's step: what hit what
    fn step(&mut self, p: &Physics) {
        for i in p.impacts.iter().filter(|i| i.impulse >= LEAST) { self.hit(p, [i.a, i.b], i.impulse, i.spot) }
        self.steps += 1;
        if self.steps % 240 == 0 { self.all.retain(|b, _| p.bodies.contains(*b)) }
    }
    pub(crate) fn hit(&mut self, p: &Physics, who: [ColliderHandle; 2], impulse: f64, at: V) {
        // (the ground dents nothing, as it does no damage)
        if who.iter().any(|c| p.colliders.get(*c).is_none_or(|c| c.collision_groups().memberships.bits() == 1 << crate::physics::Layer::Terrain as u32)) { return }
        for c in who {
            let Some(c) = p.colliders.get(c).filter(|c| c.collision_groups().memberships.bits() == 1 << crate::physics::Layer::Vehicle as u32) else { continue };
            let Some((h, b)) = c.parent().and_then(|h| Some((h, p.bodies.get(h)?))) else { continue };
            // (a car of the traffic is moved by hand and weighs nothing)
            let kg = if b.is_dynamic() { f64::from(b.mass()) } else { 1400.0 };
            if impulse >= LEAST.max(kg * LIES) { self.press(p, h, at, (impulse - LEAST) * DEEP) }
        }
    }
    pub fn of(&self, body: RigidBodyHandle) -> Option<&[f32; 16]> { self.all.get(&body) }
}
/// as the card has them: four bits each, a fifteenth of the deepest
pub fn packed(d: &[f32; 16]) -> [u8; 8] { std::array::from_fn(|i| { let b = |v: f32| (f64::from(v) / MOST * 15.0).round().clamp(0.0, 15.0) as u8; b(d[i * 2]) | b(d[i * 2 + 1]) << 4 }) }
impl World {
    pub(crate) fn dent(&mut self) { let World { physics, arms, solid, .. } = self; arms.dents.much = solid.wreck.numbers.deep; arms.dents.step(physics) }
    /// how a car is dented, by its body, as the card has it; nothing: it is as it was made
    pub fn dents(&self, body: RigidBodyHandle) -> [u8; 8] { self.arms.dents.of(body).map_or([0; 8], packed) }
    /// the same of car `i` of the traffic, and of one that was run into, also where they are too far off to be solid
    pub fn dents_driven(&self, i: usize) -> [u8; 8] { self.traffic.as_ref().and_then(|t| match t.body(i) { Some(b) => self.arms.dents.of(b), None => t.dents.get(&i) }).map_or([0; 8], packed) }
    pub fn dents_lying(&self, l: &crate::parked::Loose) -> [u8; 8] { match l.body() { Some(b) => self.arms.dents.of(b), None => l.dents.as_ref() }.map_or([0; 8], packed) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::physics::Layer;
    fn car(p: &mut Physics, at: [f32; 3], turned: f32) -> RigidBodyHandle {
        let b = p.bodies.insert(RigidBodyBuilder::dynamic().translation(Vector::new(at[0], at[1], at[2])).rotation(Vector::new(0.0, turned, 0.0)));
        p.colliders.insert_with_parent(Physics::describe(ColliderBuilder::cuboid(2.2, 0.7, 0.9).mass(1400.0), Layer::Vehicle, true), b, &mut p.bodies);
        b
    }
    #[test]
    fn it_is_dented_where_it_was_hit_and_deeper_each_time() {
        let mut p = Physics::default();
        // it looks south
        let b = car(&mut p, [10.0, 1.0, 5.0], -std::f32::consts::FRAC_PI_2);
        let mut d = Dents::default();
        // the right corner of its front: south of it, and west
        d.press(&p, b, [9.4, 0.9, 7.3], 0.1);
        let one = *d.of(b).unwrap();
        assert!((one[2] - 0.1).abs() < 0.03 && one[2] > one[1] && one[1] >= one[0] && one[1] > 0.0 && one[3..6].iter().all(|v| *v == 0.0), "{one:?}");
        d.press(&p, b, [9.4, 0.9, 7.3], 0.1);
        assert!(d.of(b).unwrap()[2] > one[2] * 1.9);
        for _ in 0..20 { d.press(&p, b, [9.4, 0.9, 7.3], 0.1) }
        assert!(d.of(b).unwrap().iter().all(|v| f64::from(*v) <= MOST + 1e-6));
        assert_eq!(packed(d.of(b).unwrap())[1] & 15, 15);
        d.mend(b);
        assert!(d.of(b).is_none());
    }
    /// There is no place on the floor: what comes from below is not seen on the roof, the bonnet and the boot, whichever way up the car lies.
    #[test]
    fn a_blow_under_the_floor_leaves_roof_and_bonnet_alone() {
        for over in [false, true] {
            let s = if over { -1.0 } else { 1.0 };
            for (x, z) in [(0.0, 0.0), (1.0, 0.3), (-1.5, -0.4), (2.0, 0.0), (0.3, 0.8), (2.1, 0.85)] {
                let mut p = Physics::default();
                let b = car(&mut p, [0.0, 5.0, 0.0], 0.0);
                if over { p.bodies[b].set_rotation(Rotation::from_rotation_x(std::f32::consts::PI), true) }
                for deep in [0.0, 3.0] {
                    let mut d = Dents::default();
                    for _ in 0..5 { d.press(&p, b, [x * (1.0 + deep), 5.0 - s * 0.7 * (1.0 + deep), z * (1.0 + deep)], 0.3) }
                    assert!(d.of(b).is_none_or(|d| d[12..].iter().all(|v| *v == 0.0)), "from below at {x} {z}, over: {over}: {:?}", d.of(b));
                }
                // (and from above it is the roof as before)
                let mut d = Dents::default();
                d.press(&p, b, [0.0, 5.0 + s * 0.7, 0.0], 0.1);
                assert!(d.of(b).unwrap()[12] > 0.09);
            }
        }
        // in the middle of the floor nothing is seen at all, and at its edge the side that is near gives
        let mut p = Physics::default();
        let b = car(&mut p, [0.0, 5.0, 0.0], 0.0);
        let mut d = Dents::default();
        d.press(&p, b, [0.0, 4.3, 0.0], 0.3);
        assert!(d.of(b).is_none_or(|d| d.iter().all(|v| *v == 0.0)), "{:?}", d.of(b));
        d.press(&p, b, [0.0, 4.3, 0.88], 0.3);
        assert!(d.of(b).unwrap()[10] > 0.15, "{:?}", d.of(b));
    }
    #[test]
    fn a_wall_dents_the_front_that_met_it_and_a_car_that_lies_is_not_dented() {
        let mut p = Physics::default();
        p.fixed([0.0; 3], Physics::describe(ColliderBuilder::cuboid(100.0, 0.1, 100.0).friction(0.2), Layer::Terrain, false));
        p.fixed([12.0, 3.0, 0.0], Physics::describe(ColliderBuilder::cuboid(0.5, 3.0, 20.0), Layer::Structure, false));
        let (b, still) = (car(&mut p, [0.0, 0.801, 0.0], 0.0), car(&mut p, [-20.0, 0.801, 0.0], 0.0));
        let top = car(&mut p, [-20.0, 2.251, 0.0], 0.0);
        p.bodies[b].set_linvel(Vector::new(15.0, 0.0, 0.0), true);
        let mut d = Dents::default();
        for _ in 0..400 { p.step(); d.step(&p) }
        let f = d.of(b).expect("no dent");
        let front = f[..3].iter().copied().fold(0.0, f32::max);
        assert!(front > 0.12 && f[3..6].iter().all(|v| *v < 0.05), "{f:?}");
        for b in [still, top] { assert!(d.of(b).is_none_or(|d| d.iter().all(|v| *v < 0.015)), "{:?}", d.of(b)) }
        p.remove(b);
        for _ in 0..240 { d.step(&p) }
        assert!(d.of(b).is_none());
    }
}
