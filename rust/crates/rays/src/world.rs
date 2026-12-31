//! The scene as rays meet it. Each piece of the map is one structure of its triangles; each shape that stands about or
//! moves, and each kind of tree, is one that is used again and again. All that stand somewhere make up two wholes: a large
//! one of what stays where it is, put together again when the eye has gone on or the map has another piece, and a small
//! one of what moves, of the grass round the eye and of the sea, put together again whenever any of that is another.
//!
//! Beside each stands a row that says what its corners mean (`Row` of hit.wgsl): a ray gives back a number and a triangle,
//! and the row turns that into a place in the `Arena`.
use crate::{arena::{Arena, Span}, bytes, grass::Grass, panes::{self, Pane}, sees::{Asked, Look, Sees, PLACES}, works::{Made, Works}};
use piedmont_render::{far_cut, far_idx, LOW, QUADS, Block, Corner, Gpu, House, Inner, Part as Loss, Piece, Puff, Plant, Shapes, Sprig, Thing, Tree, Veil, Way, DARK};
use std::{collections::{BTreeMap, BTreeSet, HashMap}, rc::Rc, sync::Arc, thread::JoinHandle, time::Instant};
use wgpu::{AccelerationStructureFlags as Flags, AccelerationStructureGeometryFlags as Geometry, AccelerationStructureUpdateMode as Mode, BlasTriangleGeometrySizeDescriptor as Size};

/// what a row's corners are; the same numbers as in hit.wgsl
mod kind { pub const GROUND: u32 = 0; pub const WAY: u32 = 1; pub const HOUSE: u32 = 2; pub const WATER: u32 = 3; pub const THING: u32 = 4; pub const LEAF: u32 = 5; pub const WOOD: u32 = 6; pub const FAR: u32 = 7; pub const BLOCK: u32 = 8; pub const WIRE: u32 = 10; pub const SEA: u32 = 11; pub const PUFF: u32 = 12; pub const VEIL: u32 = 13; }
pub const GRASS: u32 = 9;
/// Bytes a triangle takes in a structure, and one of the places in a whole: what is known of drivers, for wgpu does not tell
pub const TRIANGLE: u64 = 64;
const PLACE: u64 = 128;
/// what a ray may be told to look for: the map's own pieces (`GROUND_MASK` of hit.wgsl), and all else
const MAP: u8 = 1;
const REST: u8 = 2;
/// smoke, which the eye's own rays go past
const AIR: u8 = 4;
/// the inside of what one sits in, which only the eye's own rays meet
const INSIDE: u8 = 8;
/// `a`: kind and the chunks of corners and of triangles, where both begin, which photograph; `b`: a thing's own four colours, or a tree's marks
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Row { a: [u32; 4], b: [u32; 4], c: [f32; 4] }
/// m: nothing small is drawn from further off, as in the other renderer (`things::PROPS`)
const PROPS: f32 = 420.0;
/// m: trees further off are not seen to move
const SWAY: f32 = 160.0;
/// m the eye goes before what stands about is chosen again
const STEP: f64 = 64.0;
/// m: of a tree further off a leaf is less than a dot, so its twigs are closed cards, and no ray looks for a way between them
const SHUT: f32 = 300.0;
/// s between two times that what stays is put together again because the map has another piece: pieces come one after the other
const WAITS: f64 = 0.5;
/// and with so many places, which take their time, s
const MANY: usize = 200_000;
const WAITS_MANY: f64 = 2.0;
/// from so many places on they are put together beside the pictures: no picture is to wait for them
const BESIDE: usize = 20_000;
/// how thick a wire is, m
const WIRE: f32 = 0.03;
/// how many squares the sea has to a side
const SEA: i32 = 48;
/// what moves and is no further from where it was than this, m, is taken for the same
const LEAP: f32 = 6.0;

/// triangles in the arena and the structure over them
struct Mesh { blas: Made, rows: Vec<Row>, spans: Vec<Rc<Span>>, /** a place on its ground, which a ray from above has to meet (sees.rs) */ ground: Option<Look> }
pub struct Tile { mesh: Option<Mesh>, /** what stood here before, until `mesh` is finished */ was: Option<Mesh>, pair: [wgpu::TextureView; 2], /** what there was no room for: 1 its ground with all that lies on it, 2 its houses as well */ less: u8, /** what all of it takes, and what is there */ whole: Cost, has: Cost, trees: Arc<Vec<Tree>>, /** shrubs, ferns and crops, which are only there near by */ low: Arc<Vec<Tree>>, props: Vec<Thing>, round: ([f32; 3], f32), /** what of its walls can have windows, in which chunk and from which word on their corners are, and which piece this is of all there were */ pub panes: Vec<Pane>, pub chunk: u32, pub first: u32, pub born: u32 }
impl Mesh { fn triangles(&self) -> u64 { self.spans.iter().skip(1).step_by(2).map(|i| u64::from(i.len) / 3).sum() } }
impl Tile {
    /// what of it a ray can meet: it, or while it is not finished what stood here before
    fn there(&self, w: &Works) -> Option<(&wgpu::Blas, &Mesh)> { self.mesh.as_ref().and_then(|m| Some((m.blas.ready(w)?, m))).or_else(|| self.was.as_ref().and_then(|m| Some((m.blas.ready(w)?, m)))) }
}
/// A building that is hollow: its piece, which corners there are nothing meanwhile, its walls and rooms, its doors as they hang, and what stands in it
struct Hollow { key: (u32, u32), of: [u32; 2], walls: Option<Mesh>, leaves: Option<Mesh>, things: Vec<Block> }
struct Land { quarters: [Option<(Made, Row)>; 4], span: Option<Rc<Span>>, pair: [wgpu::TextureView; 2], round: ([f32; 3], f32), /** where its corners are without those at the foot of its walls, and how deep these go */ posts: Vec<[f32; 3]>, deep: f32, /** what stands on each quarter */ trees: [Arc<Vec<Tree>>; 4] }
/// Which finer tiles are left out of a quarter of the coarse ground, and what is left of it.
type Cut = (Vec<Id>, Mesh);
/// is `a` a part of `b`, or it?
fn within(a: Id, b: Id) -> bool { a.0 >= b.0 && (a.1 >> (a.0 - b.0), a.2 >> (a.0 - b.0)) == (b.1, b.2) }
/// the quarter of what lies `up` levels over it that a tile is in
fn quarter((_, x, y): Id, up: u32) -> usize { (x >> (up - 1) & 1) as usize + 2 * (y >> (up - 1) & 1) as usize }
/// bytes of corners, and triangles
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Cost { words: u64, triangles: u64 }
impl Cost { fn all(self) -> u64 { self.words + self.triangles * TRIANGLE } }
/// what a piece takes without what is left out of it
fn cost(p: &Piece, less: u8) -> Cost {
    let (mut words, mut idx) = (0, 0);
    if less < 1 { words += p.ground.len() * 28 + p.idx.len() * 4 + p.ways.len() * 56 + p.way_idx.len() * 4 + p.water.len() * 36 + p.water_idx.len() * 4 + p.wires.len() * (72 + 72); idx += p.idx.len() + p.way_idx.len() + p.water_idx.len() + p.wires.len() * 18 }
    if less < 2 { words += p.houses.len() * 64 + p.house_idx.len() * 4; idx += p.house_idx.len() }
    Cost { words: words as u64, triangles: idx as u64 / 3 }
}
/// A piece of ground by its level, column and row, whether it is one the map is driven on or a coarser one.
type Id = (u32, u32, u32);
/// Who has a picture to itself, the first of `want` first, if there is room for `room`; and for each of `want` which of those pictures it looks at, and how many levels
/// over it that is: 0 is its own. Who has none looks at the nearest over it that `has` one, which then has to be among them. None: there is not even that.
fn share(want: &[Id], room: usize, has: &dyn Fn(Id) -> bool) -> (Vec<Id>, Vec<Option<(u32, u32)>>) {
    let over = |(z, x, y): Id, least: u32| (least..=z.min(31)).map(|up| (z - up, x >> up, y >> up)).find(|i| has(*i));
    let (mut own, mut least) = (want.len().min(room), 1);
    let with: Vec<Id> = loop {
        let mut with: Vec<Id> = want[..own].to_vec();
        let mut there: std::collections::BTreeSet<Id> = with.iter().copied().collect();
        for i in want[own..].iter().filter_map(|i| over(*i, least)) { if there.insert(i) { with.push(i) } }
        if with.len() <= room { break with }
        // (fewer have their own; if that does not help, more of them share one)
        if own == 0 { if least > 31 { break vec![] } least += 1; own = want.len().min(room) } else { own = own.saturating_sub(with.len() - room) }
    };
    let at: BTreeMap<Id, u32> = with.iter().enumerate().map(|(i, k)| (*k, i as u32)).collect();
    let of = want.iter().enumerate().map(|(n, i)| if n < own { at.get(i).map(|s| (*s, 0)) } else { let o = over(*i, least)?; Some((*at.get(&o)?, i.0 - o.0)) }).collect();
    (with, of)
}
/// a kind of tree: its size, and the share its leaves grew by
struct Kind { /** its number (works.rs) */ made: u64, blas: wgpu::Blas, rows: Vec<Row>, size: [f32; 2], wood: u32, /** just outside its largest triangle of bark, and from there to just inside */ bark: Option<[[f32; 3]; 2]> }
/// The largest triangle, as `Kind::bark` has it.
fn on_bark(at: &[Sprig], idx: &[u32]) -> Option<[[f32; 3]; 2]> {
    let of = |t: &[u32]| { let [a, b, c] = [0, 1, 2].map(|i| at[t[i] as usize].at); let (u, v): ([f32; 3], [f32; 3]) = (std::array::from_fn(|i| b[i] - a[i]), std::array::from_fn(|i| c[i] - a[i])); let n: [f32; 3] = std::array::from_fn(|i| u[(i + 1) % 3] * v[(i + 2) % 3] - u[(i + 2) % 3] * v[(i + 1) % 3]); (n.iter().map(|n| n * n).sum::<f32>().sqrt(), n, std::array::from_fn::<f32, 3, _>(|i| (a[i] + b[i] + c[i]) / 3.0)) };
    let (size, n, m) = idx.chunks_exact(3).map(of).max_by(|a, b| a.0.total_cmp(&b.0))?;
    (size > 1e-3).then(|| [std::array::from_fn(|i| m[i] + n[i] / size * 0.05), n.map(|n| -n / size * 0.1)])
}
/// what has fallen is turned about its foot (`fallen` of flora.wgsl); `lean`: east and south, 1 for half a turn
fn fallen(p: [f32; 3], lean: [f32; 2]) -> [f32; 3] {
    let far = lean[0].hypot(lean[1]);
    if far < 1e-4 { return p }
    let (to, (s, c)) = ([lean[0] / far, lean[1] / far], (far * std::f32::consts::PI).sin_cos());
    let on = p[0] * to[0] + p[2] * to[1];
    let go = on * (c - 1.0) + p[1] * s;
    [p[0] + to[0] * go, p[1] * c - on * s, p[2] + to[1] * go]
}
impl Kind {
    fn ready(&self, w: &Works) -> Option<&wgpu::Blas> { w.has(self.made).then_some(&self.blas) }
    /// how one of them stands there, or lies (`fallen` of flora.wgsl), and what its rows say
    fn stands(&self, t: &Tree) -> ([f32; 12], Vec<Row>) { (self.place(t), self.rows.iter().map(|r| Row { b: [u32::from_le_bytes(t.set), self.wood, 0, 0], ..*r }).collect()) }
    fn place(&self, t: &Tree) -> [f32; 12] {
        let (y, wide, yaw) = (t.tall / self.size[0], f32::from(t.turn[1]) / 65535.0 * 4.0, f32::from(t.turn[0]) / 65535.0 * std::f32::consts::TAU);
        let ((s, c), x) = (yaw.sin_cos(), y * wide);
        let lean = t.lean.map(|v| f32::from(v) / 32767.0);
        let axes = [[c * x, 0.0, -s * x], [0.0, y, 0.0], [s * x, 0.0, c * x]].map(|p| fallen(p, lean));
        std::array::from_fn(|i| if i % 4 == 3 { t.at[i / 4] } else { axes[i % 4][i / 4] })
    }
}
/// how long a corner is, by kind, bytes (`strides` of hit.wgsl, in words)
const STRIDES: [u64; 14] = [28, 56, 64, 36, 24, 32, 32, 28, 12, 24, 12, 12, 12, 44];
/// one part of a mesh to be: corners already in the arena, `count` triangles' corners from `from` on
struct Part { corners: Rc<Span>, stride: u64, idx: Rc<Span>, from: u32, count: u32, solid: bool }

