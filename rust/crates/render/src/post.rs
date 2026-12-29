//! From light to the screen: what was drawn is brought together, shaded where things meet, measured small for the local tone, and developed.
use crate::{kit::{entry, picture, texture, How, Kit}, DEPTH, HDR, SAMPLES};
use wgpu::{ShaderStages, TextureFormat, TextureUsages, TextureView};

const MAP: TextureFormat = TextureFormat::Rg16Float;
/// what a picture is drawn on before it goes to the screen: four dots for one, their depth, and one for each
pub struct Target { pub size: [u32; 2], low: [u32; 2], pub many: TextureView, pub deep: TextureView, pub one: TextureView, /** the shade where things meet, half as large; each with the depth to be read while the other is drawn on */ near: [TextureView; 2], met: [wgpu::BindGroup; 2], small: [TextureView; 2], read: [wgpu::BindGroup; 3], film: wgpu::BindGroup, /** what a lens spreads, smaller and smaller, and each to be read */ spread: Vec<(TextureView, wgpu::BindGroup)>, wide: u64,
    /// where the water is drawn over what is drawn: that, and it with its depth to be read; made when there is first any
    pub under: Option<(TextureView, wgpu::BindGroup)> }
impl Target {
    /// bytes on the card
    pub fn weight(&self) -> u64 { let ([w, h], [a, b]) = (self.size.map(u64::from), self.low.map(u64::from)); w * h * (u64::from(SAMPLES) * (8 + 4) + if self.under.is_some() { 16 } else { 8 }) + (w / 2).max(1) * (h / 2).max(1) * 2 * 4 + a * b * 2 * 4 + self.wide }
}
pub struct Post { /** its layout; found, smoothed, laid */ meet: (wgpu::BindGroupLayout, [wgpu::RenderPipeline; 3]), one: wgpu::BindGroupLayout, two: wgpu::BindGroupLayout, small: wgpu::RenderPipeline, across: wgpu::RenderPipeline, fit: wgpu::RenderPipeline, down: wgpu::RenderPipeline, film: wgpu::RenderPipeline, /** taken out, made less, laid over */ bloom: [wgpu::RenderPipeline; 3] }
impl Post {
    pub fn new(d: &wgpu::Device, k: &Kit, format: TextureFormat) -> Self {
        let layout = |n: u32| d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("post"), entries: &(0..n).map(|i| entry(i, ShaderStages::FRAGMENT, picture())).collect::<Vec<_>>() });
        let (one, two) = (layout(1), layout(3));
        let make = |fragment, flags| k.pipeline(d, "tone.wgsl", How { fragment, flags, own: Some(&one), flat: Some(MAP), ..Default::default() });
        let bloom = [("first", false), ("less", false), ("more", true)].map(|(fragment, blend)| k.pipeline(d, "bloom.wgsl", How { fragment, own: Some(&one), flat: Some(HDR), blend, ..Default::default() }));
        let deep = wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Depth, view_dimension: wgpu::TextureViewDimension::D2, multisampled: true };
        let met = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("contact"), entries: &[entry(0, ShaderStages::FRAGMENT, deep), entry(1, ShaderStages::FRAGMENT, picture())] });
        let steps = [("found", MAP, false), ("smoothed", MAP, false), ("laid", HDR, true)].map(|(fragment, on, blend)| k.pipeline(d, "contact.wgsl", How { fragment, own: Some(&met), flat: Some(on), blend, ..Default::default() }));
        Post { meet: (met, steps), bloom, small: make("small", &[]), across: make("across", &[]), fit: make("down", &["FIT"]), down: make("down", &[]), film: k.pipeline(d, "film.wgsl", How { flags: &["TONE"], own: Some(&two), flat: Some(format), ..Default::default() }), one, two }
    }
    /// `water`: what the water reads, and the sea's numbers, if there is any to be drawn
    pub fn target(&self, d: &wgpu::Device, size: [u32; 2], water: Option<(&wgpu::BindGroupLayout, &wgpu::Buffer)>) -> Target {
        let make = |n, size, format, usage, samples| texture(d, n, size, format, TextureUsages::RENDER_ATTACHMENT | usage, samples).create_view(&Default::default());
        let (none, seen) = (TextureUsages::empty(), TextureUsages::TEXTURE_BINDING);
        let low = [256, ((256.0 * size[1] as f32 / size[0] as f32).round() as u32).max(16)];
        let (one, small) = (make("light", size, HDR, seen, 1), [0, 1].map(|_| make("tone", low, MAP, seen, 1)));
        let group = |layout, views: &[&TextureView]| d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("post"), layout, entries: &views.iter().enumerate().map(|(i, v)| wgpu::BindGroupEntry { binding: i as u32, resource: wgpu::BindingResource::TextureView(v) }).collect::<Vec<_>>() });
        let deep = make("depth", size, DEPTH, seen, SAMPLES);
        let near = [0, 1].map(|_| make("contact", size.map(|v| (v / 2).max(1)), MAP, seen, 1));
        let met = [1, 0].map(|i: usize| d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("contact"), layout: &self.meet.0, entries: &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&deep) }, wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&near[i]) }] }));
        let under = water.map(|(layout, sea)| {
            let v = make("under", size, HDR, seen, 1);
            let of = |binding, resource| wgpu::BindGroupEntry { binding, resource };
            let g = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("water"), layout, entries: &[of(0, wgpu::BindingResource::TextureView(&v)), of(1, wgpu::BindingResource::TextureView(&deep)), of(2, sea.as_entire_binding())] });
            (v, g)
        });
        let mut wide = 0;
        let spread: Vec<_> = (2..=6).map(|i| { let s = size.map(|v| (v >> i).max(1)); wide += u64::from(s[0]) * u64::from(s[1]) * 8; let v = make("bloom", s, HDR, seen, 1); let g = group(&self.one, &[&v]); (v, g) }).collect();
        Target { near, met, under, size, low, many: make("many", size, HDR, none, SAMPLES), deep, read: [group(&self.one, &[&one]), group(&self.one, &[&small[0]]), group(&self.one, &[&small[1]])], film: group(&self.two, &[&one, &small[0], &spread[0].0]), spread, wide, one, small }
    }
    /// the shade where things meet, over what was drawn: the depth has to be there still
    pub fn meet(&self, e: &mut wgpu::CommandEncoder, k: &Kit, t: &Target, mut mark: Option<wgpu::RenderPassTimestampWrites>) {
        for (i, (from, to)) in [(0, &t.near[0]), (1, &t.near[1]), (0, &t.one)].into_iter().enumerate() {
            let mut a = whole(to);
            if i == 2 { a.ops.load = wgpu::LoadOp::Load }
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("contact"), timestamp_writes: mark.take(), color_attachments: &[Some(a)], ..Default::default() });
            r.set_bind_group(0, &k.common, &[]);
            r.set_bind_group(1, &t.met[from], &[]);
            r.set_pipeline(&self.meet.1[i]);
            r.draw(0..3, 0..1);
        }
    }
    pub fn measure(&self, e: &mut wgpu::CommandEncoder, k: &Kit, t: &Target, mut mark: Option<wgpu::RenderPassTimestampWrites>) {
        for (p, from, to) in [(&self.small, 0, 0), (&self.across, 1, 1), (&self.fit, 2, 0), (&self.across, 1, 1), (&self.down, 2, 0)] {
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("tone"), timestamp_writes: mark.take(), color_attachments: &[Some(whole(&t.small[to]))], ..Default::default() });
            r.set_bind_group(0, &k.common, &[]);
            r.set_bind_group(1, &t.read[from], &[]);
            r.set_pipeline(p);
            r.draw(0..3, 0..1);
        }
    }
    /// what a lens spreads round what is very bright, into the largest of its pictures
    pub fn bloom(&self, e: &mut wgpu::CommandEncoder, k: &Kit, t: &Target) {
        let last = t.spread.len() - 1;
        let steps = (0..=last).map(|i| (usize::from(i > 0), i.checked_sub(1), i)).chain((0..last).rev().map(|i| (2, Some(i + 1), i)));
        for (p, from, to) in steps {
            let mut a = whole(&t.spread[to].0);
            if p == 2 { a.ops.load = wgpu::LoadOp::Load }
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("bloom"), color_attachments: &[Some(a)], ..Default::default() });
            r.set_bind_group(0, &k.common, &[]);
            r.set_bind_group(1, from.map_or(&t.read[0], |i| &t.spread[i].1), &[]);
            r.set_pipeline(&self.bloom[p]);
            r.draw(0..3, 0..1);
        }
    }
    pub fn develop(&self, r: &mut wgpu::RenderPass, k: &Kit, t: &Target) {
        r.set_bind_group(0, &k.common, &[]);
        r.set_bind_group(1, &t.film, &[]);
        r.set_pipeline(&self.film);
        r.draw(0..3, 0..1);
    }
}
/// a picture that is drawn all over
pub fn whole(view: &TextureView) -> wgpu::RenderPassColorAttachment<'_> { wgpu::RenderPassColorAttachment { view, depth_slice: None, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store } } }
