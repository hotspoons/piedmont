//! The scene as rays meet it. Each piece of the map is one structure of its triangles; each shape that stands about or
//! moves, and each kind of tree, is one that is used again and again. All that stand somewhere make up the whole, which
//! is put together again whenever any of them is another.
//!
//! Beside each stands a row that says what its corners mean (`Row` of hit.wgsl): a ray gives back a number and a triangle,
//! and the row turns that into a place in the `Arena`.
use crate::{arena::{Arena, Span}, bytes};
use piedmont_render::{far_idx, Block, Corner, Gpu, House, Piece, Plant, Shapes, Sprig, Thing, Tree, Wave, Way, DARK, OFF};
use std::{collections::BTreeMap, rc::Rc};
use wgpu::{AccelerationStructureFlags as Flags, AccelerationStructureGeometryFlags as Geometry, AccelerationStructureUpdateMode as Mode, BlasTriangleGeometrySizeDescriptor as Size};

/// what a row's corners are; the same numbers as in hit.wgsl
mod kind { pub const GROUND: u32 = 0; pub const WAY: u32 = 1; pub const HOUSE: u32 = 2; pub const WATER: u32 = 3; pub const THING: u32 = 4; pub const LEAF: u32 = 5; pub const WOOD: u32 = 6; pub const FAR: u32 = 7; pub const BLOCK: u32 = 8; }
/// `a`: kind and the chunks of corners and of triangles, where both begin, which photograph; `b`: a thing's own four colours, or a tree's marks
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Row { a: [u32; 4], b: [u32; 4], c: [f32; 4] }
/// m: nothing small is drawn from further off, as in the other renderer (`things::PROPS`)
const PROPS: f32 = 420.0;
/// m the eye goes before what stands about is chosen again
const STEP: f64 = 24.0;

/// triangles in the arena and the structure over them
struct Mesh { blas: wgpu::Blas, rows: Vec<Row>, spans: Vec<Rc<Span>> }
struct Tile { mesh: Option<Mesh>, slot: u32, trees: Vec<Tree>, props: Vec<Thing>, round: ([f32; 3], f32) }
struct Land { quarters: [Option<(wgpu::Blas, Row)>; 4], span: Option<Rc<Span>>, slot: u32 }
/// a kind of tree: its size, and the share its leaves grew by
struct Kind { mesh: Mesh, size: [f32; 2], wood: u32 }
/// one part of a mesh to be: corners already in the arena, `count` triangles' corners from `from` on
struct Part { corners: Rc<Span>, stride: u64, idx: Rc<Span>, from: u32, count: u32, solid: bool }

pub struct World {
    pub arena: Arena, tiles: BTreeMap<(u32, u32), Tile>, lands: BTreeMap<(u32, u32, u32), Land>, shown: Vec<((u32, u32, u32), [bool; 4])>, far: Option<Rc<Span>>, grids: BTreeMap<(u64, usize), Rc<Span>>,
    kinds: Vec<Option<Kind>>, shapes: Vec<Option<Mesh>>, reach: Vec<f32>, cube: Option<Mesh>,
    /// the photographs and what grows on them, by twice the slot and the one after
    pub photos: Vec<Option<[wgpu::TextureView; 2]>>, /** another whenever they are */ pub stamp: u64,
    pub tlas: Option<wgpu::Tlas>, room: u32, pub rows: Option<wgpu::Buffer>,
    /// how many instances and rows are of what does not move, and where the eye was when they were chosen
    fixed: Option<([f64; 3], f32, usize, Vec<Row>)>, moving: u64, pub count: usize, pub triangles: u64, /** what found no room */ pub lost: u32,
}
fn blas(g: &Gpu, a: &Arena, parts: &[Part]) -> wgpu::Blas {
    let sizes: Vec<Size> = parts.iter().map(|p| Size { vertex_format: wgpu::VertexFormat::Float32x3, vertex_count: (u64::from(p.corners.len) * 4 / p.stride) as u32, index_format: Some(wgpu::IndexFormat::Uint32), index_count: Some(p.count), flags: if p.solid { Geometry::OPAQUE } else { Geometry::NO_DUPLICATE_ANY_HIT_INVOCATION } }).collect();
    let b = g.device.create_blas(&wgpu::CreateBlasDescriptor { label: Some("piece"), flags: Flags::PREFER_FAST_TRACE, update_mode: Mode::Build }, wgpu::BlasGeometrySizeDescriptors::Triangles { descriptors: sizes.clone() });
    let geometry = parts.iter().zip(&sizes).map(|(p, size)| wgpu::BlasTriangleGeometry { size, vertex_buffer: a.buffer(*p.corners), first_vertex: (u64::from(p.corners.from) * 4 / p.stride) as u32, vertex_stride: p.stride, index_buffer: Some(a.buffer(*p.idx)), first_index: Some(p.idx.from + p.from), transform_buffer: None, transform_buffer_offset: None }).collect();
    let mut e = g.device.create_command_encoder(&Default::default());
    e.build_acceleration_structures([&wgpu::BlasBuildEntry { blas: &b, geometry: wgpu::BlasGeometries::TriangleGeometries(geometry) }], []);
    g.queue.submit([e.finish()]);
    b
}
fn row(kind: u32, corners: Span, idx: Span, from: u32, photo: u32) -> Row { Row { a: [kind | corners.chunk << 8 | idx.chunk << 16, corners.from, idx.from + from, photo], ..Row::default() } }
/// the three rows of a place that is only somewhere
const HERE: [f32; 12] = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0];
fn flat(m: &[[f32; 4]; 3]) -> [f32; 12] { std::array::from_fn(|i| m[i / 4][i % 4]) }
fn far(at: [f32; 3], eye: [f64; 3]) -> f32 { (0..3).map(|i| (at[i] - eye[i] as f32).powi(2)).sum::<f32>().sqrt() }

