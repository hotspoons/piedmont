//! The traffic of `piedmont-core` on a map: thirty steps a second as in the game, on the ground, solid near the player.
use piedmont_core::Long;
use crate::{parked::PAINTS, physics::{Layer, Physics}, plan::Floors, site::Site, vehicles::{colour, light, CarDef}};
use piedmont_core::{drivers::{Drivers, StepOpts, Walker, LARGE, LONG}, hooks::Host, jsmath::Rng, net::Network, traffic::Traffic};
use rapier3d::prelude::*;
use std::collections::{BTreeSet, HashMap};

const DT: f64 = 1.0 / 30.0;
/// m from the player within which a car can be hit
const SOLID: f64 = 70.0;
/// m from axle to axle: from here on the rear one is seen to cut the corner
const TOWED: f64 = 3.2;
/// how quickly a truck or a bus gets away, a car being 1
const HEAVY: f64 = 0.6;
/// one car to be drawn: where it stands, the turn of its nose from east (growing south), how steep, which model, and which car of the traffic it is
#[derive(Clone, Copy, Debug, Default)]
pub struct Seat { pub at: [f64; 3], pub yaw: f64, pub pitch: f64, pub model: usize, pub who: usize, pub seen: bool }
/// the player, as the drivers see somebody in the road
#[derive(Clone, Copy)]
pub struct Obstacle { pub x: f64, pub z: f64, pub vx: f64, pub vz: f64, pub length: f64 }

