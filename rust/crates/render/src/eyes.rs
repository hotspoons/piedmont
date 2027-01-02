//! Eyes that get used to where one is.
//!
//! The picture is exposed for open ground under this sky. A tunnel or a closed room is darker than that, and whoever is
//! there sees after a moment, because eyes open. Coming back into the light, they close again. The picture is looked at
//! after it is drawn, before it is developed: 64 by 64 places, each a mean of some dots. Only for darker than open ground
//! would be, and not all of the way, so a tunnel stays a tunnel. In the open nothing changes: a sky that fills the view
//! is brighter than the ground, and closing for that would darken every road. Closing is quicker than opening. A still
//! picture does not wait.
use crate::Light;
use std::sync::{atomic::{AtomicU8, Ordering}, Arc};
use wgpu::{Buffer, BufferUsages, Device, TextureView};

/// what open ground sends back of the light on it, about
const GROUND: f32 = 0.12;
/// So much darker than open ground a picture may be before eyes open at all: a street has shadows too
const BEARS: f32 = 0.45;
/// how much of a difference (in stops) eyes make up for, and how often as bright they make it at most
const SHARE: f32 = 0.7;
const MOST: f32 = 12.0;
/// s until most of it is done: into the dark, and out of it
const OPENS: f64 = 1.1;
const SHUTS: f64 = 0.4;
/// The mean brightness of the picture, each step of a stop as much as another, out of 64 by 64 places in it, each a mean of some dots, so that a noisy picture is no darker
/// than a clean one; and the plain mean.
const TEXT: &str = "@group(0) @binding(0) var ready: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> mean: array<atomic<u32>, 4>;
fn at(uv: vec2f) -> vec3f {
  let whole = textureDimensions(ready);
  return textureLoad(ready, vec2i(min(vec2u(uv * vec2f(whole)), whole - 1u)), 0).rgb;
}
@compute @workgroup_size(8, 8) fn look(@builtin(global_invocation_id) id: vec3u) {
  var c = vec3f(0);
  for (var i = 0u; i < 16u; i++) { c += min(at((vec2f(id.xy) + (vec2f(f32(i & 3u), f32(i >> 2u)) + 0.5) / 4.0) / 64.0), vec3f(64.0)) / 16.0; }
  let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  // (in 4096ths of a stop, and of one)
  atomicAdd(&mean[0], u32((clamp(log2(max(l, 1e-6)), -13.0, 7.0) + 20.0) * 4096.0)); atomicAdd(&mean[1], 1u); atomicAdd(&mean[2], u32(l * 4096.0));
}";

