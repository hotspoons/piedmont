//! A model as the wheel finder sees it: a tree of named nodes and their triangles, and those taken apart into the pieces
//! that hang together (`rig/model.ts`).
use crate::Pace;
use std::collections::HashMap;

pub type V = [f64; 3];
/// 16 numbers, column by column, as glTF has them
pub type M = [f64; 16];
pub const ONE: M = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

/// Triangles of one node, all of one material. `n`, `uv` and `uv2` are as many as `at` or none.
#[derive(Clone, Debug, Default)]
pub struct Prim { pub at: Vec<[f32; 3]>, pub n: Vec<[f32; 3]>, pub uv: Vec<[f32; 2]>, pub uv2: Vec<[f32; 2]>, pub tint: Vec<[u8; 4]>, pub idx: Vec<u32>, pub material: Option<usize> }
#[derive(Clone, Debug)]
pub struct Node {
    /// how a vehicle file names it: its own name, or `#12` for the node of that number in the glTF, or `#12:3` for its fourth copy
    pub name_in_file: String,
    pub name: String, pub parent: Option<usize>,
    /// from its own space to the model's
    pub world: M,
    /// of `Tree::prims`: a mesh that several nodes have is there once
    pub prims: Vec<usize>,
}
#[derive(Clone, Debug, Default)]
pub struct Tree { pub nodes: Vec<Node>, pub prims: Vec<Prim>, /** the names of the materials */ pub materials: Vec<String> }

pub fn sub(a: V, b: V) -> V { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
pub fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
pub fn cross(a: V, b: V) -> V { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
pub fn len(a: V) -> f64 { dot(a, a).sqrt() }
pub fn unit(a: V) -> V { let l = len(a); a.map(|v| v / if l > 0.0 { l } else { 1.0 }) }
/// a point through a matrix
pub fn through(m: &M, p: V) -> V { [0, 1, 2].map(|r| m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]) }
/// a direction through it
pub fn along(m: &M, p: V) -> V { [0, 1, 2].map(|r| m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2]) }
pub fn times(a: &M, b: &M) -> M { std::array::from_fn(|i| { let (c, r) = (i / 4 * 4, i % 4); a[r] * b[c] + a[4 + r] * b[c + 1] + a[8 + r] * b[c + 2] + a[12 + r] * b[c + 3] }) }
pub fn wide(p: [f32; 3]) -> V { p.map(f64::from) }
/// the larger part of the turn and stretch of a matrix the other way round, for what faces somewhere
pub fn turned_out(m: &M) -> [V; 3] { let c = |i: usize| [m[i * 4], m[i * 4 + 1], m[i * 4 + 2]]; [cross(c(1), c(2)), cross(c(2), c(0)), cross(c(0), c(1))] }
pub fn mirrors(m: &M) -> bool { let t = turned_out(m); dot(t[0], [m[0], m[1], m[2]]) < 0.0 }

/// Triangles that hang together: one bolt, one tyre, or a whole car in one skin. `prim`: of the node's; `tris`: by number
/// within it; `points`: its corners in the model's space, each welded corner once
#[derive(Clone, Debug)]
pub struct Piece { pub node: usize, pub prim: usize, pub tris: Vec<u32>, pub points: Vec<V>, pub min: V, pub max: V }
pub const NOWHERE: (V, V) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
pub fn grow((lo, hi): &mut (V, V), p: V) { for k in 0..3 { if p[k] < lo[k] { lo[k] = p[k] } if p[k] > hi[k] { hi[k] = p[k] } } }
/// more pieces than this and the smallest are left with the body: a cloud of loose triangles is no set of parts
const MOST_PIECES: usize = 60_000;

