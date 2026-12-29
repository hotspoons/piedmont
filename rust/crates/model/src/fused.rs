//! Wheels in a skin that has no parts (`rig/fused.ts`): a vehicle made from a picture is one surface, tyres and arches and
//! sills together. Seen from the side a tyre is the lower half of a circle that touches the ground, with nothing outside
//! it. So the low outer flank is drawn as dots on a sheet, and circles that stand on the ground are laid over it. It is a
//! weaker sign than a part that is round, and nothing found like this is ever called sure.
use crate::{round::Round, shape::*, Pace};
use std::f64::consts::PI;

/// dots along the length
const FINE: usize = 320;
pub struct Fused { pub frame: Frame, pub ground: f64, pub wheels: Vec<Round>, pub score: f64, pub sure: Vec<f64>, pub mid: f64 }

pub async fn fused(pieces: &[Piece], used: &[bool], said: Option<Up>, pace: &Pace) -> Option<Fused> {
    let mut best: Option<Fused> = None;
    for up in UPS.into_iter().filter(|u| said.is_none_or(|s| s == *u)) {
        for f in [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]] {
            if dot(f, up.axis()).abs() > 0.5 { continue }
            if let Some(g) = seen(pieces, used, Frame::new(f, up.axis()), pace).await { if best.as_ref().is_none_or(|b| g.score > b.score + 0.08) { best = Some(g) } }
        }
    }
    best.filter(|b| b.score >= 0.72)
}
struct Sheet { dots: Vec<bool>, w: usize, h: usize, cell: f64 }
impl Sheet {
    /// a dot here, or nearly as good in the next cell
    fn at(&self, x: f64, y: f64) -> f64 {
        let (a, b) = ((x / self.cell).floor() as i64, (y / self.cell).floor() as i64);
        let on = |a: i64, b: i64| a >= 0 && b >= 0 && a < self.w as i64 && b < self.h as i64 && self.dots[b as usize * self.w + a as usize];
        if on(a, b) { return 1.0 }
        if (b - 1..=b + 1).any(|j| (a - 1..=a + 1).any(|i| on(i, j))) { 0.8 } else { 0.0 }
    }
    /// how much of a tyre stands at `x`
    fn mark(&self, x: f64, r: f64) -> f64 {
        let (mut on, mut off) = (0.0, 0.0);
        // the rim from just over the axle down to the ground and up again
        for i in 0..23 {
            let (d, c) = (PI + f64::from(i) / 22.0 * PI).sin_cos();
            on += self.at(x + c * r, r + d * r).max(self.at(x + c * r * 0.975, r + d * r * 0.975) * 0.95);
            // close to the ground there is nothing beside a tyre
            if d < -0.35 && d > -0.93 && [1.12, 1.2, 1.3].iter().any(|k| r + d * r * k > self.cell * 2.0 && self.at(x + c * r * k, r + d * r * k) > 0.0) { off += 1.0 }
        }
        on / 23.0 - off / 12.0 * 0.9
    }
}
async fn seen(pieces: &[Piece], used: &[bool], frame: Frame, pace: &Pace) -> Option<Fused> {
    let (mut b, mut pts) = (NOWHERE, vec![]);
    for (p, _) in pieces.iter().zip(used).filter(|p| *p.1) { for c in p.points.chunks(4096) { for q in c { let v = frame.of(*q); grow(&mut b, v); pts.push(v) } pace.did(c.len()).await } }
    let (lo, hi) = b;
    let ([long, tall, wide], mid) = (sub(hi, lo), (lo[2] + hi[2]) / 2.0);
    // longer than it is wide, and points enough to see a curve
    if !(long > wide * 1.15) || pts.len() < 1000 || tall > long * 1.2 { return None }
    let cell = long / FINE as f64;
    let (w, h) = (FINE + 2, FINE.min((tall * 0.62 / cell).ceil() as usize) + 2);
    let mut sheets = [0, 1].map(|_| Sheet { dots: vec![false; w * h], w, h, cell });
    for c in pts.chunks(4096) {
        for p in c {
            let (z, y) = (p[2] - mid, ((p[1] - lo[1]) / cell).floor() as usize);
            if z.abs() < wide * 0.3 || y >= h { continue }
            sheets[usize::from(z >= 0.0)].dots[y * w + ((p[0] - lo[0]) / cell).floor() as usize] = true
        }
        pace.did(c.len()).await
    }
    let mut best: Option<(Vec<f64>, f64, f64)> = None;
    let mut r = long * 0.045;
    while r <= (long * 0.2).min(tall * 0.55) {
        let mut row = vec![];
        let mut x = r;
        while x <= long - r { let (a, b) = (sheets[0].mark(x, r), sheets[1].mark(x, r)); row.push((x, a.min(b) * 0.7 + a.max(b) * 0.3)); x += cell }
        pace.did(row.len() * 40).await;
        row.sort_by(|a, b| b.1.total_cmp(&a.1));
        let mut xs: Vec<(f64, f64)> = vec![];
        for q in row { if xs.len() >= 5 || q.1 < f64::max(0.6, xs.first().map_or(0.0, |x| x.1) - 0.18) { break } if xs.iter().all(|o| (o.0 - q.0).abs() > r * 1.9) { xs.push(q) } }
        let span = xs.iter().fold(f64::MIN, |a, q| a.max(q.0)) - xs.iter().fold(f64::MAX, |a, q| a.min(q.0));
        if xs.len() >= 2 && span >= long * 0.35 { let score = (xs[0].1 + xs[1].1) / 2.0; if best.as_ref().is_none_or(|b| score > b.2) { best = Some((xs.iter().map(|q| q.0).collect(), r, score)) } }
        r += cell * 0.75
    }
    let (xs, r, score) = best?;
    let mut wheels = vec![];
    for x in xs { for side in [-1.0, 1.0] {
        // how wide: across the foot of the tyre
        let (mut a, mut b, mut low) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY);
        for p in &pts {
            let (z, dx, y) = ((p[2] - mid) * side, p[0] - lo[0] - x, p[1] - lo[1]);
            if z < wide * 0.12 || dx.hypot(y - r) > r * 1.03 || y > r * 0.45 { continue }
            (low, b, a) = (low.min(y), b.max(z), a.min(z))
        }
        pace.did(pts.len()).await;
        // what stands on one side only is not a wheel
        if low > r * 0.25 || !(b > a) { continue }
        let width = (b - a).clamp(r * 0.35, r * 1.1);
        let p = [lo[0] + x, lo[1] + r, mid + side * (b - width / 2.0)];
        wheels.push(Round { at: [0, 1, 2].map(|k| frame.fwd[k] * p[0] + frame.up[k] * p[1] + frame.right[k] * p[2]), axis: frame.right, radius: r, width, round: 0.86, pieces: vec![], node: 0, named: false, left: None, front: None })
    } }
    if wheels.len() < 4 || wheels.len() % 2 > 0 { return None }
    let sure = vec![((0.2 + (score - 0.6) * 0.8).clamp(0.2, 0.55) * 100.0).round() / 100.0; wheels.len()];
    Some(Fused { frame, ground: lo[1], wheels, score, sure, mid })
}
