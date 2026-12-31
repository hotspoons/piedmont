//! How loud all of it is together. A quiet street is brought up and a jet beside one is held, by a curve that knows how loud a sound
//! is to an ear and not to a meter; then the player's volume; then a limiter that sees what comes and lets nothing over its ceiling.
use crate::{Pair, BLOCK, NONE};
use std::f32::consts::PI;

/// What is under `from` dB (loudness, LUFS) is raised by `up` dB and changed in nothing else, so silence stays silence; over it every dB
/// more counts one in `one_in`. `knee`: dB round `from` in which the one goes over into the other.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Curve { pub from: f32, pub one_in: f32, pub up: f32, pub knee: f32 }
/// what a player can choose: all of the range, an ordinary room, and a house in which others sleep
pub const RANGES: [Curve; 3] = [
    Curve { from: -22.0, one_in: 1.5, up: 6.0, knee: 8.0 },
    Curve { from: -32.0, one_in: 2.5, up: 13.0, knee: 10.0 },
    Curve { from: -40.0, one_in: 5.0, up: 17.0, knee: 10.0 },
];
impl Curve {
    /// dB that are added to a sound that is so loud
    pub fn gain(&self, level: f32) -> f32 {
        let (over, k) = (level - self.from, 1.0 - 1.0 / self.one_in);
        let held = if over <= -self.knee / 2.0 { 0.0 } else if over >= self.knee / 2.0 { over * k } else { k * (over + self.knee / 2.0).powi(2) / (2.0 * self.knee) };
        self.up - held
    }
}
/// the most a sample may be: -1 dB of the full scale
pub const CEILING: f32 = 0.891;

/// one filter of two poles
#[derive(Clone, Copy, Default)]
struct Two { of: [f32; 5], past: [f32; 4] }
impl Two {
    fn run(&mut self, x: f32) -> f32 {
        let ([b0, b1, b2, a1, a2], [x1, x2, y1, y2]) = (self.of, self.past);
        let y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        self.past = [x, x1, y, y1];
        y
    }
    fn rest(&mut self) { for v in &mut self.past { if v.abs() < 1e-15 { *v = 0.0 } } }
}
/// The K-weighting of ITU-R BS.1770 at any rate: a head makes the high louder, and the lowest is hardly heard.
fn ear(rate: f32) -> [Two; 2] {
    let shelf = {
        let (k, q, up) = ((PI * 1681.9745 / rate).tan(), 0.707_175_25, 10f32.powf(3.999_843_9 / 20.0));
        let (mid, d) = (up.powf(0.499_666_77), 1.0 + k / q + k * k);
        [(up + mid * k / q + k * k) / d, 2.0 * (k * k - up) / d, (up - mid * k / q + k * k) / d, 2.0 * (k * k - 1.0) / d, (1.0 - k / q + k * k) / d]
    };
    let cut = { let (k, q) = ((PI * 38.135_47 / rate).tan(), 0.500_327_05); let d = 1.0 + k / q + k * k; [1.0, -2.0, 1.0, 2.0 * (k * k - 1.0) / d, (1.0 - k / q + k * k) / d] };
    [Two { of: shelf, past: [0.0; 4] }, Two { of: cut, past: [0.0; 4] }]
}
fn lufs(power: f32) -> f32 { -0.691 + 10.0 * power.max(1e-10).log10() }

/// s: a sound that grows is followed at once, and one that goes slowly, so that nothing is heard to breathe between two of them; what
/// was short goes quicker than what has lasted
const UP: f32 = 0.02;
const DOWN: f32 = 0.2;
const LASTS: f32 = 2.5;
/// LUFS under which it is all the same how quiet it is
const STILL: f32 = -60.0;
/// s until the limiter lets go
const LETS: f32 = 0.12;