fn root(up: &mut [u32], mut i: u32) -> u32 { while up[i as usize] != i { up[i as usize] = up[up[i as usize] as usize]; i = up[i as usize] } i }
/// The pieces of a model. Corners closer than a hundred-thousandth of the model are one corner: exporters write a corner
/// once for every triangle, or once for every seam in the texture, and a wheel is still one wheel.
pub async fn pieces(t: &Tree, pace: &Pace) -> Vec<Piece> {
    let (mut out, mut all) = (vec![], NOWHERE);
    for n in &t.nodes { for p in &n.prims { for (i, v) in t.prims[*p].at.iter().enumerate() { grow(&mut all, through(&n.world, wide(*v))); if i % 4096 == 4095 { pace.did(4096).await } } pace.did(t.prims[*p].at.len() % 4096).await } }
    let (lo, size) = (all.0, len(sub(all.1, all.0)));
    if !(size > 0.0 && size.is_finite()) { return out }
    let grain = size * 1e-5;
    for (node, n) in t.nodes.iter().enumerate() { for (prim, p) in n.prims.iter().enumerate() {
        let p = &t.prims[*p];
        if p.idx.len() < 3 { continue }
        let (mut seen, mut firsts, mut weld): (HashMap<[i32; 3], Vec<u32>>, Vec<V>, Vec<u32>) = (HashMap::new(), vec![], Vec::with_capacity(p.at.len()));
        for (i, v) in p.at.iter().enumerate() {
            let q = through(&n.world, wide(*v));
            let had = seen.entry([0, 1, 2].map(|k| ((q[k] - lo[k]) / grain).round() as i32)).or_default();
            let to = had.iter().copied().find(|j| (0..3).all(|k| (firsts[*j as usize][k] - q[k]).abs() <= grain)).unwrap_or_else(|| { had.push(firsts.len() as u32); firsts.push(q); firsts.len() as u32 - 1 });
            weld.push(to);
            if i % 2048 == 2047 { pace.did(8192).await }
        }
        let mut up: Vec<u32> = (0..firsts.len() as u32).collect();
        for (i, c) in p.idx.chunks_exact(3).enumerate() {
            let [a, b, c] = [0, 1, 2].map(|k| weld[c[k] as usize]);
            let (a, b) = (root(&mut up, a), root(&mut up, b));
            if a != b { up[b as usize] = a }
            let (c, d) = (root(&mut up, c), root(&mut up, a));
            if c != d { up[c as usize] = d }
            if i % 4096 == 4095 { pace.did(8192).await }
        }
        // (in the order their first triangles come)
        let mut place: HashMap<u32, usize> = HashMap::new();
        let from = out.len();
        for (i, c) in p.idx.chunks_exact(3).enumerate() {
            let r = root(&mut up, weld[c[0] as usize]);
            let at = *place.entry(r).or_insert_with(|| { out.push(Piece { node, prim, tris: vec![], points: vec![], min: NOWHERE.0, max: NOWHERE.1 }); out.len() - 1 });
            out[at].tris.push(i as u32);
            if i % 4096 == 4095 { pace.did(8192).await }
        }
        for (i, q) in firsts.iter().enumerate() {
            let Some(at) = place.get(&root(&mut up, i as u32)) else { continue };
            let o = &mut out[*at];
            o.points.push(*q);
            let mut b = (o.min, o.max);
            grow(&mut b, *q);
            (o.min, o.max) = b;
            if i % 4096 == 4095 { pace.did(4096).await }
        }
        pace.did((p.at.len() + p.idx.len()) % 4096 + (out.len() - from)).await;
    } }
    if out.len() > MOST_PIECES { out.sort_by_key(|p| std::cmp::Reverse(p.tris.len())); out.truncate(MOST_PIECES) }
    out
}

