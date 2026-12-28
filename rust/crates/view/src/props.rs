//! What stands about and does not move: the shapes of it, each made once, and one of them put in a place.
use crate::figures::{models, root};
use piedmont_engine::{plan::Plan, streams::Beds};
use piedmont_render::{Point, Shapes, Thing};

type S = [f64; 3];
/// the numbers of the shapes
#[derive(Default)]
pub struct Kit { pub rocks: [u32; 4] }

/// a shape in the making: flat faces, each with its colour and its finish (how rough, how much of a metal, how much of a lamp)
pub struct Shape<'a> { s: &'a mut Shapes, first: u32, start: u32, pub tint: S, pub finish: [u8; 3], /** 1 to 4: whoever puts it somewhere says the colour */ pub slot: i8 }
impl<'a> Shape<'a> {
    pub fn new(s: &'a mut Shapes) -> Self { let (first, start) = (s.corners.len() as u32, s.idx.len() as u32); Shape { s, first, start, tint: [0.5; 3], finish: [180, 0, 0], slot: 0 } }
    pub fn done(self) -> u32 { self.s.end(self.first, self.start) }
    pub fn point(&mut self, at: S, n: S) -> u32 {
        let b = |v: f64| (v * 127.0) as i8;
        self.s.corners.push(Point { at: at.map(|v| v as f32), n: [b(n[0]), b(n[1]), b(n[2]), self.slot], tint: root(self.tint), finish: [self.finish[0], self.finish[1], self.finish[2], 0] });
        self.s.corners.len() as u32 - 1
    }
    pub fn three(&mut self, i: [u32; 3]) { self.s.idx.extend(i) }
}
fn unit(a: S) -> S { let l = a.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9); a.map(|v| v / l) }
fn cross(a: S, b: S) -> S { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
fn less(a: S, b: S) -> S { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }

/// a stone a metre long, a third of it in the ground: a ball of eighty faces, pushed about
fn rock(s: &mut Shapes, own: f64) -> u32 {
    let g = (1.0 + 5f64.sqrt()) / 2.0;
    let mut v: Vec<S> = [(-1.0, g, 0.0), (1.0, g, 0.0), (-1.0, -g, 0.0), (1.0, -g, 0.0), (0.0, -1.0, g), (0.0, 1.0, g), (0.0, -1.0, -g), (0.0, 1.0, -g), (g, 0.0, -1.0), (g, 0.0, 1.0), (-g, 0.0, -1.0), (-g, 0.0, 1.0)].map(|p| unit([p.0, p.1, p.2])).to_vec();
    let mut f: Vec<[usize; 3]> = vec![[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    let mut mid = std::collections::HashMap::new();
    f = f.iter().flat_map(|&[a, b, c]| {
        let mut half = |a: usize, b: usize| *mid.entry((a.min(b), a.max(b))).or_insert_with(|| { v.push(unit([0, 1, 2].map(|i| v[a][i] + v[b][i]))); v.len() - 1 });
        let (d, e, g) = (half(a, b), half(b, c), half(c, a));
        [[a, d, g], [b, e, d], [c, g, e], [d, e, g]]
    }).collect();
    // cut off by a few planes, which is how a stone breaks, and a little uneven
    let wave = |p: S, k: f64| ((p[0] * 2.7 + own * 3.1 + k).sin() + (p[1] * 3.3 + own * 5.7 + k * 1.7).sin() + (p[2] * 2.9 + own * 7.9 + k * 2.3).sin()) / 3.0;
    let cuts: Vec<(S, f64)> = (0..7).map(|k| { let a = f64::from(k) * 2.399 + own * 9.0; let y = 1.0 - 2.0 * (f64::from(k) + 0.5) / 7.0; let r = (1.0 - y * y).sqrt(); ([a.cos() * r, y, a.sin() * r], 0.66 + 0.2 * ((f64::from(k) * 1.7 + own * 13.0).sin() * 0.5 + 0.5)) }).collect();
    let p: Vec<S> = v.iter().map(|q| {
        let far = cuts.iter().fold(1.0 + 0.16 * wave(*q, 1.0), |l, (n, d)| { let c = n[0] * q[0] + n[1] * q[1] + n[2] * q[2]; if c > 0.05 { l.min(d / c) } else { l } });
        [q[0] * far * 0.56, q[1] * far * (0.3 + 0.1 * own) + 0.1, q[2] * far * (0.36 + 0.1 * (1.0 - own))]
    }).collect();
    let mut n = vec![[0.0; 3]; p.len()];
    for t in &f { let c = cross(less(p[t[1]], p[t[0]]), less(p[t[2]], p[t[0]])); for i in t { for k in 0..3 { n[*i][k] += c[k] } } }
    let mut o = Shape::new(s);
    (o.slot, o.finish) = (1, [225, 0, 0]);
    let ids: Vec<u32> = p.iter().zip(&n).map(|(p, n)| o.point(*p, unit(*n))).collect();
    for t in &f { o.three(t.map(|i| ids[i])) }
    o.done()
}
pub fn shapes(s: &mut Shapes) -> Kit { Kit { rocks: [0.1, 0.4, 0.65, 0.95].map(|o| rock(s, o)) } }

/// one of a shape at a place, turned from east to north, so much larger each way
pub fn put(shape: u32, at: S, yaw: f64, size: S, tint: S) -> Thing {
    let (s, c) = yaw.sin_cos();
    Thing { shape, m: [[(c * size[0]) as f32, 0.0, (s * size[2]) as f32, at[0] as f32], [0.0, size[1] as f32, 0.0, at[1] as f32], [(-s * size[0]) as f32, 0.0, (c * size[2]) as f32, at[2] as f32]], tint: [root(tint); 4] }
}
/// a stable 0 to 1 out of a place
pub fn chance(a: f64, b: f64) -> f64 { crate::street::own(((a * 16.0).round() as i64 as u32).wrapping_mul(73_856_093) as usize ^ ((b * 16.0).round() as i64 as u32).wrapping_mul(19_349_663) as usize) }

/// The rocks of a stream (`world/streamrocks.ts`), by the points of its fine ground, `each` of which stands for so many
/// square metres: boulders in a rocky reach and up its steep banks, cobbles on a gravel one, next to none in sand.
pub fn rocks(beds: &Beds, plan: &Plan, points: &[[f32; 3]], each: f64) -> Vec<Thing> {
    const MANY: [f64; 4] = [0.0, 0.004, 0.05, 0.11];
    const MOST: usize = 1500;
    let mut out: Vec<(f64, Thing)> = vec![];
    for p in points {
        let [x, y, z] = p.map(f64::from);
        let c = chance(x, z);
        if c > 0.2 * each { continue }
        let Some(n) = beds.near(x, z).filter(|n| n.whole >= 1.0 && n.share() > 0.25) else { continue };
        let wild = (0.35 + n.rough / 9.0 + n.slope * 12.0).min(1.8);
        if c >= MANY[usize::from(n.bed.min(3))] * wild * each || plan.edge(x, z).is_some_and(|d| d < 1.0) { continue }
        let (a, b) = (chance(z, x + 7.0), chance(x + 31.0, z));
        // many small and few big; the big ones where it is wild, and none wider than a third of the stream
        let size = if n.bed == 3 { 0.4 + 1.9 * a * a * wild } else { 0.2 + 0.5 * a * a }.min(0.3 + n.half * 0.6);
        let grey = 0.06 + 0.07 * b;
        out.push((size, put(models().kit.rocks[(a * 997.0) as usize % 4], [x, y, z], b * 6.283, [size; 3], [grey * 1.04, grey, grey * 0.92])));
    }
    out.sort_by(|a, b| b.0.total_cmp(&a.0));
    out.truncate(MOST);
    out.into_iter().map(|o| o.1).collect()
}
