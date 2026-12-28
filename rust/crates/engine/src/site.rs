//! A baked map: its manifest, its ground streamed round the player on other threads, its roads and its buildings.
//! `x` is metres east of the map's anchor, `z` metres south, `y` up.
use piedmont_core::{geo::{tile_bounds, Anchor, TileFrame}, pack, terrain::{grid_lanes, heights, stride_for, wall, Grid}};
use crate::water::Waters;
use serde_json::Value;
use std::{collections::{BTreeMap, BTreeSet, HashMap}, fmt::Write, path::{Path, PathBuf}, sync::{mpsc, Arc, Mutex}};
use wide::{f32x4, f64x2};

/// a tile of the finest level, by its column and row
pub type Key = (u32, u32);
struct Entry { z: u32, zmin: f64, zscale: f64, pack: PathBuf, pub photo: PathBuf, mid: [f64; 2], half: f64 }
/// the ground of one tile, ready to be drawn (`mesh`, with a wall round its edge) and to be stood on
pub struct Tile { pub key: Key, pub fine: bool, pub mesh: Grid, pub photo: PathBuf, cols: usize, rows: usize, from: [f64; 2], along: [f64; 2], down: [f64; 2] }
impl Tile {
    fn read(key: Key, e: &Entry, anchor: Anchor, fine: bool) -> Result<Tile, String> {
        let bytes = std::fs::read(&e.pack).map_err(|x| format!("{}: {x}", e.pack.display()))?;
        let dem = heights(pack::file(&bytes, "dem.png").ok_or_else(|| format!("{} has no dem.png", e.pack.display()))?, e.zmin, e.zscale)?;
        let stride = if fine { 1 } else { stride_for(dem.w, dem.h, 14_000) };
        let mut mesh = grid_lanes::<f64x2, f32x4>(&dem, &TileFrame { bounds: tile_bounds(e.z, key.0, key.1), anchor }, stride);
        let (cols, rows) = (mesh.cols, mesh.rows);
        let at = |i: usize| [f64::from(mesh.pos[i * 3]), f64::from(mesh.pos[i * 3 + 2])];
        let (o, a, b) = (at(0), at(cols - 1), at((rows - 1) * cols));
        let per = |p: [f64; 2], n: usize| [(p[0] - o[0]) / (n - 1) as f64, (p[1] - o[1]) / (n - 1) as f64];
        let (along, down) = (per(a, cols), per(b, rows));
        wall(&mut mesh);
        Ok(Tile { key, fine, mesh, photo: e.photo.clone(), cols, rows, from: o, along, down })
    }
    /// The height at a place, if it is this tile's. A tile is almost a parallelogram in metres; what it is not is
    /// taken up by looking where the post next to the first guess really stands.
    pub fn ground(&self, x: f64, z: f64) -> Option<f64> { self.near(x, z, 1e-3) }
    /// and up to `edge` posts past its last ones
    fn near(&self, x: f64, z: f64, edge: f64) -> Option<f64> {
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
        Some((h(i, k) * (1.0 - fu) + h(i + 1, k) * fu) * (1.0 - fv) + (h(i, k + 1) * (1.0 - fu) + h(i + 1, k + 1) * fu) * fv)
    }
}

