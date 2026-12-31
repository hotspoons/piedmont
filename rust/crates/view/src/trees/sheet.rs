//! What leaves and bark look like close by, drawn here and not photographed: a sheet of four twigs to a species, as
//! leafatlas.ts of the web game draws them, and a square of bark to a kind of bark (bark.ts). No colours: how light a
//! place is, a leaf's own number, and which way it faces. The colours are in a table of their own, by season.
use piedmont_core::Long;
use super::{grow::Rng, species, Bark, Twig, TwigKind};
use piedmont_engine::files::breath;
use std::f64::consts::PI;

/// Four bytes to a texel, one level after the other from the largest to one texel.
#[derive(Default)]
pub struct Sheet {
    /// light and dark, a leaf's own number, 1 leaf and 0 wood, how much of the texel it covers
    pub main: Vec<u8>,
    /// Which way it faces across and along, and how much light it lets through; half the size of `main`.
    pub aux: Vec<u8>,
    /// share of a card that is leaf
    pub cover: f64,
}
/// texels along the largest level
pub const LEAF: usize = 512;
pub const BARK: usize = 256;
/// drawn at twice the size, without soft edges
const D: usize = LEAF * 2;
const HALF: usize = D / 2;

/// shade, own number, leaf or wood; across, along, how thin; all 0 to 1
type Ink = [f32; 6];
struct Painter { px: f64, ox: f64, oy: f64, cell: [i64; 4], ink: Vec<Ink>, set: Vec<bool> }
type P = [f64; 2];
impl Painter {
    /// draw from here on in one quarter of the sheet, `metres` wide
    fn cell(&mut self, x: usize, y: usize, metres: f64) {
        (self.px, self.ox, self.oy) = (HALF as f64 / metres, (x + HALF / 2) as f64, (y + HALF - 2) as f64);
        self.cell = [x as i64 + 3, y as i64 + 3, (x + HALF) as i64 - 3, (y + HALF) as i64 - 1];
    }
    /// everything within `w / 2` of a line
    fn stroke(&mut self, a: P, b: P, w: f64, mut ink: impl FnMut(&mut Ink, &mut bool)) {
        let (d, r) = ([b[0] - a[0], b[1] - a[1]], w / 2.0);
        let l = (d[0] * d[0] + d[1] * d[1]).max(1e-9);
        let [x0, y0, x1, y1] = self.within(a[0].min(b[0]) - r, a[1].min(b[1]) - r, a[0].max(b[0]) + r, a[1].max(b[1]) + r);
        for y in y0..y1 { for x in x0..x1 {
            let q = [x as f64 + 0.5 - a[0], y as f64 + 0.5 - a[1]];
            let t = ((q[0] * d[0] + q[1] * d[1]) / l).clamp(0.0, 1.0);
            if (q[0] - d[0] * t).powi(2) + (q[1] - d[1] * t).powi(2) <= r * r { let i = y as usize * D + x as usize; ink(&mut self.ink[i], &mut self.set[i]) }
        } }
    }
    fn within(&self, x0: f64, y0: f64, x1: f64, y1: f64) -> [i64; 4] { [(x0.floor() as i64).max(self.cell[0]), (y0.floor() as i64).max(self.cell[1]), (x1.ceil() as i64 + 1).min(self.cell[2]), (y1.ceil() as i64 + 1).min(self.cell[3])] }
    /// through points in metres, y up, from `w0` to `w1` wide
    fn line(&mut self, pts: &[P], w0: f64, w1: f64, shade: f64, own: f64, leaf: bool, thin: f64) {
        let n = pts.len() - 1;
        for i in 0..n {
            let w = ((w0 + (w1 - w0) * i as f64 / n as f64) * self.px).max(1.5);
            let (p, q) = (pts[i], pts[i + 1]);
            let l = (q[0] - p[0]).long(q[1] - p[1]).max(1e-9);
            // round across the stroke: a lit and a dark side
            let one = [shade, own, leaf as u8 as f64, 0.5 + 0.1 * (q[1] - p[1]) / l, 0.5 - 0.1 * (q[0] - p[0]) / l, thin].map(|v| v.clamp(0.0, 1.0) as f32);
            let at = |p: P| [self.ox + p[0] * self.px, self.oy - p[1] * self.px];
            let (a, b) = (at(p), at(q));
            self.stroke(a, b, w, |i, s| { *i = one; *s = true });
        }
    }
    /// A leaf with its foot at `at`, pointing `ang` from straight up; `turn`: 0 face on, 1 edge on.
    #[allow(clippy::too_many_arguments)]
    fn leaf(&mut self, shape: usize, at: P, ang: f64, len: f64, turn: f64, shade: f64, own: f64, bend: f64, veins: bool) {
        let l = len * self.px;
        let (sx, ca, sa) = ((1.0 - turn * 0.75).max(0.28), ang.cos(), ang.sin());
        let (ox, oy) = (self.ox + at[0] * self.px, self.oy - at[1] * self.px);
        // across and along the leaf, in lengths of it, to texels
        let place = |x: f64, y: f64| { let (x, y) = ((x + bend * y * y) * l * sx, -y * l); [ox + ca * x - sa * y, oy + sa * x + ca * y] };
        let o = species::OUTLINES[shape];
        let rounded = species::ROUNDED.contains(&shape);
        for side in [-1.0, 1.0] {
            let mut line: Vec<P> = vec![place(0.0, 0.0)];
            let mut last = [0.0, 0.0];
            for (i, p) in o.iter().enumerate() {
                let p = p.map(|v| v as f64);
                if let (true, Some(q)) = (rounded, o.get(i + 1)) {
                    let to = [(p[0] + q[0] as f64) / 2.0, (p[1] + q[1] as f64) / 2.0];
                    for k in 1..=3 { let t = k as f64 / 3.0; let u = 1.0 - t; let v = [0, 1].map(|c| last[c] * u * u + p[c] * 2.0 * u * t + to[c] * t * t); line.push(place(side * v[0], v[1])) }
                    last = to;
                } else { line.push(place(side * p[0], p[1])); last = p }
            }
            for i in (0..=6).rev() { line.push(place(0.0, i as f64 / 6.0)) }
            // the two halves of a blade fold up from the midrib, so one catches light the other misses
            let s = shade * if side < 0.0 { 0.93 } else { 1.05 };
            let (tx, ty) = (-side * 0.34 + turn * 0.3, 0.12);
            let (nx, ny) = (tx * ca + ty * sa, -tx * sa + ty * ca);
            let one = [0.0, own, 1.0, 0.5 + nx * 0.5, 0.5 + ny * 0.5, 0.86 - turn * 0.2].map(|v: f64| v.clamp(0.0, 1.0) as f32);
            self.fill(&line, |x, y| {
                let along = (((x - ox) * sa - (y - oy) * ca) / l).clamp(0.0, 1.0);
                let k = if along < 0.55 { 0.86 + 0.14 * along / 0.55 } else { 1.0 - 0.05 * (along - 0.55) / 0.45 };
                Ink::from([(s * k).min(1.0) as f32, one[1], one[2], one[3], one[4], one[5]])
            });
        }
        if !veins || l < 14.0 { return }
        let light = (shade * 1.22).min(1.0) as f32;
        let vein = |me: &mut Self, a: P, b: P, w: f64| { let (a, b) = (place(a[0], a[1]), place(b[0], b[1])); me.stroke(a, b, w.max(1.0), |i, s| if *s { i[0] += (light - i[0]) * 0.75; i[5] += (0.42 - i[5]) * 0.8 }) };
        for i in 0..6 { vein(self, [0.0, i as f64 * 0.155], [0.0, (i + 1) as f64 * 0.155], l * 0.013) }
        let palm = species::PALMATE.contains(&shape);
        let n = if palm { 3 } else { 7 };
        for s in [-1.0, 1.0] {
            if palm { vein(self, [0.0, 0.03], [s * 0.38, 0.43], l * 0.013); vein(self, [0.0, 0.03], [s * 0.26, 0.07], l * 0.013) }
            for i in 1..=n {
                let t = if palm { 0.3 + i as f64 * 0.13 } else { 0.08 + i as f64 / (n + 1) as f64 * 0.82 };
                vein(self, [0.0, t], [s * 0.2 * (PI * (t + 0.1).min(0.95)).sin(), t + 0.11], l * 0.006);
            }
        }
    }
    fn fill(&mut self, line: &[P], ink: impl Fn(f64, f64) -> Ink) {
        let b = line.iter().fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |b, p| [b[0].min(p[0]), b[1].min(p[1]), b[2].max(p[0]), b[3].max(p[1])]);
        let [_, y0, _, y1] = self.within(b[0], b[1], b[2], b[3]);
        let mut cuts: Vec<f64> = vec![];
        for y in y0..y1 {
            let c = y as f64 + 0.5;
            cuts.clear();
            for (i, p) in line.iter().enumerate() { let q = line[(i + 1) % line.len()]; if (p[1] <= c) != (q[1] <= c) { cuts.push(p[0] + (c - p[1]) / (q[1] - p[1]) * (q[0] - p[0])) } }
            cuts.sort_by(f64::total_cmp);
            for pair in cuts.chunks_exact(2) {
                // half a texel more to each side: the soft edge the web game's pen has
                for x in ((pair[0] - 0.8).ceil() as i64).max(self.cell[0])..((pair[1] - 0.2).ceil() as i64).min(self.cell[2]) { let i = y as usize * D + x as usize; self.ink[i] = ink(x as f64 + 0.5, c); self.set[i] = true }
            }
        }
    }
}

