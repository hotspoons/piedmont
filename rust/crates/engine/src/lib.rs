//! The game outside a page: a loop that steps a world in equal parts of a second, and the subsystems that make up the
//! step, each of which other code can go before, after or instead of (`registry`). There is no window and no
//! graphics card in here: `crates/app` has both, and a test has neither.
/// the very one the world is made with, for whoever builds on this crate
pub use rapier3d;
pub mod bridge;
mod bridgework;
pub mod camera;
pub mod car;
pub mod clock;
pub mod files;
pub mod held;
pub mod input;
pub mod modes;
pub mod meet;
pub mod outer;
pub mod part;
pub mod people;
pub mod physics;
pub mod power;
pub mod stand;
pub mod plan;
pub mod registry;
pub mod rides;
pub mod roads;
pub mod site;
pub mod streams;
pub mod tunnel;
pub mod vehicles;
pub mod water;
pub mod weather;

use camera::{Camera, Seen};
use car::{turn, Car, Controls, Quat, V};
use clock::Clock;
use input::Input;
use physics::{Layer, Physics, Terrain};
use piedmont_core::{hooks::{Alone, Host, Phase, CAMERA_PLACE, PHYSICS_STEP, VEHICLE_STEP}, net::Network};
use registry::{Lens, Rate, Registry};
use rides::{Left, Rider, Rules, Told, View};
use roads::{Obstacle, Roads, Seat};
use site::Site;
use weather::{Choice, Weather};
use std::{any::{Any, TypeId}, collections::HashMap};

