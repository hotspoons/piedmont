//! The second renderer (docs/dev/ray-tracing.md): the scene of piedmont-render with its light followed by the graphics
//! card's own ray tracing. `able` says whether a card can, `Rays` is put into `Scene::tracer`, and from then on the
//! scene hands it every piece and has it fill each picture. Off unless somebody asks for it.
mod panes;
mod arena;
mod clock;
mod even;
mod grass;
mod knobs;
mod text;
mod world;
pub use knobs::{Knob, Knobs, KNOBS, PRESETS};
use arena::CHUNKS;
use clock::Clock;
use even::{Even, LIGHT, SURFACE};
use grass::Grass;
use piedmont_render::{clip, DRY, Bud, Corner, Gpu, Piece, Plant, Seen, Shapes, Shot, Tracer, DEPTH, HDR, SAMPLES};
use std::{cell::{OnceCell, RefCell}, num::NonZeroU32, rc::Rc};
use wgpu::{BindGroupEntry as Entry, BindGroupLayoutEntry, BindingResource as Res, BindingType, Buffer, Features, Limits, ShaderStages, TextureView, TextureViewDimension as Dim};
use panes::Panes;
use world::{Row, World};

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
        max_storage_buffers_per_shader_stage: CHUNKS as u32 + 5, max_acceleration_structures_per_shader_stage: 2, max_binding_array_elements_per_shader_stage: PHOTOS,
        max_storage_buffer_binding_size: can.max_storage_buffer_binding_size.min(1 << 30), max_buffer_size: can.max_buffer_size.min(1 << 30),
        max_tlas_instance_count: least.max_tlas_instance_count.min(can.max_tlas_instance_count), max_blas_primitive_count: least.max_blas_primitive_count.min(can.max_blas_primitive_count), max_blas_geometry_count: least.max_blas_geometry_count.min(can.max_blas_geometry_count),
        ..least
    };
    let mut over = None;
    l.check_limits_with_fail_fn(&can, false, |n, want, has| { over.get_or_insert(format!("{n} of {want} (it has {has})")); });
    if let Some(o) = over { return no(o) }
    Ok((NEEDS.iter().fold(Features::empty(), |f, n| f | n.0), l))
}

/// `Told` of hit.wgsl, of which denoise.wgsl and show.wgsl know the beginning
#[repr(C)]
#[derive(Clone, Copy)]
struct Told { size: [u32; 2], before: u32, seed: u32, bounces: u32, reach: f32, mirrors: f32, spread: f32, jitter: [f32; 2], moving: u32, rays: u32, was_clip: [f32; 16], was_eye: [f32; 4], whole: [u32; 2], smooth: f32, lights: u32, lens: [f32; 4], panes: u32, spare: [u32; 7], dry: [u32; 4], dry_at: [[f32; 8]; DRY] }
const TOLD: u64 = std::mem::size_of::<Told>() as u64;
/// what stays the same while a map is played, and the settings, which somebody else may hold too
pub struct Rays {
    pub knobs: Rc<RefCell<Knobs>>, world: World, grass: Grass, panes: Panes, /** Gathers for as long as nothing changes; one picture of many; plants; and asks windows for their light. Each is made when it is first asked for, which may take a while */ pipes: [OnceCell<wgpu::ComputePipeline>; 4], whole: wgpu::PipelineLayout, even: Even, show: ([wgpu::RenderPipeline; 2], wgpu::BindGroupLayout), layouts: [wgpu::BindGroupLayout; 4],
    /// for what is not there: a buffer, a table of kinds, a picture and a row of them
    none: (Buffer, Buffer, TextureView, TextureView, wgpu::Sampler),
    told: Buffer, /** for a sum there is not, which is written to */ idle: Buffer, /** what is gathered, how large that is, and how far its last rays went */ sum: Option<(Buffer, [u32; 2], TextureView)>, /** what is planted, on its way: the jobs and room for the blades */ sown: Option<[Buffer; 2]>, /** the buffers of corners, and which there were */ chunks: Option<(wgpu::BindGroup, u64)>,
    /// what the last picture was of, and how many samples it has
    key: u64, pub gathered: u32, seed: u32, /** where the picture before was taken from */ before: Option<([f32; 16], [f64; 3])>, clock: Clock, size: [[u32; 2]; 2],
}
fn entry(binding: u32, ty: BindingType) -> BindGroupLayoutEntry { BindGroupLayoutEntry { binding, visibility: ShaderStages::COMPUTE, ty, count: None } }
fn storage(read_only: bool) -> BindingType { BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only }, has_dynamic_offset: false, min_binding_size: None } }
const UNIFORM: BindingType = BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None };
const SAMPLER: BindingType = BindingType::Sampler(wgpu::SamplerBindingType::Filtering);
const fn picture(view_dimension: Dim) -> BindingType { BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension, multisampled: false } }
fn storage_picture(format: wgpu::TextureFormat) -> BindingType { BindingType::StorageTexture { access: wgpu::StorageTextureAccess::WriteOnly, format, view_dimension: Dim::D2 } }
fn see(binding: u32, v: &TextureView) -> Entry<'_> { Entry { binding, resource: Res::TextureView(v) } }

