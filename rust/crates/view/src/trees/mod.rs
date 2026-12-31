//! The trees of a map: which grow there, where each stands, and what they look like. Where one stands comes from the
//! measured height of the crowns alone, a tree at most to a square of 6 m, so that the same place always grows the same
//! tree, near and far (flora/lattice.ts, flora/choose.ts of the web game).
pub mod grow;
pub mod sheet;
pub mod small;
mod species;
use piedmont_core::Long;
use piedmont_engine::water::Drawn;
use piedmont_engine::{files::{breath, looked}, plan::{from_ring, within, Plan}, site::Tile, stand::Post};
use piedmont_render::{Bud, Level, Plant, Tree, Way};
use crate::street::{DRIVE, LAID, ROAD, WALK};
use species::{BARKS, REGIONS, SPECIES};
use small::of;
use std::collections::HashMap;

#[derive(Clone, Copy, PartialEq)]
pub enum Profile { Dome, Round, Cone, Spire, Vase, Column, Flat, Open }
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Bark { Furrowed, Blocky, Plated, Smooth, Mottled, Stringy, Lenticel, Ringed, Shallow }
#[derive(Clone, Copy, PartialEq)]
pub enum TwigKind { Broad, Needles, Scales, Fan, Pinnate, /** a whole stalk of corn, `leaf` high; no `count`: what is left of it when it was cut */ Corn, /** long grass from one root */ Grass }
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
/// m: a trunk is put so far aside at most to be off what is laid
const ASIDE: f64 = 2.0;
/// how much sooner than a tree a low plant is let go: it is thinned, and becomes a card, where a tree would so many times further off
const SOON: f32 = 2.5;
/// lower than this is no tree
const LOW: f32 = 3.0;

pub(crate) fn hash(i: i64, j: i64, salt: i64) -> f64 {
    let n = (i.wrapping_mul(73_856_093) as i32) ^ (j.wrapping_mul(19_349_663) as i32) ^ (salt.wrapping_mul(83_492_791) as i32);
    let n = (n ^ ((n as u32) >> 13) as i32) as u32;
    (n.wrapping_mul(1_274_126_177) ^ (n >> 16)) as f64 / 4_294_967_296.0
}
/// a plant's own number, from where it stands (lodmath.ts)
pub(crate) fn own(x: f64, z: f64) -> f64 {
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

/// A species as it grows in the open or in a wood: one row of what the card has. `holds`: a young one that keeps some dead leaves until the spring.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Kind { pub species: usize, pub wood: bool, pub holds: bool }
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
            for (species, _) in m { let k = Kind { species, wood: wood && SPECIES[species].forest, holds: false }; if !kinds.contains(&k) { kinds.push(k) } }
        }
        let held: Vec<Kind> = kinds.iter().filter(|k| k.wood && keeps(of(k.species).id) > 0.0).map(|k| Kind { holds: true, ..*k }).collect();
        kinds.extend(small::ALL.map(small::Low::kind));
        // (last: a plant grows from its number, and those of all others stay as they are)
        kinds.extend(held);
        let (mut leaves, mut barks) = (vec![], vec![]);
        for k in &kinds { let s = of(k.species); if !leaves.contains(&k.species) { leaves.push(k.species) } if !barks.contains(&s.bark) { barks.push(s.bark) } }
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
        // (every other young beech or oak of a wood, no higher than some three fifths of what it will be)
        let holds = stand && keeps(of(species).id) > 0.0 && tall < 0.6 * of(species).form.height && own(x - 3.3, z + 14.9) < 0.5;
        self.kinds.iter().position(|k| k.species == species && k.wood == stand && k.holds == holds).or_else(|| self.kinds.iter().position(|k| k.species == species)).unwrap_or(0)
    }
    /// a row of 64 colours to a species, sRGB: 32 of its leaves, 16 of its flowers, 8 of its wood from dark to light and 8 toward the wood's other colour (palette.ts)
    fn colours(&self, day: f64, shift: [f64; 2]) -> Level {
        let mut rgba = vec![];
        for &i in &self.leaves {
            let s = of(i);
            let ramp = leaves_on(s, day, shift, true).1.map(rgb);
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
        let s = of(species);
        let twig = small::twig(s, day);
        let sheet = sheet::leaves(&twig).await;
        let mut out = Plant { soon: if small::low(species) { SOON } else { 1.0 }, rows: small::sown(species), row, bark, leaf: sheet.main, thin: sheet.aux, grown: vec![] };
        for &(at, k) in &kinds {
            breath().await;
            // one that holds its leaves is the same tree as its twin that does not
            let from = kinds.iter().find(|o| o.1 == Kind { holds: false, ..k }).map_or(at, |o| o.0);
            let share = leaves_on(s, day, shift, k.holds).0;
            let mut p = if let Some(p) = small::rows(s.id, day).await { p } else { grow::grow(&if k.wood { grow::forest(&s.form) } else { s.form }, s.twig.card, 1 + from as u32, 1.0, sheet.cover).await };
            p.shed(share);
            out.grown.push((at, packed(p, share as f32).await));
        }
        out
    }
    /// all that there is to be made of it: the row, the species, and the kinds it has
    pub fn all(&self) -> Vec<(usize, usize, Vec<(usize, Kind)>, usize)> {
        self.leaves.iter().enumerate().map(|(row, s)| (row, *s, self.kinds.iter().copied().enumerate().filter(|(_, k)| k.species == *s).collect(), self.barks.iter().position(|b| *b == of(*s).bark).unwrap())).collect()
    }
    /// which row of the card's kinds a low plant is
    pub fn low(&self, l: small::Low) -> usize { self.kinds.iter().position(|k| *k == l.kind()).expect("every map has all of them") }
    /// a young tree of the woods here: what is under the others
    pub fn sapling(&self, at: [f64; 3], tall: f64) -> Tree { one(self, at, tall, true, 8.0, true) }
    pub fn barks(&self) -> &[Bark] { &self.barks }
}
async fn packed(p: grow::Plant, share: f32) -> piedmont_render::Grown {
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
    piedmont_render::Grown { corners, idx, leaf_to: to(p.leaf_to), bark, bark_to: to(p.bark_to), coarse: bark + p.coarse as u32, coarse_to: to(p.coarse_to), height: p.height as f32, radius: p.radius as f32, share }
}

