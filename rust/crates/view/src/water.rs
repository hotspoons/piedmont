//! The water on one tile of ground (`world/water.ts`): streams as ribbons as wide as they were measured, with foam where
//! they fall, and ponds as flat sheets, both cut at the tile's edge so that they come and go with the ground they lie on.
use piedmont_core::Long;
use piedmont_engine::{files::breath, site::Tile, streams::mid_depth, site::SEA, water::{fall, Pond, Squares, Stream, Wet, PAST, STANDS}};
use piedmont_render::{Corner, Wave};

type P = [f64; 2];
/// as the web game draws water unless a map says otherwise: its `swamp` look, how deep a stream's middle and a pond are taken to be, m
const CROWN: f32 = 0.5;
const POND: f32 = 0.9;
/// a stream is lifted to this little under the ground that a road's bank has raised over it, m, but no more than so much
const UNDER: f64 = 0.3;
const LIFT: f64 = 1.5;
/// `kind` of a corner
const LINE: f32 = 0.0;
const SHEET: f32 = 1.0;
const FOAM: f32 = 2.0;

pub async fn lie(t: &Tile, wet: &Wet) -> (Vec<Wave>, Vec<u32>) {
    let mut out = (vec![], vec![]);
    // (a great lake's shore has thousands of points: only those that come here are looked at again)
    let (mut here, mut seen): (Vec<&Pond>, usize) = (vec![], 0);
    for p in &wet.ponds { if meets(t, p.ring.iter().map(|q| [q[0], -q[1]])) { here.push(p) } seen += p.ring.len(); if seen > 4000 { seen = 0; breath().await } }
    let (marsh, here): (Vec<&Pond>, Vec<&Pond>) = here.into_iter().partition(|p| p.wetland);
    for (i, s) in wet.streams.iter().enumerate() { if near(t, s) { stream(t, s, &here, &mut out).await; breath().await } else if i % 64 == 63 { breath().await } }
    for p in here { pond(t, p, &mut out).await; breath().await }
    // (from far off a marsh is what its photograph shows)
    if t.fine { for p in marsh { pools(t, p, &mut out).await; breath().await } }
    out
}
/// Half of how far a tussock is from the next pool, about, m; how much the water there stands over the ground's mean and under it, and over how much of its edge a marsh begins
const TUFT: f64 = 4.8;
const ROLL: f64 = 0.2;
const BRINK: f64 = 6.0;
/// a smooth number from 0 to 1 for every place, as wide as 1
fn even(x: f64, y: f64) -> f64 {
    let (i, j) = (x.floor(), y.floor());
    let ease = |v: f64| v * v * (3.0 - 2.0 * v);
    let (a, b) = (ease(x - i), ease(y - j));
    let own = |i: f64, j: f64| crate::street::own(((i as i64).wrapping_mul(73_856_093) ^ (j as i64).wrapping_mul(19_349_663)) as u32 as usize);
    let mix = |a: f64, b: f64, t: f64| a + (b - a) * t;
    mix(mix(own(i, j), own(i + 1.0, j), a), mix(own(i, j + 1.0), own(i + 1.0, j + 1.0), a), b)
}
/// How high the water stands in a marsh: it has no level of its own, as a pond has, but lies in the hollows of its ground, a hand deep, and the ground between is tussocks.
/// Where the survey found the ground flat, for it saw the water, they are made. `off`: how far inside its edge that is, m
fn bog(t: &Tile, x: f64, z: f64, off: f64) -> Option<f64> {
    let (mut sum, mut n) = (0.0, 0.0);
    for k in 0..9 { let (a, r) = (f64::from(k) * 0.785, if k == 8 { 0.0 } else { 8.0 }); if let Some(y) = t.beside(x + a.cos() * r, z + a.sin() * r) { sum += y; n += 1.0 } }
    let roll = 0.65 * even(x / TUFT, z / TUFT) + 0.35 * even(x / TUFT * 2.7 + 9.0, z / TUFT * 2.7);
    (n > 0.0).then(|| sum / n + (roll - 0.6) * 2.0 * ROLL - 0.45 * (1.0 - (off / BRINK).clamp(0.0, 1.0)))
}
/// how far a place is from the nearest of some edges, m
fn off(edges: impl Iterator<Item = [P; 2]>, x: f64, z: f64) -> f64 { edges.map(|[a, b]| { let d = [b[0] - a[0], b[1] - a[1]]; let k = (((x - a[0]) * d[0] + (z - a[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1]).max(1e-9)).clamp(0.0, 1.0); (x - a[0] - d[0] * k).long(z - a[1] - d[1] * k) }).fold(f64::MAX, f64::min) }
/// the water of a marsh, square by square
async fn pools(t: &Tile, p: &Pond, (v, idx): &mut (Vec<Wave>, Vec<u32>)) {
    /// a square's side, m
    const SIDE: f64 = 3.0;
    let corners = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)].map(|(a, b)| t.spot(a, b));
    let (lo, hi) = ([0, 1].map(|k| corners.iter().map(|c| c[k]).fold(f64::MAX, f64::min)), [0, 1].map(|k| corners.iter().map(|c| c[k]).fold(f64::MIN, f64::max)));
    let edges = around(p, lo, hi, BRINK);
    let mut had = std::collections::HashMap::new();
    let [i0, k0, i1, k1] = [lo[0], lo[1], hi[0], hi[1]].map(|v| (v / SIDE).floor() as i64);
    for k in k0..=k1 {
        breath().await;
        for i in i0..=i1 {
            let m = [(i as f64 + 0.5) * SIDE, (k as f64 + 0.5) * SIDE];
            if t.ground(m[0], m[1]).is_none() || !p.has(m[0], -m[1]) || t.beds.get().and_then(|b| b.near(m[0], m[1])).is_some_and(|n| n.d < 1.0) { continue }
            let at = [(0, 0), (1, 0), (0, 1), (1, 1)].map(|(a, b)| *had.entry((i + a, k + b)).or_insert_with(|| {
                let (x, z) = ((i + a) as f64 * SIDE, (k + b) as f64 * SIDE);
                let y = bog(t, x, z, if p.has(x, -z) { off(edges.iter().copied(), x, z) } else { 0.0 })?;
                v.push(Wave { at: [x as f32, y as f32, z as f32], own: [POND, 2.0, 0.0, SHEET], uv: [0.0, 0.0] });
                Some(v.len() as u32 - 1)
            }));
            let [Some(a), Some(b), Some(c), Some(d)] = at else { continue };
            idx.extend([a, c, b, b, c, d]);
        }
    }
}
/// the edges of a pond that come so near to a square, east and SOUTH
fn around(p: &Pond, lo: P, hi: P, by: f64) -> Vec<[P; 2]> { let n = p.ring.len(); (0..n).map(|i| [p.ring[i], p.ring[(i + 1) % n]].map(|q| [q[0], -q[1]])).filter(|e| (0..2).all(|k| e[0][k].min(e[1][k]) < hi[k] + by && e[0][k].max(e[1][k]) > lo[k] - by)).collect() }
/// Finds the piers that stand in the sea among the faces of a bridge: those of one follow each other, and each has a corner of the one before.
#[derive(Default)]
pub struct Piers(Vec<Vec<P>>);
impl Piers {
    pub fn face(&mut self, at: &[[f64; 3]; 4]) {
        let (lo, hi) = at.iter().fold((f64::MAX, f64::MIN), |(a, b), p| (a.min(p[1]), b.max(p[1])));
        let line = fall(at[0][0], at[0][2]) + SEA;
        if lo > line - 0.2 || hi < line + 0.3 { return }
        let all = at.map(|p| [p[0], p[2]]);
        let mine = self.0.last().is_some_and(|l| l.iter().any(|a| all.iter().any(|b| (a[0] - b[0]).long(a[1] - b[1]) < 0.05)));
        if mine { self.0.last_mut().unwrap().extend(all) } else { self.0.push(all.to_vec()) }
    }
    pub fn all(self) -> Vec<[f64; 5]> {
        self.0.into_iter().map(|p| {
            let (mut a, mut b, mut l) = (p[0], p[0], 0.0);
            for (i, u) in p.iter().enumerate() { for v in &p[i + 1..] { let d = (u[0] - v[0]).long(u[1] - v[1]); if d > l { (a, b, l) = (*u, *v, d) } } }
            let l = l.max(0.1);
            let d = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
            // (from corner to corner it is a little longer and thinner than it is)
            let r = p.iter().map(|q| ((q[0] - a[0]) * d[1] - (q[1] - a[1]) * d[0]).abs()).fold(0.15, f64::max).min(l / 2.0);
            [a[0] + d[0] * r, a[1] + d[1] * r, b[0] - d[0] * r, b[1] - d[1] * r, r]
        }).collect()
    }
}
/// the piers in the water nearest to the eye, as the renderer takes them
pub fn piers(w: &piedmont_engine::World) -> Vec<[f32; 5]> {
    let Some(s) = w.site.as_ref().filter(|s| s.sea) else { return vec![] };
    let e = w.camera.eye;
    let mut near: Vec<(f64, [f64; 5])> = s.within_reach(e[0], e[2], 300.0).filter_map(|t| t.piers.get()).flatten().map(|p| (((p[0] + p[2]) / 2.0 - e[0]).long((p[1] + p[3]) / 2.0 - e[2]), *p)).filter(|p| p.0 < 400.0).collect();
    near.sort_by(|a, b| a.0.total_cmp(&b.0));
    near.iter().take(piedmont_render::PIERS).map(|p| p.1.map(|v| v as f32)).collect()
}
/// How far round a pond its ground is told how high it lies over the water, m, and how far down from there it is told less; and how high and how deep that goes
const ROUND: f64 = 7.0;
const LESS: f64 = 6.0;
const HIGH: f64 = 1.0;
/// what that is at most in the fourth number of the way a corner faces (`over_pond` of shaders/spot.wgsl): 0 is dry land
const TOLD: f64 = 0.15;
/// How high a spot lies over a pond, m, that is `over` higher than its level and `far` from its bank. Outside its ring, and further than its sheet is drawn, there is
/// none of its water, however low the ground: the slope from a marsh down to a pond is dry.
fn stands_over(over: f64, far: f64, inside: impl Fn() -> bool) -> f64 { let dry = (far - PAST) * 0.3; if far > PAST && over < dry && !inside() { dry } else { over } }
/// Tells the posts of a tile round each pond how high they lie over it, so that whoever paints the ground and whoever plants it finds the waterline to the hand's breadth.
/// `ground`: its posts first; what a stream's bed was told stays.
pub async fn shores(t: &Tile, wet: &Wet, ground: &mut [Corner]) {
    let corners = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)].map(|(a, b)| t.spot(a, b));
    let (lo, hi) = ([0, 1].map(|k| corners.iter().map(|c| c[k]).fold(f64::MAX, f64::min) - ROUND - LESS), [0, 1].map(|k| corners.iter().map(|c| c[k]).fold(f64::MIN, f64::max) + ROUND + LESS));
    for p in &wet.ponds {
        let n = p.ring.len();
        breath().await;
        // its banks that come near, and none of them: then all of the tile may still lie in it
        let near: Vec<[P; 2]> = (0..n).map(|i| [p.ring[i], p.ring[(i + 1) % n]].map(|q| [q[0], -q[1]])).filter(|e| (0..2).all(|k| e[0][k].min(e[1][k]) < hi[k] && e[0][k].max(e[1][k]) > lo[k])).collect();
        if near.is_empty() { let m = t.spot(0.5, 0.5); if !p.has(m[0], -m[1]) { continue } }
        // of its banks those that come so near a square that anything is told there; where none does, all of the square is in the pond or none of it
        let by = Squares::of(near.iter().map(|[a, b]| [[0, 1].map(|k| a[k].min(b[k]) - ROUND - LESS), [0, 1].map(|k| a[k].max(b[k]) + ROUND + LESS)]), lo, hi, 8.0);
        let mut all = std::collections::HashMap::new();
        for (i, c) in ground.iter_mut().enumerate() {
            if i % 1024 == 1023 { breath().await }
            let (x, y, z) = (f64::from(c.at[0]), f64::from(c.at[1]), f64::from(c.at[2]));
            if c.n[3] < 0 { continue }
            let over = y - p.at(x, -z);
            if over >= HIGH && !p.wetland { continue }
            let Some((square, some)) = by.at(x, z) else { continue };
            let has = if some.is_empty() { *all.entry(square).or_insert_with(|| p.has(x, -z)) } else { p.has(x, -z) };
            if (some.is_empty() || p.wetland) && !has { continue }
            // (one further off than ROUND and LESS is not among them, and makes no difference)
            let far = off(some.iter().map(|n| near[*n as usize]), x, z);
            if p.wetland {
                let Some(level) = bog(t, x, z, far) else { continue };
                // (sedge grows down to the water there, so its bank is told steeper than it is: little mud, and tall grass from a hand up)
                let over = if y > level { 4.0 * (y - level) } else { y - level };
                c.n[3] = c.n[3].max((((HIGH - over) / 2.0 / HIGH).clamp(0.0, 1.0) * TOLD * 32767.0) as i16);
                continue
            }
            let over = stands_over(over, far, || has);
            let here = if far < ROUND || has { 1.0 } else { 1.0 - (far - ROUND) / LESS };
            if here > 0.0 { c.n[3] = c.n[3].max((((HIGH - over) / 2.0 / HIGH).min(1.0) * here * TOLD * 32767.0) as i16) }
        }
    }
}
/// may a ring have something of itself on this tile?
fn meets(t: &Tile, ring: impl Iterator<Item = P>) -> bool {
    let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
    for p in ring { for k in 0..2 { lo[k] = lo[k].min(p[k]); hi[k] = hi[k].max(p[k]) } }
    let c = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)].map(|(a, b)| t.spot(a, b));
    (0..2).all(|k| c.iter().any(|c| c[k] > lo[k]) && c.iter().any(|c| c[k] < hi[k]))
}
/// does any of it come to this tile? Most streams do not, and to ask the ground at each of their points takes long.
fn near(t: &Tile, s: &Stream) -> bool {
    let corners = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)].map(|(a, b)| t.spot(a, b));
    let (lo, hi) = ([0, 1].map(|k| corners.iter().map(|c| c[k]).fold(f64::MAX, f64::min) - 40.0), [0, 1].map(|k| corners.iter().map(|c| c[k]).fold(f64::MIN, f64::max) + 40.0));
    s.pts.windows(2).any(|w| w[0][0].min(w[1][0]) < hi[0] && w[0][0].max(w[1][0]) > lo[0] && (-w[0][1]).min(-w[1][1]) < hi[1] && (-w[0][1]).max(-w[1][1]) > lo[1])
}
async fn stream(t: &Tile, s: &Stream, ponds: &[&Pond], (v, idx): &mut (Vec<Wave>, Vec<u32>)) {
    let n = s.pts.len();
    let at = |i: usize| [s.pts[i][0], -s.pts[i][1]];
    let near = |i: usize| t.beside(at(i)[0], at(i)[1]);
    // of a stream that leaves this tile, what is between two of its points is here if its middle is;
    // where it runs into a lake or a wide river, that is what is seen
    let open = |i: usize| s.banks.as_ref().is_none_or(|b| !b.piped(i) && !b.piped(i + 1));
    let shore: usize = ponds.iter().map(|p| p.ring.len()).sum();
    let (mut here, mut work) = (vec![false; n], 0);
    for i in 0..n - 1 {
        let (a, b) = (at(i), at(i + 1));
        let m = [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0];
        work += 8;
        if open(i) && t.ground(m[0], m[1]).is_some() { here[i] = !ponds.iter().any(|p| p.has(m[0], -m[1])); work += 64 + shore }
        if work > 8000 { work = 0; breath().await }
    }
    let mut ribbon = |from: usize, to: usize, up: f64, wide: f64, kind: f32| {
        let mine = |i: usize| i >= from && i < to && here[i];
        let mut last = None;
        for i in from..=to {
            if !mine(i) && !(i > from && mine(i - 1)) { last = None; continue }
            let (a, b, p) = (at(i.saturating_sub(1).max(from)), at((i + 1).min(to)), at(i));
            let len = (b[0] - a[0]).long(b[1] - a[1]);
            let d = if len < 1e-4 { [1.0, 0.0] } else { [(b[0] - a[0]) / len, (b[1] - a[1]) / len] };
            let own = s.pts[i][2] + if s.banks.is_some() { 0.0 } else { STANDS };
            let y = near(i).map(|g| g - UNDER - own).filter(|l| s.banks.is_none() && *l > 0.0 && *l <= LIFT).map_or(own, |l| own + l) + up;
            // (one whose ground is cut to it runs in under its banks a little: the ground makes the edge)
            let half = s.pts[i][3] / 2.0 * wide + if s.banks.is_some() { 0.25 } else { 0.0 };
            let crown = s.banks.as_ref().map_or(CROWN, |b| CROWN.min(mid_depth(s.pts[i][3], b.bed) as f32));
            let fast = speed(s, i);
            let first = v.len() as u32;
            let along = (i - from) as f32 / (to - from) as f32;
            for k in [-1.0, 0.0, 1.0] {
                v.push(Wave { at: [(p[0] - d[1] * half * k) as f32, y as f32, (p[1] + d[0] * half * k) as f32], own: [if k == 0.0 || kind == FOAM { crown } else { 0.0 }, (d[0] * fast) as f32, (d[1] * fast) as f32, kind], uv: [k as f32 * 0.5 + 0.5, along] });
            }
            if let Some(o) = last { for k in 0..2u32 { idx.extend([o + k, first + k, o + k + 1, o + k + 1, first + k, first + k + 1]) } }
            last = mine(i).then_some(first);
        }
    };
    ribbon(0, n - 1, 0.0, 1.0, LINE);
    breath().await;
    for &(a, b, falls) in &s.falls { ribbon(a, b, 0.06, if falls { 1.15 } else { 0.9 }, FOAM) }
}
/// How fast a stream runs there, m a second, by its fall and its depth, as Manning found it.
fn speed(s: &Stream, i: usize) -> f64 {
    let (a, b) = (i.saturating_sub(3), (i + 3).min(s.pts.len() - 1));
    let long: f64 = s.pts[a..=b].windows(2).map(|w| (w[1][0] - w[0][0]).long(w[1][1] - w[0][1])).sum();
    let depth = s.banks.as_ref().map_or(0.3, |k| mid_depth(s.pts[i][3], k.bed));
    ((s.pts[a][2] - s.pts[b][2]).max(0.0) / long.max(1.0)).sqrt().mul_add(depth.powf(2.0 / 3.0) / 0.045, 0.06).min(2.5)
}
async fn pond(t: &Tile, p: &Pond, (v, idx): &mut (Vec<Wave>, Vec<u32>)) {
    let ring: Vec<P> = p.ring.iter().map(|q| [q[0], -q[1]]).collect();
    let own = [POND, p.wide() as f32, 0.0, SHEET];
    let corners = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)].map(|(a, b)| t.spot(a, b));
    let at = |a: P, past: f32| Wave { at: [a[0] as f32, p.at(a[0], -a[1]) as f32, a[1] as f32], own, uv: [past, 0.0] };
    slices(&ring, &corners, |q| {
        let first = v.len() as u32;
        v.extend(q.map(|a| at(a, 0.0)));
        idx.extend([0, 1, 2, 2, 1, 3].map(|i| first + i));
    }).await;
    // past the line the survey drew it goes on under the bank: what the ground leaves of that is the waterline
    let n = ring.len();
    let turn = (0..n).map(|i| { let (a, b) = (ring[i], ring[(i + 1) % n]); a[0] * b[1] - b[0] * a[1] }).sum::<f64>().signum();
    let out = |i: usize| -> P {
        let (a, b, c) = (ring[(i + n - 1) % n], ring[i], ring[(i + 1) % n]);
        let side = |a: P, b: P| { let l = (b[0] - a[0]).long(b[1] - a[1]).max(1e-6); [(b[1] - a[1]) / l * turn, (a[0] - b[0]) / l * turn] };
        let (p, q) = (side(a, b), side(b, c));
        let m = [p[0] + q[0], p[1] + q[1]];
        // (round a sharp corner no farther than twice as far)
        let k = PAST * 2.0 / (m[0] * m[0] + m[1] * m[1]).max(1.0);
        [b[0] + m[0] * k, b[1] + m[1] * k]
    };
    let (lo, hi) = ([0, 1].map(|k| corners.iter().map(|c| c[k]).fold(f64::MAX, f64::min)), [0, 1].map(|k| corners.iter().map(|c| c[k]).fold(f64::MIN, f64::max)));
    for i in 0..n {
        if i % 512 == 511 { breath().await }
        let (a, b) = (ring[i], ring[(i + 1) % n]);
        let m = [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0];
        // (each edge is on the tile its middle is on)
        if m[0] < lo[0] || m[0] > hi[0] || m[1] < lo[1] || m[1] > hi[1] || t.ground(m[0], m[1]).is_none() { continue }
        let first = v.len() as u32;
        v.extend([at(a, 0.0), at(b, 0.0), at(out(i), 1.0), at(out((i + 1) % n), 1.0)]);
        idx.extend([0, 1, 2, 2, 1, 3].map(|i| first + i));
    }
}
/// What two rings have in common, the second without a dent, in slices from north to south: north-west, north-east, south-west and south-east corner of each.
async fn slices(ring: &[P], tile: &[P], mut put: impl FnMut([P; 4]) + Send) {
    let edges = |r: &[P]| -> Vec<(P, P)> { (0..r.len()).map(|i| (r[i], r[(i + 1) % r.len()])).filter(|(a, b)| a[1] != b[1]).map(|(a, b)| if a[1] < b[1] { (a, b) } else { (b, a) }).collect() };
    let x = |e: &(P, P), z: f64| e.0[0] + (e.1[0] - e.0[0]) * (z - e.0[1]) / (e.1[1] - e.0[1]);
    let (lo, hi) = tile.iter().fold((f64::MAX, f64::MIN), |(a, b), p| (a.min(p[1]), b.max(p[1])));
    let (sides, mut water) = (edges(tile), edges(ring));
    water.retain(|e| e.1[1] > lo && e.0[1] < hi);
    breath().await;
    water.sort_by(|a, b| a.0[1].total_cmp(&b.0[1]));
    let mut cuts: Vec<f64> = tile.iter().map(|p| p[1]).chain(water.iter().flat_map(|e| [e.0[1], e.1[1]])).filter(|z| *z >= lo && *z <= hi).collect();
    // where a bank crosses the tile's edge
    for a in &water { for b in &sides {
        let (top, end) = (a.0[1].max(b.0[1]), a.1[1].min(b.1[1]));
        if top >= end { continue }
        let (p, q) = (x(a, top) - x(b, top), x(a, end) - x(b, end));
        if p * q < 0.0 { cuts.push(top + (end - top) * p / (p - q)) }
    } }
    cuts.sort_by(f64::total_cmp);
    cuts.dedup_by(|b, a| *b - *a < 1e-3);
    breath().await;
    // the banks that the slice goes through: from one to the next few come and go
    let (mut through, mut next): (Vec<(P, P)>, usize) = (vec![], 0);
    for (n, c) in cuts.windows(2).enumerate() {
        if n % 64 == 63 { breath().await }
        let mid = (c[0] + c[1]) / 2.0;
        while next < water.len() && water[next].0[1] <= mid { through.push(water[next]); next += 1 }
        through.retain(|e| e.1[1] > mid);
        let at = |e: &[(P, P)]| { let mut o: Vec<(P, P)> = e.iter().filter(|e| e.0[1] <= mid && e.1[1] > mid).copied().collect(); o.sort_by(|a, b| x(a, mid).total_cmp(&x(b, mid))); o };
        let edge = at(&sides);
        let [west, east] = edge[..] else { continue };
        for s in at(&through).chunks_exact(2) {
            let l = if x(&s[0], mid) < x(&west, mid) { west } else { s[0] };
            let r = if x(&s[1], mid) > x(&east, mid) { east } else { s[1] };
            if x(&l, mid) >= x(&r, mid) { continue }
            put([[x(&l, c[0]), c[0]], [x(&r, c[0]), c[0]], [x(&l, c[1]), c[1]], [x(&r, c[1]), c[1]]]);
        }
    }
}
#[test]
fn a_slope_below_a_marsh_is_dry() {
    // under its water inside its ring, and as far out as its sheet goes; further out no more, and where it lies high anyway nothing changes
    assert_eq!([(-0.8, 9.0, true), (-0.8, 1.0, false), (0.6, 3.0, false)].map(|(over, far, inside)| stands_over(over, far, || inside)), [-0.8, -0.8, 0.6]);
    assert!(stands_over(-0.8, 4.0, || false) > 0.4 && stands_over(-0.8, PAST + 0.01, || false) >= 0.0);
}
#[test]
fn a_pond_is_cut_at_the_edge_of_its_tile() {
    // a pond like a U, half of it on the tile
    let ring = [[0.0, 0.0], [30.0, 0.0], [30.0, 30.0], [20.0, 30.0], [20.0, 10.0], [10.0, 10.0], [10.0, 30.0], [0.0, 30.0]];
    let sum = |tile: &[P; 4]| { let tile = *tile; piedmont_engine::files::Work::new(None, move |_| async move { let mut a = 0.0; slices(&ring, &tile, |q| { a += (q[1][0] - q[0][0] + q[3][0] - q[2][0]) / 2.0 * (q[2][1] - q[0][1]) }).await; a }).make(Ok(vec![])).finish() };
    assert!((sum(&[[-50.0, -50.0], [50.0, -50.0], [50.0, 50.0], [-50.0, 50.0]]) - 700.0).abs() < 1e-6);
    let (west, east) = (sum(&[[-50.0, -50.0], [13.0, -50.0], [17.0, 50.0], [-50.0, 50.0]]), sum(&[[13.0, -50.0], [50.0, -50.0], [50.0, 50.0], [17.0, 50.0]]));
    assert!((west + east - 700.0).abs() < 0.1 && west > 300.0 && east > 300.0, "{west} {east}");
}
#[cfg(test)]
mod piers {
    use super::*;
    #[test]
    fn each_is_found_once() {
        let mut p = Piers::default();
        // a wall six metres long and one thick, and a post beside it; and one that stands on land
        for (x, half, low) in [(0.0, [0.5, 3.0], -4.0), (20.0, [0.4, 0.4], -4.0), (40.0, [0.4, 0.4], 2.0)] {
            let c = [[-half[0], -half[1]], [half[0], -half[1]], [half[0], half[1]], [-half[0], half[1]]].map(|q| [x + q[0], q[1]]);
            for i in 0..4 { let (a, b) = (c[i], c[(i + 1) % 4]); p.face(&[[a[0], low, a[1]], [b[0], low, b[1]], [b[0], 9.0, b[1]], [a[0], 9.0, a[1]]]) }
        }
        let all = p.all();
        assert!(all.len() == 2 && (all[0][3] - all[0][1]).abs() > 3.0 && all[0][4] < 1.1 && (all[1][0] - 20.0).abs() < 0.6, "{all:?}");
    }
}