/// which ends of the model's own axes a vehicle's are
#[derive(Clone, Copy, Debug)]
pub struct Frame { pub fwd: V, pub up: V, pub right: V }
impl Frame {
    pub fn new(fwd: V, up: V) -> Frame { Frame { fwd: unit(fwd), up: unit(up), right: unit(cross(fwd, up)) } }
    pub fn turned(&self) -> Frame { Frame::new(self.fwd.map(|v| -v), self.up) }
    /// a place in it: ahead, up, right
    pub fn of(&self, p: V) -> V { [dot(self.fwd, p), dot(self.up, p), dot(self.right, p)] }
}
/// which of the model's own axes points at the sky
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Up { Y, Z, Zn, X, Xn, Yn }
pub const UPS: [Up; 6] = [Up::Y, Up::Z, Up::Zn, Up::X, Up::Xn, Up::Yn];
impl Up {
    pub fn name(self) -> &'static str { ["y", "z", "-z", "x", "-x", "-y"][self as usize] }
    pub fn called(s: &str) -> Option<Up> { UPS.into_iter().find(|u| u.name() == s) }
    pub fn axis(self) -> V { [[0.0, 1.0, 0.0], [0.0, 0.0, 1.0], [0.0, 0.0, -1.0], [1.0, 0.0, 0.0], [-1.0, 0.0, 0.0], [0.0, -1.0, 0.0]][self as usize] }
    /// the three rows that bring that axis upright: turned about one of the others, never mirrored
    fn stand(self) -> [V; 3] {
        let (x, y, z) = ([1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]);
        let not = |v: V| v.map(|c| 0.0 - c);
        match self { Up::Y => [x, y, z], Up::Z => [x, z, not(y)], Up::Zn => [x, not(z), y], Up::X => [not(y), x, z], Up::Xn => [y, not(x), z], Up::Yn => [x, not(y), not(z)] }
    }
}
/// How a model is laid on the vehicle's axes: `turn` in degrees; `middle`: what is the vehicle's own middle, after the rest
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Fit { pub up: Up, pub turn: f64, pub scale: f64, pub middle: V }
impl Default for Fit { fn default() -> Fit { Fit { up: Up::Y, turn: 0.0, scale: 1.0, middle: [0.0; 3] } } }
impl Fit {
    /// from the model's space to the vehicle's: ahead, up, right, in metres from the middle on the ground
    pub fn matrix(&self) -> M {
        let (s, c) = (-self.turn.to_radians()).sin_cos();
        let ([x, y, z], k) = (self.up.stand(), self.scale);
        let r = [[0, 1, 2].map(|i| c * x[i] + s * z[i]), y, [0, 1, 2].map(|i| c * z[i] - s * x[i])];
        std::array::from_fn(|i| match (i / 4, i % 4) { (3, 3) => 1.0, (_, 3) => 0.0, (3, r) => -self.middle[r], (c, w) => r[w][c] * k })
    }
}
/// the `up` and `turn` that lay a frame along the vehicle's axes
pub fn standing(f: &Frame) -> (Up, f64) {
    let mut best = (Up::Y, f64::NEG_INFINITY);
    for u in UPS { let d = dot(u.stand()[1], f.up); if d > best.1 + 1e-9 { best = (u, d) } }
    let [x, _, z] = best.0.stand();
    (best.0, (-dot(z, f.fwd).atan2(dot(x, f.fwd)).to_degrees() * 100.0).round() / 100.0 + 0.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_model_is_stood_up_and_never_mirrored() {
        for up in UPS { for k in 0..4 {
            let fit = Fit { up, turn: f64::from(k) * 90.0, scale: 2.0, middle: [0.0; 3] };
            let m = fit.matrix();
            assert!(!mirrors(&m), "{up:?}");
            assert!((dot(along(&m, up.axis()), [0.0, 1.0, 0.0]) - 2.0).abs() < 1e-9, "{up:?}");
            // the frame it says is the one that is found again
            let inv = |v: V| [0, 1, 2].map(|c| (0..3).map(|r| m[c * 4 + r] * v[r]).sum::<f64>() / 4.0);
            let (u, t) = standing(&Frame::new(inv([1.0, 0.0, 0.0]), inv([0.0, 1.0, 0.0])));
            assert!(u == up && ((t - fit.turn).rem_euclid(360.0)).min((fit.turn - t).rem_euclid(360.0)) < 0.01, "{up:?} {k} {u:?} {t}");
        } }
    }
}
