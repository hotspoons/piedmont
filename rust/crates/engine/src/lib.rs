//! The game outside a page: a loop that steps a world in equal parts of a second, and the subsystems that make up the
//! step, each of which other code can go before, after or instead of (`registry`). There is no window and no
//! graphics card in here: `crates/app` has both, and a test has neither.
/// the very one the world is made with, for whoever builds on this crate
pub use rapier3d;
pub use piedmont_make as make;
pub mod zones;
pub mod points;
pub mod legs;
pub mod level;
pub mod hunt;
pub mod moorings;
pub mod armout;
pub mod arms;
pub mod doors;
pub mod bridge;
pub mod bridgework;
pub mod fight;
pub mod fists;
pub mod camera;
pub mod car;
pub mod clock;
pub mod dents;
pub mod feel;
pub mod files;
pub mod flights;
pub mod fly;
pub mod handling;
pub mod hand;
pub mod held;
pub mod input;
pub mod hits;
pub mod knock;
pub mod looks;
pub mod settings; pub mod speed;
pub mod lots;
pub mod modes;
pub mod mouth;
pub mod meet;
pub mod outer;
pub mod parked;
pub mod part;
pub mod people;
pub mod physics;
pub mod power;
pub mod stand;
pub mod plan;
pub mod ends;
pub mod reach;
pub mod questions;
pub mod race;
pub mod stunts;
pub mod papers;
pub mod theme;
pub mod regions;
pub mod registry;
pub mod rides;
pub mod roads;
pub mod net;
pub mod green;
pub mod night;
pub mod route;
pub mod site;
pub mod solid;
pub mod streams;
pub mod sun;
pub mod tunnel;
pub mod vehicles;
pub mod water;
pub mod wake;
pub mod waves;
pub mod weather;
pub mod wreck;

use crate::modes::{place::{open_way, water_room}, row::Medium};
use camera::{Camera, Seen};
use car::{turn, Car, Controls, Quat, V};
use clock::Clock;
use input::Input;
use physics::{Physics, Terrain};
use piedmont_core::{hooks::{Alone, Host, Phase, CAMERA_PLACE, PHYSICS_STEP, VEHICLE_STEP}, net::Network};
use registry::{Lens, Rate, Registry};
use rides::{Left, Rider, Rules, Told, View};
use roads::{Obstacle, Roads, Seat};
use site::Site;
use weather::{Choice, Weather};
use std::{any::{Any, TypeId}, collections::HashMap};

