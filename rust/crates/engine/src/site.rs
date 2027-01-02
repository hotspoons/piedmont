//! A baked map: its manifest, its ground streamed round the player, and what lies on it (plan.rs).
//! `x` is metres east of the map's anchor, `z` metres south, `y` up.
use piedmont_core::Long;
use piedmont_core::{geo::{tile_bounds, Anchor, TileFrame}, pack, terrain::{bytes_slowly, grid_slowly, heights_slowly, rim, stride_for, wall, Grid, Raster}};
use crate::{doors::Doors, bridge::Bridges, files::{breath, Files, Work}, outer::{self, Id, Lie, Look, Outer}, parked::Group, part::Part, reach::Reach, regions::Regions, plan::{network_of, Building, Floors, Plan, Road}, solid::Posts, streams::Beds, stunts::{list, Fixture}, water::{fall, Waters, Wet}};
use serde_json::Value;
use std::{collections::{BTreeMap, BTreeSet, VecDeque}, ops::Deref, sync::{mpsc::{Receiver, TryRecvError}, Arc, Mutex, OnceLock}};
use wide::{f32x4, f64x2};

/// a tile of the finest level, by its column and row
pub type Key = (u32, u32);
#[derive(Clone)]
struct Entry { z: u32, zmin: f64, zscale: f64, pack: String, photo: Option<String>, mid: [f64; 2], half: f64, /** which of the eight round it are not the map's own, east and south, and what lies there instead */ seam: Vec<((i32, i32), Id)> }
/// the ground of one tile, ready to be drawn (`mesh`, with a wall round its edge; `photo` is a file's name, if there is one) and to be
/// stood on; `crowns`: how high the trees stand over it, m
pub struct Tile { pub key: Key, pub fine: bool, pub mesh: Grid, pub photo: Option<String>, pub crowns: Option<Crowns>, /** the streams that run through it, once somebody has laid them */ pub beds: OnceLock<Beds>, /** what stands on it that stops a car, once somebody has put it there */ pub posts: OnceLock<Posts>, /** the heads of its traffic signals: the middle of each, and the way it looks, clockwise from north and last where its pole stands */ pub heads: OnceLock<Vec<([f64; 3], f64, [f64; 2])>>, /** who is parked on it */ pub cars: OnceLock<Vec<Group>>, /** the piers in it that go down through the sea: from where to where each goes, east and south, and half of how thick it is */ pub piers: OnceLock<Vec<[f64; 5]>>, /** m up: the lowest and the highest of its ground */ pub low: f64, pub high: f64, cols: usize, rows: usize, from: [f64; 2], along: [f64; 2], down: [f64; 2] }
/// heights in quarters of a metre, from the tile's north-west corner
pub struct Crowns { pub w: usize, pub h: usize, pub data: Vec<u8> }
impl Crowns {
    /// how high they are at a place on the tile, 0 to 1 each way
    pub fn at(&self, u: f64, v: f64) -> f32 { let of = |t: f64, n: usize| ((t * n as f64).max(0.0) as usize).min(n - 1); f32::from(self.data[of(v, self.h) * self.w + of(u, self.w)]) / 4.0 }
}
impl Tile {
    /// bytes it holds
    pub fn weight(&self) -> u64 { let m = &self.mesh; (4 * (m.pos.len() + m.uv.len() + m.norm.len() + m.idx.len()) + self.crowns.as_ref().map_or(0, |c| c.data.len())) as u64 }
    async fn read(bytes: Result<Vec<u8>, String>, key: Key, e: &Entry, seam: &[((i32, i32), Arc<Lie>)], anchor: Anchor, fine: bool) -> Result<Tile, String> {
        let bytes = bytes?;
        let mut dem = heights_slowly(pack::file(&bytes, "dem.png").ok_or_else(|| format!("{} has no dem.png", e.pack))?, e.zmin, e.zscale, breath).await?;
        breath().await;
        outer::meet(&mut dem, &TileFrame { bounds: tile_bounds(e.z, key.0, key.1), anchor }, seam).await;
        let crowns = match pack::file(&bytes, "chm.png") { Some(b) => bytes_slowly(b, breath).await.ok().map(|(w, h, data)| Crowns { w, h, data }), None => None };
        Ok(Tile::of(key, dem, &TileFrame { bounds: tile_bounds(e.z, key.0, key.1), anchor }, e.photo.clone(), crowns, fine).await)
    }
    /// out of its heights and where they stand
    pub async fn of(key: Key, dem: Raster, at: &TileFrame, photo: Option<String>, crowns: Option<Crowns>, fine: bool) -> Tile {
        let stride = if fine { 1 } else { stride_for(dem.w, dem.h, 14_000) };
        let mut mesh = grid_slowly::<f64x2, f32x4, _>(&dem, at, stride, breath).await;
        drop(dem);
        breath().await;
        // (the mesh is the height the water is drawn against: metres up in this world's frame)
        let (low, high) = mesh.pos.chunks_exact(3).map(|p| p[1]).filter(|h| h.is_finite()).fold((f32::INFINITY, f32::NEG_INFINITY), |(a, b), h| (a.min(h), b.max(h)));
        let (cols, rows) = (mesh.cols, mesh.rows);
        let at = |i: usize| [f64::from(mesh.pos[i * 3]), f64::from(mesh.pos[i * 3 + 2])];
        let (o, a, b) = (at(0), at(cols - 1), at((rows - 1) * cols));
        let per = |p: [f64; 2], n: usize| [(p[0] - o[0]) / (n - 1) as f64, (p[1] - o[1]) / (n - 1) as f64];
        let (along, down) = (per(a, cols), per(b, rows));
        wall(&mut mesh);
        hang(&mut mesh);
        breath().await;
        Tile { beds: OnceLock::new(), posts: OnceLock::new(), heads: OnceLock::new(), cars: OnceLock::new(), piers: OnceLock::new(), low: f64::from(low), high: f64::from(high), key, fine, mesh, photo, crowns, cols, rows, from: o, along, down }
    }
    /// The height at a place, if it is this tile's. A tile is almost a parallelogram in metres; what it is not is
    /// taken up by looking where the post next to the first guess really stands.
    pub fn ground(&self, x: f64, z: f64) -> Option<f64> { self.near(x, z, 1e-3).map(|h| self.cut(x, z, h)) }
    fn cut(&self, x: f64, z: f64, h: f64) -> f64 { self.beds.get().map_or(h, |b| b.carve(x, z, h)) }
    /// the same a little past its edge, as if it went on
    pub fn beside(&self, x: f64, z: f64) -> Option<f64> { self.near(x, z, 10.0).map(|h| self.cut(x, z, h)) }
    /// and where on the tile that is, 0 to 1 from its north-west corner, as its photograph has it
    pub fn place(&self, x: f64, z: f64) -> Option<([f64; 2], f64)> { self.find(x, z, 10.0).map(|(u, v, h)| ([u / (self.cols - 1) as f64, v / (self.rows - 1) as f64], self.cut(x, z, h))) }
    /// the same without asking how high it is there, which near a stream takes long
    pub fn over(&self, x: f64, z: f64) -> Option<[f64; 2]> { self.find(x, z, 10.0).map(|(u, v, _)| [u / (self.cols - 1) as f64, v / (self.rows - 1) as f64]) }
    /// the lowest of its posts
    pub fn lowest(&self) -> f64 { f64::from(self.mesh.pos.iter().skip(1).step_by(3).copied().fold(f32::MAX, f32::min)) }
    /// how much further on `over` is for each metre east, and for each metre south, all over the tile nearly
    pub fn paces(&self) -> [[f64; 2]; 2] {
        let det = self.along[0] * self.down[1] - self.along[1] * self.down[0];
        let (c, r) = ((self.cols - 1) as f64, (self.rows - 1) as f64);
        [[self.down[1] / det / c, -self.along[1] / det / r], [-self.down[0] / det / c, self.along[0] / det / r]]
    }
    /// the place that is so far, 0 to 1, from its north-west corner
    pub fn spot(&self, u: f64, v: f64) -> [f64; 2] { let (a, b) = (u * (self.cols - 1) as f64, v * (self.rows - 1) as f64); [0, 1].map(|i| self.from[i] + self.along[i] * a + self.down[i] * b) }
    /// and up to `edge` posts past its last ones
    fn near(&self, x: f64, z: f64, edge: f64) -> Option<f64> { self.find(x, z, edge).map(|f| f.2) }
    fn find(&self, x: f64, z: f64, edge: f64) -> Option<(f64, f64, f64)> {
        crate::files::looked(1);
        let det = self.along[0] * self.down[1] - self.along[1] * self.down[0];
        let steps = |dx: f64, dz: f64| [(dx * self.down[1] - dz * self.down[0]) / det, (self.along[0] * dz - self.along[1] * dx) / det];
        let [mut u, mut v] = steps(x - self.from[0], z - self.from[1]);
        let post = |v: f64, n: usize| (v.max(0.0) as usize).min(n - 2);
        let p = |i: usize, k: usize| { let o = (k * self.cols + i) * 3; [self.mesh.pos[o], self.mesh.pos[o + 1], self.mesh.pos[o + 2]].map(f64::from) };
        for _ in 0..2 {
            let (i, k) = (post(u, self.cols), post(v, self.rows));
            let q = p(i, k);
            let d = steps(x - q[0], z - q[2]);
            // (the first and the last cell are half as wide again as the rest: the outermost posts stand on the edge, the others in the middle of their dots)
            let (r, b) = (p(i + 1, k), p(i, k + 1));
            (u, v) = (i as f64 + d[0] / steps(r[0] - q[0], r[2] - q[2])[0], k as f64 + d[1] / steps(b[0] - q[0], b[2] - q[2])[1]);
        }
        if !(u >= -edge && v >= -edge && u <= (self.cols - 1) as f64 + edge && v <= (self.rows - 1) as f64 + edge) { return None }
        let (i, k) = (post(u, self.cols), post(v, self.rows));
        let (fu, fv) = (u - i as f64, v - k as f64);
        let h = |i: usize, k: usize| p(i, k)[1];
        Some((u, v, (h(i, k) * (1.0 - fu) + h(i + 1, k) * fu) * (1.0 - fv) + (h(i, k + 1) * (1.0 - fu) + h(i + 1, k + 1) * fu) * fv))
    }
}