pub struct World {
    pub arena: Arena, tiles: BTreeMap<(u32, u32), Tile>, lands: BTreeMap<(u32, u32, u32), Land>, /** which of them are there, which of their quarters, and what is left out of those */ shown: Vec<(Id, [bool; 4], Vec<Id>)>, /** the quarters that have something left out: as it is to be, and until that is finished as it was before */ cuts: BTreeMap<(Id, usize), [Option<Cut>; 2]>, /** pieces that are not there because coarser ground is */ veiled: BTreeSet<(u32, u32)>, far: Option<Rc<Span>>, grids: BTreeMap<(u64, usize), Rc<Span>>,
    kinds: Vec<Option<Arc<Kind>>>, shapes: Vec<Option<Mesh>>, reach: Vec<f32>, cube: Option<Mesh>, /** the same for smoke, asked at every ray */ ball: Option<Mesh>, /** another whenever a piece's walls are */ pub walls: u64, /** while buildings are hidden */ none: Option<Rc<Span>>,
    /// the photographs and what grows on them, by the number in a row
    pub photos: Vec<[wgpu::TextureView; 2]>, /** how many there may be */ pairs: usize, /** how many have their own, how many look at another's, and how many there may be */ pub pictures: [usize; 3], /** the level of the map's own pieces */ finest: u32, /** where one looks from: east, south, and how high over the ground */ at: [f64; 3], /** bytes the map's pieces may take, and may since the card once had no more */ pub most: u64, ceiling: u64, /** grass found no room */ pub tight: bool, /** more stands about than a card can number */ over: bool, /** another whenever they are */ pub stamp: u64,
    /// what stays and what does not, and how many places each has room for
    pub still: Option<wgpu::Tlas>, room: u32, pub near: Option<wgpu::Tlas>, near_room: u32,
    /// The first rows are of what is in `near`, as many as there is room for, then come those of what stays.
    pub rows: Option<wgpu::Buffer>, first: u32,
    /// where the eye was when what stays was chosen, and how far it is looked for
    chosen: Option<([f64; 3], f32)>, /** when that was, how long it took, ms, and how often it has been done */ built: Option<Instant>, pub took: f64, /** what of it was done beside the pictures, ms */ pub beside: f64, /** from how many places on that is */ pub many: usize, /** what is being put together there, and what of that nobody waits for any more */ next: Option<(JoinHandle<Whole>, Next)>, loose: Vec<JoinHandle<Whole>>, /** the number of the last structure that was there when a new whole was first wanted: that begins once it is finished */ aim: Option<u64>, /** how many structures the last whole is without, how many were not finished when they were first wanted, and in how many places the coarse ground was shown for them */ pub waits: [u64; 3], /** something of what moves was not finished */ waiting: bool, /** coarse ground nobody wants any more, until what takes its place is finished */ left: BTreeSet<Id>, pub times: u32, /** what `near` was made of, as one number */ moving: u64, pub count: [usize; 2],
    /// Where the first rows' things are, which shape each has, and the same of the picture before: how a thing moved is asked by its number.
    placed: Vec<(u32, [f32; 12])>, /** trees that are near enough to be seen moving in the wind, by their piece */ sway: Vec<((u32, u32), u32)>, /** how many of them there may be */ pub swaying: usize, pub was: wgpu::Buffer, /** they have not moved since `was` was written */ rests: bool, pub movers: u32,
    sea: Option<Mesh>, /** pieces of the ground that are new: at, and how far from there */ pub turned: Vec<([f32; 3], f32)>, /** its numbers are elsewhere now, and it cannot wait */ must: bool, /** corners of walls and wires that are nothing from now on, or walls that are something again, by their tile, and which of the two */ torn: BTreeMap<(u32, u32), Vec<(u32, u32, u32, Option<Vec<House>>)>>, hollow: BTreeMap<[u64; 2], Hollow>, /** another whenever a door or a road in the air is */ hung: u64, /** roads somebody built, and which */ roads: (Option<Mesh>, u64, Option<Mesh>), /** room of what is gone from the map, and may still be met by a ray until what stays is put together again */ given: Vec<Span>,
    pub triangles: u64, /** what found no room */ pub lost: u32,
    sees: Sees, /** whether there is ground in what stays */ asked: Option<Asked>, /** how often there was none, at how many places it is missing now, and how many there are */ pub bare: [usize; 3], /** one after the other */ tried: usize, /** for a test: so many wholes are at first put together without any ground */ pub holes: usize,
}
/// with its number (works.rs)
fn blas(g: &Gpu, a: &Arena, parts: &[Part]) -> (u64, wgpu::Blas) {
    let sizes: Vec<Size> = parts.iter().map(|p| Size { vertex_format: wgpu::VertexFormat::Float32x3, vertex_count: (u64::from(p.corners.len) * 4 / p.stride) as u32, index_format: Some(wgpu::IndexFormat::Uint32), index_count: Some(p.count), flags: if p.solid { Geometry::OPAQUE } else { Geometry::NO_DUPLICATE_ANY_HIT_INVOCATION } }).collect();
    let b = g.device.create_blas(&wgpu::CreateBlasDescriptor { label: Some("piece"), flags: Flags::PREFER_FAST_TRACE, update_mode: Mode::Build }, wgpu::BlasGeometrySizeDescriptors::Triangles { descriptors: sizes.clone() });
    let geometry = parts.iter().zip(&sizes).map(|(p, size)| wgpu::BlasTriangleGeometry { size, vertex_buffer: a.buffer(*p.corners), first_vertex: (u64::from(p.corners.from) * 4 / p.stride) as u32, vertex_stride: p.stride, index_buffer: Some(a.buffer(*p.idx)), first_index: Some(p.idx.from + p.from), transform_buffer: None, transform_buffer_offset: None }).collect();
    let mut e = g.device.create_command_encoder(&Default::default());
    e.build_acceleration_structures([&wgpu::BlasBuildEntry { blas: &b, geometry: wgpu::BlasGeometries::TriangleGeometries(geometry) }], []);
    let i = g.queue.submit([e.finish()]);
    (a.works.began(&g.queue, i), b)
}
/// The structure of all of a piece's parts. `none`: triangles of no size, for walls that are not to be there (as many as there is room for: no wall has more)
fn whole(g: &Gpu, a: &Arena, m: &Mesh, none: Option<&Rc<Span>>) -> (u64, wgpu::Blas) {
    let parts: Vec<Part> = m.rows.iter().zip(m.spans.chunks_exact(2)).map(|(r, s)| {
        let what = r.a[0] & 0xff;
        let hidden = none.filter(|n| what == kind::HOUSE && n.len >= 3);
        Part { corners: s[0].clone(), stride: STRIDES[what as usize], count: hidden.map_or(s[1].len, |n| s[1].len.min(n.len / 3 * 3)), idx: hidden.unwrap_or(&s[1]).clone(), from: 0, solid: what != kind::WATER }
    }).collect();
    blas(g, a, &parts)
}
pub fn row(kind: u32, corners: Span, idx: Span, from: u32, photo: u32) -> Row { Row { a: [kind | corners.chunk << 8 | idx.chunk << 16, corners.from, idx.from + from, photo], ..Row::default() } }
/// the three rows of a place that is only somewhere
const HERE: [f32; 12] = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0];
/// the three rows of a block's place
fn stood(b: &Block) -> [f32; 12] { let m = &b.m; [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]] }
fn flat(m: &[[f32; 4]; 3]) -> [f32; 12] { std::array::from_fn(|i| m[i / 4][i % 4]) }
fn far(at: [f32; 3], eye: [f64; 3]) -> f32 { (0..3).map(|i| (at[i] - eye[i] as f32).powi(2)).sum::<f32>().sqrt() }

/// What stays, put together: the structure, how many places it has room for, whether it is another one, its rows, how many places there are, and how long it took, ms
/// `asked`: whether there is ground in it, where nobody waited for the answer; `lacks`: how often there was none, at how many places it is missing still, and of how many
struct Whole { tlas: Option<wgpu::Tlas>, room: u32, other: bool, rows: Vec<Row>, places: usize, took: f64, asked: Option<Asked>, lacks: [usize; 3] }
/// how often what stays is put together again because there was no ground in it, before that is left as it is and said
const TRIES: usize = 6;
/// The middle of a triangle of a piece's ground that is not a wall, as near the middle of all of them as can be.
fn on_ground(p: &Piece) -> Option<Look> {
    let n = p.idx.len() / 3;
    (0..n).map(|i| (n / 2 + i) % n).find_map(|i| {
        let [a, b, c] = [0, 1, 2].map(|k| p.ground[p.idx[i * 3 + k] as usize].at);
        let up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
        let slope = (0..3).map(|i| a[i].max(b[i]).max(c[i]) - a[i].min(b[i]).min(c[i])).collect::<Vec<_>>();
        (up.abs() > 0.05 && slope[1] < slope[0].max(slope[2])).then(|| { let m = [0, 1, 2].map(|i| (a[i] + b[i] + c[i]) / 3.0); [[m[0], m[1] + 0.5, m[2], f32::from(MAP)], [0.0, -1.0, 0.0, 0.0]] })
    })
}
/// What goes with it: the photographs its rows speak of, the trees that are not in it because they move, and how much of what is gone from the map it is without
struct Next { photos: Vec<[wgpu::TextureView; 2]>, sway: Vec<((u32, u32), u32)>, given: usize, took: f64 }
/// the trees of a piece, and which of them move
type Stand = (Arc<Vec<Tree>>, Vec<u32>);
/// The trees within `reach` of the eye, each a place.
fn wood(all: &mut Vec<wgpu::TlasInstance>, rows: &mut Vec<Row>, first: u32, stands: &[Stand], kinds: &[Option<Arc<Kind>>], eye: [f64; 3], reach: f32, looks: &mut Vec<Look>) {
    let mut same: HashMap<[u8; 2], u32> = HashMap::new();
    let mut asked: HashMap<u8, usize> = HashMap::new();
    for (trees, sway) in stands { for (i, t) in trees.iter().enumerate() {
        if sway.binary_search(&(i as u32)).is_ok() { continue }
        let Some(Some(k)) = kinds.get(t.set[0] as usize) else { continue };
        let off = far(t.at, eye);
        if t.tall <= 0.0 || off > reach { continue }
        // (trees of a kind that are as light share what is said of them: there are hundreds of thousands)
        let from = *same.entry([t.set[0], t.set[2] >> 3]).or_insert_with(|| { let n = rows.len() as u32; rows.extend(k.stands(t).1); n });
        let flags = if off > SHUT { wgpu::AccelerationStructureInstanceFlags::FORCE_OPAQUE } else { wgpu::AccelerationStructureInstanceFlags::empty() };
        let m = k.place(t);
        // (the first eight of each kind, which are near, and then one here and there)
        let n = asked.entry(t.set[0]).or_default();
        if let Some([p, d]) = k.bark.filter(|_| (*n < 8 || *n % 512 == 0) && looks.len() < PLACES) {
            let turned = |p: [f32; 3], w: f32| [0, 4, 8].map(|r| m[r] * p[0] + m[r + 1] * p[1] + m[r + 2] * p[2] + m[r + 3] * w);
            let ([x, y, z], [u, v, w]) = (turned(p, 1.0), turned(d, 0.0));
            looks.push([[x, y, z, f32::from(REST)], [u, v, w, 0.0]]);
        }
        *n += 1;
        all.push(wgpu::TlasInstance::new(&k.blas, m, first + from, REST, 0, flags));
    } }
}
// (whoever ends the renderer waits for what still uses the card)
impl Drop for World { fn drop(&mut self) { for h in self.next.take().map(|n| n.0).into_iter().chain(std::mem::take(&mut self.loose)) { let _ = h.join(); } } }

