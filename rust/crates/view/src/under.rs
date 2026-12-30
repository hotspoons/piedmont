//! What grows under the trees and round the houses, and in rows on the fields: which low plant stands where, on one fine tile
//! (flora/undergrowth.ts, world/beds.ts, world/strays.ts and world/crops.ts of the web game). Everything comes from the plan, the ground, the
//! measured crowns and how well a place is kept; a plant's own numbers come from where it stands, so that two tiles agree and every load is the same.
//! What each of them looks like is in trees/small.rs; the grass between them is the meadow's (render/src/meadow.rs), and none of it is solid.
use piedmont_core::Long;
use crate::{building::{class, front, house_hash, walls, Class, P}, drives::Town, kept::Map, trees::{hash, own, small::{Low, PIECE}, Grove}};
use piedmont_engine::{files::{breath, looked}, plan::{from_ring, within, Building, Crop, Dense, Land, Zone}, site::Tile, stand::{Made, Post}, water::Drawn};
use piedmont_render::{House, Tree};

/// m: the squares that are asked what grows on them, and those within which plants follow each other in the list
const CELL: f64 = 4.0;
const HEAP: f64 = 24.0;
/// Plants to a square metre. A shrub needs light and a wood's edge has it; deep inside there are ferns, seedlings and leaves.
type Mix = &'static [(What, f64)];
#[derive(Clone, Copy, PartialEq)]
enum What { Plant(Low), Sapling }
use What::{Plant, Sapling};
const WOOD: Mix = &[(Plant(Low::Fern), 0.045), (Plant(Low::Spicebush), 0.032), (Plant(Low::Laurel), 0.01), (Sapling, 0.018), (Plant(Low::Dock), 0.02)];
const EDGE: Mix = &[(Plant(Low::Fern), 0.02), (Plant(Low::Spicebush), 0.06), (Plant(Low::Laurel), 0.006), (Sapling, 0.03), (Plant(Low::Goldenrod), 0.05), (Plant(Low::Dock), 0.06)];
const FIELD: Mix = &[(Plant(Low::Goldenrod), 0.045), (Plant(Low::Dock), 0.03), (Sapling, 0.0012)];
const VERGE: Mix = &[(Plant(Low::Goldenrod), 0.02), (Plant(Low::Dock), 0.05)];

/// one of them where it stands; `wide`: against how wide it grows
fn one(g: &Grove, l: Low, at: [f64; 3], tall: f64, wide: f64, deep: f64) -> Tree {
    let two = |v: f64| (v.clamp(0.0, 1.0) * 65535.0) as u16;
    Tree { at: at.map(|v| v as f32), tall: tall as f32, set: [g.low(l) as u8, (deep * 255.0) as u8, (own(at[0], at[2]) * 255.0) as u8, 0], turn: [two(own(at[0] - 7.7, at[2] + 3.9)), two(wide / 4.0)], lean: [0; 2] }
}
/// smooth, 0 to 1, over some eleven metres: what grows by its own seed or root grows in company
fn drift(x: f64, z: f64, salt: i64) -> f64 {
    let (u, v) = (x / 11.0, z / 11.0);
    let (i, k) = (u.floor(), v.floor());
    let s = |t: f64| t * t * (3.0 - 2.0 * t);
    let (a, b, i, k) = (s(u - i), s(v - k), i as i64, k as i64);
    let h = |i, k| hash(i, k, salt);
    (h(i, k) * (1.0 - a) + h(i + 1, k) * a) * (1.0 - b) + (h(i, k + 1) * (1.0 - a) + h(i + 1, k + 1) * a) * b
}

