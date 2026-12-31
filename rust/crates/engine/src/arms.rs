//! Guns and missiles on whatever the player is in, and what a blast does: `game/combat/` of the web game and the part of
//! its `main.ts` that joins it to the rest. A missile is no body of the physics but a point that is moved in every step,
//! with a ball sent ahead of it over the way it is about to go. Nothing that is fired ever meets what fired it, for as
//! long as it flies: a helicopter's rails are inside its own body, and in a turn every other missile went off in there.
use piedmont_tune::{Row, Tuned};
use crate::{armout::ArmOut, camera::{add, cross, unit}, car::{dot, hypot3, turn, Quat, V}, modes::{air::axes, row::{Motion, Mounts}}, physics::{Layer, Physics}, rides::Empty, site::Site, stand::Post, World};
use piedmont_core::{jsmath::Rng, Long};
use rapier3d::{parry::query::ShapeCastOptions, prelude::*};

/// The numbers of `tuning.ts`, for a game to change: m, s, m/s.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Numbers { pub speed: f64, pub blast: Blast, /** rounds a second */ pub rate: f64, pub range: f64, /** m/s that a round gives a car */ pub push: f64, /** the dent it makes, 0 to 1 */ pub dent: f64, pub spread: f64, /** which gun a driver whose car has none is lent: `armout::IDS`, from 1; 0: none */ pub hand: f64 }
/// what a missile does; a blast that a game sets off says for itself how strong it is
pub(crate) const MISSILE: Blast = Blast { reach: 13.0, push: 6.0, lift: 2.7, harm: 1.0, energy: 1e7 };
impl Default for Numbers { fn default() -> Self { Numbers { speed: 120.0, blast: MISSILE, rate: 14.0, range: 180.0, push: 7.0, dent: 0.12, spread: 0.015, hand: 0.0 } } }
/// A blast: how far it reaches, m; m/s it gives a car in the middle of it; how much of that goes up; what it does to people
/// and to metal, 0 to 1; and J that it brings to bear on what can break (`wreck.rs`), in the middle of it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Blast { pub reach: f64, pub push: f64, pub lift: f64, pub harm: f64, pub energy: f64 }
impl Default for Blast { fn default() -> Self { Blast { reach: 11.0, push: 6.0, lift: 2.7, harm: 0.9, energy: 3e6 } } }
/// kg of the car that `Blast::push` is said of, and of what flies nearly as fast as the blast itself, which nothing outruns
const CAR: f64 = 1500.0;
const LIGHT: f64 = 400.0;
/// The same push makes the heavier slower: how fast something is thrown against that car.
pub(crate) fn share(kg: f64) -> f64 { (CAR + LIGHT) / (kg.max(0.0) + LIGHT) }
/// rad/s that something turns over with, the way it is thrown, for each m/s it goes up: about once over until it is down again
const OVER: f64 = 0.35;
fn over(v: V) -> V { let k = v[1].max(0.0) * OVER / v[0].long(v[2]).max(1e-6); [v[2] * k, 0.0, -v[0] * k] }

const fn row(key: &'static str, name: &'static str, unit: &'static str, range: [f64; 3], base: f64, help: &'static str) -> Row { Row { key, name, unit, range, base, help, scene: "arms" } }
const ROWS: &[Row] = &[
    row("speed", "Missile speed", "m/s", [20.0, 600.0, 5.0], 120.0, "Added to the speed of the vehicle that fires it."),
    row("reach", "Blast radius", "m", [2.0, 60.0, 0.5], 13.0, "How far from the center objects are thrown."),
    row("throw", "Blast force", "m/s", [0.0, 60.0, 0.5], 6.0, "Speed it gives a car of 1500 kg at the center. Heavier ones get less, lighter ones more."),
    row("lift", "Blast lift", "x", [0.0, 4.0, 0.05], 2.7, "How much of that force goes up."),
    row("harm", "Blast damage", "", [0.0, 1.0, 0.05], 1.0, "Damage to people and vehicles."),
    row("energy", "Blast breaking power", "J", [0.0, 5e7, 1e5], 1e7, "Energy against poles, trees and fences at the center."),
    row("rate", "Fire rate", "/s", [1.0, 60.0, 1.0], 14.0, "Rounds per second."),
    row("range", "Gun range", "m", [10.0, 1000.0, 10.0], 180.0, "Rounds hit nothing farther away than this."),
    row("push", "Bullet push", "m/s", [0.0, 60.0, 0.5], 7.0, "Speed each round gives a car."),
    row("dent", "Bullet damage", "", [0.0, 1.0, 0.01], 0.12, "Damage to people and vehicles."),
    row("spread", "Bullet spread", "", [0.0, 0.3, 0.005], 0.015, "How far apart the rounds go."),
    row("hand", "Driver's gun", "", [0.0, 3.0, 1.0], 0.0, "Fired out the window of a car without guns. 0: none, 1: pistol, 2: rifle, 3: shotgun."),
];
fn slot<'a>(n: &'a mut Numbers, key: &str) -> Option<&'a mut f64> {
    let b = &mut n.blast;
    Some(match key { "speed" => &mut n.speed, "reach" => &mut b.reach, "throw" => &mut b.push, "lift" => &mut b.lift, "harm" => &mut b.harm, "energy" => &mut b.energy, "rate" => &mut n.rate, "range" => &mut n.range, "push" => &mut n.push, "dent" => &mut n.dent, "spread" => &mut n.spread, "hand" => &mut n.hand, _ => return None })
}
/// kg of a car of the traffic, half as long, high and wide as that
fn weight(half: V) -> f64 { half[0] * half[1] * half[2] * 1010.0 }
impl Arms {
    pub(crate) fn chance(&mut self) -> f64 { self.luck.next() }
    /// is that parked car on the move?
    pub(crate) fn rolls(&self, n: u32) -> bool { self.rolling.iter().any(|r| r.0 == n) }
}
impl Tuned for Arms {
    fn id(&self) -> &'static str { "arms" }
    fn title(&self) -> &'static str { "Weapons" }
    fn rows(&self) -> &'static [Row] { ROWS }
    fn get(&self, key: &str) -> Option<f64> { slot(&mut { self.numbers }, key).copied() }
    fn set(&mut self, key: &str, v: f64) { if let Some(n) = slot(&mut self.numbers, key) { *n = v } }
}

