//! Everything that gets about and is not a car: `modes/motion.ts` (legs and wheels), with `air` and `boat` beside it.
//! They are moved by these sums and not by the solver, which only answers what is under them and what is in the way
//! (`Around`). x east, y up, z south; yaw 0 is NORTH and grows to the east, as in the TypeScript.
//! `tests/modes.rs` holds each to the TypeScript, bit for bit.
pub mod air;
pub mod around;
pub mod boat;
pub mod place;
pub mod row;
use crate::car::{hypot3, V};
use piedmont_core::jsmath::{atan, atan2, cos, exp, hypot, pow, sin, tan};
use row::{Body, Leg, Motion, Row, Wheel};

pub const G: f64 = 9.81;
/// m/s² a lean or a turn is still worked out by where there is next to none
const LEAST: f64 = 0.5;
/// what the player asks for, whatever the device: every axis is -1 to 1
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Intent {
    pub fwd: f64, pub side: f64,
    /// a sidestep for what hovers, the bank for a wing
    pub strafe: f64,
    pub turn: f64, pub lift: f64, pub nose: f64, pub boost: bool, pub jump: bool,
    /// on foot, how many times as fast as their legs would: a spell's doing
    pub quick: Option<f64>,
    /// what a slope is to whoever goes on feet
    pub steep: Steep,
    /// a plane that brakes on its wheels lets go of the air (the TypeScript has none that does)
    pub dumps: bool,
}
/// What a slope is to whoever goes on feet, in degrees: slower from `slow` on, no further up from `most` on, and down it goes from
/// `slides` on. 90 is never (`OFF`), which is how the TypeScript has it. What has four legs gets `SURE` further with each.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Steep { pub slow: f64, pub most: f64, pub slides: f64 }
impl Default for Steep { fn default() -> Self { Steep { slow: 30.0, most: 47.0, slides: 50.0 } } }
const SURE: f64 = 5.0;
const fn slope(key: &'static str, name: &'static str, base: f64, help: &'static str) -> piedmont_tune::Row { piedmont_tune::Row { key, name, unit: "°", range: [0.0, 90.0, 1.0], base, help, scene: "slope" } }
impl piedmont_tune::Tuned for Steep {
    fn id(&self) -> &'static str { "steep" }
    fn title(&self) -> &'static str { "Steep slopes on foot" }
    fn rows(&self) -> &'static [piedmont_tune::Row] {
        const { &[
            slope("slow", "Slower from", 30.0, "From here on people and animals climb more slowly, down to nothing at the steepest climb. At 90 a slope slows nobody."),
            slope("most", "Steepest climb", 47.0, "Nobody gets up anything steeper. Animals manage 5° more. Stairs and curbs do not count. At 90 there is no limit."),
            slope("slides", "Slides from", 50.0, "Whoever stands on anything steeper slides down. Animals hold on 5° longer. At 90 nobody slides."),
        ] }
    }
    fn get(&self, key: &str) -> Option<f64> { Some(match key { "slow" => self.slow, "most" => self.most, "slides" => self.slides, _ => return None }) }
    fn set(&mut self, key: &str, v: f64) { match key { "slow" => self.slow = v, "most" => self.most = v, "slides" => self.slides = v, _ => {} } }
}
impl Steep {
    /// slopes that nobody minds
    pub const OFF: Steep = Steep { slow: 90.0, most: 90.0, slides: 90.0 };
    /// the part of their pace that somebody keeps up a slope of `a` rad
    fn pace(&self, a: f64, sure: f64) -> f64 {
        let (a, slow, most) = (a.to_degrees(), self.slow + sure, self.most + sure);
        if a >= most { 0.0 } else if a <= slow { 1.0 } else { (most - a) / (most - slow) }
    }
}
/// The slope somebody stands on, m up for each m east and south. It is what all of the ground within `NEAR` m of them has: a stair is flat on
/// every tread, and a kerb, a porch or a bank is over before that.
fn hill(s: &State, body: &Body, w: &dyn Around) -> [f64; 2] {
    const NEAR: i32 = 10;
    let up = s.at[1] + body.height;
    [[0.1, 0.0], [0.0, 0.1]].map(|d| {
        let at = |i: i32| w.support(s.at[0] + d[0] * f64::from(i), s.at[2] + d[1] * f64::from(i), up);
        let (mut was, mut least) = (at(-NEAR), f64::INFINITY);
        for i in 1 - NEAR..=NEAR {
            let now = at(i);
            let g = was.zip(now).map_or(0.0, |(a, b)| (b - a) / 0.1);
            // (up on one side and down on the other is a ridge or a ditch, and no slope)
            if least.is_finite() && g * least < 0.0 { return 0.0 }
            if g.abs() < least.abs() { least = g }
            was = now
        }
        least
    })
}
/// how much of a move was made, 0 to 1, and the way out of what was hit
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hit { pub t: f64, pub n: V }
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Water { pub y: f64, pub depth: f64, /** a bridge is over it */ pub under: bool }
/// the world as something that moves feels it
pub trait Around {
    /// the highest thing to stand on that is no higher than `y`
    fn support(&self, x: f64, z: f64, y: f64) -> Option<f64>;
    /// what a body standing at `at` meets on the way along `d`; `lift` keeps it that far off the floor
    fn sweep(&self, at: V, d: V, body: &Body, lift: f64) -> Option<Hit>;
    /// 0 on the pavement, 1 on grass
    fn soft(&self, x: f64, z: f64) -> f64;
    /// ground that whoever walks sinks into
    fn mire(&self, _x: f64, _z: f64) -> bool { false }
    /// the way the water carries what floats, m/s east and south
    fn drift(&self, _x: f64, _z: f64) -> [f64; 2] { [0.0; 2] }
    fn water(&self, _x: f64, _z: f64) -> Option<Water> { None }
    /// m the waves stand over that; none where nobody draws waves
    fn wave(&self, _x: f64, _z: f64) -> Option<f64> { None }
    /// m/s² everything falls with: `G`, unless somebody has turned it
    fn gravity(&self) -> f64 { G }
}
/// Where an animal has its mouth: `k` of the way, 0 to 1, to `y` m above its feet and `yaw` rad to the right; `chew`: -1 to 1
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Mouthing { pub k: f64, pub y: f64, pub yaw: f64, pub chew: f64 }
/// What somebody has in a hand, how far that arm is out, 0 to 1, and which way it points.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Grip { pub what: Option<crate::armout::Held>, pub left: bool, pub k: f64, pub way: V }
/// A blow in the middle of it: from one pose to another, and how much of the figure's own walk it has taken over, 0 to 1.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Blow { pub a: crate::fight::Pose, pub b: crate::fight::Pose, pub k: f64, pub on: f64 }
/// `ModeState`
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct State {
    pub at: V, pub vel: V, pub yaw: f64, pub pitch: f64, pub roll: f64, pub phase: f64, pub stalled: bool, pub grounded: bool,
    pub speed: f64, pub slide: f64,
    /// yaw and pitch of the player's look: walkers go by it
    pub look: [f64; 2],
    pub steer: f64, pub effort: f64, pub lever: f64, pub parked: bool, pub path: f64, /** rad/s a wing flown by its own stick rolls at, and how far into a roll that is kept up it is */ pub spin: f64, pub rolling: f64, /** the way it is going, for a level view, and s its nose has pointed back */ pub heading: f64, pub back: f64, pub lit: bool, /** how hot what flies burns: 0.12 idle, 0.34 with the lever up, 1.7 on the burner */ pub hot: f64, /** how far down the wheels of what flies are: 1 on the ground, 0 once they are up behind it */ pub gear: f64, pub wet: bool,
    /// how hard it met something in this step, m/s
    pub bump: f64,
    /// an aircraft: how much of what it can take that was, 0 to 1 and more; and what it has taken by now, 1: it is a wreck
    pub strike: f64, pub damage: f64,
    pub climb: f64,
    pub mouth: Mouthing,
    pub blow: Option<Blow>,
    pub grip: Grip,
}
impl State {
    pub fn new(at: V, yaw: f64) -> Self {
        State { blow: None, at, vel: [0.0; 3], yaw, pitch: 0.0, roll: 0.0, phase: 0.0, stalled: false, grounded: false, speed: 0.0, slide: 0.0, look: [yaw, 0.0], steer: 0.0, effort: 0.0, lever: 0.75, parked: false, path: 0.0, spin: 0.0, rolling: 0.0, heading: yaw, back: 0.0, lit: false, hot: 0.0, gear: 1.0, wet: false, bump: 0.0, strike: 0.0, damage: 0.0, climb: 0.0, mouth: Mouthing::default(), grip: Grip::default() }
    }
}

