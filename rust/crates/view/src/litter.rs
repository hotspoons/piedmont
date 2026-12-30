//! Cups, cans, bottles, bags, boxes and paper, along the kerb, against walls and in the corners of car parks; where nobody has cleared up for a
//! long time, sacks and the odd tyre (`world/litter.ts` of the web game). No name is on any of them.
//! They are always the same ones in the same places. All that could ever lie there is made with the tile, each with how badly a place has to be
//! kept before it does; the renderer draws those that do, near the eye alone (`lies` in render/src/scene.rs), so the menu's upkeep is felt at once.
use crate::{drives::Town, figures::{models, root}, kept::Map, kit::Shape, props::put};
use piedmont_core::Long;
use piedmont_engine::{files::{breath, looked}, plan::Dense, site::Tile, water::Drawn};
use piedmont_render::{Shapes, Thing, Way};

type S = [f64; 3];
/// m: the squares it is dropped in, and how many places in each are looked at
const CELL: f64 = 6.0;
const TRIES: usize = 22;
/// how often each kind is met, and how much has to lie about before it is there at all
const KINDS: [(f64, f64); 10] = [(0.17, 0.0), (0.11, 0.0), (0.1, 0.0), (0.12, 0.0), (0.18, 0.0), (0.2, 0.0), (0.07, 0.0), (0.065, 0.3), (0.024, 0.45), (0.008, 0.6)];
const SCRAP: usize = 5;
const SACK: usize = 8;
/// more than this never lies anywhere (`lies`)
const MOST: f64 = 0.85;
/// what each is made of: white and brown paper, bare and painted tin, clear and green bottles, bags
const COLOURS: [[S; 4]; 10] = [
    [[0.62, 0.6, 0.55], [0.62, 0.6, 0.55], [0.36, 0.05, 0.04], [0.22, 0.14, 0.08]],
    [[0.42, 0.43, 0.44], [0.4, 0.04, 0.035], [0.04, 0.09, 0.28], [0.05, 0.2, 0.08]],
    [[0.3, 0.36, 0.38], [0.26, 0.33, 0.36], [0.06, 0.16, 0.05], [0.13, 0.06, 0.02]],
    [[0.58, 0.58, 0.57], [0.3, 0.2, 0.11], [0.05, 0.05, 0.055], [0.55, 0.54, 0.5]],
    [[0.5, 0.48, 0.42], [0.42, 0.39, 0.32], [0.52, 0.5, 0.46], [0.36, 0.32, 0.24]],
    [[0.55, 0.53, 0.5], [0.5, 0.3, 0.04], [0.42, 0.04, 0.035], [0.08, 0.14, 0.3]],
    [[0.6, 0.6, 0.57], [0.6, 0.58, 0.52], [0.34, 0.23, 0.13], [0.04, 0.04, 0.045]],
    [[0.3, 0.2, 0.11], [0.26, 0.17, 0.09], [0.34, 0.24, 0.14], [0.22, 0.15, 0.09]],
    [[0.012, 0.012, 0.014], [0.012, 0.012, 0.014], [0.5, 0.5, 0.48], [0.02, 0.022, 0.03]],
    [[0.018, 0.018, 0.019], [0.018, 0.018, 0.019], [0.022, 0.021, 0.02], [0.018, 0.018, 0.019]],
];

