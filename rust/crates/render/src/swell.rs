//! The waves of a picture, drawn once for all the water in it (shaders/swell.wgsl): the square of each band of lengths, and
//! every smaller copy of it worked out by itself, so that nothing has to be made smaller and no lean is lost.
use crate::{data::{Shore, Wash, Washes}, kit::{entry, Kit}, scene::Room, wgsl, Gpu, HDR};
use wgpu::{BindGroupEntry, BindingResource, BindingType, ShaderStages, TextureViewDimension::D2Array};

const SIDE: u32 = 256;
const LEVELS: u32 = 9;
const BANDS: u32 = 4;
/// and behind them what boats do to the water, near by and all of it: how wide each map is, m, and how many smaller copies of it are drawn
const WASH: [f64; 2] = [44.0, 340.0];
const COPIES: u32 = 4;
/// places to a side of `Shore`
const SHORE: u32 = 192;
/// bytes on the card, with all copies
pub const WEIGHT: u64 = (SIDE * SIDE * (BANDS + 2)) as u64 * 8 * 4 / 3;
pub struct Bands { pub all: wgpu::TextureView, /** goes round, and looks along a slant, but not as far as the ground's does */ pub tiled: wgpu::Sampler, /** `Shore`, and which it is */ pub shore: wgpu::TextureView, shore_map: wgpu::Texture, stamp: u64, frame: wgpu::BindGroup, levels: Vec<wgpu::BindGroup>, pipe: wgpu::ComputePipeline, wash: Laid }
/// `from`: where each map begins, east and south, one over how wide it is, and 1 while there is something in it
struct Laid { pipe: wgpu::RenderPipeline, looks: Vec<(wgpu::Buffer, wgpu::BindGroup, wgpu::TextureView)>, corners: Room, count: u32, from: [[f32; 4]; 2] }
impl Bands {
    pub fn kind() -> BindingType { BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: D2Array, multisampled: false } }
    pub fn new(d: &wgpu::Device, kit: &Kit) -> Bands {
        let t = d.create_texture(&wgpu::TextureDescriptor { label: Some("waves"), size: wgpu::Extent3d { width: SIDE, height: SIDE, depth_or_array_layers: BANDS + 2 }, mip_level_count: LEVELS, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: HDR, usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::RENDER_ATTACHMENT, view_formats: &[], texture_binding_view_dimension: None });
        let shore_map = crate::kit::texture(d, "shore", [SHORE; 2], wgpu::TextureFormat::Rgba8Unorm, wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST, 1);
        let c = ShaderStages::COMPUTE;
        let layout = |label, e| d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some(label), entries: &[e] });
        let frame = layout("frame", entry(0, c, BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }));
        let into = layout("waves", entry(0, c, BindingType::StorageTexture { access: wgpu::StorageTextureAccess::WriteOnly, format: HDR, view_dimension: D2Array }));
        let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("swell.wgsl"), source: wgpu::ShaderSource::Wgsl(wgsl::variant("swell.wgsl", &[]).unwrap_or_else(|e| panic!("{e}")).into()) });
        let whole = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("waves"), bind_group_layouts: &[Some(&frame), Some(&into)], immediate_size: 0 });
        let l = wgpu::FilterMode::Linear;
        let laid = {
            let layout = layout("wash", entry(0, ShaderStages::VERTEX_FRAGMENT, BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }));
            let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("wash.wgsl"), source: wgpu::ShaderSource::Wgsl(wgsl::variant("wash.wgsl", &[]).unwrap_or_else(|e| panic!("{e}")).into()) });
            let whole = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("wash"), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
            let row = wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x4, 2 => Float32x4];
            // (waves add up; of the foam there is as much as wherever there is most)
            let of = |operation| wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::One, operation };
            let pipe = d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("wash.wgsl"), layout: Some(&whole), multiview_mask: None, cache: None, primitive: Default::default(), depth_stencil: None, multisample: Default::default(),
                vertex: wgpu::VertexState { module: &module, entry_point: Some("vertex"), compilation_options: Default::default(), buffers: &[Some(wgpu::VertexBufferLayout { array_stride: size_of::<Wash>() as u64, step_mode: wgpu::VertexStepMode::Vertex, attributes: &row })] },
                fragment: Some(wgpu::FragmentState { module: &module, entry_point: Some("fragment"), compilation_options: Default::default(), targets: &[Some(wgpu::ColorTargetState { format: HDR, blend: Some(wgpu::BlendState { color: of(wgpu::BlendOperation::Add), alpha: of(wgpu::BlendOperation::Max) }), write_mask: wgpu::ColorWrites::ALL })] }),
            });
            let looks = (0..2 * COPIES).map(|i| {
                let b = d.create_buffer(&wgpu::BufferDescriptor { label: Some("wash"), size: 16, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
                let g = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("wash"), layout: &layout, entries: &[BindGroupEntry { binding: 0, resource: b.as_entire_binding() }] });
                (b, g, t.create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::D2), base_array_layer: BANDS + i / COPIES, array_layer_count: Some(1), base_mip_level: i % COPIES, mip_level_count: Some(1), ..Default::default() }))
            }).collect();
            Laid { pipe, looks, corners: Room::default(), count: 0, from: [[0.0; 4]; 2] }
        };
        Bands {
            wash: laid,
            shore: shore_map.create_view(&Default::default()), shore_map, stamp: 0,
            all: t.create_view(&wgpu::TextureViewDescriptor { dimension: Some(D2Array), ..Default::default() }),
            tiled: d.create_sampler(&wgpu::SamplerDescriptor { address_mode_u: wgpu::AddressMode::Repeat, address_mode_v: wgpu::AddressMode::Repeat, mag_filter: l, min_filter: l, mipmap_filter: wgpu::MipmapFilterMode::Linear, anisotropy_clamp: 4, ..Default::default() }),
            frame: d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("frame"), layout: &frame, entries: &[BindGroupEntry { binding: 0, resource: kit.frame.as_entire_binding() }] }),
            levels: (0..LEVELS).map(|i| {
                let v = t.create_view(&wgpu::TextureViewDescriptor { dimension: Some(D2Array), base_mip_level: i, mip_level_count: Some(1), ..Default::default() });
                d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("waves"), layout: &into, entries: &[BindGroupEntry { binding: 0, resource: BindingResource::TextureView(&v) }] })
            }).collect(),
            pipe: d.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: Some("swell.wgsl"), layout: Some(&whole), module: &module, entry_point: Some("swell"), compilation_options: Default::default(), cache: None }),
        }
    }
    pub fn tell(&mut self, q: &wgpu::Queue, s: Option<&Shore>) {
        let Some(s) = s.filter(|s| s.stamp != self.stamp && s.side == SHORE && s.dots.len() == (SHORE * SHORE * 4) as usize) else { return };
        self.stamp = s.stamp;
        q.write_texture(self.shore_map.as_image_copy(), &s.dots, wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(SHORE * 4), rows_per_image: None }, self.shore_map.size());
    }
    /// what boats do to the water in this picture; gives back where the maps of it lie, for the water
    pub fn wash(&mut self, g: &Gpu, w: &Washes) -> [[f32; 4]; 2] {
        let l = &mut self.wash;
        l.count = w.corners.len() as u32;
        if l.count == 0 { l.from = [[0.0; 4]; 2]; return l.from }
        l.corners.fill(g, &w.corners);
        for (i, wide) in WASH.into_iter().enumerate() {
            // (moved by whole dots, or its foam would crawl)
            let dot = wide / f64::from(SIDE) * f64::from(1 << (COPIES - 1)); let mid = w.mid.map(|v| (v / dot).round() * dot);
            l.from[i] = [(mid[0] - wide / 2.0) as f32, (mid[1] - wide / 2.0) as f32, (1.0 / wide) as f32, 1.0];
            for k in 0..COPIES { g.queue.write_buffer(&l.looks[i * COPIES as usize + k as usize].0, 0, crate::data::bytes(&[mid[0] as f32, mid[1] as f32, (2.0 / wide) as f32, (wide / f64::from(SIDE >> k)) as f32])) }
        }
        l.from
    }
    pub fn draw(&self, e: &mut wgpu::CommandEncoder) {
        if let (Some(b), 1..) = (&self.wash.corners.0, self.wash.count) {
            for (_, own, view) in &self.wash.looks {
                let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("wash"), color_attachments: &[Some(wgpu::RenderPassColorAttachment { view, depth_slice: None, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store } })], ..Default::default() });
                r.set_pipeline(&self.wash.pipe); r.set_bind_group(0, own, &[]); r.set_vertex_buffer(0, b.slice(..)); r.draw(0..self.wash.count, 0..1)
            }
        }
        let mut p = e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("waves"), timestamp_writes: None });
        p.set_pipeline(&self.pipe);
        p.set_bind_group(0, &self.frame, &[]);
        for (i, l) in self.levels.iter().enumerate() { let n = (SIDE >> i).div_ceil(8); p.set_bind_group(1, l, &[]); p.dispatch_workgroups(n, n, BANDS) }
    }
}