/// the place `by` outside of a ring that is nearest to one in it, or too near to it
fn off_ring(r: &[[f64; 2]], p: [f64; 2], inside: bool, by: f64) -> [f64; 2] {
    let mut best = (f64::MAX, p);
    for (i, a) in r.iter().enumerate() {
        let b = r[(i + 1) % r.len()];
        let v = [b[0] - a[0], b[1] - a[1]];
        let u = (((p[0] - a[0]) * v[0] + (p[1] - a[1]) * v[1]) / (v[0] * v[0] + v[1] * v[1]).max(1e-9)).clamp(0.0, 1.0);
        let q = [a[0] + v[0] * u, a[1] + v[1] * u];
        let d = (p[0] - q[0]).long(p[1] - q[1]);
        if d < best.0 { best = (d, q) }
    }
    let (d, q) = best;
    if d < 1e-6 { return [f64::MAX; 2] }
    let k = if inside { -by } else { by } / d;
    [q[0] + (p[0] - q[0]) * k, q[1] + (p[1] - q[1]) * k]
}
/// Does its trunk come up through this triangle of what is drawn on the ground? A walk is laid beside a kerb and not where the map has it.
pub fn through(p: [f32; 3], c: [&Way; 3]) -> bool {
    if !matches!(c[0].kind[0], ROAD | DRIVE | WALK | LAID) { return false }
    let side = |a: usize, b: usize| (c[b].at[0] - c[a].at[0]) * (p[2] - c[a].at[2]) - (c[b].at[2] - c[a].at[2]) * (p[0] - c[a].at[0]);
    let d = [side(0, 1), side(1, 2), side(2, 0)];
    // (not under a bridge)
    (d.iter().all(|v| *v >= 0.0) || d.iter().all(|v| *v <= 0.0)) && (c[0].at[1] - p[1]).abs() < 1.2
}
/// Goes once through all triangles of a tile's streets and says of each which of many places it may lie at: `hit` gets the place's number and the three corners.
pub async fn over_streets(all: &[[f32; 2]], ways: &[Way], idx: &[u32], mut hit: impl FnMut(usize, [&Way; 3])) {
    // by squares: which places are in each, one square after another (a street's triangles are small, so these are too)
    const EACH: f32 = 1.5;
    if all.is_empty() { return }
    let end = |k: usize, f: fn(f32, f32) -> f32| all.iter().map(|p| p[k]).reduce(f).unwrap();
    let (from, to) = ([end(0, f32::min), end(1, f32::min)], [end(0, f32::max), end(1, f32::max)]);
    let wide = [0, 1].map(|i| ((to[i] - from[i]) / EACH) as usize + 1);
    let cell = |v: f32, i: usize| (((v - from[i]) * (1.0 / EACH)).max(0.0) as usize).min(wide[i] - 1);
    let mut first = vec![0u32; wide[0] * wide[1] + 1];
    for p in all { first[cell(p[1], 1) * wide[0] + cell(p[0], 0) + 1] += 1 }
    breath().await;
    for i in 1..first.len() { first[i] += first[i - 1] }
    let (mut next, mut own) = (first.clone(), vec![0u32; all.len()]);
    breath().await;
    for (i, p) in all.iter().enumerate() { let n = &mut next[cell(p[1], 1) * wide[0] + cell(p[0], 0)]; own[*n as usize] = i as u32; *n += 1 }
    breath().await;
    // (what is asked is asked in other numbers than these, so a hair more than the triangle)
    const HAIR: f32 = 0.01;
    for some in idx.chunks(3 * 512) {
        for i in some.chunks_exact(3) {
            let c = [0, 1, 2].map(|k| &ways[i[k] as usize]);
            let (x0, x1) = (c[0].at[0].min(c[1].at[0]).min(c[2].at[0]) - HAIR, c[0].at[0].max(c[1].at[0]).max(c[2].at[0]) + HAIR);
            let (z0, z1) = (c[0].at[2].min(c[1].at[2]).min(c[2].at[2]) - HAIR, c[0].at[2].max(c[1].at[2]).max(c[2].at[2]) + HAIR);
            if x1 < from[0] || x0 > to[0] || z1 < from[1] || z0 > to[1] { continue }
            let (a, b) = (cell(x0, 0), cell(x1, 0));
            for z in cell(z0, 1)..=cell(z1, 1) {
                let row = z * wide[0];
                let some = &own[first[row + a] as usize..first[row + b + 1] as usize];
                looked(some.len());
                for n in some { let p = all[*n as usize]; if p[0] >= x0 && p[0] <= x1 && p[1] >= z0 && p[1] <= z1 { hit(*n as usize, c) } }
            }
        }
        breath().await;
    }
}
/// How far a trunk may stand out in the water, m, and how deep; how far it goes back to where it may, and from how near by one leans out over it.
const OUT: f64 = 1.0;
const DEEP: f64 = 0.2;
const BACK: f64 = 3.0;
const EDGE: f64 = 2.5;
/// Is it in the water where no tree is? `at`: how deep it is at a place, none where it is dry
pub fn drowned(at: &dyn Fn(f64, f64) -> Option<f64>, x: f64, z: f64) -> bool { at(x, z).is_some_and(|d| d > DEEP || round(OUT).all(|o| at(x + o[0], z + o[1]).is_some())) }
fn round(r: f64) -> impl Iterator<Item = [f64; 2]> { (0..12).map(move |i| { let (b, a) = (f64::from(i) * std::f64::consts::PI / 6.0).sin_cos(); [a * r, b * r] }) }
/// Where a tree stands that was measured at a place: there; or on the shore, if that is near; or nowhere, for its crown hangs over the water from somewhere else. And the way to the water from it, which its trunk goes, or nought.
fn ashore(at: &dyn Fn(f64, f64) -> Option<f64>, x: f64, z: f64) -> Option<([f64; 2], [f64; 2])> {
    let mut to = [x, z];
    if drowned(at, x, z) { to = (1..=(BACK / 0.5) as i32).flat_map(|k| round(f64::from(k) * 0.5)).map(|o| [x + o[0], z + o[1]]).find(|p| at(p[0], p[1]).is_none())? }
    let sum = round(EDGE).filter(|o| at(to[0] + o[0], to[1] + o[1]).is_some()).fold([0.0; 2], |s, o| [s[0] + o[0], s[1] + o[1]]);
    let l = sum[0].long(sum[1]);
    Some((to, if l < 0.5 { [0.0; 2] } else { [sum[0] / l, sum[1] / l] }))
}
/// The crowns at ten places round one. A place is looked for on the tile once, and these are so many dots of the crowns from it; only where that comes near the edge of a dot, or of the tile, is the
/// place itself looked for. `off`: metres, and dots; `edge`: so many dots in from the tile's edge its outermost posts are left behind, which do not stand as far apart as the rest.
struct About<'a> { t: &'a Tile, c: &'a piedmont_engine::site::Crowns, off: [([f64; 2], [f64; 2]); 10], dots: [f64; 2], edge: [f64; 2] }
impl<'a> About<'a> {
    fn of(t: &'a Tile, c: &'a piedmont_engine::site::Crowns) -> Self {
        let (m, dots) = (&t.mesh, [c.w as f64, c.h as f64]);
        // (how far apart the inner posts stand, measured from the third to the third last: `Tile::paces` is the whole tile's mean, and a little less)
        const IN: usize = 2;
        let some = m.cols > 2 * IN + 1 && m.rows > 2 * IN + 1;
        let post = |i: usize, k: usize| { let o = (k * m.cols + i) * 3; [m.pos[o], m.pos[o + 2]].map(f64::from) };
        let pace = if some {
            let (o, a, b) = (post(IN, IN), post(m.cols - 1 - IN, IN), post(IN, m.rows - 1 - IN));
            let [a, b] = [(a, m.cols), (b, m.rows)].map(|(p, n)| [0, 1].map(|i| (p[i] - o[i]) * (n - 1) as f64 / (n - 1 - 2 * IN) as f64));
            let det = a[0] * b[1] - a[1] * b[0];
            [[b[1] / det, -a[1] / det], [-b[0] / det, a[0] / det]]
        } else { [[0.0; 2]; 2] };
        let off = std::array::from_fn(|q| { let (a, r) = (q as f64 * 0.628, if q & 1 == 1 { 9.0 } else { 15.0 }); let d = [a.cos() * r, a.sin() * r]; (d, [0, 1].map(|i| (d[0] * pace[0][i] + d[1] * pace[1][i]) * dots[i])) });
        About { t, c, off, dots, edge: if some { [dots[0] / (m.cols - 1) as f64, dots[1] / (m.rows - 1) as f64].map(|v| IN as f64 * v + 1.0) } else { [f64::MAX; 2] } }
    }
    /// at the `q`th of them round a place, which is `here` on the tile
    fn at(&self, x: f64, z: f64, here: Option<[f64; 2]>, q: usize) -> f32 {
        let (d, by) = &self.off[q];
        if let Some([u, v]) = here {
            let from = [u * self.dots[0], v * self.dots[1]];
            let p = [from[0] + by[0], from[1] + by[1]];
            let inner = |p: &[f64; 2]| (0..2).all(|i| p[i] > self.edge[i] && p[i] < self.dots[i] - self.edge[i]);
            if inner(&from) && inner(&p) && p.iter().all(|v| (0.1..0.9).contains(&v.fract())) { return f32::from(self.c.data[p[1] as usize * self.c.w + p[0] as usize]) / 4.0 }
        }
        self.t.over(x + d[0], z + d[1]).map_or(0.0, |[u, v]| self.c.at(u, v))
    }
}
/// Every tree of a tile, and those that were planted on the islands of its car parks. Far off one stands for the four squares it is the tallest of, and is wider for it.
pub async fn stand(t: &Tile, town: &crate::drives::Town, g: &Grove, water: &Drawn) -> (Vec<Tree>, Vec<Tree>) {
    let plan: &Plan = &town.plan;
    let Some(c) = &t.crowns else { return Default::default() };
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
    // None in a house, nor on what is laid: a road and a metre or so beside it, a drive, a walk, a car park. A crown is measured
    // and its trunk is not, so one that would stand there stands beside it, if that is no further than `ASIDE`; or there is none.
    let mut gone = vec![false; all.len()];
    let mut to_go: Vec<Option<[f64; 2]>> = vec![None; all.len()];
    let (from, to) = ([i0, k0].map(|v| v as f64 * CELL), [i1 + 1, k1 + 1].map(|v| v as f64 * CELL));
    let ring = |r: &[[f64; 2]]| r.iter().fold(([f64::MAX; 2], [f64::MIN; 2]), |(a, b), p| ([a[0].min(p[0]), a[1].min(p[1])], [b[0].max(p[0]), b[1].max(p[1])]));
    // (the drives that no map has: they are laid on fine tiles alone)
    let mut drives: Vec<(Vec<[f64; 2]>, &[f64])> = vec![];
    if t.fine {
        for (i, _) in plan.buildings.iter().enumerate().filter(|(_, b)| (0..2).all(|i| b.mid[i] > from[i] - 80.0 && b.mid[i] < to[i] + 80.0)) {
            breath().await;
            if let Some(d) = &town.house(i).drive { drives.push((d.line.iter().map(|p| [p[0], -p[1]]).collect(), &d.half)) }
        }
    }
    // the first time over says where each is to go, and the second, whether it may stay where it went
    for again in [false, true] {
        let mut clear = |lo: [f64; 2], hi: [f64; 2], hit: &dyn Fn(f64, f64) -> Option<[f64; 2]>| {
            if (0..2).any(|i| hi[i] + CELL < from[i] || lo[i] - CELL > to[i]) { return }
            let n = |v: f64, a: i64, b: i64| ((v / CELL).floor() as i64).clamp(a, b);
            for k in n(lo[1] - CELL, k0, k1)..=n(hi[1] + CELL, k0, k1) { for i in n(lo[0] - CELL, i0, i1)..=n(hi[0] + CELL, i0, i1) {
                let at = (k - k0) as usize * wide + (i - i0) as usize;
                if again && to_go[at].is_none() { continue }
                looked(1);
                let (false, Some(o)) = (gone[at], &all[at]) else { continue };
                let Some(p) = hit(o.x, o.z) else { continue };
                if again || (p[0] - o.x).long(p[1] - o.z) > ASIDE { gone[at] = true } else if to_go[at].is_none() { to_go[at] = Some(p) }
            } }
        };
        for (n, b) in plan.buildings.iter().enumerate() {
            if n % 16 == 15 { breath().await }
            let (lo, hi) = ring(&b.ring);
            clear(lo, hi, &|x, z| { let inside = within(&b.ring, x, z); (inside || from_ring(&b.ring, x, z) < 1.5).then(|| off_ring(&b.ring, [x, z], inside, 1.55)) });
        }
        breath().await;
        for l in &plan.lots {
            let (lo, hi) = ring(l);
            clear(lo, hi, &|x, z| l.has(x, z).then(|| {
                let near = (0..32).map(|i| { let (a, r) = (f64::from(i % 8) * std::f64::consts::FRAC_PI_4, 0.5 * f64::from(i / 8 + 1)); [x + a.cos() * r, z + a.sin() * r] });
                near.into_iter().find(|p| !l.has(p[0], p[1])).unwrap_or([f64::MAX; 2])
            }));
            breath().await
        }
        breath().await;
        // `half`: how far from its middle line it is to be clear of
        let mut along = |w: &[[f64; 2]], off: f64, half: f64| {
            let reach = half + off.abs();
            // (most of them are nowhere near this tile)
            if (0..2).any(|i| w[0][i].max(w[1][i]) + reach < from[i] || w[0][i].min(w[1][i]) - reach > to[i]) { return }
            let len = (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]).max(1e-9);
            let d = [(w[1][0] - w[0][0]) / len, (w[1][1] - w[0][1]) / len];
            clear([0, 1].map(|i| w[0][i].min(w[1][i]) - reach), [0, 1].map(|i| w[0][i].max(w[1][i]) + reach), &|x, z| {
                let p = [x - w[0][0], z - w[0][1]];
                let (a, s) = (p[0] * d[0] + p[1] * d[1], p[1] * d[0] - p[0] * d[1] - off);
                let far = s.long(a - a.clamp(0.0, len));
                if far >= half { return None }
                // (straight out to the side it stands on)
                let go = (half * half - (a - a.clamp(0.0, len)).powi(2)).max(0.0).sqrt() + 0.02 - s.abs();
                let go = if s < 0.0 { -go } else { go };
                Some([x - d[1] * go, z + d[0] * go])
            });
        };
        for (ways, by) in [(&plan.roads, 1.6), (&plan.paths, 0.6), (&plan.walks, 0.4), (&plan.trails, 0.7)] {
            for (n, r) in ways.iter().enumerate() { for w in r.line.windows(2) { along(w, r.off, r.half + by) } if n % 4 == 3 { breath().await } }
        }
        for (n, (line, half)) in drives.iter().enumerate() { for (w, h) in line.windows(2).zip(half.windows(2)) { along(w, 0.0, h[0].max(h[1]) + 0.6) } if n % 4 == 3 { breath().await } }
        if !again { for (o, p) in all.iter_mut().zip(&to_go) { if let (Some(o), Some(p)) = (o, p) { (o.x, o.z) = (p[0], p[1]) } } }
        breath().await;
    }
    // a tree among seven others within 14 m grew up in a wood
    let crowd = |n: usize, o: &One| {
        let (i, k, mut near) = (n % wide, n / wide, 0);
        for b in k.saturating_sub(3)..=(k + 3).min(all.len() / wide - 1) { for p in all[b * wide + i.saturating_sub(3)..=b * wide + (i + 3).min(wide - 1)].iter().flatten() { near += usize::from((p.x - o.x).powi(2) + (p.z - o.z).powi(2) < 196.0) } if near > 7 { return true } }
        false
    };
    let mut out = vec![];
    let step = if t.fine { 1 } else { 2 };
    let lowest = t.lowest();
    let about = About::of(t, c);
    for k in (0..all.len() / wide).step_by(step) {
        breath().await;
        for i in (0..wide).step_by(step) {
            // (the squares are counted from the map's middle, not from the tile's edge, or two tiles would not agree)
            let at = |a: usize, b: usize| { let (a, b) = if step == 2 { (a as i64 - (i0 & 1) , b as i64 - (k0 & 1)) } else { (a as i64, b as i64) }; (a >= 0 && b >= 0 && (a as usize) < wide).then(|| b as usize * wide + a as usize).filter(|n| *n < all.len() && !gone[*n] && all[*n].is_some()) };
            let best = (0..step * step).filter_map(|n| at(i + n % step, k + n / step)).max_by(|a, b| all[*a].as_ref().unwrap().tall.total_cmp(&all[*b].as_ref().unwrap().tall));
            let Some(n) = best else { continue };
            let o = all[n].as_ref().unwrap();
            let Some((to, lean)) = (if water.dry(o.x, o.z, lowest) { Some(([o.x, o.z], [0.0; 2])) } else { ashore(&|x, z| water.deep(x, z, t.ground(x, z)?), o.x, o.z) }) else { continue };
            if to != [o.x, o.z] && plan.inside(to[0], to[1], 0.5) { continue }
            let o = &One { x: to[0], z: to[1], tall: o.tall };
            let Some(y) = t.ground(o.x, o.z) else { continue };
            // (on a bank its foot goes down to the lowest of the ground round it, or it hangs in the air on that side)
            let y = if t.fine { let r = 0.02 * o.tall + 0.1; [[r, 0.0], [-r, 0.0], [0.0, r], [0.0, -r]].iter().filter_map(|d| t.ground(o.x + d[0], o.z + d[1])).fold(y, f64::min).max(y - 0.9) } else { y };
            // (a crown measured over a stream has its foot on the bank)
            if t.beds.get().is_some_and(|b| b.wet(o.x, o.z, 0.4)) { continue }
            // how deep in a wood it stands: crowns all round it
            let here = t.over(o.x, o.z);
            let round = (0..10).filter(|q| about.at(o.x, o.z, here, *q) > 6.0).count() as f64;
            let mut tree = one(g, [o.x, y, o.z], o.tall, crowd(n, o), round, t.fine);
            // (four to thirteen degrees out over the water, where the light is)
            let by = (0.022 + 0.05 * own(o.x + 2.1, o.z)) * 32767.0;
            tree.lean = lean.map(|v| (v * by) as i16);
            out.push(tree);
        }
    }
    let mut planted = vec![];
    if t.fine { for l in &plan.lots { for s in l.laid().iter().flat_map(|h| &h.isles) { if let (Some(tall), Some(y)) = (s.tree, t.ground(s.at[0], s.at[1])) { planted.push(one(g, [s.at[0], y + 0.12, s.at[1]], tall, false, 0.0, true)) } } breath().await } }
    (out, planted)
}
/// m: on ground whose own trees are not there yet one stands for a square so wide, and how much wider than its kind it is for that
const APART: f64 = 20.0;
const STOUT: f64 = 1.25;
/// The woods of a tile of the far ground by quarters, north-west, north-east, south-west, south-east: `high` says how high the crowns are
/// at a place on it, 0 to 1 from its north-west corner, and `at` where that is. They stand there until the finest tiles bring their own.
pub(crate) async fn woods(g: &Grove, wide: f64, high: impl Fn(f64, f64) -> f32, at: impl Fn(f64, f64) -> [f64; 3]) -> [Vec<Tree>; 4] {
    let mut out: [Vec<Tree>; 4] = Default::default();
    let n = (wide / APART) as i64;
    for k in 0..n {
        for i in 0..n {
            let of = |v: i64, salt| (v as f64 + 0.15 + 0.7 * hash(i, k, salt)) / n as f64;
            let (u, v) = (of(i, 1), of(k, 2));
            let h = high(u, v);
            if h < LOW { continue }
            let step = 0.6 / n as f64;
            let round = [[step, 0.0], [-step, 0.0], [0.0, step], [0.0, -step]].iter().filter(|d| high((u + d[0]).clamp(0.0, 1.0), (v + d[1]).clamp(0.0, 1.0)) > 6.0).count() as f64;
            let mut t = one(g, at(u, v), f64::from(h) * (0.9 + hash(i, k, 3) * 0.2), round > 2.0, round * 2.5, false);
            t.turn[1] = (f64::from(t.turn[1]) * STOUT).min(65535.0) as u16;
            out[usize::from(v >= 0.5) * 2 + usize::from(u >= 0.5)].push(t);
        }
        if k % 4 == 3 { breath().await }
    }
    out
}
/// `stand`: it grew up among others; `round`: of ten places round it, over how many there are crowns
fn one(g: &Grove, [x, y, z]: [f64; 3], tall: f64, stand: bool, round: f64, fine: bool) -> Tree {
    let kind = g.choose(x, z, tall, stand);
    let native = of(g.kinds[kind].species).form.height * if g.kinds[kind].wood { 1.12 } else { 1.0 };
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
        let s = of(g.kinds[usize::from(t.set[0])].species);
        let (tall, f) = (f64::from(t.tall), &s.form);
        let r = (f.trunk * tall / f.height).clamp(0.06, 0.9);
        let p = Post::new([f64::from(t.at[0]), f64::from(t.at[2])], f64::from(t.at[1]), r, 5.0);
        // (in a wood they are slimmer, each is as wide as it is, and the foot of a large one is still wide where it is hit: `one`, `grow`)
        let (slim, long) = if g.kinds[usize::from(t.set[0])].wood { (0.74, 1.12) } else { (1.0, 1.0) };
        let (trunk, by) = (f.trunk * slim, tall / (f.height * long));
        let foot = if f.palm { 0.0 } else { (-1.2 / by / ((trunk * 3.2).max(0.35) * 0.42)).exp() * (f.flare + f.buttress * 0.8) };
        let bark = trunk * by * (1.0 + foot) * f64::from(t.turn[1]) / 65535.0 * 4.0 * 1.06;
        Post { tree: tall, bark, ..p.breaks(piedmont_engine::wreck::tree(r, if s.evergreen { 1.0 } else { 1.4 }) / 1000.0, 1400.0 * r * r * tall).of(piedmont_engine::stand::Made::Wood) }
    }).collect()
}

