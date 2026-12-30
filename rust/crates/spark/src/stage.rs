//! The stage on the card: a picture of its own, which can be laid over the game's or put on something in the world. Colours are
//! mixed on it as they are written, as browsers do, and not as light. A layer is painted once and then only moved.
use crate::{num, text::{paint, Fonts}, Kind, Spark, Val};
use piedmont_render::{wgpu, Gpu};
use std::collections::BTreeMap;

const SHADER: &str = "
@group(0) @binding(0) var dots: texture_2d<f32>;
@group(0) @binding(1) var smoothly: sampler;
struct V { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) cover: f32 }
@vertex fn vertex(@location(0) at: vec2f, @location(1) uv: vec2f, @location(2) cover: f32) -> V { return V(vec4f(at, 0, 1), uv, cover); }
@fragment fn fragment(v: V) -> @location(0) vec4f { return textureSample(dots, smoothly, v.uv) * v.cover; }
";
pub const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;
/// a layer as it was painted; `is`: what it was painted of
struct Kept { is: (String, [u64; 2]), of: Option<(wgpu::BindGroup, [f64; 4])> }
pub struct Stage { pub picture: wgpu::Texture, /** dots for one of the manifest's */ k: f64, size: [f64; 2], program: wgpu::RenderPipeline, layout: wgpu::BindGroupLayout, smoothly: wgpu::Sampler, corners: wgpu::Buffer, kept: BTreeMap<String, Kept>, fonts: Fonts, /** how often a layer was painted */ pub painted: u32 }
type Corner = [f32; 5];
impl Stage {
    /// `high`: dots from its top to its bottom
    pub fn new(g: &Gpu, s: &Spark, high: u32) -> Stage {
        let d = &g.device;
        let k = f64::from(high) / s.size[1];
        let size = wgpu::Extent3d { width: ((s.size[0] * k).round() as u32).max(1), height: high, depth_or_array_layers: 1 };
        let picture = d.create_texture(&wgpu::TextureDescriptor { label: Some("spark"), size, mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: FORMAT, usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_SRC, view_formats: &[], texture_binding_view_dimension: None });
        let entry = |binding, ty| wgpu::BindGroupLayoutEntry { binding, visibility: wgpu::ShaderStages::FRAGMENT, ty, count: None };
        let layout = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("spark"), entries: &[entry(0, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }), entry(1, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering))] });
        let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("spark"), source: wgpu::ShaderSource::Wgsl(SHADER.into()) });
        let whole = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("spark"), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let program = d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("spark"), layout: Some(&whole), multiview_mask: None, cache: None, primitive: Default::default(), depth_stencil: None, multisample: Default::default(),
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vertex"), compilation_options: Default::default(), buffers: &[Some(wgpu::VertexBufferLayout { array_stride: 20, step_mode: wgpu::VertexStepMode::Vertex, attributes: &wgpu::vertex_attr_array![0 => Float32x2, 1 => Float32x2, 2 => Float32] })] },
            fragment: Some(wgpu::FragmentState { module: &module, entry_point: Some("fragment"), compilation_options: Default::default(), targets: &[Some(wgpu::ColorTargetState { format: FORMAT, blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING), write_mask: wgpu::ColorWrites::ALL })] }),
        });
        let smoothly = d.create_sampler(&wgpu::SamplerDescriptor { mag_filter: wgpu::FilterMode::Linear, min_filter: wgpu::FilterMode::Linear, ..Default::default() });
        let corners = d.create_buffer(&wgpu::BufferDescriptor { label: Some("spark"), size: (s.layers.len().max(1) * 6 * size_of::<Corner>()) as u64, usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        Stage { picture, k, size: s.size, program, layout, smoothly, corners, kept: BTreeMap::new(), fonts: Fonts::default(), painted: 0 }
    }
    /// how all stands at `t`. Only text is drawn so far
    pub fn draw(&mut self, g: &Gpu, s: &Spark, t: f64) {
        let state = s.at(t);
        let (mut rows, mut order): (Vec<u8>, Vec<&str>) = (vec![], vec![]);
        for l in s.layers.iter().filter(|l| l.kind == Kind::Text) {
            let p = &state.of[&l.id];
            let cover = (num(p, "opacity").clamp(0.0, 1.0) * num(p, "alpha")).clamp(0.0, 1.0);
            if p.get("visible") == Some(&Val::On(false)) || cover <= 0.0 { continue }
            let (words, size) = (match p.get("text") { Some(Val::Text(t)) => t.as_str(), _ => "" }, [num(p, "w"), num(p, "h")]);
            if self.kept.get(&l.id).is_none_or(|k| k.is.0 != words || k.is.1 != size.map(f64::to_bits)) {
                self.painted += 1;
                let of = paint(words, &l.style, size, self.k, &self.fonts).map(|p| {
                    let wide = wgpu::Extent3d { width: p.size[0], height: p.size[1], depth_or_array_layers: 1 };
                    let t = g.device.create_texture(&wgpu::TextureDescriptor { label: Some("spark"), size: wide, mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: FORMAT, usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST, view_formats: &[], texture_binding_view_dimension: None });
                    g.queue.write_texture(t.as_image_copy(), &p.dots, wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(p.size[0] * 4), rows_per_image: None }, wide);
                    let group = g.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("spark"), layout: &self.layout, entries: &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&t.create_view(&Default::default())) }, wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&self.smoothly) }] });
                    (group, [p.at[0], p.at[1], f64::from(p.size[0]) / self.k, f64::from(p.size[1]) / self.k])
                });
                self.kept.insert(l.id.clone(), Kept { is: (words.into(), size.map(f64::to_bits)), of });
            }
            let Some((_, [x, y, w, h])) = self.kept[&l.id].of else { continue };
            // made larger and turned about the middle of its box
            let (half, (sin, cos), scale) = (size.map(|v| v / 2.0), num(p, "rotate").to_radians().sin_cos(), num(p, "scale"));
            for [u, v] in [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 0.0], [1.0, 1.0], [0.0, 1.0]] {
                let (dx, dy) = ((x + w * u - half[0]) * scale, (y + h * v - half[1]) * scale);
                let at = [num(p, "x") + half[0] + dx * cos - dy * sin, num(p, "y") + half[1] + dx * sin + dy * cos];
                let c: Corner = [at[0] / self.size[0] * 2.0 - 1.0, 1.0 - at[1] / self.size[1] * 2.0, u, v, cover].map(|v| v as f32);
                rows.extend(c.iter().flat_map(|v| v.to_ne_bytes()));
            }
            order.push(&l.id)
        }
        if !rows.is_empty() { g.queue.write_buffer(&self.corners, 0, &rows) }
        let [r, gr, b, a] = s.background.map(f64::from);
        let view = self.picture.create_view(&Default::default());
        let mut e = g.device.create_command_encoder(&Default::default());
        {
            let mut pass = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("spark"), color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: &view, depth_slice: None, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color { r: r * a, g: gr * a, b: b * a, a }), store: wgpu::StoreOp::Store } })], ..Default::default() });
            pass.set_pipeline(&self.program);
            pass.set_vertex_buffer(0, self.corners.slice(..));
            for (i, id) in (0u32..).zip(&order) { if let Some((group, _)) = &self.kept[*id].of { pass.set_bind_group(0, group, &[]); pass.draw(i * 6..i * 6 + 6, 0..1) } }
        }
        g.queue.submit([e.finish()]);
    }
}
