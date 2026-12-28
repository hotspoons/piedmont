//! A piece of the world as numbers, and a picture of it: the ground with its photographs, what stands on it, blocks for
//! what moves, and flat rectangles over it all. Five short pipelines; the real materials take their places one by one
//! (PLAN-RUST-ENGINE.md, "Drawing").
use crate::{timer::Timer, Gpu, COLOR, DEPTH, SAMPLES};
use std::collections::BTreeMap;

/// A corner of the ground. Everything here is what the shader reads, one after the other: WebGPU promises only eight
/// vertex buffers to a draw, and one is enough.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Corner { pub at: [f32; 3], pub n: [i16; 4], pub uv: [f32; 2] }
/// a corner of what is only painted; `tint` is light and not sRGB
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Paint { pub at: [f32; 3], pub n: [i16; 4], pub tint: [u8; 4] }
/// a direction as the corners have it
pub fn way(n: [f32; 3]) -> [i16; 4] { let w = |v: f32| (v.clamp(-1.0, 1.0) * 32767.0).round() as i16; [w(n[0]), w(n[1]), w(n[2]), 0] }
/// one size of a photograph: four bytes a dot, sRGB
pub struct Level { pub size: [u32; 2], pub rgba: Vec<u8> }
/// a piece of the ground and what stands on it; `photo`: the largest first, and none keeps the one it has
pub struct Piece { pub ground: Vec<Corner>, pub idx: Vec<u32>, pub solid: Vec<Paint>, pub photo: Option<Vec<Level>> }
/// a block to be drawn: a cube of 1 m each way from its middle, turned and stretched (columns), and its colour
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Block { pub m: [f32; 16], pub tint: [f32; 4] }
/// left, top, width and height in parts of the picture, and a colour with its cover
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Rect { pub at: [f32; 4], pub ink: [f32; 4] }
type V = [f64; 3];
/// where a picture is taken from, what is in its middle, what is up in it, and how many degrees it is high
#[derive(Clone, Copy, Debug)]
pub struct Eye { pub eye: V, pub at: V, pub up: V, pub fov: f64 }

#[derive(Clone)]
struct Up { round: ([f32; 3], f32), ground: wgpu::Buffer, idx: wgpu::Buffer, count: u32, photo: wgpu::BindGroup, solid: Option<(wgpu::Buffer, u32)> }
/// what a picture is drawn on before it goes to the screen: four dots for one, their depth, and one for each
struct Target { size: [u32; 2], many: wgpu::TextureView, deep: wgpu::TextureView, one: wgpu::TextureView, film: wgpu::BindGroup }
pub struct Scene {
    ground: wgpu::RenderPipeline, solid: wgpu::RenderPipeline, block: wgpu::RenderPipeline, sky: wgpu::RenderPipeline, film: wgpu::RenderPipeline, flat: wgpu::RenderPipeline,
    eye: wgpu::Buffer, common: wgpu::BindGroup, own: wgpu::BindGroupLayout, pieces: BTreeMap<(u32, u32), Up>,
    blocks: Room, rects: Room, target: Option<Target>, timer: Option<Timer>,
    /// of the last picture
    pub triangles: u32, pub draws: u32,
}
/// a buffer that is made anew when it is too small
#[derive(Default)]
struct Room(Option<wgpu::Buffer>);
impl Room {
    fn fill<T: Copy>(&mut self, g: &Gpu, v: &[T]) -> &wgpu::Buffer {
        let need = core::mem::size_of_val(v) as u64;
        if self.0.as_ref().is_none_or(|b| b.size() < need) { self.0 = Some(g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("rows"), size: need.next_power_of_two().max(16_384), usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false })) }
        let b = self.0.as_ref().unwrap();
        if need > 0 { g.queue.write_buffer(b, 0, bytes(v)) }
        b
    }
}
fn bytes<T: Copy>(v: &[T]) -> &[u8] { unsafe { core::slice::from_raw_parts(v.as_ptr().cast(), core::mem::size_of_val(v)) } }

