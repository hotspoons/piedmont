//! What grows lower than a tree: shrubs, ferns, weeds, and the rows of a field. They are species like any other, with a sheet of leaves, a row
//! of colours and a mesh, so the wind, the seasons and the sun reach them as they reach the trees; only the renderer lets go of them sooner.
//! Which there are is `IDS` of flora/understorey.ts of the web game, less what the grass of this engine does already; a field's rows are
//! world/crops.ts, plant by plant and not as ribbons.
use super::{grow::{Corner, Plant, Rng, BUCKETS}, species::SPECIES, Bark, Form, Kind, Profile, Species, Twig, TwigKind};
use piedmont_engine::{files::breath, plan::Crop};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Low { Spicebush, Laurel, Boxwood, Azalea, Fern, Goldenrod, Dock, Corn, Soy, /** long grass, where no mower gets to it */ Tuft }
pub const ALL: [Low; 10] = [Low::Spicebush, Low::Laurel, Low::Boxwood, Low::Azalea, Low::Fern, Low::Goldenrod, Low::Dock, Low::Corn, Low::Soy, Low::Tuft];
impl Low {
    pub fn kind(self) -> Kind { Kind { species: SPECIES.len() + self as usize, wood: false, holds: false } }
    /// m: how high it grows
    pub fn tall(self) -> f64 { LOWS[self as usize].form.height }
}
/// the species of a number: the trees first
pub fn of(i: usize) -> &'static Species { if i < SPECIES.len() { &SPECIES[i] } else { &LOWS[i - SPECIES.len()] } }
pub fn low(species: usize) -> bool { species >= SPECIES.len() }
/// is it a field's?
pub fn sown(species: usize) -> bool { low(species) && crop(of(species).id).is_some() }

