//! How the car under the player handles, as numbers to be turned. What a row comes with is the car's own.
use crate::{car::Car, physics::Physics, vehicles::Profile};
use piedmont_tune::{Row, Tuned};

pub struct Handling<'a> { pub car: &'a mut Car, pub physics: &'a mut Physics, /** what its file says */ pub own: &'a Profile }
const fn row(key: &'static str, name: &'static str, unit: &'static str, range: [f64; 3], help: &'static str) -> Row { Row { key, name, unit, range, base: 0.0, help, scene: "drive" } }
/// what the engine takes where a car's file has none of these
fn usual(key: &str) -> Option<f64> { match key { "driveShare" => Some(0.33), "tractionFloor" => Some(0.25), "chassisFriction" => Some(0.4), "bumpStop" => Some(crate::car::STOP), "springLoad" => Some(1.0), _ => None } }
const ROWS: &[Row] = &[
    row("powerPerKg", "Acceleration", "m/s²", [0.0, 60.0, 0.1], "Engine push from a standstill, per kilogram."),
    row("topSpeed", "Rev limit speed", "m/s", [5.0, 200.0, 1.0], "Engine push fades to nothing at this speed. Air and grip may stop the car sooner."),
    row("brakePerKg", "Brakes", "m/s²", [0.0, 60.0, 0.5], "Braking force, per kilogram."),
    row("handbrakePerKg", "Handbrake", "m/s²", [0.0, 60.0, 0.5], "Braking force on the rear wheels only."),
    row("reverse", "Reverse power", "x", [0.0, 1.0, 0.02], "Relative to forward power."),
    row("gripFront", "Front grip", "", [0.1, 5.0, 0.02], "Lower makes the car understeer."),
    row("gripRear", "Rear grip", "", [0.1, 5.0, 0.02], "Lower makes the tail slide out."),
    row("driveShare", "Traction while sliding", "x", [0.0, 1.0, 0.01], "Share of grip a driven tire keeps for pushing in a full slide."),
    row("tractionFloor", "Minimum traction", "x", [0.0, 1.0, 0.01], "A wheel that barely touches the ground pushes as if it carried this share of its usual weight."),
    row("chassisFriction", "Body friction", "", [0.0, 1.5, 0.05], "How hard the body drags on what it scrapes."),
    row("sideStiffness", "Tire response", "", [0.0, 4.0, 0.05], "How sharply a tire reacts to sideways force."),
    row("offroadGrip", "Off-road grip", "x", [0.0, 1.5, 0.05], "Grip left on grass and dirt."),
    row("steerMax", "Steering angle", "rad", [0.05, 1.2, 0.01], "How far the front wheels turn at a standstill."),
    row("steerRate", "Steering speed", "rad/s", [0.2, 12.0, 0.1], "How quickly the wheels turn."),
    row("steerAtSpeed", "Steering at top speed", "x", [0.0, 1.0, 0.02], "Share of the steering angle left at top speed."),
    row("steerFullSpeed", "Full steering from", "m/s", [1.0, 40.0, 0.5], "Below this speed the car turns less than it is steered."),
    row("counterSteer", "Countersteer assist", "", [0.0, 1.0, 0.02], "How much the car corrects a slide by itself."),
    row("yawAssist", "Turn assist", "", [0.0, 1.0, 0.02], "0: the tires decide how the car turns. 1: the steering wheel does."),
    row("yawGripLimited", "Limit assist to grip", "", [0.0, 1.0, 1.0], "Turn assist never exceeds what the tires could do: the car understeers and does not spin."),
    row("driftHold", "Drift hold", "x", [0.0, 1.0, 0.02], "Share of sideways speed left after a second on the handbrake."),
    row("driftYaw", "Drift turn rate", "rad/s", [0.0, 5.0, 0.05], "How much faster the car rotates on the handbrake."),
    row("slideDecay", "Slide recovery", "/s", [0.0, 8.0, 0.1], "How fast a slide ends."),
    row("suspensionRest", "Suspension length", "m", [0.05, 1.2, 0.01], "Length with no weight on it."),
    row("suspensionTravel", "Suspension travel", "m", [0.0, 1.0, 0.01], "How far a wheel can move up and down."),
    row("suspensionStiffness", "Suspension stiffness", "", [2.0, 300.0, 1.0], "Higher is stiffer."),
    row("compression", "Compression damping", "", [0.0, 20.0, 0.1], "Too low and the car bounces."),
    row("relaxation", "Rebound damping", "", [0.0, 20.0, 0.1], "How much the car bounces afterward."),
    row("maxSuspensionForce", "Maximum suspension force", "N", [5000.0, 500000.0, 1000.0], "The most one corner can push, over a curb or after a jump."),
    row("springLoad", "Suspension load limit", "x", [0.0, 10.0, 0.1], "Each corner can always push this many times the weight of the vehicle, even above the maximum force. At 0 only the maximum force counts, and a bus may drag its floor."),
    row("bumpStop", "Bump stops", "/s", [0.0, 100.0, 1.0], "How firmly the wheels hold the car up when the springs are fully pressed. Works on loops, ramps and other stunts only. At 0 the floor scrapes there."),
    row("rollingPerKg", "Rolling resistance", "m/s²", [0.0, 3.0, 0.05], "Slows the car at any speed."),
    row("dragPerKg", "Air drag", "/m", [0.0, 0.01, 0.00005], "Grows with the square of the speed."),
    row("downforcePerKg", "Downforce", "/m", [0.0, 0.02, 0.00005], "How hard the air presses the car onto the road."),
    row("fanPerKg", "Fan downforce", "m/s²", [0.0, 30.0, 0.5], "Pulls the car onto the road at any speed."),
    row("fanRearBias", "Fan balance", "", [0.0, 1.0, 0.02], "0: pulls at the center. 1: at the rear wheels."),
    row("airPitch", "Air control: pitch", "rad/s²", [0.0, 5.0, 0.05], "How hard the driver can tip the car in the air."),
    row("airRoll", "Air control: roll", "rad/s²", [0.0, 5.0, 0.05], "How hard the driver can roll it in the air."),
    row("airYaw", "Air control: spin", "rad/s²", [0.0, 3.0, 0.05], "How hard the driver can spin it in the air."),
    row("airDamping", "Air stability", "/s", [0.0, 5.0, 0.05], "How fast an unwanted tumble stops."),
    row("rollResist", "Rollover protection", "", [0.0, 1.0, 0.02], "At 1 the car cannot end up on its roof."),
    // (the last: see `rows`)
    row("antiRollPerKg", "Anti-roll bar", "", [0.0, 100.0, 0.5], "How stiffly the two sides are linked."),
];
impl Tuned for Handling<'_> {
    fn id(&self) -> &'static str { "handling" }
    fn title(&self) -> &'static str { "Car handling" }
    /// (whatever holds a car against rolling over undoes what holds it against leaning, in this engine as in the web game: then that is no number to be turned)
    fn rows(&self) -> &'static [Row] { if self.car.profile.roll_resist > 0.0 { &ROWS[..ROWS.len() - 1] } else { ROWS } }
    fn get(&self, key: &str) -> Option<f64> { self.car.profile.get(key).or(usual(key)) }
    fn set(&mut self, key: &str, v: f64) { let mut p = self.car.profile.clone(); if p.set(key, v) { self.car.apply_profile(self.physics, p) } }
    fn base(&self, r: &Row) -> f64 { self.own.get(r.key).or(usual(r.key)).unwrap_or(r.range[0]) }
}
impl Tuned for Physics {
    fn id(&self) -> &'static str { "physics" }
    fn title(&self) -> &'static str { "Physics" }
    fn rows(&self) -> &'static [Row] { const { &[Row { base: 9.81, ..row("gravity", "Gravity", "m/s²", [0.0, 30.0, 0.01], "How hard everything falls: cars, crates, people and whatever they ride, sail or fly.") }] } }
    fn get(&self, key: &str) -> Option<f64> { (key == "gravity").then_some(self.falls()) }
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
