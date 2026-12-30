//! Grass, clumps and fallen leaves as triangles: a square patch of each is planted on the card (plant.wgsl) when the eye
//! comes near it, thinner the farther off it is, and planted again when it is to be another. What is counted here is which
//! patches there are; how many blades each has and how wide they are is the other renderer's rule (render/src/meadow.rs).
use crate::{arena::Span, works::Works, world::{row, World, GRASS}, Row};
use piedmont_render::Gpu;
use std::{collections::BTreeMap, rc::Rc};
use wgpu::{AccelerationStructureFlags as Flags, AccelerationStructureUpdateMode as Mode};

/// how far blades, clumps and leaves stand, and how large a patch of each is, m
const REACH: [f64; 3] = [42.0, 190.0, 32.0];
const PATCH: [f64; 3] = [4.0, 16.0, 4.0];
/// how far outside its patch a thing may come up, m (`rooted` of sward.wgsl)
const STRAY: [f64; 3] = [0.5, 5.0, 0.0];
const QUALITY: f64 = 0.5;
/// the share of all blades a patch holds, and the joints in a blade
const BLADES: [(f64, u32); 10] = [(0.5, 3), (0.35, 3), (0.25, 3), (0.17, 2), (0.12, 2), (0.08, 2), (0.055, 1), (0.035, 1), (0.022, 1), (0.013, 1)];
const TUFTS: [(f64, u32); 4] = [(0.5, 1), (0.3, 1), (0.17, 1), (0.1, 1)];
const LEAVES: [(f64, u32); 4] = [(0.5, 1), (0.3, 1), (0.15, 1), (0.07, 1)];
/// words to a corner, as hit.wgsl has them
const STRIDE: u32 = 6;
/// words planted for one picture of many, and for one on its own
const AT_ONCE: [u32; 2] = [1 << 20, 24 << 20];

