//! What is drawn of a tunnel besides its walls (the engine's tunnel.rs): the ground cut open where the road goes in, and its lamps.
use piedmont_engine::{files::breath, plan::Plan, site::Tile, tunnel::{self, Mouth}, World};
use piedmont_render::{Corner, Lamp, Thing};
use std::array::from_fn;

type P = [f64; 2];
/// a warm white, as light
const GLOW: [f32; 3] = [3.6, 3.3, 2.7];

fn between(a: &Corner, b: &Corner, t: f32) -> Corner {
    // (the fourth number of the way it faces is a kind, and is not between two others)
    Corner { at: from_fn(|i| a.at[i] + (b.at[i] - a.at[i]) * t), n: from_fn(|i| if i == 3 { a.n[3] } else { (f32::from(a.n[i]) + (f32::from(b.n[i]) - f32::from(a.n[i])) * t) as i16 }), uv: from_fn(|i| a.uv[i] + (b.uv[i] - a.uv[i]) * t) }
}
/// What of a flat piece is outside a hole, cut along the hole's sides.
fn outside(m: &Mouth, p: [Corner; 3], out: &mut Vec<Vec<Corner>>) {
    let mut left = p.to_vec();
    let mut parts = vec![];
    for side in 0..6 {
        let far: Vec<f64> = left.iter().map(|c| m.sides(c.at.map(f64::from))[side]).collect();
        let (mut within, mut without) = (vec![], vec![]);
        for i in 0..left.len() {
            let j = (i + 1) % left.len();
            if far[i] > 0.0 { within.push(left[i]) } else { without.push(left[i]) }
            if (far[i] > 0.0) != (far[j] > 0.0) { let c = between(&left[i], &left[j], (far[i] / (far[i] - far[j])) as f32); within.push(c); without.push(c) }
        }
        // (no corner of it is in there: it is whole)
        if within.len() < 3 { return out.push(p.to_vec()) }
        if without.len() > 2 { parts.push(without) }
        left = within;
    }
    out.append(&mut parts);
}
/// Cuts the ground open where a road goes into the hill.
pub async fn open(mouths: &[Mouth], mid: P, ground: &mut Vec<Corner>, idx: &mut Vec<u32>) {
    let reach = ground.iter().step_by(37).map(|c| (f64::from(c.at[0]) - mid[0]).abs().max((f64::from(c.at[2]) - mid[1]).abs())).fold(0.0, f64::max) * 1.5 + 60.0;
    for m in mouths.iter().filter(|m| m.near(mid, reach)) {
        breath().await;
        let r = (tunnel::CUT + m.half) as f32;
        let (x, z) = (m.at[0] as f32, m.at[1] as f32);
        let mut new = vec![];
        let mut kept = Vec::with_capacity(idx.len());
        for (i, t) in idx.chunks_exact(3).enumerate() {
            if i % 16384 == 16383 { breath().await }
            let p: [Corner; 3] = from_fn(|k| ground[t[k] as usize]);
            let clear = |k: usize, v: f32| p.iter().all(|c| c.at[k] < v - r) || p.iter().all(|c| c.at[k] > v + r);
            if clear(0, x) || clear(2, z) { kept.extend_from_slice(t); continue }
            let had = new.len();
            outside(m, p, &mut new);
            if new.len() == had + 1 && new[had].len() == 3 && (0..3).all(|k| new[had][k].at == p[k].at) { new.pop(); kept.extend_from_slice(t) }
        }
        for q in new { let f = ground.len() as u32; for i in 2..q.len() as u32 { kept.extend([f, f + i - 1, f + i]) } ground.extend(q) }
        *idx = kept;
    }
}
/// the lamps of the tunnels under a tile
fn hung(t: &Tile, plan: &Plan) -> Vec<([[f64; 3]; 2], P)> {
    plan.decks.all.iter().filter(|d| d.under.is_some()).flat_map(|d| tunnel::lamps(d, &|p| t.beside(p[0], p[1]))).filter(|l| t.ground(l.0[0][0], l.0[0][2]).is_some()).collect()
}
/// their glasses, which are lit by day too
pub fn glass(t: &Tile, plan: &Plan) -> Vec<Thing> {
    let lens = crate::figures::models::models().kit.lens;
    hung(t, plan).into_iter().flat_map(|(at, d)| at.map(|p| {
        // (a disc that looks along its z, turned to look down, and drawn out along the road)
        let (long, wide) = (10.0, 1.2);
        Thing { shape: lens, m: [[(d[0] * long) as f32, (-d[1] * wide) as f32, 0.0, p[0] as f32], [0.0, 0.0, -1.0, p[1] as f32 + 0.1], [(d[1] * long) as f32, (d[0] * wide) as f32, 0.0, p[2] as f32]], tint: [[255, 250, 232, 255]; 4] }
    })).collect()
}
/// and their light, at night: one of each pair is enough
pub fn lamps(t: &Tile, plan: &Plan) -> Vec<Lamp> {
    hung(t, plan).into_iter().enumerate().map(|(i, (at, _))| { let p = at[i % 2]; Lamp { at: [p[0] as f32, p[1] as f32 - 0.1, p[2] as f32], range: 17.0, dir: [0.0, -1.0, 0.0], inner: 0.5, colour: GLOW, outer: -0.1, glass: [0.0; 3], wide: 0.0 } }).collect()
}
/// For whoever is in a tunnel: the holes that anything outside can be seen through. None: there is no roof over the eye.
pub fn holes(w: &World) -> Option<Vec<[[f32; 3]; 4]>> {
    let (s, e) = (w.site.as_ref()?, w.camera.eye);
    s.decks.roofed(e[0], e[2], e[1]).then(|| s.decks.mouths.iter().filter(|m| m.near([e[0], e[2]], 800.0)).filter_map(|m| m.from_inside(e)).map(|q| q.map(|p| p.map(|v| v as f32))).collect())
}
/// the stretches of road near the eye that no sea lies on, the nearest first
pub fn dry(w: &World) -> Vec<[f32; 5]> {
    let Some(s) = &w.site else { return vec![] };
    let e = w.camera.eye;
    let mut near: Vec<_> = s.decks.dry.iter().map(|d| (d.off(e[0], e[2]), d)).filter(|d| d.0 < 3000.0).collect();
    near.sort_by(|a, b| a.0.total_cmp(&b.0));
    near.iter().take(piedmont_render::DRY).map(|(_, d)| [d.a[0] as f32, d.a[1] as f32, d.b[0] as f32, d.b[1] as f32, d.half as f32]).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn size(p: &[Corner]) -> f64 { (2..p.len()).map(|i| { let v = |k: usize| [f64::from(p[k].at[0] - p[0].at[0]), f64::from(p[k].at[2] - p[0].at[2])]; let (a, b) = (v(i - 1), v(i)); (a[1] * b[0] - a[0] * b[1]) / 2.0 }).sum() }
    #[test]
    fn a_hole_is_as_large_as_it_should_be() {
        let c = |x: f32, z: f32| Corner { at: [x, 2.0, z], n: [0, 32767, 0, 0], uv: [0.0; 2] };
        let m = Mouth { at: [0.0, 0.0], way: [0.6, 0.8], y: 0.0, slope: 0.0, half: 5.0, high: 5.0, long: [-8.0, 8.0] };
        let mut out = vec![];
        for t in [[c(-40.0, -40.0), c(-40.0, 40.0), c(40.0, 40.0)], [c(-40.0, -40.0), c(40.0, 40.0), c(40.0, -40.0)]] { outside(&m, t, &mut out) }
        let all: f64 = out.iter().map(|p| size(p)).sum();
        assert!((all - (6400.0 - 160.0)).abs() < 0.1, "{all}");
        assert!(out.iter().all(|p| size(p) >= 0.0), "all look up");
    }
}