/// Everything the game is at one moment. Other crates keep what is theirs in `extra`.
pub struct World {
    /// seconds the simulation has run, and how many steps and pictures
    /// the world's own date and hour, milliseconds since 1970 in UTC, and how many of its seconds go into one. The engine does not know what time it is: whoever runs it says so.
    pub date: f64, pub rate: f64,
    pub time: f64, pub steps: u64, pub frames: u64,
    /// how far the picture is past the last step, 0 to 1
    pub alpha: f64,
    pub paused: bool,
    /// The ground is waited for and not caught up with. For a run with nobody watching: the same every time.
    pub patient: bool,
    /// where chance begins, for the traffic and the scripts: the same number and the same keys are the same game
    pub seed: u32,
    /// what somebody's code wants the player to see
    pub board: Board,
    pub input: Input,
    /// somebody else at the wheel: a test, a script
    pub hands: Option<Controls>,
    /// what the driver asks for in this step
    pub controls: Controls,
    pub library: vehicles::Library, pub site: Option<Site>, pub physics: Physics, pub terrain: Terrain,
    pub car: Option<Car>, pub car_def: Option<vehicles::CarDef>, was: (V, Quat), now: (V, Quat),
    /// the player in anything that is not a car; then `car` is none
    pub rider: Option<Rider>,
    /// what stands about with nobody in it
    pub left: Vec<Left>,
    pub rules: Rules,
    /// what the player got into and out of, for whoever wants to know; a program empties it
    pub told: Vec<Told>,
    views: HashMap<String, View>, last_foot: String, count: u32,
    pub traffic: Option<Roads>, pub people: people::People, pub camera: Camera,
    /// over the camera
    pub weather: Weather,
    /// the WebAssembly modules and the scripts
    pub host: Box<dyn Host>,
    extra: HashMap<TypeId, Box<dyn Any>>,
    walls: std::collections::BTreeMap<[u64; 2], ([f64; 2], rapier3d::prelude::RigidBodyHandle)>, /** trunks, posts and walls near by */ posts: std::collections::BTreeMap<[u64; 2], ([f64; 2], rapier3d::prelude::RigidBodyHandle)>, solid_at: Option<([f64; 2], u64)>, stuck: f64,
    /// what somebody should know, oldest first; whoever has a screen or a terminal empties it
    pub said: Vec<String>,
}
/// A thing somebody's code put in the world, drawn as a block: its middle, half sizes and turn, and its colour.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Mark { pub at: V, pub half: V, pub yaw: f64, pub tint: [f32; 3], pub kind: Kind }
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Kind { #[default] Thing, /** to be picked up */ Prize, Friend, Foe }
/// What a game says and shows. Whoever draws reads it; nothing in the simulation does.
#[derive(Clone, Debug, Default)]
pub struct Board {
    pub title: String, pub goal: String, pub score: String,
    /// where to go, and what is there
    pub waypoint: Option<([f64; 2], String)>,
    /// what there is to do, and whether it is done
    pub todo: Vec<(String, bool)>,
    /// the way it ended, once it has
    pub end: Option<String>,
    pub marks: Vec<Mark>,
    /// what the way in would do from here
    pub prompt: Option<String>,
}
impl Default for World {
    fn default() -> Self {
        World {
            date: by_the_sun(20_741, 14.0, -76.7), rate: 1.0, time: 0.0, steps: 0, frames: 0, alpha: 1.0, paused: false, patient: false, seed: 1, board: Board::default(), input: Input::default(), hands: None, controls: Controls::default(), library: Default::default(), site: None, physics: Default::default(), terrain: Default::default(),
            car: None, car_def: None, was: ([0.0; 3], [0.0, 0.0, 0.0, 1.0]), now: ([0.0; 3], [0.0, 0.0, 0.0, 1.0]), rider: None, left: vec![], rules: Rules::default(), told: vec![], views: HashMap::new(), last_foot: "walk-third".into(), count: 0, weather: Weather::new(Choice::Clear, [-76.7, 39.0]), traffic: None, people: people::People::new(1), camera: Camera::default(), host: Box::new(Alone), extra: HashMap::new(), walls: Default::default(), posts: Default::default(), solid_at: None, stuck: 0.0, said: vec![],
        }
    }
}
impl World {
    pub fn put<T: Any>(&mut self, t: T) { self.extra.insert(TypeId::of::<T>(), Box::new(t)); }
    pub fn get<T: Any>(&self) -> Option<&T> { self.extra.get(&TypeId::of::<T>())?.downcast_ref() }
    pub fn get_mut<T: Any>(&mut self) -> Option<&mut T> { self.extra.get_mut(&TypeId::of::<T>())?.downcast_mut() }
    pub fn take<T: Any>(&mut self) -> Option<T> { self.extra.remove(&TypeId::of::<T>())?.downcast().ok().map(|b| *b) }

    /// how high whoever looks is over the ground, m
    pub fn height(&self) -> f64 { let e = self.camera.eye; (e[1] - self.ground(e[0], e[2]).unwrap_or(0.0)).max(0.0) }
    pub fn ground(&self, x: f64, z: f64) -> Option<f64> { self.site.as_ref()?.ground(x, z) }
    /// what is underfoot for whoever is that high there
    pub fn level(&self, x: f64, z: f64, from: f64) -> Option<f64> { self.site.as_ref()?.level(x, z, from) }
    /// The car as it is drawn: the ground between its wheels, and its turn, between the last two steps.
    pub fn car_pose(&self) -> (V, Quat) {
        let ((p, q), (c, r), a) = (self.was, self.now, self.alpha);
        let side = if (0..4).map(|i| q[i] * r[i]).sum::<f64>() < 0.0 { -1.0 } else { 1.0 };
        let mut t = [0, 1, 2, 3].map(|i| q[i] + (r[i] * side - q[i]) * a);
        let l = t.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9);
        t = t.map(|v| v / l);
        let drop = turn(t, [0.0, -self.car.as_ref().map_or(0.0, Car::contact_drop), 0.0]);
        ([0, 1, 2].map(|i| p[i] + (c[i] - p[i]) * a + drop[i]), t)
    }
    /// the player's place, or the camera's when there is no car
    pub fn here(&self) -> V { if let Some(r) = &self.rider { r.state.at } else if self.car.is_some() { self.now.0 } else { self.camera.eye } }
    /// the way the player faces, on the flat, and how fast they go
    pub fn heading(&self) -> ([f64; 2], f64) {
        if let Some(r) = &self.rider { let y = if r.row.on_foot() { r.state.look[0] } else { r.state.yaw }; let v = r.state.vel; return ([y.sin(), -y.cos()], car::hypot3(v[0], v[1], v[2])) }
        let f = turn(self.car_pose().1, [1.0, 0.0, 0.0]);
        ([f[0], f[2]], self.car.as_ref().map_or(0.0, |c| c.state.speed.abs()))
    }
    /// Puts the car on its wheels at a place. `yaw` 0 is east, growing to the south.
    pub fn place(&mut self, x: f64, z: f64, yaw: f64) {
        let y = self.ground(x, z).unwrap_or(0.0);
        let World { car: Some(car), physics, .. } = self else { return };
        car.place(physics, [x, y + 0.35 + 0.4, z], yaw);
        self.now = car.pose(&self.physics);
        self.was = self.now;
        self.camera.snap = true;
    }
    /// takes a car from the library, where the last one stood
    pub fn enter(&mut self, id: &str, level: Option<&str>) -> Result<(), String> {
        let def = self.library.car(id, level)?;
        let was = self.car.as_ref().map(|_| { let f = turn(self.now.1, [1.0, 0.0, 0.0]); (self.now.0, f[2].atan2(f[0])) });
        let car = Car::new(&mut self.physics, def.spec.clone(), def.profile.clone())?;
        if let Some(old) = self.car.replace(car) { old.free(&mut self.physics) }
        self.car_def = Some(def);
        if let Some((p, yaw)) = was { self.place(p[0], p[2], yaw) }
        Ok(())
    }
    /// `lane` at the wheel, for one more picture; who has stood against something for three seconds is put on the road again, a little further on
    pub fn cruise(&mut self, fast: f64, dt: f64) {
        self.hands = Some(self.lane(fast));
        self.stuck = if self.car.as_ref().is_some_and(|c| c.state.speed.abs() < 0.7) && !self.paused { self.stuck + dt } else { 0.0 };
        if self.stuck < 3.0 { return }
        self.stuck = 0.0;
        let (at, f) = (self.here(), self.heading().0);
        let Some((r, _, p, d)) = self.site.as_ref().and_then(|s| s.road_at(at[0] + f[0] * 25.0, at[2] + f[1] * 25.0, 400.0)) else { return };
        let way = if d[0] * f[0] + d[1] * f[1] < 0.0 { -1.0 } else { 1.0 };
        let (d, o) = ([d[0] * way, d[1] * way], self.site.as_ref().map_or(0.0, |s| s.roads[r].half / 2.0));
        self.place(p[0] - d[1] * o, p[1] + d[0] * o, d[1].atan2(d[0]))
    }
    /// a driver who looks a little way ahead and steers for the lane there
    pub fn lane(&self, fast: f64) -> Controls {
        let (Some(s), Some(c)) = (&self.site, &self.car) else { return Controls::default() };
        let (p, q) = c.pose(&self.physics);
        let f = turn(q, [1.0, 0.0, 0.0]);
        let far = 7.0 + c.state.speed.abs() * 0.6;
        let ahead = [p[0] + f[0] * far, p[2] + f[2] * far];
        let Some((half, mid, dir)) = s.decks.line(ahead[0], ahead[1], p[1]).map(|(r, half)| (half, r.p, r.d)).or_else(|| s.road_at(ahead[0], ahead[1], 40.0).map(|(r, _, mid, dir)| (s.roads[r].half, mid, dir))) else { return Controls { brake: 0.5, ..Default::default() } };
        let (way, off) = (if dir[0] * f[0] + dir[1] * f[2] < 0.0 { -1.0 } else { 1.0 }, half / 2.0);
        let (dx, dz) = (mid[0] - dir[1] * way * off - p[0], mid[1] + dir[0] * way * off - p[2]);
        let by = (f[0] * dz - f[2] * dx).atan2(f[0] * dx + f[2] * dz);
        let want = fast * (1.0 - by.abs() * 1.2).max(0.3);
        let over = c.state.speed - want;
        Controls { throttle: (-over * 0.25).clamp(0.0, 0.7), brake: ((over - 1.0) * 0.2).clamp(0.0, 1.0), steer: (by * 2.2).clamp(-1.0, 1.0), ..Default::default() }
    }
    /// the cars of the traffic to be drawn
    pub fn seats(&self) -> Vec<Seat> { match (&self.traffic, &self.site) { (Some(t), Some(s)) => (0..t.len()).map(|i| t.seat(i, s)).filter(|s| s.seen).collect(), _ => vec![] } }
}