impl World {
    pub fn new(g: &Gpu, s: &Shapes, works: Works) -> World {
        let mut w = World { arena: Arena::new(&g.device, works), tiles: BTreeMap::new(), lands: BTreeMap::new(), shown: vec![], cuts: BTreeMap::new(), veiled: BTreeSet::new(), far: None, grids: BTreeMap::new(), kinds: vec![], shapes: vec![], reach: s.parts.iter().map(|p| p.2).collect(), cube: None, ball: None, walls: 1, none: None, photos: vec![], pairs: crate::photos(&g.device) as usize / 2, pictures: [0; 3], finest: 0, at: [0.0; 3], most: u64::MAX, ceiling: u64::MAX, tight: false, over: false, stamp: 0, still: None, room: 0, near: None, near_room: 0, rows: None, first: 0, chosen: None, next: None, loose: vec![], many: BESIDE, beside: 0.0, aim: None, waits: [0; 3], waiting: false, left: BTreeSet::new(), built: None, took: 0.0, times: 0, moving: 1, count: [0; 2], placed: vec![], sway: vec![], swaying: 0, was: g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: was"), size: 48, usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }), rests: false, movers: 0, sea: None, turned: vec![], must: true, torn: BTreeMap::new(), hollow: BTreeMap::new(), hung: 0, roads: (None, 0, None), given: vec![], triangles: 0, lost: 0, sees: Sees::new(&g.device), asked: None, bare: [0; 3], tried: 0, holes: 0 };
        if let (Some(c), Some(i)) = (w.put(g, &s.corners, 6), w.put(g, &s.idx, 1)) {
            for (from, count, _) in &s.parts {
                let mesh = (*count > 0).then(|| Mesh { blas: Made::new(blas(g, &w.arena, &[Part { corners: c.clone(), stride: 24, idx: i.clone(), from: *from, count: *count, solid: true }])), rows: vec![row(kind::THING, *c, *i, *from, 0)], spans: vec![], ground: None });
                w.shapes.push(mesh);
            }
        }
        // a cube from -1 to 1, a side's four corners after the other
        let mut at: Vec<[f32; 3]> = vec![];
        for face in 0..6 { for (u, v) in [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)] { let s = if face % 2 == 0 { 1.0 } else { -1.0 }; let mut p = [0.0; 3]; (p[face / 2], p[(face / 2 + 1) % 3], p[(face / 2 + 2) % 3]) = (s, u, v); at.push(p) } }
        let idx: Vec<u32> = (0..6).flat_map(|f| [0, 1, 2, 0, 2, 3].map(|i| f * 4 + i)).collect();
        if let (Some(c), Some(i)) = (w.put(g, &at, 3), w.put(g, &idx, 1)) { for solid in [true, false] { let m = Some(Mesh { blas: Made::new(blas(g, &w.arena, &[Part { corners: c.clone(), stride: 12, idx: i.clone(), from: 0, count: 36, solid }])), rows: vec![row(if solid { kind::BLOCK } else { kind::PUFF }, *c, *i, 0, 0)], spans: vec![], ground: None }); if solid { w.cube = m } else { w.ball = m } } }
        // The sea: a sheet from -1 to 1, close together in the middle, and as far below as the earth falls away, in parts of what it is at the edge.
        let at: Vec<[f32; 3]> = (0..=SEA).flat_map(|r| (0..=SEA).map(move |c| { let [x, z] = [c, r].map(|v| { let g = v as f32 / SEA as f32 * 2.0 - 1.0; g * g.abs() }); [x, -(x * x + z * z), z] })).collect();
        let idx: Vec<u32> = (0..SEA).flat_map(|r| (0..SEA).flat_map(move |c| { let a = (r * (SEA + 1) + c) as u32; let b = a + SEA as u32 + 1; [a, b, a + 1, a + 1, b, b + 1] })).collect();
        if let (Some(c), Some(i)) = (w.put(g, &at, 3), w.put(g, &idx, 1)) { w.sea = Some(Mesh { blas: Made::new(blas(g, &w.arena, &[Part { corners: c.clone(), stride: 12, count: i.len, idx: i.clone(), from: 0, solid: false }])), rows: vec![row(kind::SEA, *c, *i, 0, 0)], spans: vec![], ground: None }) }
        // (used for as long as the game runs, and never asked for again)
        w.arena.works.wait(&g.device);
        w
    }
    pub fn put<T: Copy>(&mut self, g: &Gpu, v: &[T], step: u32) -> Option<Rc<Span>> {
        if v.is_empty() { return None }
        let s = self.arena.put(g, bytes(v), step);
        if s.is_none() { self.lost += 1 }
        s.map(Rc::new)
    }
    /// about how many bytes all structures take but those of grass
    pub fn structures(&self) -> u64 { self.triangles * TRIANGLE + u64::from(self.room + self.near_room) * PLACE }
    fn free(&mut self, spans: Vec<Rc<Span>>) { for s in spans { if let Ok(s) = Rc::try_unwrap(s) { self.given.push(s) } } }
    /// the same for what only `near` had, which is another with every picture
    pub fn free_now(&mut self, s: Rc<Span>) { if let Ok(s) = Rc::try_unwrap(s) { self.arena.free(s) } }
    /// bytes the map's pieces take
    pub fn takes(&self) -> u64 { self.tiles.values().map(|t| t.has.all()).sum() }
    /// what they would take if all of them were whole, and how much of that is corners
    pub fn wants(&self) -> [u64; 2] { [self.tiles.values().map(|t| t.whole.all()).sum(), self.tiles.values().map(|t| t.whole.words).sum()] }
    /// how far off a piece begins, m
    fn off(&self, (at, r): ([f32; 3], f32)) -> f64 { ((f64::from(at[0]) - self.at[0]).hypot(f64::from(at[2]) - self.at[1]).hypot(self.at[2]) - f64::from(r)).max(0.0) }
    /// Is there room for that much more? Some is kept for the coarse ground, for grass and for trees.
    fn fits(&self, c: Cost, spare: u64) -> bool { let all = self.arena.holds(); self.arena.weight()[1] + c.words + spare <= all - all / 8 && self.takes() + c.all() + spare <= self.most() }
    pub fn most(&self) -> u64 { self.most.min(self.ceiling) }
    /// The card has no more: from now on a tenth less than there is.
    fn less(&mut self, g: &Gpu) { self.ceiling = self.takes() / 10 * 9; println!("rays: the card is full; the map has {} MB from now on", self.ceiling / 1_000_000); self.slim(g) }
    fn slim(&mut self, g: &Gpu) { while self.takes() > self.most() { let Some((_, k)) = self.last() else { break }; self.shed(g, k) } }
    /// The next to go: the ground of a piece goes first, for the coarse one is there in its place, and houses only when they are three times as far as the nearest ground that has gone. How much it matters less than what is at hand, as metres
    fn last(&self) -> Option<(f64, (u32, u32))> { self.tiles.iter().filter(|t| t.1.less < 2 && t.1.has != Cost::default()).map(|(k, t)| (self.off(t.round) / if t.less == 0 { 1.0 } else { 3.0 }, *k)).max_by(|a, b| a.0.total_cmp(&b.0)) }
    /// Leaves out some of a piece. What it had is given to others at once, so what stays is put together again before the next ray.
    fn shed(&mut self, g: &Gpu, key: (u32, u32)) {
        let Some(t) = self.tiles.get_mut(&key) else { return };
        t.less += 1;
        let mut gone = vec![];
        if let Some(m) = t.was.take() { self.triangles -= m.triangles(); gone.extend(m.spans) }
        if let Some(mut m) = t.mesh.take() {
            let (rows, spans) = (std::mem::take(&mut m.rows), std::mem::take(&mut m.spans));
            for (r, s) in rows.into_iter().zip(spans.chunks_exact(2)) {
                if t.less < 2 && r.a[0] & 0xff == kind::HOUSE { m.rows.push(r); m.spans.extend(s.iter().cloned()) } else { self.triangles -= u64::from(s[1].len) / 3; gone.extend(s.iter().cloned()) }
            }
            drop(spans);
            m.ground = None;
            if !m.rows.is_empty() { m.blas = Made::new(whole(g, &self.arena, &m, self.none.as_ref())); t.mesh = Some(m) }
        }
        t.has = Cost { words: t.mesh.iter().flat_map(|m| &m.spans).map(|s| u64::from(s.len) * 4).sum(), triangles: t.mesh.iter().flat_map(|m| m.spans.iter().skip(1).step_by(2)).map(|s| u64::from(s.len) / 3).sum() };
        if t.less > 1 { t.panes = vec![]; self.walls += 1 }
        self.free(gone);
        self.tidy();
        self.now();
    }
    /// what nobody has any more is given to whoever comes next, and what stays is put together again before the next picture
    fn now(&mut self) { (self.chosen, self.must) = (None, true); for s in std::mem::take(&mut self.given) { self.arena.free(s) } }
    fn tidy(&mut self) { let unused: Vec<_> = self.grids.iter().filter(|g| Rc::strong_count(g.1) == 1).map(|g| *g.0).collect(); for k in unused { let s = self.grids.remove(&k); self.free(s.into_iter().collect()) } }
    /// Room for so much, `off` metres away; what is farther goes for it. False: there is nothing farther.
    fn way_for(&mut self, g: &Gpu, c: Cost, off: f64) -> bool {
        while !self.fits(c, 0) { match self.last() { Some((far, k)) if far > off => self.shed(g, k), _ => return false } }
        true
    }
    /// Where one looks from. Which pieces are to be given again, because there is room for all of them now or they are nearer than some that is whole: a few at a time.
    pub fn from(&mut self, finest: u32, at: [f64; 3]) -> Vec<(u32, u32)> {
        (self.finest, self.at) = (finest, at);
        if self.tiles.values().all(|t| t.less == 0) { return vec![] }
        let (last, spare) = (self.last().map_or(0.0, |l| l.0), self.most().min(self.arena.holds()) / 20);
        let mut out: Vec<(f64, (u32, u32), Cost)> = self.tiles.iter().filter(|t| t.1.less > 0).map(|(k, t)| (self.off(t.round), *k, Cost { words: t.whole.words - t.has.words, triangles: t.whole.triangles - t.has.triangles })).collect();
        out.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut sum = Cost::default();
        out.into_iter().take(4).filter(|(off, _, c)| { let all = Cost { words: sum.words + c.words, triangles: sum.triangles + c.triangles }; if self.fits(all, spare) { sum = all; true } else { *off < last * 0.8 - 100.0 } }).map(|o| o.1).collect()
    }
    pub fn coarse(&self) -> Vec<(u32, u32)> { self.tiles.iter().filter(|t| t.1.less > 0).map(|t| *t.0).collect() }
    /// what is left out, for whoever plays
    pub fn short(&self) -> Option<String> {
        let near = |n: u8| self.tiles.values().filter(|t| t.less >= n).map(|t| self.off(t.round)).reduce(f64::min);
        let count = |n: u8| self.tiles.values().filter(|t| t.less >= n).count();
        let mut v = vec![];
        if let Some(m) = near(1) { v.push(format!("ground and roads are coarse in {} of {} areas, from {:.1} km away", count(1), self.tiles.len(), m / 1000.0)) }
        if let Some(m) = near(2) { v.push(format!("buildings are missing in {} areas, from {:.1} km away", count(2), m / 1000.0)) }
        if self.over { v.push("the farthest trees are missing".into()) }
        if self.tight { v.push("some grass is missing".into()) }
        if self.lost > 0 { v.push(format!("{} parts did not fit", self.lost)) }
        (!v.is_empty()).then(|| format!("Not enough graphics memory for the whole world: {}", v.join("; ")))
    }
    pub fn bud(&mut self, kinds: usize) { self.kinds = (0..kinds).map(|_| None).collect(); self.chosen = None }
    pub fn plant(&mut self, g: &Gpu, p: &Plant) {
        for (k, t) in &p.grown {
            let (Some(c), Some(i)) = (self.put::<Sprig>(g, &t.corners, 8), self.put(g, &t.idx, 1)) else { continue };
            let part = |from, count, solid| Part { corners: c.clone(), stride: 32, idx: i.clone(), from, count, solid };
            let (mut parts, mut rows) = (vec![], vec![]);
            if t.leaf_to[0] > 0 { parts.push(part(0, t.leaf_to[0], false)); rows.push(row(kind::LEAF, *c, *i, 0, 0)) }
            if t.bark_to[0] > 0 { parts.push(part(t.bark, t.bark_to[0], true)); rows.push(row(kind::WOOD, *c, *i, t.bark, 0)) }
            if parts.is_empty() { continue }
            let (made, blas) = blas(g, &self.arena, &parts);
            if self.kinds.len() <= *k { self.kinds.resize_with(k + 1, || None) }
            self.kinds[*k] = Some(Arc::new(Kind { made, blas, rows, size: [t.height, t.radius], wood: t.bark, bark: on_bark(&t.corners, &t.idx[t.bark as usize..(t.bark + t.bark_to[0]) as usize]) }));
        }
        self.chosen = None;
    }
    pub fn tile(&mut self, g: &Gpu, key: (u32, u32), p: &Piece, pair: [wgpu::TextureView; 2]) {
        // (what stood here stays until the new one is finished)
        let was = if self.arena.works.apart { let w = &self.arena.works; self.tiles.get_mut(&key).and_then(|t| if t.mesh.as_ref().is_some_and(|m| m.blas.ready(w).is_some()) { t.mesh.take() } else { t.was.take() }) } else { None };
        self.drop_tile(key);
        self.chosen = None;
        let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
        for at in p.ground.iter().map(|c| c.at) { for i in 0..3 { lo[i] = lo[i].min(at[i]); hi[i] = hi[i].max(at[i]) } }
        let round = ([0, 1, 2].map(|i| (lo[i] + hi[i]) / 2.0), (0..3).map(|i| (hi[i] - lo[i]).powi(2)).sum::<f32>().sqrt() / 2.0);
        // what is nearer has its room before what is farther, and of one piece its houses before its ground
        let off = self.off(round);
        let mut less = 0;
        while less < 2 && !self.way_for(g, cost(p, less), off / if less == 0 { 1.0 } else { 3.0 }) { less += 1 }
        let mesh = loop {
            let (mesh, full) = crate::full(&g.device, || self.lay(g, p, less));
            let mesh = if full { if let Ok(Some(m)) = mesh { self.triangles -= m.spans.iter().skip(1).step_by(2).map(|i| u64::from(i.len) / 3).sum::<u64>(); for s in m.spans { self.free_now(s) } } self.less(g); Err(()) } else { mesh };
            match mesh {
                Ok(m) => break m,
                // (there is room, but in no place enough of it)
                Err(()) => match self.last() { Some((far, k)) if far > off => self.shed(g, k), _ if less < 2 => less += 1, _ => break None }
            }
        };
        self.turned.push(round);
        let at = mesh.as_ref().and_then(|m: &Mesh| m.rows.iter().find(|r| r.a[0] & 0xff == kind::HOUSE)).map(|r| (r.a[0] >> 8 & 0xff, r.a[1]));
        let panes = if at.is_some() { panes::walls(&p.houses, &p.house_idx) } else { vec![] };
        self.walls += 1;
        let (chunk, first) = at.unwrap_or_default();
        self.tiles.insert(key, Tile { mesh, was, pair, less, whole: cost(p, 0), has: cost(p, less), trees: Arc::new(p.trees.clone()), low: Arc::new(p.low.clone()), props: p.props.clone(), round, panes, chunk, first, born: self.walls as u32 });
    }
    /// The triangles of a piece in the arena and the structure over them, without what is left out of it. Not if one part of it finds no room.
    fn lay(&mut self, g: &Gpu, p: &Piece, less: u8) -> Result<Option<Mesh>, ()> {
        if less > 1 { return Ok(None) }
        let (mut parts, mut rows, mut spans) = (vec![], vec![], vec![]);
        // The ground far off is coarser than the streets were laid on and stands over them here and there, and two streets lie on the same place where they meet. The other renderer
        // draws the one that is to be seen as if nearer (road.wgsl); here it is laid higher, by a hand far off and by a finger near by.
        let lift = if p.cover.is_some() { 0.0 } else { 0.35 };
        let ways: Vec<Way> = p.ways.iter().map(|w| Way { at: [w.at[0], w.at[1] + lift + 0.02 * if w.kind[0] == 0 { f32::from(w.n[3]) / 32767.0 } else { 1.0 }, w.at[2]], ..*w }).collect();
        // a wire has three sides
        let wires: Vec<[f32; 3]> = p.wires.iter().flat_map(|[a, b]| {
            let l = (0..3).map(|i| (b[i] - a[i]).powi(2)).sum::<f32>().sqrt().max(1e-3);
            let d: [f32; 3] = std::array::from_fn(|i| (b[i] - a[i]) / l);
            let flat = d[0].hypot(d[2]).max(1e-3);
            let side = [-d[2] / flat, 0.0, d[0] / flat];
            let up = [d[1] * side[2] - d[2] * side[1], d[2] * side[0] - d[0] * side[2], d[0] * side[1] - d[1] * side[0]];
            [a, b].into_iter().flat_map(move |e| [(-0.5, -0.29), (0.5, -0.29), (0.0, 0.58)].map(|(s, u)| std::array::from_fn(|i| e[i] + (side[i] * s + up[i] * u) * WIRE))).collect::<Vec<_>>()
        }).collect();
        let wire_idx: Vec<u32> = (0..p.wires.len() as u32).flat_map(|w| (0..3).flat_map(move |s| { let (a, b) = (w * 6 + s, w * 6 + (s + 1) % 3); [a, b, a + 3, b, b + 3, a + 3] })).collect();
        // (most of the ground is one and the same grid)
        let grid = (p.grid, p.idx.len());
        let a = &mut self.arena;
        let mut room = |v: &[u8], step: u32| if v.is_empty() { Ok(None) } else { a.put(g, v, step).map(|s| Some(Rc::new(s))).ok_or(()) };
        let mut all: Vec<(Result<Option<Rc<Span>>, ()>, Result<Option<Rc<Span>>, ()>, u64, u32)> = vec![];
        if less < 1 {
            let idx = match self.grids.get(&grid) { Some(i) => Ok(Some(i.clone())), None => room(bytes(&p.idx), 1) };
            all.push((room(bytes(&p.ground), 7), idx, 28, kind::GROUND));
            all.push((room(bytes(&wires), 3), room(bytes(&wire_idx), 1), 12, kind::WIRE));
            all.push((room(bytes(&ways), 14), room(bytes(&p.way_idx), 1), 56, kind::WAY));
        }
        all.push((room(bytes(&p.houses), 16), room(bytes(&p.house_idx), 1), 64, kind::HOUSE));
        if less < 1 { all.push((room(bytes(&p.water), 9), room(bytes(&p.water_idx), 1), 36, kind::WATER)) }
        if all.iter().any(|(c, i, ..)| c.is_err() || i.is_err()) {
            // (nobody has seen them: they go back at once)
            for s in all.into_iter().flat_map(|(c, i, ..)| [c, i]).flatten().flatten() { self.free_now(s) }
            return Err(())
        }
        for (c, i, stride, what) in all {
            let (Ok(Some(c)), Ok(Some(i))) = (c, i) else { continue };
            if what == kind::GROUND { self.grids.entry(grid).or_insert_with(|| i.clone()); }
            rows.push(row(what, *c, *i, 0, 0));
            self.triangles += u64::from(i.len) / 3;
            parts.push(Part { corners: c.clone(), stride, count: i.len, idx: i.clone(), from: 0, solid: what != kind::WATER });
            spans.extend([c, i]);
        }
        Ok((!parts.is_empty()).then(|| { let mut m = Mesh { blas: Made::new(blas(g, &self.arena, &parts)), rows, spans, ground: if less < 1 { on_ground(p) } else { None } }; if self.none.is_some() { m.blas = Made::new(whole(g, &self.arena, &m, self.none.as_ref())) } m }))
    }
    /// the pieces that have something as near to a place as that
    pub fn windows(&self, at: [f32; 3], within: f32) -> impl Iterator<Item = ((u32, u32), &Tile)> { let shown = self.none.is_none(); self.tiles.iter().filter(move |t| shown && !self.veiled.contains(t.0) && far(t.1.round.0, at.map(f64::from)) < t.1.round.1 + within).map(|(k, t)| (*k, t)) }
    /// what a window answered, if its piece is still the one that was asked
    pub fn lit(&mut self, key: (u32, u32), born: u32, i: u32, glow: [f32; 4]) { if let Some(p) = self.tiles.get_mut(&key).filter(|t| t.born == born).and_then(|t| t.panes.get_mut(i as usize)) { p.says(glow) } }
    fn drop_tile(&mut self, key: (u32, u32)) {
        let Some(t) = self.tiles.remove(&key) else { return };
        self.torn.remove(&key);
        for m in t.mesh.into_iter().chain(t.was) { self.triangles -= m.triangles(); self.free(m.spans) }
        self.tidy();
        self.chosen = None;
    }
    /// What was broken off is not here any more. A wall is a part of its tile's one structure, which is made anew without it before the next picture.
    pub fn lose(&mut self, key: (u32, u32), part: &Loss) {
        let Some(t) = self.tiles.get_mut(&key) else { return };
        match *part { Loss::Props(a, b) => for p in &mut t.props[a as usize..b as usize] { p.shape = DARK }, Loss::Tree(i) => Arc::make_mut(&mut t.trees)[i as usize].tall = 0.0, Loss::Walls(a, b, _) => { self.torn.entry(key).or_default().push((kind::HOUSE, a, b, None)); for p in &mut t.panes { p.fell(a..b) } self.walls += 1 } Loss::Wires(a, b) => self.torn.entry(key).or_default().push((kind::WIRE, a * 6, b * 6, None)), Loss::Lamp(_) => return }
        (self.chosen, self.must) = (None, true)
    }
    /// The corners of walls that are gone all lie in one place, and what is of no size is met by no ray.
    fn mend(&mut self, g: &Gpu) {
        for (key, all) in std::mem::take(&mut self.torn) {
            let Some(t) = self.tiles.get_mut(&key) else { continue };
            let Some(m) = &mut t.mesh else { continue };
            // (in the middle of the tile, so that the structure is no larger for it)
            for (what, a, b, back) in all {
                let Some(i) = m.rows.iter().position(|r| r.a[0] & 0xff == what) else { continue };
                let one = if what == kind::HOUSE { 16 } else { 3 };
                let to = (u64::from(m.spans[i * 2].from) + u64::from(a) * one as u64) * 4;
                let to = |v: &[u8]| g.queue.write_buffer(self.arena.buffer(*m.spans[i * 2]), to, v);
                match back { Some(v) if v.len() == (b - a) as usize => to(bytes(&v)), _ => to(bytes(&(a..b).flat_map(|_| 0..one).map(|k| t.round.0.get(k).copied().unwrap_or(0.0)).collect::<Vec<f32>>())) }
            }
            let new = whole(g, &self.arena, m, self.none.as_ref());
            m.blas.again(new, &self.arena.works);
        }
    }
    /// A mesh of corners that are triangles one after the other.
    fn plain<T: Copy>(&mut self, g: &Gpu, v: &[T], what: u32) -> Option<Mesh> {
        let idx: Vec<u32> = (0..v.len() as u32).collect();
        let (c, i) = (self.put(g, v, (STRIDES[what as usize] / 4) as u32)?, self.put(g, &idx, 1)?);
        let blas = blas(g, &self.arena, &[Part { corners: c.clone(), stride: STRIDES[what as usize], idx: i.clone(), from: 0, count: i.len, solid: true }]);
        Some(Mesh { blas: Made::new(blas), rows: vec![row(what, *c, *i, 0, 0)], spans: vec![c, i], ground: None })
    }
    fn drop_mesh(&mut self, m: Option<Mesh>) { if let Some(m) = m { self.free(m.spans) } }
    /// A building is hollow from now on: walls with doorways, rooms behind them, what stands there, and doors that move.
    pub fn open(&mut self, g: &Gpu, id: [u64; 2], key: (u32, u32), of: [u32; 2], n: &Inner, leaf: &[House]) {
        self.shut(id, &n.whole);
        let walls = self.plain(g, &[&n.show[..], &n.rooms[..]].concat(), kind::HOUSE);
        let leaves = self.plain(g, leaf, kind::HOUSE);
        self.hollow.insert(id, Hollow { key, of, walls, leaves, things: n.things.clone() });
        self.again(id, of);
        self.hung += 1;
    }
    /// its piece has it whole
    pub fn again(&mut self, id: [u64; 2], of: [u32; 2]) {
        let Some(h) = self.hollow.get_mut(&id) else { return };
        h.of = of;
        self.torn.entry(h.key).or_default().push((kind::HOUSE, of[0], of[1], None));
        (self.chosen, self.must) = (None, true);
    }
    pub fn shut(&mut self, id: [u64; 2], whole: &[House]) {
        let Some(h) = self.hollow.remove(&id) else { return };
        if !whole.is_empty() && self.tiles.contains_key(&h.key) { self.torn.entry(h.key).or_default().push((kind::HOUSE, h.of[0], h.of[1], Some(whole.to_vec()))) }
        self.drop_mesh(h.walls);
        self.drop_mesh(h.leaves);
        self.hung += 1;
        (self.chosen, self.must) = (None, true);
    }
    pub fn swing(&mut self, g: &Gpu, id: [u64; 2], leaf: &[House]) {
        let Some(m) = self.hollow.get_mut(&id).and_then(|h| h.leaves.as_mut()) else { return };
        if m.spans[0].len as usize != leaf.len() * 16 { return }
        g.queue.write_buffer(self.arena.buffer(*m.spans[0]), u64::from(m.spans[0].from) * 4, bytes(leaf));
        let new = whole(g, &self.arena, m, None);
        m.blas.again(new, &self.arena.works);
        self.hung += 1;
    }
    /// Roads somebody built in the air; `stamp`: another whenever they are.
    pub fn built(&mut self, g: &Gpu, (stamp, v): (u64, &[Veil])) {
        if self.roads.1 == stamp { return }
        let new = self.plain(g, v, kind::VEIL);
        let (one, _, older) = std::mem::replace(&mut self.roads, (new, stamp, None));
        let w = &self.arena.works;
        // (one drives on: the old ones are there until the new ones are finished)
        let (keep, go) = if !w.apart || self.roads.0.is_none() { (None, [one, older]) } else if one.as_ref().is_some_and(|m| m.blas.ready(w).is_some()) { (one, [older, None]) } else { (older, [one, None]) };
        self.roads.2 = keep;
        for m in go { self.drop_mesh(m) }
        self.hung += 1;
        // (the room of the old ones is given back when what stays is put together again)
        self.chosen = None;
    }
    /// Buildings are there or, for a game that hides them, not. A piece is one structure, so all are made anew: their walls' triangles then all lie in one corner.
    pub fn houses(&mut self, g: &Gpu, on: bool) {
        if on == self.none.is_none() { return }
        if on { self.none = None } else {
            let most = self.tiles.values().filter_map(|t| t.mesh.as_ref()).flat_map(|m| m.rows.iter().zip(m.spans.chunks_exact(2))).filter(|(r, _)| r.a[0] & 0xff == kind::HOUSE).map(|(_, s)| s[1].len).max().unwrap_or(3);
            self.none = self.put(g, &vec![0u32; most.max(300_000) as usize], 1);
            if self.none.is_none() { return }
        }
        for t in self.tiles.values_mut() { if let Some(m) = &mut t.mesh { let new = whole(g, &self.arena, m, self.none.as_ref()); m.blas.again(new, &self.arena.works) } }
        (self.chosen, self.must) = (None, true);
        self.walls += 1;
    }
    pub fn keep(&mut self, f: &dyn Fn((u32, u32)) -> bool) { for k in self.tiles.keys().copied().filter(|k| !f(*k)).collect::<Vec<_>>() { self.drop_tile(k) } }
    pub fn land(&mut self, g: &Gpu, key: (u32, u32, u32), ground: &[Corner], pair: [wgpu::TextureView; 2], trees: Option<&[Vec<Tree>; 4]>) {
        self.drop_land(key);
        self.left.remove(&key);
        self.chosen = None;
        if self.far.is_none() { let i: Vec<u32> = far_idx().into_iter().map(u32::from).collect(); self.far = self.put(g, &i, 1) }
        // (the coarse ground is what is seen where all else is left out: whatever is farthest goes for it)
        let mut span = self.arena.put(g, bytes(ground), 7).map(Rc::new);
        while span.is_none() { let Some((_, k)) = self.last() else { self.lost += 1; break }; self.shed(g, k); span = self.arena.put(g, bytes(ground), 7).map(Rc::new) }
        let Some(idx) = self.far.clone() else { return };
        let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
        for at in ground.iter().map(|c| c.at) { for i in 0..3 { lo[i] = lo[i].min(at[i]); hi[i] = hi[i].max(at[i]) } }
        let round = ([0, 1, 2].map(|i| (lo[i] + hi[i]) / 2.0), (0..3).map(|i| (hi[i] - lo[i]).powi(2)).sum::<f32>().sqrt() / 2.0);
        let count = idx.len / 4;
        let make = |w: &World| std::array::from_fn(|q| span.as_ref().map(|c| { let from = q as u32 * count; (Made::new(blas(g, &w.arena, &[Part { corners: c.clone(), stride: 28, idx: idx.clone(), from, count, solid: true }])), row(kind::FAR, **c, *idx, from, 0)) }));
        let (mut quarters, mut full) = crate::full(&g.device, || make(self));
        for _ in 0..4 { if !full { break } self.less(g); (quarters, full) = crate::full(&g.device, || make(self)) }
        if full { self.lost += 1; return }
        const POSTS: usize = ((QUADS + 1) * (QUADS + 1)) as usize;
        let deep = ground.get(POSTS).map_or(5.0, |c| ground[0].at[1] - c.at[1]);
        self.lands.insert(key, Land { quarters, span, pair, round, posts: ground.iter().take(POSTS).map(|c| c.at).collect(), deep, trees: std::array::from_fn(|q| trees.map_or_else(Arc::default, |t| Arc::new(t[q].clone()))) });
        self.cut(g);
    }
    /// What has something left out of it gets triangles of its own, each quarter by itself: another quarter does not wait for it.
    fn cut(&mut self, g: &Gpu) {
        let want: BTreeMap<(Id, usize), Vec<Id>> = self.shown.iter().filter(|s| self.lands.contains_key(&s.0)).flat_map(|(k, q, cut)| (0..4).filter(|i| q[*i]).map(|i| ((*k, i), cut.iter().copied().filter(|c| quarter(*c, c.0 - k.0) == i).collect()))).filter(|w: &(_, Vec<Id>)| !w.1.is_empty()).collect();
        for k in self.cuts.keys().copied().filter(|k| !want.contains_key(k)).collect::<Vec<_>>() { for c in self.cuts.remove(&k).into_iter().flatten().flatten() { self.drop_mesh(Some(c.1)) } }
        for (k, cut) in want {
            if self.cuts.get(&k).is_some_and(|c| c[0].as_ref().is_some_and(|c| c.0 == cut)) { continue }
            // (without room for it the whole quarter is there)
            let new = self.without(g, k, &cut).map(|m| (cut, m));
            let [now, before] = self.cuts.remove(&k).unwrap_or_default();
            let (keep, go) = if now.as_ref().is_some_and(|c| c.1.blas.ready(&self.arena.works).is_some()) { (now, before) } else { (before, now) };
            self.drop_mesh(go.map(|c| c.1));
            self.cuts.insert(k, [new, keep]);
        }
    }
    fn without(&mut self, g: &Gpu, ((z, x, y), q): (Id, usize), cut: &[Id]) -> Option<Mesh> {
        let l = self.lands.get(&(z, x, y))?;
        let squares: Vec<[u32; 3]> = cut.iter().map(|c| { let up = c.0 - z; let n = QUADS >> up; [(c.1 - (x << up)) * n, (c.2 - (y << up)) * n, n] }).collect();
        let (idx, edge) = far_cut(std::array::from_fn(|i| i == q), &squares);
        let row_of = QUADS + 1;
        let corner = |i: u32, down: f32| { let p = l.posts[i as usize]; Corner { at: [p[0], p[1] - down, p[2]], n: [0, i16::MAX, 0, i16::MAX / 2], uv: [(i % row_of) as f32 / QUADS as f32, (i / row_of) as f32 / QUADS as f32] } };
        let walls: Vec<Corner> = edge.iter().flat_map(|[a, b]| [corner(*a, 0.0), corner(*b, 0.0), corner(*a, l.deep), corner(*b, l.deep)]).collect();
        let mut spans = vec![l.span.clone()?];
        let put = |w: &mut World, b: &[u8], step| w.arena.put(g, b, step).map(Rc::new);
        let idx: Vec<u32> = idx.into_iter().map(u32::from).collect();
        let hung: Vec<u32> = (0..edge.len() as u32).flat_map(|i| [0, 2, 1, 1, 2, 3].map(|k| i * 4 + k)).collect();
        let mut all = vec![put(self, bytes(&idx), 1)];
        if !walls.is_empty() { all.extend([put(self, bytes(&walls), 7), put(self, bytes(&hung), 1)]) }
        let whole = all.iter().all(Option::is_some);
        spans.extend(all.into_iter().flatten());
        if !whole { self.free(spans); return None }
        let parts: Vec<Part> = spans.chunks_exact(2).map(|s| Part { corners: s[0].clone(), stride: 28, idx: s[1].clone(), from: 0, count: s[1].len, solid: true }).collect();
        let (made, full) = crate::full(&g.device, || blas(g, &self.arena, &parts));
        drop(parts);
        if full { self.free(spans); return None }
        Some(Mesh { blas: Made::new(made), rows: spans.chunks_exact(2).map(|s| row(kind::FAR, *s[0], *s[1], 0, 0)).collect(), spans, ground: None })
    }
    /// what of the coarse ground a ray meets where something is to be left out of a quarter: none, all of it, for that is not finished
    fn left_of(&self, k: &(Id, usize)) -> Option<&Cut> { self.cuts.get(k)?.iter().flatten().find(|c| c.1.blas.ready(&self.arena.works).is_some()) }
    fn drop_land(&mut self, key: (u32, u32, u32)) {
        let Some(l) = self.lands.remove(&key) else { return };
        self.chosen = None;
        self.free(l.span.into_iter().collect());
        for q in 0..4 { for c in self.cuts.remove(&(key, q)).into_iter().flatten().flatten() { self.drop_mesh(Some(c.1)) } }
    }
    pub fn set_far(&mut self, key: (u32, u32, u32), q: usize, i: usize, tall: f32) {
        let Some(t) = self.lands.get_mut(&key).and_then(|l| Arc::make_mut(&mut l.trees[q]).get_mut(i)) else { return };
        t.tall = tall;
        (self.chosen, self.must) = (None, true)
    }
    pub fn keep_far(&mut self, f: &dyn Fn((u32, u32, u32)) -> bool) {
        let gone: Vec<Id> = self.lands.keys().copied().filter(|k| !f(*k)).collect();
        if !self.arena.works.apart { for k in gone { self.drop_land(k) } return }
        // (what takes its place may not be finished)
        let gone: BTreeSet<Id> = gone.into_iter().collect();
        if gone != self.left { (self.left, self.chosen) = (gone, None) }
    }
    pub fn show_far(&mut self, g: &Gpu, s: &[(Id, [bool; 4], Vec<Id>)]) { if self.shown != s { self.shown = s.to_vec(); self.chosen = None; self.cut(g) } }
    pub fn veil(&mut self, w: &BTreeSet<(u32, u32)>) { if self.veiled != *w { self.veiled = w.clone(); self.chosen = None; self.walls += 1 } }

