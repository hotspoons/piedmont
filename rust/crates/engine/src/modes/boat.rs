//! What floats: `modes/boat.ts`. Three places along the hull, bow, middle and stern, meet piers and touch the bottom.
use super::{clamp, ease, row::{Boat, Body}, travel, water_over, wrap, Around, Hit, Intent, State, Water, LEAST};
use crate::car::V;
use piedmont_core::jsmath::{atan, atan2, cos, exp, hypot, pow, sign, sin, tanh};
use std::f64::consts::PI;

const SHOVE: f64 = 0.9;
const UP: f64 = 0.3;
/// the water a hull would lie in: how high it stands and how deep it is
pub fn afloat(w: &dyn Around, x: f64, z: f64) -> Option<(f64, f64)> {
    let a = w.water(x, z)?;
    let depth = if a.under { a.depth } else { water_over(w.support(x, z, a.y + UP), Some(a)) };
    (depth > 0.0).then_some((a.y, depth))
}
/// the whole hull on its way: whichever of its places is stopped first
struct Hull<'a> { w: &'a dyn Around, f: [f64; 2], end: f64 }
impl<'a> Hull<'a> { fn new(w: &'a dyn Around, yaw: f64, end: f64) -> Self { Hull { w, f: [sin(yaw), -cos(yaw)], end } } }
impl Around for Hull<'_> {
    fn support(&self, x: f64, z: f64, y: f64) -> Option<f64> { self.w.support(x, z, y) }
    fn soft(&self, x: f64, z: f64) -> f64 { self.w.soft(x, z) }
    fn water(&self, x: f64, z: f64) -> Option<Water> { self.w.water(x, z) }
    fn gravity(&self) -> f64 { self.w.gravity() }
    fn sweep(&self, at: V, d: V, body: &Body, lift: f64) -> Option<Hit> {
        let mut first: Option<Hit> = None;
        for o in [self.end, 0.0, -self.end] {
            if self.end <= 0.1 && o != 0.0 { continue }
            let h = self.w.sweep([at[0] + self.f[0] * o, at[1], at[2] + self.f[1] * o], d, body, lift);
            if h.is_some_and(|h| first.is_none_or(|f| h.t < f.t)) { first = h }
        }
        first
    }
}
/// m of water missing under the keel: 0 is afloat
fn aground(w: &dyn Around, m: &Boat, x: f64, z: f64, yaw: f64) -> f64 {
    [0.45, 0.0, -0.45].iter().fold(0.0, |lack, o| {
        let a = afloat(w, x + sin(yaw) * m.length * o, z - cos(yaw) * m.length * o);
        lack + (0f64.max(m.draft - a.map_or(0.0, |a| a.1)) + if a.is_some() { 0.0 } else { m.draft })
    })
}
/// how high its middle rides on the waves, and how they tilt it
fn on_waves(w: &dyn Around, m: &Boat, s: &State, planing: f64) -> [f64; 3] {
    let (fx, fz, l, b) = (sin(s.yaw), -cos(s.yaw), m.length * 0.38, m.beam * 0.42);
    let at = |x: f64, z: f64| w.wave(s.at[0] + x, s.at[2] + z);
    let (Some(bow), Some(stern), Some(right), Some(left)) = (at(fx * l, fz * l), w.wave(s.at[0] - fx * l, s.at[2] - fz * l), w.wave(s.at[0] - fz * b, s.at[2] + fx * b), w.wave(s.at[0] + fz * b, s.at[2] - fx * b)) else { return [0.0; 3] };
    let (most, up, tip) = (m.draft * (0.35 + 0.45 * planing), (bow + stern + right + left) / 4.0, m.draft * (0.4 + 0.8 * planing));
    let within = |a: f64, max: f64| max * tanh(a / max);
    [within(up, most), within(atan2(bow - stern, l * 2.0), tip / (m.length / 2.0)), within(atan2(left - right, b * 2.0), tip / (m.beam / 2.0))]
}
/// how much higher it has to lie for no water to stand over an open boat's floor
fn dry(m: &Boat, up: f64, pitch: f64, roll: f64) -> f64 { m.floor.map_or(0.0, |[high, along, across]| 0f64.max(along * sin(pitch).abs() + across * sin(roll).abs() + 0.04 - high - up)) }
/// nobody at the helm: it lies where it was left and rides the waves
pub fn lie_afloat(m: &Boat, s: &mut State, dt: f64, w: &dyn Around) {
    let Some((y, _)) = afloat(w, s.at[0], s.at[2]) else { return };
    let ([up, pitch, roll], k) = (on_waves(w, m, s, 0.0), ease(3.5, dt));
    s.pitch += (pitch * 0.8 - s.pitch) * k;
    s.roll += (roll * 0.8 - s.roll) * k;
    s.at[1] += (y + up - s.at[1]) * k;
    s.at[1] += dry(m, s.at[1] - y, s.pitch, s.roll);
}

/// `stepBoat`
pub fn step(m: &Boat, body: &Body, s: &mut State, c: &Intent, dt: f64, w: &dyn Around) {
    let (wet, was, yaw0) = (afloat(w, s.at[0], s.at[2]).is_some(), s.at, s.yaw);
    let lack0 = aground(w, m, was[0], was[2], yaw0);
    let stuck = lack0 > 0.0;
    let paddled = m.strokes != 0.0;
    let mut v = sin(s.yaw) * s.vel[0] - cos(s.yaw) * s.vel[2];
    let top = if stuck { SHOVE } else if c.boost { m.top } else { m.cruise };
    let ask = if c.jump { 0.0 } else { clamp(c.fwd, -1.0, 1.0) };
    let works = ask != 0.0 || (paddled && c.side.abs() > 0.1);
    if paddled { s.phase += if works { m.strokes * if c.boost { 1.35 } else { 1.0 } } else { 0.0 } * dt }
    let beat = sin(s.phase * PI * 2.0);
    let pulse = if paddled { 0.15f64.max(if m.oars { beat * 2.6 } else { beat.abs() * 1.5 }) } else { 1.0 };

    s.steer += (c.side * m.helm - s.steer) * ease(5.0, dt);
    let way = if paddled { 1.0 } else { clamp(v.abs() / 4.0 + ask.abs() * 0.55, 0.12, 1.0) };
    let back = if v < -0.3 && !paddled { -1.0 } else { 1.0 };
    let mut rate = (s.steer / m.helm) * m.turn * way * back;
    let most = m.grip / 2f64.max(v.abs());
    rate = clamp(rate, -most, most) * if s.grounded { 1.0 } else { 0.3 };
    s.yaw = wrap(s.yaw + rate * dt);

    // the hull keeps going the way it went while the bow comes round, and the keel takes that away
    let (mut fx, mut fz) = (sin(s.yaw), -cos(s.yaw));
    v = fx * s.vel[0] + fz * s.vel[2];
    let mut across = -fz * s.vel[0] + fx * s.vel[2];
    if s.grounded {
        if ask > 0.0 && v < top { v = top.max(v).min(v + m.accel * ask * pulse * (1.0 - 0.8 * pow(clamp(v / top, 0.0, 1.0), 2.0)) * dt) }
        else if ask < 0.0 { v = if v > 0.0 { 0f64.max(v + m.brake * ask * dt) } else { (-(if stuck { SHOVE } else { m.reverse })).max(v + m.accel * 0.6 * ask * pulse * dt) } }
        if c.jump { v -= sign(v) * v.abs().min(m.brake * dt) }
        let drag = m.drag * v.abs() + (if ask > 0.0 && v <= top { 0.0 } else { 0.035 * v * v / (m.top / 10.0).sqrt() }) + if stuck { 4.0 } else { 0.0 };
        if ask <= 0.0 || v > top { v -= sign(v) * v.abs().min(drag * dt) }
        across *= exp(-(m.keel + if stuck { 4.0 } else { 0.0 }) * dt);
    }
    s.vel[0] = fx * v - fz * across;
    s.vel[2] = fz * v + fx * across;

    let end = 0f64.max(m.length / 2.0 - body.radius);
    // swinging round, bow and stern push the hull off what is beside them
    if s.yaw != yaw0 && end > 0.1 {
        let meets = |s: &State| [end, -end].iter().find_map(|o| {
            let from = [s.at[0] + sin(yaw0) * o, was[1], s.at[2] - cos(yaw0) * o];
            let d = [s.at[0] + fx * o - from[0], 0.0, s.at[2] + fz * o - from[2]];
            w.sweep(from, d, body, body.step).map(|h| (h, hypot(d[0], d[2])))
        });
        let mut m0 = meets(s);
        if let Some((h, far)) = m0 {
            let n = match hypot(h.n[0], h.n[2]) { 0.0 => 1.0, n => n };
            let (off, still) = (far + 0.015, s.vel);
            travel(s, [(h.n[0] / n) * off, 0.0, (h.n[2] / n) * off], body, body.step, &Hull::new(w, yaw0, end), true);
            s.vel = still;
            m0 = meets(s);
        }
        if m0.is_some() { s.yaw = yaw0; (fx, fz) = (sin(yaw0), -cos(yaw0)) }
    }
    s.bump = travel(s, [s.vel[0] * dt, 0.0, s.vel[2] * dt], body, body.step, &Hull::new(w, s.yaw, end), true);

    // The river takes it along, whatever it does itself: its speed is the one through the water. (One that touches the ground stays)
    let run = w.drift(s.at[0], s.at[2]);
    if s.grounded && !stuck && run != [0.0; 2] {
        let (still, bump) = (s.vel, s.bump);
        travel(s, [run[0] * dt, 0.0, run[1] * dt], body, body.step, &Hull::new(w, s.yaw, end), true);
        (s.vel, s.bump) = (still, bump);
    }

    // the bottom: a move that leaves less water under it than there was is not made
    let lack = aground(w, m, s.at[0], s.at[2], s.yaw);
    if wet && lack > lack0 + 1e-6 {
        let ([x, _, z], yaw) = (s.at, s.yaw);
        let tries = [[x, z, yaw0], [x, was[2], yaw], [was[0], z, yaw], [x, was[2], yaw0], [was[0], z, yaw0], [was[0], was[2], yaw]];
        let ok = tries.into_iter().find(|t| (t[0] != was[0] || t[1] != was[2] || t[2] != yaw0) && aground(w, m, t[0], t[1], t[2]) <= lack0 + 1e-6).unwrap_or([was[0], was[2], yaw0]);
        (s.at[0], s.at[2], s.yaw) = (ok[0], ok[1], ok[2]);
        let lost = hypot(x - ok[0], z - ok[1]) / dt;
        if lost > 0.05 {
            s.bump = s.bump.max(lost);
            s.vel[0] = ((ok[0] - was[0]) / dt) * 0.96;
            s.vel[2] = ((ok[1] - was[2]) / dt) * 0.96;
        }
    }
    if stuck && wet && (ask != 0.0 || c.side.abs() > 0.3) {
        let mut best = ([0.0, 0.0], f64::INFINITY);
        for i in 0..8 {
            let a = (f64::from(i) * PI) / 4.0;
            let (x, z) = (sin(a), -cos(a));
            let score = aground(w, m, s.at[0] + x * 1.5, s.at[2] + z * 1.5, s.yaw) - 0.02 * (x * fx + z * fz) * sign(ask);
            if score < best.1 { best = ([x, z], score) }
        }
        if best.1 < aground(w, m, s.at[0], s.at[2], s.yaw) + 0.02 { travel(s, [best.0[0] * SHOVE * 0.6 * dt, 0.0, best.0[1] * SHOVE * 0.6 * dt], body, body.step, &Hull::new(w, s.yaw, end), true); }
    }
    (fx, fz) = (sin(s.yaw), -cos(s.yaw));
    s.speed = fx * s.vel[0] + fz * s.vel[2];
    s.slide = -fz * s.vel[0] + fx * s.vel[2];

    let fast = s.speed.abs() / m.plane;
    let planing = if m.lift > 0.0 { clamp((fast - 0.7) / 0.7, 0.0, 1.0) } else { 0.0 };
    if let Some((y, _)) = afloat(w, s.at[0], s.at[2]) {
        let [up, tilt, list] = on_waves(w, m, s, planing);
        let lies = up + m.lift * planing;
        let level = y + lies + dry(m, lies, s.pitch, s.roll);
        if (level - s.at[1]).abs() > 1.5 && s.grounded { s.at[1] = level; s.vel[1] = 0.0 }
        s.vel[1] += clamp((level - s.at[1]) * 70.0 - s.vel[1] * 9.0, -w.gravity(), 50.0) * dt;
        s.at[1] += s.vel[1] * dt;
        s.grounded = s.at[1] < level + 0.22;
        let hump = m.bow * (if fast < 1.0 { fast * fast } else { 0.35 + 0.65 / (1.0 + (fast - 1.0) * 2.2) }) * sign(s.speed) * if s.speed > 0.0 { 1.0 } else { 0.3 };
        let push = m.bow * 0.35 * ask * (if paddled { 0.3 * pulse } else { 1.0 }) * clamp(1.4 - fast, 0.0, 1.0);
        let pitch = if s.grounded { hump + push + tilt * (1.0 - 0.45 * planing) } else { clamp(atan2(s.vel[1], 6f64.max(s.speed)), -0.3, 0.3) + hump * 0.5 };
        s.pitch += (pitch - s.pitch) * ease(if s.grounded { 7.0 } else { 2.5 }, dt);
        let lean = atan((s.speed * rate) / w.gravity().max(LEAST)) * m.lean;
        s.roll += (clamp(lean + if s.grounded { list * 0.8 } else { 0.0 }, -0.75, 0.75) - s.roll) * ease(6.0, dt);
    } else {
        // carried: on the ground like anything else
        s.at[1] = w.support(s.at[0], s.at[2], s.at[1] + 1.0).unwrap_or(s.at[1]) + m.draft * 0.6;
        s.vel[1] = 0.0; s.grounded = true;
        s.pitch *= 1.0 - ease(5.0, dt); s.roll *= 1.0 - ease(5.0, dt);
    }
    s.wet = false;
    s.climb = 0.0;
    s.effort = if works { clamp(0.4 + ask.abs() * if c.boost { 0.6 } else { 0.4 }, 0.0, 1.0) } else { 0.0 };
    if !paddled { s.phase += s.speed * dt }
    s.look[0] = s.yaw;
}
