//! The traffic of `piedmont-core` on a map: thirty steps a second as in the game, on the ground, solid near the player.
use piedmont_core::Long;
use crate::{physics::{Layer, Physics}, site::Site};
use piedmont_core::{drivers::{Drivers, StepOpts, Walker}, hooks::Host, jsmath::Rng, net::Network, traffic::Traffic};
use rapier3d::prelude::*;
use std::collections::{BTreeSet, HashMap};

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
    pub t: Traffic, was: Vec<(f64, f64, f64)>, left: f64, /** whose turn it is in `gather`, its dice, and who has been taken by somebody */ turn: usize, luck: Rng, taken: BTreeSet<usize>,
    /// half length, height and width of each model, m
    pub models: Vec<[f64; 3]>,
    /// the share of each on an ordinary road and on a fast one, which model each car is, and the dice for that
    shares: Vec<[f64; 2]>, model: Vec<usize>, dice: Rng,
    /// (and as which model it is solid)
    bodies: std::collections::BTreeMap<usize, (RigidBodyHandle, usize)>,
    /// how often its streets were others
    pub streets: u32,
}
impl Roads {
    /// `models`: the half sizes of each, and its shares (`Library::traffic`)
    pub fn new(net: Network, seed: u32, n: usize, models: Vec<([f64; 3], [f64; 2])>) -> Self {
        let empty = net.roads.is_empty();
        let mut t = Traffic::new(net, seed, n);
        // (on a large map the streets come later)
        if empty { for _ in 0..n { t.d.add(2.3, true); } }
        let was = t.d.cars.iter().map(|c| (c.x, c.y, c.yaw)).collect();
        let (models, shares) = models.into_iter().unzip();
        let mut r = Roads { t, was, left: 0.0, turn: 0, luck: Rng::new(seed ^ 0x5bd1), taken: BTreeSet::new(), models, shares, model: vec![0; n], dice: Rng::new(seed ^ 0x3e1), bodies: Default::default(), streets: 0 };
        r.model.resize(r.len(), 0);
        for i in 0..r.len() { r.choose(i) }
        r
    }
    /// which model a car is, for the road it was put on; as that it drives on wherever it goes
    fn choose(&mut self, i: usize) {
        let limit = self.t.d.net.roads.get(self.t.d.cars[i].road).map_or(0.0, |r| r.limit);
        self.model[i] = draw(&self.shares, limit, self.dice.next());
    }
    /// Other streets, those of another part of a large map. Whoever drives on one that is still there drives on.
    pub fn streets(&mut self, net: Network) {
        self.streets += 1;
        let old = std::mem::replace(&mut self.t.d, Drivers::new(net, Rng::new(1)));
        let ids: HashMap<&str, usize> = self.t.d.net.roads.iter().enumerate().map(|(i, r)| (r.id.as_str(), i)).collect();
        let put: Vec<_> = old.cars.iter().map(|c| ids.get(old.net.roads.get(c.road).map_or("", |r| r.id.as_str())).copied().filter(|_| !c.out && c.curve.is_none())).collect();
        (self.t.d.cars, self.t.d.now) = (old.cars, old.now);
        for (i, road) in put.into_iter().enumerate() {
            let c = &self.t.d.cars[i];
            let (dir, lane, s, v, off) = (c.dir, c.lane, c.s, c.v, c.off);
            // (one in the middle of a junction is put somewhere else by `gather`)
            match road { Some(r) if self.t.d.net.roads[r].length > s => { self.t.d.place(i, r, dir, lane, s, Some(v)); self.t.d.cars[i].off = off } _ => self.t.d.cars[i].out = true }
        }
    }
    /// On a large map the cars are where the player is: one that is far away, or has no street, is put down on another a
    /// good way off, out of the player's sight or nearly. `y`: north.
    pub fn gather(&mut self, x: f64, y: f64) {
        let (n, roads) = (self.len(), self.t.d.net.roads.len());
        if n == 0 || roads == 0 { return }
        for _ in 0..4 {
            self.turn = (self.turn + 1) % n;
            let (i, c) = (self.turn, &self.t.d.cars[self.turn]);
            let new = c.out && c.x == 0.0 && c.y == 0.0;
            if c.held || self.taken.contains(&i) || (!c.out && (c.x - x).long(c.y - y) < 1100.0) { continue }
            for _ in 0..12 {
                let r = &self.t.d.net.roads[(self.luck.next() * roads as f64) as usize % roads];
                let (road, dir) = (self.t.d.net.roads.iter().position(|o| std::ptr::eq(o, r)).unwrap_or(0), usize::from(r.two_way && self.luck.next() < 0.5));
                let (lane, s) = ((self.luck.next() * f64::from(r.lanes_each())) as i32, self.luck.next() * r.length);
                let p = r.line.at(if dir == 1 { r.length - s } else { s });
                let far = (p[0] - x).long(p[1] - y);
                if r.length < 60.0 || s < 15.0 || s > r.length - 15.0 || far > 900.0 || far < if new { 60.0 } else { 350.0 } || !self.t.d.free(road, dir, lane, s, 8.0) { continue }
                self.t.d.place(i, road, dir, lane, s, None);
                let c = &self.t.d.cars[i];
                self.was[i] = (c.x, c.y, c.yaw);
                self.choose(i);
                break;
            }
        }
    }
    pub fn len(&self) -> usize { self.t.d.cars.len() }
    pub fn is_empty(&self) -> bool { self.len() == 0 }
    pub fn step(&mut self, dt: f64, player: Option<Obstacle>, people: &[Walker], host: &mut dyn Host) {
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
            self.t.step(DT, &StepOpts { in_range: None, obstacle: Some(&see), people, blind: false }, host);
        }
    }
    /// where a car is between its last two steps
    pub fn seat(&self, i: usize, site: &Site) -> Seat {
        let (c, w) = (&self.t.d.cars[i], self.was[i]);
        let k = (self.left / DT).clamp(0.0, 1.0);
        let mut d = c.yaw - w.2;
        d -= (d / std::f64::consts::TAU).round() * std::f64::consts::TAU;
        // one that was put somewhere else did not drive there
        let k = if (c.x - w.0).long(c.y - w.1) > 8.0 { 1.0 } else { k };
        let (x, z, yaw, model) = (w.0 + (c.x - w.0) * k, -(w.1 + (c.y - w.1) * k), -(w.2 + d * k), self.model.get(i).copied().unwrap_or(0));
        let half = self.models.get(model).map_or(2.2, |m| m[0]) * 0.6;
        let (dx, dz) = (yaw.cos() * half, yaw.sin() * half);
        // (whoever is on a road that is up in the air there is on its deck, and nobody else is)
        let road = self.t.d.net.roads.get(c.road).map_or("", |r| r.id.as_str());
        let on = |x: f64, z: f64| site.decks.of(road, x, z).or_else(|| site.ground(x, z));
        let (Some(a), Some(b)) = (on(x + dx, z + dz), on(x - dx, z - dz)) else { return Seat::default() };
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
    pub fn take(&mut self, i: usize, p: &mut Physics) { self.t.d.cars[i].out = true; self.taken.insert(i); if let Some(b) = self.bodies.remove(&i) { p.remove(b.0) } }
    /// Nobody has it any more: it may be put on a road again, out of sight.
    pub fn back(&mut self, i: usize) { self.taken.remove(&i); let c = &mut self.t.d.cars[i]; (c.out, c.x, c.y) = (true, 0.0, 0.0) }
    /// the cars near the player as things that can be hit: they push, and nothing pushes them
    pub fn solid(&mut self, p: &mut Physics, site: &Site, x: f64, z: f64) {
        for i in 0..self.len() {
            let c = &self.t.d.cars[i];
            let near = !c.out && (c.x - x).long(-c.y - z) < SOLID;
            // (one that was put somewhere else may be another car by now)
            if !near || self.bodies.get(&i).is_some_and(|b| b.1 != self.model[i]) { if let Some(b) = self.bodies.remove(&i) { p.remove(b.0) } }
            if !near { continue }
            let s = self.seat(i, site);
            if !s.seen { continue }
            let m = self.models.get(s.model).copied().unwrap_or([2.2, 0.7, 0.9]);
            let at = Pose::from_parts(Vector::new(s.at[0] as f32, (s.at[1] + m[1] + 0.15) as f32, s.at[2] as f32), Rotation::from_rotation_y(-s.yaw as f32) * Rotation::from_rotation_z(s.pitch as f32));
            if let Some(b) = self.bodies.get(&i) { p.bodies[b.0].set_next_kinematic_position(at); continue }
            let b = p.bodies.insert(RigidBodyBuilder::kinematic_position_based().pose(at).ccd_enabled(true));
            p.colliders.insert_with_parent(Physics::describe(ColliderBuilder::cuboid(m[0] as f32, m[1] as f32, m[2] as f32).friction(0.6).restitution(0.3), Layer::Vehicle, true), b, &mut p.bodies);
            self.bodies.insert(i, (b, s.model));
        }
    }
}
/// m/s: from here on a road is a fast one (`places.fast` of a vehicle file)
const FAST: f64 = 22.0;
/// which of them it is, by their shares: `r` from 0 to 1
fn draw(shares: &[[f64; 2]], limit: f64, r: f64) -> usize {
    let of = |s: &[f64; 2]| s[usize::from(limit >= FAST)];
    let mut left = r * shares.iter().map(of).sum::<f64>();
    shares.iter().position(|s| { left -= of(s); left < 0.0 }).unwrap_or(0)
}

