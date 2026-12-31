//! The waves on open water: one list of them, for whoever draws them and for whatever floats on them (shaders/wave.wgsl
//! reads the very same numbers). How high they are goes by the wind and by how far it has blown over the water to there,
//! as measured on real lakes and bays (JONSWAP): a creek ripples, a bay has waves of a few metres, only a sea has long ones.
//!
//! Four bands of lengths, each on a square that repeats and that is turned a little against the others, so that all of
//! them together never do. A wave runs by its own length, as waves in deep water do.
use piedmont_core::jsmath::{cos, exp, pow, sin};
use std::f64::consts::{PI, TAU};

const G: f64 = 9.81;
/// `full`: how high it is against what is measured of young seas, for long waves come up in old ones, which are less steep.
/// of a band: its shortest and longest wave, m; the side of its square, m; how it is turned against the wind; how many waves
struct Band { from: f64, to: f64, side: f64, turn: f64, n: usize, full: f64 }
const BANDS: [Band; 4] = [
    Band { from: 13.0, to: 32.0, side: 157.0, turn: 0.0, n: 9, full: 0.55 }, Band { from: 5.0, to: 13.0, side: 89.0, turn: 0.31, n: 9, full: 0.7 },
    Band { from: 1.8, to: 5.0, side: 37.0, turn: -0.42, n: 9, full: 1.0 }, Band { from: 0.14, to: 1.8, side: 9.0, turn: 0.17, n: 36, full: 1.0 },
];
/// those a boat feels: all but the ripples
const FELT: usize = 3;
pub const ROWS: usize = 64;
/// how far a wind has to turn before the waves begin to run its way, rad, and how long the old ones take to lie down, s
const TURN: f64 = 0.45;
const LIE: f64 = 25.0;