/// a road's middle line, half the width of its asphalt, and how far right of the line the asphalt has its own middle
pub struct Road { pub name: String, pub line: Vec<[f64; 2]>, pub half: f64, pub off: f64 }
/// `branchLine` of world/farroads.ts, with the widths of tuning.ts: lanes, and a gutter at a kerb or else shoulders
fn width(highway: &str, lanes: &Value, oneway: &str, circle: bool) -> (f64, f64) {
    let num = |v: &Value| v.as_f64().or_else(|| v.as_str()?.trim().parse().ok()).filter(|n| *n > 0.0);
    let n = match lanes { Value::Array(a) => a.iter().filter_map(num).reduce(f64::min), v => num(v) }.unwrap_or(2.0);
    let n = if circle && n == 1.0 { 1.4 } else { n };
    let two_way = match oneway { "yes" | "-1" => false, "no" => true, _ => !["motorway", "motorway_link", "trunk_link", "primary_link"].contains(&highway) };
    if ["residential", "living_street", "unclassified", "service", "tertiary", "tertiary_link"].contains(&highway) { return (n * 3.66 / 2.0 + 0.3, 0.0) }
    if two_way { (n * 3.66 / 2.0 + 3.0, 0.0) } else { ((n * 3.66 + 3.0 + 1.2) / 2.0, 0.9) }
}
/// a flat ring cut into triangles by its ears
pub fn ears(ring: &[[f64; 2]]) -> Vec<[usize; 3]> {
    let cross = |a: [f64; 2], b: [f64; 2], c: [f64; 2]| (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let n = ring.len();
    let area: f64 = (0..n).map(|i| { let (a, b) = (ring[i], ring[(i + 1) % n]); a[0] * b[1] - b[0] * a[1] }).sum();
    let mut left: Vec<usize> = if area > 0.0 { (0..n).collect() } else { (0..n).rev().collect() };
    let mut out = vec![];
    while left.len() > 3 {
        let m = left.len();
        let ear = (0..m).find(|&i| {
            let (a, b, c) = (ring[left[(i + m - 1) % m]], ring[left[i]], ring[left[(i + 1) % m]]);
            cross(a, b, c) > 0.0 && !left.iter().enumerate().any(|(k, &p)| k != i && k != (i + 1) % m && k != (i + m - 1) % m && { let p = ring[p]; cross(a, b, p) >= 0.0 && cross(b, c, p) >= 0.0 && cross(c, a, p) >= 0.0 })
        });
        let i = ear.unwrap_or(0);
        out.push([left[(i + m - 1) % m], left[i], left[(i + 1) % m]]);
        left.remove(i);
    }
    if left.len() == 3 { out.push([left[0], left[1], left[2]]) }
    out
}
pub struct Building { pub ring: Vec<[f64; 2]>, pub height: f64, pub mid: [f64; 2] }

const CELL: f64 = 32.0;
#[derive(Default)]
struct Near(HashMap<(i32, i32), Vec<(u32, u32)>>);

type Job = (Key, bool);
struct Loader { ask: mpsc::Sender<Job>, got: mpsc::Receiver<(Job, Result<Tile, String>)>, out: BTreeSet<Job> }

pub struct Site {
    /// the map's `web` directory
    pub dir: PathBuf,
    pub water: Waters,
    pub name: String, pub bbox: [f64; 4], pub roads: Arc<Vec<Road>>, pub buildings: Arc<Vec<Building>>,
    /// the roads and crossings as the traffic's network reads them
    pub network: String,
    pub tiles: BTreeMap<Key, Arc<Tile>>,
    /// tiles that would not load, and why; each is asked for once
    pub broken: BTreeMap<Key, String>,
    entries: Arc<BTreeMap<Key, Entry>>, loader: Loader, near: Near, paths: Vec<Road>, near_paths: Near,
}
/// m: how far ground is drawn, within how far it is fine, and how much further before it is let go
pub const FAR: f64 = 5200.0;
const FINE: f64 = 500.0;
const SLACK: f64 = 400.0;

impl Site {
    /// a map's `web` directory, or the directory over it
    pub fn open(at: &Path) -> Result<Site, String> {
        // (the directory over it has a manifest.json too, the bake's own)
        let web = if at.join("web/manifest.json").exists() { at.join("web") } else { at.to_path_buf() };
        let text = std::fs::read_to_string(web.join("manifest.json")).map_err(|e| format!("no map at {}: {e}", at.display()))?;
        let m: Value = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", web.display()))?;
        let n = |v: &Value| v.as_f64().unwrap_or(0.0);
        let (p, a) = (&m["layers"]["pyramid"], &m["frame"]["anchor"]);
        let anchor = Anchor::new(n(&a["lon"]), n(&a["lat"]), n(&a["h"]));
        let dir = web.join(p["dir"].as_str().ok_or("this map was baked without a pyramid of tiles, which the native engine needs: bake it again")?);
        let entries: BTreeMap<Key, Entry> = p["list"].as_array().into_iter().flatten().filter(|e| e["z"] == p["zmax"] && e["dem"].is_object()).map(|e| {
            let (z, x, y) = (n(&e["z"]) as u32, n(&e["x"]) as u32, n(&e["y"]) as u32);
            let b = tile_bounds(z, x, y);
            let (c, k) = (anchor.to_local((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0, 0.0), anchor.to_local(b[2], b[3], 0.0));
            let at = |ext: &str| dir.join(format!("{z}/{x}_{y}.{ext}"));
            ((x, y), Entry { z, zmin: n(&e["dem"]["zmin"]), zscale: n(&e["dem"]["zscale"]), pack: at("pack"), photo: at("jpg"), mid: [c[0], -c[1]], half: (k[0] - c[0]).abs().max((k[1] - c[1]).abs()) })
        }).collect();
        if entries.is_empty() { return Err(format!("{} has no ground in its finest tiles", web.display())) }
        let xz = |c: &Value| [n(&c[0]), -n(&c[1])];
        let roads: Vec<Road> = branches(&m).filter(|b| b["coords"].as_array().is_some_and(|c| c.len() > 1)).map(|b| Road {
            name: ["name", "ref", "ident"].iter().find_map(|k| b[*k].as_str()).unwrap_or("").into(), line: b["coords"].as_array().unwrap().iter().map(xz).collect(), half: 0.0, off: 0.0,
        }).zip(branches(&m).filter(|b| b["coords"].as_array().is_some_and(|c| c.len() > 1))).map(|(r, b)| {
            // the road the map was baked along says what it is a stretch at a time; the first will do
            let t = if b["highway"].is_string() { b } else { &b["segments"][0]["tags"] };
            let (half, off) = width(t["highway"].as_str().unwrap_or(""), &t["lanes"], t["oneway"].as_str().unwrap_or(""), !matches!(b["circle"], Value::Null | Value::Bool(false)));
            Road { half, off, ..r }
        }).collect();
        // drives, alleys and the ends of side streets: asphalt to a tyre, and no road to anybody else
        let paths: Vec<Road> = ["driveways", "stubs"].iter().flat_map(|k| m[*k].as_array().into_iter().flatten()).filter(|b| b["coords"].as_array().is_some_and(|c| c.len() > 1)).map(|b| Road {
            name: String::new(), line: b["coords"].as_array().unwrap().iter().map(xz).collect(), half: b["width_m"].as_f64().unwrap_or(3.6) / 2.0 + 0.4, off: 0.0,
        }).collect();
        let buildings = m["buildings"].as_array().into_iter().flatten().filter_map(|b| {
            let ring: Vec<[f64; 2]> = b["ring"].as_array()?.iter().map(xz).collect();
            if ring.len() < 3 { return None }
            let k = ring.len() as f64;
            Some(Building { mid: [ring.iter().map(|p| p[0]).sum::<f64>() / k, ring.iter().map(|p| p[1]).sum::<f64>() / k], ring, height: b["height_m"].as_f64().unwrap_or(5.0) })
        }).collect();
        let index = |roads: &[Road]| { let mut near = Near::default(); for (r, road) in roads.iter().enumerate() { for (i, w) in road.line.windows(2).enumerate() {
            let cell = |v: f64| (v / CELL).floor() as i32;
            let (lo, hi) = (|k: usize| cell(w[0][k].min(w[1][k])), |k: usize| cell(w[0][k].max(w[1][k])));
            for x in lo(0)..=hi(0) { for z in lo(1)..=hi(1) { near.0.entry((x, z)).or_default().push((r as u32, i as u32)) } }
        } } near };
        let (near, near_paths) = (index(&roads), index(&paths));
        let bbox = [0, 1, 2, 3].map(|i| n(&m["bbox"][i]));
        let entries = Arc::new(entries);
        Ok(Site { water: Waters::read(&m["water"]), dir: web, name: m["slug"].as_str().unwrap_or("map").into(), bbox, roads: Arc::new(roads), buildings: Arc::new(buildings), network: network_of(&m), tiles: BTreeMap::new(), broken: BTreeMap::new(), loader: loader(entries.clone(), anchor), entries, near, paths, near_paths })
    }
    /// what the map can have
    pub fn count(&self) -> usize { self.entries.len() }
    /// tiles asked for and not here yet
    pub fn waiting(&self) -> usize { self.loader.out.len() }
    fn away(e: &Entry, x: f64, z: f64) -> f64 { ((e.mid[0] - x).abs() - e.half).max((e.mid[1] - z).abs() - e.half).max(0.0) }
    /// Takes in what the threads have finished, asks for what is missing round a place, nearest first, and lets go of
    /// what is far. True if the tiles changed.
    pub fn stream(&mut self, x: f64, z: f64) -> bool {
        let mut changed = false;
        while let Ok((job, r)) = self.loader.got.try_recv() { changed |= self.take(job, r) }
        self.tiles.retain(|k, _| { let keep = Self::away(&self.entries[k], x, z) < FAR + SLACK; changed |= !keep; keep });
        let mut ask: Vec<(f64, Job)> = self.entries.iter().filter_map(|(k, e)| {
            let d = Self::away(e, x, z);
            let have = self.tiles.get(k).map(|t| t.fine);
            let fine = d < if have == Some(true) { FINE + SLACK } else { FINE };
            (d < FAR && have != Some(fine) && !self.broken.contains_key(k) && !self.loader.out.contains(&(*k, fine))).then_some((d, (*k, fine)))
        }).collect();
        ask.sort_by(|a, b| a.0.total_cmp(&b.0));
        for (_, job) in ask { if self.loader.ask.send(job).is_ok() { self.loader.out.insert(job); } }
        changed
    }
    fn take(&mut self, job: Job, r: Result<Tile, String>) -> bool {
        self.loader.out.remove(&job);
        match r {
            Ok(t) => { self.tiles.insert(job.0, Arc::new(t)); true }
            Err(e) => { self.broken.insert(job.0, e); false }
        }
    }
    /// waits for everything that was asked for
    pub fn settle(&mut self, x: f64, z: f64) {
        self.stream(x, z);
        while !self.loader.out.is_empty() { let Ok((job, r)) = self.loader.got.recv() else { return }; self.take(job, r); }
    }
    pub fn ground(&self, x: f64, z: f64) -> Option<f64> {
        // the fine tiles first: where a coarse one overlaps, the fine one is what is drawn
        let find = |fine: bool, edge: f64| self.tiles.iter().filter(|(k, t)| t.fine == fine && { let e = &self.entries[k]; (e.mid[0] - x).abs() <= e.half + 40.0 && (e.mid[1] - z).abs() <= e.half + 40.0 }).find_map(|(_, t)| t.near(x, z, edge));
        // Two tiles do not quite meet: there is a crack of some centimetres, and it is as high as the tile beside it.
        find(true, 1e-3).or_else(|| find(false, 1e-3)).or_else(|| find(true, 0.5)).or_else(|| find(false, 0.5))
    }
    pub fn water(&self, x: f64, z: f64) -> Option<crate::modes::Water> { self.water.at(x, -z) }
    /// the nearest road within `reach`: which, how far from its middle, the point on it and the way it runs there
    pub fn road_at(&self, x: f64, z: f64, reach: f64) -> Option<(usize, f64, [f64; 2], [f64; 2])> {
        let (r, cell) = ((reach / CELL).ceil() as i32, |v: f64| (v / CELL).floor() as i32);
        let mut best: Option<(usize, f64, [f64; 2], [f64; 2])> = None;
        for i in cell(x) - r..=cell(x) + r { for k in cell(z) - r..=cell(z) + r { for &(road, at) in self.near.0.get(&(i, k)).into_iter().flatten() {
            let (a, b) = (self.roads[road as usize].line[at as usize], self.roads[road as usize].line[at as usize + 1]);
            let (dx, dz) = (b[0] - a[0], b[1] - a[1]);
            let len = (dx * dx + dz * dz).max(1e-9);
            let t = (((x - a[0]) * dx + (z - a[1]) * dz) / len).clamp(0.0, 1.0);
            let p = [a[0] + dx * t, a[1] + dz * t];
            let d = (p[0] - x).hypot(p[1] - z);
            if d <= reach && best.is_none_or(|b| d < b.1) { best = Some((road as usize, d, p, [dx / len.sqrt(), dz / len.sqrt()])) }
        } } }
        best
    }
    /// in a house, or within `pad` of its walls
    pub fn inside(&self, x: f64, z: f64, pad: f64) -> bool {
        self.buildings.iter().filter(|b| (b.mid[0] - x).abs() < 250.0 && (b.mid[1] - z).abs() < 250.0).any(|b| {
            let (mut within, n) = (false, b.ring.len());
            for i in 0..n {
                let (p, q) = (b.ring[i], b.ring[(i + 1) % n]);
                if (p[1] > z) != (q[1] > z) && x < (q[0] - p[0]) * (z - p[1]) / (q[1] - p[1]) + p[0] { within = !within }
                let (dx, dz) = (q[0] - p[0], q[1] - p[1]);
                let t = (((x - p[0]) * dx + (z - p[1]) * dz) / (dx * dx + dz * dz).max(1e-9)).clamp(0.0, 1.0);
                if pad > 0.0 && (p[0] + dx * t - x).hypot(p[1] + dz * t - z) < pad { return true }
            }
            within
        })
    }
    /// metres past the edge of the nearest pavement, less than nothing on it; none: nowhere near one
    pub fn edge(&self, x: f64, z: f64) -> Option<f64> { let (a, b) = (self.kerb(x, z), Self::beside(&self.near_paths, &self.paths, x, z)); match (a, b) { (Some(a), Some(b)) => Some(a.min(b)), _ => a.or(b) } }
    /// the same of roads alone, whatever drives and alleys there are
    pub fn kerb(&self, x: f64, z: f64) -> Option<f64> { Self::beside(&self.near, &self.roads, x, z) }
    fn beside(near: &Near, roads: &[Road], x: f64, z: f64) -> Option<f64> {
        let cell = |v: f64| (v / CELL).floor() as i32;
        let mut best = None::<f64>;
        for i in cell(x) - 1..=cell(x) + 1 { for k in cell(z) - 1..=cell(z) + 1 { for &(r, at) in near.0.get(&(i, k)).into_iter().flatten() {
                let r = &roads[r as usize];
                let (a, b) = (r.line[at as usize], r.line[at as usize + 1]);
                let len = (b[0] - a[0]).hypot(b[1] - a[1]).max(1e-9);
                let (dx, dz, ux, uz) = ((b[0] - a[0]) / len, (b[1] - a[1]) / len, x - a[0], z - a[1]);
                let (along, right) = (ux * dx + uz * dz, uz * dx - ux * dz - r.off);
                let d = right.hypot((along - along.clamp(0.0, len)).abs()) - r.half;
                if d <= CELL && best.is_none_or(|b| d < b) { best = Some(d) }
        } } }
        best
    }
}

fn loader(entries: Arc<BTreeMap<Key, Entry>>, anchor: Anchor) -> Loader {
    let (ask, jobs) = mpsc::channel::<Job>();
    let (done, got) = mpsc::channel();
    let jobs = Arc::new(Mutex::new(jobs));
    let n = std::thread::available_parallelism().map_or(2, |n| n.get() / 2).clamp(1, 6);
    for _ in 0..n {
        let (jobs, done, entries) = (jobs.clone(), done.clone(), entries.clone());
        std::thread::Builder::new().name("ground".into()).spawn(move || loop {
            let Ok(job) = jobs.lock().unwrap().recv() else { return };
            if done.send((job, Tile::read(job.0, &entries[&job.0], anchor, job.1))).is_err() { return }
        }).expect("a thread");
    }
    Loader { ask, got, out: BTreeSet::new() }
}

/// Every road: the one the map was baked along, which the manifest keeps apart, and the rest.
fn branches(m: &Value) -> impl Iterator<Item = &Value> { std::iter::once(&m["spine"]).chain(m["branches"].as_array().into_iter().flatten()) }
/// `networkOf` in tools/twin.ts, and the same text
pub fn network_of(m: &Value) -> String {
    let mut out = String::from("W 3.6\n");
    let word = |v: &Value| v.as_str().unwrap_or("").replace(' ', "_");
    let n = |v: &Value| v.as_f64().unwrap_or(0.0);
    for b in branches(m) {
        let Some(c) = b["coords"].as_array().filter(|c| c.len() > 1) else { continue };
        let limit = match b["highway"].as_str().unwrap_or("").trim_end_matches("_link") { "motorway" => 29.0, "trunk" => 24.0, "primary" => 20.0, "secondary" => 18.0, "tertiary" => 15.6, _ => 11.0 };
        let one = b["oneway"] == true || b["oneway"] == "yes";
        let _ = write!(out, "R {} {} {} {limit} 3.6", word(&b["id"]), b["lanes"].as_f64().unwrap_or(2.0), i32::from(!one));
        for p in c { let _ = write!(out, " {} {}", n(&p[0]), n(&p[1])); }
        out.push('\n');
    }
    for j in m["intersections"]["list"].as_array().into_iter().flatten() {
        let control = j["control"].as_str().filter(|c| !c.is_empty()).unwrap_or("none");
        let _ = writeln!(out, "J {} {} {control} -", n(&j["x"]), n(&j["y"]));
        for a in j["approaches"].as_array().into_iter().flatten() {
            let _ = writeln!(out, "A {} {} {} {} {} {} {}", word(&a["road"]), n(&a["s"]), n(&a["sgn"]), i32::from(a["stop"] == true), i32::from(a["superior"] == true), n(&a["stop_x"]), n(&a["stop_y"]));
        }
        if control == "signals" { for p in j["phases"].as_array().into_iter().flatten() {
            let arms: Vec<String> = p["arms"].as_array().into_iter().flatten().map(|a| a.to_string()).collect();
            let _ = writeln!(out, "P 20 4 2 {}", arms.join(","));
        } }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn an_l_shaped_roof_is_whole() {
        let r = [[0.0, 0.0], [4.0, 0.0], [4.0, 2.0], [2.0, 2.0], [2.0, 4.0], [0.0, 4.0]];
        let area = |r: &[[f64; 2]]| ears(r).iter().map(|t| { let [a, b, c] = t.map(|i| r[i]); ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).abs() / 2.0 }).sum::<f64>();
        assert!((area(&r) - 12.0).abs() < 1e-9);
        let back: Vec<_> = r.iter().rev().copied().collect();
        assert!((area(&back) - 12.0).abs() < 1e-9);
    }
}