/// a bending shoot of `n` pieces from (x, y), `a` from straight up
fn shoot(x: f64, y: f64, a: f64, len: f64, curl: f64, rnd: &mut Rng, n: usize) -> Vec<P> {
    let (mut x, mut y, mut a, k) = (x, y, a, n as f64);
    let mut out = vec![[x, y]];
    for _ in 0..n { x += a.sin() * len / k; y += a.cos() * len / k; a += (curl + (rnd.next() - 0.5) * 0.35) / k; out.push([x, y]) }
    out
}
async fn broad(p: &mut Painter, s: &Twig, rnd: &mut Rng) {
    let c = s.card;
    let (a, l) = ((rnd.next() - 0.5) * 0.25, (rnd.next() - 0.5) * 0.7);
    let main = shoot(0.0, 0.0, a, c * 0.74, l, rnd, 9);
    let mut shoots = vec![(main.clone(), 0.0045)];
    for k in 0..8 {
        let at = main[(1 + (k as f64 + rnd.next()).floor() as usize).min(8)];
        let side = if k % 2 == 1 { 1.0 } else { -1.0 };
        let a = side * (1.15 - k as f64 * 0.07 + rnd.next() * 0.3);
        shoots.push((shoot(at[0], at[1], a, c * (0.44 - k as f64 * 0.028), -side * 0.55, rnd, 6), 0.0028));
    }
    for (t, w) in &shoots { let own = rnd.next(); p.line(t, *w, w * 0.5, 0.42, own, false, 0.0) }
    struct L { x: f64, y: f64, a: f64, len: f64, turn: f64, z: f64 }
    let mut leaves: Vec<L> = vec![];
    let (spread, total) = (s.spread * PI / 180.0, (s.count * 2.6).round());
    for i in 0..total as usize {
        let t = &shoots[i % 9].0;
        let n = t.len() - 1;
        let f = 0.16 + 0.84 * (((i / 9) as f64 + rnd.next()) / (total / 9.0).max(1.0));
        let j = ((f * n as f64) as usize).min(n - 1);
        let dir = (t[j + 1][0] - t[j][0]).atan2(t[j + 1][1] - t[j][1]);
        let sides: &[f64] = if s.opposite && f < 0.9 { &[-1.0, 1.0] } else if rnd.next() < 0.5 { &[-1.0] } else { &[1.0] };
        for &sd in sides {
            let mut a = dir + if f > 0.93 { (rnd.next() - 0.5) * 0.5 } else { sd * spread * (0.7 + rnd.next() * 0.6) };
            // a hanging leaf turns its tip toward the ground
            let d = s.droop * (0.4 + rnd.next());
            a += if a.sin() != 0.0 { a.sin().signum() } else { sd } * d;
            leaves.push(L { x: t[j][0], y: t[j][1], a, len: s.leaf * (0.7 + rnd.next() * 0.45), turn: rnd.next() * rnd.next(), z: rnd.next() });
        }
    }
    leaves.sort_by(|a, b| a.z.total_cmp(&b.z));
    let n = leaves.len() as f64;
    for (i, l) in leaves.iter().enumerate() {
        if i % 8 == 7 { breath().await }
        let (lx, ly) = (l.x + l.a.sin() * l.len * 0.16, l.y + l.a.cos() * l.len * 0.16);
        // keep the blade on the card: one that would cross the rim is turned back toward the middle
        let mut a = l.a;
        for _ in 0..4 {
            let (tx, ty) = (lx + a.sin() * l.len, ly + a.cos() * l.len);
            if tx.abs() < c * 0.48 && ty > 0.01 && ty < c * 0.98 { break }
            a *= 0.6;
        }
        let len = l.len.min((c * 0.97 - ly).max(0.02));
        let own = rnd.next();
        p.line(&[[l.x, l.y], [lx, ly]], 0.0015, 0.0012, 0.5, own, false, 0.2);
        let (shade, own, bend) = (0.52 + 0.4 * i as f64 / n + (rnd.next() - 0.5) * 0.1, rnd.next(), (rnd.next() - 0.5) * 0.16);
        p.leaf(s.shape, [lx, ly], a, len, l.turn, shade, own, bend, true);
    }
}
async fn needles(p: &mut Painter, s: &Twig, rnd: &mut Rng) {
    let c = s.card;
    let (a, l) = ((rnd.next() - 0.5) * 0.2, (rnd.next() - 0.5) * 0.4);
    let mut shoots = vec![shoot(0.0, 0.0, a, c * 0.7, l, rnd, 12)];
    // short needles clothe the shoot like a brush, so it takes many shoots to fill the spray
    let short = s.leaf < 0.05;
    let side = if short { 18 } else { 9 };
    for k in 0..side {
        let at = shoots[0][1 + k * 10 / side];
        let sd = if k % 2 == 1 { 1.0 } else { -1.0 };
        let a = sd * (0.75 + rnd.next() * 0.35);
        let one = shoot(at[0], at[1], a, c * (0.46 - 0.3 * k as f64 / side as f64), -sd * 0.6, rnd, 9);
        shoots.push(one);
    }
    for t in &shoots { let own = rnd.next(); p.line(t, 0.008, 0.005, 0.45, own, false, 0.0) }
    // (as many long ones as the web game has run together into one flat leaf at half its size)
    let per = (s.count * if short { 4.0 } else { 1.0 } / shoots.len() as f64).round().max(1.0);
    let spread = s.spread * PI / 180.0;
    for layer in 0..3 { for t in &shoots {
        breath().await;
        let tuft = rnd.next();
        for _ in 0..(per / 3.0).ceil() as usize {
            let f = 0.12 + 0.88 * rnd.next().sqrt();
            let j = ((f * (t.len() - 1) as f64) as usize).min(t.len() - 2);
            let u = f * (t.len() - 1) as f64 - j as f64;
            let (x, y) = (t[j][0] + (t[j + 1][0] - t[j][0]) * u, t[j][1] + (t[j + 1][1] - t[j][1]) * u);
            let dir = (t[j + 1][0] - t[j][0]).atan2(t[j + 1][1] - t[j][1]);
            let a = dir + (rnd.next() - 0.5) * 2.0 * spread;
            let len = s.leaf * (0.65 + rnd.next() * 0.45);
            let pts = shoot(x, y, a, len, (dir - a) * 0.35, rnd, 3);
            let (shade, own) = (0.38 + layer as f64 * 0.2 + rnd.next() * 0.18, (tuft * 2.0 + rnd.next()) / 3.0);
            p.line(&pts, if short { 0.0062 } else { 0.0036 }, if short { 0.0036 } else { 0.0018 }, shade, own, true, 0.4);
        }
    } }
}
/// scale-leaved sprays: red cedar, white cedar, juniper
#[allow(clippy::too_many_arguments)]
fn spray(p: &mut Painter, rnd: &mut Rng, x: f64, y: f64, a: f64, len: f64, w: f64, depth: usize, r: f64) {
    let curl = (rnd.next() - 0.5) * 0.5;
    let pts = shoot(x, y, a, len, curl, rnd, 6);
    let (shade, own) = (0.42 + rnd.next() * 0.4 + (3 - depth) as f64 * 0.05, (r * 2.0 + rnd.next()) / 3.0);
    p.line(&pts, w, w * 0.6, shade, own, depth > 0, 0.25);
    if depth >= 3 { return }
    let n = if depth == 0 { 13 } else { 7 };
    for k in 0..n {
        let f = 0.12 + 0.86 * k as f64 / n as f64;
        let (at, sd) = (pts[((f * 6.0) as usize).min(5)], if k % 2 == 1 { 1.0 } else { -1.0 });
        let a = a + sd * (0.5 + rnd.next() * 0.45);
        let len = len * (0.42 - 0.16 * f) * (0.8 + rnd.next() * 0.4);
        spray(p, rnd, at[0], at[1], a, len, (w * 0.8).max(0.0032), depth + 1, r);
    }
}
/// a fan palm's leaf seen face on: the stalk, then forty-odd pleats, split and drooping at the tips
fn fan(p: &mut Painter, s: &Twig, rnd: &mut Rng) {
    let c = s.card;
    p.line(&[[0.0, 0.0], [0.0, c * 0.4]], 0.022, 0.016, 0.6, 0.5, true, 0.1);
    let n = s.count as usize;
    let mut order: Vec<usize> = (0..n).collect();
    for i in (1..n).rev() { order.swap(i, (rnd.next() * (i + 1) as f64) as usize) }
    for i in order {
        let f = i as f64 / (n - 1) as f64 - 0.5;
        let len = c * (0.57 - 0.32 * f.abs()) * (0.9 + rnd.next() * 0.15);
        let curl = f * 1.1 + (rnd.next() - 0.5) * 0.3;
        let pts = shoot(0.0, c * 0.38, f * 4.1, len, curl, rnd, 6);
        let r = rnd.next();
        let shade = 0.5 + 0.35 * rnd.next();
        p.line(&pts, 0.03, 0.006, shade, r, true, 0.55);
        p.line(&pts, 0.004, 0.002, 0.95, r, true, 0.3);
    }
}
/// a frond with leaflets on both sides: hickory, ash, feather palm
async fn pinnate(p: &mut Painter, s: &Twig, rnd: &mut Rng) {
    let c = s.card;
    let curl = 0.1 * (rnd.next() - 0.5);
    let pts = shoot(0.0, 0.0, 0.0, c * 0.96, curl, rnd, 24);
    for i in 0..s.count as usize {
        breath().await;
        let f = 0.12 + 0.87 * i as f64 / s.count;
        let at = pts[((f * 24.0) as usize).min(23)];
        let len = s.leaf * (PI * (0.16 + f * 0.84).min(1.0)).sin().max(0.0).powf(0.8);
        let r = rnd.next();
        for sd in [-1.0, 1.0] { let (_, shade) = (shoot(0.0, 0.0, 0.0, 1.0, 0.0, rnd, 8), 0.55 + 0.35 * rnd.next()); p.leaf(species::LANCEOLATE, at, sd * (1.25 - f * 0.55), len, 0.0, shade, r, -sd * 0.12, true) }
    }
    p.line(&pts, 0.005, 0.002, 0.6, 0.6, true, 0.2);
}

