//! From light to the screen: what was drawn is brought together, shaded where things meet, measured small for the local tone, and developed.
use crate::{kit::{entry, picture, texture, How, Kit}, round::{Round, Rounds}, scene::view::Pane, swell::Bands, DEPTH, HDR, SAMPLES};
use wgpu::{ShaderStages, TextureFormat, TextureUsages, TextureView};

/// how many smaller pictures the water mirrors out of
const DIM: u32 = 4;
const MAP: TextureFormat = TextureFormat::Rg16Float;
/// what a picture is drawn on before it goes to the screen: four dots for one, their depth, and one for each
pub struct Target { pub size: [u32; 2], low: [u32; 2], pub many: TextureView, pub deep: TextureView, pub one: TextureView, /** the shade where things meet, half as large; each with the depth to be read while the other is drawn on */ near: [TextureView; 2], met: [wgpu::BindGroup; 2], small: [TextureView; 2], read: [wgpu::BindGroup; 3], film: wgpu::BindGroup, /** what a lens spreads, smaller and smaller, and each to be read */ spread: Vec<(TextureView, wgpu::BindGroup)>, wide: u64,
    /// where the water is drawn over what is drawn: that, and it with its depth to be read; made when there is first any
    /// and what the look all round is made of
    pub under: Option<(TextureView, wgpu::BindGroup, wgpu::BindGroup)>, /** the same a quarter as wide, and smaller and smaller: where each is drawn, and what it is made of */ dim: Vec<(TextureView, wgpu::BindGroup)> }
