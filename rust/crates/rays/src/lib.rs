//! The second renderer (docs/dev/ray-tracing.md): the scene of piedmont-render with its light followed by the graphics
//! card's own ray tracing. `able` says whether a card can, `Rays` is put into `Scene::tracer`, and from then on the
//! scene hands it every piece and has it fill each picture. Off unless somebody asks for it.
mod pace;
mod panes;
mod ready;
mod sees;
mod arena;
mod clock;
mod even;
mod eyes;
mod grass;
mod knobs;
mod text;
mod trial;
mod works;
mod world;
pub use knobs::{Knob, Knobs, KNOBS, PRESETS};
pub use ready::{prepare, Preparing, Programs};
pub use trial::{work, Guard, Mark, Safe, Verdict};
use arena::{CHUNKS, MANY, TOLD_AT};
use clock::Clock;
use even::SURFACE;
use eyes::Eyes;
use grass::Grass;
use piedmont_render::{clip, DRY, Bud, Corner, Gpu, House, Inner, Piece, Plant, Seen, Shapes, Shot, Tracer, Tree};
use std::{cell::RefCell, collections::VecDeque, rc::Rc, time::Instant};
use wgpu::{BindGroupEntry as Entry, BindGroupLayoutEntry, BindingResource as Res, BindingType, Buffer, Features, Limits, ShaderStages, TextureView, TextureViewDimension as Dim};
use pace::{wait, Pace};
use panes::Panes;
use works::Works;
use world::{Row, World};

/// The software driver of Mesa 25.2.8 falls down in its own program that builds a structure: a program with nothing of ours or of wgpu
/// in it does so too, over one triangle and with sixteen times the scratch that the driver asks for. 25.0.7 builds with other code and is sound.
fn breaks(name: &str, driver: &str) -> Option<String> {
    let at = driver.split("Mesa ").nth(1)?;
    let mut n = at.split(|c: char| !c.is_ascii_digit()).map(|n| n.parse::<u32>().unwrap_or(0));
    let version = (n.next()?, n.next()?);
    (name.starts_with("llvmpipe") && version > (25, 0)).then(|| format!("the software driver of Mesa {}.{} is not asked for ray tracing, because that of 25.2 crashes at it; the usual renderer draws", version.0, version.1))
}
pub(crate) fn bytes<T: Copy>(v: &[T]) -> &[u8] { unsafe { core::slice::from_raw_parts(v.as_ptr().cast(), core::mem::size_of_val(v)) } }
/// how many pictures the shader is to tell apart, two to a piece of ground; a card with fewer does as well, and shares more of them
const PHOTOS: u32 = 4096;
const FEW: u32 = 64;
/// and how many it can on this card
fn photos(d: &wgpu::Device) -> u32 { d.limits().max_binding_array_elements_per_shader_stage.min(PHOTOS) }
const NEEDS: [(Features, &str); 3] = [(Features::EXPERIMENTAL_RAY_QUERY, "ray queries"), (Features::TEXTURE_BINDING_ARRAY, "arrays of textures"), (Features::SAMPLED_TEXTURE_AND_STORAGE_BUFFER_ARRAY_NON_UNIFORM_INDEXING, "choosing any of them at any time")];
/// What to ask a card for, for `Gpu::open_with`; or, in words for whoever asked, why it cannot be done with this one.
pub fn able(a: &wgpu::Adapter) -> Result<(Features, Limits), String> {
    let info = a.get_info();
    if let Some(why) = breaks(&info.name, &info.driver_info) { return Err(why) }
    let (has, can, name) = (a.features(), a.limits(), info.name);
    let lacks: Vec<&str> = NEEDS.iter().filter(|n| !has.contains(n.0)).map(|n| n.1).collect();
    let no = |what: String| Err(format!("ray tracing needs a card and a driver with {what}, and {name} has not; the usual renderer draws"));
    if !lacks.is_empty() { return no(lacks.join(", ")) }
    // (Only the software driver has such small buffers. With twice as many it holds the largest maps, and takes three times as long to make the programs: for whoever has to prove something there.)
    let many = can.max_storage_buffer_binding_size < 256 << 20 && std::env::var_os("PIEDMONT_RAYS_ROOM").is_some();
    let least = Limits::default().using_minimum_supported_acceleration_structure_values();
    let l = Limits {
        max_storage_buffers_per_shader_stage: if many { can.max_storage_buffers_per_shader_stage.clamp(CHUNKS as u32 + 5, MANY as u32 + 5) } else { CHUNKS as u32 + 5 }, max_acceleration_structures_per_shader_stage: 2, max_binding_array_elements_per_shader_stage: can.max_binding_array_elements_per_shader_stage.clamp(FEW, PHOTOS),
        max_storage_buffer_binding_size: can.max_storage_buffer_binding_size.min(1 << 30), max_buffer_size: can.max_buffer_size.min(1 << 30),
        max_tlas_instance_count: least.max_tlas_instance_count.min(can.max_tlas_instance_count), max_blas_primitive_count: least.max_blas_primitive_count.min(can.max_blas_primitive_count), max_blas_geometry_count: least.max_blas_geometry_count.min(can.max_blas_geometry_count),
        ..least
    };
    let mut over = None;
    l.check_limits_with_fail_fn(&can, false, |n, want, has| { over.get_or_insert(format!("{n} of {want} (it has {has})")); });
    if let Some(o) = over { return no(o) }
    Ok((NEEDS.iter().fold(has & Features::PIPELINE_CACHE, |f, n| f | n.0), l))
}