/// m: how far along its edge the ground is looked at for how much a tile beside it may differ; a little more than its widest squares
const SPAN: f64 = 24.0;
/// m: what the wall hangs down where the ground is flat, and at most
const HANGS: [f64; 2] = [0.6, 14.0];
/// Lets the wall round a tile down. Two tiles never have quite the same edge: each has its outermost posts from its own
/// heights, half a dot in, and a coarse one leaves out most of them. The one beside it comes and goes and changes its
/// level, so it is not asked: the higher of the two reaches as far down as its own ground does within some metres.
fn hang(m: &mut Grid) {
    let (edge, n) = (rim(m.cols, m.rows), m.cols * m.rows);
    let at = |i: usize| [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]].map(f64::from);
    // (inwards as well: the slope across the edge is what it is not measured at)
    let step = |r: usize| { let (c, k) = (r % m.cols, r / m.cols); [if c == 0 { r + 1 } else if c == m.cols - 1 { r - 1 } else { r }, if k == 0 { r + m.cols } else if k == m.rows - 1 { r - m.cols } else { r }] };
    let low: Vec<([f64; 3], f64)> = edge.iter().map(|r| { let p = at(*r); (p, step(*r).iter().map(|i| { let q = at(*i); p[1] - (q[1] - p[1]).abs() }).fold(p[1], f64::min)) }).collect();
    let down: Vec<f64> = (0..edge.len()).map(|k| {
        let p = low[k].0;
        let mut least = low[k].1;
        for way in [1, edge.len() - 2] {
            let mut j = k;
            for _ in 0..edge.len() { j = (j + way) % (edge.len() - 1); let q = low[j]; least = least.min(q.1); if (q.0[0] - p[0]).long(q.0[2] - p[2]) > SPAN { break } }
        }
        ((p[1] - least) * 1.25 + HANGS[0]).min(HANGS[1])
    }).collect();
    for (k, d) in down.iter().enumerate() { m.pos[(n + edge.len() + k) * 3 + 1] -= *d as f32 }
}

/// Bytes the map's ground may take: `here`, in this program's memory, and on the `card`, with all that stands on it.
/// What is near is never let go for it; what is farthest goes first, and nothing more is asked for out there.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Budget { pub here: u64, pub card: u64 }
pub const MB: u64 = 1 << 20;
impl Default for Budget { fn default() -> Self { Budget { here: 256 * MB, card: 640 * MB } } }
/// what a tile weighs here and on the card before the first of its kind has said so: coarse, and fine
const GUESS: [[u64; 2]; 2] = [[MB, 3 * MB], [5 * MB, 8 * MB]];
/// what was weighed, and the sums of it for each kind: here, on the card, and how many
#[derive(Default)]
struct Scale { known: BTreeMap<Job, [u64; 2]>, sums: [[u64; 3]; 2] }
impl Scale {
    fn put(&mut self, j: Job, w: [u64; 2]) {
        let s = &mut self.sums[usize::from(j.1)];
        if let Some(o) = self.known.insert(j, w) { s[0] -= o[0]; s[1] -= o[1]; s[2] -= 1 }
        s[0] += w[0]; s[1] += w[1]; s[2] += 1;
    }
    /// as it was weighed, or as others of its kind were
    fn of(&self, j: Job) -> [u64; 2] {
        let (s, k) = (&self.sums[usize::from(j.1)], usize::from(j.1));
        self.known.get(&j).copied().unwrap_or(if s[2] == 0 { GUESS[k] } else { [s[0] / s[2], s[1] / s[2]] })
    }
}

type Job = (Key, bool);
/// a file that failed
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Piece { Tile(Key), Cell(Cell), Lie(Id) }
/// After so many calls of `stream`, sixty a second, what failed is asked for once more. After the last of them it is broken.
const AGAIN_AT: [u32; 3] = [60, 180, 420];
/// and what is broken once in so many: a network that was gone for long comes back too
const ONCE_IN: u32 = 1200;
/// what was made for the map: a tile of its bytes, or why it was not; what lies on a square kilometre; all that lies near a place; the streets round it as the traffic reads them
pub enum Ground { Tile(Job, Result<Tile, String>), Cell(Cell, bool, Result<Part, String>), Near(Arc<Plan>, Waters, Beds), Net(String, Floors, Arc<Plan>), /** where on a square there is room for a stunt */ Spots(Cell, Vec<crate::stunts::rule::Spot>), /** those of the whole map, or why there is no list of them */ Listed(Result<Vec<Fixture>, String>), /** how far ground lies that is not the map's own */ Lie(Id, Result<Lie, String>), /** by the time its turn came nobody was near it any more: a tile, or what lies on a cell */ Left(Option<Job>, Option<Cell>) }
/// what somebody sends who goes over the map: that they are still at it (and whether anybody still listens), and at last what they found
pub type Survey = Receiver<Option<Result<Vec<Fixture>, String>>>;
/// how far it has come with the list of a map's stunts by rule (stunts/list.rs)
#[derive(Default)]
enum Listed { #[default] Unasked, Asked, Making(Survey), Known(Vec<Fixture>), Nowhere }
/// something to be asked for: a tile, or what lies on a cell (all of it?); and how far off it is
enum Ask { Tile(Job, f64), Cell(Cell, bool, f64), Lie(Id, f64) }
/// how much of the ground is asked for at a time. The rest waits here, where the nearest is still known when somebody has gone on.
const ABREAST: usize = 16;
/// everybody who looks, for work that has to know whether it is still wanted when its turn comes
#[derive(Clone, Default)]
struct Here(Arc<Mutex<Vec<Look>>>);
impl Here {
    fn set(&self, by: &[Look]) { let mut h = self.0.lock().unwrap_or_else(|e| e.into_inner()); h.clear(); h.extend(by) }
    fn off(&self, mid: [f64; 2], half: f64) -> f64 { self.0.lock().unwrap_or_else(|e| e.into_inner()).iter().map(|l| l.soon(mid, half)).fold(f64::INFINITY, f64::min) }
    /// says, whenever it is asked, whether that square is wanted by nobody much sooner than now: all are much further off
    fn left(&self, mid: [f64; 2], half: f64) -> impl Fn() -> bool + Send + use<> { let (here, was) = (self.clone(), self.off(mid, half)); move || here.off(mid, half) > was + LEFT }
}
const LEFT: f64 = 600.0;
/// a square kilometre of a large map, by its corner in kilometres, east and NORTH
pub type Cell = (i32, i32);
/// What lies on a map that is too large to be read at once. Files of one square kilometre each come and go with the
/// ground they lie on, and `Site::plan` is what is within some hundred metres of the player.
struct Cells {
    size: f64, dir: String, base: Arc<Part>, up: Arc<Bridges>, there: BTreeSet<Cell>,
    have: BTreeMap<Cell, Arc<Part>>, out: BTreeSet<Cell>,
    /// for which place, and of which pieces, the plan and the traffic's streets were made last, and whether they are being made
    near: Option<([f64; 2], u64)>, making: bool, /** has `plan` ever been made? */ laid: bool, net: Option<([f64; 2], u64)>, netting: bool,
}
/// m: how far round the player `plan` goes, and how far they go before it is made again; the same for the traffic
const NEAR: f64 = 460.0;
const AGAIN: f64 = 120.0;
const STREETS: f64 = 1500.0;
/// see `Site::streets`
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Streets { pub missing: usize, pub made: bool, pub failed: bool }
/// m past a tile that what is built on it may need to know of
const ROUND: f64 = 200.0;
impl Cells {
    fn over(&self, lo: [f64; 2], hi: [f64; 2]) -> impl Iterator<Item = Cell> + '_ {
        let c = |v: f64| (v / self.size).floor() as i32;
        let (ys, xs) = (c(-hi[1])..=c(-lo[1]), c(lo[0])..=c(hi[0]));
        xs.flat_map(move |x| ys.clone().map(move |y| (x, y))).filter(|k| self.there.contains(k))
    }
    /// a number that is another one when other pieces are here
    fn mark(&self, lo: [f64; 2], hi: [f64; 2]) -> u64 { self.over(lo, hi).filter_map(|k| self.have.get(&k)).fold(1, |h, p| (h ^ Arc::as_ptr(p) as usize as u64).wrapping_mul(0x100_0000_01b3)) }
    /// all pieces between two corners, if they are here; `whole`: with everything in them
    fn parts(&self, lo: [f64; 2], hi: [f64; 2], whole: bool) -> Option<Vec<Arc<Part>>> {
        std::iter::once(Some(self.base.clone())).chain(self.over(lo, hi).map(|k| self.have.get(&k).filter(|p| p.whole || !whole).cloned())).collect()
    }
}

/// while much is on its way, all is gone through again this often, in times it is asked
const LULL: u32 = 12;

/// Roads and buildings round a place, in an order that is the map's and not that in which they came (`Site::lying_round`)
pub struct Round { /** squares that are not here yet */ pub missing: usize, /** one of them could not be read, and counts as empty */ pub failed: bool, pub roads: Vec<Arc<Road>>, pub buildings: Vec<Arc<Building>> }

/// what a map may have beside its manifest, as text: its bridges.json, and the index of the ground round it, `OUTER`
#[derive(Clone, Copy, Default)]
pub struct Beside<'a> { pub bridges: Option<&'a str>, pub outer: Option<&'a str> }
pub const OUTER: &str = "outer/index.json";

