//! A baked map: its manifest, its ground streamed round the player, and what lies on it (plan.rs).
//! `x` is metres east of the map's anchor, `z` metres south, `y` up.
use piedmont_core::{geo::{tile_bounds, Anchor, TileFrame}, pack, terrain::{grid_lanes, heights, scalar, stride_for, wall, Grid, Raster}};
use crate::{files::{breath, Files, Work}, plan::{network_of, Plan}, water::Waters};
use serde_json::Value;
use std::{collections::{BTreeMap, BTreeSet}, ops::Deref, sync::Arc};
use wide::{f32x4, f64x2};

/// a tile of the finest level, by its column and row
pub type Key = (u32, u32);
#[derive(Clone)]
struct Entry { z: u32, zmin: f64, zscale: f64, pack: String, photo: String, mid: [f64; 2], half: f64 }
/// the ground of one tile, ready to be drawn (`mesh`, with a wall round its edge; `photo` is a file's name) and to be
/// stood on; `crowns`: how high the trees stand over it, m, where it is fine
pub struct Tile { pub key: Key, pub fine: bool, pub mesh: Grid, pub photo: String, pub crowns: Option<Raster>, cols: usize, rows: usize, from: [f64; 2], along: [f64; 2], down: [f64; 2] }
impl Tile {
    /// bytes it holds
    pub fn weight(&self) -> u64 { let m = &self.mesh; (4 * (m.pos.len() + m.uv.len() + m.norm.len() + m.idx.len() + self.crowns.as_ref().map_or(0, |c| c.data.len()))) as u64 }
    async fn read(bytes: Result<Vec<u8>, String>, key: Key, e: &Entry, anchor: Anchor, fine: bool) -> Result<Tile, String> {
        let bytes = bytes?;
        let dem = heights(pack::file(&bytes, "dem.png").ok_or_else(|| format!("{} has no dem.png", e.pack))?, e.zmin, e.zscale)?;
        breath().await;
        let stride = if fine { 1 } else { stride_for(dem.w, dem.h, 14_000) };
        let mut mesh = grid_lanes::<f64x2, f32x4>(&dem, &TileFrame { bounds: tile_bounds(e.z, key.0, key.1), anchor }, stride);
        breath().await;
        let (cols, rows) = (mesh.cols, mesh.rows);
        let at = |i: usize| [f64::from(mesh.pos[i * 3]), f64::from(mesh.pos[i * 3 + 2])];
        let (o, a, b) = (at(0), at(cols - 1), at((rows - 1) * cols));
        let per = |p: [f64; 2], n: usize| [(p[0] - o[0]) / (n - 1) as f64, (p[1] - o[1]) / (n - 1) as f64];
        let (along, down) = (per(a, cols), per(b, rows));
        wall(&mut mesh);
        breath().await;
        let crowns = if fine { pack::file(&bytes, "chm.png").and_then(|b| scalar(b, 0.25).ok()) } else { None };
        Ok(Tile { key, fine, mesh, photo: e.photo.clone(), crowns, cols, rows, from: o, along, down })
    }
    /// The height at a place, if it is this tile's. A tile is almost a parallelogram in metres; what it is not is
    /// taken up by looking where the post next to the first guess really stands.
    pub fn ground(&self, x: f64, z: f64) -> Option<f64> { self.near(x, z, 1e-3) }
    /// the same a little past its edge, as if it went on
    pub fn beside(&self, x: f64, z: f64) -> Option<f64> { self.near(x, z, 10.0) }
    /// and where on the tile that is, 0 to 1 from its north-west corner, as its photograph has it
    pub fn place(&self, x: f64, z: f64) -> Option<([f64; 2], f64)> { self.find(x, z, 10.0).map(|(u, v, h)| ([u / (self.cols - 1) as f64, v / (self.rows - 1) as f64], h)) }
    /// the place that is so far, 0 to 1, from its north-west corner
    pub fn spot(&self, u: f64, v: f64) -> [f64; 2] { let (a, b) = (u * (self.cols - 1) as f64, v * (self.rows - 1) as f64); [0, 1].map(|i| self.from[i] + self.along[i] * a + self.down[i] * b) }
    /// and up to `edge` posts past its last ones
    fn near(&self, x: f64, z: f64, edge: f64) -> Option<f64> { self.find(x, z, edge).map(|f| f.2) }
    fn find(&self, x: f64, z: f64, edge: f64) -> Option<(f64, f64, f64)> {
        let det = self.along[0] * self.down[1] - self.along[1] * self.down[0];
        let steps = |dx: f64, dz: f64| [(dx * self.down[1] - dz * self.down[0]) / det, (self.along[0] * dz - self.along[1] * dx) / det];
        let [mut u, mut v] = steps(x - self.from[0], z - self.from[1]);
        let post = |v: f64, n: usize| (v.max(0.0) as usize).min(n - 2);
        let p = |i: usize, k: usize| { let o = (k * self.cols + i) * 3; [self.mesh.pos[o], self.mesh.pos[o + 1], self.mesh.pos[o + 2]].map(f64::from) };
        for _ in 0..2 {
            let (i, k) = (post(u, self.cols), post(v, self.rows));
            let q = p(i, k);
            let d = steps(x - q[0], z - q[2]);
            (u, v) = (i as f64 + d[0], k as f64 + d[1]);
        }
        if !(u >= -edge && v >= -edge && u <= (self.cols - 1) as f64 + edge && v <= (self.rows - 1) as f64 + edge) { return None }
        let (i, k) = (post(u, self.cols), post(v, self.rows));
        let (fu, fv) = (u - i as f64, v - k as f64);
        let h = |i: usize, k: usize| p(i, k)[1];
        Some((u, v, (h(i, k) * (1.0 - fu) + h(i + 1, k) * fu) * (1.0 - fv) + (h(i, k + 1) * (1.0 - fu) + h(i + 1, k + 1) * fu) * fv))
    }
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
/// a tile made of its bytes, or why it was not
pub struct Ground(Job, Result<Tile, String>);

pub struct Site {
    /// the manifest as it came
    pub text: String,
    pub water: Waters,
    /// `place`: how many degrees east and north the map's middle is
    pub name: String, pub bbox: [f64; 4], pub place: [f64; 2], pub plan: Arc<Plan>,
    /// the roads and crossings as the traffic's network reads them
    pub network: String,
    pub tiles: BTreeMap<Key, Arc<Tile>>,
    /// grows whenever `tiles` is not what it was
    pub changes: u64,
    /// tiles that would not load, and why; each is asked for once
    pub broken: BTreeMap<Key, String>,
    entries: BTreeMap<Key, Entry>, anchor: Anchor, files: Box<dyn Files<Ground>>, out: BTreeSet<Job>, quiet: Option<[f64; 2]>, last: [f64; 2],
    budget: Budget, scale: Scale,
    /// m: how far ground is drawn at present, which is less than `FAR` where the budget is short
    pub reach: f64,
}
/// m: how far ground is drawn, within how far it is fine, and how much further before it is let go
pub const FAR: f64 = 5200.0;
const FINE: f64 = 500.0;
const SLACK: f64 = 400.0;

/// what lies on it is asked of the map itself
impl Deref for Site { type Target = Plan; fn deref(&self) -> &Plan { &self.plan } }
impl Site {
    /// `text` is the manifest.json of a map's `web` directory; its other files come by `files`
    pub fn read(text: String, files: Box<dyn Files<Ground>>) -> Result<Site, String> {
        let m: Value = serde_json::from_str(&text).map_err(|e| format!("the manifest: {e}"))?;
        let n = |v: &Value| v.as_f64().unwrap_or(0.0);
        let (p, a) = (&m["layers"]["pyramid"], &m["frame"]["anchor"]);
        let anchor = Anchor::new(n(&a["lon"]), n(&a["lat"]), n(&a["h"]));
        let dir = p["dir"].as_str().ok_or("this map was baked without a pyramid of tiles, which this engine needs: bake it again")?;
        let entries: BTreeMap<Key, Entry> = p["list"].as_array().into_iter().flatten().filter(|e| e["z"] == p["zmax"] && e["dem"].is_object()).map(|e| {
            let (z, x, y) = (n(&e["z"]) as u32, n(&e["x"]) as u32, n(&e["y"]) as u32);
            let b = tile_bounds(z, x, y);
            let (c, k) = (anchor.to_local((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0, 0.0), anchor.to_local(b[2], b[3], 0.0));
            let at = |ext: &str| format!("{dir}/{z}/{x}_{y}.{ext}");
            ((x, y), Entry { z, zmin: n(&e["dem"]["zmin"]), zscale: n(&e["dem"]["zscale"]), pack: at("pack"), photo: at("jpg"), mid: [c[0], -c[1]], half: (k[0] - c[0]).abs().max((k[1] - c[1]).abs()) })
        }).collect();
        if entries.is_empty() { return Err("this map has no ground in its finest tiles".into()) }
        let bbox = [0, 1, 2, 3].map(|i| n(&m["bbox"][i]));
        Ok(Site { water: Waters::read(&m["water"]), name: m["slug"].as_str().unwrap_or("map").into(), bbox, place: [n(&a["lon"]), n(&a["lat"])], plan: Arc::new(Plan::read(&m)), network: network_of(&m), text, tiles: BTreeMap::new(), broken: BTreeMap::new(), anchor, files, out: BTreeSet::new(), quiet: None, last: [0.0; 2], changes: 0, budget: Budget::default(), scale: Scale::default(), reach: FAR, entries })
    }
    /// what the map can have
    pub fn count(&self) -> usize { self.entries.len() }
    /// A new budget; one that is nearly the old one changes nothing.
    pub fn allow(&mut self, b: Budget) {
        let near = |a: u64, b: u64| a.abs_diff(b) <= a / 50;
        if !near(self.budget.here, b.here) || !near(self.budget.card, b.card) { self.budget = b; self.quiet = None }
    }
    pub fn budget(&self) -> Budget { self.budget }
    /// bytes the tiles hold here
    pub fn held(&self) -> u64 { self.tiles.values().map(|t| t.weight()).sum() }
    /// what a tile turned out to take on the card
    pub fn weighs(&mut self, key: Key, fine: bool, card: u64) {
        let [here, was] = self.scale.of((key, fine));
        if was != card || !self.scale.known.contains_key(&(key, fine)) { self.scale.put((key, fine), [here, card]); self.quiet = None }
    }
    /// How far the tiles go, from the nearest, until they are as heavy as `part` of the budget.
    fn within(&self, order: &[(f64, Key)], part: f64) -> f64 {
        let most = [self.budget.here, self.budget.card].map(|b| b as f64 * part);
        let mut sum = [0.0; 2];
        for (d, k) in order {
            let w = self.scale.of((*k, *d < FINE));
            for i in 0..2 { sum[i] += w[i] as f64 }
            if *d >= FINE + SLACK && (sum[0] > most[0] || sum[1] > most[1]) { return *d }
        }
        f64::INFINITY
    }
    /// tiles asked for and not here yet
    pub fn waiting(&self) -> usize { self.out.len() }
    /// the tiles there are, the nearest to where it was last asked for first
    pub fn nearest(&self) -> Vec<&Arc<Tile>> {
        let [x, z] = self.last;
        let mut v: Vec<_> = self.tiles.iter().map(|(k, t)| (Self::away(&self.entries[k], x, z), t)).collect();
        v.sort_by(|a, b| a.0.total_cmp(&b.0));
        v.into_iter().map(|t| t.1).collect()
    }
    /// is all the ground here that one could drive on in the next seconds?
    pub fn near(&self, x: f64, z: f64) -> bool { self.entries.iter().all(|(k, e)| Self::away(e, x, z) >= FINE || self.tiles.contains_key(k) || self.broken.contains_key(k)) }
    fn away(e: &Entry, x: f64, z: f64) -> f64 { ((e.mid[0] - x).abs() - e.half).max((e.mid[1] - z).abs() - e.half).max(0.0) }
    /// Takes in what has arrived, asks for what is missing round a place, nearest first, and lets go of
    /// what is far. True if the tiles changed.
    pub fn stream(&mut self, x: f64, z: f64) -> bool {
        let mut changed = false;
        while let Some(g) = self.files.arrived(false) { changed |= self.take(g) }
        // nothing is on its way and nobody has gone anywhere
        if !changed && self.out.is_empty() && self.quiet.is_some_and(|q| (q[0] - x).abs().max((q[1] - z).abs()) < 4.0) { return false }
        (self.quiet, self.last) = (Some([x, z]), [x, z]);
        let mut order: Vec<(f64, Key)> = self.entries.iter().map(|(k, e)| (Self::away(e, x, z), *k)).filter(|o| o.0 < FAR + SLACK).collect();
        order.sort_by(|a, b| a.0.total_cmp(&b.0));
        // (more is kept than is asked for, so that nothing at the edge comes and goes)
        let (keep, reach) = (self.within(&order, 1.0).min(FAR + SLACK), self.within(&order, 0.88).min(FAR));
        self.reach = reach;
        self.tiles.retain(|k, _| { let keep = Self::away(&self.entries[k], x, z) < keep; changed |= !keep; keep });
        let ask: Vec<(f64, Job)> = order.iter().filter_map(|&(d, ref k)| {
            let have = self.tiles.get(k).map(|t| t.fine);
            let fine = d < if have == Some(true) { FINE + SLACK } else { FINE };
            (d < reach && have != Some(fine) && !self.broken.contains_key(k) && !self.out.contains(&(*k, fine))).then_some((d, (*k, fine)))
        }).collect();
        for (_, job) in ask {
            let (e, anchor) = (self.entries[&job.0].clone(), self.anchor);
            self.files.want(Work::new(Some(e.pack.clone()), move |b| async move { Ground(job, Tile::read(b, job.0, &e, anchor, job.1).await) }));
            self.out.insert(job);
        }
        self.changes += u64::from(changed);
        changed
    }
    fn take(&mut self, Ground(job, r): Ground) -> bool {
        self.out.remove(&job);
        match r {
            Ok(t) => { let [_, card] = self.scale.of(job); self.scale.put(job, [t.weight(), card]); self.tiles.insert(job.0, Arc::new(t)); self.changes += 1; true }
            Err(e) => { self.broken.insert(job.0, e); false }
        }
    }
    /// waits for everything that was asked for, where one can wait
    pub fn settle(&mut self, x: f64, z: f64) {
        self.stream(x, z);
        while !self.out.is_empty() { let Some(g) = self.files.arrived(true) else { return }; self.take(g); }
    }
    pub fn ground(&self, x: f64, z: f64) -> Option<f64> {
        // the fine tiles first: where a coarse one overlaps, the fine one is what is drawn
        let find = |fine: bool, edge: f64| self.tiles.iter().filter(|(k, t)| t.fine == fine && { let e = &self.entries[k]; (e.mid[0] - x).abs() <= e.half + 40.0 && (e.mid[1] - z).abs() <= e.half + 40.0 }).find_map(|(_, t)| t.near(x, z, edge));
        // Two tiles do not quite meet: there is a crack of some centimetres, and it is as high as the tile beside it.
        find(true, 1e-3).or_else(|| find(false, 1e-3)).or_else(|| find(true, 0.5)).or_else(|| find(false, 0.5))
    }
    pub fn water(&self, x: f64, z: f64) -> Option<crate::modes::Water> { self.water.at(x, -z) }
}

