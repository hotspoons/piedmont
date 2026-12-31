//! The map on the card: squares of triangles that never change under a camera that does, and what is written over them. It
//! is drawn on a picture of its own, as large as it is on the screen, and laid on the screen with the words. The drawing
//! order is the painter's: land, water and paths, buildings (which hide each other by depth), roads from the least to
//! the greatest, bridges, the way. `piedmont-view`'s map/ says what is on it.
use crate::{data::bytes, kit::{entry, picture, texture}, scene::Room, wgsl, Gpu, SAMPLES};
use std::collections::BTreeMap;
use wgpu::{util::DeviceExt, BufferUsages, ShaderStages, TextureFormat, TextureUsages, VertexFormat as F};

/// a corner of a line: where, the way out from its middle in 8192ths, how high and how far out in hundredths of a metre, what kind of line, 1 for a dark edge, and nothing twice
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Stroke { pub at: [f32; 2], pub out: [i16; 2], pub high: i16, pub half: i16, pub kind: [u8; 4] }
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Patch { pub at: [f32; 2], pub kind: u32 }
/// a corner of what is written, in dots of the map's picture; `uv`: where on the shapes, less than nothing for none; `grow`: how much fatter than the shape
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Ink { pub at: [f32; 2], pub uv: [f32; 2], pub ink: [u8; 4], pub grow: f32 }
#[derive(Clone, Debug, PartialEq)]
pub struct Mesh<T> { pub v: Vec<T>, pub i: Vec<u32> }
impl<T> Default for Mesh<T> { fn default() -> Self { Mesh { v: vec![], i: vec![] } } }
/// how many kinds of road are drawn one after the other, everywhere the first before the second
pub const RUNS: usize = 5;
/// One square of the map. `blocks`: tenths of a metre east, north and up, and thousandths of the light on it; `runs`: which part of `roads` each kind is
#[derive(Clone, Debug, Default)]
pub struct Sheet { pub fills: Mesh<Patch>, pub blocks: Mesh<[i16; 4]>, pub under: Mesh<Stroke>, pub roads: Mesh<Stroke>, pub runs: [[u32; 2]; RUNS], pub decks: Mesh<Stroke> }
#[derive(Clone)]
struct Part { v: wgpu::Buffer, i: wgpu::Buffer, n: u32 }
#[derive(Clone)]
struct Up { fills: Option<Part>, blocks: Option<Part>, under: Option<Part>, roads: Option<Part>, runs: [[u32; 2]; RUNS], decks: Option<Part>, weight: u64 }
/// one picture of the map
pub struct Look<'a> {
    /// columns; the squares are told from what it looks at
    pub clip: [f32; 16],
    /// left, top, width and height on the screen, dots; how round its corners are; dots to a point of the interface, and the lens in dots
    pub at: [u32; 4], pub round: f32, pub dot: f32, pub focal: f32, pub haze: [f32; 4],
    /// colour, and how much of it is there; the least width in points
    pub lines: [[f32; 4]; 10], pub least: [f32; 10], pub fills: [[f32; 4]; 5], pub roof: [f32; 4], pub casing: [f32; 3], pub ground: [f32; 3],
    /// the squares in sight and how far each is from what it looks at, metres; which kinds of road are drawn; whether bridges throw a shadow
    pub sheets: &'a [(u64, [f32; 2])], pub runs: [bool; RUNS], pub shadow: bool, pub way: Option<[f32; 2]>,
    pub ink: &'a [Ink],
    /// it has the screen to itself: the world behind it is not drawn. And whether what is far off goes under a veil
    pub whole: bool, pub veil: bool,
}
#[repr(C)]
#[derive(Clone, Copy)]
struct View { clip: [f32; 16], size: [f32; 4], haze: [f32; 4], line: [[f32; 4]; 10], least: [[f32; 4]; 10], fill: [[f32; 4]; 5], roof: [f32; 4], casing: [f32; 4] }
struct Paper { size: [u32; 2], many: wgpu::TextureView, deep: wgpu::TextureView, one: wgpu::TextureView, lay: wgpu::BindGroup }
/// what there is to draw in this picture
struct Plan { sheets: Vec<u64>, runs: [bool; RUNS], blocks: bool, shadow: bool, way: bool, ink: u32, ground: [f32; 3], whole: bool }
pub struct Chart { fill: wgpu::RenderPipeline, line: wgpu::RenderPipeline, block: wgpu::RenderPipeline, ink: wgpu::RenderPipeline, lay: wgpu::RenderPipeline, view: wgpu::Buffer, place: wgpu::Buffer, shapes: Shapes, ready: bool, group: wgpu::BindGroup, layouts: [wgpu::BindGroupLayout; 2], sheets: BTreeMap<u64, Up>, way: Option<Part>, spots: Room, written: Room, paper: Option<Paper>, plan: Option<Plan>, /** how many draws the last one had */ pub draws: u32 }
#[derive(Clone)]
struct Shapes(wgpu::TextureView);
impl Shapes {
    fn of(g: &Gpu, b: &[u8], [width, height]: [u32; 2]) -> Shapes {
        let t = g.device.create_texture_with_data(&g.queue, &wgpu::TextureDescriptor { label: Some("shapes"), size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 }, mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: TextureFormat::R8Unorm, usage: TextureUsages::TEXTURE_BINDING, view_formats: &[], texture_binding_view_dimension: None }, Default::default(), b);
        Shapes(t.create_view(&Default::default()))
    }
}