impl World {
    pub fn new(g: &Gpu, s: &Shapes) -> World {
        let mut w = World { arena: Arena::new(&g.device), tiles: BTreeMap::new(), lands: BTreeMap::new(), shown: vec![], far: None, grids: BTreeMap::new(), kinds: vec![], shapes: vec![], reach: s.parts.iter().map(|p| p.2).collect(), cube: None, photos: vec![], stamp: 0, tlas: None, room: 0, rows: None, fixed: None, moving: 0, count: 0, triangles: 0, lost: 0 };
        if let (Some(c), Some(i)) = (w.put(g, &s.corners, 6), w.put(g, &s.idx, 1)) {
            for (from, count, _) in &s.parts {
                let mesh = (*count > 0).then(|| Mesh { blas: blas(g, &w.arena, &[Part { corners: c.clone(), stride: 24, idx: i.clone(), from: *from, count: *count, solid: true }]), rows: vec![row(kind::THING, *c, *i, *from, 0)], spans: vec![] });
                w.shapes.push(mesh);
            }
        }
        // a cube from -1 to 1, a side's four corners after the other
        let mut at: Vec<[f32; 3]> = vec![];
        for face in 0..6 { for (u, v) in [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)] { let s = if face % 2 == 0 { 1.0 } else { -1.0 }; let mut p = [0.0; 3]; (p[face / 2], p[(face / 2 + 1) % 3], p[(face / 2 + 2) % 3]) = (s, u, v); at.push(p) } }
        let idx: Vec<u32> = (0..6).flat_map(|f| [0, 1, 2, 0, 2, 3].map(|i| f * 4 + i)).collect();
        if let (Some(c), Some(i)) = (w.put(g, &at, 3), w.put(g, &idx, 1)) { w.cube = Some(Mesh { blas: blas(g, &w.arena, &[Part { corners: c.clone(), stride: 12, idx: i.clone(), from: 0, count: 36, solid: true }]), rows: vec![row(kind::BLOCK, *c, *i, 0, 0)], spans: vec![] }) }
        w
    }
    fn put<T: Copy>(&mut self, g: &Gpu, v: &[T], step: u32) -> Option<Rc<Span>> {
        if v.is_empty() { return None }
        let s = self.arena.put(g, bytes(v), step);
        if s.is_none() { self.lost += 1 }
        s.map(Rc::new)
    }
    fn free(&mut self, spans: Vec<Rc<Span>>) { for s in spans { if let Ok(s) = Rc::try_unwrap(s) { self.arena.free(s) } } }
    /// a place for a pair of pictures
    fn slot(&mut self, pair: [wgpu::TextureView; 2]) -> u32 {
        self.stamp += 1;
        let i = self.photos.iter().position(Option::is_none).unwrap_or_else(|| { self.photos.push(None); self.photos.len() - 1 });
        self.photos[i] = Some(pair);
        i as u32
    }
    pub fn bud(&mut self, kinds: usize) { self.kinds = (0..kinds).map(|_| None).collect(); self.fixed = None }
    pub fn plant(&mut self, g: &Gpu, p: &Plant) {
        for (k, t) in &p.grown {
            // what is left of a thin crown's leaves is drawn a little larger (`sprig` of flora.wgsl)
            let mut corners = t.corners.clone();
            if p.share < 0.999 {
                let more = (1.0 / p.share.max(1e-3).sqrt()).min(1.25) - 1.0;
                let mut leaf = vec![false; corners.len()];
                for i in &t.idx[..t.leaf_to[0] as usize] { leaf[*i as usize] = true }
                for (c, _) in corners.iter_mut().zip(leaf).filter(|c| c.1) { for i in 0..3 { c.at[i] += f32::from(c.off[i]) / 32767.0 * OFF * more } }
            }
            let (Some(c), Some(i)) = (self.put::<Sprig>(g, &corners, 8), self.put(g, &t.idx, 1)) else { continue };
            let part = |from, count, solid| Part { corners: c.clone(), stride: 32, idx: i.clone(), from, count, solid };
            let (mut parts, mut rows) = (vec![], vec![]);
            if t.leaf_to[0] > 0 { parts.push(part(0, t.leaf_to[0], false)); rows.push(row(kind::LEAF, *c, *i, 0, 0)) }
            if t.bark_to[0] > 0 { parts.push(part(t.bark, t.bark_to[0], true)); rows.push(row(kind::WOOD, *c, *i, t.bark, 0)) }
            if parts.is_empty() { continue }
            let mesh = Mesh { blas: blas(g, &self.arena, &parts), rows, spans: vec![] };
            if self.kinds.len() <= *k { self.kinds.resize_with(k + 1, || None) }
            self.kinds[*k] = Some(Kind { mesh, size: [t.height, t.radius], wood: t.bark });
        }
        self.fixed = None;
    }
    pub fn tile(&mut self, g: &Gpu, key: (u32, u32), p: &Piece, pair: [wgpu::TextureView; 2]) {
        self.drop_tile(key);
        self.fixed = None;
        let slot = self.slot(pair);
        let (mut parts, mut rows, mut spans) = (vec![], vec![], vec![]);
        // (most of the ground is one and the same grid)
        let grid = (p.grid, p.idx.len());
        let idx = match self.grids.get(&grid) { Some(i) => Some(i.clone()), None => { let i = self.put(g, &p.idx, 1); if let Some(i) = &i { self.grids.insert(grid, i.clone()); } i } };
        let ground = self.put::<Corner>(g, &p.ground, 7);
        // The ground far off is coarser than the streets were laid on and stands over them here and there, and two streets lie on the same place where they meet. The other renderer
        // draws the one that is to be seen as if nearer (road.wgsl); here it is laid higher, by a hand far off and by a finger near by.
        let lift = if p.cover.is_some() { 0.0 } else { 0.35 };
        let ways: Vec<Way> = p.ways.iter().map(|w| Way { at: [w.at[0], w.at[1] + lift + 0.02 * if w.kind[0] == 0 { f32::from(w.n[3]) / 32767.0 } else { 1.0 }, w.at[2]], ..*w }).collect();
        let more = [(self.put::<Way>(g, &ways, 14), self.put(g, &p.way_idx, 1), 56, kind::WAY), (self.put::<House>(g, &p.houses, 16), self.put(g, &p.house_idx, 1), 64, kind::HOUSE), (self.put::<Wave>(g, &p.water, 9), self.put(g, &p.water_idx, 1), 36, kind::WATER)];
        for (c, i, stride, what) in std::iter::once((ground, idx, 28, kind::GROUND)).chain(more) {
            let (Some(c), Some(i)) = (c, i) else { continue };
            rows.push(row(what, *c, *i, 0, slot));
            self.triangles += u64::from(i.len) / 3;
            parts.push(Part { corners: c.clone(), stride, count: i.len, idx: i.clone(), from: 0, solid: true });
            spans.extend([c, i]);
        }
        let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
        for at in p.ground.iter().map(|c| c.at) { for i in 0..3 { lo[i] = lo[i].min(at[i]); hi[i] = hi[i].max(at[i]) } }
        let round = ([0, 1, 2].map(|i| (lo[i] + hi[i]) / 2.0), (0..3).map(|i| (hi[i] - lo[i]).powi(2)).sum::<f32>().sqrt() / 2.0);
        let mesh = (!parts.is_empty()).then(|| Mesh { blas: blas(g, &self.arena, &parts), rows, spans });
        self.tiles.insert(key, Tile { mesh, slot, trees: p.trees.clone(), props: p.props.clone(), round });
    }
    fn drop_tile(&mut self, key: (u32, u32)) {
        let Some(t) = self.tiles.remove(&key) else { return };
        self.photos[t.slot as usize] = None;
        self.stamp += 1;
        if let Some(m) = t.mesh { self.triangles -= m.spans.iter().skip(1).step_by(2).map(|i| u64::from(i.len) / 3).sum::<u64>(); self.free(m.spans) }
        let unused: Vec<_> = self.grids.iter().filter(|g| Rc::strong_count(g.1) == 1).map(|g| *g.0).collect();
        for k in unused { let s = self.grids.remove(&k); self.free(s.into_iter().collect()) }
        self.fixed = None;
    }
    /// What was broken off is not drawn here any more. (A wall is a part of its tile's one structure, and stays to be seen.)
    pub fn lose(&mut self, key: (u32, u32), part: &piedmont_render::Part) {
        use piedmont_render::Part::{Props, Tree};
        let Some(t) = self.tiles.get_mut(&key) else { return };
        match *part { Props(a, b) => for p in &mut t.props[a as usize..b as usize] { p.shape = DARK }, Tree(i) => t.trees[i as usize].tall = 0.0, _ => return }
        self.fixed = None
    }
    pub fn keep(&mut self, f: &dyn Fn((u32, u32)) -> bool) { for k in self.tiles.keys().copied().filter(|k| !f(*k)).collect::<Vec<_>>() { self.drop_tile(k) } }
    pub fn land(&mut self, g: &Gpu, key: (u32, u32, u32), ground: &[Corner], pair: [wgpu::TextureView; 2]) {
        self.drop_land(key);
        self.fixed = None;
        if self.far.is_none() { let i: Vec<u32> = far_idx().into_iter().map(u32::from).collect(); self.far = self.put(g, &i, 1) }
        let slot = self.slot(pair);
        let (span, Some(idx)) = (self.put::<Corner>(g, ground, 7), self.far.clone()) else { return };
        let count = idx.len / 4;
        let quarters = std::array::from_fn(|q| span.as_ref().map(|c| { let from = q as u32 * count; (blas(g, &self.arena, &[Part { corners: c.clone(), stride: 28, idx: idx.clone(), from, count, solid: true }]), row(kind::FAR, **c, *idx, from, slot)) }));
        self.lands.insert(key, Land { quarters, span, slot });
    }
    fn drop_land(&mut self, key: (u32, u32, u32)) {
        let Some(l) = self.lands.remove(&key) else { return };
        self.photos[l.slot as usize] = None;
        (self.stamp, self.fixed) = (self.stamp + 1, None);
        self.free(l.span.into_iter().collect());
    }
    pub fn keep_far(&mut self, f: &dyn Fn((u32, u32, u32)) -> bool) { for k in self.lands.keys().copied().filter(|k| !f(*k)).collect::<Vec<_>>() { self.drop_land(k) } }
    pub fn show_far(&mut self, s: &[((u32, u32, u32), [bool; 4])]) { if self.shown != s { self.shown = s.to_vec(); self.fixed = None } }

    /// What stands where, for this picture. True: something is another than in the last one. `reach`: how far trees are looked for, m.
    pub fn aim(&mut self, g: &Gpu, eye: [f64; 3], reach: f32, things: &[Thing], blocks: &[Block]) -> bool {
        // (what moves, as one number: to know whether anything did)
        let moving = bytes_of(things, blocks);
        let stale = self.fixed.as_ref().is_none_or(|(at, r, ..)| *r != reach || (0..3).any(|i| (at[i] - eye[i]).abs() > STEP));
        if !stale && moving == self.moving && self.tlas.is_some() { return false }
        self.moving = moving;
        let add = |to: &mut Vec<wgpu::TlasInstance>, rows: &mut Vec<Row>, blas: &wgpu::Blas, m: [f32; 12], new: &[Row]| { to.push(wgpu::TlasInstance::new(blas, m, rows.len() as u32, 0xff, 0, wgpu::AccelerationStructureInstanceFlags::empty())); rows.extend_from_slice(new) };
        let put = |to: &mut Vec<wgpu::TlasInstance>, rows: &mut Vec<Row>, t: &Thing| if t.shape != DARK { if let Some(Some(m)) = self.shapes.get(t.shape as usize) { add(to, rows, &m.blas, flat(&t.m), &[Row { b: t.tint.map(u32::from_le_bytes), ..m.rows[0] }]) } };
        let (mut all, mut rows) = (vec![], vec![]);
        // (the structure wants every one of its places told; those that stay are only not made up again)
        if stale {
            for m in self.tiles.values().filter_map(|t| t.mesh.as_ref()) { add(&mut all, &mut rows, &m.blas, HERE, &m.rows) }
            for (l, q) in self.shown.iter().filter_map(|(k, q)| Some((self.lands.get(k)?, q))) { for (blas, r) in l.quarters.iter().zip(q).filter(|q| *q.1).filter_map(|q| q.0.as_ref()) { add(&mut all, &mut rows, blas, HERE, &[*r]) } }
            for t in self.tiles.values().filter(|t| far(t.round.0, eye) - t.round.1 < reach) { for t in &t.trees {
                let Some(Some(k)) = self.kinds.get(t.set[0] as usize) else { continue };
                if t.tall <= 0.0 || far(t.at, eye) > reach { continue }
                let (y, wide, yaw) = (t.tall / k.size[0], f32::from(t.turn[1]) / 65535.0 * 4.0, f32::from(t.turn[0]) / 65535.0 * std::f32::consts::TAU);
                let ((s, c), x) = (yaw.sin_cos(), y * wide);
                let own: Vec<Row> = k.mesh.rows.iter().map(|r| Row { b: [u32::from_le_bytes(t.set), k.wood, 0, 0], c: [t.tall, wide, 0.0, 0.0], ..*r }).collect();
                add(&mut all, &mut rows, &k.mesh.blas, [c * x, 0.0, s * x, t.at[0], 0.0, y, 0.0, t.at[1], -s * x, 0.0, c * x, t.at[2]], &own);
            } }
            for t in self.tiles.values().filter(|t| far(t.round.0, eye) - t.round.1 < PROPS).flat_map(|t| &t.props) {
                let up = (0..3).map(|k| (0..3).map(|i| t.m[i][k] * t.m[i][k]).sum::<f32>()).fold(0.0, f32::max).sqrt();
                let size = self.reach.get(t.shape as usize).map_or(0.0, |r| r * up);
                if far([t.m[0][3], t.m[1][3], t.m[2][3]], eye) < (size * 300.0).min(PROPS) { put(&mut all, &mut rows, t) }
            }
            self.fixed = Some((eye, reach, all.len(), rows.clone()));
        } else if let Some((.., kept)) = &self.fixed { rows.clone_from(kept) }
        let first = self.fixed.as_ref().map_or(0, |f| f.2);
        let mut late = if stale { all.split_off(first) } else { vec![] };
        for t in things { put(&mut late, &mut rows, t) }
        if let Some(cube) = &self.cube { for b in blocks { let m = &b.m; add(&mut late, &mut rows, &cube.blas, [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]], &[Row { c: b.tint, ..cube.rows[0] }]) } }
        self.count = first + late.len();
        // a larger one, if there is no room: everything has to be told to it again
        if self.count as u32 > self.room || self.tlas.is_none() {
            self.room = (self.count as u32 + self.count as u32 / 4).next_multiple_of(1024).min(g.device.limits().max_tlas_instance_count);
            let was = self.tlas.replace(g.device.create_tlas(&wgpu::CreateTlasDescriptor { label: Some("all"), max_instances: self.room, flags: Flags::PREFER_FAST_TRACE, update_mode: Mode::Build }));
            self.stamp += 1;
            if let (false, Some(was)) = (stale, was) { all = (0..first).filter_map(|i| was[i].clone()).collect() }
        }
        let t = self.tlas.as_mut().unwrap();
        for (i, v) in all.into_iter().enumerate() { t[i] = Some(v) }
        for (i, v) in late.into_iter().enumerate().take(self.room as usize - first) { t[first + i] = Some(v) }
        for i in self.count..self.room as usize { if t[i].is_some() { t[i] = None } }
        let need = std::mem::size_of_val(&rows[..]) as u64;
        if self.rows.as_ref().is_none_or(|b| b.size() < need) { self.stamp += 1; self.rows = Some(g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: rows"), size: (need + need / 4).next_multiple_of(4096).max(4096), usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false })) }
        g.queue.write_buffer(self.rows.as_ref().unwrap(), 0, bytes(&rows));
        let mut e = g.device.create_command_encoder(&Default::default());
        e.build_acceleration_structures([], [self.tlas.as_ref().unwrap()]);
        g.queue.submit([e.finish()]);
        true
    }
}
/// one number for all that moves, another when any of it does
fn bytes_of(things: &[Thing], blocks: &[Block]) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64 ^ (things.len() as u64) << 32 ^ blocks.len() as u64;
    let mut add = |v: u32| h = (h ^ u64::from(v)).wrapping_mul(0x9e37_79b9_7f4a_7c15).rotate_left(29);
    for t in things { add(t.shape); t.m.iter().flatten().for_each(|v| add(v.to_bits())); t.tint.iter().for_each(|v| add(u32::from_le_bytes(*v))) }
    for b in blocks { b.m.iter().chain(&b.tint).for_each(|v| add(v.to_bits())) }
    h
}