pub struct Site {
    /// the manifest as it came
    pub text: String,
    /// what lies beside the map (`papers.rs`): name and text of each, until a world has taken them
    pub papers: Vec<(String, String)>,
    /// what the towns round about leave of the stars, once whoever draws has read it
    pub night: Option<crate::night::Town>,
    /// when it is green here, once that is read
    pub green: Option<crate::green::Green>,
    /// where nothing but the ground is drawn, because a loop or a ramp stands there, metres east and north
    pub bare: Arc<Vec<crate::stunts::Bare>>,
    /// the ways over jumps and humps, which the traffic goes over too: metres east, north and up
    pub ramps: Arc<Vec<Vec<[f64; 3]>>>,
    /// where on a square there is room for a stunt, once somebody has looked it over (`look_over`)
    pub spots: Vec<(Cell, Vec<crate::stunts::rule::Spot>)>,
    /// Goes over the whole map for a list of them, on a thread of its own, where the map comes without one; whoever has threads and the map's files at hand gives it.
    pub surveyor: Option<Box<dyn FnOnce() -> Survey>>,
    listed: Listed, /** which manifest this is (`list::mark`) */ mark: String,
    /// are the streets for the traffic wanted?
    pub streets: bool,
    water: Waters, /** the waves on it, how far the wind has come over the sea, and when it is, s */ pub waves: crate::waves::Waves, pub lee: Reach, pub now: f64,
    /// the same as it is drawn, but on a large map (`laid`); and whether the sea can be seen from here
    pub wet: Arc<Wet>, pub sea: bool, sea_at: Option<([f64; 2], f64)>, /** how much higher than the map has it the sea is to stand */ pub tide: Tide,
    /// `place`: how many degrees east and north the map's middle is
    pub name: String, pub bbox: [f64; 4], pub place: [f64; 2], pub plan: Arc<Plan>,
    /// how nature looks here
    pub regions: Arc<Regions>,
    /// the roads and crossings as the traffic's network reads them
    pub network: String,
    pub tiles: BTreeMap<Key, Arc<Tile>>,
    /// the channels of the streams near by
    beds: Beds,
    /// the buildings that can be walked into
    pub doors: Doors,
    /// The tiles as they are drawn: a new one takes the old one's place here when its picture does, and what goes with
    /// the picture and is not in it (lit signals, parked cars) is taken from here. Whoever draws keeps it.
    pub drawn: BTreeMap<Key, Arc<Tile>>,
    /// grows whenever `tiles` is not what it was
    pub changes: u64,
    /// tiles that would not load however often they were asked for (`AGAIN_AT`), and why
    pub broken: BTreeMap<Key, String>,
    /// the ground further off than `tiles`, for whoever draws it
    pub outer: Outer, pub anchor: Anchor,
    /// what stands on that where something is fired into it
    pub yonder: crate::solid::Yonder,
    /// what one goes on over past the map's own ground
    past: Past,
    /// what failed: how often, and when it is asked for again, by `calls`
    tries: BTreeMap<Piece, (usize, u32)>, calls: u32,
    /// from where the far ground is looked at while whoever looks is on their way here: metres east and south
    pub eye: Option<[f64; 2]>,
    entries: BTreeMap<Key, Entry>, files: Box<dyn Files<Ground>>, out: BTreeSet<Job>, todo: VecDeque<Ask>, here: Here, /** where each of them was when all was last gone through */ quiet: Option<Vec<Look>>, last: [f64; 2],
    /// who looks, the player first; and when the player was there, s
    looks: Vec<Look>, then: f64,
    /// tiles in reach that there was no room for when all was last gone through, and those that were let go for want of it, ever
    pub refused: usize, pub thrown: u64,
    /// somebody waits for all of it: there is time for the finest ground however fast they go
    waits: bool,
    /// the far ground as it is drawn at present, for whoever flies: the finest first (`floor`)
    pub seen: Vec<([f64; 2], f64, Lie)>,
    /// `tiles` again, the fine ones first and with where they are: what is asked for the ground, some hundred times a picture
    flat: Vec<([f64; 2], f64, Arc<Tile>)>,
    /// where somebody wants to know what lies there, however far from the player: metres east and south, and how far round it (`want`)
    wanted: Vec<([f64; 2], f64)>,
    /// has anything come since all was last gone through, and how often it was asked since
    dirty: bool, asked: u32,
    budget: Budget, scale: Scale, cells: Option<Cells>,
    /// the streets round the player, when others have been read than there were; the traffic takes it
    pub fresh: Option<String>,
    /// how much is built round the streets of `fresh`; none: `plan` knows all of the map
    pub built: Option<Floors>,
    /// the roads and the shops as far as `fresh` goes, on a map of which `plan` has only what is near by (`around`)
    wide: Option<Arc<Plan>>,
    /// m: how far ground is drawn at present, which is less than `FAR` where the budget is short
    pub reach: f64,
}
/// The ground that is not the map's own, as far as somebody may stand on it. `rim`: all of it, the finest first; `here`: how
/// it lies, none: it cannot be read; `near`: that of it which is near the player; `own`: the map's own tiles near there that are still to come.
#[derive(Default)]
struct Past { rim: Vec<Id>, /** what would not load, and why */ broken: BTreeMap<Id, String>, here: BTreeMap<Id, Option<Arc<Lie>>>, out: BTreeSet<Id>, near: Vec<([f64; 2], f64, Option<Option<Arc<Lie>>>)>, own: Vec<([f64; 2], f64)> }
/// what is under a place that no tile of the map's own is under: ground, some that is on its way, or nothing at all
enum Under { Ground(f64), Coming, Nothing }
/// m: how near it is asked for, and how much further off before it is let go
const ON: f64 = 1800.0;
/// m: how far off a tile's square, which is not quite square, its ground may be
fn askew(half: f64) -> f64 { half * 0.02 }
/// m: how far ground is drawn, within how far it is fine, and how much further before it is let go
pub const FAR: f64 = 5200.0;
const FINE: f64 = 500.0;
const SLACK: f64 = 400.0;
/// m/s: who is faster has no use for the finest ground, which is behind them before it is made; and what nobody is as fast as, but was put elsewhere
const FAST: f64 = 90.0;
const PUT: f64 = 2000.0;

/// m over its level: how high the sea is drawn, for a survey lays it flat at about the tide it was flown at; and how little of it still is its shore
pub const SEA: f64 = 0.35;
/// The water level somebody sets. Off, the map keeps its own water. On, the water stands at `level`, metres above sea level,
/// and the slider runs from the lowest ground on this map to the highest: near sea level to a few hundred feet about Washington,
/// and from the valley floor to the peaks about Boulder.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tide { pub on: f64, pub level: f64, low: f64, high: f64, known: bool }
impl Default for Tide { fn default() -> Self { Tide { on: 0.0, level: 0.0, low: -20.0, high: 300.0, known: false } } }
impl Tide {
    /// how far the water is raised from where the map has it; 0 while the level is off
    pub fn rise(&self) -> f64 { if self.on > 0.5 { self.level } else { 0.0 } }
    /// the ground of this map, metres above sea level
    pub fn reach(&mut self, low: f64, high: f64) {
        if !low.is_finite() || !high.is_finite() { return }
        // (until somebody moves it, the height stays at the lowest ground, which a new tile may find lower)
        let start = !self.known || (self.level - self.low).abs() < 1e-3;
        if self.known { (self.low, self.high) = (self.low.min(low), self.high.max(high)) } else { (self.low, self.high, self.known) = (low, high, true) }
        if self.high < self.low + 0.5 { self.high = self.low + 0.5 }
        if start { self.level = self.low }
        self.level = self.level.clamp(self.low, self.high);
    }
}
impl piedmont_tune::Tuned for Tide {
    fn id(&self) -> &'static str { "sea" }
    fn title(&self) -> &'static str { "Water" }
    fn rows(&self) -> &'static [piedmont_tune::Row] {
        static ROWS: [piedmont_tune::Row; 2] = [
            piedmont_tune::Row { key: "on", name: "Water level", unit: "", range: [0.0, 1.0, 1.0], base: 0.0, help: "Off: the map's own water. On: the water stands at the height below, and raising that floods the land under it.", scene: "shore" },
            piedmont_tune::Row { key: "level", name: "Height", unit: "m", range: [-500.0, 9000.0, 0.5], base: 0.0, help: "Metres above sea level. The slider runs from the lowest ground on this map to the highest.", scene: "shore" },
        ];
        &ROWS
    }
    fn get(&self, key: &str) -> Option<f64> { match key { "on" => Some(self.on), "level" => Some(self.level), _ => None } }
    fn set(&mut self, key: &str, v: f64) { match key { "on" => self.on = v, "level" => self.level = v.clamp(self.low, self.high), _ => {} } }
    fn base(&self, row: &piedmont_tune::Row) -> f64 { if row.key == "level" { self.low } else { row.base } }
    fn span(&self, row: &piedmont_tune::Row) -> [f64; 3] { if row.key == "level" { [self.low, self.high, 0.5] } else { row.range } }
}
const SHORE: f64 = 0.1;
/// how far round a place is looked for the sea, and a little, m
pub const SEEN: f64 = 1700.0;

/// how far a place is from a square, by the longer way
pub(crate) fn square(mid: [f64; 2], half: f64, x: f64, z: f64) -> f64 { ((mid[0] - x).abs() - half).max((mid[1] - z).abs() - half).max(0.0) }

