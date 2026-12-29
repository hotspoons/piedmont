//! What power lines hang from, and their wires (`world/power.ts`): a wooden pole with its arm, a frame of two, and a
//! lattice tower for two circuits. Everything is in heights of the thing itself, as `Support::spot` has it.
use crate::house::Build;
use crate::props::{put, Shape};
use piedmont_engine::{files::breath, power::{Kind, Power, Support}, site::Tile, solid::foot as key, stand::{Made, Post}, wreck::tree};
use piedmont_render::{Foot, Part, Shapes};

type S = [f64; 3];
const WOOD: S = [0.374, 0.317, 0.263];
const STEEL: S = [0.584, 0.588, 0.584];

/// a bar of three sides from one place to another, `r` thick to its corners; `b`: at its other end
fn bar(out: &mut Build, s: &Support, foot: f64, a: S, b: S, r: [f64; 2], tint: S) {
    let d = [0, 1, 2].map(|i| b[i] - a[i]);
    let l = d.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9);
    let d = d.map(|v| v / l);
    let cross = |a: S, b: S| [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let u = cross(d, if d[1].abs() < 0.8 { [0.0, 1.0, 0.0] } else { [1.0, 0.0, 0.0] });
    let l = u.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9);
    let u = u.map(|v| v / l);
    let w = cross(d, u);
    let at = |p: S, k: usize, r: f64| { let t = k as f64 * std::f64::consts::TAU / 3.0; let q = s.spot(foot, [0, 1, 2].map(|i| p[i] + (u[i] * t.cos() + w[i] * t.sin()) * r)); [q[0], -q[2], q[1]] };
    for k in 0..3 { out.plain(&[at(a, k, r[0]), at(a, k + 1, r[0]), at(b, k + 1, r[1]), at(b, k, r[1])], tint) }
}
/// half the width of a tower's body at a height: splayed feet, a waist under the first arm, a narrow cage
fn body(h: f64) -> f64 { if h < 0.62 { 0.1 + (0.027 - 0.1) * (h / 0.62) } else { 0.027 - 0.012 * ((h - 0.62) / 0.3) } }

