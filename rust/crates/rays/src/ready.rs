//! The programs, which take a while to be made: seconds on a card, and the first time perhaps much longer. `prepare` makes
//! them beside the game, which goes on by the usual renderer meanwhile, and keeps what the driver made of them for the next
//! time where a driver gives it (Vulkan; Apple's and Microsoft's keep such things by themselves).
use crate::{arena::{chunks, TOLD_AT}, entry, even::{self, Even, LIGHT, SURFACE}, picture, storage, storage_picture, photos, text, SAMPLER, UNIFORM};
use crate::{able, Knobs, Rays};
use piedmont_render::{way, Corner, Eye, Gpu, Light, Photo, Piece, Scene, Shot, Sky, Stuff, Weather, COLOR, DEPTH, HDR, SAMPLES};
use std::{cell::{OnceCell, RefCell}, num::NonZeroU32, path::{Path, PathBuf}, rc::Rc, sync::{mpsc::{channel, Receiver, TryRecvError}, Arc}, time::{Duration, Instant}};
use wgpu::{BindGroupLayoutEntry, BindingType, ComputePipeline, Device, ShaderStages, TextureViewDimension as Dim};

/// what follows light and gathers it, what does so for one picture of many, what plants, and what asks windows for their light
const NAMES: [(&str, &[&str]); 4] = [("trace", text::TRACE), ("play", text::TRACE), ("plant", text::PLANT), ("glow", text::GLOW)];
pub struct Programs { /** each is made when it is first asked for, if it is not there */ pipes: [OnceCell<ComputePipeline>; 4], /** one that is being made beside the game */ later: RefCell<Option<(usize, Receiver<ComputePipeline>)>>, whole: wgpu::PipelineLayout, pub(crate) even: Even, pub(crate) show: ([wgpu::RenderPipeline; 2], wgpu::BindGroupLayout), pub(crate) layouts: [wgpu::BindGroupLayout; 4], kept: Option<(wgpu::PipelineCache, PathBuf)> }
fn make(d: &Device, whole: &wgpu::PipelineLayout, cache: Option<&wgpu::PipelineCache>, i: usize) -> ComputePipeline {
    let (name, own) = NAMES[i];
    let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(name), source: wgpu::ShaderSource::Wgsl(text::program(own, chunks(d), photos(d)).unwrap_or_else(|e| panic!("{e}")).into()) });
    d.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: Some(name), layout: Some(whole), module: &module, entry_point: Some(name), compilation_options: Default::default(), cache })
}
impl Programs {
    /// `folder`: where the driver's own work is kept from one time to the next
    pub fn new(g: &Gpu, folder: Option<&Path>) -> Programs {
        let d = &g.device;
        let layout = |entries: &[BindGroupLayoutEntry]| d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("rays"), entries });
        let mut frame = vec![entry(0, UNIFORM), entry(1, SAMPLER), entry(2, SAMPLER)];
        frame.extend([3, 4, 5, 6, 7, 10, 11, 12, 13].map(|i| entry(i, picture(Dim::D2))));
        frame.extend([entry(14, storage(true)), entry(15, storage(true))]);
        let flora = [entry(0, UNIFORM), entry(1, SAMPLER), entry(2, picture(Dim::D2Array)), entry(3, picture(Dim::D2Array)), entry(4, picture(Dim::D2Array)), entry(5, picture(Dim::D2)), entry(6, picture(Dim::D2)), entry(7, picture(Dim::D2))];
        let whole = BindingType::AccelerationStructure { vertex_return: false };
        let scene = [entry(0, whole), entry(1, storage(true)), entry(2, storage(true)), entry(3, storage(false)), BindGroupLayoutEntry { count: NonZeroU32::new(photos(d)), ..entry(4, picture(Dim::D2)) }, entry(5, whole), entry(6, storage_picture(LIGHT)), entry(7, storage_picture(LIGHT)), entry(8, storage_picture(LIGHT)), entry(9, storage_picture(SURFACE))];
        // (a group with an array in it may have no uniform buffer)
        let chunks: Vec<_> = (0..chunks(d) as u32).map(|i| entry(i, storage(true))).chain([entry(TOLD_AT, UNIFORM)]).collect();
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
        let kept = folder.filter(|_| d.features().contains(wgpu::Features::PIPELINE_CACHE)).and_then(|f| Some(f.join(wgpu::util::pipeline_cache_key(&g.adapter.get_info())?))).map(|f| {
            let data = std::fs::read(&f).ok();
            // SAFETY: the file is what `get_data` gave of this driver, by its name; wgpu looks at its head, and with `fallback` begins anew if that is another's
            (unsafe { d.create_pipeline_cache(&wgpu::PipelineCacheDescriptor { label: Some("rays"), data: data.as_deref(), fallback: true }) }, f)
        });
        Programs { pipes: Default::default(), later: RefCell::new(None), whole, even: Even::new(g), show: (show, seen), layouts, kept }
    }
    pub(crate) fn pipe(&self, d: &Device, i: usize) -> &ComputePipeline { self.pipes[i].get_or_init(|| make(d, &self.whole, self.kept.as_ref().map(|k| &k.0), i)) }
    /// Is this one there? If not it is made beside the game, and will be.
    pub(crate) fn has(&self, g: &Gpu, i: usize) -> bool {
        if self.pipes[i].get().is_some() { return true }
        let mut later = self.later.borrow_mut();
        if let Some((k, hear)) = &*later {
            match hear.try_recv() { Ok(p) => { let _ = self.pipes[*k].set(p); *later = None; self.keep() } Err(TryRecvError::Empty) => {} Err(TryRecvError::Disconnected) => return true }
            return self.pipes[i].get().is_some()
        }
        let (tell, hear) = channel();
        let (d, whole, cache) = (g.device.clone(), self.whole.clone(), self.kept.as_ref().map(|k| k.0.clone()));
        std::thread::spawn(move || { let _ = tell.send(make(&d, &whole, cache.as_ref(), i)); });
        *later = Some((i, hear));
        false
    }
    /// writes down what the driver made
    fn keep(&self) {
        let Some((data, f)) = self.kept.as_ref().and_then(|(c, f)| Some((c.get_data()?, f))) else { return };
        // (whole or not at all: half of one would be read the next time)
        let part = f.with_extension("part");
        let done = f.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|()| std::fs::write(&part, data)).and_then(|()| std::fs::rename(&part, f));
        if let Err(e) = done { println!("rays: what the driver made is not kept: {e}") }
    }
}
/// Programs that are being made
pub struct Preparing { from: Instant, hear: Receiver<Result<Programs, String>> }
impl Preparing {
    /// s since it began
    pub fn secs(&self) -> f64 { self.from.elapsed().as_secs_f64() }
    /// none: not yet
    pub fn done(&self) -> Option<Result<Programs, String>> { match self.hear.try_recv() { Ok(r) => Some(r), Err(TryRecvError::Empty) => None, Err(TryRecvError::Disconnected) => Some(Err("their programs could not be made".into())) } }
}
/// Some drivers make a program only when it is first used, and all else that is asked of the same device waits meanwhile, for minutes
/// if it comes to that. So the first use is not the game's: a second device draws a lawn that nobody sees, and what the driver made for
/// it is kept, by the driver or in `folder`. If there is no second device the game's own finds out (`trial.rs`).
fn used(g: &Gpu, folder: Option<&Path>, gathers: bool) -> Result<(), String> {
    // `PIEDMONT_RAYS_MAKES=<s>`: a driver that takes that much longer over it, pretended
    if let Some(s) = std::env::var("PIEDMONT_RAYS_MAKES").ok().and_then(|s| s.parse().ok()) { std::thread::sleep(Duration::from_secs_f64(s)) }
    let (features, limits) = able(&g.adapter)?;
    // SAFETY: as in `Gpu::open_with`: only for a player who asked for ray tracing
    let what = wgpu::DeviceDescriptor { label: Some("rays: first use"), required_features: features, required_limits: limits, experimental_features: unsafe { wgpu::ExperimentalFeatures::enabled() }, ..Default::default() };
    let (device, queue) = pollster::block_on(g.adapter.request_device(&what)).map_err(|e| e.to_string())?;
    let g = Gpu { instance: g.instance.clone(), adapter: g.adapter.clone(), device, queue };
    crate::careful(&g, || {
        let mut knobs = Knobs::default();
        let _ = knobs.preset("low");
        let (knobs, stuff, does) = (Rc::new(RefCell::new(knobs)), Stuff { shapes: Arc::default(), ..Default::default() }, Programs::new(&g, folder));
        let mut s = Scene::new(&g, COLOR, &stuff);
        s.tracer = Some(Box::new(Rays::new(&g, &stuff.shapes, knobs.clone(), Some(does)).with(Some(64 << 30))));
        let ground = [[-20.0, -20.0], [20.0, -20.0], [-20.0, 20.0], [20.0, 20.0]].map(|[x, z]| Corner { at: [x, 0.0, z], n: way([0.0, 1.0, 0.0]), uv: [x / 40.0 + 0.5, z / 40.0 + 0.5] }).into();
        s.put(&g, (0, 0), &Piece { ground, idx: vec![0, 2, 1, 1, 2, 3], photo: Some(Photo::default()), ..Default::default() });
        let light = Light { lamp: [0.6, 0.8, 0.0, 0.0], sun: [3.0, 3.0, 3.0, 0.0], sun_dir: [0.6, 0.8, 0.0, 1.0], haze: [0.0, 100.0, 0.0, 0.0], film: [1.0; 4], grade: [0.0, 1.0, 1.0, 0.0], tint: [1.0; 4], rule: [0.07, 0.5, 1.0, 1.0], ..Default::default() };
        let sky = Sky { light, table: Arc::new((0..48 * 32).flat_map(|_| [0.2, 0.4, 0.9]).collect()), stamp: 1, night: None };
        let (size, eye) = ([32, 32], Eye { eye: [0.0, 4.0, 12.0], at: [0.0, 1.0, 0.0], up: [0.0, 1.0, 0.0], fov: 50.0 });
        let to = g.canvas(size).create_view(&Default::default());
        for sum in [false, true] {
            if sum && !gathers { continue }
            let _ = knobs.borrow_mut().set("gather", f32::from(u8::from(sum)));
            s.draw(&g, &Shot { eye, sky: &sky, clouds: None, weather: Weather::default(), still: false, blocks: &[], things: &[], puffs: &[], veils: &[], built: (0, &[]), lamps: &[], own: (0, 0.0), rects: &[], letters: None, seconds: 0.0, sea: None, swell: &Default::default(), dry: &[], holes: None, lines: &[], ground: &|_, _| Some(0.0) }, &to, size);
            let _ = g.device.poll(wgpu::PollType::wait_indefinitely());
        }
        s.refused.clone().map_or(Ok(()), Err)
    }).and_then(|r| r)
}
/// Makes all that a game needs while it goes on. `gathers`: for a still picture as well
pub fn prepare(g: &Gpu, folder: Option<PathBuf>, gathers: bool) -> Preparing {
    let (tell, hear) = channel();
    let g = Gpu { instance: g.instance.clone(), adapter: g.adapter.clone(), device: g.device.clone(), queue: g.queue.clone() };
    std::thread::spawn(move || {
        let from = Instant::now();
        match used(&g, folder.as_deref(), gathers) { Ok(()) => println!("rays: the driver had made their programs after {:.1} s, beside the game", from.elapsed().as_secs_f64()), Err(e) => println!("rays: not used beside the game first: {e}") }
        let made = crate::careful(&g, || {
            let p = Programs::new(&g, folder.as_deref());
            for i in if gathers { 0..4 } else { 1..4 } { p.pipe(&g.device, i); }
            p
        });
        if let Ok(p) = &made { p.keep() }
        let _ = tell.send(made);
    });
    Preparing { from: Instant::now(), hear }
}