/// an hour by the sun of a place, that many degrees east, on a day counted from 1970: milliseconds in UTC
pub fn by_the_sun(day: i64, hour: f64, east: f64) -> f64 { (day as f64 * 24.0 + hour - east / 15.0) * 3_600_000.0 }
/// what to begin with; `vehicles` are vehicle files, as text
#[derive(Clone, Debug)]
pub struct Start { pub vehicle: String, pub weather: Choice, pub handling: Option<String>, pub at: Option<[f64; 2]>, pub traffic: usize, pub seed: u32, pub date: Option<f64>, pub vehicles: Vec<String> }
impl Default for Start { fn default() -> Self { Start { vehicle: "drive".into(), weather: Choice::Clear, handling: None, at: None, traffic: 160, seed: 1, date: None, vehicles: vec![] } } }

pub struct Game { pub world: World, pub registry: Registry, pub clock: Clock, begin: Option<(Start, [f64; 2], f64)> }
impl Game {
    /// The subsystems and an empty world. Hang your own on `registry` before the first `frame`, or any time after.
    pub fn bare() -> Self {
        let mut r = Registry::default();
        systems(&mut r).expect("the built-in subsystems");
        Game { world: World::default(), registry: r, clock: Clock::default(), begin: None }
    }
    /// The world with its map and its traffic. Nobody is in it before `ready` has said yes.
    pub fn new(s: Start, site: Option<Site>) -> Result<Self, String> {
        let mut g = Game::bare();
        let w = &mut g.world;
        w.seed = s.seed;
        w.people = people::People::new(s.seed);
        if let Some(d) = s.date { w.date = d }
        for f in &s.vehicles { w.library.add(f)?; }
        // (a world with no map is in Maryland)
        w.weather = Weather::new(s.weather, site.as_ref().map_or([-76.7, 39.0], |s| s.place));
        let Some(site) = site else { return Ok(g) };
        let at = s.at.unwrap_or([0.0, 0.0]);
        // (on a large map the roads there are only read once somebody is there)
        let (at, yaw) = if site.pieces() { (at, f64::NAN) } else { beside(&site, at).unwrap_or((at, 0.0)) };
        w.camera.eye = [at[0], 0.0, at[1]];
        if s.traffic > 0 {
            let models: Vec<_> = w.library.suited("traffic").iter().filter_map(|id| w.library.car(id, None).ok()).map(|c| [c.size[0] / 2.0, c.size[2] / 2.0, c.size[1] / 2.0]).collect();
            let net = if site.pieces() { "W 3.6\n" } else { &site.network };
            w.traffic = Some(Roads::new(Network::read(net)?, s.seed, s.traffic, models));
        }
        w.site = Some(site);
        g.begin = Some((s, at, yaw));
        Ok(g)
    }
    /// Puts the player into the world once there is ground under them, and says whether they are. `wait`: stays until
    /// all of the ground is there; without it this is asked again for every picture.
    pub fn ready(&mut self, wait: bool) -> Result<bool, String> {
        let Game { world: w, begin, .. } = self;
        let Some((_, at, _)) = begin else { return Ok(true) };
        if let Some(s) = w.site.as_mut() { if wait { s.settle(at[0], at[1]) } else { s.stream(at[0], at[1]); if !s.near(at[0], at[1]) { return Ok(false) } } }
        let Some((s, mut at, mut yaw)) = begin.take() else { return Ok(true) };
        if let (true, Some(site)) = (yaw.is_nan(), w.site.as_mut()) {
            (at, yaw) = beside(site, at).unwrap_or((at, 0.0));
            w.camera.eye = [at[0], 0.0, at[1]];
            if wait { site.settle(at[0], at[1]) }
        }
        solid(w, usize::MAX);
        if w.library.is_car(&s.vehicle) {
            w.enter(&s.vehicle, s.handling.as_deref())?;
            w.place(at[0], at[1], yaw);
        } else {
            let y = w.ground(at[0], at[1]).unwrap_or(0.0);
            w.set_mode(&s.vehicle, Some(modes::place::From { at: [at[0], y + 0.1, at[1]], yaw: yaw + std::f64::consts::FRAC_PI_2, vel: [0.0; 3], exact: false }))?;
        }
        w.told.clear();
        Ok(true)
    }
    /// One picture's worth: whatever polls, as many steps as `dt` holds, and what follows once for the picture.
    pub fn frame(&mut self, dt: f64) -> u32 {
        let Game { world: w, registry: r, clock, .. } = self;
        w.scheme();
        w.input.begin(dt);
        r.run(w, Rate::Poll, dt);
        let (n, alpha) = if w.paused { (0, w.alpha) } else { clock.cut(dt) };
        for _ in 0..n {
            r.run(w, Rate::Step, clock.step);
            w.time += clock.step;
            w.date += clock.step * 1000.0 * w.rate;
            w.steps += 1;
        }
        w.alpha = alpha;
        r.run(w, Rate::Frame, dt);
        let faults = w.host.faults();
        w.said.extend(faults);
        w.frames += 1;
        w.input.end();
        n
    }
}

