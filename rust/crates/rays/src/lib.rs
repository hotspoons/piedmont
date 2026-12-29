//! The second renderer (docs/dev/ray-tracing.md): the scene of piedmont-render with its light followed by the graphics
//! card's own ray tracing. `able` says whether a card can, `Rays` is put into `Scene::tracer`, and from then on the
//! scene hands it every piece and has it fill each picture. Off unless somebody asks for it.
mod arena;
mod knobs;
mod text;
mod world;
pub use knobs::{Knob, Knobs, KNOBS, PRESETS};
use arena::CHUNKS;
use piedmont_render::{Bud, Corner, Gpu, Piece, Plant, Seen, Shapes, Shot, Tracer, HDR};
use std::{cell::RefCell, num::NonZeroU32, rc::Rc};
use wgpu::{BindGroupEntry as Entry, BindGroupLayoutEntry, BindingResource as Res, BindingType, Buffer, Features, Limits, ShaderStages, TextureView, TextureViewDimension as Dim};
use world::World;

pub(crate) fn bytes<T: Copy>(v: &[T]) -> &[u8] { unsafe { core::slice::from_raw_parts(v.as_ptr().cast(), core::mem::size_of_val(v)) } }
/// how many photographs the shader can tell apart (`photos` of hit.wgsl), two to a piece
const PHOTOS: u32 = 1024;
const NEEDS: [(Features, &str); 3] = [(Features::EXPERIMENTAL_RAY_QUERY, "ray queries"), (Features::TEXTURE_BINDING_ARRAY, "arrays of textures"), (Features::SAMPLED_TEXTURE_AND_STORAGE_BUFFER_ARRAY_NON_UNIFORM_INDEXING, "choosing any of them at any time")];
/// What to ask a card for, for `Gpu::open_with`; or, in words for whoever asked, why it cannot be done with this one.
pub fn able(a: &wgpu::Adapter) -> Result<(Features, Limits), String> {
    let (has, can, name) = (a.features(), a.limits(), a.get_info().name);
    let lacks: Vec<&str> = NEEDS.iter().filter(|n| !has.contains(n.0)).map(|n| n.1).collect();
    let no = |what: String| Err(format!("ray tracing needs a card and a driver with {what}, and {name} has not; the usual renderer draws"));
    if !lacks.is_empty() { return no(lacks.join(", ")) }
    let least = Limits::default().using_minimum_supported_acceleration_structure_values();
    let l = Limits {
        max_storage_buffers_per_shader_stage: CHUNKS as u32 + 3, max_binding_array_elements_per_shader_stage: PHOTOS,
        max_storage_buffer_binding_size: can.max_storage_buffer_binding_size.min(1 << 30), max_buffer_size: can.max_buffer_size.min(1 << 30),
        max_tlas_instance_count: least.max_tlas_instance_count.min(can.max_tlas_instance_count), max_blas_primitive_count: least.max_blas_primitive_count.min(can.max_blas_primitive_count), max_blas_geometry_count: least.max_blas_geometry_count.min(can.max_blas_geometry_count),
        ..least
    };
    let mut over = None;
    l.check_limits_with_fail_fn(&can, false, |n, want, has| { over.get_or_insert(format!("{n} of {want} (it has {has})")); });
    if let Some(o) = over { return no(o) }
    Ok((NEEDS.iter().fold(Features::empty(), |f, n| f | n.0), l))
}