/// a box round a tile's ground
fn reach(t: &Tile) -> [P; 2] {
    let c = [t.spot(0.0, 0.0), t.spot(1.0, 0.0), t.spot(0.0, 1.0), t.spot(1.0, 1.0)];
    [f64::min, f64::max].map(|f: fn(f64, f64) -> f64| [0, 1].map(|i| c.iter().map(|p| p[i]).reduce(f).unwrap()))
}
/// The fields whose rows are on a tile, for whoever plants them and whoever paints the ground between: tilled earth, or none where the crop is sown broadcast.
pub fn fields<'a>(t: &Tile, town: &'a Town) -> Vec<(&'a Land, Crop)> {
    let [lo, hi] = reach(t);
    town.plan.fields().filter(|(l, _)| (0..2).all(|i| l.lo[i] <= hi[i] && l.hi[i] >= lo[i])).collect()
}
/// the way the rows of a field run, east and south: along its longest side, as whoever turns a tractor would have it
fn rows(ring: &[P]) -> P {
    let mut sums: Vec<(P, f64)> = vec![];
    for (i, a) in ring.iter().enumerate() {
        let b = ring[(i + 1) % ring.len()];
        let l = (b[0] - a[0]).long(b[1] - a[1]);
        if l < 0.5 { continue }
        let d = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
        // (a side in pieces is one side still)
        match sums.iter_mut().find(|s| (s.0[0] * d[0] + s.0[1] * d[1]).abs() > 0.995) { Some(s) => s.1 += l, None => sums.push((d, l)) }
    }
    sums.into_iter().max_by(|a, b| a.1.total_cmp(&b.1)).map_or([1.0, 0.0], |s| s.0)
}
/// m: how far from its edge a field is planted
pub const EDGE_OF: f64 = 2.6;
/// Is a place of a field worked? Not along its edge, on a road, a track or a stream, by a house, or under trees.
pub fn worked(t: &Tile, town: &Town, l: &Land, x: f64, z: f64, by: f64) -> bool {
    looked(l.ring.len());
    let p = &town.plan;
    within(&l.ring, x, z) && from_ring(&l.ring, x, z) > by && t.over(x, z).is_none_or(|[u, v]| t.crowns.as_ref().is_none_or(|c| c.at(u, v) < 2.5))
        && p.edge_in(x, z, by + 2.0).is_none_or(|d| d > by + 2.0) && p.trails.edge_in(x, z, by + 0.5, |_| true).is_none_or(|h| h.d > by + 0.5)
        && !t.beds.get().is_some_and(|b| b.wet(x, z, by + 1.5)) && !p.inside(x, z, by + 4.0) && !p.parked(x, z)
}
async fn crops(t: &Tile, town: &Town, g: &Grove, water: &Drawn, out: &mut Vec<Tree>) {
    let [lo, hi] = reach(t);
    for (l, c) in fields(t, town) {
        let kind = match c { Crop::Corn => Low::Corn, Crop::Soy => Low::Soy, _ => continue };
        let d = rows(&l.ring);
        // across the rows, and along them
        let of = |x: f64, z: f64| [x * d[1] - z * d[0], x * d[0] + z * d[1]];
        let (from, to) = ([0, 1].map(|i| l.lo[i].max(lo[i])), [0, 1].map(|i| l.hi[i].min(hi[i])));
        let mut span = [[f64::MAX, f64::MIN]; 2];
        for (x, z) in [(from[0], from[1]), (to[0], from[1]), (from[0], to[1]), (to[0], to[1])] { for (s, v) in span.iter_mut().zip(of(x, z)) { *s = [s[0].min(v), s[1].max(v)] } }
        let n = [0, 1].map(|i| (span[i][0] / PIECE[i]).floor() as i64..=(span[i][1] / PIECE[i]).ceil() as i64);
        let yaw = (d[0].atan2(d[1]) / std::f64::consts::TAU).rem_euclid(1.0);
        for i in n[0].clone() {
            for k in n[1].clone() {
                let (a, b) = ((i as f64 + 0.5) * PIECE[0], (k as f64 + 0.5) * PIECE[1]);
                let (x, z) = (a * d[1] + b * d[0], -a * d[0] + b * d[1]);
                if x < from[0] || z < from[1] || x > to[0] || z > to[1] { continue }
                let Some(y) = t.ground(x, z) else { continue };
                if water.deep(x, z, y).is_some() || !worked(t, town, l, x, z, EDGE_OF) { continue }
                // (some of it stands in a wet place, or came up late)
                let tall = kind.tall() * (0.86 + 0.2 * drift(x * 0.6, z * 0.6, 61) + 0.05 * hash(i, k, 62));
                let mut one = one(g, kind, [x, y, z], tall, kind.tall() / tall, 0.0);
                // (turned about, a piece is another piece)
                one.turn[0] = (((yaw + if hash(i, k, 63) < 0.5 { 0.5 } else { 0.0 }) % 1.0) * 65535.0) as u16;
                out.push(one);
            }
            breath().await;
        }
    }
}

