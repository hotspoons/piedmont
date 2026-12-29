//! Which triangles belong to which wheel (`rig/split.ts`), in the vehicle's own space: ahead, up, right, metres, from the
//! middle on the ground.
use crate::{shape::*, words::{says, Kind}, Pace};

/// where a wheel is: a cylinder across the vehicle. `axis`: its axle, where that is not straight across; always to the right
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cylinder { pub at: V, pub radius: f64, pub width: f64, pub axis: Option<V> }
/// `Parts`: whole pieces that lie inside the cylinder. `Faces`: every triangle that does, out of a skin that has no pieces
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Cut { Parts, Faces }

/// a little over, for a valve or a tread block that stands proud
const OVER: f64 = 1.04;
impl Cylinder {
    pub fn has(&self, p: V) -> bool {
        let d = sub(p, self.at);
        let far = self.width * 0.55 + self.radius * 0.03;
        let Some(a) = self.axis else { return d[0].hypot(d[1]) <= self.radius * OVER && d[2].abs() <= far };
        let on = dot(d, a);
        on.abs() <= far && len(sub(d, a.map(|v| v * on))) <= self.radius * OVER
    }
    /// is a piece in it, all of it?
    async fn holds(&self, p: &Piece, pace: &Pace) -> bool {
        // the box first: nearly every piece is nowhere near
        let far = self.width * 0.55 + self.radius * 0.03 + self.axis.map_or(0.0, |a| self.radius * OVER * a[0].hypot(a[1]));
        let out = self.radius * OVER + if self.axis.is_some() { self.width } else { 0.0 };
        if p.max[0] < self.at[0] - out || p.min[0] > self.at[0] + out || p.max[1] < self.at[1] - out || p.min[1] > self.at[1] + out || p.min[2] < self.at[2] - far || p.max[2] > self.at[2] + far { return false }
        for c in p.points.chunks(4096) { if !c.iter().all(|q| self.has(*q)) { return false } pace.did(c.len()).await }
        true
    }
}
/// the pieces of a model in the vehicle's space
pub async fn fitted(pieces: &[Piece], m: &M, pace: &Pace) -> Vec<Piece> {
    let mut out = Vec::with_capacity(pieces.len());
    for p in pieces {
        let (mut b, mut points) = (NOWHERE, Vec::with_capacity(p.points.len()));
        for c in p.points.chunks(4096) { for q in c { let v = through(m, *q); grow(&mut b, v); points.push(v) } pace.did(c.len()).await }
        out.push(Piece { points, min: b.0, max: b.1, tris: p.tris.clone(), ..*p })
    }
    out
}
/// the name that says most about a node: its own, or the nearest above it that says anything
fn said_of(t: &Tree, node: usize) -> Option<Kind> {
    let (mut at, mut n) = (Some(node), 0);
    while let Some(i) = at.filter(|_| n < 6) { if let Some(k) = says(&t.nodes[i].name).kind { return Some(k) } (at, n) = (t.nodes[i].parent, n + 1) }
    None
}
struct Lies { round: f64, off: f64, to: f64, far: f64, n: f64, big: f64 }
/// Which wheel each piece belongs to, if any, and whether it turns. What does not goes up and down and steers with its
/// wheel: a brake caliper, an upright.
pub async fn share(t: &Tree, pieces: &[Piece], wheels: &[Cylinder], pace: &Pace) -> Vec<Option<(usize, bool)>> {
    let mut out: Vec<Option<(usize, bool)>> = vec![None; pieces.len()];
    for (w, c) in wheels.iter().enumerate() {
        let mut own = vec![];
        for (i, p) in pieces.iter().enumerate() { if out[i].is_none() && c.holds(p, pace).await { out[i] = Some((w, false)); own.push(i) } if i % 512 == 511 { pace.did(512).await } }
        // how each lies about the axle: all round it, or to one side. `u` and `v` lie across the axle
        let axis = c.axis.unwrap_or([0.0, 0.0, 1.0]);
        let v = unit(cross(axis, [1.0, 0.0, 0.0]));
        let u = cross(v, axis);
        let mut lies = vec![];
        for i in &own {
            let (p, mut bins, mut x, mut y, mut far) = (&pieces[*i], [false; 24], 0.0, 0.0, 0.0f64);
            for ch in p.points.chunks(2048) {
                for q in ch {
                    let d = sub(*q, c.at);
                    let (dx, dy) = (dot(d, u), dot(d, v));
                    let r = dx.hypot(dy);
                    (x, y, far) = (x + dx, y + dy, far.max(r));
                    if r > c.radius * 0.02 { bins[(((dy.atan2(dx) / std::f64::consts::PI + 1.0) / 2.0 * 23.999) as usize).min(23)] = true }
                }
                pace.did(ch.len() * 3).await
            }
            let n = p.points.len() as f64;
            lies.push(Lies { round: bins.iter().filter(|b| **b).count() as f64 / 24.0, off: (x / n).hypot(y / n), to: y.atan2(x), far, n: p.tris.len() as f64, big: (p.max[0] - p.min[0]).max(p.max[1] - p.min[1]) })
        }
        let mut any = false;
        for (a, i) in lies.iter().zip(&own) {
            let node = pieces[*i].node;
            let mine = says(&t.nodes[node].name).kind;
            if mine.or_else(|| said_of(t, node)) == Some(Kind::Still) { continue }
            // all round the axle, or about it: it can turn whatever it is. A small thing by itself is a valve or a badge
            let mut turns = a.off < c.radius * 0.12 || a.round > 0.8 || a.big < c.radius * 0.14 || mine == Some(Kind::Wheel);
            if !turns {
                // one of several the same, set evenly about the axle: spokes, nuts, blocks of tread
                let like: Vec<&Lies> = lies.iter().filter(|b| (b.off - a.off).abs() < c.radius * 0.06 && (b.n - a.n).abs() <= a.n * 0.15 && (b.far - a.far).abs() < c.radius * 0.06).collect();
                let (x, y) = like.iter().fold((0.0, 0.0), |(x, y), b| (x + b.to.cos(), y + b.to.sin()));
                turns = like.len() >= 2 && f64::hypot(x, y) / (like.len() as f64) < 0.4;
                pace.did(lies.len()).await
            }
            if turns { out[*i] = Some((w, true)); any = true }
        }
        // when nothing in it turns it is one shape that is not round, and somebody has said it is a wheel
        if !any { for i in &own { out[*i] = Some((w, true)) } }
    }
    out
}
/// Of a skin that has no parts: the triangles of a piece that lie in a wheel. The pieces are the vehicle's, the tree the model's.
pub async fn faces(t: &Tree, m: &M, p: &Piece, wheels: &[Cylinder], pace: &Pace) -> Vec<(usize, Vec<u32>)> {
    let near: Vec<usize> = (0..wheels.len()).filter(|w| { let w = &wheels[*w]; !(p.max[0] < w.at[0] - w.radius || p.min[0] > w.at[0] + w.radius || p.min[1] > w.at[1] + w.radius || p.max[2] < w.at[2] - w.width || p.min[2] > w.at[2] + w.width) }).collect();
    if near.is_empty() { return vec![] }
    let (prim, m) = (&t.prims[t.nodes[p.node].prims[p.prim]], times(m, &t.nodes[p.node].world));
    let mut out = vec![vec![]; wheels.len()];
    for c in p.tris.chunks(1024) {
        for i in c {
            let q = [0, 1, 2].map(|k| through(&m, wide(prim.at[prim.idx[*i as usize * 3 + k] as usize])));
            if let Some(w) = near.iter().find(|w| q.iter().all(|q| wheels[**w].has(*q))) { out[*w].push(*i) }
        }
        pace.did(c.len() * 6).await
    }
    out.into_iter().enumerate().filter(|o| !o.1.is_empty()).collect()
}
