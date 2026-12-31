//! Wings, rotors and the rest: `move/transport.ts` (how they fly) and `modes/air.ts` (the hands on the stick, which turn
//! what a player asks for into what the stick has to do).
use super::{clamp, ease, row::{Air, Body, Craft, Flight}, travel, wrap, Around, Intent, State, LEAST};
use crate::car::{dot, hypot3, V};
use piedmont_core::jsmath::{acos, asin, atan2, cos, exp, hypot, sign, sin, tan};
use std::f64::consts::PI;

#[derive(Clone, Copy, Default)]
struct Aero { pitch: f64, roll: f64, yaw: f64, pull: f64 }
#[derive(Clone, Copy, Default)]
struct Stick { pitch: f64, roll: f64, yaw: f64, throttle: f64, lift: f64, boost: bool, brake: bool, /** nothing is left of what the wing carries */ dump: bool, slide: f64, aero: Option<Aero> }

/// forward, right and up of an attitude
pub fn axes(yaw: f64, pitch: f64, roll: f64) -> [V; 3] {
    let (cy, sy, cp, sp, cr, sr) = (cos(yaw), sin(yaw), cos(pitch), sin(pitch), cos(roll), sin(roll));
    let f = [sy * cp, sp, -cy * cp];
    let r = [cy, 0.0, sy];
    let u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    [f, [0, 1, 2].map(|i| r[i] * cr - u[i] * sr), [0, 1, 2].map(|i| u[i] * cr + r[i] * sr)]
}
/// turned about its own right wing, its own nose and its own up: up through the vertical and over
fn turned(yaw: f64, pitch: f64, roll: f64, up: f64, over: f64, round: f64) -> [f64; 3] {
    let [f0, r0, u00] = axes(yaw, pitch, roll);
    let (cp, sp, cr, sr) = (cos(up), sin(up), cos(over), sin(over));
    let mix = |p: V, k: f64, q: V, l: f64| [0, 1, 2].map(|i| p[i] * k + q[i] * l);
    let (f1, u0) = (mix(f0, cp, u00, sp), mix(u00, cp, f0, -sp));
    let (r1, u) = (mix(r0, cr, u0, -sr), mix(u0, cr, r0, sr));
    let (f, r) = (mix(f1, cos(round), r1, sin(round)), mix(r1, cos(round), f1, -sin(round)));
    let h = hypot(f[0], f[2]);
    let y = if h > 1e-5 { atan2(f[0], -f[2]) } else { yaw };
    let (c, s) = (cos(y), sin(y));
    [y, asin(clamp(f[1], -1.0, 1.0)), atan2(-r[1], if h > 1e-5 { u[1] } else { r[0] * c + r[2] * s })]
}
fn len(v: V) -> f64 { hypot3(v[0], v[1], v[2]) }
fn angle_of_attack(vel: V, fwd: V, up: V) -> f64 {
    let v = len(vel);
    if v < 0.5 { return 0.0 }
    let (along, vertical) = (dot(vel, fwd) / v, dot(vel, up) / v);
    if along <= 0.0 { 0.0 } else { clamp(-atan2(vertical, along), -0.42, 0.42) }
}