/// A stalk of corn from the ground to its tassel, its leaves to the left and the right in turn; or the stubs that a harvest leaves.
async fn corn(p: &mut Painter, s: &Twig, rnd: &mut Rng) {
    let h = s.leaf;
    if s.count == 0.0 {
        for i in 0..5 {
            let (x, lean, own) = ((i as f64 - 2.0) * s.card * 0.17 + (rnd.next() - 0.5) * 0.03, (rnd.next() - 0.5) * 0.7, rnd.next());
            let to = h * (0.45 + 0.5 * rnd.next());
            p.line(&[[x, 0.0], [x + lean * to, to]], 0.024, 0.02, 0.5 + 0.3 * rnd.next(), own, true, 0.1);
            // a torn leaf that hangs from it
            let (a, l, k) = (lean + if rnd.next() < 0.5 { -1.9 } else { 1.9 }, h * 0.7, rnd.next() - 0.5);
            let pts = shoot(x + lean * to * 0.6, to * 0.6, a, l, k, rnd, 4);
            p.line(&pts, 0.03, 0.004, 0.45 + 0.35 * rnd.next(), own, true, 0.3);
        }
        return
    }
    let bow = (rnd.next() - 0.5) * 0.12;
    let stalk = shoot(0.0, 0.0, -bow / 2.0, h * 0.9, bow, rnd, 10);
    p.line(&stalk, 0.034, 0.014, 0.5, 0.25, true, 0.1);
    let n = (s.count * (0.5 + 0.5 * (h / 2.4).min(1.0))) as usize;
    for i in 0..n {
        breath().await;
        let f = 0.08 + 0.84 * (i as f64 + 0.4 * rnd.next()) / n as f64;
        let at = stalk[((f * 10.0) as usize).min(9)];
        let sd = if i % 2 == 1 { 1.0 } else { -1.0 };
        // up and out, over in an arch, and down
        let len = h * (0.2 + 0.17 * (PI * (f * 0.9 + 0.1)).sin()) * (0.85 + 0.3 * rnd.next());
        let (a, curl) = (sd * (0.42 + 0.25 * rnd.next()), sd * (1.5 + 0.9 * rnd.next()));
        let pts = shoot(at[0], at[1], a, len, curl, rnd, 9);
        // the lowest are dead first
        let (own, shade) = (if f < 0.24 { 0.8 + 0.2 * rnd.next() } else { 0.12 + 0.36 * rnd.next() }, 0.58 + 0.2 * rnd.next());
        let w = (0.036 * h).min(0.085);
        p.line(&pts, w, w * 0.1, shade, own, true, 0.6);
        p.line(&pts, 0.008, 0.003, (shade * 1.12).min(1.0), own, true, 0.3);
    }
    if h < 1.7 { return }
    // two ears, and the tassel
    for i in 0..2 { let at = stalk[4 + i]; let a = if i == 0 { 0.3 } else { -0.3 }; p.line(&[at, [at[0] + a * 0.22, at[1] + 0.21]], 0.055, 0.03, 0.7, 0.55, true, 0.1); p.line(&[[at[0] + a * 0.22, at[1] + 0.21], [at[0] + a * 0.32, at[1] + 0.27]], 0.02, 0.008, 0.4, 1.0, true, 0.1) }
    for i in 0..7 { let a = (i as f64 - 3.0) * 0.1 + (rnd.next() - 0.5) * 0.08; let pts = shoot(stalk[10][0], stalk[10][1] - 0.04, a, h * (0.075 + 0.035 * rnd.next()), a * 0.8, rnd, 4); p.line(&pts, 0.008, 0.004, 0.62, 0.78, true, 0.2) }
}

