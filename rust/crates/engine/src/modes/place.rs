//! Where somebody is put: `modes/place.ts`, and the part of `modes/rides.ts` that says what is within reach and where a
//! person ends up beside it. Pure, like the modes: the world is asked through `Around`.
use super::{boat::afloat, clamp, row::{Flight, Medium, Motion, Row}, water_over, Around, State};
use crate::car::{hypot3, V};
use piedmont_core::jsmath::{cos, hypot, sin};
use std::f64::consts::PI;

pub type Inside<'a> = &'a dyn Fn(f64, f64) -> bool;
/// `exact`: there and nowhere else, since whoever asks has already found the room
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct From { pub at: V, pub yaw: f64, pub vel: V, pub exact: bool }

/// room for the body: the four ways out of the spot are clear for its own width
pub fn free(row: &Row, x: f64, z: f64, y: f64, w: &dyn Around, margin: f64) -> bool {
    let r = row.body.radius + margin;
    // from outside in, since a sweep that begins inside a wall need not report it
    [[1.0, 0.0], [-1.0, 0.0], [0.0, 1.0], [0.0, -1.0]].iter().all(|d| w.sweep([x + d[0] * r, y, z + d[1] * r], [-d[0] * r, 0.0, -d[1] * r], &row.body, row.body.step).is_none())
}
/// the nearest standing room, looking outward in rings; dry, if there is anywhere dry
pub fn standing_room(row: &Row, from: V, w: &dyn Around, inside: Inside, reach: f64) -> Option<V> {
    let (mut wet, mut r) = (None, 0.0);
    while r <= reach {
        let n = if r == 0.0 { 1.0 } else { (r * 2.0 + 0.5).floor().clamp(8.0, 24.0) };
        for i in 0..n as usize {
            let a = (i as f64 / n) * PI * 2.0;
            let (x, z) = (from[0] + cos(a) * r, from[2] + sin(a) * r);
            let Some(y) = w.support(x, z, from[1] + 0.6) else { continue };
            // on a roof you were standing on is fine; under one, in the middle of a house, is not
            if inside(x, z) && ((y - from[1]).abs() > 1.0 || w.support(x, z, y + 300.0).unwrap_or(y) > y + 1.0) { continue }
            if !free(row, x, z, y, w, 0.5) { continue }
            if water_over(Some(y), w.water(x, z)) > 0.0 { wet.get_or_insert([x, y, z]); continue }
            return Some([x, y, z])
        }
        r += if r < 6.0 { 1.0 } else if r < 20.0 { 2.0 } else { 5.0 };
    }
    wet
}
/// which way there is the most water ahead of a boat
pub fn open_way(from: V, w: &dyn Around) -> f64 {
    let run = |yaw: f64| (1..=20).map(|i| f64::from(i) * 12.0).take_while(|r| afloat(w, from[0] + yaw.sin() * r, from[2] - yaw.cos() * r).is_some()).count();
    (0..16).map(|k| f64::from(k) * PI / 8.0).max_by_key(|a| run(*a)).unwrap_or(0.0)
}
/// the nearest water a boat of this kind can lie and turn round in
pub fn water_room(row: &Row, from: V, w: &dyn Around, reach: f64) -> Option<V> {
    if row.medium != Medium::Water { return None }
    let (draft, half) = if let Motion::Boat(b) = &row.motion { (b.draft, b.length / 2.0) } else { (0.25, row.board.as_ref().map_or(row.body.radius, |b| b.size[0])) };
    let (need, r0, mut r) = (draft + 0.15, half + 0.4, 0.0);
    while r <= reach {
        let n = if r == 0.0 { 1.0 } else { (r + 0.5).floor().clamp(8.0, 32.0) };
        for i in 0..n as usize {
            let a = (i as f64 / n) * PI * 2.0;
            let (x, z) = (from[0] + cos(a) * r, from[2] + sin(a) * r);
            let Some((y, depth)) = afloat(w, x, z) else { continue };
            if depth < need { continue }
            let open = (0..8).all(|k| { let k = f64::from(k) * PI / 4.0; afloat(w, x + cos(k) * r0, z + sin(k) * r0).is_some_and(|e| e.1 >= need) });
            if open && free(row, x, z, y, w, 0.3f64.max(r0 - row.body.radius)) { return Some([x, y, z]) }
        }
        r += if r < 20.0 { 2.0 } else if r < 100.0 { 6.0 } else { 15.0 };
    }
    None
}
/// As near to where you were as there is room, standing if it stands and flying if it flies, facing the way you faced,
/// with as much of your speed as it can use.
pub fn place(row: &Row, f: &From, w: &dyn Around, inside: Inside) -> State {
    let From { at, yaw, vel, exact } = *f;
    let going = |s: &mut State, v: f64| { s.vel = [sin(yaw) * v, 0.0, -cos(yaw) * v]; s.speed = v };
    if exact { let mut s = State::new(at, yaw); s.grounded = true; return s }
    let ground = w.support(at[0], at[2], at[1] + 0.6).unwrap_or(at[1]);
    let pace = 0f64.max(sin(yaw) * vel[0] - cos(yaw) * vel[2]);
    let mut s = State::new([at[0], ground, at[2]], yaw);
    if row.medium == Medium::Water {
        s.at = water_room(row, at, w, 300.0).or_else(|| standing_room(row, at, w, inside, 60.0)).unwrap_or(s.at);
        s.grounded = true;
        going(&mut s, pace.min(if let Motion::Boat(b) = &row.motion { b.cruise } else { 10.0 }));
        return s
    }
    if let Motion::Air(m) = &row.motion {
        let wing = matches!(m.craft.flight, Flight::Wing | Flight::Flap);
        // what hovers, or has feet, can stand where you stood, if there is room for it there
        let spot = if (!wing || m.legs.is_some()) && at[1] - ground < 3.0 { standing_room(row, at, w, inside, 25.0) } else { None };
        if let Some(p) = spot { s.at = p; s.grounded = true } else { s.at[1] = at[1].max(ground + m.height) }
        let stall = m.craft.stall;
        let v = if spot.is_some() { 0.0 } else if wing { m.start.unwrap_or(stall * 1.5).max(pace.min(m.start.unwrap_or(0.0).max(stall * 4.0))) } else { pace.min(30.0) };
        going(&mut s, v);
        return s
    }
    // out on the water the shore is as far as it is
    s.at = standing_room(row, at, w, inside, if afloat(w, at[0], at[2]).is_some() { 400.0 } else { 60.0 }).unwrap_or(s.at);
    s.grounded = true;
    going(&mut s, clamp(pace, 0.0, match &row.motion { Motion::Wheels(m) => m.cruise, Motion::Legs(m) => m.run, _ => 60.0 }));
    s
}