/// half the thickness of a missile where it meets cars and people, and where it meets the ground and walls: it starts 0.4 m over a road
const BALL: f64 = 0.45;
const NOSE: f64 = 0.1;
/// s it flies at most; m/s² that it falls: enough to be seen, not enough to aim by; m that one from a car goes, and one from the air
const LIFE: f64 = 12.0;
const DROP: f64 = 2.5;
const FAR: f64 = 500.0;
const HIGH: f64 = 3000.0;
/// s between two missiles, whatever they are fired from
const AGAIN: f64 = 0.15;
/// rad up and down that a car's weapons turn
const TILT: f64 = std::f64::consts::FRAC_PI_4;
/// a car's heat of rounds (m/s) at which it is knocked loose, and s in which it cools
const LOOSE: f64 = 24.0;
const COOL: f64 = 0.6;
/// Cars of the traffic that were thrown and lie about. They go when the player is as far off as for a parked one
/// (`Standing::back`) and looks another way, and from so many on the furthest first, but none that is nearer than that.
const WRECKS: usize = 48;
const GONE: f64 = 1000.0;
/// s: how long a flash of a muzzle, a streak of a round and the fire of a blast are there
pub const FLASH: f64 = 0.06;
pub const STREAK: f64 = 0.09;
pub const FIRE: f64 = 5.0;
/// m that something which does all the harm there is presses a car in: a round, and a blast
const HOLE: f64 = 0.2;
const CAVE: f64 = 0.3;
/// m: so far one aims at what is in the middle of the view; at the sky, as if it were so far off
const SIGHT: f64 = 2500.0;
const SKY: f64 = 600.0;
const TURN_TO_IT: &str = "Turn towards it: the missiles do not fire that far back";
/// rad/s that the launcher and the guns of a car turn, as they are drawn
const SLEW: f64 = 9.0;

#[derive(Clone, Copy, Debug)]
pub struct Missile { pub n: u32, pub at: V, pub vel: V, /** m */ pub flown: f64, age: f64, range: f64, own: [Option<ColliderHandle>; 2] }
/// a car of the traffic that nobody drives any more. Its middle and its turn are its body's
pub struct Flung { pub i: usize, pub model: usize, pub body: RigidBodyHandle, pub half: V, /** 0 to 1 */ pub harm: f64, pub age: f64 }
/// A spell or a round of a game on its way: where it is, where the streak behind it ends, its colour, how thick it is, and whether it is a round.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Glow { pub at: V, pub tail: V, pub tint: [f32; 3], pub size: f64, pub round: bool }
/// what is to be heard, for whoever plays sounds; `metal`: it hit something, and not the ground
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Noise { Gun, Launch, Hit { metal: bool }, Blast { reach: f64, walls: bool } }
/// a piece of hardware that is to be seen on what the player is in
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hung { Launcher, Gun, Missile }
/// Where something leaves what the player is in: from there, and `nose` is the way that points; `cone`: rad off it that it
/// may be fired; `vel`: how fast it goes itself; `own`: what it never meets.
#[derive(Clone, Copy, Debug)]
pub struct Barrel { pub from: V, pub nose: V, pub up: V, pub cone: f64, pub vel: V, pub own: [Option<ColliderHandle>; 2] }
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum What { Car, Person, Thing, Ground }

pub struct Arms {
    pub numbers: Numbers,
    /// false: nothing here is armed; false: no aircraft is
    pub on: bool, pub craft: bool,
    /// a gun held out of a window, or in a hand
    pub out: ArmOut,
    /// what flies in a game: spells and rounds, as they are just now
    pub glows: Vec<Glow>,
    /// a car somebody stopped in the street has no guns on it
    pub bare: Option<RigidBodyHandle>,
    /// what every car was pressed in
    pub dents: crate::dents::Dents,
    pub missiles: Vec<Missile>, pub flung: Vec<Flung>,
    /// what is to be seen: rounds, from where to where; flashes, how large; and blasts, how far they reach. The last number is how old each is, s
    pub streaks: Vec<(V, V, f64)>, pub flashes: Vec<(V, f64, f64)>, pub fires: Vec<(V, f64, f64)>,
    pub unheard: Vec<(Noise, V)>,
    /// fired and landed, and where the last one did
    /// by whom the traffic is hit just now, for `hits.rs`
    by: &'static str,
    pub fired: u32, pub landed: u32, pub last: Option<V>,
    /// how far round and up the weapons of a car stand now
    turned: [f64; 2],
    /// parked cars that were thrown, and s they have been still
    rolling: Vec<(u32, f64)>, heat: Vec<(usize, f64)>, turn: [usize; 2], wait: [f64; 2], count: u32, luck: Rng, alarm: f64,
    /// a missile was asked for before the next one could go
    eager: bool,
    /// s until it is said again that something is too far back
    told: f64,
}
impl Default for Arms { fn default() -> Self { Arms { numbers: Numbers::default(), on: true, craft: true, out: ArmOut::default(), glows: vec![], dents: Default::default(), bare: None, missiles: vec![], flung: vec![], streaks: vec![], flashes: vec![], fires: vec![], unheard: vec![], by: "blast", fired: 0, landed: 0, last: None, turned: [0.0; 2], rolling: vec![], heat: vec![], turn: [0; 2], wait: [0.0; 2], count: 0, luck: Rng::new(0x3a75), alarm: 0.0, eager: false, told: 0.0 } } }

fn vec(v: V) -> Vector { Vector::new(v[0] as f32, v[1] as f32, v[2] as f32) }
fn of(v: Vector) -> V { [v.x, v.y, v.z].map(f64::from) }
fn less(a: V, b: V) -> V { add(a, b, -1.0) }
fn long(a: V) -> f64 { hypot3(a[0], a[1], a[2]) }

/// Where a car's weapons sit, in its own frame from the ground under its middle: the launcher on the roof, and a gun on
/// each side of the bonnet (`mountWeapons`). `size`: its length, width and height.
pub fn on_a_car(size: V) -> (V, [V; 2]) { let [l, w, h] = size; ([-l * 0.08, h * 0.95, 0.0], [-1.0, 1.0].map(|s| [l * 0.28, h * 0.62, s * w * 0.3])) }
/// from its mount to the mouth of a gun
const MUZZLE: V = [0.85, 0.12, 0.0];
/// m its tubes are over the foot of the launcher
const TUBE: f64 = 0.22;