/// a number out of a house's own and a place in its bed
fn between(h: u32, k: u32) -> f64 { let v = (h ^ (k + 1).wrapping_mul(0x9e37_79b1)).wrapping_mul(0x85eb_ca6b); let v = (v ^ (v >> 13)).wrapping_mul(0xc2b2_ae35); f64::from(v ^ (v >> 16)) / 4_294_967_296.0 }
/// The shrubs along the foot of a house, x east and y NORTH: a clipped row under the front windows, something taller at the corners, a gap at each of its
/// `doors` (from where to where, on the ground), and down the sides whatever was left over. `kept`: neglected ones are higher, and some of them are gone.
fn beds(b: &Building, street: Option<P>, doors: &[[P; 2]], kept: f64) -> Vec<(Low, P, f64)> {
    let (ring, cls) = (b.ring.iter().map(|p| [p[0], -p[1]]).collect::<Vec<P>>(), class(b.height, b.area));
    if matches!(cls, Class::Shed | Class::Block) || ["garage", "garages", "shed", "carport", "industrial", "warehouse", "retail", "barn", "roof"].contains(&b.tag("building")) { return vec![] }
    let (h, w, house) = (house_hash(ring[0]), walls(&ring), cls == Class::House);
    if between(h, 1) > if house { 0.88 } else { 0.45 } { return vec![] }
    let Some(first) = front(&w, street) else { return vec![] };
    let (row, corner) = (if between(h, 2) < 0.6 { Low::Boxwood } else { Low::Azalea }, if between(h, 3) < 0.5 { Low::Spicebush } else { Low::Laurel });
    let let_go = ((kept - 0.5) * 2.0).clamp(0.0, 1.0);
    let (clipped, gap) = ((0.6 + 0.5 * between(h, 4)) * (1.0 + 0.7 * let_go), if row == Low::Boxwood { 0.95 } else { 1.25 } * (0.9 + 0.3 * between(h, 5)));
    let mut out = vec![];
    for (i, wall) in w.iter().enumerate() {
        let (from, to, share) = if i == first { (0.5, wall.len - 0.5, if house { 0.93 } else { 0.85 }) } else if house && wall.len > 5.0 && between(h, 6 + i as u32) < 0.4 { (1.2, wall.len - 1.2, 0.45) } else { continue };
        let share = share * (1.0 - 0.3 * let_go);
        let (mut at, mut k) = (from, 0);
        while at <= to {
            let (now, r) = (at, between(h, 40 + i as u32 * 97 + k * 3));
            let end = i == first && (now - from < gap * 0.5 || to - now < gap);
            at += gap;
            k += 1;
            if r > share { continue }
            let p = wall.at(now, if end { 1.25 } else { 1.0 } + 0.12 * (between(h, 38 + i as u32 * 97 + k * 3) - 0.5));
            // clear of a door and its steps, and of what leads to it
            let shut = doors.iter().any(|d| {
                let (v, q) = ([d[1][0] - d[0][0], d[1][1] - d[0][1]], [p[0] - d[0][0], p[1] - d[0][1]]);
                let l = v[0].long(v[1]).max(1e-6);
                let (along, off) = ((q[0] * v[0] + q[1] * v[1]) / l, (q[0] * v[1] - q[1] * v[0]) / l);
                along > -1.0 && along < l + 1.0 && off.abs() < 3.0
            });
            if shut { continue }
            out.push(if end { (corner, p, 1.3 + 0.7 * r / share) } else { (row, p, clipped * (0.92 + 0.16 * r / share)) });
        }
    }
    out
}