pub struct Eyes { layout: wgpu::BindGroupLayout, pipe: wgpu::ComputePipeline, mean: Buffer, back: Buffer, state: Arc<AtomicU8>, /** the mean of the last picture that said, in stops, and its plain mean */ pub sees: Option<[f32; 2]>, /** how often as bright they have it now, in stops */ open: f32, /** the time of the last picture */ then: Option<f64> }
impl Eyes {
    pub fn new(d: &Device) -> Eyes {
        let entry = |binding, ty| wgpu::BindGroupLayoutEntry { binding, visibility: wgpu::ShaderStages::COMPUTE, ty, count: None };
        let layout = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("eyes"), entries: &[
            entry(0, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: false }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }),
            entry(1, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, has_dynamic_offset: false, min_binding_size: None }),
        ] });
        let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("eyes"), source: wgpu::ShaderSource::Wgsl(TEXT.into()) });
        let whole = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("eyes"), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let pipe = d.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: Some("eyes"), layout: Some(&whole), module: &module, entry_point: Some("look"), compilation_options: Default::default(), cache: None });
        let buffer = |usage| d.create_buffer(&wgpu::BufferDescriptor { label: Some("eyes"), size: 16, usage: usage | BufferUsages::COPY_DST, mapped_at_creation: false });
        Eyes { layout, pipe, mean: buffer(BufferUsages::STORAGE | BufferUsages::COPY_SRC), back: buffer(BufferUsages::MAP_READ), state: Arc::default(), sees: None, open: 0.0, then: None }
    }
    /// Has a picture looked at, if the last one has answered. True: `listen` is to be called once it was sent. `ready`: the light of the picture, before it is developed
    pub fn look(&mut self, d: &Device, e: &mut wgpu::CommandEncoder, ready: &TextureView) -> bool {
        self.hear();
        if self.state.load(Ordering::Acquire) != 0 { return false }
        let b = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("eyes"), layout: &self.layout, entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(ready) },
            wgpu::BindGroupEntry { binding: 1, resource: self.mean.as_entire_binding() },
        ] });
        e.clear_buffer(&self.mean, 0, None);
        {
            let mut c = e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("eyes"), timestamp_writes: None });
            c.set_pipeline(&self.pipe);
            c.set_bind_group(0, &b, &[]);
            c.dispatch_workgroups(8, 8, 1);
        }
        e.copy_buffer_to_buffer(&self.mean, 0, &self.back, 0, 16);
        true
    }
    /// 1: on its way, 2: there, 3: never
    pub fn listen(&self) { self.state.store(1, Ordering::Release); let s = self.state.clone(); self.back.slice(..).map_async(wgpu::MapMode::Read, move |r| s.store(if r.is_ok() { 2 } else { 3 }, Ordering::Release)) }
    pub fn hear(&mut self) {
        if self.state.load(Ordering::Acquire) != 2 { return }
        if let Ok(v) = self.back.slice(..).get_mapped_range() {
            let [sum, n, all] = [0, 4, 8].map(|i| u32::from_le_bytes([v[i], v[i + 1], v[i + 2], v[i + 3]]));
            if n > 0 { self.sees = Some([(f64::from(sum) / f64::from(n) / 4096.0) as f32 - 20.0, (f64::from(all) / f64::from(n) / 4096.0) as f32]) }
        }
        self.back.unmap();
        self.state.store(0, Ordering::Release);
    }
    /// They get used to what they saw last. `now`: s, or none for a picture on its own, which nobody has waited for
    pub fn used(&mut self, l: &Light, now: Option<f64>) {
        let want = self.sees.map_or(0.0, |s| wants(l, s[0]));
        let share = match (now, self.then) { (Some(t), Some(was)) => { let dt = (t - was).clamp(0.0, 0.5); 1.0 - (-dt / if want > self.open { OPENS } else { SHUTS }).exp() } _ => 1.0 };
        self.then = now;
        self.open += (want - self.open) * share as f32;
    }
    /// how often as bright the film is to have it
    pub fn open(&self) -> f32 { self.open.exp2() }
}
/// The light on open level ground: the sun's, and the sky's
fn around(l: &Light) -> f32 {
    let lum = |c: [f32; 4]| 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    let (night, shut) = (1.0 - l.sun_dir[3], 1.0 - (l.zenith[3] * 4.0).clamp(0.0, 1.0));
    lum(l.sun) * l.lamp[1].max(0.0) + lum(l.sky) * (0.4 + 0.9 * night.max(shut))
}
/// How many stops brighter a picture is to be whose mean is `sees`. Darker than open ground opens; the open stays as it is.
fn wants(l: &Light, sees: f32) -> f32 { (((around(l) * GROUND * BEARS).max(1e-6).log2() - sees) * SHARE).clamp(0.0, MOST.log2()) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn eyes_open_in_the_dark_and_not_in_a_field() {
        let l = Light { lamp: [0.6, 0.8, 0.0, 0.0], sun: [3.0, 3.0, 3.0, 0.0], sun_dir: [0.6, 0.8, 0.0, 1.0], sky: [1.0; 4], zenith: [0.0, 0.0, 0.0, 0.25], ..Default::default() };
        let field = (around(&l) * GROUND).log2();
        assert_eq!(wants(&l, field), 0.0);
        assert_eq!(wants(&l, field + 3.0), 0.0);
        let tunnel = wants(&l, field - 5.0);
        assert!(tunnel > 2.0 && tunnel < 4.0, "{tunnel}");
        assert_eq!(wants(&l, -20.0), MOST.log2());
    }
}