/// Long blades from one root, the outer ones over in an arch, some of them dead, and a few that went to seed.
async fn grass(p: &mut Painter, s: &Twig, rnd: &mut Rng) {
    let n = s.count as usize;
    for i in 0..n {
        if i % 8 == 7 { breath().await }
        let sd = if i % 2 == 1 { 1.0 } else { -1.0 };
        let out = rnd.next();
        let (a, len, curl) = (sd * out * 0.62, s.leaf * (0.45 + 0.55 * rnd.next()), sd * (0.25 + 1.3 * out * rnd.next()));
        let pts = shoot((rnd.next() - 0.5) * 0.05, 0.0, a, len, curl, rnd, 8);
        let own = if rnd.next() < 0.22 { 0.8 + 0.2 * rnd.next() } else { 0.55 * rnd.next() };
        p.line(&pts, 0.0062, 0.0012, 0.42 + 0.5 * i as f64 / n as f64, own, true, 0.6);
        if rnd.next() < 0.12 { let e = pts[8]; let d = pts[8][0] - pts[7][0]; p.line(&[e, [e[0] + d, e[1] + 0.05]], 0.011, 0.004, 0.8, 1.0, true, 0.4) }
    }
}

fn coverage(a: &[u8], scale: f64) -> f64 { a.chunks_exact(4).filter(|p| p[3] as f64 * scale >= 128.0).count() as f64 / (a.len() / 4) as f64 }
/// Smaller and smaller, each half of the last. An average lets thin leaves fade away and a crown go bald with distance,
/// so at each size the cover is raised until as much of it shows as at the first (Castano, "Computing alpha mipmaps").
async fn smaller(mut main: Vec<u8>, mut aux: Vec<u8>, size: usize) -> (Vec<u8>, Vec<u8>) {
    let want = coverage(&main, 1.0);
    let (mut all, mut other) = (main.clone(), vec![]);
    let mut s = size;
    while s > 1 {
        breath().await;
        let n = s / 2;
        let (mut m2, mut a2) = (vec![0u8; n * n * 4], vec![0u8; n * n * 4]);
        for y in 0..n { for x in 0..n {
            let (mut w, mut al, mut cm, mut ca) = (0.0f32, 0.0f32, [0.0f32; 3], [0.0f32; 4]);
            for i in [(2 * y * s + 2 * x) * 4, (2 * y * s + 2 * x + 1) * 4, ((2 * y + 1) * s + 2 * x) * 4, ((2 * y + 1) * s + 2 * x + 1) * 4] {
                let k = main[i + 3] as f32 + 0.5;
                w += k;
                al += main[i + 3] as f32;
                for c in 0..3 { cm[c] += main[i + c] as f32 * k }
                for c in 0..4 { ca[c] += aux[i + c] as f32 * k }
            }
            let o = (y * n + x) * 4;
            for c in 0..3 { m2[o + c] = (cm[c] / w) as u8 }
            for c in 0..4 { a2[o + c] = (ca[c] / w) as u8 }
            m2[o + 3] = (al / 4.0) as u8;
        } }
        let mut up = m2.clone();
        if n >= 4 {
            let (mut lo, mut hi) = (0.5, 8.0);
            for _ in 0..10 { let mid = (lo + hi) / 2.0; if coverage(&m2, mid) < want { lo = mid } else { hi = mid } }
            for p in up.chunks_exact_mut(4) { p[3] = (p[3] as f64 * (lo + hi) / 2.0).min(255.0) as u8 }
        }
        all.extend(up);
        other.extend(&a2);
        (main, aux, s) = (m2, a2, n);
    }
    (all, other)
}

