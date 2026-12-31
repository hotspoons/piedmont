//! A baked map from its directory: every tile of the finest level read, decoded and meshed, on as many threads as there are.
use piedmont_core::{geo::{tile_bounds, Anchor, TileFrame}, pack, terrain::{grid, grid_lanes, heights, stride_for, Grid}};
use rayon::prelude::*;
use std::path::{Path, PathBuf};
use wide::{f32x4, f64x2};

pub struct Entry { pub z: u32, pub x: u32, pub y: u32, zmin: f64, zscale: f64, pub pack: Vec<u8>, pub photo: PathBuf }
pub struct Tile { pub grid: Grid }
pub struct Map { pub anchor: [f64; 3], pub list: Vec<Entry> }
#[derive(Clone, Copy, PartialEq)]
pub enum Lanes { Port, Scalar, Simd }

impl Map {
    pub fn open(web: &Path) -> Result<Map, String> {
        let text = std::fs::read_to_string(web.join("manifest.json")).map_err(|e| e.to_string())?;
        let m: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        let (p, a) = (&m["layers"]["pyramid"], &m["frame"]["anchor"]);
        let n = |v: &serde_json::Value| v.as_f64().unwrap_or(0.0);
        let dir = web.join(p["dir"].as_str().ok_or("no pyramid")?);
        let list = p["list"].as_array().ok_or("no list")?.iter().filter(|e| e["z"] == p["zmax"] && e["dem"].is_object()).map(|e| {
            let (z, x, y) = (n(&e["z"]) as u32, n(&e["x"]) as u32, n(&e["y"]) as u32);
            let at = |ext: &str| dir.join(format!("{z}/{x}_{y}.{ext}"));
            Ok(Entry { z, x, y, zmin: n(&e["dem"]["zmin"]), zscale: n(&e["dem"]["zscale"]), pack: std::fs::read(at("pack")).map_err(|e| e.to_string())?, photo: at("jpg") })
        }).collect::<Result<_, String>>()?;
        Ok(Map { anchor: [n(&a["lon"]), n(&a["lat"]), n(&a["h"])], list })
    }
    pub fn tile(&self, e: &Entry, way: Lanes) -> Tile {
        let dem = heights(pack::file(&e.pack, "dem.png").expect("dem.png"), e.zmin, e.zscale).expect("a PNG");
        let [lon, lat, h] = self.anchor;
        let (at, stride) = (TileFrame { bounds: tile_bounds(e.z, e.x, e.y), anchor: Anchor::new(lon, lat, h) }, stride_for(dem.w, dem.h, 14_000));
        let grid = match way { Lanes::Port => grid(&dem, &at, stride), Lanes::Scalar => grid_lanes::<f64, f32>(&dem, &at, stride), Lanes::Simd => grid_lanes::<f64x2, f32x4>(&dem, &at, stride) };
        Tile { grid }
    }
    pub fn tiles(&self, way: Lanes) -> Vec<Tile> { self.list.par_iter().map(|e| self.tile(e, way)).collect() }
}
impl Tile {
    /// the ground at a place of three's axes, if it is this tile's (a tile is 2 km, and straight enough for that)
    pub fn ground(&self, x: f64, z: f64) -> Option<f32> {
        let (g, at) = (&self.grid, |i: usize| [f64::from(self.grid.pos[i * 3]), f64::from(self.grid.pos[i * 3 + 2])]);
        let (o, a, b) = (at(0), at(g.cols - 1), at((g.rows - 1) * g.cols));
        let (a, b, p) = ([a[0] - o[0], a[1] - o[1]], [b[0] - o[0], b[1] - o[1]], [x - o[0], z - o[1]]);
        let det = a[0] * b[1] - a[1] * b[0];
        let (u, v) = ((p[0] * b[1] - p[1] * b[0]) / det * (g.cols - 1) as f64, (a[0] * p[1] - a[1] * p[0]) / det * (g.rows - 1) as f64);
        if !(u >= 0.0 && v >= 0.0 && u < (g.cols - 1) as f64 && v < (g.rows - 1) as f64) { return None }
        let (i, k, fu, fv) = (u as usize, v as usize, u.fract() as f32, v.fract() as f32);
        let h = |i: usize, k: usize| g.pos[(k * g.cols + i) * 3 + 1];
        Some((h(i, k) * (1.0 - fu) + h(i + 1, k) * fu) * (1.0 - fv) + (h(i, k + 1) * (1.0 - fu) + h(i + 1, k + 1) * fu) * fv)
    }
}