    /// What stays where it is, chosen again if it has to be. True: it was. `reach`: how far trees are looked for, m; `now`: even if it was only just done.
    pub fn stay(&mut self, g: &Gpu, eye: [f64; 3], reach: f32, now: bool) -> bool {
        if self.near.is_none() { self.set_out(g, vec![], &[]) }
        self.loose.retain(|h| !h.is_finished());
        if let Some(n) = self.asked.as_ref().and_then(Asked::answer) {
            let all = self.asked.take().map_or(0, |a| a.places);
            self.bare = [self.bare[0] + usize::from(n > 0), n, all];
            if n == 0 { self.tried = 0 } else if self.tried < TRIES { self.tried += 1; lacks_ground(n, all); (self.chosen, self.built) = (None, None) }
        }
        if let Some((h, n)) = self.next.take() {
            // (what is gone at once is not to come back with it)
            if self.must || now { self.loose.push(h); self.chosen = None }
            else if !h.is_finished() { self.next = Some((h, n)); return false }
            else if let Ok(w) = h.join() { self.takes_its_place(g, w, n); return true }
            else { self.chosen = None }
        }
        if self.still.is_some() && self.chosen.is_some_and(|(at, r)| r == reach && (0..3).all(|i| (at[i] - eye[i]).abs() <= STEP.max(self.at[2] / 2.0).min(400.0))) { return false }
        // (what is gone from the map since is held by the structure itself until then; its rows and corners are not given to others before)
        if !now && self.still.is_some() && !self.must && self.built.is_some_and(|b| b.elapsed().as_secs_f64() < if self.count[0] > MANY { WAITS_MANY } else { WAITS }) { return false }
        // (first what is wanted now is to be finished. What comes meanwhile is not waited for: in fast flight there is always more)
        if self.still.is_some() && !self.must && !now {
            let works = &self.arena.works;
            let aim = *self.aim.get_or_insert_with(|| { self.waits[1] += works.sent().saturating_sub(works.done()); works.sent() });
            if !works.has(aim) { return false }
        }
        self.aim = None;
        let from = Instant::now();
        // (grass found no room in the picture before, or there is to be less of the map)
        if std::mem::take(&mut self.tight) { let some = Cost { words: self.arena.holds() / 32, triangles: 0 }; self.way_for(g, some, 1000.0); }
        self.slim(g);
        self.mend(g);
        if now { self.arena.works.wait(&g.device) }
        let (mut under, mut hole) = self.under();
        // (there is not even anything coarse to show, as when a game begins)
        if hole && !self.arena.works.has(self.arena.works.sent()) { self.arena.works.wait(&g.device); (under, hole) = self.under() }
        let _ = hole;
        let mut lacks = 0;
        let (mut all, mut rows) = (vec![], vec![]);
        let first = self.first;
        // Who has a photograph to itself: what is seen of the ground, the largest in the picture first.
        let near = self.at_ground(eye);
        let own = |k: &(u32, u32)| (self.finest, k.0, k.1);
        let mut want: Vec<(f32, Id)> = self.tiles.iter().filter(|t| t.1.less == 0 && !self.veiled.contains(t.0)).map(|(k, t)| (near(t.round), own(k))).chain(self.shown.iter().map(|s| s.0).chain(under.iter().map(|u| u.0)).collect::<BTreeSet<Id>>().into_iter().filter_map(|k| Some((near(self.lands.get(&k)?.round), k)))).collect();
        want.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
        let want: Vec<Id> = want.into_iter().map(|w| w.1).collect();
        // (the last one stays empty, for who has none at all)
        let (with, looks) = share(&want, self.pairs - 1, &|k| self.lands.contains_key(&k));
        let photos = with.iter().filter_map(|k| if k.0 == self.finest && self.tiles.contains_key(&(k.1, k.2)) { Some(self.tiles[&(k.1, k.2)].pair.clone()) } else { self.lands.get(k).map(|l| l.pair.clone()) }).collect();
        let shared = looks.iter().filter(|l| l.is_none_or(|l| l.1 > 0)).count();
        self.pictures = [want.len() - shared, shared, self.pairs - 1];
        let looks: BTreeMap<Id, Option<(u32, u32)>> = want.into_iter().zip(looks).collect();
        let none = self.pairs as u32 - 1;
        let seen = |r: &Row, id: Id| {
            if !matches!(r.a[0] & 0xff, kind::GROUND | kind::FAR) { return *r }
            let (slot, up) = looks.get(&id).copied().flatten().unwrap_or((none, 0));
            let part = |v: u32| (v & ((1 << up) - 1)) as f32;
            Row { a: [r.a[0], r.a[1], r.a[2], slot], c: if up == 0 { [0.0; 4] } else { [1.0 / (1u32 << up) as f32, part(id.1), part(id.2), 0.0] }, ..*r }
        };
        // (the nearest first: whatever does not fit is the farthest)
        let mut tiles: Vec<_> = self.tiles.iter().filter(|t| !self.veiled.contains(t.0)).collect();
        tiles.sort_by(|a, b| far(a.1.round.0, eye).total_cmp(&far(b.1.round.0, eye)));
        let mut ground = vec![];
        for (k, t) in &tiles {
            let Some(m) = &t.mesh else { continue };
            lacks += u64::from(!m.blas.whole(&self.arena.works));
            let Some((b, m)) = t.there(&self.arena.works) else { continue };
            ground.extend(m.ground.filter(|_| ground.len() < PLACES / 2));
            let r: Vec<Row> = m.rows.iter().map(|r| seen(r, own(k))).collect();
            add(&mut all, &mut rows, first, b, HERE, &r, MAP)
        }
        for (k, l, q) in self.shown.iter().filter_map(|(k, q, _)| Some((k, self.lands.get(k)?, q))) { for i in (0..4).filter(|i| q[*i]) {
            if let Some(c) = self.cuts.get(&(*k, i)) {
                lacks += u64::from(c[0].as_ref().is_some_and(|c| c.1.blas.ready(&self.arena.works).is_none()));
                if let Some((b, m)) = self.left_of(&(*k, i)).and_then(|c| Some((c.1.blas.ready(&self.arena.works)?, &c.1))) { let r: Vec<Row> = m.rows.iter().map(|r| seen(r, *k)).collect(); add(&mut all, &mut rows, first, b, HERE, &r, MAP); continue }
            }
            if let Some((blas, r)) = &l.quarters[i] { match blas.ready(&self.arena.works) { Some(b) => add(&mut all, &mut rows, first, b, HERE, &[seen(r, *k)], MAP), None => lacks += 1 } }
        } }
        for (k, q, up) in &under {
            // (much coarser ground also lies under pieces that have their own: it is a little lower, so that they are seen)
            let mut at = HERE; at[7] = -1.5 * (*up - 1) as f32;
            if let Some((b, r)) = self.lands.get(k).and_then(|l| l.quarters[*q].as_ref()).and_then(|(b, r)| Some((b.ready(&self.arena.works)?, r))) { add(&mut all, &mut rows, first, b, at, &[seen(r, *k)], MAP) }
        }
        if self.none.is_none() { for h in self.hollow.values() {
            if let Some(m) = &h.walls { match m.blas.ready(&self.arena.works) { Some(b) => add(&mut all, &mut rows, first, b, HERE, &m.rows, REST), None => lacks += 1 } }
            if let Some(cube) = &self.cube { for b in &h.things { add(&mut all, &mut rows, first, cube.blas.newest(), stood(b), &[Row { b: [1, 0, 0, 0], c: b.tint, ..cube.rows[0] }], REST) } }
        } }
        // the nearest trees stand with what moves
        let mut near: Vec<(f32, ((u32, u32), u32))> = if self.swaying == 0 { vec![] } else { self.tiles.iter().filter(|t| !self.veiled.contains(t.0) && far(t.1.round.0, eye) - t.1.round.1 < SWAY).flat_map(|(k, t)| t.trees.iter().enumerate().map(move |(i, t)| (far(t.at, eye), (*k, i as u32)))).filter(|t| t.0 < SWAY).collect() };
        near.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
        near.truncate(self.swaying);
        let mut sway: Vec<((u32, u32), u32)> = near.into_iter().map(|n| n.1).collect();
        sway.sort_unstable();
        for t in tiles.iter().map(|t| t.1).filter(|t| far(t.round.0, eye) - t.round.1 < PROPS).flat_map(|t| &t.props) {
            let up = (0..3).map(|k| (0..3).map(|i| t.m[i][k] * t.m[i][k]).sum::<f32>()).fold(0.0, f32::max).sqrt();
            let size = self.reach.get(t.shape as usize).map_or(0.0, |r| r * up);
            if far([t.m[0][3], t.m[1][3], t.m[2][3]], eye) >= (size * 300.0).min(PROPS) { continue }
            if let Some(Some(m)) = self.shapes.get(t.shape as usize) { add(&mut all, &mut rows, first, m.blas.newest(), flat(&t.m), &[thing(m, t)], REST) }
        }
        // (a piece that is here without its ground has its own trees)
        let bare = |(z, x, y): Id, q: usize| { let k = (x * 2 + q as u32 % 2, y * 2 + q as u32 / 2); z + 1 != self.finest || self.veiled.contains(&k) || self.tiles.get(&k).is_none_or(|t| t.trees.is_empty()) };
        let yonder = self.shown.iter().filter_map(|(k, q, _)| Some((k, q, self.lands.get(k)?))).filter(|(_, _, l)| far(l.round.0, eye) - l.round.1 < reach).flat_map(|(k, q, l)| (0..4).filter(|i| q[*i] && !l.trees[*i].is_empty() && bare(*k, *i)).map(|i| (l.trees[i].clone(), vec![])));
        let stands: Vec<Stand> = tiles.iter().filter(|t| far(t.1.round.0, eye) - t.1.round.1 < reach).map(|(k, t)| (t.trees.clone(), sway.iter().filter(|s| s.0 == **k).map(|s| s.1).collect())).chain(yonder).collect();
        let lows: Vec<Stand> = tiles.iter().filter(|t| !t.1.low.is_empty() && far(t.1.round.0, eye) - t.1.round.1 < LOW).map(|t| (t.1.low.clone(), vec![])).collect();
        let many = all.len() + stands.iter().map(|s| s.0.len()).sum::<usize>() >= self.many;
        let works = &self.arena.works;
        let kinds: Vec<Option<Arc<Kind>>> = self.kinds.iter().map(|k| k.clone().filter(|k| k.ready(works).is_some())).collect();
        lacks += u64::from(kinds.iter().zip(&self.kinds).any(|(a, b)| a.is_none() && b.is_some()));
        (self.waits[0], self.waits[2]) = (lacks, self.waits[2] + under.len() as u64);
        // What this one is without: its room is given to others once no ray meets the one before any more.
        let old: Vec<Mesh> = self.tiles.values_mut().filter(|t| t.was.is_some() && t.mesh.as_ref().is_none_or(|m| m.blas.whole(works))).filter_map(|t| t.was.take()).collect();
        let cuts: Vec<Mesh> = self.cuts.values_mut().filter(|c| c[0].as_ref().is_none_or(|c| c.1.blas.ready(works).is_some())).filter_map(|c| c[1].take()).map(|c| c.1).collect();
        for m in old { self.triangles -= m.triangles(); self.free(m.spans) }
        for m in cuts { self.free(m.spans) }
        if lacks == 0 { for k in std::mem::take(&mut self.left) { if self.shown.iter().any(|s| s.0 == k) { self.left.insert(k); } else if let Some(l) = self.lands.remove(&k) { self.free(l.span.into_iter().collect()) } } }
        // (whatever was not finished is in the next one)
        (self.chosen, self.built) = ((lacks == 0).then_some((eye, reach)), Some(from));
        let given = self.given.len();
        let next = |took| Next { photos, sway, given, took };
        let (device, queue) = (g.device.clone(), g.queue.clone());
        let (sees, holes) = (self.sees.clone(), if now || self.still.is_some() { std::mem::take(&mut self.holes) } else { 0 });
        // (the first of all is waited for as well: there is nothing to show meanwhile)
        let waits = now || self.still.is_none();
        let work = move |mut tlas: Option<wgpu::Tlas>, mut room: u32, waits: bool| {
            let from = Instant::now();
            wood(&mut all, &mut rows, first, &lows, &kinds, eye, LOW, &mut ground);
            wood(&mut all, &mut rows, first, &stands, &kinds, eye, reach, &mut ground);
            let places = all.len();
            let (other, mut asked) = build(&device, &queue, &mut tlas, &mut room, all, "what stays", Flags::PREFER_FAST_TRACE, Some(&sees), &ground, holes > 0);
            let mut lacks = [0; 3];
            // (where nobody is held up by it, nothing is handed on that has no ground)
            while let Some(a) = asked.take_if(|_| waits) {
                let n = a.wait(&device);
                (lacks[1], lacks[2]) = (n, a.places);
                if n == 0 || lacks[0] >= TRIES { break }
                lacks[0] += 1;
                lacks_ground(n, a.places);
                if let Some(t) = &mut tlas { asked = together(&device, &queue, t, Some(&sees), &ground, lacks[0] < holes) }
            }
            Whole { tlas, room, other, rows, places, took: from.elapsed().as_secs_f64() * 1000.0, asked, lacks }
        };
        if many && !now && !self.must && self.still.is_some() {
            match std::thread::Builder::new().name("rays: what stays".into()).spawn(move || work(None, 0, true)) { Ok(h) => self.next = Some((h, next(from.elapsed().as_secs_f64() * 1000.0))), Err(_) => self.chosen = None }
            return false
        }
        let w = work(self.still.take(), self.room, waits);
        self.must = false;
        let took = from.elapsed().as_secs_f64() * 1000.0 - w.took;
        self.takes_its_place(g, w, next(took));
        self.took += self.beside;
        self.beside = 0.0;
        true
    }
    /// From now on rays meet this one, and what it speaks of goes with it.
    fn takes_its_place(&mut self, g: &Gpu, w: Whole, n: Next) {
        let from = Instant::now();
        self.over = self.first as usize + w.rows.len() + 8 > NUMBERS || w.places > g.device.limits().max_tlas_instance_count as usize;
        self.count[0] = w.places;
        (self.asked, self.bare) = (w.asked, [self.bare[0] + w.lacks[0], w.lacks[1], w.lacks[2]]);
        let need = u64::from(self.first) * ROW + std::mem::size_of_val(&w.rows[..]) as u64;
        if self.rows.as_ref().is_none_or(|b| b.size() < need) { self.make_rows(g, need) }
        g.queue.write_buffer(self.rows.as_ref().unwrap(), u64::from(self.first) * ROW, bytes(&w.rows));
        // (a large one takes its time to be let go of as well)
        if let Some(old) = std::mem::replace(&mut self.still, w.tlas) { let _ = std::thread::Builder::new().spawn(move || drop(old)); }
        (self.room, self.photos, self.sway) = (w.room, n.photos, n.sway);
        self.stamp += 1 + u64::from(w.other);
        for s in self.given.drain(..n.given).collect::<Vec<_>>() { self.arena.free(s) }
        (self.took, self.beside, self.times) = (n.took + from.elapsed().as_secs_f64() * 1000.0, w.took, self.times + 1);
    }
    /// Coarse ground for every place whose own is not there or not finished, and what shows it otherwise neither: which piece, which quarter, how many levels coarser. And whether there is a place without any.
    fn under(&self) -> (Vec<(Id, usize, u32)>, bool) {
        let works = &self.arena.works;
        let ready = |k: &Id, q: usize| self.lands.get(k).and_then(|l| l.quarters[q].as_ref()).is_some_and(|b| b.0.ready(works).is_some());
        let shown: BTreeSet<(Id, usize)> = self.shown.iter().flat_map(|(k, q, _)| (0..4).filter(|i| q[*i]).map(|i| (*k, i))).collect();
        let tiles = self.tiles.iter().filter(|(k, t)| !self.veiled.contains(k) && t.whole.words > 0 && !t.there(works).is_some_and(|(_, m)| m.rows.iter().any(|r| r.a[0] & 0xff == kind::GROUND))).map(|(k, _)| (self.finest, k.0, k.1));
        let lands = shown.iter().filter(|(k, q)| self.lands.contains_key(k) && !ready(k, *q)).map(|((z, x, y), q)| (z + 1, x * 2 + (q % 2) as u32, y * 2 + (q / 2) as u32));
        // (what is still left out although it is not to be any more, and what is left out for a piece that is gone)
        let drawn: BTreeMap<(Id, usize), &Vec<Id>> = self.cuts.keys().filter_map(|k| Some((*k, &self.left_of(k)?.0))).collect();
        let open = drawn.iter().flat_map(|(k, cut)| { let to = self.cuts[k][0].as_ref().map(|c| &c.0); cut.iter().copied().filter(move |c| to.is_some_and(|t| !t.contains(c)) || c.0 == self.finest && !self.tiles.contains_key(&(c.1, c.2))) });
        let (mut out, mut hole) = (BTreeSet::new(), false);
        for (z, x, y) in tiles.chain(lands).chain(open) {
            let over = (1..=z.min(31)).map(|up| (((z - up, x >> up, y >> up), quarter((z, x, y), up)), up)).find(|((k, q), _)| ready(k, *q));
            match over { Some((o, up)) => if !shown.contains(&o) || drawn.get(&o).is_some_and(|cut| cut.iter().any(|c| within((z, x, y), *c))) { out.insert((o.0, o.1, up)); }, None => hole = true }
        }
        // (the same quarter is given once, as high as whoever wants it nearest has it)
        let mut last = None;
        (out.into_iter().filter(|(k, q, _)| last.replace((*k, *q)) != Some((*k, *q))).collect(), hole)
    }
    /// how many of its own sizes a piece is away from the eye: what is large in the picture is near by that
    fn at_ground(&self, eye: [f64; 3]) -> impl Fn(([f32; 3], f32)) -> f32 { move |(at, r)| (far(at, eye) - r).max(0.0) / r.max(1.0) }
    /// how many trees move in the wind
    pub fn sways(&mut self, n: usize) { if self.swaying != n { self.swaying = n; self.chosen = None } }
    /// what the card has not finished, where that has to be asked
    pub fn waits(&self) -> Option<String> {
        let (w, [now, met, under]) = (&self.arena.works, self.waits);
        w.apart.then(|| format!("{now} pieces wait for the card; so far {met} were not finished when they were first wanted, coarse ground stood in for {under}, and {} times all had to wait", w.stops.get()))
    }
    /// is nothing on its way to the card, or being put together?
    pub fn quiet(&self) -> bool { self.waits[0] == 0 && self.next.is_none() }
    /// is all that there is to know of either in its rows?
    pub fn settled(&self) -> bool { !self.must && self.moving != 1 }
    fn make_rows(&mut self, g: &Gpu, need: u64) {
        self.stamp += 1;
        // (what is near is told to the new one with the next picture)
        self.moving = 1;
        self.rows = Some(g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: rows"), size: (need + need / 4).next_multiple_of(4096), usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }))
    }
    fn set_out(&mut self, g: &Gpu, all: Vec<wgpu::TlasInstance>, rows: &[Row]) {
        if rows.len() as u32 > self.first || self.first == 0 { self.first = (rows.len() as u32 * 2).next_power_of_two().max(4096); (self.chosen, self.rows, self.must) = (None, None, true) }
        if self.rows.is_none() { self.make_rows(g, u64::from(self.first) * ROW) }
        g.queue.write_buffer(self.rows.as_ref().unwrap(), 0, bytes(rows));
        self.count[1] = all.len();
        // (only where the card has to be told what is to be in its memory)
        if build(&g.device, &g.queue, &mut self.near, &mut self.near_room, all, "what moves", Flags::PREFER_FAST_BUILD, self.arena.works.apart.then_some(&self.sees), &[], false).0 { self.stamp += 1 }
    }
    /// What moves, the grass and the sea, for this picture. True: something is another than in the last one.
    /// `sea`: how high it stands and how far it is drawn.
    pub fn go(&mut self, g: &Gpu, eye: [f64; 3], things: &[Thing], blocks: &[Block], fallen: &[Tree], puffs: &[Puff], grass: &Grass, sea: Option<[f32; 2]>, wind: Option<f64>, sways: bool) -> bool {
        // (what moves, as one number: to know whether anything did. The sea goes with the eye by whole steps)
        let mid = [eye[0], eye[2]].map(|v| ((v / 64.0).round() * 64.0) as f32);
        let fresh = if self.waiting { self.arena.works.done().wrapping_mul(0xa076_1d64_78bd_642f) } else { 0 };
        let moving = fresh ^ bytes_of(things, blocks, fallen, puffs, if self.sway.is_empty() && !sways { None } else { wind }) ^ self.hung.wrapping_mul(0xd6e8_feb8_6659_fd93) ^ grass.stamp.wrapping_mul(0x9e37_79b9_7f4a_7c15) ^ sea.map_or(0, |s| [s[0], s[1], mid[0], mid[1]].iter().fold(7u64, |h, v| (h ^ u64::from(v.to_bits())).wrapping_mul(0x0100_0000_01b3)));
        if moving == self.moving {
            // (it stood still for one picture: from now on it is where it was)
            if !self.rests { self.rests = true; self.tell_was(g, None) }
            return false
        }
        let (mut all, mut rows, mut placed) = (vec![], vec![], vec![]);
        let mut waiting = false;
        if self.roads.2.is_some() && self.roads.0.as_ref().is_none_or(|m| m.blas.whole(&self.arena.works)) { let m = self.roads.2.take(); self.drop_mesh(m); self.chosen = None }
        for t in things { if t.shape != DARK { if let Some(Some(m)) = self.shapes.get(t.shape as usize) { let at = flat(&t.m); add(&mut all, &mut rows, 0, m.blas.newest(), at, &[thing(m, t)], REST); placed.push((t.shape, at)) } } }
        if let Some(cube) = &self.cube { for b in blocks { let at = stood(b); add(&mut all, &mut rows, 0, cube.blas.newest(), at, &[Row { c: b.tint, ..cube.rows[0] }], if b.tint[3] < 0.5 { INSIDE } else { REST }); placed.push((DARK, at)) } }
        for t in fallen.iter().filter(|t| t.tall > 0.0) { if let Some(Some(k)) = self.kinds.get(t.set[0] as usize) { let Some(b) = k.ready(&self.arena.works) else { waiting = true; continue }; let (at, own) = k.stands(t); add(&mut all, &mut rows, 0, b, at, &own, REST); placed.extend(own.iter().map(|_| (DARK, at))) } }
        for (key, i) in &self.sway {
            let Some(t) = self.tiles.get(key).and_then(|p| p.trees.get(*i as usize)).filter(|t| t.tall > 0.0) else { continue };
            let Some(Some(k)) = self.kinds.get(t.set[0] as usize) else { continue };
            let Some(b) = k.ready(&self.arena.works) else { waiting = true; continue };
            let (mut at, own) = k.stands(t);
            if let Some(w) = wind { blow(&mut at, t, w) }
            add(&mut all, &mut rows, 0, b, at, &own, REST);
            placed.extend(own.iter().map(|_| (DARK - 1, at)))
        }
        for m in self.hollow.values().filter(|_| self.none.is_none()).filter_map(|h| h.leaves.as_ref()).chain(if self.roads.2.is_some() { &self.roads.2 } else { &self.roads.0 }) { waiting |= !m.blas.whole(&self.arena.works); if let Some(b) = m.blas.ready(&self.arena.works) { add(&mut all, &mut rows, 0, b, HERE, &m.rows, REST); placed.push((DARK, HERE)) } }
        waiting |= self.roads.2.is_some();
        let gusts = wind.filter(|_| sways);
        for (blas, r, at, much) in grass.all(&self.arena.works) {
            let at = gusts.map_or(HERE, |t| lean(at, much, t));
            add(&mut all, &mut rows, 0, blas, at, &[r], REST);
            placed.push((DARK - 2, at))
        }
        if let (Some([y, half]), Some(m)) = (sea, &self.sea) { add(&mut all, &mut rows, 0, m.blas.newest(), [half, 0.0, 0.0, mid[0], 0.0, half * half / 12_742_000.0, 0.0, y, 0.0, 0.0, half, mid[1]], &m.rows, REST) }
        if let Some(ball) = &self.ball { for p in puffs.iter().filter(|p| p.alpha > 0.01 && p.size > 0.0) {
            let ([x, y, z], s) = (p.at, p.size);
            if p.axis[..3] != [0.0; 3] {
                // a flash or a streak: a box along its way, all of it light of its own
                let a = [p.axis[0], p.axis[1], p.axis[2]];
                let long = a.iter().map(|v| v * v).sum::<f32>().sqrt();
                let side = if a[1].abs() < 0.9 * long { [-a[2], 0.0, a[0]] } else { [1.0, 0.0, 0.0] };
                let cross = |a: [f32; 3], b: [f32; 3]| [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
                let to = |v: [f32; 3], l: f32| { let n = v.iter().map(|v| v * v).sum::<f32>().sqrt().max(1e-6); v.map(|v| v / n * l) };
                let (up, side) = (to(cross(a, side), s), to(side, s));
                let own = Row { b: [p.colour[0].to_bits(), p.colour[1].to_bits(), p.colour[2].to_bits(), u32::from(half(p.alpha.min(1.0))) | u32::from(half(1.0)) << 16], c: [x, y, z, -1.0], ..ball.rows[0] };
                add(&mut all, &mut rows, 0, ball.blas.newest(), [a[0], side[0], up[0], x, a[1], side[1], up[1], y, a[2], side[2], up[2], z], &[own], AIR);
                continue
            }
            if s <= 0.02 { continue }
            let own = Row { b: [p.colour[0].to_bits(), p.colour[1].to_bits(), p.colour[2].to_bits(), u32::from(half(p.alpha.min(1.0))) | u32::from(half(p.own)) << 16], c: [x, y, z, s], ..ball.rows[0] };
            add(&mut all, &mut rows, 0, ball.blas.newest(), [s, 0.0, 0.0, x, 0.0, s, 0.0, y, 0.0, 0.0, s, z], &[own], AIR)
        } }
        self.set_out(g, all, &rows);
        self.moving = moving;
        self.waiting = waiting;
        self.rests = false;
        self.movers = placed.len() as u32;
        let old = std::mem::replace(&mut self.placed, placed);
        self.tell_was(g, Some(&old));
        true
    }
    /// where everything was in the picture before, or that it was where it is
    fn tell_was(&mut self, g: &Gpu, old: Option<&[(u32, [f32; 12])]>) {
        let v: Vec<[f32; 12]> = self.placed.iter().enumerate().map(|(i, (shape, at))| match old.and_then(|o| o.get(i)) { Some((s, was)) if s == shape && [3, 7, 11].iter().all(|k| (was[*k] - at[*k]).abs() < LEAP) => *was, _ => *at }).collect();
        let need = std::mem::size_of_val(&v[..]) as u64;
        if self.was.size() < need { self.stamp += 1; self.was = g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: was"), size: need.next_power_of_two(), usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }) }
        if need > 0 { g.queue.write_buffer(&self.was, 0, bytes(&v)) }
    }
}
const ROW: u64 = std::mem::size_of::<Row>() as u64;
/// so many rows can be told apart: a place has 24 bits for the number of its first
const NUMBERS: usize = 1 << 24;
/// the row of a thing: its shape's, with its own colours
fn thing(m: &Mesh, t: &Thing) -> Row { Row { b: t.tint.map(u32::from_le_bytes), ..m.rows[0] } }
/// one more place, whose rows follow those that are there; `first`: the number of the first of them
fn add(to: &mut Vec<wgpu::TlasInstance>, rows: &mut Vec<Row>, first: u32, blas: &wgpu::Blas, m: [f32; 12], new: &[Row], mask: u8) { if first as usize + rows.len() + new.len() > NUMBERS { return } to.push(wgpu::TlasInstance::new(blas, m, first + rows.len() as u32, mask, 0, wgpu::AccelerationStructureInstanceFlags::empty())); rows.extend_from_slice(new) }
fn lacks_ground(n: usize, all: usize) { println!("rays: no ray met the ground or a tree at {n} of {all} places in what was put together; it is put together again") }
/// Sends all that is in it to be put together, and has it looked at (sees.rs). `bare`: for a test, without the ground
fn together(device: &wgpu::Device, queue: &wgpu::Queue, t: &mut wgpu::Tlas, sees: Option<&Sees>, ground: &[Look], bare: bool) -> Option<Asked> {
    let mut e = device.create_command_encoder(&Default::default());
    let kept: Vec<(usize, wgpu::TlasInstance)> = if bare { (0..t.get().len()).filter(|i| t[*i].as_ref().is_some_and(|p| p.mask == MAP)).collect::<Vec<_>>().into_iter().filter_map(|i| Some((i, t[i].take()?))).collect() } else { vec![] };
    e.build_acceleration_structures([], [&*t]);
    for (i, p) in kept { t[i] = Some(p) }
    let asked = sees.and_then(|s| s.look(device, &mut e, t, ground));
    queue.submit([e.finish()]);
    if let Some(a) = &asked { a.listen() }
    asked
}
/// Puts all of them together, in a larger structure if there is no room. True: it is another one. And whether there is ground in it, once the card says.
#[allow(clippy::too_many_arguments)]
fn build(device: &wgpu::Device, queue: &wgpu::Queue, to: &mut Option<wgpu::Tlas>, room: &mut u32, all: Vec<wgpu::TlasInstance>, label: &str, flags: Flags, sees: Option<&Sees>, ground: &[Look], bare: bool) -> (bool, Option<Asked>) {
    let other = all.len() as u32 > *room || to.is_none();
    if other {
        *room = (all.len() as u32 + all.len() as u32 / 4).next_multiple_of(1024).max(1024).min(device.limits().max_tlas_instance_count);
        *to = Some(device.create_tlas(&wgpu::CreateTlasDescriptor { label: Some(label), max_instances: *room, flags, update_mode: Mode::Build }));
    }
    let t = to.as_mut().unwrap();
    let n = all.len();
    for (i, v) in all.into_iter().enumerate().take(*room as usize) { t[i] = Some(v) }
    for i in n..*room as usize { if t[i].is_some() { t[i] = None } }
    (other, together(device, queue, t, sees, ground, bare))
}
/// a number of 16 bits, as `unpack2x16float` reads it, for what is neither large nor of the smallest
fn half(v: f32) -> u16 { if v < 6.2e-5 { return 0 } let b = v.min(60_000.0).to_bits(); (((b >> 23) - 112) << 10 | (b >> 13 & 0x3ff)) as u16 }
/// A tree in the wind: all of it leans with its trunk, by as much as its top does in `blown` of flora.wgsl. `t`: s
fn blow(m: &mut [f32; 12], tree: &Tree, t: f64) {
    let own = f64::from(tree.set[2]) / 255.0;
    let along = f64::from(tree.at[0]) * 0.85 + f64::from(tree.at[2]) * 0.53;
    let gust = 0.5 + 0.5 * (t * 0.55 - along * 0.035 + own * 1.7).sin() * (t * 0.23 - along * 0.011 + own * 5.0).sin();
    let much = ((0.25 + 0.75 * gust) * (0.7 + 0.3 * (t * 1.1 + own * 40.0).sin()) * 0.012 * 0.7) as f32 + ((0.35 + gust) * (t * (1.7 + own) + own * 20.0).sin()) as f32 * 0.04 / tree.tall.max(2.0);
    // (what is y up goes that far east and south)
    for i in 0..3 { let y = m[4 + i]; m[i] += 0.85 * much * y; m[8 + i] += 0.53 * much * y }
}
/// A patch of grass in the wind: what is high over the ground there goes with it (`push` of blade.wgsl). `at`: its middle, how high the ground is and how it rises east and south; `much`: how far a blade a metre high goes
fn lean([x, z, y, ex, ez]: [f32; 5], much: f32, t: f64) -> [f32; 12] {
    let (wx, wz) = (0.85, 0.53);
    let along = f64::from(x) * 0.85 + f64::from(z) * 0.53;
    let across = f64::from(z) * 0.85 - f64::from(x) * 0.53;
    let gust = ((t * 1.1 - along * 0.16).sin() * (t * 0.37 - along * 0.05 + across * 0.09).sin() + 0.35 * (t * 3.1 + along * 0.7 + across * 0.4).sin()) as f32;
    let k = much * (0.35 + gust);
    let foot = y - ex * x - ez * z;
    // p + wind * k * (p.y - the ground under it)
    let row = |w: f32, one: [f32; 3]| [one[0] - w * k * ex, one[1] + w * k, one[2] - w * k * ez, -w * k * foot];
    let (a, b) = (row(wx, [1.0, 0.0, 0.0]), row(wz, [0.0, 0.0, 1.0]));
    [a[0], a[1], a[2], a[3], 0.0, 1.0, 0.0, 0.0, b[0], b[1], b[2], b[3]]
}
/// one number for all that moves, another when any of it does
fn bytes_of(things: &[Thing], blocks: &[Block], fallen: &[Tree], puffs: &[Puff], wind: Option<f64>) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64 ^ (things.len() as u64) << 32 ^ blocks.len() as u64;
    let mut add = |v: u32| h = (h ^ u64::from(v)).wrapping_mul(0x9e37_79b9_7f4a_7c15).rotate_left(29);
    for t in things { add(t.shape); t.m.iter().flatten().for_each(|v| add(v.to_bits())); t.tint.iter().for_each(|v| add(u32::from_le_bytes(*v))) }
    for p in puffs { bytes(&[*p]).chunks_exact(4).for_each(|v| add(u32::from_le_bytes([v[0], v[1], v[2], v[3]]))) }
    if let Some(w) = wind { add((w as f32).to_bits()) }
    for b in blocks { b.m.iter().chain(&b.tint).for_each(|v| add(v.to_bits())) }
    for t in fallen { bytes(&[*t]).chunks_exact(4).for_each(|v| add(u32::from_le_bytes([v[0], v[1], v[2], v[3]]))) }
    h
}
#[cfg(test)]
mod tests {
    #[test]
    fn who_has_no_photograph_looks_at_the_one_over_it() {
        // 64 pieces over three coarser levels
        let want: Vec<super::Id> = (0..64).map(|i| (6, 8 + i % 8, 16 + i / 8)).collect();
        let has = |(z, x, y): super::Id| z < 6 && z > 2 && x >> (z - 3) == 1 && y >> (z - 3) == 2;
        for room in [1, 2, 5, 17, 30, 63, 64, 100] {
            let (with, of) = super::share(&want, room, &has);
            assert!(with.len() <= room, "{} in {room}", with.len());
            for (n, (i, o)) in want.iter().zip(&of).enumerate() {
                let (slot, up) = o.unwrap();
                assert_eq!(with[slot as usize], (i.0 - up, i.1 >> up, i.2 >> up), "piece {n} of {room}");
            }
            // (the first have their own)
            let own = of.iter().take_while(|o| o.unwrap().1 == 0).count();
            assert!(of[own..].iter().all(|o| o.unwrap().1 > 0) && own >= room.min(64).saturating_sub(16) && (room < 64 || own == 64), "{own} of {room}");
        }
        // and where nothing lies over them, those that fit have theirs
        let (with, of) = super::share(&want, 10, &|_| false);
        assert!(with.len() == 10 && of[9] == Some((9, 0)) && of[10].is_none());
    }
    #[test]
    fn grass_leans_and_its_foot_stays() {
        let at = [100.0, -50.0, 7.0, 0.2, -0.1];
        let m = super::lean(at, 0.3, 4.0);
        let put = |p: [f32; 3]| -> [f32; 3] { std::array::from_fn(|i| m[i * 4] * p[0] + m[i * 4 + 1] * p[1] + m[i * 4 + 2] * p[2] + m[i * 4 + 3]) };
        for (x, z) in [(100.0f32, -50.0f32), (102.0, -49.0)] {
            let y = 7.0 + (x - 100.0) * 0.2 - (z + 50.0) * 0.1;
            let (foot, tip) = (put([x, y, z]), put([x, y + 1.0, z]));
            assert!((foot[0] - x).abs() < 1e-3 && (foot[2] - z).abs() < 1e-3, "{foot:?}");
            assert!((tip[0] - x).abs() > 1e-3 && (tip[1] - y - 1.0).abs() < 1e-4 && (tip[0] - x).abs() < 0.45);
        }
    }
    #[test]
    fn a_tree_falls_with_its_top_ahead() {
        let near = |a: [f32; 3], b: [f32; 3]| assert!((0..3).all(|i| (a[i] - b[i]).abs() < 1e-5), "{a:?} {b:?}");
        near(super::fallen([0.0, 2.0, 0.0], [0.5, 0.0]), [2.0, 0.0, 0.0]);
        near(super::fallen([0.0, 2.0, 0.0], [0.0, -0.5]), [0.0, 0.0, -2.0]);
        // (what points along the axis it turns about stays, and what is ahead of the foot goes down)
        near(super::fallen([0.0, 0.0, 1.0], [0.5, 0.0]), [0.0, 0.0, 1.0]);
        near(super::fallen([1.0, 0.0, 0.0], [0.5, 0.0]), [0.0, -1.0, 0.0]);
    }
}