const SHRUB: Form = Form { height: 2.0, trunk: 0.022, base: 0.1, crown: 1.1, profile: Profile::Vase, fork: 0.5, limbs: 12.0, angle: [52.0, 18.0], lift: 0.25, gnarl: 1.1, subs: 3.0, sub_length: 0.5, twigs: 2.0, cards: 900.0, hang: 0.1, flare: 0.1, buttress: 0.0, stems: 4, whorl: 0, palm: false, stubs: 0 };
const TWIG: Twig = Twig { kind: TwigKind::Broad, shape: 1, card: 0.42, leaf: 0.085, count: 16.0, spread: 52.0, opposite: false, droop: 0.15 };
/// leaves that all come from one place at the ground
const TUFT: Form = Form { height: 0.05, trunk: 0.008, base: 0.0, crown: 0.4, palm: true, stems: 1, limbs: 0.0, cards: 11.0, hang: 1.15, fork: 1.0, flare: 0.0, ..SHRUB };
const WOOD: [u32; 3] = [0x2c2723, 0x6e655c, 0x857c70];
const LOWS: [Species; 10] = [
    Species { id: "spicebush", evergreen: false, bark: Bark::Smooth, forest: false, form: SHRUB, twig: TWIG,
        ramp: [0x3f6128, 0x4f7532, 0x678c40, 0x86a456], autumn: Some([0x7f8a34, 0xb39a34, 0xc4a538, 0x927031]), spring: None, flower: None, wood: WOOD },
    Species { id: "laurel", evergreen: true, bark: Bark::Smooth, forest: false,
        form: Form { height: 1.9, crown: 1.2, profile: Profile::Dome, base: 0.05, stems: 3, limbs: 14.0, gnarl: 1.5, cards: 1300.0, ..SHRUB }, twig: Twig { card: 0.34, leaf: 0.09, count: 20.0, spread: 62.0, droop: 0.25, ..TWIG },
        ramp: [0x223b1c, 0x2d4a24, 0x3d5d2e, 0x5a7741], autumn: None, spring: None, flower: None, wood: [0x322a24, 0x7a6a5c, 0x8f7f70] },
    Species { id: "boxwood", evergreen: true, bark: Bark::Smooth, forest: false,
        form: Form { height: 0.9, crown: 0.5, profile: Profile::Round, base: 0.0, stems: 3, limbs: 15.0, trunk: 0.014, gnarl: 0.5, cards: 2000.0, ..SHRUB }, twig: Twig { card: 0.17, leaf: 0.026, count: 34.0, spread: 50.0, opposite: true, droop: 0.0, ..TWIG },
        ramp: [0x2b451f, 0x365527, 0x486b33, 0x6b8a48], autumn: None, spring: None, flower: None, wood: WOOD },
    Species { id: "azalea", evergreen: true, bark: Bark::Smooth, forest: false,
        form: Form { height: 1.0, crown: 0.72, profile: Profile::Dome, base: 0.0, stems: 4, limbs: 14.0, trunk: 0.014, cards: 1400.0, ..SHRUB }, twig: Twig { card: 0.23, leaf: 0.045, count: 24.0, spread: 60.0, ..TWIG },
        ramp: [0x2f4a22, 0x3d5c2b, 0x527338, 0x74904e], autumn: None, spring: None, flower: None, wood: WOOD },
    Species { id: "fern", evergreen: false, bark: Bark::Smooth, forest: false,
        form: TUFT, twig: Twig { kind: TwigKind::Pinnate, shape: 2, card: 0.62, leaf: 0.15, count: 26.0, spread: 55.0, opposite: true, droop: 0.2 },
        ramp: [0x3c5f28, 0x4b7331, 0x64903f, 0x84aa52], autumn: Some([0x7a7a36, 0x9c8238, 0x94683a, 0x6e4c32]), spring: None, flower: None, wood: WOOD },
    Species { id: "goldenrod", evergreen: false, bark: Bark::Smooth, forest: false,
        form: Form { height: 1.15, trunk: 0.006, base: 0.02, crown: 0.3, profile: Profile::Column, fork: 0.9, limbs: 14.0, angle: [40.0, 22.0], gnarl: 0.4, subs: 1.0, twigs: 1.0, cards: 2300.0, hang: -0.1, stems: 5, ..SHRUB }, twig: Twig { shape: 2, card: 0.26, leaf: 0.11, count: 16.0, spread: 40.0, ..TWIG },
        ramp: [0x4a6630, 0x5c7b3a, 0x7a9248, 0xa8a04a], autumn: Some([0x6a7436, 0xa89436, 0xc6a030, 0x8a6a3a]), spring: None, flower: None, wood: [0x3a3a24, 0x6a7040, 0x7c7a4c] },
    Species { id: "dock", evergreen: false, bark: Bark::Smooth, forest: false,
        form: Form { crown: 0.22, cards: 12.0, hang: 1.0, ..TUFT }, twig: Twig { shape: 2, card: 0.3, leaf: 0.2, count: 6.0, spread: 34.0, ..TWIG },
        ramp: [0x40602a, 0x527434, 0x6b8c40, 0x93a052], autumn: Some([0x6a7436, 0x8c8238, 0x8f6636, 0x6e4c32]), spring: None, flower: None, wood: WOOD },
    Species { id: "corn", evergreen: true, bark: Bark::Smooth, forest: false, form: Form { height: 2.4, crown: 2.4, ..SHRUB }, twig: Twig { kind: TwigKind::Corn, card: 2.6, leaf: 2.4, count: 12.0, ..TWIG },
        ramp: [0x3a5a24, 0x4a6b2b, 0x608039, 0x8f8c4c], autumn: None, spring: None, flower: None, wood: WOOD },
    Species { id: "soy", evergreen: true, bark: Bark::Smooth, forest: false, form: Form { height: 0.85, crown: 2.4, ..SHRUB }, twig: Twig { shape: 0, card: 0.72, leaf: 0.1, count: 20.0, spread: 60.0, opposite: false, droop: 0.2, ..TWIG },
        ramp: [0x3c6026, 0x4c7630, 0x668e3e, 0x88a852], autumn: None, spring: None, flower: None, wood: WOOD },
    Species { id: "tuft", evergreen: true, bark: Bark::Smooth, forest: false, form: Form { crown: 0.2, cards: 9.0, hang: 0.5, ..TUFT }, twig: Twig { kind: TwigKind::Grass, card: 0.6, leaf: 0.5, count: 34.0, ..TWIG },
        ramp: [0x4a6430, 0x64803c, 0x86994e, 0xb0a868], autumn: None, spring: None, flower: None, wood: WOOD },
];

