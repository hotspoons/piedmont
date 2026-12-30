//! The sun's shadow: what stands is drawn four times from the sun, into boxes round the eye that are each four times as
//! wide as the last. The wide ones change slowly and are drawn again only now and then; each keeps the sight it was
//! drawn with, so an old one is still a true one (visuals/csm.ts).
use crate::{data::{bytes, Eye, V}, kit::entry, wgsl};

pub const BOXES: usize = 4;
pub const SIDE: u32 = 2048;
/// bytes on the card
pub const WEIGHT: u64 = SIDE as u64 * SIDE as u64 * 2 * BOXES as u64;
const NEAR: f64 = 16.0;
const KIND: wgpu::TextureFormat = wgpu::TextureFormat::Depth16Unorm;
/// `at`: a place in the world to a place in the box, 0 to 1, three rows to a box
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct Sights { pub at: [[f32; 4]; BOXES * 3], pub dot: [f32; BOXES], pub span: [f32; BOXES] }
#[derive(Clone, Copy, Default)]
struct Box_ { x: V, y: V, z: V, mid: V, half: f64 }
/// what shadows are drawn with, the same for every view
pub struct Shade { /** how many times what stands has been changed for something else */ pub turn: u32, pub sampler: wgpu::Sampler, layout: wgpu::BindGroupLayout, pub house: wgpu::RenderPipeline, pub ground: wgpu::RenderPipeline, pub block: wgpu::RenderPipeline }
/// the shadows round one eye
pub struct Boxes { pub map: wgpu::TextureView, layers: Vec<wgpu::TextureView>, sights: Vec<(wgpu::Buffer, wgpu::BindGroup)>, boxes: [Box_; BOXES], pub now: Sights, frame: u32, /** `Shade::turn` when they were drawn last */ turn: u32, sun: V, eye: V }
fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn unit(a: V) -> V { let l = dot(a, a).sqrt().max(1e-9); a.map(|v| v / l) }
fn cross(a: V, b: V) -> V { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
fn pipe(d: &wgpu::Device, sight: &wgpu::BindGroupLayout, program: &str, flags: &[&str], own: Option<&wgpu::BindGroupLayout>, buffers: &[Option<wgpu::VertexBufferLayout>], holes: bool) -> wgpu::RenderPipeline {
    let mut groups = vec![Some(sight)];
    if own.is_some() { groups.push(own) }
    let whole = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("shade"), bind_group_layouts: &groups, immediate_size: 0 });
    let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(program), source: wgpu::ShaderSource::Wgsl(wgsl::variant(program, flags).unwrap_or_else(|e| panic!("{e}")).into()) });
    d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some("shade"), layout: Some(&whole), multiview_mask: None, cache: None, primitive: Default::default(), multisample: Default::default(),
        fragment: holes.then(|| wgpu::FragmentState { module: &module, entry_point: Some("fragment"), compilation_options: Default::default(), targets: &[] }),
        vertex: wgpu::VertexState { module: &module, entry_point: Some("vertex"), compilation_options: Default::default(), buffers },
        depth_stencil: Some(wgpu::DepthStencilState { format: KIND, depth_write_enabled: Some(true), depth_compare: Some(wgpu::CompareFunction::Less), stencil: Default::default(), bias: Default::default() }),
    })
}
impl Shade {
    /// a pipeline that draws what throws a shadow; `holes`: its fragments say where it lets the light by
    pub fn pipe(&self, d: &wgpu::Device, program: &str, flags: &[&str], own: Option<&wgpu::BindGroupLayout>, buffers: &[Option<wgpu::VertexBufferLayout>], holes: bool) -> wgpu::RenderPipeline { pipe(d, &self.layout, program, flags, own, buffers, holes) }
    pub fn new(d: &wgpu::Device) -> Self {
        let layout = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("shade"), entries: &[entry(0, wgpu::ShaderStages::VERTEX, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None })] });
        let (point, four) = (wgpu::vertex_attr_array![0 => Float32x3], wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x4, 2 => Float32x4, 3 => Float32x4]);
        use wgpu::{VertexBufferLayout as Buffer, VertexStepMode::{Instance, Vertex}};
        let pipe = |flags: &[&str], buffers: &[Option<Buffer>]| pipe(d, &layout, "cast.wgsl", flags, None, buffers, false);
        let l = wgpu::FilterMode::Linear;
        Shade {
            turn: 0,
            sampler: d.create_sampler(&wgpu::SamplerDescriptor { mag_filter: l, min_filter: l, compare: Some(wgpu::CompareFunction::LessEqual), ..Default::default() }),
            house: pipe(&[], &[Some(Buffer { array_stride: core::mem::size_of::<crate::House>() as u64, step_mode: Vertex, attributes: &point })]), ground: pipe(&[], &[Some(Buffer { array_stride: core::mem::size_of::<crate::Corner>() as u64, step_mode: Vertex, attributes: &point })]), block: pipe(&["BLOCK"], &[Some(Buffer { array_stride: 80, step_mode: Instance, attributes: &four })]), layout,
        }
    }
    /// What throws shadows is another all at once: every view draws all of its boxes for its next picture, and none waits its turn with what stood there before.
    pub fn anew(&mut self) { self.turn += 1 }
    /// room for the shadows of one more view
    pub fn boxes(&self, d: &wgpu::Device) -> Boxes {
        let map = d.create_texture(&wgpu::TextureDescriptor { label: Some("shade"), size: wgpu::Extent3d { width: SIDE, height: SIDE, depth_or_array_layers: BOXES as u32 }, mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: KIND, usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::RENDER_ATTACHMENT, view_formats: &[], texture_binding_view_dimension: None });
        let sights = (0..BOXES).map(|_| {
            let b = d.create_buffer(&wgpu::BufferDescriptor { label: Some("shade"), size: 64, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
            let g = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("shade"), layout: &self.layout, entries: &[wgpu::BindGroupEntry { binding: 0, resource: b.as_entire_binding() }] });
            (b, g)
        }).collect();
        Boxes {
            layers: (0..BOXES as u32).map(|i| map.create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::D2), base_array_layer: i, array_layer_count: Some(1), ..Default::default() })).collect(),
            map: map.create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::D2Array), ..Default::default() }),
            sights, boxes: Default::default(), now: Sights::default(), frame: 0, turn: 0, sun: [0.0; 3], eye: [f64::MAX; 3],
        }
    }
}
impl Boxes {
    /// Which boxes are to be drawn for this picture, and where they are from now on; `turn`: the scene's `Shade::turn`.
    pub fn aim(&mut self, q: &wgpu::Queue, e: &Eye, sun: [f32; 4], turn: u32) -> Vec<usize> {
        let z = unit([0, 1, 2].map(|i| f64::from(sun[i])));
        let gone = [0, 1, 2].map(|i| e.eye[i] - self.eye[i]);
        let all = std::mem::replace(&mut self.turn, turn) != turn || dot(gone, gone) > 400.0 || dot(z, self.sun) < 0.99999;
        if all { self.sun = z }
        self.eye = e.eye;
        self.frame += 1;
        let ahead = unit([0, 1, 2].map(|i| e.at[i] - e.eye[i]));
        let due = |c: usize| all || c < 2 || self.frame % [1, 1, 4, 12][c] == [0, 0, 1, 3][c];
        let due: Vec<usize> = (0..BOXES).filter(|c| due(*c)).collect();
        let z = self.sun;
        let x = unit(cross(if z[1].abs() > 0.999 { [0.0, 0.0, 1.0] } else { [0.0, 1.0, 0.0] }, z));
        let y = cross(z, x);
        for &c in &due {
            let half = NEAR * f64::from(4u32.pow(c as u32));
            let px = 2.0 * half / f64::from(SIDE);
            // ahead of the eye: what is behind it is not seen; and on whole dots, or an edge crawls as one moves
            let at = [0, 1, 2].map(|i| e.eye[i] + ahead[i] * half * 0.62);
            let mid = [(dot(x, at) / px).round() * px, (dot(y, at) / px).round() * px, dot(z, at)];
            // a tower up-sun of the box still throws into it
            let (back, deep) = (half + 260.0, 2.0 * half + 380.0);
            self.boxes[c] = Box_ { x, y, z, mid, half };
            let row = |a: V, by: f64, add: f64| [(a[0] * by) as f32, (a[1] * by) as f32, (a[2] * by) as f32, add as f32];
            let (r, u, d) = (row(x, 0.5 / half, 0.5 - mid[0] * 0.5 / half), row(y, -0.5 / half, 0.5 + mid[1] * 0.5 / half), row(z, -1.0 / deep, (mid[2] + back) / deep));
            self.now.at[c * 3..c * 3 + 3].copy_from_slice(&[r, u, d]);
            (self.now.dot[c], self.now.span[c]) = (px as f32, (1.0 / deep) as f32);
            // the same as a picture is drawn: -1 to 1, up is up, and by columns
            let (r, u) = (r.map(|v| v * 2.0), u.map(|v| v * -2.0));
            let m: [f32; 16] = std::array::from_fn(|i| { let k = i / 4; match i % 4 { 0 => r[k] - if k == 3 { 1.0 } else { 0.0 }, 1 => u[k] + if k == 3 { 1.0 } else { 0.0 }, 2 => d[k], _ => if k == 3 { 1.0 } else { 0.0 } } });
            q.write_buffer(&self.sights[c].0, 0, bytes(&m));
        }
        due
    }
    /// can any of a ball throw a shadow into a box?
    pub fn holds(&self, c: usize, (at, r): ([f32; 3], f32)) -> bool {
        let (b, at, r) = (&self.boxes[c], at.map(f64::from), f64::from(r));
        (dot(b.x, at) - b.mid[0]).abs() < b.half + r && (dot(b.y, at) - b.mid[1]).abs() < b.half + r && dot(b.z, at) - b.mid[2] > -(b.half + 120.0 + r)
    }
    pub fn begin<'a>(&'a self, e: &'a mut wgpu::CommandEncoder, c: usize, timestamp_writes: Option<wgpu::RenderPassTimestampWrites<'_>>) -> wgpu::RenderPass<'a> {
        let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("shade"), timestamp_writes, depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: &self.layers[c], depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Store }), stencil_ops: None }), ..Default::default() });
        r.set_bind_group(0, &self.sights[c].1, &[]);
        r
    }
}