/// What comes up along the lines a mower and a broom cannot follow: how far apart the places are, how many of them where nobody cares at all, how far to the side, and how high.
struct Stray { step: f64, share: f64, off: [f64; 2], tall: [f64; 2] }
const FENCE: Stray = Stray { step: 0.42, share: 0.72, off: [0.02, 0.24], tall: [0.28, 0.95] };
const RAIL: Stray = Stray { step: 0.38, share: 0.8, off: [-0.2, 0.35], tall: [0.25, 0.8] };
const LOT: Stray = Stray { step: 0.5, share: 0.6, off: [0.05, 0.4], tall: [0.18, 0.75] };
const POLE: Stray = Stray { step: 0.13, share: 0.75, off: [0.05, 0.22], tall: [0.2, 0.7] };
/// along a line from `a` to `b`; `side`: which side it stands on, 0 for either
fn along(s: &Stray, a: P, b: P, side: f64, kept: &Map, mut put: impl FnMut(Low, f64, f64, f64)) {
    let d = [b[0] - a[0], b[1] - a[1]];
    let len = d[0].long(d[1]);
    if len < 0.1 { return }
    let (u, i, j) = ([d[0] / len, d[1] / len], (a[0] * 10.0).round() as i64, (a[1] * 10.0).round() as i64);
    for k in 0..(len / s.step) as i64 {
        let h = |n: i64| hash(i, j, k * 7 + n);
        let (at, off, to) = ((k as f64 + h(1)) * s.step, s.off[0] + (s.off[1] - s.off[0]) * h(2), if side != 0.0 { side } else if h(3) < 0.5 { -1.0 } else { 1.0 });
        let (x, z) = (a[0] + u[0] * at - u[1] * off * to, a[1] + u[1] * at + u[0] * off * to);
        // (as much as `weeds` of world/upkeep.ts, in company: a thick yard of it, and then none)
        let much = (0.42 + (f64::from(kept.at(x, z)) - 0.5) * 0.9).clamp(0.0, 1.0);
        let crowd = drift(x * 4.2, z * 4.2, 21) * 0.7 + drift(x * 1.2, z * 1.2, 22) * 0.6;
        if h(4) > s.share * much.powf(1.15) * crowd * 1.75 { continue }
        let (pick, t) = (h(5), h(6));
        let tall = (s.tall[0] + (s.tall[1] - s.tall[0]) * t * t) * (0.55 + 0.6 * much);
        put(if pick < 0.76 { Low::Tuft } else if pick < 0.95 { Low::Dock } else { Low::Goldenrod }, x, z, if pick >= 0.76 && pick < 0.95 { tall * 0.6 } else { tall });
    }
}

