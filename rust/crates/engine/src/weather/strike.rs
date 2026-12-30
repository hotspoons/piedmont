//! When and where lightning strikes, out of nothing but the weather's cells: as often as each says, in the cloud or to the
//! ground (`weather/lightning.ts`). What is seen and what is heard both follow from the one strike.
use super::Cell;
use piedmont_core::Long;

/// `height`: metres over the ground, where in the tower its light is; `base`: the floor a bolt leaves from; `ground`: it
/// comes down, and is seen, or stays in the cloud; `power`: 0 to 1
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Strike { pub x: f64, pub z: f64, pub height: f64, pub base: f64, pub ground: bool, pub seed: u32, pub power: f64 }

/// Seconds between two flashes, at the least. More than three a second can bring on a seizure, whatever a real storm does.
pub const REST: f64 = 0.7;
/// m: nobody is struck, a bolt keeps this far from the eye
const SAFE: f64 = 250.0;

struct Dice(u32);
impl Dice {
    fn roll(&mut self) -> f64 {
        self.0 = (self.0 ^ (self.0 >> 15)).wrapping_mul(0x2c1b_3c6d).wrapping_add(0x9e37_79b9);
        f64::from(self.0 ^ (self.0 >> 13)) / 4_294_967_296.0
    }
}
/// the last strike, how many seconds ago it began, and how many there have been
pub struct Lightning { pub last: Option<Strike>, pub age: f64, pub count: u64, dice: Dice }
impl Default for Lightning { fn default() -> Self { Lightning { last: None, age: f64::INFINITY, count: 0, dice: Dice(1) } } }
impl Lightning {
    /// `eyes`: of everybody who looks, metres east and south. True when one begins.
    pub fn tick(&mut self, dt: f64, cells: &[Cell], eyes: &[[f64; 2]]) -> bool {
        self.age += dt;
        let all: f64 = cells.iter().map(|c| c.flashes).sum();
        if all <= 0.0 || self.age < REST || self.dice.roll() > 1.0 - (-all * dt / 60.0).exp() { return false }
        let mut roll = || self.dice.roll();
        let mut pick = roll() * all;
        let c = cells.iter().find(|c| { pick -= c.flashes; pick <= 0.0 }).unwrap_or(&cells[cells.len() - 1]);
        let ((s, k), off, mut ground) = ((roll() * std::f64::consts::TAU).sin_cos(), c.radius * roll().sqrt(), roll() < 0.3);
        let (mut x, mut z) = (c.x + k * off, c.z + s * off);
        // (away from one may be towards another: once round for each of them, and what is still too near then stays in the cloud)
        for eye in eyes.iter().cycle().take(eyes.len() * eyes.len()) {
            let d = (x - eye[0]).long(z - eye[1]);
            if ground && d < SAFE { let k = if d > 0.0 { SAFE / d } else { 0.0 }; (x, z) = (eye[0] + (x - eye[0]) * k + if d > 0.0 { 0.0 } else { SAFE }, eye[1] + (z - eye[1]) * k) }
        }
        if eyes.len() > 1 && eyes.iter().any(|e| (x - e[0]).long(z - e[1]) < SAFE - 1e-6) { ground = false }
        let height = if ground { c.base + 500.0 } else { c.base + (c.top - c.base) * (0.15 + 0.5 * roll()) };
        self.last = Some(Strike { x, z, height, base: c.base, ground, seed: (roll() * 1e9) as u32, power: 0.55 + 0.45 * roll() });
        (self.age, self.count) = (0.0, self.count + 1);
        true
    }
    /// How bright it is now: up at once, one weaker stroke down the same path, gone in under a second.
    pub fn glow(&self) -> f64 {
        let (a, Some(s)) = (self.age, &self.last) else { return 0.0 };
        if a > 0.9 { return 0.0 }
        s.power * ((-a / 0.09).exp() + if a > 0.17 { 0.55 * (-(a - 0.17) / 0.14).exp() } else { 0.0 })
    }
}

