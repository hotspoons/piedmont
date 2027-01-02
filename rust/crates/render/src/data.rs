//! What the renderer is given: plain numbers, laid out as the shaders read them.
use std::sync::Arc;

/// A corner of the ground. Everything here is what the shader reads, one after the other: WebGPU promises only eight
/// vertex buffers to a draw, and one is enough.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Corner { pub at: [f32; 3], pub n: [i16; 4], pub uv: [f32; 2] }
pub use piedmont_make::{Block, Corner as House, Lamp};
/// a direction as the corners have it
pub fn way(n: [f32; 3]) -> [i16; 4] { let w = |v: f32| (v.clamp(-1.0, 1.0) * 32767.0).round() as i16; [w(n[0]), w(n[1]), w(n[2]), 0] }
/// one size of a photograph: four bytes a dot, sRGB
pub struct Level { pub size: [u32; 2], pub rgba: Vec<u8> }
/// what a photograph's bytes are: four a dot, or eight for a block of four by four dots, in one of two ways that cards have
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Form { #[default] Dots, Etc, Bc }
/// A photograph, the largest size first; none is grass.
#[derive(Default)]
pub struct Photo { pub form: Form, pub levels: Vec<Level> }
/// how many squares a tile of the far ground has along a side
pub const QUADS: u32 = 48;
/// the corners along the edge of one quarter of it (north-west, north-east, south-west, south-east), once round and back to the first
pub fn far_rim(quarter: u32) -> impl Iterator<Item = u32> {
    const M: u32 = QUADS / 2;
    let first = (quarter / 2 * (QUADS + 1) + quarter % 2) * M;
    (0..=4 * M).map(move |k| { let (side, i) = (k / M % 4, k % M); let (c, r) = match side { 0 => (i, 0), 1 => (M, i), 2 => (M - i, M), _ => (0, M - i) }; first + r * (QUADS + 1) + c })
}
/// The triangles of all four quarters, each with the wall round it, as many for each: the same for every tile of the far ground.
pub fn far_idx() -> Vec<u16> {
    const M: u32 = QUADS / 2;
    const ROW: u32 = QUADS + 1;
    let mut out = vec![];
    for q in 0..4 {
        let first = (q / 2 * ROW + q % 2) * M;
        for r in 0..M { for c in 0..M { let a = first + r * ROW + c; out.extend([a, a + ROW, a + 1, a + 1, a + ROW, a + ROW + 1].map(|i| i as u16)) } }
        let foot = ROW * ROW + q * (4 * M + 1);
        for (k, w) in far_rim(q).collect::<Vec<_>>().windows(2).enumerate() { let (a, b, c) = (w[0], w[1], foot + k as u32); out.extend([a, c, b, b, c, c + 1, a, b, c, b, c + 1, c].map(|i| i as u16)) }
    }
    out
}
/// The same for one tile alone, of which some of the quarters are drawn and squares are left out: `cut` has the first square of
/// each, across and down, and how many wide it is. And between which corners what is left has an edge there: a wall hangs from each.
pub fn far_cut(quarters: [bool; 4], cut: &[[u32; 3]]) -> (Vec<u16>, Vec<[u32; 2]>) {
    const M: u32 = QUADS / 2;
    const ROW: u32 = QUADS + 1;
    let out = |c: u32, r: u32| cut.iter().any(|k| (k[0]..k[0] + k[2]).contains(&c) && (k[1]..k[1] + k[2]).contains(&r));
    let (all, each) = (far_idx(), (6 * M * M + 48 * M) as usize);
    let (mut idx, mut edge) = (vec![], vec![]);
    for q in 0..4u32 {
        if !quarters[q as usize] { continue }
        for r in 0..M { for c in 0..M {
            let (x, y) = (q % 2 * M + c, q / 2 * M + r);
            if out(x, y) { continue }
            let a = y * ROW + x;
            idx.extend([a, a + ROW, a + 1, a + 1, a + ROW, a + ROW + 1].map(|i| i as u16));
            if y > 0 && out(x, y - 1) { edge.push([a, a + 1]) }
            if y + 1 < QUADS && out(x, y + 1) { edge.push([a + ROW, a + ROW + 1]) }
            if x > 0 && out(x - 1, y) { edge.push([a, a + ROW]) }
            if x + 1 < QUADS && out(x + 1, y) { edge.push([a + 1, a + ROW + 1]) }
        } }
        let from = q as usize * each;
        idx.extend(&all[from + (6 * M * M) as usize..from + each]);
    }
    (idx, edge)
}
#[cfg(test)]
mod far_ground {
    use super::*;
    #[test]
    fn what_is_left_out_is_not_drawn_and_has_a_wall() {
        assert_eq!(far_idx().len(), 4 * (6 * 24 * 24 + 48 * 24));
        let (all, none) = far_cut([true; 4], &[]);
        assert!(none.is_empty() && all.len() == far_idx().len());
        // three wide in the middle of a quarter, six wide in the corner of the tile
        let (idx, edge) = far_cut([true; 4], &[[27, 3, 3], [0, 0, 6]]);
        assert_eq!((all.len() - idx.len(), edge.len()), (6 * (9 + 36), 12 + 12));
        // and what is not drawn at all has none
        assert_eq!(far_cut([true, false, true, true], &[[27, 3, 3]]).1.len(), 0);
    }
}
/// A corner of a street. The fourth of `n`: which of two streets on the same place is seen, 0 to 1; `road`: metres right of the lanes' zero, along, and to the pavement's left and right edge;
/// `lane` and `kind`: as shaders/road.wgsl has them.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Way { pub at: [f32; 3], pub n: [i16; 4], pub road: [f32; 4], pub lane: [f32; 4], pub kind: [u8; 4] }
/// A corner of water; `own`: how deep it is taken to be, m, which way and how fast it runs, or how far the wind blows over it, m, and what it is (shaders/water.wgsl); `uv`: across and along, and of a sheet how far past its edge, 0 to 1
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Wave { pub at: [f32; 3], pub own: [f32; 4], pub uv: [f32; 2] }

/// A piece of the ground and what stands on it. `photo`: none keeps the one it has; `cover`: what
/// grows there (shaders/ground.wgsl), none where nobody knows, which is right for what is never seen near by.
#[derive(Default)]
pub struct Piece { /** each building on it by its middle's bits, and which of `houses` are its corners */ pub stood: Vec<([u64; 2], [u32; 2])>, pub lamps: Vec<Lamp>, /** what stands about and is drawn near by */ pub props: Vec<Thing>, pub ground: Vec<Corner>, pub idx: Vec<u32>, /** the same number for the same `idx`: most of the ground is one grid */ pub grid: u64, pub houses: Vec<House>, pub house_idx: Vec<u32>, /** how many of those are of tunnels, and come first */ pub deep: u32, /** how many of those are of plain houses; the rest are the fronts of larger buildings */ pub plain: u32, pub ways: Vec<Way>, pub way_idx: Vec<u32>, pub water: Vec<Wave>, pub water_idx: Vec<u32>, pub photo: Option<Photo>, pub cover: Option<Vec<Level>>, pub trees: Vec<Tree>, /** what grows lower than a tree, so that those that follow each other are near each other: nothing breaks it off, and from far off it is not there */ pub low: Vec<Tree>, /** what may lie about, by squares: the fourth of its first colour is how well its place is kept, and of its second how much has to lie about before it does */ pub litter: Vec<Thing>, /** each piece of a wire from here to there */ pub wires: Vec<[[f32; 3]; 2]>, /** which of all this is which of the things that stand there and can be broken off */ pub feet: Vec<Foot> }
/// A part of a piece that belongs to what stands at a place, as `foot` of the engine has it: when that is broken it goes.
#[derive(Clone, Copy, Debug)]
pub struct Foot { pub at: [i32; 2], pub part: Part }
#[derive(Clone, Copy, Debug)]
pub enum Part { /** from which of `props` to which */ Props(u32, u32), /** of the corners in `houses`, and what it is once it is loose */ Walls(u32, u32, Option<Thing>), Tree(u32), Lamp(u32), /** from which of `wires` to which */ Wires(u32, u32) }
/// One tree: its foot and how high it is; which kind, how deep in a wood it stands and a number of its own; how far it is turned round, and a quarter of how wide it is against its height; `lean`: how far it has fallen, east and south, 32767 for half a turn.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Tree { pub at: [f32; 3], pub tall: f32, pub set: [u8; 4], pub turn: [u16; 2], pub lean: [i16; 2] }
/// A corner of a plant's leaves or wood. `uv`: on its sheet, in parts of 1 for leaves and of `ROUND` for wood; `off`: from the middle of its card or
/// ring, in parts of `OFF` metres, and its rank; `own`: how much sky it sees, how far wind moves it, and a number of its own.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Sprig { pub at: [f32; 3], pub n: [i8; 4], pub uv: [u16; 2], pub off: [i16; 4], pub own: [u8; 4] }
pub const ROUND: f32 = 64.0;
pub const OFF: f32 = 4.0;
/// How one kind of tree grew, at its own size. Its leaves are the first of `idx`, then its wood, then the same wood coarser; `.._to`: how much of each
/// makes the whole, half, a quarter and an eighth of the plant.
pub struct Grown { pub corners: Vec<Sprig>, pub idx: Vec<u32>, pub leaf_to: [u32; 4], pub bark: u32, pub bark_to: [u32; 4], pub coarse: u32, pub coarse_to: [u32; 4], pub height: f32, pub radius: f32, /** how much of its foliage the season has left it: these leaves are what is left */ pub share: f32 }
/// A species: its sheet of leaves with all smaller ones (`leaf`; `thin` begins at half the size), the row of its colours, its bark's number, and its kinds by their numbers.
pub struct Plant { pub row: usize, pub bark: usize, pub leaf: Vec<u8>, pub thin: Vec<u8>, /** so many times nearer than a tree it is thinned and becomes a card */ pub soon: f32, /** a piece of a field: its own kind is all round it */ pub rows: bool, pub grown: Vec<(usize, Grown)> }
/// How much room all that grows here takes: sheets of leaves and how wide they are, of bark, and kinds of tree; and every species' colours.
pub struct Bud { pub leaves: usize, pub barks: usize, pub kinds: usize, pub leaf: u32, pub bark: u32, pub colours: Level }
/// what every ground and street is made of: shaders/stuff.wgsl
#[derive(Default)]
pub struct Stuff { /** the brightest first */ pub stars: Vec<Star>, pub stone: Vec<Level>, pub wear: Vec<Level>, pub litter: Vec<Level>, pub sward: Vec<Level>, /** the letters of shop signs, a byte a dot */ pub letters: Vec<Level>, /** all that can stand about and move */ pub shapes: Arc<Shapes> }
/// A corner of something that moves. The fourth of `n`: 0, or which of its thing's own colours it has, 1 to 4; `tint`: the root of the light it sends back; `finish`: how rough, how much of a metal, how much of a lamp, and how it gets dirty: `mark` of shaders/dirt.wgsl, or 6 for the sheeting of a sign.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Point { pub at: [f32; 3], pub n: [i8; 4], pub tint: [u8; 4], pub finish: [u8; 4] }
/// Every shape there is, one after the other. `parts`: where its corners begin in `idx`, how many they are, and how far the furthest is from its middle.
#[derive(Default)]
pub struct Shapes { pub corners: Vec<Point>, pub idx: Vec<u32>, pub parts: Vec<(u32, u32, f32)> }
impl Shapes {
    /// all since `first` of the corners and `start` of `idx` is a shape; its number
    pub fn end(&mut self, first: u32, start: u32) -> u32 {
        let r = self.corners[first as usize..].iter().map(|c| c.at.iter().map(|v| v * v).sum::<f32>()).fold(0.0, f32::max).sqrt();
        self.parts.push((start, self.idx.len() as u32 - start, r));
        self.parts.len() as u32 - 1
    }
}
/// One that stands somewhere: which shape, three rows that put it there, and its own four colours, as roots. `DARK` is none of the shapes: what a car's floor keeps from the road.
#[derive(Clone, Copy, Debug)]
pub struct Thing { pub shape: u32, pub m: [[f32; 4]; 3], pub tint: [[u8; 4]; 4] }
pub const DARK: u32 = u32::MAX;
/// A soft dot of fire, smoke or dust: where, how large (half of it, m), its colour and how much it covers; with an `axis` it is a
/// ribbon, so far to each side of its middle. `own`: how much of its colour is light of its own; `seed`: which one it is, 0 to 1.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Puff { pub at: [f32; 3], pub size: f32, pub colour: [f32; 3], pub alpha: f32, pub axis: [f32; 4], pub own: f32, pub seed: f32, pub more: [f32; 2] }
/// A corner of a triangle that is made for one picture, seen through (`veil.wgsl`): where, its light and how much it covers, and
/// `more`: nothing. Of a road that
/// somebody built it is the way its face looks.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Veil { pub at: [f32; 3], pub ink: [f32; 4], pub more: [f32; 4] }
/// A line over the picture: from one place to another, and its colour with how much of it is there. Handles, outlines, a grid.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Line { pub a: [f32; 3], pub b: [f32; 3], pub tint: [f32; 4] }

/// Left, top, width and height in parts of the picture, and a colour with its cover. `uv`: what of the sheet of letters says how much of it there is, left, top, width and height in dots. Where that has no width the first two are its own size in dots, and `shape` is how round its corners are, how wide a line along its edge is (0: it is filled), how soft its edge is, and how much less of its colour there is at its right.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
#[derive(Default)]
pub struct Rect { pub at: [f32; 4], pub ink: [f32; 4], pub uv: [f32; 4], pub shape: [f32; 4], /** for one without letters: how many dots its top is further right than its foot; 0, -1 for an ellipse, or 1 for the picture of a vehicle (`Scene::sitter`); nothing; and how much less there is at its foot, or under nothing at its top */ pub more: [f32; 4], /** what of the picture, left, top, width and height in parts of it. Of a letter: how many times as large as on its sheet it is drawn, 0 for dot for dot */ pub src: [f32; 4] }
/// the sheet letters are on: `side` by `side`, a byte a dot; `stamp` is another whenever it is; `since`: whoever has the one with that stamp needs only the rows from there on; `used`: and none past so many
#[derive(Clone, Copy)]
pub struct Letters<'a> { pub side: u32, pub ink: &'a [u8], pub stamp: u64, pub since: (u64, u32), pub used: u32 }
pub(crate) type V = [f64; 3];
/// where a picture is taken from, what is in its middle, what is up in it, and how many degrees it is high
#[derive(Clone, Copy, Debug)]
pub struct Eye { pub eye: V, pub at: V, pub up: V, pub fov: f64 }