/// `whole`: with all its small bars
fn stand(out: &mut Build, s: &Support, foot: f64, whole: bool) {
    let mut put = |a: S, b: S, r: [f64; 2]| bar(out, s, foot, a, b, r, if s.kind == Kind::Pole { WOOD } else { STEEL });
    let hangs = Support::hangs(s.kind);
    match s.kind {
        Kind::Pole => {
            put([0.0, -0.03, 0.0], [0.0, 1.0, 0.0], [0.016, 0.011]);
            put([-0.115, 0.932, 0.014], [0.115, 0.932, 0.014], [0.007; 2]);
            if !whole { return }
            for x in [-0.06, 0.06] { put([x, 0.93, 0.012], [0.0, 0.88, 0.012], [0.002; 2]) }
            for [x, _] in &hangs[..3] { put([*x, 0.938, 0.014], [*x, 0.956, 0.014], [0.0045, 0.003]) }
        }
        Kind::Portal => {
            for x in [-0.17, 0.17] { put([x, -0.04, 0.0], [x, 1.0, 0.0], [0.014, 0.009]) }
            put([-0.3, 0.865, 0.0], [0.3, 0.865, 0.0], [0.009; 2]);
            for k in [-1.0, 1.0] { put([-0.17 * k, 0.8, 0.0], [0.17 * k, 0.52, 0.0], [0.0045; 2]) }
            for [x, _] in &hangs[..3] { put([*x, 0.86, 0.0], [*x, 0.8, 0.0], [0.0045; 2]) }
        }
        Kind::Tower => {
            const LEVELS: [f64; 11] = [0.0, 0.2, 0.35, 0.46, 0.55, 0.62, 0.68, 0.74, 0.8, 0.86, 0.92];
            let corner = |k: usize, h: f64| { let (x, z) = [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)][k % 4]; [x * body(h), h, z * body(h)] };
            for k in 0..4 {
                let f = corner(k, 0.0);
                // the leg runs on into the ground: a hillside falls away under one foot of the four
                put([f[0] * 1.05, -0.06, f[2] * 1.05], corner(k, 0.62), [0.0045; 2]);
                put(corner(k, 0.62), corner(k, 0.92), [0.0035; 2]);
                put(corner(k, 0.92), [0.0, 1.0, 0.0], [0.0025; 2]);
                for i in 0..if whole { LEVELS.len() - 1 } else { 4 } {
                    put(corner(k, LEVELS[i]), corner(k + 1, LEVELS[i + 1]), [0.002; 2]);
                    if !whole { continue }
                    put(corner(k + 1, LEVELS[i]), corner(k, LEVELS[i + 1]), [0.002; 2]);
                    if i > 0 { put(corner(k, LEVELS[i]), corner(k + 1, LEVELS[i]), [0.002; 2]) }
                }
            }
            for [x, y] in &hangs[..6] {
                let (side, top) = (x.signum(), y + 0.055);
                let (w, tip) = (body(top), [*x, top, 0.0]);
                for f in [-1.0, 1.0] { put([side * w, top, f * w], tip, [0.0024; 2]); if whole { put([side * w, top + 0.035, f * w], tip, [0.002; 2]) } }
                put(tip, [*x, *y, 0.0], [0.0045; 2]);
            }
        }
    }
}
/// a wooden pole on its own, a metre high, its line to the south
pub fn shape(s: &mut Shapes) -> u32 {
    let (mut b, mut o) = (Build::default(), Shape::new(s));
    stand(&mut b, &Support { at: [0.0; 2], z: 0.0, high: 1.0, kind: Kind::Pole, yaw: 0.0 }, 0.0, true);
    let ids: Vec<u32> = b.v.iter().map(|v| { o.tint = [0, 1, 2].map(|i| (f64::from(v.tint[i]) / 255.0).powi(2)); o.point(v.at.map(f64::from), [0, 1, 2].map(|i| f64::from(v.n[i]) / 32767.0)) }).collect();
    for t in b.idx.chunks_exact(3) { o.three([0, 1, 2].map(|i| ids[t[i] as usize])) }
    o.done()
}
/// m: how thick a wooden pole is, to its middle; and kg
const THICK: f64 = 0.17;
const HEAVY: f64 = 600.0;
/// What of a map's lines stands on a tile, and the wires that begin there. A wooden pole breaks as a tree so thick does,
/// a little harder, and the wires on both sides of it are gone with it.
pub async fn lines(t: &Tile, p: &Power, out: &mut Build, posts: &mut Vec<Post>, feet: &mut Vec<Foot>) -> Vec<[[f32; 3]; 2]> {
    let mut wires = vec![];
    let foot = |s: &Support| t.beside(s.at[0], s.at[1]).unwrap_or(s.z);
    for s in &p.supports {
        if t.ground(s.at[0], s.at[1]).is_none() { continue }
        let (y, first) = (foot(s), out.v.len() as u32);
        stand(out, s, y, t.fine);
        if s.kind == Kind::Pole {
            let loose = put(crate::figures::models().kit.utility, [s.at[0], y, s.at[1]], s.yaw, [s.high; 3], [1.0; 3]);
            feet.push(Foot { at: key(s.at), part: Part::Walls(first, out.v.len() as u32, Some(loose)) });
            posts.push(Post::new(s.at, y, THICK, s.high).breaks(tree(THICK, 1.2) / 1000.0, HEAVY).of(Made::Wood));
        }
        breath().await
    }
    for s in &p.spans {
        if t.ground(s.ends[0].at[0], s.ends[0].at[1]).is_none() { continue }
        let first = wires.len() as u32;
        wires.extend(s.wires([foot(&s.ends[0]), foot(&s.ends[1])]).into_iter().map(|(a, b)| [a.map(|v| v as f32), b.map(|v| v as f32)]));
        feet.extend(s.ends.iter().filter(|e| e.kind == Kind::Pole).map(|e| Foot { at: key(e.at), part: Part::Wires(first, wires.len() as u32) }));
        breath().await;
    }
    wires
}