/// a piece of a bolt: from and to, metres from its foot, and how strong it is there
pub type Piece = ([f64; 3], [f64; 3], f64);
/// From the cloud's floor to the ground: a jagged stem, and side branches that stop on the way.
pub fn bolt(base: f64, seed: u32) -> Vec<Piece> {
    let mut dice = Dice(seed.max(1));
    let mut jag = |a: [f64; 3], b: [f64; 3], splits: usize| {
        let mut line = vec![a, b];
        let mut sway = 0.17 * (b[0] - a[0]).long(b[1] - a[1]).long(b[2] - a[2]);
        for _ in 0..splits {
            let mut next = vec![line[0]];
            for w in line.windows(2) { let m = [sway, sway * 0.4, sway]; next.extend([[0, 1, 2].map(|i| (w[0][i] + w[1][i]) / 2.0 + (dice.roll() - 0.5) * m[i]), w[1]]) }
            line = next;
            sway *= 0.55;
        }
        line
    };
    // (its own numbers for where things begin: `jag` has the others)
    let mut own = Dice(seed ^ 0x5bd1_e995);
    let mut out: Vec<Piece> = vec![];
    let mut lay = |line: &[[f64; 3]], w: &dyn Fn(f64) -> f64| out.extend(line.windows(2).enumerate().map(|(i, p)| (p[0], p[1], w((i + 1) as f64 / line.len() as f64))));
    let stem = jag([(own.roll() - 0.5) * base * 0.5, base + 150.0, (own.roll() - 0.5) * base * 0.5], [0.0; 3], 6);
    lay(&stem, &|_| 1.0);
    for _ in 0..5 {
        let at = stem[(stem.len() as f64 * (0.12 + 0.6 * own.roll())) as usize];
        let (long, (s, c)) = (at[1] * (0.25 + 0.4 * own.roll()), (own.roll() * std::f64::consts::TAU).sin_cos());
        lay(&jag(at, [at[0] + c * long * 0.75, (at[1] - long).max(20.0), at[2] + s * long * 0.75], 4), &|t| 0.5 * (1.0 - 0.8 * t));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    fn cell(flashes: f64) -> Cell { Cell { x: 1500.0, z: 1000.0, radius: 6200.0, base: 900.0, top: 12_600.0, tower: 1.0, anvil: 1.0, rain: 45.0, flashes } }
    #[test]
    fn as_often_as_the_cells_say_and_never_too_fast() {
        let (mut l, mut down, mut last) = (Lightning::default(), 0, -9.0f64);
        for i in 0..60 * 60 * 60 {
            let t = f64::from(i) / 60.0;
            if !l.tick(1.0 / 60.0, &[cell(4.0), cell(2.0)], &[[1500.0, 1000.0]]) { continue }
            let s = l.last.unwrap();
            let d = (s.x - 1500.0).hypot(s.z - 1000.0);
            assert!(t - last > REST - 1e-6 && d <= 6200.0 && s.height < 12_600.0 && l.glow() > 0.5 && (!s.ground || d >= SAFE - 1e-6), "{s:?} at {t}");
            (down, last) = (down + i32::from(s.ground), t);
        }
        // six a minute for an hour, less what the rest between two takes
        assert!((290..=390).contains(&l.count) && (0.2..0.4).contains(&(f64::from(down) / l.count as f64)), "{} and {down} down", l.count);
        let n = l.count;
        for _ in 0..600 { l.tick(0.1, &[cell(0.0)], &[[0.0; 2]]); }
        assert!(l.count == n && l.glow() == 0.0);
        // in the fiercest there can be, still no faster
        for _ in 0..6000 { l.tick(0.01, &[cell(1e6)], &[[0.0; 2]]); }
        assert!(l.count - n <= 86, "{}", l.count - n);
    }
    #[test]
    fn nobody_of_several_is_struck() {
        let small = Cell { radius: 500.0, ..cell(1e6) };
        let eyes = [[1500.0, 1000.0], [1700.0, 1000.0], [1600.0, 1200.0], [1300.0, 900.0]];
        let (mut l, mut down) = (Lightning::default(), 0);
        for _ in 0..200_000 {
            if !l.tick(0.01, &[small], &eyes) { continue }
            let s = l.last.unwrap();
            if s.ground { down += 1; for e in eyes { assert!((s.x - e[0]).hypot(s.z - e[1]) >= SAFE - 1e-3, "{s:?} by {e:?}") } }
        }
        assert!(down > 100, "{down}");
    }
    #[test]
    fn a_bolt_goes_from_the_cloud_to_the_ground() {
        for seed in [1, 77, 123_456_789] {
            let b = bolt(900.0, seed);
            assert!(b.len() == 64 + 5 * 16 && b[0].0[1] == 1050.0 && b[63].1 == [0.0; 3], "{}", b.len());
            // the stem hangs together, and no branch goes under the ground
            assert!(b[..64].windows(2).all(|w| w[0].1 == w[1].0) && b.iter().all(|p| p.1[1] > -120.0 && p.2 > 0.0 && p.2 <= 1.0));
            assert_eq!(b, bolt(900.0, seed));
        }
    }
}
