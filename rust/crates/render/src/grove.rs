//! The trees on the card. Near by each is a mesh, thinner with distance; far off it is one card with a picture of that
//! mesh, taken here once, from 24 sides. Both are light and dark and which way it faces, and no light, so that a season or
//! an evening reaches both alike (flora/impostor.ts and flora/plantmaterial.ts of the web game).
use crate::{data::{bytes, Bud, Eye, Plant, Sprig, Tree}, kit::{entry, How, Kit}, scene::{in_view, Room}, shade::{Boxes, Shade}, wgsl, Gpu};
use wgpu::{vertex_attr_array as attrs, BindingResource::TextureView, ShaderStages, VertexBufferLayout as Buffer, VertexStepMode::{Instance, Vertex}};

/// dots of a tree's picture, and how many there are across and down
const CELL: u32 = 128;
const VIEWS: [u32; 2] = [8, 3];
const CARD_LEVELS: u32 = 6;
const KINDS: usize = 64;
/// a thinner plant to a wider box of the sun's shadow: which of the four shares
const CAST: [usize; 2] = [2, 3];
const PLAIN: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;

#[repr(C)]
#[derive(Clone, Copy)]
struct Flora { eye: [f32; 4], view: [f32; 4], sun: [f32; 4], kinds: [[f32; 4]; KINDS * 2] }
#[derive(Clone)]
struct Up { corners: wgpu::Buffer, idx: wgpu::Buffer, small: bool, leaf_to: [u32; 4], bark: u32, bark_to: [u32; 4], coarse: u32, coarse_to: [u32; 4], size: [f32; 2], soon: f32, rows: bool }
impl Up {
    fn leaf(&self, share: usize) -> std::ops::Range<u32> { 0..self.leaf_to[share] }
    /// a branch a dot or two wide needs no roundness
    fn wood(&self, share: usize) -> std::ops::Range<u32> { if share < 2 { self.bark..self.bark + self.bark_to[share] } else { self.coarse..self.coarse + self.coarse_to[share] } }
}
#[derive(Clone)]
pub struct Grove {
    /// at so many dots a metre a mesh has become a card (`flora.view.y`)
    pub swap: f32,
    layout: wgpu::BindGroupLayout, own: wgpu::BindGroup, table: wgpu::Buffer, told: Flora, /** how many of the low plants there are, and to how far off: 1 is all */ pub low: f32, sampler: wgpu::Sampler,
    /// the sheets: of leaves, what lies beside them, of bark, of colours, and the two of the trees' pictures
    sheets: [wgpu::Texture; 6], kinds: Vec<Option<Up>>, weight: u64,
    leaf: wgpu::RenderPipeline, wood: wgpu::RenderPipeline, card: wgpu::RenderPipeline, cast: [wgpu::RenderPipeline; 3], bake: [wgpu::RenderPipeline; 2], half: (wgpu::RenderPipeline, wgpu::BindGroupLayout),
    rows: Room, cast_rows: Room, /** for this picture: which kind, which share of its leaves and of its wood, and which of the rows */ near: Vec<(usize, usize, usize, std::ops::Range<u32>)>, casts: [Vec<(usize, std::ops::Range<u32>)>; 2],
}
fn sheet(d: &wgpu::Device, w: &'static str, size: [u32; 2], layers: usize, levels: u32, format: wgpu::TextureFormat, more: wgpu::TextureUsages) -> wgpu::Texture {
    d.create_texture(&wgpu::TextureDescriptor { label: Some(w), size: wgpu::Extent3d { width: size[0], height: size[1], depth_or_array_layers: layers.max(1) as u32 }, mip_level_count: levels, sample_count: 1, dimension: wgpu::TextureDimension::D2, format, usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST | more, view_formats: &[], texture_binding_view_dimension: None })
}
fn write(q: &wgpu::Queue, t: &wgpu::Texture, layer: u32, data: &[u8]) {
    let mut from = 0;
    for l in 0..t.mip_level_count() {
        let (w, h) = ((t.width() >> l).max(1), (t.height() >> l).max(1));
        let n = (w * h * 4) as usize;
        let Some(part) = data.get(from..from + n) else { return };
        q.write_texture(wgpu::TexelCopyTextureInfo { mip_level: l, origin: wgpu::Origin3d { x: 0, y: 0, z: layer }, ..t.as_image_copy() }, part, wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(w * 4), rows_per_image: None }, wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 });
        from += n;
    }
}
fn one(t: &wgpu::Texture, layer: u32, level: u32) -> wgpu::TextureView { t.create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::D2), base_array_layer: layer, array_layer_count: Some(1), base_mip_level: level, mip_level_count: Some(1), ..Default::default() }) }

