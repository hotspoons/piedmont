//! On whatever card there is; where none can trace rays the test says so and passes.
use piedmont_rays::{able, Knobs, Rays};
use piedmont_render::{Pane, far_rim, way, Level, Form, QUADS, Block, Foot, House, Part, Corner, Eye, Gpu, Light, Photo, Piece, Shot, Sky, Stuff, Weather, Lamp, Puff, Scene, COLOR};
use std::{cell::RefCell, rc::Rc, sync::Arc};

fn gpu() -> Option<Gpu> { gpu_with(|_| {}) }
/// one that is said to have less than it has
fn gpu_with(less: fn(&mut wgpu::Limits)) -> Option<Gpu> {
    let mut why = String::new();
    let i = wgpu::Instance::new(wgpu::InstanceDescriptor { backends: wgpu::Backends::VULKAN, ..wgpu::InstanceDescriptor::new_without_display_handle_from_env() });
    let g = pollster::block_on(Gpu::open_with(i, None, |a| able(a).map(|(f, mut l)| { less(&mut l); (f, l) }).map_err(|e| why = e).ok())).map_err(|e| why = e).ok();
    if !why.is_empty() { eprintln!("not tried: {why}"); untried(&why); return None }
    g
}
/// A test that found no card passes, and nobody is shown what one that passes has to say: so it is written down for `land.sh`, which tells it.
fn untried(why: &str) {
    let Some(to) = std::env::var_os("PIEDMONT_UNTRIED") else { return };
    let line = format!("{}: {}\n", std::thread::current().name().unwrap_or("?"), why.replace('\n', " "));
    std::io::Write::write_all(&mut std::fs::OpenOptions::new().create(true).append(true).open(to).unwrap(), line.as_bytes()).unwrap();
}
/// a piece of nothing but ground
fn bare(ground: Vec<Corner>, idx: Vec<u32>) -> Piece { Piece { ground, idx, photo: Some(Photo::default()), ..Default::default() } }
/// forty metres of flat ground, the block two metres high that stands on it, and the light of a clear day
struct Lawn { g: Gpu, s: Scene, knobs: Rc<RefCell<Knobs>>, sky: Sky, lamps: Vec<Lamp>, puffs: Vec<Puff>, dry: Vec<[f32; 5]>, eye: Option<Eye>, /** each picture on its own, or one of a row */ still: bool, /** when the next picture is, and how long after it the one after it, s */ when: [f64; 2] }
const SIZE: [u32; 2] = [96, 64];
impl Lawn {
    fn new(preset: &str) -> Option<Lawn> { Lawn::on(gpu()?, preset) }
    fn on(g: Gpu, preset: &str) -> Option<Lawn> {
        println!("{}", g.say());
        let knobs = Rc::new(RefCell::new(Knobs::default()));
        knobs.borrow_mut().preset(preset).unwrap();
        let stuff = Stuff { shapes: Arc::default(), ..Default::default() };
        let mut s = Scene::new(&g, COLOR, &stuff);
        s.tracer = Some(Box::new(Rays::new(&g, &stuff.shapes, knobs.clone(), None).with(Some(64 << 30))));
        let ground: Vec<Corner> = [[-20.0, -20.0], [20.0, -20.0], [-20.0, 20.0], [20.0, 20.0]].map(|[x, z]| Corner { at: [x, 0.0, z], n: way([0.0, 1.0, 0.0]), uv: [x / 40.0 + 0.5, z / 40.0 + 0.5] }).into();
        s.put(&g, (0, 0), &bare(ground, vec![0, 2, 1, 1, 2, 3]));
        // (and one more that comes and goes: its room is given to the next)
        s.put(&g, (1, 0), &bare(vec![Corner { at: [0.0, -9.0, 0.0], n: way([0.0, 1.0, 0.0]), uv: [0.0; 2] }; 3], vec![0, 1, 2]));
        s.keep(|k| k == (0, 0));
        let side = 0.6f32;
        let light = Light { lamp: [side, 0.8, 0.0, 0.0], sun: [3.0, 3.0, 3.0, 0.0], sun_dir: [side, 0.8, 0.0, 1.0], haze: [0.0, 100.0, 0.0, 0.0], film: [1.0, 1.0, 1.0, 1.0], grade: [0.0, 1.0, 1.0, 0.0], zenith: [0.0, 0.0, 0.0, 0.25], tint: [1.0; 4], rule: [0.07, 0.5, 1.0, 1.0], blade: [0.05, 0.1, 0.02, 0.0], tip: [0.1, 0.15, 0.04, 0.0], sward: [0.05, 0.1, 0.02, 1.0], ..Default::default() };
        Some(Lawn { g, s, knobs, sky: Sky { light, table: Arc::new((0..48 * 32).flat_map(|_| [0.2, 0.4, 0.9]).collect()), stamp: 1, night: None }, lamps: vec![], puffs: vec![], dry: vec![], eye: None, still: true, when: [0.0; 2] })
    }
    /// From the south, a little up: the block's shadow lies to the left. The mean colour of four by four dots at each place.
    fn see<const N: usize>(&mut self, x: f32, sea: Option<[f32; 2]>, at: [[usize; 2]; N]) -> [[f32; 3]; N] {
        let block = Block { m: [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, x, 1.0, 0.0, 1.0], tint: [0.8, 0.1, 0.1, 1.0] };
        let eye = Eye { eye: [0.0, 4.0, 12.0], at: [0.0, 1.0, 0.0], up: [0.0, 1.0, 0.0], fov: 50.0 };
        let eye = self.eye.unwrap_or(eye);
        let t = self.g.canvas(SIZE);
        self.s.draw(&self.g, &Shot { eye, sky: &self.sky, clouds: None, weather: Weather::default(), still: self.still, blocks: &[block], things: &[], puffs: &self.puffs, veils: &[], built: (0, &[]), lamps: &self.lamps, own: (0, 0.0), rects: &[], letters: None, seconds: self.when[0], sea, swell: &Default::default(), dry: &self.dry, holes: None, lines: &[], ground: &|_, _| Some(0.0) }, &t.create_view(&Default::default()), SIZE);
        self.when[0] += self.when[1];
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

/// a photograph of one colour, and of another in the quarter that is north and west
fn plain(c: [u8; 3], first: [u8; 3]) -> Photo {
    const N: u32 = 32;
    let rgba = (0..N * N).flat_map(|i| { let c = if i % N < N / 2 && i / N < N / 2 { first } else { c }; [c[0], c[1], c[2], 255] }).collect();
    Photo { form: Form::Dots, levels: vec![Level { size: [N, N], rgba }] }
}
/// how many pieces lie each way, m to a side, and how fine one is
const EACH: u32 = 16;
const WIDE: f32 = 50.0;
const FINE: u32 = 60;
const FINEST: u32 = 8;
/// A piece of a flat land of sixteen by sixteen: fine ground, and a tower in its middle
fn field(x: u32, y: u32, photo: Option<Photo>) -> Piece {
    let (x0, z0) = ((x as f32 - EACH as f32 / 2.0) * WIDE, (y as f32 - EACH as f32 / 2.0) * WIDE);
    let ground = (0..=FINE).flat_map(|r| (0..=FINE).map(move |c| { let uv = [c as f32 / FINE as f32, r as f32 / FINE as f32]; Corner { at: [x0 + uv[0] * WIDE, 0.0, z0 + uv[1] * WIDE], n: way([0.0, 1.0, 0.0]), uv } })).collect();
    let idx = (0..FINE).flat_map(|r| (0..FINE).flat_map(move |c| { let a = r * (FINE + 1) + c; let b = a + FINE + 1; [a, b, a + 1, a + 1, b, b + 1] })).collect();
    let (x, z) = (x0 + WIDE / 2.0, z0 + WIDE / 2.0 - 4.0);
    // (seen from the south)
    let wall = [[x - 4.0, 0.0, z], [x + 4.0, 0.0, z], [x + 4.0, 9.0, z], [x - 4.0, 9.0, z]].map(|at| House { at, n: way([0.0, 0.0, 1.0]), tint: [200; 4], wall: [at[0] - x, at[1], 9.0, 0.0], kind: [9.0, 0.0, 0.0, 0.0], hill: [0.0, -9000.0] });
    Piece { ground, idx, grid: 1, houses: wall.into(), house_idx: vec![0, 1, 2, 0, 2, 3], plain: 6, photo, ..Default::default() }
}
/// the coarse ground under all of it, half a metre lower
fn under() -> Vec<Corner> {
    let half = EACH as f32 / 2.0 * WIDE;
    let mut out: Vec<Corner> = (0..=QUADS).flat_map(|r| (0..=QUADS).map(move |c| { let uv = [c as f32 / QUADS as f32, r as f32 / QUADS as f32]; Corner { at: [(uv[0] * 2.0 - 1.0) * half, -0.5, (uv[1] * 2.0 - 1.0) * half], n: way([0.0, 1.0, 0.0]), uv } })).collect();
    for q in 0..4 { for i in far_rim(q) { let mut c = out[i as usize]; c.at[1] -= 5.0; out.push(c) } }
    out
}
const LAND: (u32, u32, u32) = (FINEST - 4, 1, 1);
/// Shows the coarse ground where pieces have none of their own: a sixteenth of its side is a piece, so a quarter of it is hidden only while all in it are whole.
fn lay(l: &mut Lawn) { let coarse = l.s.coarse(); l.s.show_far(&l.g, vec![(LAND, std::array::from_fn(|q| coarse.iter().any(|(x, y)| (x - EACH >= EACH / 2) == (q % 2 == 1) && (y - EACH >= EACH / 2) == (q > 1))), vec![])]) }
/// Coarse ground lies over the fine here, so that one sees which of the two is there: finer tiles are left out of it one by one, a wall hangs from the edge, a piece that
/// goes before anybody says so leaves no hole, and one that waits for its neighbours is not there. Once as it is, and once with a card that is late.
#[test]
fn coarse_ground_is_left_out_where_there_is_finer() {
    for late in [0, 3] {
        let Some(mut l) = Lawn::new("still") else { return };
        { let mut k = l.knobs.borrow_mut(); k.set("rays", 2.0).unwrap(); k.set("bounces", 1.0).unwrap(); k.set("grass", 0.0).unwrap(); }
        if late > 0 { l.s.tracer = Some(Box::new(Rays::new(&l.g, &Default::default(), l.knobs.clone(), None).with(Some(64 << 30)).late(late))) }
        l.s.keep(|_| false);
        l.s.from(FINEST, [0.0, 0.0, 60.0]);
        let (red, green) = ([200, 40, 40], [40, 160, 40]);
        let high = |up: f32| -> Vec<Corner> { under().into_iter().map(|c| Corner { at: [c.at[0], c.at[1] + up, c.at[2]], ..c }).collect() };
        l.s.put_far(&l.g, LAND, &high(3.0), &plain(green, green), None);
        for y in 7..10 { for x in 7..10 { l.s.put(&l.g, (EACH + x, EACH + y), &Piece { houses: vec![], house_idx: vec![], plain: 0, ..field(x, y, Some(plain(red, red))) }) } }
        let id = |x: u32, y: u32| (FINEST, EACH + x, EACH + y);
        let above = Eye { eye: [25.0, 120.0, 25.0], at: [25.0, 0.0, 25.0], up: [0.0, 0.0, -1.0], fov: 60.0 };
        // from above: the piece in the middle, and those to its west and east
        let places = [[46, 30], [23, 30], [69, 30]];
        let what = |c: [f32; 3]| if c[0] > c[1] * 1.3 { 'f' } else if c[1] > c[0] * 1.15 && c[1] > c[2] * 1.15 { 'c' } else { '-' };
        let look = |l: &mut Lawn, name: &str, eye: Eye, want: &str| {
            l.eye = Some(eye);
            let seen = l.see(-300.0, None, places);
            let is: String = seen.iter().map(|c| what(*c)).collect();
            println!("late {late}, {name}: {is} {seen:?}");
            assert_eq!(is, want, "late {late}, {name}");
        };
        l.s.show_far(&l.g, vec![(LAND, [true; 4], vec![])]);
        look(&mut l, "nothing left out", above, "ccc");
        l.s.show_far(&l.g, vec![(LAND, [true; 4], vec![id(8, 8)])]);
        look(&mut l, "one", above, "fcc");
        // from inside of it, a metre under the coarse ground: its wall, and not the sky below it
        look(&mut l, "the wall", Eye { eye: [25.0, 1.5, 25.0], at: [25.0, 1.5, 0.0], up: [0.0, 1.0, 0.0], fov: 4.0 }, "ccc");
        l.s.show_far(&l.g, vec![(LAND, [true; 4], vec![id(8, 8), id(9, 8), id(7, 8)])]);
        look(&mut l, "three, in two quarters", above, "fff");
        l.s.show_far(&l.g, vec![(LAND, [true; 4], vec![id(9, 8), id(7, 8)])]);
        look(&mut l, "two", above, "cff");
        l.s.keep(|k| k != (EACH + 9, EACH + 8));
        look(&mut l, "a piece is gone and nobody said so", above, "cfc");
        // and with the coarse ground under it
        l.s.put_far(&l.g, LAND, &high(0.0), &plain(green, green), None);
        l.s.show_far(&l.g, vec![(LAND, [true; 4], vec![])]);
        look(&mut l, "under it", above, "ffc");
        l.s.veil(&[(EACH + 8, EACH + 8)].into());
        look(&mut l, "one that waits", above, "cfc");
        l.s.veil(&Default::default());
        look(&mut l, "it waits no more", above, "ffc");
    }
}
/// More pieces than the program can tell photographs apart: the near ones have their own, and the far ones look at their part of the coarse ground's.
#[test]
fn more_pieces_than_pictures() {
    let Some(g) = gpu_with(|l| l.max_binding_array_elements_per_shader_stage = 64) else { return };
    let Some(mut l) = Lawn::on(g, "still") else { return };
    { let mut k = l.knobs.borrow_mut(); k.set("rays", 16.0).unwrap(); k.set("bounces", 0.0).unwrap(); k.set("grass", 0.0).unwrap(); }
    l.s.keep(|_| false);
    l.s.from(FINEST, [0.0, 380.0, 60.0]);
    let (red, green, blue) = ([200, 40, 40], [40, 160, 40], [40, 40, 200]);
    // (pieces are red; the ground under them is green, and blue north and west)
    l.s.put_far(&l.g, LAND, &under(), &plain(green, blue), None);
    for y in 0..EACH { for x in 0..EACH { l.s.put(&l.g, (EACH + x, EACH + y), &Piece { houses: vec![], house_idx: vec![], plain: 0, ..field(x, y, Some(plain(red, red))) }) } }
    lay(&mut l);
    // from the south over all of it: the nearest pieces, and two far ones to either side of the middle
    l.eye = Some(Eye { eye: [0.0, 60.0, 440.0], at: [0.0, 0.0, 200.0], up: [0.0, 1.0, 0.0], fov: 60.0 });
    let [near, west, east] = l.see(0.0, None, [[46, 56], [34, 22], [58, 22]]);
    println!("{}\nnear {near:?}, far off and west {west:?}, and east {east:?}", l.s.tracer.as_ref().unwrap().say());
    assert!(near[0] > near[1] * 1.3 && near[0] > near[2] * 1.3, "it has its own photograph");
    // (the pieces are as red as the near one; so far off the air pales what they show)
    assert!(west[2] > west[0] * 1.3 && west[2] > west[1] * 1.1, "it looks at the west of the coarse one");
    assert!(east[1] > east[0] * 1.15 && east[1] > east[2] * 1.1, "it looks at the east of the coarse one");
}
/// More of a map than there is room for: what is near is whole, what is far off is coarse, its houses go last, and nowhere is there a hole.
#[test]
fn more_map_than_room() {
    let all = |g: Option<Gpu>, name: &str| -> Option<([[f32; 3]; 5], Vec<(u32, u32)>, Vec<(u32, u32)>)> {
        let mut l = Lawn::on(g?, "still")?;
        { let mut k = l.knobs.borrow_mut(); k.set("rays", 16.0).unwrap(); k.set("bounces", 0.0).unwrap(); k.set("grass", 0.0).unwrap(); }
        l.s.keep(|_| false);
        let grey = || plain([110, 110, 110], [110, 110, 110]);
        l.s.from(FINEST, [0.0, 380.0, 60.0]);
        l.s.put_far(&l.g, LAND, &under(), &grey(), None);
        // (the farthest first: they have to make way)
        for y in 0..EACH { for x in 0..EACH { l.s.put(&l.g, (EACH + x, EACH + y), &field(x, y, Some(grey()))) } }
        lay(&mut l);
        l.eye = Some(Eye { eye: [0.0, 60.0, 440.0], at: [0.0, 0.0, 200.0], up: [0.0, 1.0, 0.0], fov: 60.0 });
        let seen = l.see(0.0, None, [[46, 56], [30, 30], [64, 22], [34, 22], [20, 24]]);
        let first = l.s.coarse();
        println!("{name}: {}\n{seen:?}", l.s.tracer.as_ref().unwrap().say());
        // and now from the other end: what is asked for again is put again, until nothing is
        for i in 0.. {
            let again = l.s.from(FINEST, [0.0, -380.0, 60.0]);
            if again.is_empty() { break }
            assert!(i < 400, "it never ends");
            for (x, y) in again { l.s.put(&l.g, (x, y), &field(x - EACH, y - EACH, None)) }
        }
        // (whoever shows the coarse ground has not heard of it yet: there is no hole meanwhile)
        l.s.show_far(&l.g, vec![(LAND, [false; 4], vec![])]);
        let early = l.see(0.0, None, [[46, 56], [30, 30], [64, 22], [34, 22], [20, 24]]);
        println!("{name}, before anybody knows: {early:?}");
        for (a, b) in seen.iter().zip(&early) { for i in 0..3 { assert!((a[i] - b[i]).abs() < 10.0 + 0.1 * a[i], "{a:?} became {b:?}") } }
        lay(&mut l);
        l.see::<1>(0.0, None, [[46, 56]]);
        println!("{name}: {}", l.s.tracer.as_ref().unwrap().say());
        Some((seen, first, l.s.coarse()))
    };
    let Some((whole, none, _)) = all(gpu(), "with room") else { return };
    assert!(none.is_empty());
    let (seen, first, then) = all(gpu_with(|l| l.max_storage_buffer_binding_size = 1 << 20), "without").unwrap();
    assert!(first.len() > 40 && first.len() < 250 && then.len() > 40, "{} and {}", first.len(), then.len());
    for (a, b) in whole.iter().zip(&seen) { for i in 0..3 { assert!((a[i] - b[i]).abs() < 10.0 + 0.1 * a[i], "{a:?} became {b:?}") } }
    let row = |v: &[(u32, u32)], y: u32| v.iter().filter(|k| k.1 == EACH + y).count();
    assert!(row(&first, EACH - 1) < 10 && row(&first, 0) == 16, "the near ones are whole, and not the far ones");
    assert!(row(&then, EACH - 1) == 16 && row(&then, 0) < 10, "and the other way round from the other end");
}
/// More lamps, puffs, dry roads and lit windows than any table holds: the picture is there, and the nearest of each count.
#[test]
fn more_of_everything_than_the_tables_hold() {
    let Some(mut l) = Lawn::new("medium") else { return };
    let light = &mut l.sky.light;
    (light.sun, light.sun_dir[3], light.lamp[3], light.film[3]) = ([0.0; 4], 0.0, 1.0, 14.0);
    let lamp = |x: f32, z: f32| Lamp { at: [x, 4.0, z], range: 20.0, dir: [0.0, -1.0, 0.0], inner: -2.0, colour: [30.0; 3], outer: -3.0, glass: [0.0; 3], wide: 0.0 };
    // (the one that is near is the last)
    let lamps = (0..3000).map(|i| lamp(200.0 + (i % 60) as f32 * 4.0, (i / 60) as f32 * 4.0)).chain([lamp(5.0, 0.0)]).collect();
    l.puffs = (0..5000).map(|i| Puff { at: [(i % 100) as f32 - 50.0, 30.0, -(i / 100) as f32], size: 0.3, colour: [0.2; 3], alpha: 0.5, axis: [0.0; 4], own: 0.0, seed: 0.0, more: [0.0; 2] }).collect();
    l.dry = vec![[300.0, 0.0, 310.0, 0.0, 5.0]; 100];
    let id = (1..999).map(|i| i as f32).find(|i| { let v = ((i * 0.7 + 63.2) * 12.9898 + 78.233f32).sin() * 43758.547; (0.8..0.95).contains(&(v - v.floor())) }).unwrap();
    let panes: Vec<House> = (0..6000).flat_map(|i| { let (x, y) = (i % 100, i / 100); [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]].map(|[s, u]| House { at: [x as f32 * 0.7 - 35.0 + s * 0.6, y as f32 * 0.7 + 1.0 + u * 0.6, -15.0], n: way([0.0, 0.0, 1.0]), tint: [90; 4], wall: [s * 0.6, u * 0.6, 0.6, 0.6], kind: [21.0, id, 0.0, 0.0], hill: [-9999.0, 0.0] }) }).collect();
    let idx: Vec<u32> = (0..6000).flat_map(|i| [0, 1, 2, 0, 2, 3].map(|k| i * 4 + k)).collect();
    l.s.put(&l.g, (2, 0), &Piece { lamps, plain: idx.len() as u32, houses: panes, house_idx: idx, ..bare(vec![Corner { at: [8.0, -9.0, 0.0], n: way([0.0, 1.0, 0.0]), uv: [0.0; 2] }; 3], vec![0, 1, 2]) });
    let mut lit = [[0.0; 3]; 2];
    for _ in 0..4 { lit = l.see(-6.0, Some([-30.0, 4000.0]), [[60, 35], [60, 10]]); }
    println!("{}\nunder the last of 3001 lamps {:?}, one of 6000 windows {:?}", l.s.tracer.as_ref().expect("the card refused it").say(), lit[0], lit[1]);
    assert!(lit[0][1] > 20.0 && lit[1].iter().sum::<f32>() > 10.0);
}
/// Some cards finish a structure late and do not say so to what is made of it (works.rs). Here every one is late by three pictures, and in each picture a piece comes, one goes or a wall is broken off:
/// there is ground everywhere in every one, what is new is shown before long although more comes all the time, and nothing ever stands still for it.
#[test]
fn no_hole_while_the_card_is_late() { late(usize::MAX) }
/// The same with every whole put together beside the pictures, as it is where there are many trees.
#[test]
fn no_hole_while_it_is_put_together_beside() { late(0) }
fn late(beside: usize) {
    let Some(mut l) = Lawn::new("low") else { return };
    { let mut k = l.knobs.borrow_mut(); k.set("rays", 4.0).unwrap(); k.set("scale", 1.0).unwrap(); k.set("bounces", 0.0).unwrap(); k.set("grass", 0.0).unwrap(); k.set("denoise", 0.0).unwrap(); }
    l.s.tracer = Some(Box::new(Rays::new(&l.g, &Default::default(), l.knobs.clone(), None).with(Some(64 << 30)).late(3).beside(beside)));
    l.still = false;
    l.s.keep(|_| false);
    l.s.from(FINEST, [0.0, 380.0, 60.0]);
    // (pieces are red, and the coarse ground is green: a tile of it lies under two by two)
    let (red, green) = ([200, 40, 40], [40, 160, 40]);
    for y in 0..EACH / 2 { for x in 0..EACH / 2 {
        let at = |v: u32| (v as f32 * 2.0 - EACH as f32 / 2.0 + 1.0) * WIDE;
        let ground: Vec<Corner> = under().into_iter().map(|c| Corner { at: [at(x) + c.at[0] / (EACH / 2) as f32, c.at[1], at(y) + c.at[2] / (EACH / 2) as f32], ..c }).collect();
        l.s.put_far(&l.g, (FINEST - 1, (EACH + x * 2) / 2, (EACH + y * 2) / 2), &ground, &plain(green, green), None);
    } }
    let piece = |x: u32, y: u32, photo: bool| Piece { feet: vec![Foot { at: [x as i32, y as i32], part: Part::Walls(0, 4, None) }], ..field(x, y, photo.then(|| plain(red, red))) };
    let mut have = std::collections::BTreeSet::new();
    let stops = |l: &Lawn| { let w = l.s.tracer.as_ref().unwrap().waits().unwrap(); println!("{w}"); w.split("and ").nth(1).unwrap().split(' ').next().unwrap().parse::<u32>().unwrap() };
    let (mut before, mut fine, mut holes) = (0, vec![], vec![]);
    for i in 0..90u32 {
        // north over the pieces, some six metres in a picture, and a look ahead and down
        let z = 330.0 - 6.0 * i as f32;
        let here = [EACH / 2, ((z / WIDE) + EACH as f32 / 2.0).floor() as u32];
        let mut near: Vec<(u32, u32)> = (0..EACH).flat_map(|y| (0..EACH).map(move |x| (x, y))).filter(|(x, y)| x.abs_diff(here[0]) <= 2 && y.abs_diff(here[1]) <= 3).collect();
        near.sort_by_key(|(x, y)| x.abs_diff(here[0]) + y.abs_diff(here[1]));
        l.s.keep(|(x, y)| near.contains(&(x - EACH, y - EACH)));
        have.retain(|k| near.contains(k));
        // a new one, or where all are there one comes once more
        let all: Vec<_> = near.iter().filter(|k| !have.contains(*k)).take(if i == 0 { 99 } else { 2 }).copied().collect();
        for (x, y) in all.iter().copied().chain([near[i as usize % 3]]) { let new = have.insert((x, y)); l.s.put(&l.g, (EACH + x, EACH + y), &piece(x, y, new)) }
        if i % 20 == 10 { l.s.lose(&l.g, [near[0].0 as i32, near[0].1 as i32]); }
        // (as the game has it: the coarse ground goes as soon as the piece is given)
        l.s.show_far(&l.g, (0..EACH / 2).flat_map(|y| (0..EACH / 2).map(move |x| (x, y))).map(|(x, y)| ((FINEST - 1, EACH / 2 + x, EACH / 2 + y), std::array::from_fn(|q| !have.contains(&(x * 2 + q as u32 % 2, y * 2 + q as u32 / 2))), vec![])).collect());
        l.eye = Some(Eye { eye: [20.0, 14.0, f64::from(z)], at: [20.0, 0.0, f64::from(z) - 30.0], up: [0.0, 1.0, 0.0], fov: 60.0 });
        let seen = l.see(-300.0, None, [[46, 56], [20, 44], [76, 44], [46, 34]]);
        if i == 0 { before = stops(&l) }
        for (n, c) in seen.iter().enumerate() { /* (the sky is light and blue; the back of a tower is only blue) */ if c[2] > c[0].max(c[1]) && c[2] > 170.0 { holes.push((i, n, *c)) } }
        fine.push(seen.iter().filter(|c| c[0] > c[1] * 1.3).count());
        std::thread::sleep(std::time::Duration::from_millis(30));
    }
    println!("of four places so many are fine: {fine:?}\nholes: {holes:?}");
    assert!(holes.is_empty(), "{} holes, the first in picture {}", holes.len(), holes[0].0);
    assert!(fine[10..].iter().sum::<usize>() * 2 > fine[10..].len() * 4, "what is new is shown before long");
    assert_eq!(stops(&l), before, "nothing stood still for it");
}
/// The card may lose all the ground of a whole, as Metal did (sees.rs). That is noticed, and mended before a picture on its own is taken or before the whole is handed on by
/// another thread; where a picture of many had to be made at once it is there again after a few.
#[test]
fn ground_that_is_lost_comes_back() {
    for (still, beside, bears) in [(true, usize::MAX, 0), (false, 0, 0), (false, usize::MAX, 9)] {
        let Some(mut l) = Lawn::new("low") else { return };
        { let mut k = l.knobs.borrow_mut(); k.set("scale", 1.0).unwrap(); k.set("bounces", 0.0).unwrap(); k.set("grass", 0.0).unwrap(); }
        l.s.keep(|_| false);
        l.s.tracer = Some(Box::new(Rays::new(&l.g, &Default::default(), l.knobs.clone(), None).with(Some(64 << 30)).beside(beside).holes(3)));
        l.still = still;
        let red = plain([200, 40, 40], [200, 40, 40]);
        l.s.put(&l.g, (EACH + 8, EACH + 8), &Piece { houses: vec![], house_idx: vec![], plain: 0, ..field(8, 8, Some(red)) });
        l.eye = Some(Eye { eye: [25.0, 10.0, 40.0], at: [25.0, 0.0, 25.0], up: [0.0, 1.0, 0.0], fov: 50.0 });
        let mut seen = vec![];
        for i in 0..30 {
            // (in play the first whole is sound, and the next one is not)
            if i == 3 { l.s.put(&l.g, (0, 0), &field(0, 0, None)) }
            let [c] = l.see(-300.0, None, [[46, 34]]); seen.push(c[0] > c[2] * 1.3); std::thread::sleep(std::time::Duration::from_millis(60));
        }
        let t = l.s.tracer.as_ref().unwrap();
        println!("still {still}, beside {beside}: ground in each picture {seen:?}\n{}", t.say());
        assert!(t.missing().is_none() && seen.iter().filter(|s| !**s).count() <= bears && seen[24..].iter().all(|s| *s), "still {still}, beside {beside}: {seen:?}");
        assert!(t.say().contains("ground and trees met at 2 of 2 places"));
        assert!(!t.say().contains("put together again 0 times"), "the test took no ground away");
    }
}
/// Under a roof that lets in a twentieth of the sky, as a wood's crowns do, one ray in twenty finds any light and most pictures say black everywhere round a dot. Pictures in play are as light there as
/// one that gathers thousands of rays, within a sixth, at `low` and at `medium`; and eyes get used to it, so that none of them is black.
#[test]
fn under_a_roof_with_holes_play_is_as_light_as_the_reference() {
    let place = |l: &mut Lawn| {
        let light = &mut l.sky.light;
        (light.sun, light.sky, light.film[3]) = ([0.0; 4], [1.0; 4], 2.0);
        // (boards a metre wide, and five centimetres between them)
        let boards: Vec<House> = (0..38).flat_map(|i| { let x = i as f32 * 1.05 - 20.0; [[x, 5.0, -20.0], [x + 1.0, 5.0, -20.0], [x + 1.0, 5.0, 20.0], [x, 5.0, 20.0]].map(|at| House { at, n: way([0.0, -1.0, 0.0]), tint: [60; 4], wall: [at[0], 5.0, 6.0, 0.0], kind: [9.0, 0.0, 0.0, 0.0], hill: [0.0, -9000.0] }) }).collect();
        let sides: Vec<House> = [[-20.0, -20.0, 20.0, -20.0], [20.0, -20.0, 20.0, 20.0], [20.0, 20.0, -20.0, 20.0], [-20.0, 20.0, -20.0, -20.0]].iter().flat_map(|[a, b, c, d]: &[f32; 4]| { let n = way([(d - b) / -40.0, 0.0, (c - a) / 40.0]); [[*a, 0.0, *b], [*c, 0.0, *d], [*c, 5.0, *d], [*a, 5.0, *b]].map(|at| House { at, n, tint: [60; 4], wall: [0.0, at[1], 6.0, 0.0], kind: [9.0, 0.0, 0.0, 0.0], hill: [0.0, -9000.0] }) }).collect();
        let houses: Vec<House> = boards.into_iter().chain(sides).collect();
        let idx: Vec<u32> = (0..houses.len() as u32 / 4).flat_map(|i| [0, 1, 2, 0, 2, 3].map(|k| i * 4 + k)).collect();
        l.s.put(&l.g, (2, 0), &Piece { plain: idx.len() as u32, houses, house_idx: idx, ..bare(vec![Corner { at: [8.0, -9.0, 0.0], n: way([0.0, 1.0, 0.0]), uv: [0.0; 2] }; 3], vec![0, 1, 2]) });
        l.eye = Some(Eye { eye: [0.0, 4.5, 6.0], at: [0.0, 0.0, 2.0], up: [0.0, 1.0, 0.0], fov: 45.0 });
        l.knobs.borrow_mut().set("grass", 0.0).unwrap();
    };
    // the lawn from above, all of it, in squares of four: nothing of the holes themselves is in the picture, and a dot is no longer than it is wide
    let places: [[usize; 2]; 48] = std::array::from_fn(|i| [4 + (i % 12) * 7, 6 + (i / 12) * 15]);
    let mean = |v: &[[f32; 3]]| v.iter().flatten().sum::<f32>() / v.len() as f32 / 3.0;
    let Some(mut l) = Lawn::new("still") else { return };
    place(&mut l);
    l.knobs.borrow_mut().set("rays", 64.0).unwrap();
    for _ in 0..7 { l.see(-300.0, None, places); }
    let sum = mean(&l.see(-300.0, None, places));
    println!("{}\ngathered {sum}", l.s.tracer.as_ref().unwrap().say());
    assert!(sum > 20.0, "eyes are used to it");
    for preset in ["low", "medium"] {
        let mut l = Lawn::new(preset).unwrap();
        place(&mut l);
        (l.still, l.when) = (false, [1.0, 0.1]);
        for _ in 0..60 { l.see(-300.0, None, places); }
        // (what is left of noise is not what is asked about)
        let many: Vec<f32> = (0..12).map(|_| mean(&l.see(-300.0, None, places))).collect();
        let play = many.iter().sum::<f32>() / 12.0;
        println!("{preset}: {play}, {many:?}\n{}", l.s.tracer.as_ref().unwrap().say());
        assert!((play - sum).abs() < sum / 6.0, "{preset} has {play}, and the reference {sum}");
        assert!(many.iter().all(|m| (m - play).abs() < play / 10.0), "{preset} is now light and now dark: {many:?}");
    }
}
/// A tree keeps the sun off the lawn, and so does what grows lower than a tree.
#[test]
fn undergrowth_stands_there() {
    use piedmont_render::{Bud, Grown, Plant, Sprig, Tree};
    let Some(mut l) = Lawn::new("still") else { return };
    { let mut k = l.knobs.borrow_mut(); k.set("rays", 32.0).unwrap(); k.set("grass", 0.0).unwrap(); k.set("wind", 0.0).unwrap(); }
    l.s.bud(&l.g, &Bud { leaves: 1, barks: 1, kinds: 1, leaf: 4, bark: 4, colours: Level { size: [64, 1], rgba: vec![200; 256] } });
    // some layers of leaves four metres up, and a trunk
    let card = |y: f32, half: f32, rank: f32| [[-1.0, -1.0], [1.0, -1.0], [1.0, 1.0], [-1.0, 1.0]].map(|[x, z]: [f32; 2]| Sprig { at: [x * half, y, z * half], n: [0, 127, 0, 0], uv: [32768; 2], off: [0, 0, 0, (rank * 32767.0) as i16], own: [255, 0, 128, 0] });
    let quads = |n: u32, from: u32| (0..n).flat_map(move |i| [0, 1, 2, 0, 2, 3].map(|k| from + i * 4 + k)).collect::<Vec<u32>>();
    let tree = || {
        let leaves: Vec<Sprig> = (1..10).flat_map(|i| card(4.0 + i as f32 * 0.05, 2.0, 0.05 + i as f32 / 10.0)).collect();
        let trunk = [[-0.1, 0.0], [0.1, 0.0], [0.1, 4.0], [-0.1, 4.0]].map(|[x, y]| Sprig { at: [x, y, 0.0], n: [0, 0, 127, 0], uv: [0; 2], off: [0; 4], own: [255, 0, 128, 0] });
        let idx = [quads(9, 0), quads(1, 36)].concat();
        Plant { row: 0, bark: 0, leaf: vec![255; 84], thin: vec![128; 20], soon: 1.0, rows: false, grown: vec![(0, Grown { corners: leaves.into_iter().chain(trunk).collect(), idx, leaf_to: [54; 4], bark: 54, bark_to: [6; 4], coarse: 54, coarse_to: [6; 4], height: 5.0, radius: 2.0, share: 1.0 })] }
    };
    let one = Tree { at: [0.0; 3], tall: 5.0, set: [0, 0, 128, 0], turn: [0, 16384], lean: [0; 2] };
    // (the sun stands to the right: the shade is on the lawn to the left of the foot)
    l.eye = Some(Eye { eye: [-3.0, 3.0, 9.0], at: [-3.2, 0.0, 0.0], up: [0.0, 1.0, 0.0], fov: 40.0 });
    let far = [[46, 31]];
    let mut look = |trees: Vec<Tree>, low: Vec<Tree>| { l.s.plant(&l.g, &tree()); l.s.put(&l.g, (2, 0), &Piece { trees, low, ..bare(vec![Corner { at: [8.0, -9.0, 0.0], n: way([0.0, 1.0, 0.0]), uv: [0.0; 2] }; 3], vec![0, 1, 2]) }); l.see(-300.0, None, far)[0][1] };
    let (open, high, low) = (look(vec![], vec![]), look(vec![one], vec![]), look(vec![], vec![one]));
    println!("the lawn {open}, under a tree {high}, under one that counts as undergrowth {low}");
    assert!(high * 1.3 < open, "leaves keep the sun off");
    assert!((low - high).abs() < 6.0, "undergrowth is there");
}
/// Traced light is laid on a part of a surface as on all of one: dot for dot, and nothing beside it.
#[test]
fn a_pane_shows_what_a_whole_surface_does() {
    let see = |whole: [u32; 2], origin: [u32; 2]| {
        let mut l = Lawn::new("medium")?;
        let block = Block { m: [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 1.0], tint: [0.8, 0.1, 0.1, 1.0] };
        let eye = Eye { eye: [0.0, 4.0, 12.0], at: [0.0, 1.0, 0.0], up: [0.0, 1.0, 0.0], fov: 50.0 };
        let (t, mut v) = (l.g.canvas(whole), l.s.view(&l.g));
        let shot = Shot { eye, sky: &l.sky, clouds: None, weather: Weather::default(), still: true, blocks: &[block], things: &[], puffs: &[], veils: &[], built: (0, &[]), lamps: &[], own: (0, 0.0), rects: &[], letters: None, seconds: 0.0, sea: None, swell: &Default::default(), dry: &[], holes: None, lines: &[], ground: &|_, _| Some(0.0) };
        l.s.draw_in(&l.g, &mut v, &shot, &t.create_view(&Default::default()), Pane { origin, size: SIZE }, true);
        assert!(l.s.tracer.is_some(), "rays did not draw it: {:?}", l.s.refused);
        let c = l.g.copy(&t, |_| ());
        l.g.device.poll(wgpu::PollType::wait_indefinitely()).unwrap();
        Some(c.rgb().unwrap())
    };
    let (wide, [x0, y0]) = (171usize, [37usize, 23]);
    let Some(alone) = see(SIZE, [0, 0]) else { return };
    let there = see([wide as u32, 109], [x0 as u32, y0 as u32]).unwrap();
    let [w, h] = SIZE.map(|v| v as usize);
    let part: Vec<u8> = (0..h).flat_map(|y| there[((y + y0) * wide + x0) * 3..][..w * 3].to_vec()).collect();
    assert!(alone.chunks_exact(3).any(|c| c != &alone[..3]), "there is nothing to be seen");
    let off = part.chunks_exact(3).zip(alone.chunks_exact(3)).filter(|(a, b)| a != b).count();
    assert_eq!(off, 0, "dots that are others in the pane");
    let beside = there.chunks_exact(3).enumerate().filter(|(i, c)| { let (x, y) = (i % wide, i / wide); !((x0..x0 + w).contains(&x) && (y0..y0 + h).contains(&y)) && **c != [0; 3] }).count();
    assert_eq!(beside, 0, "dots beside the pane");
}