/// Every low plant of a tile. `houses`, `stood`: the corners of its buildings and which are whose, for where their doors are; `posts`: what stands about; `edges`: the picture that says what the ground is (`cover`), the last of each four numbers how far off a road is.
pub async fn grow(t: &Tile, town: &Town, g: &Grove, kept: &Map, water: &Drawn, edges: Option<&[u8]>, houses: &[House], stood: &[([u64; 2], [u32; 2])], posts: &[Post]) -> Vec<Tree> {
    let mut out = vec![];
    if !t.fine { return out }
    let plan = &town.plan;
    // nothing of it on what is laid, in a house, on a car park or in a stream
    let free = |x: f64, z: f64, by: f64| {
        !plan.parked(x, z) && t.ground(x, z).is_some_and(|y| water.deep(x, z, y).is_none()) && !t.beds.get().is_some_and(|b| b.wet(x, z, 0.3)) && plan.edge_in(x, z, by + 0.1).is_none_or(|d| d > by) && plan.walks.edge_in(x, z, by + 0.1, |_| true).is_none_or(|h| h.d > by) && plan.trails.edge_in(x, z, 2.0, |_| true).is_none_or(|h| h.d > if plan.trails[h.who].name == "rail" { 1.6 } else { by * 0.6 })
    };
    crops(t, town, g, water, &mut out).await;
    for (i, b) in plan.buildings.iter().enumerate() {
        let id = b.mid.map(f64::to_bits);
        if t.ground(b.mid[0], b.mid[1]).is_none() { continue }
        let Some((_, [a, e])) = stood.iter().find(|s| s.0 == id) else { continue };
        breath().await;
        looked((e - a) as usize / 8);
        // (a pane's first two corners are its lowest, left and right; shaders/house.wgsl has 23 for a door and 24 for a garage's)
        let doors: Vec<[P; 2]> = houses[*a as usize..*e as usize].chunk_by(|p, q| p.kind == q.kind).filter(|c| matches!(c[0].kind[0] as u32, 23 | 24)).flat_map(|c| c.chunks_exact(4)).map(|c| [c[0], c[1]].map(|v| [f64::from(v.at[0]), -f64::from(v.at[2])])).collect();
        let k = f64::from(kept.at(b.mid[0], b.mid[1]));
        for (l, p, tall) in beds(b, town.house(i).street, &doors, k) {
            let (x, z) = (p[0], -p[1]);
            let Some(y) = t.ground(x, z) else { continue };
            if !free(x, z, 0.35) || plan.inside(x, z, 0.35) { continue }
            out.push(one(g, l, [x, y, z], tall, if l == Low::Boxwood || l == Low::Azalea { 1.15 * (0.95 / tall).max(0.7) } else { 0.8 }, 0.0));
        }
        // and what nobody pulled, at the foot of its walls
        let wild = ((k - 0.42) * 1.7).clamp(0.0, 0.8);
        if wild > 0.0 {
            let ring: Vec<P> = b.ring.iter().map(|p| [p[0], -p[1]]).collect();
            for (n, w) in walls(&ring).iter().enumerate() { for q in 0..(w.len / 0.9) as u32 {
                let r = between(house_hash(ring[0]), 700 + n as u32 * 211 + q);
                if r > wild * 0.55 { continue }
                let p = w.at((f64::from(q) + 0.5) * 0.9, 0.16 + 0.25 * r);
                let (x, z) = (p[0], -p[1]);
                let Some(y) = t.ground(x, z) else { continue };
                if !free(x, z, 0.1) || doors.iter().any(|d| (d[0][0] - p[0]).long(d[0][1] - p[1]).min((d[1][0] - p[0]).long(d[1][1] - p[1])) < 1.2) { continue }
                out.push(one(g, if r < wild * 0.12 { Low::Goldenrod } else { Low::Dock }, [x, y, z], if r < wild * 0.12 { 0.6 + 0.5 * k } else { 0.16 + 0.2 * k }, 0.9, 0.0));
            } }
        }
    }
    // under fences and rails, at the foot of poles and round the edges of car parks
    let mut stray = |x: f64, z: f64, l: Low, tall: f64, by: f64| {
        let Some(y) = t.ground(x, z) else { return };
        if free(x, z, by) && !plan.inside(x, z, 0.02) { out.push(one(g, l, [x, y, z], tall, 0.8 + 0.5 * own(x, z), 0.0)) }
    };
    for p in posts {
        breath().await;
        looked(1);
        if p.run == [0.0; 2] { if p.r < 0.35 && p.high > 0.7 { along(&POLE, [p.at[0] - 0.2, p.at[1]], [p.at[0] + 0.2, p.at[1]], 0.0, kept, |l, x, z, tall| stray(x, z, l, tall, 0.12)) }; continue }
        if p.high > 3.0 || p.run[0].long(p.run[1]) < 0.9 { continue }
        let rail = p.made == Made::Metal && p.high < 1.0;
        along(if rail { &RAIL } else { &FENCE }, [p.at[0] - p.run[0], p.at[1] - p.run[1]], [p.at[0] + p.run[0], p.at[1] + p.run[1]], 0.0, kept, |l, x, z, tall| stray(x, z, l, tall, 0.12));
    }
    let [lo, hi] = reach(t);
    for l in plan.lots.iter().filter(|l| (0..2).all(|i| l.lo[i] <= hi[i] && l.hi[i] >= lo[i])) {
        for ring in [&l.ring].into_iter().chain(&l.holes) { for (i, a) in ring.iter().enumerate() {
            breath().await;
            looked(1);
            let b = ring[(i + 1) % ring.len()];
            if (0..2).any(|i| a[i].max(b[i]) < lo[i] || a[i].min(b[i]) > hi[i]) { continue }
            // (either side: the one that is paved is not free)
            along(&LOT, *a, b, 0.0, kept, |l, x, z, tall| stray(x, z, l, tall, 0.1));
        } }
    }
    let fields = fields(t, town);
    // (a crown near a place that is known is a few paces from it on the tile as well)
    let pace = t.paces();
    let high = |at: Option<[f64; 2]>, dx: f64, dz: f64| at.zip(t.crowns.as_ref()).map_or(0.0, |([u, v], c)| c.at(u + dx * pace[0][0] + dz * pace[1][0], v + dx * pace[0][1] + dz * pace[1][1]));
    let dense = Dense::of(plan, lo, hi).await;
    let n = [0, 1].map(|i| (lo[i] / CELL).floor() as i64..=(hi[i] / CELL).floor() as i64);
    let wide = (n[0].end() - n[0].start()) / 2 + 1;
    // (most of a wood has nothing near that a plant would have to keep off, and one look at eight metres of it says so for all that stand there)
    let mut calms: Vec<Option<bool>> = vec![None; (wide * ((n[1].end() - n[1].start()) / 2 + 1)) as usize];
    let calm = |x: f64, z: f64| {
        const FAR: f64 = CELL * std::f64::consts::SQRT_2 + 0.1;
        let by = 2.6 + FAR;
        plan.edge_in(x, z, by).is_none() && plan.walks.edge_in(x, z, by, |_| true).is_none() && plan.trails.edge_in(x, z, by, |_| true).is_none() && !plan.inside(x, z, 1.0 + FAR) && !t.beds.get().is_some_and(|b| b.wet(x, z, 0.3 + FAR))
    };
    let mut zones: Vec<Option<Option<Zone>>> = vec![None; (wide * ((n[1].end() - n[1].start()) / 2 + 1)) as usize];
    for k in n[1].clone() {
        breath().await;
        for i in n[0].clone() {
            let (x, z) = ((i as f64 + 0.5) * CELL, (k as f64 + 0.5) * CELL);
            if t.ground(x, z).is_none() { continue }
            looked(1);
            // (how far past a road's edge it is, the ground was told already)
            let here = t.over(x, z);
            let road = edges.zip(here).map_or_else(|| plan.kerb_in(x, z, 12.0).unwrap_or(12.0), |(e, [u, v])| { let at = |v: f64| ((v * 256.0) as usize).min(255); (f64::from(e[(at(v) * 256 + at(u)) * 4 + 3]) - 64.0) / 191.0 * 12.0 });
            if road < 0.5 { continue }
            let under = [[0.0, 0.0], [5.0, 0.0], [-5.0, 0.0], [0.0, 5.0], [0.0, -5.0]].iter().filter(|d| high(here, d[0], d[1]) > 3.0).count();
            // (whose land it is, is asked by squares of eight metres and only where it matters: a quarter has a long outline)
            let eight = ((k - n[1].start()) / 2 * wide + (i - n[0].start()) / 2) as usize;
            let mid = [(i - (i - n[0].start()) % 2) as f64 + 1.0, (k - (k - n[1].start()) % 2) as f64 + 1.0].map(|v| v * CELL);
            let mut zone = || *zones[eight].get_or_insert_with(|| plan.zone(mid[0], mid[1]));
            // (and a tree or two on a lawn are no wood's edge)
            let under = if (1..5).contains(&under) && (0..8).filter(|i| { let (s, c) = (f64::from(*i) * std::f64::consts::FRAC_PI_4).sin_cos(); high(here, c * 13.0, s * 13.0) > 3.0 }).count() < 3 { 0 } else { under };
            // round a house somebody rakes; a strip of trees behind it is a wood already
            let mix = if road < 3.2 { VERGE } else if under >= 5 { WOOD }
                // (what stands round a building is looked after, whatever the map calls it)
                else if plan.inside(x, z, 22.0) || zone() == Some(Zone::Kept) { continue } else if under >= 1 { EDGE } else if road < 8.0 { VERGE } else if zone() == Some(Zone::Rural) { FIELD } else { continue };
            if plan.inside(x, z, 9.0) && (under < 5 || zone() == Some(Zone::Kept)) || plan.floored_at(x, z, dense.at(x, z)) || fields.iter().any(|(l, _)| within(&l.ring, x, z) && from_ring(&l.ring, x, z) > 2.0) { continue }
            let care = ((f64::from(kept.at(x, z)) - 0.44) * 1.6 + 1.0).clamp(0.3, 1.6) * if mix.as_ptr() == VERGE.as_ptr() { (f64::from(kept.at(x, z)) * 1.6).min(1.0) * 0.6 } else { 1.0 };
            for (m, (what, share)) in mix.iter().enumerate() {
                let salt = 100 + m as i64 * 17;
                let many = share * CELL * CELL * care * match what { Plant(Low::Fern) => (drift(x, z, 5) * 1.75).powi(3), Plant(Low::Goldenrod) => (drift(x, z, 6) * 1.75).powi(3), Plant(Low::Spicebush) => (drift(x, z, 7) * 1.75).powi(2), Plant(Low::Laurel) => (drift(x, z, 8) * 1.75).powi(4), _ => (drift(x, z, 9) * 1.75).powi(2) };
                for q in 0..(many + hash(i, k, salt)) as i64 {
                    let at = |v: i64, s: i64| (v as f64 + hash(i, k, salt + 1 + s + q * 2)) * CELL;
                    let (x, z) = (at(i, 0), at(k, 1));
                    let Some(y) = t.ground(x, z) else { continue };
                    let r = own(x + 3.3, z - 1.7);
                    // (a shrub keeps off a road, whose crew cuts what leans over it)
                    let by = match what { Plant(Low::Dock | Low::Goldenrod | Low::Fern) => 0.5, _ => 2.6 };
                    if *calms[eight].get_or_insert_with(|| calm(mid[0], mid[1])) { if plan.parked(x, z) || water.deep(x, z, y).is_some() { continue } } else if !free(x, z, by) || plan.inside(x, z, 1.0) { continue }
                    let low = if road < 5.0 { 0.62 } else { 1.0 };
                    out.push(match what { Sapling => g.sapling([x, y, z], 1.3 + 2.4 * r * r), Plant(l) => { let native = match l { Low::Fern => 0.55, Low::Dock => 0.3, l => l.tall() }; one(g, *l, [x, y, z], native * (0.6 + 0.6 * r) * low, 0.85 + 0.3 * own(z, x), if under >= 5 { 0.8 } else { 0.0 }) } });
                }
            }
        }
    }
    breath().await;
    // those that are looked at together stand together
    out.sort_by_cached_key(|t| [t.at[0], t.at[2]].map(|v| (f64::from(v) / HEAP).floor() as i32));
    breath().await;
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rows_run_along_the_longest_side() {
        // (its long side is in two pieces, and shorter ones between are none)
        let d = rows(&[[0.0, 0.0], [90.0, 30.0], [180.0, 60.0], [160.0, 120.0], [-20.0, 60.0]]);
        assert!((d[1] / d[0] - 1.0 / 3.0).abs() < 1e-6, "{d:?}");
    }
    #[test]
    fn a_house_has_shrubs_and_none_before_its_door() {
        let (mut some, mut all) = (0, 0);
        for i in 0..40 {
            let x = f64::from(i) * 31.0;
            let b = Building { ring: vec![[x, 0.0], [x + 14.0, 0.0], [x + 14.0, 9.0], [x, 9.0]], height: 6.0, area: 126.0, mid: [x + 7.0, 4.5], ..Default::default() };
            // (the street is south of it, and so is its front: y is north here)
            let door = [[x + 6.0, -9.0], [x + 7.0, -9.0]];
            let beds = beds(&b, Some([x + 7.0, -25.0]), &[door], 0.4);
            assert!(beds.iter().all(|(_, p, _)| !(p[1] < -9.0 && p[0] > x + 5.2 && p[0] < x + 7.8)), "{beds:?}");
            assert!(beds.iter().all(|(_, p, _)| p[0] < x || p[0] > x + 14.0 || p[1] < -9.0 || p[1] > 0.0), "in the house: {beds:?}");
            some += usize::from(!beds.is_empty());
            all += beds.len();
        }
        assert!((28..40).contains(&some) && all > some * 6, "{some} of 40 have {all}");
    }
}