/// what a field is on a day of the year: how high it stands, m, whether that is only what the harvest left, and its colours. Corn goes in at the end of April and comes out in October.
struct Stage { tall: f64, cut: bool, ramp: [u32; 4] }
fn stage(c: Crop, day: f64) -> Stage {
    const STRAW: [u32; 4] = [0x7a6a46, 0x8f7e55, 0xa89466, 0xbca878];
    let up = |a: f64, b: f64| super::smooth((day - a) / (b - a));
    let s = &LOWS[if c == Crop::Corn { Low::Corn } else { Low::Soy } as usize];
    let dry = |from: f64, to: f64, by: [u32; 4]| { let k = up(from, to); [0, 1, 2, 3].map(|i| super::hex(s.ramp[i], by[i], k)) };
    match c {
        Crop::Corn if !(125.0..288.0).contains(&day) => Stage { tall: 0.24, cut: true, ramp: STRAW },
        Crop::Corn => Stage { tall: 0.12 + 2.28 * up(125.0, 205.0), cut: false, ramp: dry(236.0, 266.0, [0x7d7340, 0x968652, 0xac9a62, 0xbca870]) },
        _ if !(140.0..284.0).contains(&day) => Stage { tall: 0.09, cut: true, ramp: STRAW },
        _ => Stage { tall: 0.08 + 0.77 * up(140.0, 212.0), cut: false, ramp: dry(248.0, 268.0, [0x8a8436, 0xa8983e, 0xb8a048, 0x9a7c42]) },
    }
}
/// Corn, and soy, on a day of the year as a whole field of it looks from far off: linear, darker than a leaf for the shade between them, less so once it is dry and lets the light in; and how much of the ground it hides.
pub fn closed(day: f64) -> [[f32; 4]; 2] {
    [(Crop::Corn, [0.35, 1.5], [236.0, 266.0]), (Crop::Soy, [0.15, 0.6], [248.0, 268.0])].map(|(c, [from, to], dry)| {
        let light = 0.5 + 0.3 * super::smooth((day - dry[0]) / (dry[1] - dry[0]));
        let g = stage(c, day);
        let of = |shift: u32| (0..3).map(|i| { let v = f64::from(g.ramp[i] >> shift & 255) / 255.0; if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) } }).sum::<f64>() / 3.0 * light;
        [of(16) as f32, of(8) as f32, of(0) as f32, if g.cut { 0.0 } else { super::smooth((g.tall - from) / (to - from)) as f32 }]
    })
}
fn crop(id: &str) -> Option<Crop> { match id { "corn" => Some(Crop::Corn), "soy" => Some(Crop::Soy), _ => None } }
/// the colours of what changes with the day in a way of its own
pub fn colours(s: &Species, day: f64) -> Option<[u32; 4]> {
    // (what was not cut stands dead until the spring)
    if s.id == "tuft" { let k = 1.0 - super::smooth((day - 88.0) / 32.0) + super::smooth((day - 262.0) / 44.0); return Some([0, 1, 2, 3].map(|i| super::hex(s.ramp[i], [0x6e6040, 0x8f7e55, 0xa89466, 0xbca878][i], k.min(1.0)))) }
    crop(s.id).map(|c| stage(c, day).ramp).or((s.id == "azalea" && (112.0..136.0).contains(&day)).then_some([0x48663a, 0xb0507c, 0xd0709c, 0xe0a0bc]))
}
/// the twig its sheet is drawn from
pub fn twig(s: &Species, day: f64) -> Twig {
    let Some(c) = crop(s.id) else { return s.twig };
    let g = stage(c, day);
    if g.cut { return Twig { kind: TwigKind::Corn, card: g.tall * 1.6, leaf: g.tall, count: 0.0, ..s.twig } }
    if c == Crop::Corn { Twig { card: g.tall * 1.08, leaf: g.tall, ..s.twig } } else { let k = g.tall / 0.85; Twig { card: s.twig.card * k, leaf: s.twig.leaf * k.sqrt(), ..s.twig } }
}