piedmont_tune::knobs! {
    /// how the traffic drives, against how each of them does by itself
    pub struct Driving "traffic", "Traffic" in "traffic" {
        speed: "Traffic speed", "x", [0.2, 2.0, 0.05], 1.0, "Relative to each driver's own speed.";
        behind: "Following distance", "x", [0.3, 3.0, 0.05], 1.0, "Time kept to the car ahead, relative to the usual second or two.";
        gap: "Gap when stopped", "x", [0.3, 4.0, 0.05], 1.0, "Space to the car ahead in a line, relative to the usual 2 meters.";
        bend: "Cornering", "x", [0.2, 3.0, 0.05], 1.0, "How hard cars take curves.";
        start: "Acceleration", "x", [0.3, 3.0, 0.05], 1.0, "How hard cars accelerate when the road is clear.";
    }
}
pub struct Roads {
    /// what somebody has turned of how they drive
    pub driving: Driving,
    /// who was hit lightly and is out of their lane for a moment
    pub swerves: std::collections::BTreeMap<usize, crate::hits::Swerve>,
    pub t: Traffic, /** where each lay before its last step, and after it: the drivers know a point on the road, and a long one hangs on it by its front axle */ was: Vec<(f64, f64, f64)>, now: Vec<(f64, f64, f64)>, /** where the rear axle of each is */ rear: Vec<[f64; 2]>, left: f64, /** whose turn it is in `gather`, its dice, and who has been taken by somebody */ turn: usize, luck: Rng, taken: BTreeSet<usize>,
    /// the vehicles there are here, the everyday ones first; and half the length, height and width of each, m
    pub cars: Vec<CarDef>, pub models: Vec<[f64; 3]>,
    /// the share of each (`Library::traffic`), which model each car is, and the dice for that
    shares: Vec<[f64; 3]>, model: Vec<usize>, dice: Rng,
    /// (and as which model it is solid)
    bodies: std::collections::BTreeMap<usize, (RigidBodyHandle, usize)>,
    /// how those are dented that have no body just now
    pub(crate) dents: std::collections::BTreeMap<usize, [f32; 16]>,
    /// how often its streets were others
    pub streets: u32,
    /// how busy it is where, on a large map: `gather` puts them there
    pub busy: Option<crate::zones::Zones>,
    /// how many cars it began with
    pub begun: usize,
}
impl Roads {
    /// `cars`: `Library::traffic`; `built`: how dense the town is where; `night`: is it dark?
    pub fn new(net: Network, seed: u32, n: usize, cars: Vec<(CarDef, [f64; 3])>, built: Option<&Floors>, night: bool) -> Self {
        let empty = net.roads.is_empty();
        let mut t = Traffic::new(net, seed, n);
        // (on a large map the streets come later)
        if empty { for _ in 0..n { t.d.add(2.3, true); } }
        let was: Vec<_> = t.d.cars.iter().map(|c| (c.x, c.y, c.yaw)).collect();
        let (cars, shares): (Vec<CarDef>, _) = cars.into_iter().unzip();
        let models = cars.iter().map(|c| [c.size[0] / 2.0, c.size[2] / 2.0, c.size[1] / 2.0]).collect();
        let mut r = Roads { driving: Driving::default(), swerves: Default::default(), now: was.clone(), rear: vec![[f64::NAN; 2]; was.len()], t, was, left: 0.0, turn: 0, luck: Rng::new(seed ^ 0x5bd1), taken: BTreeSet::new(), cars, models, shares, model: vec![0; n], dice: Rng::new(seed ^ 0x3e1), bodies: Default::default(), dents: Default::default(), streets: 0, busy: None, begun: n };
        r.model.resize(r.len(), 0);
        for i in 0..r.len() { r.choose(i, built, night) }
        r
    }
    /// Which model a car is, for the road it was put on; as that it drives on wherever it goes. A truck or a bus wants a
    /// large road and room in its lane, and nobody sets out on a motorcycle in the dark.
    fn choose(&mut self, i: usize, built: Option<&Floors>, night: bool) {
        let (d, c) = (&self.t.d, &self.t.d.cars[i]);
        let road = d.net.roads.get(c.road).filter(|_| !c.out);
        let limit = road.map_or(0.0, |r| r.limit);
        let room = road.map_or(0.0, |r| d.cars.iter().enumerate().filter(|(k, o)| *k != i && !o.out && (o.road, o.dir, o.lane) == (c.road, c.dir, c.lane)).map(|(_, o)| (o.s - c.s).abs() - o.half - 3.0).fold(c.s.min(r.length - c.s), f64::min));
        let town = || built.is_some_and(|b| b.density(c.x, -c.y) >= CITY);
        let place = if limit >= FAST { 1 } else if town() { 2 } else { 0 };
        let shares: Vec<f64> = self.shares.iter().zip(&self.cars).map(|(s, m)| { let half = m.size[0] / 2.0; if half > LONG && (limit < LARGE || room < half) || night && m.def["class"] == "bike" { 0.0 } else { s[place] } }).collect();
        let (new, was) = (draw(&shares, self.dice.next()), self.model[i]);
        let half = |m: usize| self.models.get(m).map_or(2.2, |m| m[0]) + 0.1;
        let heavy = |m: usize| if half(m) > LONG { HEAVY } else { 1.0 };
        let (half, quick) = (half(new), heavy(new) / heavy(was));
        let own = self.t.kinds.get(c.kind as usize).and_then(|k| k.half);
        let c = &mut self.t.d.cars[i];
        (c.half, c.a) = (own.unwrap_or(half), c.a * quick);
        self.model[i] = new;
        self.dents.remove(&i);
        self.rear[i] = [f64::NAN; 2];
        self.now[i] = self.lie(i);
        self.was[i] = self.now[i];
    }
    /// The middle of a car and the way it points. The rear axle of a long one goes after the front one and not along the line.
    fn lie(&mut self, i: usize) -> (f64, f64, f64) {
        let c = &self.t.d.cars[i];
        let base = self.cars.get(self.model[i]).map_or(0.0, |m| m.spec.wheelbase);
        if base < TOWED { return (c.x, c.y, c.yaw) }
        let (sy, cy) = c.yaw.sin_cos();
        let f = [c.x + cy * base / 2.0, c.y + sy * base / 2.0];
        let v = [f[0] - self.rear[i][0], f[1] - self.rear[i][1]];
        let l = v[0].long(v[1]);
        // (one that was put somewhere else stands straight)
        let u = if (l - base).abs() < 3.0 && v[0] * cy + v[1] * sy > 0.0 { v.map(|v| v / l) } else { [cy, sy] };
        self.rear[i] = [f[0] - u[0] * base, f[1] - u[1] * base];
        (f[0] - u[0] * base / 2.0, f[1] - u[1] * base / 2.0, u[1].atan2(u[0]))
    }
    /// the colour of a car, as light: `model` as in `Seat`, for one that was taken out of the traffic may be another by now
    pub fn paint(&self, i: usize, model: usize) -> [f32; 3] {
        let k = (i as f64 * 0.618_033_988_75).fract();
        let own = self.cars.get(model).filter(|_| model >= crate::parked::SIZES.len()).and_then(|d| { let l = d.def["paints"].as_array()?; colour(l.get((k * l.len() as f64) as usize)?.as_str()?) });
        own.unwrap_or_else(|| light(PAINTS.iter().find(|p| k < p.1).unwrap_or(&PAINTS[8]).0))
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
    pub fn gather(&mut self, x: f64, y: f64, built: &Floors, night: bool) {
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
                // (where zones say how busy it is, nowhere else, and more where it is busier)
                if self.busy.as_ref().is_some_and(|z| { let d = z.density([p[0], p[1]]); d <= 0.0 || self.luck.next() > crate::zones::per_km(d) / crate::zones::JAM }) { continue }
                self.t.d.place(i, road, dir, lane, s, None);
                if let Some(z) = &self.busy { let [obey, speed] = z.drivers([p[0], p[1]]); let c = &mut self.t.d.cars[i]; (c.obeys, c.pace) = (self.luck.next() < obey, speed) }
                self.choose(i, Some(built), night);
                break;
            }
        }
    }
    /// Puts the cars where the zones say, as many as they say, and at most `most`, the busiest places first; whoever the player has taken stays theirs. Where the
    /// zones put none all stay where they are.
    pub fn lay(&mut self, zones: &crate::zones::Zones, seed: u32, most: usize, built: &Floors, night: bool) {
        use crate::zones::{densest, plan, Chain, Plan};
        let mut r = Rng::new(seed.wrapping_mul(2_654_435_761).wrapping_add(11));
        let slots = {
            let roads = &self.t.d.net.roads;
            let at: Vec<_> = roads.iter().map(|r| move |s: f64| { let p = r.line.at(s); [p[0], p[1]] }).collect();
            let chains: Vec<Chain> = roads.iter().zip(&at).map(|(r, at)| Chain { length: r.length, lanes: if r.lanes.is_finite() && r.lanes > 0.0 { r.lanes } else { 2.0 }, two_way: r.two_way, at }).collect();
            densest(plan(&chains, zones, &mut || r.next(), Plan { most: usize::MAX, ..Plan::default() }), most)
        };
        if slots.is_empty() && most > 0 { return }
        while self.len() - self.taken.len() < slots.len() { self.t.d.add(2.3, true); self.was.push((0.0, 0.0, 0.0)); self.now.push((0.0, 0.0, 0.0)); self.rear.push([f64::NAN; 2]); self.model.push(0) }
        let mut slots = slots.into_iter();
        for i in 0..self.len() {
            if self.taken.contains(&i) { continue }
            let Some(s) = slots.next() else { self.t.d.cars[i].out = true; continue };
            let road = &self.t.d.net.roads[s.chain];
            let (length, limit, p) = (road.length, road.limit, road.line.at(s.s));
            let [obey, speed] = zones.drivers([p[0], p[1]]);
            self.t.d.place(i, s.chain, usize::from(s.back), s.lane as i32, if s.back { length - s.s } else { s.s }, Some(limit * (1.0 - s.density) * 0.8));
            let c = &mut self.t.d.cars[i];
            (c.obeys, c.pace) = (r.next() < obey, speed);
            self.choose(i, Some(built), night);
        }
    }
    pub fn len(&self) -> usize { self.t.d.cars.len() }
    pub fn is_empty(&self) -> bool { self.len() == 0 }
    pub fn step(&mut self, dt: f64, player: Option<Obstacle>, people: &[Walker], host: &mut dyn Host) {
        self.left += dt;
        let k = self.driving;
        self.t.d.ways = piedmont_core::drivers::Ways { speed: k.speed, behind: k.behind, gap: k.gap, bend: k.bend, start: k.start };
        while self.left >= DT - 1e-9 {
            self.left -= DT;
            self.was.copy_from_slice(&self.now);
            // `ahead` in trafficlayer.ts; its y is north
            let see = |x: f64, y: f64, yaw: f64, speed: f64| {
                let p = player?;
                let (dx, dy, s, c) = (p.x - x, -p.z - y, yaw.sin(), yaw.cos());
                if dx * dx + dy * dy > 90.0 * 90.0 { return None }
                let along = dx * c + dy * s;
                if along <= 0.0 || (-dx * s + dy * c).abs() > 3.6 * 0.75 { return None }
                Some(((along - p.length / 2.0 - 2.2).max(0.0), speed - (p.vx * c - p.vz * s)))
            };
            self.swerves.retain(|_, s| s.step(DT));
            self.t.step(DT, &StepOpts { in_range: None, obstacle: Some(&see), people, blind: false }, host);
            for i in 0..self.now.len() { self.now[i] = self.lie(i) }
        }
    }
    /// where a car is between its last two steps
    pub fn seat(&self, i: usize, site: &Site) -> Seat {
        let (c, w, n) = (&self.t.d.cars[i], self.was[i], self.now[i]);
        let k = (self.left / DT).clamp(0.0, 1.0);
        let mut d = n.2 - w.2;
        d -= (d / std::f64::consts::TAU).round() * std::f64::consts::TAU;
        // one that was put somewhere else did not drive there
        let k = if (n.0 - w.0).long(n.1 - w.1) > 8.0 { 1.0 } else { k };
        let (x, z, yaw, model) = (w.0 + (n.0 - w.0) * k, -(w.1 + (n.1 - w.1) * k), -(w.2 + d * k), self.model.get(i).copied().unwrap_or(0));
        let off = self.swerves.get(&i).map_or(0.0, |s| s.off);
        let (x, z) = (x - yaw.sin() * off, z + yaw.cos() * off);
        let half = self.models.get(model).map_or(2.2, |m| m[0]) * 0.6;
        let (dx, dz) = (yaw.cos() * half, yaw.sin() * half);
        // (whoever is on a road that is up in the air there is on its deck, and nobody else is)
        let road = self.t.d.net.roads.get(c.road).map_or("", |r| r.id.as_str());
        let on = |x: f64, z: f64| site.decks.of(road, x, z).or_else(|| { let g = site.ground(x, z)?; Some(site.ramp(x, z).map_or(g, |r| r.max(g))) });
        let (Some(a), Some(b)) = (on(x + dx, z + dz), on(x - dx, z - dz)) else { return Seat::default() };
        Seat { at: [x, (a + b) / 2.0, z], yaw, pitch: ((a - b) / (2.0 * half)).atan(), model, who: i, seen: !c.out }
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
    /// what is solid of it, near the player
    pub fn body(&self, i: usize) -> Option<RigidBodyHandle> { self.bodies.get(&i).map(|b| b.0) }
    pub fn take(&mut self, i: usize, p: &mut Physics) { self.t.d.cars[i].out = true; self.swerves.remove(&i); self.taken.insert(i); self.dents.remove(&i); if let Some(b) = self.bodies.remove(&i) { p.remove(b.0) } }
    /// Nobody has it any more: it may be put on a road again, out of sight.
    pub fn back(&mut self, i: usize) { self.taken.remove(&i); let c = &mut self.t.d.cars[i]; (c.out, c.x, c.y) = (true, 0.0, 0.0) }
    /// the cars near the player as things that can be hit: they push, and nothing pushes them
    pub fn solid(&mut self, p: &mut Physics, site: &Site, x: f64, z: f64, dents: &mut crate::dents::Dents) {
        for i in 0..self.len() {
            let c = &self.t.d.cars[i];
            let near = !c.out && (c.x - x).long(-c.y - z) < SOLID;
            // (one that was put somewhere else may be another car by now)
            let other = self.bodies.get(&i).is_some_and(|b| b.1 != self.model[i]);
            if !near || other { if let Some(b) = self.bodies.remove(&i) { if let Some(d) = dents.take(b.0).filter(|_| !other) { self.dents.insert(i, d); } p.remove(b.0) } }
            if !near { continue }
            let s = self.seat(i, site);
            if !s.seen { continue }
            let m = self.models.get(s.model).copied().unwrap_or([2.2, 0.7, 0.9]);
            let at = Pose::from_parts(Vector::new(s.at[0] as f32, (s.at[1] + m[1] + 0.15) as f32, s.at[2] as f32), Rotation::from_rotation_y(-s.yaw as f32) * Rotation::from_rotation_z(s.pitch as f32));
            if let Some(b) = self.bodies.get(&i) { p.bodies[b.0].set_next_kinematic_position(at); continue }
            let b = p.bodies.insert(RigidBodyBuilder::kinematic_position_based().pose(at).ccd_enabled(true));
            let c = p.colliders.insert_with_parent(Physics::describe(ColliderBuilder::cuboid(m[0] as f32, m[1] as f32, m[2] as f32).friction(0.6).restitution(0.3), Layer::Vehicle, true), b, &mut p.bodies);
            p.show(c);
            dents.give(b, self.dents.remove(&i));
            self.bodies.insert(i, (b, s.model));
        }
    }
}
/// no more cars than these are put on the roads by zones
pub(crate) const MOST: usize = 600;
/// m/s: from here on a road is a fast one (`places.fast` of a vehicle file)
const FAST: f64 = 22.0;
/// m2 of floor to one of ground: from here on it is the middle of a large city (`places.city`).
/// Downtown Washington has 4 to 7, the middle of Annapolis 1.6 at most, a suburb a tenth.
const CITY: f64 = 2.5;
/// which of them it is, by their shares: `r` from 0 to 1
fn draw(shares: &[f64], r: f64) -> usize {
    let mut left = r * shares.iter().sum::<f64>();
    shares.iter().position(|s| { left -= s; left < 0.0 }).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vehicles::Library;
    use std::collections::BTreeMap;
    /// of 100,000 on an ordinary road, a fast one or in a city, how many are which
    fn of(l: &Library, place: usize) -> BTreeMap<String, i32> {
        let all = l.traffic();
        let shares: Vec<f64> = all.iter().map(|c| c.1[place]).collect();
        let mut n = BTreeMap::new();
        for i in 0..100_000 { *n.entry(all[draw(&shares, f64::from(i) / 100_000.0)].0.id.clone()).or_insert(0) += 1 }
        n
    }
    #[test]
    fn a_car_is_as_common_as_its_file_says() {
        let mut l = Library::default();
        let (road, fast, city) = (of(&l, 0), of(&l, 1), of(&l, 2));
        // most drive what most people drive; the tiny ones are about one in forty, taxis one in a hundred and more in a city
        let common = |n: &BTreeMap<String, i32>| ["everyday-sedan", "everyday-suv", "everyday-coupe", "pickup"].iter().map(|k| n[*k]).sum::<i32>();
        assert!(common(&road) > 82_000 && road["pickup"] > 10_000, "{road:?}");
        assert!((2200..2800).contains(&road["kei"]) && (500..1000).contains(&fast["kei"]), "{road:?} {fast:?}");
        assert!((800..1100).contains(&road["taxi"]) && city["taxi"] > 5000, "{road:?} {city:?}");
        for k in ["panel-van", "box-truck", "city-bus", "road-bike", "muscle", "supercar"] { assert!(road[k] > 100 && road[k] < 4000, "{k} {road:?}") }
        // one that says a number is there whatever it suits; one that says none is not
        l.add(r#"{"vehicle":1,"id":"a","name":"A","extends":"kei","suits":[],"places":{"traffic":100}}"#).unwrap();
        l.add(r#"{"vehicle":1,"id":"b","name":"B","extends":"taxi"}"#).unwrap();
        let n = of(&l, 0);
        assert!((40_000..44_000).contains(&n["a"]) && !n.contains_key("b"), "{n:?}");
    }
    #[test]
    fn what_is_long_keeps_to_large_roads_and_its_rear_cuts_the_corner() {
        let l = Library::default();
        let mut r = Roads::new(Network::read("W 3.6\n").unwrap(), 1, 3, l.traffic(), None, false);
        let bus = r.cars.iter().position(|c| c.id == "city-bus").unwrap();
        r.model[0] = bus;
        let base = r.cars[bus].spec.wheelbase;
        // round a bend of 10 m to the left, a metre at a time
        let (mut most, mut inside) = (0f64, f64::MAX);
        for k in 0..60 {
            let a = (f64::from(k) - 20.0).clamp(0.0, 15.7) / 10.0;
            let on = f64::from(k) - 20.0;
            let c = &mut r.t.d.cars[0];
            (c.x, c.y, c.yaw) = if on < 0.0 { (on, 0.0, 0.0) } else if on < 15.7 { (10.0 * a.sin(), 10.0 - 10.0 * a.cos(), a) } else { (10.0, 10.0 + on - 15.7, std::f64::consts::FRAC_PI_2) };
            let (x, y, yaw) = r.lie(0);
            if k == 10 { assert!((x - on).abs() < 1e-9 && y.abs() < 1e-9 && yaw.abs() < 1e-9, "straight on it lies where the driver is") }
            most = most.max(a - yaw);
            if on > 0.0 { inside = inside.min((r.rear[0][0]).long(r.rear[0][1] - 10.0)) }
            let c = &r.t.d.cars[0];
            assert!((x - c.x).long(y - c.y) < 1.6, "{k}: {x} {y}");
            assert!(((x - r.rear[0][0]).long(y - r.rear[0][1]) - base / 2.0).abs() < 1e-6);
        }
        assert!(most > 0.15 && inside < 9.7 && inside > 6.0, "{most} {inside}");
    }
    /// Trucks and buses among the others on the streets of a real map, for ten minutes: how often two lie in each other, how fast
    /// they get on, and which roads the long ones are on; beside the same with everyday cars alone.
    #[test]
    #[ignore = "needs a baked map: data/sites/annapolis-md, or PIEDMONT_MAP"]
    fn long_ones_get_on_with_the_rest() {
        let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/annapolis-md".into());
        let text = piedmont_os::site(std::path::Path::new(&map)).unwrap().network.to_string();
        let run = |cars: Vec<(CarDef, [f64; 3])>| {
            let mut r = Roads::new(Network::read(&text).unwrap(), 7, 400, cars, None, false);
            let (mut within, mut speed, mut n, mut small, mut long, mut still) = (0, [0.0; 2], [0; 2], 0, 0, vec![0; r.len()]);
            let mut worst = std::collections::BTreeMap::<String, i32>::new();
            // (how hard they brake, short and long: steps while rolling, steps at more than 3, 5, 6.3 and 7.5 m/s², and the hardest)
            let (mut brake, mut hardest) = ([[0; 5]; 2], [0f64; 2]);
            for step in 0..30 * 600 {
                let was: Vec<_> = r.t.d.cars.iter().map(|c| (c.v, c.out)).collect();
                r.step(DT, None, &[], &mut piedmont_core::hooks::Alone);
                for (i, (v, out)) in was.into_iter().enumerate() {
                    let c = &r.t.d.cars[i];
                    let a = (v - c.v) / DT;
                    // (more than any driver may is one that was put elsewhere)
                    if out || c.out || v < 0.3 || a > 8.01 { continue }
                    let big = usize::from(r.models[r.model[i]][0] > LONG);
                    hardest[big] = hardest[big].max(a);
                    for (k, m) in [f64::MIN, 3.0, 5.0, 6.3, 7.5].into_iter().enumerate() { brake[big][k] += i32::from(a > m) }
                }
                for i in 0..r.len() { let c = &r.t.d.cars[i]; if c.out || c.v > 0.3 { still[i] = 0 } else { still[i] += 1; if still[i] == 30 * 240 { println!("{} stands for 4 minutes, wait {:.0}, gap {:.1}", r.cars[r.model[i]].id, c.wait, c.gap) } } }
                if step % 30 != 0 { continue }
                let lie: Vec<_> = (0..r.len()).filter(|i| !r.t.d.cars[*i].out).map(|i| (i, r.now[i], r.models[r.model[i]])).collect();
                for (k, (i, p, m)) in lie.iter().enumerate() {
                    let c = &r.t.d.cars[*i];
                    let big = usize::from(m[0] > LONG);
                    (speed[big], n[big]) = (speed[big] + c.v, n[big] + 1);
                    if big == 1 { long += 1; if c.curve.is_none() && r.t.d.net.roads[c.road].limit < LARGE { small += 1 } }
                    // (the corners and the middles of the sides of one in the other)
                    for (j, q, o) in &lie[k + 1..] {
                        if (p.0 - q.0).long(p.1 - q.1) > m[0] + o[0] { continue }
                        let hit = |a: &(f64, f64, f64), m: &[f64; 3], b: &(f64, f64, f64), o: &[f64; 3]| [-1.0, -0.5, 0.0, 0.5, 1.0].iter().any(|x| [-1.0, 1.0].iter().any(|z| { let (x, z) = (x * (m[0] - 0.1), z * (m[2] - 0.1)); let (dx, dy) = (a.0 + x * a.2.cos() - z * a.2.sin() - b.0, a.1 + x * a.2.sin() + z * a.2.cos() - b.1); (dx * b.2.cos() + dy * b.2.sin()).abs() < o[0] - 0.1 && (dy * b.2.cos() - dx * b.2.sin()).abs() < o[2] - 0.1 }));
                        if hit(p, m, q, o) || hit(q, o, p, m) { within += 1; let mut two = [&r.cars[r.model[*i]].id, &r.cars[r.model[*j]].id]; two.sort(); *worst.entry(format!("{} {}", two[0], two[1])).or_insert(0) += 1 }
                    }
                }
            }
            let mut worst: Vec<_> = worst.into_iter().collect();
            worst.sort_by_key(|w| -w.1);
            worst.truncate(12);
            println!("BRAKES short {:?}, hardest {:.2} m/s2; long {:?}, hardest {:.2}", brake[0], hardest[0], brake[1], hardest[1]);
            println!("{within} times one in another; {:.1} m/s the short ones, {:.1} the long ones ({} seconds of them, {small} on small roads of {long}); {worst:?}", speed[0] / f64::from(n[0]), speed[1] / f64::from(n[1].max(1)), n[1]);
            (within, speed[1] / f64::from(n[1].max(1)), f64::from(small) / f64::from(long.max(1)))
        };
        let all = Library::default().traffic();
        let plain = run(all[..3].to_vec());
        let mixed = run(all);
        assert!(mixed.0 <= plain.0 * 2 + 200 && mixed.1 > 3.0 && mixed.2 < 0.2, "{plain:?} {mixed:?}");
    }
    /// how dense it is along the streets of a map, every 50 m: by name, and all of them
    fn dense(map: &str) -> (HashMap<String, Vec<f64>>, Vec<f64>) {
        use crate::{bridge::Bridges, files::Work, part::Part, plan::Plan};
        let at = std::path::PathBuf::from("/workspace/piedmont/data/sites").join(map);
        let parts = match std::fs::read_dir(at.join("web/vt/0")) {
            Ok(all) => all.map(|f| std::fs::read(f.unwrap().path()).unwrap()).map(|b| std::sync::Arc::new(Work::new(None, move |_| async move { Part::read(&b, false, &Bridges::default()).await }).make(Ok(vec![])).finish().unwrap())).collect(),
            Err(_) => vec![std::sync::Arc::new(Part::of(&serde_json::from_slice(&std::fs::read(at.join("web/manifest.json")).unwrap()).unwrap(), &Bridges::default()))],
        };
        let plan = Plan::of(parts);
        let (mut by, mut all) = (HashMap::<String, Vec<f64>>::new(), vec![]);
        for r in plan.roads.iter() { let mut s = 0.0; for w in r.line.windows(2) { s += (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]); if s > 50.0 { s = 0.0; let d = plan.density(w[1][0], w[1][1]); by.entry(r.name.clone()).or_default().push(d); all.push(d) } } }
        for v in by.values_mut() { v.sort_by(f64::total_cmp) }
        all.sort_by(f64::total_cmp);
        (by, all)
    }
    #[test]
    #[ignore = "needs baked maps: data/sites/annapolis-md, dc-core and crofton-bowie-md"]
    fn only_the_middle_of_a_large_city_is_one() {
        let share = |map: &str| {
            let (by, all) = dense(map);
            let q = |k: f64| all[((all.len() - 1) as f64 * k) as usize];
            let mut names: Vec<_> = by.iter().filter(|b| b.1.len() > 5).map(|(n, v)| (v[v.len() / 2], v[v.len() - 1], n)).collect();
            names.sort_by(|a, b| b.0.total_cmp(&a.0));
            println!("{map}: {} spots; middle {:.2}, 90 % {:.2}, 99 % {:.2}, most {:.2}; {:.2?}", all.len(), q(0.5), q(0.9), q(0.99), q(1.0), &names[..names.len().min(14)]);
            all.iter().filter(|d| **d >= CITY).count() as f64 / all.len() as f64
        };
        let (town, city, homes) = (share("annapolis-md"), share("dc-core"), share("crofton-bowie-md"));
        println!("{town:.3} {city:.3} {homes:.3}");
        assert!(town == 0.0 && city > 0.8 && homes < 0.0005);
    }
    #[test]
    fn paints_are_those_of_real_roads() {
        let r = Roads::new(Network::read("W 3.6\n").unwrap(), 1, 2000, Library::default().traffic(), None, false);
        let grey = (0..2000).filter(|i| { let c = r.paint(*i, r.model[*i]); c.iter().fold(0f32, |a, b| a.max(*b)) - c.iter().fold(1f32, |a, b| a.min(*b)) < 0.04 }).count();
        assert!((1300..1700).contains(&grey), "{grey} of 2000 are white, black, grey or silver");
    }
}