/// on the right of the nearest road, the way it was drawn, and that way
fn beside(site: &Site, at: [f64; 2]) -> Option<([f64; 2], f64)> { site.road_at(at[0], at[1], 1500.0).map(|(r, _, p, d)| { let o = site.roads[r].half / 2.0; ([p[0] - d[1] * o, p[1] + d[0] * o], d[1].atan2(d[0])) }) }

/// The ground and the houses near the player into the solid world. Once all is there, it is looked at again when the
/// player has gone some metres or the ground has changed.
fn solid(w: &mut World, budget: usize) {
    let at = w.here();
    let now = w.site.as_ref().map_or(0, |s| s.changes);
    if w.solid_at.is_some_and(|(p, c)| c == now && (p[0] - at[0]).abs().max((p[1] - at[2]).abs()) < 4.0) { return }
    let (was, some) = (w.walls.len(), w.terrain.len());
    let World { site: Some(site), terrain, physics, walls, posts, .. } = w else { return };
    let built = terrain.update(physics, at[0], at[2], budget, &|x, z| site.ground(x, z), &site.decks.mouths);
    let away = |m: &[f64; 2]| (m[0] - at[0]).hypot(m[1] - at[2]);
    walls.retain(|_, (m, h)| { let keep = away(m) < 220.0; if !keep { physics.remove(*h) } keep });
    let mut left = budget.saturating_mul(4);
    for b in site.buildings.iter() {
        // (a building is known by where it is: the list is another one when the player has gone on)
        let i = b.mid.map(f64::to_bits);
        if left == 0 { break }
        if away(&b.mid) > 150.0 || walls.contains_key(&i) { continue }
        let Some(y) = site.ground(b.mid[0], b.mid[1]) else { continue };
        use rapier3d::prelude::*;
        let n = b.ring.len() as u32;
        // walls from under the ground up, and a flat roof to stand on
        let points: Vec<_> = [y - 4.0, y + b.height].iter().flat_map(|h| b.ring.iter().map(|p| Vector::new(p[0] as f32, *h as f32, p[1] as f32).into())).collect();
        // Every face looks out of the house, whichever way its ring goes: a contact is only pushed the way its face looks.
        let area: f64 = (0..b.ring.len()).map(|i| { let (a, c) = (b.ring[i], b.ring[(i + 1) % b.ring.len()]); a[0] * c[1] - c[0] * a[1] }).sum();
        let out = |[a, b, c]: [u32; 3]| if area > 0.0 { [a, c, b] } else { [a, b, c] };
        let faces: Vec<_> = (0..n).flat_map(|k| { let j = (k + 1) % n; [out([k, j, n + j]), out([k, n + j, n + k])] }).chain(plan::ears(&b.ring).iter().map(|t| [n + t[0] as u32, n + t[2] as u32, n + t[1] as u32])).collect();
        if let Ok(c) = ColliderBuilder::trimesh_with_flags(points, faces, TriMeshFlags::FIX_INTERNAL_EDGES) { walls.insert(i, (b.mid, physics.fixed([0.0; 3], Physics::describe(c.friction(0.8), Layer::Structure, true)))); left -= 1 }
    }
    // and the decks round about, sixty metres or so at a time
    for d in &site.decks.all { for from in (0..d.rows.len() - 1).step_by(12) {
        let to = (from + 12).min(d.rows.len() - 1);
        let (a, b) = (&d.rows[from], &d.rows[to]);
        let mid = [(a.p[0] + b.p[0]) / 2.0, (a.p[1] + b.p[1]) / 2.0];
        let i = [mid[0].to_bits(), mid[1].to_bits() ^ a.y.to_bits()];
        if left == 0 { break }
        if away(&mid) > 170.0 || walls.contains_key(&i) { continue }
        use rapier3d::prelude::*;
        let faces: Vec<_> = bridge::shape(site, d, &|k| k >= from && k < to, &|p| site.ground(p[0], p[1])).into_iter().filter(|f| f.solid).collect();
        let points: Vec<_> = faces.iter().flat_map(|f| f.at).map(|p| Vector::new(p[0] as f32, p[1] as f32, p[2] as f32).into()).collect();
        let idx = (0..faces.len() as u32).flat_map(|f| [[f * 4, f * 4 + 1, f * 4 + 2], [f * 4, f * 4 + 2, f * 4 + 3]]).collect();
        // (a face that is no face, where a deck is let down to nothing, would be refused with all the others)
        if let Ok(c) = ColliderBuilder::trimesh_with_flags(points, idx, TriMeshFlags::FIX_INTERNAL_EDGES | TriMeshFlags::DELETE_DEGENERATE_TRIANGLES) { walls.insert(i, (mid, physics.fixed([0.0; 3], Physics::describe(c.friction(0.9), Layer::Structure, true)))); left -= 1 }
    } }
    posts.retain(|_, (m, h)| { let keep = away(m) < 75.0; if !keep { physics.remove(*h) } keep });
    let had = posts.len();
    for p in site.tiles.values().filter_map(|t| t.posts.get()).flatten() {
        if away(&p.at) > 55.0 { continue }
        posts.entry(p.at.map(f64::to_bits)).or_insert_with(|| (p.at, physics.fixed([0.0; 3], physics::Physics::describe(p.collider().friction(0.6), physics::Layer::Structure, true))));
    }
    let still = posts.len() == had && built == 0 && left > 0 && walls.len() == was && terrain.len() == some;
    w.solid_at = still.then_some(([at[0], at[2]], now));
}

