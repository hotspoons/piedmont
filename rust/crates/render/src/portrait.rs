//! The vehicle that the menu shows: a small picture of it with nothing round it, drawn anew with every picture for as long as somebody
//! looks at it, and laid among the menu's rectangles (`Rect::more`). It has a light of its own and nothing of the world's (shaders/portrait.wgsl).
use crate::{data::{bytes, Eye, Thing, DARK}, kit::{entry, picture, texture, Kit}, scene::{clip, Room}, things::Things, wgsl, Gpu, DEPTH, SAMPLES};
use std::sync::Arc;
use wgpu::{vertex_attr_array as attrs, ShaderStages, VertexBufferLayout as Buffer, VertexStepMode::{Instance, Vertex}};

const FORM: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8UnormSrgb;
/// what stands there, from where it is seen, and how many dots its picture has
#[derive(Clone)]
pub struct Sitter { pub things: Arc<Vec<Thing>>, pub eye: Eye, pub size: [u32; 2], pub floor: Option<Arc<Floor>> }
/// how dark the ground is under what stands on it. `at`: its corner, x and z, and how large it is; `y`: how high it lies; `cells`: 0 to 1, along x first
#[derive(Clone, Debug)]
pub struct Floor { pub at: [f32; 4], pub y: f32, pub cells: Vec<f32> }
/// how many cells it has along x and along z, as the shader has them
pub const CELLS: [usize; 2] = [40, 28];
pub(crate) struct Portrait { pipe: wgpu::RenderPipeline, ground: wgpu::RenderPipeline, shade: wgpu::Buffer, /** whose shadow that is */ lies: Option<Arc<Floor>>, frame: wgpu::Buffer, group: wgpu::BindGroup, rows: Room, /** its size, all samples, how deep they are, and the picture */ to: Option<([u32; 2], [wgpu::TextureView; 3])> }
impl Portrait {
    pub fn new(g: &Gpu, kit: &Kit) -> Portrait {
        let d = &g.device;
        let told = wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None };
        let layout = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("portrait"), entries: &[entry(0, ShaderStages::VERTEX_FRAGMENT, told), entry(1, ShaderStages::FRAGMENT, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)), entry(5, ShaderStages::FRAGMENT, picture()), entry(6, ShaderStages::VERTEX_FRAGMENT, told)] });
        let frame = d.create_buffer(&wgpu::BufferDescriptor { label: Some("portrait"), size: kit.frame.size(), usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let shade = d.create_buffer(&wgpu::BufferDescriptor { label: Some("portrait's shadow"), size: 32 + 4 * (CELLS[0] * CELLS[1]) as u64, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let of = |binding, resource| wgpu::BindGroupEntry { binding, resource };
        let group = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("portrait"), layout: &layout, entries: &[of(0, frame.as_entire_binding()), of(1, wgpu::BindingResource::Sampler(&kit.samplers[0])), of(5, wgpu::BindingResource::TextureView(kit.wear())), of(6, shade.as_entire_binding())] });
        let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("portrait"), source: wgpu::ShaderSource::Wgsl(wgsl::variant("portrait.wgsl", &[]).unwrap_or_else(|e| panic!("{e}")).into()) });
        let layout = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("portrait"), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let pipe = d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("portrait"), layout: Some(&layout), multiview_mask: None, cache: None, primitive: Default::default(),
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vertex"), compilation_options: Default::default(), buffers: &[Some(Buffer { array_stride: 24, step_mode: Vertex, attributes: &attrs![0 => Float32x3, 1 => Snorm8x4, 2 => Unorm8x4, 3 => Unorm8x4] }), Some(Buffer { array_stride: 64, step_mode: Instance, attributes: &attrs![4 => Float32x4, 5 => Float32x4, 6 => Float32x4, 7 => Uint32x4] })] },
            depth_stencil: Some(wgpu::DepthStencilState { format: DEPTH, depth_write_enabled: Some(true), depth_compare: Some(wgpu::CompareFunction::Greater), stencil: Default::default(), bias: Default::default() }),
            multisample: wgpu::MultisampleState { count: SAMPLES, ..Default::default() },
            fragment: Some(wgpu::FragmentState { module: &module, entry_point: Some("fragment"), compilation_options: Default::default(), targets: &[Some(wgpu::ColorTargetState { format: FORM, blend: None, write_mask: wgpu::ColorWrites::ALL })] }),
        });
        // (first of all, and what stands on it covers it)
        let ground = d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("portrait's shadow"), layout: Some(&layout), multiview_mask: None, cache: None, primitive: Default::default(),
            vertex: wgpu::VertexState { module: &module, entry_point: Some("ground"), compilation_options: Default::default(), buffers: &[] },
            depth_stencil: Some(wgpu::DepthStencilState { format: DEPTH, depth_write_enabled: Some(false), depth_compare: Some(wgpu::CompareFunction::Always), stencil: Default::default(), bias: Default::default() }),
            multisample: wgpu::MultisampleState { count: SAMPLES, ..Default::default() },
            fragment: Some(wgpu::FragmentState { module: &module, entry_point: Some("shaded"), compilation_options: Default::default(), targets: &[Some(wgpu::ColorTargetState { format: FORM, blend: None, write_mask: wgpu::ColorWrites::ALL })] }),
        });
        Portrait { pipe, ground, shade, lies: None, frame, group, rows: Room::default(), to: None }
    }
    pub fn made(&self) -> Option<&wgpu::TextureView> { self.to.as_ref().map(|t| &t.1[2]) }
    pub fn weight(&self) -> u64 { self.to.as_ref().map_or(0, |t| u64::from(t.0[0]) * u64::from(t.0[1]) * (8 * u64::from(SAMPLES) + 4)) }
    /// Nobody looks at it. True: there was a picture until now.
    pub fn leave(&mut self) -> bool { self.to.take().is_some() }
    /// True: its picture is another texture now. And how many triangles, and draws.
    pub fn draw(&mut self, g: &Gpu, all: &Things, s: &Sitter) -> (bool, [u32; 2]) {
        let (d, size) = (&g.device, s.size.map(|v| v.max(8)));
        let new = self.to.as_ref().is_none_or(|t| t.0 != size);
        if new {
            let of = |form, samples, usage| texture(d, "portrait", size, form, usage, samples).create_view(&Default::default());
            let on = wgpu::TextureUsages::RENDER_ATTACHMENT;
            self.to = Some((size, [of(FORM, SAMPLES, on), of(DEPTH, SAMPLES, on), of(FORM, 1, on | wgpu::TextureUsages::TEXTURE_BINDING)]))
        }
        // (as much of `Frame` as it reads: from where it is seen, and the light that what is behind glass has)
        let (clip, _) = clip(&s.eye, size);
        let mut f = [0f32; 56];
        f[..16].copy_from_slice(&clip);
        for i in 0..3 { f[28 + i] = s.eye.eye[i] as f32 }
        for (at, v) in [(44, 0.8), (48, 0.5), (52, 0.2)] { f[at..at + 3].fill(v) }
        g.queue.write_buffer(&self.frame, 0, bytes(&f));
        if let Some(l) = s.floor.as_ref().filter(|l| !self.lies.as_ref().is_some_and(|m| Arc::ptr_eq(m, l))) {
            let mut f = vec![0f32; 8 + CELLS[0] * CELLS[1]];
            f[..4].copy_from_slice(&l.at);
            f[4] = l.y;
            for (to, v) in f[8..].iter_mut().zip(&l.cells) { *to = *v }
            g.queue.write_buffer(&self.shade, 0, bytes(&f));
            self.lies = s.floor.clone()
        }
        let mut v: Vec<&Thing> = s.things.iter().filter(|t| t.shape != DARK && (t.shape as usize) < all.parts.len()).collect();
        v.sort_by_key(|t| t.shape);
        let rows: Vec<_> = v.iter().map(|t| (t.m, t.tint)).collect();
        self.rows.fill(g, &rows);
        let [many, deep, one] = &self.to.as_ref().unwrap().1;
        let mut e = d.create_command_encoder(&Default::default());
        let mut sum = [0, 0];
        {
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("portrait"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: many, depth_slice: None, resolve_target: Some(one), ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Discard } })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: deep, depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(0.0), store: wgpu::StoreOp::Discard }), stencil_ops: None }), ..Default::default()
            });
            r.set_bind_group(0, &self.group, &[]);
            if s.floor.is_some() { r.set_pipeline(&self.ground); r.draw(0..6, 0..1); sum = [2, 1] }
            r.set_pipeline(&self.pipe);
            r.set_vertex_buffer(0, all.corners.slice(..));
            r.set_vertex_buffer(1, self.rows.0.as_ref().unwrap().slice(..));
            r.set_index_buffer(all.idx.slice(..), wgpu::IndexFormat::Uint32);
            let mut from = 0;
            for same in v.chunk_by(|a, b| a.shape == b.shape) {
                let ((first, n, _), k) = (all.parts[same[0].shape as usize], same.len() as u32);
                r.draw_indexed(first..first + n, 0, from..from + k);
                from += k;
                sum[0] += n / 3 * k;
                sum[1] += 1
            }
        }
        g.queue.submit([e.finish()]);
        (new, sum)
    }
}
