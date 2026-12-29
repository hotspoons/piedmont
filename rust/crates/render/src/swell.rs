//! The waves of a picture, drawn once for all the water in it (shaders/swell.wgsl): the square of each band of lengths, and
//! every smaller copy of it worked out by itself, so that nothing has to be made smaller and no lean is lost.
use crate::{data::Shore, kit::{entry, Kit}, wgsl, HDR};
use wgpu::{BindGroupEntry, BindingResource, BindingType, ShaderStages, TextureViewDimension::D2Array};

const SIDE: u32 = 256;
const LEVELS: u32 = 9;
const BANDS: u32 = 4;
/// places to a side of `Shore`
const SHORE: u32 = 192;
/// bytes on the card, with all copies
pub const WEIGHT: u64 = (SIDE * SIDE * BANDS) as u64 * 8 * 4 / 3;
pub struct Bands { pub all: wgpu::TextureView, /** goes round, and looks along a slant, but not as far as the ground's does */ pub tiled: wgpu::Sampler, /** `Shore`, and which it is */ pub shore: wgpu::TextureView, shore_map: wgpu::Texture, stamp: u64, frame: wgpu::BindGroup, levels: Vec<wgpu::BindGroup>, pipe: wgpu::ComputePipeline }
impl Bands {
    pub fn kind() -> BindingType { BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: D2Array, multisampled: false } }
    pub fn new(d: &wgpu::Device, kit: &Kit) -> Bands {
        let t = d.create_texture(&wgpu::TextureDescriptor { label: Some("waves"), size: wgpu::Extent3d { width: SIDE, height: SIDE, depth_or_array_layers: BANDS }, mip_level_count: LEVELS, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: HDR, usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::STORAGE_BINDING, view_formats: &[], texture_binding_view_dimension: None });
        let shore_map = crate::kit::texture(d, "shore", [SHORE; 2], wgpu::TextureFormat::Rg8Unorm, wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST, 1);
        let c = ShaderStages::COMPUTE;
        let layout = |label, e| d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some(label), entries: &[e] });
        let frame = layout("frame", entry(0, c, BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }));
        let into = layout("waves", entry(0, c, BindingType::StorageTexture { access: wgpu::StorageTextureAccess::WriteOnly, format: HDR, view_dimension: D2Array }));
        let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("swell.wgsl"), source: wgpu::ShaderSource::Wgsl(wgsl::variant("swell.wgsl", &[]).unwrap_or_else(|e| panic!("{e}")).into()) });
        let whole = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("waves"), bind_group_layouts: &[Some(&frame), Some(&into)], immediate_size: 0 });
        let l = wgpu::FilterMode::Linear;
        Bands {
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
        let Some(s) = s.filter(|s| s.stamp != self.stamp && s.side == SHORE && s.dots.len() == (SHORE * SHORE * 2) as usize) else { return };
        self.stamp = s.stamp;
        q.write_texture(self.shore_map.as_image_copy(), &s.dots, wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(SHORE * 2), rows_per_image: None }, self.shore_map.size());
    }
    pub fn draw(&self, e: &mut wgpu::CommandEncoder) {
        let mut p = e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("waves"), timestamp_writes: None });
        p.set_pipeline(&self.pipe);
        p.set_bind_group(0, &self.frame, &[]);
        for (i, l) in self.levels.iter().enumerate() { let n = (SIDE >> i).div_ceil(8); p.set_bind_group(1, l, &[]); p.dispatch_workgroups(n, n, BANDS) }
    }
}