/// a vehicle's place: its middle at the height of its wheels, in the modes' yaw; half its length, half its width, its height
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stood { pub at: V, pub yaw: f64, pub half: [f64; 2], pub height: f64 }
/// how far a point is outside one, m
pub fn apart(p: V, b: &Stood) -> f64 {
    let (c, s, x, z) = (cos(b.yaw), sin(b.yaw), p[0] - b.at[0], p[2] - b.at[2]);
    let out = |v: f64, half: f64| 0f64.max(v.abs() - half);
    hypot3(out(x * s - z * c, b.half[0]), out(x * c + z * s, b.half[1]), out(p[1] - b.at[1], 1.0))
}
/// m: an arm's length and a step
pub const REACH: f64 = 1.7;
/// m/s: slower than this somebody can step off
pub const STEP_OFF: f64 = 3.0;
const QUAY: f64 = 1.3;

/// Beside a vehicle, for whoever has just got out: the left first, then the right, behind and in front; on the level it
/// stands on, dry, and with the way there clear (`w` must not see the vehicle itself). None: they stay in.
pub fn beside_room(row: &Row, b: &Stood, w: &dyn Around, inside: Inside) -> Option<V> {
    let ([hl, hw], body, seat) = (b.half, &row.body, b.at);
    for gap in [0.2, 0.7, 1.6] {
        let (side, end) = (hw + body.radius + gap, hl + body.radius + gap);
        for (along, across) in [(0.2, -side), (0.2, side), (-0.8, -side), (-0.8, side), (-end, 0.0), (end, 0.0)] {
            let [x, z] = spot(b, along, across);
            let Some(y) = w.support(x, z, seat[1] + 0.8) else { continue };
            if (y - seat[1]).abs() > 0.9 || water_over(Some(y), w.water(x, z)) > 0.2 { continue }
            if inside(x, z) && !inside(seat[0], seat[2]) { continue }
            if w.sweep([seat[0], y.max(seat[1]), seat[2]], [x - seat[0], 0.0, z - seat[2]], body, body.step).is_some() { continue }
            if free(row, x, z, y, w, 0.02) { return Some([x, y, z]) }
        }
    }
    None
}
fn spot(b: &Stood, along: f64, across: f64) -> [f64; 2] { let (s, c) = (sin(b.yaw), cos(b.yaw)); [b.at[0] + s * along + c * across, b.at[2] + -c * along + s * across] }
/// Over the side of a boat: on to a pier or a bank if there is one, else into the water, where they swim.
pub fn over_side(row: &Row, b: &Stood, w: &dyn Around, inside: Inside) -> Option<V> {
    let ([hl, hw], body) = (b.half, &row.body);
    let line = w.water(b.at[0], b.at[2]).map_or(b.at[1], |w| w.y);
    let mut swim = None;
    for gap in [0.15, 0.8, 1.6, 2.4] {
        let (side, end) = (hw + body.radius + gap, hl + body.radius + gap);
        for (along, across) in [(0.0, -side), (0.0, side), (-hl * 0.6, -side), (-hl * 0.6, side), (hl * 0.6, -side), (hl * 0.6, side), (end, 0.0), (-end, 0.0)] {
            let [x, z] = spot(b, along, across);
            if inside(x, z) { continue }
            let water = afloat(w, x, z);
            // a pier stands over water, and it is the pier that is stepped on to
            let pier = w.support(x, z, line + QUAY).filter(|y| *y >= line - QUAY && *y <= line + QUAY && water.is_none_or(|w| *y > w.0 + 0.02));
            let y = match (pier, water) { (Some(y), _) => y, (None, Some(_)) if swim.is_some() => continue, (None, Some((y, deep))) => y - deep.min(body.height * 0.72), _ => continue };
            let over = y.max(line);
            if w.sweep([b.at[0], over, b.at[2]], [x - b.at[0], 0.0, z - b.at[2]], body, body.step).is_some() || !free(row, x, z, over, w, 0.02) { continue }
            if pier.is_some() { return Some([x, y, z]) }
            swim = Some([x, y, z]);
        }
    }
    swim
}
/// how far apart on the flat
pub fn flat(a: V, b: V) -> f64 { hypot(a[0] - b[0], a[2] - b[2]) }