/// `fly`: on by `dt`. `s.at` is the craft's own middle, `clearance` over its wheels
fn fly(sp: &Craft, s: &State, c: &Stick, dt: f64, g: f64, ground: &dyn Fn(f64, f64) -> Option<f64>) -> State {
    let kind = sp.flight;
    let d = 0.1f64.min(0f64.max(dt));
    let mut n = State { stalled: false, grounded: false, ..*s };
    if kind == Flight::Ufo { n.yaw += c.yaw * sp.rate[2] * d; (n.pitch, n.roll) = (0.0, 0.0) }
    else if let Some(a) = c.aero { [n.yaw, n.pitch, n.roll] = turned(n.yaw, n.pitch, n.roll, a.pitch * d, a.roll * d, a.yaw * d) }
    else {
        n.pitch = clamp(n.pitch - c.pitch * sp.rate[0] * d, -1.45, 1.45);
        n.roll += c.roll * sp.rate[1] * d;
        n.roll = wrap(n.roll);
        if matches!(kind, Flight::Wing | Flight::Flap) {
            // a banked wing turns
            let v = 1f64.max(len(n.vel));
            n.yaw += ((g * tan(clamp(n.roll, -1.45, 1.45))) / v) * d;
            n.yaw += c.yaw * sp.rate[2] * d * if s.grounded { 1f64.min(v / 4.0) } else { 0.17 };
        } else { n.yaw += c.yaw * sp.rate[2] * d }
        if c.roll == 0.0 { n.roll *= exp(-sp.damping * 0.35 * d) }
        if c.pitch == 0.0 && sp.hovers { n.pitch *= exp(-sp.damping * 0.35 * d) }
    }
    let [fwd, right, up] = axes(n.yaw, n.pitch, n.roll);
    if kind == Flight::Ufo {
        let speed = (if c.boost { 180.0 } else { 45.0 }) * if c.brake { 0.15 } else { 1.0 };
        let (sy, cy) = (sin(n.yaw), cos(n.yaw));
        n.vel = [(sy * c.throttle + cy * c.roll) * speed, c.lift * speed * 0.6, (-cy * c.throttle + sy * c.roll) * speed];
        for i in 0..3 { n.at[i] += n.vel[i] * d }
        return land(n, sp, ground, c, d)
    }
    let mut acc = [0f64; 3];
    fn push(acc: &mut V, v: V, k: f64) { for i in 0..3 { acc[i] += v[i] * k } }
    let v = len(n.vel);
    let throttle = clamp(c.throttle, 0.0, 1.0) * if c.boost { 1.6 } else { 1.0 };
    if sp.hovers {
        push(&mut acc, up, (throttle * sp.thrust) / sp.mass);
        if kind == Flight::Omni {
            push(&mut acc, fwd, (c.throttle * sp.thrust * 0.6) / sp.mass);
            acc[1] += (c.lift * sp.thrust * 0.8) / sp.mass;
            push(&mut acc, right, (c.slide * sp.thrust * 0.6) / sp.mass);
        }
    } else if kind == Flight::Flap {
        let beats = 2.6 + throttle * 2.2;
        n.phase = (s.phase + beats * d) % 1.0;
        let pulse = if n.phase < 0.5 { sin(n.phase * 2.0 * PI) } else { 0.0 };
        push(&mut acc, fwd, (pulse * throttle * sp.thrust * 2.0) / sp.mass);
        acc[1] += (pulse * throttle * sp.thrust * 1.4) / sp.mass;
        let alpha = angle_of_attack(n.vel, fwd, up);
        if v > sp.stall { push(&mut acc, up, (sp.lift * v * v * alpha) / sp.mass) } else { n.stalled = v > 1.0 }
    } else {
        push(&mut acc, fwd, (throttle * sp.thrust) / sp.mass);
        if (c.yaw != 0.0 || c.aero.is_some()) && !s.grounded { push(&mut acc, right, -dot(n.vel, right) * 0.9) }
        let alpha = angle_of_attack(n.vel, fwd, up);
        let critical = alpha.abs() >= 0.415 || (v > 1.0 && dot(n.vel, fwd) <= 0.0);
        if c.dump {}
        else if v >= sp.stall && !critical { push(&mut acc, up, (sp.lift * c.aero.map_or(1.0, |a| a.pull) * v * v * alpha) / sp.mass) }
        else { n.stalled = true; push(&mut acc, up, (sp.lift * v * v * alpha * 0.15) / sp.mass) }
    }
    acc[1] -= g;
    if v > 0.01 {
        let thin = sp.thins.map_or(1.0, |[scale, least]| least.max(1f64.min(exp(-s.at[1] / scale))));
        let drag = ((sp.drag * thin * if c.brake { 4.0 } else { 1.0 }) * v * v) / sp.mass;
        for i in 0..3 { acc[i] -= (n.vel[i] / v) * drag }
    }
    for i in 0..3 { n.vel[i] += acc[i] * d }
    for i in 0..3 { n.at[i] += n.vel[i] * d }
    land(n, sp, ground, c, d)
}
/// nothing goes through the ground
fn land(mut s: State, sp: &Craft, ground: &dyn Fn(f64, f64) -> Option<f64>, c: &Stick, d: f64) -> State {
    let Some(g) = ground(s.at[0], s.at[2]) else { return s };
    let floor = g + sp.clearance;
    if s.at[1] > floor { return s }
    s.at[1] = floor;
    if s.vel[1] < 0.0 { s.vel[1] = 0.0 }
    s.grounded = true;
    if sp.flight == Flight::Ufo { return s }
    let (sy, cy) = (sin(s.yaw), cos(s.yaw));
    let (along, across, wheels) = (sy * s.vel[0] - cy * s.vel[2], cy * s.vel[0] + sy * s.vel[2], sp.flight == Flight::Wing);
    let loss = (if wheels { 0.4 } else { 5.0 }) + (if c.brake { 6.0 } else { 0.0 }) + if wheels && c.throttle < 0.05 { 1.6 } else { 0.0 };
    let a = if wheels { sign(along) * 0f64.max(along.abs() - loss * d) } else { along * exp(-(if c.throttle > 0.05 { 1.2 } else { loss }) * d) };
    let x = across * exp(-8.0 * d);
    s.vel[0] = sy * a + cy * x;
    s.vel[2] = -cy * a + sy * x;
    let level = exp(-6.0 * d);
    s.roll *= level;
    if s.pitch < 0.0 || a.abs() < 2.0 { s.pitch *= level }
    s
}