/// who sends something off: its place and turn, how fast it goes, and the colliders that are its own
struct Mine { at: V, turn: Quat, vel: V, own: [Option<ColliderHandle>; 2] }
impl Mine {
    fn out(&self, p: V) -> V { add(self.at, turn(self.turn, p), 1.0) }
    fn way(&self, yaw: f64, pitch: f64) -> V { unit(turn(self.turn, [pitch.cos() * yaw.cos(), pitch.sin(), pitch.cos() * yaw.sin()])) }
}
impl World {
    /// The car the player drives, if it has weapons.
    fn armed_car(&self) -> Option<Mine> {
        let c = self.car.as_ref().filter(|c| self.arms.on && self.fly.is_none() && self.arms.bare != Some(c.body))?;
        let (at, turn) = self.car_pose();
        Some(Mine { at, turn, vel: c.velocity(&self.physics), own: [Some(c.collider), None] })
    }
    /// and what they fly
    fn armed_craft(&self) -> Option<(Mine, Option<Mounts>, Option<Mounts>)> {
        let r = self.rider.as_ref().filter(|r| self.arms.on && self.arms.craft && self.fly.is_none() && (r.row.guns.is_some() || r.row.rockets.is_some()))?;
        let s = r.seen(self.alpha);
        let [f, right, up] = axes(s.yaw, s.pitch, s.roll);
        // (it turns about its middle, as it is drawn)
        let mid = r.row.body.height * 0.5;
        let at = [0, 1, 2].map(|i| s.at[i] - up[i] * mid + if i == 1 { mid } else { 0.0 });
        Some((Mine { at, turn: crate::arms::basis(f, up, right), vel: s.vel, own: [r.solid(), None] }, r.row.guns.clone(), r.row.rockets.clone()))
    }
    /// How far off its nose the weapons of a car point: as far as whoever drives looks round.
    pub fn aim(&self) -> [f64; 2] { let [yaw, pitch] = self.camera.look(); [-yaw, (-pitch).clamp(-TILT, TILT)] }
    /// The way from a rail or a barrel to a place. `fast`: for what falls on its way, how fast it goes by itself; it goes off so much higher.
    fn led(m: &Mine, from: V, at: V, fast: Option<f64>) -> V {
        let mut to = unit(less(at, from));
        if let Some(fast) = fast { for _ in 0..4 {
            let d = less(at, from);
            // (as far as it flies in its time)
            let s = (long(d) / (fast + dot(m.vel, to).max(0.0))).min(LIFE);
            to = unit([d[0], d[1] + DROP / 2.0 * s * s, d[2]]);
        } }
        to
    }
    fn hovers(&self) -> bool { self.rider.as_ref().is_some_and(|r| matches!(&r.row.motion, Motion::Air(a) if a.craft.hovers)) }
    /// how far off the nose a way is, and how far off it a weapon of this `cone` goes on that side
    fn swing(&self, m: &Mine, to: V, cone: f64) -> [f64; 2] {
        let nose = m.way(0.0, 0.0);
        // (what hovers fires straight down as well: its rails have nothing under them)
        [dot(nose, to).clamp(-1.0, 1.0).acos(), if self.hovers() && to[1] < nose[1] { cone.max(1.9) } else { cone }]
    }
    /// Can what the player flies fire at a place from where it is, by the rail whose turn it is, or is that too far off its nose? What a car carries points everywhere.
    pub fn reaches(&self, missiles: bool, at: V) -> bool {
        if self.armed_car().is_some() { return true }
        let Some((m, guns, rockets)) = self.armed_craft() else { return false };
        let (which, fast, i) = if missiles { (rockets, Some(self.arms.numbers.speed), self.arms.turn[0]) } else { (guns, None, 0) };
        which.is_some_and(|r| { let [off, cone] = self.swing(&m, Self::led(&m, m.out(r.at[i % r.at.len()]), at, fast), r.cone); off <= cone })
    }
    /// From a rail or a barrel of what flies to what is in the middle of the view, but no further off its nose than it
    /// swings. `fast`: as for `led`. None: what hovers has something in the middle of the view that it cannot fire at.
    fn sight(&self, m: &Mine, from: V, cone: f64, fast: Option<f64>) -> Option<V> {
        let (nose, c) = (m.way(0.0, 0.0), &self.camera);
        let eye = unit(less(c.at, c.eye));
        // (not at what is between the eye and the craft)
        let start = add(c.eye, eye, long(less(c.eye, m.at)));
        let far = self.met(start, eye, SIGHT, 0.0, m.own).map_or(SIGHT, |h| h.1);
        let far = self.lands(start, eye, far).map_or(far, |l| l.1);
        let at = add(start, eye, if far < SIGHT { far.max(20.0) } else { SKY });
        let to = Self::led(m, from, at, fast);
        let [off, cone] = self.swing(m, to, cone);
        if off <= cone { return Some(to) }
        if far < SIGHT && self.hovers() { return None }
        Some(unit(add(nose.map(|v| v * (off - cone).sin()), to, cone.sin())))
    }
    /// The rails of its missiles, or the barrels of its guns.
    pub fn barrels(&self, missiles: bool) -> Vec<Barrel> {
        let one = |m: &Mine, p: V, cone: f64| Barrel { from: m.out(p), nose: m.way(0.0, 0.0), up: turn(m.turn, [0.0, 1.0, 0.0]), cone, vel: m.vel, own: m.own };
        if let Some(m) = self.armed_car() {
            let (roof, guns) = on_a_car(self.car_size());
            return if missiles { vec![one(&m, [roof[0], roof[1] + TUBE, roof[2]], std::f64::consts::PI)] } else { guns.iter().map(|g| one(&m, add(*g, MUZZLE, 1.0), std::f64::consts::PI)).collect() }
        }
        let Some((m, guns, rockets)) = self.armed_craft() else { return vec![] };
        if missiles { rockets } else { guns }.map_or(vec![], |r| r.at.iter().map(|p| one(&m, *p, r.cone)).collect())
    }
    fn car_size(&self) -> V { self.car_def.as_ref().map_or([4.5, 1.9, 1.5], |d| d.size) }
    /// What is to be seen of all that: where each piece sits, and how it is turned.
    pub fn hardware(&self) -> Vec<(Hung, V, Quat)> {
        if let Some(m) = self.armed_car() {
            let (roof, guns) = on_a_car(self.car_size());
            let [yaw, pitch] = self.arms.turned;
            let (f, r) = (m.way(yaw, pitch), turn(m.turn, [-yaw.sin(), 0.0, yaw.cos()]));
            let q = basis(f, cross(r, f), r);
            return std::iter::once((Hung::Launcher, roof)).chain(guns.map(|g| (Hung::Gun, g))).map(|(h, p)| (h, m.out(p), q)).collect()
        }
        let Some((m, guns, rockets)) = self.armed_craft() else { return vec![] };
        [(Hung::Gun, guns), (Hung::Missile, rockets)].into_iter().filter_map(|(h, r)| Some((h, r.filter(|r| r.hung)?))).flat_map(|(h, r)| r.at.into_iter().map(move |p| (h, p))).map(|(h, p)| (h, m.out(p), m.turn)).collect()
    }
    /// The triggers, once a picture; none while the game stands still.
    pub(crate) fn triggers(&mut self, dt: f64) {
        self.arms.wait[0] = (self.arms.wait[0] - dt).max(0.0);
        self.arms.alarm -= dt;
        self.arms.told -= dt;
        // (a gun that is let go is ready again after the pause of one round, and saves none up)
        if !self.input.held("gun") && !self.input.held("airFire") { self.arms.wait[1] = (self.arms.wait[1] - dt).max(0.0) }
        if let Some(m) = self.armed_car() {
            let ((roof, guns), [yaw, pitch]) = (on_a_car(self.car_size()), self.aim());
            // (drawn, they come round a moment after the look; what they fire goes where one looks)
            let t = &mut self.arms.turned;
            for (i, (now, to)) in t.iter_mut().zip([yaw, pitch]).enumerate() { let d = if i == 0 { crate::modes::wrap(to - *now) } else { to - *now }; *now += d.clamp(-SLEW * dt, SLEW * dt) }
            if self.pulled("fire") {
                let dir = m.way(yaw, pitch);
                self.launch(add(m.out([roof[0], roof[1] + TUBE, roof[2]]), dir, 1.0), dir, dot(m.vel, dir).max(0.0), FAR, m.own);
                self.arms.wait[0] = AGAIN;
            }
            if self.input.held("gun") {
                let (s, c) = yaw.sin_cos();
                let mouths = guns.map(|g| m.out([g[0] + MUZZLE[0] * c, g[1] + MUZZLE[1] + MUZZLE[0] * pitch.sin(), g[2] + MUZZLE[0] * s]));
                self.shoot(&mouths, m.way(yaw, pitch), dt, &m)
            }
            return
        }
        let Some((m, guns, rockets)) = self.armed_craft() else { self.arms.eager = false; return };
        if let (Some(r), true) = (rockets, self.pulled("airRocket")) {
            let i = self.arms.turn[0] % r.at.len();
            let from = m.out(r.at[i]);
            // (one that cannot go where one looks stays on its rail: it would go off beside somebody else)
            if let Some(dir) = self.sight(&m, from, r.cone, Some(self.arms.numbers.speed)) {
                self.arms.turn[0] += 1;
                self.launch(from, dir, dot(m.vel, dir).max(0.0), HIGH, m.own);
                self.arms.wait[0] = AGAIN;
            } else if self.arms.told <= 0.0 { self.arms.told = 6.0; self.said.push(TURN_TO_IT.into()) }
        }
        if let (Some(g), true) = (guns, self.input.held("airFire")) {
            let mouths: Vec<V> = g.at.iter().map(|p| m.out(*p)).collect();
            if let Some(dir) = self.sight(&m, mouths[0], g.cone, None) { self.shoot(&mouths, dir, dt, &m) }
        }
    }
    /// Does a missile go off now? One that was asked for while the last had only just gone goes as soon as it may.
    fn pulled(&mut self, action: &str) -> bool {
        if !self.input.tapped(action) && !self.arms.eager { return false }
        self.arms.eager = self.arms.wait[0] > 0.0;
        !self.arms.eager
    }
    /// A missile goes off from a place along a way, `carry` m/s faster than it does by itself. `own`: what it was fired
    /// from; it never meets that.
    pub fn launch(&mut self, from: V, dir: V, carry: f64, range: f64, own: [Option<ColliderHandle>; 2]) {
        let a = &mut self.arms;
        (a.count, a.fired) = (a.count + 1, a.fired + 1);
        a.missiles.push(Missile { n: a.count, at: from, vel: unit(dir).map(|v| v * (a.numbers.speed + carry)), flown: 0.0, age: 0.0, range, own });
        a.flashes.push((from, 1.1, 0.0));
        a.unheard.push((Noise::Launch, from));
        self.shots(from)
    }
    /// The guns are held: rounds from each mouth in turn.
    fn shoot(&mut self, mouths: &[V], dir: V, dt: f64, m: &Mine) {
        let n = self.arms.numbers;
        self.arms.wait[1] -= dt;
        let mut shots = 0;
        while self.arms.wait[1] <= 0.0 && shots < 4 {
            self.arms.wait[1] += 1.0 / n.rate.max(1.0);
            shots += 1;
            let from = mouths[self.arms.turn[1] % mouths.len()];
            self.arms.turn[1] += 1;
            let l = &mut self.arms.luck;
            let to = unit([0, 1, 2].map(|i| dir[i] + (l.next() - 0.5) * n.spread));
            self.bullet(from, to, n.range, n.push, n.dent, m.own);
            self.arms.unheard.push((Noise::Gun, from));
        }
        // (a picture that took long is no burst afterwards)
        self.arms.wait[1] = self.arms.wait[1].max(0.0);
        self.shots(m.at)
    }
    /// One round, which is there at once: what it met, and where.
    pub fn bullet(&mut self, from: V, dir: V, range: f64, push: f64, dent: f64, own: [Option<ColliderHandle>; 2]) -> Option<(What, V)> {
        self.arms.flashes.push((from, 0.9, 0.0));
        self.rouse_along(from, dir, range);
        let met = self.met(from, dir, range, 0.0, own);
        let met = self.lands(from, dir, met.map_or(range, |m| m.1)).map(|(what, t)| (what, t, Who::Nobody)).or(met);
        let end = met.map_or(add(from, dir, range), |m| add(from, dir, m.1));
        if self.arms.streaks.len() < 64 { self.arms.streaks.push((from, end, 0.0)) }
        self.land(met?, end, dir, push, dent)
    }
    /// What a game has thrown or shot has come to something that is not a person: that takes it as it does a round. `at`: there; `dir`: the way it went.
    pub fn struck(&mut self, at: V, dir: V, push: f64, dent: f64) -> Option<(What, V)> {
        let own = [self.car.as_ref().map(|c| c.collider), self.rider.as_ref().and_then(|r| r.solid())];
        self.rouse([at[0], at[2]], 1.0);
        let met = self.met(add(at, dir, -0.4), dir, 1.0, 0.0, own)?;
        self.land(met, at, dir, push, dent)
    }
    fn land(&mut self, met: (What, f64, Who), end: V, dir: V, push: f64, dent: f64) -> Option<(What, V)> {
        let (what, _, who) = met;
        self.arms.flashes.push((end, 0.5, 0.0));
        match (what, who) {
            (What::Person, Who::Person(i)) => self.people.shot(i, dir, 100.0 * dent, end),
            (What::Car, Who::Traffic(i)) => {
                // (it is pressed in first: a burst gives it another body, which takes that over)
                let World { traffic, physics, arms, .. } = self;
                if let Some(b) = traffic.as_ref().and_then(|t| t.body(i)) { arms.dents.press(physics, b, end, dent * HOLE) }
                self.warm(i, dir, push, dent)
            }
            (_, Who::Solid(c)) => {
                // (what the player left there is let go by it)
                let still = self.physics.colliders.get(c).and_then(|c| c.parent()).is_some_and(|b| !self.physics.bodies[b].is_dynamic());
                if self.solid.who.contains_key(&c) { self.knock(c, 5000.0, dir.map(|v| v * 4.0)); }
                else if let Some(b) = self.physics.colliders.get(c).and_then(|c| c.parent()) {
                    if what == What::Car { self.arms.dents.press(&self.physics, b, end, dent * HOLE) }
                    let b = &mut self.physics.bodies[b];
                    // (its weight in a fair part: a wreck is pushed along by a burst)
                    if b.is_dynamic() { let p = b.mass() * push as f32 * 0.35; b.apply_impulse_at_point(vec(dir) * p, vec(end), true) }
                }
                if still { self.shot_at(c, dir, push); }
            }
            _ => {}
        }
        self.arms.unheard.push((Noise::Hit { metal: what != What::Ground }, end));
        Some((what, end))
    }
    /// Where a way comes down on the ground or goes into a house, m from its beginning, there where neither has a body.
    fn lands(&self, from: V, dir: V, far: f64) -> Option<(What, f64)> {
        let s = self.site.as_ref()?;
        let on = |t: f64, high: f64| {
            let p = add(from, dir, t);
            if house(s, p) { return Some(What::Thing) }
            (!self.terrain.has(p[0], p[2]) && s.beyond(p[0], p[2], high).is_some_and(|g| p[1] < g)).then_some(What::Ground)
        };
        let (mut t, mut high) = (0.0, from[1]);
        while t < far {
            let p = add(from, dir, t);
            let up = s.ground(p[0], p[2]).or_else(|| s.floor(p[0], p[2])).map_or(0.0, |g| p[1] - g);
            let next = (t + (up * 0.4).clamp(1.5, 12.0)).min(far);
            if on(next, high).is_some() {
                let (mut a, mut b) = (t, next);
                for _ in 0..8 { let m = (a + b) / 2.0; if on(m, high).is_some() { b = m } else { a = m } }
                return on(b, high).map(|w| (w, b))
            }
            (t, high) = (next, from[1] + dir[1] * next);
        }
        None
    }
    /// The first thing on a way, how far off it is, m, and which one. `r`: half the thickness of what flies, against what stands free.
    pub(crate) fn met(&self, from: V, dir: V, far: f64, r: f64, own: [Option<ColliderHandle>; 2]) -> Option<(What, f64, Who)> {
        let p = &self.physics;
        let other = |h: ColliderHandle, c: &Collider| !own.contains(&Some(h)) && !c.is_sensor();
        let ask = |bits: u32| QueryFilter { groups: Some(InteractionGroups::new(Group::from_bits_truncate(0xffff), Group::from_bits_truncate(bits), InteractionTestMode::And)), predicate: Some(&other), ..Default::default() };
        let (free, fast) = (1 << Layer::Vehicle as u32 | 1 << Layer::Character as u32 | 1 << Layer::Prop as u32, 1 << Layer::Terrain as u32 | 1 << Layer::Structure as u32);
        let mut best: Option<(What, f64, Who)> = None;
        let mut near = |what: What, t: f64, who: Who| if t <= far && best.is_none_or(|b| t < b.1) { best = Some((what, t, who)) };
        let sort = |c: ColliderHandle| p.colliders.get(c).map_or(What::Thing, |c| { let g = c.collision_groups().memberships.bits(); if g == 1 << Layer::Terrain as u32 { What::Ground } else if g == 1 << Layer::Vehicle as u32 { What::Car } else { What::Thing } });
        if r > 0.0 {
            let how = |r: f64| (Ball::new(r as f32), ShapeCastOptions { max_time_of_impact: far as f32, target_distance: 0.0, stop_at_penetration: true, compute_impact_geometry_on_penetration: false });
            for (bits, r) in [(free, r), (fast, NOSE)] {
                let (ball, how) = how(r);
                if let Some((c, h)) = p.broad.as_query_pipeline(p.narrow.query_dispatcher(), &p.bodies, &p.colliders, ask(bits)).cast_shape(&Pose::from_translation(vec(from)), vec(dir), &ball, how) { near(sort(c), f64::from(h.time_of_impact), Who::Solid(c)) }
            }
        } else if let Some((c, t)) = p.broad.as_query_pipeline(p.narrow.query_dispatcher(), &p.bodies, &p.colliders, ask(free | fast)).cast_ray(&Ray::new(vec(from), vec(dir)), far as f32, true) { near(sort(c), f64::from(t), Who::Solid(c)) }
        for (i, q) in self.people.all.iter().enumerate() {
            let wide = crate::fight::GIRTH + r.max(0.08);
            // (most are nowhere near its way, and how high the ground is under those is not asked)
            if through(q.at, wide, f64::MIN, f64::MAX, from, dir, far).is_none() { continue }
            let Some(y) = self.footing(q.at).or(self.site.is_none().then_some(0.0)) else { continue };
            // (as a post as high as they are, or as they lie)
            let (low, high) = (y + q.body.up, y + q.body.up + if q.body.floored() { 0.5 } else { 1.8 });
            if let Some(t) = through(q.at, wide, low, high, from, dir, far) { near(What::Person, t, Who::Person(i)) }
        }
        // the traffic beyond where it is solid, and as itself where it is
        if let (Some(t), Some(s)) = (&self.traffic, &self.site) {
            let end = add(from, dir, far);
            let (lo, hi) = ([0, 2].map(|i| from[i].min(end[i]) - 4.0), [0, 2].map(|i| from[i].max(end[i]) + 4.0));
            for (i, c) in t.t.d.cars.iter().enumerate() {
                let (x, z) = (c.x, -c.y);
                if c.out || x < lo[0] || x > hi[0] || z < lo[1] || z > hi[1] { continue }
                let seat = t.seat(i, s);
                if !seat.seen { continue }
                let h = t.models.get(seat.model).copied().unwrap_or([2.2, 0.7, 0.9]);
                if let Some(d) = boxed(seat.at, seat.yaw, [h[0] + r, h[1] * 2.0 + 0.15 + r, h[2] + r], from, dir, far) { near(What::Car, (d - 0.05).max(0.0), Who::Traffic(i)) }
            }
        }
        best
    }
    /// what flies goes on, and what was thrown comes to rest: once a step
    pub(crate) fn fly_on(&mut self, dt: f64) {
        self.settle(dt);
        if self.arms.missiles.is_empty() { if let Some(s) = &mut self.site { s.yonder.clear() } return }
        let mut all = std::mem::take(&mut self.arms.missiles);
        // (ten times a second is often enough: it is asked for well ahead)
        for m in &all { if (m.age * 10.0).floor() != ((m.age - dt) * 10.0).floor() { self.ask_yonder(m.at, m.vel, self.arms.numbers.blast.reach) } }
        let mut hits = vec![];
        all.retain_mut(|m| {
            let far = long(m.vel) * dt;
            let dir = unit(m.vel);
            let next = add(m.at, dir, far);
            // (posts, trees and cars are solid round the player, and round this)
            self.rouse_along(m.at, dir, far);
            let mut hit = self.met(m.at, dir, far, BALL, m.own).map(|h| add(m.at, dir, h.1));
            // what is solid is round the player; where one from the air goes there are the ground's heights and the outlines of houses
            if hit.is_none() { if let Some(s) = &self.site {
                if let Some(g) = s.beyond(next[0], next[2], m.at[1]).filter(|g| next[1] < *g + 0.05) { hit = Some([next[0], g, next[2]]) }
                else if house(s, next) { hit = Some(next) }
            } }
            m.vel[1] -= DROP * dt;
            m.age += dt;
            m.flown += far;
            if let Some(h) = hit { hits.push(h); return false }
            m.at = next;
            m.flown < m.range && m.age < LIFE
        });
        all.append(&mut self.arms.missiles);
        self.arms.missiles = all;
        for h in hits { (self.arms.landed, self.arms.last) = (self.arms.landed + 1, Some(h)); let b = self.arms.numbers.blast; self.arms.by = "missile"; self.blast(h, b); self.arms.by = "blast" }
    }
    /// Something goes off at a place. The traffic within reach is knocked loose and thrown, and so are people; what stands
    /// there breaks if this is enough for it. Says how many it moved. A program and a missile both end here.
    pub fn blast(&mut self, at: V, b: Blast) -> usize {
        let n = self.gust(at, b);
        let walls = self.site.as_ref().is_some_and(|s| s.inside(at[0], at[2], b.reach.min(6.0)));
        let a = &mut self.arms;
        if a.fires.len() >= 12 { a.fires.remove(0); }
        a.fires.push((at, b.reach, 0.0));
        a.unheard.push((Noise::Blast { reach: b.reach, walls }, at));
        n
    }
    /// The same with nothing to be seen or heard of it: what a spell shoves.
    pub fn gust(&mut self, at: V, b: Blast) -> usize {
        // (what stands there is hit however far off the player is)
        self.rouse([at[0], at[2]], b.reach);
        let part = |p: V| { let d = less(p, at); let l = long(d); (1.0 - l / b.reach.max(0.1), if l > 0.05 { d.map(|v| v / l) } else { [0.0, 1.0, 0.0] }) };
        // a share of it goes up, whichever way it is
        let way = |d: V, k: f64, push: f64| [d[0] * k * push, (d[1].max(0.0) * 0.5 + b.lift * 0.55) * k * push, d[2] * k * push];
        let mut n = self.people.blown(at, b.reach, b.push * share(75.0), 100.0 * b.harm, self.site.as_ref());
        // the traffic
        let mut thrown = vec![];
        if let (Some(t), Some(s)) = (&self.traffic, &self.site) {
            for (i, c) in t.t.d.cars.iter().enumerate() {
                if c.out || (c.x - at[0]).abs() > b.reach + 3.0 || (-c.y - at[2]).abs() > b.reach + 3.0 { continue }
                let seat = t.seat(i, s);
                if !seat.seen { continue }
                let (k, d) = part([seat.at[0], seat.at[1] + 0.7, seat.at[2]]);
                // (from the side of it, and not from its middle)
                let k = (k + 1.6 / b.reach).min(1.0);
                let kg = t.models.get(seat.model).copied().map_or(CAR, weight);
                if k > 0.08 { thrown.push((i, way(d, k, b.push * share(kg)), k)) }
            }
        }
        // (what is thrown by itself is not thrown again with all the rest)
        let mut done = vec![];
        for (i, v, k) in thrown { self.tell_thrown(i, v, b.push * k); if let Some(h) = self.fling(i, v, b.harm * k) { done.push(h) } }
        // parked ones are let go
        let parked: Vec<_> = self.left.iter().filter_map(|l| if let Empty::Car(c) = &l.what { let (k, d) = part(c.0.pose(&self.physics).0); (k > 0.05).then_some((l.n, way(d, k, b.push * share(self.physics.bodies[c.0.body].mass().into())), k)) } else { None }).collect();
        for (i, v, k) in parked { if let Some(h) = self.roll(i, v, b.harm * k) { self.arms.dents.press(&self.physics, h, at, b.harm * k * CAVE); done.push(h) } }
        // whatever else was got off, too
        done.extend(self.topple(at, &b));
        n += done.len();
        // everything that is loose already, the player's own car as well
        let mine = self.car.as_ref().map(|c| c.body);
        let mut own = 0.0;
        for (h, body) in self.physics.bodies.iter_mut() {
            if !body.is_dynamic() || done.contains(&h) { continue }
            let (k, d) = part(of(body.translation()));
            if k <= 0.0 { continue }
            let v = way(d, k, b.push * share(body.mass().into()));
            let spin = over(v);
            body.set_linvel(body.linvel() + vec(v), true);
            body.set_angvel(body.angvel() + vec(spin), true);
            if mine == Some(h) { own = k }
            n += 1
        }
        if b.push > 0.0 || b.harm > 0.0 { self.unpark(at, b.reach * 0.95) }
        if own > 0.0 { if let Some(c) = &mut self.car { c.state.damage = (c.state.damage + b.harm * own * 0.5).min(1.0); self.arms.dents.press(&self.physics, c.body, at, b.harm * own * CAVE) } }
        // and what stands about and can break, as near as it comes: it breaks, or remembers what it took
        let mut near: Vec<_> = self.solid.who.iter().filter(|(_, w)| w.0.hold.is_finite()).filter_map(|(c, w)| { let q = beside(&w.0, at); let (k, d) = part(q); let k = (k + w.0.r / b.reach.max(0.1)).min(1.0); (k > 0.0 && b.energy > 0.0).then_some((foot_of(&w.0), *c, w.0, b.energy * k * k, way(d, k, b.push * 0.6 * share(w.0.mass)))) }).collect();
        near.sort_by_key(|n| n.0);
        for (_, c, p, j, v) in near { let j = j * p.hold * self.solid.wreck.numbers.strong / self.stands(&p); if self.knock(c, j, v).is_some() { n += 1 } else { self.scar(&p, j, at) } }
        n
    }
    /// A car of the traffic is nobody's from now on: a body like any other, that goes off at `v`.
    pub(crate) fn fling(&mut self, i: usize, v: V, harm: f64) -> Option<RigidBodyHandle> {
        let (here, back) = (self.here(), self.standing.back);
        let World { traffic: Some(t), site: Some(s), physics: p, arms: a, .. } = self else { return None };
        let (seat, c) = (t.seat(i, s), &t.t.d.cars[i]);
        let (fast, yaw) = (c.v, seat.yaw);
        let half = t.models.get(seat.model).copied().unwrap_or([2.2, 0.7, 0.9]);
        let was = t.body(i);
        t.take(i, p);
        if a.flung.len() >= WRECKS {
            let off = |f: &Flung| { let q = p.bodies[f.body].translation(); (f64::from(q.x) - here[0]).long(f64::from(q.z) - here[2]) };
            let far = a.flung.iter().map(off).enumerate().filter(|o| o.1 > back).max_by(|a, b| a.1.total_cmp(&b.1)).map(|o| o.0);
            if let Some(k) = far { let f = a.flung.remove(k); p.remove(f.body); t.back(f.i) }
        }
        let l = &mut a.luck;
        let kg = weight(half);
        // (a car's worth of chance, and less for what is heavier)
        let (o, odd) = (over(v), share(kg).min(1.0));
        let spin = [o[0] + (l.next() - 0.5) * odd, (l.next() - 0.5) * 2.0 * odd, o[2] + (l.next() - 0.5) * odd];
        let b = p.bodies.insert(RigidBodyBuilder::dynamic().ccd_enabled(true)
            .pose(Pose::from_parts(vec([seat.at[0], seat.at[1] + half[1] + 0.05, seat.at[2]]), Rotation::from_rotation_y(-yaw as f32) * Rotation::from_rotation_z(seat.pitch as f32)))
            .linvel(vec([v[0] + yaw.cos() * fast, v[1], v[2] + yaw.sin() * fast])).angvel(vec(spin)).angular_damping(0.4));
        let c = p.colliders.insert_with_parent(Physics::describe(ColliderBuilder::cuboid(half[0] as f32, half[1] as f32, half[2] as f32).mass(kg as f32).friction(0.55).restitution(0.2), Layer::Vehicle, true), b, &mut p.bodies);
        p.show(c);
        a.dents.hand(was, b);
        // (pressed in on the side that whatever threw it came from)
        let far = long(v).max(1e-6);
        a.dents.press(p, b, [0, 1, 2].map(|k| seat.at[k] - v[k] / far * 4.0 + if k == 1 { half[1] } else { 0.0 }), harm.min(1.0) * CAVE);
        a.flung.push(Flung { i, model: seat.model, body: b, half, harm: harm.min(1.0), age: 0.0 });
        Some(b)
    }
    fn tell_thrown(&mut self, car: usize, v: V, force: f64) {
        let Some(at) = self.traffic.as_ref().zip(self.site.as_ref()).map(|(t, s)| t.seat(car, s).at) else { return };
        let effect = if v[1] >= crate::hits::LAUNCH { crate::hits::Effect::Launched } else { crate::hits::Effect::Loose };
        self.tell_hit(crate::hits::Hit { car, effect, force, by: self.arms.by, at })
    }
    /// A round lands on a car of the traffic: it warms, and a burst knocks it loose.
    fn warm(&mut self, i: usize, dir: V, push: f64, dent: f64) {
        let a = &mut self.arms;
        let h = match a.heat.iter_mut().find(|h| h.0 == i) { Some(h) => { h.1 += push; h.1 } None => { a.heat.push((i, push)); push } };
        if h < LOOSE { self.hit_car(i, dir, push, 0.55, Some(dent), "gun"); return }
        a.heat.retain(|h| h.0 != i);
        let kick = [dir[0] * push, 2.5, dir[2] * push];
        self.tell_thrown(i, kick, push);
        self.fling(i, kick, dent * 3.0);
    }
    /// a parked car is let go and thrown; it stands wherever it comes to rest
    fn roll(&mut self, n: u32, v: V, harm: f64) -> Option<RigidBodyHandle> {
        let Empty::Car(c) = &mut self.left.iter_mut().find(|l| l.n == n)?.what else { return None };
        c.0.state.damage = (c.0.state.damage + harm).min(1.0);
        self.loosen(n, v, -1.0)
    }
    /// The same with no harm done: it rolls until it stands still again. `spin`: rad/s about its own height; below 0: over, the way it was thrown.
    pub(crate) fn loosen(&mut self, n: u32, v: V, spin: f64) -> Option<RigidBodyHandle> {
        let Empty::Car(c) = &mut self.left.iter_mut().find(|l| l.n == n)?.what else { return None };
        if !self.arms.rolls(n) { c.0.park(&mut self.physics, false); self.arms.rolling.push((n, 0.0)) }
        c.0.shove(&mut self.physics, v, if spin < 0.0 { let o = over(v); [o[0], 0.4, o[2]] } else { [0.0, spin, 0.0] });
        Some(c.0.body)
    }
    /// What was thrown comes to rest, and is forgotten once nobody is near or looks that way.
    fn settle(&mut self, dt: f64) {
        let (here, back, sees) = (self.here(), self.standing.back, self.sees());
        let World { arms: a, physics: p, traffic, left, site, .. } = self;
        for h in &mut a.heat { h.1 -= LOOSE / COOL * dt * 0.5 }
        a.heat.retain(|h| h.1 > 0.0);
        a.flung.retain_mut(|f| {
            f.age += dt;
            let q = of(p.bodies[f.body].translation());
            let off = (q[0] - here[0]).long(q[2] - here[2]);
            let keep = off < GONE && (off < back || sees(q)) && q[1] > site.as_ref().and_then(|s| s.ground(q[0], q[2])).unwrap_or(here[1] - 220.0) - 80.0;
            if !keep { p.remove(f.body); if let Some(t) = traffic { t.back(f.i) } }
            keep
        });
        a.rolling.retain_mut(|(n, still)| {
            let Some(l) = left.iter_mut().find(|l| l.n == *n) else { return false };
            let Empty::Car(c) = &mut l.what else { return false };
            c.0.control(crate::car::Controls { handbrake: true, ..Default::default() });
            c.0.tick(p, dt, None);
            let b = &p.bodies[c.0.body];
            *still = if long(of(b.linvel())) < 0.15 && long(of(b.angvel())) < 0.15 { *still + dt } else { 0.0 };
            if *still < 0.6 { return true }
            c.0.park(p, true);
            l.stood = crate::rides::car_box(p, &c.0, &c.1);
            false
        });
    }
    /// how old what is to be seen is, and whether anybody listens: once a picture
    pub(crate) fn fade(&mut self, dt: f64) {
        let a = &mut self.arms;
        a.streaks.retain_mut(|s| { s.2 += dt; s.2 < STREAK });
        a.flashes.retain_mut(|s| { s.2 += dt; s.2 < FLASH });
        a.fires.retain_mut(|s| { s.2 += dt; s.2 < FIRE });
        // (a program with no sound does not gather them for ever)
        if a.unheard.len() > 200 { a.unheard.clear() }
    }
    /// The player shoots: whoever is on foot near by runs.
    pub(crate) fn shots(&mut self, at: V) { if self.arms.alarm <= 0.0 { self.arms.alarm = 0.4; self.people.scare([at[0], at[2]], 38.0) } }
}
#[derive(Clone, Copy, Debug)]
pub(crate) enum Who { Solid(ColliderHandle), Person(usize), Traffic(usize), /** the ground or a house, where they have no body */ Nobody }

