//! The ground, the roads and the houses of a map as the renderer's pieces, made as the engine's tiles come and go.
use image::{imageops::thumbnail, RgbaImage};
use piedmont_engine::{car::V, files::{Files, Work}, plan::{ears, Building, Plan, Zone}, site::{Key, Site, Tile}};
use crate::street::Streets;
use piedmont_render::{way, Corner, Gpu, Level, Paint, Piece, Scene};
use std::{collections::{BTreeMap, BTreeSet}, };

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
            let (t, plan, new) = (t.clone(), site.plan.clone(), !scene.has(*k));
            self.files.want(Work::new(new.then(|| t.photo.clone()), move |b| Made { key: t.key, fine: t.fine, piece: piece(&t, &plan, new.then_some(b)) }));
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
fn piece(t: &Tile, plan: &Plan, photo: Option<Result<Vec<u8>, String>>) -> Piece {
    let m = &t.mesh;
    // (a mesh counts up from the south and a photograph down from the north)
    let mut ground: Vec<Corner> = m.pos.chunks_exact(3).zip(m.norm.chunks_exact(3)).zip(m.uv.chunks_exact(2)).map(|((p, n), u)| Corner { at: [p[0], p[1], p[2]], n: way([n[0], n[1], n[2]]), uv: [u[0], 1.0 - u[1]] }).collect();
    let mut idx = m.idx.clone();
    let s = Streets::new(t, plan).all();
    for b in s.banks { let f = ground.len() as u32; ground.extend(b); idx.extend([f, f + 2, f + 1, f + 1, f + 2, f + 3]) }
    Piece { ground, idx, solid: solid(t, &plan.buildings), ways: s.ways, way_idx: s.idx, photo: photo.map(|b| b.ok().and_then(|b| image::load_from_memory(&b).ok()).map_or(vec![], |p| levels(p.to_rgba8()))), cover: cover(t, plan) }
}
/// what grows on a tile, as shaders/ground.wgsl reads it
fn cover(t: &Tile, plan: &Plan) -> Option<Vec<Level>> {
    const N: u32 = 256;
    const EACH: u32 = 4;
    let c = t.crowns.as_ref()?;
    let tall: Vec<u8> = (0..(N / EACH).pow(2)).map(|i| {
        let at = |v: u32| (f64::from(v * EACH) + f64::from(EACH) / 2.0) / f64::from(N);
        let p = t.spot(at(i % (N / EACH)), at(i / (N / EACH)));
        // a highway's own ground is mown, whatever field the map says it runs through
        let mown = || plan.roads.edge(p[0], p[1], |w| plan.roads[w].rank < 4.0).is_some_and(|h| h.d < 14.0);
        match plan.zone(p[0], p[1]) { Some(Zone::Kept) => 0, _ if mown() => 0, Some(Zone::Rural) => 255, None => plan.roads.line(p[0], p[1], 64.0).map_or(191, |h| if plan.roads[h.who].rank >= 5.5 { 0 } else { 255 }) }
    }).collect();
    let rgba = RgbaImage::from_fn(N, N, |x, y| {
        let (i, k) = ((x as usize * 2 + 1) * c.w / (2 * N as usize), (y as usize * 2 + 1) * c.h / (2 * N as usize));
        image::Rgba([((c.data[k * c.w + i] - 1.5) * 60.0).clamp(0.0, 255.0) as u8, 255, tall[((y / EACH) * (N / EACH) + x / EACH) as usize], 255])
    });
    Some(levels(rgba))
}
/// a photograph and its smaller copies
pub(crate) fn levels(first: RgbaImage) -> Vec<Level> {
    let mut all = vec![first];
    while let Some(l) = all.last().filter(|l| l.width() > 1 && l.height() > 1) { let next = thumbnail(l, l.width() / 2, l.height() / 2); all.push(next) }
    all.into_iter().map(|l| Level { size: [l.width(), l.height()], rgba: l.into_raw() }).collect()
}
fn solid(t: &Tile, houses: &[Building]) -> Vec<Paint> {
    let mut out: Vec<Paint> = vec![];
    let mut tri = |a: V, b: V, c: V, n: [f32; 3], tint: [f32; 3]| for p in [a, b, c] { out.push(Paint { at: p.map(|v| v as f32), n: way(n), tint: [tint[0], tint[1], tint[2], 1.0].map(|v| (v * 255.0).round() as u8) }) };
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
