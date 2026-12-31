//! What every pipeline is made with: the shaders' variants, the layouts they share, and the picture's own numbers.
use crate::{clouds::Seen, lights::Lights, scene::view::Pane, shade::{Shade, Sights}, data::{bytes, half, Eye, Form, Level, Light, Photo, Sky, Stuff, Swell, Weather, SKY}, wgsl, DEPTH, HDR, SAMPLES};
use wgpu::{BindGroupLayoutEntry, BindingType, ShaderStages, TextureViewDimension::D2};

/// `Frame` of shaders/frame.wgsl
#[repr(C)]
#[derive(Clone, Copy)]
struct Frame { clip: [f32; 16], right: [f32; 4], up: [f32; 4], ahead: [f32; 4], eye: [f32; 4], size: [f32; 4], light: Light, shade: Sights, clouds: Seen, lies: [f32; 4], wet: [f32; 4], worn: [f32; 4], breeze: [f32; 4], tide: [f32; 4], shore: [f32; 4], band: [[f32; 4]; 4], row: [[f32; 4]; 64], pane: [f32; 4] }

pub fn entry(binding: u32, visibility: ShaderStages, ty: BindingType) -> BindGroupLayoutEntry { BindGroupLayoutEntry { binding, visibility, ty, count: None } }
pub fn picture() -> BindingType { BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: D2, multisampled: false } }
pub fn texture(d: &wgpu::Device, w: &'static str, size: [u32; 2], format: wgpu::TextureFormat, usage: wgpu::TextureUsages, samples: u32) -> wgpu::Texture {
    d.create_texture(&wgpu::TextureDescriptor { label: Some(w), size: wgpu::Extent3d { width: size[0], height: size[1], depth_or_array_layers: 1 }, mip_level_count: 1, sample_count: samples, dimension: wgpu::TextureDimension::D2, format, usage, view_formats: &[], texture_binding_view_dimension: None })
}
/// a picture and its smaller copies on the card; one of no size is a dot of `else_`
pub fn levels(d: &wgpu::Device, q: &wgpu::Queue, w: &'static str, l: &[Level], format: wgpu::TextureFormat, else_: [u8; 4]) -> wgpu::TextureView {
    let dot = [Level { size: [1, 1], rgba: else_.to_vec() }];
    let l = if l.is_empty() { &dot } else { l };
    let extent = |l: &Level| wgpu::Extent3d { width: l.size[0], height: l.size[1], depth_or_array_layers: 1 };
    let t = d.create_texture(&wgpu::TextureDescriptor { label: Some(w), size: extent(&l[0]), mip_level_count: l.len() as u32, sample_count: 1, dimension: wgpu::TextureDimension::D2, format, usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST, view_formats: &[], texture_binding_view_dimension: None });
    // (a card takes whole blocks, also of a picture of two dots by two)
    let side = format.block_dimensions().0;
    let whole = |l: &Level| wgpu::Extent3d { width: l.size[0].next_multiple_of(side), height: l.size[1].next_multiple_of(side), depth_or_array_layers: 1 };
    for (i, l) in l.iter().enumerate() { q.write_texture(wgpu::TexelCopyTextureInfo { mip_level: i as u32, ..t.as_image_copy() }, &l.rgba, wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(l.size[0].div_ceil(side) * format.block_copy_size(None).unwrap_or(4)), rows_per_image: None }, whole(l)) }
    t.create_view(&Default::default())
}
pub fn photo(d: &wgpu::Device, q: &wgpu::Queue, p: Option<&Photo>) -> wgpu::TextureView {
    let Some(p) = p.filter(|p| !p.levels.is_empty()) else { return levels(d, q, "photo", &[], wgpu::TextureFormat::Rgba8UnormSrgb, [96, 112, 72, 255]) };
    levels(d, q, "photo", &p.levels, match p.form { Form::Dots => wgpu::TextureFormat::Rgba8UnormSrgb, Form::Etc => wgpu::TextureFormat::Etc2Rgb8UnormSrgb, Form::Bc => wgpu::TextureFormat::Bc1RgbaUnormSrgb }, [0; 4])
}
/// What all views share. `frame` and `lamps` are written anew for each picture of each view, which is why each has a submit of its own.
pub struct Kit { pub layout: wgpu::BindGroupLayout, least: wgpu::BindGroupLayout, pub(crate) frame: wgpu::Buffer, /** the lamps round the eye */ pub lamps: wgpu::Buffer, pub(crate) samplers: [wgpu::Sampler; 3], /** stone, wear, litter, sward */ made: [wgpu::TextureView; 4], /** the grass on the ground: its style, its light and its sway (`Sward`) */ pub(crate) turf: [f32; 3], /** how well places are kept */ pub(crate) worn: crate::scene::Worn, /** `Far::close` of scene.rs */ pub close: f32, /** how often as bright the film has the next picture: `Tracer::eyes`, and 1 for all others */ pub(crate) opened: f32 }
/// What the programs read of one view. `common`: every program of the scene; `plain`: the least of it, for what draws what the others read; `table`: the sky as it is from up there, and which that is
pub struct Reads { pub common: wgpu::BindGroup, pub plain: wgpu::BindGroup, table: wgpu::Texture, made: [wgpu::TextureView; 6], stamp: u64 }
/// bytes of a view's sky on the card
pub const TABLE: u64 = SKY[0] as u64 * SKY[1] as u64 * 8;
const ADDS: wgpu::BlendState = { let c = wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add }; wgpu::BlendState { color: c, alpha: c } };
/// how a pipeline is unlike the others
#[derive(Clone, Copy, Default)]
pub struct How<'a> {
    pub flags: &'a [&'a str], pub vertex: &'a str, pub fragment: &'a str, pub own: Option<&'a wgpu::BindGroupLayout>, pub buffers: &'a [Option<wgpu::VertexBufferLayout<'a>>],
    /// it is drawn behind everything and hides nothing
    pub behind: bool, pub bias: i32,
    /// straight onto a picture of this kind, with no depth
    pub flat: Option<wgpu::TextureFormat>, pub blend: bool,
    /// its light comes to what is there
    pub adds: bool,
    /// how much it covers of a dot is said by how many of its samples it takes
    pub soft: bool,
}
impl Kit {
    pub fn new(d: &wgpu::Device, q: &wgpu::Queue, stuff: &Stuff, shade: &Shade) -> Self {
        let entries = [
            entry(0, ShaderStages::VERTEX_FRAGMENT, BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }),
            entry(1, ShaderStages::FRAGMENT, BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
            entry(2, ShaderStages::FRAGMENT, BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
            entry(3, ShaderStages::FRAGMENT, picture()), entry(4, ShaderStages::FRAGMENT, picture()), entry(5, ShaderStages::FRAGMENT, picture()), entry(6, ShaderStages::FRAGMENT, picture()), entry(7, ShaderStages::FRAGMENT, picture()),
            entry(8, ShaderStages::FRAGMENT, BindingType::Texture { sample_type: wgpu::TextureSampleType::Depth, view_dimension: wgpu::TextureViewDimension::D2Array, multisampled: false }),
            entry(9, ShaderStages::FRAGMENT, BindingType::Sampler(wgpu::SamplerBindingType::Comparison)),
            // the clouds' shade, their picture, how far off they are, and all of them round the eye
            entry(10, ShaderStages::FRAGMENT, picture()), entry(11, ShaderStages::FRAGMENT, picture()), entry(12, ShaderStages::FRAGMENT, picture()), entry(13, ShaderStages::FRAGMENT, picture()),
            entry(14, ShaderStages::FRAGMENT, BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None }),
        ];
        let [layout, least] = [&entries[..], &entries[..4]].map(|entries| d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("frame"), entries }));
        let frame = d.create_buffer(&wgpu::BufferDescriptor { label: Some("frame"), size: core::mem::size_of::<Frame>() as u64, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let lamps = Lights::buffer(d);
        let l = wgpu::FilterMode::Linear;
        let sampler = |address, anisotropy_clamp| d.create_sampler(&wgpu::SamplerDescriptor { address_mode_u: address, address_mode_v: address, mag_filter: l, min_filter: l, mipmap_filter: wgpu::MipmapFilterMode::Linear, anisotropy_clamp, ..Default::default() });
        let (repeated, held) = (sampler(wgpu::AddressMode::Repeat, 8), sampler(wgpu::AddressMode::ClampToEdge, 8));
        let (plain, srgb) = (wgpu::TextureFormat::Rgba8Unorm, wgpu::TextureFormat::Rgba8UnormSrgb);
        let made = [levels(d, q, "stone", &stuff.stone, plain, [128; 4]), levels(d, q, "wear", &stuff.wear, plain, [128; 4]), levels(d, q, "litter", &stuff.litter, srgb, [96, 80, 60, 255]), levels(d, q, "sward", &stuff.sward, plain, [128; 4])];
        let samplers = [repeated, held, shade.sampler.clone()];
        Kit { layout, least, frame, lamps, samplers, made, worn: Default::default(), turf: [0.0, 1.0, 1.0], close: 1.0, opened: 1.0 }
    }
    pub(crate) fn wear(&self) -> &wgpu::TextureView { &self.made[1] }
    /// what one more view reads, with the shadows and the clouds that are its own
    pub fn reads(&self, d: &wgpu::Device, shade: &wgpu::TextureView, clouds: [&wgpu::TextureView; 4]) -> Reads {
        let table = texture(d, "sky", SKY, HDR, wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST, 1);
        let [stone, wear, litter, sward] = self.made.clone();
        let made = [table.create_view(&Default::default()), stone, wear, litter, sward, shade.clone()];
        let (common, plain) = (group(d, &self.layout, &self.frame, &self.samplers, &made, Some((clouds, &self.lamps))), group(d, &self.least, &self.frame, &self.samplers, &made, None));
        Reads { common, plain, table, made, stamp: u64::MAX }
    }
    /// the clouds are drawn on something else from now on: their shade, their picture, how far off they are, and all round
    pub fn clouds(&self, d: &wgpu::Device, r: &mut Reads, v: [&wgpu::TextureView; 4]) { r.common = group(d, &self.layout, &self.frame, &self.samplers, &r.made, Some((v, &self.lamps))) }
    /// what `common` is made of, for somebody who reads it by another way than a fragment shader (`Tracer`): the frame, the three samplers, sky, stone, wear, litter, sward and shadow
    pub(crate) fn seen<'a>(&'a self, r: &'a Reads) -> (&'a wgpu::Buffer, &'a [wgpu::Sampler; 3], &'a [wgpu::TextureView; 6]) { (&self.frame, &self.samplers, &r.made) }
    /// draws all over pictures of these kinds, and reads only what `plain` has
    pub fn flat(&self, d: &wgpu::Device, program: &str, h: How, onto: &[wgpu::TextureFormat]) -> wgpu::RenderPipeline {
        let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(program), source: wgpu::ShaderSource::Wgsl(wgsl::variant(program, h.flags).unwrap_or_else(|e| panic!("{e}")).into()) });
        let layout = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some(program), bind_group_layouts: &[Some(&self.least), h.own], immediate_size: 0 });
        let targets: Vec<_> = onto.iter().map(|f| Some(wgpu::ColorTargetState { format: *f, blend: None, write_mask: wgpu::ColorWrites::ALL })).collect();
        d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(program), layout: Some(&layout), multiview_mask: None, cache: None, primitive: Default::default(), depth_stencil: None, multisample: Default::default(),
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vertex"), compilation_options: Default::default(), buffers: &[] },
            fragment: Some(wgpu::FragmentState { module: &module, entry_point: Some("fragment"), compilation_options: Default::default(), targets: &targets }),
        })
    }
    pub fn pipeline(&self, d: &wgpu::Device, program: &str, h: How) -> wgpu::RenderPipeline {
        let text = wgsl::variant(program, h.flags).unwrap_or_else(|e| panic!("{e}"));
        let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(program), source: wgpu::ShaderSource::Wgsl(text.into()) });
        let mut groups = vec![Some(&self.layout)];
        if h.own.is_some() { groups.push(h.own) }
        let layout = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some(program), bind_group_layouts: &groups, immediate_size: 0 });
        let name = |n: &'static str, given: &str| if given.is_empty() { n.to_string() } else { given.to_string() };
        let (vs, fs) = (name("vertex", h.vertex), name("fragment", h.fragment));
        d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(program), layout: Some(&layout), multiview_mask: None, cache: None,
            vertex: wgpu::VertexState { module: &module, entry_point: Some(&vs), compilation_options: Default::default(), buffers: h.buffers },
            primitive: Default::default(),
            // depth is 1 at the eye and 0 as far as can be
            depth_stencil: h.flat.is_none().then(|| wgpu::DepthStencilState { format: DEPTH, depth_write_enabled: Some(!h.behind), depth_compare: Some(if h.behind { wgpu::CompareFunction::GreaterEqual } else { wgpu::CompareFunction::Greater }), stencil: Default::default(), bias: wgpu::DepthBiasState { constant: h.bias, slope_scale: h.bias as f32 / 4.0, clamp: 0.0 } }),
            multisample: wgpu::MultisampleState { count: if h.flat.is_some() { 1 } else { SAMPLES }, alpha_to_coverage_enabled: h.soft, ..Default::default() },
            fragment: Some(wgpu::FragmentState { module: &module, entry_point: Some(&fs), compilation_options: Default::default(), targets: &[Some(wgpu::ColorTargetState { format: h.flat.unwrap_or(HDR), blend: if h.adds { Some(ADDS) } else { h.blend.then_some(wgpu::BlendState::ALPHA_BLENDING) }, write_mask: wgpu::ColorWrites::ALL })] }),
        })
    }
    /// what the shaders are told of this picture, which is `size` large and laid on the pane; gives back what is seen in it
    pub fn tell(&self, q: &wgpu::Queue, r: &mut Reads, cam: &Eye, sky: &Sky, shade: Sights, clouds: Seen, weather: &Weather, (swell, sea): (&Swell, Option<[f32; 2]>), (size, pane): ([u32; 2], Pane), seconds: f64) -> [f32; 16] {
        let (clip, [x, y, z]) = crate::scene::clip(cam, size);
        let t = (cam.fov.to_radians() / 2.0).tan();
        let v = |a: [f64; 3], k: f64, w: f64| [(a[0] * k) as f32, (a[1] * k) as f32, (a[2] * k) as f32, w as f32];
        let (w, h) = (size[0] as f32, size[1] as f32);
        let mut light = sky.light;
        light.film[3] *= self.opened;
        let f = Frame { clip, right: v(x, t * f64::from(w / h), 0.0), up: v(y, t, 0.0), ahead: v(z, -1.0, 0.0), eye: v(cam.eye, 1.0, seconds % 3600.0), size: [w, h, 1.0 / w, 1.0 / h], light, shade, clouds, lies: weather.lies, wet: [weather.wet[0], weather.wet[1], weather.kept, self.close], worn: [self.worn.shows as f32, self.turf[0], self.turf[1], self.turf[2]], breeze: swell.breeze, tide: [sea.map_or(-1e9, |s| s[0]), weather.rain, swell.lean(), swell.fetch], shore: swell.shore.as_ref().filter(|s| s.stamp > 0).map_or([0.0; 4], |s| [s.corner[0] - s.step / 2.0, s.corner[1] - s.step / 2.0, 1.0 / (s.step * s.side as f32), 1.0]), band: swell.band, row: swell.row, pane: [pane.origin[0] as f32, pane.origin[1] as f32, 1.0 / pane.size[0] as f32, 1.0 / pane.size[1] as f32] };
        q.write_buffer(&self.frame, 0, bytes(&[f]));
        if r.stamp != sky.stamp && sky.table.len() == (SKY[0] * SKY[1] * 3) as usize {
            r.stamp = sky.stamp;
            let t: Vec<u16> = sky.table.chunks_exact(3).flat_map(|c| [half(c[0]), half(c[1]), half(c[2]), half(1.0)]).collect();
            q.write_texture(r.table.as_image_copy(), bytes(&t), wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(SKY[0] * 8), rows_per_image: None }, r.table.size());
        }
        clip
    }
}
fn group(d: &wgpu::Device, layout: &wgpu::BindGroupLayout, frame: &wgpu::Buffer, samplers: &[wgpu::Sampler; 3], made: &[wgpu::TextureView; 6], more: Option<([&wgpu::TextureView; 4], &wgpu::Buffer)>) -> wgpu::BindGroup {
    let (view, sampler) = (|binding, v| wgpu::BindGroupEntry { binding, resource: wgpu::BindingResource::TextureView(v) }, |binding, i: usize| wgpu::BindGroupEntry { binding, resource: wgpu::BindingResource::Sampler(&samplers[i]) });
    let mut entries = vec![wgpu::BindGroupEntry { binding: 0, resource: frame.as_entire_binding() }, sampler(1, 0), sampler(2, 1), view(3, &made[0])];
    if let Some((c, lamps)) = more { entries.extend((4..).zip(&made[1..]).map(|(i, v)| view(i, v))); entries.push(sampler(9, 2)); entries.extend((10..).zip(c).map(|(i, v)| view(i, v))); entries.push(wgpu::BindGroupEntry { binding: 14, resource: lamps.as_entire_binding() }) }
    d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("frame"), layout, entries: &entries })
}
