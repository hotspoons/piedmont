//! What the dials and the glass before whoever drives or flies can say: worked out once a step, out of the simulation and nothing
//! else, and read by whoever draws. It changes nothing. What the simulation does not know (fuel, oil, warmth) is not in here.
use crate::{car::V, gears::{Drivetrain, Gears, How, Load, Riding}, modes::{air::axes, row::{Flight, Motion}, State}, World};

/// m/s²
const G: f64 = 9.81;
/// s in which the load on the seat is felt: a step's own is noise
const FELT: f64 = 0.12;
/// m/s under which the air says nothing about where one is going
const SLOW: f64 = 3.0;

/// the engine, as its sound has it: `share` of what it may turn
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Turns { pub share: f64, /** from 1; none: it has no gears */ pub gear: Option<usize> }
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Reads {
    /// m/s: ahead, all told, and upwards
    pub speed: f64, pub air: f64, pub climb: f64,
    /// m: over the sea, and over what is under it; none: no ground is known there
    pub height: f64, pub above: Option<f64>,
    /// rad: from north to the east, 0 to a whole turn; the nose over the horizon; to the right
    pub heading: f64, pub pitch: f64, pub roll: f64,
    /// rad: where it is going, against the horizon and against the nose's own way over the ground. None: too slow to say
    pub path: Option<[f64; 2]>,
    /// rad: the nose over the way it is going, and how far that is to the right of the nose
    pub attack: f64, pub slip: f64,
    /// m/s over the ground, ahead and to the right, as a pilot who hovers sees it
    pub drift: [f64; 2],
    /// how many times one's own weight the seat pushes; rad/s the heading turns
    pub load: f64, pub turn: f64,
    pub lever: f64, pub stalled: bool, pub parked: bool, pub grounded: bool, pub burner: bool,
    /// none: it has no engine that anybody could hear
    pub turns: Option<Turns>,
}
#[derive(Default)]
enum Engine { #[default] None, Car(Drivetrain), Air(Box<Riding>, How, f64, [f64; 2]) }
#[derive(Default)]
pub struct Panel { pub now: Reads, id: String, engine: Engine, vel: Option<V>, yaw: f64 }

fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
/// the shorter way round
fn round(a: f64) -> f64 { (a + std::f64::consts::PI).rem_euclid(std::f64::consts::TAU) - std::f64::consts::PI }

impl Reads {
    /// What an attitude and a way through the air come to: all that does not need to know what was before.
    pub fn of(s: &State) -> Reads {
        let [f, r, u] = axes(s.yaw, s.pitch, s.roll);
        let v = s.vel;
        let air = dot(v, v).sqrt();
        let flat = v[0].hypot(v[2]);
        let ahead = [s.yaw.sin(), 0.0, -s.yaw.cos()];
        let right = [s.yaw.cos(), 0.0, s.yaw.sin()];
        Reads {
            speed: s.speed, air, climb: v[1], height: s.at[1], above: None, heading: s.yaw.rem_euclid(std::f64::consts::TAU), pitch: s.pitch, roll: s.roll,
            path: (air > SLOW).then(|| [v[1].atan2(flat), if flat > SLOW { dot(v, right).atan2(dot(v, ahead)) } else { 0.0 }]),
            attack: if air > SLOW { (-dot(v, u)).atan2(dot(v, f)) } else { 0.0 }, slip: if air > SLOW { dot(v, r).atan2(dot(v, f)) } else { 0.0 },
            drift: [dot(v, ahead), dot(v, right)], load: 1.0, turn: 0.0, lever: s.lever, stalled: s.stalled, parked: s.parked, grounded: s.grounded, burner: s.lit, turns: None,
        }
    }
}
impl Panel {
    /// somebody got into something else
    fn sit(&mut self, w: &World) {
        *self = Panel { id: w.mode().into(), ..Panel::default() };
        if let (Some(c), Some(d)) = (&w.car, &w.car_def) {
            // (as `sit` of the sound crate chooses them)
            let own = d.def["sounds"]["recipe"].is_object().then(|| Gears::of(&d.def, c.spec.wheel_radius)).flatten();
            self.engine = Engine::Car(Drivetrain::new(own.unwrap_or_else(|| Gears::to(d.vmax))));
            return
        }
        let Some(r) = &w.rider else { return };
        let Motion::Air(a) = &r.row.motion else { return };
        let Ok(def) = w.library.resolve(w.mode()) else { return };
        let s = &def["sounds"];
        if !s["engine"].is_string() && !s["recipe"].is_object() { return }
        let two = |a: &serde_json::Value, b: &serde_json::Value| Some([a.as_f64()?, b.as_f64()?]);
        let revs = two(&s["recipe"]["idle"], &s["recipe"]["redline"]).or_else(|| two(&s["revs"][0], &s["revs"][1])).unwrap_or([900.0, 6000.0]);
        let how = if a.craft.flight == Flight::Wing { How::Wing } else { How::Rotor };
        self.engine = Engine::Air(Box::default(), how, (a.craft.thrust / a.craft.drag.max(0.01)).sqrt(), revs);
    }
    fn step(&mut self, w: &World, dt: f64) {
        if self.id != w.mode() { self.sit(w) }
        let was = self.now;
        if let Some(c) = &w.car {
            let (f, p) = (w.heading().0, w.now.0);
            let v = c.velocity(&w.physics);
            self.now = Reads { speed: c.state.speed, air: dot(v, v).sqrt(), climb: v[1], height: p[1], heading: f[0].atan2(-f[1]).rem_euclid(std::f64::consts::TAU), load: 1.0, grounded: c.state.grounded > 0, ..Reads::default() };
            if let Engine::Car(g) = &mut self.engine { g.update(c.state.speed, w.controls.throttle, dt); self.now.turns = Some(Turns { share: g.rpm / g.gears.redline, gear: Some(g.gear + 1) }) }
            return
        }
        let Some(r) = &w.rider else { self.now = Reads::default(); return };
        let s = &r.state;
        let mut n = Reads::of(s);
        n.above = w.level(s.at[0], s.at[2], s.at[1]).map(|y| (s.at[1] - y).max(0.0));
        // (somebody who was set down elsewhere did not fall there)
        if let Some(l) = self.vel.filter(|l| dt > 0.0 && (0..3).all(|i| (s.vel[i] - l[i]).abs() < 60.0 * dt.max(0.02) * G)) {
            let up = axes(s.yaw, s.pitch, s.roll)[2];
            let felt = dot([0, 1, 2].map(|i| (s.vel[i] - l[i]) / dt + if i == 1 { G } else { 0.0 }), up) / G;
            let k = 1.0 - (-dt / FELT).exp();
            n.load = was.load + (felt - was.load) * k;
            n.turn = was.turn + (round(s.yaw - self.yaw) / dt - was.turn) * k;
        }
        (self.vel, self.yaw) = (Some(s.vel), s.yaw);
        if let Engine::Air(e, how, top, [idle, red]) = &mut self.engine {
            e.tick(dt, &Load { how: *how, speed: if *how == How::Wing { n.air } else { s.speed }, top: *top, effort: s.effort, free: false, parked: s.parked }, *idle, *red);
            n.turns = Some(Turns { share: e.rpm / *red, gear: None });
        }
        self.now = n;
    }
}
/// after everything has moved
pub fn tick(w: &mut World, dt: f64) { let mut p = std::mem::take(&mut w.panel); p.step(w, dt); w.panel = p }

#[cfg(test)]
mod tests {
    use super::*;
    use crate::physics::{Layer, Physics};
    use rapier3d::prelude::ColliderBuilder;
    fn going(yaw: f64, pitch: f64, roll: f64, vel: V) -> Reads { let mut s = State::new([0.0, 100.0, 0.0], yaw); (s.pitch, s.roll, s.vel) = (pitch, roll, vel); Reads::of(&s) }
    #[test]
    fn a_nose_over_its_way_is_an_angle_of_attack() {
        // to the east, level, with the nose up a tenth
        let r = going(std::f64::consts::FRAC_PI_2, 0.1, 0.0, [50.0, 0.0, 0.0]);
        assert!((r.attack - 0.1).abs() < 1e-9 && r.slip.abs() < 1e-9 && (r.heading - std::f64::consts::FRAC_PI_2).abs() < 1e-9, "{r:?}");
        assert!(r.path.unwrap().iter().all(|a| a.abs() < 1e-9), "{r:?}");
        // north, climbing, and blown to the east
        let r = going(0.0, 0.0, 0.0, [5.0, 10.0, -40.0]);
        assert!((r.path.unwrap()[1] - (5.0f64 / 40.0).atan()).abs() < 1e-9 && r.climb == 10.0 && r.drift == [40.0, 5.0], "{r:?}");
        // who stands still goes nowhere
        assert!(going(0.0, 0.0, 0.0, [0.0; 3]).path.is_none());
    }
    #[test]
    fn a_car_turns_its_engine_with_nobody_listening() {
        // (a great slab, for there is no map)
        let mut g = crate::Game::bare();
        g.world.physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::cuboid(800.0, 0.1, 800.0), Layer::Terrain, false));
        g.world.enter("drive", None).unwrap();
        g.world.set_down([0.0, 0.1, 0.0], 0.0);
        let (mut most, mut gear) = (0.0f64, 0);
        for _ in 0..360 {
            g.world.hands = Some(crate::car::Controls { throttle: 1.0, ..Default::default() });
            g.frame(1.0 / 60.0);
            let (n, c) = (g.world.panel.now, g.world.car.as_ref().unwrap());
            let t = n.turns.unwrap();
            assert!(t.share > 0.05 && t.share <= 1.0 && n.speed == c.state.speed, "{n:?}");
            (most, gear) = (most.max(t.share), gear.max(t.gear.unwrap()));
        }
        assert!(gear > 1, "{gear}");
        assert!(most > 0.3, "{most}");
    }
}