fn foot_of(p: &Post) -> [i32; 2] { crate::solid::foot(p.at) }
/// the place of a post, or of a piece of a wall, that is nearest to another
pub(crate) fn beside(p: &Post, at: V) -> V {
    let l = p.run[0] * p.run[0] + p.run[1] * p.run[1];
    let t = if l > 0.0 { (((at[0] - p.at[0]) * p.run[0] + (at[2] - p.at[1]) * p.run[1]) / l).clamp(-1.0, 1.0) } else { 0.0 };
    [p.at[0] + p.run[0] * t, at[1].clamp(p.y, p.y + p.high), p.at[1] + p.run[1] * t]
}
/// is this in a house? Not in one that has rooms just now: its walls are in the way by themselves
fn house(s: &Site, at: V) -> bool { s.homes(at[0], at[2], 60.0).any(|b| !s.doors.hollow(b.mid.map(f64::to_bits)) && crate::plan::within(&b.ring, at[0], at[2]) && s.ground(b.mid[0], b.mid[1]).is_some_and(|g| at[1] < g + b.height)) }
/// how far along a way it meets a post that stands from `low` to `high`
fn through(p: [f64; 2], r: f64, low: f64, high: f64, from: V, dir: V, far: f64) -> Option<f64> {
    let (x, z) = (from[0] - p[0], from[2] - p[1]);
    let (a, b, c) = (dir[0] * dir[0] + dir[2] * dir[2], x * dir[0] + z * dir[2], x * x + z * z - r * r);
    let t = if c <= 0.0 { 0.0 } else { let d = b * b - a * c; if d < 0.0 || a < 1e-9 { return None } (-b - d.sqrt()) / a };
    let y = from[1] + dir[1] * t;
    (t >= 0.0 && t <= far && y > low && y < high).then_some(t)
}
/// and a box that stands on the ground at `at` and looks `yaw`; half its length, its height and half its width
fn boxed(at: V, yaw: f64, [l, h, w]: V, from: V, dir: V, far: f64) -> Option<f64> {
    let (s, c) = yaw.sin_cos();
    let into = |v: V| [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
    let (o, d) = (into(less(from, at)), into(dir));
    let (mut a, mut b) = (0.0f64, far);
    for (i, (lo, hi)) in [(-l, l), (0.0, h), (-w, w)].into_iter().enumerate() {
        if d[i].abs() < 1e-9 { if o[i] < lo || o[i] > hi { return None } continue }
        let (p, q) = ((lo - o[i]) / d[i], (hi - o[i]) / d[i]);
        (a, b) = (a.max(p.min(q)), b.min(p.max(q)));
    }
    (a <= b).then_some(a)
}
/// the turn whose x is `f`, whose y is `u` and whose z is `r`
pub fn basis(f: V, u: V, r: V) -> Quat {
    let t = f[0] + u[1] + r[2];
    if t > 0.0 { let s = (t + 1.0).sqrt() * 2.0; [(u[2] - r[1]) / s, (r[0] - f[2]) / s, (f[1] - u[0]) / s, s / 4.0] }
    else if f[0] > u[1] && f[0] > r[2] { let s = (1.0 + f[0] - u[1] - r[2]).sqrt() * 2.0; [s / 4.0, (u[0] + f[1]) / s, (r[0] + f[2]) / s, (u[2] - r[1]) / s] }
    else if u[1] > r[2] { let s = (1.0 + u[1] - f[0] - r[2]).sqrt() * 2.0; [(u[0] + f[1]) / s, s / 4.0, (r[1] + u[2]) / s, (r[0] - f[2]) / s] }
    else { let s = (1.0 + r[2] - f[0] - u[1]).sqrt() * 2.0; [(r[0] + f[2]) / s, (r[1] + u[2]) / s, s / 4.0, (f[1] - u[0]) / s] }
}
