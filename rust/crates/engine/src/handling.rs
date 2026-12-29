//! How the car under the player handles, as numbers to be turned. What a row comes with is the car's own.
use crate::{car::Car, physics::Physics, vehicles::Profile};
use piedmont_tune::{Row, Tuned};

pub struct Handling<'a> { pub car: &'a mut Car, pub physics: &'a mut Physics, /** what its file says */ pub own: &'a Profile }
const fn row(key: &'static str, name: &'static str, unit: &'static str, range: [f64; 3], help: &'static str) -> Row { Row { key, name, unit, range, base: 0.0, help, scene: "drive" } }
/// what the engine takes where a car's file has none of these
fn usual(key: &str) -> Option<f64> { match key { "driveShare" => Some(0.33), "tractionFloor" => Some(0.25), "chassisFriction" => Some(0.4), _ => None } }
const ROWS: &[Row] = &[
    row("powerPerKg", "Push", "m/s²", [0.0, 60.0, 0.1], "How hard the engine pushes at a standstill, for each kilogram."),
    row("topSpeed", "Runs out of revs at", "m/s", [5.0, 200.0, 1.0], "The push fades to nothing here. Air and grip may stop it sooner."),
    row("brakePerKg", "Brakes", "m/s²", [0.0, 60.0, 0.5], "How hard they pull, for each kilogram."),
    row("handbrakePerKg", "Handbrake", "m/s²", [0.0, 60.0, 0.5], "The same, on the rear wheels alone."),
    row("reverse", "Reverse", "x", [0.0, 1.0, 0.02], "What the engine has backwards, against forwards."),
    row("gripFront", "Grip in front", "", [0.1, 5.0, 0.02], "How well the front tyres hold. Less, and it runs wide."),
    row("gripRear", "Grip behind", "", [0.1, 5.0, 0.02], "How well the rear tyres hold. Less, and the tail comes round."),
    row("driveShare", "Drives in a slide", "x", [0.0, 1.0, 0.01], "The share of its grip a driven tyre keeps for pushing when all of it goes sideways."),
    row("tractionFloor", "Drives when light", "x", [0.0, 1.0, 0.01], "A wheel that hardly touches pushes as if it had this share of its usual weight on it."),
    row("chassisFriction", "Body scrapes", "", [0.0, 1.5, 0.05], "How hard the body holds on what it rubs along."),
    row("sideStiffness", "Answers sideways", "", [0.0, 4.0, 0.05], "How sharply a tyre answers when it is pushed aside."),
    row("offroadGrip", "Grip off the road", "x", [0.0, 1.5, 0.05], "What is left of it on grass and earth."),
    row("steerMax", "Steering lock", "rad", [0.05, 1.2, 0.01], "How far the front wheels turn, standing."),
    row("steerRate", "Steering speed", "rad/s", [0.2, 12.0, 0.1], "How quickly they get there."),
    row("steerAtSpeed", "Lock at speed", "x", [0.0, 1.0, 0.02], "How much of it is left at top speed."),
    row("steerFullSpeed", "All of it from", "m/s", [1.0, 40.0, 0.5], "Slower than this the car turns less than it is steered."),
    row("counterSteer", "Helps catch a slide", "", [0.0, 1.0, 0.02], "How much of one the car steers against by itself."),
    row("yawAssist", "Helps it turn", "", [0.0, 1.0, 0.02], "0: the tyres decide how it turns. 1: the wheel does."),
    row("yawGripLimited", "No more than grip", "", [0.0, 1.0, 1.0], "That help is held to what the tyres could do: it runs wide and does not spin."),
    row("driftHold", "Drift goes on", "x", [0.0, 1.0, 0.02], "What is left of sideways speed after a second on the handbrake."),
    row("driftYaw", "Drift turns", "rad/s", [0.0, 5.0, 0.05], "How much faster it comes round on the handbrake."),
    row("slideDecay", "A slide ends", "/s", [0.0, 8.0, 0.1], "How fast."),
    row("suspensionRest", "Springs, length", "m", [0.05, 1.2, 0.01], "How long they are with nothing on them."),
    row("suspensionTravel", "Springs, travel", "m", [0.0, 1.0, 0.01], "How far a wheel can go up and down."),
    row("suspensionStiffness", "Springs, stiffness", "", [2.0, 300.0, 1.0], "How stiff they are."),
    row("compression", "Damping, going in", "", [0.0, 20.0, 0.1], "Too little, and it bounces."),
    row("relaxation", "Damping, coming out", "", [0.0, 20.0, 0.1], "How much it bounces afterwards."),
    row("maxSuspensionForce", "Springs, most", "N", [5000.0, 500000.0, 1000.0], "What one corner can push with, over a kerb or after a jump."),
    row("rollingPerKg", "Rolls to a stop", "m/s²", [0.0, 3.0, 0.05], "What holds it back at any speed."),
    row("dragPerKg", "Air", "/m", [0.0, 0.01, 0.00005], "How hard the air holds it back; it grows with the square of the speed."),
    row("downforcePerKg", "Downforce", "/m", [0.0, 0.02, 0.00005], "How hard the air presses it on the road."),
    row("fanPerKg", "Fan", "m/s²", [0.0, 30.0, 0.5], "Pulls the car onto the road at any speed."),
    row("fanRearBias", "Fan, how far back", "", [0.0, 1.0, 0.02], "0: it pulls at the middle. 1: at the rear wheels."),
    row("airPitch", "In the air: nose", "rad/s²", [0.0, 5.0, 0.05], "How hard the driver can tip it."),
    row("airRoll", "In the air: roll", "rad/s²", [0.0, 5.0, 0.05], "The same, about its length."),
    row("airYaw", "In the air: turn", "rad/s²", [0.0, 3.0, 0.05], "The same, round and round."),
    row("airDamping", "In the air: calms", "/s", [0.0, 5.0, 0.05], "How fast a tumble nobody asked for ends."),
    row("rollResist", "Against rolling over", "", [0.0, 1.0, 0.02], "1 cannot be put on its roof."),
    // (the last: see `rows`)
    row("antiRollPerKg", "Against leaning", "", [0.0, 100.0, 0.5], "How stiffly the two sides hold together."),
];
impl Tuned for Handling<'_> {
    fn id(&self) -> &'static str { "handling" }
    fn title(&self) -> &'static str { "How this car handles" }
    /// (whatever holds a car against rolling over undoes what holds it against leaning, in this engine as in the web game: then that is no number to be turned)
    fn rows(&self) -> &'static [Row] { if self.car.profile.roll_resist > 0.0 { &ROWS[..ROWS.len() - 1] } else { ROWS } }
    fn get(&self, key: &str) -> Option<f64> { self.car.profile.get(key).or(usual(key)) }
    fn set(&mut self, key: &str, v: f64) { let mut p = self.car.profile.clone(); if p.set(key, v) { self.car.apply_profile(self.physics, p) } }
    fn base(&self, r: &Row) -> f64 { self.own.get(r.key).or(usual(r.key)).unwrap_or(r.range[0]) }
}
impl Tuned for Physics {
    fn id(&self) -> &'static str { "physics" }
    fn title(&self) -> &'static str { "Physics" }
    fn rows(&self) -> &'static [Row] { const { &[Row { base: 9.81, ..row("gravity", "Gravity", "m/s²", [0.0, 30.0, 0.01], "How hard everything falls that is loose: cars, crates, whoever is thrown.") }] } }
    fn get(&self, key: &str) -> Option<f64> { (key == "gravity").then_some(-self.gravity[1]) }
    fn set(&mut self, key: &str, v: f64) { if key == "gravity" { self.gravity[1] = -v } }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{car::Controls, physics::Layer, Game};
    /// off it goes, round a bend, round another on the handbrake, and stops: where it was meanwhile
    fn drive(key: Option<(&str, f64)>) -> String {
        let mut g = Game::bare();
        g.world.set_mode("drive", None).unwrap();
        g.world.physics.fixed([0.0; 3], Physics::describe(rapier3d::prelude::ColliderBuilder::cuboid(900.0, 0.1, 900.0), Layer::Terrain, false));
        let w = &mut g.world;
        if let Some((k, v)) = key { w.tuned(&mut |o| if o.get(k).is_some() { o.set(k, v) }) }
        w.place(0.0, 0.0, 0.0);
        let mut s = String::new();
        for i in 0..900 {
            g.world.hands = Some(match i { 0..=240 => Controls { throttle: 1.0, ..Controls::default() }, 241..=300 => Controls { brake: 1.0, ..Controls::default() }, 301..=420 => Controls { throttle: 1.0, steer: 0.7, ..Controls::default() }, 421..=560 => Controls { steer: 1.0, handbrake: true, ..Controls::default() }, 561..=700 => Controls { brake: 1.0, ..Controls::default() }, _ => Controls { brake: 1.0, steer: 0.5, ..Controls::default() } });
            g.frame(1.0 / 60.0);
            if i % 30 == 0 { s += &format!("{:?}", g.world.here()) }
        }
        s
    }
    #[test]
    fn the_car_drives_by_what_the_rows_say() {
        // (that every one of them does something: app/tests/tuning.rs)
        assert_eq!(drive(None), drive(None));
        assert_ne!(drive(None), drive(Some(("gravity", 3.0))));
        assert_ne!(drive(None), drive(Some((ROWS[0].key, ROWS[0].range[0]))));
    }
}
