//! How far the wind has blown over the sea to each place round the eye, and how far off the shore is: what the waves
//! there go by. In the lee of a bank and up a creek the water lies calm, across the bay it does not. It is looked up in
//! the ground a little at a time, and kept as the picture the card is given, so that what floats and what is drawn agree.
use std::sync::Arc;

/// places to a side, and how far apart, m
pub const SIDE: usize = 192;
pub const STEP: f64 = 32.0;
/// the eye may go so far from the middle before it is looked at again, m; and how many places are looked at in a picture
const GONE: f64 = 600.0;
const AT_ONCE: usize = 500;
/// what is taken for a place outside, m; and the most that is told apart
pub const OPEN: f64 = 4000.0;
const MOST: f64 = 60_000.0;
/// how far from the shore is told, m, at most
pub const FAR: f64 = 255.0;

#[derive(Clone, Copy, PartialEq)]
enum Lies { Land, Sea, Unknown }
/// `dots`: two to a place, row by row from north to south: a sixteenth of the logarithm of how far the wind has come, and metres to the shore
#[derive(Clone)]
pub struct Reach { pub corner: [f64; 2], pub dots: Arc<Vec<u8>>, pub stamp: u64, here: Vec<Lies>, new: Vec<Lies>, goal: [f64; 2], way: f64, ground: usize }
impl Default for Reach { fn default() -> Self { Reach { corner: [0.0; 2], dots: Arc::default(), stamp: 0, here: vec![], new: vec![], goal: [f64::MAX; 2], way: 0.0, ground: 0 } } }
impl Reach {
    /// `way`: where the waves run to, rad from east to south; `sea`: is there sea at a place? none: nobody knows yet; `ground`: another number when more of the ground is known; `all`: at once
    pub fn tick(&mut self, eye: [f64; 2], way: f64, ground: usize, all: bool, sea: impl Fn(f64, f64) -> Option<bool>) {
        let half = SIDE as f64 / 2.0 * STEP;
        let gone = |c: [f64; 2]| (c[0] + half - eye[0]).abs().max((c[1] + half - eye[1]).abs()) > GONE;
        let done = self.new.len() == SIDE * SIDE || self.goal[0] == f64::MAX;
        if gone(self.goal) || done && ground != self.ground { (self.goal, self.ground) = (eye.map(|v| ((v - half) / STEP).round() * STEP), ground); self.new.clear() }
        let from = self.new.len();
        for i in from..if all { SIDE * SIDE } else { (from + AT_ONCE).min(SIDE * SIDE) } {
            let (c, r) = ((i % SIDE) as f64, (i / SIDE) as f64);
            self.new.push(match sea(self.goal[0] + c * STEP, self.goal[1] + r * STEP) { Some(true) => Lies::Sea, Some(false) => Lies::Land, None => Lies::Unknown });
        }
        let ready = from < SIDE * SIDE && self.new.len() == SIDE * SIDE;
        if ready { self.here.clone_from(&self.new); self.corner = self.goal }
        if ready || !self.here.is_empty() && (way - self.way).abs() > 1e-6 { self.way = way; self.dots = Arc::new(blown(&self.here, way)); self.stamp += 1 }
    }
    /// how far the wind has come at a place, m, and how far off the shore is, as the shaders read it: the four places round it
    pub fn at(&self, x: f64, z: f64) -> [f64; 2] {
        if self.dots.is_empty() { return [OPEN, FAR] }
        let p = [(x - self.corner[0]) / STEP, (z - self.corner[1]) / STEP].map(|v| v.clamp(0.0, (SIDE - 1) as f64));
        let i = p.map(|v| (v as usize).min(SIDE - 2));
        let f = [p[0] - i[0] as f64, p[1] - i[1] as f64];
        let d = |c: usize, r: usize, k: usize| f64::from(self.dots[((i[1] + r) * SIDE + i[0] + c) * 2 + k]) / 255.0;
        let [far, off] = [0, 1].map(|k| (d(0, 0, k) * (1.0 - f[0]) + d(1, 0, k) * f[0]) * (1.0 - f[1]) + (d(0, 1, k) * (1.0 - f[0]) + d(1, 1, k) * f[0]) * f[1]);
        [(far * 16.0).exp2(), off * FAR]
    }
}
fn blown(here: &[Lies], way: f64) -> Vec<u8> {
    let n = SIDE as i64;
    let mut sum = vec![0f32; SIDE * SIDE];
    // the wind wavers: it comes from a little to either side too
    for (off, share) in [(-0.45, 0.25f32), (0.0, 0.5), (0.45, 0.25)] {
        let (s, c) = (way + off).sin_cos();
        // from row to row against the way it is steepest in, so that every place comes after the one the wind reaches it from
        let along = c.abs() >= s.abs();
        let (a, b) = if along { (c, s) } else { (s, c) };
        let (lean, long) = (b / a.abs(), (STEP / a.abs()) as f32);
        let mut far = vec![0f32; SIDE * SIDE];
        let i = |u: i64, v: i64| if along { (v * n + u) as usize } else { (u * n + v) as usize };
        for k in 0..n {
            let u = if a > 0.0 { k } else { n - 1 - k };
            let from = u - a.signum() as i64;
            for v in 0..n {
                let w = v as f64 - lean;
                let (j, f) = (w.floor() as i64, (w - w.floor()) as f32);
                let was = |j: i64| if from < 0 || from >= n || j < 0 || j >= n { OPEN as f32 } else { far[i(from, j)] };
                let before = was(j) * (1.0 - f) + was(j + 1) * f;
                far[i(u, v)] = match here[i(u, v)] { Lies::Land => 0.0, Lies::Sea => (before + long).min(MOST as f32), Lies::Unknown => before };
            }
        }
        for (s, f) in sum.iter_mut().zip(&far) { *s += share * f }
    }
    // how far off the shore is: once down and once up again
    let mut off: Vec<f32> = here.iter().map(|l| if *l == Lies::Land { 0.0 } else { 1e9 }).collect();
    let (one, slant) = (STEP as f32, STEP as f32 * std::f32::consts::SQRT_2);
    for back in [false, true] {
        for k in 0..n * n {
            let k = if back { n * n - 1 - k } else { k };
            let (c, r, d) = (k % n, k / n, if back { 1 } else { -1 });
            for (dc, dr, l) in [(d, 0, one), (0, d, one), (d, d, slant), (-d, d, slant)] {
                let (c, r) = (c + dc, r + dr);
                if c >= 0 && c < n && r >= 0 && r < n { off[k as usize] = off[k as usize].min(off[(r * n + c) as usize] + l) }
            }
        }
    }
    // (a place on land has the most of those beside it, or the water would grow calm at every shore it runs up)
    (0..n * n).flat_map(|k| {
        let (c, r, i) = (k % n, k / n, k as usize);
        let far = if here[i] == Lies::Land { (-1..=1).flat_map(|b| (-1..=1).map(move |a| (c + a, r + b))).filter(|(c, r)| *c >= 0 && *c < n && *r >= 0 && *r < n).map(|(c, r)| sum[(r * n + c) as usize]).fold(0.0, f32::max) } else { sum[i] };
        [(far.max(1.0).log2() / 16.0 * 255.0).round() as u8, (off[i] / FAR as f32 * 255.0).min(255.0) as u8]
    }).collect()
}
#[test]
fn in_the_lee_it_is_calm() {
    // land in the west of a line, and a wind from there
    let mut r = Reach::default();
    r.tick([0.0, 0.0], 0.0, 1, true, |x, _| Some(x > -1000.0));
    let [near, off] = r.at(-900.0, 0.0);
    let [far, _] = r.at(2000.0, 300.0);
    assert!(near < 220.0 && off < 150.0 && (2500.0..3500.0).contains(&far), "{near} {off} {far}");
    // it turns round: now it comes over open sea
    let was = r.stamp;
    r.tick([0.0, 0.0], std::f64::consts::PI, 1, false, |_, _| None);
    assert!(r.stamp > was && r.at(-900.0, 0.0)[0] > 7000.0, "{:?}", r.at(-900.0, 0.0));
}
