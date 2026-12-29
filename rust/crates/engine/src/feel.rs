//! What the motors in a pad are told of the world: a blow, a gun, grass under the wheels (what main.ts gives to
//! `haptics.rumble`). It is read once a picture, after the game's frame and before whoever plays the sounds, who takes
//! away what is new.
use crate::{arms::Noise, mouth::Heard, World};
use rapier3d::prelude::ColliderHandle;

/// how hard the heavy motor and the light one turn, 0 to 1, and for how many seconds
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Shake { pub strong: f64, pub weak: f64, pub s: f64 }
const fn shake(strong: f64, weak: f64, s: f64) -> Shake { Shake { strong, weak, s } }
impl Shake { fn worth(self) -> f64 { self.strong + self.weak * 0.5 } }
/// m: a gun that is fired or an animal that bites that near is the player's own
const MINE: f64 = 12.0;
/// a blast is felt that many times as far as it reaches
const FELT: f64 = 3.0;
/// off the road, m from its edge, and faster than that, m/s
const OFF: f64 = 0.6;
const ROLLS: f64 = 3.0;

#[derive(Default)]
pub struct Feel { on: Shake, left: f64, /** the car the player was in, and how broken it was */ car: Option<(ColliderHandle, f64)> }
impl Feel {
    /// What to tell the pad now; none: what it does already will do. `much`: how strong the player wants it, 0 to 1.
    pub fn tick(&mut self, w: &World, dt: f64, much: f64) -> Option<Shake> {
        self.left = (self.left - dt).max(0.0);
        let hit = self.blow(w);
        if w.paused || much <= 0.0 { return None }
        let new = hit.into_iter().chain(other(w)).chain(grass(w)).max_by(|a, b| a.worth().total_cmp(&b.worth()))?;
        // (one motor can do one thing: the lesser waits until the greater is over)
        if self.left > 0.02 && new.worth() <= self.on.worth() * 1.05 { return None }
        (self.on, self.left) = (new, new.s);
        Some(Shake { strong: new.strong.min(1.0) * much, weak: new.weak.min(1.0) * much, s: new.s })
    }
    fn blow(&mut self, w: &World) -> Option<Shake> {
        let Some(c) = &w.car else { self.car = None; return w.rider.as_ref().map(|r| r.state.bump).filter(|b| *b > 2.0).map(|b| shake((b / 12.0).min(0.7), 0.3, 0.12)) };
        // (a landing breaks it as well, and is no impact)
        let was = self.car.replace((c.collider, c.state.damage)).filter(|o| o.0 == c.collider).map_or(c.state.damage, |o| o.1);
        let most = w.physics.unheard.iter().filter(|i| i.a == c.collider || i.b == c.collider).map(|i| i.impulse / (c.spec.mass * 40.0)).fold(0.0, f64::max);
        let hit = most.max(c.state.damage - was).min(1.0);
        // (as in `Car::hit`: less than that is a scrape nobody notices)
        let (bump, hard) = (shake(0.45, 0.3, 0.12), shake(hit, (hit * 1.5).min(1.0), 0.09 + hit * 0.26));
        (hit > 0.005).then_some(if hard.worth() > bump.worth() { hard } else { bump })
    }
}
fn other(w: &World) -> Option<Shake> {
    let me = w.here();
    let far = |at: &[f64; 3]| (0..3).map(|i| (at[i] - me[i]).powi(2)).sum::<f64>().sqrt();
    let shots = w.arms.unheard.iter().filter_map(|(n, at)| match n {
        Noise::Gun if far(at) < MINE => Some(shake(0.25, 0.5, 0.07)),
        Noise::Launch if far(at) < MINE => Some(shake(0.3, 0.5, 0.09)),
        Noise::Blast { reach, .. } => { let k = 1.0 - far(at) / (reach * FELT).max(1.0); (k > 0.05).then_some(shake(k, k * 0.6, 0.14)) }
        _ => None,
    });
    let teeth = w.heaps.unheard.iter().filter(|(h, at)| matches!(h, Heard::Bite | Heard::Metal) && far(at) < MINE).map(|_| shake(0.25, 0.2, 0.08));
    shots.chain(teeth).max_by(|a, b| a.worth().total_cmp(&b.worth()))
}
fn grass(w: &World) -> Option<Shake> {
    let (c, s, at) = (w.car.as_ref()?, w.site.as_ref()?, w.here());
    let off = c.state.grounded > 0 && c.state.speed.abs() > ROLLS && s.edge(at[0], at[2]).is_none_or(|d| d > OFF) && !s.parked(at[0], at[2]) && !s.decks.over(at[0], at[2], 0.6).any(|d| (d.1 - at[1]).abs() < 2.0);
    off.then_some(shake(0.04, 0.22, 0.08))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{physics::Impact, Game, Start};
    const DT: f64 = 1.0 / 60.0;
    #[test]
    fn a_blow_is_felt_as_hard_as_it_was() {
        let mut g = Game::bare();
        g.world.set_mode("drive", None).unwrap();
        for _ in 0..3 { g.frame(DT); }
        let w = &mut g.world;
        let (c, mass) = { let c = w.car.as_ref().unwrap(); (c.collider, c.spec.mass) };
        let blow = |d: f64| Impact { a: c, b: ColliderHandle::invalid(), impulse: d * mass * 40.0, peak: 0.0, at: [0.0; 3], spot: [0.0; 3] };
        let mut f = Feel::default();
        w.physics.unheard.clear();
        assert_eq!(f.tick(w, DT, 1.0), None);
        w.physics.unheard.push(blow(0.5));
        let s = f.tick(w, DT, 1.0).unwrap();
        assert!((s.strong - 0.5).abs() < 1e-9 && (s.weak - 0.75).abs() < 1e-9 && (s.s - 0.22).abs() < 1e-9, "{s:?}");
        // a lesser one is not told while that lasts, and a greater one is
        w.physics.unheard = vec![blow(0.02)];
        assert_eq!(f.tick(w, DT, 1.0), None);
        w.physics.unheard = vec![blow(0.9)];
        assert!(f.tick(w, DT, 0.5).is_some_and(|s| (s.strong - 0.45).abs() < 1e-9 && s.weak == 0.5));
        w.physics.unheard = vec![blow(0.02)];
        assert_eq!(f.tick(w, 0.5, 1.0), Some(shake(0.45, 0.3, 0.12)));
        // somebody else's, one that was asked not to be felt, and one while the game stands still
        w.physics.unheard = vec![Impact { a: ColliderHandle::invalid(), ..blow(0.9) }];
        assert_eq!(f.tick(w, 9.0, 1.0), None);
        w.physics.unheard = vec![blow(0.9)];
        assert_eq!(f.tick(w, 9.0, 0.0), None);
        w.paused = true;
        assert_eq!(f.tick(w, 9.0, 1.0), None);
    }
    #[test]
    fn guns_near_and_blasts_by_how_far() {
        let mut g = Game::new(Start { traffic: 0, ..Start::default() }, None).unwrap();
        g.ready(true).unwrap();
        for _ in 0..3 { g.frame(DT); }
        let w = &mut g.world;
        w.physics.unheard.clear();
        let at = w.here();
        let feel = |w: &mut World, n: Noise, far: f64| { w.arms.unheard = vec![(n, [at[0] + far, at[1], at[2]])]; Feel::default().tick(w, DT, 1.0) };
        assert_eq!((feel(w, Noise::Gun, 1.0), feel(w, Noise::Gun, 40.0)), (Some(shake(0.25, 0.5, 0.07)), None));
        let blast = Noise::Blast { reach: 10.0, walls: false };
        let (near, far) = (feel(w, blast, 3.0).unwrap(), feel(w, blast, 20.0).unwrap());
        assert!(near.strong > far.strong * 2.0 && feel(w, blast, 40.0).is_none());
    }
}
