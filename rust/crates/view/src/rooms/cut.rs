//! A hole in a wall that is drawn already (`interiors/cut.ts`): the triangles a doorway goes through are split along its
//! edges. The piece from the middle keeps all it had, so it is the door: shut, the wall looks as it did.
//! x east, y NORTH, z up, as all of `rooms`.
use crate::building::{P, S};
use piedmont_render::House;
use std::collections::{HashMap, HashSet};

/// a corner, and what its numbers say (`wall` and `hill` of `House`)
#[derive(Clone, Copy, Debug)]
pub struct Vert { pub at: S, pub say: [f64; 6] }
#[derive(Clone, Copy, Debug)]
pub struct Tri { pub v: [Vert; 3], pub n: [i16; 4], pub tint: [u8; 4], pub kind: [f32; 4] }
impl Tri {
    pub fn of(v: [&House; 3]) -> Tri {
        Tri { v: v.map(|v| Vert { at: [f64::from(v.at[0]), -f64::from(v.at[2]), f64::from(v.at[1])], say: [v.wall[0], v.wall[1], v.wall[2], v.wall[3], v.hill[0], v.hill[1]].map(f64::from) }), n: v[0].n, tint: v[0].tint, kind: v[0].kind }
    }
    /// its corners as the renderer has them
    pub fn corners(&self) -> [House; 3] { self.v.map(|v| { let s = v.say.map(|v| v as f32); House { at: [v.at[0] as f32, v.at[2] as f32, -v.at[1] as f32], n: self.n, tint: self.tint, wall: [s[0], s[1], s[2], s[3]], kind: self.kind, hill: [s[4], s[5]] } }) }
    pub fn mid(&self) -> S { [0, 1, 2].map(|i| (self.v[0].at[i] + self.v[1].at[i] + self.v[2].at[i]) / 3.0) }
}
/// An upright box: its middle, the way out of the wall it is in, and its half sizes along the wall, up, and through it.
#[derive(Clone, Copy, Debug)]
pub struct Hole { pub c: S, pub n: P, pub half: S }
impl Hole {
    fn sides(&self) -> [(S, f64); 6] {
        let (n, a) = ([self.n[0], self.n[1], 0.0], [-self.n[1], self.n[0], 0.0]);
        let at = |v: S, h: f64| (v, v[0] * self.c[0] + v[1] * self.c[1] + v[2] * self.c[2] + h);
        let back = |v: S| v.map(|v| -v);
        [at(a, self.half[0]), at(back(a), self.half[0]), at([0.0, 0.0, 1.0], self.half[1]), at([0.0, 0.0, -1.0], self.half[1]), at(n, self.half[2]), at(back(n), self.half[2])]
    }
    /// does a triangle reach into it at all?
    pub fn meets(&self, t: &Tri) -> bool { self.sides().iter().all(|(n, d)| t.v.iter().any(|v| dot(v.at, *n) - d <= -EPS)) }
}
const EPS: f64 = 1e-5;
fn dot(a: S, b: S) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn mix(a: &Vert, b: &Vert, t: f64) -> Vert { Vert { at: [0, 1, 2].map(|i| a.at[i] + (b.at[i] - a.at[i]) * t), say: std::array::from_fn(|i| a.say[i] + (b.say[i] - a.say[i]) * t) } }
/// a convex face in two by a plane: what is beyond it, and what is behind
fn split(poly: &[Vert], (n, d): (S, f64)) -> [Vec<Vert>; 2] {
    let (mut beyond, mut behind) = (vec![], vec![]);
    let off: Vec<f64> = poly.iter().map(|v| dot(v.at, n) - d).collect();
    for i in 0..poly.len() {
        let j = (i + 1) % poly.len();
        let (a, b) = (off[i], off[j]);
        if a >= -EPS { beyond.push(poly[i]) }
        if a <= EPS { behind.push(poly[i]) }
        if (a > EPS && b < -EPS) || (a < -EPS && b > EPS) { let v = mix(&poly[i], &poly[j], a / (a - b)); beyond.push(v); behind.push(v) }
    }
    [beyond, behind]
}
fn fan(poly: &[Vert], like: &Tri, out: &mut Vec<Tri>) {
    for i in 1..poly.len().saturating_sub(1) {
        let (a, b, c) = (poly[0], poly[i], poly[i + 1]);
        let (u, v) = ([0, 1, 2].map(|k| b.at[k] - a.at[k]), [0, 1, 2].map(|k| c.at[k] - a.at[k]));
        let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        if dot(n, n) > 1e-12 { out.push(Tri { v: [a, b, c], ..*like }) }
    }
}
/// Triangles without what is inside each box, and what each box took.
pub fn carve(tris: Vec<Tri>, holes: &[Hole]) -> (Vec<Tri>, Vec<Vec<Tri>>) {
    let (mut rest, mut taken) = (tris, vec![]);
    for h in holes {
        let (sides, mut keep, mut got) = (h.sides(), vec![], vec![]);
        for t in &rest {
            if !h.meets(t) { keep.push(*t); continue }
            let (mut poly, mut out) = (t.v.to_vec(), vec![]);
            for s in sides {
                let [beyond, behind] = split(&poly, s);
                poly = behind;
                if beyond.len() >= 3 { out.push(beyond) }
                if poly.len() < 3 { break }
            }
            let was = got.len();
            if poly.len() >= 3 { fan(&poly, t, &mut got) }
            if got.len() == was { keep.push(*t); continue }
            for o in out { fan(&o, t, &mut keep) }
        }
        rest = keep;
        taken.push(got);
    }
    (rest, taken)
}
/// its size, twice
fn twice(t: &Tri) -> f64 { let (u, v) = ([0, 1, 2].map(|k| t.v[1].at[k] - t.v[0].at[k]), [0, 1, 2].map(|k| t.v[2].at[k] - t.v[0].at[k])); let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; dot(n, n).sqrt() }
fn key(p: S) -> [i64; 3] { p.map(|v| (v * 1e4).round() as i64) }
/// A corner halfway along a neighbour's edge leaves a crack that light comes through in specks. Wherever one of these has
/// a corner on the edge of another, that other gets a corner there too. `was`: before they were cut; those corners need no looking at.
pub fn sew(tris: Vec<Tri>, was: &HashSet<[i64; 3]>) -> Vec<Tri> {
    let points: HashMap<[i64; 3], S> = tris.iter().flat_map(|t| t.v).map(|v| (key(v.at), v.at)).filter(|v| !was.contains(&v.0)).collect();
    if points.is_empty() { return tris }
    let mut all: Vec<S> = points.into_values().collect();
    all.sort_by(|a, b| a[0].total_cmp(&b[0]).then(a[1].total_cmp(&b[1])).then(a[2].total_cmp(&b[2])));
    let (mut out, mut todo) = (vec![], tris);
    // (a wall gets a few corners more; whatever is wrong with one, it ends)
    let mut left = 64 * (todo.len() + all.len());
    'next: while let Some(t) = todo.pop() {
        // One as thin as a hair is on both sides of every corner by it: cut, it would be cut again for ever.
        let long = [0, 1, 2].map(|i| { let (a, b) = (t.v[i].at, t.v[(i + 1) % 3].at); [0, 1, 2].map(|k| (b[k] - a[k]).powi(2)).iter().sum::<f64>() }).into_iter().fold(0.0, f64::max);
        if twice(&t).powi(2) < 1e-6 * long || left == 0 { out.push(t); continue }
        for i in 0..3 {
            let (a, b, c) = (t.v[i], t.v[(i + 1) % 3], t.v[(i + 2) % 3]);
            let u = [0, 1, 2].map(|k| b.at[k] - a.at[k]);
            let l2 = dot(u, u);
            let near = 1e-3 / l2.max(1e-12).sqrt();
            let (lo, hi) = (a.at[0].min(b.at[0]) - 1e-3, a.at[0].max(b.at[0]) + 1e-3);
            for p in &all[all.partition_point(|p| p[0] < lo)..] {
                if p[0] > hi { break }
                let d = [0, 1, 2].map(|k| p[k] - a.at[k]);
                let s = dot(d, u) / l2;
                if !(s > near && s < 1.0 - near) { continue }
                let e = [0, 1, 2].map(|k| d[k] - u[k] * s);
                if dot(e, e) > 9e-8 || p.iter().zip(&c.at).all(|(a, b)| (a - b).abs() < 1e-3) { continue }
                left = left.saturating_sub(1);
                let m = Vert { at: *p, ..mix(&a, &b, s) };
                todo.push(Tri { v: [a, m, c], ..t });
                todo.push(Tri { v: [m, b, c], ..t });
                continue 'next
            }
        }
        out.push(t)
    }
    out
}
/// the corners there are now, for `sew`
pub fn corners(t: &[Tri]) -> HashSet<[i64; 3]> { t.iter().flat_map(|t| t.v).map(|v| key(v.at)).collect() }

