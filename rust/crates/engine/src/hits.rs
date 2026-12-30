//! A hit on a car of the traffic, how bad it was, and who hears of it: `hitCar` and `swerveCar` of `traffic/trafficlayer.ts`.
//! A light one makes the car swerve and drive on, a hard one knocks it loose or throws it into the air. Guns, missiles,
//! blasts and programs all end here, so that a game can pay for each by what it did.
use crate::{car::{hypot3, V}, World};

/// m/s: from here on a hit knocks a car loose; and a loose one that climbs faster than this was launched
const KNOCK: f64 = 24.0;
pub(crate) const LAUNCH: f64 = 7.0;
/// m/s that dents a car all through, where nobody says how much it does
const DENT: f64 = 30.0;
/// a swerve: m/s to the side for each m/s of the hit, the most of that, how far out of its lane it goes, m, and the spring back
const GAIN: f64 = 0.55;
const FAST: f64 = 6.0;
const WIDE: f64 = 2.6;
const SPRING: f64 = 5.0;
const DAMP: f64 = 0.55;

/// what it did, mildest first
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Effect { Swerve, Loose, Launched }
impl Effect { pub fn name(self) -> &'static str { match self { Effect::Swerve => "swerve", Effect::Loose => "loose", Effect::Launched => "launched" } } }
/// `car`: its number in the traffic; `by`: gun, missile, blast, bite or program; `at`: where it was
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hit { pub car: usize, pub effect: Effect, pub force: f64, pub by: &'static str, pub at: V }
/// kept only while somebody asks for them
#[derive(Default)]
struct Hits(Vec<Hit>);

/// how far out of its lane a car is, m to the right of its way, and how fast it goes there
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Swerve { pub off: f64, pub v: f64 }
impl Swerve {
    /// `side`: how much of the hit goes to the right of its way, -1 to 1; `odd`: which side it picks where that is neither
    pub fn push(&mut self, side: f64, force: f64, odd: bool) {
        let side = if side.abs() < 0.2 { if odd { 0.5 } else { -0.5 } } else { side };
        self.v += side.signum() * FAST.min(force * GAIN * (side.abs() * 2.0).min(1.0))
    }
    /// one wobble, and it is back in its lane; false: it is
    pub fn step(&mut self, dt: f64) -> bool {
        self.v += (-SPRING * self.off - 2.0 * SPRING.sqrt() * DAMP * self.v) * dt;
        self.off += self.v * dt;
        if self.off.abs() > WIDE { let s = self.off.signum(); self.off = s * WIDE; if self.v * s > 0.0 { self.v = 0.0 } }
        self.off.abs() >= 1e-3 || self.v.abs() >= 1e-3
    }
}
/// what is left of its speed
fn slowed(force: f64) -> f64 { (1.0 - force / (2.0 * KNOCK)).max(0.35) }

impl World {
    /// The hits since this was last asked, oldest first; they are kept from the first time on, until `deaf`.
    pub fn hits(&mut self) -> Vec<Hit> { if let Some(h) = self.get_mut::<Hits>() { std::mem::take(&mut h.0) } else { self.put(Hits::default()); vec![] } }
    pub fn deaf(&mut self) { self.take::<Hits>(); }
    pub(crate) fn tell_hit(&mut self, h: Hit) { if let Some(l) = self.get_mut::<Hits>().filter(|l| l.0.len() < 256) { l.0.push(h) } }
    /// Hits one car of the traffic, `force` m/s along `dir`. `lift`: how much of a throw goes up; `harm`: the dent, 0 to 1.
    /// None: there is no such car, or nobody sees it.
    pub fn hit_car(&mut self, car: usize, dir: V, force: f64, lift: f64, harm: Option<f64>, by: &'static str) -> Option<Effect> {
        if !(force > 0.0) { return None }
        let harm = harm.unwrap_or((force / DENT).min(1.0));
        let up = dir[1] + lift;
        let l = hypot3(dir[0], up, dir[2]);
        let l = if l > 0.0 { l } else { 1.0 };
        let kick = [dir[0] / l * force, up / l * force, dir[2] / l * force];
        // one that lies about already is thrown again
        let loose = self.arms.flung.iter().position(|f| f.i == car);
        let (at, effect) = if let Some(f) = loose {
            let (f, bodies) = (&mut self.arms.flung[f], &mut self.physics.bodies);
            f.harm = (f.harm + harm).min(1.0);
            let b = &mut bodies[f.body];
            let v = b.linvel();
            b.set_linvel(v + rapier3d::prelude::Vector::new(kick[0] as f32, kick[1] as f32, kick[2] as f32), true);
            let (p, up) = (b.translation(), f64::from(b.linvel().y));
            ([p.x, p.y, p.z].map(f64::from), if up >= LAUNCH { Effect::Launched } else { Effect::Loose })
        } else {
            let (t, s) = (self.traffic.as_ref()?, self.site.as_ref()?);
            let seat = Some(car).filter(|i| t.t.d.cars.get(*i).is_some_and(|c| !c.out)).map(|i| t.seat(i, s)).filter(|s| s.seen)?;
            if force >= KNOCK { self.fling(car, kick, harm)?; (seat.at, if kick[1] >= LAUNCH { Effect::Launched } else { Effect::Loose }) } else { self.sway(car, dir, force); (seat.at, Effect::Swerve) }
        };
        self.tell_hit(Hit { car, effect, force, by, at });
        Some(effect)
    }
    /// a hit that is too light for anything else
    pub(crate) fn sway(&mut self, car: usize, dir: V, force: f64) {
        let Some(t) = &mut self.traffic else { return };
        let c = &mut t.t.d.cars[car];
        let side = dir[0] * c.yaw.sin() + dir[2] * c.yaw.cos();
        c.v *= slowed(force);
        t.swerves.entry(car).or_default().push(side, force, car % 2 == 1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_swerve_goes_out_of_the_lane_and_back() {
        let mut s = Swerve::default();
        s.push(1.0, 7.0, false);
        assert!((s.v - 3.85).abs() < 1e-9);
        let (mut most, mut n) = (0.0f64, 0);
        while s.step(1.0 / 30.0) { most = most.max(s.off); n += 1; assert!(n < 600) }
        assert!(most > 0.5 && most < WIDE, "{most}");
        // never further than that, however hard; and from right behind it picks a side by its number
        let mut s = Swerve::default();
        for _ in 0..20 { s.push(0.05, 23.0, false); s.step(1.0 / 30.0); assert!(s.off.abs() <= WIDE) }
        assert!(s.off < 0.0);
        assert_eq!((slowed(12.0), slowed(48.0)), (0.75, 0.35));
    }
    #[test]
    fn nobody_is_told_who_did_not_ask() {
        let mut w = World::default();
        let h = Hit { car: 3, effect: Effect::Loose, force: 30.0, by: "gun", at: [0.0; 3] };
        w.tell_hit(h);
        assert!(w.hits().is_empty());
        w.tell_hit(h);
        assert_eq!((w.hits(), w.hits()), (vec![h], vec![]));
        w.deaf();
        w.tell_hit(h);
        assert!(w.hits().is_empty() && w.hit_car(0, [1.0, 0.0, 0.0], 30.0, 0.55, None, "program").is_none());
    }
}
