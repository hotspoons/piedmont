//! What stands round the water, all the way round and as it was last seen (shaders/around.wgsl): so that it mirrors the far
//! bank also where that is not in the picture.
use crate::{data::Light, kit::{entry, picture, texture, Kit}, wgsl, HDR};
use wgpu::{BindGroupEntry, BindingResource::TextureView as Seen, BindingType, ShaderStages, TextureUsages, TextureView, TextureViewDimension::D2};

piedmont_tune::knobs! {
    /// how the water looks, and what it may cost
    pub struct Wet "water", "Water" in "shore" {
        mirror: "Reflections", "", [0.0, 2.0, 1.0], 2.0, "2: all that is seen, and what was seen before; 1: only what was seen before, and the sky; 0: only the sky.";
        steps: "Steps to what is mirrored", "", [12.0, 24.0, 1.0], 24.0, "With fewer of them thin things go missing in the water.";
        taps: "Looks at what is mirrored", "", [3.0, 5.0, 1.0], 5.0, "How many of them, one over the other, make up what rough water mirrors.";
        fine: "Finest ripples", "m", [5.0, 40.0, 1.0], 40.0, "Farther off than this there are none of a finger's width.";
        clear: "How far one sees into it", "x", [0.2, 4.0, 0.1], 1.0, "More is clear water, less is mud.";
        spark: "The sun on the ripples", "x", [0.0, 3.0, 0.1], 1.0, "How bright the sun and the moon glitter in it.";
    }
}
/// `Wet` as the water is told it. What it mirrors comes and goes in a second, not at once; `every`: in one of how many pictures the banks all round are looked
/// at again, which is kept for so long that it is hardly seen (so it is no row of the panel).
#[derive(Clone, Copy, Debug)]
pub struct Sees { pub wet: Wet, pub every: u32 }
impl Default for Sees { fn default() -> Self { Sees { wet: Wet::default(), every: 1 } } }
impl Sees {
    /// for the next picture; `mirror`: how much there was in the view's last one; `still`: it is one on its own
    pub(crate) fn told(&self, mirror: &mut Option<f32>, still: bool) -> [f32; 8] {
        let to = self.wet.mirror as f32;
        let m = mirror.filter(|_| !still).map_or(to, |m| m + (to - m).clamp(-1.0 / 60.0, 1.0 / 60.0));
        *mirror = Some(m);
        let w = &self.wet;
        [m, w.taps as f32, w.steps as f32, w.fine as f32, w.clear as f32, w.spark as f32, 0.0, 0.0]
    }
    /// is what stands all round looked at in the next picture?
    fn due(&self, mirror: Option<f32>, n: u32) -> bool { mirror.is_none_or(|m| m > 0.0) && n % self.every.max(1) == 0 }
}
const SIZE: [u32; 2] = [768, 112];
const LEVELS: u32 = 5;
/// m: so far the eye goes before what is round it is moved along; and so far that nothing of it holds any more
const STEP: f64 = 3.0;
const GONE: f64 = 60.0;
/// s: how long what is not seen again is believed
const KEPT: f64 = 90.0;
/// bytes on the card
pub const WEIGHT: u64 = (SIZE[0] * SIZE[1]) as u64 * (8 * 4 / 3 + 8 + 4 + 4);
/// what it is made with, the same for every view
pub struct Rounds { frame: wgpu::BindGroup, layout: wgpu::BindGroupLayout, half: wgpu::BindGroupLayout, pipe: wgpu::ComputePipeline, less: wgpu::ComputePipeline }
/// what stands round one eye
pub struct Round {
    pub all: TextureView, pub far: wgpu::Buffer, /** from where, `Mid` of the shader */ pub mid: wgpu::Buffer,
    now: wgpu::Texture, was: (wgpu::Texture, wgpu::Buffer), seen: [TextureView; 2], levels: Vec<wgpu::BindGroup>,
    /// from where it was last seen, when, and how light it was
    last: Option<([f64; 3], f64, f32)>,
    /// the pictures so far, and whether it is made in this one
    count: u32, due: bool,
    /// how much the water mirrors by now (`Sees::told`)
    pub mirror: Option<f32>,
}
impl Rounds {
    pub fn new(d: &wgpu::Device, kit: &Kit) -> Rounds {
        let c = ShaderStages::COMPUTE;
        let layout = |label, e: &[wgpu::BindGroupLayoutEntry]| d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some(label), entries: e });
        let numbers = BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None };
        let store = |format| BindingType::StorageTexture { access: wgpu::StorageTextureAccess::WriteOnly, format, view_dimension: D2 };
        let frame = layout("frame", &[entry(0, c, numbers), entry(2, c, BindingType::Sampler(wgpu::SamplerBindingType::Filtering))]);
        let own = layout("around", &[entry(0, c, picture()), entry(1, c, BindingType::Texture { sample_type: wgpu::TextureSampleType::Depth, view_dimension: D2, multisampled: true }), entry(2, c, picture()), entry(3, c, Round::kind()), entry(4, c, store(HDR)), entry(5, c, BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, has_dynamic_offset: false, min_binding_size: None }), entry(6, c, numbers)]);
        let half = layout("less", &[entry(0, c, picture()), entry(1, c, store(HDR))]);
        let make = |name: &'static str, main, l: &[Option<&wgpu::BindGroupLayout>]| {
            let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(name), source: wgpu::ShaderSource::Wgsl(wgsl::variant(name, &[]).unwrap_or_else(|e| panic!("{e}")).into()) });
            let l = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some(name), bind_group_layouts: l, immediate_size: 0 });
            d.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: Some(name), layout: Some(&l), module: &module, entry_point: Some(main), compilation_options: Default::default(), cache: None })
        };
        Rounds {
            pipe: make("around.wgsl", "around", &[Some(&frame), Some(&own)]), less: make("less.wgsl", "less", &[Some(&half)]),
            frame: d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("frame"), layout: &frame, entries: &[BindGroupEntry { binding: 0, resource: kit.frame.as_entire_binding() }, BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&kit.samplers[1]) }] }), layout: own, half,
        }
    }
}
impl Round {
    /// room for one more view
    pub fn new(d: &wgpu::Device, s: &Rounds) -> Round {
        let (see, from, to) = (TextureUsages::TEXTURE_BINDING, TextureUsages::COPY_SRC, TextureUsages::COPY_DST);
        let all = d.create_texture(&wgpu::TextureDescriptor { label: Some("around"), size: wgpu::Extent3d { width: SIZE[0], height: SIZE[1], depth_or_array_layers: 1 }, mip_level_count: LEVELS, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: HDR, usage: see | from | TextureUsages::STORAGE_BINDING, view_formats: &[], texture_binding_view_dimension: None });
        let far = |label, usage| d.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size: u64::from(SIZE[0] * SIZE[1]) * 4, usage: wgpu::BufferUsages::STORAGE | usage, mapped_at_creation: false });
        let was = (texture(d, "around before", SIZE, HDR, see | to, 1), far("around before, how far", wgpu::BufferUsages::COPY_DST));
        let view = |t: &wgpu::Texture| t.create_view(&Default::default());
        let one: Vec<TextureView> = (0..LEVELS).map(|i| all.create_view(&wgpu::TextureViewDescriptor { base_mip_level: i, mip_level_count: Some(1), ..Default::default() })).collect();
        Round {
            levels: one.windows(2).map(|w| d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("less"), layout: &s.half, entries: &[BindGroupEntry { binding: 0, resource: Seen(&w[0]) }, BindGroupEntry { binding: 1, resource: Seen(&w[1]) }] })).collect(),
            mid: d.create_buffer(&wgpu::BufferDescriptor { label: Some("around"), size: 32, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }),
            all: view(&all), far: far("around, how far", wgpu::BufferUsages::COPY_SRC), seen: [view(&was.0), one.into_iter().next().unwrap()], now: all, was, last: None, count: 0, due: true, mirror: None,
        }
    }
    /// how far off it is, for whoever reads it: a number for each dot, m
    pub fn kind() -> BindingType { BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None } }
    /// what it looks at: a picture made small, and its depth
    pub fn group(&self, d: &wgpu::Device, s: &Rounds, dim: &TextureView, deep: &TextureView) -> wgpu::BindGroup {
        let e = [Seen(dim), Seen(deep), Seen(&self.seen[0]), self.was.1.as_entire_binding(), Seen(&self.seen[1]), self.far.as_entire_binding(), self.mid.as_entire_binding()].into_iter().zip(0..).map(|(resource, binding)| BindGroupEntry { binding, resource }).collect::<Vec<_>>();
        d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("around"), layout: &s.layout, entries: &e })
    }
    /// before anything of the picture is drawn
    pub fn tell(&mut self, q: &wgpu::Queue, eye: [f64; 3], seconds: f64, l: &Light, how: &Sees) {
        self.due = self.last.is_none() || how.due(self.mirror, self.count);
        self.count = self.count.wrapping_add(1);
        if !self.due { return }
        let light = (0..3).map(|i| l.sun[i] * l.lamp[1].max(0.0) + l.sky[i]).sum::<f32>().max(1e-5);
        let (was, then, dark) = self.last.unwrap_or((eye, seconds, light));
        let off = (0..3).map(|i| (eye[i] - was[i]).powi(2)).sum::<f64>().sqrt();
        let now = if off > STEP { eye } else { was };
        let keep = if off > GONE || self.last.is_none() { 0.0 } else { (-(seconds - then).abs() / KEPT).exp() as f32 };
        let v = |a: [f64; 3], w: f32| [a[0] as f32, a[1] as f32, a[2] as f32, w];
        q.write_buffer(&self.mid, 0, crate::data::bytes(&[v(now, keep), v(was, light / dark)]));
        self.last = Some((now, seconds, light));
    }
    pub fn draw(&self, e: &mut wgpu::CommandEncoder, s: &Rounds, group: &wgpu::BindGroup) {
        if !self.due { return }
        e.copy_texture_to_texture(self.now.as_image_copy(), self.was.0.as_image_copy(), self.was.0.size());
        e.copy_buffer_to_buffer(&self.far, 0, &self.was.1, 0, self.far.size());
        let mut p = e.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("around"), timestamp_writes: None });
        p.set_pipeline(&s.pipe);
        p.set_bind_group(0, &s.frame, &[]);
        p.set_bind_group(1, group, &[]);
        p.dispatch_workgroups(SIZE[0] / 8, SIZE[1] / 8, 1);
        p.set_pipeline(&s.less);
        for (i, g) in self.levels.iter().enumerate() { p.set_bind_group(0, g, &[]); p.dispatch_workgroups((SIZE[0] >> (i + 1)).div_ceil(8), (SIZE[1] >> (i + 1)).div_ceil(8), 1) }
    }
}