/// `on`: nothing is written over the picture now but `hint`, at its foot; `name`: where they are, in large letters for as many seconds as are `left`
#[derive(Clone, Debug, Default)]
pub struct Aloft { pub on: bool, pub name: String, pub left: f64, pub hint: String }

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
    pub wishes: looks::Wishes,
    pub input: Input,
    /// somebody else at the wheel: a test, a script
    pub hands: Option<Controls>,
    /// what the driver asks for in this step
    pub controls: Controls,
    pub library: vehicles::Library, pub site: Option<Site>, pub physics: Physics, pub terrain: Terrain,
    pub car: Option<Car>, pub car_def: Option<vehicles::CarDef>, was: (V, Quat), now: (V, Quat),
    /// the player in anything that is not a car; then `car` is none
    pub rider: Option<Rider>,
    /// somebody is on their way over the map to a far place
    pub aloft: Aloft,
    /// nobody is there and the camera flies; whoever the player was waits where they were left
    pub fly: Option<fly::Fly>, pub flying: fly::Flying,
    /// the car is seen from its seat
    pub seated: bool,
    /// what L said of the lamps, and whether it was night then: it holds until that changes
    lamps: Option<(bool, bool)>,
    /// the vehicle that was said of, once they are out of it: its number
    lamps_of: u32,
    /// what stands about with nobody in it
    pub left: Vec<Left>,
    /// what boats did to the water
    pub wake: wake::Wake,
    pub rules: Rules,
    /// what the player got into and out of, for whoever wants to know; a program empties it
    pub told: Vec<Told>,
    views: HashMap<String, View>, last_foot: String, /** what the player was in last, of each group */ last_of: std::collections::BTreeMap<vehicles::Group, String>, before_walk: String, count: u32, /** how damaged each car was when it was last got out of by the list */ worn: HashMap<String, f64>,
    pub traffic: Option<Roads>, pub people: people::People, pub camera: Camera,
    /// over the camera
    pub weather: Weather,
    /// Who makes houses and rooms instead of the engine (docs/dev/makers.md). It is looked at when a map is opened: who comes later is asked on the next one.
    pub makers: piedmont_make::Table,
    /// the WebAssembly modules and the scripts
    pub host: Box<dyn Host>,
    extra: HashMap<TypeId, Box<dyn Any>>,
    /** what of the map is solid near by */ pub solid: solid::Solid, /** the parked cars that are, and those that are not where they were */ pub standing: parked::Standing, stuck: f64, /** holds after a jump, and catches who is under the ground */ pub net: net::Net,
    /// guns and missiles, and what they did
    pub arms: arms::Arms,
    /// the air traffic
    pub flights: flights::Flights,
    /// what animals leave behind
    pub heaps: mouth::Heaps, /** the player's own */ pub fists: fists::Fists, /** how many stunts there are by rule */ pub stunting: stunts::Often,
    /// what somebody should know, oldest first; whoever has a screen or a terminal empties it
    pub said: Vec<String>,
    /// lines drawn over the picture, without solids or shadows: handles, outlines, a grid
    pub lines: Vec<Line>,
}
/// a line drawn over the picture: from one place to another, and its colour with how much of it is there
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Line { pub a: V, pub b: V, pub tint: [f32; 4] }
/// what a pointer hit: where, the way the surface looks, how far, and what it is
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hit { pub at: V, pub n: V, pub far: f64, pub kind: &'static str }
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
    /// a word or a hint about each of them, and which one is in hand; none: the first that is not done
    pub hints: Vec<String>, pub pick: Option<usize>,
    /// the way it ended, once it has
    pub end: Option<String>,
    pub marks: Vec<Mark>,
    /// posts at places, metres east and south, and their colour
    pub pins: Vec<([f64; 2], [f32; 3])>,
    /// what the way in would do from here
    pub prompt: Option<String>,
    /// what a key that is being held will bring, and how much of the time is over, 0 to 1
    pub hold: Option<(&'static str, f64)>,
    /// a menu of the game's own
    pub menu: Option<Choices>,
    /// how whoever plays is, and what they have in the hand
    pub person: Person,
    /// what there is to do is folded up; nothing of all this is shown
    pub folded: bool, pub hidden: bool,
}
/// How somebody is and what they have, in a game that has fights or magic. `health` and `breath` go from 0 to 1; none: nothing here could change it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Person { pub health: Option<f64>, pub breath: Option<f64>, /** somebody means them harm just now */ pub danger: bool, pub spells: Vec<Spell>, /** what is in the hand, and what is left in it */ pub weapon: Option<(String, String)>, /** what the weapon is called in the game's files and of what kind it is, which its picture goes by; empty: it goes by its name */ pub arm: [String; 2] }
/// `cooling`: 1 when it has only just been cast, 0 when it can be again; `dear`: there is not breath enough for it
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Spell { pub name: String, pub cooling: f64, pub picked: bool, pub dear: bool, /** what it is called in the game's files, and what it does */ pub what: [String; 2] }
/// A game's menu: its rows with a quieter word at the end of each, whether that one can be had, and which one is chosen.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Choices { pub title: String, pub rows: Vec<(String, String, bool)>, pub at: usize, /** how many are under it */ pub depth: usize }
impl Default for World {
    fn default() -> Self {
        World {
            makers: Default::default(),
            date: by_the_sun(20_741, 14.0, -76.7), rate: 1.0, time: 0.0, steps: 0, frames: 0, alpha: 1.0, paused: false, patient: false, seed: 1, board: Board::default(), wishes: Default::default(), input: Input::default(), hands: None, controls: Controls::default(), library: Default::default(), site: None, physics: Default::default(), terrain: Default::default(),
            fists: Default::default(), stunting: Default::default(), car: None, car_def: None, was: ([0.0; 3], [0.0, 0.0, 0.0, 1.0]), now: ([0.0; 3], [0.0, 0.0, 0.0, 1.0]), rider: None, fly: None, last_of: Default::default(), aloft: Aloft::default(), flying: Default::default(), seated: false, lamps: None, lamps_of: 0, left: vec![], wake: Default::default(), rules: Rules::default(), told: vec![], views: HashMap::new(), last_foot: "walk-third".into(), before_walk: "drive".into(), count: 0, worn: HashMap::new(), weather: Weather::new(Choice::Clear, [-76.7, 39.0]), traffic: None, people: people::People::new(1), camera: Camera::default(), host: Box::new(Alone), extra: HashMap::new(), solid: solid::Solid::default(), standing: parked::Standing::default(), stuck: 0.0, arms: arms::Arms::default(), flights: Default::default(), heaps: mouth::Heaps::default(), net: net::Net::default(), said: vec![], lines: vec![],
        }
    }
}
impl World {
    pub fn put<T: Any>(&mut self, t: T) { self.extra.insert(TypeId::of::<T>(), Box::new(t)); }
    pub fn get<T: Any>(&self) -> Option<&T> { self.extra.get(&TypeId::of::<T>())?.downcast_ref() }
    pub fn get_mut<T: Any>(&mut self) -> Option<&mut T> { self.extra.get_mut(&TypeId::of::<T>())?.downcast_mut() }
    pub fn take<T: Any>(&mut self) -> Option<T> { self.extra.remove(&TypeId::of::<T>())?.downcast().ok().map(|b| *b) }

    /// everybody in here with numbers to be turned
    pub fn tuned(&mut self, f: &mut dyn FnMut(&mut dyn piedmont_tune::Tuned)) {
        f(&mut self.weather.falling); f(&mut self.weather.clouds); f(&mut self.camera.chase); f(&mut self.camera.felt.knobs); f(&mut self.flying); f(&mut self.people); f(&mut self.arms); f(&mut self.flights.numbers); f(&mut self.solid.wreck.numbers); f(&mut self.standing); f(&mut self.physics); f(&mut self.stunting); f(&mut self.fists.rules);
        if let Some(t) = &mut self.traffic { f(&mut t.driving) }
        if let Some(s) = &mut self.site { f(&mut s.tide) }
        if let (Some(car), Some(def)) = (&mut self.car, &self.car_def) { f(&mut handling::Handling { car, physics: &mut self.physics, own: &def.profile }) }
    }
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
    /// where whoever looks is: what is about them is what is loaded
    pub fn seen_from(&self) -> V { self.fly.as_ref().map_or_else(|| self.here(), |f| f.eye) }
    /// the player sees with the eyes of whoever they are, and not that one
    pub fn first(&self) -> bool { self.fly.is_none() && self.rider.as_ref().map_or(self.seated && self.car.is_some(), |r| r.view == View::First) }
    /// where to go and what is there, metres east and south: what a game says, or else what the races do
    pub fn goal(&self) -> Option<([f64; 2], String)> { self.board.waypoint.clone().or_else(|| self.race_goal()) }
    /// 0 by day, 1 in the dark
    pub fn night(&self) -> f64 { let at = self.site.as_ref().map_or([-76.7, 39.0], |s| s.place); let t = ((sun::sun(self.date, at[1], at[0]).0 + 6.0) / 10.0).clamp(0.0, 1.0); 1.0 - t * t * (3.0 - 2.0 * t) }
    /// how lit the player's own lamps are: the night, or what L said while that night or day lasts
    pub fn lit(&self) -> f64 { let n = self.night(); match self.lamps { Some((on, was)) if (n > 0.5) == was => f64::from(u8::from(on)), _ => n } }
    /// the way the player faces, on the flat, and how fast they go
    pub fn heading(&self) -> ([f64; 2], f64) {
        if let Some(r) = &self.rider { let y = if r.row.on_foot() { r.state.look[0] } else { r.state.yaw }; let v = r.state.vel; return ([y.sin(), -y.cos()], car::hypot3(v[0], v[1], v[2])) }
        let f = turn(self.car_pose().1, [1.0, 0.0, 0.0]);
        ([f[0], f[2]], self.car.as_ref().map_or(0.0, |c| c.state.speed.abs()))
    }
    /// Somebody else places the camera: metres east, up and south, and the lens in degrees. The game leaves it there.
    pub fn pose(&mut self, eye: V, at: V, fov: f64) {
        (self.camera.taken, self.camera.eye, self.camera.at, self.camera.up, self.camera.fov, self.camera.snap) = (true, eye, at, [0.0, 1.0, 0.0], fov, true);
    }
    /// the camera follows whoever is in the world again
    pub fn free(&mut self) { self.camera.taken = false }
    /// the ray from the camera through a place in the picture, 0 to 1 across and down
    pub fn through(&self, x: f64, y: f64, size: [u32; 2]) -> (V, V) {
        let (at, up, fov) = self.camera.seen();
        let eye = self.camera.eye;
        let sub = |a: V, b: V| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
        let unit = |a: V| { let l = car::hypot3(a[0], a[1], a[2]).max(1e-9); a.map(|v| v / l) };
        let cross = camera::cross;
        let ahead = unit(sub(at, eye));
        let right = unit(cross(ahead, up));
        let up = unit(cross(right, ahead));
        let t = (fov.to_radians() / 2.0).tan();
        let (w, h) = (size[0].max(1) as f64, size[1].max(1) as f64);
        let (nx, ny) = ((2.0 * x - 1.0) * t * w / h, (1.0 - 2.0 * y) * t);
        (eye, unit([ahead[0] + right[0] * nx + up[0] * ny, ahead[1] + right[1] * nx + up[1] * ny, ahead[2] + right[2] * nx + up[2] * ny]))
    }
    /// what a ray hits first, if anything: the ground, what stands on it, a car, a person
    pub fn hit(&self, from: V, dir: V, far: f64) -> Option<Hit> {
        let (t, n, c) = self.physics.ray(from, dir, far, physics::pick_query(), None)?;
        let at = [from[0] + dir[0] * t, from[1] + dir[1] * t, from[2] + dir[2] * t];
        Some(Hit { at, n, far: t, kind: self.physics.colliders.get(c).map_or("solid", physics::kind_of) })
    }
    /// what is under a place in the picture
    pub fn under(&self, x: f64, y: f64, size: [u32; 2], far: f64) -> Option<Hit> { let (from, dir) = self.through(x, y, size); self.hit(from, dir, far) }
    /// Puts the car on its wheels at a place. `yaw` 0 is east, growing to the south.
    pub fn place(&mut self, x: f64, z: f64, yaw: f64) {
        let y = self.ground(x, z).unwrap_or(0.0);
        self.set_down([x, y, z], yaw)
    }
    /// the same, on something that is that high: a bridge
    pub fn set_down(&mut self, [x, y, z]: V, yaw: f64) {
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
        let way = if dir[0] * f[0] + dir[1] * f[2] < 0.0 { -1.0 } else { 1.0 };
        let off = self.room_beside(mid, [dir[0] * way, dir[1] * way], half / 2.0);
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
        for f in &s.vehicles {
            w.library.add(f)?;
            // (one that says how it is measured as an aircraft flies in the air traffic too)
            if let Some(a) = serde_json::from_str::<serde_json::Value>(f).ok().filter(|d| d["aircraft"].is_object()) { w.flights.kinds.add(&a["aircraft"])? }
        }
        // (now, and not when somebody first changes vehicles)
        w.library.tabs();
        // (a world with no map is in Maryland)
        w.weather = Weather::new(s.weather, site.as_ref().map_or([-76.7, 39.0], |s| s.place));
        let Some(mut site) = site else { return Ok(g) };
        // (a map opens at its home, if it has one and nobody said where)
        let home = site.papers.iter().find(|p| p.0 == "points.json").and_then(|p| serde_json::from_str(&p.1).ok()).and_then(|d| points::Points::read(&d, |_| true).0.home().map(|h| [h.at[0], -h.at[1]]));
        let at = s.at.or(home).unwrap_or([0.0, 0.0]);
        // (on a large map the roads there are only read once somebody is there)
        // (and a boat is looked for from the place itself)
        let afloat = w.library.row(&s.vehicle).is_ok_and(|r| r.medium == Medium::Water);
        let (at, yaw) = if site.pieces() || afloat { (at, f64::NAN) } else { beside(&site, at).unwrap_or((at, 0.0)) };
        w.camera.eye = [at[0], 0.0, at[1]];
        if s.traffic > 0 {
            let net = if site.pieces() { "W 3.6\n" } else { &site.network };
            w.traffic = Some(Roads::new(Network::read(net)?, s.seed, s.traffic, w.library.traffic(), Some(&site.plan.floors), w.night() > 0.5));
        }
        let papers = std::mem::take(&mut site.papers);
        w.site = Some(site);
        for (name, text) in papers { w.paper(&name, &text) }
        g.begin = Some((s, at, yaw));
        Ok(g)
    }
    /// How much of the ground is still to come before `ready` need not wait for any: for whoever shows a picture meanwhile, and asks again.
    pub fn coming(&mut self) -> usize { let at = self.begin.as_ref().map(|b| b.1); match (at, self.world.site.as_mut()) { (Some(at), Some(s)) => s.settling(at[0], at[1]), _ => 0 } }
    /// Puts the player into the world once there is ground under them, and says whether they are. `wait`: stays until
    /// all of the ground is there; without it this is asked again for every picture.
    pub fn ready(&mut self, wait: bool) -> Result<bool, String> {
        let Game { world: w, begin, .. } = self;
        let Some((start, at, _)) = begin else { return Ok(true) };
        if let Some(s) = w.site.as_mut() { if wait { s.settle(at[0], at[1]) } else { s.stream(at[0], at[1]); if !s.near(at[0], at[1]) { return Ok(false) } } }
        // (a boat waits for its water: whether the sea is near is only known by the ground round it)
        let boat = w.library.row(&start.vehicle).ok().filter(|r| r.medium == Medium::Water);
        let room = boat.as_ref().and_then(|b| w.around(None, |a| water_room(b, [at[0], w.ground(at[0], at[1]).unwrap_or(0.0), at[1]], a, rides::COAST).map(|p| (p, open_way(p, a)))));
        if !wait && boat.is_some() && w.site.as_ref().is_some_and(|s| !s.known(at[0], at[1], room.map_or(site::SEEN, |(p, _)| (p[0] - at[0]).hypot(p[2] - at[1]) + 50.0))) { return Ok(false) }
        let Some((mut s, mut at, mut yaw)) = begin.take() else { return Ok(true) };
        // (and where there is none they stand by the road, and are told)
        match (room, boat) { (Some((p, way)), _) => (at, yaw) = ([p[0], p[2]], way - std::f64::consts::FRAC_PI_2), (_, Some(b)) => { w.said.push(rides::no_water(&b)); s.vehicle = w.last_foot.clone(); yaw = f64::NAN } _ => {} }
        if let (true, Some(site)) = (yaw.is_nan(), w.site.as_mut()) { (at, yaw) = beside(site, at).unwrap_or((at, 0.0)) }
        w.camera.eye = [at[0], 0.0, at[1]];
        if let (true, Some(site)) = (wait, w.site.as_mut()) { site.settle(at[0], at[1]) }
        solid::solid(w, usize::MAX);
        if w.library.is_car(&s.vehicle) {
            w.enter(&s.vehicle, s.handling.as_deref())?;
            w.place(at[0], at[1], yaw);
        } else {
            let y = w.ground(at[0], at[1]).unwrap_or(0.0);
            w.set_mode(&s.vehicle, Some(modes::place::From { at: [at[0], y + 0.1, at[1]], yaw: yaw + std::f64::consts::FRAC_PI_2, vel: [0.0; 3], exact: false }))?;
        }
        if s.at.is_none() { if let Some(h) = w.points().and_then(|p| p.home()).cloned() { w.go_to(&h, None)? } }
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
        let wrong = w.makers.wrong();
        w.said.extend(wrong);
        w.frames += 1;
        w.input.end();
        n
    }
}

/// on the right of the nearest road, the way it was drawn, and that way
fn beside(site: &Site, at: [f64; 2]) -> Option<([f64; 2], f64)> { site.road_at(at[0], at[1], 1500.0).map(|(r, _, p, d)| { let o = site.roads[r].half / 2.0; ([p[0] - d[1] * o, p[1] + d[0] * o], d[1].atan2(d[0])) }) }

/// The built-in subsystems, by name and order. This list is the game loop.
fn systems(r: &mut Registry) -> Result<(), String> {
    r.add("races", 60, Rate::Frame, race::tick)?;
    r.add("stunts.build", 61, Rate::Frame, stunts::build)?;
    r.add("level", 62, Rate::Frame, level::tick)?;
    r.add("questions", 63, Rate::Frame, questions::tick)?;
    r.add("moorings", 63, Rate::Frame, moorings::tick)?;
    r.add("looks", 880, Rate::Frame, |w, dt| if !w.paused { w.looks_on(dt) })?;
    r.add("wake", 890, Rate::Frame, |w, dt| if !w.paused { wake::tick(w, dt) })?;
    r.add("weather.tick", 900, Rate::Frame, |w, dt| { let (at, dt) = (w.camera.eye, if w.paused { 0.0 } else { dt }); w.weather.tick(w.date, dt, [at[0], at[2]], w.time); if let Some(s) = &mut w.site { s.waves.tick(weather::wind_at(&w.weather.air, 10.0), dt); s.now = w.time; s.reach_out([at[0], at[2]], w.patient) } })?;
    r.add("input.read", 100, Rate::Poll, |w, dt| {
        w.keys(dt);
        w.controls = if w.fly.is_some() { Controls { handbrake: true, ..Default::default() } } else if w.car.is_some() { w.hands.unwrap_or_else(|| w.input.drive()) } else { Controls::default() };
    })?;
    r.add("site.stream", 200, Rate::Poll, |w, _| {
        let (at, night) = (w.seen_from(), w.night() > 0.5);
        let Some(s) = &mut w.site else { return };
        let bad = s.lacks().count();
        if w.patient { s.settle(at[0], at[2]) } else { s.stream(at[0], at[2]); }
        if let (Some(t), Some(text)) = (&mut w.traffic, s.fresh.take()) { match Network::read(&text) { Ok(n) => t.streets(n), Err(e) => w.said.push(format!("the streets here cannot be read: {e}")) } }
        if s.pieces() { if let Some(t) = &mut w.traffic { t.gather(at[0], -at[2], s.built.as_ref().unwrap_or(&s.plan.floors), night) } }
        w.said.extend(s.lacks().skip(bad).map(|e| format!("a piece of the ground is missing: {e}")));
    })?;
    r.add("site.solid", 300, Rate::Poll, |w, _| solid::solid(w, if w.patient { usize::MAX } else { solid::STEP }))?;

    r.add("site.doors", 310, Rate::Poll, doors::doors)?;
    r.add("stunts.hold", 95, Rate::Step, stunts::hold)?;
    r.add("vehicle.step", 100, Rate::Step, |w, dt| {
        let World { car: Some(car), physics, site, controls, weather, extra, .. } = w else { return };
        let stunts = extra.get(&TypeId::of::<stunts::Stunts>()).and_then(|s| s.downcast_ref::<stunts::Stunts>());
        car.control(*controls);
        car.weather = weather.look.grip;
        let site = site.as_ref();
        // a ramp a metre wide at the edge of the road, 0.3 m past it
        let grip = |x: f64, y: f64, z: f64| site.and_then(|s| s.edge(x, z)).map_or(if site.is_some() { 0.0 } else { 1.0 }, |d| 1.0 - (d - 0.3).clamp(0.0, 1.0)).max(if site.is_some_and(|s| s.parked(x, z)) { 1.0 } else { 0.0 }).max(if site.is_some_and(|s| s.decks.over(x, z, 0.6).any(|d| (d.1 - y).abs() < 1.0)) || stunts.is_some_and(|s| s.on([x, -z, y])) { 1.0 } else { 0.0 });
        car.tick(physics, dt, Some(&grip));
    })?;
    r.lens("vehicle.step", Lens { sub: VEHICLE_STEP, lay: lay_car, take: take_car })?;
    r.add("wreck.ram", 140, Rate::Step, |w, dt| { w.ram(dt); w.fall(dt) })?;
    r.add("rider.step", 150, Rate::Step, |w, dt| { w.walk(dt); w.knocked(dt); w.idle(dt) })?;
    r.add("arms.fly", 160, Rate::Step, |w, dt| w.fly_on(dt))?;
    r.add("parked.step", 190, Rate::Step, |w, _| { w.standing(); w.tell_drivers() })?;
    r.add("solid.floors", 195, Rate::Step, |w, _| w.floors())?;
    r.add("traffic.step", 200, Rate::Step, |w, dt| {
        let at = w.here();
        let afoot = w.rider.as_ref().filter(|r| r.state.grounded && r.row.medium != modes::row::Medium::Water).map(|r| Obstacle { x: at[0], z: at[2], vx: r.state.vel[0], vz: r.state.vel[2], length: (r.row.body.radius * 2.4).max(1.0) });
        let player = w.car.as_ref().map(|c| { let v = c.velocity(&w.physics); Obstacle { x: at[0], z: at[2], vx: v[0], vz: v[2], length: c.spec.half_length * 2.0 } }).or(afoot);
        let walkers = w.in_road();
        let World { traffic: Some(t), site: Some(site), physics, host, arms, .. } = w else { return };
        t.step(dt, player, &walkers, host.as_mut());
        t.solid(physics, site, at[0], at[2], &mut arms.dents);
    })?;
    r.add("physics.step", 300, Rate::Step, |w, _| {
        // where there is no ground yet the car waits for it, and does not fall through
        let at = w.here();
        let hold = w.car.is_some() && w.site.is_some() && (w.net.holds() || !w.terrain.has(at[0], at[2]) && !w.site.as_ref().is_some_and(|s| s.nothing(at[0], at[2])));
        if hold { if let Some(c) = &w.car { let v = c.velocity(&w.physics); c.shove(&mut w.physics, v.map(|v| -v), [0.0; 3]) } }
        w.was = w.now;
        w.physics.step();
        if let Some(c) = &mut w.car { c.hit(&w.physics); w.now = c.pose(&w.physics) }
        w.dent();
    })?;
    r.lens("physics.step", Lens { sub: PHYSICS_STEP, lay: |w, _, b| b.copy_from_slice(&w.physics.gravity), take: |w, _, b| if let Ok(g) = b.try_into() { w.physics.gravity = g } })?;

    r.add("net.catch", 40, Rate::Frame, |w, dt| w.catch(dt))?;
    r.add("arms.fire", 45, Rate::Frame, |w, dt| if !w.paused { w.fade(dt); w.triggers(dt); w.arm_out(dt) })?;
    r.add("heaps.fall", 48, Rate::Frame, |w, dt| if !w.paused { w.heaps.step(dt, w.physics.falls()) })?;
    r.add("flights.tick", 49, Rate::Frame, |w, dt| if !w.paused { flights::tick(w, dt) })?;
    r.add("people.walk", 50, Rate::Frame, |w, dt| if !w.paused { w.stroll(dt) })?;
    r.add("camera.place", 100, Rate::Frame, |w, dt| {
        if w.camera.taken { return }
        if let Some(f) = &w.fly { (w.camera.eye, w.camera.at, w.camera.up, w.camera.snap) = (f.eye, f.at, f.up(), true); return }
        if let Some(mut r) = w.rider.take() {
            let (mut c, a) = (w.camera.clone(), if w.paused { 1.0 } else { w.alpha });
            let around = modes::around::PhysicsAround { physics: &w.physics, land: &rides::Ground(w.site.as_ref(), r.state.at[1]), skip: [r.solid(), None] };
            // (whether it is over the hill or in the tunnel under it, whoever it follows says)
            let from = r.state.at[1];
            r.film(&mut c, a, dt, &around, &|x, z| w.level(x, z, from));
            (w.camera, w.rider) = (c, Some(r));
            return
        }
        let Some(def) = &w.car_def else { return };
        let (pos, q) = w.car_pose();
        let seen = Seen { pos, forward: turn(q, [1.0, 0.0, 0.0]), right: turn(q, [0.0, 0.0, 1.0]), back: def.back, up: def.up };
        // (round a car, more is further up, and from there one looks down)
        let (mut c, look) = (w.camera.clone(), { let [x, y] = w.input.look(); [x, -y] });
        if w.seated { c.seat(&seen, def.head(), look, dt); w.camera = c; return }
        c.follow(&seen, look, dt, &|x, z| w.level(x, z, pos[1]));
        // under a tunnel's roof, and behind the car all the same
        if let Some(y) = w.site.as_ref().and_then(|s| s.under(c.eye[0], c.eye[2], pos[1])) { c.eye[1] = c.eye[1].min(y + tunnel::ROOM_LEAST - 0.5) }
        // not through a house: as far back as there is room
        let (from, to) = (camera::add(pos, c.up, 1.2), c.eye);
        let d = camera::add(to, from, -1.0);
        if let Some(t) = w.physics.sight(from, d) { let l = car::hypot3(d[0], d[1], d[2]); c.eye = camera::add(from, d, (t - 0.4 / l).max(0.6 / l)) }
        w.camera = c;
    })?;
    r.add("camera.feel", 110, Rate::Frame, speed::tick)?;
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_ray_through_the_middle_goes_where_the_camera_looks() {
        let mut w = World::default();
        w.pose([0.0, 10.0, 0.0], [0.0, 10.0, -10.0], 60.0);
        assert!(w.camera.taken);
        let (from, dir) = w.through(0.5, 0.5, [200, 100]);
        assert_eq!(from, [0.0, 10.0, 0.0]);
        assert!(dir[2] < -0.99 && dir[0].abs() < 0.02 && dir[1].abs() < 0.02, "{dir:?}");
        let (_, right) = w.through(1.0, 0.5, [200, 100]);
        assert!(right[0] > 0.2, "{right:?}");
        w.free();
        assert!(!w.camera.taken);
        assert!(w.hit([0.0, 10.0, 0.0], [0.0, -1.0, 0.0], 100.0).is_none());
    }
}