pub fn clamp(v: f64, lo: f64, hi: f64) -> f64 { hi.min(lo.max(v)) }
/// the part of the way to go in `dt` at a rate per second
pub fn ease(rate: f64, dt: f64) -> f64 { 1.0 - exp(-rate * dt) }
pub fn wrap(a: f64) -> f64 { atan2(sin(a), cos(a)) }
fn toward(v: f64, to: f64, by: f64) -> f64 { if v < to { to.min(v + by) } else { to.max(v - by) } }

/// Move by `d`, sliding along what is met; the speed it was met at. `flat`: a wall is a wall and not a ramp.
pub fn travel(s: &mut State, d: V, body: &Body, lift: f64, w: &dyn Around, flat: bool) -> f64 {
    let (mut left, mut bump) = (d, 0f64);
    for _ in 0..3 {
        let len = hypot3(left[0], left[1], left[2]);
        if len < 1e-7 { break }
        let Some(h) = w.sweep(s.at, left, body, lift) else { for i in 0..3 { s.at[i] += left[i] } break };
        // a hair short of it, so the next step does not begin inside
        let t = 0f64.max(h.t - 0.012 / len);
        for i in 0..3 { s.at[i] += left[i] * t }
        let mut n = h.n;
        if flat { n[1] = 0.0; let l = hypot(n[0], n[2]); if l < 1e-4 { break } n[0] /= l; n[2] /= l }
        let into = s.vel[0] * n[0] + s.vel[1] * n[1] + s.vel[2] * n[2];
        if into < 0.0 { bump = bump.max(-into); for i in 0..3 { s.vel[i] -= into * n[i] } }
        left = left.map(|v| v * (1.0 - t));
        let rest = left[0] * n[0] + left[1] * n[1] + left[2] * n[2];
        if rest < 0.0 { for i in 0..3 { left[i] -= rest * n[i] } }
    }
    bump
}
/// how deep the water is over a floor
pub fn water_over(y: Option<f64>, w: Option<Water>) -> f64 { w.map_or(0.0, |w| y.map_or(w.depth, |y| clamp((w.y - y) * 20.0, 0.0, w.depth))) }
/// how much of its pace anything on legs keeps in a marsh
const MIRE: f64 = 0.55;
const HAUL: f64 = 1.15;
const SUNK: f64 = 0.72;
/// the floor under the feet or the height a body floats at, and how wet it is there
fn floor_at(s: &State, body: &Body, w: &dyn Around) -> Option<(f64, f64)> {
    let water = w.water(s.at[0], s.at[2]);
    let low = match water { Some(w) if s.wet => w.y - body.step + 0.05, _ => f64::NEG_INFINITY };
    let y = w.support(s.at[0], s.at[2], s.at[1].max(low) + body.step);
    let over = water_over(if water.is_some_and(|w| w.under) && y.is_some_and(|y| y > s.at[1] + 2.0) { None } else { y }, water);
    let Some(w) = water.filter(|_| over > 0.0) else { return y.map(|y| (y, 0.0)) };
    let deep = over.min(body.height * SUNK);
    Some((w.y - deep, deep))
}
/// down onto the floor, up a step, or falling; the wet depth
fn stand(s: &mut State, body: &Body, w: &dyn Around, dt: f64, was: V) -> f64 {
    let Some((y, wet)) = floor_at(s, body, w) else { s.at[1] = was[1]; s.vel[1] = 0.0; s.grounded = true; return 0.0 };
    let (rise, run) = (y - was[1], hypot(s.at[0] - was[0], s.at[2] - was[2]));
    let out = s.wet && y <= w.water(was[0], was[2]).map_or(f64::NEG_INFINITY, |w| w.y) + HAUL;
    if s.grounded && rise > body.step && rise > run * 1.3 && !out {
        // unless it is the ground that came up: whoever stood on the coarse ground until the fine came
        if let Some(here) = w.support(was[0], was[2], was[1] + body.step).filter(|h| *h > was[1] + body.step) { s.at = [was[0], here, was[2]]; s.climb = 0.0; return 0.0 }
        s.at = was;
        s.bump = s.bump.max(hypot(s.vel[0], s.vel[2]));
        (s.vel[0], s.vel[2]) = (0.0, 0.0);
        return wet
    }
    if s.grounded {
        let fall = s.climb * dt - 0.5 * w.gravity() * dt * dt;
        if rise >= fall - 0.12f64.max(body.step * 0.6) - run * 0.7 && s.vel[1] <= 0.01 { s.at[1] = y; return wet }
        s.grounded = false;
        s.vel[1] = s.vel[1].max(s.climb.min(8.0));
    }
    s.vel[1] -= w.gravity() * dt;
    s.at[1] = was[1] + s.vel[1] * dt;
    if s.at[1] <= y {
        s.bump = s.bump.max(if s.vel[1] < -7.0 { -s.vel[1] - 7.0 } else { 0.0 });
        s.at[1] = y; s.vel[1] = 0.0; s.climb = 0.0; s.grounded = true;
    }
    wet
}
/// a swimmer against a quay: up on to it, when there is somewhere to stand
fn haul_out(s: &mut State, body: &Body, w: &dyn Around, way: f64) -> bool {
    let Some(line) = w.water(s.at[0], s.at[2]).map(|w| w.y) else { return false };
    let go = body.radius * 2.0 + 0.25;
    let d = [sin(way) * go, 0.0, -cos(way) * go];
    let Some(top) = w.support(s.at[0] + d[0], s.at[2] + d[2], line + HAUL).filter(|t| *t >= line - 0.1 && *t <= line + HAUL) else { return false };
    if w.sweep([s.at[0], top + 0.05, s.at[2]], d, body, body.step).is_some() { return false }
    s.at = [s.at[0] + d[0], top, s.at[2] + d[2]];
    s.vel[0] *= 0.3; s.vel[2] *= 0.3;
    true
}

