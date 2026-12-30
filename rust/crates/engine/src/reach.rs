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
/// how often the currents are gone over until they lie as they should
const SWEEPS: usize = 60;
/// what is taken for a place outside, m; and the most that is told apart
pub const OPEN: f64 = 4000.0;
const MOST: f64 = 60_000.0;
/// how far from the shore is told, m, at most
pub const FAR: f64 = 255.0;

#[derive(Clone, Copy, PartialEq)]
enum Lies { Land, Sea, Unknown }
/// the fastest a current is told, m/s
pub const FAST: f64 = 0.8;
/// `dots`: four to a place, row by row from north to south: a sixteenth of the logarithm of how far the wind has come, metres to the shore, and the current, east and south, 128 none
#[derive(Clone)]
pub struct Reach { pub corner: [f64; 2], pub dots: Arc<Vec<u8>>, pub stamp: u64, here: Vec<Lies>, new: Vec<Lies>, runs: Vec<[f32; 2]>, /** the current of what is new, while it settles */ flow: Option<Flow>, goal: [f64; 2], way: f64, ground: usize }
impl Default for Reach { fn default() -> Self { Reach { corner: [0.0; 2], dots: Arc::default(), stamp: 0, here: vec![], new: vec![], runs: vec![], flow: None, goal: [f64::MAX; 2], way: 0.0, ground: 0 } } }
impl Reach {
    /// `way`: where the waves run to, rad from east to south; `sea`: is there sea at a place? none: nobody knows yet; `ground`: another number when more of the ground is known; `all`: at once
    pub fn tick(&mut self, eye: [f64; 2], way: f64, ground: usize, all: bool, sea: impl Fn(f64, f64) -> Option<bool>) {
        let half = SIDE as f64 / 2.0 * STEP;
        let gone = |c: [f64; 2]| (c[0] + half - eye[0]).abs().max((c[1] + half - eye[1]).abs()) > GONE;
        let done = self.new.len() == SIDE * SIDE || self.goal[0] == f64::MAX;
        if gone(self.goal) || done && ground != self.ground { (self.goal, self.ground) = (eye.map(|v| ((v - half) / STEP).round() * STEP), ground); self.new.clear(); self.flow = None }
        let from = self.new.len();
        for i in from..if all { SIDE * SIDE } else { (from + AT_ONCE).min(SIDE * SIDE) } {
            let (c, r) = ((i % SIDE) as f64, (i / SIDE) as f64);
            self.new.push(match sea(self.goal[0] + c * STEP, self.goal[1] + r * STEP) { Some(true) => Lies::Sea, Some(false) => Lies::Land, None => Lies::Unknown });
        }
        let full = from < SIDE * SIDE && self.new.len() == SIDE * SIDE;
        // (all of it in one picture would be felt)
        if full { self.flow = Some(Flow::new(&self.new)) } else if let Some(f) = &mut self.flow { f.settle(SWEEPS / 10) }
        if all { if let Some(f) = &mut self.flow { f.settle(SWEEPS) } }
        let ready = self.flow.as_ref().is_some_and(|f| f.done >= SWEEPS);
        if ready { self.runs = self.flow.take().unwrap().told(&self.new); self.here.clone_from(&self.new); self.corner = self.goal }
        if ready || !self.here.is_empty() && (way - self.way).abs() > 1e-6 { self.way = way; self.dots = Arc::new(blown(&self.here, way, &self.runs)); self.stamp += 1 }
    }
    /// how far the wind has come at a place, m, and how far off the shore is, as the shaders read it: the four places round it
    pub fn at(&self, x: f64, z: f64) -> [f64; 2] {
        if self.dots.is_empty() { return [OPEN, FAR] }
        let p = [(x - self.corner[0]) / STEP, (z - self.corner[1]) / STEP].map(|v| v.clamp(0.0, (SIDE - 1) as f64));
        let i = p.map(|v| (v as usize).min(SIDE - 2));
        let f = [p[0] - i[0] as f64, p[1] - i[1] as f64];
        let d = |c: usize, r: usize, k: usize| f64::from(self.dots[((i[1] + r) * SIDE + i[0] + c) * 4 + k]) / 255.0;
        let [far, off] = [0, 1].map(|k| (d(0, 0, k) * (1.0 - f[0]) + d(1, 0, k) * f[0]) * (1.0 - f[1]) + (d(0, 1, k) * (1.0 - f[0]) + d(1, 1, k) * f[0]) * f[1]);
        [(far * 16.0).exp2(), off * FAR]
    }
    /// The current there, m/s east and south. It is a GUESS: nobody measured it. It goes along the middle of a tidal river toward open water, as the ebb does, as fast as
    /// its width suggests, and slower at its banks; in open water there is none.
    pub fn current(&self, x: f64, z: f64) -> [f64; 2] {
        if self.runs.is_empty() { return [0.0; 2] }
        let p = [(x - self.corner[0]) / STEP, (z - self.corner[1]) / STEP];
        if p.iter().any(|v| *v < 0.0 || *v > (SIDE - 1) as f64) { return [0.0; 2] }
        let i = p.map(|v| (v as usize).min(SIDE - 2));
        let f = [p[0] - i[0] as f64, p[1] - i[1] as f64];
        let d = |c: usize, r: usize, k: usize| f64::from(self.runs[(i[1] + r) * SIDE + i[0] + c][k]);
        [0, 1].map(|k| (d(0, 0, k) * (1.0 - f[0]) + d(1, 0, k) * f[0]) * (1.0 - f[1]) + (d(0, 1, k) * (1.0 - f[0]) + d(1, 1, k) * f[0]) * f[1])
    }
}
/// how far the shore is from each place, m
fn to_shore(here: &[Lies]) -> Vec<f32> {
    let n = SIDE as i64;
    // once down and once up again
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
    off
}
/// `Reach::current` of every place: from each the way down the river's middle to open water, or where there is none in sight to where the river leaves the
/// square at its widest, made even by what is beside it
#[derive(Clone)]
struct Flow { off: Vec<f32>, level: Vec<f32>, /** the places it goes through, and those beside each */ open: Vec<(usize, [usize; 4])>, done: usize }
/// half as wide as this, m, it is open water, and the current ends before that
const OPENS: f32 = 800.0;
impl Flow {
    fn new(here: &[Lies]) -> Flow {
        let n = SIDE as i64;
        let sea = |i: usize| here[i] == Lies::Sea;
        let off = to_shore(here);
        let beside = |i: usize, far: i64| { let (c, r) = (i as i64 % n, i as i64 / n); (-far..=far).flat_map(move |b| (-far..=far).map(move |a| (c + a, r + b))).filter(move |(a, b)| *a >= 0 && *a < n && *b >= 0 && *b < n).map(move |(a, b)| (b * n + a) as usize) };
        let edge = |i: usize| { let (c, r) = (i as i64 % n, i as i64 / n); c == 0 || r == 0 || c == n - 1 || r == n - 1 };
        let mut far = vec![f32::MAX; here.len()];
        // (in thousandths, for a heap wants whole numbers)
        let mut heap = std::collections::BinaryHeap::new();
        for i in 0..here.len() { if sea(i) && off[i] < 1e8 && off[i] >= OPENS { far[i] = 0.0; heap.push((std::cmp::Reverse(0u64), i)) } }
        for _ in 0..16 {
            while let Some((std::cmp::Reverse(d), i)) = heap.pop() {
                if d as f32 / 1000.0 > far[i] + 0.01 { continue }
                for j in beside(i, 1) {
                    if j == i || !sea(j) { continue }
                    let l = if (j as i64 - i as i64).abs() == 1 || (j as i64 - i as i64).abs() == n { 1.0 } else { 1.414 };
                    let d = far[i] + l;
                    if d < far[j] - 0.01 { far[j] = d; heap.push((std::cmp::Reverse((d * 1000.0) as u64), j)) }
                }
            }
            // what comes to no open water here
            let Some(best) = (0..here.len()).filter(|i| edge(*i) && sea(*i) && far[*i] == f32::MAX).max_by(|a, b| off[*a].total_cmp(&off[*b])) else { break };
            for j in beside(best, 8) { if !edge(j) || !sea(j) || far[j] < f32::MAX { continue } far[j] = 0.0; heap.push((std::cmp::Reverse(0), j)) }
        }
        // What is so far from the open by steps of a square has kinks and leans on the banks. Let it settle as a level of water would, through which none goes into a bank,
        // and its slope is the way
        let is = |c: i64, r: i64| c >= 0 && r >= 0 && c < n && r < n && far[(r * n + c) as usize] < f32::MAX;
        let open: Vec<(usize, [usize; 4])> = (0..here.len()).filter(|i| far[*i] > 0.0 && far[*i] < f32::MAX).map(|i| {
            let (c, r) = (i as i64 % n, i as i64 / n);
            // (no water there: as high as here)
            (i, [(c - 1, r), (c + 1, r), (c, r - 1), (c, r + 1)].map(|(a, b)| if is(a, b) { (b * n + a) as usize } else { i }))
        }).collect();
        Flow { off, level: far, open, done: 0 }
    }
    fn settle(&mut self, times: usize) {
        let level = &mut self.level;
        for _ in 0..times {
            for (i, by) in &self.open { level[*i] = 0.25 * by.iter().map(|j| level[*j]).sum::<f32>() }
            for (i, by) in self.open.iter().rev() { level[*i] = 0.25 * by.iter().map(|j| level[*j]).sum::<f32>() }
        }
        self.done += times;
    }
    fn told(self, here: &[Lies]) -> Vec<[f32; 2]> {
        let (n, Flow { off, level, open, .. }) = (SIDE as i64, self);
        let sea = |i: usize| here[i] == Lies::Sea;
        let mut way = vec![[0f32; 2]; here.len()];
        for (i, by) in &open { let g = [level[by[0]] - level[by[1]], level[by[2]] - level[by[3]]]; let l = g[0].hypot(g[1]); if l > 1e-4 { way[*i] = [g[0] / l, g[1] / l] } }
        // half as wide as it is there: the most that any place near is off the shore
        let most = |v: &[f32], by: i64| -> Vec<f32> { (0..here.len() as i64).map(|i| (-6..=6).filter_map(|k| { let (c, r) = if by == 1 { (i % n + k, i / n) } else { (i % n, i / n + k) }; (c >= 0 && c < n && r >= 0 && r < n).then(|| v[(r * n + c) as usize]) }).fold(0.0, f32::max)).collect() };
        let wet: Vec<f32> = off.iter().enumerate().map(|(i, o)| if sea(i) { o.min(2.0 * OPENS) } else { 0.0 }).collect();
        let half = most(&most(&wet, 1), n);
        (0..here.len()).map(|i| {
            if !sea(i) { return [0.0; 2] }
            let (w, open) = (half[i].max(1.0), ((half[i] - 0.5 * OPENS) / (0.5 * OPENS)).clamp(0.0, 1.0));
            let slow = 1.0 - (off[i] / w).min(1.0);
            way[i].map(|v| v * 0.4 * (w / 60.0).min(1.0) * (1.0 - open * open * (3.0 - 2.0 * open)) * (1.0 - slow * slow))
        }).collect()
    }
}
fn blown(here: &[Lies], way: f64, runs: &[[f32; 2]]) -> Vec<u8> {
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
    let off = to_shore(here);
    // (a place on land has the most of those beside it, or the water would grow calm at every shore it runs up)
    (0..n * n).flat_map(|k| {
        let (c, r, i) = (k % n, k / n, k as usize);
        let far = if here[i] == Lies::Land { (-1..=1).flat_map(|b| (-1..=1).map(move |a| (c + a, r + b))).filter(|(c, r)| *c >= 0 && *c < n && *r >= 0 && *r < n).map(|(c, r)| sum[(r * n + c) as usize]).fold(0.0, f32::max) } else { sum[i] };
        let [x, z] = runs.get(i).copied().unwrap_or_default().map(|v| (v / FAST as f32 * 127.0 + 128.0).round() as u8);
        [(far.max(1.0).log2() / 16.0 * 255.0).round() as u8, (off[i] / FAR as f32 * 255.0).min(255.0) as u8, x, z]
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
/// a creek that bends into a bay runs along itself and into it, slower at its banks; the bay stands
#[test]
fn a_river_runs_to_the_open() {
    let mut r = Reach::default();
    // north to south, then east; the bay is in the east
    r.tick([0.0, 0.0], 0.0, 1, true, |x, z| Some(x > 1000.0 || (x + 1500.0).abs() < 100.0 && z < 100.0 || z.abs() < 100.0 && x > -1600.0));
    let (down, over, bay, bank) = (r.current(-1500.0, -1500.0), r.current(-500.0, 0.0), r.current(2700.0, 0.0), r.current(-1420.0, -1500.0));
    assert!(down[1] > 0.2 && down[0].abs() < 0.1, "{down:?}");
    assert!(over[0] > 0.2 && over[1].abs() < 0.1, "{over:?}");
    assert!(bay[0].hypot(bay[1]) < 0.05 && bank[1] < down[1], "{bay:?} {bank:?}");
}
