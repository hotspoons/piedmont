//! The ground, the roads and the houses of a map as the renderer's pieces, made as the engine's tiles come and go.
use image::{imageops::thumbnail, RgbaImage};
use piedmont_engine::{files::{breath, Files, Work}, plan::{Plan, Zone}, site::{Key, Site, Tile}};
use crate::{drives::{floor, Garage, Town}, house::Build, street::Streets};
use piedmont_core::terrain::rim;
use piedmont_render::{way, Corner, Gpu, Level, Piece, Scene};
use std::{collections::{BTreeMap, BTreeSet}, sync::Arc};

/// how many pieces are asked for before the first of them is there
const AHEAD: usize = 12;
/// a piece that was made, and of which tile
pub struct Made { key: Key, fine: bool, piece: Piece }
/// `files` answers under the map's `web` directory, as the engine's do
pub struct Dress { files: Box<dyn Files<Made>>, asked: BTreeSet<(Key, bool)>, have: BTreeMap<Key, bool>, town: Option<Arc<Town>> }
impl Dress {
    pub fn new(files: Box<dyn Files<Made>>) -> Self { Dress { files, asked: BTreeSet::new(), have: BTreeMap::new(), town: None } }
    /// Brings what is on the card in line with the tiles there are; `all`: waits until it is, where one can wait.
    pub fn sync(&mut self, g: &Gpu, scene: &mut Scene, site: Option<&mut Site>, all: bool) {
        let Some(site) = site else { return };
        // (a large map's towns are read a piece at a time, and each tile makes its own out of what lies round it)
        if site.pieces() { self.town = None } else if self.town.as_ref().is_none_or(|t| !Arc::ptr_eq(&t.plan, &site.plan)) { self.town = Some(Arc::new(Town::new(site.plan.clone()))) }
        self.have.retain(|k, _| site.tiles.contains_key(k));
        scene.keep(|k| site.tiles.contains_key(&k));
        // (not all at once: by the time the last one is made, something else may be nearer)
        for t in site.nearest() {
            if !all && self.asked.len() >= AHEAD { break }
            if self.have.get(&t.key) == Some(&t.fine) || self.asked.contains(&(t.key, t.fine)) { continue }
            let (town, laid) = (self.town.clone(), site.laid(t.key));
            if town.is_none() && laid.is_none() { continue }
            self.asked.insert((t.key, t.fine));
            let (t, new) = (t.clone(), !scene.has(t.key));
            self.files.want(Work::new(new.then(|| t.photo.clone()), move |b| async move {
                let town = match (town, laid) { (Some(t), _) => t, (None, Some((parts, lo, hi))) => { let p = Plan::join(&parts, lo, hi).await; drop(parts); Arc::new(Town::new(Arc::new(p))) } _ => unreachable!("there is one or the other") };
                Made { key: t.key, fine: t.fine, piece: piece(&t, &town, new.then_some(b)).await }
            }));
        }
        loop {
            let Some(m) = self.files.arrived(all && !self.asked.is_empty()) else { break };
            self.asked.remove(&(m.key, m.fine));
            // (a tile that was let go or changed while it was being made is not wanted any more)
            // Nor is one without its photograph, if the piece that had it is gone: it is asked for again.
            if site.tiles.get(&m.key).is_some_and(|t| t.fine == m.fine) && (m.piece.photo.is_some() || scene.has(m.key)) { scene.put(g, m.key, &m.piece); self.have.insert(m.key, m.fine); site.weighs(m.key, m.fine, scene.weight(m.key)) }
            // one a picture is enough to keep up, and does not show
            if !all { break }
        }
    }
    /// pieces that are being made
    pub fn waiting(&self) -> usize { self.asked.len() }
}
/// `photo`: the photograph's bytes, or why there are none; none at all where the card has it already
async fn piece(t: &Tile, town: &Town, photo: Option<Result<Vec<u8>, String>>) -> Piece {
    let m = &t.mesh;
    // (a mesh counts up from the south and a photograph down from the north)
    let mut ground: Vec<Corner> = m.pos.chunks_exact(3).zip(m.norm.chunks_exact(3)).zip(m.uv.chunks_exact(2)).map(|((p, n), u)| Corner { at: [p[0], p[1], p[2]], n: way([n[0], n[1], n[2]]), uv: [u[0], 1.0 - u[1]] }).collect();
    let mut idx = m.idx.clone();
    breath().await;
    let s = Streets::new(t, town).await.all().await;
    // (the wall round the edge begins at the posts there, and goes down with them)
    let edge = rim(m.cols, m.rows);
    for (c, down) in ground.iter_mut().zip(s.sunk.iter().chain(edge.iter().chain(&edge).map(|r| &s.sunk[*r]))) { c.at[1] -= down }
    let Build { v: houses, idx: mut house_idx, fronts } = stands(t, town).await;
    let plain = house_idx.len() as u32;
    house_idx.extend(fronts);
    for b in s.banks { let f = ground.len() as u32; ground.extend(b); idx.extend([f, f + 2, f + 1, f + 1, f + 2, f + 3]) }
    let cover = cover(t, &town.plan).await;
    breath().await;
    let photo = match photo {
        Some(b) => { let p = b.ok().and_then(|b| image::load_from_memory(&b).ok()).map(|p| p.to_rgba8()); breath().await; Some(p.map_or(vec![], levels)) }
        None => None,
    };
    breath().await;
    Piece { ground, idx, houses, house_idx, plain, ways: s.ways, way_idx: s.idx, photo, cover }
}
/// what grows on a tile, as shaders/ground.wgsl reads it
async fn cover(t: &Tile, plan: &Plan) -> Option<Vec<Level>> {
    const N: u32 = 256;
    const EACH: u32 = 4;
    let c = t.crowns.as_ref()?;
    let of = |i: u32| {
        let at = |v: u32| (f64::from(v * EACH) + f64::from(EACH) / 2.0) / f64::from(N);
        let p = t.spot(at(i % (N / EACH)), at(i / (N / EACH)));
        // a highway's own ground is mown, whatever field the map says it runs through
        let mown = || plan.roads.edge(p[0], p[1], |w| plan.roads[w].rank < 4.0).is_some_and(|h| h.d < 14.0);
        match plan.zone(p[0], p[1]) { Some(Zone::Kept) => 0, _ if mown() => 0, Some(Zone::Rural) => 255, None => plan.roads.line(p[0], p[1], 64.0).map_or(191, |h| if plan.roads[h.who].rank >= 5.5 { 0 } else { 255 }) }
    };
    let mut tall: Vec<u8> = vec![];
    for i in 0..N / EACH { tall.extend((0..N / EACH).map(|k| of(i * (N / EACH) + k))); if i % 8 == 7 { breath().await } }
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
/// what stands on it: every building whose middle is on this tile, whole where the tile is fine
async fn stands(t: &Tile, town: &Town) -> Build {
    let mut out = Build::default();
    let ground = |x: f64, y: f64| t.beside(x, -y);
    for (i, b) in town.plan.buildings.iter().enumerate() {
        if t.ground(b.mid[0], b.mid[1]).is_none() { continue }
        breath().await;
        let (street, garage) = if t.fine { let h = town.house(i); (h.street, h.garage.map(|g| Garage { z: floor(&b.ring.iter().map(|p| [p[0], -p[1]]).collect::<Vec<_>>(), &g, &ground), ..g })) } else { (None, None) };
        out.building(b, &ground, street, garage, t.fine);
    }
    out
}
#[cfg(test)]
mod timing {
    use super::*;
    use std::time::Instant;
    /// Every piece of a real map, and the longest that any goes on without a breath: a page has a few milliseconds.
    #[test]
    #[ignore = "reads a baked map; says how long each piece takes"]
    fn no_piece_holds_its_breath() {
        let mut s = piedmont_os::site(std::path::Path::new(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into()))).unwrap();
        s.settle(0.0, 0.0);
        let town = Arc::new(Town::new(s.plan.clone()));
        let mut most = 0f64;
        for t in s.nearest() {
            let (t, town) = (t.clone(), town.clone());
            let photo = std::fs::read(format!("/workspace/piedmont/data/sites/crofton-md/web/{}", t.photo)).map_err(|e| e.to_string());
            let (key, fine) = (t.key, t.fine);
            let mut w = Work::new(None, move |b| async move { piece(&t, &town, Some(b)).await }).make(photo);
            let (mut all, mut worst, mut n) = (0.0, (0.0, 0), 0);
            let p = loop { let at = Instant::now(); let p = w.more(); let ms = at.elapsed().as_secs_f64() * 1e3; all += ms; if ms > worst.0 { worst = (ms, n) } n += 1; if let Some(p) = p { break p } };
            if fine || worst.0 > 4.0 { println!("{key:?} {} {all:.1} ms in {n} breaths, the longest {:.1} (the {}th); {} corners of streets, {} of houses", if fine { "fine" } else { "coarse" }, worst.0, worst.1, p.ways.len(), p.houses.len()) }
            most = most.max(worst.0);
        }
        println!("the longest breath: {most:.1} ms");
    }
}