fn legs(m: &Leg, body: &Body, s: &mut State, c: &Intent, dt: f64, w: &dyn Around, first: bool) {
    s.look[0] = wrap(s.look[0] + (c.turn * 2.2 + if first { 0.0 } else { c.side * 0.55 }) * dt);
    let ask = 1f64.min(hypot(c.fwd, c.side));
    let pace = (if c.boost { m.run } else { m.walk }) * (if s.wet { 0.5 } else if s.grounded && w.mire(s.at[0], s.at[2]) { MIRE } else { 1.0 }) * c.quick.unwrap_or(1.0);
    let way = s.look[0] + atan2(c.side, c.fwd);
    let first = first && m.base == 0.0;
    if first { s.yaw = s.look[0] } else if ask > 0.05 {
        let turn = m.turn / (1.0 + s.speed * 0.12);
        s.yaw = wrap(s.yaw + clamp(wrap(way - s.yaw) * 9.0, -turn, turn) * dt);
    }
    let go = if first { way } else { s.yaw };
    let facing = if first { 1.0 } else { 0f64.max(cos(way - s.yaw)) };
    let want = ask * pace * facing;
    let (mut vx, mut vz) = (sin(go) * want, -cos(go) * want);
    let mut by = m.accel * (if s.grounded { 1.0 } else { 0.15 }) * dt;
    let mut down = 0.0;
    // (nor does anybody leap up it: a deer comes three and a half metres off the ground)
    if c.steep != Steep::OFF && !s.wet && w.support(s.at[0], s.at[2], s.at[1] + body.step).is_some_and(|y| s.at[1] - y < 4.0) {
        let (g, sure) = (hill(s, body, w), if m.base > 0.0 { SURE } else { 0.0 });
        let t = hypot(g[0], g[1]);
        let (way, a, hold) = (hypot(vx, vz), atan(t), c.steep.slides + sure);
        // (whoever goes slantwise has less of a slope)
        let climbs = if way > 1e-6 { (vx * g[0] + vz * g[1]) / way } else { 0.0 };
        if climbs > 0.0 { let k = c.steep.pace(atan(climbs), sure); vx *= k; vz *= k }
        if s.grounded && t > 0.0 && a.to_degrees() > hold {
            // (feet find no hold on it, but to stop whoever comes running up)
            if s.vel[0] * g[0] + s.vel[2] * g[1] <= 0.0 { by = 0.0 }
            let pull = G * (sin(a) - tan(hold.to_radians()) * cos(a)) * cos(a) * dt;
            s.vel[0] -= g[0] / t * pull; s.vel[2] -= g[1] / t * pull;
            down = t
        }
    }
    let (dx, dz) = (vx - s.vel[0], vz - s.vel[2]);
    let d = hypot(dx, dz);
    let k = if d > by { by / d } else { 1.0 };
    s.vel[0] += dx * k; s.vel[2] += dz * k;
    if c.jump && s.grounded && !s.wet { s.vel[1] = m.jump; s.grounded = false; s.climb = 0.0 }
    let was = s.at;
    s.bump = travel(s, [s.vel[0] * dt, 0.0, s.vel[2] * dt], body, body.step, w, true);
    if s.wet && s.bump > 0.0 && ask > 0.05 && haul_out(s, body, w, go) { s.bump = 0.0 }
    // (who slides stays on the slope)
    if down > 0.0 { s.climb = -down * hypot(s.vel[0], s.vel[2]) }
    s.wet = stand(s, body, w, dt, was) > body.height * 0.45;
    // a head that meets the lintel in a jump comes down
    if !s.grounded && s.vel[1] > 0.0 && w.sweep(was, [0.0, s.vel[1] * dt, 0.0], body, body.step).is_some() { s.vel[1] = 0.0; s.at[1] = was[1] }
    let mut slope = 0.0;
    if s.grounded {
        s.climb = 0.0;
        if m.base > 0.0 && !s.wet {
            let (a, b) = ends(s, m.base, s.at[1] + body.step, w);
            slope = clamp(atan2(a - b, m.base), -0.6, 0.6);
        }
    }
    s.pitch += (slope - s.pitch) * ease(9.0, dt);
    s.roll += (0.0 - s.roll) * ease(9.0, dt);
    s.steer += (clamp(wrap(way - s.yaw) * if ask > 0.05 { 1.0 } else { 0.0 }, -0.8, 0.8) - s.steer) * ease(6.0, dt);
    let v = hypot(s.vel[0], s.vel[2]);
    s.speed = v;
    let run = clamp((v - m.walk) / 0.1f64.max(m.run - m.walk), 0.0, 1.0);
    s.effort = if v < 0.05 { 0.0 } else { 0.35 + 0.65 * run };
    s.phase = (s.phase + (v / (m.stride[0] + (m.stride[1] - m.stride[0]) * run)) * dt) % 1.0;
}
/// the ground under the front and the back of it
fn ends(s: &State, base: f64, up: f64, w: &dyn Around) -> (f64, f64) {
    let (hx, hz) = (sin(s.yaw) * base * 0.5, -cos(s.yaw) * base * 0.5);
    (w.support(s.at[0] + hx, s.at[2] + hz, up).unwrap_or(s.at[1]), w.support(s.at[0] - hx, s.at[2] - hz, up).unwrap_or(s.at[1]))
}
const FORD: f64 = 0.45;
const REVERSE: f64 = 5.0;
/// a bicycle model with a grip limit, on the ground under both axles
fn wheels(m: &Wheel, body: &Body, s: &mut State, c: &Intent, dt: f64, w: &dyn Around) {
    let soft = w.soft(s.at[0], s.at[2]);
    let hold = 1.0 - (1.0 - m.soft) * soft;
    let top = (if c.boost { m.top } else { m.cruise }) * hold * if s.wet { 0.25 } else { 1.0 };
    let mut v = sin(s.yaw) * s.vel[0] - cos(s.yaw) * s.vel[2];
    let mut across = cos(s.yaw) * s.vel[0] + sin(s.yaw) * s.vel[2];
    if s.grounded {
        if c.jump && m.hop == 0.0 { v = toward(v, 0.0, m.brake * dt) }
        else if c.fwd > 0.0 {
            if v < -0.2 { v = toward(v, 0.0, m.brake * dt) }
            else if v < top { v = top.min(v + m.accel * c.fwd * hold * (1.0 - 0.85 * pow(v / top, 2.0)) * dt) }
        } else if c.fwd < 0.0 {
            if v > 0.3 { v = toward(v, 0.0, -c.fwd * m.brake * (0.55 + 0.45 * hold) * dt) }
            else { v = toward(v, -m.reverse, REVERSE.max(m.accel * hold) * dt) }
        }
        let pull = -w.gravity() * sin(s.pitch);
        let drag = m.roll * (1.0 + soft * 3.0) + 0.0016 * v * v + if v > top { 1.5 } else { 0.0 };
        if v.abs() < 0.4 && c.fwd == 0.0 && pull.abs() < 1.6 { v = toward(v, 0.0, 2.0 * dt) } else { v = toward(v + pull * dt, 0.0, drag * dt) }
    }
    let want = c.side * m.steer / (1.0 + pow(v.abs() / 9.0, 1.35));
    s.steer += (want - s.steer) * ease(9.0, dt);
    let grip = m.grip * hold;
    let mut rate = (v * tan(s.steer)) / m.base;
    let most = grip / 1.5f64.max(v.abs());
    rate = clamp(rate, -most, most);
    // standing, it can still be walked round
    if v.abs() < 1.0 && c.side != 0.0 { rate += c.side * 1.1 * (1.0 - v.abs()) }
    if !s.grounded { rate *= 0.35 }
    s.yaw = wrap(s.yaw + rate * dt);
    across *= if s.grounded { exp(-(2.5 + 6.0 * hold) * dt) } else { 1.0 };
    s.vel[0] = sin(s.yaw) * v + cos(s.yaw) * across;
    s.vel[2] = -cos(s.yaw) * v + sin(s.yaw) * across;
    if c.jump && m.hop > 0.0 && s.grounded { s.vel[1] = m.hop; s.grounded = false }
    let was = s.at;
    s.bump = travel(s, [s.vel[0] * dt, 0.0, s.vel[2] * dt], body, body.step, w, true);
    let wet = stand(s, body, w, dt, was);
    s.wet = wet > 0.35;
    if wet > FORD && wet > floor_at(&State { at: was, ..*s }, body, w).map_or(0.0, |f| f.1) + 1e-4 {
        s.at = [was[0], s.at[1].min(was[1]), was[2]];
        s.bump = s.bump.max(v.abs());
        (s.vel[0], s.vel[2]) = (0.0, 0.0);
    }
    if s.grounded && wet == 0.0 {
        let up = s.at[1] + body.step;
        let (a, b) = ends(s, m.base, up, w);
        let slope = atan2(clamp(a, s.at[1] - 1.0, up) - clamp(b, s.at[1] - 1.0, up), m.base);
        s.pitch += (slope - s.pitch) * ease(14.0, dt);
        s.climb = sin(s.pitch) * v;
    } else if s.grounded { s.pitch += (0.0 - s.pitch) * ease(6.0, dt) }
    else { s.pitch += (clamp(atan2(s.vel[1], 4f64.max(v.abs())), -0.5, 0.5) - s.pitch) * ease(2.0, dt) }
    let g = w.gravity().max(LEAST);
    let lean = if m.lean > 0.0 { atan((v * rate) / g) * m.lean } else { ((v * rate) / g) * m.lean };
    s.roll += (clamp(lean, -0.95, 0.95) - s.roll) * ease(7.0, dt);
    s.speed = sin(s.yaw) * s.vel[0] - cos(s.yaw) * s.vel[2];
    s.slide = across;
    s.effort = if c.fwd > 0.0 { clamp(0.4 + c.fwd * 0.6, 0.0, 1.0) } else { 0.0 };
    s.phase += s.speed * dt;
    s.look[0] = s.yaw;
}
/// what has feet and wings: on the ground it walks, a jump is the first beat, and it lands running
fn winged(m: &row::Air, l: &Leg, body: &Body, s: &mut State, c: &Intent, dt: f64, w: &dyn Around) {
    let up = if c.jump { 1.0 } else { c.lift };
    if !s.grounded { air::step(m, body, s, &Intent { jump: false, lift: up, ..*c }, dt, w); return }
    s.path = 0.0;
    if up > 0.0 && !s.wet {
        let go = s.speed.max(m.craft.stall * 0.7);
        s.vel = [sin(s.yaw) * go, l.jump, -cos(s.yaw) * go];
        s.at[1] += 0.12;
        s.grounded = false;
        s.path = m.climb * 0.6;
        s.phase = 0.0;
        return
    }
    legs(l, body, s, &Intent { turn: clamp(c.turn + c.side + c.strafe, -1.0, 1.0), side: 0.0, fwd: 0f64.max(c.fwd), jump: false, ..*c }, dt, w, false);
}