/// `Told` of path.wgsl
#[repr(C)]
#[derive(Clone, Copy)]
struct Told { size: [u32; 2], before: u32, seed: u32, bounces: u32, reach: f32, mirrors: f32, spread: f32 }
/// what stays the same while a map is played, and the settings, which somebody else may hold too
pub struct Rays {
    pub knobs: Rc<RefCell<Knobs>>, world: World, trace: wgpu::ComputePipeline, show: (wgpu::RenderPipeline, wgpu::BindGroupLayout), layouts: [wgpu::BindGroupLayout; 4],
    /// for what is not there: a buffer, a table of kinds, a picture and a row of them
    none: (Buffer, Buffer, TextureView, TextureView, wgpu::Sampler),
    told: Buffer, sum: Option<(Buffer, [u32; 2])>, own: Option<(wgpu::BindGroup, wgpu::BindGroup, [u64; 2])>, /** what the last picture was of, and how many samples it has */ key: u64, pub gathered: u32, seed: u32,
}
fn entry(binding: u32, ty: BindingType) -> BindGroupLayoutEntry { BindGroupLayoutEntry { binding, visibility: ShaderStages::COMPUTE, ty, count: None } }
fn storage(read_only: bool) -> BindingType { BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only }, has_dynamic_offset: false, min_binding_size: None } }
const UNIFORM: BindingType = BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None };
const SAMPLER: BindingType = BindingType::Sampler(wgpu::SamplerBindingType::Filtering);
const fn picture(view_dimension: Dim) -> BindingType { BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension, multisampled: false } }
fn see(binding: u32, v: &TextureView) -> Entry<'_> { Entry { binding, resource: Res::TextureView(v) } }