const FORM: TextureFormat = TextureFormat::Rgba8Unorm;
const DEEP: TextureFormat = TextureFormat::Depth32Float;
/// the ways one square is drawn in: points wider, flat, how much of it, is it the way
const HOWS: [[f32; 4]; 5] = [[0.0, 0.0, 1.0, 0.0], [1.1, 0.0, 1.0, 0.0], [2.0, 1.0, 0.4, 0.0], [1.4, 0.0, 1.0, 1.0], [0.0, 0.0, 1.0, 1.0]];

impl Chart {
    /// all but the shapes that its words are made of, which take a while and come later
    pub fn new(g: &Gpu, format: TextureFormat) -> Chart { Chart::with(g, format, Shapes::of(g, &[0], [1; 2])) }
    /// `b`: one number for each dot, how far it is from the edge of what is drawn there, the edge being in the middle
    pub fn shapes(&mut self, g: &Gpu, b: &[u8], size: [u32; 2]) { (self.shapes, self.ready) = (Shapes::of(g, b, size), true); self.group = Self::group(g, &self.layouts[0], &self.view, &self.shapes) }
    /// has it its shapes?
    pub fn ready(&self) -> bool { self.ready }
    fn group(g: &Gpu, layout: &wgpu::BindGroupLayout, view: &wgpu::Buffer, shapes: &Shapes) -> wgpu::BindGroup {
        let l = wgpu::FilterMode::Linear;
        let held = g.device.create_sampler(&wgpu::SamplerDescriptor { mag_filter: l, min_filter: l, ..Default::default() });
        g.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("chart"), layout, entries: &[wgpu::BindGroupEntry { binding: 0, resource: view.as_entire_binding() }, wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&shapes.0) }, wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&held) }] })
    }
    fn with(g: &Gpu, format: TextureFormat, shapes: Shapes) -> Chart {
        let d = &g.device;
        let uniform = wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None };
        let layout = |entries: &[_]| d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("chart"), entries });
        let one = layout(&[entry(0, ShaderStages::VERTEX_FRAGMENT, uniform), entry(1, ShaderStages::FRAGMENT, picture()), entry(2, ShaderStages::FRAGMENT, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering))]);
        let two = layout(&[entry(0, ShaderStages::VERTEX_FRAGMENT, uniform), entry(1, ShaderStages::FRAGMENT, picture())]);
        let buffer = |size, label| d.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size, usage: BufferUsages::UNIFORM | BufferUsages::COPY_DST, mapped_at_creation: false });
        let (view, place) = (buffer(core::mem::size_of::<View>() as u64, "chart"), buffer(48, "chart's place"));
        let group = Self::group(g, &one, &view, &shapes);
        let module = |p: &str| d.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("chart"), source: wgpu::ShaderSource::Wgsl(wgsl::variant(p, &[]).unwrap_or_else(|e| panic!("{e}")).into()) });
        let (drawing, laying) = (module("chart.wgsl"), module("chartlay.wgsl"));
        let make = |module: &wgpu::ShaderModule, layout: &wgpu::BindGroupLayout, vs: &str, fs: &str, buffers: &[Option<wgpu::VertexBufferLayout>], depth: Option<bool>, onto: TextureFormat| {
            let l = d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("chart"), bind_group_layouts: &[Some(layout)], immediate_size: 0 });
            // (the map's own picture is laid over itself as a page does it, with the colour already made less)
            let blend = if depth.is_some() { wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING } else { wgpu::BlendState::ALPHA_BLENDING };
            d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("chart"), layout: Some(&l), multiview_mask: None, cache: None, primitive: Default::default(),
                vertex: wgpu::VertexState { module, entry_point: Some(vs), compilation_options: Default::default(), buffers },
                depth_stencil: depth.map(|solid| wgpu::DepthStencilState { format: DEEP, depth_write_enabled: Some(solid), depth_compare: Some(if solid { wgpu::CompareFunction::LessEqual } else { wgpu::CompareFunction::Always }), stencil: Default::default(), bias: Default::default() }),
                multisample: wgpu::MultisampleState { count: if depth.is_some() { SAMPLES } else { 1 }, ..Default::default() },
                fragment: Some(wgpu::FragmentState { module, entry_point: Some(fs), compilation_options: Default::default(), targets: &[Some(wgpu::ColorTargetState { format: onto, blend: Some(blend), write_mask: wgpu::ColorWrites::ALL })] }),
            })
        };
        let at = |shader_location, format, offset| wgpu::VertexAttribute { shader_location, format, offset };
        let spot = [at(4, F::Float32x2, 0), at(5, F::Float32x4, 8)];
        let spot = || Some(wgpu::VertexBufferLayout { array_stride: 24, step_mode: wgpu::VertexStepMode::Instance, attributes: &spot });
        let of = |array_stride, attributes| Some(wgpu::VertexBufferLayout { array_stride, step_mode: wgpu::VertexStepMode::Vertex, attributes });
        let (stroke, patch, block, ink) = ([at(0, F::Float32x2, 0), at(1, F::Sint16x2, 8), at(2, F::Sint16x2, 12), at(3, F::Uint8x4, 16)], [at(0, F::Float32x2, 0), at(1, F::Uint32, 8)], [at(0, F::Sint16x4, 0)], [at(0, F::Float32x2, 0), at(1, F::Float32x2, 8), at(2, F::Unorm8x4, 16), at(3, F::Float32, 20)]);
        Chart {
            fill: make(&drawing, &one, "fill", "drawn", &[of(12, &patch), spot()], Some(false), FORM), line: make(&drawing, &one, "line", "drawn", &[of(20, &stroke), spot()], Some(false), FORM), block: make(&drawing, &one, "block", "drawn", &[of(8, &block), spot()], Some(true), FORM),
            ink: make(&drawing, &one, "ink", "written", &[of(24, &ink)], Some(false), FORM), lay: make(&laying, &two, "vertex", "fragment", &[], None, format),
            view, place, shapes, ready: false, group, layouts: [one, two], sheets: BTreeMap::new(), way: None, spots: Room::default(), written: Room::default(), paper: None, plan: None, draws: 0,
        }
    }
    /// one that has the same squares and draws on something of another format, as the last one was told to
    pub(crate) fn like(&self, g: &Gpu, format: TextureFormat) -> Chart { Chart { sheets: self.sheets.clone(), way: self.way.clone(), ready: self.ready, ..Chart::with(g, format, self.shapes.clone()) } }
    fn part<T: Copy>(g: &Gpu, m: &Mesh<T>) -> Option<Part> {
        if m.i.is_empty() { return None }
        // (written and not mapped: a browser may refuse to map several megabytes at once)
        let of = |b: &[u8], usage| { let to = g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("chart"), size: b.len() as u64, usage: usage | BufferUsages::COPY_DST, mapped_at_creation: false }); g.queue.write_buffer(&to, 0, b); to };
        Some(Part { v: of(bytes(&m.v), BufferUsages::VERTEX), i: of(bytes(&m.i), BufferUsages::INDEX), n: m.i.len() as u32 })
    }
    pub fn put(&mut self, g: &Gpu, key: u64, s: &Sheet) {
        let parts = [Self::part(g, &s.fills), Self::part(g, &s.blocks), Self::part(g, &s.under), Self::part(g, &s.roads), Self::part(g, &s.decks)];
        let weight = parts.iter().flatten().map(|p| p.v.size() + p.i.size()).sum();
        let [fills, blocks, under, roads, decks] = parts;
        self.sheets.insert(key, Up { fills, blocks, under, roads, runs: s.runs, decks, weight });
    }
    pub fn drop(&mut self, key: u64) { self.sheets.remove(&key); }
    /// another map: nothing of the last one is left
    pub fn clear(&mut self) { self.sheets.clear(); self.way = None; self.hide() }
    pub fn has(&self, key: u64) -> bool { self.sheets.contains_key(&key) }
    /// the way that is drawn over the roads; an empty one is none
    pub fn way(&mut self, g: &Gpu, m: &Mesh<Stroke>) { self.way = Self::part(g, m) }
    /// bytes on the card
    pub fn weight(&self) -> u64 { self.sheets.values().map(|s| s.weight).sum::<u64>() + self.spots.size() + self.written.size() + self.paper.as_ref().map_or(0, |p| u64::from(p.size[0]) * u64::from(p.size[1]) * (u64::from(SAMPLES) * 8 + 4)) }
    pub(crate) fn whole(&self) -> bool { self.plan.as_ref().is_some_and(|p| p.whole) }
    /// there is no map in the pictures from now on
    pub fn hide(&mut self) { self.plan = None; self.paper = None }
    /// what the next pictures have, on a screen of that size
    pub fn look(&mut self, g: &Gpu, l: &Look, screen: [u32; 2]) {
        let (d, size) = (&g.device, [l.at[2].max(1), l.at[3].max(1)]);
        if self.paper.as_ref().is_none_or(|p| p.size != size) {
            self.paper = None;
            let make = |w, format, usage, samples| texture(d, w, size, format, TextureUsages::RENDER_ATTACHMENT | usage, samples).create_view(&Default::default());
            let one = make("chart", FORM, TextureUsages::TEXTURE_BINDING, 1);
            let lay = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("chart"), layout: &self.layouts[1], entries: &[wgpu::BindGroupEntry { binding: 0, resource: self.place.as_entire_binding() }, wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&one) }] });
            self.paper = Some(Paper { size, many: make("chart's dots", FORM, TextureUsages::empty(), SAMPLES), deep: make("chart's depth", DEEP, TextureUsages::empty(), SAMPLES), one, lay });
        }
        let (w, h) = (size[0] as f32, size[1] as f32);
        let v = View { clip: l.clip, size: [w, h, l.focal, l.dot], haze: l.haze, line: l.lines, least: l.least.map(|m| [m, 0.0, 0.0, 0.0]), fill: l.fills, roof: l.roof, casing: [l.casing[0], l.casing[1], l.casing[2], 1.0] };
        g.queue.write_buffer(&self.view, 0, bytes(&[v]));
        let at = l.at.map(|v| v as f32);
        g.queue.write_buffer(&self.place, 0, bytes(&[at, [screen[0] as f32, screen[1] as f32, l.round, if l.whole { 0.0 } else { l.dot.max(1.0) }], [1.0, f32::from(u8::from(l.veil)), 0.0, 0.0]]));
        let there: Vec<_> = l.sheets.iter().filter(|s| self.sheets.contains_key(&s.0)).collect();
        // (every square in every way there is to draw one, and last the way)
        let mut spots: Vec<[f32; 6]> = Vec::with_capacity(there.len() * 3 + 2);
        for h in &HOWS[..3] { spots.extend(there.iter().map(|(_, [x, y])| [*x, *y, h[0], h[1], h[2], h[3]])) }
        let to = l.way.unwrap_or([0.0; 2]);
        spots.extend(HOWS[3..].iter().map(|h| [to[0], to[1], h[0], h[1], h[2], h[3]]));
        self.spots.fill(g, &spots);
        if !l.ink.is_empty() { self.written.fill(g, l.ink); }
        self.plan = Some(Plan { sheets: there.iter().map(|s| s.0).collect(), runs: l.runs, blocks: l.roof[3] > 0.0, shadow: l.shadow, way: l.way.is_some() && self.way.is_some(), ink: l.ink.len() as u32, ground: l.ground, whole: l.whole });
    }
    /// Where the pane begins that it is laid on. (Its numbers are the last picture's own, so a map in each of two panes is told what it looks at before each.)
    pub(crate) fn pane(&self, g: &Gpu, origin: [u32; 2]) { if self.plan.is_some() { g.queue.write_buffer(&self.place, 40, bytes(&origin.map(|v| v as f32))) } }
    /// draws the map's own picture
    pub(crate) fn draw(&mut self, e: &mut wgpu::CommandEncoder) {
        let (Some(p), Some(to), Some(spots)) = (&self.plan, &self.paper, &self.spots.0) else { return };
        let [r, g, b] = p.ground.map(f64::from);
        let mut pass = e.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("chart"), timestamp_writes: None, occlusion_query_set: None, multiview_mask: None,
            color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: &to.many, depth_slice: None, resolve_target: Some(&to.one), ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color { r, g, b, a: 1.0 }), store: wgpu::StoreOp::Discard } })],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: &to.deep, depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Discard }), stencil_ops: None }),
        });
        pass.set_bind_group(0, &self.group, &[]);
        pass.set_vertex_buffer(1, spots.slice(..));
        let (n, mut draws) = (p.sheets.len() as u32, 0);
        let sheets: Vec<&Up> = p.sheets.iter().filter_map(|k| self.sheets.get(k)).collect();
        // (one that was let go since it was looked for)
        if sheets.len() as u32 != n { return }
        let mut all = |pass: &mut wgpu::RenderPass, how: u32, of: &dyn Fn(&Up) -> Option<(&Part, [u32; 2])>| for (i, (part, [from, many])) in sheets.iter().enumerate().filter_map(|(i, s)| Some((i as u32 + how * n, of(s)?))) {
            if many == 0 { continue }
            pass.set_vertex_buffer(0, part.v.slice(..));
            pass.set_index_buffer(part.i.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed(from..from + many, 0, i..i + 1);
            draws += 1;
        };
        fn full(p: &Option<Part>) -> Option<(&Part, [u32; 2])> { p.as_ref().map(|p| (p, [0, p.n])) }
        pass.set_pipeline(&self.fill);
        all(&mut pass, 0, &|s| full(&s.fills));
        pass.set_pipeline(&self.line);
        all(&mut pass, 0, &|s| full(&s.under));
        if p.blocks { pass.set_pipeline(&self.block); all(&mut pass, 0, &|s| full(&s.blocks)); pass.set_pipeline(&self.line) }
        // every edge first, then every road from the least: where roads meet there is no line across
        for how in [1, 0] { for k in (0..RUNS).filter(|k| p.runs[*k]) { all(&mut pass, how, &|s| s.roads.as_ref().map(|r| (r, s.runs[k]))) } }
        if p.shadow { all(&mut pass, 2, &|s| full(&s.decks)) }
        all(&mut pass, 0, &|s| full(&s.decks));
        if let Some(w) = self.way.as_ref().filter(|_| p.way) {
            pass.set_vertex_buffer(0, w.v.slice(..));
            pass.set_index_buffer(w.i.slice(..), wgpu::IndexFormat::Uint32);
            for i in 0..2 { pass.draw_indexed(0..w.n, 0, 3 * n + i..3 * n + i + 1) }
            draws += 2;
        }
        if let Some(b) = self.written.0.as_ref().filter(|_| p.ink > 0) {
            pass.set_pipeline(&self.ink);
            pass.set_vertex_buffer(0, b.slice(..));
            pass.draw(0..p.ink, 0..1);
            draws += 1;
        }
        self.draws = draws;
    }
    /// and puts it on the screen
    pub(crate) fn lay(&self, r: &mut wgpu::RenderPass) {
        let (Some(_), Some(to)) = (&self.plan, &self.paper) else { return };
        r.set_pipeline(&self.lay);
        r.set_bind_group(0, &to.lay, &[]);
        r.draw(0..6, 0..1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_corner_is_as_long_as_its_pipeline_says() { assert_eq!((core::mem::size_of::<Stroke>(), core::mem::size_of::<Patch>(), core::mem::size_of::<Ink>()), (20, 12, 24)) }
}