/// The light of a picture, in the order of `Frame` in shaders/frame.wgsl, where each is explained. Light is what a white
/// wall sends back. Whoever knows the hour works it out (`piedmont-view`).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct Light {
    pub lamp: [f32; 4], pub sun: [f32; 4], pub sky: [f32; 4], pub side: [f32; 4], pub ground: [f32; 4],
    pub zenith: [f32; 4], pub horizon: [f32; 4], pub toward: [f32; 4], pub glow: [f32; 4],
    pub sun_dir: [f32; 4], pub disc: [f32; 4], pub moon: [f32; 4],
    pub haze: [f32; 4], pub film: [f32; 4], pub grade: [f32; 4], pub tone: [f32; 4], pub tint: [f32; 4],
    pub blade: [f32; 4], pub tip: [f32; 4], pub sward: [f32; 4], pub rule: [f32; 4],
    /// corn, and soy, as a field of it looks from further off than its rows can be told apart; the last of each: how much of the ground it hides, none where it is cut
    pub crops: [[f32; 4]; 2],
    /// the beds of streams as the region has them: `Regions::table` of the engine
    pub beds: [[[f32; 4]; 3]; 32],
}
/// the light, and the sky as `SKY` colours: round from the sun, and up; `stamp` is another when the table is
#[derive(Clone, Debug)]
pub struct Sky { pub light: Light, pub table: Arc<Vec<f32>>, pub stamp: u64, /** none by day, unless the eye is high enough that the stars show */ pub night: Option<Night> }
/// A star: which way among the others (x to where the sun stands when spring begins, z to the pole), its magnitude, its colour and a number of its own
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Star { pub at: [f32; 3], pub mag: f32, pub own: [u8; 4] }
/// The stars over a place. `turn`: from their own frame to the scene's, by rows; `faintest`: the magnitude nobody sees any more; how bright `stars` and the Milky Way, `band`, are, and `halo`, what
/// the sky's grey leaves of the ring round each; `dip`: how far the horizon has sunk; `air`: how much of it is over the eye.
#[derive(Clone, Copy, Debug)]
pub struct Night { pub turn: [[f32; 3]; 3], pub faintest: f32, pub stars: f32, pub halo: f32, pub band: f32, pub dip: f32, pub air: f32 }
/// The Milky Way, all of the sky from the pole down: the root of its light, a byte a dot, and its colour against that, half of it.
pub struct Band { pub size: [u32; 2], pub light: Vec<u8>, pub hue_size: [u32; 2], pub hue: Vec<u8> }
/// What clouds are cut from (`weather/noise.ts`): two blocks and a map that repeat; and how far inside a heap the map must say, for a cover of so many sixty-fourths.
pub struct Noise { pub shape: Vec<u8>, pub detail: Vec<u8>, pub field: Vec<f32>, pub levels: Vec<f32> }
/// The clouds there are now. `layers`: heaps, the low sheet, the middle and the highest: base and top in metres above `floor`, cover, and light lost a metre; `broken`: of the last three;
/// `speed`: of the air at the low ones', the middle's and the highest's height, metres a second east and south; `lean`: metres downwind a heap's top has gone, a metre up; `under`: the share of
/// the sun that comes through the highest; `lowest`: base of all; then the lamp and the light on them; lightning: where, above the floor, and how bright.
#[derive(Clone, Debug, Default)]
pub struct Clouds { pub layers: [[f32; 4]; 4], pub broken: [f32; 3], pub speed: [[f64; 2]; 3], pub lean: [f32; 2], pub under: f32, pub lowest: f64, pub floor: f64, pub lamp: [f32; 4], pub sun: [f32; 4], pub sky: [f32; 4], pub bounce: [f32; 4], pub flash: [f32; 4], /** the bolt of it that comes down, piece by piece: from and to, the fourths how strong it is there and how bright now */ pub bolt: Vec<[[f32; 4]; 2]>, pub storm: Option<Storm> }
/// What is in the air and on the ground. `side`: of the box round the eye that `count` of them are in; `way`: metres a second, and `gone`: how far they have come at that; `long` and `wide`: of one, m.
#[derive(Clone, Copy, Debug, Default)]
pub struct Weather { pub side: f32, pub count: u32, pub way: [f32; 3], pub gone: [f32; 3], pub long: f32, pub wide: f32, pub wander: f32, pub cover: f32, pub tint: [f32; 3], /** what has settled: its colour, and how much of it, 0 to 1; and how wet all is, and how much water stands */ pub lies: [f32; 4], pub wet: [f32; 2], /** how hard it rains, 0 to 1 */ pub rain: f32, /** how well all is kept: -1 spotless, 0 as it came, more is let go */ pub kept: f32 }
/// A corner of the strip behind a boat (shaders/wash.wgsl): where it is, east and south, and the way to the boat's right there; how far to that side of its
/// way it is, m, how old, how far back, m, and how fast the boat was; and half of how wide and how long the boat is, how hard it worked, and how wide its waves open for each metre back
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Wash { pub at: [f32; 2], pub right: [f32; 2], pub on: [f32; 4], pub boat: [f32; 4] }
/// `mid`: what the maps of it are drawn round
#[derive(Clone, Debug, Default)]
pub struct Washes { pub corners: Vec<Wash>, pub mid: [f64; 2] }
/// The waves there are now, as the engine tells them (`Waves::told`): the wind, the four bands of their lengths, and each wave (shaders/frame.wgsl); and how far the wind has blown over the sea, m, where `shore` does not say.
#[derive(Clone, Debug)]
pub struct Swell { /** what boats do to it */ pub wash: Washes, /** what stands in it, the nearest first and `PIERS` at most: from where to where, east and south, and half of how thick it is */ pub piers: Vec<[f32; 5]>, pub shore: Option<Shore>, pub breeze: [f32; 4], pub band: [[f32; 4]; 4], pub row: [[f32; 4]; 64], pub fetch: f32 }
impl Swell {
    /// how much it leans to and fro altogether, squared, where the wind has come far
    pub fn lean(&self) -> f32 {
        let of = |b: &[f32; 4]| std::f32::consts::TAU * b[0].hypot(b[1]);
        self.row.iter().enumerate().map(|(i, r)| 0.5 * (r[2] * r[0].hypot(r[1]) * of(&self.band[(i / 9).min(3)])).powi(2)).sum::<f32>() + 0.0008 + 0.0008 * self.breeze[2]
    }
}
impl Default for Swell { fn default() -> Self { Swell { wash: Washes::default(), piers: vec![], shore: None, breeze: [1.0, 0.0, 0.0, 1e9], band: [[1.0, 0.0, 1.0, 0.0]; 4], row: [[0.0; 4]; 64], fetch: 1.0 } } }
/// Round the eye, `side` by `side` places `step` m apart: how far the wind has come over the sea, the sixteenth of its logarithm, metres to the shore, and the current (engine/src/reach.rs). `stamp` is another whenever `dots` are; before there are any it is 0.
#[derive(Clone, Debug)]
pub struct Shore { pub corner: [f32; 2], pub step: f32, pub side: u32, pub dots: Arc<Vec<u8>>, pub stamp: u64 }
/// Storms on a map of their own, `STORM` dots and metres wide: how much tower, its top in parts of 18 km, how much anvil, and rain. `stamp` is another when the map is.
#[derive(Clone, Debug)]
pub struct Storm { pub map: Arc<Vec<u8>>, pub at: [f64; 2], pub base: f32, pub top: f32, pub wet: bool, /** of what falls: metres downwind for each up, east and south; mm an hour that dry air takes of it by the ground; and how much more light it takes than rain */ pub fall: [f32; 4], pub stamp: u64 }
pub const SKY: [u32; 2] = [48, 32];
pub(crate) fn bytes<T: Copy>(v: &[T]) -> &[u8] { unsafe { core::slice::from_raw_parts(v.as_ptr().cast(), core::mem::size_of_val(v)) } }
/// half as many bits, for textures
pub(crate) fn half(v: f32) -> u16 {
    let b = v.max(0.0).min(65504.0).to_bits();
    let e = (b >> 23) as i32 - 112;
    if e <= 0 { return if e < -10 { 0 } else { (((b & 0x7f_ffff) | 0x80_0000) >> (14 - e)) as u16 } }
    ((e as u32) << 10 | (b >> 13 & 0x3ff)) as u16
}
