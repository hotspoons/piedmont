//! What goes to the card together with every whole: a small program that has the whole bound, and looks for ground and trees in it.
//!
//! It has to be bound there. On Metal nobody but us says which pieces are to be in the card's memory while a whole is put together
//! out of them. wgpu 31.0.1 says so for a submission that binds a whole, and for pieces that are built in it, and not for one that
//! only builds a whole (`set_acceleration_structure_dependencies` of wgpu-core looks at `blas_s_built` and at `BindTlas`). What is
//! not there is then missing from the whole until the next one: all the ground and every tree, at random, for as long as one stands still.
//!
//! And it looks: a short ray through a known triangle of each piece of ground, and through one of the bark of some trees of each kind. If one
//! meets nothing, the whole is put together again (`world.rs`), whatever the reason was.
use std::{sync::{atomic::{AtomicU8, Ordering}, Arc}, time::{Duration, Instant}};
use wgpu::{util::DeviceExt, Buffer, BufferUsages, Device};

const TEXT: &str = "enable wgpu_ray_query;
@group(0) @binding(0) var all: acceleration_structure;
@group(0) @binding(1) var<storage, read> over: array<array<vec4f, 2>>;
@group(0) @binding(2) var<storage, read_write> met: array<u32>;
@compute @workgroup_size(64) fn look(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&over)) { return; }
  var q: ray_query; rayQueryInitialize(&q, all, RayDesc(RAY_FLAG_FORCE_OPAQUE | RAY_FLAG_TERMINATE_ON_FIRST_HIT, u32(over[id.x][0].w), 0.0, 1.0, over[id.x][0].xyz, over[id.x][1].xyz));
  while (rayQueryProceed(&q)) {}
  met[id.x] = select(1u, 2u, rayQueryGetCommittedIntersection(&q).kind == RAY_QUERY_INTERSECTION_NONE);
}";
/// how many places are looked at, at most
pub const PLACES: usize = 1024;
/// from where, for whom (the mask), and how far
pub type Look = [[f32; 4]; 2];

#[derive(Clone)]
pub struct Sees { layout: wgpu::BindGroupLayout, pipe: wgpu::ComputePipeline }
/// A question that is on its way: 0 nobody has answered, 1 it is there, 2 nobody will.
pub struct Asked { back: Buffer, pub places: usize, state: Arc<AtomicU8> }
impl Sees {
    pub fn new(d: &Device) -> Sees {
        let layout = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("rays: sees"), entries: &[crate::entry(0, wgpu::BindingType::AccelerationStructure { vertex_return: false }), crate::entry(1, crate::storage(true)), crate::entry(2, crate::storage(false))] });
        let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("rays: sees"), source: wgpu::ShaderSource::Wgsl(TEXT.into()) });
        let whole = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("rays: sees"), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let pipe = d.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: Some("rays: sees"), layout: Some(&whole), module: &module, entry_point: Some("look"), compilation_options: Default::default(), cache: None });
        Sees { layout, pipe }
    }
    /// Looks into a whole that `e` has just put together. `at`: what has to be there; with none it is only bound.
    pub fn look(&self, d: &Device, e: &mut wgpu::CommandEncoder, whole: &wgpu::Tlas, at: &[Look]) -> Option<Asked> {
        let over: Vec<Look> = if at.is_empty() { vec![[[0.0; 4], [0.0, 1.0, 0.0, 0.0]]] } else { at.iter().take(PLACES).copied().collect() };
        let size = over.len() as u64 * 4;
        let over = d.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("rays: over"), contents: crate::bytes(&over), usage: BufferUsages::STORAGE });
        let met = d.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: met"), size, usage: BufferUsages::STORAGE | BufferUsages::COPY_SRC, mapped_at_creation: false });
        let b = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("rays: sees"), layout: &self.layout, entries: &[wgpu::BindGroupEntry { binding: 0, resource: whole.as_binding() }, wgpu::BindGroupEntry { binding: 1, resource: over.as_entire_binding() }, wgpu::BindGroupEntry { binding: 2, resource: met.as_entire_binding() }] });
        {
            let mut c = e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("rays: sees"), timestamp_writes: None });
            c.set_pipeline(&self.pipe);
            c.set_bind_group(0, &b, &[]);
            c.dispatch_workgroups((size / 4).div_ceil(64) as u32, 1, 1);
        }
        if at.is_empty() { return None }
        let back = d.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: seen"), size, usage: BufferUsages::MAP_READ | BufferUsages::COPY_DST, mapped_at_creation: false });
        e.copy_buffer_to_buffer(&met, 0, &back, 0, size);
        Some(Asked { back, places: (size / 4) as usize, state: Arc::default() })
    }
}
impl Asked {
    /// after it was sent
    pub fn listen(&self) { let s = self.state.clone(); self.back.slice(..).map_async(wgpu::MapMode::Read, move |r| s.store(if r.is_ok() { 1 } else { 2 }, Ordering::Release)) }
    /// at how many places there was nothing; none: not known yet
    pub fn answer(&self) -> Option<usize> {
        match self.state.load(Ordering::Acquire) {
            0 => None,
            1 => Some(self.back.slice(..).get_mapped_range().map_or(0, |v| v.chunks_exact(4).filter(|c| c[0] != 1).count())),
            _ => Some(0),
        }
    }
    /// The same, and stands still for it. The card is asked again and again rather than waited for: another thread may have something to send meanwhile.
    pub fn wait(&self, d: &Device) -> usize {
        let from = Instant::now();
        loop {
            let _ = d.poll(wgpu::PollType::Poll);
            if let Some(n) = self.answer() { return n }
            if from.elapsed() > Duration::from_secs(20) { println!("rays: the card did not say within 20 s whether the ground is there"); return 0 }
            std::thread::sleep(Duration::from_millis(1));
        }
    }
}