const BEAT_LIFT: f64 = 1.4 / PI;
/// the angle of attack it pulls to and no further: short of the stall
const PULL: f64 = 0.34;
/// g it is turned by with the stick right back, where the vehicle does not say, and pushed by with it right forward
const PULL_G: f64 = 5.0;
const PUSH_G: f64 = 3.0;
/// rad the rudder holds the nose off to one side
const SLIP: f64 = 0.12;
/// how quickly the roll comes up to what the stick asks and dies away after it, 1/s
const ROLL_LAG: f64 = 14.0;
/// a stick is fine about its middle and all there at its edge
fn feel(v: f64) -> f64 { v * (0.45 + 0.55 * v.abs()) }
/// The stick itself, for what has `stunts`: over is how fast it rolls, for as long as it is held; back is how hard the
/// wing pulls, along its own up. Nothing rolls it level but the player. Let go, the wing carries one weight.
fn direct(m: &Air, [k_roll, k_pitch, k_pull]: [f64; 3], s: &mut State, c: &Intent, dt: f64, g: f64) -> Aero {
    let sp = &m.craft;
    let (over, nose) = (clamp(c.side + c.strafe, -1.0, 1.0), clamp(c.nose + c.lift, -1.0, 1.0));
    let v = 8f64.max(len(s.vel));
    let [fwd, right, up] = axes(s.yaw, s.pitch, s.roll);
    let lift = (sp.lift * k_pull * v * v) / sp.mass;
    let path = asin(clamp(s.vel[1] / v, -1.0, 1.0));
    // ailerons want air over them
    s.spin += (feel(over) * k_roll * clamp(v / (sp.stall * 1.3), 0.25, 1.0) - s.spin) * ease(ROLL_LAG, dt);
    // One weight, less what the slope carries. Kept rolling, the wing pushes while it is upside down and pulls while it
    // is not, which is how a roll is flown without coming out of it lower.
    s.rolling += (over.abs() - s.rolling) * ease(if over != 0.0 { 1.6 } else { 6.0 }, dt);
    let now = angle_of_attack(s.vel, fwd, up);
    let off = clamp((s.path - path) * v, -g, g);
    let mut want = g * cos(path) * (1.0 - s.rolling) + (1.9 * g + 2.0 * off) * up[1] * s.rolling;
    if nose != 0.0 {
        let at = feel(nose);
        want += if at > 0.0 { at * ((if m.turn_g != 0.0 { m.turn_g } else { PULL_G }) * g - want) } else { at * (PUSH_G * g + want) };
        s.path = path;
    } else if s.rolling < 0.2 {
        // wings level and nobody on the stick: it keeps to the slope it was left on, once the wing has let go of the pull
        if over != 0.0 || up[1] < 0.0 || right[1].abs() > 0.25 || (now - want / lift).abs() > 0.04 { s.path = path } else { want += clamp(off, -g * 0.4, g * 0.4) }
    }
    let mut alpha = clamp(want / lift, -PULL, PULL);
    // too slow to fly, the nose goes down by itself, and that is the way out of it
    if v < sp.stall * 1.05 { alpha = alpha.min(0.1) }
    let slip = (s.vel[0] * right[0] + s.vel[1] * right[1] + s.vel[2] * right[2]) / v;
    // the nose goes round with the path (the second half), and closes on what is asked (the first)
    let pitch = (alpha - now) * 7.0 + if v < sp.stall { 0.0 } else { (lift * now - g * up[1]) / v };
    let yaw = (slip + SLIP * c.turn) * 4.0 - (g * right[1]) / v;
    Aero { roll: s.spin, pitch: clamp(pitch, -k_pitch, k_pitch), yaw: clamp(yaw, -sp.rate[2], sp.rate[2]), pull: k_pull }
}
/// The way it is going, for a view that keeps the horizon: the nose's own heading, except that one which has come over
/// the top of a loop points back and is not going back yet. Left flying upside down it is, and the view comes round.
fn heading(s: &mut State, dt: f64) {
    if cos(s.pitch) < 0.25 { return }
    let back = wrap(s.yaw - s.heading).abs() > PI / 2.0 && cos(s.roll) < 0.0;
    s.back = if back { s.back + dt } else { 0.0 };
    s.heading = if back && s.back < 4.0 { wrap(s.yaw + PI) } else { s.yaw };
}
/// how far it leans with the stick right over
fn full_bank(m: &Air, v: f64, g: f64) -> f64 {
    if m.turn_g == 0.0 { return m.bank }
    let can = (m.craft.lift * v * v * 0.24) / (m.craft.mass * g.max(LEAST));
    m.bank.min(1.0).max(acos(1.0 / 1.0001f64.max(m.turn_g.min(can))))
}
fn wing(m: &Air, s: &mut State, c: &Intent, dt: f64, g: f64) -> Stick {
    let sp = &m.craft;
    let flaps = sp.flight == Flight::Flap;
    let (v, level, stick) = (len(s.vel), hypot(s.vel[0], s.vel[2]), clamp(c.nose + c.lift, -1.0, 1.0));
    let mut out = Stick { yaw: c.turn + if s.grounded { c.side } else { 0.0 }, boost: c.boost && !flaps, ..Default::default() };
    if c.fwd > 0.0 || stick > 0.0 || s.vel[1] < -4.0 { s.parked = false } else if s.grounded && s.speed.abs() < 1.5 { s.parked = true }
    if flaps {
        let want = if c.fwd > 0.0 { sp.stall * if c.boost { 4.0 } else { 2.8 } } else { sp.stall * 1.7 };
        let up = if stick > 0.0 { clamp(0.4 + (sp.stall * 2.2 - v) * 0.2, 0.3, 0.9) } else { 0.0 };
        let off = if s.grounded && (c.fwd > 0.0 || stick > 0.0) { 1.0 } else { 0.0 };
        out.throttle = clamp(((want - v) * 0.22).max(up).max(off), 0.0, 1.0);
        if stick < 0.0 { out.throttle = out.throttle.min(0.2) }
        out.brake = c.fwd < 0.0 || c.jump || s.parked || (s.grounded && c.fwd <= 0.0 && stick <= 0.0);
        if out.brake && stick <= 0.0 { out.throttle = 0.0 }
        s.path += (stick * m.climb - s.path) * ease(3.0, dt);
    } else {
        s.lever = clamp(s.lever + c.fwd * m.spool * dt, 0.0, 1.0);
        if s.parked { s.lever = 0.0 }
        out.throttle = s.lever;
        out.brake = c.jump || s.parked || (c.fwd < 0.0 && (s.grounded || s.lever <= 0.0));
        // braked on its wheels it stays on them: over a rise it would fly again, too slowly, and drop
        out.dump = c.dumps && c.fwd < 0.0 && stick <= 0.0 && s.gear > 0.0;
        // (in the air the stick of what has stunts is the wing's own: `direct`)
        if m.stunts.is_some() && !s.grounded {} else if stick != 0.0 { s.path = clamp(s.path + stick * 0.6 * dt, -1.1, m.climb) } else if s.path.abs() < 0.12 { s.path *= exp(-2.0 * dt) }
        let spare = (v - sp.stall * 1.08) / (sp.stall * 0.25);
        if !s.grounded && m.stunts.is_none() { s.path = s.path.min(clamp(spare, -0.25, 1.0) * 1.2) }
    }
    if let Some(k) = m.stunts.filter(|_| !s.grounded) { return Stick { aero: Some(direct(m, k, s, c, dt, g)), ..out } }
    (s.spin, s.rolling) = (0.0, 0.0);
    let bank = wrap((if s.grounded { 0.0 } else { clamp(c.side + c.strafe, -1.0, 1.0) * full_bank(m, v, g) }) - s.roll);
    out.roll = if bank.abs() < 0.004 { 0.0 } else { clamp((bank * 4.0) / sp.rate[1], -1.0, 1.0) };
    let now = atan2(s.vel[1], 0.5f64.max(level));
    let beat = if flaps { (out.throttle * sp.thrust * BEAT_LIFT) / sp.mass } else { 0.0 };
    let n = (g * cos(now) - beat) / (if m.turn_g != 0.0 { 1.0 / (m.turn_g * 1.15) } else { 0.3 }).max(cos(s.roll)) + 1.6 * (s.path - now) * v;
    let alpha = clamp((n * sp.mass) / (sp.lift * 4f64.max(v * v)), -0.3, 0.37);
    let nose = if v < sp.stall { if flaps { 0.25 } else { 0f64.min(now) } } else { now + alpha };
    out.pitch = if s.grounded && s.path <= 0.02 { 0.0 } else { clamp((-(nose - s.pitch) * 7.0) / sp.rate[0], -1.0, 1.0) };
    out
}
fn rotor(m: &Air, s: &State, c: &Intent, g: f64) -> Stick {
    let sp = &m.craft;
    let mut out = Stick { yaw: clamp(c.turn + c.side, -1.0, 1.0), ..Default::default() };
    let lift = clamp(c.lift + if c.jump { 1.0 } else { 0.0 }, -1.0, 1.0);
    if sp.flight == Flight::Ufo { return Stick { throttle: c.fwd, roll: c.strafe, lift, boost: c.boost, ..out } }
    if s.grounded && lift <= 0.0 && s.speed < 1.0 { return out }
    let along = sin(s.yaw) * s.vel[0] - cos(s.yaw) * s.vel[2];
    let across = cos(s.yaw) * s.vel[0] + sin(s.yaw) * s.vel[2];
    let up = g + 1.8 * (lift * m.rise - s.vel[1]);
    if sp.flight == Flight::Omni {
        let k = if c.boost { 1.0 } else { 0.6 };
        out.throttle = clamp(c.fwd, 0.0, 1.0) * k;
        out.lift = ((up - (out.throttle * sp.thrust) / sp.mass) * sp.mass) / (sp.thrust * 0.8);
        out.slide = c.strafe * k;
        out.brake = c.fwd < 0.0 && c.strafe == 0.0;
        return out
    }
    let lean = if c.boost { 0.6 } else { m.bank };
    out.yaw = clamp(out.yaw + c.strafe * clamp(along * 0.02, 0.0, 0.5), -1.0, 1.0);
    let pitch = if c.fwd != 0.0 { -c.fwd * lean } else { clamp(along * 0.035, -0.32, 0.32) };
    let roll = if c.strafe != 0.0 { c.strafe * lean } else { clamp(-across * 0.05 + out.yaw * 0.3f64.min(along.abs() * 0.012), -0.35, 0.35) };
    out.pitch = clamp((-(pitch - s.pitch) * 3.5) / sp.rate[0], -1.0, 1.0);
    out.roll = clamp((wrap(roll - s.roll) * 3.5) / sp.rate[1], -1.0, 1.0);
    out.throttle = clamp((up * sp.mass) / (sp.thrust * 0.5f64.max(cos(s.pitch) * cos(s.roll))), 0.0, 1.0);
    out
}