/// what lies on it is asked of the map itself
impl Deref for Site { type Target = Plan; fn deref(&self) -> &Plan { &self.plan } }
impl Site {
    /// `text` is the manifest.json of a map's `web` directory; its other files come by `files`
    pub fn read(text: String, beside: Beside, files: Box<dyn Files<Ground>>) -> Result<Site, String> {
        let m: Value = serde_json::from_str(&text).map_err(|e| format!("the manifest: {e}"))?;
        let n = |v: &Value| v.as_f64().unwrap_or(0.0);
        let (p, a) = (&m["layers"]["pyramid"], &m["frame"]["anchor"]);
        let anchor = Anchor::new(n(&a["lon"]), n(&a["lat"]), n(&a["h"]));
        if p["dir"].as_str().is_none() { return Err("this map was baked without a pyramid of tiles, which this engine needs: bake it again".into()) }
        let past: Option<Value> = beside.outer.and_then(|t| serde_json::from_str(t).ok()).filter(|o: &Value| o["scheme"] == "geo-quadtree" && o["format"] == "pack-1");
        // (a tile at the map's edge is in both, and only the second goes on past what was surveyed)
        let mut entries: BTreeMap<Key, Entry> = [Some((p, false)), past.as_ref().map(|o| (o, true))].into_iter().flatten().flat_map(|(ix, past)| ix["list"].as_array().into_iter().flatten().map(move |e| (ix, past, e))).filter(|(_, past, e)| e["z"] == p["zmax"] && e["dem"].is_object() && (!past || e["edge"] == true)).map(|(ix, _, e)| {
            let (z, x, y) = (n(&e["z"]) as u32, n(&e["x"]) as u32, n(&e["y"]) as u32);
            let b = tile_bounds(z, x, y);
            let (c, k) = (anchor.to_local((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0, 0.0), anchor.to_local(b[2], b[3], 0.0));
            let (pack, photo) = outer::files(ix, e);
            ((x, y), Entry { z, zmin: n(&e["dem"]["zmin"]), zscale: n(&e["dem"]["zscale"]), pack, photo, mid: [c[0], -c[1]], half: (k[0] - c[0]).abs().max((k[1] - c[1]).abs()), seam: vec![] })
        }).collect();
        let (low, high) = entries.iter().map(|(&(x, y), e)| { let b = tile_bounds(e.z, x, y); anchor.to_local((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0, e.zmin)[2] }).fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), z| (a.min(z), b.max(z)));
        let mut tide = Tide::default();
        tide.reach(low, high);
        let outer = Outer::read(p, past.as_ref(), &anchor);
        let seams: Vec<_> = entries.keys().map(|k| (-1..=1).flat_map(|y| (-1..=1).map(move |x| (x, y))).filter_map(|(x, y)| { let o = (k.0.wrapping_add_signed(x), k.1.wrapping_add_signed(y)); if entries.contains_key(&o) { None } else { Some(((x, y), outer.over(o)?)) } }).collect()).collect();
        for (e, s) in entries.values_mut().zip(seams) { e.seam = s }
        let past = Past { rim: outer.rim(|k| entries.contains_key(&k)), ..Past::default() };
        if entries.is_empty() { return Err("this map has no ground in its finest tiles".into()) }
        let bbox = [0, 1, 2, 3].map(|i| n(&m["bbox"][i]));
        let vt = &m["vt"];
        let there: BTreeSet<Cell> = ["cells", "buildings", "branch"].iter().flat_map(|k| vt[*k].as_array().into_iter().flatten()).map(|c| (n(&c["x"]) as i32, n(&c["y"]) as i32)).collect();
        let up = Arc::new(Bridges::read(beside.bridges, &m));
        let bbox_ = [0, 1, 2, 3].map(|i| n(&m["bbox"][i]));
        // (a map may have files of its own over ours)
        let own: Vec<_> = m["regions"].as_array().into_iter().flatten().map(|f| (crate::regions::By::Plugin, f.clone())).collect();
        let regions = Arc::new(Regions::of([n(&a["lon"]), n(&a["lat"])], bbox_, &m["geology"]["units"], &own));
        let mut base = Part::of(&m, &up);
        base.water.settle(&regions);
        let base = Arc::new(base);
        let cells = (!there.is_empty()).then(|| Cells { size: vt["size_m"].as_f64().unwrap_or(1000.0), dir: vt["dir"].as_str().unwrap_or("vt/0").into(), base: base.clone(), up: up.clone(), there, have: BTreeMap::new(), out: BTreeSet::new(), near: None, making: false, laid: false, net: None, netting: false });
        let wet = Arc::new(base.water.clone());
        let plan = Arc::new(Plan::of(vec![base]));
        Ok(Site { yonder: Default::default(), regions, waves: Default::default(), lee: Reach::default(), now: 0.0, water: Waters::of(&wet), beds: Beds::of(&wet, &plan), doors: Doors::default(), wet, sea: false, sea_at: None, tide, name: m["slug"].as_str().unwrap_or("map").into(), bbox, place: [n(&a["lon"]), n(&a["lat"])], plan, network: network_of(&m), mark: list::mark(&text), listed: Listed::default(), surveyor: None, streets: true, text, papers: vec![], night: None, green: None, bare: Arc::default(), ramps: Arc::default(), spots: vec![], tiles: BTreeMap::new(), drawn: BTreeMap::new(), broken: BTreeMap::new(), tries: BTreeMap::new(), calls: 0, eye: None, outer, anchor, past, files, out: BTreeSet::new(), todo: VecDeque::new(), here: Here::default(), quiet: None, last: [0.0; 2], looks: vec![Look::default()], then: 0.0, refused: 0, thrown: 0, waits: false, seen: vec![], changes: 0, flat: vec![], dirty: false, asked: 0, budget: Budget::default(), scale: Scale::default(), cells, fresh: None, built: None, wide: None, reach: FAR, wanted: vec![], entries })
    }
    /// Is a piece that failed asked for once more? Not at once: a network that is gone for a moment is not back in a millisecond.
    fn again(&mut self, p: Piece) -> bool {
        let calls = self.calls;
        let t = self.tries.entry(p).or_default();
        let Some(wait) = AGAIN_AT.get(t.0) else { *t = (AGAIN_AT.len() + 1, calls + ONCE_IN); self.dirty = true; return false };
        *t = (t.0 + 1, calls + wait);
        self.dirty = true;
        true
    }
    fn rests(&self, p: Piece) -> bool { self.tries.get(&p).is_some_and(|t| t.1 > self.calls) }
    /// what could not be had is asked for anew: somebody wants to go there
    pub fn forgive(&mut self) {
        // (a piece of a large map that could not be read is taken for an empty one)
        if let Some(c) = &mut self.cells { let b = &self.broken; c.have.retain(|k, _| !b.contains_key(&(k.0 as u32, k.1 as u32))) }
        self.broken.clear(); self.past.broken.clear(); self.tries.clear(); self.past.here.retain(|_, l| l.is_some()); (self.dirty, self.changes) = (true, self.changes + 1)
    }
    /// how many of the tiles are here, and as fine as they get, that somebody at a place has about them, and how many there are to be
    pub fn come(&self, x: f64, z: f64) -> [usize; 2] { self.off(x, z, FINE).fold([0, 0], |[a, b], (k, _)| [a + usize::from(self.tiles.get(&k).is_some_and(|t| t.fine)), b + 1]) }
    /// The nearest place to one with ground that is here, that one itself if it has some; none: there is none at all.
    pub fn firm(&self, x: f64, z: f64) -> Option<[f64; 2]> {
        if self.ground(x, z).is_some() { return Some([x, z]) }
        let own = self.flat.iter().map(|(mid, half, _)| (*mid, *half));
        let past = self.past.near.iter().filter(|n| matches!(n.2, Some(Some(_)))).map(|n| (n.0, n.1));
        // (some way in: at the edge of a tile there may be nothing beside it)
        own.chain(past).map(|(mid, half)| { let r = half - half.min(40.0) / 2.0 - askew(half); [x.clamp(mid[0] - r, mid[0] + r), z.clamp(mid[1] - r, mid[1] + r)] }).filter(|p| self.ground(p[0], p[1]).is_some()).min_by(|a, b| (a[0] - x).long(a[1] - z).total_cmp(&(b[0] - x).long(b[1] - z)))
    }
    /// is what the map says of a place read: its roads and its houses?
    pub fn planned(&self, x: f64, z: f64) -> bool { self.cells.as_ref().is_none_or(|c| c.laid && !c.making && c.near.is_some_and(|(a, _)| (a[0] - x).long(a[1] - z) < AGAIN)) }
    /// is all that stands within `r` drawn, as fine as it is here? Yes where nobody draws
    pub fn dressed(&self, x: f64, z: f64, r: f64) -> bool { self.drawn.is_empty() || self.within_reach(x, z, r).all(|t| self.drawn.get(&t.key).is_some_and(|d| Arc::ptr_eq(d, t))) }
    /// where the ground was last asked for
    pub fn last(&self) -> [f64; 2] { self.last }
    /// what the map can have
    pub fn count(&self) -> usize { self.entries.len() }
    /// why pieces of the ground are missing, the map's own and what is past it
    pub fn lacks(&self) -> impl Iterator<Item = &String> { self.broken.values().chain(self.past.broken.values()) }
    /// A new budget; one that is nearly the old one changes nothing.
    pub fn allow(&mut self, b: Budget) {
        let near = |a: u64, b: u64| a.abs_diff(b) <= a / 50;
        if !near(self.budget.here, b.here) || !near(self.budget.card, b.card) { self.budget = b; self.quiet = None }
    }
    pub fn budget(&self) -> Budget { self.budget }
    /// bytes the tiles hold here
    pub fn held(&self) -> u64 { self.tiles.values().map(|t| t.weight()).sum::<u64>() + self.lying() }
    /// and those of what lies on a large map
    fn lying(&self) -> u64 { self.cells.as_ref().map_or(0, |c| c.have.values().map(|p| p.weight()).sum()) }
    /// does this map read what lies on it a piece at a time? Then `plan` is only what is near, and `laid` has the rest
    pub fn pieces(&self) -> bool { self.cells.is_some() }
    /// The roads and the shops as far as the traffic's streets go: all of a small map, of a large one the squares about the player. Nothing else of a plan is in it for certain.
    pub fn around(&self) -> &Plan { self.wide.as_deref().unwrap_or(&self.plan) }
    /// How much is known of the streets round a place, as far as `around` is to go. `missing`: squares that are not here yet; `made`: they
    /// are all here, and `around` and `fresh` are made of them; `failed`: one of them could not be read, and counts as empty
    pub fn streets(&self, x: f64, z: f64) -> Streets {
        let Some(c) = &self.cells else { return Streets { missing: 0, made: true, failed: false } };
        let round = |[x, z]: [f64; 2]| ([x - STREETS, z - STREETS], [x + STREETS, z + STREETS]);
        let (lo, hi) = round([x, z]);
        let missing = c.over(lo, hi).filter(|k| !c.have.contains_key(k)).count();
        let made = missing == 0 && !c.netting && self.wide.is_some() && c.net.is_some_and(|(p, n)| (p[0] - x).long(p[1] - z) <= STREETS / 3.0 && { let (lo, hi) = round(p); n == c.mark(lo, hi) });
        Streets { missing, made, failed: c.over(lo, hi).any(|k| self.broken.contains_key(&(k.0 as u32, k.1 as u32))) }
    }
    /// Is all that is within `r` of a place among what `around` has, once `streets` are made?
    pub fn covers(&self, x: f64, z: f64, r: f64) -> bool { self.cells.as_ref().is_none_or(|c| c.net.is_some_and(|(p, _)| (p[0] - x).abs().max((p[1] - z).abs()) + r <= STREETS)) }
    /// What is known of the ground at a place: how high it is, or that there is none; `true`: it could not be read. None: it is on its way.
    pub fn footing(&self, x: f64, z: f64) -> Option<Result<f64, bool>> {
        if let Some(h) = self.ground(x, z) { return Some(Ok(h)) }
        if self.land(x, z) || !self.nothing(x, z) { return None }
        let on = |mid: [f64; 2], half: f64| square(mid, half + askew(half), x, z) == 0.0;
        Some(Err(self.entries.iter().any(|(k, e)| self.broken.contains_key(k) && on(e.mid, e.half)) || self.past.rim.iter().any(|i| { let t = &self.outer.tiles[i]; matches!(self.past.here.get(i), Some(None)) && on(t.mid, t.half) })))
    }
    /// The squares about these places are read and kept for as long as they are wanted. Nothing changes on a map that is all here.
    pub fn want(&mut self, list: Vec<([f64; 2], f64)>) { if self.wanted != list { self.dirty |= self.cells.is_some(); self.wanted = list } }
    /// What there is of roads and buildings within `r` of a place, east and south. The same squares give the same, whenever each of them came.
    pub fn lying_round(&self, [x, z]: [f64; 2], r: f64) -> Round {
        let (lo, hi) = ([x - r, z - r], [x + r, z + r]);
        let (mut roads, mut buildings, mut missing, mut failed): (Vec<Arc<Road>>, Vec<Arc<Building>>, _, _) = (vec![], vec![], 0, false);
        let mut take = |r: &[Arc<Road>], b: &[Arc<Building>]| {
            // (a street of the map itself: not the end of one that comes off another, and nothing the engine put between two)
            roads.extend(r.iter().filter(|r| !r.stub && !r.link && !r.round && r.line.windows(2).any(|w| (0..2).all(|i| w[0][i].min(w[1][i]) <= hi[i] && w[0][i].max(w[1][i]) >= lo[i]))).cloned());
            buildings.extend(b.iter().filter(|b| (0..2).all(|i| b.mid[i] >= lo[i] && b.mid[i] <= hi[i])).cloned());
        };
        match &self.cells {
            None => take(&self.plan.roads, &self.plan.buildings),
            Some(c) => {
                take(&c.base.roads, &c.base.buildings);
                for k in c.over(lo, hi) {
                    match c.have.get(&k) { Some(p) => take(&p.roads, &p.buildings), None => missing += 1 }
                    failed |= self.broken.contains_key(&(k.0 as u32, k.1 as u32));
                }
            }
        }
        // (one that goes through two squares is in both)
        let line = |a: &[[f64; 2]], b: &[[f64; 2]]| a.iter().flatten().zip(b.iter().flatten()).map(|(a, b)| a.total_cmp(b)).find(|o| o.is_ne()).unwrap_or(a.len().cmp(&b.len()));
        roads.sort_by(|a, b| a.id.cmp(&b.id).then_with(|| line(&a.line, &b.line)));
        roads.dedup_by(|a, b| a.id == b.id && a.line == b.line);
        buildings.sort_by(|a, b| line(&a.ring, &b.ring));
        buildings.dedup_by(|a, b| a.ring == b.ring);
        Round { missing, failed, roads, buildings }
    }
    /// what lies on a tile and round it, for whoever builds it; none: it is still being read
    pub fn laid(&self, k: Key) -> Option<(Vec<Arc<Part>>, [f64; 2], [f64; 2])> {
        let (c, fine) = (self.cells.as_ref()?, self.tiles.get(&k)?.fine);
        let (lo, hi) = Self::round(&self.entries[&k]);
        Some((c.parts(lo, hi, fine)?, lo, hi))
    }
    fn round(e: &Entry) -> ([f64; 2], [f64; 2]) { ([0, 1].map(|i| e.mid[i] - e.half - ROUND), [0, 1].map(|i| e.mid[i] + e.half + ROUND)) }
    /// what a tile turned out to take on the card
    pub fn weighs(&mut self, key: Key, fine: bool, card: u64) {
        let [here, was] = self.scale.of((key, fine));
        if was != card || !self.scale.known.contains_key(&(key, fine)) { self.scale.put((key, fine), [here, card]); self.dirty = true }
    }
    /// How far the tiles go, from the nearest, until they are as heavy as `part` of the budget.
    fn within(&self, order: &[(f64, Key)], part: f64) -> f64 {
        // (what lies on a large map comes and goes with its tiles: each is as much heavier)
        let more = self.lying() as f64 / self.tiles.len().max(1) as f64;
        let most = [self.budget.here, self.budget.card].map(|b| b as f64 * part);
        let mut sum = [0.0; 2];
        for (d, k) in order {
            let w = self.scale.of((*k, self.close(&self.entries[k]) < FINE || self.tiles.get(k).is_some_and(|t| t.fine)));
            for i in 0..2 { sum[i] += w[i] as f64 + [more, 0.0][i] }
            if *d >= FINE + SLACK && (sum[0] > most[0] || sum[1] > most[1]) { return *d }
        }
        f64::INFINITY
    }
    /// tiles asked for and not here yet
    pub fn waiting(&self) -> usize { self.abreast() + self.todo.len() }
    fn abreast(&self) -> usize { self.out.len() + self.past.out.len() + self.cells.as_ref().map_or(0, |c| c.out.len()) }
    /// m: how soon a tile is wanted by whoever looks (`Look::soon`); and whether, some time later, that place has been left for good
    pub fn far(&self, k: Key) -> (f64, impl Fn() -> bool + Send + use<>) {
        let (d, m) = self.entries.get(&k).map_or((0.0, None), |e| (self.soon(e), Some((e.mid, e.half))));
        let left = m.map(|(mid, half)| self.here.left(mid, half));
        (d, move || left.as_ref().is_some_and(|l| l()))
    }
    /// the tiles there are, those that are wanted soonest first
    pub fn nearest(&self) -> Vec<&Arc<Tile>> {
        let mut v: Vec<_> = self.tiles.iter().map(|(k, t)| (self.soon(&self.entries[k]), t)).collect();
        v.sort_by(|a, b| a.0.total_cmp(&b.0));
        v.into_iter().map(|t| t.1).collect()
    }
    /// the pieces of ground the map has within `r`, here or not, and how far off each is
    pub fn off(&self, x: f64, z: f64, r: f64) -> impl Iterator<Item = (Key, f64)> + '_ { self.entries.iter().map(move |(k, e)| (*k, Self::away(e, x, z))).filter(move |o| o.1 < r && !self.broken.contains_key(&o.0)) }
    pub fn within_reach(&self, x: f64, z: f64, r: f64) -> impl Iterator<Item = &Arc<Tile>> { self.tiles.iter().filter(move |(k, _)| Self::away(&self.entries[k], x, z) < r).map(|t| t.1) }
    /// is all the ground here that there is to be within `r`, as far as there is room for it?
    pub fn there(&self, x: f64, z: f64, r: f64) -> bool { let r = r.min(self.reach); self.entries.iter().all(|(k, e)| Self::away(e, x, z) >= r || self.tiles.contains_key(k) || self.broken.contains_key(k)) }
    /// is it here within `r`, and has the sea been looked for since it came?
    pub fn known(&self, x: f64, z: f64, r: f64) -> bool { !self.dirty && self.there(x, z, r) }
    /// the ground one stands on, and what of it is ahead within `r`; `way`: where one looks
    pub fn ahead(&self, x: f64, z: f64, way: [f64; 2], r: f64) -> impl Iterator<Item = Key> + '_ {
        self.entries.iter().filter(move |(_, e)| { let d = Self::away(e, x, z); d < 60.0 || d < r && (e.mid[0] - x) * way[0] + (e.mid[1] - z) * way[1] > -e.half * 0.7 }).map(|(k, _)| *k).filter(|k| !self.broken.contains_key(k))
    }
    /// is all the ground here that one could drive on in the next seconds?
    pub fn near(&self, x: f64, z: f64) -> bool { self.cells.as_ref().is_none_or(|c| c.laid && c.near.is_some_and(|(a, _)| (a[0] - x).long(a[1] - z) < AGAIN)) && self.entries.iter().all(|(k, e)| Self::away(e, x, z) >= FINE || self.tiles.contains_key(k) || self.broken.contains_key(k)) && self.past.rim.iter().all(|i| self.past.here.contains_key(i) || { let t = &self.outer.tiles[i]; square(t.mid, t.half, x, z) >= FINE }) }
    /// is the ground there as fine as it gets?
    pub fn fine(&self, x: f64, z: f64) -> bool { self.flat.iter().take_while(|t| t.2.fine).any(|t| (t.0[0] - x).abs() <= t.1 && (t.0[1] - z).abs() <= t.1) }
    /// m: how wide the squares are the map is looked over by
    pub fn square(&self) -> f64 { self.cells.as_ref().map_or(1000.0, |c| c.size) }
    /// Has a square looked over for places there is room for a stunt at; false: what lies on it has not been read yet, or nothing does.
    pub fn look_over(&mut self, k: Cell) -> bool {
        let s = self.square();
        let (lo, hi) = ([f64::from(k.0) * s, -f64::from(k.1 + 1) * s], [f64::from(k.0 + 1) * s, -f64::from(k.1) * s]);
        // (what is a hair inside is on no other)
        let parts = match &self.cells { Some(c) if !c.there.contains(&k) => return false, Some(c) => match c.parts(lo.map(|v| v + 0.01), hi.map(|v| v - 0.01), true) { Some(p) => Some(p), None => return false }, None => None };
        let (whole, all, edge) = (self.plan.clone(), self.wet.clone(), self.bbox);
        self.files.want(Work::new(None, move |_| async move {
            crate::files::doing("stunts");
            let (plan, wet) = match parts { Some(p) => (Arc::new(Plan::join(&p, lo, hi).await), Arc::new(Wet::join(p.iter().map(|p| &p.water), lo, hi))), None => (whole, all) };
            breath().await;
            let (waters, beds) = (Waters::of(&wet), Beds::of(&wet, &plan));
            // (roads go on past the edge of the map, and nothing is put up there)
            let (lo, hi) = ([lo[0].max(edge[0]), lo[1].max(-edge[3])], [hi[0].min(edge[2]), hi[1].min(-edge[1])]);
            let mut spots = crate::stunts::rule::spots(&plan, lo, hi, Default::default()).await;
            // (What lies on a square says what water there is under a place on it. The site itself knows that only near whoever is on it, and the bed a stream has in the ground as well: what is by one would depend on where somebody came from.)
            spots.retain(|s| s.feet.iter().all(|p| waters.at(p[0], -p[1]).is_none() && !beds.wet(p[0], p[1], crate::streams::REACH)));
            Ground::Spots(k, spots)
        }).off(FAR));
        true
    }
    /// all squares of the map there is anything on
    pub fn squares(&self) -> Vec<Cell> {
        if let Some(c) = &self.cells { return c.there.iter().copied().collect() }
        let ([w, s, e, n], c) = (self.bbox, |v: f64| (v / self.square()).floor() as i32);
        (c(w)..=c(e)).flat_map(|x| (c(s)..=c(n)).map(move |y| (x, y))).collect()
    }
    /// what `look_over` finds on a square; waits for it, where one can wait
    pub fn spots_of(&mut self, k: Cell) -> Vec<crate::stunts::rule::Spot> {
        if !self.look_over(k) { return vec![] }
        loop {
            if let Some(i) = self.spots.iter().position(|s| s.0 == k) { return self.spots.swap_remove(i).1 }
            let Some(g) = self.files.arrived(true) else { return vec![] };
            self.take(g);
        }
    }
    /// All stunts by rule there are on the map, once that is known: from the list that lies with it, or by going over it, if somebody can. Asked for from the first time on that somebody wants to know.
    pub fn listing(&mut self) -> Option<&[Fixture]> {
        match &self.listed {
            Listed::Unasked => {
                let mark = self.mark.clone();
                // (small, and before the ground that is far off: a page with a slow line has that to come for minutes)
                self.files.want(Work::new(Some(list::FILE.into()), move |b| async move { crate::files::doing("stunts"); Ground::Listed(b.and_then(|b| list::read(&b, &mark))) }).off(FINE));
                self.listed = Listed::Asked
            }
            Listed::Making(r) => match r.try_recv() { Ok(Some(Ok(l))) => self.listed = Listed::Known(l), Ok(Some(Err(_))) | Err(TryRecvError::Disconnected) => self.listed = Listed::Nowhere, Ok(None) | Err(TryRecvError::Empty) => {} },
            _ => {}
        }
        if let Listed::Known(l) = &self.listed { Some(l) } else { None }
    }
    /// how high a jump or a hump is that goes over a place
    pub fn ramp(&self, x: f64, z: f64) -> Option<f64> {
        self.ramps.iter().filter(|l| l.first().is_some_and(|p| (p[0] - x).abs() < 400.0 && (p[1] + z).abs() < 400.0)).flat_map(|l| l.windows(2)).filter_map(|w| {
            let (d, u) = ([w[1][0] - w[0][0], w[1][1] - w[0][1]], [x - w[0][0], -z - w[0][1]]);
            let l2 = d[0] * d[0] + d[1] * d[1];
            let t = (u[0] * d[0] + u[1] * d[1]) / l2.max(1e-9);
            ((-0.01..=1.01).contains(&t) && (u[0] * d[1] - u[1] * d[0]).abs() < crate::stunts::HALF * l2.sqrt()).then_some(w[0][2] + (w[1][2] - w[0][2]) * t)
        }).reduce(f64::max)
    }
    /// is what lies there still being put together? Until it is, the roads are those of the place before
    pub fn laying(&self) -> bool { self.cells.as_ref().is_some_and(|c| c.making) }
    fn away(e: &Entry, x: f64, z: f64) -> f64 { square(e.mid, e.half, x, z) }
    /// how soon anybody wants it, and anybody who has a use for the finest
    fn soon(&self, e: &Entry) -> f64 { self.looks.iter().map(|l| l.soon(e.mid, e.half)).fold(f64::INFINITY, f64::min) }
    fn close(&self, e: &Entry) -> f64 { self.looks.iter().filter(|l| self.waits || l.speed() < FAST).map(|l| l.soon(e.mid, e.half)).fold(f64::INFINITY, f64::min) }
    /// who looks, as they were last asked for: the player first
    pub fn looks(&self) -> &[Look] { &self.looks }
    /// how high over the ground the player looks from
    pub fn high(&mut self, up: f64) { self.looks[0].up = up }
    /// The same for the player alone; how fast they go is seen from where they were before (`now`).
    pub fn stream(&mut self, x: f64, z: f64) -> bool {
        let (was, dt) = (self.looks[0], self.now - self.then);
        let by = [x - was.at[0], z - was.at[1]];
        let vel = if dt <= 0.0 { if by == [0.0; 2] { was.vel } else { [0.0; 2] } } else { let v = by.map(|b| b / dt); if v[0].hypot(v[1]) < PUT { v } else { [0.0; 2] } };
        self.stream_for(&[Look { at: [x, z], up: was.up, vel }])
    }
    /// Takes in what has arrived, asks for what is missing round all who look, what any of them wants soonest first, and lets go of
    /// what is far from all. The first is the player: what lies about them and the streets there are theirs. True if the tiles changed.
    pub fn stream_for(&mut self, by: &[Look]) -> bool {
        let Some(&Look { at: [x, z], .. }) = by.first() else { return false };
        self.looks.clear();
        self.looks.extend(by);
        self.then = self.now;
        self.here.set(by);
        self.calls = self.calls.wrapping_add(1);
        self.dirty |= self.tries.values().any(|t| t.1 == self.calls);
        let mut changed = false;
        while let Some(g) = self.files.arrived(false) { changed |= self.take(g) }
        self.dirty |= changed;
        if self.cells.is_some() { self.lay(x, z) }
        // nothing has come and nobody has gone anywhere; or a little has come, and more is about to
        self.asked += 1;
        let far = self.quiet.as_ref().filter(|q| q.len() == by.len()).map(|q| q.iter().zip(by).map(|(a, b)| (0..2).map(|i| (a.at[i] - b.at[i]).abs().max((a.vel[i] - b.vel[i]).abs() / 4.0)).fold(0.0, f64::max)).fold(0.0, f64::max));
        // (a raised water level floods the land under a car that is standing still: the sea is looked for again even then)
        let stale = self.sea_at.is_some_and(|(_, was)| was != self.tide.rise());
        if !stale && far.is_some_and(|far| far < 4.0 && !self.dirty || far < 32.0 && self.asked < LULL && self.waiting() > 3) { self.feed(); return changed }
        if self.dirty { self.sea_at = None }
        self.look_for_sea(x, z);
        (self.quiet, self.last, self.dirty, self.asked) = (Some(by.to_vec()), [x, z], false, 0);
        let mut order: Vec<(f64, Key)> = self.entries.iter().map(|(k, e)| (self.soon(e), *k)).filter(|o| o.0 < FAR + SLACK).collect();
        order.sort_by(|a, b| a.0.total_cmp(&b.0));
        // (more is kept than is asked for, so that nothing at the edge comes and goes)
        let (keep, reach) = (self.within(&order, 1.0).min(FAR + SLACK), self.within(&order, 0.88).min(FAR));
        self.reach = reach;
        self.refused = order.iter().filter(|o| o.0 >= reach && o.0 < FAR).count();
        let gone: Vec<(Key, f64)> = self.tiles.keys().map(|k| (*k, self.soon(&self.entries[k]))).filter(|o| o.1 >= keep).collect();
        self.thrown += gone.iter().filter(|o| o.1 < FAR).count() as u64;
        changed |= !gone.is_empty();
        for (k, _) in gone { self.tiles.remove(&k); }
        if self.flat.len() != self.tiles.len() { self.flatten() }
        let mut todo: Vec<Ask> = order.iter().filter_map(|&(d, ref k)| {
            let have = self.tiles.get(k).map(|t| t.fine);
            let near = self.close(&self.entries[k]);
            // (what is fine already is not made again for somebody who is only fast)
            let fine = near < if have == Some(true) { FINE + SLACK } else { FINE } || have == Some(true) && near == f64::INFINITY;
            (d < reach && have != Some(fine) && !self.out.contains(&(*k, fine)) && !self.rests(Piece::Tile(*k))).then_some(Ask::Tile((*k, fine), d))
        }).collect();
        self.pieces_for(&order, reach, &mut todo);
        self.go_on(&order, &mut todo);
        let off = |a: &Ask| match a { Ask::Tile(_, d) | Ask::Cell(_, _, d) | Ask::Lie(_, d) => *d };
        todo.sort_by(|a, b| off(a).total_cmp(&off(b)));
        self.todo = todo.into();
        self.feed();
        self.changes += u64::from(changed);
        changed
    }
    /// Asks for the next of what is wanted, as far as there is room.
    fn feed(&mut self) {
        while self.abreast() < ABREAST {
            let Some(a) = self.todo.pop_front() else { return };
            match a {
                Ask::Tile(job, d) => {
                    let (e, anchor) = (self.entries[&job.0].clone(), self.anchor);
                    let left = self.here.left(e.mid, e.half);
                    let seam: Vec<_> = e.seam.iter().filter_map(|(d, i)| Some((*d, self.past.here.get(i)?.clone()?))).collect();
                    self.out.insert(job);
                    let gone = self.here.left(e.mid, e.half);
                    self.files.want(Work::new(Some(e.pack.clone()), move |b| async move { if left() { return Ground::Left(Some(job), None) } Ground::Tile(job, Tile::read(b, job.0, &e, &seam, anchor, job.1).await) }).off(d).unless(gone));
                }
                Ask::Lie(id, d) => {
                    let (t, anchor) = (self.outer.tiles[&id].clone(), self.anchor);
                    self.past.out.insert(id);
                    self.files.want(Work::new(Some(t.pack.clone()), move |b| async move { crate::files::doing("ground past the map"); Ground::Lie(id, Lie::read(b, id, &t, &anchor).await) }).off(d));
                }
                Ask::Cell(k, whole, d) => {
                    let Some(c) = &mut self.cells else { return };
                    c.out.insert(k);
                    let (up, half) = (c.up.clone(), c.size / 2.0);
                    let mid = [f64::from(k.0) * c.size + half, -f64::from(k.1) * c.size - half];
                    let (left, gone) = (self.here.left(mid, half), self.here.left(mid, half));
                    self.files.want(Work::new(Some(format!("{}/{}_{}.json", c.dir, k.0, k.1)), move |b| async move { if left() { return Ground::Left(None, Some(k)) } crate::files::doing("pieces"); let r = match b { Ok(b) => Part::read(&b, whole, &up).await, Err(e) => Err(e) }; Ground::Cell(k, whole, r) }).off(d).unless(gone));
                }
            }
        }
    }
    /// Which of the ground past the map's own is near, and what of it is to be asked for.
    fn go_on(&mut self, order: &[(f64, Key)], todo: &mut Vec<Ask>) {
        let Site { past: p, outer, entries, tiles, broken, tries, calls, looks, .. } = self;
        // (a tile at the edge of the map waits for what lies past it: it is made to meet that)
        let mut first: BTreeMap<Id, f64> = BTreeMap::new();
        todo.retain(|a| { let Ask::Tile((k, _), d) = a else { return true }; let mut all = true; for (_, i) in &entries[k].seam { if !p.here.contains_key(i) { all = false; let o = first.entry(*i).or_insert(*d); *o = o.min(*d) } } all });
        let soon = |mid: [f64; 2], half: f64| looks.iter().map(|l| l.soon(mid, half)).fold(f64::INFINITY, f64::min);
        let near: Vec<(Id, f64)> = p.rim.iter().map(|i| { let t = &outer.tiles[i]; (*i, soon(t.mid, t.half)) }).filter(|o| o.1 < ON).collect();
        p.here.retain(|i, _| { let t = &outer.tiles[i]; soon(t.mid, t.half) < FAR * 1.3 });
        p.near = near.iter().map(|(i, _)| { let t = &outer.tiles[i]; (t.mid, t.half, p.here.get(i).cloned()) }).collect();
        p.own = order.iter().filter(|(d, k)| *d < ON && !tiles.contains_key(k) && !broken.contains_key(k)).map(|(_, k)| (entries[k].mid, entries[k].half)).collect();
        for (i, d) in near { if !p.here.contains_key(&i) { first.entry(i).or_insert(d); } }
        todo.extend(first.into_iter().filter(|(i, _)| !p.out.contains(i) && tries.get(&Piece::Lie(*i)).is_none_or(|t| t.1 <= *calls)).map(|(i, d)| Ask::Lie(i, d)));
    }
    fn beneath(&self, x: f64, z: f64) -> Under {
        let on = |mid: [f64; 2], half: f64| square(mid, half + askew(half), x, z) == 0.0;
        // (so far off nothing is known of what is here)
        if self.looks.iter().all(|l| (x - l.at[0]).abs().max((z - l.at[1]).abs()) > ON) { return if self.land(x, z) { Under::Coming } else { Under::Nothing } }
        if self.past.own.iter().any(|o| on(o.0, o.1)) { return Under::Coming }
        for (mid, half, lie) in &self.past.near {
            if !on(*mid, *half) { continue }
            match lie { None => return Under::Coming, Some(None) => {} Some(Some(l)) => if let Some(h) = l.height(x, z) { return Under::Ground(h) } }
        }
        Under::Nothing
    }
    /// is there any ground at a place, the map's own or past it, here or not?
    pub fn land(&self, x: f64, z: f64) -> bool { let on = |mid: [f64; 2], half: f64| square(mid, half + askew(half), x, z) == 0.0; self.entries.iter().any(|(k, e)| on(e.mid, e.half) && !self.broken.contains_key(k)) || self.past.rim.iter().any(|i| { let t = &self.outer.tiles[i]; on(t.mid, t.half) && !matches!(self.past.here.get(i), Some(None)) }) }
    /// Is there nothing under a place, and nothing on its way? One can fly on for ever over it, and only fall into it.
    pub fn nothing(&self, x: f64, z: f64) -> bool { self.bare(x, z).is_none() && matches!(self.beneath(x, z), Under::Nothing) }
    /// What is to be asked for of what lies on the ground there is to be, as far off as the nearest tile that wants it; lets go of what lies on none.
    fn pieces_for(&mut self, order: &[(f64, Key)], reach: f64, todo: &mut Vec<Ask>) {
        let Some(c) = &mut self.cells else { return };
        let (mut want, mut list) = (BTreeMap::new(), vec![]);
        for (d, k) in order.iter().filter(|o| o.0 < reach || self.tiles.contains_key(&o.1)) {
            let whole = self.looks.iter().any(|l| (self.waits || l.speed() < FAST) && l.soon(self.entries[k].mid, self.entries[k].half) < FINE) || self.tiles.get(k).is_some_and(|t| t.fine);
            let (lo, hi) = Self::round(&self.entries[k]);
            for cell in c.over(lo, hi) { let w = want.entry(cell).or_insert_with(|| { list.push((cell, *d)); false }); *w |= whole }
        }
        // (and what is asked for by name, after the ground under the player)
        for ([x, z], r) in &self.wanted { for cell in c.over([x - r, z - r], [x + r, z + r]) { want.entry(cell).or_insert_with(|| { list.push((cell, NEAR)); false }); } }
        c.have.retain(|k, _| want.contains_key(k));
        for (k, d) in list {
            let whole = want[&k] || self.broken.contains_key(&(k.0 as u32, k.1 as u32));
            if self.tries.get(&Piece::Cell(k)).is_some_and(|t| t.1 > self.calls) || c.out.contains(&k) || c.have.get(&k).is_some_and(|p| p.whole || !whole) && !self.tries.contains_key(&Piece::Cell(k)) { continue }
            // (before the tile, which is of no use without it)
            // and before everything what the plan of this place is made of: it says where a road is and a wall
            let half = c.size / 2.0;
            let own = self.here.off([f64::from(k.0) * c.size + half, -f64::from(k.1) * c.size - half], half);
            todo.push(Ask::Cell(k, whole, if own < NEAR { 0.0 } else { (d - 1.0).max(0.0) }));
        }
    }
    /// `plan` and the traffic's streets, made again when the player has gone some way or more has been read
    fn lay(&mut self, x: f64, z: f64) {
        let Some(c) = &mut self.cells else { return };
        // (which pieces they were is asked for the place they were made for)
        let round = |[x, z]: [f64; 2], r: f64| ([x - r, z - r], [x + r, z + r]);
        let stale = |c: &Cells, was: Option<([f64; 2], u64)>, r: f64, far: f64| was.is_none_or(|(p, n)| (p[0] - x).long(p[1] - z) > far || { let (lo, hi) = round(p, r); n != c.mark(lo, hi) });
        if !c.making && stale(c, c.near, NEAR, AGAIN) {
            let (lo, hi) = round([x, z], NEAR);
            if let Some(parts) = c.parts(lo, hi, true) {
                (c.making, c.near) = (true, Some(([x, z], c.mark(lo, hi))));
                self.files.want(Work::new(None, move |_| async move {
                    let wet = Wet::join(parts.iter().map(|p| &p.water), lo, hi);
                    breath().await;
                    let plan = Arc::new(Plan::join(&parts, lo, hi).await);
                    breath().await;
                    let beds = Beds::of(&wet, &plan);
                    breath().await;
                    let waters = Waters::of(&wet);
                    breath().await;
                    Ground::Near(plan, waters, beds)
                }).first());
            }
        }
        if self.streets && !c.netting && stale(c, c.net, STREETS, STREETS / 3.0) {
            let (lo, hi) = round([x, z], STREETS);
            if let Some(parts) = c.parts(lo, hi, false) {
                (c.netting, c.net) = (true, Some(([x, z], c.mark(lo, hi))));
                self.files.want(Work::new(None, move |_| async move {
                    let Plan { roads, floors, pois, .. } = Plan::join(&parts, lo, hi).await;
                    let mut text = String::from("W 3.6\n");
                    for (i, r) in roads.iter().enumerate() { r.say(&mut text); if i % 16 == 15 { breath().await } }
                    // (one that belongs to a street in two pieces is in both)
                    let mut seen = std::collections::HashSet::new();
                    for p in &parts { for j in p.junctions.split_inclusive("\n").collect::<Vec<_>>().chunk_by(|_, b| !b.starts_with("J ")) { if seen.insert(j[0]) { text.extend(j.iter().copied()) } } breath().await }
                    Ground::Net(text, floors, Arc::new(Plan::sparse(roads, pois)))
                }).first());
            }
        }
    }
    fn take(&mut self, g: Ground) -> bool {
        // what failed is asked for again a few times before it is broken
        match &g {
            Ground::Tile(j, r) => if r.is_ok() { self.tries.remove(&Piece::Tile(j.0)); self.broken.remove(&j.0); } else if self.again(Piece::Tile(j.0)) { self.out.remove(j); return false },
            Ground::Cell(k, _, r) => if r.is_ok() { self.tries.remove(&Piece::Cell(*k)); self.broken.remove(&(k.0 as u32, k.1 as u32)); } else if self.again(Piece::Cell(*k)) { if let Some(c) = &mut self.cells { c.out.remove(k); } return false },
            Ground::Lie(i, r) => if r.is_ok() { self.tries.remove(&Piece::Lie(*i)); self.past.broken.remove(i); } else if self.again(Piece::Lie(*i)) { self.past.out.remove(i); return false },
            _ => {}
        }
        let (job, r) = match (g, &mut self.cells) {
            (Ground::Tile(job, r), _) => (job, r),
            (Ground::Cell(k, whole, r), Some(c)) => {
                c.out.remove(&k);
                if r.is_err() && c.have.get(&k).is_some_and(|p| p.whole) { return false }
                // (one that cannot be read is empty until it can be)
                let mut p = r.unwrap_or_else(|e| { self.broken.insert((k.0 as u32, k.1 as u32), e); Part { whole: true, ..Part::default() } });
                p.water.settle(&self.regions);
                if whole || !c.have.get(&k).is_some_and(|p| p.whole) { c.have.insert(k, Arc::new(p)); }
                return true;
            }
            (Ground::Near(p, w, b), Some(c)) => { (c.making, c.laid) = (false, true); (self.plan, self.water, self.beds) = (p, w, b); return true }
            (Ground::Spots(k, s), _) => { self.spots.push((k, s)); return false }
            (Ground::Listed(l), _) => { self.listed = match (l, self.surveyor.take()) { (Ok(l), _) => Listed::Known(l), (_, Some(f)) => Listed::Making(f()), _ => Listed::Nowhere }; return false }
            (Ground::Left(t, k), c) => { if let Some(t) = t { self.out.remove(&t); } if let (Some(c), Some(k)) = (c, k) { c.out.remove(&k); } self.dirty = true; return false }
            (Ground::Lie(i, l), _) => { self.past.out.remove(&i); if let Err(e) = &l { self.past.broken.insert(i, format!("past the map: {e}")); } self.past.here.insert(i, l.ok().map(Arc::new)); self.changes += 1; self.near_again(); return true }
            (Ground::Net(t, f, w), Some(c)) => { c.netting = false; (self.fresh, self.built, self.wide) = (Some(t), Some(f), Some(w)); return false }
            _ => return false,
        };
        self.out.remove(&job);
        match r {
            Ok(t) => { let [_, card] = self.scale.of(job); self.scale.put(job, [t.weight(), card]); self.tide.reach(t.low, t.high); self.tiles.insert(job.0, Arc::new(t)); self.flatten(); self.changes += 1; true }
            Err(e) => { self.broken.insert(job.0, e); self.dirty = true; false }
        }
    }
    /// waits for everything that was asked for, where one can wait
    pub fn settle(&mut self, x: f64, z: f64) { self.waits = true; self.come_to(x, z); self.waits = false }
    /// One look at the same, for whoever must not wait: asked again until it says that nothing is to come any more.
    pub fn settling(&mut self, x: f64, z: f64) -> usize {
        self.waits = true;
        self.stream(x, z);
        self.feed();
        if self.waiting() == 0 { (self.asked, self.dirty) = (LULL, true); self.stream(x, z); }
        self.waits = false;
        self.waiting() + usize::from(self.cells.as_ref().is_some_and(|c| c.making || c.netting))
    }
    fn come_to(&mut self, x: f64, z: f64) {
        self.asked = LULL;
        self.stream(x, z);
        loop {
            while self.waiting() > 0 || self.cells.as_ref().is_some_and(|c| c.making || c.netting) { self.feed(); let Some(g) = self.files.arrived(true) else { return }; self.take(g); }
            // (what has come may have more to be made of it)
            (self.asked, self.dirty) = (LULL, true);
            // (and who can wait has no use for a pause)
            for t in self.tries.values_mut().filter(|t| t.0 <= AGAIN_AT.len()) { t.1 = 0 }
            self.stream(x, z);
            if self.waiting() == 0 && self.cells.as_ref().is_none_or(|c| !c.making && !c.netting) { return }
        }
    }
    /// The map's own ground, and past it what was baked round it.
    pub fn ground(&self, x: f64, z: f64) -> Option<f64> { self.bare(x, z).map(|h| self.beds.carve(x, z, h)).or_else(|| match self.beneath(x, z) { Under::Ground(h) => Some(h), _ => None }) }
    /// is the map's own ground there, and here?
    pub fn own(&self, x: f64, z: f64) -> bool { self.bare(x, z).is_some() }
    /// How high the far ground is that is drawn at a place past the map's own: what lies there may be on its way still, or be finer than what is drawn.
    pub fn floor(&self, x: f64, z: f64) -> Option<f64> { self.seen.iter().filter(|(mid, half, _)| square(*mid, half + askew(*half), x, z) == 0.0).find_map(|(_, _, l)| l.height(x, z)) }
    /// what is underfoot for whoever is that high (`level`), or how high the far ground is where the map's own is not here: for what flies out there
    pub fn beyond(&self, x: f64, z: f64, from: f64) -> Option<f64> { self.level(x, z, from).or_else(|| self.floor(x, z)) }
    /// the map's own, without its streams
    fn bare(&self, x: f64, z: f64) -> Option<f64> {
        // the fine tiles first: where a coarse one overlaps, the fine one is what is drawn
        let fines = self.flat.partition_point(|t| t.2.fine);
        let find = |fine: bool, edge: f64| if fine { &self.flat[..fines] } else { &self.flat[fines..] }.iter().filter(|(mid, half, _)| (mid[0] - x).abs() <= half + 40.0 && (mid[1] - z).abs() <= half + 40.0).find_map(|(_, _, t)| t.near(x, z, edge));
        // Two tiles do not quite meet: there is a crack of some centimetres, and it is as high as the tile beside it.
        find(true, 1e-3).or_else(|| find(false, 1e-3)).or_else(|| find(true, 0.5)).or_else(|| find(false, 0.5))
    }
    /// what has come of the ground past the map is stood on at once
    fn near_again(&mut self) { let Site { past: p, outer, .. } = self; for (mid, half, lie) in &mut p.near { if lie.is_none() { *lie = p.here.iter().find(|(i, _)| { let t = &outer.tiles[*i]; t.mid == *mid && t.half == *half }).map(|(_, l)| l.clone()) } } }
    fn flatten(&mut self) {
        self.flat = self.tiles.iter().map(|(k, t)| { let e = &self.entries[k]; (e.mid, e.half, t.clone()) }).collect();
        self.flat.sort_by_key(|t| !t.2.fine);
    }
    /// the road of the tunnel that whoever is that high is in
    pub fn under(&self, x: f64, z: f64, from: f64) -> Option<f64> { if self.decks.mouths.is_empty() { None } else { self.decks.below(x, z, from, self.ground(x, z)?) } }
    /// What is underfoot for whoever is that high: the highest deck that is not above them, or else the ground.
    pub fn level(&self, x: f64, z: f64, from: f64) -> Option<f64> { if let Some(y) = self.under(x, z, from) { return Some(y) } let (a, b) = (self.ground(x, z), self.decks.under(x, z, from)); match (a, b) { (Some(a), Some(b)) => Some(a.max(b)), (a, b) => a.or(b) } }
    /// how high the sea is at rest there
    pub fn shore(&self, x: f64, z: f64) -> f64 { fall(x, z) + SEA + self.tide.rise() }
    pub fn water(&self, x: f64, z: f64) -> Option<crate::modes::Water> {
        let lake = self.water.at(x, -z);
        let top = self.shore(x, z);
        // (a tidal river lies in the map as low as it was on the day of the survey: where the sea is over it, it is the sea)
        lake.filter(|w| !self.sea || w.y > top).or_else(|| {
            if !self.sea { return None }
            // (where there is no ground at all the sea goes on)
            let deep = match self.ground(x, z) { Some(g) => g < top - SHORE && !self.decks.dry.iter().any(|d| d.off(x, z) < 0.0), None => self.nothing(x, z) };
            deep.then_some(crate::modes::Water { y: top, depth: 3.0, under: false }).or(lake)
        })
    }
    /// the way the sea or a tidal river carries what floats there, m/s east and south (`Reach::current`: a guess)
    pub fn drift(&self, x: f64, z: f64) -> [f64; 2] { if self.sea && self.water(x, z).is_some_and(|w| w.y == self.shore(x, z)) { self.lee.current(x, z) } else { [0.0; 2] } }
    /// Is it a marsh there, and the sea not over it?
    pub fn mire(&self, x: f64, z: f64) -> bool { self.water.mire(x, -z) && self.water(x, z).is_none() }
    /// how far the wind has blown over the water at a place, m; none: it runs, or there is none
    pub fn fetch(&self, x: f64, z: f64) -> Option<f64> {
        let top = self.shore(x, z);
        match self.water.wide(x, -z) { Some((y, f)) if !self.sea || y > top => Some(f), Some(_) => Some(self.lee.at(x, z)[0]), None => (self.sea && self.water(x, z).is_some_and(|w| w.y == top)).then(|| self.lee.at(x, z)[0]) }
    }
    /// looks a little farther over the sea; `all`: as far as it goes
    pub fn reach_out(&mut self, eye: [f64; 2], all: bool) {
        if !self.sea { return }
        let mut r = std::mem::take(&mut self.lee);
        r.tick(eye, self.waves.way, self.tiles.len(), all, |x, z| self.ground(x, z).map(|g| g < self.shore(x, z) - SHORE).or_else(|| self.nothing(x, z).then_some(true)));
        self.lee = r;
    }
    /// how much higher than at rest the water stands there now: the waves that are drawn
    pub fn wave(&self, x: f64, z: f64) -> Option<f64> { self.fetch(x, z).map(|f| self.waves.height(x, z, f, self.now) * if self.sea { { let q = (self.lee.at(x, z)[1] / 40.0).min(1.0); q * q * (3.0 - 2.0 * q) } } else { 1.0 }) }
    /// the way the water runs at a place, x and z, if it does; and how high the waves on it are, 0 to 1
    pub fn runs(&self, x: f64, z: f64) -> (Option<[f64; 2]>, f64) { let f = self.water.runs(x, -z).map(|f| [f[0], -f[1]]); (f, if f.is_none() && self.water.at(x, -z).is_none() { 0.8 } else { 0.0 }) }
    /// Is every piece of the map's ground that lies there here, and as fine as it gets? Where two of them meet, `fine` is content with one, and what that says is not what both do.
    pub fn whole(&self, x: f64, z: f64) -> bool { self.fine(x, z) && self.entries.iter().all(|(k, e)| square(e.mid, e.half, x, z) > 0.0 || self.broken.contains_key(k) || self.tiles.get(k).is_some_and(|t| t.fine)) }
    /// where it is looked for trees within `r` of a place
    fn about(x: f64, z: f64, r: f64) -> impl Iterator<Item = [f64; 2]> { (0..9).map(move |i| { let (a, d) = (f64::from(i) * 2.4, r * (f64::from(i) / 9.0).sqrt()); [x + a.cos() * d, z + a.sin() * d] }) }
    /// is it known by now whether trees stand there, and all about it within `r`?
    pub fn woods_known(&self, x: f64, z: f64, r: f64) -> bool { self.tiles.values().any(|t| t.fine && t.crowns.is_some() && t.over(x, z).is_some()) && Self::about(x, z, r).all(|p| self.whole(p[0], p[1]) || !self.entries.values().any(|e| square(e.mid, e.half, p[0], p[1]) == 0.0)) }
    /// 0 to 1: how much of the ground within `r` of a place is under trees, as far as that is known
    pub fn wooded(&self, x: f64, z: f64, r: f64) -> f64 {
        let under = |x: f64, z: f64| self.tiles.values().filter(|t| t.fine).find_map(|t| t.crowns.as_ref().zip(t.over(x, z))).is_some_and(|(c, [u, v])| c.at(u, v) > 3.0);
        Self::about(x, z, r).filter(|p| under(p[0], p[1])).count() as f64 / 9.0
    }
    /// Is there sea near here? Ground under its line within a mile, at three places at least: one pit is not a coast (world/water.ts seaVisible, but all round).
    fn look_for_sea(&mut self, x: f64, z: f64) {
        let rise = self.tide.rise();
        if self.sea_at.is_some_and(|a| a.1 != rise) { self.lee = Reach::default(); self.sea_at = None }
        if self.sea_at.is_some_and(|(a, _)| (a[0] - x).long(a[1] - z) < 25.0) { return }
        self.sea_at = Some(([x, z], rise));
        let wet = |r: f64, n: usize| (0..n).filter(|k| { let a = *k as f64 / n as f64 * std::f64::consts::TAU; let p = [x + a.cos() * r, z + a.sin() * r]; self.ground(p[0], p[1]).is_some_and(|g| g < self.shore(p[0], p[1]) - SHORE) }).count();
        self.sea = wet(0.0, 1) + wet(400.0, 8) + wet(800.0, 12) + wet(SEEN - 100.0, 16) >= 3;
    }
}


