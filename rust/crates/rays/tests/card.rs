//! On whatever card there is; where none can trace rays the test says so and passes.
use piedmont_rays::{able, Knobs, Rays};
use piedmont_render::{way, Block, Foot, House, Part, Corner, Eye, Gpu, Light, Photo, Piece, Shot, Sky, Stuff, Weather, Lamp, Puff, Scene, COLOR};
use std::{cell::RefCell, rc::Rc, sync::Arc};

fn gpu() -> Option<Gpu> {
    let mut why = String::new();
    let i = wgpu::Instance::new(wgpu::InstanceDescriptor { backends: wgpu::Backends::VULKAN, ..wgpu::InstanceDescriptor::new_without_display_handle_from_env() });
    let g = pollster::block_on(Gpu::open_with(i, None, |a| able(a).map_err(|e| why = e).ok())).map_err(|e| why = e).ok();
    if !why.is_empty() { eprintln!("not tried: {why}"); return None }
    g
}
/// a piece of nothing but ground
fn bare(ground: Vec<Corner>, idx: Vec<u32>) -> Piece { Piece { feet: vec![], lamps: vec![], props: vec![], ground, idx, grid: 0, houses: vec![], house_idx: vec![], deep: 0, plain: 0, ways: vec![], way_idx: vec![], water: vec![], water_idx: vec![], photo: Some(Photo::default()), cover: None, trees: vec![], wires: vec![] } }
/// forty metres of flat ground, the block two metres high that stands on it, and the light of a clear day
struct Lawn { g: Gpu, s: Scene, knobs: Rc<RefCell<Knobs>>, sky: Sky, lamps: Vec<Lamp>, puffs: Vec<Puff> }
const SIZE: [u32; 2] = [96, 64];
impl Lawn {
    fn new(preset: &str) -> Option<Lawn> {
        let g = gpu()?;
        println!("{}", g.say());
        let knobs = Rc::new(RefCell::new(Knobs::default()));
        knobs.borrow_mut().preset(preset).unwrap();
        let stuff = Stuff { shapes: Arc::default(), ..Default::default() };
        let mut s = Scene::new(&g, COLOR, &stuff);
        s.tracer = Some(Box::new(Rays::new(&g, &stuff.shapes, knobs.clone())));
        let ground: Vec<Corner> = [[-20.0, -20.0], [20.0, -20.0], [-20.0, 20.0], [20.0, 20.0]].map(|[x, z]| Corner { at: [x, 0.0, z], n: way([0.0, 1.0, 0.0]), uv: [x / 40.0 + 0.5, z / 40.0 + 0.5] }).into();
        s.put(&g, (0, 0), &bare(ground, vec![0, 2, 1, 1, 2, 3]));
        // (and one more that comes and goes: its room is given to the next)
        s.put(&g, (1, 0), &bare(vec![Corner { at: [0.0, -9.0, 0.0], n: way([0.0, 1.0, 0.0]), uv: [0.0; 2] }; 3], vec![0, 1, 2]));
        s.keep(|k| k == (0, 0));
        let side = 0.6f32;
        let light = Light { lamp: [side, 0.8, 0.0, 0.0], sun: [3.0, 3.0, 3.0, 0.0], sun_dir: [side, 0.8, 0.0, 1.0], haze: [0.0, 100.0, 0.0, 0.0], film: [1.0, 1.0, 1.0, 1.0], grade: [0.0, 1.0, 1.0, 0.0], zenith: [0.0, 0.0, 0.0, 0.25], tint: [1.0; 4], rule: [0.07, 0.5, 1.0, 1.0], blade: [0.05, 0.1, 0.02, 0.0], tip: [0.1, 0.15, 0.04, 0.0], sward: [0.05, 0.1, 0.02, 1.0], ..Default::default() };
        Some(Lawn { g, s, knobs, sky: Sky { light, table: Arc::new((0..48 * 32).flat_map(|_| [0.2, 0.4, 0.9]).collect()), stamp: 1 }, lamps: vec![], puffs: vec![] })
    }
    /// From the south, a little up: the block's shadow lies to the left. The mean colour of four by four dots at each place.
    fn see<const N: usize>(&mut self, x: f32, sea: Option<[f32; 2]>, at: [[usize; 2]; N]) -> [[f32; 3]; N] {
        let block = Block { m: [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, x, 1.0, 0.0, 1.0], tint: [0.8, 0.1, 0.1, 1.0] };
        let eye = Eye { eye: [0.0, 4.0, 12.0], at: [0.0, 1.0, 0.0], up: [0.0, 1.0, 0.0], fov: 50.0 };
        let t = self.g.canvas(SIZE);
        self.s.draw(&self.g, &Shot { eye, sky: &self.sky, clouds: None, weather: Weather::default(), still: true, blocks: &[block], things: &[], puffs: &self.puffs, lamps: &self.lamps, own: (0, 0.0), rects: &[], letters: None, seconds: 0.0, sea, dry: &[], holes: None, ground: &|_, _| Some(0.0) }, &t.create_view(&Default::default()), SIZE);
        let c = self.g.copy(&t, |_| ());
        self.g.device.poll(wgpu::PollType::wait_indefinitely()).unwrap();
        let rgb = c.rgb().unwrap();
        at.map(|[x, y]| std::array::from_fn(|i| (0..16).map(|k| f32::from(rgb[((y + k / 4) * 96 + x + k % 4) * 3 + i])).sum::<f32>() / 16.0))
    }
}
#[test]
fn a_block_on_a_lawn_has_a_shadow_and_a_sky() {
    let Some(mut l) = Lawn::new("still") else { return };
    { let mut k = l.knobs.borrow_mut(); k.set("rays", 16.0).unwrap(); k.set("bounces", 2.0).unwrap(); }
    let places = [[46, 30], [36, 35], [70, 35], [46, 2]];
    let sum @ [block, shade, open, air] = l.see(0.0, None, places);
    println!("{}\nblock {block:?}, shade {shade:?}, lawn {open:?}, sky {air:?}", l.s.tracer.as_ref().unwrap().say());
    assert!(air[2] > air[0] * 1.2, "the sky is blue");
    assert!(block[0] > block[1] * 1.3, "the block is red");
    assert!(shade[1] * 1.3 < open[1] && shade[1] > 2.0, "its shadow is darker than the lawn, and not black");
    // a wall to the right shades the lawn, until it is broken off
    let wall = [[8.0, 0.0, -6.0], [8.0, 0.0, 6.0], [8.0, 6.0, 6.0], [8.0, 6.0, -6.0]].map(|at| House { at, n: way([-1.0, 0.0, 0.0]), tint: [200; 4], wall: [at[2], 0.0, 6.0, 0.0], kind: [9.0, 0.0, 0.0, 0.0], hill: [0.0, -9000.0] });
    l.s.put(&l.g, (2, 0), &Piece { houses: wall.into(), house_idx: vec![0, 1, 2, 0, 2, 3], plain: 6, feet: vec![Foot { at: [8, 0], part: Part::Walls(0, 4, None) }], ..bare(vec![Corner { at: [8.0, -9.0, 0.0], n: way([0.0, 1.0, 0.0]), uv: [0.0; 2] }; 3], vec![0, 1, 2]) });
    let [dark] = l.see(0.0, None, [places[2]]);
    // (hidden by a game it throws no shade either, and shown again it does)
    l.s.houses = false;
    let [hidden] = l.see(0.0, None, [places[2]]);
    l.s.houses = true;
    let [again] = l.see(0.0, None, [places[2]]);
    println!("the wall hidden {hidden:?}, shown again {again:?}");
    assert!((hidden[1] - open[1]).abs() < 6.0 && (again[1] - dark[1]).abs() < 6.0);
    l.s.lose(&l.g, [8, 0]);
    let [free] = l.see(0.0, None, [places[2]]);
    println!("behind a wall {dark:?}, without it {free:?}");
    assert!(dark[1] * 1.2 < open[1] && (free[1] - open[1]).abs() < 6.0);
    // thick smoke between it and the sun, out of the picture
    l.puffs.push(Puff { at: [9.4, 7.2, 0.0], size: 2.4, colour: [0.2; 3], alpha: 1.0, axis: [0.0; 4], own: 0.0, seed: 0.0, more: [0.0; 2] });
    let [smoky] = l.see(0.0, None, [places[2]]);
    l.puffs.clear();
    println!("under smoke {smoky:?}");
    assert!(smoky[1] * 1.15 < open[1]);
    // the same, from one path to a dot of each of many pictures: the block came from the side, and left nothing where it was
    { let mut k = l.knobs.borrow_mut(); k.preset("ultra").unwrap(); k.set("rays", 2.0).unwrap(); k.set("bounces", 2.0).unwrap(); }
    for i in 0..10 { l.see(-3.0 + 0.3 * i as f32, None, []); }
    for _ in 0..14 { l.see(0.0, None, []); }
    let many = l.see(0.0, None, places);
    println!("played: {many:?}\n{}", l.s.tracer.as_ref().unwrap().say());
    for (a, b) in sum.iter().zip(&many) { for i in 0..3 { assert!((a[i] - b[i]).abs() < 12.0 + 0.1 * a[i], "{a:?} is played as {b:?}") } }
    // the sea over all of it: blue, and the block still stands out of it
    let [block, sea] = l.see(0.0, Some([1.0, 4000.0]), [[46, 28], [70, 40]]);
    println!("block {block:?}, sea {sea:?}");
    assert!(sea[2] > sea[0] * 1.3 && block[0] > block[1] * 1.3);
}
/// Night, with nothing to see by but one lamp, and then but one lit window.
#[test]
fn a_lamp_and_a_window_light_a_lawn() {
    let Some(mut l) = Lawn::new("still") else { return };
    { let mut k = l.knobs.borrow_mut(); k.set("rays", 16.0).unwrap(); k.set("bounces", 1.0).unwrap(); }
    let light = &mut l.sky.light;
    (light.sun, light.sun_dir[3], light.lamp[3]) = ([0.0; 4], 0.0, 1.0);
    l.lamps.push(Lamp { at: [5.0, 4.0, 0.0], range: 20.0, dir: [0.0, -1.0, 0.0], inner: -2.0, colour: [30.0; 3], outer: -3.0, glass: [0.0; 3], wide: 0.0 });
    let [open, shade] = l.see(0.0, None, [[60, 35], [35, 36]]);
    println!("{}\nlawn under a lamp {open:?}, behind the block {shade:?}", l.s.tracer.as_ref().unwrap().say());
    assert!(open[1] > 20.0 && shade[1] * 3.0 < open[1]);
    // a window two metres wide, whose number says that it is lit
    l.lamps.clear();
    l.sky.light.film[3] = 14.0;
    let id = (1..999).map(|i| i as f32).find(|i| { let v = ((i * 0.7 + 63.2) * 12.9898 + 78.233f32).sin() * 43758.547; (0.8..0.95).contains(&(v - v.floor())) }).unwrap();
    let pane = [[7.0, 1.0, -1.0], [7.0, 1.0, 1.0], [7.0, 3.0, 1.0], [7.0, 3.0, -1.0]].map(|at: [f32; 3]| House { at, n: way([-1.0, 0.0, 0.0]), tint: [90; 4], wall: [(at[2] + 1.0) / 2.0, (at[1] - 1.0) / 2.0, 2.0, 2.0], kind: [21.0, id, 0.0, 0.0], hill: [-9999.0, 0.0] });
    l.s.put(&l.g, (2, 0), &Piece { houses: pane.into(), house_idx: vec![0, 1, 2, 0, 2, 3], plain: 6, ..bare(vec![Corner { at: [8.0, -9.0, 0.0], n: way([0.0, 1.0, 0.0]), uv: [0.0; 2] }; 3], vec![0, 1, 2]) });
    // asked for its light, and met by rays that go anywhere: that is the same light
    let places = [[66, 35], [58, 34], [52, 40]];
    let asked = l.see(-6.0, None, places);
    { let mut k = l.knobs.borrow_mut(); k.set("windows", 0.0).unwrap(); k.set("rays", 64.0).unwrap(); }
    let mut met = [[0.0; 3]; 3];
    for _ in 0..8 { met = l.see(-6.0, None, places); }
    println!("by a window: asked {asked:?}, met {met:?}");
    assert!(asked[0][0] > 15.0);
    for (a, b) in asked.iter().zip(&met) { assert!((a[0] - b[0]).abs() < 3.0 + 0.12 * b[0], "{a:?} is not {b:?}") }
}
/// The least there is: rays straight down on a triangle, some of which miss. If this fails, the driver is at fault and not the renderer.
#[test]
fn a_ray_meets_a_triangle() {
    let Some(g) = gpu() else { return };
    let d = &g.device;
    let buffer = |b: &[u8], usage| { let to = d.create_buffer(&wgpu::BufferDescriptor { label: None, size: b.len() as u64, usage: usage | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }); g.queue.write_buffer(&to, 0, b); to };
    let corners: Vec<u8> = [0.0f32, 0.0, 0.0, 8.0, 0.0, 0.0, 0.0, 0.0, 8.0].iter().flat_map(|v| v.to_le_bytes()).collect();
    let corners = buffer(&corners, wgpu::BufferUsages::BLAS_INPUT);
    let size = wgpu::BlasTriangleGeometrySizeDescriptor { vertex_format: wgpu::VertexFormat::Float32x3, vertex_count: 3, index_format: None, index_count: None, flags: wgpu::AccelerationStructureGeometryFlags::OPAQUE };
    let (flags, update_mode) = (wgpu::AccelerationStructureFlags::PREFER_FAST_TRACE, wgpu::AccelerationStructureUpdateMode::Build);
    let blas = d.create_blas(&wgpu::CreateBlasDescriptor { label: None, flags, update_mode }, wgpu::BlasGeometrySizeDescriptors::Triangles { descriptors: vec![size.clone()] });
    let mut tlas = d.create_tlas(&wgpu::CreateTlasDescriptor { label: None, max_instances: 1, flags, update_mode });
    tlas[0] = Some(wgpu::TlasInstance::new(&blas, [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0], 7, 0xff, 0, wgpu::AccelerationStructureInstanceFlags::empty()));
    let mut e = d.create_command_encoder(&Default::default());
    e.build_acceleration_structures([&wgpu::BlasBuildEntry { blas: &blas, geometry: wgpu::BlasGeometries::TriangleGeometries(vec![wgpu::BlasTriangleGeometry { size: &size, vertex_buffer: &corners, first_vertex: 0, vertex_stride: 12, index_buffer: None, first_index: None, transform_buffer: None, transform_buffer_offset: None }]) }], [&tlas]);
    g.queue.submit([e.finish()]);
    let text = "enable wgpu_ray_query;
@group(0) @binding(0) var all: acceleration_structure; @group(0) @binding(1) var<storage, read_write> out: array<f32>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  var q: ray_query; rayQueryInitialize(&q, all, RayDesc(0u, 0xffu, 0.0, 100.0, vec3f(f32(id.x) + 0.25, 5.0, f32(id.y) + 0.25), vec3f(0, -1, 0)));
  while (rayQueryProceed(&q)) {}
  let r = rayQueryGetCommittedIntersection(&q); out[id.y * 8u + id.x] = select(r.t + f32(r.instance_custom_data), -1.0, r.kind == RAY_QUERY_INTERSECTION_NONE);
}";
    let module = d.create_shader_module(wgpu::ShaderModuleDescriptor { label: None, source: wgpu::ShaderSource::Wgsl(text.into()) });
    let p = d.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: None, layout: None, module: &module, entry_point: None, compilation_options: Default::default(), cache: None });
    let (out, back) = (buffer(&[0; 256], wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC), buffer(&[0; 256], wgpu::BufferUsages::MAP_READ));
    let b = d.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &p.get_bind_group_layout(0), entries: &[wgpu::BindGroupEntry { binding: 0, resource: tlas.as_binding() }, wgpu::BindGroupEntry { binding: 1, resource: out.as_entire_binding() }] });
    let mut e = d.create_command_encoder(&Default::default());
    { let mut c = e.begin_compute_pass(&Default::default()); c.set_pipeline(&p); c.set_bind_group(0, &b, &[]); c.dispatch_workgroups(1, 1, 1) }
    e.copy_buffer_to_buffer(&out, 0, &back, 0, 256);
    g.queue.submit([e.finish()]);
    back.slice(..).map_async(wgpu::MapMode::Read, |r| r.unwrap());
    d.poll(wgpu::PollType::wait_indefinitely()).unwrap();
    let v: Vec<f32> = back.slice(..).get_mapped_range().unwrap().chunks_exact(4).map(|c| f32::from_le_bytes(c.try_into().unwrap())).collect();
    for z in 0..8 { for x in 0..8 { let met = (x + z) as f32 + 0.5 < 8.0; assert_eq!(v[z * 8 + x], if met { 12.0 } else { -1.0 }, "{x} {z}") } }
}
