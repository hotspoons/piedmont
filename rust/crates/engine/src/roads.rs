//! The traffic of `piedmont-core` on a map: thirty steps a second as in the game, on the ground, solid near the player.
use crate::{physics::{Layer, Physics}, site::Site};
use piedmont_core::{drivers::StepOpts, hooks::Host, net::Network, traffic::Traffic};
use rapier3d::prelude::*;

const DT: f64 = 1.0 / 30.0;
/// m from the player within which a car can be hit
const SOLID: f64 = 70.0;
/// one car to be drawn: where it stands, the turn of its nose from east (growing south), how steep, and which model
#[derive(Clone, Copy, Debug, Default)]
pub struct Seat { pub at: [f64; 3], pub yaw: f64, pub pitch: f64, pub model: usize, pub seen: bool }
/// the player, as the drivers see somebody in the road
#[derive(Clone, Copy)]
pub struct Obstacle { pub x: f64, pub z: f64, pub vx: f64, pub vz: f64, pub length: f64 }

pub struct Roads {
    pub t: Traffic, was: Vec<(f64, f64, f64)>, left: f64,
    /// half length, height and width of each model, m
    pub models: Vec<[f64; 3]>,
    bodies: std::collections::BTreeMap<usize, RigidBodyHandle>,
}
impl Roads {
    pub fn new(net: Network, seed: u32, n: usize, models: Vec<[f64; 3]>) -> Self {
        let t = Traffic::new(net, seed, n);
        let was = t.d.cars.iter().map(|c| (c.x, c.y, c.yaw)).collect();
        Roads { t, was, left: 0.0, models, bodies: Default::default() }
    }
    pub fn len(&self) -> usize { self.t.d.cars.len() }
    pub fn is_empty(&self) -> bool { self.len() == 0 }
    pub fn step(&mut self, dt: f64, player: Option<Obstacle>, host: &mut dyn Host) {
        self.left += dt;
        while self.left >= DT - 1e-9 {
            self.left -= DT;
            for (w, c) in self.was.iter_mut().zip(&self.t.d.cars) { *w = (c.x, c.y, c.yaw) }
            // `ahead` in trafficlayer.ts; its y is north
            let see = |x: f64, y: f64, yaw: f64, speed: f64| {
                let p = player?;
                let (dx, dy, s, c) = (p.x - x, -p.z - y, yaw.sin(), yaw.cos());
                if dx * dx + dy * dy > 90.0 * 90.0 { return None }
                let along = dx * c + dy * s;
                if along <= 0.0 || (-dx * s + dy * c).abs() > 3.6 * 0.75 { return None }
                Some(((along - p.length / 2.0 - 2.2).max(0.0), speed - (p.vx * c - p.vz * s)))
            };
            self.t.step(DT, &StepOpts { in_range: None, obstacle: Some(&see), people: &[], blind: false }, host);
        }
    }
    /// where a car is between its last two steps
    pub fn seat(&self, i: usize, site: &Site) -> Seat {
        let (c, w) = (&self.t.d.cars[i], self.was[i]);
        let k = (self.left / DT).clamp(0.0, 1.0);
        let mut d = c.yaw - w.2;
        d -= (d / std::f64::consts::TAU).round() * std::f64::consts::TAU;
        // one that was put somewhere else did not drive there
        let k = if (c.x - w.0).hypot(c.y - w.1) > 8.0 { 1.0 } else { k };
        let (x, z, yaw, model) = (w.0 + (c.x - w.0) * k, -(w.1 + (c.y - w.1) * k), -(w.2 + d * k), i % self.models.len().max(1));
        let half = self.models.get(model).map_or(2.2, |m| m[0]) * 0.6;
        let (dx, dz) = (yaw.cos() * half, yaw.sin() * half);
        let (Some(a), Some(b)) = (site.ground(x + dx, z + dz), site.ground(x - dx, z - dz)) else { return Seat::default() };
        Seat { at: [x, (a + b) / 2.0, z], yaw, pitch: ((a - b) / (2.0 * half)).atan(), model, seen: !c.out }
    }
    /// the nearest car whose side is within `reach` of somebody and that goes no faster than `most`
    pub fn within(&self, site: &Site, at: [f64; 3], reach: f64, most: f64) -> Option<(usize, f64)> {
        let mut best: Option<(usize, f64)> = None;
        for (i, c) in self.t.d.cars.iter().enumerate() {
            if c.out || c.v.abs() > most || (c.x - at[0]).abs() > 9.0 || (-c.y - at[2]).abs() > 9.0 { continue }
            let s = self.seat(i, site);
            let m = self.models.get(s.model).copied().unwrap_or([2.2, 0.7, 0.9]);
            let (dx, dz, sn, cs) = (at[0] - s.at[0], at[2] - s.at[2], s.yaw.sin(), s.yaw.cos());
            let y = at[1] + 0.5 - s.at[1];
            let d = crate::car::hypot3(((dx * cs + dz * sn).abs() - m[0]).max(0.0), ((-dx * sn + dz * cs).abs() - m[2]).max(0.0), (y - m[1] * 2.0).max(-y).max(0.0));
            if s.seen && d <= reach && best.is_none_or(|b| d < b.1) { best = Some((i, d)) }
        }
        best
    }
    /// out of the traffic: somebody has it now
    pub fn take(&mut self, i: usize, p: &mut Physics) { self.t.d.cars[i].out = true; if let Some(b) = self.bodies.remove(&i) { p.remove(b) } }
    /// the cars near the player as things that can be hit: they push, and nothing pushes them
    pub fn solid(&mut self, p: &mut Physics, site: &Site, x: f64, z: f64) {
        for i in 0..self.len() {
            let c = &self.t.d.cars[i];
            let near = !c.out && (c.x - x).hypot(-c.y - z) < SOLID;
            if !near { if let Some(b) = self.bodies.remove(&i) { p.remove(b) } continue }
            let s = self.seat(i, site);
            if !s.seen { continue }
            let m = self.models.get(s.model).copied().unwrap_or([2.2, 0.7, 0.9]);
            let at = Pose::from_parts(Vector::new(s.at[0] as f32, (s.at[1] + m[1] + 0.15) as f32, s.at[2] as f32), Rotation::from_rotation_y(-s.yaw as f32) * Rotation::from_rotation_z(s.pitch as f32));
            if let Some(b) = self.bodies.get(&i) { p.bodies[*b].set_next_kinematic_position(at); continue }
            let b = p.bodies.insert(RigidBodyBuilder::kinematic_position_based().pose(at).ccd_enabled(true));
            p.colliders.insert_with_parent(Physics::describe(ColliderBuilder::cuboid(m[0] as f32, m[1] as f32, m[2] as f32).friction(0.6).restitution(0.3), Layer::Vehicle, true), b, &mut p.bodies);
            self.bodies.insert(i, b);
        }
    }
}
