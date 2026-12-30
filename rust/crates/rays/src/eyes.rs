//! Eyes that get used to where one is.
//!
//! The picture is exposed for open ground under this sky (`Sun::sky` of piedmont-view), and the usual renderer gives a wood so much light
//! that it can be seen by that. Here the light under a closed crown is what comes through: some per cent of the open sky's, as in a real
//! wood, and a film exposed for the field beside it shows that as black. Whoever stands there sees well, because eyes open. So the picture
//! is looked at after it is traced, and the film is exposed for what there is: only for darker than open ground would be, and not all of
//! the way, so that a wood stays darker than a field. In the open nothing changes.
use std::sync::{atomic::{AtomicU8, Ordering}, Arc};
use piedmont_render::Light;
use wgpu::{Buffer, BufferUsages, Device};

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
const TEXT: &str = "struct Told { size: vec2u, before: u32, seed: u32 }
@group(0) @binding(0) var<uniform> told: Told;
@group(0) @binding(1) var<storage, read> sum: array<vec4f>;
@group(0) @binding(2) var ready: texture_2d<f32>;
@group(0) @binding(3) var<storage, read_write> mean: array<atomic<u32>, 4>;
fn at(uv: vec2f, whole: vec2u) -> vec3f {
  if (whole.x > 1u) { return textureLoad(ready, vec2i(uv * vec2f(whole)), 0).rgb; }
  let p = min(vec2u(uv * vec2f(told.size)), told.size - 1u); let s = sum[p.y * told.size.x + p.x]; return s.rgb / max(s.a, 1.0);
}
@compute @workgroup_size(8, 8) fn look(@builtin(global_invocation_id) id: vec3u) {
  let whole = textureDimensions(ready); var c = vec3f(0);
  for (var i = 0u; i < 16u; i++) { c += min(at((vec2f(id.xy) + (vec2f(f32(i & 3u), f32(i >> 2u)) + 0.5) / 4.0) / 64.0, whole), vec3f(64.0)) / 16.0; }
  let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  // (in 4096ths of a stop, and of one)
  atomicAdd(&mean[0], u32((clamp(log2(max(l, 1e-6)), -13.0, 7.0) + 20.0) * 4096.0)); atomicAdd(&mean[1], 1u); atomicAdd(&mean[2], u32(l * 4096.0));
}";

pub struct Eyes { layout: wgpu::BindGroupLayout, pipe: wgpu::ComputePipeline, mean: Buffer, back: Buffer, state: Arc<AtomicU8>, /** the mean of the last picture that said, in stops, and its plain mean */ pub sees: Option<[f32; 2]>, /** how often as bright they have it now, in stops */ open: f32, /** the time of the last picture */ then: Option<f64> }
impl Eyes {
    pub fn new(d: &Device) -> Eyes {
        let layout = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("rays: eyes"), entries: &[crate::entry(0, crate::UNIFORM), crate::entry(1, crate::storage(true)), crate::entry(2, crate::picture(wgpu::TextureViewDimension::D2)), crate::entry(3, crate::storage(false))] });
        let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("rays: eyes"), source: wgpu::ShaderSource::Wgsl(TEXT.into()) });
        let whole = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("rays: eyes"), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let pipe = d.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: Some("rays: eyes"), layout: Some(&whole), module: &module, entry_point: Some("look"), compilation_options: Default::default(), cache: None });
        let buffer = |usage| d.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: eyes"), size: 16, usage: usage | BufferUsages::COPY_DST, mapped_at_creation: false });
        Eyes { layout, pipe, mean: buffer(BufferUsages::STORAGE | BufferUsages::COPY_SRC), back: buffer(BufferUsages::MAP_READ), state: Arc::default(), sees: None, open: 0.0, then: None }
    }
    /// Has a picture looked at, if the last one has answered. True: `listen` is to be called once it was sent. `ready`: the picture, or something of one dot if it is in `sum`
    pub fn look(&mut self, d: &Device, e: &mut wgpu::CommandEncoder, told: &Buffer, sum: &Buffer, ready: &wgpu::TextureView) -> bool {
        self.hear();
        if self.state.load(Ordering::Acquire) != 0 { return false }
        let b = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("rays: eyes"), layout: &self.layout, entries: &[wgpu::BindGroupEntry { binding: 0, resource: told.as_entire_binding() }, wgpu::BindGroupEntry { binding: 1, resource: sum.as_entire_binding() }, crate::see(2, ready), wgpu::BindGroupEntry { binding: 3, resource: self.mean.as_entire_binding() }] });
        e.clear_buffer(&self.mean, 0, None);
        {
            let mut c = e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("rays: eyes"), timestamp_writes: None });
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
    /// They get used to what they saw last. `much`: 0 not at all, 1 as eyes do; `now`: s, or none for a picture on its own, which nobody has waited for
    pub fn used(&mut self, l: &Light, much: f32, now: Option<f64>) {
        let want = self.sees.map_or(0.0, |s| wants(l, s[0])) * much;
        let share = match (now, self.then) { (Some(t), Some(was)) => { let dt = (t - was).clamp(0.0, 0.5); 1.0 - (-dt / if want > self.open { OPENS } else { SHUTS }).exp() } _ => 1.0 };
        self.then = now;
        self.open += (want - self.open) * share as f32;
    }
    /// how often as bright the film is to have it
    pub fn open(&self) -> f32 { self.open.exp2() }
}
/// The light on open level ground, as `path.wgsl` has it: the sun's, and the sky's, of which there is less by day than `from_sky` says
fn around(l: &Light) -> f32 {
    let lum = |c: [f32; 4]| 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    let (night, shut) = (1.0 - l.sun_dir[3], 1.0 - (l.zenith[3] * 4.0).clamp(0.0, 1.0));
    lum(l.sun) * l.lamp[1].max(0.0) + lum(l.sky) * (0.4 + 0.9 * night.max(shut))
}
/// How many stops brighter a picture is to be whose mean is `sees`
fn wants(l: &Light, sees: f32) -> f32 { (((around(l) * GROUND * BEARS).max(1e-6).log2() - sees) * SHARE).clamp(0.0, MOST.log2()) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn eyes_open_in_a_wood_and_not_in_a_field() {
        let l = Light { lamp: [0.6, 0.8, 0.0, 0.0], sun: [3.0, 3.0, 3.0, 0.0], sun_dir: [0.6, 0.8, 0.0, 1.0], sky: [1.0; 4], zenith: [0.0, 0.0, 0.0, 0.25], ..Default::default() };
        let field = (around(&l) * GROUND).log2();
        assert_eq!(wants(&l, field), 0.0);
        assert_eq!(wants(&l, field + 3.0), 0.0);
        // a wood with a thirtieth of the light is brighter for it, and darker than the field still
        let wood = wants(&l, field - 5.0);
        assert!(wood > 2.0 && wood < 4.0, "{wood}");
        // and no cave is as bright as day
        assert_eq!(wants(&l, -20.0), MOST.log2());
    }
}