pub struct Level {
    rate: f32, /** none: all of it goes out as it came in, but for what is over 1 */ pub curve: Option<Curve>,
    ear: [[Two; 2]; 2], /** the power of the last moments */ quick: f32, /** how loud the last seconds were, LUFS */ slow: f32, /** how much it was made louder a block ago, dB */ gain: f32,
    /** the block that has not gone out yet, how loud it is at most, and how much of it the limiter lets through at its beginning */ next: Pair, need: f32, lets: f32,
}
impl Level {
    pub fn new(rate: f32) -> Level { Level { rate, curve: None, ear: [ear(rate); 2], quick: 0.0, slow: STILL, gain: 0.0, next: NONE, need: 1.0, lets: 1.0 } }
    /// makes all of it as loud as the curve will have it
    pub fn even(&mut self, x: &mut Pair) {
        let Some(curve) = self.curve else { return };
        let dt = BLOCK as f32 / self.rate;
        let mut power = 0.0;
        for (c, two) in x.iter().zip(&mut self.ear) {
            for v in c { let k = two[0].run(*v); let k = two[1].run(k); power += k * k }
            for t in two { t.rest() }
        }
        power /= BLOCK as f32;
        let to = |now: f32, s: f32| now + (power - now) * (1.0 - (-dt / s).exp());
        self.quick = to(self.quick, if power > self.quick { UP } else { DOWN });
        // (Of loudness and not of power: a bang of a tenth of a second is a thirtieth of these seconds, however loud it was, and no reason to
        // be quiet after it.)
        self.slow += (lufs(power).max(STILL) - self.slow) * (1.0 - (-dt / LASTS).exp());
        let was = self.gain;
        self.gain = curve.gain(lufs(self.quick).max(self.slow));
        let (a, b) = (10f32.powf(was / 20.0), 10f32.powf(self.gain / 20.0));
        for c in x { for (i, v) in c.iter_mut().enumerate() { *v *= a + (b - a) * i as f32 / BLOCK as f32 } }
    }
    /// The block before this one, with nothing over the ceiling. It goes down over a whole block (2.7 ms), so that it is there when the
    /// loud one comes, and nothing is cut off.
    pub fn hold(&mut self, x: &Pair, out: &mut Pair) {
        let most = x.iter().flatten().fold(0.0f32, |m, v| m.max(v.abs()));
        let need = if most > CEILING { CEILING / most } else { 1.0 };
        let free = self.lets + (1.0 - self.lets) * (1.0 - (-(BLOCK as f32) / self.rate / LETS).exp());
        let to = free.min(self.need).min(need);
        for (o, n) in out.iter_mut().zip(&self.next) { for i in 0..BLOCK { o[i] = n[i] * (self.lets + (to - self.lets) * i as f32 / BLOCK as f32) } }
        (self.next, self.need, self.lets) = (*x, need, to)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const RATE: f32 = 48_000.0;
    /// a tone of so many Hz, so loud at its peak, in `n` blocks
    fn tone(hz: f32, loud: f32, from: usize, n: usize) -> impl Iterator<Item = Pair> { (from..from + n).map(move |b| [std::array::from_fn(|i| ((b * BLOCK + i) as f32 * hz * 2.0 * PI / RATE).sin() * loud); 2]) }
    fn db(v: f32) -> f32 { 20.0 * v.max(1e-9).log10() }
    fn power(all: &[Pair]) -> f32 { (all.iter().flat_map(|p| p[0]).map(|v| v * v).sum::<f32>() / (all.len() * BLOCK) as f32).sqrt() }
    fn through(l: &mut Level, all: impl Iterator<Item = Pair>) -> Vec<Pair> { all.map(|mut x| { l.even(&mut x); let mut o = NONE; l.hold(&x, &mut o); o }).collect() }
    #[test]
    fn a_meter_says_the_same() {
        // (the measure of the norm: 997 Hz at the full scale on one side is -3.01 LUFS)
        for rate in [44_100.0, 48_000.0, 96_000.0] {
            let mut e = ear(rate);
            let n = rate as usize;
            let p = (0..2 * n).map(|i| { let v = (i as f32 * 997.0 * 2.0 * PI / rate).sin(); let k = e[0].run(v); e[1].run(k) }).skip(n).map(|v| v * v).sum::<f32>() / n as f32;
            assert!((lufs(p) + 3.01).abs() < 0.05, "{rate}: {}", lufs(p))
        }
    }
    #[test]
    fn the_quiet_is_raised_and_the_loud_is_held() {
        let of = |c: Curve, loud: f32| { let mut l = Level::new(RATE); l.curve = Some(c); let o = through(&mut l, tone(500.0, loud, 0, 2000)); db(power(&o[1500..])) - db(loud / 2f32.sqrt()) };
        for (n, c) in RANGES.into_iter().enumerate() {
            let v = [0.002, 0.02, 0.2, 0.8].map(|l| of(c, l));
            println!("{n}: {v:.1?}");
            // what is quiet is raised by the same, however quiet
            assert!((v[0] - c.up).abs() < 0.3 && (of(c, 0.0005) - c.up).abs() < 0.3);
            assert!(v[0] >= v[1] - 0.1 && v[1] > v[2] && v[2] > v[3]);
        }
        // each of them has less between a street and a jet than the one before it
        let between = RANGES.map(|c| 40.0 + of(c, 0.6) - of(c, 0.006));
        assert!(between[0] > between[1] + 4.0 && between[1] > between[2] + 4.0, "{between:?}");
    }
    #[test]
    fn silence_is_silence() { let mut l = Level::new(RATE); l.curve = Some(RANGES[2]); assert!(through(&mut l, tone(500.0, 0.0, 0, 400)).iter().flatten().flatten().all(|v| *v == 0.0)) }
    /// whatever comes, and however suddenly: nothing is over the ceiling, and nothing is bent to be under it
    #[test]
    fn nothing_is_over_the_ceiling() {
        let mut dice = 7u32;
        let mut luck = || { dice ^= dice << 13; dice ^= dice >> 17; dice ^= dice << 5; dice as f32 / 2_147_483_648.0 - 1.0 };
        for curve in [None, Some(RANGES[0]), Some(RANGES[2])] {
            let mut l = Level::new(RATE);
            l.curve = curve;
            let all: Vec<Pair> = (0..3000).map(|b| { let k = if b % 311 < 9 { 12.0 } else if b % 97 == 0 { 3.0 } else { 0.05 }; [std::array::from_fn(|_| luck() * k), std::array::from_fn(|_| luck() * k * 0.5)] }).collect();
            let o = through(&mut l, all.into_iter());
            let most = o.iter().flatten().flatten().fold(0.0f32, |m, v| m.max(v.abs()));
            assert!(most <= CEILING * 1.0001 && most > 0.5, "{most}");
        }
        let mut l = Level::new(RATE);
        let o = through(&mut l, tone(500.0, 0.6, 0, 200));
        let same: Vec<Pair> = tone(500.0, 0.6, 0, 199).collect();
        assert!(o[1..].iter().zip(&same).all(|(a, b)| a == b), "what is under the ceiling goes out as it is, one block later");
    }
    #[test]
    fn a_bang_does_not_leave_a_hole() {
        let mut l = Level::new(RATE);
        l.curve = Some(RANGES[1]);
        let quiet = through(&mut l, tone(500.0, 0.02, 0, 2000));
        through(&mut l, tone(200.0, 2.0, 2000, 30));
        let after = through(&mut l, tone(500.0, 0.02, 2030, 1500));
        let before = db(power(&quiet[1500..]));
        let gone: Vec<f32> = after.chunks(75).map(|c| db(power(c)) - before).collect();
        println!("dB to what it was, every 0.2 s after a bang of 80 ms: {gone:.1?}");
        assert!(gone[8..].iter().all(|v| *v > -6.0) && gone[19] > -1.0, "{gone:.1?}");
    }
    /// a tone that lasts is not made louder and quieter with itself, however low it is
    #[test]
    fn nothing_breathes() {
        for hz in [40.0, 70.0, 200.0] {
            let mut l = Level::new(RATE);
            l.curve = Some(RANGES[1]);
            through(&mut l, tone(hz, 0.3, 0, 3000));
            let mut gains = vec![];
            for mut x in tone(hz, 0.3, 3000, 400) { l.even(&mut x); gains.push(l.gain) }
            let (lo, hi) = gains.iter().fold((99.0f32, -99.0f32), |(a, b), g| (a.min(*g), b.max(*g)));
            assert!(hi - lo < 0.5, "{hz} Hz: {lo} to {hi}");
        }
    }
}