impl Scene {
    pub fn new(g: &Gpu, format: wgpu::TextureFormat) -> Self {
        let d = &g.device;
        let shader = d.create_shader_module(wgpu::include_wgsl!("scene.wgsl"));
        let entry = |binding, visibility, ty| wgpu::BindGroupLayoutEntry { binding, visibility, ty, count: None };
        let common = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("eye"), entries: &[
            entry(0, wgpu::ShaderStages::VERTEX_FRAGMENT, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }),
            entry(1, wgpu::ShaderStages::FRAGMENT, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
        ] });
        let own = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("photo"), entries: &[
            entry(0, wgpu::ShaderStages::FRAGMENT, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }),
        ] });
        let layout = |groups: &[Option<&wgpu::BindGroupLayout>]| d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: groups, immediate_size: 0 });
        let (plain, dressed) = (layout(&[Some(&common)]), layout(&[Some(&common), Some(&own)]));
        let pipeline = |vs: &str, fs: &str, layout: &wgpu::PipelineLayout, buffers: &[Option<wgpu::VertexBufferLayout>], write: bool, bias: i32, screen: bool| d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(vs), layout: Some(layout), multiview_mask: None, cache: None,
            vertex: wgpu::VertexState { module: &shader, entry_point: Some(vs), compilation_options: Default::default(), buffers },
            primitive: Default::default(),
            depth_stencil: (!screen).then(|| wgpu::DepthStencilState { format: DEPTH, depth_write_enabled: Some(write), depth_compare: Some(if write { wgpu::CompareFunction::Greater } else { wgpu::CompareFunction::Always }), stencil: Default::default(), bias: wgpu::DepthBiasState { constant: bias, slope_scale: bias as f32 / 4.0, clamp: 0.0 } }),
            multisample: wgpu::MultisampleState { count: if screen { 1 } else { SAMPLES }, ..Default::default() },
            fragment: Some(wgpu::FragmentState { module: &shader, entry_point: Some(fs), compilation_options: Default::default(), targets: &[Some(wgpu::ColorTargetState { format: if screen { format } else { COLOR }, blend: Some(wgpu::BlendState::ALPHA_BLENDING), write_mask: wgpu::ColorWrites::ALL })] }),
        });
        let ground = wgpu::vertex_attr_array![0 => Float32x3, 1 => Snorm16x4, 2 => Float32x2];
        let vertex = |stride, attributes| Some(wgpu::VertexBufferLayout { array_stride: stride, step_mode: wgpu::VertexStepMode::Vertex, attributes });
        let paint = wgpu::vertex_attr_array![0 => Float32x3, 1 => Snorm16x4, 2 => Unorm8x4];
        let row = wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x4, 2 => Float32x4, 3 => Float32x4, 4 => Float32x4];
        let rect = wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x4];
        let eye = d.create_buffer(&wgpu::BufferDescriptor { label: Some("eye"), size: 96, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let sampler = d.create_sampler(&wgpu::SamplerDescriptor { mag_filter: wgpu::FilterMode::Linear, min_filter: wgpu::FilterMode::Linear, mipmap_filter: wgpu::MipmapFilterMode::Linear, anisotropy_clamp: 8, ..Default::default() });
        Scene {
            ground: pipeline("ground", "earth", &dressed, &[vertex(28, &ground)], true, 0, false),
            solid: pipeline("solid", "paint", &plain, &[vertex(24, &paint)], true, 8, false),
            block: pipeline("block", "paint", &plain, &[Some(wgpu::VertexBufferLayout { array_stride: 80, step_mode: wgpu::VertexStepMode::Instance, attributes: &row })], true, 0, false),
            sky: pipeline("sky", "air", &plain, &[], false, 0, false),
            film: pipeline("sky", "film", &dressed, &[], false, 0, true),
            flat: pipeline("rect", "ink", &plain, &[Some(wgpu::VertexBufferLayout { array_stride: 32, step_mode: wgpu::VertexStepMode::Instance, attributes: &rect })], false, 0, true),
            common: d.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &common, entries: &[wgpu::BindGroupEntry { binding: 0, resource: eye.as_entire_binding() }, wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&sampler) }] }),
            eye, own, pieces: BTreeMap::new(), blocks: Room::default(), rects: Room::default(), target: None, timer: Timer::new(d, &g.queue), triangles: 0, draws: 0,
        }
    }
    /// the same pieces, to be drawn on another format
    pub fn like(&self, g: &Gpu, format: wgpu::TextureFormat) -> Self { Scene { pieces: self.pieces.clone(), ..Scene::new(g, format) } }
    pub fn has(&self, key: (u32, u32)) -> bool { self.pieces.contains_key(&key) }
    pub fn keep(&mut self, f: impl Fn((u32, u32)) -> bool) { self.pieces.retain(|k, _| f(*k)) }
    /// Puts a piece in its place, in the stead of the one that was there. One without a photograph is grass.
    pub fn put(&mut self, g: &Gpu, key: (u32, u32), p: &Piece) {
        let d = &g.device;
        let photo = match (&p.photo, self.pieces.get(&key)) {
            (None, Some(old)) => old.photo.clone(),
            (levels, _) => {
                let grass = [Level { size: [1, 1], rgba: vec![96, 112, 72, 255] }];
                let levels = levels.as_deref().filter(|l| !l.is_empty()).unwrap_or(&grass);
                let extent = |l: &Level| wgpu::Extent3d { width: l.size[0], height: l.size[1], depth_or_array_layers: 1 };
                let t = d.create_texture(&wgpu::TextureDescriptor { label: Some("photo"), size: extent(&levels[0]), mip_level_count: levels.len() as u32, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: wgpu::TextureFormat::Rgba8UnormSrgb, usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST, view_formats: &[], texture_binding_view_dimension: None });
                for (i, l) in levels.iter().enumerate() { g.queue.write_texture(wgpu::TexelCopyTextureInfo { mip_level: i as u32, ..t.as_image_copy() }, &l.rgba, wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(l.size[0] * 4), rows_per_image: None }, extent(l)) }
                d.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &self.own, entries: &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&t.create_view(&Default::default())) }] })
            }
        };
        // (written and not mapped: a browser may refuse to map several megabytes at once)
        let buffer = |b: &[u8], usage| {
            let to = d.create_buffer(&wgpu::BufferDescriptor { label: Some("piece"), size: b.len() as u64, usage: usage | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
            g.queue.write_buffer(&to, 0, b);
            to
        };
        let v = wgpu::BufferUsages::VERTEX;
        // a ball round all that is in it, to tell whether any of it is in the picture
        let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
        for p in p.ground.iter().map(|c| c.at).chain(p.solid.iter().map(|c| c.at)) { for i in 0..3 { lo[i] = lo[i].min(p[i]); hi[i] = hi[i].max(p[i]) } }
        let round = ([0, 1, 2].map(|i| (lo[i] + hi[i]) / 2.0), (0..3).map(|i| (hi[i] - lo[i]).powi(2)).sum::<f32>().sqrt() / 2.0);
        self.pieces.insert(key, Up {
            round, ground: buffer(bytes(&p.ground), v), idx: buffer(bytes(&p.idx), wgpu::BufferUsages::INDEX), count: p.idx.len() as u32, photo,
            solid: (!p.solid.is_empty()).then(|| (buffer(bytes(&p.solid), v), p.solid.len() as u32)),
        });
    }
    /// what the card itself took for pictures drawn a moment ago, in milliseconds; none: it does not tell
    pub fn took(&mut self) -> Option<Vec<f64>> { self.timer.as_mut().map(Timer::take) }
    pub fn draw(&mut self, g: &Gpu, cam: &Eye, blocks: &[Block], rects: &[Rect], view: &wgpu::TextureView, size: [u32; 2]) {
        let d = &g.device;
        if self.target.as_ref().is_none_or(|t| t.size != size) {
            let make = |format, sample_count, usage| d.create_texture(&wgpu::TextureDescriptor { label: Some("target"), size: wgpu::Extent3d { width: size[0], height: size[1], depth_or_array_layers: 1 }, mip_level_count: 1, sample_count, dimension: wgpu::TextureDimension::D2, format, usage: wgpu::TextureUsages::RENDER_ATTACHMENT | usage, view_formats: &[], texture_binding_view_dimension: None }).create_view(&Default::default());
            let one = make(COLOR, 1, wgpu::TextureUsages::TEXTURE_BINDING);
            let film = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("film"), layout: &self.own, entries: &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&one) }] });
            self.target = Some(Target { size, many: make(COLOR, SAMPLES, wgpu::TextureUsages::empty()), deep: make(DEPTH, SAMPLES, wgpu::TextureUsages::empty()), one, film });
        }
        let sight = clip(cam, size);
        let mut eye = sight.to_vec();
        let (at, sun) = (cam.eye.map(|v| v as f32), [0.548f32, 0.712, 0.438]);
        eye.extend([at[0], at[1], at[2], 1.0, sun[0], sun[1], sun[2], 0.0]);
        g.queue.write_buffer(&self.eye, 0, bytes(&eye));
        let (at_blocks, at_rects) = (self.blocks.fill(g, blocks), self.rects.fill(g, rects));
        let to = self.target.as_ref().unwrap();
        let (first, last) = self.timer.as_mut().and_then(Timer::writes).unzip();
        let mut e = d.create_command_encoder(&Default::default());
        (self.triangles, self.draws) = (0, 2);
        {
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("scene"), timestamp_writes: first, occlusion_query_set: None, multiview_mask: None,
                color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: &to.many, depth_slice: None, resolve_target: Some(&to.one), ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Discard } })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: &to.deep, depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(0.0), store: wgpu::StoreOp::Discard }), stencil_ops: None }),
            });
            r.set_bind_group(0, &self.common, &[]);
            r.set_pipeline(&self.sky);
            r.draw(0..3, 0..1);
            r.set_pipeline(&self.ground);
            for t in self.pieces.values().filter(|t| in_view(&sight, t.round)) {
                r.set_bind_group(1, &t.photo, &[]);
                r.set_vertex_buffer(0, t.ground.slice(..));
                r.set_index_buffer(t.idx.slice(..), wgpu::IndexFormat::Uint32);
                r.draw_indexed(0..t.count, 0, 0..1);
                self.triangles += t.count / 3;
                self.draws += 1;
            }
            r.set_pipeline(&self.solid);
            for (b, n) in self.pieces.values().filter(|t| in_view(&sight, t.round)).filter_map(|t| t.solid.as_ref()) { r.set_vertex_buffer(0, b.slice(..)); r.draw(0..*n, 0..1); self.triangles += n / 3; self.draws += 1 }
            if !blocks.is_empty() {
                r.set_pipeline(&self.block);
                r.set_vertex_buffer(0, at_blocks.slice(..));
                r.draw(0..36, 0..blocks.len() as u32);
                self.triangles += blocks.len() as u32 * 12;
                self.draws += 1;
            }
        }
        {
            // The picture is taken to the screen by a shader. (Resolved straight into a canvas that is seen as sRGB, one
            // driver, SwiftShader, leaves the light as it is.) The film curve has its place here, and the writing comes after it.
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("film"), timestamp_writes: last, occlusion_query_set: None, multiview_mask: None, depth_stencil_attachment: None,
                color_attachments: &[Some(wgpu::RenderPassColorAttachment { view, depth_slice: None, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store } })],
            });
            r.set_bind_group(0, &self.common, &[]);
            r.set_bind_group(1, &to.film, &[]);
            r.set_pipeline(&self.film);
            r.draw(0..3, 0..1);
            if !rects.is_empty() {
                r.set_pipeline(&self.flat);
                r.set_vertex_buffer(0, at_rects.slice(..));
                r.draw(0..6, 0..rects.len() as u32);
                self.draws += 1;
            }
        }
        if let Some(t) = &self.timer { t.close(&mut e) }
        g.queue.submit([e.finish()]);
        if let Some(t) = &mut self.timer { t.send() }
        // (a page does this by itself)
        let _ = d.poll(wgpu::PollType::Poll);
    }
}
/// Is any of a ball in the picture? By its four sides and the near one, taken out of the matrix; there is no far one.
fn in_view(m: &[f32; 16], (at, r): ([f32; 3], f32)) -> bool {
    let row = |i: usize| [m[i], m[4 + i], m[8 + i], m[12 + i]];
    let (x, y, w) = (row(0), row(1), row(3));
    [(1.0, x), (-1.0, x), (1.0, y), (-1.0, y), (0.0, x)].iter().all(|(s, a)| {
        let p = [0, 1, 2, 3].map(|i| w[i] + s * a[i]);
        p[0] * at[0] + p[1] * at[1] + p[2] * at[2] + p[3] >= -r * (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt()
    })
}
/// columns; depth 1 at the near plane and 0 at infinity, as the page's reversed depth
fn clip(c: &Eye, size: [u32; 2]) -> [f32; 16] {
    let sub = |a: V, b: V| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    let dot = |a: V, b: V| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    let cross = |a: V, b: V| [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let unit = |a: V| { let l = dot(a, a).sqrt().max(1e-9); a.map(|v| v / l) };
    let z = unit(sub(c.eye, c.at));
    let x = unit(cross(c.up, z));
    let y = cross(z, x);
    const NEAR: f64 = 0.2;
    let f = 1.0 / (c.fov.to_radians() / 2.0).tan();
    let (fx, t) = (f * f64::from(size[1]) / f64::from(size[0]), [-dot(x, c.eye), -dot(y, c.eye), -dot(z, c.eye)]);
    let mut m = [0.0f32; 16];
    for i in 0..3 { m[i * 4..i * 4 + 4].copy_from_slice(&[(fx * x[i]) as f32, (f * y[i]) as f32, 0.0, -z[i] as f32]) }
    m[12..].copy_from_slice(&[(fx * t[0]) as f32, (f * t[1]) as f32, NEAR as f32, -t[2] as f32]);
    m
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn what_is_behind_is_not_drawn() {
        let m = clip(&Eye { eye: [0.0; 3], at: [1.0, 0.0, 0.0], up: [0.0, 1.0, 0.0], fov: 55.0 }, [1280, 720]);
        assert!(in_view(&m, ([50.0, 0.0, 0.0], 1.0)) && in_view(&m, ([5000.0, 0.0, 100.0], 1.0)));
        assert!(!in_view(&m, ([-50.0, 0.0, 0.0], 1.0)) && !in_view(&m, ([5.0, 0.0, 500.0], 1.0)));
        // and one that is stood in is
        assert!(in_view(&m, ([-50.0, 0.0, 0.0], 60.0)));
    }
    #[test]
    fn a_corner_is_as_long_as_its_pipeline_says() { assert_eq!((core::mem::size_of::<Corner>(), core::mem::size_of::<Paint>(), core::mem::size_of::<Block>(), core::mem::size_of::<Rect>()), (28, 24, 80, 32)) }
}