/// `rows`: how often each wave fits into its square, east and south of the wind's own way; how high it is, m; how fast it runs, rad/s
#[derive(Clone)]
pub struct Waves { rows: Vec<[f64; 4]>, /** the way they run, rad from east to south; how much of them there is while they turn */ pub way: f64, up: f64, /** m/s */ pub wind: f64, begun: bool }
impl Default for Waves { fn default() -> Self { Self::new() } }
/// a number of its own for each, 0 to 1
fn own(i: usize) -> f64 { let v = (i as f64 + 1.0) * 0.618_033_988_749_895; v - v.floor() }
impl Waves {
    pub fn new() -> Waves {
        let mut rows = vec![];
        for b in &BANDS {
            for i in 0..b.n {
                let l = b.from * pow(b.to / b.from, (i as f64 + 0.5) / b.n as f64);
                // most run with the wind, the short ones less strictly
                let o = own(rows.len()) * 2.0 - 1.0;
                let a = o * o.abs().sqrt() * if b.to > 5.0 { 0.75 } else if b.to > 1.8 { 1.0 } else { 1.9 } + 0.12 * if i % 2 == 0 { 1.0 } else { -1.0 };
                let k = b.side / l;
                let (mut x, z) = ((k * cos(a)).round(), (k * sin(a)).round());
                if x == 0.0 && z == 0.0 { x = 1.0 }
                let l = b.side / (x * x + z * z).sqrt();
                // how steep a full sea is does not go by the length: each band has a share of it by how many octaves it holds
                let share = 0.5 * (b.to / b.from).ln() / b.n as f64;
                rows.push([x, z, l / TAU * (2.0 * share).sqrt() * b.full, (G * TAU / l).sqrt()]);
            }
        }
        rows.resize(ROWS, [0.0; 4]);
        Waves { rows, way: 0.0, up: 1.0, wind: 0.0, begun: false }
    }
    /// `wind`: metres a second, east and south, 10 m up
    pub fn tick(&mut self, wind: [f64; 2], dt: f64) {
        self.wind = (wind[0] * wind[0] + wind[1] * wind[1]).sqrt();
        let to = wind[1].atan2(wind[0]);
        if !std::mem::replace(&mut self.begun, true) { self.way = to }
        // no wave turns round: the old ones die away, and new ones come up the new way
        let off = (to - self.way + 3.0 * PI).rem_euclid(TAU) - PI;
        if off.abs() > TURN && self.wind > 0.5 { self.up -= dt / LIE; if self.up <= 0.0 { (self.up, self.way) = (0.0, to) } } else { self.up = (self.up + dt / LIE).min(1.0) }
    }
    /// how steep each wave of a full sea is, by the wind: a gale's are not only longer
    fn steep(&self) -> f64 { (0.016 * (self.wind / 5.0).min(3.0)).sqrt() * self.up * ((self.wind - 0.3) / 1.2).clamp(0.0, 1.0) }
    /// a number that says, with how far the wind has blown over the water, which lengths have come up yet: the fourth power of the highest one's beats a second, times `fetch` to the 4/3
    fn young(&self) -> f64 { let u = self.wind.max(0.3); pow(3.5 * G / u, 4.0) * pow(G / (u * u), -4.0 / 3.0) }
    /// how late a band comes up
    fn late(b: &Band) -> f64 { let l = (b.from * b.to).sqrt() * 0.85; let f = (G / (TAU * l)).sqrt(); 0.625 / (f * f * f * f) }
    /// how much of a band there is where the wind has blown over `fetch` m of water (`come_up` of wave.wgsl)
    fn grown(&self, b: usize, fetch: f64) -> f64 { exp(-Self::late(&BANDS[b]) * self.young() * pow(fetch.max(1.0), -4.0 / 3.0)) }
    /// how much higher than at rest the water stands at a place, x east and z south, `t` seconds into the game
    pub fn height(&self, x: f64, z: f64, fetch: f64, t: f64) -> f64 {
        let (mut sum, mut first) = (0.0, 0);
        for (i, b) in BANDS.iter().enumerate() {
            let (rows, at) = (&self.rows[first..first + b.n], first);
            first += b.n;
            if i >= FELT { break }
            let much = self.grown(i, fetch) * self.steep();
            if much < 1e-4 { continue }
            let (s, c) = (sin(self.way + b.turn) / b.side, cos(self.way + b.turn) / b.side);
            let (u, v) = (c * x + s * z, c * z - s * x);
            sum += much * rows.iter().enumerate().map(|(k, r)| r[2] * cos(TAU * (r[0] * u + r[1] * v + own(at + k)) - r[3] * t)).sum::<f64>();
        }
        sum
    }
    /// The same for the shaders: the way the wind blows, how fast, and `young`; of each band the turn into its square, and how late it comes up; and the waves as they are now.
    pub fn told(&self, t: f64) -> ([f32; 4], [[f32; 4]; 4], [[f32; 4]; ROWS]) {
        let mut rows = [[0f32; 4]; ROWS];
        let (mut first, steep) = (0, self.steep());
        for b in &BANDS {
            let next = first + b.n;
            for (k, r) in self.rows[first..next].iter().enumerate() { rows[first + k] = [r[0] as f32, r[1] as f32, (r[2] * steep) as f32, (TAU * own(first + k) - r[3] * t).rem_euclid(TAU) as f32] }
            first = next;
        }
        let bands = [0, 1, 2, 3].map(|i| { let b = &BANDS[i]; let a = self.way + b.turn; [(cos(a) / b.side) as f32, (sin(a) / b.side) as f32, Self::late(b) as f32, first as f32] });
        ([cos(self.way) as f32, sin(self.way) as f32, self.wind as f32, self.young() as f32], bands, rows)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    /// four times the root of the mean square, as sailors say how high waves are
    fn high(w: &Waves, fetch: f64) -> f64 { let n = 4000; 4.0 * ((0..n).map(|i| w.height(f64::from(i) * 7.3, f64::from(i) * 3.1, fetch, f64::from(i)).powi(2)).sum::<f64>() / f64::from(n)).sqrt() }
    #[test]
    fn waves_grow_with_the_wind_and_with_the_water_it_blows_over() {
        let blow = |v: f64| { let mut w = Waves::new(); w.tick([v, 0.0], 0.1); w };
        // (what is measured on lakes: 0.0016 * sqrt(g F / U2) * U2 / g)
        for (u, f) in [(5.0, 1500.0), (5.0, 6000.0), (8.0, 3000.0), (8.0, 12_000.0)] {
            let (h, want) = (high(&blow(u), f), 0.0016 * (G * f / (u * u)).sqrt() * u * u / G);
            println!("wind {u} over {f} m: {h:.2} m high, measured {want:.2}");
            assert!(h > want * 0.4 && h < want * 1.8);
        }
        assert!(high(&blow(5.0), 40.0) < 0.01, "a pond only ripples");
        assert!(high(&blow(0.3), 1e5) < 0.03, "and with no wind so does a bay");
    }
    #[test]
    fn what_the_shaders_are_told_is_the_same_sea() {
        let mut w = Waves::new();
        w.tick([3.0, -4.0], 0.1);
        let (t, at, fetch) = (123.4, [431.0, -87.0], 9000.0);
        let (wind, bands, rows) = w.told(t);
        let mut sum = 0.0;
        for b in 0..3 {
            let [c, s, late, _] = bands[b].map(f64::from);
            let (u, v) = (c * at[0] + s * at[1], c * at[1] - s * at[0]);
            let much = (-late * f64::from(wind[3]) * f64::powf(fetch, -4.0 / 3.0)).exp();
            sum += much * rows[b * 9..b * 9 + 9].iter().map(|r| { let r = r.map(f64::from); r[2] * (TAU * (r[0] * u + r[1] * v) + r[3]).cos() }).sum::<f64>();
        }
        assert!((sum - w.height(at[0], at[1], fetch, t)).abs() < 1e-3, "{sum}");
    }
    #[test]
    fn a_wind_that_turns_does_not_turn_the_waves() {
        let mut w = Waves::new();
        w.tick([6.0, 0.0], 0.1);
        let (mut was, mut most) = (w.height(900.0, 900.0, 8000.0, 0.0), 0f64);
        for _ in 0..6000 { w.tick([0.0, 6.0], 1.0 / 60.0); let h = w.height(900.0, 900.0, 8000.0, 0.0); most = most.max((h - was).abs()); was = h }
        assert!(most < 0.002 && (w.way - PI / 2.0).abs() < 1e-9 && w.up == 1.0, "{most}");
    }
}