/// a number for two whole ones and a third, 0 to 1
fn h(a: i64, b: i64, k: u32) -> f64 {
    let v = (a as i32).wrapping_mul(374_761_393) ^ (b as i32).wrapping_mul(668_265_263) ^ (k as i32).wrapping_mul(1_274_126_177);
    let v = (v ^ (v as u32 >> 13) as i32).wrapping_mul(1_274_126_177);
    f64::from((v ^ (v as u32 >> 16) as i32) as u32) / 4_294_967_296.0
}
/// a face, flat: what is crumpled has an edge at every fold. Dark ones keep that whatever colour the thing is.
fn face(o: &mut Shape, p: &[S], dark: bool) {
    let (a, b) = ([0, 1, 2].map(|i| p[1][i] - p[0][i]), [0, 1, 2].map(|i| p[2][i] - p[0][i]));
    let n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let l = n.iter().map(|v| v * v).sum::<f64>().sqrt();
    if l < 1e-12 { return }
    o.slot = if dark { 0 } else { 1 };
    let ids: Vec<u32> = p.iter().map(|q| o.point(*q, n.map(|v| v / l))).collect();
    for i in 1..ids.len() - 1 { o.three([ids[0], ids[i], ids[i + 1]]) }
}
/// round and lying along x: rings by where they are, how wide, and whether that is its inside. Lit as round.
fn tube(o: &mut Shape, rings: &[(f64, f64, bool)], lie: f64) {
    const SIDES: usize = 9;
    for w in rings.windows(2) {
        let (dx, dr) = (w[1].0 - w[0].0, w[1].1 - w[0].1);
        let l = (dx * dx + dr * dr).sqrt().max(1e-9);
        o.slot = if w[0].2 && w[1].2 { 0 } else { 1 };
        let ids: Vec<[u32; 2]> = (0..=SIDES).map(|i| {
            let (s, c) = (i as f64 / SIDES as f64 * std::f64::consts::TAU).sin_cos();
            [w[0], w[1]].map(|r| o.point([r.0, lie + c * r.1, s * r.1], [-dr / l, c * dx / l, s * dx / l]))
        }).collect();
        for q in ids.windows(2) { o.three([q[0][0], q[1][0], q[0][1]]); o.three([q[1][0], q[1][1], q[0][1]]) }
    }
}
/// a sheet that was trodden on
fn sheet(o: &mut Shape, wide: f64, deep: f64, high: f64, n: i64, k: u32) {
    let at = |i: i64, j: i64| {
        let (u, v) = (i as f64 / n as f64 - 0.5, j as f64 / n as f64 - 0.5);
        let mid = 1.0 - 2.0 * u.abs().max(v.abs());
        [u * wide * (0.8 + 0.35 * h(i, j, k)), 0.006 + high * (0.25 * h(i, j, k) + mid * (0.5 + 0.5 * h(i, j, k + 1))), v * deep * (0.8 + 0.35 * h(j, i, k + 2))]
    };
    for j in 0..n { for i in 0..n { face(o, &[at(i, j), at(i, j + 1), at(i + 1, j)], false); face(o, &[at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)], false) } }
}
/// each at its own size in metres, lying down, y up from the ground
pub fn shapes(s: &mut Shapes) -> [u32; 10] {
    let mut make = |rough: u8, metal: u8, f: &dyn Fn(&mut Shape)| { let mut o = Shape::new(s); (o.finish, o.tint) = ([rough, metal, 0], [0.035, 0.032, 0.028]); f(&mut o); o.done() };
    [
        make(200, 0, &|o| tube(o, &[(-0.055, 0.001, false), (-0.055, 0.028, false), (0.05, 0.04, false), (0.055, 0.042, false), (0.05, 0.036, true), (-0.04, 0.012, true)], 0.034)),
        make(95, 200, &|o| tube(o, &[(-0.06, 0.001, false), (-0.06, 0.026, false), (-0.052, 0.032, false), (0.052, 0.032, false), (0.06, 0.026, false), (0.058, 0.001, false)], 0.032)),
        make(45, 0, &|o| tube(o, &[(-0.11, 0.001, false), (-0.11, 0.032, false), (0.03, 0.033, false), (0.075, 0.014, false), (0.1, 0.013, false), (0.112, 0.001, false)], 0.033)),
        make(110, 0, &|o| sheet(o, 0.34, 0.27, 0.13, 4, 11)),
        make(225, 0, &|o| sheet(o, 0.21, 0.28, 0.035, 3, 23)),
        make(180, 0, &|o| sheet(o, 0.1, 0.075, 0.02, 2, 31)),
        // a food box that has come open: the tray, and the lid leaning back from it
        make(200, 0, &|o| {
            let (w, d, high, t) = (0.1, 0.1, 0.045, 0.012);
            face(o, &[[-w + t, 0.008, -d + t], [-w + t, 0.008, d - t], [w - t, 0.008, d - t], [w - t, 0.008, -d + t]], false);
            for [a, b, c, e] in [[-1.0, -1.0, 1.0, -1.0], [1.0, -1.0, 1.0, 1.0], [1.0, 1.0, -1.0, 1.0], [-1.0, 1.0, -1.0, -1.0]] { face(o, &[[a * w, high, b * d], [c * w, high, e * d], [c * (w - t), 0.004, e * (d - t)], [a * (w - t), 0.004, b * (d - t)]], false) }
            face(o, &[[-w, high, d], [-w, high, -d], [-w - 0.07, high + 0.17, -d * 0.96], [-w - 0.07, high + 0.17, d * 0.96]], false);
        }),
        make(235, 0, &|o| sheet(o, 0.62, 0.46, 0.045, 3, 47)),
        // a tied sack, slumped
        make(90, 0, &|o| {
            const SIDES: i64 = 10;
            let rings = [(0.0, 0.17), (0.06, 0.27), (0.17, 0.29), (0.27, 0.23), (0.34, 0.11), (0.37, 0.035), (0.42, 0.06)];
            let at = |k: i64, j: usize| { let (s, c) = (k as f64 / SIDES as f64 * std::f64::consts::TAU).sin_cos(); let f = rings[j].1 * (0.84 + 0.32 * h(k % SIDES, j as i64, 61)); [c * f * 1.1, rings[j].0, s * f] };
            for j in 0..rings.len() - 1 { for k in 0..SIDES { face(o, &[at(k, j), at(k, j + 1), at(k + 1, j)], false); face(o, &[at(k + 1, j), at(k, j + 1), at(k + 1, j + 1)], false) } }
        }),
        // a tyre, flat on the ground
        make(220, 0, &|o| {
            const SIDES: usize = 16;
            let ring = [(0.2, 0.02, true), (0.31, 0.0, false), (0.33, 0.1, false), (0.31, 0.2, false), (0.2, 0.18, true), (0.19, 0.1, true)];
            for (j, a) in ring.iter().enumerate() { let b = ring[(j + 1) % ring.len()]; for k in 0..SIDES {
                let at = |r: (f64, f64, bool), k: usize| { let (s, c) = (k as f64 / SIDES as f64 * std::f64::consts::TAU).sin_cos(); [c * r.0, r.1, s * r.0] };
                face(o, &[at(*a, k), at(b, k), at(b, k + 1), at(*a, k + 1)], a.2 && b.2);
            } }
        }),
    ]
}

