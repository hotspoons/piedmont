//! Clouds with height: the layers of the weather, marched (visuals/clouds.ts).
//!
//!   trace      a quarter of the picture's size each way: a ray through the layers
//!   resolve    half its size, built up: each picture brings a quarter of the dots, the rest come from the last one
//!   shade      what they leave of the sun on the ground, on a square round the eye, a quarter of it a picture
//!   around     the clouds all round the eye, for what mirrors the sky, an eighth of it a picture
//!
//! The trace never looks at what is solid: the ground is under every base, so no ray needs to be told where to stop.
//! Every view has its pictures and what they are built up from (`Above`); what the clouds are made of, and how far the wind has
//! taken them, all views share (`Clouding`).
//! `sky.wgsl` lays the picture over the sky, and `haze.wgsl` over the ground once the eye is up among them.
use crate::{data::{bytes, half, Clouds, Eye, Noise}, kit::{entry, picture, texture, How, Kit}, post::whole, Gpu, HDR};
use wgpu::{ShaderStages, TextureFormat, TextureUsages, TextureView, TextureViewDimension::{D2, D3}};

const SHADE: u32 = 512;
const BANDS: u32 = 4;
const AROUND: [u32; 2] = [256, 96];
const STRIPS: u32 = 8;
/// each of these divides the one before it, so one offset wraps all three together, m
const FIELD_M: f64 = 48_000.0;
const SHAPE_M: f64 = 3_200.0;
const LOW_SUN: f64 = 0.07;
/// how wide the storms' map is, dots and metres
pub const STORM: (u32, f64) = (256, 160_000.0);
const PAIR: TextureFormat = TextureFormat::Rg16Float;
/// which dot of the two by two each of four pictures brings: opposite corners first
const ORDER: [[f32; 2]; 4] = [[0.0, 0.0], [1.0, 1.0], [1.0, 0.0], [0.0, 1.0]];

