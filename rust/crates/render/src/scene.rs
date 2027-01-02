//! The pieces of a map on the card, and a picture of them.
use crate::{air::{Air, Traffic}, bolt::Bolt, stars::Stars};
use crate::{chart::Chart, clouds::Clouding, data::*, grove::Grove, lights::Lights, kit::{entry, levels, photo, picture, How, Kit}, meadow::Meadow, portrait::{Portrait, Sitter}, post::{onto, within, Post, Target}, shade::Shade, swell::Bands, round::{Round, Rounds, Sees, Wet}, puffs::Puffs, veils::Veils, things::Things, timer::Timer, Gpu};
use std::{collections::{BTreeMap, HashMap, HashSet}, sync::Arc};
pub(crate) mod traced;
pub(crate) mod inner;
pub(crate) mod view;
use view::{sized, Pane, View};

#[derive(Clone)]
struct Up { feet: Arc<Vec<Foot>>, /** the feet of what was taken off since the piece was made */ lost: HashSet<[i32; 2]>, /** which corners each building is */ stood: Arc<Vec<([u64; 2], [u32; 2])>>, lamps: Arc<Vec<Lamp>>, props: Arc<Vec<Thing>>, /** wires, and how many pieces of them */ wires: Option<(wgpu::Buffer, u32)>, weight: u64, photo_weight: u64, round: ([f32; 3], f32), ground: wgpu::Buffer, idx: wgpu::Buffer, grid: u64, count: u32, photo: wgpu::TextureView, own: wgpu::BindGroup, houses: Option<(wgpu::Buffer, wgpu::Buffer, u32, u32)>, deep: u32, ways: Option<(wgpu::Buffer, wgpu::Buffer, u32)>, water: Option<(wgpu::Buffer, wgpu::Buffer, u32)>, /** the trees here too: only near by is each looked at */ trees: Option<(Arc<Vec<Tree>>, (wgpu::Buffer, u32))>, /** the low plants, and a ball round each `HEAP` of them */ low: Option<(Arc<Vec<Tree>>, Arc<Vec<([f32; 3], f32)>>, (wgpu::Buffer, u32))>, /** what may lie about, and a ball round each `HEAP` of it */ litter: Arc<(Vec<Thing>, Vec<([f32; 3], f32)>)> }
/// low plants that are looked at together, and how far off the last of them is drawn, m
const HEAP: usize = 64;
/// m: from how far off a cup in the gutter is drawn, and how near it has a shadow of its own
const LITTER: f32 = 60.0;
const SHADED: f32 = 14.0;
/// How much lies about at a place kept so well (`amount` of shaders/stuff.wgsl, by `litter` of `lived-in` in world/upkeep.ts); `menu`: the upkeep asked for.
fn lies(kept: f32, menu: f32, shows: f32) -> f32 {
    let a = (0.26 * (1.0 + menu).min(1.0) + menu.max(0.0)).min(1.0);
    (a + ((kept - 0.5) * 0.6 + (kept - 0.44).max(0.0) * (shows - 0.6)) * (a * 3.0).min(1.0)).clamp(0.0, 0.85)
}
/// (`spared` of shaders/flora.wgsl has the same)
pub const LOW: f32 = 260.0;
/// a tile of the far ground
#[derive(Clone)]
struct Land { weight: u64, round: ([f32; 3], f32), ground: wgpu::Buffer, own: wgpu::BindGroup, /** where its posts are, for the walls round what is left out of it */ posts: Arc<Vec<[f32; 3]>>, /** m: how deep a wall hangs */ deep: f32, /** the trees that stand on each quarter until finer ground brings its own; none: nobody looked for any */ trees: Option<Arc<[Wood; 4]>> }
/// here too: only near by is each looked at
type Wood = (Vec<Tree>, Option<(wgpu::Buffer, u32)>);
/// m: a tree of the far ground stands for all that grow so near to it
pub const SPREAD: f64 = 9.0;
/// what a tree is known by
fn foot(t: &Tree) -> [i32; 2] { [t.at[0], t.at[2]].map(|v| (f64::from(v) * 10.0).round() as i32) }
fn beside(a: &[i32; 2], b: &[i32; 2]) -> bool { (0..2).map(|i| (f64::from(a[i] - b[i]) / 10.0).powi(2)).sum::<f64>() < SPREAD * SPREAD }
/// A tile of which something is left out: what, its own triangles, and the walls round that
#[derive(Clone)]
struct Hollow { quarters: [bool; 4], cut: Vec<(u32, u32, u32)>, idx: wgpu::Buffer, n: u32, walls: wgpu::Buffer, m: u32 }
/// `all`: by level, column and row; `shown`: which quarters of which are drawn; `idx`: the triangles they all have, a quarter after the other, and how many of a quarter
/// the corners of a tile of the far ground that are its posts; those of its walls follow
const POSTS: usize = ((QUADS + 1) * (QUADS + 1)) as usize;
#[derive(Clone, Default)]
struct Lands { all: BTreeMap<(u32, u32, u32), Land>, shown: Vec<((u32, u32, u32), [bool; 4], Vec<(u32, u32, u32)>)>, hollow: BTreeMap<(u32, u32, u32), Hollow>, idx: Option<(wgpu::Buffer, u32)>, /** its trees that fell, as they stood */ felled: BTreeMap<[i32; 2], Tree> }
piedmont_tune::knobs! {
    /// from how far off things are drawn
    pub struct Far "far", "Draw distance" in "day" {
        props: "Roadside object distance", "m", [50.0, 1500.0, 10.0], 420.0, "How far away signs, poles, benches and parked cars are drawn. Small ones disappear sooner." in "street";
        trees: "Flat tree size", "px/m", [2.0, 40.0, 1.0], 8.0, "Trees that look smaller than this turn flat. Lower keeps more full trees and costs more.";
        low: "Undergrowth and crops", "x", [0.0, 1.0, 0.05], 1.0, "Shrubs, ferns, weeds and crops: lower is thinner, nearer and faster. Below 0.25 fields become bare too. 0: none.";
        close: "Street detail distance", "x", [0.5, 1.0, 0.05], 1.0, "How far away cracks, patches, stones and weeds are drawn. Lower is faster." in "street";
        lamps: "Street light distance", "m", [70.0, 250.0, 5.0], 235.0, "Farther lamps still glow but light nothing around them." in "night";
    }
}
piedmont_tune::knobs! {
    /// how well places are kept
    pub struct Worn "worn", "Upkeep" in "street" {
        shows: "Dirt and wear", "x", [0.6, 2.5, 0.1], 1.1, "How much faster badly kept places get dirty. Well-kept places are not affected.";
    }
}
pub struct Scene {
    pub far: Far, pub sees: Sees,
    /// Who looks when nobody else is named (`draw`). Whoever draws several may take it for one of them, and then it is not there twice.
    pub first: Option<View>,
    kit: Kit, wire: wgpu::RenderPipeline, line: wgpu::RenderPipeline, shade: Shade, post: Post, ground: wgpu::RenderPipeline, road: wgpu::RenderPipeline, house: wgpu::RenderPipeline, front: wgpu::RenderPipeline, block: wgpu::RenderPipeline, sky: wgpu::RenderPipeline, flat: wgpu::RenderPipeline,
    own: wgpu::BindGroupLayout, /** what is read for names on buildings: letters and the map's logos */ names: (wgpu::BindGroupLayout, wgpu::TextureView, wgpu::BindGroup, u64, wgpu::TextureView), pieces: BTreeMap<(u32, u32), Up>, /** those that are here and not drawn */ veiled: BTreeMap<(u32, u32), Up>, /** the buildings that are drawn hollow, and what furniture is drawn with */ inners: BTreeMap<[u64; 2], inner::In>, stuff: wgpu::RenderPipeline, lands: Lands, blocks: Room, rects: Room, lines: Room, /** the sheet of letters, and which it is */ letters: (wgpu::BindGroupLayout, Option<(wgpu::Texture, wgpu::BindGroup)>, u64), /** the vehicle the menu shows, a dot of nothing where there is none, and what the last picture of it took: triangles and draws */ portrait: (Portrait, wgpu::TextureView, [u32; 2]), grove: Option<Grove>, meadow: Meadow, things: Things, lights: Lights, puffs: Puffs, stars: Stars, bolt: Bolt, /** the air traffic */ air: Air, veils: Veils, clouds: Clouding, falling: (wgpu::RenderPipeline, wgpu::Buffer, wgpu::BindGroupLayout), /** streams and ponds, the sea, what they read, and the sea's numbers */ water: (wgpu::RenderPipeline, wgpu::RenderPipeline, wgpu::BindGroupLayout, wgpu::Buffer), /** the waves, drawn once a picture */ bands: Option<(Bands, Rounds)>, /** another whenever what lies on the ground is */ stamp: u64, fixed: u64, /** the map */ pub chart: Chart, /** what was broken off, and is in no piece any more */ pub gone: HashSet<[i32; 2]>, /** `Solid::raised` as it was seen last */ pub raised: u64, /** pieces that are to be made anew: something stands on them again */ stale: std::collections::BTreeSet<(u32, u32)>, /** what is loose, by its number: its things and its tree as they stood */ pub loose: HashMap<u32, (Vec<Thing>, Option<Tree>)>, /** trees that have fallen or do */ pub fallen: Vec<Tree>,
    /// what the menu shows of a vehicle, for the next picture alone
    pub sitter: Option<Sitter>,
    /// what is written has no gap, so that nothing behind it needs to be drawn: for the next picture
    pub covered: bool,
    /// draws in the place of all below, from the same pieces (`piedmont-rays`); none unless somebody asked for it
    pub tracer: Option<Box<dyn traced::Tracer>>,
    /// the buildings are drawn, the trees, and the grass
    pub houses: bool, pub trees: bool, pub grass: bool,
    /// why there is none, although somebody asked for it
    pub refused: Option<String>,
    /// of the last picture
    pub triangles: u32, pub draws: u32,
}
/// stretches of road that are lower than the sea and dry, at most (shaders/water.wgsl)
pub const DRY: usize = 24;
/// what is in a picture and is another in every one
pub struct Shot<'a> { pub eye: Eye, pub sky: &'a Sky, pub clouds: Option<&'a Clouds>, pub weather: Weather, /** a picture on its own: what is built up over several is built up for it */ pub still: bool, pub blocks: &'a [Block], pub things: &'a [Thing], /** fire, smoke, flashes and streaks */ pub puffs: &'a [Puff], /** triangles for this picture alone, and those that stay while their number does */ pub veils: &'a [Veil], pub built: (u64, &'a [Veil]), /** the lights of what drives, the most wanted first */ pub lamps: &'a [Lamp], /** how many of them have a switch of their own, and how lit those are */ pub own: (usize, f32), pub rects: &'a [Rect], pub letters: Option<Letters<'a>>, pub seconds: f64, /** how high the sea stands, if any can be seen, and how far it is drawn, m */ pub sea: Option<[f32; 2]>, /** the waves on it, and on ponds */ pub swell: &'a Swell, /** where there is none, though the ground is lower: roads into a tunnel, `DRY` at most, each from where to where, and how far beside it */ pub dry: &'a [[f32; 5]], /** under a roof: all that is seen of the open is seen through these */ pub holes: Option<&'a [[[f32; 3]; 4]]>, /** lines over the picture: handles, outlines, a grid */ pub lines: &'a [Line], /** how high the ground is, by metres east and south */ pub ground: &'a dyn Fn(f64, f64) -> Option<f64> }
/// a buffer that is made anew when it is too small
#[derive(Default, Clone)]
pub(crate) struct Room(pub(crate) Option<wgpu::Buffer>);
impl Room {
    pub(crate) fn size(&self) -> u64 { self.0.as_ref().map_or(0, wgpu::Buffer::size) }
    pub(crate) fn fill<T: Copy>(&mut self, g: &Gpu, v: &[T]) -> &wgpu::Buffer {
        let need = core::mem::size_of_val(v) as u64;
        if self.0.as_ref().is_none_or(|b| b.size() < need) { self.0 = Some(g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("rows"), size: need.next_power_of_two().max(16_384), usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false })) }
        let b = self.0.as_ref().unwrap();
        if need > 0 { g.queue.write_buffer(b, 0, bytes(v)) }
        b
    }
}
impl Scene {
    /// the air traffic in the next picture; none: there is none, and nothing of it stays on the card
    pub fn fly(&mut self, g: &Gpu, t: Option<&Traffic>) { self.air.aim(g, &self.kit, t) }
    pub fn new(g: &Gpu, format: wgpu::TextureFormat, stuff: &Stuff) -> Self {
        use wgpu::{vertex_attr_array as attrs, VertexBufferLayout as Buffer, VertexStepMode::{Instance, Vertex}};
        let (d, shade) = (&g.device, Shade::new(&g.device));
        let kit = Kit::new(d, &g.queue, stuff, &shade);
        let clouds = Clouding::new(g, &kit);
        let own = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("photo"), entries: &[entry(0, wgpu::ShaderStages::FRAGMENT, picture()), entry(1, wgpu::ShaderStages::FRAGMENT, picture())] });
        let (many, letters) = (d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("names"), entries: &[entry(0, wgpu::ShaderStages::FRAGMENT, picture()), entry(1, wgpu::ShaderStages::FRAGMENT, picture())] }), levels(d, &g.queue, "names", &stuff.letters, wgpu::TextureFormat::R8Unorm, [0; 4]));
        let logos = levels(d, &g.queue, "logos", &[], wgpu::TextureFormat::Rgba8UnormSrgb, [0; 4]);
        let none = named(d, &many, &letters, &logos);
        let (corner, house, row, rect) = (attrs![0 => Float32x3, 1 => Snorm16x4, 2 => Float32x2], attrs![0 => Float32x3, 1 => Snorm16x4, 2 => Unorm8x4, 3 => Float32x4, 4 => Float32x4, 5 => Float32x2], attrs![0 => Float32x4, 1 => Float32x4, 2 => Float32x4, 3 => Float32x4, 4 => Float32x4], attrs![0 => Float32x4, 1 => Float32x4, 2 => Float32x4, 3 => Float32x4, 4 => Float32x4, 5 => Float32x4]);
        let sheet = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("letters"), entries: &[entry(0, wgpu::ShaderStages::FRAGMENT, picture()), entry(1, wgpu::ShaderStages::FRAGMENT, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }), entry(2, wgpu::ShaderStages::FRAGMENT, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering))] });
        let way = attrs![0 => Float32x3, 1 => Snorm16x4, 2 => Float32x4, 3 => Float32x4, 4 => Uint8x4];
        let of = |array_stride, step_mode, attributes| [Some(Buffer { array_stride, step_mode, attributes })];
        let meadow = Meadow::new(g, &kit, &own);
        let falling = {
            let told = wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None };
            let one = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("falling"), entries: &[entry(0, wgpu::ShaderStages::VERTEX_FRAGMENT, told), entry(1, wgpu::ShaderStages::VERTEX, told), entry(2, wgpu::ShaderStages::VERTEX, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: false }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false })] });
            let b = d.create_buffer(&wgpu::BufferDescriptor { label: Some("falling"), size: 64, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
            (kit.pipeline(d, "falling.wgsl", How { own: Some(&one), behind: true, blend: true, ..Default::default() }), b, one)
        };
        let wave = attrs![0 => Float32x3, 1 => Float32x4, 2 => Float32x2];
        let water = {
            let (see, both) = (wgpu::ShaderStages::FRAGMENT, wgpu::ShaderStages::VERTEX_FRAGMENT);
            let one = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("water"), entries: &[entry(0, see, picture()), entry(1, see, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Depth, view_dimension: wgpu::TextureViewDimension::D2, multisampled: true }), entry(2, both, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }), entry(3, both, Bands::kind()), entry(4, both, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)), entry(5, both, picture()), entry(6, see, picture()), entry(7, see, picture()), entry(8, see, Round::kind()), entry(9, see, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None })] });
            let b = d.create_buffer(&wgpu::BufferDescriptor { label: Some("sea"), size: 96 + 32 * (DRY + crate::PIERS) as u64, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
            let how = How { own: Some(&one), behind: true, blend: true, ..Default::default() };
            (kit.pipeline(d, "water.wgsl", How { buffers: &of(36, Vertex, &wave), ..how }), kit.pipeline(d, "water.wgsl", How { flags: &["SEA"], ..how }), one, b)
        };
        let mut new = Scene {
            far: Far::default(), sees: Sees::default(),
            ground: kit.pipeline(d, "ground.wgsl", How { own: Some(&own), buffers: &of(28, Vertex, &corner), ..Default::default() }),
            road: kit.pipeline(d, "road.wgsl", How { buffers: &of(56, Vertex, &way), bias: 4, ..Default::default() }),
            house: kit.pipeline(d, "house.wgsl", How { own: Some(&many), buffers: &of(64, Vertex, &house), ..Default::default() }),
            front: kit.pipeline(d, "house.wgsl", How { flags: &["FRONT"], buffers: &of(64, Vertex, &house), ..Default::default() }),
            block: kit.pipeline(d, "block.wgsl", How { buffers: &of(80, Instance, &row), ..Default::default() }),
            stuff: kit.pipeline(d, "block.wgsl", How { flags: &["ROOM"], buffers: &of(80, Instance, &row), ..Default::default() }),
            wire: kit.pipeline(d, "wire.wgsl", How { buffers: &of(24, Instance, &attrs![0 => Float32x3, 1 => Float32x3]), behind: true, blend: true, ..Default::default() }),
            line: kit.pipeline(d, "line.wgsl", How { buffers: &of(40, Instance, &attrs![0 => Float32x3, 1 => Float32x3, 2 => Float32x4]), behind: true, blend: true, ..Default::default() }),
            sky: kit.pipeline(d, "sky.wgsl", How { behind: true, ..Default::default() }),
            flat: kit.pipeline(d, "rect.wgsl", How { own: Some(&sheet), buffers: &of(96, Instance, &rect), flat: Some(format), blend: true, ..Default::default() }),
            lights: Lights::new(g, &kit), puffs: Puffs::new(g, &kit), stars: Stars::new(g, &kit, &stuff.stars), bolt: Bolt::new(g, &kit), air: Air::default(), veils: Veils::new(g, &kit), things: Things::new(g, &kit, &shade, &stuff.shapes), post: Post::new(d, &kit, format), portrait: (Portrait::new(g, &kit), levels(d, &g.queue, "nobody", &[], wgpu::TextureFormat::Rgba8UnormSrgb, [0; 4]), [0; 2]), sitter: None, covered: false, kit, shade, own, names: (many, letters, none, 0, logos), pieces: BTreeMap::new(), veiled: BTreeMap::new(), inners: BTreeMap::new(), lands: Lands::default(), blocks: Room::default(), rects: Room::default(), lines: Room::default(), letters: (sheet, None, 0), grove: None, meadow, clouds, falling, water, bands: None, stamp: 0, houses: true, trees: true, grass: true, tracer: None, refused: None, first: None, chart: Chart::new(g, format), gone: HashSet::new(), raised: 0, stale: Default::default(), loose: HashMap::new(), fallen: vec![], fixed: [&stuff.stone, &stuff.wear, &stuff.litter, &stuff.sward, &stuff.letters].iter().map(|l| weight(l)).sum::<u64>(), triangles: 0, draws: 0,
        };
        new.first = Some(new.view(g));
        new
    }
    /// the vehicle that the menu shows, before the picture it is laid on: a pass and a submit of its own; nobody's is let go
    fn sit(&mut self, g: &Gpu) {
        let p = &mut self.portrait;
        let new = match self.sitter.take() { Some(s) => { let (new, sum) = p.0.draw(g, &self.things, &s); p.2 = sum; new } None => { p.2 = [0; 2]; p.0.leave() } };
        if let (true, Some(t)) = (new, self.letters.1.take()) { let group = self.sheet(g, &t.0); self.letters.1 = Some((t.0, group)) }
    }
    fn sheet(&self, g: &Gpu, t: &wgpu::Texture) -> wgpu::BindGroup {
        let of = |binding, resource| wgpu::BindGroupEntry { binding, resource };
        g.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("letters"), layout: &self.letters.0, entries: &[of(0, wgpu::BindingResource::TextureView(&t.create_view(&Default::default()))), of(1, wgpu::BindingResource::TextureView(self.portrait.0.made().unwrap_or(&self.portrait.1))), of(2, wgpu::BindingResource::Sampler(&self.kit.samplers[1]))] })
    }
    /// the sheet of letters, where it is another than it was; one empty dot when there is none
    fn write(&mut self, g: &Gpu, l: Option<Letters>) {
        let l = l.unwrap_or(Letters { side: 1, ink: &[0], stamp: 0, since: (0, 0), used: 1 });
        let had = self.letters.1.as_ref().map(|t| t.0.width());
        if had.is_some() && (l.stamp == 0 || self.letters.2 == l.stamp) { return }
        if had != Some(l.side) {
            let t = crate::kit::texture(&g.device, "letters", [l.side; 2], wgpu::TextureFormat::R8Unorm, wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST, 1);
            let group = self.sheet(g, &t);
            self.letters.1 = Some((t, group))
        }
        let t = &self.letters.1.as_ref().unwrap().0;
        // (one more letter is a few rows, and not the whole sheet; what was never written is empty on the card as well)
        let from = if had == Some(l.side) && self.letters.2 == l.since.0 { l.since.1.min(l.side - 1) } else { 0 };
        let to = if had == Some(l.side) && self.letters.2 != l.since.0 { l.side } else { l.used.clamp(from + 1, l.side) };
        g.queue.write_texture(wgpu::TexelCopyTextureInfo { origin: wgpu::Origin3d { x: 0, y: from, z: 0 }, ..t.as_image_copy() }, &l.ink[(from * l.side) as usize..(to * l.side) as usize], wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(l.side), rows_per_image: None }, wgpu::Extent3d { width: l.side, height: to - from, depth_or_array_layers: 1 });
        self.letters.2 = l.stamp
    }
    /// the same pieces, to be drawn on another format
    pub fn like(&self, g: &Gpu, format: wgpu::TextureFormat, stuff: &Stuff) -> Self { let mut new = Scene::new(g, format, stuff); new.kit.worn = self.kit.worn; Scene { far: self.far, sees: self.sees, meadow: { let mut m = new.meadow; m.sward = self.meadow.sward; m }, pieces: self.pieces.clone(), veiled: self.veiled.clone(), inners: self.inners.clone(), lands: self.lands.clone(), grove: self.grove.clone(), names: (new.names.0.clone(), new.names.1.clone(), self.names.2.clone(), self.names.3, self.names.4.clone()), clouds: new.clouds.like(&self.clouds), stars: new.stars.like(g, &self.stars), chart: self.chart.like(g, format), gone: self.gone.clone(), loose: self.loose.clone(), fallen: self.fallen.clone(), ..new } }
    /// bytes on the card for one piece
    pub fn weight(&self, key: (u32, u32)) -> u64 { self.pieces.get(&key).or(self.veiled.get(&key)).map_or(0, |u| u.weight) }
    fn shadows(&self) -> u64 { self.first.as_ref().map_or(0, |_| crate::shade::WEIGHT) }
    fn pictures(&self) -> u64 { self.first.as_ref().and_then(|v| v.target.as_ref()).map_or(0, Target::weight) }
    /// bytes on the card (of those who look only the scene's own view is in it): the pieces of the map, and all the rest, the pictures in the making with it
    pub fn weights(&self) -> [u64; 2] {
        let rooms = self.blocks.size() + self.rects.size() + self.lines.size() + self.chart.weight() + self.grove.as_ref().map_or(0, Grove::weight) + self.meadow.weight() + self.first.as_ref().map_or(0, |_| crate::meadow::FIELDS) + self.things.weight() + self.lights.weight() + self.puffs.weight() + self.air.weight() + self.stars.weight() + self.bolt.weight() + self.veils.weight() + self.clouds.weight() + self.portrait.0.weight() + self.first.as_ref().map_or(0, |v| v.clouds.weight()) + self.inners.values().map(|i| i.weight).sum::<u64>();
        [self.pieces.values().chain(self.veiled.values()).map(|u| u.weight).sum(), self.shadows() + self.fixed + self.names.3 + rooms + self.lands.all.values().map(|l| l.weight).sum::<u64>() + self.pictures()]
    }
    /// everybody in here with numbers to be turned
    pub fn tuned(&mut self, f: &mut dyn FnMut(&mut dyn piedmont_tune::Tuned)) { f(&mut self.far); f(&mut self.sees.wet); f(&mut self.kit.worn); f(&mut self.meadow.sward); f(&mut self.clouds.march); f(&mut self.stars.shine); if let Some(t) = &mut self.tracer { t.tuned(f) } }
    /// the same as they come, for whoever has no card
    pub fn tuned_ones(f: &mut dyn FnMut(&mut dyn piedmont_tune::Tuned)) { f(&mut Far::default()); f(&mut Wet::default()); f(&mut Worn::default()); f(&mut crate::meadow::Sward::default()); f(&mut crate::clouds::March::default()); f(&mut crate::stars::Shine::default()) }
    /// what clouds are cut from; until it is there none are drawn
    pub fn cut(&mut self, g: &Gpu, n: &Noise) { self.clouds.cut(g, n) }
    /// is the Milky Way to be seen, and nobody has brought it?
    pub fn wants_band(&self) -> bool { self.stars.wants() }
    pub fn unroll(&mut self, g: &Gpu, b: &Band) { self.stars.unroll(g, b) }
    /// makes room for all that grows on a map
    pub fn bud(&mut self, g: &Gpu, b: &Bud) { self.shade.anew(); self.grove = Some(Grove::new(g, &self.kit, &self.shade, b)); if let Some(t) = &mut self.tracer { t.bud(g, b) } }
    pub fn bark(&self, g: &Gpu, i: usize, rgba: &[u8]) { if let Some(w) = &self.grove { w.bark(g, i, rgba) } }
    pub fn plant(&mut self, g: &Gpu, p: &Plant) {
        if let Some(w) = &mut self.grove { w.plant(g, p) }
        if let Some(t) = &mut self.tracer { t.plant(g, p) }
    }
    /// the sheet of the map's logos
    pub fn brands(&mut self, g: &Gpu, p: &Photo) {
        self.names.4 = levels(&g.device, &g.queue, "logos", &p.levels, wgpu::TextureFormat::Rgba8UnormSrgb, [0; 4]);
        self.names.2 = named(&g.device, &self.names.0, &self.names.1, &self.names.4);
        self.names.3 = weight(&p.levels);
    }
    /// is it here, drawn or not?
    pub fn has(&self, key: (u32, u32)) -> bool { self.pieces.contains_key(&key) || self.veiled.contains_key(&key) }
    /// is it here, and drawn?
    pub fn shows(&self, key: (u32, u32)) -> bool { self.pieces.contains_key(&key) }
    /// These of the pieces are not drawn, for coarser ground lies where they are; all others are.
    pub fn veil(&mut self, w: &std::collections::BTreeSet<(u32, u32)>) {
        let back: Vec<_> = self.veiled.keys().filter(|k| !w.contains(k)).copied().collect();
        for k in back { if let Some(u) = self.veiled.remove(&k) { self.pieces.insert(k, u); } }
        for k in w { if let Some(u) = self.pieces.remove(k) { self.veiled.insert(*k, u); } }
        if let Some(t) = &mut self.tracer { t.veil(w) }
    }
    pub fn keep(&mut self, f: impl Fn((u32, u32)) -> bool) { self.pieces.retain(|k, _| f(*k)); self.veiled.retain(|k, _| f(*k)); if let Some(t) = &mut self.tracer { t.keep(&f) } }
    /// Puts a piece in its place, in the stead of the one that was there. One without a photograph is grass.
    pub fn put(&mut self, g: &Gpu, key: (u32, u32), p: &Piece) {
        if p.cover.is_some() { self.stamp += 1 }
        if let Some(u) = self.veiled.remove(&key) { self.pieces.insert(key, u); }
        let d = &g.device;
        let (photo, photo_weight) = match (&p.photo, self.pieces.get(&key)) {
            (None, Some(old)) => (old.photo.clone(), old.photo_weight),
            (l, _) => (photo(d, &g.queue, l.as_ref()), l.as_ref().map_or(4, |p| weight(&p.levels))),
        };
        let cover = levels(d, &g.queue, "cover", p.cover.as_deref().unwrap_or(&[]), wgpu::TextureFormat::Rgba8Unorm, [0; 4]);
        let view = |binding, v| wgpu::BindGroupEntry { binding, resource: wgpu::BindingResource::TextureView(v) };
        let own = d.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &self.own, entries: &[view(0, &photo), view(1, &cover)] });
        if let Some(t) = &mut self.tracer { t.put(g, key, p, &photo, &cover) }
        // (written and not mapped: a browser may refuse to map several megabytes at once)
        let buffer = |b: &[u8], usage| {
            let to = d.create_buffer(&wgpu::BufferDescriptor { label: Some("piece"), size: b.len() as u64, usage: usage | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
            g.queue.write_buffer(&to, 0, b);
            to
        };
        let v = wgpu::BufferUsages::VERTEX;
        // (the ground of most pieces is the same grid, and that is as much as its corners: one is enough for all)
        let same = self.pieces.values().find(|u| u.grid == p.grid && u.count as usize == p.idx.len()).map(|u| u.idx.clone());
        // a ball round all that is in it, to tell whether any of it is in the picture
        let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
        for p in p.ground.iter().map(|c| c.at).chain(p.houses.iter().map(|c| c.at)).chain(p.water.iter().map(|c| c.at)).chain(p.wires.iter().flatten().copied()).chain(p.trees.iter().map(|t| [t.at[0], t.at[1] + t.tall, t.at[2]])) { for i in 0..3 { lo[i] = lo[i].min(p[i]); hi[i] = hi[i].max(p[i]) } }
        let round = ([0, 1, 2].map(|i| (lo[i] + hi[i]) / 2.0), (0..3).map(|i| (hi[i] - lo[i]).powi(2)).sum::<f32>().sqrt() / 2.0);
        let size = |b: &[u8]| b.len() as u64;
        self.pieces.insert(key, Up {
            feet: Arc::new(p.feet.clone()), lost: HashSet::new(), stood: Arc::new(p.stood.clone()), lamps: Arc::new(p.lamps.clone()), props: Arc::new(p.props.clone()),
            photo_weight, weight: photo_weight + p.cover.as_deref().map_or(4, weight) + size(bytes(&p.ground)) + if same.is_some() { 0 } else { size(bytes(&p.idx)) } + size(bytes(&p.ways)) + size(bytes(&p.way_idx)) + size(bytes(&p.water)) + size(bytes(&p.water_idx)) + size(bytes(&p.houses)) + size(bytes(&p.house_idx)) + size(bytes(&p.trees)) + size(bytes(&p.low)) + std::mem::size_of_val(&p.litter[..]) as u64,
            wires: (!p.wires.is_empty()).then(|| (buffer(bytes(&p.wires), v), p.wires.len() as u32)),
            deep: p.deep, round, ground: buffer(bytes(&p.ground), v), idx: same.unwrap_or_else(|| buffer(bytes(&p.idx), wgpu::BufferUsages::INDEX)), grid: p.grid, count: p.idx.len() as u32, photo, own,
            ways: (!p.ways.is_empty()).then(|| (buffer(bytes(&p.ways), v), buffer(bytes(&p.way_idx), wgpu::BufferUsages::INDEX), p.way_idx.len() as u32)),
            water: (!p.water_idx.is_empty()).then(|| (buffer(bytes(&p.water), v), buffer(bytes(&p.water_idx), wgpu::BufferUsages::INDEX), p.water_idx.len() as u32)),
            houses: (!p.houses.is_empty()).then(|| (buffer(bytes(&p.houses), v), buffer(bytes(&p.house_idx), wgpu::BufferUsages::INDEX), p.plain, p.house_idx.len() as u32)),
            trees: (!p.trees.is_empty()).then(|| (Arc::new(p.trees.clone()), (buffer(bytes(&p.trees), v), p.trees.len() as u32))),
            litter: Arc::new((p.litter.clone(), p.litter.chunks(HEAP).map(|c| {
                let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
                for t in c { for i in 0..3 { lo[i] = lo[i].min(t.m[i][3]); hi[i] = hi[i].max(t.m[i][3]) } }
                ([0, 1, 2].map(|i| (lo[i] + hi[i]) / 2.0), (0..3).map(|i| (hi[i] - lo[i]).powi(2)).sum::<f32>().sqrt() / 2.0 + 0.6)
            }).collect())),
            low: (!p.low.is_empty()).then(|| (Arc::new(p.low.clone()), Arc::new(p.low.chunks(HEAP).map(|c| {
                let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
                for t in c { for i in 0..3 { lo[i] = lo[i].min(t.at[i]); hi[i] = hi[i].max(t.at[i] + if i == 1 { t.tall } else { 0.0 }) } }
                ([0, 1, 2].map(|i| (lo[i] + hi[i]) / 2.0), (0..3).map(|i| (hi[i] - lo[i]).powi(2)).sum::<f32>().sqrt() / 2.0 + 2.5)
            }).collect()), (buffer(bytes(&p.low), v), p.low.len() as u32))),
        });
        // (what was broken off stays off, also where a finer piece comes)
        if !self.gone.is_empty() { let up = self.pieces.get_mut(&key).unwrap(); for at in p.feet.iter().filter(|f| self.gone.contains(&f.at) || matches!(f.part, Part::Tree(_)) && self.lands.felled.keys().any(|k| beside(k, &f.at))).map(|f| f.at).collect::<HashSet<_>>() { up.lose(g, at); tell(&mut self.tracer, key, &p.feet, at) } }
        self.again(g, key);
    }
    /// the same game on another card, or drawn in another way: what is broken there stays broken
    pub fn after(self, was: &Scene) -> Self { Scene { gone: was.gone.clone(), loose: was.loose.clone(), fallen: was.fallen.clone(), ..self } }
    /// These stand again: the pieces that had them are made anew by the usual way, and the old ones stay until then.
    pub fn raise(&mut self, g: &Gpu, all: &[[i32; 2]]) {
        for k in all { self.gone.remove(k); }
        let far: Vec<_> = all.iter().filter_map(|k| Some((*k, self.lands.felled.remove(k)?))).collect();
        for (k, t) in &far { self.set_far(g, *k, t.tall); }
        let all: HashSet<_> = all.iter().collect();
        self.stale.extend(self.pieces.iter().chain(&self.veiled).filter(|(_, u)| u.feet.iter().any(|f| all.contains(&f.at) || matches!(f.part, Part::Tree(_)) && far.iter().any(|k| beside(&k.0, &f.at)))).map(|p| *p.0));
    }
    /// The trees of the far ground that is drawn, within a square of it, metres east and south.
    pub fn yonder(&self, lo: [f64; 2], hi: [f64; 2]) -> Vec<Tree> {
        let in_ = |t: &Tree| { let p = [t.at[0], t.at[2]].map(f64::from); t.tall > 0.0 && (0..2).all(|i| p[i] >= lo[i] && p[i] < hi[i]) };
        Self::wood(&self.lands).filter(|((m, r), _)| { let (m, r) = ([m[0], m[2]].map(f64::from), f64::from(*r)); (0..2).all(|i| m[i] + r >= lo[i] && m[i] - r <= hi[i]) }).flat_map(|(_, w)| w.0.iter().filter(|t| in_(t)).copied()).collect()
    }
    /// how high a tree of the far ground is from now on, wherever it is drawn; as it stood, if there is one
    fn set_far(&mut self, g: &Gpu, at: [i32; 2], tall: f32) -> Option<Tree> {
        let (mut had, p) = (None, at.map(|v| v as f32 / 10.0));
        for (key, l) in &mut self.lands.all {
            let ((m, r), Some(w)) = (l.round, &mut l.trees) else { continue };
            if (m[0] - p[0]).abs() > r || (m[2] - p[1]).abs() > r { continue }
            for q in 0..4 {
                let Some(i) = w[q].0.iter().position(|t| foot(t) == at) else { continue };
                let (all, rows) = &mut Arc::make_mut(w)[q];
                had = had.or(Some(all[i]));
                all[i].tall = tall;
                if let Some((rows, _)) = rows { g.queue.write_buffer(rows, (i * std::mem::size_of::<Tree>()) as u64, bytes(&all[i..=i])) }
                if let Some(t) = &mut self.tracer { t.set_far(*key, q, i, tall) }
            }
        }
        had
    }
    /// which are to be made anew, each once
    pub fn stale(&mut self) -> std::collections::BTreeSet<(u32, u32)> { std::mem::take(&mut self.stale) }
    /// Is the tree or the thing drawn that is known by that foot, on each piece here that has it? None: no piece has.
    pub fn stands(&self, at: [i32; 2]) -> Option<bool> {
        self.pieces.values().flat_map(|u| u.feet.iter().filter(|f| f.at == at).filter_map(move |f| match f.part {
            Part::Tree(i) => Some(u.trees.as_ref().is_some_and(|t| t.0[i as usize].tall > 0.0)),
            Part::Props(a, b) => Some(u.props[a as usize..b as usize].iter().all(|t| t.m != [[0.0; 4]; 3])),
            // (the corners of a pole are only on the card)
            Part::Walls(..) | Part::Wires(..) => Some(!u.lost.contains(&at)),
            Part::Lamp(_) => None,
        })).reduce(|a, b| a && b)
    }
    /// how many trees and other things are drawn that stand somewhere
    pub fn standing(&self) -> [usize; 2] { self.pieces.values().fold([0; 2], |n, u| [n[0] + u.trees.as_ref().map_or(0, |t| t.0.iter().filter(|t| t.tall > 0.0).count()), n[1] + u.props.iter().filter(|p| p.m != [[0.0; 4]; 3]).count()]) }
    /// another game: nothing is broken in it
    pub fn forget(&mut self) { self.gone.clear(); self.loose.clear(); self.fallen.clear() }
    /// What stands at a place is broken off: no piece has it from now on. It is given back as it stood, for whoever draws it on its way.
    pub fn lose(&mut self, g: &Gpu, at: [i32; 2]) -> (Vec<Thing>, Option<Tree>) {
        self.gone.insert(at);
        let mut out = (vec![], None);
        for (key, up) in self.pieces.iter_mut().chain(&mut self.veiled).filter(|(_, u)| u.feet.iter().any(|f| f.at == at)) { tell(&mut self.tracer, *key, &up.feet, at); let (things, tree) = up.lose(g, at); if out.0.is_empty() { out.0 = things } out.1 = out.1.or(tree) }
        // (or it stood on the far ground)
        if let Some(t) = self.set_far(g, at, 0.0).filter(|t| t.tall > 0.0) { self.lands.felled.insert(at, t); out.1 = out.1.or(Some(t)) }
        out
    }
    /// a tile of the far ground, its corners in the order of `far_idx`; it is drawn when `show_far` says so
    pub fn put_far(&mut self, g: &Gpu, key: (u32, u32, u32), ground: &[Corner], p: &Photo, trees: Option<&[Vec<Tree>; 4]>) {
        // (what fell there lies there)
        let cut = trees.filter(|_| !self.lands.felled.is_empty()).map(|t| { let mut t = t.clone(); for t in t.iter_mut().flatten() { if self.lands.felled.contains_key(&foot(t)) { t.tall = 0.0 } } t });
        let trees = cut.as_ref().or(trees);
        let d = &g.device;
        let buffer = |b: &[u8], usage| { let to = d.create_buffer(&wgpu::BufferDescriptor { label: Some("far"), size: b.len() as u64, usage: usage | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }); g.queue.write_buffer(&to, 0, b); to };
        self.lands.idx.get_or_insert_with(|| { let i = far_idx(); (buffer(bytes(&i), wgpu::BufferUsages::INDEX), i.len() as u32 / 4) });
        let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
        for p in ground { for i in 0..3 { lo[i] = lo[i].min(p.at[i]); hi[i] = hi[i].max(p.at[i]) } }
        let view = |binding, v| wgpu::BindGroupEntry { binding, resource: wgpu::BindingResource::TextureView(v) };
        let (photo, cover) = (photo(d, &g.queue, Some(p)), levels(d, &g.queue, "cover", &[], wgpu::TextureFormat::Rgba8Unorm, [0; 4]));
        let own = d.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &self.own, entries: &[view(0, &photo), view(1, &cover)] });
        if let Some(t) = &mut self.tracer { t.put_far(g, key, ground, &photo, &cover, trees) }
        self.lands.all.insert(key, Land { weight: weight(&p.levels) + bytes(ground).len() as u64 + trees.map_or(0, |t| t.iter().map(|t| std::mem::size_of_val(&t[..]) as u64).sum()), trees: trees.map(|t| Arc::new([0, 1, 2, 3].map(|i| (t[i].clone(), (!t[i].is_empty()).then(|| (buffer(bytes(&t[i]), wgpu::BufferUsages::VERTEX), t[i].len() as u32)))))), round: ([0, 1, 2].map(|i| (lo[i] + hi[i]) / 2.0), (0..3).map(|i| (hi[i] - lo[i]).powi(2)).sum::<f32>().sqrt() / 2.0), ground: buffer(bytes(ground), wgpu::BufferUsages::VERTEX), own, posts: Arc::new(ground[..POSTS].iter().map(|c| c.at).collect()), deep: ground.get(POSTS).map_or(5.0, |c| ground[0].at[1] - c.at[1]) });
        self.lands.hollow.remove(&key);
        self.hollow(g);
    }
    /// the trees that stand on the far ground that is drawn, and the ball round all of that tile
    fn wood(lands: &Lands) -> impl Iterator<Item = (([f32; 3], f32), &Wood)> { lands.shown.iter().filter_map(|(k, q, _)| { let l = lands.all.get(k)?; Some((l.round, q, l.trees.as_ref()?)) }).flat_map(|(r, q, t)| t.iter().zip(q).filter(|t| *t.1).map(move |t| (r, t.0))) }
    /// where its posts are, row by row from its north-west corner
    pub fn posts(&self, key: (u32, u32, u32)) -> Option<Arc<Vec<[f32; 3]>>> { self.lands.all.get(&key).map(|l| l.posts.clone()) }
    /// does a tile of the far ground have its trees with it?
    pub fn wooded(&self, key: (u32, u32, u32)) -> bool { self.lands.all.get(&key).is_some_and(|l| l.trees.is_some()) }
    /// what has something left out of it gets triangles of its own
    fn hollow(&mut self, g: &Gpu) {
        let Lands { all, shown, hollow, .. } = &mut self.lands;
        hollow.retain(|k, h| all.contains_key(k) && shown.iter().any(|s| s.0 == *k && s.1 == h.quarters && s.2 == h.cut));
        for (key @ (z, x, y), quarters, cut) in shown.iter().filter(|s| !s.2.is_empty()) {
            let Some(l) = all.get(key).filter(|_| !hollow.contains_key(key)) else { continue };
            let squares: Vec<[u32; 3]> = cut.iter().map(|c| { let up = c.0 - z; let n = QUADS >> up; [(c.1 - (x << up)) * n, (c.2 - (y << up)) * n, n] }).collect();
            let (idx, edge) = far_cut(*quarters, &squares);
            let row = QUADS + 1;
            let corner = |i: u32, down: f32| { let p = l.posts[i as usize]; Corner { at: [p[0], p[1] - down, p[2]], n: [0, i16::MAX, 0, i16::MAX / 2], uv: [(i % row) as f32 / QUADS as f32, (i / row) as f32 / QUADS as f32] } };
            // (it is seen from both sides)
            let walls: Vec<Corner> = edge.iter().flat_map(|[a, b]| { let [a, b, c, e] = [corner(*a, 0.0), corner(*b, 0.0), corner(*a, l.deep), corner(*b, l.deep)]; [a, c, b, b, c, e, a, b, c, b, e, c] }).collect();
            let buffer = |b: &[u8], usage| { let to = g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("far, in part"), size: (b.len() as u64).next_multiple_of(4).max(4), usage: usage | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }); if !b.is_empty() { g.queue.write_buffer(&to, 0, b) } to };
            hollow.insert(*key, Hollow { quarters: *quarters, cut: cut.clone(), n: idx.len() as u32, idx: buffer(bytes(&idx), wgpu::BufferUsages::INDEX), m: walls.len() as u32, walls: buffer(bytes(&walls), wgpu::BufferUsages::VERTEX) });
        }
    }
    /// Where one looks from, before pieces are put: metres east and south, and how high over the ground; `finest`: the level they are of. Which of them are to be put once more.
    pub fn from(&mut self, finest: u32, at: [f64; 3]) -> Vec<(u32, u32)> { { let held = if self.tracer.is_some() { self.weights().iter().sum() } else { 0 }; self.tracer.as_mut().map_or(vec![], |t| t.from(finest, at, held)) } }
    /// pieces that show no ground of their own
    pub fn coarse(&self) -> Vec<(u32, u32)> { self.tracer.as_ref().map_or(vec![], |t| t.coarse()) }
    pub fn keep_far(&mut self, f: impl Fn((u32, u32, u32)) -> bool) { self.lands.all.retain(|k, _| f(*k)); if let Some(t) = &mut self.tracer { t.keep_far(&f) } }
    /// Which tiles of the far ground are drawn, which of their quarters, and which finer ones, at most four levels, are left out of those.
    pub fn show_far(&mut self, g: &Gpu, s: Vec<((u32, u32, u32), [bool; 4], Vec<(u32, u32, u32)>)>) { if let Some(t) = &mut self.tracer { t.show_far(g, &s) } self.lands.shown = s; self.hollow(g) }
    /// the tiles of the far ground that are drawn, which of their quarters, north-west, north-east, south-west, south-east, and what is left out of those
    pub fn lands(&self) -> impl Iterator<Item = &((u32, u32, u32), [bool; 4], Vec<(u32, u32, u32)>)> + '_ { self.lands.shown.iter().filter(|s| self.lands.all.contains_key(&s.0)) }
    /// how often as bright the film has the next picture of the scene's own view, because eyes got used to where they are
    pub fn eyes(&self) -> f32 { self.tracer.as_ref().map_or_else(|| self.first.as_ref().map_or(1.0, View::eyes), |t| t.eyes()) }
    /// what the card itself took for pictures drawn a moment ago, in milliseconds; none: it does not tell
    pub fn took(&mut self) -> Option<Vec<f64>> { self.first.as_mut().and_then(View::took) }
    /// ms of one of the last pictures by what was drawn, each once; it comes with `took`
    pub fn last(&mut self) -> Option<[f32; 5]> { self.first.as_mut().and_then(View::last) }
    /// ms on the card of the last pictures by what was drawn: in the middle, and at 99 %
    pub fn parts(&self) -> Vec<(&'static str, [f32; 2])> { self.first.as_ref().map_or(vec![], View::parts) }
    /// bytes on the card by what they are for
    pub fn holds(&self) -> [(&'static str, u64); 10] {
        [("pieces", self.weights()[0]), ("far", self.lands.all.values().map(|l| l.weight).sum()), ("picture", self.pictures()), ("shade", self.shadows()), ("stuff", self.fixed + self.names.3), ("plants", self.grove.as_ref().map_or(0, Grove::weight)), ("meadow", self.meadow.weight() + self.first.as_ref().map_or(0, |_| crate::meadow::FIELDS)), ("clouds", self.clouds.weight() + self.first.as_ref().map_or(0, |v| v.clouds.weight())), ("things", self.things.weight() + self.lights.weight() + self.puffs.weight() + self.air.weight() + self.stars.weight() + self.bolt.weight() + self.bands.as_ref().map_or(0, |_| crate::swell::WEIGHT) + self.first.as_ref().and_then(|v| v.round.as_ref()).map_or(0, |_| crate::round::WEIGHT) + self.blocks.size() + self.rects.size() + self.inners.values().map(|i| i.weight).sum::<u64>()), ("map", self.chart.weight())]
    }
    /// all of a surface, by the scene's own view
    pub fn draw(&mut self, g: &Gpu, s: &Shot, to: &wgpu::TextureView, size: [u32; 2]) {
        let mut v = self.first.take().unwrap_or_else(|| self.view(g));
        self.draw_in(g, &mut v, s, to, Pane::whole(size), true);
        self.first = Some(v)
    }
    /// What one of several sees, on its part of the surface. `fresh`: it is the first on this surface, and what lay on it is wiped; the others are laid beside it. Each is a submit of its own, so what they share may be written anew for every one.
    pub fn draw_in(&mut self, g: &Gpu, v: &mut View, s: &Shot, view: &wgpu::TextureView, pane: Pane, fresh: bool) {
        let (d, size) = (&g.device, pane.size);
        if size.contains(&0) { return }
        self.sit(g);
        self.chart.pane(g, pane.origin);
        if std::mem::take(&mut self.covered) || self.chart.whole() { return self.only_chart(g, v, s, view, pane, fresh) }
        self.kit.close = self.far.close as f32;
        if self.tracer.is_some() { return self.draw_traced(g, v, s, view, pane, fresh) }
        // (they are used to what the picture before was; one on its own waits for that)
        if s.still { let _ = d.poll(wgpu::PollType::wait_indefinitely()); }
        v.eyes.hear();
        v.eyes.used(&s.sky.light, (!s.still).then_some(s.seconds));
        self.kit.opened = v.eyes.open();
        v.kept = None;
        // (what water needs is made when there is first some to be seen)
        let sees = crate::scene::clip(&s.eye, size).0;
        let wet = s.sea.is_some() || self.pieces.values().any(|t| t.water.is_some() && in_view(&sees, t.round));
        if wet && self.bands.is_none() { self.bands = Some((Bands::new(d, &self.kit), Rounds::new(d, &self.kit))) }
        if let Some((w, rounds)) = &mut self.bands { w.tell(&g.queue, s.swell.shore.as_ref()); if wet && v.round.is_none() { v.round = Some(Round::new(d, rounds)) } }
        if let Some(r) = &mut v.round { r.tell(&g.queue, s.eye.eye, s.seconds, &s.sky.light, &self.sees) }
        if v.target.as_ref().is_none_or(|t| t.size != size || wet && t.under.is_none()) {
            let water = self.bands.as_ref().zip(v.round.as_ref()).filter(|_| wet || v.target.as_ref().is_some_and(|t| t.under.is_some()));
            v.target = Some(self.post.target(d, size, water.map(|(w, r)| (&self.water.2, &self.water.3, w, r))))
        }
        if wet {
            let [y, half] = s.sea.unwrap_or([-1e9, 1.0]);
            let mut b = [0f32; 4 + 8 * DRY + 20 + 8 * crate::PIERS];
            b[4 + 8 * DRY + 8..][..8].copy_from_slice(&self.sees.told(v.round.as_mut().map_or(&mut None, |r| &mut r.mirror), s.still));
            let piers = &s.swell.piers[..s.swell.piers.len().min(crate::PIERS)];
            b[4 + 8 * DRY + 16] = piers.len() as f32;
            for (to, p) in b[4 + 8 * DRY + 20..].chunks_exact_mut(8).zip(piers) { to[..5].copy_from_slice(p) }
            b[..4].copy_from_slice(&[y, half, 1.0, s.dry.len().min(DRY) as f32]);
            if let Some((w, _)) = &mut self.bands { b[4 + 8 * DRY..][..8].copy_from_slice(w.wash(g, &s.swell.wash).as_flattened()) }
            for (to, d) in b[4..].chunks_exact_mut(8).zip(s.dry) { to[..5].copy_from_slice(d) }
            g.queue.write_buffer(&self.water.3, 0, bytes(&b))
        }
        let due = v.shade.aim(&g.queue, &s.eye, s.sky.light.lamp, self.shade.turn);
        sized(g, &self.kit, &self.clouds, v, size);
        let marks = v.timer.as_mut().and_then(Timer::begin);
        let mark = |a: Option<u32>, b: Option<u32>| marks.as_ref().map(|query_set| wgpu::RenderPassTimestampWrites { query_set, beginning_of_pass_write_index: a, end_of_pass_write_index: b });
        let (mut first, mut shaded) = (1, false);
        let mut sight = [0.0; 16];
        // (a picture on its own is the sixteenth of a row of them, and is told what the shade came to)
        for i in 0..if s.still && s.clouds.is_some() { 17 } else { 1 } {
            let seen = self.clouds.tick(g, &mut v.clouds, s.clouds, &s.eye, s.seconds);
            self.kit.turf = { let g = &self.meadow.sward; [g.ground, g.relief, g.sway].map(|v| v as f32) };
            sight = self.kit.tell(&g.queue, &mut v.reads, &s.eye, s.sky, v.shade.now, seen, &s.weather, (s.swell, s.sea), pane, s.seconds);
            if i < 16 { let begins = first == 1 && s.clouds.is_some() && v.clouds.on(); if begins { first = 0 } self.clouds.draw(g, &v.reads.plain, &mut v.clouds, &s.eye, sight, if begins { mark(Some(0), None) } else { None }) }
        }
        // (under a hill all of it would be drawn, and none seen)
        let open = s.holes.map_or(sight, |h| through(&sight, h));
        self.write(g, s.letters);
        self.rects.fill(g, s.rects);
        let rooms = self.room_lamps();
        let at_blocks = self.blocks.fill(g, s.blocks);
        let n_lines = s.lines.len() as u32;
        if n_lines > 0 { self.lines.fill(g, s.lines); }
        if let Some(w) = &mut self.grove { (w.swap, w.low) = (self.far.trees as f32, self.far.low as f32); let thick = LOW * (4.0 * w.low).min(1.0); let within = w.within(&s.eye, size[1]); w.aim(g, &s.eye, size[1], &open, &v.shade, s.sky.light.lamp, s.seconds, self.pieces.values().filter_map(|t| t.trees.as_ref().map(|w| (t.round, &w.0))).filter(|t| near(&s.eye, t.0) < within).map(|t| &t.1[..]).chain(Self::wood(&self.lands).filter(|t| near(&s.eye, t.0) < within).map(|t| &t.1.0[..])).chain([&self.fallen[..]]).chain(self.pieces.values().filter(|t| near(&s.eye, t.round) < within.min(thick)).filter_map(|t| t.low.as_ref()).flat_map(|w| w.0.chunks(HEAP).zip(w.1.iter())).filter(|(_, b)| near(&s.eye, **b) < within.min(thick)).map(|t| t.0))) }
        let fields = self.meadow.aim(g, &mut v.fields, &s.eye, size[1], &open, self.stamp ^ (u64::from(s.sea.is_some()) << 63), s.ground);
        let props: Vec<&[Thing]> = self.pieces.values().filter(|t| !t.props.is_empty() && near(&s.eye, t.round) < self.far.props as f32).map(|t| &t.props[..]).collect();
        let (menu, shows) = (s.weather.kept, self.kit.worn.shows as f32);
        let litter: Vec<Thing> = if menu <= -1.0 { vec![] } else { self.pieces.values().filter(|t| !t.litter.0.is_empty() && near(&s.eye, t.round) < LITTER).flat_map(|t| t.litter.0.chunks(HEAP).zip(&t.litter.1)).filter(|(_, b)| near(&s.eye, **b) < LITTER).flat_map(|t| t.0)
            .filter(|t| f32::from(t.tint[1][3]) / 255.0 <= lies(f32::from(t.tint[0][3]) / 255.0, menu, shows)).copied().collect() };
        self.things.aim(g, s.eye.eye, &sight, s.things, &props, &litter, [self.far.props as f32, LITTER, SHADED]);
        self.lights.aim(g, &self.kit.lamps, s.eye.eye, s.sky.light.lamp[3], self.pieces.values().map(|t| &t.lamps[..]).chain([&rooms[..]]), s.lamps, s.own, self.far.lamps as f32);
        self.puffs.aim(g, s.eye.eye, &sight, s.puffs);
        self.veils.aim(g, s.veils, s.built);
        self.stars.aim(g, s.sky.night.as_ref(), size[1]);
        self.bolt.aim(g, s.clouds.map_or(&[], |c| &c.bolt));
        let to = v.target.as_ref().unwrap();
        let mut e = d.create_command_encoder(&Default::default());
        (self.triangles, self.draws) = (self.portrait.2[0], 7 + self.portrait.2[1]);
        if let Some((w, _)) = self.bands.as_ref().filter(|_| wet) { w.draw(&mut e) }
        for (i, mid, half) in fields {
            let mut r = self.meadow.from_above(&v.fields, &mut e, i, &v.reads.common);
            let on: Vec<&Up> = self.pieces.values().filter(|t| { let (at, r) = t.round; (f64::from(at[0]) - mid[0]).abs().max((f64::from(at[2]) - mid[1]).abs()) < half + f64::from(r) }).collect();
            for t in &on { r.set_bind_group(1, &t.own, &[]); r.set_vertex_buffer(0, t.ground.slice(..)); r.set_index_buffer(t.idx.slice(..), wgpu::IndexFormat::Uint32); r.draw_indexed(0..t.count, 0, 0..1) }
            let [ways, houses, water] = self.meadow.bare();
            r.set_pipeline(ways);
            for (b, i, n) in on.iter().filter_map(|t| t.ways.as_ref()) { r.set_vertex_buffer(0, b.slice(..)); r.set_index_buffer(i.slice(..), wgpu::IndexFormat::Uint32); r.draw_indexed(0..*n, 0, 0..1) }
            r.set_pipeline(water);
            for (b, i, n) in on.iter().filter_map(|t| t.water.as_ref()) { r.set_vertex_buffer(0, b.slice(..)); r.set_index_buffer(i.slice(..), wgpu::IndexFormat::Uint32); r.draw_indexed(0..*n, 0, 0..1) }
            r.set_pipeline(houses);
            for (b, i, _, n) in on.iter().filter_map(|t| t.houses.as_ref().filter(|_| self.houses)) { r.set_vertex_buffer(0, b.slice(..)); r.set_index_buffer(i.slice(..), wgpu::IndexFormat::Uint32); r.draw_indexed(0..*n, 0, 0..1) }
            for (b, n) in Scene::walls(&self.inners, |_| true).filter(|_| self.houses) { r.set_vertex_buffer(0, b.slice(..)); r.draw(0..n, 0..1) }
        }
        for c in due {
            let mut r = v.shade.begin(&mut e, c, if std::mem::replace(&mut shaded, true) { None } else { mark(Some(1), None) });
            // (a car's own shadow from a quarter of a mile is nothing)
            let shut = s.blocks.iter().rposition(|b| b.tint[3] > 0.5).map_or(0, |i| i as u32 + 1);
            if shut > 0 && c < 3 {
                r.set_pipeline(&self.shade.block);
                r.set_vertex_buffer(0, at_blocks.slice(..));
                r.draw(0..36, 0..shut);
                self.draws += 1;
            }
            if c < 3 { self.draws += self.things.throw(&mut r) }
            // a hill between here and a low sun
            r.set_pipeline(&self.shade.ground);
            for t in self.pieces.values().filter(|t| v.shade.holds(c, t.round)) { r.set_vertex_buffer(0, t.ground.slice(..)); r.set_index_buffer(t.idx.slice(..), wgpu::IndexFormat::Uint32); r.draw_indexed(0..t.count, 0, 0..1); self.draws += 1 }
            r.set_pipeline(&self.shade.house);
            for (b, i, _, n) in self.pieces.values().filter(|t| v.shade.holds(c, t.round)).filter_map(|t| t.houses.as_ref().filter(|_| self.houses)) { r.set_vertex_buffer(0, b.slice(..)); r.set_index_buffer(i.slice(..), wgpu::IndexFormat::Uint32); r.draw_indexed(0..*n, 0, 0..1); self.draws += 1 }
            for (b, n) in Scene::walls(&self.inners, |t| v.shade.holds(c, t)).filter(|_| self.houses) { r.set_vertex_buffer(0, b.slice(..)); r.draw(0..n, 0..1); self.draws += 1 }
            if let Some(w) = self.grove.as_ref().filter(|_| self.trees) { self.draws += w.cast(&mut r, c, self.pieces.values().filter(|t| t.trees.is_some() && v.shade.holds(c, t.round)).map(|t| &t.trees.as_ref().unwrap().1)) }
        }
        // (the nearest first: what they hide is not painted)
        let mut seen: Vec<&Up> = self.pieces.values().filter(|t| in_view(&sight, t.round)).collect();
        seen.sort_by(|a, b| near(&s.eye, a.round).total_cmp(&near(&s.eye, b.round)));
        // where there is water, all else is drawn first, brought together and kept: the water mirrors it
        let under = to.under.as_ref().filter(|_| wet);
        let store = if under.is_some() { wgpu::StoreOp::Store } else { wgpu::StoreOp::Discard };
        let falling = |r: &mut wgpu::RenderPass, sum: &mut (u32, u32)| { let [t, n] = Self::falls(&self.falling, &v.falling, g, &s.weather, r); sum.0 += t; sum.1 += n };
        let mut sum = (0, 0);
        {
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("scene"), timestamp_writes: mark(Some(2), Some(3)), occlusion_query_set: None, multiview_mask: None,
                color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: &to.many, depth_slice: None, resolve_target: Some(under.map_or(&to.one, |u| &u.0)), ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store } })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: &to.deep, depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(0.0), store: wgpu::StoreOp::Store }), stencil_ops: None }),
            });
            r.set_bind_group(0, &v.reads.common, &[]);
            if !s.blocks.is_empty() {
                r.set_pipeline(&self.block);
                r.set_vertex_buffer(0, at_blocks.slice(..));
                r.draw(0..36, 0..s.blocks.len() as u32);
                self.triangles += s.blocks.len() as u32 * 12;
                self.draws += 1;
            }
            let [t, n] = self.veils.solid(&mut r); self.triangles += t; self.draws += n;
            let [t, n] = self.things.draw(&mut r); self.triangles += t; self.draws += n;
            for front in [false, true] {
                r.set_pipeline(if front { &self.front } else { &self.house });
                if !front { r.set_bind_group(1, &self.names.2, &[]) }
                for (t, (b, i, plain, n)) in seen.iter().filter(|_| self.houses).filter_map(|t| t.houses.as_ref().map(|h| (t, h))) {
                    let open = in_view(&open, t.round);
                    let part = match (front, open) { (true, true) => *plain..*n, (true, false) => 0..0, (false, true) => 0..*plain, (false, false) => 0..t.deep };
                    if part.is_empty() { continue }
                    r.set_vertex_buffer(0, b.slice(..)); r.set_index_buffer(i.slice(..), wgpu::IndexFormat::Uint32); r.draw_indexed(part.clone(), 0, 0..1);
                    self.triangles += part.len() as u32 / 3; self.draws += 1;
                }
            }
            let [t, n] = self.inside(&mut r, &open); self.triangles += t; self.draws += n;
            r.set_pipeline(&self.road);
            for (b, i, n) in seen.iter().filter_map(|t| t.ways.as_ref()) { r.set_vertex_buffer(0, b.slice(..)); r.set_index_buffer(i.slice(..), wgpu::IndexFormat::Uint32); r.draw_indexed(0..*n, 0, 0..1); self.triangles += n / 3; self.draws += 1 }
            r.set_pipeline(&self.ground);
            for t in seen.iter().filter(|t| in_view(&open, t.round)) {
                r.set_bind_group(1, &t.own, &[]);
                r.set_vertex_buffer(0, t.ground.slice(..));
                r.set_index_buffer(t.idx.slice(..), wgpu::IndexFormat::Uint32);
                r.draw_indexed(0..t.count, 0, 0..1);
                self.triangles += t.count / 3;
                self.draws += 1;
            }
            if let Some((idx, n)) = &self.lands.idx {
                r.set_index_buffer(idx.slice(..), wgpu::IndexFormat::Uint16);
                for (l, q) in self.lands.shown.iter().filter(|s| !self.lands.hollow.contains_key(&s.0)).filter_map(|(k, q, _)| Some((self.lands.all.get(k)?, q))).filter(|l| in_view(&open, l.0.round)) {
                    r.set_bind_group(1, &l.own, &[]);
                    r.set_vertex_buffer(0, l.ground.slice(..));
                    // (quarters that follow each other are one draw)
                    let mut i = 0;
                    while i < 4 { let from = i; while i < 4 && q[i] { i += 1 } if i > from { r.draw_indexed(from as u32 * n..i as u32 * n, 0, 0..1); self.triangles += (i - from) as u32 * n / 3; self.draws += 1 } else { i += 1 } }
                }
                for (l, h) in self.lands.hollow.iter().filter_map(|(k, h)| Some((self.lands.all.get(k)?, h))).filter(|l| in_view(&open, l.0.round)) {
                    r.set_bind_group(1, &l.own, &[]);
                    r.set_vertex_buffer(0, l.ground.slice(..));
                    r.set_index_buffer(h.idx.slice(..), wgpu::IndexFormat::Uint16);
                    r.draw_indexed(0..h.n, 0, 0..1);
                    if h.m > 0 { r.set_vertex_buffer(0, h.walls.slice(..)); r.draw(0..h.m, 0..1) }
                    self.triangles += (h.n + h.m) / 3;
                    self.draws += 2;
                }
            }
            if let Some(w) = self.grove.as_ref().filter(|_| self.trees) { let [t, n] = w.draw(&mut r, seen.iter().filter(|t| in_view(&open, t.round)).flat_map(|t| t.trees.iter().map(|t| &t.1).chain(t.low.iter().filter(|_| near(&s.eye, t.round) < LOW * (4.0 * self.far.low as f32).min(1.0)).map(|t| &t.2))).chain(Self::wood(&self.lands).filter(|t| in_view(&open, t.0)).filter_map(|t| t.1.1.as_ref()))); self.triangles += t; self.draws += n }
            if self.grass { let [t, n] = self.meadow.draw(&v.fields, &mut r); self.triangles += t; self.draws += n }
            self.things.under(&mut r);
            // last, so that only what is left open is painted
            r.set_pipeline(&self.sky);
            r.draw(0..3, 0..1);
            for [t, n] in [self.stars.draw(&mut r), self.bolt.draw(&mut r), self.air.draw(&mut r)] { self.triangles += t; self.draws += n }
            r.set_pipeline(&self.wire);
            for (b, n) in seen.iter().filter_map(|t| t.wires.as_ref()) { r.set_vertex_buffer(0, b.slice(..)); r.draw(0..6, 0..*n); self.triangles += n * 2; self.draws += 1 }
            if n_lines > 0 { if let Some(b) = &self.lines.0 { r.set_pipeline(&self.line); r.set_vertex_buffer(0, b.slice(..)); r.draw(0..6, 0..n_lines); self.triangles += n_lines * 2; self.draws += 1 } }
            if under.is_none() { for [t, n] in [self.lights.draw(&mut r), self.veils.draw(&mut r), self.puffs.draw(&mut r)] { sum.0 += t; sum.1 += n } falling(&mut r, &mut sum) }
        }
        if let Some((_, own, round)) = under {
            self.post.dim(&mut e, &v.reads.common, to);
            if let Some(((_, rounds), r)) = self.bands.as_ref().zip(v.round.as_ref()) { r.draw(&mut e, rounds, round) }
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("water"), timestamp_writes: None, occlusion_query_set: None, multiview_mask: None,
                color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: &to.many, depth_slice: None, resolve_target: Some(&to.one), ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Discard } })],
                // (only read, here and by the water itself)
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: &to.deep, depth_ops: None, stencil_ops: None }),
            });
            r.set_bind_group(0, &v.reads.common, &[]);
            r.set_bind_group(1, own, &[]);
            if s.sea.is_some() { r.set_pipeline(&self.water.1); r.draw(0..224 * 176 * 6, 0..1); sum.0 += 224 * 176 * 2; sum.1 += 1 }
            r.set_pipeline(&self.water.0);
            for (b, i, n) in seen.iter().filter_map(|t| t.water.as_ref()) { r.set_vertex_buffer(0, b.slice(..)); r.set_index_buffer(i.slice(..), wgpu::IndexFormat::Uint32); r.draw_indexed(0..*n, 0, 0..1); sum.0 += n / 3; sum.1 += 1 }
            for [t, n] in [self.lights.draw(&mut r), self.veils.draw(&mut r), self.puffs.draw(&mut r)] { sum.0 += t; sum.1 += n }
            falling(&mut r, &mut sum);
        }
        self.triangles += sum.0; self.draws += sum.1;
        self.post.meet(&mut e, &v.reads.common, to, mark(Some(4), None));
        self.post.measure(&mut e, &v.reads.common, to, None);
        self.post.bloom(&mut e, &v.reads.common, to);
        self.chart.draw(&mut e);
        self.draws += self.chart.draws;
        // (`to` holds the view, and looking needs the view's eyes)
        let picture = to.one.clone();
        let looks = v.eyes.look(d, &mut e, &picture);
        let to = v.target.as_ref().unwrap();
        {
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("film"), timestamp_writes: mark(None, Some(5)), color_attachments: &[Some(onto(view, fresh))], ..Default::default() });
            within(&mut r, pane);
            self.post.develop(&mut r, &v.reads.common, to);
            self.chart.lay(&mut r);
            self.words(&mut r, &v.reads.common, s.rects.len() as u32);
            self.draws += 1;
        }
        if let Some(t) = &mut v.timer { t.close(&mut e, first) }
        g.queue.submit([e.finish()]);
        if looks { v.eyes.listen() }
        if let Some(t) = &mut v.timer { t.send() }
        // (a page does this by itself)
        let _ = d.poll(wgpu::PollType::Poll);
        self.kit.opened = 1.0;
    }
    /// rain and snow; how many triangles, and draws
    fn falls(own: &(wgpu::RenderPipeline, wgpu::Buffer, wgpu::BindGroupLayout), group: &wgpu::BindGroup, g: &Gpu, w: &Weather, r: &mut wgpu::RenderPass) -> [u32; 2] {
        if w.count == 0 { return [0; 2] }
        let four = |a: [f32; 3], b: f32| [a[0], a[1], a[2], b];
        g.queue.write_buffer(&own.1, 0, bytes(&[[w.side, w.count as f32, w.wander, w.cover], four(w.way, w.long), four(w.gone, w.wide), four(w.tint, 0.0)]));
        r.set_pipeline(&own.0);
        r.set_bind_group(1, group, &[]);
        r.draw(0..6, 0..w.count);
        [w.count * 2, 1]
    }
    fn words(&self, r: &mut wgpu::RenderPass, common: &wgpu::BindGroup, n: u32) {
        let Some(b) = self.rects.0.as_ref().filter(|_| n > 0) else { return };
        r.set_bind_group(0, common, &[]);
        r.set_pipeline(&self.flat);
        r.set_bind_group(1, &self.letters.1.as_ref().unwrap().1, &[]);
        r.set_vertex_buffer(0, b.slice(..));
        r.draw(0..6, 0..n);
    }
    /// the whole map is open: it and the words are all there is
    fn only_chart(&mut self, g: &Gpu, v: &View, s: &Shot, view: &wgpu::TextureView, pane: Pane, fresh: bool) {
        self.write(g, s.letters);
        self.rects.fill(g, s.rects);
        let mut e = g.device.create_command_encoder(&Default::default());
        let c = &mut self.chart;
        c.draw(&mut e);
        (self.triangles, self.draws) = (self.portrait.2[0], self.portrait.2[1] + c.draws + 2);
        {
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("map"), color_attachments: &[Some(onto(view, fresh))], ..Default::default() });
            within(&mut r, pane);
            c.lay(&mut r);
            self.words(&mut r, &v.reads.common, s.rects.len() as u32);
        }
        g.queue.submit([e.finish()]);
        let _ = g.device.poll(wgpu::PollType::Poll);
    }
}
fn named(d: &wgpu::Device, layout: &wgpu::BindGroupLayout, letters: &wgpu::TextureView, logos: &wgpu::TextureView) -> wgpu::BindGroup {
    let view = |binding, v| wgpu::BindGroupEntry { binding, resource: wgpu::BindingResource::TextureView(v) };
    d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("names"), layout, entries: &[view(0, letters), view(1, logos)] })
}
impl Up {
    fn lose(&mut self, g: &Gpu, at: [i32; 2]) -> (Vec<Thing>, Option<Tree>) {
        self.lost.insert(at);
        let (mut out, mut tree) = (vec![], None);
        for f in self.feet.clone().iter().filter(|f| f.at == at) {
            match f.part {
                Part::Props(a, b) => for t in &mut Arc::make_mut(&mut self.props)[a as usize..b as usize] { out.push(*t); t.m = [[0.0; 4]; 3] },
                Part::Walls(a, b, loose) => { out.extend(loose); if let Some((v, ..)) = &self.houses { let one = core::mem::size_of::<House>(); g.queue.write_buffer(v, u64::from(a) * one as u64, &vec![0; (b - a) as usize * one]) } }
                Part::Tree(i) => if let Some((all, (rows, _))) = &mut self.trees {
                    let t = &mut Arc::make_mut(all)[i as usize];
                    if t.tall > 0.0 { tree = Some(*t) }
                    t.tall = 0.0;
                    g.queue.write_buffer(rows, u64::from(i) * core::mem::size_of::<Tree>() as u64, bytes(&[*t]));
                },
                Part::Lamp(i) => { let l = &mut Arc::make_mut(&mut self.lamps)[i as usize]; (l.range, l.colour, l.glass, l.wide) = (0.0, [0.0; 3], [0.0; 3], 0.0) }
                Part::Wires(a, b) => if let Some((v, _)) = &self.wires { let one = core::mem::size_of::<[[f32; 3]; 2]>(); g.queue.write_buffer(v, u64::from(a) * one as u64, &vec![0; (b - a) as usize * one]) },
            }
        }
        (out, tree)
    }
}
fn tell(t: &mut Option<Box<dyn traced::Tracer>>, key: (u32, u32), feet: &[Foot], at: [i32; 2]) { if let Some(t) = t { for f in feet.iter().filter(|f| f.at == at) { t.lose(key, &f.part) } } }
fn weight(l: &[Level]) -> u64 { l.iter().map(|l| l.rgba.len() as u64).sum() }
/// how far the nearest of a ball is
fn near(e: &Eye, (at, r): ([f32; 3], f32)) -> f32 { (0..3).map(|i| (at[i] - e.eye[i] as f32).powi(2)).sum::<f32>().sqrt() - r }
/// The part of the picture that holes take up: nothing outside of it is seen through them. All of it where one is too near to tell.
fn through(m: &[f32; 16], holes: &[[[f32; 3]; 4]]) -> [f32; 16] {
    let row = |i: usize, p: &[f32; 3]| m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i];
    let (mut lo, mut hi) = ([1f32; 2], [-1f32; 2]);
    for q in holes {
        let w = q.map(|p| row(3, &p));
        if w.iter().all(|w| *w < 0.3) { continue }
        if w.iter().any(|w| *w < 0.3) { return *m }
        let at = [0, 1].map(|i| { let v: [f32; 4] = std::array::from_fn(|k| row(i, &q[k]) / w[k]); (v.into_iter().fold(f32::MAX, f32::min).max(-1.0), v.into_iter().fold(f32::MIN, f32::max).min(1.0)) });
        if at.iter().any(|(a, b)| a >= b) { continue }
        for i in 0..2 { lo[i] = lo[i].min(at[i].0 - 0.01); hi[i] = hi[i].max(at[i].1 + 0.01) }
    }
    // (none is in the picture: a dot far to its side)
    if lo[0] >= hi[0] { (lo, hi) = ([1000.0; 2], [1000.001; 2]) }
    let mut out = *m;
    for i in 0..2 { let (mid, half) = ((lo[i] + hi[i]) / 2.0, (hi[i] - lo[i]) / 2.0); for c in 0..4 { out[c * 4 + i] = (m[c * 4 + i] - mid * m[c * 4 + 3]) / half } }
    out
}
/// Is any of a ball in the picture? By its four sides and the near one, taken out of the matrix; there is no far one.
pub(crate) fn in_view(m: &[f32; 16], (at, r): ([f32; 3], f32)) -> bool {
    let row = |i: usize| [m[i], m[4 + i], m[8 + i], m[12 + i]];
    let (x, y, w) = (row(0), row(1), row(3));
    [(1.0, x), (-1.0, x), (1.0, y), (-1.0, y), (0.0, x)].iter().all(|(s, a)| {
        let p = [0, 1, 2, 3].map(|i| w[i] + s * a[i]);
        p[0] * at[0] + p[1] * at[1] + p[2] * at[2] + p[3] >= -r * (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt()
    })
}
/// columns, and the picture's right, up and back; depth 1 at the near plane and 0 at infinity, as the page's reversed depth
pub fn clip(c: &Eye, size: [u32; 2]) -> ([f32; 16], [V; 3]) {
    let sub = |a: V, b: V| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    let dot = |a: V, b: V| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    let cross = |a: V, b: V| [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let unit = |a: V| { let l = dot(a, a).sqrt().max(1e-9); a.map(|v| v / l) };
    let z = unit(sub(c.eye, c.at));
    let x = unit(cross(c.up, z));
    let y = cross(z, x);
    const NEAR: f64 = 0.2;
    let f = 1.0 / (c.fov.to_radians() / 2.0).tan();
    let (fx, t) = (f * f64::from(size[1]) / f64::from(size[0]), [-dot(x, c.eye), -dot(y, c.eye), -dot(z, c.eye)]);
    let mut m = [0.0f32; 16];
    for i in 0..3 { m[i * 4..i * 4 + 4].copy_from_slice(&[(fx * x[i]) as f32, (f * y[i]) as f32, 0.0, -z[i] as f32]) }
    m[12..].copy_from_slice(&[(fx * t[0]) as f32, (f * t[1]) as f32, NEAR as f32, -t[2] as f32]);
    (m, [x, y, z])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn numbers_to_be_turned() {
        let mut bad = piedmont_tune::faults(&mut Far::default());
        bad.extend(piedmont_tune::faults(&mut crate::meadow::Sward::default()));
        bad.extend(piedmont_tune::faults(&mut crate::clouds::March::default()));
        bad.extend(piedmont_tune::faults(&mut crate::stars::Shine::default()));
        assert_eq!(bad, Vec::<String>::new());
    }
    #[test]
    fn what_is_behind_is_not_drawn() {
        let m = clip(&Eye { eye: [0.0; 3], at: [1.0, 0.0, 0.0], up: [0.0, 1.0, 0.0], fov: 55.0 }, [1280, 720]).0;
        assert!(in_view(&m, ([50.0, 0.0, 0.0], 1.0)) && in_view(&m, ([5000.0, 0.0, 100.0], 1.0)));
        assert!(!in_view(&m, ([-50.0, 0.0, 0.0], 1.0)) && !in_view(&m, ([5.0, 0.0, 500.0], 1.0)));
        // and one that is stood in is
        assert!(in_view(&m, ([-50.0, 0.0, 0.0], 60.0)));
    }
    #[test]
    fn from_a_tunnel_only_what_is_behind_its_end_is_drawn() {
        let m = clip(&Eye { eye: [0.0; 3], at: [1.0, 0.0, 0.0], up: [0.0, 1.0, 0.0], fov: 55.0 }, [1280, 720]).0;
        let end = |x: f32| [[x, -2.0, -4.0], [x, -2.0, 4.0], [x, 4.0, 4.0], [x, 4.0, -4.0]];
        let sees = |h: &[[[f32; 3]; 4]], at: [f32; 3]| in_view(&through(&m, h), (at, 1.0));
        assert!(sees(&[end(100.0)], [500.0, 0.0, 0.0]) && !sees(&[end(100.0)], [500.0, 0.0, 100.0]) && !sees(&[end(100.0)], [100.0, 20.0, 0.0]));
        assert!(!sees(&[], [500.0, 0.0, 0.0]) && !sees(&[end(-50.0)], [500.0, 0.0, 0.0]));
        // one is in the end itself
        assert!(sees(&[[[-1.0, -2.0, -4.0], [3.0, -2.0, 4.0], [3.0, 4.0, 4.0], [-1.0, 4.0, -4.0]]], [500.0, 0.0, 100.0]));
    }
    #[test]
    fn a_corner_is_as_long_as_its_pipeline_says() { assert_eq!((core::mem::size_of::<Corner>(), core::mem::size_of::<House>(), core::mem::size_of::<Block>(), core::mem::size_of::<Rect>(), core::mem::size_of::<Way>(), core::mem::size_of::<Wave>(), core::mem::size_of::<Point>(), core::mem::size_of::<Tree>(), core::mem::size_of::<Puff>()), (28, 64, 80, 96, 56, 36, 24, 28, 64)) }
}
