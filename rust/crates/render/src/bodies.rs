//! Vehicles from somebody's own files (crates/model). They come to the card a little in every picture, and are drawn once
//! all of one is there; how fine, by how large each is in the picture.
use crate::{data::{bytes, Thing}, kit::{entry, picture, How, Kit}, scene::{in_view, Room}, shade::Shade, Gpu};
use piedmont_model::{glb::Cover, made::{Point, LEVELS}, skin::{Laid, Look}, Joint, Model};
use std::{collections::BTreeMap, sync::Arc};
use wgpu::{util::DeviceExt, vertex_attr_array as attrs, ShaderStages, VertexBufferLayout as Buffer, VertexStepMode::{Instance, Vertex}};

#[repr(C)]
#[derive(Clone, Copy)]
struct Row { m: [[f32; 4]; 3], tint: [[u8; 4]; 4] }
/// `Look` of shaders/body.wgsl
#[repr(C)]
#[derive(Clone, Copy)]
struct Numbers { colour: [f32; 4], how: [f32; 4], glow: [f32; 4], lies: [[f32; 4]; 10] }
/// bytes that go to the card in one picture
const A_PICTURE: usize = 3 << 20;
/// dots high in the picture, above which it is drawn as fine as this
const HIGH: [f32; LEVELS - 1] = [260.0, 90.0, 28.0];