piedmont_tune::knobs! {
    /// how finely the clouds are looked through
    pub struct March "march", "Cloud quality" in "clouds" {
        steps: "Cloud samples", "", [8.0, 160.0, 4.0], 56.0, "Fewer is faster but shows bands." in "sky";
        toward: "Cloud light samples", "", [1.0, 12.0, 1.0], 5.0, "Samples toward the sun. Fewer is faster but makes clouds flatter." in "sky";
        shafts: "Distant rain", "x", [0.0, 4.0, 0.1], 1.0, "How thick the rain under a faraway storm looks. Does not change the rain itself." in "storm";
    }
}
/// `Told` of shaders/cloudset.wgsl
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Told { layers: [[f32; 4]; 4], mid_at: [f32; 4], high_at: [f32; 4], storm_at: [f32; 4], storm: [f32; 4], flash: [f32; 4], wind: [f32; 4], own: [f32; 4], way: [f32; 4], lamp: [f32; 4], sun: [f32; 4], sky: [f32; 4], bounce: [f32; 4], offset: [f32; 4], count: [f32; 4], before: [f32; 16], moved: [f32; 4], shade_at: [f32; 4], fall: [f32; 4] }
/// what has the picture's size. `size`: of the built-up one
struct Pictures { size: [u32; 2], traced: TextureView, far: TextureView, spare: wgpu::Texture, kept: wgpu::Texture, resolve: wgpu::BindGroup }
/// what every other program needs to be told: `cloud_at` and `cloud_sun` of shaders/frame.wgsl
pub type Seen = [[f32; 4]; 2];
pub struct Clouding {
    pub march: March,
    told: wgpu::Buffer, one: wgpu::BindGroupLayout, two: wgpu::BindGroupLayout, soft: wgpu::BindGroupLayout, tiled: wgpu::Sampler, /** how much of the sky a line shuts, and the three they are cut from */ noise: Option<(Vec<f32>, [TextureView; 3])>, /** how often there was another */ cuts: u32,
    trace: wgpu::RenderPipeline, round: wgpu::RenderPipeline, resolve: wgpu::RenderPipeline, shade: wgpu::RenderPipeline, soften: wgpu::RenderPipeline,
    t: Told, wind: [f64; 2], mid: [f64; 2], high: f64, rise: f64, clock: Option<f64>, lowest: f64, floor: f64,
}
/// The clouds over one eye. `moved`: how far they went since they were last drawn here, by a clock of its own; the storms' map lies round the eye too.
pub struct Above {
    storms: wgpu::Texture, storm_stamp: u64, /** what it reads to draw them, and of which `Clouding::cuts` */ group: Option<(u32, wgpu::BindGroup)>,
    rough: TextureView, rough_group: wgpu::BindGroup, shaded: TextureView, around: TextureView, p: Pictures,
    moved: [f64; 2], clock: Option<f64>, last: Option<([f32; 16], [f64; 3])>, frame: u32, band: u32, strip: Option<u32>, rough_wind: [f64; 2], rough_at: [f64; 2], shown: Option<([f64; 2], [f64; 2])>, on: bool,
}
impl Above {
    pub fn on(&self) -> bool { self.on }
    /// what the others read: their shade, their picture, how far off they are, and all round
    pub fn seen(&self) -> [TextureView; 4] { [self.shaded.clone(), self.p.kept.create_view(&Default::default()), self.p.far.clone(), self.around.clone()] }
    /// bytes on the card
    pub fn weight(&self) -> u64 { let ([w, h], s) = (self.p.size.map(u64::from), u64::from(SHADE)); w * h * 16 + w * h / 4 * 12 + s * s * 8 + u64::from(AROUND[0] * AROUND[1]) * 8 + u64::from(STORM.0 * STORM.0) * 4 }
}
impl Clouding {
    pub fn new(g: &Gpu, k: &Kit) -> Self {
        let d = &g.device;
        let f = ShaderStages::FRAGMENT;
        let deep = wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: D3, multisampled: false };
        let uniform = || entry(0, f, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None });
        let layout = |entries: &[_]| d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("clouds"), entries });
        let one = layout(&[uniform(), entry(1, f, deep), entry(2, f, deep), entry(3, f, picture()), entry(4, f, picture()), entry(5, f, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering))]);
        let two = layout(&[uniform(), entry(1, f, picture()), entry(2, f, picture()), entry(3, f, picture())]);
        let soft = layout(&[entry(0, f, picture())]);
        let told = d.create_buffer(&wgpu::BufferDescriptor { label: Some("clouds"), size: core::mem::size_of::<Told>() as u64, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let (l, r) = (wgpu::FilterMode::Linear, wgpu::AddressMode::Repeat);
        let make = |program, flags, own, flat: &[TextureFormat]| k.flat(d, program, How { flags, own: Some(own), ..Default::default() }, flat);
        Clouding {
            march: March::default(),
            trace: make("trace.wgsl", &[], &one, &[HDR, PAIR]), round: make("trace.wgsl", &["AROUND"], &one, &[HDR]), resolve: make("resolve.wgsl", &[], &two, &[HDR]), shade: make("cloudshade.wgsl", &[], &one, &[PAIR]), soften: make("soften.wgsl", &[], &soft, &[PAIR]),
            tiled: d.create_sampler(&wgpu::SamplerDescriptor { address_mode_u: r, address_mode_v: r, address_mode_w: r, mag_filter: l, min_filter: l, ..Default::default() }),
            noise: None, cuts: 0, told, one, two, soft,
            t: Told::default(), wind: [0.0; 2], mid: [0.0; 2], high: 0.0, rise: 0.0, clock: None, lowest: f64::MAX, floor: 0.0,
        }
    }
    /// room for the clouds of one more view
    pub fn above(&self, d: &wgpu::Device) -> Above {
        let seen = |n, size, format| texture(d, n, size, format, TextureUsages::RENDER_ATTACHMENT | TextureUsages::TEXTURE_BINDING, 1).create_view(&Default::default());
        let rough = seen("rough", [SHADE; 2], PAIR);
        Above {
            storms: texture(d, "storms", [STORM.0; 2], TextureFormat::Rgba8Unorm, TextureUsages::TEXTURE_BINDING | TextureUsages::COPY_DST, 1), storm_stamp: 0, group: None,
            rough_group: d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("rough"), layout: &self.soft, entries: &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&rough) }] }),
            rough, shaded: seen("cloud shade", [SHADE; 2], PAIR), around: seen("clouds around", AROUND, HDR), p: pictures(d, &self.two, &self.told, [2, 2]),
            moved: [0.0; 2], clock: None, last: None, frame: 0, band: 0, strip: None, rough_wind: [0.0; 2], rough_at: [0.0; 2], shown: None, on: false,
        }
    }
    /// bytes on the card that all views share: the noise, 128 a side of two bytes, 32 of four, 512 of eight
    pub fn weight(&self) -> u64 { if self.noise.is_some() { 128 * 128 * 128 * 2 + 32 * 32 * 32 * 4 + 512 * 512 * 8 } else { 0 } }
    /// what clouds are cut from; until it is there none are drawn
    pub fn cut(&mut self, g: &Gpu, n: &Noise) {
        let d = &g.device;
        let block = |w, side: u32, each: u32, format, data: &[u8]| {
            let size = wgpu::Extent3d { width: side, height: side, depth_or_array_layers: side };
            let t = d.create_texture(&wgpu::TextureDescriptor { label: Some(w), size, mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D3, format, usage: TextureUsages::TEXTURE_BINDING | TextureUsages::COPY_DST, view_formats: &[], texture_binding_view_dimension: None });
            g.queue.write_texture(t.as_image_copy(), data, wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(side * each), rows_per_image: Some(side) }, size);
            t.create_view(&Default::default())
        };
        let (shape, detail) = (block("shape", 128, 2, TextureFormat::Rg8Unorm, &n.shape), block("detail", 32, 4, TextureFormat::Rgba8Unorm, &n.detail));
        let field = texture(d, "field", [512; 2], HDR, TextureUsages::TEXTURE_BINDING | TextureUsages::COPY_DST, 1);
        // (how far outside a heap one is comes as a number below nothing)
        let halves: Vec<u16> = n.field.iter().map(|v| half(v.abs()) | if *v < 0.0 { 0x8000 } else { 0 }).collect();
        g.queue.write_texture(field.as_image_copy(), bytes(&halves), wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(512 * 8), rows_per_image: None }, field.size());
        (self.noise, self.cuts) = (Some((n.levels.clone(), [shape, detail, field.create_view(&Default::default())])), self.cuts + 1);
    }
    fn group(&self, d: &wgpu::Device, storms: &wgpu::Texture, v: &[TextureView; 3]) -> wgpu::BindGroup {
        let view = |binding, v| wgpu::BindGroupEntry { binding, resource: wgpu::BindingResource::TextureView(v) };
        d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("clouds"), layout: &self.one, entries: &[wgpu::BindGroupEntry { binding: 0, resource: self.told.as_entire_binding() }, view(1, &v[0]), view(2, &v[1]), view(3, &v[2]), view(4, &storms.create_view(&Default::default())), wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::Sampler(&self.tiled) }] })
    }
    /// cut from the same as another's
    pub fn like(mut self, o: &Self) -> Self { (self.noise, self.cuts) = (o.noise.clone(), o.cuts); self }
    /// Makes room for a picture of this size; true when what the others read is another now.
    pub fn size(&self, g: &Gpu, a: &mut Above, size: [u32; 2]) -> bool {
        let want = size.map(|v| v.div_ceil(4).max(1) * 2);
        if a.p.size == want { return false }
        a.p = pictures(&g.device, &self.two, &self.told, want);
        a.last = None;
        true
    }
    /// The weather over the eye at a moment, by a running clock. The air moves by it, wrapped where the noise repeats.
    pub fn tick(&mut self, g: &Gpu, a: &mut Above, c: Option<&Clouds>, eye: &Eye, seconds: f64) -> Seen {
        a.on = c.is_some() && self.noise.is_some();
        let (Some(c), Some((levels, _))) = (c, &self.noise) else { return Seen::default() };
        let dt = self.clock.map_or(0.0, |was| (seconds - was).clamp(0.0, 1.0));
        self.clock = Some(seconds);
        // (all views see the same air, which goes on once for them all; how far it went since a view last looked is that view's own)
        let since = a.clock.map_or(0.0, |was| (seconds - was).clamp(0.0, 1.0));
        a.clock = Some(seconds);
        for i in 0..2 {
            a.moved[i] += c.speed[0][i] * since;
            self.wind[i] = (self.wind[i] + c.speed[0][i] * dt) % FIELD_M;
            self.mid[i] = (self.mid[i] + c.speed[1][i] * dt) % FIELD_M;
        }
        let t = &mut self.t;
        // streaks lie along their wind. They are not swung round while anyone can see them
        let fast = c.speed[2][0].hypot(c.speed[2][1]);
        if t.way[0].hypot(t.way[1]) < 0.5 || c.layers[3][2] < 0.02 { [t.way[0], t.way[1]] = if fast > 0.0 { c.speed[2].map(|v| (v / fast) as f32) } else { [1.0, 0.0] } }
        self.high = (self.high + (c.speed[2][0] * f64::from(t.way[0]) + c.speed[2][1] * f64::from(t.way[1])) * dt / 60_000.0) % 1.0;
        self.rise = (self.rise + dt * 0.8) % (SHAPE_M * 3.0);
        t.layers = c.layers;
        // how far inside a heap the map must say, for this much cover
        let i = c.layers[0][2] * 64.0;
        let k = (i as usize).min(63);
        let line = levels[k] + (levels[k + 1] - levels[k]) * (i - k as f32);
        let f = |a: [f64; 2]| a.map(|v| v as f32);
        let ([wx, wz], [mx, mz]) = (f(self.wind), f(self.mid));
        t.wind = [wx, wz, c.lean[0], c.lean[1]];
        t.own = [c.broken[0], line, self.rise as f32, c.floor as f32];
        t.mid_at = [mx, mz, c.broken[1], 0.0];
        t.high_at = [self.high as f32, 0.0, c.broken[2], 0.5];
        (t.way[2], t.way[3]) = (c.under, 26.0);
        (t.lamp, t.sun, t.sky, t.bounce, t.flash) = (c.lamp, c.sun, c.sky, c.bounce, c.flash);
        t.storm_at[3] = 0.0;
        if let Some(s) = &c.storm {
            if a.storm_stamp != s.stamp { a.storm_stamp = s.stamp; g.queue.write_texture(a.storms.as_image_copy(), &s.map, wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(STORM.0 * 4), rows_per_image: None }, a.storms.size()); }
            t.storm_at = [s.at[0] as f32, s.at[1] as f32, (1.0 / STORM.1) as f32, 1.0];
            t.storm = [s.base, s.top + 100.0, f32::from(u8::from(s.wet)), 0.0];
            t.fall = s.fall; t.fall[3] *= self.march.shafts as f32;
        }
        (self.lowest, self.floor) = (c.lowest, c.floor);
        let Some((at, wind)) = a.shown else { return Seen::default() };
        // the shade is carried by the wind until the next is whole; the wind's offset starts over where the noise repeats
        let over = |v: f64| v - FIELD_M * (v / FIELD_M).round();
        let l = c.lamp.map(f64::from);
        let low = l[1].max(LOW_SUN);
        // (what falls under a storm hangs between the ground and any eye)
        let aloft = eye.eye[1] - c.floor > self.lowest - 100.0 || c.storm.as_ref().is_some_and(|s| s.wet);
        [[(at[0] + over(self.wind[0] - wind[0])) as f32, (at[1] + over(self.wind[1] - wind[1])) as f32, c.floor as f32, 1.0], [(l[0] / low) as f32, (l[2] / low) as f32, f32::from(u8::from(aloft)), 0.0]]
    }
    /// Draws them, before all that reads them; `plain`: of the view's `Reads`; `clip`: as `Kit::tell` gave it back.
    pub fn draw(&mut self, g: &Gpu, plain: &wgpu::BindGroup, a: &mut Above, eye: &Eye, clip: [f32; 16], mut time: Option<wgpu::RenderPassTimestampWrites>) {
        if !a.on { return }
        let Some((_, noise)) = &self.noise else { return };
        if a.group.as_ref().is_none_or(|g| g.0 != self.cuts) { a.group = Some((self.cuts, self.group(&g.device, &a.storms, noise))) }
        let group = &a.group.as_ref().unwrap().1;
        // a jump leaves nothing worth keeping
        let jumped = a.last.as_ref().is_none_or(|(_, e)| (0..3).map(|i| (e[i] - eye.eye[i]).powi(2)).sum::<f64>() > 400.0 * 400.0);
        let all = a.strip.is_none() || jumped;
        a.frame = (a.frame + 1) % 4096;
        if all { a.band = 0 }
        if a.band == 0 { (a.rough_wind, a.rough_at) = (self.wind, [eye.eye[0], eye.eye[2]]) }
        let t = &mut self.t;
        let o = ORDER[a.frame as usize % 4];
        t.offset = [o[0], o[1], a.p.size[0] as f32, a.p.size[1] as f32];
        t.count = [a.frame as f32, self.march.steps as f32, self.march.toward as f32, f32::from(u8::from(!jumped))];
        if let Some((m, _)) = &a.last { t.before = *m }
        t.moved = [a.moved[0] as f32, a.moved[1] as f32, 0.0, 0.0];
        t.shade_at = [a.rough_at[0] as f32, a.rough_at[1] as f32, a.rough_wind[0] as f32, a.rough_wind[1] as f32];
        g.queue.write_buffer(&self.told, 0, bytes(&[*t]));
        (a.last, a.moved) = (Some((clip, eye.eye)), [0.0; 2]);
        let mut e = g.device.create_command_encoder(&Default::default());
        let mut pass = |to: &[&TextureView], keep: bool, pipe: &wgpu::RenderPipeline, own: &wgpu::BindGroup, part: Option<[u32; 4]>| {
            let to: Vec<_> = to.iter().map(|v| { let mut c = whole(v); if keep { c.ops.load = wgpu::LoadOp::Load } else { c.ops.load = wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT) } Some(c) }).collect();
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("clouds"), timestamp_writes: time.take(), color_attachments: &to, ..Default::default() });
            r.set_bind_group(0, plain, &[]);
            r.set_bind_group(1, own, &[]);
            r.set_pipeline(pipe);
            if let Some([x, y, w, h]) = part { r.set_scissor_rect(x, y, w, h) }
            r.draw(0..3, 0..1);
        };
        pass(&[&a.p.traced, &a.p.far], false, &self.trace, group, None);
        pass(&[&a.p.spare.create_view(&Default::default())], false, &self.resolve, &a.p.resolve, None);
        let deep = SHADE / BANDS;
        pass(&[&a.rough], !all, &self.shade, group, (!all).then(|| [0, a.band * deep, SHADE, deep]));
        a.band = if all { 0 } else { (a.band + 1) % BANDS };
        if a.band == 0 { pass(&[&a.shaded], false, &self.soften, &a.rough_group, None); a.shown = Some((a.rough_at, a.rough_wind)) }
        let strip = a.strip.map_or(0, |s| (s + 1) % STRIPS);
        a.strip = Some(strip);
        let wide = AROUND[0] / STRIPS;
        pass(&[&a.around], !all, &self.round, group, (!all).then(|| [strip * wide, 0, wide, AROUND[1]]));
        e.copy_texture_to_texture(a.p.spare.as_image_copy(), a.p.kept.as_image_copy(), a.p.kept.size());
        g.queue.submit([e.finish()]);
    }
}
fn pictures(d: &wgpu::Device, layout: &wgpu::BindGroupLayout, told: &wgpu::Buffer, size: [u32; 2]) -> Pictures {
    let (at, seen) = (TextureUsages::RENDER_ATTACHMENT, TextureUsages::TEXTURE_BINDING);
    let small = size.map(|v| v / 2);
    let (traced, far) = (texture(d, "traced", small, HDR, at | seen, 1).create_view(&Default::default()), texture(d, "far", small, PAIR, at | seen, 1).create_view(&Default::default()));
    let (spare, kept) = (texture(d, "clouds", size, HDR, at | TextureUsages::COPY_SRC, 1), texture(d, "clouds", size, HDR, seen | TextureUsages::COPY_DST, 1));
    let old = kept.create_view(&wgpu::TextureViewDescriptor { dimension: Some(D2), ..Default::default() });
    let view = |binding, v| wgpu::BindGroupEntry { binding, resource: wgpu::BindingResource::TextureView(v) };
    let resolve = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("resolve"), layout, entries: &[wgpu::BindGroupEntry { binding: 0, resource: told.as_entire_binding() }, view(1, &traced), view(2, &far), view(3, &old)] });
    Pictures { size, traced, far, spare, kept, resolve }
}
