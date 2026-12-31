//! Grass and fallen leaves near the eye. The card plants each blade itself, on a picture of the ground from above that it
//! takes now and then; what is counted here is only which patches are in view (flora/sward.ts, flora/groundmap.ts of the web game).
use crate::{data::{bytes, Eye}, kit::{entry, texture, How, Kit}, scene::{in_view, Room}, wgsl, Gpu, DEPTH, HDR};
use std::ops::Range;
use wgpu::{vertex_attr_array as attrs, VertexBufferLayout as Buffer, VertexStepMode::{Instance, Vertex}};

/// dots a side of a picture of the ground, and how wide each is, m: one for blades and leaves, one for clumps
const SIDE: u32 = 512;
const DOT: [f64; 2] = [0.2, 0.9];
piedmont_tune::knobs! {
    /// how far blades, clumps and leaves stand, and how many there are
    pub struct Sward "grass", "Grass" in "meadow" {
        blades: "Grass blade distance", "m", [6.0, 44.0, 1.0], 42.0, "How far away single blades are drawn.";
        clumps: "Grass clump distance", "m", [20.0, 205.0, 5.0], 190.0, "How far away clumps of grass are drawn.";
        leaves: "Fallen leaf distance", "m", [4.0, 44.0, 1.0], 32.0, "How far away fallen leaves are drawn." in "autumn";
        /* the meshes hold no more than half */ quality: "How many", "", [0.05, 0.5, 0.025], 0.5, "The share of all blades that is planted; those that are left are wider.";
        ground: "Ground grass style", "", [0.0, 2.0, 1.0], 0.0, "The grass painted on the ground under the blades. 0: as it is now. 1: the same, with light and wind on every blade. 2: single strokes that stand up toward you, as in the first web version.";
        relief: "Ground grass light", "x", [0.0, 2.5, 0.05], 1.0, "How strongly light tells one painted blade from the next. For styles 1 and 2.";
        sway: "Ground grass sway", "x", [0.0, 3.0, 0.05], 1.0, "How much the painted grass moves in the wind. For styles 1 and 2.";
    }
}
/// how large a patch of each is, m
const PATCH: [f64; 3] = [4.0, 16.0, 4.0];
/// The meshes: the share of the blades each holds and the joints in a blade; a nearer patch never has fewer than its share asks for.
const BLADES: [(f64, u32); 10] = [(0.5, 3), (0.35, 3), (0.25, 3), (0.17, 2), (0.12, 2), (0.08, 2), (0.055, 1), (0.035, 1), (0.022, 1), (0.013, 1)];
const TUFTS: [f64; 4] = [0.5, 0.3, 0.17, 0.1];
const LEAVES: [f64; 4] = [0.5, 0.3, 0.15, 0.07];

#[derive(Clone)]
pub struct Field { map: wgpu::TextureView, deep: wgpu::TextureView, told: wgpu::Buffer, own: wgpu::BindGroup, above: wgpu::Buffer, look: wgpu::BindGroup, mid: Option<[f64; 2]>, stamp: u64 }
/// the ground round one eye, from above: for blades and leaves, and for clumps
pub type Fields = [Field; 2];
#[derive(Clone)]
pub struct Meadow { pub sward: Sward, /** what a field is read by, and what it is taken with */ layouts: [wgpu::BindGroupLayout; 2], ground: wgpu::RenderPipeline, bare: [wgpu::RenderPipeline; 3], plant: [wgpu::RenderPipeline; 3], /** corners in threes: blades of three, two and one joint, and leaves */ idx: [wgpu::Buffer; 4], rows: Room, draws: Vec<(usize, usize, u32, Range<u32>)> }
/// bytes on the card: of one view's fields, and what all share but for the rows
pub const FIELDS: u64 = (SIDE * SIDE) as u64 * 12 * 2;
const WEIGHT: u64 = 1_100_000;