/// `Job` of plant.wgsl
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Job { at: [f32; 2], kind: u32, joints: u32, count: u32, to: u32, reach: f32, spare: u32 }
type Key = (usize, i64, i64);
struct Patch { which: usize, span: Rc<Span>, blas: wgpu::Blas, /** its number (works.rs), and what stood here until that is finished */ made: u64, was: Option<Box<Patch>>, row: Row, /** its middle, how high the ground is there and how it rises east and south */ at: [f32; 5], /** the ground under it is another */ old: bool }
/// what is to be planted now
pub struct Batch { pub jobs: Vec<Job>, news: Vec<(Key, Patch)>, pub words: u32 }
#[derive(Default)]
pub struct Grass { patches: BTreeMap<Key, Patch>, /** the triangles of blades of one, two and three joints, and of leaves */ idx: Vec<Rc<Span>>, /** another whenever a patch is */ pub stamp: u64, pub triangles: u64, /** how much of it is wanted: 1 is as much as the other renderer has */ much: f64 }
fn of(kind: usize) -> &'static [(f64, u32)] { match kind { 0 => &BLADES, 1 => &TUFTS, _ => &LEAVES } }
/// how many are in a patch, the corners of one, and its triangles
fn count(kind: usize, which: usize) -> (u32, u32, u32) {
    let (s, j) = of(kind)[which];
    match kind { 0 => ((1600.0 * s).round() as u32 * 16, j * 2 + 1, j * 2 - 1), 1 => ((900.0 * s) as u32 * 7, 3, 1), _ => ((170.0 * s) as u32 * 16, 6, 4) }
}
/// a patch's middle, how high the ground is there, and how it rises
fn lies(x: f64, z: f64, r: f64, ground: &dyn Fn(f64, f64) -> Option<f64>) -> [f32; 5] {
    let y = ground(x, z).unwrap_or(0.0);
    let at = |x: f64, z: f64| ground(x, z).unwrap_or(y);
    [x as f32, z as f32, y as f32, ((at(x + r, z) - at(x - r, z)) / (2.0 * r)) as f32, ((at(x, z + r) - at(x, z - r)) / (2.0 * r)) as f32]
}
/// the share that is to stand at a distance
fn need(kind: usize, near: f64) -> f64 { QUALITY * match kind { 0 => (6.0 / near.max(0.01)).powf(1.6), 1 => (near.max(1.0) / (REACH[1] * 0.2083)).powf(-1.2), _ => (5.0 / near.max(0.01)).powf(1.3) }.min(1.0) }
impl Grass {
    /// another share of all grass: what stands is looked over with the next picture
    pub fn much(&mut self, v: f64) { self.much = v }
    /// what is not there yet and ought to be, the nearest first; none: all is
    pub fn wants(&mut self, g: &Gpu, w: &mut World, eye: [f64; 3], still: bool, ground: &dyn Fn(f64, f64) -> Option<f64>) -> Option<Batch> {
        if self.idx.is_empty() {
            let blades = |segs: u32, n: u32| -> Vec<u32> { (0..n).flat_map(|b| { let o = b * (segs * 2 + 1); (0..segs - 1).flat_map(move |k| [0, 1, 2, 1, 3, 2].map(|i| o + k * 2 + i)).chain([0, 1, 2].map(move |i| o + segs * 2 - 2 + i)) }).collect() };
            let leaves = (0..1360).flat_map(|l| [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4].map(|i| l * 6 + i)).collect();
            for v in [blades(1, 3150), blades(2, 4352), blades(3, 12_800), leaves] { self.idx.push(w.put(g, &v, 1)?) }
        }
        for (at, r) in w.turned.drain(..) { for (k, p) in &mut self.patches { let m = PATCH[k.0]; if (0..2).all(|i| ([k.1, k.2][i] as f64 * m + m / 2.0 - f64::from(at[i * 2])).abs() < f64::from(r) + m) { p.old = true } } }
        let far = |k: &Key| { let m = PATCH[k.0]; let past = |v: f64, a: f64| (a - v).max(v - a - m).max(0.0); past(eye[0], k.1 as f64 * m).hypot(past(eye[2], k.2 as f64 * m)) };
        let gone: Vec<Key> = self.patches.keys().filter(|k| self.much <= 0.0 || far(k) > REACH[k.0] * self.much.sqrt() + PATCH[k.0]).copied().collect();
        for k in gone { if let Some(p) = self.patches.remove(&k) { self.drop(w, p); self.stamp += 1 } }
        let mut due: Vec<(f64, Key, usize)> = vec![];
        for (kind, (reach, m)) in REACH.into_iter().zip(PATCH).enumerate() {
            let (n, c) = ((reach / m).ceil() as i64, [eye[0], eye[2]].map(|v| (v / m).floor() as i64));
            for z in -n..=n { for x in -n..=n {
                let key = (kind, c[0] + x, c[1] + z);
                let near = far(&key);
                if near > reach * self.much.sqrt() || self.much <= 0.0 { continue }
                let need = need(kind, (near - STRAY[kind]).max(0.0)) * self.much;
                let which = of(kind).iter().rposition(|s| s.0 >= need).unwrap_or(0);
                // (one that has a little too many is left as it is)
                if self.patches.get(&key).is_none_or(|p| p.old || which < p.which || which > p.which + 1) { due.push((near, key, which)) }
            } }
        }
        if due.is_empty() { return None }
        due.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut b = Batch { jobs: vec![], news: vec![], words: 0 };
        for (_, key, which) in due {
            let (n, corners, triangles) = count(key.0, which);
            let words = n * corners * STRIDE;
            if b.words + words > AT_ONCE[usize::from(still)] { break }
            let Some(span) = w.arena.room(g, words, STRIDE).map(Rc::new) else { w.tight = true; break };
            let joints = of(key.0)[which].1;
            let idx = &self.idx[if key.0 == 2 { 3 } else { joints as usize - 1 }];
            let size = wgpu::BlasTriangleGeometrySizeDescriptor { vertex_format: wgpu::VertexFormat::Float32x3, vertex_count: n * corners, index_format: Some(wgpu::IndexFormat::Uint32), index_count: Some(n * triangles * 3), flags: wgpu::AccelerationStructureGeometryFlags::OPAQUE };
            let blas = g.device.create_blas(&wgpu::CreateBlasDescriptor { label: Some("grass"), flags: Flags::PREFER_FAST_BUILD, update_mode: Mode::Build }, wgpu::BlasGeometrySizeDescriptors::Triangles { descriptors: vec![size] });
            let m = PATCH[key.0];
            b.jobs.push(Job { at: [(key.1 as f64 * m) as f32, (key.2 as f64 * m) as f32], kind: key.0 as u32, joints, count: n, to: b.words, reach: REACH[key.0] as f32, spare: 0 });
            b.news.push((key, Patch { which, row: row(GRASS, *span, **idx, 0, 0), span, blas, made: u64::MAX, was: None, at: lies(key.1 as f64 * m + m / 2.0, key.2 as f64 * m + m / 2.0, m / 2.0, ground), old: false }));
            b.words += words;
        }
        (!b.jobs.is_empty()).then_some(b)
    }
    /// how many of a batch's largest patch go into a dispatch, by 64
    pub fn groups(b: &Batch) -> [u32; 2] { [b.jobs.iter().map(|j| j.count.div_ceil(64)).max().unwrap_or(0), b.jobs.len() as u32] }
    /// after they were planted into `from`: brings them to where rays find them
    pub fn grown(&mut self, g: &Gpu, w: &mut World, mut e: wgpu::CommandEncoder, from: &wgpu::Buffer, b: Batch) {
        for (j, (_, p)) in b.jobs.iter().zip(&b.news) { e.copy_buffer_to_buffer(from, u64::from(j.to) * 4, w.arena.buffer(*p.span), u64::from(p.span.from) * 4, u64::from(p.span.len) * 4) }
        let sizes: Vec<_> = b.news.iter().map(|(k, p)| { let (n, corners, triangles) = count(k.0, p.which); wgpu::BlasTriangleGeometrySizeDescriptor { vertex_format: wgpu::VertexFormat::Float32x3, vertex_count: n * corners, index_format: Some(wgpu::IndexFormat::Uint32), index_count: Some(n * triangles * 3), flags: wgpu::AccelerationStructureGeometryFlags::OPAQUE } }).collect();
        let entries: Vec<_> = b.news.iter().zip(&sizes).zip(&b.jobs).map(|(((k, p), size), j)| {
            let idx = &self.idx[if k.0 == 2 { 3 } else { j.joints as usize - 1 }];
            wgpu::BlasBuildEntry { blas: &p.blas, geometry: wgpu::BlasGeometries::TriangleGeometries(vec![wgpu::BlasTriangleGeometry { size, vertex_buffer: w.arena.buffer(*p.span), first_vertex: p.span.from / STRIDE, vertex_stride: u64::from(STRIDE) * 4, index_buffer: Some(w.arena.buffer(**idx)), first_index: Some(idx.from), transform_buffer: None, transform_buffer_offset: None }]) }
        }).collect();
        e.build_acceleration_structures(&entries, []);
        let i = g.queue.submit([e.finish()]);
        let made = w.arena.works.began(&g.queue, i);
        for (k, mut p) in b.news {
            let (n, _, t) = count(k.0, p.which);
            self.triangles += u64::from(n * t);
            p.made = made;
            if let Some(mut old) = self.patches.remove(&k) {
                if w.arena.works.has(made) { self.drop(w, old) } else if w.arena.works.has(old.made) { if let Some(o) = old.was.take() { self.drop(w, *o) } p.was = Some(Box::new(old)) } else { p.was = old.was.take(); self.drop(w, old) }
            }
            self.patches.insert(k, p);
        }
        self.stamp += 1;
    }
    /// what the card has finished since is there from now on, and what stood in its place is not
    pub fn settle(&mut self, w: &mut World) {
        if !w.arena.works.apart { return }
        let new: Vec<Key> = self.patches.iter().filter(|(_, p)| p.made > 0 && w.arena.works.has(p.made)).map(|p| *p.0).collect();
        for k in &new { let Some(p) = self.patches.get_mut(k) else { continue }; p.made = 0; if let Some(o) = p.was.take() { self.drop(w, *o) } }
        self.stamp += u64::from(!new.is_empty());
    }
    fn drop(&mut self, w: &mut World, mut p: Patch) {
        if let Some(o) = p.was.take() { self.drop(w, *o) }
        self.triangles -= u64::from(p.span.len / STRIDE); w.free_now(p.span)
    }
    /// and where each is, and how far wind moves the top of one a metre high
    pub fn all<'a>(&'a self, w: &'a Works) -> impl Iterator<Item = (&'a wgpu::Blas, Row, [f32; 5], f32)> { self.patches.iter().filter_map(|(k, p)| Some((k, if w.has(p.made) { p } else { p.was.as_deref().filter(|o| w.has(o.made))? }))).map(|(k, p)| (&p.blas, p.row, p.at, [0.3, 0.22, 0.0][k.0])) }
}