const SUB: f64 = 1.0 / 60.0;
/// `stepMode`: move on by `dt`. A car is not moved here: it belongs to the solver.
pub fn step(row: &Row, s: &mut State, c: &Intent, dt: f64, w: &dyn Around, first: bool) {
    let (mut bump, mut strike, mut c, mut left) = (0f64, 0f64, *c, 0.2f64.min(dt));
    while left > 1e-6 {
        let d = SUB.min(left);
        (s.bump, s.strike) = (0.0, 0.0);
        match &row.motion {
            Motion::Legs(m) => { legs(m, &row.body, s, &c, d, w, first); c.jump = false }
            Motion::Wheels(m) => { wheels(m, &row.body, s, &c, d, w); if m.hop > 0.0 { c.jump = false } }
            Motion::Air(m) => match &m.legs { Some(l) => winged(m, l, &row.body, s, &c, d, w), None => air::step(m, &row.body, s, &c, d, w) },
            Motion::Boat(m) => boat::step(m, &row.body, s, &c, d, w),
            Motion::Car | Motion::Other(_) => { s.speed = 0.0; s.vel = [0.0, s.vel[1], 0.0] }
        }
        bump = bump.max(s.bump);
        strike = strike.max(s.strike);
        left -= SUB;
    }
    (s.bump, s.strike) = (bump, strike);
}
