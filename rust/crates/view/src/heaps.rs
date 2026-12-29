//! The heaps animals leave (`engine::mouth`), drawn: `modes/heapsmesh.ts`.
use crate::{figures::models, kit::Shape, props::put};
use piedmont_engine::World;
use piedmont_render::{Shapes, Thing};

type S = [f64; 3];
const BROWN: S = [0.0685, 0.0296, 0.0091];
const WHITE: S = [0.624, 0.591, 0.497];
/// m: from further off nobody sees one
const SEEN: f64 = 90.0;

fn ball(o: &mut Shape, m: S, r: S) {
    const ROWS: u32 = 5;
    const SIDES: u32 = 9;
    let ids: Vec<u32> = (0..=ROWS).flat_map(|i| (0..SIDES).map(move |k| (f64::from(i) / f64::from(ROWS) * std::f64::consts::PI, f64::from(k) / f64::from(SIDES) * std::f64::consts::TAU))).map(|(a, b)| {
        let d = [a.sin() * b.cos(), a.cos(), a.sin() * b.sin()];
        let n = [0, 1, 2].map(|i| d[i] / r[i]);
        let l = n.iter().map(|v| v * v).sum::<f64>().sqrt();
        o.point([0, 1, 2].map(|i| m[i] + d[i] * r[i]), n.map(|v| v / l))
    }).collect();
    let at = |i: u32, k: u32| ids[(i * SIDES + k % SIDES) as usize];
    for i in 0..ROWS { for k in 0..SIDES { o.three([at(i, k), at(i, k + 1), at(i + 1, k + 1)]); o.three([at(i, k), at(i + 1, k + 1), at(i + 1, k)]) } }
}
/// one metre in half its width: a ring of lumps and two on top
pub fn shape(s: &mut Shapes) -> u32 {
    let mut o = Shape::new(s);
    (o.slot, o.finish, o.tint) = (1, [215, 0, 0], [1.0; 3]);
    for i in 0..5 { let (s, c) = (f64::from(i) * 1.257).sin_cos(); ball(&mut o, [c * 0.55, 0.26, s * 0.55], [0.44, 0.32, 0.4]) }
    ball(&mut o, [0.08, 0.55, 0.05], [0.42, 0.34, 0.4]);
    ball(&mut o, [-0.05, 0.85, -0.04], [0.24; 3]);
    o.done()
}
pub fn things(w: &World) -> impl Iterator<Item = Thing> + '_ {
    let (eye, shape) = (w.camera.eye, models().kit.heap);
    w.heaps.all.iter().filter(move |h| (h.at[0] - eye[0]).abs().max((h.at[2] - eye[2]).abs()) < SEEN).map(move |h| {
        let k = (h.r * h.left()).max(0.001);
        put(shape, [h.at[0], h.at[1] - 0.1 * h.r, h.at[2]], h.yaw, [k, k * 0.85, k], if h.white { WHITE } else { BROWN })
    })
}