pub async fn leaves(t: &Twig) -> Sheet {
    let mut p = Painter { px: 1.0, ox: 0.0, oy: 0.0, cell: [0; 4], ink: vec![[0.0; 6]; D * D], set: vec![false; D * D] };
    for k in 0..4 {
        let mut rnd = Rng(7919 + k as u32 * 104729);
        p.cell((k % 2) * HALF, if k < 2 { HALF } else { 0 }, t.card);
        match t.kind {
            TwigKind::Broad => broad(&mut p, t, &mut rnd).await,
            TwigKind::Needles => needles(&mut p, t, &mut rnd).await,
            TwigKind::Scales => for k in 0..3 { let (x, a, r) = ((rnd.next() - 0.5) * 0.04, (k as f64 - 1.0) * 0.42 + (rnd.next() - 0.5) * 0.2, rnd.next()); spray(&mut p, &mut rnd, x, 0.0, a, t.card * 0.86, 0.005, 0, r); breath().await },
            TwigKind::Fan => fan(&mut p, t, &mut rnd),
            TwigKind::Pinnate => pinnate(&mut p, t, &mut rnd).await,
            TwigKind::Corn => corn(&mut p, t, &mut rnd).await,
            TwigKind::Grass => grass(&mut p, t, &mut rnd).await,
        }
        breath().await;
    }
    // four drawn dots to a texel, the bottom row first, so that v runs up the twig
    let (mut main, mut aux, mut seen) = (vec![0u8; LEAF * LEAF * 4], vec![0u8; LEAF * LEAF * 4], vec![false; LEAF * LEAF]);
    for y in 0..LEAF {
        if y % 64 == 63 { breath().await }
        for x in 0..LEAF {
            let from = (LEAF - 1 - y) * 2 * D + x * 2;
            let (mut n, mut sum) = (0.0f32, [0.0f32; 6]);
            for i in [from, from + 1, from + D, from + D + 1] { if p.set[i] { n += 1.0; for c in 0..6 { sum[c] += p.ink[i][c] } } }
            if n == 0.0 { continue }
            let (i, v) = (y * LEAF + x, sum.map(|v| (v / n * 255.0 + 0.5) as u8));
            main[i * 4..i * 4 + 4].copy_from_slice(&[v[0], v[1], v[2], (n * 63.75) as u8]);
            aux[i * 4..i * 4 + 4].copy_from_slice(&[v[3], v[4], v[5], 255]);
            seen[i] = true;
        }
    }
    drop(p);
    // what lies beside a leaf has its colour, though nothing covers it, so that its edge is never black
    let mut front: Vec<usize> = (0..seen.len()).filter(|i| seen[*i]).collect();
    for _ in 0..8 {
        breath().await;
        let mut next = vec![];
        for &i in &front {
            let (x, y) = (i % LEAF, i / LEAF);
            for (nx, ny) in [(x + 1, y), (x.wrapping_sub(1), y), (x, y + 1), (x, y.wrapping_sub(1))] {
                if nx >= LEAF || ny >= LEAF { continue }
                let j = ny * LEAF + nx;
                if std::mem::replace(&mut seen[j], true) { continue }
                for c in 0..3 { main[j * 4 + c] = main[i * 4 + c]; aux[j * 4 + c] = aux[i * 4 + c] }
                next.push(j);
            }
        }
        front = next;
    }
    let cover = coverage(&main, 1.0);
    let (main, aux) = smaller(main, aux, LEAF).await;
    Sheet { main, aux, cover }
}