/// the share of its leaves a young tree of a kind keeps through the winter, dead and brown; all others have none
fn keeps(id: &str) -> f64 { match id { "beech" => 0.16, "white-oak" => 0.08, "red-oak" => 0.1, _ => 0.0 } }
/// Days of the year on which a species begins to turn, is at its height and is bare; when it leafs out (phenology.ts, where the last of them hold on into December: here none does after 24 November)
fn year(id: &str) -> [f64; 4] {
    const YEAR: [(&str, [f64; 4]); 20] = [
        ("dogwood", [252., 288., 318., 106.]), ("redbud", [260., 292., 315., 104.]), ("red-maple", [260., 294., 318., 104.]), ("sweetgum", [268., 302., 326., 110.]),
        ("tulip-poplar", [258., 294., 316., 108.]), ("hickory", [264., 294., 315., 117.]), ("sycamore", [264., 298., 325., 114.]), ("elm", [268., 300., 320., 109.]),
        ("river-birch", [260., 292., 314., 108.]), ("honeylocust", [264., 293., 311., 118.]), ("ginkgo", [278., 308., 318., 112.]), ("zelkova", [270., 302., 325., 110.]),
        ("beech", [272., 304., 327., 115.]), ("white-oak", [276., 305., 327., 116.]), ("red-oak", [278., 306., 328., 114.]), ("willow-oak", [280., 308., 328., 112.]),
        ("willow", [282., 308., 326., 100.]), ("crape-myrtle", [272., 304., 320., 122.]), ("aspen", [252., 282., 302., 112.]), ("larch", [272., 300., 316., 108.])];
    YEAR.iter().find(|y| y.0 == id).map_or([264., 298., 322., 111.], |y| y.1)
}
fn rgb(h: u32) -> [f64; 3] { [16, 8, 0].map(|s| f64::from(h >> s & 255)) }
fn mix(a: [f64; 3], b: [f64; 3], t: f64) -> [f64; 3] { [0, 1, 2].map(|i| a[i] + (b[i] - a[i]) * t) }
fn hex(a: u32, b: u32, t: f64) -> u32 { mix(rgb(a), rgb(b), t).iter().fold(0, |h, v| h << 8 | v.round() as u32) }
/// The share of its leaves a species has on a day, and their colours, for whatever is drawn of it: nothing else knows of a season. `holds`: `Kind`; `shift`: by how many days this place is ahead in autumn and behind in spring
fn leaves_on(s: &Species, day: f64, shift: [f64; 2], holds: bool) -> (f64, [u32; 4]) {
    if let Some(r) = small::colours(s, day) { return (1.0, r) }
    if s.evergreen { return (1.0, s.ramp) }
    const WINTER: [u32; 4] = [0x5c4636, 0x6e4e36, 0x7a5638, 0x4e3c30];
    const BROWN: u32 = 0x745638;
    let ([turn, peak, bare, out], keep) = (year(s.id), if holds { keeps(s.id) } else { 0.0 });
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
/// How full of fallen leaves the floor of a wood is on a day, over what always lies there (0, in high summer) to all over (1): they come down as the crowns of `leaves_on` go
/// bare, lie all winter, and rot and are trodden in from March into June.
pub fn lying(day: f64) -> f64 { if day < 200.0 { 1.0 - smooth((day - 60.0) / 110.0) } else { smooth((day - 280.0) / 46.0) } }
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
pub fn census(all: &[Tree], g: &Grove) -> HashMap<&'static str, usize> { let mut n = HashMap::new(); for t in all { *n.entry(of(g.kinds[t.set[0] as usize].species).id).or_default() += 1 } n }

#[cfg(test)]
mod seasons {
    use super::*;
    /// The short way to the crowns round a tree finds the same as looking for each place, all over a tile and at its edges.
    #[test]
    fn crowns_round_a_tree_are_where_they_were() {
        Work::new(None, move |_| async move {
            let (mut t, _, _) = crate::dress::timing::town().await;
            // (every dot another height than those beside it)
            let n = 512;
            t.crowns = Some(piedmont_engine::site::Crowns { w: n, h: n, data: (0..n * n).map(|i| (i % n * 7 + i / n * 31) as u8).collect() });
            let c = t.crowns.as_ref().unwrap();
            let about = About::of(&t, c);
            let mut short = 0;
            for i in 0..=300 { for k in 0..=300 {
                let [x, z] = t.spot(f64::from(i) / 300.0, f64::from(k) / 300.0);
                let here = t.over(x, z);
                for q in 0..10 {
                    let (a, r) = (q as f64 * 0.628, if q & 1 == 1 { 9.0 } else { 15.0 });
                    let was = t.over(x + a.cos() * r, z + a.sin() * r).map_or(0.0, |[u, v]| c.at(u, v));
                    assert_eq!(about.at(x, z, here, q), was, "the {q}th round {x} {z}, {here:?}");
                    short += 1;
                }
            } }
            assert!(short > 900_000);
        }).make(Ok(vec![])).finish()
    }
    use piedmont_engine::files::Work;
    /// days of the year at the end of each month
    const ENDS: [f64; 12] = [30., 58., 89., 119., 150., 180., 211., 242., 272., 303., 331., 364.];
    fn all() -> impl Iterator<Item = &'static Species> { (0..SPECIES.len() + small::ALL.len()).map(of) }
    #[test]
    fn what_falls_in_autumn_lies_all_winter() {
        let all: Vec<f64> = (0..365).map(|d| lying(f64::from(d))).collect();
        assert!(all[326..].iter().chain(&all[..=60]).all(|v| *v == 1.0) && all[170..=280].iter().all(|v| *v == 0.0));
        assert!(all[60..200].windows(2).all(|w| w[1] <= w[0]) && all[200..].windows(2).all(|w| w[1] >= w[0]));
        // no more lies there than has come down
        for d in 200..365 { let most = all_bare(d as f64); assert!(all[d] <= most + 0.15, "day {d}: {} lies and {most} is down", all[d]) }
    }
    /// the share of all leaves that has come down by a day in autumn
    fn all_bare(day: f64) -> f64 { let s: Vec<_> = (0..SPECIES.len()).map(of).filter(|s| !s.evergreen).map(|s| 1.0 - leaves_on(s, day, [0.0; 2], false).0).collect(); s.iter().sum::<f64>() / s.len() as f64 }
    #[test]
    fn a_wood_is_bare_from_late_november_to_early_april() {
        for s in all().filter(|s| !s.evergreen) {
            for day in (328..365).chain(0..96) { let day = f64::from(day); assert_eq!(leaves_on(s, day, [0.0; 2], false).0, 0.0, "{} on day {day}", s.id); let h = leaves_on(s, day, [0.0; 2], true).0; assert!(h <= keeps(s.id) + 1e-9 && (h > 0.0) == (keeps(s.id) > 0.0), "{} on day {day}: {h}", s.id) }
            assert!(leaves_on(s, 180.0, [0.0; 2], false).0 == 1.0 && leaves_on(s, 285.0, [0.0; 2], false).0 > 0.4, "{}", s.id);
        }
        // further north it is sooner, and what is green all year has all of it
        let maple = all().find(|s| s.id == "red-maple").unwrap();
        assert!(leaves_on(maple, 300.0, [16.0; 2], false).0 < leaves_on(maple, 300.0, [0.0; 2], false).0 && leaves_on(maple, 112.0, [16.0; 2], false).0 == 0.0);
        assert!(all().filter(|s| s.evergreen).all(|s| ENDS.iter().all(|d| leaves_on(s, *d, [0.0; 2], false).0 == 1.0)));
    }
    #[test]
    fn in_summer_a_tree_has_every_leaf_whatever_the_day() {
        // (it was drawn on one day of July, always; now on the day it is)
        for s in (0..SPECIES.len()).map(of) { for holds in [false, true] { for day in 160..245 {
            assert_eq!(leaves_on(s, f64::from(day), [0.0; 2], holds), leaves_on(s, 200.0, [0.0; 2], false), "{} on day {day}", s.id);
            assert_eq!(leaves_on(s, f64::from(day), [0.0; 2], holds).0, 1.0);
        } } }
    }
    #[test]
    fn what_holds_its_leaves_is_the_same_tree_as_its_twin_in_summer() {
        let g = Grove::of([-76.7, 39.0]);
        let mut twins = 0;
        for (row, species, kinds, bark) in g.all().into_iter().filter(|a| a.2.iter().any(|k| k.1.holds)) {
            let of = kinds.clone();
            let p = Work::new(None, move |_| async move { Grove::grow(row, species, kinds, bark, 196.0, [0.0; 2]).await }).make(Ok(vec![])).finish();
            let one = |k: Kind| { let at = of.iter().find(|o| o.1 == k).unwrap().0; &p.grown.iter().find(|g| g.0 == at).unwrap().1 };
            for (_, k) in of.iter().filter(|k| k.1.holds) {
                let (a, b) = (one(*k), one(Kind { holds: false, ..*k }));
                assert!(a.idx == b.idx && a.leaf_to == b.leaf_to && a.corners.len() == b.corners.len() && a.corners.iter().zip(&b.corners).all(|(a, b)| a.at == b.at && a.off == b.off));
                twins += 1;
            }
        }
        assert!(twins >= 2, "{twins}");
    }
    #[test]
    fn what_holds_its_leaves_in_winter_has_brown_ones() {
        for s in all().filter(|s| !s.evergreen) { for d in [331.0, 345.0, 20.0, 58.0, 89.0] { for c in leaves_on(s, d, [0.0; 2], true).1 { let [r, g, b] = rgb(c); assert!(r > g && g > b, "{} on day {d}: {c:06x}", s.id) } } }
    }
    #[test]
    fn a_plant_has_no_leaves_but_those_of_its_day() {
        // (the mesh, its shadow, its picture and the rays all draw what is in here, so this is the season for all four)
        let [every, bare] = ["red-maple", "holly"].map(|id| (0..SPECIES.len()).find(|i| SPECIES[*i].id == id).unwrap());
        for (species, holds) in [(every, false), (bare, false), ((0..SPECIES.len()).find(|i| SPECIES[*i].id == "beech").unwrap(), true)] {
            let grown = |day: f64| Work::new(None, move |_| async move { Grove::grow(0, species, vec![(0, Kind { species, wood: holds, holds })], 0, day, [0.0; 2]).await }).make(Ok(vec![])).finish().grown.remove(0).1;
            let whole = grown(180.0);
            for day in ENDS {
                let (g, share) = (grown(day), leaves_on(of(species), day, [0.0; 2], holds).0);
                let many = f64::from(g.leaf_to[0]) / f64::from(whole.leaf_to[0]);
                assert!((many - share).abs() < 2e-3 && g.leaf_to[0] == g.bark && g.leaf_to[1] <= g.leaf_to[0], "{} on day {day}: {many} of its leaves and not {share}", of(species).id);
                assert_eq!((g.bark_to, g.coarse_to, g.height), (whole.bark_to, whole.coarse_to, whole.height));
                // (the shaders thin by rank: the last there is has the last rank)
                if g.leaf_to[0] > 0 { let r = g.idx[..g.leaf_to[0] as usize].iter().map(|i| g.corners[*i as usize].off[3]).max().unwrap(); assert!(f32::from(r) / 32767.0 > 0.98, "{r}") }
            }
        }
    }
}