/// m: a piece of a field is so many rows wide and so long; from row to row, and from plant to plant along one
pub const ROW: f64 = 0.76;
pub const PIECE: [f64; 2] = [4.0 * ROW, 3.8];
/// A piece of a field, its rows along z: the same plants everywhere, for whoever stands in one row of corn sees no other piece whole.
pub async fn rows(id: &str, day: f64) -> Option<Plant> {
    let c = crop(id)?;
    let g = stage(c, day);
    let (card, step) = (twig(&LOWS[if c == Crop::Corn { Low::Corn } else { Low::Soy } as usize], day).card, if c == Crop::Corn { 0.19 } else { 0.24 });
    let rnd = &mut Rng(if c == Crop::Corn { 71 } else { 72 });
    let n = (PIECE[1] / step).round() as usize;
    let mut plants: Vec<[f64; 4]> = (0..4 * n).map(|i| {
        let (r, k) = (i / n, i % n);
        [(r as f64 - 1.5) * ROW + (rnd.next() - 0.5) * 0.07, (k as f64 + 0.5) * step - PIECE[1] / 2.0 + (rnd.next() - 0.5) * 0.08, rnd.next() * std::f64::consts::PI, 0.86 + 0.24 * rnd.next()]
    }).collect();
    // (in no order: then the first of them are a fair sample)
    for i in (1..plants.len()).rev() { let j = (rnd.next() * (i + 1) as f64) as usize; plants.swap(i, j) }
    let mut out = Plant { height: LOWS[if c == Crop::Corn { Low::Corn } else { Low::Soy } as usize].form.height, radius: 2.5, ..Default::default() };
    let many = plants.len() * 2;
    for (i, [x, z, yaw, k]) in plants.into_iter().enumerate() {
        if i % 32 == 31 { breath().await }
        let own = rnd.next();
        for q in 0..2 {
            let a = yaw + q as f64 * std::f64::consts::FRAC_PI_2 * (0.8 + 0.4 * own);
            let (side, face, pic, size) = ([a.cos(), a.sin()], [-a.sin(), a.cos()], (i * 2 + q + i / 3) % 4, card * k);
            let (u0, v0) = ((pic % 2) as f64 * 0.5, (pic / 2) as f64 * 0.5);
            let base = out.leaves.len() as u32;
            for (s, up) in [(-1.0, 0.0), (1.0, 0.0), (1.0, 1.0), (-1.0, 1.0)] {
                let at = [x + side[0] * s * size / 2.0, up * size - 0.02, z + side[1] * s * size / 2.0];
                // (light comes from above and through the rows: a face of its own only in part)
                let v = [face[0] * 0.5 + side[0] * s * 0.45, 0.55 + 0.3 * up, face[1] * 0.5 + side[1] * s * 0.45];
                let l = v.iter().map(|v| v * v).sum::<f64>().sqrt();
                out.leaves.push(Corner {
                    at: at.map(|v| v as f32), normal: v.map(|v| (v / l) as f32), uv: [(u0 + (s * 0.5 + 0.5) * 0.5) as f32, (v0 + up * 0.5) as f32],
                    off: [side[0] * s * size / 2.0, (up - 0.5) * size, side[1] * s * size / 2.0].map(|v| v as f32), rank: ((i * 2 + q) as f64 + 0.5) as f32 / many as f32,
                    open: (0.3 + 0.7 * up) as f32, flex: (0.55 * up * (g.tall / 2.4).min(1.0)) as f32, own: own as f32,
                });
            }
            out.leaf.extend([0, 1, 2, 0, 2, 3].map(|i| base + i));
        }
    }
    out.cards = many;
    out.leaf_to = BUCKETS.map(|b| (many as f64 * b).ceil() as usize * 6);
    Some(out)
}