/// `Told` of hit.wgsl, of which denoise.wgsl and show.wgsl know the beginning
#[repr(C)]
#[derive(Clone, Copy)]
struct Told { size: [u32; 2], before: u32, seed: u32, bounces: u32, reach: f32, mirrors: f32, spread: f32, jitter: [f32; 2], moving: u32, rays: u32, was_clip: [f32; 16], was_eye: [f32; 4], whole: [u32; 2], smooth: f32, lights: u32, lens: [f32; 4], panes: u32, beams: u32, /** the first row of dots of this band */ first: u32, /** see `Look` */ show: u32, dry: [u32; 4], dry_at: [[f32; 8]; DRY] }
const TOLD: u64 = std::mem::size_of::<Told>() as u64;
/// what stays the same while a map is played, and the settings, which somebody else may hold too
pub struct Rays {
    pub knobs: Rc<RefCell<Knobs>>, /** how long pictures take */ pace: Pace, /** dots across the next picture, where that is not as set, and ms after which one is given up */ small: (Option<u32>, f64), world: World, grass: Grass, panes: Panes, does: Programs,
    /// for what is not there: a buffer, a table of kinds, a picture and a row of them
    none: (Buffer, Buffer, TextureView, TextureView, wgpu::Sampler),
    told: Buffer, /** for a sum there is not, which is written to */ idle: Buffer, /** what is gathered, how large that is, and how far its last rays went */ sum: Option<(Buffer, [u32; 2], TextureView)>, /** what is planted, on its way: the jobs and room for the blades */ sown: Option<[Buffer; 2]>, /** was some of it planted for the last picture? */ sows: bool, /** the buffers of corners, and which there were */ chunks: Option<(wgpu::BindGroup, u64)>,
    /// bytes the card has, and those the usual renderer holds of them
    has: Option<u64>, held: u64, /** why there is too little for a world worth looking at */ poor: Option<String>,
    /// how it was set for the last picture
    set: Option<Knobs>,
    /// what the last picture was of, and how many samples it has
    key: u64, pub gathered: u32, seed: u32, /** where the picture before was taken from */ before: Option<([f32; 16], [f64; 3])>, clock: Clock, eyes: Eyes, /** how many pictures of a row there have been */ row: u32, /** what is shown in place of the picture (`shown`), and what the ground in it had of light, over how many dots */ show: u32, floor: Option<([f32; 3], f32)>, size: [[u32; 2]; 2],
}
/// `PIEDMONT_RAYS_SHOW`, for whoever measures: words of these with a comma between them. `light`: the light on things, without their colour; `around`: that without what comes straight from
/// the sun or a lamp; `floor`: only on what is ground, and its mean is said; `open`: as if nothing stood in its way.
fn shown() -> [u32; 2] { std::env::var("PIEDMONT_RAYS_SHOW").map_or([0; 2], |v| v.split(',').fold([0; 2], |[s, o], w| match w { "light" => [s | 1, o], "around" => [s | 3, o], "floor" => [s | 5, o], "open" => [s | 1, 1], _ => [s, o] })) }
fn entry(binding: u32, ty: BindingType) -> BindGroupLayoutEntry { BindGroupLayoutEntry { binding, visibility: ShaderStages::COMPUTE, ty, count: None } }
fn storage(read_only: bool) -> BindingType { BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only }, has_dynamic_offset: false, min_binding_size: None } }
const UNIFORM: BindingType = BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None };
const SAMPLER: BindingType = BindingType::Sampler(wgpu::SamplerBindingType::Filtering);
const fn picture(view_dimension: Dim) -> BindingType { BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension, multisampled: false } }
fn storage_picture(format: wgpu::TextureFormat) -> BindingType { BindingType::StorageTexture { access: wgpu::StorageTextureAccess::WriteOnly, format, view_dimension: Dim::D2 } }
fn see(binding: u32, v: &TextureView) -> Entry<'_> { Entry { binding, resource: Res::TextureView(v) } }