/// The built-in subsystems, by name and order. This list is the game loop.
fn systems(r: &mut Registry) -> Result<(), String> {
    r.add("weather.tick", 900, Rate::Frame, |w, dt| { let at = w.camera.eye; w.weather.tick(w.date, if w.paused { 0.0 } else { dt }, [at[0], at[2]], w.time); })?;
    r.add("input.read", 100, Rate::Poll, |w, dt| {
        w.keys(dt);
        w.controls = if w.car.is_some() { w.hands.unwrap_or_else(|| w.input.drive()) } else { Controls::default() };
    })?;
    r.add("site.stream", 200, Rate::Poll, |w, _| {
        let at = w.here();
        let Some(s) = &mut w.site else { return };
        let bad = s.broken.len();
        if w.patient { s.settle(at[0], at[2]) } else { s.stream(at[0], at[2]); }
        if let (Some(t), Some(text)) = (&mut w.traffic, s.fresh.take()) { match Network::read(&text) { Ok(n) => t.streets(n), Err(e) => w.said.push(format!("the streets here cannot be read: {e}")) } }
        if s.pieces() { if let Some(t) = &mut w.traffic { t.gather(at[0], -at[2]) } }
        w.said.extend(s.broken.values().skip(bad).map(|e| format!("a piece of the ground is missing: {e}")));
    })?;
    r.add("site.solid", 300, Rate::Poll, |w, _| solid(w, if w.patient { usize::MAX } else { 2 }))?;

    r.add("vehicle.step", 100, Rate::Step, |w, dt| {
        let World { car: Some(car), physics, site, controls, weather, .. } = w else { return };
        car.control(*controls);
        car.weather = weather.look.grip;
        let site = site.as_ref();
        // a ramp a metre wide at the edge of the road, 0.3 m past it
        let grip = |x: f64, y: f64, z: f64| site.and_then(|s| s.edge(x, z)).map_or(if site.is_some() { 0.0 } else { 1.0 }, |d| 1.0 - (d - 0.3).clamp(0.0, 1.0)).max(if site.is_some_and(|s| s.decks.over(x, z, 0.6).any(|d| (d.1 - y).abs() < 1.0)) { 1.0 } else { 0.0 });
        car.tick(physics, dt, Some(&grip));
    })?;
    r.lens("vehicle.step", Lens { sub: VEHICLE_STEP, lay: lay_car, take: take_car })?;
    r.add("rider.step", 150, Rate::Step, |w, dt| { w.walk(dt); w.idle(dt) })?;
    r.add("traffic.step", 200, Rate::Step, |w, dt| {
        let at = w.here();
        let afoot = w.rider.as_ref().filter(|r| r.state.grounded && r.row.medium != modes::row::Medium::Water).map(|r| Obstacle { x: at[0], z: at[2], vx: r.state.vel[0], vz: r.state.vel[2], length: (r.row.body.radius * 2.4).max(1.0) });
        let player = w.car.as_ref().map(|c| { let v = c.velocity(&w.physics); Obstacle { x: at[0], z: at[2], vx: v[0], vz: v[2], length: c.spec.half_length * 2.0 } }).or(afoot);
        let walkers = w.in_road();
        let World { traffic: Some(t), site: Some(site), physics, host, .. } = w else { return };
        t.step(dt, player, &walkers, host.as_mut());
        t.solid(physics, site, at[0], at[2]);
    })?;
    r.add("physics.step", 300, Rate::Step, |w, _| {
        // where there is no ground yet the car waits for it, and does not fall through
        let at = w.here();
        let hold = w.car.is_some() && w.site.is_some() && !w.terrain.has(at[0], at[2]);
        if hold { if let Some(c) = &w.car { let v = c.velocity(&w.physics); c.shove(&mut w.physics, v.map(|v| -v), [0.0; 3]) } }
        w.was = w.now;
        w.physics.step();
        if let Some(c) = &mut w.car { c.hit(&w.physics); w.now = c.pose(&w.physics) }
    })?;
    r.lens("physics.step", Lens { sub: PHYSICS_STEP, lay: |w, _, b| b.copy_from_slice(&w.physics.gravity), take: |w, _, b| if let Ok(g) = b.try_into() { w.physics.gravity = g } })?;

    r.add("people.walk", 50, Rate::Frame, |w, dt| if !w.paused { w.stroll(dt) })?;
    r.add("camera.place", 100, Rate::Frame, |w, dt| {
        if w.camera.taken { return }
        if let Some(mut r) = w.rider.take() {
            let (mut c, a) = (w.camera.clone(), if w.paused { 1.0 } else { w.alpha });
            let around = modes::around::PhysicsAround { physics: &w.physics, land: &rides::Ground(w.site.as_ref(), r.state.at[1]), skip: [r.solid(), None] };
            let from = c.eye[1];
            r.film(&mut c, a, dt, &around, &|x, z| w.level(x, z, from));
            (w.camera, w.rider) = (c, Some(r));
            return
        }
        let Some(def) = &w.car_def else { return };
        let (pos, q) = w.car_pose();
        let seen = Seen { pos, forward: turn(q, [1.0, 0.0, 0.0]), right: turn(q, [0.0, 0.0, 1.0]), back: def.back, up: def.up };
        let (mut c, look) = (w.camera.clone(), w.input.look());
        let from = c.eye[1];
        c.follow(&seen, look, dt, &|x, z| w.level(x, z, from));
        // not through a house: as far back as there is room
        let (from, to) = (camera::add(pos, c.up, 1.2), c.eye);
        let d = camera::add(to, from, -1.0);
        if let Some((t, ..)) = w.physics.ray(from, d, 1.0, physics::only(Layer::Structure), None) { let l = car::hypot3(d[0], d[1], d[2]); c.eye = camera::add(from, d, (t - 0.4 / l).max(0.6 / l)) }
        w.camera = c;
    })?;
    r.lens("camera.place", Lens { sub: CAMERA_PLACE, lay: |w, _, b| {
        let ((p, q), c) = (w.car_pose(), &w.camera);
        let (p, f, v) = w.rider.as_ref().map_or((p, turn(q, [1.0, 0.0, 0.0]), w.car.as_ref().map_or(0.0, |c| c.state.speed)), |r| (r.state.at, modes::air::axes(r.state.yaw, r.state.pitch, r.state.roll)[0], r.state.speed));
        let all = [p[0], p[1], p[2], f[0], f[1], f[2], v, c.eye[0], c.eye[1], c.eye[2], c.at[0], c.at[1], c.at[2], c.fov];
        b.copy_from_slice(&all)
    }, take: |w, _, b| { w.camera.eye = [b[7], b[8], b[9]]; w.camera.at = [b[10], b[11], b[12]]; w.camera.fov = b[13].clamp(5.0, 150.0) } })?;
    Ok(())
}
fn lay_car(w: &World, _: Phase, b: &mut [f64]) {
    let Some(c) = &w.car else { return };
    let ((p, q), v, i) = (w.now, c.velocity(&w.physics), w.controls);
    let (f, u) = (turn(q, [1.0, 0.0, 0.0]), turn(q, [0.0, 1.0, 0.0]));
    b[24] = w.level(p[0], p[2], p[1]).map_or(1e9, |g| p[1] - g);
    b[..18].copy_from_slice(&[0.0, p[0], p[1], p[2], f[0], f[1], f[2], u[0], u[1], u[2], v[0], v[1], v[2], f64::from(c.state.grounded), i.throttle, i.brake, i.steer, f64::from(u8::from(i.handbrake))]);
}
fn take_car(w: &mut World, phase: Phase, b: &[f64]) {
    if phase == Phase::Pre {
        w.controls = Controls { throttle: b[14].clamp(0.0, 1.0), brake: b[15].clamp(0.0, 1.0), steer: b[16].clamp(-1.0, 1.0), handbrake: b[17] > 0.5, pitch: w.controls.pitch };
        return
    }
    let World { car: Some(c), physics, .. } = w else { return };
    c.shove(physics, [b[18], b[19], b[20]], [b[21], b[22], b[23]]);
    // its own step did not run, and that is where it would have looked how fast it goes
    if phase == Phase::Replace { c.look(physics) }
}