#[cfg(test)]
mod tests {
    use super::*;
    fn size(t: &[Tri]) -> f64 { t.iter().map(|t| twice(t) / 2.0).sum() }
    #[test]
    fn a_doorway_is_as_big_as_the_door_that_was_in_it() {
        let v = |x: f64, z: f64| Vert { at: [x, 0.0, z], say: [x, 0.0, 0.0, z, 0.0, 0.0] };
        let t = |a, b, c| Tri { v: [a, b, c], n: [0; 4], tint: [0; 4], kind: [0.0; 4] };
        let wall = vec![t(v(0.0, 0.0), v(8.0, 0.0), v(8.0, 3.0)), t(v(0.0, 0.0), v(8.0, 3.0), v(0.0, 3.0))];
        let was = corners(&wall);
        let (rest, taken) = carve(wall, &[Hole { c: [3.0, 0.0, 1.0], n: [0.0, -1.0], half: [0.5, 1.0, 0.1] }]);
        let rest = sew(rest, &was);
        assert!((size(&taken[0]) - 2.0).abs() < 1e-9 && (size(&rest) - 22.0).abs() < 1e-9);
        // what it says goes along with where it is
        assert!(taken[0].iter().chain(&rest).flat_map(|t| t.v).all(|v| (v.say[0] - v.at[0]).abs() < 1e-9 && (v.say[3] - v.at[2]).abs() < 1e-9));
        // and no corner is on an edge that does not know of it
        let all = corners(&rest);
        assert_eq!(sew(rest.clone(), &HashSet::new()).len(), rest.len(), "{all:?}");
    }
    #[test]
    fn a_sliver_is_not_cut_for_ever() {
        let v = |x: f64, z: f64| Vert { at: [x, 0.0, z], say: [0.0; 6] };
        let t = |a, b, c| Tri { v: [a, b, c], n: [0; 4], tint: [0; 4], kind: [0.0; 4] };
        for h in [1e-4, 2.9e-4, 5e-4, 2e-3] {
            let all = vec![t(v(0.0, 0.0), v(2.0, 0.0), v(1.0, h)), t(v(1.002, 0.0), v(1.5, -1.0), v(0.998, -h)), t(v(1.004, h), v(3.0, 1.0), v(1.0, 1.0))];
            assert!(sew(all, &HashSet::new()).len() < 40, "{h}");
        }
    }
}
