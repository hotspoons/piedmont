//! A core module replaced: the car is a hovercraft. `step` is the whole of it, and does not know how it was called.
//! There are two ways to put it in the game, and this crate is both:
//!
//!   as WebAssembly   `export!` at the end. Any build of the game loads it (`--module hover.wasm`), a page's too once
//!                    it has these hooks. It can do no harm: a fault, and the car's own step runs.
//!   compiled in      `examples/hover.rs`, a game of its own in ten lines. As fast as the engine, and trusted like it.
use piedmont_guest::{Batch, Module, Phase};

/// `vehicle.step` and its columns, from `bindings --hooks`
pub const VEHICLE_STEP: u32 = 2;
const FORWARD: usize = 4;
const UP: usize = 7;
const VELOCITY: usize = 10;
const THROTTLE: usize = 14;
const PUSH: usize = 18;
const TURN: usize = 21;
const HIGH: usize = 24;

type V = [f64; 3];
/// The scene's axes: x east, y up, z south. `high` is metres over the ground.
#[derive(Clone, Copy, Debug, Default)]
pub struct Craft { pub forward: V, pub up: V, pub velocity: V, pub high: f64, pub throttle: f64, pub brake: f64, pub steer: f64, pub hand: bool }
/// what it has turned at since the last step; the engine does not say, so it is kept here
#[derive(Clone, Copy, Debug, Default)]
pub struct Hover { spin: V }

const GRAVITY: f64 = 9.81;
/// m that it floats at
const FLOAT: f64 = 1.6;
const THRUST: f64 = 11.0;
impl Hover {
    /// what one step adds to its speed, m/s, and to its turning, rad/s
    pub fn step(&mut self, c: &Craft, dt: f64) -> (V, V) {
        let (f, u, v) = (c.forward, c.up, c.velocity);
        let right = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
        let along = |a: V, b: V| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        // the cushion: a spring and a damper that only push, and give out a few metres up
        let lift = if c.high < 5.0 { (GRAVITY + (FLOAT - c.high) * 14.0 - v[1] * 5.0).clamp(0.0, 40.0) } else { 0.0 };
        // a fan behind; the brake turns it round, and the handbrake drops the skirt on the ground
        let (ahead, side) = (along(v, f), along(v, right));
        let drag = if c.hand { 2.5 } else { 0.12 };
        let push = (c.throttle - c.brake * 0.8) * THRUST - ahead * drag;
        // it holds on to little sideways: that is what it is to drive one
        let slip = -side * if c.hand { 2.5 } else { 0.9 };
        let mut dv = [0.0; 3];
        for i in 0..3 { dv[i] = (f[i] * push + right[i] * slip) * dt }
        dv[1] += lift * dt;
        // turned by the rudder, and kept level: over its nose and its side it is a spring and a damper
        let want = [-u[2] * 6.0, -c.steer * 1.6, u[0] * 6.0];
        let mut dw = [0.0; 3];
        for i in 0..3 { let next = self.spin[i] + (want[i] - self.spin[i]) * (1.0 - (-6.0 * dt).exp()); dw[i] = next - self.spin[i]; self.spin[i] = next }
        (dv, dw)
    }
}

/// the same, for the engine's table of numbers
#[derive(Default)]
pub struct Hovercraft(Hover);
impl Module for Hovercraft {
    fn wants(&self, sub: u32, phase: Phase) -> bool { sub == VEHICLE_STEP && phase == Phase::Replace }
    fn hook(&mut self, _: u32, _: Phase, mut b: Batch) -> bool {
        if b.width() <= HIGH || b.count() == 0 { return false }
        let v = |at: usize| [0, 1, 2].map(|i| b.get(at + i, 0));
        let c = Craft { forward: v(FORWARD), up: v(UP), velocity: v(VELOCITY), high: b.get(HIGH, 0), throttle: b.get(THROTTLE, 0), brake: b.get(THROTTLE + 1, 0), steer: b.get(THROTTLE + 2, 0), hand: b.get(THROTTLE + 3, 0) > 0.5 };
        let (dv, dw) = self.0.step(&c, b.dt());
        for i in 0..3 { b.set(PUSH + i, 0, dv[i]); b.set(TURN + i, 0, dw[i]) }
        true
    }
}
#[cfg(target_arch = "wasm32")]
piedmont_guest::export!(Hovercraft);

#[cfg(test)]
mod tests {
    use super::*;
    fn level() -> Craft { Craft { forward: [1.0, 0.0, 0.0], up: [0.0, 1.0, 0.0], high: FLOAT, ..Default::default() } }
    #[test]
    fn it_floats_and_goes_where_its_nose_points() {
        let (mut h, mut c) = (Hover::default(), Craft { throttle: 1.0, ..level() });
        for _ in 0..600 { let (dv, _) = h.step(&c, 1.0 / 120.0); for i in 0..3 { c.velocity[i] += dv[i] } c.velocity[1] -= GRAVITY / 120.0; c.high += c.velocity[1] / 120.0 }
        assert!((c.high - FLOAT).abs() < 0.05 && c.velocity[0] > 30.0 && c.velocity[2].abs() < 1e-9, "{c:?}");
    }
    #[test]
    fn tipped_over_it_comes_back() {
        for tip in [[0.0f64, 0.6], [0.6, 0.0], [-0.5, 0.4]] {
            let (mut h, mut u, mut w) = (Hover::default(), [tip[0], (1.0 - tip[0] * tip[0] - tip[1] * tip[1]).sqrt(), tip[1]], [0.0; 3]);
            for _ in 0..480 {
                let (_, dw) = h.step(&Craft { up: u, ..level() }, 1.0 / 120.0);
                for i in 0..3 { w[i] += dw[i] }
                // the roof goes round with the turning
                let d = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
                for i in 0..3 { u[i] += d[i] / 120.0 }
            }
            assert!(u[1] > 0.999, "{tip:?} ends at {u:?}");
        }
    }
}
