//! A gun held out of a vehicle that has none of its own: out of the driver's window, or in a rider's left hand
//! (`game/powers/armout.ts` and `tickArm`, `placeArm` of the web's `main.ts`). In a game what is in the hand is the game's, with its own
//! rounds and rules, and here is only the arm; without one it is what `Numbers::hand` lends a driver, which is nothing unless somebody
//! turns it up. Where the arm is follows from where the car and the view are, so it is worked out whenever it is asked for.
use crate::{arms::Noise, camera::{add, cross, unit}, car::{dot, turn, V}, modes::{air::axes, Grip}, World};
use rapier3d::prelude::ColliderHandle;

/// what a weapon looks like in a hand (`held.ts`)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Held { Short, Long, Tube, Club, Lump }
impl Held {
    pub fn named(s: &str) -> Option<Held> { Some(match s { "short" => Held::Short, "long" => Held::Long, "tube" => Held::Tube, "club" => Held::Club, "lump" => Held::Lump, _ => return None }) }
    /// m from the hand to the end of the barrel
    fn barrel(self) -> f64 { match self { Held::Short => 0.18, Held::Long => 0.68, Held::Tube => 0.62, Held::Club => 0.0, Held::Lump => 0.05 } }
}
/// A weapon that may be lent, with the numbers of `weaponpresets.ts`: a second between two rounds, how many are in it, s to put in more,
/// how far apart they go (degrees), m, and how hard it kicks. `harm`: 0 to 1; `push`: m/s it gives a car. `of`: a round is so many small ones.
struct Gun { name: &'static str, held: Held, harm: f64, rate: f64, clip: u32, reload: f64, spread: f64, range: f64, push: f64, kick: f64, of: u32 }
const GUNS: [Gun; 3] = [
    Gun { name: "Pistol", held: Held::Short, harm: 0.24, rate: 4.0, clip: 15, reload: 1.8, spread: 1.2, range: 60.0, push: 3.3, kick: 0.35, of: 1 },
    Gun { name: "Rifle", held: Held::Long, harm: 0.34, rate: 9.0, clip: 30, reload: 2.4, spread: 0.6, range: 200.0, push: 7.0, kick: 0.5, of: 1 },
    Gun { name: "Shotgun", held: Held::Long, harm: 0.68, rate: 1.2, clip: 6, reload: 3.2, spread: 7.0, range: 25.0, push: 24.0, kick: 0.8, of: 7 },
];
/// the names a game has for them, in the same order
pub const IDS: [&str; 3] = ["pistol", "rifle", "shotgun"];

/// m from the elbow to the hand
pub const FORE: f64 = 0.29;
/// how far out it has to be before it is fired
const READY: f64 = 0.85;
/// m the middle of the picture is followed to
const SIGHT: f64 = 150.0;

/// where the arm is: the forearm and the barrel lie along `way`, and `up` is where the thumb is; `kick`: m it has been thrown back
#[derive(Clone, Copy, Debug)]
pub struct Arm { pub shoulder: V, pub elbow: V, pub way: V, pub up: V, pub held: Held, pub kick: f64 }

#[derive(Clone, Debug, Default)]
pub struct ArmOut {
    /// 0 to 1: how far out it is, and how far somebody on foot has raised what they hold
    pub k: f64, raised: f64, kick: f64,
    /// a game runs, and says what is in the hand; what that is, and whether somebody on foot aims it
    pub game: bool, pub given: Option<(Held, bool)>,
    /// for whoever has the game: there is something to hold it out of, it is wanted out, and the trigger was pulled with the muzzle there
    pub seat: bool, pub wanted: bool, pub pulled: Option<V>,
    /// which gun is lent, what is left in it, s to the next round, and s until it is full again
    lent: Option<usize>, rounds: u32, wait: f64, reload: f64,
    /// s it was wanted and there was none, and s until that is said again
    lack: f64, said: f64,
}
impl ArmOut {
    pub fn fired(&mut self, recoil: f64) { self.kick = (self.kick + 0.02 + recoil * 0.05).min(0.09) }
    fn held(&self) -> Option<Held> { if self.game { self.given.map(|g| g.0) } else { self.lent.map(|i| GUNS[i].held) } }
}
fn less(a: V, b: V) -> V { add(a, b, -1.0) }
fn mix(a: V, b: V, k: f64) -> V { [0, 1, 2].map(|i| a[i] + (b[i] - a[i]) * k) }
/// The shoulder and the elbow in the car's own frame, x ahead and z to the right: out of the driver's window, and over the roof for what is on
/// the other side. `size`: its length, width and height; `way`: where it is aimed, in the same frame.
fn reach([l, w, h]: V, way: V, k: f64) -> [V; 2] {
    let (x, sill, half) = (l * 0.03, h * 0.64, w / 2.0);
    let t = ((way[2] - 0.05) / 0.4).clamp(0.0, 1.0);
    let over = t * t * (3.0 - 2.0 * t);
    let shoulder = [x, sill - 0.02 + over * 0.2, 0.2 - half];
    let out = [x + 0.1, sill + 0.1 + (h - sill) * over, -half - 0.12 + over * 0.05];
    [shoulder, mix(shoulder, out, k)]
}
#[derive(Clone, Copy, PartialEq)]
enum Seat { Car, Rider }
impl World {
    /// what there is to hold a gun out of
    fn gun_seat(&self) -> Option<Seat> {
        if self.fly.is_some() { return None }
        if let Some(r) = &self.rider {
            // (a hawk has no hands, and whoever has wings needs both)
            return (matches!(r.row.scheme.as_str(), "ground" | "flap") && !r.row.animal && r.row.figure.as_deref() != Some("winged") && !(r.row.guns.is_some() && self.arms.on && self.arms.craft)).then_some(Seat::Rider)
        }
        self.car.as_ref().filter(|c| self.arms.bare == Some(c.body)).map(|_| Seat::Car)
    }
    /// Where the middle of the picture meets the world, from beside the player on: a wall behind their back is not what they aim at.
    fn view_aim(&self, own: [Option<ColliderHandle>; 2]) -> V {
        let (c, me) = (&self.camera, self.here());
        let way = unit(less(c.at, c.eye));
        let from = add(c.eye, way, dot(less([me[0], me[1] + 1.2, me[2]], c.eye), way).max(0.0));
        let far = self.met(from, way, SIGHT, 0.0, own).map_or(SIGHT, |m| m.1).max(14.0);
        let mut at = add(from, way, far);
        if way[1] > -0.35 { at[1] = at[1].max(me[1] + 0.6) }
        at
    }
    /// The arm, where nobody is drawn to whom it belongs: a driver's, and one's own seen through one's own eyes.
    pub fn arm(&self) -> Option<Arm> {
        let (a, foot) = (&self.arms.out, self.rider.as_ref().is_some_and(|r| r.row.on_foot()));
        let held = a.held()?;
        let eyes = |side: f64, k: f64| {
            let c = &self.camera;
            let way = unit(less(c.at, c.eye));
            let right = unit(cross(way, c.up));
            let up = cross(right, way);
            let at = |x: f64, y: f64, z: f64| add(add(add(c.eye, right, x * side), up, y), way, z);
            Arm { shoulder: at(0.28, -0.36 - (1.0 - k) * 0.3, 0.0), elbow: at(0.24, -0.24 - (1.0 - k) * 0.4, 0.24), way, up, held, kick: a.kick }
        };
        if foot { return (self.fly.is_none() && self.first()).then(|| eyes(1.0, 0.35 + 0.65 * a.raised)) }
        let seat = self.gun_seat().filter(|_| a.k > 0.02)?;
        if self.first() { return Some(eyes(-1.0, a.k)) }
        if seat == Seat::Rider { return None }
        let ((at, q), size) = (self.car_pose(), self.car_def.as_ref()?.size);
        let out = |p: V| add(at, turn(q, p), 1.0);
        let way = unit(less(self.view_aim([self.car.as_ref().map(|c| c.collider), None]), out([0.1, size[2] * 0.8, -size[1] / 2.0])));
        let [shoulder, elbow] = reach(size, turn([-q[0], -q[1], -q[2], q[3]], way), a.k);
        Some(Arm { shoulder: out(shoulder), elbow: out(elbow), way, up: turn(q, [0.0, 1.0, 0.0]), held, kick: a.kick })
    }
    /// What whoever is drawn has in a hand, and how that arm is held: a rider's left one, and the right one of somebody on foot.
    pub fn grip(&self) -> Grip {
        let (a, none) = (&self.arms.out, Grip::default());
        let (Some(r), Some(held)) = (&self.rider, a.held()) else { return none };
        let from = add(r.state.at, [0.0, 1.3, 0.0], 1.0);
        if r.row.on_foot() {
            let points = !matches!(held, Held::Club | Held::Lump);
            return Grip { what: Some(held), left: false, k: if points { a.raised } else { 0.0 }, way: if a.raised > 0.0 { unit(less(self.view_aim([r.solid(), None]), from)) } else { [1.0, 0.0, 0.0] } }
        }
        if a.k <= 0.02 || self.gun_seat() != Some(Seat::Rider) { return none }
        Grip { what: Some(held), left: true, k: a.k, way: unit(less(self.view_aim([r.solid(), None]), from)) }
    }
    /// where the next round leaves from, and which way
    fn muzzle(&self) -> Option<(V, V)> {
        if let Some(a) = self.arm() { return Some((add(add(a.elbow, a.way, FORE + a.held.barrel()), a.up, 0.045), a.way)) }
        let (r, g) = (self.rider.as_ref()?, self.grip());
        let [_, right, up] = axes(r.state.yaw, r.state.pitch, r.state.roll);
        Some((add(add(add(r.state.at, up, 1.3), right, -0.2), g.way, 2.0 * FORE + g.what?.barrel()), g.way))
    }
    /// Once a picture: is it out, is there anything to hold, and is it fired. RB, Ctrl or the right mouse button holds it out; LB, Space, J or a click fires it.
    pub(crate) fn arm_out(&mut self, dt: f64) {
        let seat = self.gun_seat();
        let a = &mut self.arms.out;
        a.pulled = None;
        a.seat = seat.is_some();
        a.kick *= (-14.0 * dt).exp();
        a.said -= dt;
        a.raised = (a.raised + if a.given.is_some_and(|g| g.1) { dt } else { -dt } * 5.5).clamp(0.0, 1.0);
        let Some(_) = seat else { if !a.game && a.lent.take().is_some() { self.board.person.weapon = None } let a = &mut self.arms.out; (a.k, a.wanted, a.lack) = (0.0, false, 0.0); return };
        let i = &self.input;
        let (air, aim) = (i.scheme == "flap", i.is_down("Mouse2"));
        let shoot = if air { i.held("airFire") } else { i.held("gun") } || aim && i.is_down("Mouse0");
        // (the key of a blow is a trigger too, once it is out)
        let trigger = shoot || i.of("strike", false).iter().any(|c| c != "Mouse0" && i.is_down(c));
        let lend = (self.arms.numbers.hand.round() as usize).checked_sub(1).filter(|i| *i < GUNS.len());
        let a = &mut self.arms.out;
        a.wanted = shoot || aim || !air && self.input.held("fire");
        if !a.game && a.lent != lend { (a.lent, a.rounds, a.reload, a.wait) = (lend, lend.map_or(0, |i| GUNS[i].clip), 0.0, 0.0) }
        let has = a.held().is_some_and(|h| h != Held::Club);
        // (a game is asked first, and answers a picture later)
        a.lack = if a.wanted && !has { a.lack + dt } else { 0.0 };
        if a.lack > 0.1 && a.said <= 0.0 { a.said = 6.0; self.said.push("No gun to hand".into()) }
        a.k = (a.k + if a.wanted && has { dt } else { -dt } * 5.5).clamp(0.0, 1.0);
        a.wait = (a.wait - dt).max(0.0);
        if a.reload > 0.0 { a.reload -= dt; if a.reload <= 0.0 { a.rounds = a.lent.map_or(0, |i| GUNS[i].clip) } }
        let (ready, lent, game) = (a.k > READY && a.wanted, a.lent, a.game);
        if trigger && ready { if let Some((from, way)) = self.muzzle() { if game { self.arms.out.pulled = Some(from) } else if let Some(i) = lent { self.let_off(&GUNS[i], from, way) } } }
        if !game {
            let a = &self.arms.out;
            self.board.person.weapon = lent.filter(|_| a.k > 0.0).map(|i| (GUNS[i].name.into(), if a.reload > 0.0 { "reloading".into() } else { a.rounds.to_string() }));
        }
    }
    /// one round of a gun that is lent, if it is ready for one
    fn let_off(&mut self, g: &Gun, from: V, way: V) {
        let a = &mut self.arms.out;
        if a.wait > 0.0 || a.reload > 0.0 || a.rounds == 0 { return }
        a.rounds -= 1;
        a.wait = 1.0 / g.rate;
        if a.rounds == 0 { a.reload = g.reload }
        a.fired(g.kick);
        let own = [self.car.as_ref().map(|c| c.collider).filter(|_| self.rider.is_none()), self.rider.as_ref().and_then(|r| r.solid())];
        let side = unit(cross(way, if way[1].abs() > 0.95 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] }));
        let up = cross(side, way);
        for _ in 0..g.of {
            let (r, (s, c)) = (g.spread.to_radians().tan() * self.arms.chance().sqrt(), (self.arms.chance() * std::f64::consts::TAU).sin_cos());
            let to = unit(add(add(way, side, r * c), up, r * s));
            self.bullet(from, to, g.range, g.push / f64::from(g.of), g.harm / f64::from(g.of), own);
        }
        self.arms.unheard.push((Noise::Gun, from));
        self.shots(from)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{physics::{Layer, Physics}, Game};
    const DT: f64 = 1.0 / 60.0;
    /// a car off the street on a great slab, with somebody 20 m ahead
    fn street(hand: f64) -> Game {
        let mut g = Game::bare();
        g.world.physics.fixed([0.0; 3], Physics::describe(rapier3d::prelude::ColliderBuilder::cuboid(400.0, 0.1, 400.0), Layer::Terrain, false));
        g.world.set_mode("drive", None).unwrap();
        g.world.place(0.0, 0.0, 0.0);
        for _ in 0..60 { g.frame(DT); }
        g.world.arms.bare = g.world.car.as_ref().map(|c| c.body);
        g.world.arms.numbers.hand = hand;
        g
    }
    fn hold(g: &mut Game, key: &str, n: usize) { g.world.input.press(key); for _ in 0..n { g.frame(DT); } g.world.input.release(key) }
    #[test]
    fn without_a_gun_nothing_comes_out_and_it_is_said_once() {
        let mut g = street(0.0);
        hold(&mut g, "Space", 120);
        assert!(g.world.arms.out.k == 0.0 && g.world.arm().is_none() && g.world.board.person.weapon.is_none());
        assert_eq!(g.world.said.iter().filter(|s| s.contains("No gun")).count(), 1);
    }
    #[test]
    fn a_pistol_goes_out_of_the_drivers_window_and_fires_until_it_is_empty() {
        let mut g = street(1.0);
        hold(&mut g, "ControlLeft", 30);
        let a = g.world.arm().unwrap();
        // out on the left of the car, which looks east, and aimed ahead
        assert!(a.elbow[2] < -0.9 && a.shoulder[2] > a.elbow[2] && a.way[0] > 0.9 && a.held == Held::Short, "{a:?}");
        assert_eq!(g.world.board.person.weapon.as_ref().unwrap().1, "15");
        assert_eq!(g.world.arms.missiles.len(), 0);
        hold(&mut g, "Space", 60);
        let left: u32 = g.world.board.person.weapon.as_ref().unwrap().1.parse().unwrap();
        assert!((11..=12).contains(&left), "{left}");
        hold(&mut g, "Space", 200);
        assert_eq!(g.world.board.person.weapon.as_ref().unwrap().1, "reloading");
        for _ in 0..40 { g.frame(DT); }
        assert!(g.world.arm().is_none() && g.world.board.person.weapon.is_none());
    }
    #[test]
    fn a_car_with_guns_of_its_own_has_no_arm() {
        let mut g = street(1.0);
        g.world.arms.bare = None;
        hold(&mut g, "Space", 60);
        assert!(!g.world.arms.out.seat && g.world.arm().is_none());
    }
    #[test]
    fn in_a_game_the_trigger_is_the_games() {
        let mut g = street(2.0);
        (g.world.arms.out.game, g.world.arms.out.given) = (true, Some((Held::Long, false)));
        hold(&mut g, "Space", 60);
        assert!(g.world.arms.out.pulled.is_some_and(|p| p[2] < -0.8) && g.world.arms.unheard.is_empty(), "{:?}", g.world.arms.out);
    }
    #[test]
    fn it_goes_over_the_roof_to_the_other_side() {
        let size = [4.5, 1.9, 1.5];
        let ([_, left], [_, right]) = (reach(size, [1.0, 0.0, 0.0], 1.0), reach(size, [0.0, 0.0, 1.0], 1.0));
        assert!(left[1] < 1.2 && right[1] > 1.55, "{left:?} {right:?}");
    }
}
