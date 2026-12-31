//! Car parks, trails and railways as the renderer's corners (`world/parking.ts`, `world/trail.ts`): asphalt that lies on
//! its ground from rim to rim, bays, planted islands and wheel stops; a trodden or a gravelled way; and a track on its bed.
use crate::{figures::models, props::put, street::{own, Streets, DRIVE, EDGE, LAID, LINE, PAINT, ROAD, STEEL}};
use piedmont_core::Long;
use piedmont_engine::{bridge::{stations, On}, files::breath, lots::{Bay, Lot, Mark, DEEP, WIDE}, plan::{area, ears, Road}};
use std::collections::{HashMap, HashSet};

type P = [f64; 2];
/// m: a lot is straight between points so far apart, and everything on it lies on those same planes
const CELL: f64 = 4.0;
const LIFT: f64 = 0.028;
const UP: [f64; 3] = [0.0, 1.0, 0.0];
/// a colour of light, as `LAID` and `PAINT` have it
fn hue(c: [f64; 3]) -> [u8; 3] { c.map(|v| (v.sqrt() * 255.0).round() as u8) }
const BLUE: [f64; 3] = [0.02, 0.09, 0.3];
const WHITE: [f64; 3] = [0.62, 0.62, 0.6];
const MULCH: [f64; 3] = [0.085, 0.055, 0.035];
const EARTH: [f64; 3] = [0.2, 0.128, 0.068];
const GRAVEL: [f64; 3] = [0.3, 0.27, 0.225];
const BALLAST: [f64; 3] = [0.159, 0.144, 0.125];