/// Bytes the map's pieces may take: a share of what the card has, without what the usual renderer `held` and what rays take besides
///
/// m from one picture to the next: further than anything flies
const LEAP: f64 = 60.0;
/// Never less than a world can be shown with; an error where not even that is left beside the game.
fn share(has: Option<u64>, share: f32, held: u64) -> Result<u64, String> {
    let (all, mb) = (has.unwrap_or(UNSAID), |b: u64| b / 1_000_000);
    if all / 5 * 4 < held + BESIDES + LEAST { return Err(format!("too little memory: {} {} MB, the usual picture holds {}, and rays need at least {} more", if has.is_some() { "the card has" } else { "the card doesn't say what it has, so it is taken to have" }, mb(all), mb(held), mb(BESIDES + LEAST))) }
    Ok(((all as f64 * f64::from(share) / 100.0) as u64).saturating_sub(held + BESIDES).max(LEAST))
}
/// what a card is taken to have that does not tell; what grass, trees, the pictures of the denoiser and the arena's empty end take; and the least a map is shown with
const UNSAID: u64 = 4 << 30;
const BESIDES: u64 = 400 << 20;
const LEAST: u64 = 512 << 20;
impl Rays {
    /// `memory`: bytes the card has, where somebody knows
    pub fn with(mut self, memory: Option<u64>) -> Rays { self.has = memory; self.allow(); self }
    /// For a test, before anything is put: as on a card that finishes every structure so many pictures late, and does not say so to what is made of it.
    pub fn late(mut self, pictures: usize) -> Rays { self.world.arena.works = Works::late(pictures); self }
    /// For a test: from so many places on what stays is put together on another thread.
    pub fn beside(mut self, places: usize) -> Rays { self.world.many = places; self }
    /// For a test: what stays is at first put together without any ground, so many times one after the other, as if the card had lost it.
    pub fn holes(mut self, times: usize) -> Rays { self.world.holes = times; self }
    fn allow(&mut self) { let much = self.knobs.borrow().get("memory"); match share(self.has, much, self.held) { Ok(most) => { self.world.most = most; self.poor = None } Err(e) => self.poor = Some(e) } }
    /// `g`: opened with what `able` asked for; `shapes`: all that can stand about, as the scene has it; `does`: its programs, if somebody made them ready (`prepare`), or each is made when it is first asked for
    pub fn new(g: &Gpu, shapes: &Shapes, knobs: Rc<RefCell<Knobs>>, does: Option<Programs>) -> Rays {
        let d = &g.device;
        let buffer = |label, size, usage| d.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size, usage: usage | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let dot = d.create_texture(&wgpu::TextureDescriptor { label: Some("none"), size: Default::default(), mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: wgpu::TextureFormat::Rgba8Unorm, usage: wgpu::TextureUsages::TEXTURE_BINDING, view_formats: &[], texture_binding_view_dimension: None });
        let of = |dimension| dot.create_view(&wgpu::TextureViewDescriptor { dimension: Some(dimension), ..Default::default() });
        let none = (buffer("none", 256, wgpu::BufferUsages::STORAGE), buffer("no kinds", 4096, wgpu::BufferUsages::UNIFORM), of(Dim::D2), of(Dim::D2Array), d.create_sampler(&Default::default()));
        Rays { knobs, pace: Pace::new(), small: (None, f64::INFINITY), world: World::new(g, shapes, Works::new(g.adapter.get_info().backend == wgpu::Backend::Metal || std::env::var_os("PIEDMONT_RAYS_APART").is_some())), grass: Grass::default(), panes: Panes::new(d), does: does.unwrap_or_else(|| Programs::new(g, None)), has: None, held: 0, poor: None, set: None, none, told: buffer("rays: told", TOLD, wgpu::BufferUsages::UNIFORM), idle: buffer("no sum", 256, wgpu::BufferUsages::STORAGE), sum: None, sown: None, sows: false, chunks: None, key: 0, gathered: 0, seed: 0, before: None, clock: Clock::new(d, &g.queue), eyes: Eyes::new(d), row: 0, show: shown()[0], floor: None, size: [[0; 2]; 2] }
    }
    /// what a ray asks of the scene: `more` is the storage the program reads and the one it writes
    fn scene(&self, g: &Gpu, more: [&Buffer; 2], raw: [&TextureView; 4]) -> wgpu::BindGroup {
        let w = &self.world;
        let most = photos(&g.device) as usize;
        let mut photos: Vec<&TextureView> = w.photos.iter().flatten().take(most).collect();
        photos.resize(most, &self.none.2);
        let mut v = vec![Entry { binding: 0, resource: w.still.as_ref().unwrap().as_binding() }, Entry { binding: 1, resource: w.rows.as_ref().unwrap().as_entire_binding() }, Entry { binding: 2, resource: more[0].as_entire_binding() }, Entry { binding: 3, resource: more[1].as_entire_binding() }, Entry { binding: 4, resource: Res::TextureViewArray(&photos) }, Entry { binding: 5, resource: w.near.as_ref().unwrap().as_binding() }];
        v.extend((6..).zip(raw).map(|(i, t)| see(i, t)));
        g.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("rays"), layout: &self.does.layouts[2], entries: &v })
    }
    fn corners(&mut self, g: &Gpu) -> wgpu::BindGroup {
        let stamp = self.world.arena.stamp;
        if self.chunks.as_ref().is_none_or(|c| c.1 != stamp) {
            let mut chunks: Vec<&Buffer> = self.world.arena.buffers().collect();
            chunks.resize(arena::chunks(&g.device), &self.none.0);
            let v: Vec<_> = (0..).zip(&chunks).map(|(binding, b)| Entry { binding, resource: b.as_entire_binding() }).chain([Entry { binding: TOLD_AT, resource: self.told.as_entire_binding() }]).collect();
            self.chunks = Some((g.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("corners"), layout: &self.does.layouts[3], entries: &v }), stamp));
        }
        self.chunks.as_ref().unwrap().0.clone()
    }
    fn ask(&self, g: &Gpu, b: &panes::Batch, frame: &wgpu::BindGroup, flora: &wgpu::BindGroup) {
        let (scene, corners) = (self.scene(g, [&b.asks, &b.out], self.does.even.none()), self.chunks.as_ref().unwrap().0.clone());
        let mut e = g.device.create_command_encoder(&Default::default());
        {
            let mut c = e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("glow"), timestamp_writes: None });
            c.set_pipeline(self.does.pipe(&g.device, 3));
            for (i, b) in [frame, flora, &scene, &corners].into_iter().enumerate() { c.set_bind_group(i as u32, b, &[]) }
            c.dispatch_workgroups(b.count.div_ceil(16), 1, 1);
        }
        self.panes.close(&mut e, b);
        g.queue.submit([e.finish()]);
        self.panes.send();
    }
    /// Plants what the eye has come near to; `all`: until nothing is wanting, and else as much as one picture may take.
    fn plant(&mut self, g: &Gpu, s: &Shot, frame: &wgpu::BindGroup, flora: &wgpu::BindGroup) {
        let (eye, all) = (s.eye.eye, s.still);
        self.grass.much(f64::from(self.knobs.borrow().get("grass")));
        self.grass.settle(&mut self.world);
        self.sows = false;
        while let Some(b) = self.grass.wants(g, &mut self.world, eye, all, s.ground) {
            self.sows = true;
            let need = [std::mem::size_of_val(&b.jobs[..]) as u64, u64::from(b.words) * 4];
            if self.sown.as_ref().is_none_or(|s| s[0].size() < need[0] || s[1].size() < need[1]) {
                let room = |size: u64, usage| g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: sown"), size: size.next_power_of_two().max(4096), usage: wgpu::BufferUsages::STORAGE | usage, mapped_at_creation: false });
                self.sown = Some([room(need[0], wgpu::BufferUsages::COPY_DST), room(need[1], wgpu::BufferUsages::COPY_SRC)]);
            }
            let sown = self.sown.clone().unwrap();
            g.queue.write_buffer(&sown[0], 0, bytes(&b.jobs));
            let (scene, corners) = (self.scene(g, [&sown[0], &sown[1]], self.does.even.none()), self.corners(g));
            let mut e = g.device.create_command_encoder(&Default::default());
            {
                let mut c = e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("plant"), timestamp_writes: None });
                c.set_pipeline(self.does.pipe(&g.device, 2));
                for (i, b) in [frame, flora, &scene, &corners].into_iter().enumerate() { c.set_bind_group(i as u32, b, &[]) }
                let [x, y] = Grass::groups(&b);
                c.dispatch_workgroups(x, y, 1);
            }
            self.grass.grown(g, &mut self.world, e, &sown[1], b);
            if !all { break }
        }
        // (what one picture on its own took is not kept for the next ones)
        if all { self.sown = None; self.world.arena.works.wait(&g.device); self.grass.settle(&mut self.world) }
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
    fn open(&mut self, g: &Gpu, id: [u64; 2], key: (u32, u32), of: [u32; 2], n: &Inner, leaf: &[House]) { self.world.open(g, id, key, of, n, leaf) }
    fn swing(&mut self, g: &Gpu, id: [u64; 2], leaf: &[House]) { self.world.swing(g, id, leaf) }
    fn again(&mut self, id: [u64; 2], of: [u32; 2]) { self.world.again(id, of) }
    fn shut(&mut self, id: [u64; 2], whole: &[House]) { self.world.shut(id, whole) }
    fn houses(&mut self, g: &Gpu, on: bool) { self.world.houses(g, on) }
    fn keep(&mut self, f: &dyn Fn((u32, u32)) -> bool) { self.world.keep(f) }
    fn from(&mut self, finest: u32, at: [f64; 3], held: u64) -> Vec<(u32, u32)> { self.held = held; self.allow(); self.world.from(finest, at) }
    fn room(&self) -> Option<[u64; 2]> { Some([self.world.takes(), self.world.most()]) }
    fn coarse(&self) -> Vec<(u32, u32)> { self.world.coarse() }
    fn short(&self) -> Option<String> { self.world.short() }
    fn tuned(&mut self, f: &mut dyn FnMut(&mut dyn piedmont_tune::Tuned)) { f(&mut *self.knobs.borrow_mut()) }
    fn put_far(&mut self, g: &Gpu, key: (u32, u32, u32), ground: &[Corner], photo: &TextureView, cover: &TextureView, trees: Option<&[Vec<Tree>; 4]>) { self.world.land(g, key, ground, [photo.clone(), cover.clone()], trees) }
    fn keep_far(&mut self, f: &dyn Fn((u32, u32, u32)) -> bool) { self.world.keep_far(f) }
    fn show_far(&mut self, g: &Gpu, s: &[((u32, u32, u32), [bool; 4], Vec<(u32, u32, u32)>)]) { self.world.show_far(g, s) }
    fn veil(&mut self, w: &std::collections::BTreeSet<(u32, u32)>) { self.world.veil(w) }
    /// What a card or its driver refuses here is not the end of the game: the usual renderer draws then.
    fn trace(&mut self, g: &Gpu, s: &Shot, seen: &Seen, _kept: &mut Option<Box<dyn std::any::Any>>, to: [&TextureView; 2], size: [u32; 2]) -> Result<(), String> { if let Some(e) = &self.poor { println!("rays: off: {e}"); return Err(e.clone()) } let r = careful(g, || self.follow(g, s, seen, to, size)).and_then(|r| r); if let Err(e) = &r { println!("rays: off, for {}{e}", if e.starts_with(pace::LATE) { "" } else { "the card refused a picture: " }) } r }
    fn small(&mut self, wide: Option<u32>, longest: f64) { self.small = (wide, longest) }
    fn real(&mut self) -> Vec<f64> { self.pace.took() }
    fn built(&self) -> bool { self.world.quiet() && !self.sows }
    fn took(&self) -> Option<[f64; 3]> { self.clock.now() }
    fn parts(&self) -> Vec<(&'static str, f64)> { self.clock.parts() }
    fn waits(&self) -> Option<String> { self.world.waits() }
    fn weight(&self) -> u64 { self.world.arena.weight()[0] + self.sum.as_ref().map_or(0, |s| s.0.size()) + self.does.even.weight() + self.world.rows.as_ref().map_or(0, Buffer::size) + self.world.structures() + self.grass.triangles * world::TRIANGLE }
    fn eyes(&self) -> f32 { self.eyes.open() }
    fn missing(&self) -> Option<String> { let [_, n, all] = self.world.bare; (n > 0).then(|| format!("no ray meets the ground or a tree at {n} of {all} places")) }
    fn say(&self) -> String {
        let [taken, used] = self.world.arena.weight().map(|b| b / 1_000_000);
        let lost = self.world.short().map_or("; 0 parts left over".into(), |s| format!("; {s}"));
        let [own, shared, room] = self.world.pictures;
        format!("rays: {}, {own} of {room} photographs and {shared} pieces that share one, {used} MB of corners in {taken}, the map {} of {} MB (all of it would take {}, of that {} of corners), about {} MB on the card in all, {} samples in each dot, ground and trees met at {} of {} places and put together again {} times for want of them, eyes {:.2} times as open as in a field, mean light of the picture {:.5} ({:.2} stops){}, {}{lost}", self.about(), self.world.takes() / 1_000_000, self.world.most() / 1_000_000, self.world.wants()[0] / 1_000_000, self.world.wants()[1] / 1_000_000, self.weight() / 1_000_000, self.gathered, self.world.bare[2] - self.world.bare[1], self.world.bare[2], self.world.bare[0], self.eyes.open(), self.eyes.sees.map_or(0.0, |s| s[1]), self.eyes.sees.map_or(0.0, |s| s[0]), self.floor.map_or(String::new(), |([r, g, b], n)| format!(", light on the ground {r:.4} {g:.4} {b:.4} over {n:.0} dots")), self.clock.now().map_or("the card has not told how long it takes".into(), |t| format!("tracing {:.1} ms, denoising {:.1} ms by the card's clock", t[0], t[1])))
    }
}
/// what a sum has in it, of the dots that have any
fn mean(g: &Gpu, sum: &Buffer) -> Option<([f32; 3], f32)> {
    let back = g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: floor"), size: sum.size(), usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
    let mut e = g.device.create_command_encoder(&Default::default());
    e.copy_buffer_to_buffer(sum, 0, &back, 0, sum.size());
    g.queue.submit([e.finish()]);
    back.slice(..).map_async(wgpu::MapMode::Read, |_| ());
    g.device.poll(wgpu::PollType::wait_indefinitely()).ok()?;
    let v = back.slice(..).get_mapped_range().ok()?;
    let (mut all, mut n) = ([0f64; 3], 0f64);
    for c in v.chunks_exact(16) { let c: [f32; 4] = std::array::from_fn(|i| f32::from_le_bytes([c[i * 4], c[i * 4 + 1], c[i * 4 + 2], c[i * 4 + 3]])); if c[3] > 0.0 { for i in 0..3 { all[i] += f64::from(c[i] / c[3]) } n += 1.0 } }
    (n > 0.0).then(|| (all.map(|a| (a / n) as f32), n as f32))
}
/// Runs what asks the card for room, and says whether it had none.
pub(crate) fn full<T>(d: &wgpu::Device, f: impl FnOnce() -> T) -> (T, bool) { let s = d.push_error_scope(wgpu::ErrorFilter::OutOfMemory); let v = f(); (v, pollster::block_on(s.pop()).is_some()) }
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
    fn follow(&mut self, g: &Gpu, s: &Shot, seen: &Seen, to: [&TextureView; 2], size: [u32; 2]) -> Result<(), String> {
        let (d, k) = (&g.device, *self.knobs.borrow());
        // (what the card took before says nothing of another setting)
        if self.set.replace(k).is_some_and(|was| was != k) { self.clock.forget() }
        let set = size.map(|v| ((v as f32 * k.get("scale")).round() as u32).max(1));
        let small = match self.small.0 { Some(w) if !s.still => [w, (w * size[1] / size[0].max(1)).max(1)], _ => set };
        // (a picture on its own takes the time it takes)
        let dots = |s: [u32; 2]| f64::from(s[0]) * f64::from(s[1]);
        let work = dots(small) * f64::from(k.get("rays")) * f64::from(1.0 + k.get("bounces"));
        if !s.still { self.pace.room(g, work, self.small.1)? }
        let from = Instant::now();
        let (reach, woods, rays, gathers) = (k.get("reach"), k.get("woods"), k.get("rays") as u32, k.get("gather") >= 0.5 && (s.still || self.does.has(g, 0)));
        self.size = [small, size];
        let sampler = |binding, s| Entry { binding, resource: Res::Sampler(s) };
        let mut frame = vec![Entry { binding: 0, resource: seen.frame.as_entire_binding() }, sampler(1, &seen.samplers[0]), sampler(2, &seen.samplers[1])];
        frame.extend((3..).zip(&seen.made[..5]).map(|(i, v)| see(i, v)));
        frame.extend((10..).zip(seen.clouds).map(|(i, v)| see(i, v)));
        frame.extend([Entry { binding: 14, resource: seen.lamps.as_entire_binding() }, Entry { binding: 15, resource: self.panes.buffer.as_entire_binding() }]);
        let frame = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("frame"), layout: &self.does.layouts[0], entries: &frame });
        let sheets: Vec<TextureView> = seen.flora.map_or_else(Vec::new, |f| (0..4).map(|i| f.2[i].create_view(&wgpu::TextureViewDescriptor { dimension: Some(if i == 3 { Dim::D2 } else { Dim::D2Array }), ..Default::default() })).collect());
        let (table, around) = seen.flora.map_or((&self.none.1, &self.none.4), |f| (f.0, f.1));
        let mut flora = vec![Entry { binding: 0, resource: table.as_entire_binding() }, sampler(1, around)];
        flora.extend((0..4).map(|i| see(2 + i as u32, sheets.get(i).unwrap_or(if i == 3 { &self.none.2 } else { &self.none.3 }))));
        flora.extend([see(6, seen.names[0]), see(7, seen.names[1])]);
        let flora = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("flora"), layout: &self.does.layouts[1], entries: &flora });
        // what stands where; what grows is planted on what stays, and stands with what moves
        let marks = self.clock.begin();
        self.world.arena.works.tick();
        // (a picture that gathers light stands still)
        let wind = (!gathers && !s.still).then_some(s.seconds);
        self.world.sways(k.get("wind") as usize);
        self.world.built(g, s.built);
        // (they are used to what the picture before was; one on its own waits for that)
        if s.still { let _ = d.poll(wgpu::PollType::wait_indefinitely()); }
        self.eyes.hear();
        self.eyes.used(&s.sky.light, if self.show > 0 { 0.0 } else { k.get("eyes") }, (!s.still).then_some(s.seconds));
        self.allow();
        let mut moved = self.world.stay(g, s.eye.eye, woods, s.still);
        self.plant(g, s, &frame, &flora);
        for _ in 0..3 { moved |= self.world.go(g, s.eye.eye, s.things, s.blocks, seen.fallen, if k.get("smoke") >= 0.5 { s.puffs } else { &[] }, &self.grass, s.sea, wind, k.get("sway") >= 0.5); if self.world.settled() { break } moved |= self.world.stay(g, s.eye.eye, woods, s.still) }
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
        let mut told = Told { size: small, before: 0, seed: 0, bounces: k.get("bounces") as u32, reach: if shown()[1] > 0 { 0.02 } else { reach }, mirrors: k.get("reflections"), spread: (2.0 * (s.eye.fov.to_radians() / 2.0).tan()) as f32 / if gathers { small[1] } else { size[1] } as f32, jitter: [0.0; 2], moving: self.world.movers, rays, was_clip: sight, was_eye: [0.0; 4], whole: size, smooth: k.get("denoise"), lights: k.get("lights") as u32, lens, panes: if self.panes.count > 0 { k.get("windows") as u32 } else { 0 }, beams: k.get("beams") as u32, first: 0, show: self.show, dry: [s.dry.len().min(DRY) as u32, 0, 0, 0], dry_at: [[0.0; 8]; DRY] };
        for (to, d) in told.dry_at.iter_mut().zip(s.dry) { to[..5].copy_from_slice(d) }
        // a sum needs its own buffer, and pictures of many the ones that are handed from one to the next
        if gathers {
            self.does.even.gone();
            if self.sum.as_ref().is_none_or(|b| b.1 != small) { self.sum = Some((d.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: gathered"), size: u64::from(small[0]) * u64::from(small[1]) * 16, usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false }), small, even::canvas(d, "far", small, SURFACE))); self.gathered = 0 }
        } else { self.sum = None; let other = self.does.even.fit(d, small, size);
            // (whoever is somewhere else at once, a new game or the next of several places, has seen nothing of it yet)
            let leapt = self.before.as_ref().is_some_and(|b| (0..3).map(|i| (b.1[i] - s.eye.eye[i]).powi(2)).sum::<f64>() > LEAP * LEAP);
            if other || leapt { self.before = None }
            self.row = if self.before.is_some() { (self.row + 1).min(99) } else { 0 } }
        let mark = |a: Option<u32>, b: Option<u32>| marks.as_ref().map(|query_set| wgpu::ComputePassTimestampWrites { query_set, beginning_of_pass_write_index: a, end_of_pass_write_index: b });
        let turn = self.seed as usize % 2;
        let mut raw = self.does.even.raw(turn);
        if let Some(s) = &self.sum { raw[3] = &s.2 }
        let far = raw[3].clone();
        let own = (self.scene(g, [&self.world.was, self.sum.as_ref().map_or(&self.idle, |s| &s.0)], raw), self.corners(g));
        let pipe = self.does.pipe(d, usize::from(!gathers)).clone();
        let rows = small[1].div_ceil(8);
        let bands = if s.still || small[0] <= trial::TINY { 1 } else { self.pace.bands(work).min(rows) };
        let trace = |e: &mut wgpu::CommandEncoder, marks, rows: u32| {
            let mut c = e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("rays"), timestamp_writes: marks });
            c.set_pipeline(&pipe);
            for (i, b) in [&frame, &flora, &own.0, &own.1].into_iter().enumerate() { c.set_bind_group(i as u32, b, &[]) }
            c.dispatch_workgroups(small[0].div_ceil(8), rows, 1);
        };
        let mut e = d.create_command_encoder(&Default::default());
        let mut ready = &self.none.2;
        // A submission for each round of rays that is gathered, and for each band of a picture that will take long: what takes too long
        // at once is taken for a card that hangs, and holds up all else that is drawn on the machine. One waits while another is drawn, and no more.
        let (rounds, mut sent) = (if gathers { rays } else { 1 }, VecDeque::new());
        for i in 0..rounds {
            self.seed = self.seed.wrapping_add(1);
            told.seed = self.seed;
            if gathers { told.before = self.gathered } else {
                told.before = self.row;
                told.jitter = even::within(self.seed);
                if let Some((clip, eye)) = &self.before { (told.was_clip, told.was_eye) = (*clip, [eye[0] as f32, eye[1] as f32, eye[2] as f32, 1.0]) }
            }
            let mut row = 0;
            while row < rows {
                let n = rows.div_ceil(bands).min(rows - row);
                told.first = row * 8;
                g.queue.write_buffer(&self.told, 0, bytes(&[told]));
                let (begins, ends) = (i == 0 && row == 0, i + 1 == rounds && row + n == rows);
                trace(&mut e, mark(begins.then_some(0), ends.then_some(1)).filter(|_| begins || ends), n);
                row += n;
                if gathers || row < rows {
                    sent.extend(g.queue.submit([std::mem::replace(&mut e, d.create_command_encoder(&Default::default())).finish()]));
                    if bands > 1 && sent.len() > 1 { if let Some(i) = sent.pop_front() { wait(g, i, from, self.small.1)? } }
                }
            }
            if gathers { self.gathered += 1 }
        }
        if !gathers {
            ready = self.does.even.run(d, &mut e, seen, &self.told, turn, told.smooth > 0.0, |i| mark(None, Some(2 + i)));
            self.gathered = rays;
        } else if marks.is_some() {
            // (nothing is evened out, and those marks have to be made all the same)
            for i in 2..clock::MARKS - 1 { drop(e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("none"), timestamp_writes: mark(None, Some(i)) })) }
        }
        let looks = self.eyes.look(d, &mut e, &self.told, self.sum.as_ref().map_or(&self.idle, |s| &s.0), ready);
        let b = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("show"), layout: &self.does.show.1, entries: &[Entry { binding: 0, resource: self.told.as_entire_binding() }, Entry { binding: 1, resource: self.sum.as_ref().map_or(&self.idle, |s| &s.0).as_entire_binding() }, see(2, ready), see(3, &far)] });
        {
            // (a Mac's clock says nothing at the end of a pass that draws, so in play the mark is at the end of the denoiser)
            let ends = marks.as_ref().filter(|_| gathers).map(|query_set| wgpu::RenderPassTimestampWrites { query_set, beginning_of_pass_write_index: None, end_of_pass_write_index: Some(clock::MARKS - 1) });
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("show"), timestamp_writes: ends, depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: to[1], depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(0.0), store: wgpu::StoreOp::Store }), stencil_ops: None }), color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: to[0], depth_slice: None, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store } })], ..Default::default() });
            r.set_pipeline(&self.does.show.0[usize::from(!gathers)]);
            r.set_bind_group(0, &b, &[]);
            r.draw(0..3, 0..1);
        }
        if marks.is_some() { self.clock.close(&mut e) }
        let i = g.queue.submit([e.finish()]);
        if looks { self.eyes.listen() }
        self.floor = if self.show & 4 > 0 && s.still { self.sum.as_ref().and_then(|s| mean(g, &s.0)) } else { None };
        if let Some(i) = i.filter(|_| !s.still) { self.pace.sent(g, i, from, work, dots(small) / dots(set)) }
        if marks.is_some() { self.clock.send() }
        self.before = Some((sight, s.eye.eye));
        if let Some(t) = self.clock.due().filter(|_| !s.still) { println!("rays: {t}; {}", self.about()) }
        Ok(())
    }
    /// what is traced, in a line
    fn about(&self) -> String {
        let (k, [small, whole], [still, near]) = (self.knobs.borrow(), self.size, self.world.count);
        let waits = self.world.waits().map_or(String::new(), |w| format!("; {w}"));
        format!("{} of {} dots wide, quality {}, {} paths of {} bounces, {still} places that stay (put together {} times, the last time {:.1} ms and {:.0} ms beside the pictures) and {near} that do not, {:.1} million triangles of the map and {:.1} of grass{waits}", small[0], whole[0], k.named().unwrap_or("of its own"), k.get("rays"), k.get("bounces"), self.world.times, self.world.took, self.world.beside, self.world.triangles as f64 / 1e6, self.grass.triangles as f64 / 1e6)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_small_card_gives_the_map_less() {
        let of = |gb: u64, much| super::share(Some(gb << 30), much, 1200 << 20).map(|b| b >> 20);
        assert!(of(16, 25.0) == Ok(2496) && of(16, 20.0) < of(16, 25.0));
        // (a small share is no reason to show next to nothing; a small card is one to say so)
        assert!(of(8, 25.0) == Ok(512) && of(4, 25.0) == Ok(512) && of(2, 80.0).unwrap_err().starts_with("too little memory"));
        assert_eq!(super::share(None, 25.0, 0), super::share(Some(4 << 30), 25.0, 0));
    }
    #[test]
    fn a_driver_that_falls_down_is_not_asked() {
        assert!(super::breaks("llvmpipe (LLVM 20.1.2, 128 bits)", "Mesa 25.2.8-0ubuntu0.24.04.5 (LLVM 20.1.2)").is_some());
        assert!(super::breaks("llvmpipe (LLVM 15.0.6, 128 bits)", "Mesa 25.0.7-2~bpo12+1 (LLVM 15.0.6)").is_none());
        assert!(super::breaks("AMD Radeon RX 7800 XT (RADV NAVI32)", "Mesa 25.2.8").is_none() && super::breaks("Apple M3", "").is_none());
    }
}