fn hash(i: i64, j: i64, s: i64) -> f64 {
    let n = (i as i32).wrapping_mul(374761393) ^ (j as i32).wrapping_mul(668265263) ^ (s as i32).wrapping_mul(1274126177);
    let n = ((n ^ ((n as u32) >> 13) as i32).wrapping_mul(1103515245)) as u32;
    (n ^ (n >> 16)) as f64 / 4294967296.0
}
fn ss(a: f64, b: f64, x: f64) -> f64 { let t = ((x - a) / (b - a)).clamp(0.0, 1.0); t * t * (3.0 - 2.0 * t) }
/// noise that comes again every (nx, ny) cells
fn noise(u: f64, v: f64, nx: i64, ny: i64, s: i64) -> f64 {
    let (x, y) = (u * nx as f64, v * ny as f64);
    let (ix, iy) = (x.floor(), y.floor());
    let k = |f: f64| f * f * (3.0 - 2.0 * f);
    let (ux, uy) = (k(x - ix), k(y - iy));
    let h = |i: i64, j: i64| hash((ix as i64 + i).rem_euclid(nx), (iy as i64 + j).rem_euclid(ny), s);
    (h(0, 0) * (1.0 - ux) + h(1, 0) * ux) * (1.0 - uy) + (h(0, 1) * (1.0 - ux) + h(1, 1) * ux) * uy
}
fn fbm(u: f64, v: f64, nx: i64, ny: i64, s: i64) -> f64 { noise(u, v, nx, ny, s) * 0.5 + noise(u, v, nx * 2, ny * 2, s + 1) * 0.27 + noise(u, v, nx * 4, ny * 4, s + 2) * 0.15 + noise(u, v, nx * 8, ny * 8, s + 3) * 0.08 }
/// how far the nearest crack between cells is, and the cell's own number
fn cells(u: f64, v: f64, nx: i64, ny: i64, s: i64) -> (f64, f64) {
    let (x, y) = (u * nx as f64, v * ny as f64);
    let (ix, iy) = (x.floor() as i64, y.floor() as i64);
    let (mut d1, mut d2, mut id) = (9.0, 9.0, 0.0);
    for j in -1..=1 { for i in -1..=1 {
        let (cx, cy) = ((ix + i).rem_euclid(nx), (iy + j).rem_euclid(ny));
        let d = (x - (ix + i) as f64 - 0.12 - 0.76 * hash(cx, cy, s)).long(y - (iy + j) as f64 - 0.12 - 0.76 * hash(cx, cy, s + 9));
        if d < d1 { (d2, d1, id) = (d1, d, hash(cx, cy, s + 5)) } else if d < d2 { d2 = d }
    } }
    (d2 - d1, id)
}
/// how high the bark stands and which of its two colours it has, both 0 to 1
fn skin(k: Bark, u: f64, v: f64) -> (f64, f64) {
    let wob = fbm(u, v, 5, 4, 3) - 0.5;
    let grain = fbm(u, v, 24, 12, 21);
    let line = |n: f64| (n - 0.5).abs() * 2.0;
    match k {
        Bark::Furrowed => {
            let w = v + wob * 0.12;
            let ridge = ss(0.02, 0.5, line(noise(u + wob * 0.07, w, 20, 5, 31))) * 0.72 + ss(0.0, 0.45, line(noise(u - wob * 0.06, w, 33, 9, 32))) * 0.28;
            let cross = ss(0.0, 0.1, (noise(u + wob * 0.1, v, 26, 22, 33) - 0.5).abs());
            (0.2 + ridge * (0.56 + 0.1 * cross) + grain * 0.3, fbm(u, v, 6, 5, 34))
        }
        Bark::Shallow => {
            let w = v + wob * 0.2;
            let (a, c, old) = (line(noise(u + wob * 0.05, w, 17, 3, 41)), line(noise(u - wob * 0.05, w, 41, 9, 42)), ss(0.34, 0.6, fbm(u, v, 4, 3, 43)));
            (0.64 - (1.0 - ss(0.0, 0.4, a)) * (0.1 + 0.16 * old) - (1.0 - ss(0.0, 0.4, c)) * 0.12 * old + (grain - 0.5) * 0.42 + (fbm(u, v, 6, 5, 45) - 0.5) * 0.25, fbm(u, v, 5, 4, 44))
        }
        Bark::Blocky => { let (e, id) = cells(u + wob * 0.07, v + wob * 0.07, 12, 9, 1); (ss(0.0, 0.34, e) * (0.62 + 0.2 * id) + grain * 0.28, id) }
        Bark::Plated => {
            let (e, id) = cells(u + wob * 0.12, v + wob * 0.12, 6, 4, 2);
            // each plate is a stack of flakes
            let flake = (fbm(u + id, v, 9, 9, 6) * 7.0).floor() / 7.0;
            (0.1 + ss(0.02, 0.24, e) * (0.4 + 0.32 * flake) + grain * 0.18, (flake * 0.8 + id * 0.3).min(1.0))
        }
        Bark::Stringy => { let (e, id) = cells(u + wob * 0.05, v + wob * 0.3, 20, 2, 4); (ss(0.0, 0.4, e) * (0.55 + 0.3 * id) + noise(u + wob * 0.04, v, 90, 5, 12) * 0.25, id) }
        Bark::Mottled => { let a = fbm(u + wob * 0.2, v + wob * 0.2, 5, 4, 14); let step = ss(0.44, 0.46, a) * 0.45 + ss(0.56, 0.575, a) * 0.4; (0.4 + step * 0.35 + grain * 0.12, 1.0 - step) }
        Bark::Lenticel => { let line = ss(0.72, 0.8, noise(u, v, 9, 70, 15)) * ss(0.4, 0.6, noise(u, v, 11, 20, 16)); (0.72 - line * 0.5 + grain * 0.12, 1.0 - line) }
        Bark::Ringed => { let y = (v * 11.0 + wob * 0.25).rem_euclid(1.0); (0.35 + 0.45 * ss(0.02, 0.2, y) * (1.0 - 0.35 * y) + noise(u + wob * 0.03, v, 80, 12, 17) * 0.22, noise(u, v, 7, 11, 18)) }
        Bark::Smooth => {
            // faint wrinkles and pale blotches; old branch scars; lichen in islands; rain running down
            let wr = (noise(u, v + wob * 0.1, 5, 34, 19) - 0.5).abs();
            let (e, id) = cells(u, v, 3, 4, 23);
            let scar = if id > 0.6 { ss(0.55, 0.9, e) } else { 0.0 };
            (0.56 + ss(0.0, 0.09, wr) * 0.05 + grain * 0.2 + ss(0.52, 0.6, fbm(u + wob * 0.15, v, 7, 7, 24)) * 0.16 + (fbm(u + wob * 0.03, v, 14, 2, 25) - 0.5) * 0.3 - scar * 0.22, fbm(u, v, 4, 5, 20))
        }
    }
}
/// Light and dark, which of its two colours, and which way it faces across and along; one level after the other.
pub async fn bark(k: Bark) -> Vec<u8> {
    let n = BARK;
    let relief = match k { Bark::Furrowed => 4.6, Bark::Blocky | Bark::Plated => 4.5, Bark::Smooth => 0.9, Bark::Shallow => 3.0, Bark::Mottled => 1.6, Bark::Stringy | Bark::Ringed => 3.6, Bark::Lenticel => 1.4 } * n as f64 / 512.0;
    let mut h = vec![(0.0, 0.0); n * n];
    for y in 0..n { if y % 4 == 3 { breath().await } for x in 0..n { h[y * n + x] = skin(k, x as f64 / n as f64, y as f64 / n as f64) } }
    let at = |x: usize, y: usize| h[(y % n) * n + x % n].0;
    let mut out: Vec<u8> = vec![];
    for y in 0..n { for x in 0..n {
        let (dx, dy) = ((at(x + 1, y) - at(x + n - 1, y)) * relief, (at(x, y + 1) - at(x, y + n - 1)) * relief);
        let l = 1.0 / (dx * dx + dy * dy + 1.0).sqrt();
        out.extend([255.0 * (0.12 + at(x, y) * 0.86), h[y * n + x].1 * 255.0, 127.5 - dx * l * 127.0, 127.5 - dy * l * 127.0].map(|v| v as u8));
    } }
    let (mut from, mut s) = (0, n);
    while s > 1 {
        let m = s / 2;
        for y in 0..m { for x in 0..m { for c in 0..4 {
            let t = |x: usize, y: usize| out[from + (y * s + x) * 4 + c] as u32;
            let v = (t(2 * x, 2 * y) + t(2 * x + 1, 2 * y) + t(2 * x, 2 * y + 1) + t(2 * x + 1, 2 * y + 1) + 2) / 4;
            out.push(v as u8);
        } } }
        (from, s) = (from + s * s * 4, m);
    }
    out
}