impl Target {
    /// bytes on the card
    pub fn weight(&self) -> u64 { let ([w, h], [a, b]) = (self.size.map(u64::from), self.low.map(u64::from)); w * h * (u64::from(SAMPLES) * (8 + 4) + if self.under.is_some() { 16 } else { 8 }) + (w / 2).max(1) * (h / 2).max(1) * 2 * 4 + a * b * 2 * 4 + self.wide + if self.under.is_some() { w * h * 8 / 12 } else { 0 } }
}
pub struct Post { /** its layout; found, smoothed, laid */ meet: (wgpu::BindGroupLayout, [wgpu::RenderPipeline; 3]), one: wgpu::BindGroupLayout, two: wgpu::BindGroupLayout, small: wgpu::RenderPipeline, across: wgpu::RenderPipeline, fit: wgpu::RenderPipeline, down: wgpu::RenderPipeline, film: wgpu::RenderPipeline, /** taken out, made less, laid over */ bloom: [wgpu::RenderPipeline; 3], quarter: wgpu::RenderPipeline }
impl Post {
    pub fn new(d: &wgpu::Device, k: &Kit, format: TextureFormat) -> Self {
        let layout = |n: u32| d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("post"), entries: &(0..n).map(|i| entry(i, ShaderStages::FRAGMENT, picture())).collect::<Vec<_>>() });
        let (one, two) = (layout(1), layout(3));
        let make = |fragment, flags| k.pipeline(d, "tone.wgsl", How { fragment, flags, own: Some(&one), flat: Some(MAP), ..Default::default() });
        let bloom = [("first", false), ("less", false), ("more", true)].map(|(fragment, blend)| k.pipeline(d, "bloom.wgsl", How { fragment, own: Some(&one), flat: Some(HDR), blend, ..Default::default() }));
        let quarter = k.pipeline(d, "bloom.wgsl", How { fragment: "quarter", own: Some(&one), flat: Some(HDR), ..Default::default() });
        let deep = wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Depth, view_dimension: wgpu::TextureViewDimension::D2, multisampled: true };
        let met = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("contact"), entries: &[entry(0, ShaderStages::FRAGMENT, deep), entry(1, ShaderStages::FRAGMENT, picture())] });
        let steps = [("found", MAP, false), ("smoothed", MAP, false), ("laid", HDR, true)].map(|(fragment, on, blend)| k.pipeline(d, "contact.wgsl", How { fragment, own: Some(&met), flat: Some(on), blend, ..Default::default() }));
        Post { quarter, meet: (met, steps), bloom, small: make("small", &[]), across: make("across", &[]), fit: make("down", &["FIT"]), down: make("down", &[]), film: k.pipeline(d, "film.wgsl", How { flags: &["TONE"], own: Some(&two), flat: Some(format), ..Default::default() }), one, two }
    }
    /// `water`: what the water reads, and the sea's numbers, if there is any to be drawn
    pub fn target(&self, d: &wgpu::Device, size: [u32; 2], water: Option<(&wgpu::BindGroupLayout, &wgpu::Buffer, &(Bands, Rounds), &Round)>) -> Target {
        let make = |n, size, format, usage, samples| texture(d, n, size, format, TextureUsages::RENDER_ATTACHMENT | usage, samples).create_view(&Default::default());
        let (none, seen) = (TextureUsages::empty(), TextureUsages::TEXTURE_BINDING);
        let low = [256, ((256.0 * size[1] as f32 / size[0] as f32).round() as u32).max(16)];
        let (one, small) = (make("light", size, HDR, seen, 1), [0, 1].map(|_| make("tone", low, MAP, seen, 1)));
        let group = |layout, views: &[&TextureView]| d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("post"), layout, entries: &views.iter().enumerate().map(|(i, v)| wgpu::BindGroupEntry { binding: i as u32, resource: wgpu::BindingResource::TextureView(v) }).collect::<Vec<_>>() });
        let deep = make("depth", size, DEPTH, seen, SAMPLES);
        let near = [0, 1].map(|_| make("contact", size.map(|v| (v / 2).max(1)), MAP, seen, 1));
        let met = [1, 0].map(|i: usize| d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("contact"), layout: &self.meet.0, entries: &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&deep) }, wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&near[i]) }] }));
        let mut dim = vec![];
        let under = water.map(|(layout, sea, (waves, rounds), round)| {
            let v = make("under", size, HDR, seen, 1);
            let whole = d.create_texture(&wgpu::TextureDescriptor { label: Some("dim"), size: wgpu::Extent3d { width: (size[0] / 4).max(8), height: (size[1] / 4).max(8), depth_or_array_layers: 1 }, mip_level_count: DIM, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: HDR, usage: TextureUsages::RENDER_ATTACHMENT | seen, view_formats: &[], texture_binding_view_dimension: None });
            for i in 0..DIM {
                let one = whole.create_view(&wgpu::TextureViewDescriptor { base_mip_level: i, mip_level_count: Some(1), ..Default::default() });
                let g = group(&self.one, &[dim.last().map_or(&v, |l: &(TextureView, wgpu::BindGroup)| &l.0)]);
                dim.push((one, g));
            }
            let whole = whole.create_view(&Default::default());
            let of = |binding, resource| wgpu::BindGroupEntry { binding, resource };
            let g = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("water"), layout, entries: &[of(0, wgpu::BindingResource::TextureView(&v)), of(1, wgpu::BindingResource::TextureView(&deep)), of(2, sea.as_entire_binding()), of(3, wgpu::BindingResource::TextureView(&waves.all)), of(4, wgpu::BindingResource::Sampler(&waves.tiled)), of(5, wgpu::BindingResource::TextureView(&waves.shore)), of(6, wgpu::BindingResource::TextureView(&whole)), of(7, wgpu::BindingResource::TextureView(&round.all)), of(8, round.far.as_entire_binding()), of(9, round.mid.as_entire_binding())] });
            let seen = round.group(d, rounds, &whole, &deep);
            (v, g, seen)
        });
        let mut wide = 0;
        let spread: Vec<_> = (2..=6).map(|i| { let s = size.map(|v| (v >> i).max(1)); wide += u64::from(s[0]) * u64::from(s[1]) * 8; let v = make("bloom", s, HDR, seen, 1); let g = group(&self.one, &[&v]); (v, g) }).collect();
        Target { near, met, under, dim, size, low, many: make("many", size, HDR, none, SAMPLES), deep, read: [group(&self.one, &[&one]), group(&self.one, &[&small[0]]), group(&self.one, &[&small[1]])], film: group(&self.two, &[&one, &small[0], &spread[0].0]), spread, wide, one, small }
    }
    /// the shade where things meet, over what was drawn: the depth has to be there still
    pub fn meet(&self, e: &mut wgpu::CommandEncoder, common: &wgpu::BindGroup, t: &Target, mut mark: Option<wgpu::RenderPassTimestampWrites>) {
        for (i, (from, to)) in [(0, &t.near[0]), (1, &t.near[1]), (0, &t.one)].into_iter().enumerate() {
            let mut a = whole(to);
            if i == 2 { a.ops.load = wgpu::LoadOp::Load }
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("contact"), timestamp_writes: mark.take(), color_attachments: &[Some(a)], ..Default::default() });
            r.set_bind_group(0, common, &[]);
            r.set_bind_group(1, &t.met[from], &[]);
            r.set_pipeline(&self.meet.1[i]);
            r.draw(0..3, 0..1);
        }
    }
    pub fn measure(&self, e: &mut wgpu::CommandEncoder, common: &wgpu::BindGroup, t: &Target, mut mark: Option<wgpu::RenderPassTimestampWrites>) {
        for (p, from, to) in [(&self.small, 0, 0), (&self.across, 1, 1), (&self.fit, 2, 0), (&self.across, 1, 1), (&self.down, 2, 0)] {
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("tone"), timestamp_writes: mark.take(), color_attachments: &[Some(whole(&t.small[to]))], ..Default::default() });
            r.set_bind_group(0, common, &[]);
            r.set_bind_group(1, &t.read[from], &[]);
            r.set_pipeline(p);
            r.draw(0..3, 0..1);
        }
    }
    /// what is there before the water, smaller and smaller: rough water mirrors no more of it
    pub fn dim(&self, e: &mut wgpu::CommandEncoder, common: &wgpu::BindGroup, t: &Target) {
        for (i, (to, from)) in t.dim.iter().enumerate() {
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("dim"), color_attachments: &[Some(whole(to))], ..Default::default() });
            r.set_bind_group(0, common, &[]);
            r.set_bind_group(1, from, &[]);
            r.set_pipeline(if i == 0 { &self.quarter } else { &self.bloom[1] });
            r.draw(0..3, 0..1);
        }
    }
    /// what a lens spreads round what is very bright, into the largest of its pictures
    pub fn bloom(&self, e: &mut wgpu::CommandEncoder, common: &wgpu::BindGroup, t: &Target) {
        let last = t.spread.len() - 1;
        let steps = (0..=last).map(|i| (usize::from(i > 0), i.checked_sub(1), i)).chain((0..last).rev().map(|i| (2, Some(i + 1), i)));
        for (p, from, to) in steps {
            let mut a = whole(&t.spread[to].0);
            if p == 2 { a.ops.load = wgpu::LoadOp::Load }
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("bloom"), color_attachments: &[Some(a)], ..Default::default() });
            r.set_bind_group(0, common, &[]);
            r.set_bind_group(1, from.map_or(&t.read[0], |i| &t.spread[i].1), &[]);
            r.set_pipeline(&self.bloom[p]);
            r.draw(0..3, 0..1);
        }
    }
    pub fn develop(&self, r: &mut wgpu::RenderPass, common: &wgpu::BindGroup, t: &Target) {
        r.set_bind_group(0, common, &[]);
        r.set_bind_group(1, &t.film, &[]);
        r.set_pipeline(&self.film);
        r.draw(0..3, 0..1);
    }
}
/// A surface, or the pane of it that a view is laid on. The first one wipes all of it, and the others lie beside it.
pub fn onto(view: &TextureView, first: bool) -> wgpu::RenderPassColorAttachment<'_> { let mut a = whole(view); if !first { a.ops.load = wgpu::LoadOp::Load } a }
/// and nothing goes past the pane
pub fn within(r: &mut wgpu::RenderPass, p: Pane) { let ([x, y], [w, h]) = (p.origin, p.size); r.set_viewport(x as f32, y as f32, w as f32, h as f32, 0.0, 1.0); r.set_scissor_rect(x, y, w, h) }
/// a picture that is drawn all over
pub fn whole(view: &TextureView) -> wgpu::RenderPassColorAttachment<'_> { wgpu::RenderPassColorAttachment { view, depth_slice: None, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store } } }
