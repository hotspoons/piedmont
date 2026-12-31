//! What becomes of somebody who is hit: `game/npc/fight.ts` of the web game, as far as passers-by need it, and the part of
//! `game/npc/crowd.ts` where people and vehicles meet. Metres east and south; nothing here knows of a map.
//! A person is no body of the physics: whatever hits one drives on as if nothing had been there.
use crate::modes::wrap;
use piedmont_core::jsmath::Rng;

type P = [f64; 2];
/// half their width, m
pub const GIRTH: f64 = 0.3;
/// m/s: slower than this nobody is knocked over
const SLOW: f64 = 2.5;
/// what a passer-by can take, and how hard one is to knock over (`HANDS` and `steadyOf` in npcspecs.ts)
const HEALTH: f64 = 60.0;
const STEADY: f64 = 60.9;
const TOPPLE: f64 = 300.0;
/// `RULES` in fight.ts, s and m/s
const DOWN: f64 = 1.3;
const UP: f64 = 0.6;
const STAGGER: f64 = 0.28;
const JUMP: (f64, f64) = (0.42, 7.0);

/// what somebody is in the middle of; `Out`: they stay down
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Act { #[default] Ready, Dodge, /** off their stride: a blow that did not fell them */ Stagger, Down, Up, Out }
#[derive(Clone, Debug)]
pub struct Body {
    pub act: Act, /** s into it */ pub t: f64, pub health: f64, balance: f64,
    /// fell on the back (1) or the face (-1)
    pub fell: f64,
    /// the way they are thrown, m/s; how high over the ground they are, m, and how fast they rise
    pub vel: P, pub up: f64, pub rise: f64,
    /// when a car was last seen coming, and when they will have made up their mind to jump
    seen: f64, jump: f64,
}
impl Default for Body { fn default() -> Self { Body { act: Act::Ready, t: 0.0, health: HEALTH, balance: STEADY, fell: 1.0, vel: [0.0; 2], up: 0.0, rise: 0.0, seen: -9.0, jump: f64::INFINITY } } }

/// something with wheels, or anything else that does not stop for people. `at`: the middle of it on the ground, `y` how high that is;
/// `ahead`: the way it points; `half`: half its length and width
#[derive(Clone, Copy, Debug)]
pub struct Mover { pub at: P, pub y: f64, pub vel: P, pub ahead: P, pub half: P, /** the player's */ pub mine: bool }
/// somebody was hit: where, how fast by, and by whom
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hit { pub at: [f64; 3], pub fast: f64, pub mine: bool }

impl Body {
    pub fn floored(&self) -> bool { matches!(self.act, Act::Down | Act::Up | Act::Out) }
    /// is it not they who say where they go?
    pub fn thrown(&self) -> bool { self.act != Act::Ready || self.up > 0.0 }
    fn become_(&mut self, a: Act) { (self.act, self.t) = (a, 0.0) }
    /// time passes; true when they are on their feet again
    pub fn tick(&mut self, dt: f64) -> bool {
        self.t += dt;
        let drag = match self.act { Act::Dodge if self.t < JUMP.0 * 0.7 => 0.0, Act::Dodge => 14.0, Act::Down | Act::Out => 2.6, _ => 6.5 };
        self.vel = self.vel.map(|v| v * (-drag * dt).exp());
        match self.act {
            Act::Dodge if self.t >= JUMP.0 => self.become_(Act::Ready),
            Act::Stagger if self.t >= STAGGER => self.become_(Act::Ready),
            Act::Down if self.t >= DOWN && self.up <= 0.0 => self.become_(Act::Up),
            Act::Up if self.t >= UP => { self.balance = STEADY; self.become_(Act::Ready); return true }
            _ => {}
        }
        false
    }
    /// Up and down, at `g` m/s². `floor`: how much higher the ground is where they are now than where they were.
    pub fn fall(&mut self, dt: f64, g: f64, floor: f64) {
        if self.up <= 0.0 && self.rise <= 0.0 { return }
        self.rise -= g * dt;
        self.up += self.rise * dt - floor;
        if self.up <= 0.0 { (self.up, self.rise) = (0.0, 0.0) }
    }
    /// Something other than a vehicle hits them: a round, or a blast. `vel`: the way it throws them, m/s, and `up` as fast;
    /// `hurt` and `topple`: of what they can take, and of what it takes to knock them over.
    pub fn strike(&mut self, vel: P, up: f64, hurt: f64, topple: f64, yaw: f64) {
        self.vel = vel;
        self.health = (self.health - hurt).max(0.0);
        self.balance -= topple;
        if up > 0.5 { self.rise = self.rise.max(up) }
        let out = self.health <= 0.001;
        match self.act {
            // (whoever lies there does not fall again)
            Act::Down if out => self.act = Act::Out,
            Act::Down | Act::Out => {}
            _ if out || self.balance <= 0.0 => {
                self.fell = if wrap((-vel[1]).atan2(-vel[0]) - yaw).abs() > std::f64::consts::FRAC_PI_2 { -1.0 } else { 1.0 };
                self.become_(if out { Act::Out } else { Act::Down })
            }
            _ => {}
        }
    }
    /// a hand hit them: whoever is still up is off their stride
    pub fn reel(&mut self) { if matches!(self.act, Act::Ready | Act::Stagger | Act::Dodge) { self.become_(Act::Stagger) } }
    /// how far over they are, radians: 0 on their feet, a quarter turn flat on the back or the face (`fightPose` in poses.ts)
    pub fn over(&self) -> f64 {
        let k = match self.act { Act::Down | Act::Out => (self.t / 0.42).min(1.0).powf(1.6), Act::Up => 1.0 - smooth(self.t / UP * 1.7), _ => 0.0 };
        self.fell * std::f64::consts::FRAC_PI_2 * k
    }
    /// two of `Pose` and how far from the first to the second; none: they walk or stand
    pub fn pose(&self) -> Option<(Pose, Pose, f64)> {
        Some(match self.act {
            Act::Ready => return None,
            Act::Stagger => (Pose::Stance, Pose::Reel, (self.t / 0.05).min(1.0) * (1.0 - smooth((self.t / STAGGER - 0.25) / 0.75))),
            Act::Down | Act::Out => (Pose::Reel, Pose::Lie, smooth(self.t / 0.35)),
            Act::Up => { let k = self.t / UP; if k < 0.5 { (Pose::Lie, Pose::Kneel, smooth(k * 2.0)) } else { (Pose::Kneel, Pose::Stance, smooth(k * 2.0 - 1.0)) } }
            Act::Dodge => (Pose::Stance, Pose::Duck, smooth(((self.t / JUMP.0).min(1.0) * std::f64::consts::PI).sin() * 1.3)),
        })
    }
    /// One of them and one vehicle, which came `dt` seconds to be where it is. `now`: s; `share`: of the people that jump clear of a car
    /// they see coming, 0 to 1. How fast it went, if it hit them.
    #[allow(clippy::too_many_arguments)]
    pub fn meet(&mut self, at: P, y: f64, yaw: f64, m: &Mover, dt: f64, now: f64, share: f64, luck: &mut Rng) -> Option<f64> {
        let fast = m.vel[0].hypot(m.vel[1]);
        if fast < SLOW || self.floored() || (y - m.y).abs() > 2.2 { return None }
        let (d, u) = ([at[0] - m.at[0], at[1] - m.at[1]], m.vel.map(|v| v / fast));
        if d[0].hypot(d[1]) > m.half[0] + m.half[1] + 3.0 + fast * 1.4 { return None }
        // (all the way it came: a bicycle is shorter than the way it goes in a long picture)
        let steps = (fast * dt / 0.4).ceil().max(1.0);
        let met = (0..steps as usize).any(|i| {
            let k = dt * i as f64 / steps;
            let d = [d[0] + m.vel[0] * k, d[1] + m.vel[1] * k];
            (d[0] * m.ahead[0] + d[1] * m.ahead[1]).abs() < m.half[0] + GIRTH && (d[1] * m.ahead[0] - d[0] * m.ahead[1]).abs() < m.half[1] + GIRTH
        });
        let (on, off) = (d[0] * u[0] + d[1] * u[1], d[1] * u[0] - d[0] * u[1]);
        let away = if off < 0.0 { -1.0 } else { 1.0 };
        if met {
            let v = (fast * 0.75).min(16.0);
            self.vel = [u[0] * v - u[1] * away * 2.0, u[1] * v + u[0] * away * 2.0];
            self.fell = if wrap((-d[1]).atan2(-d[0]) - yaw).abs() > std::f64::consts::FRAC_PI_2 { -1.0 } else { 1.0 };
            self.health = (self.health - (fast - 3.0).max(0.0) * 5.5).max(0.0);
            self.balance -= TOPPLE;
            self.become_(if self.health > 0.001 { Act::Down } else { Act::Out });
            let up = (fast * 0.3).min(6.0);
            if up > 0.5 { self.rise = up }
            return Some(fast)
        }
        if share <= 0.0 || self.act == Act::Dodge || off.abs() > m.half[1] + 0.75 || on < 0.0 || on > m.half[0] + fast * 1.4 { return None }
        // a driver who can still stop for them will
        if !m.mine && fast * fast / 12.0 < on - m.half[0] { return None }
        // a moment to see it, longer for some: come fast and close, and it is too late
        if now > self.seen + 0.5 { self.jump = if luck.next() < share { now + 0.3 + luck.next() * 0.7 } else { f64::INFINITY } }
        self.seen = now;
        if now >= self.jump { self.become_(Act::Dodge); self.vel = [-u[1] * away * JUMP.1, u[0] * away * JUMP.1] }
        None
    }
}
/// how the joints are bent (poses.ts); the order `tools/figures.mjs` writes them down in
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pose { Stance, Reel, Lie, Kneel, Duck, /** a blow drawn back, and thrown */ JabBack, Jab, CrossBack, Cross, KickBack, Kick, SmashBack, Smash }
fn smooth(t: f64) -> f64 { let k = t.clamp(0.0, 1.0); k * k * (3.0 - 2.0 * k) }

#[cfg(test)]
mod tests {
    use super::*;
    const CAR: Mover = Mover { at: [0.0; 2], y: 0.0, vel: [15.0, 0.0], ahead: [1.0, 0.0], half: [2.2, 0.9], mine: true };
    /// A car from 40 m off, straight on; somebody `off` its middle. Were they hit, how far did they fly, how high, and were they up again?
    fn run(fast: f64, half: P, off: f64, share: f64, seed: u32) -> (Option<f64>, f64, f64, Act) {
        let (mut b, mut at, mut luck, dt) = (Body::default(), [0.0, off], Rng::new(seed), 1.0 / 60.0);
        let (mut hit, mut high) = (None, 0f64);
        for i in 0..((40.0 / fast + 3.5) * 60.0) as u32 {
            let now = f64::from(i) * dt;
            b.tick(dt);
            at = [at[0] + b.vel[0] * dt, at[1] + b.vel[1] * dt];
            b.fall(dt, 9.81, 0.0);
            high = high.max(b.up);
            let m = Mover { at: [-40.0 + fast * now, 0.0], vel: [fast, 0.0], half, ..CAR };
            if let Some(v) = b.meet(at, 0.0, 0.5, &m, dt, now, share, &mut luck) { assert!(hit.is_none(), "hit twice"); hit = Some(v) }
        }
        (hit, at[0].hypot(at[1] - off), high, b.act)
    }
    #[test]
    fn a_car_at_15_hits_whoever_is_in_its_way_and_throws_them() {
        for seed in 0..200 {
            let (hit, far, high, act) = run(15.0, [2.2, 0.9], f64::from(seed % 9) * 0.1 - 0.4, crate::people::People::new(seed).dodge, seed);
            assert!(hit == Some(15.0) && far > 3.0 && far < 12.0 && high > 0.5 && act == Act::Out, "{hit:?} {far} {high} {act:?}");
        }
    }
    #[test]
    fn slowly_they_are_knocked_down_and_get_up_and_at_a_crawl_nothing_happens() {
        let (hit, far, _, act) = run(8.0, [2.2, 0.9], 0.2, 0.0, 1);
        assert!(hit.is_some() && far > 1.0 && far < 6.0 && act == Act::Ready, "{far} {act:?}");
        assert_eq!(run(2.0, [2.2, 0.9], 0.0, 0.0, 1).0, None);
        assert_eq!(run(15.0, [2.2, 0.9], 1.4, 0.0, 1).0, None);
    }
    #[test]
    fn nothing_is_so_quick_or_so_small_that_it_goes_through_them() { for fast in [5.0, 20.0, 45.0, 90.0] { assert!(run(fast, [0.35, 0.25], 0.1, 0.0, 1).0.is_some(), "{fast}") } }
    #[test]
    fn they_jump_where_a_game_asks_for_it() {
        let n = (0..200).filter(|s| run(12.0, [2.2, 0.9], 0.3, 1.0, *s).0.is_none()).count();
        let some = (0..200).filter(|s| run(12.0, [2.2, 0.9], 0.3, 0.3, *s).0.is_none()).count();
        assert!(n > 150 && some > 20 && some < 100, "{n} {some}");
    }
}
