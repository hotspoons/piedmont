//! From a few paths to a dot to a picture: the passes of denoise.wgsl, and the pictures they hand to each other. Each is
//! there twice where the next picture wants to know what was in this one.
use crate::{entry, picture, see, storage_picture, text, SAMPLER, UNIFORM};
use piedmont_render::{Gpu, Seen};
use wgpu::{BindGroupEntry as Entry, BindingResource as Res, BindingType, TextureFormat as Format, TextureView, TextureViewDimension as Dim};

/// how many wider and wider looks about there are
const LOOKS: usize = 5;
const PASSES: [&str; 4] = ["gather", "smooth_", "bring_", "settle"];
pub struct Even { layouts: [wgpu::BindGroupLayout; 2], pipes: Vec<wgpu::ComputePipeline>, turns: Vec<wgpu::Buffer>, /** for what a pass does not read or write */ none: (TextureView, TextureView, [TextureView; 3]), has: Option<Has> }
/// what one size of picture needs. The pairs: the last picture's and this one's, whose turn is whose by `Even::which`
struct Has { sizes: [[u32; 2]; 2], raw: [TextureView; 3], surface: [TextureView; 2], light: [TextureView; 2], mirror: [TextureView; 2], sums: [TextureView; 2], work: [[TextureView; 2]; 2], lit: TextureView, whole: [TextureView; 2] }
pub fn canvas(d: &wgpu::Device, label: &str, [width, height]: [u32; 2], format: Format) -> TextureView { d.create_texture(&wgpu::TextureDescriptor { label: Some(label), size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 }, mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format, usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::STORAGE_BINDING, view_formats: &[], texture_binding_view_dimension: None }).create_view(&Default::default()) }
pub const LIGHT: Format = Format::Rgba16Float;
pub const WHOLE: BindingType = BindingType::Texture { sample_type: wgpu::TextureSampleType::Uint, view_dimension: Dim::D2, multisampled: false };
pub const SURFACE: Format = Format::Rgba32Uint;
impl Even {
    pub fn new(g: &Gpu) -> Even {
        let d = &g.device;
        let mut entries = vec![entry(0, UNIFORM), entry(1, UNIFORM)];
        entries.extend((2..8).map(|i| entry(i, picture(Dim::D2))));
        entries.extend([entry(8, WHOLE), entry(9, WHOLE)]);
        entries.extend((10..13).map(|i| entry(i, storage_picture(LIGHT))));
        // (of what every program reads only what the haze asks for: a stage may see sixteen pictures and no more)
        let frame = [entry(0, UNIFORM), entry(1, SAMPLER), entry(2, SAMPLER), entry(11, picture(Dim::D2)), entry(12, picture(Dim::D2))];
        let layouts = [&frame[..], &entries].map(|entries| d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("denoise"), entries }));
        let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("denoise"), source: wgpu::ShaderSource::Wgsl(text::program(text::DENOISE, 1, 1).unwrap_or_else(|e| panic!("{e}")).replace("const TRY = 0u", &format!("const TRY = {}u", std::env::var("PIEDMONT_RAYS_TRY").ok().and_then(|v| v.parse::<u32>().ok()).unwrap_or(0))).into()) });
        let all = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("denoise"), bind_group_layouts: &layouts.each_ref().map(Some), immediate_size: 0 });
        let pipes = PASSES.map(|p| d.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: Some(p), layout: Some(&all), module: &module, entry_point: Some(p), compilation_options: Default::default(), cache: None })).into();
        let turns = (0..LOOKS).map(|i| { let b = d.create_buffer(&wgpu::BufferDescriptor { label: Some("denoise: step"), size: 16, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }); g.queue.write_buffer(&b, 0, crate::bytes(&[1u32 << i, 0, 0, 0])); b }).collect();
        let dot = |f| canvas(d, "none", [1, 1], f);
        Even { layouts, pipes, turns, none: (dot(LIGHT), dot(SURFACE), [(); 3].map(|()| dot(LIGHT))), has: None }
    }
    /// Makes room for pictures of `small` traced dots and `whole` shown ones. True: what was before is gone.
    pub fn fit(&mut self, d: &wgpu::Device, small: [u32; 2], whole: [u32; 2]) -> bool {
        if self.has.as_ref().is_some_and(|h| h.sizes == [small, whole]) { return false }
        let light = |l| canvas(d, l, small, LIGHT);
        let two = |l| [light(l), light(l)];
        self.has = Some(Has { sizes: [small, whole], raw: [light("plain"), light("soft"), light("shiny")], surface: [(); 2].map(|()| canvas(d, "surface", small, SURFACE)), light: two("light"), mirror: two("mirror"), sums: two("sums"), work: [two("work"), two("work")], lit: light("lit"), whole: [(); 2].map(|()| canvas(d, "whole", whole, LIGHT)) });
        true
    }
    pub fn gone(&mut self) { self.has = None }
    pub fn weight(&self) -> u64 { self.has.as_ref().map_or(0, |h| { let [small, whole] = h.sizes.map(|s| u64::from(s[0]) * u64::from(s[1])); small * (14 * 8 + 2 * 16) + whole * 16 }) }
    /// what the tracer writes for the picture whose turn it is: plain, soft and mirrored light, and the surface
    pub fn raw(&self, turn: usize) -> [&TextureView; 4] { match &self.has { Some(h) => [&h.raw[0], &h.raw[1], &h.raw[2], &h.surface[turn]], None => self.none() } }
    pub fn none(&self) -> [&TextureView; 4] { let n = &self.none; [&n.2[0], &n.2[1], &n.2[2], &n.1] }
    /// All passes for the picture whose turn it is; gives what it became. `looks`: whether neighbours are asked.
    pub fn run<'a>(&self, d: &wgpu::Device, e: &mut wgpu::CommandEncoder, seen: &Seen, told: &wgpu::Buffer, turn: usize, looks: bool, ends: impl Fn(u32) -> Option<wgpu::ComputePassTimestampWrites<'a>>) -> &TextureView {
        let h = self.has.as_ref().unwrap();
        let (now, old, none) = (turn, 1 - turn, &self.none.0);
        let sampler = |binding, s| Entry { binding, resource: Res::Sampler(s) };
        let frame = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("denoise"), layout: &self.layouts[0], entries: &[Entry { binding: 0, resource: seen.frame.as_entire_binding() }, sampler(1, &seen.samplers[0]), sampler(2, &seen.samplers[1]), see(11, seen.clouds[1]), see(12, seen.clouds[2])] });
        // (each in a pass of its own, as a card only says when a pass ends)
        let mut begin = |i: usize| { let mut c = e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some(PASSES[i]), timestamp_writes: ends(i as u32) }).forget_lifetime(); c.set_bind_group(0, &frame, &[]); c };
        let pass = |c: &mut wgpu::ComputePass, pipe: usize, look: usize, reads: [&TextureView; 6], writes: [Option<&TextureView>; 3], size: [u32; 2]| {
            let mut v = vec![Entry { binding: 0, resource: told.as_entire_binding() }, Entry { binding: 1, resource: self.turns[look].as_entire_binding() }];
            v.extend((2..).zip(reads).map(|(i, t)| see(i, t)));
            // (the first pass looks at the picture before, and the rest only at this one)
            v.extend([see(8, &h.surface[now]), see(9, &h.surface[old])]);
            v.extend((10..).zip(writes).zip(&self.none.2).map(|((i, w), n)| see(i, w.unwrap_or(n))));
            let b = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("denoise"), layout: &self.layouts[1], entries: &v });
            c.set_pipeline(&self.pipes[pipe]);
            c.set_bind_group(1, &b, &[]);
            c.dispatch_workgroups(size[0].div_ceil(8), size[1].div_ceil(8), 1);
        };
        let [small, whole] = h.sizes;
        let kept = [&h.light[now], &h.mirror[now]];
        pass(&mut begin(0), 0, 0, [&h.raw[1], &h.raw[2], none, &h.light[old], &h.mirror[old], &h.sums[old]], [Some(kept[0]), Some(kept[1]), Some(&h.sums[now])], small);
        let mut at = kept;
        let mut c = begin(1);
        if looks { for i in 0..LOOKS {
            let w = &h.work[(i + 1) % 2];
            let to = [&w[0], &w[1]];
            pass(&mut c, 1, i, [at[0], at[1], &h.raw[1], none, none, none], [Some(to[0]), Some(to[1]), None], small);
            at = to;
        } }
        drop(c);
        pass(&mut begin(2), 2, 0, [at[0], at[1], &h.raw[0], none, none, none], [Some(&h.lit), None, None], small);
        pass(&mut begin(3), 3, 0, [&h.lit, &h.sums[now], none, &h.whole[old], none, none], [Some(&h.whole[now]), None, None], whole);
        &h.whole[now]
    }
}
/// where in a dot the rays of the n-th picture go, from its middle: evenly over sixteen of them (Halton)
pub fn within(n: u32) -> [f32; 2] { [2, 3].map(|b| { let (mut i, mut f, mut r) = (n % 16 + 1, 1.0, 0.0); while i > 0 { f /= b as f32; r += f * (i % b) as f32; i /= b } r - 0.5 }) }
#[cfg(test)]
mod tests {
    #[test]
    fn rays_go_all_over_a_dot() {
        let v: Vec<[f32; 2]> = (0..16).map(super::within).collect();
        for i in 0..2 { let sum: f32 = v.iter().map(|p| p[i]).sum(); assert!(sum.abs() < 1.2 && v.iter().all(|p| p[i].abs() <= 0.5), "{sum}") }
        assert_eq!(super::within(3), super::within(19));
    }
}
