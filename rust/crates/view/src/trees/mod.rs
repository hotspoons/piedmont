//! The trees of a map: which grow there, where each stands, and what they look like. Where one stands comes from the
//! measured height of the crowns alone, a tree at most to a square of 6 m, so that the same place always grows the same
//! tree, near and far (flora/lattice.ts, flora/choose.ts of the web game).
pub mod grow;
pub mod sheet;
mod species;
use piedmont_core::Long;
use piedmont_engine::{files::{breath, looked}, plan::{from_ring, within, Plan}, site::Tile, stand::Post};
use piedmont_render::{Bud, Level, Plant, Tree};
use species::{BARKS, REGIONS, SPECIES};
use std::collections::HashMap;

#[derive(Clone, Copy, PartialEq)]
pub enum Profile { Dome, Round, Cone, Spire, Vase, Column, Flat, Open }
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Bark { Furrowed, Blocky, Plated, Smooth, Mottled, Stringy, Lenticel, Ringed, Shallow }
#[derive(Clone, Copy, PartialEq)]
pub enum TwigKind { Broad, Needles, Scales, Fan, Pinnate }
/// How a species grows (`TreeForm` of treegen.ts, where each is explained): metres, degrees from straight up, and shares.
#[derive(Clone, Copy)]
pub struct Form { pub height: f64, pub trunk: f64, pub base: f64, pub crown: f64, pub profile: Profile, pub fork: f64, pub limbs: f64, pub angle: [f64; 2], pub lift: f64, pub gnarl: f64, pub subs: f64, pub sub_length: f64, pub twigs: f64, pub cards: f64, pub hang: f64, pub flare: f64, pub buttress: f64, pub stems: u32, pub whorl: u32, pub palm: bool, pub stubs: u32 }
/// one twig with its leaves, as it is drawn on a card; `card` and `leaf` in metres
#[derive(Clone, Copy)]
pub struct Twig { pub kind: TwigKind, pub shape: usize, pub card: f64, pub leaf: f64, pub count: f64, pub spread: f64, pub opposite: bool, pub droop: f64 }
/// colours as 0xrrggbb, from the leaf that turned least to the one that turned most; `forest`: it grows in woods too
pub struct Species { pub id: &'static str, pub evergreen: bool, pub bark: Bark, pub forest: bool, pub form: Form, pub twig: Twig, pub ramp: [u32; 4], pub autumn: Option<[u32; 4]>, pub spring: Option<[u32; 4]>, pub flower: Option<u32>, pub wood: [u32; 3] }
type Mix = &'static [(usize, f64)];
/// what grows in a wood, beside a street, and under others
pub struct Region { pub forest: Mix, pub street: Mix, pub small: Mix }

/// where one tree can stand, m
const CELL: f64 = 6.0;
/// lower than this is no tree
const LOW: f32 = 3.0;

fn hash(i: i64, j: i64, salt: i64) -> f64 {
    let n = (i.wrapping_mul(73_856_093) as i32) ^ (j.wrapping_mul(19_349_663) as i32) ^ (salt.wrapping_mul(83_492_791) as i32);
    let n = (n ^ ((n as u32) >> 13) as i32) as u32;
    (n.wrapping_mul(1_274_126_177) ^ (n >> 16)) as f64 / 4_294_967_296.0
}
/// a plant's own number, from where it stands (lodmath.ts)
fn own(x: f64, z: f64) -> f64 {
    let fr = |v: f64| v - v.floor();
    let (x, z) = (x as f32 as f64, z as f32 as f64);
    let (mut a, mut b, mut c) = (fr(x * 0.1031), fr(z * 0.103), fr(x * 0.0973));
    let d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
    a += d; b += d; c += d;
    fr((a + b) * c)
}
fn draw(m: Mix, u: f64) -> usize {
    let mut x = u * m.iter().map(|k| k.1).sum::<f64>();
    for (i, w) in m { x -= w; if x < 0.0 { return *i } }
    m[m.len() - 1].0
}
fn smooth(t: f64) -> f64 { let u = t.clamp(0.0, 1.0); u * u * (3.0 - 2.0 * u) }

/// A species as it grows in the open or in a wood: one row of what the card has.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Kind { pub species: usize, pub wood: bool }
/// what grows on a map, all of it, the commonest first; each is made once
pub struct Grove { region: &'static Region, pub kinds: Vec<Kind>, /** the species of them, a sheet of leaves each */ pub leaves: Vec<usize>, barks: Vec<Bark> }
impl Grove {
    /// by where the map is, degrees east and north
    pub fn of([lon, lat]: [f64; 2]) -> Grove {
        let region = &REGIONS[region(lat, lon)];
        let mut kinds: Vec<Kind> = vec![];
        for (m, wood) in [(region.forest, true), (region.street, false), (region.small, false)] {
            let mut m = m.to_vec();
            m.sort_by(|a, b| b.1.total_cmp(&a.1));
            for (species, _) in m { let k = Kind { species, wood: wood && SPECIES[species].forest }; if !kinds.contains(&k) { kinds.push(k) } }
        }
        let (mut leaves, mut barks) = (vec![], vec![]);
        for k in &kinds { let s = &SPECIES[k.species]; if !leaves.contains(&k.species) { leaves.push(k.species) } if !barks.contains(&s.bark) { barks.push(s.bark) } }
        debug_assert!(barks.len() <= BARKS.len());
        Grove { region, kinds, leaves, barks }
    }
    /// how many sheets of leaves and of bark it takes, and how many kinds
    pub fn bud(&self, day: f64, shift: [f64; 2]) -> Bud { Bud { leaves: self.leaves.len(), barks: self.barks.len(), kinds: self.kinds.len(), leaf: sheet::LEAF as u32, bark: sheet::BARK as u32, colours: self.colours(day, shift) } }
    /// which tree a place grows, by how high it is and whether others crowd it
    fn choose(&self, x: f64, z: f64, tall: f64, stand: bool) -> usize {
        let (u, u2) = (own(x + 31.7, z - 12.3), own(z + 5.1, x));
        // below 8 m a hardwood is a young tree, and half of them are of the kinds that stay small
        let species = draw(if tall < 8.0 && u2 < 0.6 { self.region.small } else if stand { self.region.forest } else { self.region.street }, u);
        self.kinds.iter().position(|k| k.species == species && k.wood == stand).or_else(|| self.kinds.iter().position(|k| k.species == species)).unwrap_or(0)
    }
    /// a row of 64 colours to a species, sRGB: 32 of its leaves, 16 of its flowers, 8 of its wood from dark to light and 8 toward the wood's other colour (palette.ts)
    fn colours(&self, day: f64, shift: [f64; 2]) -> Level {
        let mut rgba = vec![];
        for &i in &self.leaves {
            let s = &SPECIES[i];
            let ramp = leaves_on(s, day, shift).1.map(rgb);
            let wood = s.wood.map(rgb);
            let flower = s.flower.map_or_else(|| mix(tone(ramp[1]), wood[1], 0.4), rgb);
            let mut put = |c: [f64; 3]| { rgba.extend(c.map(|v| (v + 0.5) as u8)); rgba.push(255) };
            for x in 0..32 { let t = (x as f64 / 31.0).min(0.9999) * 3.0; put(tone(mix(ramp[t as usize], ramp[t as usize + 1], t.fract()))) }
            for x in 0..16 { put(mix(flower.map(|v| v * 0.62), flower, x as f64 / 15.0)) }
            for to in [wood[1], wood[2]] { for x in 0..8 { put(mix(wood[0], to, x as f64 / 7.0)) } }
        }
        Level { size: [64, self.leaves.len() as u32], rgba }
    }
    /// Makes one species: its sheet of leaves, and it as it grows in the open and in a wood, whichever there is.
    pub async fn grow(row: usize, species: usize, kinds: Vec<(usize, Kind)>, bark: usize, day: f64, shift: [f64; 2]) -> Plant {
        let s = &SPECIES[species];
        let sheet = sheet::leaves(&s.twig).await;
        let mut out = Plant { row, bark, leaf: sheet.main, thin: sheet.aux, share: leaves_on(s, day, shift).0 as f32, grown: vec![] };
        for (at, k) in kinds {
            breath().await;
            let p = grow::grow(&if k.wood { grow::forest(&s.form) } else { s.form }, s.twig.card, 1 + at as u32, 1.0, sheet.cover).await;
            out.grown.push((at, packed(p).await));
        }
        out
    }
    /// all that there is to be made of it: the row, the species, and the kinds it has
    pub fn all(&self) -> Vec<(usize, usize, Vec<(usize, Kind)>, usize)> {
        self.leaves.iter().enumerate().map(|(row, s)| (row, *s, self.kinds.iter().copied().enumerate().filter(|(_, k)| k.species == *s).collect(), self.barks.iter().position(|b| *b == SPECIES[*s].bark).unwrap())).collect()
    }
    pub fn barks(&self) -> &[Bark] { &self.barks }
}
async fn packed(p: grow::Plant) -> piedmont_render::Grown {
    let mut corners = Vec::with_capacity(p.leaves.len() + p.wood.len());
    let one = |v: f32| (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
    for (list, per) in [(&p.leaves, 1.0f32), (&p.wood, piedmont_render::ROUND)] {
        for (i, c) in list.iter().enumerate() {
            if i % 8192 == 8191 { breath().await }
            corners.push(piedmont_render::Sprig {
                at: c.at, n: c.normal.map(|v| (v * 127.0).round() as i8).into_iter().chain([0]).collect::<Vec<_>>().try_into().unwrap(),
                uv: c.uv.map(|v| (v / per * 65535.0).clamp(0.0, 65535.0) as u16),
                off: [c.off[0], c.off[1], c.off[2], c.rank * piedmont_render::OFF].map(|v| (v / piedmont_render::OFF * 32767.0).clamp(-32767.0, 32767.0) as i16),
                own: [one(c.open), one(c.flex), one(c.own.fract()), 0],
            });
        }
    }
    let first = p.leaves.len() as u32;
    let mut idx = p.leaf;
    let bark = idx.len() as u32;
    idx.extend(p.bark.iter().map(|i| i + first));
    let to = |v: [usize; 4]| v.map(|n| n as u32);
    piedmont_render::Grown { corners, idx, leaf_to: to(p.leaf_to), bark, bark_to: to(p.bark_to), coarse: bark + p.coarse as u32, coarse_to: to(p.coarse_to), height: p.height as f32, radius: p.radius as f32 }
}

/// Every tree of a tile. Far off one stands for the four squares it is the tallest of, and is wider for it.
pub async fn stand(t: &Tile, plan: &Plan, g: &Grove) -> Vec<Tree> {
    let Some(c) = &t.crowns else { return vec![] };
    let high = |x: f64, z: f64| t.over(x, z).map_or(0.0, |[u, v]| c.at(u, v));
    let ends = [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (1.0, 1.0)].map(|(u, v)| t.spot(u, v));
    let cell = |i: usize| { let v = ends.map(|p| p[i]); ((v.iter().copied().fold(f64::MAX, f64::min) / CELL).floor() as i64 - 3, (v.iter().copied().fold(f64::MIN, f64::max) / CELL).floor() as i64 + 3) };
    let ((i0, i1), (k0, k1)) = (cell(0), cell(1));
    let wide = (i1 - i0 + 1) as usize;
    struct One { x: f64, z: f64, tall: f64 }
    let mut all: Vec<Option<One>> = Vec::with_capacity(wide * (k1 - k0 + 1) as usize);
    for k in k0..=k1 {
        for i in i0..=i1 {
            let at = |n: i64, salt| (n as f64 + 0.5) * CELL + (hash(i, k, salt) - 0.5) * 0.9 * CELL;
            let (x, z) = (at(i, 1), at(k, 2));
            let h = high(x, z);
            all.push((h >= LOW).then(|| One { x, z, tall: f64::from(h) * (0.9 + hash(i, k, 3) * 0.2) }));
        }
        if (k - k0) % 4 == 3 { breath().await }
    }
    // a tree among seven others within 14 m grew up in a wood
    let crowd = |n: usize, o: &One| {
        let (i, k, mut near) = (n % wide, n / wide, 0);
        for b in k.saturating_sub(3)..=(k + 3).min(all.len() / wide - 1) { for p in all[b * wide + i.saturating_sub(3)..=b * wide + (i + 3).min(wide - 1)].iter().flatten() { near += usize::from((p.x - o.x).powi(2) + (p.z - o.z).powi(2) < 196.0) } if near > 7 { return true } }
        false
    };
    // none in a house, nor on what lies open: a road and a metre or so beside it, a drive, a walk, a car park
    let mut gone = vec![false; all.len()];
    let (from, to) = ([i0, k0].map(|v| v as f64 * CELL), [i1 + 1, k1 + 1].map(|v| v as f64 * CELL));
    let mut clear = |lo: [f64; 2], hi: [f64; 2], hit: &dyn Fn(f64, f64) -> bool| {
        if (0..2).any(|i| hi[i] + CELL < from[i] || lo[i] - CELL > to[i]) { return }
        let n = |v: f64, a: i64, b: i64| ((v / CELL).floor() as i64).clamp(a, b);
        for k in n(lo[1] - CELL, k0, k1)..=n(hi[1] + CELL, k0, k1) { for i in n(lo[0] - CELL, i0, i1)..=n(hi[0] + CELL, i0, i1) {
            let at = (k - k0) as usize * wide + (i - i0) as usize;
            looked(1);
            if let (false, Some(o)) = (gone[at], &all[at]) { gone[at] = hit(o.x, o.z) }
        } }
    };
    let ring = |r: &[[f64; 2]]| r.iter().fold(([f64::MAX; 2], [f64::MIN; 2]), |(a, b), p| ([a[0].min(p[0]), a[1].min(p[1])], [b[0].max(p[0]), b[1].max(p[1])]));
    for (n, b) in plan.buildings.iter().enumerate() { if n % 16 == 15 { breath().await } let (lo, hi) = ring(&b.ring); clear(lo, hi, &|x, z| within(&b.ring, x, z) || from_ring(&b.ring, x, z) < 1.5) }
    breath().await;
    for l in &plan.lots { let (lo, hi) = ring(l); clear(lo, hi, &|x, z| l.has(x, z)); breath().await }
    breath().await;
    for (ways, by) in [(&plan.roads, 1.6), (&plan.paths, 0.6), (&plan.walks, 0.4), (&plan.trails, 0.7)] {
        for (n, r) in ways.iter().enumerate() {
            for w in r.line.windows(2) {
                let reach = r.half + r.off.abs() + by;
                // (most of them are nowhere near this tile)
                if (0..2).any(|i| w[0][i].max(w[1][i]) + reach < from[i] || w[0][i].min(w[1][i]) - reach > to[i]) { continue }
                let len = (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]).max(1e-9);
                let d = [(w[1][0] - w[0][0]) / len, (w[1][1] - w[0][1]) / len];
                let lo = [0, 1].map(|i| w[0][i].min(w[1][i]) - reach);
                let hi = [0, 1].map(|i| w[0][i].max(w[1][i]) + reach);
                clear(lo, hi, &|x, z| { let p = [x - w[0][0], z - w[0][1]]; let (a, s) = (p[0] * d[0] + p[1] * d[1], p[1] * d[0] - p[0] * d[1] - r.off); s.long(a - a.clamp(0.0, len)) < r.half + by });
            }
            if n % 4 == 3 { breath().await }
        }
    }
    let mut out = vec![];
    let step = if t.fine { 1 } else { 2 };
    for k in (0..all.len() / wide).step_by(step) {
        breath().await;
        for i in (0..wide).step_by(step) {
            // (the squares are counted from the map's middle, not from the tile's edge, or two tiles would not agree)
            let at = |a: usize, b: usize| { let (a, b) = if step == 2 { (a as i64 - (i0 & 1) , b as i64 - (k0 & 1)) } else { (a as i64, b as i64) }; (a >= 0 && b >= 0 && (a as usize) < wide).then(|| b as usize * wide + a as usize).filter(|n| *n < all.len() && !gone[*n] && all[*n].is_some()) };
            let best = (0..step * step).filter_map(|n| at(i + n % step, k + n / step)).max_by(|a, b| all[*a].as_ref().unwrap().tall.total_cmp(&all[*b].as_ref().unwrap().tall));
            let Some(n) = best else { continue };
            let o = all[n].as_ref().unwrap();
            let Some(y) = t.ground(o.x, o.z) else { continue };
            // (on a bank its foot goes down to the lowest of the ground round it, or it hangs in the air on that side)
            let y = if t.fine { let r = 0.02 * o.tall + 0.1; [[r, 0.0], [-r, 0.0], [0.0, r], [0.0, -r]].iter().filter_map(|d| t.ground(o.x + d[0], o.z + d[1])).fold(y, f64::min).max(y - 0.9) } else { y };
            // (a crown measured over a stream has its foot on the bank)
            if t.beds.get().and_then(|b| b.near(o.x, o.z)).is_some_and(|n| n.d < 0.4) { continue }
            // how deep in a wood it stands: crowns all round it
            let round = (0..10).filter(|q| { let (a, r) = (f64::from(*q) * 0.628, if q & 1 == 1 { 9.0 } else { 15.0 }); high(o.x + a.cos() * r, o.z + a.sin() * r) > 6.0 }).count() as f64;
            out.push(one(g, [o.x, y, o.z], o.tall, crowd(n, o), round, t.fine));
        }
    }
    // and those that were planted on the islands of a car park
    if t.fine { for l in &plan.lots { for s in l.laid().iter().flat_map(|h| &h.isles) { if let (Some(tall), Some(y)) = (s.tree, t.ground(s.at[0], s.at[1])) { out.push(one(g, [s.at[0], y + 0.12, s.at[1]], tall, false, 0.0, true)) } } breath().await } }
    out
}
/// `stand`: it grew up among others; `round`: of ten places round it, over how many there are crowns
fn one(g: &Grove, [x, y, z]: [f64; 3], tall: f64, stand: bool, round: f64, fine: bool) -> Tree {
    let kind = g.choose(x, z, tall, stand);
    let native = SPECIES[g.kinds[kind].species].form.height * if g.kinds[kind].wood { 1.12 } else { 1.0 };
    // (what the measurement took for a tree may be a mast)
    let tall = tall.min(native * 1.7);
    // a tree half its species' height is not half as wide
    let young = (tall / native).clamp(0.3, 1.6).powf(-0.3).clamp(0.85, 1.35);
    let two = |v: f64| (v.clamp(0.0, 1.0) * 65535.0) as u16;
    let wide = (0.86 + 0.28 * own(z - 1.3, x + 9.1)) * young * if fine { 1.0 } else { 1.7 };
    Tree { at: [x as f32, y as f32, z as f32], tall: tall as f32, set: [kind as u8, (smooth((round - 5.0) / 5.0) * 255.0) as u8, (own(x, z) * 255.0) as u8, 0], turn: [two(own(x - 7.7, z + 3.9)), two(wide / 4.0)], lean: [0; 2] }
}

/// What of them stops a car, by how thick each is: a leafy tree is of harder wood than one with needles. The heaviest weigh some tonnes.
pub fn trunks(all: &[Tree], g: &Grove) -> Vec<Post> {
    looked(all.len());
    all.iter().map(|t| {
        let s = &SPECIES[g.kinds[usize::from(t.set[0])].species];
        let (tall, f) = (f64::from(t.tall), &s.form);
        let r = (f.trunk * tall / f.height).clamp(0.06, 0.9);
        let p = Post::new([f64::from(t.at[0]), f64::from(t.at[2])], f64::from(t.at[1]), r, 5.0);
        Post { tree: tall, ..p.breaks(piedmont_engine::wreck::tree(r, if s.evergreen { 1.0 } else { 1.4 }) / 1000.0, 1400.0 * r * r * tall).of(piedmont_engine::stand::Made::Wood) }
    }).collect()
}

/// days of the year on which a species begins to turn, is at its height and is bare; the share of leaves it keeps; when it leafs out (phenology.ts)
fn year(id: &str) -> [f64; 5] {
    const YEAR: [(&str, [f64; 5]); 20] = [
        ("dogwood", [252., 288., 318., 0., 106.]), ("redbud", [260., 292., 315., 0., 104.]), ("red-maple", [260., 294., 318., 0., 104.]), ("sweetgum", [268., 302., 326., 0.02, 110.]),
        ("tulip-poplar", [258., 294., 316., 0., 108.]), ("hickory", [264., 294., 315., 0., 117.]), ("sycamore", [264., 298., 325., 0.02, 114.]), ("elm", [268., 300., 320., 0., 109.]),
        ("river-birch", [260., 292., 314., 0., 108.]), ("honeylocust", [264., 293., 311., 0., 118.]), ("ginkgo", [278., 308., 318., 0., 112.]), ("zelkova", [270., 302., 325., 0., 110.]),
        ("beech", [272., 306., 334., 0.16, 115.]), ("white-oak", [276., 310., 332., 0.03, 116.]), ("red-oak", [278., 312., 334., 0.04, 114.]), ("willow-oak", [280., 316., 336., 0.04, 112.]),
        ("willow", [282., 316., 332., 0., 100.]), ("crape-myrtle", [272., 304., 320., 0., 122.]), ("aspen", [252., 282., 302., 0., 112.]), ("larch", [272., 300., 316., 0., 108.])];
    YEAR.iter().find(|y| y.0 == id).map_or([264., 298., 322., 0., 111.], |y| y.1)
}
fn rgb(h: u32) -> [f64; 3] { [16, 8, 0].map(|s| f64::from(h >> s & 255)) }
fn mix(a: [f64; 3], b: [f64; 3], t: f64) -> [f64; 3] { [0, 1, 2].map(|i| a[i] + (b[i] - a[i]) * t) }
fn hex(a: u32, b: u32, t: f64) -> u32 { mix(rgb(a), rgb(b), t).iter().fold(0, |h, v| h << 8 | v.round() as u32) }
/// the share of its leaves a species has on a day, and their colours; `shift`: by how many days this place is ahead in autumn and behind in spring
fn leaves_on(s: &Species, day: f64, shift: [f64; 2]) -> (f64, [u32; 4]) {
    if s.evergreen { return (1.0, s.ramp) }
    const WINTER: [u32; 4] = [0x5c4636, 0x6e4e36, 0x7a5638, 0x4e3c30];
    const BROWN: u32 = 0x745638;
    let [turn, peak, bare, keep, out] = year(s.id);
    let blend = |a: [u32; 4], b: [u32; 4], t: f64| if t <= 0.0 { a } else if t >= 1.0 { b } else { [0, 1, 2, 3].map(|i| hex(a[i], b[i], t)) };
    let (late, early) = (day + shift[0], day - shift[1]);
    let held = if day < 200.0 { keep * (1.0 - 0.9 * smooth((day - 20.0) / 65.0)) } else { keep };
    if late >= bare + 20.0 || early < out { return (held, WINTER) }
    if day < 200.0 {
        let spring = s.spring.unwrap_or(s.ramp.map(|h| { let [r, g, b] = rgb(h); ((r * 1.35 + 18.0).min(255.0) as u32) << 16 | ((g * 1.25 + 14.0).min(255.0) as u32) << 8 | (b * 0.95) as u32 }));
        return (held + (1.0 - held) * (0.12 * smooth((early - out) / 7.0) + 0.88 * smooth((early - out - 7.0) / 10.0)), blend(spring, s.ramp, smooth((early - out - 12.0) / 25.0)))
    }
    let (drawn, full) = (291f64.min(peak + 3.0), s.autumn.unwrap_or([0x8a7a3a, 0xa8803a, 0xb07038, 0x8a5a30]));
    let (high, brown) = ([full[1], full[2], full[2], full[3]], [full[3], hex(full[3], BROWN, 0.4), BROWN, hex(BROWN, WINTER[3], 0.5)]);
    let mut ramp = s.ramp;
    if late > turn { ramp = blend(s.ramp, full, smooth((late - turn) / (drawn - turn))) }
    if late > drawn { ramp = blend(full, high, smooth((late - drawn) / (peak + 4.0 - drawn).max(6.0))) }
    if late > peak + 4.0 { ramp = blend(ramp, brown, smooth((late - peak - 4.0) / (bare - peak))) }
    if late > bare { ramp = blend(ramp, WINTER, (late - bare) / 20.0) }
    (1.0 - (1.0 - keep) * smooth((late - peak + 9.0) / (bare - peak + 9.0)), ramp)
}
/// The catalogue's leaves were picked off sunlit photographs and hold the sun already: this brings a green to what a leaf sends back (`leafTone`).
fn tone(c: [f64; 3]) -> [f64; 3] {
    let light = c.map(|v| { let v = v / 255.0; if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) } });
    let l = 0.2126 * light[0] + 0.7152 * light[1] + 0.0722 * light[2];
    if l < 1e-5 { return c }
    let green = ((light[1] - light[0]) / light[1].max(1e-5) * 2.6).clamp(0.0, 1.0);
    let dull = 0.077 * (l / 0.13).powf(0.62);
    let (to, grey) = (l.min(dull + (l * 0.72 - dull) * (1.0 - green)), 0.12 + 0.08 * green);
    light.map(|v| { let v = to * (v / l + (1.0 - v / l) * grey); (255.0 * if v <= 0.0031308 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 }).clamp(0.0, 255.0) })
}
/// which row of `REGIONS` a place is in, as mix.ts tells them apart
fn region(lat: f64, lon: f64) -> usize {
    if lon > -98.0 { if lat < 30.5 { 1 } else if lat < 36.5 { 2 } else if lat > 42.5 { 3 } else { 0 } } else if lon < -116.0 && lat > 42.0 { 4 } else if lon < -114.0 && lat <= 42.0 { 5 } else { 6 }
}
/// what stands how high, by the hundred: for whoever wants to know a map
pub fn census(all: &[Tree], g: &Grove) -> HashMap<&'static str, usize> { let mut n = HashMap::new(); for t in all { *n.entry(SPECIES[g.kinds[t.set[0] as usize].species].id).or_default() += 1 } n }
