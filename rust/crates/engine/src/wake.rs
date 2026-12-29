//! What a boat does to the water (`game/modes/wake.ts`): where it has been, as marks along its way, from which the renderer draws its
//! waves, its foam and the smooth water behind it; and what flies. It is told of any boat, not only of the player's.
use crate::{car::V, modes::{row::{Boat, Motion}, State, G}, World};
use std::collections::VecDeque;

/// how many marks a way has at most, and for how long each is seen, s
const KEEP: usize = 130;
pub const LIFE: f64 = 14.0;
const DROPS: usize = 640;
/// Where the bow was: metres east and south, the way to its right, how high the still water stands, how fast it went, how hard it
/// worked the water, 0 to 1, half of how wide and how long it is, and when
#[derive(Clone, Copy, Debug)]
pub struct Mark { pub at: [f64; 2], pub right: [f64; 2], pub line: f64, pub speed: f64, pub power: f64, pub half: f64, pub long: f64, pub t: f64 }
/// a drop or a puff of spray: how old, how long it lives, how wide it is, m, and how high the water stands it falls into
#[derive(Clone, Copy, Debug)]
pub struct Drop { pub at: V, pub vel: V, pub age: f64, pub lives: f64, pub size: f64, pub line: f64, pub seed: f64 }
#[derive(Default)]
pub struct Wake { /** one way for each boat that is or was under way, the newest last */ pub ways: Vec<VecDeque<Mark>>, pub drops: Vec<Drop>, owed: f64, air: bool, beat: f64, luck: u32 }
impl Wake {
    fn luck(&mut self) -> f64 { let mut h = self.luck.wrapping_add(0x9e37_79b9); self.luck = h; h = (h ^ h >> 16).wrapping_mul(0x85eb_ca6b); h = (h ^ h >> 13).wrapping_mul(0xc2b2_ae35); f64::from(h ^ h >> 16) / f64::from(u32::MAX) }
    fn throw(&mut self, at: V, vel: V, size: f64, lives: f64, line: f64) { if self.drops.len() < DROPS { let seed = self.luck(); self.drops.push(Drop { at, vel, age: 0.0, lives, size, line, seed }) } }
    /// a splash where something meets the water at so many m/s; `n` drops
    pub fn splash(&mut self, at: V, hard: f64, n: usize) {
        for _ in 0..n {
            let (a, out) = (self.luck() * std::f64::consts::TAU, (0.4 + self.luck()) * (hard * 0.7).min(3.0));
            let (up, size, lives) = ((0.5 + self.luck()) * hard.min(4.5), 0.2 + self.luck() * 0.35, 0.6 + self.luck() * 0.6);
            self.throw([at[0] + a.cos() * 0.4, at[1], at[2] + a.sin() * 0.4], [a.cos() * out, up, a.sin() * out], size, lives, at[1])
        }
    }
    /// Once a picture. `boat`: what is under way, and how high the still water stands where it lies; without one, what there is dies away.
    pub fn tick(&mut self, now: f64, dt: f64, boat: Option<(&State, &Boat, f64)>) {
        if dt <= 0.0 { return }
        if let Some((s, m, line)) = boat { self.make(now, dt, s, m, line) } else { self.air = false }
        for w in &mut self.ways { while w.front().is_some_and(|m| now - m.t > LIFE || now < m.t) { w.pop_front(); } }
        self.ways.retain(|w| !w.is_empty());
        let slow = (-1.6 * dt).exp();
        self.drops.retain_mut(|d| {
            d.age += dt;
            (d.vel[0], d.vel[1], d.vel[2]) = (d.vel[0] * slow, d.vel[1] - G * 0.75 * dt, d.vel[2] * slow);
            for i in 0..3 { d.at[i] += d.vel[i] * dt }
            d.age < d.lives && (d.at[1] > d.line - 0.1 || d.vel[1] > 0.0)
        })
    }
    fn make(&mut self, now: f64, dt: f64, s: &State, m: &Boat, line: f64) {
        let (v, way) = (s.speed.abs(), if s.speed < 0.0 { -1.0 } else { 1.0 });
        let (f, r) = ([s.yaw.sin(), -s.yaw.cos()], [s.yaw.cos(), s.yaw.sin()]);
        let end = |k: f64| [s.at[0] + f[0] * m.length * k * way, s.at[2] + f[1] * m.length * k * way];
        let (bow, rows) = (end(0.46), m.strokes != 0.0);
        let power = if s.grounded { ((v - 0.5) / 5.0).clamp(0.0, 1.0) * if rows { 0.7 } else { 1.0 } } else { 0.0 };
        // (a boat that was put somewhere else has no wake across the map)
        let gone = self.ways.last().and_then(|w| w.back()).map(|l| (bow[0] - l.at[0]).hypot(bow[1] - l.at[1]));
        if gone.is_none_or(|g| g > 25.0) { self.ways.push(VecDeque::new()) }
        if gone.is_none_or(|g| g > 25.0 || g > 0.5f64.max(v * 0.1)) {
            let w = self.ways.last_mut().unwrap();
            w.push_back(Mark { at: bow, right: r.map(|v| v * way), line, speed: v, power, half: m.beam * 0.45, long: m.length, t: now });
            if w.len() > KEEP { w.pop_front(); }
        }
        if !s.grounded { self.air = true; return }
        if self.air { self.air = false; self.splash([s.at[0], line, s.at[2]], 2.2 + v * 0.08, 30) }
        // the blades of a pair of oars, as they go in
        let beat = s.phase.rem_euclid(1.0);
        if rows && s.effort > 0.0 && beat < self.beat {
            for side in [-1.0, 1.0] { let o = m.beam / 2.0 + 1.1; self.splash([s.at[0] + r[0] * o * side, line, s.at[2] + r[1] * o * side], 0.7, 3) }
        }
        self.beat = beat;
        let fast = if rows { 0.0 } else { (v - m.plane * 0.6).max(0.0) / m.top };
        self.owed = (self.owed + (fast * 900.0 + if rows { 0.0 } else { s.slide.abs() * 38.0 }) * dt).min(40.0);
        let hard = (fast * 1.3 + 0.2).min(1.4);
        while self.owed >= 1.0 {
            self.owed -= 1.0;
            if self.luck() < 0.62 {
                // sheets from under the chines, more on the side it slides into
                let side = if self.luck() < 0.5 + (s.slide * 0.09 + s.roll * 0.5).clamp(-0.45, 0.45) { 1.0 } else { -1.0 };
                let (along, out) = (m.length * (0.18 - self.luck() * 0.45), m.beam * 0.46 * side);
                let (w, up) = (((1.6 + self.luck() * 2.6) * hard + s.slide.abs() * 0.25) * side, (0.6 + self.luck() * 1.7) * hard);
                let (size, lives) = (0.1 + self.luck().powi(2) * 0.36, 0.35 + self.luck() * 0.5);
                self.throw([s.at[0] + f[0] * along + r[0] * out, line + 0.03, s.at[2] + f[1] * along + r[1] * out], [s.vel[0] * 0.55 + r[0] * w, up, s.vel[2] * 0.55 + r[1] * w], size, lives, line)
            } else {
                // and what the propeller throws up behind
                let (stern, o) = (end(-0.46), (self.luck() - 0.5) * m.beam * 0.5);
                let (up, a, b) = ((1.2 + self.luck() * if m.beam < 1.5 { 3.4 } else { 1.8 }) * hard, (self.luck() - 0.5) * 1.4, (self.luck() - 0.5) * 1.4);
                let (size, lives) = (0.14 + self.luck().powi(2) * 0.46, 0.4 + self.luck() * 0.6);
                self.throw([stern[0] + r[0] * o, line + 0.05, stern[1] + r[1] * o], [s.vel[0] * 0.3 + a, up, s.vel[2] * 0.3 + b], size, lives, line)
            }
        }
    }
}
/// `wake`: the player's boat, and whatever was under way before
pub fn tick(w: &mut World, dt: f64) {
    let line = |at: V| w.site.as_ref().and_then(|s| s.water(at[0], at[2])).filter(|a| !a.under).map(|a| a.y);
    let boat = w.rider.as_ref().and_then(|r| if let Motion::Boat(b) = &r.row.motion { line(r.state.at).map(|y| (&r.state, b, y)) } else { None });
    w.wake.tick(w.time, dt, boat)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn boat() -> Boat { let Motion::Boat(b) = crate::vehicles::Library::default().row("motorboat").unwrap().motion else { panic!() }; b }
    #[test]
    fn a_boat_leaves_a_way_behind_it_that_goes() {
        let (m, mut w, mut s) = (boat(), Wake::default(), State::new([0.0; 3], 0.0));
        (s.speed, s.grounded, s.vel) = (12.0, true, [0.0, 0.0, -12.0]);
        for i in 0..300 { s.at[2] = -12.0 * f64::from(i) / 60.0; w.tick(f64::from(i) / 60.0, 1.0 / 60.0, Some((&s, &m, 0.0))) }
        let far = w.ways[0].front().unwrap().at[1] - w.ways[0].back().unwrap().at[1];
        assert!(w.ways.len() == 1 && (40.0..61.0).contains(&far), "{far}");
        assert!(w.drops.len() > 20 && w.drops.iter().all(|d| d.at[1] > -0.2 && d.at[1] < 4.0));
        // put down far away it begins anew, and with nobody in it all of it goes
        s.at[0] = 500.0;
        w.tick(5.01, 0.01, Some((&s, &m, 0.0)));
        assert_eq!(w.ways.len(), 2);
        for i in 0..200 { w.tick(5.1 + f64::from(i) * 0.1, 0.1, None) }
        assert!(w.ways.is_empty() && w.drops.is_empty());
    }
}