fn onto(view: &wgpu::TextureView) -> Option<wgpu::RenderPassColorAttachment<'_>> { Some(wgpu::RenderPassColorAttachment { view, depth_slice: None, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store } }) }

impl Grove {
    pub fn new(g: &Gpu, kit: &Kit, shade: &Shade, b: &Bud) -> Grove {
        let d = &g.device;
        let array = wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2Array, multisampled: false };
        let f = ShaderStages::FRAGMENT;
        let layout = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("flora"), entries: &[
            entry(0, ShaderStages::VERTEX_FRAGMENT, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }),
            entry(1, f, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)), entry(2, f, array), entry(3, f, array), entry(4, f, array), entry(5, f, crate::kit::picture()), entry(6, f, array), entry(7, f, array)] });
        let table = d.create_buffer(&wgpu::BufferDescriptor { label: Some("flora"), size: core::mem::size_of::<Flora>() as u64, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let l = wgpu::FilterMode::Linear;
        let sampler = d.create_sampler(&wgpu::SamplerDescriptor { address_mode_u: wgpu::AddressMode::Repeat, address_mode_v: wgpu::AddressMode::Repeat, mag_filter: l, min_filter: l, mipmap_filter: wgpu::MipmapFilterMode::Linear, anisotropy_clamp: 2, ..Default::default() });
        let (none, target) = (wgpu::TextureUsages::empty(), wgpu::TextureUsages::RENDER_ATTACHMENT);
        let cards = [CELL * VIEWS[0], CELL * VIEWS[1]];
        let sheets = [
            sheet(d, "leaves", [b.leaf; 2], b.leaves, b.leaf.ilog2() + 1, PLAIN, none), sheet(d, "leaves", [b.leaf / 2; 2], b.leaves, b.leaf.ilog2(), PLAIN, none), sheet(d, "bark", [b.bark; 2], b.barks, b.bark.ilog2() + 1, PLAIN, none),
            sheet(d, "colours", b.colours.size, 1, 1, wgpu::TextureFormat::Rgba8UnormSrgb, none), sheet(d, "cards", cards, b.kinds, CARD_LEVELS, PLAIN, target), sheet(d, "cards", cards, b.kinds, CARD_LEVELS, PLAIN, target)];
        write(&g.queue, &sheets[3], 0, &b.colours.rgba);
        let of = |t: &wgpu::Texture| (0..t.mip_level_count()).map(|l| u64::from((t.width() >> l).max(1) * (t.height() >> l).max(1) * 4)).sum::<u64>() * u64::from(t.depth_or_array_layers());
        let weight = sheets.iter().map(of).sum();
        let own = Self::group(d, &layout, &table, &sampler, &sheets, &sheets[4..]);
        let (corner, row) = (attrs![0 => Float32x3, 1 => Snorm8x4, 2 => Unorm16x2, 3 => Snorm16x4, 4 => Unorm8x4], attrs![5 => Float32x4, 6 => Uint8x4, 7 => Unorm16x2, 8 => Snorm16x2]);
        let alone = attrs![0 => Float32x4, 1 => Uint8x4, 2 => Unorm16x2, 3 => Snorm16x2];
        let mesh = [Some(Buffer { array_stride: 32, step_mode: Vertex, attributes: &corner }), Some(Buffer { array_stride: 28, step_mode: Instance, attributes: &row })];
        let card = [Some(Buffer { array_stride: 28, step_mode: Instance, attributes: &alone })];
        let own_ = Some(&layout);
        let half = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("half"), entries: &[entry(0, f, crate::kit::picture()), entry(1, f, crate::kit::picture())] });
        let two = |flags: &[&str], groups: &[Option<&wgpu::BindGroupLayout>], buffers: &[Option<Buffer>], deep: bool| {
            let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("bake.wgsl"), source: wgpu::ShaderSource::Wgsl(wgsl::variant("bake.wgsl", flags).unwrap_or_else(|e| panic!("{e}")).into()) });
            let whole = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("bake"), bind_group_layouts: groups, immediate_size: 0 });
            let to = Some(wgpu::ColorTargetState { format: PLAIN, blend: None, write_mask: wgpu::ColorWrites::ALL });
            d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("bake"), layout: Some(&whole), multiview_mask: None, cache: None, primitive: Default::default(), multisample: Default::default(),
                vertex: wgpu::VertexState { module: &module, entry_point: Some("vertex"), compilation_options: Default::default(), buffers },
                fragment: Some(wgpu::FragmentState { module: &module, entry_point: Some("fragment"), compilation_options: Default::default(), targets: &[to.clone(), to] }),
                depth_stencil: deep.then(|| wgpu::DepthStencilState { format: wgpu::TextureFormat::Depth16Unorm, depth_write_enabled: Some(true), depth_compare: Some(wgpu::CompareFunction::Less), stencil: Default::default(), bias: Default::default() }),
            })
        };
        let empty = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: None, entries: &[] });
        let baking = [Some(&empty), Some(&layout)];
        Grove {
            swap: 8.0,
            leaf: kit.pipeline(d, "tree.wgsl", How { flags: &["LEAF"], own: own_, buffers: &mesh, soft: true, ..Default::default() }),
            wood: kit.pipeline(d, "tree.wgsl", How { own: own_, buffers: &mesh, ..Default::default() }),
            card: kit.pipeline(d, "card.wgsl", How { own: own_, buffers: &card, soft: true, ..Default::default() }),
            cast: [shade.pipe(d, "treecast.wgsl", &["LEAF"], Some(&layout), &mesh, true), shade.pipe(d, "treecast.wgsl", &[], Some(&layout), &mesh, true), shade.pipe(d, "treecast.wgsl", &["CARD"], Some(&layout), &card, true)],
            bake: [two(&["LEAF"], &baking, &mesh[..1], true), two(&[], &baking, &mesh[..1], true)], half: (two(&["HALF"], &[Some(&half)], &[], false), half),
            told: Flora { eye: [0.0; 4], view: [1000.0, 8.0, 0.35, 0.0], sun: [0.0, 1.0, 0.0, 0.0], kinds: std::array::from_fn(|i| if i % 2 == 1 { [0.0, 0.0, 1.0, 0.0] } else { [0.0; 4] }) },
            layout, own, table, low: 1.0, sampler, sheets, kinds: vec![None; b.kinds.min(KINDS)], weight, rows: Room::default(), cast_rows: Room::default(), near: vec![], casts: Default::default(),
        }
    }
    fn group(d: &wgpu::Device, layout: &wgpu::BindGroupLayout, table: &wgpu::Buffer, sampler: &wgpu::Sampler, sheets: &[wgpu::Texture; 6], cards: &[wgpu::Texture]) -> wgpu::BindGroup {
        let array = |t: &wgpu::Texture| t.create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::D2Array), ..Default::default() });
        let v = [array(&sheets[0]), array(&sheets[1]), array(&sheets[2]), sheets[3].create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::D2), ..Default::default() }), array(&cards[0]), array(&cards[1])];
        let mut entries = vec![wgpu::BindGroupEntry { binding: 0, resource: table.as_entire_binding() }, wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(sampler) }];
        entries.extend(v.iter().enumerate().map(|(i, v)| wgpu::BindGroupEntry { binding: 2 + i as u32, resource: TextureView(v) }));
        d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("flora"), layout, entries: &entries })
    }
    /// the table of kinds, its sampler and the six sheets, for a `Tracer`
    pub(crate) fn seen(&self) -> (&wgpu::Buffer, &wgpu::Sampler, &[wgpu::Texture; 6]) { (&self.table, &self.sampler, &self.sheets) }
    /// bytes on the card
    pub fn weight(&self) -> u64 { self.weight + self.rows.size() + self.cast_rows.size() }
    /// a kind of bark, with all its smaller ones
    pub fn bark(&self, g: &Gpu, i: usize, rgba: &[u8]) { write(&g.queue, &self.sheets[2], i as u32, rgba) }
    /// takes a species in, and takes the pictures of each of its kinds
    pub fn plant(&mut self, g: &Gpu, p: &Plant) {
        write(&g.queue, &self.sheets[0], p.row as u32, &p.leaf);
        write(&g.queue, &self.sheets[1], p.row as u32, &p.thin);
        let d = &g.device;
        for (k, t) in &p.grown {
            let small = t.corners.len() < 65_536;
            let buffer = |b: &[u8], usage| { let to = d.create_buffer(&wgpu::BufferDescriptor { label: Some("plant"), size: b.len().next_multiple_of(4) as u64, usage: usage | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }); g.queue.write_buffer(&to, 0, b); to };
            let mut short: Vec<u16> = if small { t.idx.iter().map(|i| *i as u16).collect() } else { vec![] };
            if short.len() % 2 == 1 { short.push(0) }
            let idx = if small { bytes(&short) } else { bytes(&t.idx) };
            self.weight += (idx.len() + core::mem::size_of_val(&t.corners[..])) as u64;
            self.kinds[*k] = Some(Up { corners: buffer(bytes::<Sprig>(&t.corners), wgpu::BufferUsages::VERTEX), idx: buffer(idx, wgpu::BufferUsages::INDEX), small, leaf_to: t.leaf_to, bark: t.bark, bark_to: t.bark_to, coarse: t.coarse, coarse_to: t.coarse_to, size: [t.height, t.radius], soon: p.soon, rows: p.rows });
            (self.told.kinds[k * 2], self.told.kinds[k * 2 + 1]) = ([t.height, t.radius, p.row as f32, p.bark as f32], [t.share, 1.0, p.soon, f32::from(u8::from(p.rows))]);
        }
        g.queue.write_buffer(&self.table, 0, bytes(&[self.told]));
        self.photograph(g, p);
    }
    fn photograph(&self, g: &Gpu, p: &Plant) {
        let d = &g.device;
        let big = [CELL * VIEWS[0] * 2, CELL * VIEWS[1] * 2];
        let make = |format, w| crate::kit::texture(d, w, big, format, wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING, 1).create_view(&Default::default());
        let (a, b, deep) = (make(PLAIN, "bake"), make(PLAIN, "bake"), make(wgpu::TextureFormat::Depth16Unorm, "bake"));
        // (what is drawn on cannot be looked at in the same breath)
        let blank = [0, 1].map(|_| sheet(d, "blank", [1, 1], 1, 1, PLAIN, wgpu::TextureUsages::empty()));
        let own = Self::group(d, &self.layout, &self.table, &self.sampler, &self.sheets, &blank);
        let mut e = d.create_command_encoder(&Default::default());
        for (k, _) in &p.grown {
            let t = self.kinds[*k].as_ref().unwrap();
            {
                let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("bake"), color_attachments: &[onto(&a), onto(&b)], depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: &deep, depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Discard }), stencil_ops: None }), ..Default::default() });
                r.set_bind_group(1, &own, &[]);
                t.bind(&mut r);
                for (pipe, part) in [(&self.bake[0], t.leaf(0)), (&self.bake[1], t.wood(1))] {
                    r.set_pipeline(pipe);
                    for f in 0..VIEWS[0] * VIEWS[1] {
                        let c = (CELL * 2) as f32;
                        r.set_viewport((f % VIEWS[0]) as f32 * c, (f / VIEWS[0]) as f32 * c, c, c, 0.0, 1.0);
                        let i = *k as u32 * 24 + f;
                        r.draw_indexed(part.clone(), 0, i..i + 1);
                    }
                }
            }
            let mut from = [a.clone(), b.clone()];
            for l in 0..CARD_LEVELS {
                let next = [4, 5].map(|s| one(&self.sheets[s], *k as u32, l));
                let look = d.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &self.half.1, entries: &[wgpu::BindGroupEntry { binding: 0, resource: TextureView(&from[0]) }, wgpu::BindGroupEntry { binding: 1, resource: TextureView(&from[1]) }] });
                let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("half"), color_attachments: &[onto(&next[0]), onto(&next[1])], ..Default::default() });
                r.set_pipeline(&self.half.0);
                r.set_bind_group(0, &look, &[]);
                r.draw(0..3, 0..1);
                drop(r);
                from = next;
            }
        }
        g.queue.submit([e.finish()]);
    }
    /// Sorts the trees near by into what each is drawn as. `all`: the trees of each piece near enough to have any; `sight`: what is seen.
    pub fn aim<'a>(&mut self, g: &Gpu, eye: &Eye, high: u32, sight: &[f32; 16], shade: &Boxes, sun: [f32; 4], seconds: f64, all: impl Iterator<Item = &'a [Tree]>) {
        let at = eye.eye.map(|v| v as f32);
        let px = high as f32 / (2.0 * (eye.fov.to_radians() / 2.0).tan() as f32);
        self.told.eye = [at[0], at[1], at[2], (seconds % 3600.0) as f32];
        self.told.view = [px, self.swap, 0.35, self.low];
        self.told.sun = sun;
        for i in 0..self.kinds.len() { if let Some(s) = self.kinds[i].as_ref().map(|k| k.soon) { self.told.kinds[i * 2 + 1][2] = self.soon(s) } }
        g.queue.write_buffer(&self.table, 0, bytes(&[self.told]));
        let reach = self.reach(px);
        let (mut near, mut cast): (Vec<(u32, Tree)>, [Vec<(u32, Tree)>; 2]) = Default::default();
        for t in all.flatten() {
            let to = [0, 1, 2].map(|i| t.at[i] - at[i]);
            let d = (to[0] * to[0] + to[1] * to[1] + to[2] * to[2]).sqrt();
            if d > reach || t.tall <= 0.0 { continue }
            let kind = t.set[0] as usize;
            let Some(Some(k)) = self.kinds.get(kind) else { continue };
            // (as `spared` of shaders/flora.wgsl has it for the pictures of them)
            if k.soon > 1.0 && self.low < 1.0 { let own = f32::from(t.set[2]) / 255.0; let far = if k.rows { (4.0 * self.low).min(1.0) } else { self.low * (0.7 + 0.3 * own) }; if d > crate::scene::LOW * far || !k.rows && own > self.low { continue } }
            let wide = k.size[1] * t.tall / k.size[0] * f32::from(t.turn[1]) / 65535.0 * 4.0;
            let ball = ([t.at[0], t.at[1] + t.tall / 2.0, t.at[2]], t.tall / 2.0 + wide);
            // (one that has fallen lies anywhere round its foot)
            let ball = if t.lean == [0; 2] { ball } else { (t.at, t.tall + wide) };
            for (c, to) in cast.iter_mut().enumerate() { if shade.holds(c, ball) { to.push((kind as u32, *t)) } }
            if !in_view(sight, ball) { continue }
            let dots = px / d.max(0.1) * (0.88 + 0.24 * f32::from(t.set[2]) / 255.0) / self.soon(k.soon);
            if dots < self.swap * 0.88 { continue }
            let of = |full: f32, thin: f32, least: f32| { let k = (least + (1.0 - least) * ((dots - thin) / (full - thin)).clamp(0.0, 1.0)) * 1.12 + 0.004; [0.13, 0.25, 0.5].iter().position(|b| k <= *b).map_or(0, |i| 3 - i) as u32 };
            near.push(((kind as u32) << 4 | of(17.0, 8.5, 0.3) << 2 | of(45.0, 10.0, 0.12), *t));
        }
        let mut rows: Vec<Tree> = Vec::with_capacity(near.len());
        near.sort_unstable_by_key(|n| n.0);
        self.near.clear();
        for part in near.chunk_by(|a, b| a.0 == b.0) { let (k, from) = (part[0].0 as usize, rows.len() as u32); rows.extend(part.iter().map(|p| p.1)); self.near.push((k >> 4, k >> 2 & 3, k & 3, from..rows.len() as u32)) }
        self.rows.fill(g, &rows);
        rows.clear();
        for (to, cast) in self.casts.iter_mut().zip(&mut cast) {
            cast.sort_unstable_by_key(|n| n.0);
            to.clear();
            for part in cast.chunk_by(|a, b| a.0 == b.0) { let from = rows.len() as u32; rows.extend(part.iter().map(|p| p.1)); to.push((part[0].0 as usize, from..rows.len() as u32)) }
        }
        self.cast_rows.fill(g, &rows);
    }
    /// so many times nearer than a tree a kind is let go: a low plant sooner still where fewer are wanted
    fn soon(&self, s: f32) -> f32 { if s > 1.0 { s / self.low.clamp(0.25, 1.0) } else { s } }
    /// how far a tree is a mesh, or throws its shadow as one
    fn reach(&self, px: f32) -> f32 { (px / self.swap * 1.12 / 0.88).max(130.0) }
    /// how far that is in a picture `high` dots high
    pub fn within(&self, eye: &Eye, high: u32) -> f32 { self.reach(high as f32 / (2.0 * (eye.fov.to_radians() / 2.0).tan() as f32)) }
    /// draws the shadows into box `c`; `far`: the rows of trees that are in it
    pub fn cast<'a>(&self, r: &mut wgpu::RenderPass, c: usize, far: impl Iterator<Item = &'a (wgpu::Buffer, u32)>) -> u32 {
        r.set_bind_group(1, &self.own, &[]);
        let mut n = 0;
        if c < 2 {
            let Some(rows) = &self.cast_rows.0 else { return 0 };
            r.set_vertex_buffer(1, rows.slice(..));
            for leaf in [true, false] {
                r.set_pipeline(&self.cast[usize::from(!leaf)]);
                for (k, part) in &self.casts[c] { let t = self.kinds[*k].as_ref().unwrap(); let of = if leaf { t.leaf(CAST[c]) } else { t.wood(CAST[c]) }; if of.is_empty() { continue } t.bind(r); r.draw_indexed(of, 0, part.clone()); n += 1 }
            }
        } else {
            r.set_pipeline(&self.cast[2]);
            for (b, many) in far { r.set_vertex_buffer(0, b.slice(..)); r.draw(0..6, 0..*many); n += 1 }
        }
        n
    }
    /// draws them; gives back how many triangles and how many draws it took
    pub fn draw<'a>(&self, r: &mut wgpu::RenderPass, far: impl Iterator<Item = &'a (wgpu::Buffer, u32)>) -> [u32; 2] {
        r.set_bind_group(1, &self.own, &[]);
        let mut n = [0; 2];
        if let Some(rows) = &self.rows.0 {
            for leaf in [false, true] {
                r.set_pipeline(if leaf { &self.leaf } else { &self.wood });
                r.set_vertex_buffer(1, rows.slice(..));
                for (k, l, w, part) in &self.near {
                    let t = self.kinds[*k].as_ref().unwrap();
                    let of = if leaf { t.leaf(*l) } else { t.wood(*w) };
                    // (a bare one has no leaves to draw)
                    if of.is_empty() { continue }
                    t.bind(r);
                    r.draw_indexed(of.clone(), 0, part.clone());
                    n = [n[0] + of.len() as u32 / 3 * part.len() as u32, n[1] + 1];
                }
            }
        }
        r.set_pipeline(&self.card);
        for (b, many) in far { r.set_vertex_buffer(0, b.slice(..)); r.draw(0..6, 0..*many); n = [n[0] + many * 2, n[1] + 1] }
        n
    }
}
impl Up {
    fn bind(&self, r: &mut wgpu::RenderPass) { r.set_vertex_buffer(0, self.corners.slice(..)); r.set_index_buffer(self.idx.slice(..), if self.small { wgpu::IndexFormat::Uint16 } else { wgpu::IndexFormat::Uint32 }) }
}