#[cfg(test)]
mod seams {
    use super::*;
    use piedmont_core::terrain::{grid, Raster};
    /// Two tiles beside each other on rough ground, of every pair of levels: all along their border the wall of the higher one reaches the lower one.
    #[test]
    fn the_wall_of_a_tile_reaches_the_ground_beside_it() {
        const N: usize = 128;
        let (z, x, y) = (16u32, 18800, 25060);
        let bounds = [0, 1].map(|i| tile_bounds(z, x + i, y));
        let anchor = Anchor::new(bounds[0][0], bounds[0][1], 0.0);
        for rough in [0.0, 0.3, 2.0] {
            // hills, and a bank as steep as a road's cutting that runs across the border and along it
            let hill = |u: f64, v: f64| 40.0 + rough * ((u * 9.0).sin() * 6.0 + (v * 23.0).cos() * 3.0 + (v * 61.0 + u * 17.0).sin()) + if v > 0.4 && v < 0.43 { rough * 2.0 } else { 0.0 } + if u > 1.0 { rough * 0.5 } else { 0.0 };
            let make = |i: usize, stride: usize| {
                let data = (0..N * N).map(|k| hill(i as f64 + ((k % N) as f64 + 0.5) / N as f64, ((k / N) as f64 + 0.5) / N as f64) as f32).collect();
                let mut m = grid(&Raster { w: N, h: N, data }, &TileFrame { bounds: bounds[i], anchor }, stride);
                wall(&mut m);
                hang(&mut m);
                m
            };
            for (a, b) in [(1, 1), (1, 4), (4, 1), (4, 4)] {
                let (a, b) = (make(0, a), make(1, b));
                // its edge there, from the north: how high it is and how low its wall goes
                let side = |m: &Grid, c: usize| { let all = rim(m.cols, m.rows); let n = m.cols * m.rows + all.len(); (0..m.rows).map(|r| { let i = r * m.cols + c; let k = all.iter().position(|e| *e == i).unwrap(); [f64::from(m.pos[i * 3 + 2]), f64::from(m.pos[i * 3 + 1]), f64::from(m.pos[(n + k) * 3 + 1])] }).collect::<Vec<_>>() };
                let (p, q) = (side(&a, a.cols - 1), side(&b, 0));
                let at = |l: &[[f64; 3]], z: f64| { let k = l.partition_point(|v| v[0] < z).clamp(1, l.len() - 1); let (a, b) = (l[k - 1], l[k]); let t = (z - a[0]) / (b[0] - a[0]); [1, 2].map(|i| a[i] + (b[i] - a[i]) * t) };
                let (from, to) = (p[0][0].max(q[0][0]), p[p.len() - 1][0].min(q[q.len() - 1][0]));
                for i in 0..=2000 {
                    let z = from + (to - from) * f64::from(i) / 2000.0;
                    let ([h, low], [h2, low2]) = (at(&p, z), at(&q, z));
                    assert!(if h > h2 { low < h2 } else { low2 < h } || (h - h2).abs() < 1e-6, "{rough} {i}: {h} to {low}, {h2} to {low2}");
                }
            }
        }
    }
}