impl Rays {
    /// `g`: opened with what `able` asked for; `shapes`: all that can stand about, as the scene has it
    pub fn new(g: &Gpu, shapes: &Shapes, knobs: Rc<RefCell<Knobs>>) -> Rays {
        let d = &g.device;
        let layout = |entries: &[BindGroupLayoutEntry]| d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("rays"), entries });
        let mut frame = vec![entry(0, UNIFORM), entry(1, SAMPLER), entry(2, SAMPLER)];
        frame.extend([3, 4, 5, 6, 7, 10, 11, 12, 13].map(|i| entry(i, picture(Dim::D2))));
        let flora = [entry(0, UNIFORM), entry(1, SAMPLER), entry(2, picture(Dim::D2Array)), entry(3, picture(Dim::D2Array)), entry(4, picture(Dim::D2Array)), entry(5, picture(Dim::D2))];
        let scene = [entry(0, BindingType::AccelerationStructure { vertex_return: false }), entry(1, storage(true)), entry(3, storage(false)), BindGroupLayoutEntry { count: NonZeroU32::new(PHOTOS), ..entry(4, picture(Dim::D2)) }];
        // (a group with an array in it may have no uniform buffer)
        let chunks: Vec<_> = (0..CHUNKS as u32).map(|i| entry(i, storage(true))).chain([entry(CHUNKS as u32, UNIFORM)]).collect();
        let layouts = [layout(&frame), layout(&flora), layout(&scene), layout(&chunks)];
        let module = |label, text: String| d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(label), source: wgpu::ShaderSource::Wgsl(text.into()) });
        let whole = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("rays"), bind_group_layouts: &layouts.each_ref().map(Some), immediate_size: 0 });
        let trace = d.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: Some("rays"), layout: Some(&whole), module: &module("rays", text::program().unwrap_or_else(|e| panic!("{e}"))), entry_point: Some("trace"), compilation_options: Default::default(), cache: None });
        let seen = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("show"), entries: &[(0, UNIFORM), (1, storage(true))].map(|(i, t)| BindGroupLayoutEntry { visibility: ShaderStages::FRAGMENT, ..entry(i, t) }) });
        let (show, over) = (module("show", text::SHOW.into()), d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("show"), bind_group_layouts: &[Some(&seen)], immediate_size: 0 }));
        let show = d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("show"), layout: Some(&over), multiview_mask: None, cache: None, primitive: Default::default(), depth_stencil: None, multisample: Default::default(),
            vertex: wgpu::VertexState { module: &show, entry_point: Some("vertex"), compilation_options: Default::default(), buffers: &[] },
            fragment: Some(wgpu::FragmentState { module: &show, entry_point: Some("fragment"), compilation_options: Default::default(), targets: &[Some(HDR.into())] }),
        });
        let buffer = |label, size, usage| d.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size, usage: usage | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let dot = d.create_texture(&wgpu::TextureDescriptor { label: Some("none"), size: Default::default(), mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: wgpu::TextureFormat::Rgba8Unorm, usage: wgpu::TextureUsages::TEXTURE_BINDING, view_formats: &[], texture_binding_view_dimension: None });
        let of = |dimension| dot.create_view(&wgpu::TextureViewDescriptor { dimension: Some(dimension), ..Default::default() });
        let none = (buffer("none", 256, wgpu::BufferUsages::STORAGE), buffer("no kinds", 4096, wgpu::BufferUsages::UNIFORM), of(Dim::D2), of(Dim::D2Array), d.create_sampler(&Default::default()));
        Rays { knobs, world: World::new(g, shapes), trace, show: (show, seen), layouts, none, told: buffer("rays: told", 32, wgpu::BufferUsages::UNIFORM), sum: None, own: None, key: 0, gathered: 0, seed: 0 }
    }
}
/// one number for a picture's light, eye and settings: another when any of it is
fn key(s: &Shot, k: &Knobs, size: [u32; 2]) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    let mut add = |b: &[u8]| for c in b.chunks(8) { let mut v = [0; 8]; v[..c.len()].copy_from_slice(c); h = (h ^ u64::from_le_bytes(v)).wrapping_mul(0x9e37_79b9_7f4a_7c15).rotate_left(31) };
    add(bytes(&[s.eye.eye, s.eye.at, s.eye.up, [s.eye.fov, 0.0, 0.0]])); add(bytes(&[s.sky.light])); add(bytes(&[s.sky.stamp])); add(bytes(&size)); add(bytes(&[s.weather.lies])); add(bytes(&[s.weather.wet]));
    for n in KNOBS { add(bytes(&[k.get(n.key)])) }
    h
}
impl Tracer for Rays {
    fn bud(&mut self, _: &Gpu, b: &Bud) { self.world.bud(b.kinds) }
    fn plant(&mut self, g: &Gpu, p: &Plant) { self.world.plant(g, p) }
    fn put(&mut self, g: &Gpu, key: (u32, u32), p: &Piece, photo: &TextureView, cover: &TextureView) { self.world.tile(g, key, p, [photo.clone(), cover.clone()]) }
    fn lose(&mut self, key: (u32, u32), part: &piedmont_render::Part) { self.world.lose(key, part) }
    fn keep(&mut self, f: &dyn Fn((u32, u32)) -> bool) { self.world.keep(f) }
    fn put_far(&mut self, g: &Gpu, key: (u32, u32, u32), ground: &[Corner], photo: &TextureView, cover: &TextureView) { self.world.land(g, key, ground, [photo.clone(), cover.clone()]) }
    fn keep_far(&mut self, f: &dyn Fn((u32, u32, u32)) -> bool) { self.world.keep_far(f) }
    fn show_far(&mut self, s: &[((u32, u32, u32), [bool; 4])]) { self.world.show_far(s) }
    fn trace(&mut self, g: &Gpu, s: &Shot, seen: &Seen, to: &TextureView, size: [u32; 2]) {
        let (d, k) = (&g.device, *self.knobs.borrow());
        let small = size.map(|v| ((v as f32 * k.get("scale")).round() as u32).max(1));
        let reach = k.get("reach");
        let moved = self.world.aim(g, s.eye.eye, reach, s.things, s.blocks);
        if self.sum.as_ref().is_none_or(|b| b.1 != small) {
            self.sum = Some((d.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: gathered"), size: u64::from(small[0]) * u64::from(small[1]) * 16, usage: wgpu::BufferUsages::STORAGE, mapped_at_creation: false }), small));
            (self.own, self.gathered) = (None, 0);
        }
        let now = key(s, &k, small);
        if moved || now != self.key || k.get("gather") < 0.5 { self.gathered = 0 }
        self.key = now;
        let stamp = [self.world.stamp, self.world.arena.stamp];
        if self.own.as_ref().is_none_or(|o| o.2 != stamp) {
            let mut photos: Vec<&TextureView> = self.world.photos.iter().take(PHOTOS as usize / 2).flat_map(|p| match p { Some(p) => [&p[0], &p[1]], None => [&self.none.2; 2] }).collect();
            photos.resize(PHOTOS as usize, &self.none.2);
            let sum = &self.sum.as_ref().unwrap().0;
            let scene = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("rays"), layout: &self.layouts[2], entries: &[Entry { binding: 0, resource: self.world.tlas.as_ref().unwrap().as_binding() }, Entry { binding: 1, resource: self.world.rows.as_ref().unwrap().as_entire_binding() }, Entry { binding: 3, resource: sum.as_entire_binding() }, Entry { binding: 4, resource: Res::TextureViewArray(&photos) }] });
            let mut chunks: Vec<&Buffer> = self.world.arena.buffers().collect();
            chunks.resize(CHUNKS, &self.none.0);
            let entries: Vec<_> = (0..).zip(&chunks).map(|(binding, b)| Entry { binding, resource: b.as_entire_binding() }).chain([Entry { binding: CHUNKS as u32, resource: self.told.as_entire_binding() }]).collect();
            self.own = Some((scene, d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("corners"), layout: &self.layouts[3], entries: &entries }), stamp));
        }
        let sampler = |binding, s| Entry { binding, resource: Res::Sampler(s) };
        let mut frame = vec![Entry { binding: 0, resource: seen.frame.as_entire_binding() }, sampler(1, &seen.samplers[0]), sampler(2, &seen.samplers[1])];
        frame.extend((3..).zip(&seen.made[..5]).map(|(i, v)| see(i, v)));
        frame.extend((10..).zip(seen.clouds).map(|(i, v)| see(i, v)));
        let frame = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("frame"), layout: &self.layouts[0], entries: &frame });
        let sheets: Vec<TextureView> = seen.flora.map_or_else(Vec::new, |f| (0..4).map(|i| f.2[i].create_view(&wgpu::TextureViewDescriptor { dimension: Some(if i == 3 { Dim::D2 } else { Dim::D2Array }), ..Default::default() })).collect());
        let (table, around) = seen.flora.map_or((&self.none.1, &self.none.4), |f| (f.0, f.1));
        let mut flora = vec![Entry { binding: 0, resource: table.as_entire_binding() }, sampler(1, around)];
        flora.extend((0..4).map(|i| see(2 + i as u32, sheets.get(i).unwrap_or(if i == 3 { &self.none.2 } else { &self.none.3 }))));
        let flora = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("flora"), layout: &self.layouts[1], entries: &flora });
        let own = self.own.as_ref().unwrap();
        // a submission for each round of rays: what takes too long at once is taken for a card that hangs
        for _ in 0..k.get("rays") as u32 {
            self.seed = self.seed.wrapping_add(1);
            let told = Told { size: small, before: self.gathered, seed: self.seed, bounces: k.get("bounces") as u32, reach, mirrors: k.get("reflections"), spread: (2.0 * (s.eye.fov.to_radians() / 2.0).tan()) as f32 / small[1] as f32 };
            g.queue.write_buffer(&self.told, 0, bytes(&[told]));
            let mut e = d.create_command_encoder(&Default::default());
            {
                let mut c = e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("rays"), timestamp_writes: None });
                c.set_pipeline(&self.trace);
                for (i, b) in [&frame, &flora, &own.0, &own.1].into_iter().enumerate() { c.set_bind_group(i as u32, b, &[]) }
                c.dispatch_workgroups(small[0].div_ceil(8), small[1].div_ceil(8), 1);
            }
            g.queue.submit([e.finish()]);
            self.gathered += 1;
        }
        let b = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("show"), layout: &self.show.1, entries: &[Entry { binding: 0, resource: self.told.as_entire_binding() }, Entry { binding: 1, resource: self.sum.as_ref().unwrap().0.as_entire_binding() }] });
        let mut e = d.create_command_encoder(&Default::default());
        {
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("show"), color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: to, depth_slice: None, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store } })], ..Default::default() });
            r.set_pipeline(&self.show.0);
            r.set_bind_group(0, &b, &[]);
            r.draw(0..3, 0..1);
        }
        g.queue.submit([e.finish()]);
    }
    fn weight(&self) -> u64 { self.world.arena.weight()[0] + self.sum.as_ref().map_or(0, |s| s.0.size()) + self.world.rows.as_ref().map_or(0, Buffer::size) }
    fn say(&self) -> String {
        let [taken, used] = self.world.arena.weight().map(|b| b / 1_000_000);
        let lost = if self.world.lost > 0 { format!("; {} parts found no room and are not there", self.world.lost) } else { String::new() };
        format!("rays: {} places of {} million triangles of the map, {used} MB of corners in {taken}, {} samples in each dot{lost}", self.world.count, self.world.triangles as f64 / 1e6, self.gathered)
    }
}