/// m/s into the ground that an aircraft takes without harm, a hard landing; and how many more make a wreck of it
const HARD: f64 = 6.0;
const WRECKS: f64 = 8.0;
/// Whoever holds the key for down comes down with so much of what a rotor sinks at, and that is a landing.
const SINKS: f64 = 1.15;
/// How much of what it can take a blow of `into` m/s is. With a wing or the nose down first, what it flies along at counts too: all of `off`
/// is on its side or its back.
fn strike(m: &Air, s: &State, into: f64, fast: f64) -> f64 {
    let off = clamp(((s.roll.abs() - 0.35) / 0.7).max((-s.pitch - 0.17) / 0.6), 0.0, 1.0);
    let safe = if matches!(m.craft.flight, Flight::Rotor | Flight::Omni) { HARD.max(m.rise * SINKS) } else { HARD };
    ((into.max(0.0) + off * 0.35 * fast - safe) / WRECKS).max(0.0)
}

/// `stepAir`
pub fn step(m: &Air, body: &Body, s: &mut State, c: &Intent, dt: f64, w: &dyn Around) {
    let (sp, g) = (&m.craft, w.gravity());
    let has_wings = matches!(sp.flight, Flight::Wing | Flight::Flap);
    // (a wreck does nothing more)
    let dead = s.damage >= 1.0;
    let stick = if dead { s.lever = 0.0; Stick { brake: true, ..Default::default() } } else if has_wings { wing(m, s, c, dt, g) } else { rotor(m, s, c, g) };
    let foot = s.at[1];
    // it lands on roofs, decks and water as well as on the ground
    let under = |x: f64, z: f64| {
        let y = w.support(x, z, foot + 0.6);
        match w.water(x, z) { Some(w) if y.is_none_or(|y| y < w.y) => Some(w.y), _ => y }
    };
    let n = fly(sp, &State { at: [s.at[0], foot + sp.clearance, s.at[2]], ..*s }, &stick, dt, g, &under);
    let d = [n.at[0] - s.at[0], n.at[1] - sp.clearance - foot, n.at[2] - s.at[2]];
    // what it meets the ground with, and what it meets on the way; nobody harms a saucer, nor what lands on feet
    let (was, takes) = (*s, sp.flight != Flight::Ufo && m.legs.is_none());
    if takes && n.grounded && !was.grounded {
        let along = hypot(was.vel[0], was.vel[2]);
        // (into a hill is harder than on to a plain; a bump that is over at once is for the wheels)
        let rise = |m: f64| { let k = if along > 0.5 { m / along } else { 0.0 }; under(n.at[0], n.at[2]).zip(under(n.at[0] + was.vel[0] * k, n.at[2] + was.vel[2] * k)).map_or(0.0, |(a, b)| clamp((b - a) / m, 0.0, 0.6)) };
        let rise = rise(3.0).min(rise(12.0));
        s.strike = strike(m, &was, along * rise - was.vel[1], len(was.vel))
    }
    *s = State { at: s.at, strike: s.strike, ..n };
    heading(s, dt);
    s.bump = travel(s, d, body, 0.25, w, false);
    // A bump that is over at once is for the springs of its wheels: rolling, and with nobody pulling, it goes up as the ground does over a dozen
    // metres and no faster. (Without that a step of a hand's height throws it up at 70 m/s, and what comes down then is a crash.)
    if c.dumps && has_wings && takes && (was.grounded || n.grounded) && c.nose + c.lift <= 0.0 {
        let along = hypot(s.vel[0], s.vel[2]);
        let k = if along > 0.5 { 12.0 / along } else { 0.0 };
        let rise = under(s.at[0], s.at[2]).zip(under(s.at[0] + s.vel[0] * k, s.at[2] + s.vel[2] * k)).map_or(0.0, |(a, b)| clamp((b - a) / 12.0, 0.0, 0.6));
        s.vel[1] = s.vel[1].min(along * rise + 0.3)
    }
    if takes { s.strike = s.strike.max(strike(m, &State { roll: 0.0, pitch: 0.0, ..was }, s.bump, 0.0)) }
    if s.bump > 6.0 && has_wings { s.path = s.path.max(0.1); s.lever *= 0.6 }
    s.speed = hypot(s.vel[0], s.vel[2]) * if sin(s.yaw) * s.vel[0] - cos(s.yaw) * s.vel[2] < -0.5 { -1.0 } else { 1.0 };
    let works = if dead { 0.0 } else if s.grounded && stick.throttle == 0.0 { 0.15 } else { (if sp.flight == Flight::Flap && c.nose + c.lift > 0.0 { 0.85 } else { 0.3f64 }).max(clamp(stick.throttle.abs(), 0.0, 1.0)) };
    s.effort += (works - s.effort) * ease(2.0, dt);
    s.steer = stick.yaw * 0.4;
    s.lit = stick.boost && s.lever > 0.4;
    // (as the jet of figures.ts is posed: the burner lights fast and goes out slowly)
    s.hot += ((if dead { 0.0 } else if s.lit { 1.7 } else { 0.12 + s.lever * 0.22 }) - s.hot) * (dt * if s.lit { 7.0 } else { 3.0 }).min(1.0);
    s.gear = if s.grounded { 1.0 } else { (s.gear - dt * 0.6).max(0.0) };
    s.look[0] = s.yaw;
    s.wet = false;
}
