//! Rectangles and letters on a plain ground, before there is a scene: what a window shows while the scene's own programs are
//! made. It has one program (the same rect.wgsl), so it is there at once.
use crate::{data::{bytes, Letters, Rect}, kit::{entry, picture, texture}, scene::Room, wgsl, Gpu};
use wgpu::{vertex_attr_array as attrs, ShaderStages, TextureUsages, VertexBufferLayout as Buffer, VertexStepMode::Instance};

pub struct Slate { pipe: wgpu::RenderPipeline, layout: wgpu::BindGroupLayout, held: wgpu::Sampler, rows: Room, sheet: Option<(u64, wgpu::BindGroup)> }
impl Slate {
    pub fn new(g: &Gpu, format: wgpu::TextureFormat) -> Slate {
        let d = &g.device;
        let see = ShaderStages::FRAGMENT;
        // (the first group is the scene's, and this program reads nothing of it)
        let none = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("nothing"), entries: &[] });
        let layout = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("slate"), entries: &[entry(0, see, picture()), entry(1, see, picture()), entry(2, see, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering))] });
        let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("slate"), source: wgpu::ShaderSource::Wgsl(wgsl::variant("rect.wgsl", &[]).unwrap_or_else(|e| panic!("{e}")).into()) });
        let whole = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("slate"), bind_group_layouts: &[Some(&none), Some(&layout)], immediate_size: 0 });
        let row = attrs![0 => Float32x4, 1 => Float32x4, 2 => Float32x4, 3 => Float32x4, 4 => Float32x4, 5 => Float32x4];
        let pipe = d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("slate"), layout: Some(&whole), multiview_mask: None, cache: None, primitive: Default::default(), depth_stencil: None, multisample: Default::default(),
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vertex"), compilation_options: Default::default(), buffers: &[Some(Buffer { array_stride: 96, step_mode: Instance, attributes: &row })] },
            fragment: Some(wgpu::FragmentState { module: &module, entry_point: Some("fragment"), compilation_options: Default::default(), targets: &[Some(wgpu::ColorTargetState { format, blend: Some(wgpu::BlendState::ALPHA_BLENDING), write_mask: wgpu::ColorWrites::ALL })] }),
        });
        let held = d.create_sampler(&wgpu::SamplerDescriptor { mag_filter: wgpu::FilterMode::Linear, min_filter: wgpu::FilterMode::Linear, ..Default::default() });
        Slate { pipe, layout, held, rows: Room::default(), sheet: None }
    }
    /// `ground`: what is under all of it, as light
    pub fn draw(&mut self, g: &Gpu, to: &wgpu::TextureView, ground: [f32; 4], rects: &[Rect], l: Letters) {
        let d = &g.device;
        if self.sheet.as_ref().is_none_or(|s| s.0 != l.stamp) {
            let (t, one) = (texture(d, "slate", [l.side; 2], wgpu::TextureFormat::R8Unorm, TextureUsages::TEXTURE_BINDING | TextureUsages::COPY_DST, 1), texture(d, "nobody", [1; 2], wgpu::TextureFormat::Rgba8UnormSrgb, TextureUsages::TEXTURE_BINDING | TextureUsages::COPY_DST, 1));
            let rows = l.used.clamp(1, l.side);
            g.queue.write_texture(t.as_image_copy(), &l.ink[..(rows * l.side) as usize], wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(l.side), rows_per_image: None }, wgpu::Extent3d { width: l.side, height: rows, depth_or_array_layers: 1 });
            let of = |binding, resource| wgpu::BindGroupEntry { binding, resource };
            let [t, one] = [t, one].map(|t| t.create_view(&Default::default()));
            self.sheet = Some((l.stamp, d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("slate"), layout: &self.layout, entries: &[of(0, wgpu::BindingResource::TextureView(&t)), of(1, wgpu::BindingResource::TextureView(&one)), of(2, wgpu::BindingResource::Sampler(&self.held))] })));
        }
        debug_assert_eq!(bytes(rects).len(), rects.len() * 96);
        let rows = self.rows.fill(g, rects);
        let mut e = d.create_command_encoder(&Default::default());
        {
            let [r, gr, b, a] = ground.map(f64::from);
            let mut p = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("slate"), color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: to, depth_slice: None, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color { r, g: gr, b, a }), store: wgpu::StoreOp::Store } })], ..Default::default() });
            p.set_pipeline(&self.pipe);
            p.set_bind_group(1, &self.sheet.as_ref().unwrap().1, &[]);
            p.set_vertex_buffer(0, rows.slice(..));
            p.draw(0..6, 0..rects.len() as u32);
        }
        g.queue.submit([e.finish()]);
    }
}
