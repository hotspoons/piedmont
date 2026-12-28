//! The ground, the roads and the houses of a map as the renderer's pieces, made as the engine's tiles come and go.
use image::{imageops::thumbnail, RgbaImage};
use piedmont_engine::{car::V, files::{Files, Work}, site::{ears, Building, Key, Road, Site, Tile}};
use piedmont_render::{way, Corner, Gpu, Level, Paint, Piece, Scene};
use std::{collections::{BTreeMap, BTreeSet}, sync::Arc};

/// a piece that was made, and of which tile
pub struct Made { key: Key, fine: bool, piece: Piece }
/// `files` answers under the map's `web` directory, as the engine's do
pub struct Dress { files: Box<dyn Files<Made>>, asked: BTreeSet<(Key, bool)>, have: BTreeMap<Key, bool> }
impl Dress {
    pub fn new(files: Box<dyn Files<Made>>) -> Self { Dress { files, asked: BTreeSet::new(), have: BTreeMap::new() } }
    /// Brings what is on the card in line with the tiles there are; `all`: waits until it is, where one can wait.
    pub fn sync(&mut self, g: &Gpu, scene: &mut Scene, site: Option<&Site>, all: bool) {
        let Some(site) = site else { return };
        self.have.retain(|k, _| site.tiles.contains_key(k));
        scene.keep(|k| site.tiles.contains_key(&k));
        for (k, t) in &site.tiles {
            if self.have.get(k) == Some(&t.fine) || !self.asked.insert((*k, t.fine)) { continue }
            let (t, roads, houses, new) = (t.clone(), site.roads.clone(), site.buildings.clone(), !scene.has(*k));
            self.files.want(Work::new(new.then(|| t.photo.clone()), move |b| Made { key: t.key, fine: t.fine, piece: piece(&t, &roads, &houses, new.then_some(b)) }));
        }
        loop {
            let Some(m) = self.files.arrived(all && !self.asked.is_empty()) else { break };
            self.asked.remove(&(m.key, m.fine));
            // (a tile that was let go or changed while it was being made is not wanted any more)
            // Nor is one without its photograph, if the piece that had it is gone: it is asked for again.
            if site.tiles.get(&m.key).is_some_and(|t| t.fine == m.fine) && (m.piece.photo.is_some() || scene.has(m.key)) { scene.put(g, m.key, &m.piece); self.have.insert(m.key, m.fine); }
            // one a picture is enough to keep up, and does not show
            if !all { break }
        }
    }
    /// pieces that are being made
    pub fn waiting(&self) -> usize { self.asked.len() }
}
/// `photo`: the photograph's bytes, or why there are none; none at all where the card has it already
fn piece(t: &Arc<Tile>, roads: &[Road], houses: &[Building], photo: Option<Result<Vec<u8>, String>>) -> Piece {
    let m = &t.mesh;
    let ground = m.pos.chunks_exact(3).zip(m.norm.chunks_exact(3)).zip(m.uv.chunks_exact(2)).map(|((p, n), u)| Corner { at: [p[0], p[1], p[2]], n: way([n[0], n[1], n[2]]), uv: [u[0], u[1]] }).collect();
    Piece { ground, idx: m.idx.to_vec(), solid: solid(t, roads, houses), photo: photo.map(|b| b.ok().and_then(|b| image::load_from_memory(&b).ok()).map_or(vec![], |p| levels(p.to_rgba8()))) }
}
/// a photograph and its smaller copies
fn levels(first: RgbaImage) -> Vec<Level> {
    let mut all = vec![first];
    while let Some(l) = all.last().filter(|l| l.width() > 1 && l.height() > 1) { let next = thumbnail(l, l.width() / 2, l.height() / 2); all.push(next) }
    all.into_iter().map(|l| Level { size: [l.width(), l.height()], rgba: l.into_raw() }).collect()
}
fn solid(t: &Tile, roads: &[Road], houses: &[Building]) -> Vec<Paint> {
    let mut out: Vec<Paint> = vec![];
    let mut tri = |a: V, b: V, c: V, n: [f32; 3], tint: [f32; 3]| for p in [a, b, c] { out.push(Paint { at: p.map(|v| v as f32), n: way(n), tint: [tint[0], tint[1], tint[2], 1.0].map(|v| (v * 255.0).round() as u8) }) };
    // roads: ribbons that follow the ground, three heights across
    let (step, lift) = if t.fine { (3.0, 0.05) } else { (12.0, 0.5) };
    for r in roads {
        let mut was: Option<[V; 3]> = None;
        for w in r.line.windows(2) {
            let (dx, dz) = (w[1][0] - w[0][0], w[1][1] - w[0][1]);
            let len = dx.hypot(dz);
            if len < 0.01 { continue }
            let n = (len / step).ceil().max(1.0);
            for k in 0..=n as usize {
                let (x, z) = (w[0][0] + dx * k as f64 / n, w[0][1] + dz * k as f64 / n);
                let mut row = [[0.0; 3]; 3];
                let whole = [-1.0, 0.0, 1.0].iter().enumerate().all(|(i, s)| {
                    let (x, z) = (x - dz / len * r.half * s, z + dx / len * r.half * s);
                    t.ground(x, z).map(|y| row[i] = [x, y + lift, z]).is_some()
                });
                if !whole { was = None; continue }
                if let Some(o) = was { for i in 0..2 { let grey = [0.075, 0.075, 0.08]; tri(o[i], row[i], row[i + 1], [0.0, 1.0, 0.0], grey); tri(o[i], row[i + 1], o[i + 1], [0.0, 1.0, 0.0], grey) } }
                was = Some(row);
            }
        }
    }
    for (i, b) in houses.iter().enumerate() {
        let Some(y) = t.ground(b.mid[0], b.mid[1]) else { continue };
        let shade = 0.8 + 0.2 * ((i * 7 % 10) as f32 / 10.0);
        let (wall, roof) = ([0.52 * shade, 0.47 * shade, 0.41 * shade], [0.16 * shade, 0.15 * shade, 0.15 * shade]);
        let (n, top) = (b.ring.len(), y + b.height);
        let at = |k: usize, y: f64| [b.ring[k % n][0], y, b.ring[k % n][1]];
        for k in 0..n {
            let (p, q) = (b.ring[k], b.ring[(k + 1) % n]);
            let l = (q[0] - p[0]).hypot(q[1] - p[1]).max(1e-6);
            // outward whichever way round the ring goes
            let mut o = [(q[1] - p[1]) / l, -(q[0] - p[0]) / l];
            if o[0] * (p[0] + q[0] - 2.0 * b.mid[0]) + o[1] * (p[1] + q[1] - 2.0 * b.mid[1]) < 0.0 { o = o.map(|v| -v) }
            let o = [o[0] as f32, 0.0, o[1] as f32];
            tri(at(k, y - 3.0), at(k + 1, y - 3.0), at(k + 1, top), o, wall);
            tri(at(k, y - 3.0), at(k + 1, top), at(k, top), o, wall);
        }
        for [a, c, d] in ears(&b.ring) { tri(at(a, top), at(c, top), at(d, top), [0.0, 1.0, 0.0], roof) }
    }
    out
}