/// a lot's own surface
struct Flat<'a> { lot: &'a Lot, bare: HashMap<(i32, i32), Option<f64>>, knots: HashMap<(i32, i32), Option<f64>> }
impl Flat<'_> {
    fn bare(&mut self, s: &Streets, i: i32, k: i32) -> Option<f64> { *self.bare.entry((i, k)).or_insert_with(|| s.high([f64::from(i) * CELL, f64::from(k) * CELL])) }
    /// Whoever laid it graded it: where the ground breaks from one plane to the next the lot goes round, and with it every line on it. No further from the ground than a tyre gives, and not at its rims.
    fn knot(&mut self, s: &Streets, i: i32, k: i32) -> Option<f64> {
        const GIVE: f64 = 0.045;
        if let Some(y) = self.knots.get(&(i, k)) { return *y }
        let mut y = self.bare(s, i, k);
        if let Some(own) = y.filter(|_| [(2, 0), (-2, 0), (0, 2), (0, -2)].iter().all(|(a, b)| self.lot.has(f64::from(i + a) * CELL, f64::from(k + b) * CELL))) {
            let part = [1.0, 6.0, 15.0, 20.0, 15.0, 6.0, 1.0];
            let (mut sum, mut all) = (0.0, 0.0);
            for a in 0..7 { for b in 0..7 { if let Some(v) = self.bare(s, i + a - 3, k + b - 3) { let w = part[a as usize] * part[b as usize]; sum += v * w; all += w } } }
            y = Some(own + (sum / all - own).clamp(-GIVE, GIVE));
        }
        self.knots.insert((i, k), y);
        y
    }
    fn at(&mut self, s: &Streets, p: P) -> Option<f64> {
        let (u, v) = (p[0] / CELL, p[1] / CELL);
        let (i, k) = (u.floor(), v.floor());
        let (u, v, i, k) = (u - i, v - k, i as i32, k as i32);
        let (b, c) = (self.knot(s, i + 1, k)?, self.knot(s, i, k + 1)?);
        Some(LIFT + if u + v <= 1.0 { let a = self.knot(s, i, k)?; a + (b - a) * u + (c - a) * v } else { let d = self.knot(s, i + 1, k + 1)?; d + (c - d) * (1.0 - u) + (b - d) * (1.0 - v) })
    }
}
/// what of a convex piece is on the left of a line, or on it
fn cut(of: &[P], a: P, b: P) -> Vec<P> {
    let side = |p: P| (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    let mut out = Vec::with_capacity(of.len() + 1);
    for i in 0..of.len() {
        let (p, q) = (of[i], of[(i + 1) % of.len()]);
        let (s, t) = (side(p), side(q));
        if s >= 0.0 { out.push(p) }
        if (s > 0.0 && t < 0.0) || (s < 0.0 && t > 0.0) { let k = s / (s - t); out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]) }
    }
    out
}
/// one ring out of a ring and its holes: a cut goes to each from the nearest corner that sees it
fn joined(l: &Lot) -> Vec<P> {
    let mut ring = l.ring.clone();
    if area(&ring) < 0.0 { ring.reverse() }
    let mut holes: Vec<Vec<P>> = l.holes.iter().map(|h| { let mut h = h.clone(); if area(&h) > 0.0 { h.reverse() } h }).collect();
    let east = |h: &Vec<P>| h.iter().map(|p| p[0]).fold(f64::MIN, f64::max);
    holes.sort_by(|a, b| east(b).total_cmp(&east(a)));
    for n in 0..holes.len() {
        let h = &holes[n];
        let from = (0..h.len()).max_by(|a, b| h[*a][0].total_cmp(&h[*b][0])).unwrap();
        let p = h[from];
        let cross = |a: P, b: P, c: P| (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        let meets = |q: P, r: &[P]| (0..r.len()).any(|i| { let (a, b) = (r[i], r[(i + 1) % r.len()]); a != p && b != p && a != q && b != q && cross(p, q, a) * cross(p, q, b) < 0.0 && cross(a, b, p) * cross(a, b, q) < 0.0 });
        let mut order: Vec<usize> = (0..ring.len()).collect();
        order.sort_by(|a, b| { let d = |i: usize| (ring[i][0] - p[0]).long(ring[i][1] - p[1]); d(*a).total_cmp(&d(*b)) });
        let Some(to) = order.into_iter().find(|i| !meets(ring[*i], &ring) && !holes[n..].iter().any(|h| meets(ring[*i], h))) else { continue };
        let mut new = ring[..=to].to_vec();
        new.extend((0..=h.len()).map(|k| h[(from + k) % h.len()]));
        new.extend_from_slice(&ring[to..]);
        ring = new;
    }
    ring
}

impl Streets<'_> {
    pub(crate) async fn lot(&mut self, l: &Lot) {
        if !l.near(self.lo, self.hi, 0.0) || l.laid().is_some_and(|h| h.road) { return }
        let (lo, hi) = ([0, 1].map(|i| l.lo[i].max(self.lo[i] - 2.0)), [0, 1].map(|i| l.hi[i].min(self.hi[i] + 2.0)));
        let edges: Vec<(P, P)> = l.holes.iter().chain([&l.ring]).flat_map(|r| (0..r.len()).map(move |i| (r[i], r[(i + 1) % r.len()]))).collect();
        // (the ground under it goes down as it does under a street; how far in a place is, is asked of the rims near it)
        const SOME: f64 = 24.0;
        for k in 0..((hi[1] - lo[1]) / SOME).ceil().max(0.0) as usize { for i in 0..((hi[0] - lo[0]) / SOME).ceil().max(0.0) as usize {
            let a = [lo[0] + i as f64 * SOME, lo[1] + k as f64 * SOME];
            let b = [(a[0] + SOME).min(hi[0]), (a[1] + SOME).min(hi[1])];
            let near: Vec<&(P, P)> = edges.iter().filter(|(p, q)| (0..2).all(|c| p[c].min(q[c]) < b[c] + 6.0 && p[c].max(q[c]) > a[c] - 6.0)).collect();
            let far = |p: P| near.iter().map(|(a, b)| { let e = [b[0] - a[0], b[1] - a[1]]; let t = (((p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1]) / (e[0] * e[0] + e[1] * e[1]).max(1e-9)).clamp(0.0, 1.0); (a[0] + e[0] * t - p[0]).long(a[1] + e[1] * t - p[1]) }).fold(6.0, f64::min);
            self.sink(a, b, |q| if l.has(q[0], q[1]) { far(q) } else { 0.0 });
            breath().await;
        } }
        // the cells its rims go through are cut to them, and all others are whole or nothing
        let cell = |v: f64| (v / CELL).floor() as i32;
        let mut torn: HashSet<(i32, i32)> = HashSet::new();
        for (a, b) in &edges {
            let n = ((b[0] - a[0]).long(b[1] - a[1]) / 2.0).ceil().max(1.0);
            let at = |t: f64| [a[0] + (b[0] - a[0]) * t / n, a[1] + (b[1] - a[1]) * t / n];
            for i in 0..n as usize { let (p, q) = (at(i as f64), at(i as f64 + 1.0)); for x in cell(p[0].min(q[0]))..=cell(p[0].max(q[0])) { for z in cell(p[1].min(q[1]))..=cell(p[1].max(q[1])) { torn.insert((x, z)); } } }
        }
        breath().await;
        let whole = joined(l);
        let tris: Vec<[P; 3]> = ears(&whole).iter().map(|t| t.map(|i| whole[i])).collect();
        breath().await;
        let mut flat = Flat { lot: l, bare: HashMap::new(), knots: HashMap::new() };
        let mut had: HashMap<(i32, i32), u32> = HashMap::new();
        let how = if l.poured { [235, 40, 90] } else { [170, 60, 140] };
        let (kind, lane) = ([ROAD, how[0], how[1], how[2]], [0.0, l.own(), 2.0, 0.0]);
        for k in cell(lo[1])..=cell(hi[1]) {
            breath().await;
            for i in cell(lo[0])..=cell(hi[0]) {
                let at = |a: i32, b: i32| [f64::from(i + a) * CELL, f64::from(k + b) * CELL];
                let mid = [f64::from(i) * CELL + CELL / 2.0, f64::from(k) * CELL + CELL / 2.0];
                if !self.mine(mid) { continue }
                if !torn.contains(&(i, k)) {
                    if !l.has(mid[0], mid[1]) { continue }
                    let mut v = [0; 4];
                    let mut good = true;
                    for (v, (a, b)) in v.iter_mut().zip([(0, 0), (1, 0), (0, 1), (1, 1)]) {
                        if let Some(o) = had.get(&(i + a, k + b)) { *v = *o; continue }
                        let p = at(a, b);
                        let Some(y) = flat.knot(self, i + a, k + b) else { good = false; break };
                        *v = self.corner(p, y + LIFT, UP, [p[0], p[1], 9.0, 9.0], lane, kind);
                        had.insert((i + a, k + b), *v);
                    }
                    if good { self.idx.extend([v[0], v[2], v[1], v[1], v[2], v[3]]) }
                    continue
                }
                for t in &tris {
                    if (0..2).any(|c| { let m = [i, k][c]; t.iter().all(|p| p[c] <= f64::from(m) * CELL) || t.iter().all(|p| p[c] >= f64::from(m + 1) * CELL) }) { continue }
                    for h in [[at(0, 0), at(1, 0), at(0, 1)], [at(1, 0), at(1, 1), at(0, 1)]] {
                        let piece = cut(&cut(&cut(t, h[0], h[1]), h[1], h[2]), h[2], h[0]);
                        if piece.len() < 3 || area(&piece).abs() < 1e-4 { continue }
                        let v: Option<Vec<u32>> = piece.iter().map(|p| { let y = flat.at(self, *p)?; Some(self.corner(*p, y, UP, [p[0], p[1], 9.0, 9.0], lane, kind)) }).collect();
                        let Some(v) = v else { continue };
                        for n in 1..v.len() - 1 { self.idx.extend([v[0], v[n + 1], v[n]]) }
                    }
                }
            }
        }
        let Some(plan) = l.laid() else { return };
        for (i, [a, b]) in plan.lines.iter().enumerate() {
            if i % 16 == 15 { breath().await }
            if self.mine([(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0]) { self.stroke(&mut flat, *a, *b, 0.12, None, l.own()) }
        }
        let u = plan.along;
        for (i, b) in plan.bays.iter().enumerate() {
            if i % 32 == 31 { breath().await }
            if !self.mine(b.at) { continue }
            let p = |x: f64, y: f64| [b.at[0] + u[0] * x + b.into[0] * y, b.at[1] + u[1] * x + b.into[1] * y];
            match b.mark {
                Mark::Hatched => for k in 0..5 { let v = -DEEP / 2.0 + 0.5 + f64::from(k) * 0.95; self.stroke(&mut flat, p(-WIDE / 2.0 + 0.1, v), p(WIDE / 2.0 - 0.1, v + 0.55), 0.12, None, l.own()) },
                Mark::Wheelchair => self.chair(&mut flat, &p),
                Mark::Plain => {}
            }
            // a stop where it runs up to a building, a walk or a fence and not to another bay
            if plan.bays.len() <= 400 && b.open && b.mark != Mark::Hatched { self.stop(&mut flat, b, u) }
        }
        for s in &plan.isles { breath().await; if self.mine(s.at) { self.isle(&mut flat, s.at, s.half, u) } }
    }
    /// a painted line from one place to another, on the asphalt; `hue`: none for the white of a bay, which goes out with its width from afar
    fn stroke(&mut self, flat: &mut Flat, a: P, b: P, wide: f64, hue: Option<[u8; 3]>, seed: f64) {
        let l = (b[0] - a[0]).long(b[1] - a[1]);
        if l < 1e-3 { return }
        let d = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
        let up = 0.012;
        // in as few pieces as lie on it
        let at = |t: f64| [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        let n = (l / 1.8).ceil().max(1.0);
        let y: Option<Vec<f64>> = (0..=n as usize).map(|i| flat.at(self, at(i as f64 / n))).collect();
        let Some(y) = y else { return };
        let bent = y.iter().enumerate().any(|(i, v)| (y[0] + (y[y.len() - 1] - y[0]) * i as f64 / n - v).abs() > 0.006);
        // (a line fades past its edge, and its corners are that much further out)
        let half = wide / 2.0 + if hue.is_none() { 0.1 } else { 0.0 };
        let mut was: Option<[u32; 2]> = None;
        for (i, y) in y.iter().enumerate() {
            if !bent && i > 0 && (i as f64) < n { continue }
            let p = at(i as f64 / n);
            let row = [-half, half].map(|o| {
                let q = [p[0] - d[1] * o, p[1] + d[0] * o];
                match hue { None => self.corner(q, y + up, UP, [q[0], q[1], 9.0, 9.0], [o, seed, 2.0, 0.0], [LINE, 170, 60, 140]), Some(c) => self.corner(q, y + up + 0.004, UP, [o, l * i as f64 / n, 9.0, 9.0], [0.0, 0.5, 0.0, 1.0], [PAINT, c[0], c[1], c[2]]) }
            });
            if let Some(w) = was { self.quad([w[0], w[1], row[0], row[1]]) }
            was = Some(row);
        }
    }
    /// The blue field, and the wheelchair on it, near enough: a back, a seat, a leg, and the wheel in eight strokes.
    fn chair(&mut self, flat: &mut Flat, p: &dyn Fn(f64, f64) -> P) {
        self.stroke(flat, p(0.0, -1.35), p(0.0, 0.15), 1.5, Some(hue(BLUE)), 0.5);
        let first = self.ways.len();
        let mut s = |a: P, b: P| self.stroke(flat, p(a[0], a[1] - 0.6), p(b[0], b[1] - 0.6), 0.09, Some(hue(WHITE)), 0.5);
        s([-0.12, 0.45], [-0.08, -0.05]); s([-0.08, -0.05], [0.22, -0.05]); s([0.22, -0.05], [0.34, -0.42]);
        let at = |k: i32| { let (y, x) = (f64::from(k) * std::f64::consts::FRAC_PI_4).sin_cos(); [-0.04 + 0.3 * x, -0.2 + 0.3 * y] };
        for k in 0..8 { s(at(k), at(k + 1)) }
        for w in &mut self.ways[first..] { w.at[1] += 0.004 }
    }
    /// an upright side along a line on the lot, seen from its right, from under the asphalt to `h` over it
    fn skirt(&mut self, a: (P, f64), b: (P, f64), h: f64, along: f64) {
        let l = (b.0[0] - a.0[0]).long(b.0[1] - a.0[1]).max(1e-6);
        let n = [-(b.0[1] - a.0[1]) / l, 0.25, (b.0[0] - a.0[0]) / l];
        let v = [(a, -0.1, along), (a, h, along), (b, -0.1, along + l), (b, h, along + l)].map(|((p, y), h, s)| self.corner(p, y + h, n, [0.4 + h.max(0.0), s, 9.0, 9.0], [0.13, 0.4, 0.0, 1.0], [EDGE, 0, 0, 0]));
        self.quad(v);
    }
    fn stop(&mut self, flat: &mut Flat, b: &Bay, u: P) {
        let v = DEEP / 2.0 - 0.65;
        let mut c = [[-0.85, -0.08], [0.85, -0.08], [0.85, 0.08], [-0.85, 0.08]].map(|[x, w]| [b.at[0] + u[0] * x + b.into[0] * (v + w), b.at[1] + u[1] * x + b.into[1] * (v + w)]);
        if area(&c) > 0.0 { c.reverse() }
        let Some(p) = c.iter().map(|p| Some((*p, flat.at(self, *p)?))).collect::<Option<Vec<_>>>() else { return };
        for i in 0..4 { self.skirt(p[i], p[(i + 1) % 4], 0.11, 0.0) }
        let t = [0, 1, 3, 2].map(|i| self.corner(p[i].0, p[i].1 + 0.11, UP, [0.56, i as f64, 9.0, 9.0], [0.11, 0.4, 0.0, 1.0], [EDGE, 0, 0, 0]));
        self.quad(t);
    }
    /// rounded at the corners: the kerb, and the bed inside it
    fn isle(&mut self, flat: &mut Flat, at: P, half: P, u: P) {
        const HIGH: f64 = 0.15;
        let ring = |a: f64, b: f64| -> Vec<P> {
            let r = 0.7f64.min(a).min(b);
            [(1.0, 1.0, 0.0), (-1.0, 1.0, 1.0), (-1.0, -1.0, 2.0), (1.0, -1.0, 3.0)].iter().flat_map(|(x, y, t)| (0..4).map(move |k| { let (s, c) = ((t + f64::from(k) / 3.0) * std::f64::consts::FRAC_PI_2).sin_cos(); let (x, y) = (x * (a - r) + r * c, y * (b - r) + r * s); [at[0] + u[0] * x - u[1] * y, at[1] + u[1] * x + u[0] * y] })).rev().collect()
        };
        let mut high = |r: Vec<P>| r.into_iter().map(|p| Some((p, flat.at(self, p)?))).collect::<Option<Vec<_>>>();
        let (Some(out), Some(inner)) = (high(ring(half[0], half[1])), high(ring(half[0] - 0.16, half[1] - 0.16))) else { return };
        let n = out.len();
        let mut s = 0.0;
        for i in 0..n {
            let k = (i + 1) % n;
            self.skirt(out[i], out[k], HIGH, s);
            let l = (out[k].0[0] - out[i].0[0]).long(out[k].0[1] - out[i].0[1]);
            let v = [(out[i], 0.55, s), (inner[i], 0.7, s), (out[k], 0.55, s + l), (inner[k], 0.7, s + l)].map(|((p, y), x, s)| self.corner(p, y + HIGH, UP, [x, s, 9.0, 9.0], [HIGH, 0.4, 0.0, 1.0], [EDGE, 0, 0, 0]));
            self.quad(v);
            s += l;
        }
        // (the bed is heaped a little to the middle)
        let c = hue(MULCH);
        let Some(m) = flat.at(self, at) else { return };
        let mut put = |p: P, y: f64| self.corner(p, y, UP, [p[0], p[1], 9.0, 9.0], [0.0, 0.5, 0.0, 1.0], [LAID, c[0], c[1], c[2]]);
        let (m, rim) = (put(at, m + HIGH + 0.07), inner.iter().map(|(p, y)| put(*p, y + HIGH - 0.015)).collect::<Vec<_>>());
        for i in 0..n { self.idx.extend([m, rim[i], rim[(i + 1) % n]]) }
    }

    /// how high a trail or a track is at a place, and whether that is on a bridge of its own; none under what a road has there
    fn way(&self, p: P, d: P) -> Option<(f64, bool)> {
        let on = self.plan.decks.over(p[0], p[1], 0.2).filter(|(k, _)| k.on != On::Road && k.under.is_none()).find(|(k, _)| k.rows.iter().min_by(|a, b| { let far = |r: P| (r[0] - p[0]).long(r[1] - p[1]); far(a.p).total_cmp(&far(b.p)) }).is_some_and(|r| (r.d[0] * d[0] + r.d[1] * d[1]).abs() > 0.8));
        match on { Some((_, y)) => Some((y, true)), None => self.high(p).map(|y| (y, false)) }
    }
    pub(crate) async fn trail(&mut self, r: &Road) {
        if r.name == "rail" { return self.track(r).await }
        let (seed, paved) = (own(r.mark() ^ 21), r.name == "paved");
        let c = hue(if r.name == "gravel" { GRAVEL } else { EARTH });
        let mut was: Option<[u32; 5]> = None;
        for (i, (p, d, s)) in stations(&r.line, 2.0).into_iter().enumerate() {
            if i % 8 == 0 { breath().await }
            // (one more on either side of the tile's edge, or there would be a gap)
            if !self.mine(p) && was.is_none() { continue }
            // what is paved has it already
            if self.plan.edge_in(p[0], p[1], 0.0).is_some_and(|e| e < -0.1) || self.plan.parked(p[0], p[1]) { was = None; continue }
            // nobody has ruled the edges of a trodden way
            let half = |k: usize| if paved { r.half } else { r.half * (0.86 + 0.28 * own(r.mark() ^ (s * 0.5).round() as usize * 7 ^ k)) };
            let (l, h) = (half(1), half(2));
            if !paved { self.sink([p[0] - l - 1.2, p[1] - l - 1.2], [p[0] + h + 1.2, p[1] + h + 1.2], |q| { let v = [q[0] - p[0], q[1] - p[1]]; if (v[0] * d[0] + v[1] * d[1]).abs() > 1.2 { 0.0 } else { (r.half - (v[1] * d[0] - v[0] * d[1]).abs()) * 0.7 } }) }
            let q = [-l, 0.0, h].map(|o| [p[0] - d[1] * o, p[1] + d[0] * o]);
            let [Some(a), Some(b), Some(e)] = q.map(|q| self.way(q, d)) else { was = None; continue };
            let y = if b.1 { [b.0; 3] } else { [a.0, b.0, e.0] }.map(|v| v + if paved { 0.034 } else { 0.022 });
            let (kind, lane) = if paved { ([DRIVE, 0, 0, 0], [0.0, 0.1 + 0.04 * seed, 0.0, 1.0]) } else { ([LAID, c[0], c[1], c[2]], [r.half, seed, 0.0, 1.0]) };
            let n = [[d[1], 0.25, -d[0]], UP, [-d[1], 0.25, d[0]]];
            let row = [
                self.corner([q[0][0] + d[1] * 0.06, q[0][1] - d[0] * 0.06], y[0] - 0.1, n[0], [-l - 0.1, s, 9.0, 9.0], lane, kind),
                self.corner(q[0], y[0], UP, [-l, s, 9.0, 9.0], lane, kind), self.corner(q[1], y[1], UP, [0.0, s, 9.0, 9.0], lane, kind), self.corner(q[2], y[2], UP, [h, s, 9.0, 9.0], lane, kind),
                self.corner([q[2][0] - d[1] * 0.06, q[2][1] + d[0] * 0.06], y[2] - 0.1, n[2], [h + 0.1, s, 9.0, 9.0], lane, kind),
            ];
            if let Some(w) = was { for k in 0..4 { self.quad([w[k], w[k + 1], row[k], row[k + 1]]) } }
            was = self.mine(p).then_some(row);
        }
    }
    /// A track: its bed, the sleepers on it, and two rails of standard gauge. Over a street there are the rails alone.
    async fn track(&mut self, r: &Road) {
        const GAUGE: f64 = 0.7175;
        const TIE: f64 = 0.65;
        let st = stations(&r.line, 2.5);
        let at: Vec<Option<(f64, bool)>> = st.iter().map(|s| self.way(s.0, s.1)).collect();
        breath().await;
        // (a track is graded: it does not go over each bump of its ground)
        let level = |i: usize| -> Option<(f64, bool)> { let (_, up) = at[i]?; if up { return at[i] } let (mut y, mut n) = (0.0, 0.0); for v in at[i.saturating_sub(3)..(i + 4).min(at.len())].iter().flatten().filter(|v| !v.1) { y += v.0; n += 1.0 } Some((y / n, false)) };
        let c = hue(BALLAST);
        let shape = models().kit.tie;
        let mut was: Option<(P, P, f64, f64, bool, [u32; 5], [[u32; 6]; 2])> = None;
        for (i, (p, d, s)) in st.iter().copied().enumerate() {
            if i % 8 == 0 { breath().await }
            if !self.mine(p) && was.is_none() { continue }
            let Some((y, up)) = level(i) else { was = None; continue };
            let road = !up && self.plan.edge_in(p[0], p[1], 0.3).is_some_and(|e| e < 0.3);
            let across = |o: f64| [p[0] - d[1] * o, p[1] + d[0] * o];
            let foot = |me: &Self, o: f64| if up { y } else { me.high(across(o)).unwrap_or(y) } - 0.12;
            let top = y + if road { -0.2 } else { 0.13 };
            let lane = [1.5, 0.3, 1.0, 1.0];
            let kind = [LAID, c[0], c[1], c[2]];
            let bed = [(-2.4, foot(self, -2.4), [d[1], 1.0, -d[0]]), (-1.55, top, UP), (0.0, top + 0.01, UP), (1.55, top, UP), (2.4, foot(self, 2.4), [-d[1], 1.0, d[0]])].map(|(o, y, n)| { let l = 1f64.max((n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt()); self.corner(across(o), y, n.map(|v| v / l), [o, s, 9.0, 9.0], lane, kind) });
            let (low, high) = if road { (y - 0.05, y + 0.045) } else { (y + 0.12, y + 0.34) };
            let rails = [-GAUGE, GAUGE].map(|m| {
                let (l, r) = ([d[1], 0.0, -d[0]], [-d[1], 0.0, d[0]]);
                [(-0.036, low, l), (-0.036, high, l), (-0.036, high, UP), (0.036, high, UP), (0.036, high, r), (0.036, low, r)].map(|(o, y, n)| self.corner(across(m + o), y, n, [o, s, 9.0, 9.0], [high - y, 0.5, 0.0, 1.0], [STEEL, 0, 0, 0]))
            });
            if let Some((a, e, from, was_y, was_road, b, t)) = &was {
                if !(road && *was_road) { for k in 0..4 { self.quad([b[k], b[k + 1], bed[k], bed[k + 1]]) } }
                for (t, u) in t.iter().zip(&rails) { for k in [0, 2, 4] { self.quad([t[k], t[k + 1], u[k], u[k + 1]]) } }
                if !road && !*was_road {
                    let mut n = (from / TIE).ceil();
                    while n * TIE < s {
                        let k = (n * TIE - from) / (s - from);
                        let q = [a[0] + (p[0] - a[0]) * k, a[1] + (p[1] - a[1]) * k];
                        let v = [e[0] + (d[0] - e[0]) * k, e[1] + (d[1] - e[1]) * k];
                        let tone = 0.75 + 0.5 * own(r.mark() ^ n as usize);
                        self.ties.push(put(shape, [q[0], was_y + (y - was_y) * k + 0.13, q[1]], -v[1].atan2(v[0]) + 0.02 * (tone - 1.0), [1.0; 3], [0.075, 0.056, 0.042].map(|c| c * tone)));
                        n += 1.0;
                    }
                }
            }
            was = self.mine(p).then_some((p, d, s, y, road, bed, rails));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_hole_is_left_out() {
        let sq = |a: f64, b: f64| vec![[a, a], [b, a], [b, b], [a, b]];
        for hole in [sq(3.0, 5.0), sq(3.0, 5.0).into_iter().rev().collect()] {
            let l = Lot::new(sq(0.0, 10.0), vec![hole, sq(6.0, 7.0)], "surface", "").unwrap();
            let r = joined(&l);
            let t = ears(&r).iter().map(|t| area(&t.map(|i| r[i])).abs()).sum::<f64>();
            assert!((t - 95.0).abs() < 1e-9, "{t}");
        }
    }
    #[test]
    fn a_piece_is_cut_to_its_cell() {
        let t = [[0.0, 0.0], [10.0, 0.0], [0.0, 10.0]];
        let h = [[0.0, 0.0], [4.0, 0.0], [0.0, 4.0]];
        let c = cut(&cut(&cut(&t, h[0], h[1]), h[1], h[2]), h[2], h[0]);
        assert!((area(&c) - 8.0).abs() < 1e-9);
    }
}