impl Meadow {
    pub fn new(g: &Gpu, kit: &Kit, piece: &wgpu::BindGroupLayout) -> Meadow {
        let d = &g.device;
        let uniform = |visibility| entry(0, visibility, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None });
        let v = wgpu::ShaderStages::VERTEX;
        let layout = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("field"), entries: &[uniform(v), entry(1, v, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: false }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false })] });
        let above = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("above"), entries: &[uniform(wgpu::ShaderStages::VERTEX_FRAGMENT)] });
        let none = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: None, entries: &[] });
        let pipe = |flags: &[&str], own: &wgpu::BindGroupLayout, stride, attributes: &[wgpu::VertexAttribute]| {
            let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("field.wgsl"), source: wgpu::ShaderSource::Wgsl(wgsl::variant("field.wgsl", flags).unwrap_or_else(|e| panic!("{e}")).into()) });
            let whole = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("field"), bind_group_layouts: &[Some(&kit.layout), Some(own), Some(&above)], immediate_size: 0 });
            d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("field"), layout: Some(&whole), multiview_mask: None, cache: None, primitive: Default::default(), multisample: Default::default(),
                vertex: wgpu::VertexState { module: &module, entry_point: Some("vertex"), compilation_options: Default::default(), buffers: &[Some(Buffer { array_stride: stride, step_mode: Vertex, attributes })] },
                fragment: Some(wgpu::FragmentState { module: &module, entry_point: Some("fragment"), compilation_options: Default::default(), targets: &[Some(HDR.into())] }),
                depth_stencil: Some(wgpu::DepthStencilState { format: DEPTH, depth_write_enabled: Some(true), depth_compare: Some(wgpu::CompareFunction::Greater), stencil: Default::default(), bias: Default::default() }),
            })
        };
        let (corner, point, row) = (attrs![0 => Float32x3, 1 => Snorm16x4, 2 => Float32x2], attrs![0 => Float32x3], attrs![0 => Float32x3]);
        let rows = [Some(Buffer { array_stride: 12, step_mode: Instance, attributes: &row })];
        let plant = |flags: &[&str]| kit.pipeline(d, "blade.wgsl", How { flags, own: Some(&layout), buffers: &rows, ..Default::default() });
        let idx = |v: Vec<u32>| { let b = d.create_buffer(&wgpu::BufferDescriptor { label: Some("blades"), size: (v.len() * 4) as u64, usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }); g.queue.write_buffer(&b, 0, bytes(&v)); b };
        let blades = |segs: u32, n: u32| idx((0..n).flat_map(|b| { let o = b * (segs * 2 + 1); (0..segs - 1).flat_map(move |k| [0, 1, 2, 1, 3, 2].map(|i| o + k * 2 + i)).chain([0, 1, 2].map(move |i| o + segs * 2 - 2 + i)) }).collect());
        Meadow {
            sward: Sward::default(), ground: pipe(&["GROUND"], piece, 28, &corner), bare: [pipe(&[], &none, 56, &point), pipe(&[], &none, 64, &point), pipe(&[], &none, 36, &point)], plant: [plant(&[]), plant(&["TUFT"]), plant(&["FALLEN"])],
            idx: [blades(1, 3150), blades(2, 4352), blades(3, 12_800), idx((0..1360).flat_map(|l| [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4].map(|i| l * 6 + i)).collect())], rows: Room::default(), draws: vec![], layouts: [layout, above],
        }
    }
    /// room for the ground round one more view
    pub fn fields(&self, d: &wgpu::Device) -> Fields {
        let table = |size| d.create_buffer(&wgpu::BufferDescriptor { label: Some("field"), size, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        [0, 1].map(|_| {
            let usage = wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING;
            let map = texture(d, "field", [SIDE; 2], HDR, usage, 1).create_view(&Default::default());
            let deep = texture(d, "field", [SIDE; 2], DEPTH, wgpu::TextureUsages::RENDER_ATTACHMENT, 1).create_view(&Default::default());
            let (told, over) = (table(32), table(16));
            Field {
                own: d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("field"), layout: &self.layouts[0], entries: &[wgpu::BindGroupEntry { binding: 0, resource: told.as_entire_binding() }, wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&map) }] }),
                look: d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("above"), layout: &self.layouts[1], entries: &[wgpu::BindGroupEntry { binding: 0, resource: over.as_entire_binding() }] }),
                map, deep, told, above: over, mid: None, stamp: 0,
            }
        })
    }
    /// the near picture from above, for the rain, which stops at a roof: what it covers, and it
    pub fn over(f: &Fields) -> (&wgpu::Buffer, &wgpu::TextureView) { (&f[0].told, &f[0].map) }
    pub fn weight(&self) -> u64 { WEIGHT + self.rows.size() }
    /// Which pictures of the ground are to be taken again: the eye has gone on, or what lies there is another (`stamp`). Gives where each is, and half of how wide.
    pub fn aim(&mut self, g: &Gpu, fields: &mut Fields, e: &Eye, high: u32, sight: &[f32; 16], stamp: u64, ground: &dyn Fn(f64, f64) -> Option<f64>) -> Vec<(usize, [f64; 2], f64)> {
        let mut due = vec![];
        let (reach, quality) = ([self.sward.blades, self.sward.clumps, self.sward.leaves], self.sward.quality);
        let base = ground(e.eye[0], e.eye[2]).unwrap_or(e.eye[1]);
        // (from high up there is nothing to be seen of a blade)
        self.draws.clear();
        if e.eye[1] - base > reach[1] { return due }
        let px = 2.0 * (e.fov.to_radians() / 2.0).tan() / f64::from(high);
        for (i, f) in fields.iter_mut().enumerate() {
            let half = DOT[i] * f64::from(SIDE) / 2.0;
            let spare = half - reach[i] - PATCH[i];
            let gone = f.mid.is_none_or(|m| (m[0] - e.eye[0]).abs().max((m[1] - e.eye[2]).abs()) > spare);
            if gone || f.stamp != stamp {
                // (on whole dots, or every edge would crawl)
                let mid = [e.eye[0], e.eye[2]].map(|v| (v / DOT[i]).round() * DOT[i]);
                (f.mid, f.stamp) = (Some(mid), stamp);
                g.queue.write_buffer(&f.above, 0, bytes(&[mid[0] as f32, mid[1] as f32, half as f32, base as f32]));
                // the blades are told the same, and what does not change with it
                g.queue.write_buffer(&f.told, 0, bytes(&[(mid[0] - half) as f32, (mid[1] - half) as f32, (1.0 / DOT[i]) as f32, SIDE as f32, base as f32]));
                due.push((i, mid, half));
            }
            g.queue.write_buffer(&f.told, 20, bytes(&[quality as f32, px as f32, reach[i] as f32]));
        }
        let mut rows: Vec<[f32; 3]> = vec![];
        for (kind, (reach, m)) in reach.into_iter().zip(PATCH).enumerate() {
            let mut lists: [Vec<[f32; 3]>; BLADES.len()] = Default::default();
            let (n, c) = ((reach / m).ceil() as i64, [e.eye[0], e.eye[2]].map(|v| (v / m).floor() as i64));
            for k in -n..=n { for i in -n..=n {
                let (x, z) = ((c[0] + i) as f64 * m, (c[1] + k) as f64 * m);
                let past = |v: f64, a: f64| (a - v).max(v - a - m).max(0.0);
                let flat = past(e.eye[0], x).hypot(past(e.eye[2], z));
                if flat > reach { continue }
                let Some(y) = ground(x + m / 2.0, z + m / 2.0) else { continue };
                let near = flat.hypot(((e.eye[1] - y).abs() - m / 2.0).max(0.0));
                if near > reach || !in_view(sight, ([(x + m / 2.0) as f32, y as f32 + 0.4, (z + m / 2.0) as f32], (m * 0.85) as f32 + 1.0)) { continue }
                let (need, shares): (f64, Vec<f64>) = match kind {
                    0 => ((6.0 / near.max(0.01)).powf(1.6).min(1.0) * quality, BLADES.iter().map(|b| b.0).collect()),
                    1 => ((near.max(1.0) / (reach * 0.2083)).powf(-1.2).min(1.0) * quality, TUFTS.to_vec()),
                    _ => ((5.0 / near.max(0.01)).powf(1.3).min(1.0) * quality, LEAVES.to_vec()),
                };
                let which = shares.iter().rposition(|s| *s >= need).unwrap_or(0);
                lists[which].push([x as f32, z as f32, match kind { 0 => BLADES[which].1 as f32, _ => 1.0 }]);
            } }
            for (i, l) in lists.iter().enumerate().filter(|(_, l)| !l.is_empty()) {
                let (idx, count) = match kind { 0 => { let (s, j) = BLADES[i]; (j as usize - 1, (1600.0 * s).round() as u32 * 16 * (j * 2 - 1) * 3) } 1 => (0, (900.0 * TUFTS[i]) as u32 * 7 * 3), _ => (3, (170.0 * LEAVES[i]) as u32 * 16 * 12) };
                let from = rows.len() as u32;
                rows.extend(l);
                self.draws.push((kind, idx, count, from..rows.len() as u32));
            }
        }
        self.rows.fill(g, &rows);
        due
    }
    /// The picture from above, begun: the ground is drawn first, then `bare` what stands on it and grows nothing.
    pub fn from_above<'a>(&'a self, fields: &'a Fields, e: &'a mut wgpu::CommandEncoder, i: usize, common: &wgpu::BindGroup) -> wgpu::RenderPass<'a> {
        let f = &fields[i];
        let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("field"), color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: &f.map, depth_slice: None, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store } })],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: &f.deep, depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(0.0), store: wgpu::StoreOp::Discard }), stencil_ops: None }), ..Default::default()
        });
        r.set_bind_group(0, common, &[]);
        r.set_bind_group(2, &f.look, &[]);
        r.set_pipeline(&self.ground);
        r
    }
    /// what streets and what houses are drawn from above with
    pub fn bare(&self) -> &[wgpu::RenderPipeline; 3] { &self.bare }
    pub fn draw(&self, fields: &Fields, r: &mut wgpu::RenderPass) -> [u32; 2] {
        let Some(rows) = &self.rows.0 else { return [0; 2] };
        let mut n = [0; 2];
        r.set_vertex_buffer(0, rows.slice(..));
        for (kind, idx, count, part) in &self.draws {
            r.set_pipeline(&self.plant[*kind]);
            r.set_bind_group(1, &fields[usize::from(*kind == 1)].own, &[]);
            r.set_index_buffer(self.idx[*idx].slice(..), wgpu::IndexFormat::Uint32);
            r.draw_indexed(0..*count, 0, part.clone());
            n = [n[0] + count / 3 * part.len() as u32, n[1] + 1];
        }
        n
    }
}