#[test]
fn a_car_is_as_common_as_its_file_says() {
    let mut l = crate::vehicles::Library::default();
    let of = |l: &crate::vehicles::Library, limit: f64| {
        let all = l.traffic();
        let shares: Vec<_> = all.iter().map(|c| c.1).collect();
        let mut n = std::collections::BTreeMap::new();
        for i in 0..100_000 { *n.entry(all[draw(&shares, limit, f64::from(i) / 100_000.0)].0.id.clone()).or_insert(0i32) += 1 }
        n
    };
    // the tiny ones: about one in forty in a town, and fewer on a motorway; the everyday cars as many of each
    let (town, fast) = (of(&l, 13.4), of(&l, 29.0));
    assert!((2300..2700).contains(&town["kei"]) && (600..900).contains(&fast["kei"]), "{town:?} {fast:?}");
    assert!((town["taxi"] - town["hot-hatch"]).abs() < 3, "{town:?}");
    // one that says a number is there though it says nothing of what it suits; one that says none of it is not
    l.add(r#"{"vehicle":1,"id":"a","name":"A","extends":"kei","suits":[],"places":{"traffic":100}}"#).unwrap();
    l.add(r#"{"vehicle":1,"id":"b","name":"B","extends":"taxi","places":{"traffic":0}}"#).unwrap();
    let n = of(&l, 13.4);
    assert!((48_000..50_000).contains(&n["a"]) && !n.contains_key("b"), "{n:?}");
    // and what is put on the road is what was drawn
    let r = Roads::new(Network::read("W 3.6\n").unwrap(), 1, 4000, l.traffic().into_iter().map(|c| (c.0.size, c.1)).collect());
    let kei = l.traffic().iter().position(|c| c.0.id == "kei").unwrap();
    assert!((25..80).contains(&r.model.iter().filter(|m| **m == kei).count()), "{}", r.model.iter().filter(|m| **m == kei).count());
}