/// `sent`: how much of it is on the card, of its corners, its triangles and each step of each picture in turn
struct Held { from: Option<Arc<Model>>, step: (usize, usize), points: wgpu::Buffer, idx: wgpu::Buffer, pictures: Vec<wgpu::Texture>, joints: Vec<Joint>, parts: Vec<(usize, usize, bool, [(u32, u32); LEVELS])>, looks: Vec<wgpu::BindGroup>, middle: [f32; 3], round: f32, weight: u64 }
type Draw = (u32, usize, std::ops::Range<u32>);
pub struct Bodies { all: BTreeMap<u32, Held>, own: wgpu::BindGroupLayout, none: [wgpu::TextureView; 2], pipe: wgpu::RenderPipeline, clear: wgpu::RenderPipeline, cast: wgpu::RenderPipeline, rows: Room, seen: Vec<Draw>, thrown: Vec<Draw> }
/// `Thing::shape` of a part of a model: which model, and which of its joints (`Model::joints`)
pub fn shape_of(model: u32, joint: usize) -> u32 { GIVEN | model << 8 | joint as u32 }
/// set in the shape of what is a part of a model
pub const GIVEN: u32 = 1 << 31;
impl Bodies {
    pub fn new(g: &Gpu, kit: &Kit, shade: &Shade) -> Bodies {
        let d = &g.device;
        let own = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("body"), entries: &[entry(0, ShaderStages::FRAGMENT, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }), entry(1, ShaderStages::FRAGMENT, picture()), entry(2, ShaderStages::FRAGMENT, picture()), entry(3, ShaderStages::FRAGMENT, picture()), entry(4, ShaderStages::FRAGMENT, picture()), entry(5, ShaderStages::FRAGMENT, picture())] });
        let corner = attrs![0 => Float32x3, 1 => Snorm8x4, 2 => Float32x4, 3 => Unorm8x4];
        let row = attrs![4 => Float32x4, 5 => Float32x4, 6 => Float32x4, 7 => Uint32x4];
        let point = Buffer { array_stride: size_of::<Point>() as u64, step_mode: Vertex, attributes: &corner };
        let rows = Buffer { array_stride: 64, step_mode: Instance, attributes: &row };
        let both = [Some(point), Some(rows)];
        let less = [Some(Buffer { array_stride: size_of::<Point>() as u64, step_mode: Vertex, attributes: &corner[..1] }), Some(Buffer { array_stride: 64, step_mode: Instance, attributes: &row[..3] })];
        let dot = |c: [u8; 4]| crate::kit::levels(d, &g.queue, "none", &[], wgpu::TextureFormat::Rgba8Unorm, c);
        Bodies {
            pipe: kit.pipeline(d, "body.wgsl", How { own: Some(&own), buffers: &both, ..Default::default() }),
            clear: kit.pipeline(d, "body.wgsl", How { own: Some(&own), buffers: &both, flags: &["CLEAR"], behind: true, blend: true, ..Default::default() }),
            cast: shade.pipe(d, "cast.wgsl", &["PLACED"], None, &less, false),
            all: BTreeMap::new(), none: [dot([255; 4]), dot([128, 128, 255, 255])], own, rows: Room::default(), seen: vec![], thrown: vec![],
        }
    }
    /// a model that will be drawn once all of it is on the card
    pub fn put(&mut self, g: &Gpu, id: u32, m: Arc<Model>) {
        let d = &g.device;
        let buffer = |n: usize, usage| d.create_buffer(&wgpu::BufferDescriptor { label: Some("body"), size: n.max(4) as u64, usage: usage | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let most = d.limits().max_texture_dimension_2d;
        let pictures = m.pictures.iter().map(|p| {
            // (a card that takes no picture so large gets the next)
            let l = &p.levels[p.levels.iter().position(|l| l.size[0].max(l.size[1]) <= most).unwrap_or(0)..];
            d.create_texture(&wgpu::TextureDescriptor { label: Some("body"), size: wgpu::Extent3d { width: l[0].size[0], height: l[0].size[1], depth_or_array_layers: 1 }, mip_level_count: l.len() as u32, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: if p.light { wgpu::TextureFormat::Rgba8UnormSrgb } else { wgpu::TextureFormat::Rgba8Unorm }, usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST, view_formats: &[], texture_binding_view_dimension: None })
        }).collect::<Vec<_>>();
        let looks = m.looks.iter().map(|l| self.group(g, l, &pictures)).collect();
        let joints = m.joints();
        let parts = m.parts.iter().map(|p| (joints.iter().position(|j| *j == p.joint).unwrap(), p.look, m.looks[p.look].cover == Cover::Clear, p.levels)).collect();
        let [lo, hi] = m.bounds;
        let half = [0, 1, 2].map(|i| (hi[i] - lo[i]) / 2.0);
        self.all.insert(id, Held { step: (0, 0), points: buffer(m.points.len() * size_of::<Point>(), wgpu::BufferUsages::VERTEX), idx: buffer(m.idx.len() * 4, wgpu::BufferUsages::INDEX), pictures, looks, joints, parts, middle: [0, 1, 2].map(|i| lo[i] + half[i]), round: half.iter().map(|v| v * v).sum::<f32>().sqrt().max(0.05), weight: m.weight() as u64, from: Some(m) });
    }
    pub fn has(&self, id: u32) -> bool { self.all.contains_key(&id) }
    /// those for which `f` says no are gone from the card
    pub fn keep(&mut self, f: impl Fn(u32) -> bool) { self.all.retain(|id, _| f(*id)) }
    /// is all of it on the card?
    pub fn there(&self, id: u32) -> bool { self.all.get(&id).is_some_and(|h| h.from.is_none()) }
    pub fn weight(&self) -> u64 { self.all.values().map(|h| h.weight).sum::<u64>() + self.rows.size() }
    fn group(&self, g: &Gpu, l: &Look, pictures: &[wgpu::Texture]) -> wgpu::BindGroup {
        let all = [l.base, l.how, l.normal, l.glows, l.shade];
        let mut lies = [[0.0; 4]; 10];
        for (o, l) in lies.chunks_exact_mut(2).zip(all) { if let Some(Laid { lies: l, .. }) = l { let (s, c) = l.turn.sin_cos(); (o[0], o[1]) = ([c * l.scale[0], s * l.scale[1], -s * l.scale[0], c * l.scale[1]], [l.by[0], l.by[1], if l.set == 1 { 1.0 } else { 0.0 }, 0.0]) } }
        lies[9][3] = if l.shade.is_some() { l.shades } else { 0.0 };
        let n = Numbers { colour: l.colour, how: [l.metal, l.rough, l.bumps, l.coat], glow: [l.glow[0], l.glow[1], l.glow[2], if let Cover::Holes(h) = l.cover { f32::from(h) / 255.0 } else { 0.0 }], lies };
        let b = g.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("body"), contents: bytes(&[n]), usage: wgpu::BufferUsages::UNIFORM });
        let views = [(0, 0), (1, 0), (2, 1), (3, 0), (4, 0)].map(|(i, or): (usize, usize)| all[i].map_or_else(|| self.none[or].clone(), |p| pictures[p.picture].create_view(&Default::default())));
        let mut entries = vec![wgpu::BindGroupEntry { binding: 0, resource: b.as_entire_binding() }];
        entries.extend((1..).zip(&views).map(|(binding, v)| wgpu::BindGroupEntry { binding, resource: wgpu::BindingResource::TextureView(v) }));
        g.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("body"), layout: &self.own, entries: &entries })
    }
    /// what of the models on their way goes to the card in this picture; `all`: whoever waits for a picture has all of it
    fn send(&mut self, g: &Gpu, all: bool) {
        let mut left = if all { usize::MAX } else { A_PICTURE };
        for h in self.all.values_mut() {
            while let Some(m) = h.from.clone().filter(|_| left > 0) {
                let (what, done) = h.step;
                let rest = if what < 2 {
                    let (to, b) = if what == 0 { (&h.points, bytes(&m.points)) } else { (&h.idx, bytes(&m.idx)) };
                    let n = (b.len() - done).min(left).next_multiple_of(4).min(b.len() - done);
                    if n > 0 { g.queue.write_buffer(to, done as u64, &b[done..done + n]) }
                    left = left.saturating_sub(n);
                    b.len() - done - n
                } else {
                    // the steps of all pictures, one after the other; `done`: rows of it
                    let mut k = what - 2;
                    let Some((p, l, from)) = m.pictures.iter().zip(&h.pictures).find_map(|(p, t)| { let from = p.levels.len() - t.mip_level_count() as usize; let n = t.mip_level_count() as usize; if k < n { Some((t, &p.levels[from + k], k)) } else { k -= n; None } }) else { h.from = None; break };
                    let wide = l.size[0] as usize * 4;
                    let rows = (left / wide).clamp(1, l.size[1] as usize - done);
                    g.queue.write_texture(wgpu::TexelCopyTextureInfo { mip_level: from as u32, origin: wgpu::Origin3d { x: 0, y: done as u32, z: 0 }, ..p.as_image_copy() }, &l.rgba[done * wide..(done + rows) * wide], wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(wide as u32), rows_per_image: None }, wgpu::Extent3d { width: l.size[0], height: rows as u32, depth_or_array_layers: 1 });
                    left = left.saturating_sub(rows * wide);
                    h.step.1 = done + rows;
                    if h.step.1 == l.size[1] as usize { h.step = (what + 1, 0) }
                    continue
                };
                h.step = if rest == 0 { (what + 1, 0) } else { (what, if what == 0 { size_of_val(&m.points[..]) } else { size_of_val(&m.idx[..]) } - rest) };
            }
        }
    }
    /// `dots`: how many a thing of a metre has, a metre off
    pub fn aim(&mut self, g: &Gpu, eye: [f64; 3], sight: &[f32; 16], dots: f32, still: bool, things: &[Thing]) {
        self.send(g, still);
        (self.seen, self.thrown) = (vec![], vec![]);
        if things.is_empty() { return }
        let mut rows: Vec<Row> = Vec::with_capacity(things.len() * 2);
        let mut fine: Vec<(u32, usize, bool, &Thing)> = things.iter().filter_map(|t| {
            let h = self.all.get(&((t.shape & !GIVEN) >> 8)).filter(|h| h.from.is_none() && ((t.shape & 255) as usize) < h.joints.len())?;
            // (a wheel is as far off as it is, and as large as the whole: all of one is drawn alike, or nearly)
            let c = if matches!(h.joints[(t.shape & 255) as usize], Joint::Body | Joint::Driver) { h.middle } else { [0.0; 3] };
            let at = [0, 1, 2].map(|i| t.m[i][3] + (0..3).map(|k| t.m[i][k] * c[k]).sum::<f32>());
            let far = [0, 1, 2].map(|i| f64::from(at[i]) - eye[i]).iter().map(|v| v * v).sum::<f64>().sqrt() as f32;
            let high = h.round * dots / far.max(0.5);
            if high < 1.5 { return None }
            Some((t.shape, HIGH.iter().position(|w| high > *w).unwrap_or(LEVELS - 1), in_view(sight, (at, h.round)), t)).filter(|f| f.2 || far < 250.0)
        }).collect();
        fine.sort_by_key(|f| (f.0, f.1));
        for all in [false, true] {
            let of: Vec<_> = fine.iter().filter(|f| all || f.2).collect();
            for same in of.chunk_by(|a, b| (a.0, a.1) == (b.0, b.1)) {
                let first = rows.len() as u32;
                rows.extend(same.iter().map(|f| Row { m: f.3.m, tint: f.3.tint }));
                // (a shadow is soft: the next plainer does)
                if all { self.thrown.push((same[0].0, (same[0].1 + 1).min(LEVELS - 1), first..rows.len() as u32)) } else { self.seen.push((same[0].0, same[0].1, first..rows.len() as u32)) }
            }
        }
        if !rows.is_empty() { self.rows.fill(g, &rows); }
    }
    fn put_down(&self, r: &mut wgpu::RenderPass, list: &[Draw], looks: bool, clear: bool) -> [u32; 2] {
        let mut sum = [0, 0];
        r.set_vertex_buffer(1, self.rows.0.as_ref().unwrap().slice(..));
        for (shape, level, rows) in list {
            let h = &self.all[&((shape & !GIVEN) >> 8)];
            r.set_vertex_buffer(0, h.points.slice(..));
            r.set_index_buffer(h.idx.slice(..), wgpu::IndexFormat::Uint32);
            for (_, look, _, levels) in h.parts.iter().filter(|p| p.0 == (shape & 255) as usize && p.2 == clear) {
                let (first, n) = levels[*level];
                if n == 0 { continue }
                if looks { r.set_bind_group(1, &h.looks[*look], &[]) }
                r.draw_indexed(first..first + n, 0, rows.clone());
                sum = [sum[0] + n / 3 * rows.len() as u32, sum[1] + 1]
            }
        }
        sum
    }
    /// how many triangles, and draws; `clear`: what one sees through, after all that is behind it
    pub fn draw(&self, r: &mut wgpu::RenderPass, clear: bool) -> [u32; 2] {
        if self.seen.is_empty() { return [0; 2] }
        r.set_pipeline(if clear { &self.clear } else { &self.pipe });
        self.put_down(r, &self.seen, true, clear)
    }
    pub fn throw(&self, r: &mut wgpu::RenderPass) -> u32 {
        if self.thrown.is_empty() { return 0 }
        r.set_pipeline(&self.cast);
        self.put_down(r, &self.thrown, false, false)[1]
    }
}