/// one that may lie there: where, which kind, a number of its own, and how much has to lie about for it to
#[derive(Clone, Copy, Debug)]
pub struct Bit { x: f64, z: f64, kind: usize, own: f64, need: f64 }
/// What may lie in a square of the map. `keeps`: how likely it is to stay at a place, 1 in a gutter or against a wall and 0 in a lane or a house, and 0 too where it is less than whoever asks has use for; `best`: the most that it is anywhere in the square.
fn cell(i: i64, j: i64, best: f64, keeps: impl Fn(f64, f64, f64) -> f64) -> Vec<Bit> {
    let mut out = vec![];
    // a corner where the wind drops it, and then a stretch with nothing
    let heap = 0.35 + 1.5 * h(i, j, 1).powi(3);
    for k in 0..TRIES as u32 {
        let r = h(i, j, 10 + k * 5);
        let least = r / (MOST * heap);
        if least > best { continue }
        let (x, z) = ((i as f64 + h(i, j, 11 + k * 5)) * CELL, (j as f64 + h(i, j, 12 + k * 5)) * CELL);
        let stays = keeps(x, z, least);
        if stays <= 0.0 || least > stays { continue }
        let mut pick = h(i, j, 13 + k * 5) * KINDS.iter().map(|k| k.0).sum::<f64>();
        let mut kind = KINDS.iter().position(|k| { pick -= k.0; pick <= 0.0 }).unwrap_or(0);
        // what nobody could walk past is never out in the open
        if kind >= SACK && stays < 0.9 { kind = SCRAP }
        out.push(Bit { x, z, kind, own: h(i, j, 14 + k * 5), need: (r / (heap * stays)).max(KINDS[kind].1) });
    }
    out
}
/// All that may lie on a tile, by squares; on what is drawn there (`ways`), for a road is not where the ground is.
pub async fn lie(t: &Tile, town: &Town, kept: &Map, water: &Drawn, ways: &[Way], idx: &[u32]) -> Vec<Thing> {
    if !t.fine { return vec![] }
    let plan = &town.plan;
    // `mid`: how far it is from the edge in the middle of its square, and how far off that middle is: mostly that is answer enough; `dense`: the town there
    let keeps = |x: f64, z: f64, least: f64, [mid, off]: [f64; 2], dense: f64, alone: bool| {
        let paved = |x: f64, z: f64| plan.parked(x, z) || plan.floored_at(x, z, dense);
        // (nor is there any use in how far off exactly a lawn's kerb is, for what would only lie at it)
        if least > 0.2 && mid - off > 1.1 && !paved(x, z) { return 0.0 }
        let d = if mid - off > 4.0 { 5.0 } else if mid + off < -0.75 { return 0.0 } else { plan.edge_in(x, z, 4.0).unwrap_or(5.0) };
        // (the wheels blow it out of the lanes, and the kerb stops it)
        if d < -0.75 { return 0.0 }
        let shut = || !alone && (plan.inside(x, z, 0.05) || t.beds.get().is_some_and(|b| b.wet(x, z, 0.4)));
        let open = if d < 1.1 { 1.0 } else if paved(x, z) { 0.0 } else if d < 4.0 { 0.2 } else { 0.04 };
        if open > 0.0 { return if open < least || shut() { 0.0 } else { open } }
        if least > 0.95 || shut() { return 0.0 }
        // and a wall stops it as well as a kerb does, and so does the edge of an island among the cars
        if plan.inside(x, z, 1.3) || [[0.8, 0.0], [-0.8, 0.0], [0.0, 0.8], [0.0, -0.8]].iter().any(|o| !paved(x + o[0], z + o[1])) { 0.95 } else { 0.36 }
    };
    let c = [t.spot(0.0, 0.0), t.spot(1.0, 0.0), t.spot(0.0, 1.0), t.spot(1.0, 1.0)];
    let [lo, hi] = [f64::min, f64::max].map(|f: fn(f64, f64) -> f64| [0, 1].map(|i| c.iter().map(|p| p[i]).reduce(f).unwrap()));
    let n = [0, 1].map(|i| (lo[i] / CELL).floor() as i64..=(hi[i] / CELL).floor() as i64);
    let mut bits: Vec<(Bit, f64)> = vec![];
    let town_there = Dense::of(plan, lo, hi).await;
    let wide = (n[0].end() - n[0].start()) / 2 + 1;
    let mut empty: Vec<Option<bool>> = vec![None; (wide * ((n[1].end() - n[1].start()) / 2 + 1)) as usize];
    for j in n[1].clone() { for i in n[0].clone() {
        if (i - n[0].start()) % 2 == 1 { breath().await }
        looked(1);
        let (x, z) = ((i as f64 + 0.5) * CELL, (j as f64 + 0.5) * CELL);
        // (far from any road and paving next to nothing stays, and most of that is known before anybody looks)
        // (of four squares at once, where there is none near any of them)
        let eight = ((j - n[1].start()) / 2 * wide + (i - n[0].start()) / 2) as usize;
        let nothing = *empty[eight].get_or_insert_with(|| plan.edge_in((i + 1) as f64 * CELL, (j + 1) as f64 * CELL, 9.0 + CELL * 0.7072).is_none());
        let mid = if nothing { 9.0 } else { plan.edge_in(x, z, 9.0).unwrap_or(9.0) };
        let near = mid < 8.3 || [[0.0, 0.0], [-3.0, -3.0], [3.0, -3.0], [-3.0, 3.0], [3.0, 3.0]].iter().any(|o| plan.parked(x + o[0], z + o[1]));
        let dense = town_there.at(x, z);
        // (no house in all of the square, nor a brook)
        let alone = !plan.inside(x, z, 4.4) && !t.beds.get().is_some_and(|b| b.wet(x, z, 4.7));
        for b in cell(i, j, if near { 1.0 } else { 0.04 }, |px, pz, least| { looked(1); keeps(px, pz, least, [mid, (px - x).long(pz - z)], dense, alone) }) { if let Some(y) = t.ground(b.x, b.z).filter(|y| water.deep(b.x, b.z, *y).is_none()) { bits.push((b, y)) } }
    } }
    // onto what lies over the ground there (a street's triangles are small, so the squares they are found by are too)
    
    const NONE: u32 = u32::MAX;
    let from = [0, 1].map(|i| (lo[i] / CELL).floor() * CELL);
    let wide = [0, 1].map(|i| ((hi[i] - from[i] + CELL) / 1.5).ceil() as usize + 1);
    // (negative ones go to the first, which costs a look and no more)
    let at = |v: f64, i: usize| (((v - from[i]) / 1.5).max(0.0) as usize).min(wide[i] - 1);
    // by square: the first that is in it; and by each: the next that is in the same
    let (mut first, mut next) = (vec![NONE; wide[0] * wide[1]], vec![NONE; bits.len()]);
    for (i, b) in bits.iter().enumerate() { let to = &mut first[at(b.0.z, 1) * wide[0] + at(b.0.x, 0)]; next[i] = std::mem::replace(to, i as u32) }
    let mut high: Vec<f64> = bits.iter().map(|b| b.1).collect();
    for some in idx.chunks(3 * 256) {
        for i in some.chunks_exact(3) {
            let c = [0, 1, 2].map(|k| ways[i[k] as usize].at.map(f64::from));
            let of = |k: usize, f: fn(f64, f64) -> f64| at(f(f(c[0][k], c[1][k]), c[2][k]), k / 2);
            for z in of(2, f64::min)..=of(2, f64::max) { for x in of(0, f64::min)..=of(0, f64::max) {
                let mut n = first[z * wide[0] + x];
                while n != NONE {
                    looked(1);
                    let (b, ground) = &bits[n as usize];
                    let one = n as usize;
                    n = next[one];
                    let side = |p: usize, q: usize| (c[q][0] - c[p][0]) * (b.z - c[p][2]) - (c[q][2] - c[p][2]) * (b.x - c[p][0]);
                    let d = [side(1, 2), side(2, 0), side(0, 1)];
                    let sum: f64 = d.iter().sum();
                    if sum.abs() < 1e-9 || !(d.iter().all(|v| *v >= 0.0) || d.iter().all(|v| *v <= 0.0)) { continue }
                    let y = (0..3).map(|k| c[k][1] * d[k]).sum::<f64>() / sum;
                    // (not up on a bridge)
                    if (y - ground).abs() < 1.2 { let to = &mut high[one]; *to = to.max(y) }
                }
            } }
        }
        breath().await;
    }
    let shapes = models().kit.litter;
    let mut out = Vec::with_capacity(bits.len());
    for (k, ((b, _), y)) in bits.iter().zip(high).enumerate() {
        if k % 512 == 511 { breath().await }
        let size = 0.85 + 0.35 * b.own;
        let mut one = put(shapes[b.kind], [b.x, y + 0.004, b.z], b.own * 43.98, [size; 3], [0.0; 3]);
        // (rain and feet have been over it: none is as white as it was)
        let old = 0.55 + 0.45 * h(k as i64, 7, 3);
        for i in 0..3 { one.tint[0][i] = root(COLOURS[b.kind][(b.own * 997.0) as usize % 4].map(|v| v * old))[i] }
        one.tint[0][3] = (kept.at(b.x, b.z) * 254.0).round() as u8;
        one.tint[1][3] = (b.need * 255.0).ceil().min(255.0) as u8;
        out.push(one);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn it_lies_in_gutters_and_not_in_lanes() {
        // (a road along x, 4 m to each side of 0, and its gutters)
        let keeps = |_: f64, z: f64, _: f64| if z.abs() < 3.2 { 0.0 } else if z.abs() < 5.0 { 1.0 } else { 0.04 };
        let all: Vec<Bit> = (0..100).flat_map(|i| (-4..4).flat_map(move |j| cell(i, j, 1.0, keeps))).collect();
        let many = |f: &dyn Fn(&Bit) -> bool| all.iter().filter(|b| f(b)).count();
        assert_eq!(many(&|b| b.z.abs() < 3.2), 0);
        assert!(many(&|b| b.z.abs() < 5.0) > many(&|b| b.z.abs() >= 5.0));
        // an ordinary street has some, and one that is let go several times as many
        let (some, most) = (many(&|b| b.need <= 0.22), many(&|b| b.need <= 0.85));
        assert!(some > 40 && most > some * 3, "{some} and {most}");
        assert!(all.iter().all(|b| b.kind < SACK || b.need >= 0.45));
    }
    #[test]
    fn every_kind_has_a_shape() {
        let mut s = Shapes::default();
        let all = shapes(&mut s);
        for k in all { let (_, n, r) = s.parts[k as usize]; assert!(n >= 24 && r > 0.02 && r < 0.6, "{k}: {n} corners, {r} m") }
    }
}
