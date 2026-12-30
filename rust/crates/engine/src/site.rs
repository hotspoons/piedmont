//! A baked map: its manifest, its ground streamed round the player, and what lies on it (plan.rs).
//! `x` is metres east of the map's anchor, `z` metres south, `y` up.
use piedmont_core::Long;
use piedmont_core::{geo::{tile_bounds, Anchor, TileFrame}, pack, terrain::{bytes_slowly, grid_slowly, heights_slowly, rim, stride_for, wall, Grid, Raster}};
use crate::{doors::Doors, bridge::Bridges, files::{breath, Files, Work}, outer::{self, open, seam, Id, Lie, Look, Outer, Shown}, parked::Group, part::Part, reach::Reach, plan::{network_of, Building, Floors, Plan, Road}, index::{place, Found, Index, Is, Row, Whole}, joined::{slot_of, Joined, Owners}, solid::Posts, streams::Beds, water::{fall, Waters, Wet}};
use serde_json::Value;
use std::{collections::{BTreeMap, BTreeSet, VecDeque}, ops::Deref, sync::{Arc, Mutex, OnceLock}};
use wide::{f32x4, f64x2};

/// a tile of the finest level, by its column and row
pub type Key = (u32, u32);
/// the ground of one tile, ready to be drawn (`mesh`, with a wall round its edge; `photo` is a file's name, if there is one) and to be
/// stood on; `crowns`: how high the trees stand over it, m
pub struct Tile { pub key: Key, pub fine: bool, pub mesh: Grid, pub photo: Option<String>, pub crowns: Option<Crowns>, /** the streams that run through it, once somebody has laid them */ pub beds: OnceLock<Beds>, /** what stands on it that stops a car, once somebody has put it there */ pub posts: OnceLock<Posts>, /** the heads of its traffic signals: the middle of each, and the way it looks, clockwise from north and last where its pole stands */ pub heads: OnceLock<Vec<([f64; 3], f64, [f64; 2])>>, /** who is parked on it */ pub cars: OnceLock<Vec<Group>>, /** the piers in it that go down through the sea: from where to where each goes, east and south, and half of how thick it is */ pub piers: OnceLock<Vec<[f64; 5]>>, cols: usize, rows: usize, from: [f64; 2], along: [f64; 2], down: [f64; 2] }
/// heights in quarters of a metre, from the tile's north-west corner
pub struct Crowns { pub w: usize, pub h: usize, pub data: Vec<u8> }
impl Crowns {
    /// how high they are at a place on the tile, 0 to 1 each way
    pub fn at(&self, u: f64, v: f64) -> f32 { let of = |t: f64, n: usize| ((t * n as f64).max(0.0) as usize).min(n - 1); f32::from(self.data[of(v, self.h) * self.w + of(u, self.w)]) / 4.0 }
}
impl Tile {
    /// bytes it holds
    pub fn weight(&self) -> u64 { let m = &self.mesh; (4 * (m.pos.len() + m.uv.len() + m.norm.len() + m.idx.len()) + self.crowns.as_ref().map_or(0, |c| c.data.len())) as u64 }
    async fn read(bytes: Result<Vec<u8>, String>, id: Id, e: &Row, (pack, photo): (String, Option<String>), seam: &[((i32, i32), Arc<Lie>)], anchor: Anchor, fine: bool) -> Result<Tile, String> {
        let (bytes, key) = (bytes?, (id.1, id.2));
        let mut dem = heights_slowly(pack::file(&bytes, "dem.png").ok_or_else(|| format!("{pack} has no dem.png"))?, e.zmin, e.zscale, breath).await?;
        // (its edge a second time, as its neighbours have it: an old map has none)
        if let (Some(b), true) = (pack::file(&bytes, "edge.bin"), dem.w == dem.h) { let e = piedmont_world::ground::Edge::read(b, dem.w)?; edge(&mut dem, &e) }
        breath().await;
        outer::meet(&mut dem, &TileFrame { bounds: tile_bounds(id.0, id.1, id.2), anchor }, seam).await;
        let crowns = match pack::file(&bytes, "chm.png") { Some(b) => bytes_slowly(b, breath).await.ok().map(|(w, h, data)| Crowns { w, h, data }), None => None };
        Ok(Tile::of(key, dem, &TileFrame { bounds: tile_bounds(id.0, id.1, id.2), anchor }, photo, crowns, fine).await)
    }
    /// out of its heights and where they stand
    pub async fn of(key: Key, dem: Raster, at: &TileFrame, photo: Option<String>, crowns: Option<Crowns>, fine: bool) -> Tile {
        let stride = if fine { 1 } else { stride_for(dem.w, dem.h, 14_000) };
        let mut mesh = grid_slowly::<f64x2, f32x4, _>(&dem, at, stride, breath).await;
        drop(dem);
        breath().await;
        let (cols, rows) = (mesh.cols, mesh.rows);
        let at = |i: usize| [f64::from(mesh.pos[i * 3]), f64::from(mesh.pos[i * 3 + 2])];
        let (o, a, b) = (at(0), at(cols - 1), at((rows - 1) * cols));
        let per = |p: [f64; 2], n: usize| [(p[0] - o[0]) / (n - 1) as f64, (p[1] - o[1]) / (n - 1) as f64];
        let (along, down) = (per(a, cols), per(b, rows));
        wall(&mut mesh);
        hang(&mut mesh);
        breath().await;
        Tile { beds: OnceLock::new(), posts: OnceLock::new(), heads: OnceLock::new(), cars: OnceLock::new(), piers: OnceLock::new(), key, fine, mesh, photo, crowns, cols, rows, from: o, along, down }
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

/// the outermost heights are those that both neighbours have
fn edge(dem: &mut Raster, e: &piedmont_world::ground::Edge) {
    let n = dem.w;
    for i in 0..n { for (side, at) in [i, (n - 1) * n + i, i * n, i * n + n - 1].into_iter().enumerate() { dem.data[at] = (f64::from(e.on[side][i]) / 1000.0) as f32 } }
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
enum Piece { Tile(Key), Cell(Cell), Lie(Id), Index(Id) }
/// After so many calls of `stream`, sixty a second, what failed is asked for once more. After the last of them it is broken.
const AGAIN_AT: [u32; 3] = [60, 180, 420];
/// and what is broken once in so many: a network that was gone for long comes back too
const ONCE_IN: u32 = 1200;
/// what was made for the map: a tile of its bytes, or why it was not; what lies on a square kilometre; all that lies near a place; the streets round it as the traffic reads them
pub enum Ground { Tile(Job, Result<Tile, String>), Cell(Cell, bool, Result<Part, String>), Near(Arc<Plan>, Waters, Beds), Net(String, Floors, Arc<Plan>), /** where on a square there is room for a stunt */ Spots(Cell, Vec<crate::stunts::rule::Spot>), /** how far ground lies that is not the map's own */ Lie(Id, Result<Lie, String>), /** a part of the index */ Index(Id, Result<Found, String>), /** by the time its turn came nobody was near it any more: a tile, or what lies on a cell */ Left(Option<Job>, Option<Cell>) }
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
    base: Arc<Part>, up: Arc<Bridges>, /** the map one began in is in one piece, and all of it is in `base`: only others that touch it come in squares */ one: bool,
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
    /// a number that is another one when other pieces are here
    fn mark(&self, ix: &dyn Index, lo: [f64; 2], hi: [f64; 2]) -> u64 { ix.land(lo, hi).there().unwrap_or_default().iter().filter_map(|k| self.have.get(k)).fold(1, |h, p| (h ^ Arc::as_ptr(p) as usize as u64).wrapping_mul(0x100_0000_01b3)) }
    /// All pieces between two corners, if it is known which there are and they are here, and the number of the map each is of;
    /// `whole`: with everything in them; `only`: those of one map
    fn parts(&self, ix: &dyn Index, lo: [f64; 2], hi: [f64; 2], whole: bool, only: Option<i32>) -> Option<Vec<(i32, Arc<Part>)>> {
        let cells = match only.map_or_else(|| ix.land(lo, hi), |s| ix.land_of(s, lo, hi)) { Is::There(v) => v, Is::Nothing => vec![], Is::Unread => return None };
        let mut maps: BTreeSet<i32> = cells.iter().map(|k| slot_of(*k)).collect();
        maps.insert(only.unwrap_or(0));
        let base = maps.into_iter().map(|s| Some((s, if s == 0 { self.base.clone() } else { ix.guest(s)?.base.clone() })));
        base.chain(cells.iter().map(|k| Some((slot_of(*k), self.have.get(k).filter(|p| p.whole || !whole)?.clone())))).collect()
    }
}

/// pieces of several maps, each with what lies on its own tiles
async fn trimmed(own: Option<Arc<Owners>>, parts: Vec<(i32, Arc<Part>)>) -> Vec<Arc<Part>> { match own { Some(o) => o.trim(parts).await, None => parts.into_iter().map(|p| p.1).collect() } }

/// while much is on its way, all is gone through again this often, in times it is asked
const LULL: u32 = 12;

/// what a map may have beside its manifest, as text: its bridges.json, and the index of the ground round it, `OUTER`
#[derive(Clone, Copy, Default)]
pub struct Beside<'a> { pub bridges: Option<&'a str>, pub outer: Option<&'a str> }
pub const OUTER: &str = "outer/index.json";

pub struct Site {
    /// The manifest as it came, for whoever makes the map of the map, who takes it: it is as long as the map is large, and nobody keeps it.
    pub manifest: Option<String>,
    /// the roads of a map in one piece, its spine first, and the spine alone of any other: a stunt says which it joins by its number
    pub(crate) chains: Vec<Vec<[f64; 2]>>,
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
    water: Waters, /** the waves on it, how far the wind has come over the sea, and when it is, s */ pub waves: crate::waves::Waves, pub lee: Reach, pub now: f64,
    /// the same as it is drawn, but on a large map (`laid`); and whether the sea can be seen from here
    pub wet: Arc<Wet>, pub sea: bool, sea_at: Option<[f64; 2]>,
    /// `place`: how many degrees east and north the map's middle is
    pub name: String, pub bbox: [f64; 4], pub place: [f64; 2], pub plan: Arc<Plan>,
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
    /// parts of the index that could not be had, and why; nothing is under them
    pub lost: BTreeMap<Id, String>, /** those that are on their way, and their files */ coming: BTreeMap<Id, (String, f64, bool)>,
    /// the ground further off than `tiles`, for whoever draws it
    outer: Outer, pub anchor: Anchor,
    /// what one goes on over past the map's own ground
    past: Past,
    /// what failed: how often, and when it is asked for again, by `calls`
    tries: BTreeMap<Piece, (usize, u32)>, calls: u32,
    /// from where the far ground is looked at while whoever looks is on their way here: metres east and south
    pub eye: Option<[f64; 2]>,
    /// what there is, whoever says so
    index: Box<dyn Index>, /** how many tiles of the finest level the map has, and how wide the squares are it is looked over by, m */ many: usize, side: f64, files: Box<dyn Files<Ground>>, out: BTreeSet<Job>, todo: VecDeque<Ask>, here: Here, /** where each of them was when all was last gone through */ quiet: Option<Vec<Look>>, last: [f64; 2],
    /// who looks, the player first; and when the player was there, s
    looks: Vec<Look>, then: f64,
    /// tiles in reach that there was no room for when all was last gone through, and those that were let go for want of it, ever
    pub refused: usize, pub thrown: u64,
    /// somebody waits for all of it: there is time for the finest ground however fast they go
    waits: bool,
    /// the far ground as it is drawn at present, for whoever flies: the finest first (`floor`)
    pub seen: Vec<Shape>,
    /// `tiles` again, the fine ones first and with where they are: what is asked for the ground, some hundred times a picture
    flat: Vec<([f64; 2], f64, Arc<Tile>)>,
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
/// The ground that is not the map's own, as far as somebody may stand on it. `here`: how
/// it lies, none: it cannot be read; `near`: that of it which is near the player, the finest first; `own`: the map's own tiles near there that are still to come;
/// `unread`: where it is not known yet whether there are any. Coarser ground, where there is some, stands in for those.
#[derive(Default)]
struct Past { unread: Vec<([f64; 2], f64)>, /** what would not load, and why */ broken: BTreeMap<Id, String>, here: BTreeMap<Id, Option<Arc<Lie>>>, out: BTreeSet<Id>, near: Vec<([f64; 2], f64, Option<Option<Arc<Lie>>>)>, own: Vec<([f64; 2], f64)> }
/// A far tile as it is drawn: where it lies, which of its quarters are drawn (`outer::Drawn`), the squares that are left out of those, and how it lies.
pub struct Shape { pub mid: [f64; 2], pub half: f64, pub show: [bool; 4], pub cut: Vec<([f64; 2], f64)>, pub lie: Lie }
impl Shape {
    fn on(&self, x: f64, z: f64) -> bool { square(self.mid, self.half + askew(self.half), x, z) == 0.0 && self.show[usize::from(z >= self.mid[1]) * 2 + usize::from(x >= self.mid[0])] && !self.cut.iter().any(|c| square(c.0, c.1, x, z) == 0.0) }
}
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
const SHORE: f64 = 0.1;
/// how far round a place is looked for the sea, and a little, m
pub const SEEN: f64 = 1700.0;

/// the index's row for a tile that is here
fn row(ix: &dyn Index, k: Key) -> &Row { ix.at((ix.finest(), k.0, k.1)).there().expect("a tile that is here is in the index") }
/// the places within `r` of which it is not known yet whether there is ground of the finest level
fn unread(ix: &dyn Index, a: Anchor, x: f64, z: f64, r: f64) -> impl Iterator<Item = ([f64; 2], f64)> + '_ { ix.near(ix.finest(), x, z, r).into_iter().filter(|i| ix.at(*i).unread()).map(move |i| place(i, &a)).filter(move |(mid, half)| square(*mid, *half, x, z) <= r) }
fn middle(p: &crate::index::Piece) -> ([f64; 2], f64) { ([0, 1].map(|i| (p.lo[i] + p.hi[i]) / 2.0), (p.hi[0] - p.lo[0]) / 2.0) }
/// how far a place is from a square, by the longer way
pub(crate) fn square(mid: [f64; 2], half: f64, x: f64, z: f64) -> f64 { ((mid[0] - x).abs() - half).max((mid[1] - z).abs() - half).max(0.0) }

/// the roads of a manifest in the web's order: its spine, then its branches
fn chains(m: &Value) -> Vec<Vec<[f64; 2]>> {
    let line = |b: &Value| -> Vec<[f64; 2]> { b["coords"].as_array().into_iter().flatten().filter_map(|c| Some([c[0].as_f64()?, c[1].as_f64()?])).collect() };
    std::iter::once(line(&m["spine"])).chain(m["branches"].as_array().into_iter().flatten().map(line)).collect()
}

/// what lies on it is asked of the map itself
impl Deref for Site { type Target = Plan; fn deref(&self) -> &Plan { &self.plan } }
impl Site {
    /// `text` is the manifest.json of a map's `web` directory; its other files come by `files`
    pub fn read(text: String, beside: Beside, files: Box<dyn Files<Ground>>) -> Result<Site, String> { Self::read_among(text, beside, None, files) }
    /// The same with the maps that touch it, into which one comes without a stop (`joined.rs`). `around`: what its `joined::AROUND` says
    pub fn read_among(text: String, beside: Beside, around: Option<&str>, files: Box<dyn Files<Ground>>) -> Result<Site, String> {
        let m: Value = serde_json::from_str(&text).map_err(|e| format!("the manifest: {e}"))?;
        let n = |v: &Value| v.as_f64().unwrap_or(0.0);
        let (p, a) = (&m["layers"]["pyramid"], &m["frame"]["anchor"]);
        let anchor = Anchor::new(n(&a["lon"]), n(&a["lat"]), n(&a["h"]));
        if p["dir"].as_str().is_none() { return Err("this map was baked without a pyramid of tiles, which this engine needs: bake it again".into()) }
        let past: Option<Value> = beside.outer.and_then(|t| serde_json::from_str(t).ok()).filter(|o: &Value| o["scheme"] == "geo-quadtree" && o["format"] == "pack-1");
        let index = Whole::read(p, past.as_ref(), &m["vt"], &anchor);
        if index.count() == 0 { return Err("this map has no ground in its finest tiles".into()) }
        let bbox = [0, 1, 2, 3].map(|i| n(&m["bbox"][i]));
        let up = Arc::new(Bridges::read(beside.bridges, &m));
        let base = Arc::new(Part::of(&m, &up));
        let one = index.land([0.0; 2], [0.0; 2]) == Is::Nothing;
        let (many, side) = (index.count(), if one { 1000.0 } else { index.side() });
        let around: Option<Value> = around.and_then(|t| serde_json::from_str(t).ok());
        let (index, joined): (Box<dyn Index>, bool) = match around { None => (Box::new(index), false), Some(v) => match Joined::new(index, &v, m["slug"].as_str().unwrap_or(""), anchor) { Ok(j) => (Box::new(j), true), Err(w) => (Box::new(w), false) } };
        let cells = (!one || joined).then(|| Cells { base: base.clone(), up: up.clone(), one, have: BTreeMap::new(), out: BTreeSet::new(), near: None, making: false, laid: false, net: None, netting: false });
        let wet = Arc::new(Wet::read(&m["water"]));
        let plan = Arc::new(Plan::of(vec![base]));
        Ok(Site { waves: Default::default(), lee: Reach::default(), now: 0.0, water: Waters::of(&wet), beds: Beds::of(&wet, &plan), doors: Doors::default(), wet, sea: false, sea_at: None, name: m["slug"].as_str().unwrap_or("map").into(), bbox, place: [n(&a["lon"]), n(&a["lat"])], plan, network: network_of(&m), chains: chains(&m), manifest: Some(text), papers: vec![], night: None, green: None, bare: Arc::default(), ramps: Arc::default(), spots: vec![], tiles: BTreeMap::new(), drawn: BTreeMap::new(), broken: BTreeMap::new(), lost: BTreeMap::new(), coming: BTreeMap::new(), tries: BTreeMap::new(), calls: 0, eye: None, outer: Outer::default(), anchor, past: Past::default(), files, out: BTreeSet::new(), todo: VecDeque::new(), here: Here::default(), quiet: None, last: [0.0; 2], looks: vec![Look::default()], then: 0.0, refused: 0, thrown: 0, waits: false, seen: vec![], changes: 0, flat: vec![], dirty: false, asked: 0, budget: Budget::default(), scale: Scale::default(), cells, fresh: None, built: None, wide: None, reach: FAR, many, side, index })
    }
    /// A world in tiles (docs/dev/world-format.md): `root` is its world.json, all else comes by `files`. `at`: where somebody
    /// begins, degrees east and north, or else at the first of its starts. So far only its ground is read.
    pub fn world(root: &[u8], at: Option<[f64; 2]>, files: Box<dyn Files<Ground>>) -> Result<Site, String> {
        let r = piedmont_world::root::Root::read(root, &[piedmont_world::root::DRAFT]).map_err(|e| format!("world.json: {e}"))?;
        let first = &r.json["starts"][0];
        let at = at.or_else(|| Some([first["lon"].as_f64()?, first["lat"].as_f64()?])).filter(|a| a[0].abs() <= 180.0 && a[1].abs() < 89.0).ok_or("world.json: it does not say where one starts")?;
        let [lon, lat] = crate::blocks::origin(at);
        // (as an old map that has nothing on it, with the index of a world)
        let bare = serde_json::json!({ "slug": "world", "bbox": [-1e9, -1e9, 1e9, 1e9], "frame": { "anchor": { "lon": lon, "lat": lat, "h": 0 } }, "layers": { "pyramid": { "dir": "", "list": [{ "z": 14, "x": 0, "y": 0, "dem": {} }] } } });
        let mut s = Site::read(bare.to_string(), Beside::default(), files)?;
        s.manifest = None;
        s.index = Box::new(crate::blocks::Blocks::new(r.tiles, s.anchor));
        Ok(s)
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
    pub fn come(&self, x: f64, z: f64) -> [usize; 2] { let more = self.unread(x, z, FINE).count(); self.off(x, z, FINE).fold([0, more], |[a, b], (k, _)| [a + usize::from(self.tiles.get(&k).is_some_and(|t| t.fine)), b + 1]) }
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
    pub fn count(&self) -> usize { self.many }
    /// why pieces of the ground are missing, the map's own and what is past it
    pub fn lacks(&self) -> impl Iterator<Item = &String> { self.broken.values().chain(self.past.broken.values()) }
    /// the finest level of the ground
    pub fn finest(&self) -> u32 { self.index.finest() }
    /// The far ground that is wanted by all who look, what matters most first, and how soon each is, m; none: it is what it was.
    pub fn far_wanted(&mut self, by: &[Look]) -> Option<Vec<(Id, f64)>> { self.outer.wanted(&*self.index, by) }
    /// somebody new draws the far ground, who has nothing of it yet
    pub fn far_forget(&mut self) { self.outer.forget() }
    /// how one of its tiles lies, and the names of its ground and its photograph
    pub fn far_tile(&self, id: Id) -> Option<(Row, String, Option<String>)> { let (r, (pack, photo)) = (self.index.at(id).there()?, self.index.files(id)?); Some((r.clone(), pack, photo)) }
    /// all of them that a tile of the finest level lies on, the finest first
    pub fn far_above(&self, k: Key) -> impl Iterator<Item = Id> + '_ { outer::above(&*self.index, k) }
    /// which quarters of which of them are drawn (`Outer::shown`)
    pub fn far_shown(&self, have: &BTreeSet<Id>, near: &BTreeSet<Key>) -> Shown { self.outer.shown(self.finest(), have, near) }
    fn row(&self, k: Key) -> &Row { row(&*self.index, k) }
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
        // (where it is not known yet which squares there are one is missing at least)
        let squares = self.index.land(lo, hi);
        let unread = usize::from(squares.unread());
        let squares = squares.there().unwrap_or_default();
        let missing = unread + squares.iter().filter(|k| !c.have.contains_key(k)).count();
        let made = missing == 0 && !c.netting && self.wide.is_some() && c.net.is_some_and(|(p, n)| (p[0] - x).long(p[1] - z) <= STREETS / 3.0 && { let (lo, hi) = round(p); n == c.mark(&*self.index, lo, hi) });
        Streets { missing, made, failed: squares.iter().any(|k| self.broken.contains_key(&(k.0 as u32, k.1 as u32))) }
    }
    /// The roads and the buildings there are to choose places from: all of them on a map in one piece, and on any other
    /// those within `r` of a place that have been read by now. A road that is in several squares is given once.
    pub fn round_about(&self, x: f64, z: f64, r: f64) -> (Vec<Arc<Road>>, Vec<Arc<Building>>) {
        let Some(c) = &self.cells else { return (self.roads.iter().filter(|r| !r.link).cloned().collect(), self.buildings.clone()) };
        let (lo, hi) = ([x - r, z - r], [x + r, z + r]);
        let on = |p: &[f64; 2]| (0..2).all(|i| p[i] >= lo[i] && p[i] <= hi[i]);
        let own = self.index.owners();
        let mine = |s: i32, p: &[f64; 2]| own.as_ref().is_none_or(|o| o.of(p[0], p[1]).is_none_or(|o| o == s));
        let parts: Vec<_> = std::iter::once((0, &c.base)).chain(self.index.land(lo, hi).there().unwrap_or_default().iter().filter_map(|k| Some((slot_of(*k), c.have.get(k)?)))).collect();
        let mut seen = std::collections::HashSet::new();
        let roads = parts.iter().flat_map(|(s, p)| p.roads.iter().map(move |r| (*s, r))).filter(|(s, r)| r.line.iter().any(|p| on(p) && mine(*s, p))).map(|r| r.1).filter(|r| seen.insert((r.id.as_str(), r.mark(), r.line.len()))).cloned().collect();
        (roads, parts.iter().flat_map(|(s, p)| p.buildings.iter().map(move |b| (*s, b))).filter(|(s, b)| on(&b.mid) && mine(*s, &b.mid)).map(|b| b.1.clone()).collect())
    }
    /// what lies on a tile and round it, for whoever builds it; none: it is still being read
    pub fn laid(&self, k: Key) -> Option<(Vec<Arc<Part>>, [f64; 2], [f64; 2])> {
        let (c, fine) = (self.cells.as_ref()?, self.tiles.get(&k)?.fine);
        let (lo, hi) = Self::round(self.row(k));
        // (of the map whose tile it is, and of no other: that has the same streets again, some centimetres off)
        Some((c.parts(&*self.index, lo, hi, fine, Some(self.index.slot(k)))?.into_iter().map(|p| p.1).collect(), lo, hi))
    }
    fn round(e: &Row) -> ([f64; 2], [f64; 2]) { ([0, 1].map(|i| e.mid[i] - e.half - ROUND), [0, 1].map(|i| e.mid[i] + e.half + ROUND)) }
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
            let w = self.scale.of((*k, self.close(self.row(*k)) < FINE || self.tiles.get(k).is_some_and(|t| t.fine)));
            for i in 0..2 { sum[i] += w[i] as f64 + [more, 0.0][i] }
            if *d >= FINE + SLACK && (sum[0] > most[0] || sum[1] > most[1]) { return *d }
        }
        f64::INFINITY
    }
    /// tiles asked for and not here yet
    pub fn waiting(&self) -> usize { self.abreast() + self.todo.len() + self.coming.len() }
    fn abreast(&self) -> usize { self.out.len() + self.past.out.len() + self.cells.as_ref().map_or(0, |c| c.out.len()) }
    /// m: how soon a tile is wanted by whoever looks (`Look::soon`); and whether, some time later, that place has been left for good
    pub fn far(&self, k: Key) -> (f64, impl Fn() -> bool + Send + use<>) {
        let (d, m) = self.index.at((self.finest(), k.0, k.1)).there().map_or((0.0, None), |e| (self.soon(e), Some((e.mid, e.half))));
        let left = m.map(|(mid, half)| self.here.left(mid, half));
        (d, move || left.as_ref().is_some_and(|l| l()))
    }
    /// the tiles there are, those that are wanted soonest first
    pub fn nearest(&self) -> Vec<&Arc<Tile>> {
        let mut v: Vec<_> = self.tiles.iter().map(|(k, t)| (self.soon(self.row(*k)), t)).collect();
        v.sort_by(|a, b| a.0.total_cmp(&b.0));
        v.into_iter().map(|t| t.1).collect()
    }
    /// the pieces of ground the map has within `r`, here or not, and how far off each is
    pub fn off(&self, x: f64, z: f64, r: f64) -> impl Iterator<Item = (Key, f64)> + '_ { self.about(x, z, r).map(move |(k, e)| (k, Self::away(e, x, z))).filter(move |o| o.1 < r && !self.broken.contains_key(&o.0)) }
    pub fn within_reach(&self, x: f64, z: f64, r: f64) -> impl Iterator<Item = &Arc<Tile>> { self.tiles.iter().filter(move |(k, _)| Self::away(self.row(**k), x, z) < r).map(|t| t.1) }
    /// is all the ground here that there is to be within `r`, as far as there is room for it?
    pub fn there(&self, x: f64, z: f64, r: f64) -> bool { self.come_to(x, z, r.min(self.reach)) }
    /// is it here within `r`, and has the sea been looked for since it came?
    pub fn known(&self, x: f64, z: f64, r: f64) -> bool { !self.dirty && self.there(x, z, r) }
    /// the ground one stands on, and what of it is ahead within `r`; `way`: where one looks
    pub fn ahead(&self, x: f64, z: f64, way: [f64; 2], r: f64) -> impl Iterator<Item = Key> + '_ {
        self.about(x, z, r.max(60.0)).filter(move |(_, e)| { let d = Self::away(e, x, z); d < 60.0 || d < r && (e.mid[0] - x) * way[0] + (e.mid[1] - z) * way[1] > -e.half * 0.7 }).map(|(k, _)| k).filter(|k| !self.broken.contains_key(k))
    }
    /// what the map has near a place, here or not, and a little more
    fn about(&self, x: f64, z: f64, r: f64) -> impl Iterator<Item = (Key, &Row)> { self.index.near(self.finest(), x, z, r).into_iter().filter_map(|i| Some(((i.1, i.2), self.index.at(i).there()?))) }
    /// where it is not known yet, within `r`, what the map has
    fn unread(&self, x: f64, z: f64, r: f64) -> impl Iterator<Item = ([f64; 2], f64)> + '_ { unread(&*self.index, self.anchor, x, z, r) }
    /// is all of the map's own that there is to be within `r` here, and known what that is?
    fn come_to(&self, x: f64, z: f64, r: f64) -> bool {
        self.index.near(self.finest(), x, z, r).into_iter().all(|i| match self.index.at(i) {
            Is::There(e) => Self::away(e, x, z) >= r || self.tiles.contains_key(&(i.1, i.2)) || self.broken.contains_key(&(i.1, i.2)),
            Is::Nothing => true,
            Is::Unread => { let (mid, half) = place(i, &self.anchor); square(mid, half, x, z) >= r }
        })
    }
    /// the same of the ground past the map's own, the finest first
    fn beyond(&self, x: f64, z: f64, r: f64) -> impl Iterator<Item = (Id, &Row)> { open(&*self.index, x, z, r).filter_map(|i| Some((i, self.index.at(i).there()?))) }
    /// is all the ground here that one could drive on in the next seconds?
    pub fn near(&self, x: f64, z: f64) -> bool { self.cells.as_ref().is_none_or(|c| c.laid && c.near.is_some_and(|(a, _)| (a[0] - x).long(a[1] - z) < AGAIN)) && self.come_to(x, z, FINE) && self.beyond(x, z, FINE).all(|(i, t)| self.past.here.contains_key(&i) || square(t.mid, t.half, x, z) >= FINE) }
    /// is the ground there as fine as it gets?
    pub fn fine(&self, x: f64, z: f64) -> bool { self.flat.iter().take_while(|t| t.2.fine).any(|t| (t.0[0] - x).abs() <= t.1 && (t.0[1] - z).abs() <= t.1) }
    /// m: how wide the squares are the map is looked over by
    pub fn square(&self) -> f64 { self.side }
    /// Has a square looked over for places there is room for a stunt at; false: what lies on it has not been read yet, or nothing does.
    pub fn look_over(&mut self, k: Cell) -> bool {
        let s = self.square();
        let (lo, hi) = ([f64::from(k.0) * s, -f64::from(k.1 + 1) * s], [f64::from(k.0 + 1) * s, -f64::from(k.1) * s]);
        // (what is a hair inside is on no other)
        let parts = match &self.cells { Some(c) if !c.one && !self.index.land_of(0, lo.map(|v| v + 0.01), hi.map(|v| v - 0.01)).there().is_some_and(|v| v.contains(&k)) => return false, Some(c) => match c.parts(&*self.index, lo.map(|v| v + 0.01), hi.map(|v| v - 0.01), true, Some(0)) { Some(p) => Some(p.into_iter().map(|p| p.1).collect::<Vec<_>>()), None => return false }, None => None };
        let (whole, edge) = (self.plan.clone(), self.bbox);
        self.files.want(Work::new(None, move |_| async move {
            crate::files::doing("stunts");
            let plan = match parts { Some(p) => Arc::new(Plan::join(&p, lo, hi).await), None => whole };
            // (roads go on past the edge of the map, and nothing is put up there)
            let (lo, hi) = ([lo[0].max(edge[0]), lo[1].max(-edge[3])], [hi[0].min(edge[2]), hi[1].min(-edge[1])]);
            Ground::Spots(k, crate::stunts::rule::spots(&plan, lo, hi, Default::default()).await)
        }).off(FAR));
        true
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
    fn away(e: &Row, x: f64, z: f64) -> f64 { square(e.mid, e.half, x, z) }
    /// how soon anybody wants it, and anybody who has a use for the finest
    fn soon(&self, e: &Row) -> f64 { self.looks.iter().map(|l| l.soon(e.mid, e.half)).fold(f64::INFINITY, f64::min) }
    fn close(&self, e: &Row) -> f64 { self.looks.iter().filter(|l| self.waits || l.speed() < FAST).map(|l| l.soon(e.mid, e.half)).fold(f64::INFINITY, f64::min) }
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
        // (what is more known of the index may be more to draw, near and far)
        if self.index.seek(&by.iter().flat_map(Look::places).chain(self.eye).collect::<Vec<_>>()) {
            self.dirty = true;
            self.outer.anew();
            let (ix, n) = (&*self.index, self.tiles.len());
            // (a tile of which the index says no more is gone with it)
            self.tiles.retain(|k, _| ix.at((ix.finest(), k.0, k.1)).there().is_some());
            if self.tiles.len() != n { changed = true; self.flatten() }
        }
        for (id, file, d) in self.index.asks() { self.coming.insert(id, (file, d, false)); }
        self.ask_index();
        if self.cells.is_some() { self.lay(x, z) }
        // nothing has come and nobody has gone anywhere; or a little has come, and more is about to
        self.asked += 1;
        let far = self.quiet.as_ref().filter(|q| q.len() == by.len()).map(|q| q.iter().zip(by).map(|(a, b)| (0..2).map(|i| (a.at[i] - b.at[i]).abs().max((a.vel[i] - b.vel[i]).abs() / 4.0)).fold(0.0, f64::max)).fold(0.0, f64::max));
        if far.is_some_and(|far| far < 4.0 && !self.dirty || far < 32.0 && self.asked < LULL && self.waiting() > 3) { self.feed(); return changed }
        if self.dirty { self.sea_at = None }
        self.look_for_sea(x, z);
        (self.quiet, self.last, self.dirty, self.asked) = (Some(by.to_vec()), [x, z], false, 0);
        let near: BTreeSet<Id> = by.iter().flat_map(Look::places).flat_map(|p| self.index.near(self.finest(), p[0], p[1], FAR + SLACK)).collect();
        let mut order: Vec<(f64, Key)> = near.into_iter().filter_map(|i| Some((self.soon(self.index.at(i).there()?), (i.1, i.2)))).filter(|o| o.0 < FAR + SLACK).collect();
        order.sort_by(|a, b| a.0.total_cmp(&b.0));
        // (more is kept than is asked for, so that nothing at the edge comes and goes)
        let (keep, reach) = (self.within(&order, 1.0).min(FAR + SLACK), self.within(&order, 0.88).min(FAR));
        self.reach = reach;
        self.refused = order.iter().filter(|o| o.0 >= reach && o.0 < FAR).count();
        let gone: Vec<(Key, f64)> = self.tiles.keys().map(|k| (*k, self.soon(self.row(*k)))).filter(|o| o.1 >= keep).collect();
        self.thrown += gone.iter().filter(|o| o.1 < FAR).count() as u64;
        changed |= !gone.is_empty();
        for (k, _) in gone { self.tiles.remove(&k); }
        if self.flat.len() != self.tiles.len() { self.flatten() }
        let mut todo: Vec<Ask> = order.iter().filter_map(|&(d, ref k)| {
            let have = self.tiles.get(k).map(|t| t.fine);
            let near = self.close(self.row(*k));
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
    /// Asks for the parts of the index that are wanted: they are small, and all else waits for them.
    fn ask_index(&mut self) {
        let ready: Vec<Id> = self.coming.iter().filter(|(id, c)| !c.2 && !self.rests(Piece::Index(**id))).map(|c| *c.0).collect();
        for id in ready {
            let Some(c) = self.coming.get_mut(&id) else { continue };
            c.2 = true;
            let way = self.index.reads(id);
            self.files.want(Work::new(Some(c.0.clone()), move |b| async move {
                crate::files::doing("index");
                Ground::Index(id, match (b, way) { (Err(e), _) => Err(e), (Ok(b), None) => piedmont_world::block::Block::read(b, id).map(Found::Block), (Ok(b), Some(w)) => crate::joined::Land::read(b, w).await.map(|l| Found::Map(Box::new(l))) })
            }).off(c.1));
        }
    }
    /// what somebody else has fetched for it
    #[cfg(test)]
    pub(crate) fn arrive(&mut self, g: Ground) { self.dirty |= self.take(g) }
    /// Asks for the next of what is wanted, as far as there is room.
    fn feed(&mut self) {
        while self.abreast() < ABREAST {
            let Some(a) = self.todo.pop_front() else { return };
            match a {
                Ask::Tile(job, d) => {
                    let (id, anchor) = ((self.index.finest(), job.0.0, job.0.1), self.anchor);
                    let (Some(e), Some(names)) = (self.index.at(id).there().cloned(), self.index.files(id)) else { continue };
                    let left = self.here.left(e.mid, e.half);
                    let seam: Vec<_> = seam(&*self.index, job.0).unwrap_or_default().iter().filter_map(|(d, i)| Some((*d, self.past.here.get(i)?.clone()?))).collect();
                    self.out.insert(job);
                    let gone = self.here.left(e.mid, e.half);
                    self.files.want(Work::new(Some(names.0.clone()), move |b| async move { if left() { return Ground::Left(Some(job), None) } Ground::Tile(job, Tile::read(b, id, &e, names, &seam, anchor, job.1).await) }).off(d).unless(gone));
                }
                Ask::Lie(id, d) => {
                    let (Some((t, pack, _)), anchor) = (self.far_tile(id), self.anchor) else { continue };
                    self.past.out.insert(id);
                    self.files.want(Work::new(Some(pack), move |b| async move { crate::files::doing("ground past the map"); Ground::Lie(id, Lie::read(b, id, &t, &anchor).await) }).off(d));
                }
                Ask::Cell(k, whole, d) => {
                    let Some(c) = &mut self.cells else { return };
                    let (up, way) = match (slot_of(k), self.index.guest(slot_of(k))) { (0, _) => (c.up.clone(), None), (_, Some(l)) => (l.up.clone(), Some(l.way.clone())), _ => continue };
                    c.out.insert(k);
                    let p = self.index.piece(k);
                    let (mid, half) = middle(&p);
                    let (left, gone) = (self.here.left(mid, half), self.here.left(mid, half));
                    self.files.want(Work::new(Some(p.file), move |b| async move { if left() { return Ground::Left(None, Some(k)) } crate::files::doing("pieces"); let r = match b { Ok(b) => Part::read_of(&b, whole, &up, way.as_deref()).await, Err(e) => Err(e) }; Ground::Cell(k, whole, r) }).off(d).unless(gone));
                }
            }
        }
    }
    /// Which of the ground past the map's own is near, and what of it is to be asked for.
    fn go_on(&mut self, order: &[(f64, Key)], todo: &mut Vec<Ask>) {
        let Site { past: p, index, anchor, tiles, broken, tries, calls, looks, .. } = self;
        let ix = &**index;
        let lies = |i: Id| ix.at(i).there();
        // (a tile at the edge of the map waits for what lies past it: it is made to meet that)
        let mut first: BTreeMap<Id, f64> = BTreeMap::new();
        todo.retain(|a| { let Ask::Tile((k, _), d) = a else { return true }; let Some(seam) = seam(ix, *k) else { return false }; let mut all = true; for (_, i) in &seam { if !p.here.contains_key(i) { all = false; let o = first.entry(*i).or_insert(*d); *o = o.min(*d) } } all });
        let soon = |mid: [f64; 2], half: f64| looks.iter().map(|l| l.soon(mid, half)).fold(f64::INFINITY, f64::min);
        let places: Vec<[f64; 2]> = looks.iter().flat_map(Look::places).collect();
        let round: BTreeSet<(std::cmp::Reverse<u32>, Id)> = places.iter().flat_map(|q| open(ix, q[0], q[1], ON)).map(|i| (std::cmp::Reverse(i.0), i)).collect();
        let near: Vec<(Id, f64)> = round.into_iter().filter_map(|(_, i)| { let t = lies(i)?; Some((i, soon(t.mid, t.half))) }).filter(|o| o.1 < ON).collect();
        p.here.retain(|i, _| lies(*i).is_some_and(|t| soon(t.mid, t.half) < FAR * 1.3));
        p.near = near.iter().filter_map(|(i, _)| { let t = lies(*i)?; Some((t.mid, t.half, p.here.get(i).cloned())) }).collect();
        p.unread = places.iter().flat_map(|q| unread(ix, *anchor, q[0], q[1], ON)).collect();
        p.own = order.iter().filter(|(d, k)| *d < ON && !tiles.contains_key(k) && !broken.contains_key(k)).map(|(_, k)| { let e = row(ix, *k); (e.mid, e.half) }).collect();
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
        if self.past.unread.iter().any(|o| on(o.0, o.1)) { return Under::Coming }
        Under::Nothing
    }
    /// is there any ground at a place, the map's own or past it, here or not?
    pub fn land(&self, x: f64, z: f64) -> bool { let on = |mid: [f64; 2], half: f64| square(mid, half + askew(half), x, z) == 0.0; self.index.near(self.finest(), x, z, 0.0).into_iter().any(|i| match self.index.at(i) { Is::There(e) => on(e.mid, e.half) && !self.broken.contains_key(&(i.1, i.2)), Is::Nothing => false, Is::Unread => { let (mid, half) = place(i, &self.anchor); on(mid, half) } }) || self.beyond(x, z, 0.0).any(|(i, t)| on(t.mid, t.half) && !matches!(self.past.here.get(&i), Some(None))) }
    /// Is there nothing under a place, and nothing on its way? One can fly on for ever over it, and only fall into it.
    pub fn nothing(&self, x: f64, z: f64) -> bool { self.bare(x, z).is_none() && matches!(self.beneath(x, z), Under::Nothing) }
    /// What is to be asked for of what lies on the ground there is to be, as far off as the nearest tile that wants it; lets go of what lies on none.
    fn pieces_for(&mut self, order: &[(f64, Key)], reach: f64, todo: &mut Vec<Ask>) {
        let Some(c) = &mut self.cells else { return };
        let (mut want, mut list) = (BTreeMap::new(), vec![]);
        for (d, k) in order.iter().filter(|o| o.0 < reach || self.tiles.contains_key(&o.1)) {
            let e = row(&*self.index, *k);
            let whole = self.looks.iter().any(|l| (self.waits || l.speed() < FAST) && l.soon(e.mid, e.half) < FINE) || self.tiles.get(k).is_some_and(|t| t.fine);
            let (lo, hi) = Self::round(e);
            for cell in self.index.land_of(self.index.slot(*k), lo, hi).there().unwrap_or_default() { let w = want.entry(cell).or_insert_with(|| { list.push((cell, *d)); false }); *w |= whole }
        }
        c.have.retain(|k, _| want.contains_key(k));
        for (k, d) in list {
            let whole = want[&k] || self.broken.contains_key(&(k.0 as u32, k.1 as u32));
            if self.tries.get(&Piece::Cell(k)).is_some_and(|t| t.1 > self.calls) || c.out.contains(&k) || c.have.get(&k).is_some_and(|p| p.whole || !whole) && !self.tries.contains_key(&Piece::Cell(k)) { continue }
            // (before the tile, which is of no use without it)
            // and before everything what the plan of this place is made of: it says where a road is and a wall
            let (mid, half) = middle(&self.index.piece(k));
            let own = self.here.off(mid, half);
            todo.push(Ask::Cell(k, whole, if own < NEAR { 0.0 } else { (d - 1.0).max(0.0) }));
        }
    }
    /// `plan` and the traffic's streets, made again when the player has gone some way or more has been read
    fn lay(&mut self, x: f64, z: f64) {
        let Some(c) = &mut self.cells else { return };
        let ix = &*self.index;
        // (which pieces they were is asked for the place they were made for)
        let round = |[x, z]: [f64; 2], r: f64| ([x - r, z - r], [x + r, z + r]);
        let stale = |c: &Cells, was: Option<([f64; 2], u64)>, r: f64, far: f64| was.is_none_or(|(p, n)| (p[0] - x).long(p[1] - z) > far || { let (lo, hi) = round(p, r); n != c.mark(ix, lo, hi) });
        if !c.making && stale(c, c.near, NEAR, AGAIN) {
            let (lo, hi) = round([x, z], NEAR);
            if let Some(parts) = c.parts(ix, lo, hi, true, None) {
                let own = ix.owners();
                (c.making, c.near) = (true, Some(([x, z], c.mark(ix, lo, hi))));
                self.files.want(Work::new(None, move |_| async move {
                    let parts = trimmed(own, parts).await;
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
        if !c.netting && stale(c, c.net, STREETS, STREETS / 3.0) {
            let (lo, hi) = round([x, z], STREETS);
            if let Some(parts) = c.parts(ix, lo, hi, false, None) {
                let own = ix.owners();
                (c.netting, c.net) = (true, Some(([x, z], c.mark(ix, lo, hi))));
                self.files.want(Work::new(None, move |_| async move {
                    let parts = trimmed(own, parts).await;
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
            Ground::Index(i, r) => if r.is_ok() { self.tries.remove(&Piece::Index(*i)); } else if self.again(Piece::Index(*i)) { if let Some(c) = self.coming.get_mut(i) { c.2 = false } return false },
            _ => {}
        }
        let (job, r) = match (g, &mut self.cells) {
            (Ground::Tile(job, r), _) => (job, r),
            (Ground::Cell(k, whole, r), Some(c)) => {
                c.out.remove(&k);
                if r.is_err() && c.have.get(&k).is_some_and(|p| p.whole) { return false }
                // (one that cannot be read is empty until it can be)
                let p = r.unwrap_or_else(|e| { self.broken.insert((k.0 as u32, k.1 as u32), e); Part { whole: true, ..Part::default() } });
                if whole || !c.have.get(&k).is_some_and(|p| p.whole) { c.have.insert(k, Arc::new(p)); }
                return true;
            }
            (Ground::Near(p, w, b), Some(c)) => { (c.making, c.laid) = (false, true); (self.plan, self.water, self.beds) = (p, w, b); return true }
            (Ground::Index(i, b), _) => { self.coming.remove(&i); if let Err(e) = &b { self.lost.insert(i, e.clone()); } self.index.take(i, b); self.dirty = true; return false }
            (Ground::Spots(k, s), _) => { self.spots.push((k, s)); return false }
            (Ground::Left(t, k), c) => { if let Some(t) = t { self.out.remove(&t); } if let (Some(c), Some(k)) = (c, k) { c.out.remove(&k); } self.dirty = true; return false }
            (Ground::Lie(i, l), _) => { self.past.out.remove(&i); if let Err(e) = &l { self.past.broken.insert(i, format!("past the map: {e}")); } self.past.here.insert(i, l.ok().map(Arc::new)); self.changes += 1; self.near_again(); return true }
            (Ground::Net(t, f, w), Some(c)) => { c.netting = false; (self.fresh, self.built, self.wide) = (Some(t), Some(f), Some(w)); return false }
            _ => return false,
        };
        self.out.remove(&job);
        match r {
            Ok(t) => { let [_, card] = self.scale.of(job); self.scale.put(job, [t.weight(), card]); self.tiles.insert(job.0, Arc::new(t)); self.flatten(); self.changes += 1; true }
            Err(e) => { self.broken.insert(job.0, e); self.dirty = true; false }
        }
    }
    /// waits for everything that was asked for, where one can wait
    pub fn settle(&mut self, x: f64, z: f64) { self.waits = true; self.wait_for(x, z); self.waits = false }
    fn wait_for(&mut self, x: f64, z: f64) {
        self.asked = LULL;
        self.stream(x, z);
        loop {
            while self.waiting() > 0 || self.cells.as_ref().is_some_and(|c| c.making || c.netting) { self.feed(); if self.coming.values().any(|c| !c.2) { for (p, t) in &mut self.tries { if matches!(p, Piece::Index(_)) { t.1 = 0 } } self.ask_index() } let Some(g) = self.files.arrived(true) else { return }; self.take(g); }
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
    /// which of several maps a place is on, 0 being the one that was begun in (`joined.rs`); none: on none of them, or there is but one
    pub fn map_of(&self, x: f64, z: f64) -> Option<i32> { self.index.owners()?.of(x, z) }
    /// is the map's own ground there, and here?
    pub fn own(&self, x: f64, z: f64) -> bool { self.bare(x, z).is_some() }
    /// How high the far ground is where it is drawn at a place. What lies there may be on its way still, or be here and finer than what is drawn, or its picture may be missing yet.
    pub fn floor(&self, x: f64, z: f64) -> Option<f64> { self.seen.iter().filter(|s| s.on(x, z)).find_map(|s| s.lie.height(x, z)) }
    /// the map's own, without its streams
    fn bare(&self, x: f64, z: f64) -> Option<f64> {
        // the fine tiles first: where a coarse one overlaps, the fine one is what is drawn
        let fines = self.flat.partition_point(|t| t.2.fine);
        let find = |fine: bool, edge: f64| if fine { &self.flat[..fines] } else { &self.flat[fines..] }.iter().filter(|(mid, half, _)| (mid[0] - x).abs() <= half + 40.0 && (mid[1] - z).abs() <= half + 40.0).find_map(|(_, _, t)| t.near(x, z, edge));
        // Two tiles do not quite meet: there is a crack of some centimetres, and it is as high as the tile beside it.
        find(true, 1e-3).or_else(|| find(false, 1e-3)).or_else(|| find(true, 0.5)).or_else(|| find(false, 0.5))
    }
    /// what has come of the ground past the map is stood on at once
    fn near_again(&mut self) { let Site { past: p, index, .. } = self; for (mid, half, lie) in &mut p.near { if lie.is_none() { *lie = p.here.iter().find(|(i, _)| index.at(**i).there().is_some_and(|t| t.mid == *mid && t.half == *half)).map(|(_, l)| l.clone()) } } }
    fn flatten(&mut self) {
        self.flat = self.tiles.iter().map(|(k, t)| { let e = self.row(*k); (e.mid, e.half, t.clone()) }).collect();
        self.flat.sort_by_key(|t| !t.2.fine);
    }
    /// the road of the tunnel that whoever is that high is in
    pub fn under(&self, x: f64, z: f64, from: f64) -> Option<f64> { if self.decks.mouths.is_empty() { None } else { self.decks.below(x, z, from, self.ground(x, z)?) } }
    /// What is underfoot for whoever is that high: the highest deck that is not above them, or else the ground.
    pub fn level(&self, x: f64, z: f64, from: f64) -> Option<f64> { if let Some(y) = self.under(x, z, from) { return Some(y) } let (a, b) = (self.ground(x, z), self.decks.under(x, z, from)); match (a, b) { (Some(a), Some(b)) => Some(a.max(b)), (a, b) => a.or(b) } }
    pub fn water(&self, x: f64, z: f64) -> Option<crate::modes::Water> {
        let lake = self.water.at(x, -z);
        let top = fall(x, z) + SEA;
        // (a tidal river lies in the map as low as it was on the day of the survey: where the sea is over it, it is the sea)
        lake.filter(|w| !self.sea || w.y > top).or_else(|| {
            if !self.sea { return None }
            // (where there is no ground at all the sea goes on)
            let deep = match self.ground(x, z) { Some(g) => g < top - SHORE && !self.decks.dry.iter().any(|d| d.off(x, z) < 0.0), None => self.nothing(x, z) };
            deep.then_some(crate::modes::Water { y: top, depth: 3.0, under: false }).or(lake)
        })
    }
    /// how far the wind has blown over the water at a place, m; none: it runs, or there is none
    pub fn fetch(&self, x: f64, z: f64) -> Option<f64> {
        let top = fall(x, z) + SEA;
        match self.water.wide(x, -z) { Some((y, f)) if !self.sea || y > top => Some(f), Some(_) => Some(self.lee.at(x, z)[0]), None => (self.sea && self.water(x, z).is_some_and(|w| w.y == top)).then(|| self.lee.at(x, z)[0]) }
    }
    /// looks a little farther over the sea; `all`: as far as it goes
    pub fn reach_out(&mut self, eye: [f64; 2], all: bool) {
        if !self.sea { return }
        let mut r = std::mem::take(&mut self.lee);
        r.tick(eye, self.waves.way, self.tiles.len(), all, |x, z| self.ground(x, z).map(|g| g < fall(x, z) + SEA - SHORE).or_else(|| self.nothing(x, z).then_some(true)));
        self.lee = r;
    }
    /// how much higher than at rest the water stands there now: the waves that are drawn
    pub fn wave(&self, x: f64, z: f64) -> Option<f64> { self.fetch(x, z).map(|f| self.waves.height(x, z, f, self.now) * if self.sea { { let q = (self.lee.at(x, z)[1] / 40.0).min(1.0); q * q * (3.0 - 2.0 * q) } } else { 1.0 }) }
    /// the way the water runs at a place, x and z, if it does; and how high the waves on it are, 0 to 1
    pub fn runs(&self, x: f64, z: f64) -> (Option<[f64; 2]>, f64) { let f = self.water.runs(x, -z).map(|f| [f[0], -f[1]]); (f, if f.is_none() && self.water.at(x, -z).is_none() { 0.8 } else { 0.0 }) }
    /// is it known by now whether trees stand there?
    pub fn woods_known(&self, x: f64, z: f64) -> bool { self.tiles.values().any(|t| t.fine && t.crowns.is_some() && t.over(x, z).is_some()) }
    /// 0 to 1: how much of the ground within `r` of a place is under trees, as far as that is known
    pub fn wooded(&self, x: f64, z: f64, r: f64) -> f64 {
        let under = |x: f64, z: f64| self.tiles.values().filter(|t| t.fine).find_map(|t| t.crowns.as_ref().zip(t.over(x, z))).is_some_and(|(c, [u, v])| c.at(u, v) > 3.0);
        let n = (0..9).filter(|i| { let (a, d) = (f64::from(*i) * 2.4, r * (f64::from(*i) / 9.0).sqrt()); under(x + a.cos() * d, z + a.sin() * d) }).count();
        n as f64 / 9.0
    }
    /// Is there sea near here? Ground under its line within a mile, at three places at least: one pit is not a coast (world/water.ts seaVisible, but all round).
    fn look_for_sea(&mut self, x: f64, z: f64) {
        if self.sea_at.is_some_and(|a| (a[0] - x).long(a[1] - z) < 25.0) { return }
        self.sea_at = Some([x, z]);
        let wet = |r: f64, n: usize| (0..n).filter(|k| { let a = *k as f64 / n as f64 * std::f64::consts::TAU; let p = [x + a.cos() * r, z + a.sin() * r]; self.ground(p[0], p[1]).is_some_and(|g| g < fall(p[0], p[1]) + SEA - SHORE) }).count();
        self.sea = wet(0.0, 1) + wet(400.0, 8) + wet(800.0, 12) + wet(SEEN - 100.0, 16) >= 3;
    }
}


#[cfg(test)]
mod answers {
    use super::*;
    use crate::index::tests::Late;
    use std::{cell::RefCell, rc::Rc};
    /// a picture of one colour as a PNG, whose heights are all the lowest there is
    fn png(side: u32) -> Vec<u8> {
        let crc = |b: &[u8]| !b.iter().fold(!0u32, |c, b| (0..8).fold(c ^ u32::from(*b), |c, _| if c & 1 == 1 { c >> 1 ^ 0xedb8_8320 } else { c >> 1 }));
        let part = |k: &[u8], b: &[u8]| { let body = [k, b].concat(); [&(b.len() as u32).to_be_bytes()[..], &body, &crc(&body).to_be_bytes()].concat() };
        let rows = vec![0u8; (side * (side * 3 + 1)) as usize];
        let n = rows.len() as u16;
        let packed = [&[0x78, 1, 1][..], &n.to_le_bytes(), &(!n).to_le_bytes(), &rows, &((u32::from(n) % 65521) << 16 | 1).to_be_bytes()].concat();
        [&b"\x89PNG\r\n\x1a\n"[..], &part(b"IHDR", &[&side.to_be_bytes()[..], &side.to_be_bytes(), &[8, 2, 0, 0, 0]].concat()), &part(b"IDAT", &packed), &part(b"IEND", &[])].concat()
    }
    /// flat tiles, each as high as its index says, and which of them were asked for
    struct Flat { asked: Rc<RefCell<BTreeSet<String>>>, made: VecDeque<Ground>, pack: Vec<u8> }
    impl Files<Ground> for Flat {
        fn want(&mut self, w: Work<Ground>) { self.asked.borrow_mut().extend(w.name.clone()); self.made.push_back(w.make(Ok(self.pack.clone())).finish()) }
        fn arrived(&mut self, _: bool) -> Option<Ground> { self.made.pop_front() }
    }
    const TOP: Id = (12, 1176, 1160);
    /// four by four of the finest tiles, a hundred metres up, and the two levels over them, ten metres lower
    fn flat() -> (Site, Rc<RefCell<BTreeSet<String>>>) {
        let b = tile_bounds(TOP.0, TOP.1, TOP.2);
        let list: Vec<Value> = (0..3u32).flat_map(|up| (0..1 << up).flat_map(move |x| (0..1u32 << up).map(move |y| serde_json::json!({ "z": 12 + up, "x": (TOP.1 << up) + x, "y": (TOP.2 << up) + y, "dem": { "zmin": if up == 2 { 100 } else { 90 }, "zscale": 0.01 }, "naip": false })))).collect();
        let m = serde_json::json!({ "slug": "x", "bbox": [-1, -1, 1, 1], "frame": { "anchor": { "lon": (b[0] + b[2]) / 2.0, "lat": (b[1] + b[3]) / 2.0, "h": 0 } }, "layers": { "pyramid": { "dir": "pyr", "zmax": 14, "texture": "jpg", "list": list } } });
        let (asked, p) = (Rc::default(), png(64));
        let head = format!(r#"{{"rev":1,"files":{{"dem.png":[0,{}]}}}}"#, p.len());
        let pack = [&(head.len() as u32).to_le_bytes()[..], head.as_bytes(), &p].concat();
        (Site::read(m.to_string(), Beside::default(), Box::new(Flat { asked: Rc::clone(&asked), made: VecDeque::new(), pack })).unwrap(), asked)
    }
    /// What is not known yet is no edge of the world: nobody falls there and nobody takes the ground for whole; the coarser ground stands in for it until more is known, and then all is as if it had been known from the start.
    #[test]
    fn what_is_not_known_yet_is_not_taken_for_nothing() {
        let (mut whole, all) = flat();
        whole.settle(10.0, 20.0);
        assert!(whole.tiles.len() == 16 && whole.near(10.0, 20.0) && (whole.ground(10.0, 20.0).unwrap() - 100.0).abs() < 0.1);
        let (mut s, asked) = flat();
        let (knows, told) = (Rc::default(), Rc::default());
        let known = std::mem::replace(&mut s.index, Box::new(Whole::read(&Value::Null, None, &Value::Null, &s.anchor)));
        s.index = Box::new(Late { all: known, knows: Rc::clone(&knows), level: TOP.0, at: s.anchor, seen: 0, told: Rc::clone(&told) });
        assert!(s.land(10.0, 20.0) && s.ground(10.0, 20.0).is_none());
        s.settle(10.0, 20.0);
        assert_eq!(*told.borrow(), [[10.0, 20.0]]);
        // only what is known was asked for, and it is stood on
        assert_eq!(asked.borrow().iter().cloned().collect::<Vec<_>>(), ["pyr/12/1176_1160.pack"]);
        assert!((s.ground(10.0, 20.0).unwrap() - 90.0).abs() < 0.1 && s.tiles.is_empty());
        // (at its edge too, where no triangle of it reaches)
        s.past.here.clear(); s.past.near.clear();
        assert!(s.ground(10.0, 20.0).is_none() && !s.nothing(10.0, 20.0));
        assert!(!s.near(10.0, 20.0) && !s.there(10.0, 20.0, 300.0) && !s.known(10.0, 20.0, 300.0) && s.come(10.0, 20.0)[1] > 0);
        // where it is known that there is nothing, there is nothing
        assert!(s.nothing(9000.0, 0.0) && !s.land(9000.0, 0.0));
        let mid = [Look::still([0.0; 2], 2.0)];
        assert_eq!((s.far_wanted(&mid), s.far_wanted(&mid)), (Some(vec![(TOP, 0.0)]), None));
        // the next part of the index is read
        knows.borrow_mut().insert(TOP);
        s.settle(10.0, 20.0);
        assert!(s.near(10.0, 20.0) && s.there(10.0, 20.0, 300.0) && s.known(10.0, 20.0, 300.0));
        assert_eq!((s.ground(10.0, 20.0), s.tiles.keys().collect::<Vec<_>>()), (whole.ground(10.0, 20.0), whole.tiles.keys().collect::<Vec<_>>()));
        assert!(asked.borrow().is_superset(&all.borrow()));
        // and the far ground is thought over again, though nobody has moved
        assert_eq!(s.far_wanted(&mid).map(|v| v.len()), Some(5));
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