impl Rays {
    /// `g`: opened with what `able` asked for; `shapes`: all that can stand about, as the scene has it
    pub fn new(g: &Gpu, shapes: &Shapes, knobs: Rc<RefCell<Knobs>>) -> Rays {
        let d = &g.device;
        let layout = |entries: &[BindGroupLayoutEntry]| d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("rays"), entries });
        let mut frame = vec![entry(0, UNIFORM), entry(1, SAMPLER), entry(2, SAMPLER)];
        frame.extend([3, 4, 5, 6, 7, 10, 11, 12, 13].map(|i| entry(i, picture(Dim::D2))));
        frame.extend([entry(14, storage(true)), entry(15, storage(true))]);
        let flora = [entry(0, UNIFORM), entry(1, SAMPLER), entry(2, picture(Dim::D2Array)), entry(3, picture(Dim::D2Array)), entry(4, picture(Dim::D2Array)), entry(5, picture(Dim::D2))];
        let whole = BindingType::AccelerationStructure { vertex_return: false };
        let scene = [entry(0, whole), entry(1, storage(true)), entry(2, storage(true)), entry(3, storage(false)), BindGroupLayoutEntry { count: NonZeroU32::new(PHOTOS), ..entry(4, picture(Dim::D2)) }, entry(5, whole), entry(6, storage_picture(LIGHT)), entry(7, storage_picture(LIGHT)), entry(8, storage_picture(LIGHT)), entry(9, storage_picture(SURFACE))];
        // (a group with an array in it may have no uniform buffer)
        let chunks: Vec<_> = (0..CHUNKS as u32).map(|i| entry(i, storage(true))).chain([entry(CHUNKS as u32, UNIFORM)]).collect();
        let layouts = [layout(&frame), layout(&flora), layout(&scene), layout(&chunks)];
        let module = |label, text: String| d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(label), source: wgpu::ShaderSource::Wgsl(text.into()) });
        let whole = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("rays"), bind_group_layouts: &layouts.each_ref().map(Some), immediate_size: 0 });
        let seen = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("show"), entries: &[(0, UNIFORM), (1, storage(true)), (2, picture(Dim::D2)), (3, even::WHOLE)].map(|(i, t)| BindGroupLayoutEntry { visibility: ShaderStages::FRAGMENT, ..entry(i, t) }) });
        let (show, over) = (module("show", text::SHOW.into()), d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("show"), bind_group_layouts: &[Some(&seen)], immediate_size: 0 }));
        let show = ["fragment", "whole"].map(|f| d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("show"), layout: Some(&over), multiview_mask: None, cache: None, primitive: Default::default(), multisample: wgpu::MultisampleState { count: SAMPLES, ..Default::default() },
            depth_stencil: Some(wgpu::DepthStencilState { format: DEPTH, depth_write_enabled: Some(true), depth_compare: Some(wgpu::CompareFunction::Always), stencil: Default::default(), bias: Default::default() }),
            vertex: wgpu::VertexState { module: &show, entry_point: Some("vertex"), compilation_options: Default::default(), buffers: &[] },
            fragment: Some(wgpu::FragmentState { module: &show, entry_point: Some(f), compilation_options: Default::default(), targets: &[Some(HDR.into())] }),
        }));
        let buffer = |label, size, usage| d.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size, usage: usage | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let dot = d.create_texture(&wgpu::TextureDescriptor { label: Some("none"), size: Default::default(), mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: wgpu::TextureFormat::Rgba8Unorm, usage: wgpu::TextureUsages::TEXTURE_BINDING, view_formats: &[], texture_binding_view_dimension: None });
        let of = |dimension| dot.create_view(&wgpu::TextureViewDescriptor { dimension: Some(dimension), ..Default::default() });
        let none = (buffer("none", 256, wgpu::BufferUsages::STORAGE), buffer("no kinds", 4096, wgpu::BufferUsages::UNIFORM), of(Dim::D2), of(Dim::D2Array), d.create_sampler(&Default::default()));
        Rays { knobs, world: World::new(g, shapes), grass: Grass::default(), panes: Panes::new(d), pipes: Default::default(), whole, even: Even::new(g), show: (show, seen), layouts, none, told: buffer("rays: told", TOLD, wgpu::BufferUsages::UNIFORM), idle: buffer("no sum", 256, wgpu::BufferUsages::STORAGE), sum: None, sown: None, chunks: None, key: 0, gathered: 0, seed: 0, before: None, clock: Clock::new(d, &g.queue), size: [[0; 2]; 2] }
    }
    /// what a ray asks of the scene: `more` is the storage the program reads and the one it writes
    fn scene(&self, g: &Gpu, more: [&Buffer; 2], raw: [&TextureView; 4]) -> wgpu::BindGroup {
        let w = &self.world;
        let mut photos: Vec<&TextureView> = w.photos.iter().take(PHOTOS as usize / 2).flat_map(|p| match p { Some(p) => [&p[0], &p[1]], None => [&self.none.2; 2] }).collect();
        photos.resize(PHOTOS as usize, &self.none.2);
        let mut v = vec![Entry { binding: 0, resource: w.still.as_ref().unwrap().as_binding() }, Entry { binding: 1, resource: w.rows.as_ref().unwrap().as_entire_binding() }, Entry { binding: 2, resource: more[0].as_entire_binding() }, Entry { binding: 3, resource: more[1].as_entire_binding() }, Entry { binding: 4, resource: Res::TextureViewArray(&photos) }, Entry { binding: 5, resource: w.near.as_ref().unwrap().as_binding() }];
        v.extend((6..).zip(raw).map(|(i, t)| see(i, t)));
        g.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("rays"), layout: &self.layouts[2], entries: &v })
    }
    fn pipe(&self, d: &wgpu::Device, i: usize) -> &wgpu::ComputePipeline {
        self.pipes[i].get_or_init(|| {
            let (name, own) = [("trace", text::TRACE), ("play", text::TRACE), ("plant", text::PLANT), ("glow", text::GLOW)][i];
            let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(name), source: wgpu::ShaderSource::Wgsl(text::program(own).unwrap_or_else(|e| panic!("{e}")).into()) });
            d.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: Some(name), layout: Some(&self.whole), module: &module, entry_point: Some(name), compilation_options: Default::default(), cache: None })
        })
    }
    fn corners(&mut self, g: &Gpu) -> wgpu::BindGroup {
        let stamp = self.world.arena.stamp;
        if self.chunks.as_ref().is_none_or(|c| c.1 != stamp) {
            let mut chunks: Vec<&Buffer> = self.world.arena.buffers().collect();
            chunks.resize(CHUNKS, &self.none.0);
            let v: Vec<_> = (0..).zip(&chunks).map(|(binding, b)| Entry { binding, resource: b.as_entire_binding() }).chain([Entry { binding: CHUNKS as u32, resource: self.told.as_entire_binding() }]).collect();
            self.chunks = Some((g.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("corners"), layout: &self.layouts[3], entries: &v }), stamp));
        }
        self.chunks.as_ref().unwrap().0.clone()
    }
    fn ask(&self, g: &Gpu, b: &panes::Batch, frame: &wgpu::BindGroup, flora: &wgpu::BindGroup) {
        let (scene, corners) = (self.scene(g, [&b.asks, &b.out], self.even.none()), self.chunks.as_ref().unwrap().0.clone());
        let mut e = g.device.create_command_encoder(&Default::default());
        {
            let mut c = e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("glow"), timestamp_writes: None });
            c.set_pipeline(self.pipe(&g.device, 3));
            for (i, b) in [frame, flora, &scene, &corners].into_iter().enumerate() { c.set_bind_group(i as u32, b, &[]) }
            c.dispatch_workgroups(b.count.div_ceil(16), 1, 1);
        }
        self.panes.close(&mut e, b);
        g.queue.submit([e.finish()]);
        self.panes.send();
    }
    /// Plants what the eye has come near to; `all`: until nothing is wanting, and else as much as one picture may take.
    fn plant(&mut self, g: &Gpu, eye: [f64; 3], all: bool, frame: &wgpu::BindGroup, flora: &wgpu::BindGroup) {
        self.grass.much(f64::from(self.knobs.borrow().get("grass")));
        while let Some(b) = self.grass.wants(g, &mut self.world, eye, all) {
            let need = [std::mem::size_of_val(&b.jobs[..]) as u64, u64::from(b.words) * 4];
            if self.sown.as_ref().is_none_or(|s| s[0].size() < need[0] || s[1].size() < need[1]) {
                let room = |size: u64, usage| g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: sown"), size: size.next_power_of_two().max(4096), usage: wgpu::BufferUsages::STORAGE | usage, mapped_at_creation: false });
                self.sown = Some([room(need[0], wgpu::BufferUsages::COPY_DST), room(need[1], wgpu::BufferUsages::COPY_SRC)]);
            }
            let sown = self.sown.clone().unwrap();
            g.queue.write_buffer(&sown[0], 0, bytes(&b.jobs));
            let (scene, corners) = (self.scene(g, [&sown[0], &sown[1]], self.even.none()), self.corners(g));
            let mut e = g.device.create_command_encoder(&Default::default());
            {
                let mut c = e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("plant"), timestamp_writes: None });
                c.set_pipeline(self.pipe(&g.device, 2));
                for (i, b) in [frame, flora, &scene, &corners].into_iter().enumerate() { c.set_bind_group(i as u32, b, &[]) }
                let [x, y] = Grass::groups(&b);
                c.dispatch_workgroups(x, y, 1);
            }
            self.grass.grown(&mut self.world, &mut e, &sown[1], b);
            g.queue.submit([e.finish()]);
            if !all { break }
        }
        // (what one picture on its own took is not kept for the next ones)
        if all { self.sown = None }
    }
}
/// one number for a picture's light, eye and settings: another when any of it is
fn key(s: &Shot, k: &Knobs, size: [u32; 2]) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    let mut add = |b: &[u8]| for c in b.chunks(8) { let mut v = [0; 8]; v[..c.len()].copy_from_slice(c); h = (h ^ u64::from_le_bytes(v)).wrapping_mul(0x9e37_79b9_7f4a_7c15).rotate_left(31) };
    add(bytes(&[s.eye.eye, s.eye.at, s.eye.up, [s.eye.fov, 0.0, 0.0]])); add(bytes(&[s.sky.light])); add(bytes(&[s.sky.stamp])); add(bytes(&size)); add(bytes(&[s.weather.lies])); add(bytes(&[s.weather.wet])); add(bytes(s.lamps)); add(bytes(&[s.own.1]));
    for n in KNOBS { add(bytes(&[k.get(n.key)])) }
    h
}
impl Tracer for Rays {
    fn bud(&mut self, _: &Gpu, b: &Bud) { self.world.bud(b.kinds) }
    fn plant(&mut self, g: &Gpu, p: &Plant) { self.world.plant(g, p) }
    fn put(&mut self, g: &Gpu, key: (u32, u32), p: &Piece, photo: &TextureView, cover: &TextureView) { self.world.tile(g, key, p, [photo.clone(), cover.clone()]) }
    fn lose(&mut self, key: (u32, u32), part: &piedmont_render::Part) { self.world.lose(key, part) }
    fn houses(&mut self, g: &Gpu, on: bool) { self.world.houses(g, on) }
    fn keep(&mut self, f: &dyn Fn((u32, u32)) -> bool) { self.world.keep(f) }
    fn put_far(&mut self, g: &Gpu, key: (u32, u32, u32), ground: &[Corner], photo: &TextureView, cover: &TextureView) { self.world.land(g, key, ground, [photo.clone(), cover.clone()]) }
    fn keep_far(&mut self, f: &dyn Fn((u32, u32, u32)) -> bool) { self.world.keep_far(f) }
    fn show_far(&mut self, s: &[((u32, u32, u32), [bool; 4])]) { self.world.show_far(s) }
    /// What a card or its driver refuses here is not the end of the game: the usual renderer draws then.
    fn trace(&mut self, g: &Gpu, s: &Shot, seen: &Seen, to: [&TextureView; 2], size: [u32; 2]) -> Result<(), String> { let r = careful(g, || self.follow(g, s, seen, to, size)); if let Err(e) = &r { println!("rays: off, for the card refused a picture: {e}") } r }
    fn took(&self) -> Option<[f64; 3]> { self.clock.now() }
    fn weight(&self) -> u64 { self.world.arena.weight()[0] + self.sum.as_ref().map_or(0, |s| s.0.size()) + self.even.weight() + self.world.rows.as_ref().map_or(0, Buffer::size) }
    fn say(&self) -> String {
        let [taken, used] = self.world.arena.weight().map(|b| b / 1_000_000);
        let lost = if self.world.lost > 0 { format!("; {} parts found no room and are not there", self.world.lost) } else { String::new() };
        format!("rays: {}, {} of 511 photographs, {used} MB of corners in {taken}, {} samples in each dot{lost}", self.about(), self.world.photos.iter().flatten().count(), self.gathered)
    }
}
/// Runs what asks things of the card, and gives what that had against it.
pub fn careful<T>(g: &Gpu, f: impl FnOnce() -> T) -> Result<T, String> {
    let scopes = [wgpu::ErrorFilter::Validation, wgpu::ErrorFilter::Internal, wgpu::ErrorFilter::OutOfMemory].map(|w| g.device.push_error_scope(w));
    let v = f();
    // (the last one first, as they were put on each other)
    let mut why = None;
    for s in scopes.into_iter().rev() { if let Some(e) = pollster::block_on(s.pop()) { why = Some(e.to_string()) } }
    why.map_or(Ok(v), Err)
}
impl Rays {
    fn follow(&mut self, g: &Gpu, s: &Shot, seen: &Seen, to: [&TextureView; 2], size: [u32; 2]) {
        let (d, k) = (&g.device, *self.knobs.borrow());
        let small = size.map(|v| ((v as f32 * k.get("scale")).round() as u32).max(1));
        let (reach, rays, gathers) = (k.get("reach"), k.get("rays") as u32, k.get("gather") >= 0.5);
        self.size = [small, size];
        let sampler = |binding, s| Entry { binding, resource: Res::Sampler(s) };
        let mut frame = vec![Entry { binding: 0, resource: seen.frame.as_entire_binding() }, sampler(1, &seen.samplers[0]), sampler(2, &seen.samplers[1])];
        frame.extend((3..).zip(&seen.made[..5]).map(|(i, v)| see(i, v)));
        frame.extend((10..).zip(seen.clouds).map(|(i, v)| see(i, v)));
        frame.extend([Entry { binding: 14, resource: seen.lamps.as_entire_binding() }, Entry { binding: 15, resource: self.panes.buffer.as_entire_binding() }]);
        let frame = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("frame"), layout: &self.layouts[0], entries: &frame });
        let sheets: Vec<TextureView> = seen.flora.map_or_else(Vec::new, |f| (0..4).map(|i| f.2[i].create_view(&wgpu::TextureViewDescriptor { dimension: Some(if i == 3 { Dim::D2 } else { Dim::D2Array }), ..Default::default() })).collect());
        let (table, around) = seen.flora.map_or((&self.none.1, &self.none.4), |f| (f.0, f.1));
        let mut flora = vec![Entry { binding: 0, resource: table.as_entire_binding() }, sampler(1, around)];
        flora.extend((0..4).map(|i| see(2 + i as u32, sheets.get(i).unwrap_or(if i == 3 { &self.none.2 } else { &self.none.3 }))));
        let flora = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("flora"), layout: &self.layouts[1], entries: &flora });
        // what stands where; what grows is planted on what stays, and stands with what moves
        let marks = self.clock.begin();
        // (a picture that gathers light stands still)
        let wind = (!gathers && !s.still).then_some(s.seconds);
        self.world.sways(k.get("wind") as usize);
        let mut moved = self.world.stay(g, s.eye.eye, reach, s.still);
        self.plant(g, s.eye.eye, s.still, &frame, &flora);
        for _ in 0..3 { moved |= self.world.go(g, s.eye.eye, s.things, s.blocks, seen.fallen, if k.get("smoke") >= 0.5 { s.puffs } else { &[] }, &self.grass, s.sea, wind); if self.world.settled() { break } moved |= self.world.stay(g, s.eye.eye, reach, s.still) }
        // the windows: who is new is asked, and who has answered gives light. A picture on its own waits for them
        let night = if k.get("windows") >= 0.5 { s.sky.light.lamp[3] } else { 0.0 };
        loop {
            self.corners(g);
            if let Some(b) = self.panes.wants(g, &self.world, s.eye.eye, night) { self.ask(g, &b, &frame, &flora) }
            if s.still && self.panes.waits() { let _ = d.poll(wgpu::PollType::wait_indefinitely()); }
            moved |= self.panes.aim(g, &mut self.world, s.eye.eye, night);
            if !s.still || night < 0.05 || self.panes.whole() { break }
        }
        let now = key(s, &k, small);
        if moved || now != self.key || !gathers { self.gathered = 0 }
        self.key = now;
        let sight = clip(&s.eye, size).0;
        // depth is `x + y / m` of what is m ahead: out of the two rows of the matrix that say so
        let lens = {
            let (z, w): ([f64; 4], [f64; 4]) = (std::array::from_fn(|i| f64::from(sight[i * 4 + 2])), std::array::from_fn(|i| f64::from(sight[i * 4 + 3])));
            let on = |a: &[f64; 4], b: &[f64]| (0..3).map(|i| a[i] * b[i]).sum::<f64>();
            let (x, tan) = (on(&z, &w[..3]) / on(&w, &w[..3]), (s.eye.fov.to_radians() / 2.0).tan());
            [(tan * f64::from(size[0]) / f64::from(size[1])) as f32, tan as f32, x as f32, (on(&z, &s.eye.eye) + z[3] - x * (on(&w, &s.eye.eye) + w[3])) as f32]
        };
        let mut told = Told { size: small, before: 0, seed: 0, bounces: k.get("bounces") as u32, reach, mirrors: k.get("reflections"), spread: (2.0 * (s.eye.fov.to_radians() / 2.0).tan()) as f32 / small[1] as f32, jitter: [0.0; 2], moving: self.world.movers, rays, was_clip: sight, was_eye: [0.0; 4], whole: size, smooth: k.get("denoise"), lights: k.get("lights") as u32, lens, panes: if self.panes.count > 0 { k.get("windows") as u32 } else { 0 }, spare: [0; 7], dry: [s.dry.len().min(DRY) as u32, 0, 0, 0], dry_at: [[0.0; 8]; DRY] };
        for (to, d) in told.dry_at.iter_mut().zip(s.dry) { to[..5].copy_from_slice(d) }
        // a sum needs its own buffer, and pictures of many the ones that are handed from one to the next
        if gathers {
            self.even.gone();
            if self.sum.as_ref().is_none_or(|b| b.1 != small) { self.sum = Some((d.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: gathered"), size: u64::from(small[0]) * u64::from(small[1]) * 16, usage: wgpu::BufferUsages::STORAGE, mapped_at_creation: false }), small, even::canvas(d, "far", small, SURFACE))); self.gathered = 0 }
        } else { self.sum = None; if self.even.fit(d, small, size) { self.before = None } }
        let mark = |a: Option<u32>, b: Option<u32>| marks.as_ref().map(|query_set| wgpu::ComputePassTimestampWrites { query_set, beginning_of_pass_write_index: a, end_of_pass_write_index: b });
        let turn = self.seed as usize % 2;
        let mut raw = self.even.raw(turn);
        if let Some(s) = &self.sum { raw[3] = &s.2 }
        let far = raw[3].clone();
        let own = (self.scene(g, [&self.world.was, self.sum.as_ref().map_or(&self.idle, |s| &s.0)], raw), self.corners(g));
        let pipe = self.pipe(d, usize::from(!gathers)).clone();
        let trace = |e: &mut wgpu::CommandEncoder, marks| {
            let mut c = e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("rays"), timestamp_writes: marks });
            c.set_pipeline(&pipe);
            for (i, b) in [&frame, &flora, &own.0, &own.1].into_iter().enumerate() { c.set_bind_group(i as u32, b, &[]) }
            c.dispatch_workgroups(small[0].div_ceil(8), small[1].div_ceil(8), 1);
        };
        let mut e;
        let mut ready = &self.none.2;
        if gathers {
            // a submission for each round of rays: what takes too long at once is taken for a card that hangs
            for i in 0..rays {
                self.seed = self.seed.wrapping_add(1);
                (told.before, told.seed) = (self.gathered, self.seed);
                g.queue.write_buffer(&self.told, 0, bytes(&[told]));
                let mut e = d.create_command_encoder(&Default::default());
                trace(&mut e, mark((i == 0).then_some(0), (i + 1 == rays).then_some(1)).filter(|_| i == 0 || i + 1 == rays));
                g.queue.submit([e.finish()]);
                self.gathered += 1;
            }
            e = d.create_command_encoder(&Default::default());
        } else {
            self.seed = self.seed.wrapping_add(1);
            (told.seed, told.jitter) = (self.seed, even::within(self.seed));
            if let Some((clip, eye)) = &self.before { (told.was_clip, told.was_eye) = (*clip, [eye[0] as f32, eye[1] as f32, eye[2] as f32, 1.0]) }
            g.queue.write_buffer(&self.told, 0, bytes(&[told]));
            e = d.create_command_encoder(&Default::default());
            trace(&mut e, mark(Some(0), Some(1)));
            ready = self.even.run(d, &mut e, seen, &self.told, turn, told.smooth > 0.0);
            self.gathered = rays;
        }
        let b = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("show"), layout: &self.show.1, entries: &[Entry { binding: 0, resource: self.told.as_entire_binding() }, Entry { binding: 1, resource: self.sum.as_ref().map_or(&self.idle, |s| &s.0).as_entire_binding() }, see(2, ready), see(3, &far)] });
        {
            let ends = marks.as_ref().map(|query_set| wgpu::RenderPassTimestampWrites { query_set, beginning_of_pass_write_index: None, end_of_pass_write_index: Some(2) });
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("show"), timestamp_writes: ends, depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: to[1], depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(0.0), store: wgpu::StoreOp::Store }), stencil_ops: None }), color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: to[0], depth_slice: None, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store } })], ..Default::default() });
            r.set_pipeline(&self.show.0[usize::from(!gathers)]);
            r.set_bind_group(0, &b, &[]);
            r.draw(0..3, 0..1);
        }
        if marks.is_some() { self.clock.close(&mut e) }
        g.queue.submit([e.finish()]);
        if marks.is_some() { self.clock.send() }
        self.before = Some((sight, s.eye.eye));
        if let Some(t) = self.clock.due().filter(|_| !s.still) { println!("rays: {t}; {}", self.about()) }
    }
    /// what is traced, in a line
    fn about(&self) -> String {
        let (k, [small, whole], [still, near]) = (self.knobs.borrow(), self.size, self.world.count);
        format!("{} of {} dots wide, quality {}, {} paths of {} bounces, {still} places that stay (put together {} times, {:.0} ms the last time) and {near} that do not, {:.1} million triangles of the map and {:.1} of grass", small[0], whole[0], k.named().unwrap_or("of its own"), k.get("rays"), k.get("bounces"), self.world.times, self.world.took, self.world.triangles as f64 / 1e6, self.grass.triangles as f64 / 1e6)
    }
}
