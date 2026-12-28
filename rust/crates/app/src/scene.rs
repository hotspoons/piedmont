//! The map in the native game: its ground and photographs, its roads as ribbons, its houses as blocks and its cars as
//! boxes. It is a stand-in and not a second renderer (PLAN-RUST-ENGINE.md, "Drawing"): four short pipelines, enough to
//! see where one drives.
use crate::{gpu::{Gpu, DEPTH, SAMPLES}, hud::Rect};
use piedmont_engine::{car::{turn, Quat, V}, camera::Camera, modes::{air::axes, row::{Flight, Medium, Motion, Row}, State}, rides::{Empty, View}, site::{ears, Building, Key, Road, Site, Tile}, World};
use std::{collections::{BTreeMap, BTreeSet}, sync::{mpsc, Arc}};
use wgpu::util::DeviceExt;

/// a block to be drawn: a cube of 1 m each way from its middle, turned and stretched, and its colour
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Block { pub m: [f32; 16], pub tint: [f32; 4] }
impl Block {
    /// `at` in the frame of `pose`, `half` its half sizes
    pub fn new(pose: (V, Quat), at: V, half: V, tint: [f32; 3]) -> Self {
        let col = |i: usize| { let mut v = [0.0; 3]; v[i] = half[i]; let c = turn(pose.1, v); [c[0] as f32, c[1] as f32, c[2] as f32, 0.0] };
        let o = turn(pose.1, at);
        let mut m = [0.0; 16];
        for i in 0..3 { m[i * 4..i * 4 + 4].copy_from_slice(&col(i)) }
        m[12..].copy_from_slice(&[(pose.0[0] + o[0]) as f32, (pose.0[1] + o[1]) as f32, (pose.0[2] + o[2]) as f32, 1.0]);
        Block { m, tint: [tint[0], tint[1], tint[2], 1.0] }
    }
}
/// a car as a body, a cabin, four wheels and its lamps; `half` is half its length, height and width
pub fn car(out: &mut Vec<Block>, pose: (V, Quat), half: V, paint: [f32; 3], wheel: f64, steer: f64) {
    let [l, h, w] = half;
    let (glass, rubber) = ([0.03, 0.04, 0.05], [0.015, 0.015, 0.015]);
    let belt = h * 1.16;
    out.push(Block::new(pose, [0.0, (0.2 + belt) / 2.0, 0.0], [l, (belt - 0.2) / 2.0, w], paint));
    out.push(Block::new(pose, [-l * 0.12, (belt + h * 2.0) / 2.0, 0.0], [l * 0.5, h - belt / 2.0, w * 0.84], glass));
    out.push(Block::new(pose, [-l * 0.12, h * 2.0, 0.0], [l * 0.42, 0.03, w * 0.8], paint));
    for s in [-1.0, 1.0] {
        out.push(Block::new(pose, [l, belt * 0.72, s * w * 0.72], [0.02, 0.08, w * 0.18], [0.95, 0.93, 0.8]));
        out.push(Block::new(pose, [-l, belt * 0.8, s * w * 0.72], [0.02, 0.07, w * 0.18], [0.55, 0.01, 0.01]));
        for (x, by) in [(l * 0.62, steer), (-l * 0.6, 0.0)] {
            let (hs, hc) = ((-by * 0.5).sin(), (-by * 0.5).cos());
            let at = turn(pose.1, [x, wheel, s * w * 0.9]);
            let [qx, qy, qz, qw] = pose.1;
            let q = [qx * hc - qz * hs, qw * hs + qy * hc, qx * hs + qz * hc, qw * hc - qy * hs];
            out.push(Block::new(([pose.0[0] + at[0], pose.0[1] + at[1], pose.0[2] + at[2]], q), [0.0; 3], [wheel, wheel, 0.11], rubber));
        }
    }
}
pub fn yaw_pose(at: V, yaw: f64, pitch: f64) -> (V, Quat) {
    let (sy, cy, sp, cp) = ((-yaw / 2.0).sin(), (-yaw / 2.0).cos(), (pitch / 2.0).sin(), (pitch / 2.0).cos());
    (at, [sy * sp, sy * cp, cy * sp, cy * cp])
}
/// Whoever is not in a car, and what stands about, as blocks: a stand-in like the rest. `aboard`: somebody is on it.
pub fn figure(out: &mut Vec<Block>, row: &Row, s: &State, aboard: bool) {
    let [f, r, u] = axes(s.yaw, s.pitch, s.roll);
    // what flies turns about its middle; what rolls leans about its tyres
    let mid = if row.medium == Medium::Air { row.body.height * 0.5 } else { 0.0 };
    let pose = ([s.at[0] - u[0] * mid, s.at[1] + mid - u[1] * mid, s.at[2] - u[2] * mid], basis(f, u, r));
    let [l, w, h] = [row.size[0] / 2.0, row.size[1] / 2.0, row.size[2]];
    let (skin, cloth, dark, glass) = ([0.6, 0.36, 0.25], [0.1, 0.16, 0.3], [0.03, 0.03, 0.035], [0.05, 0.07, 0.09]);
    let mut spun = vec![];
    let mut put = |at: V, half: V, tint: [f32; 3]| out.push(Block::new(pose, at, half, tint));
    let stride = (s.phase * std::f64::consts::TAU).sin() * s.effort.min(1.0);
    let person = |at: V, seated: bool| {
        let mut all: Vec<(V, V, [f32; 3])> = vec![];
        let mut put = |at: V, half: V, tint: [f32; 3]| all.push((at, half, tint));
        let leg = if seated { 0.0 } else { stride * 0.25 };
        if seated { for z in [-0.12, 0.12] { put([at[0] + 0.2, at[1] + 0.02, z], [0.24, 0.08, 0.08], dark) } }
        else { for z in [-0.1f64, 0.1] { put([at[0] + leg * z.signum(), at[1] + 0.42, z], [0.08, 0.42, 0.08], dark) } }
        let base = at[1] + if seated { 0.0 } else { 0.82 };
        put([at[0], base + 0.3, 0.0], [0.13, 0.32, 0.21], cloth);
        put([at[0] + 0.02, base + 0.78, 0.0], [0.11, 0.13, 0.1], skin);
        all
    };
    match &row.motion {
        Motion::Legs(m) if m.base == 0.0 || row.person => for (a, h, t) in person([0.0; 3], false) { put(a, h, t) },
        Motion::Legs(_) => {
            if aboard { for (a, h, t) in person([0.0, h * 0.72, 0.0], true) { put(a, h, t) } }
            put([0.0, h * 0.55, 0.0], [l * 0.6, h * 0.17, w * 0.8], row.paint);
            put([l * 0.75, h * 0.85, 0.0], [l * 0.2, h * 0.13, w * 0.4], row.paint);
            for (x, k) in [(0.45, 1.0), (-0.45, -1.0)] { for z in [-0.5f64, 0.5] { put([l * (x + stride * 0.2 * k * z.signum()), h * 0.2, w * z], [0.06, h * 0.2, 0.06], row.paint) } }
        }
        Motion::Wheels(m) => {
            let rad = (m.base * 0.24).clamp(0.08, 0.34);
            if aboard { if h < 0.4 { for (a, h, t) in person([0.0, h, 0.0], false) { put(a, h, t) } } else { for (a, h, t) in person([-l * 0.1, h * 0.72, 0.0], true) { put(a, h, t) } } }
            put([0.0, rad * 1.5, 0.0], [m.base * 0.42, rad * 0.55, (w * 0.4).max(0.05)], row.paint);
            if h > 0.6 { put([l * 0.45, h * 0.85, 0.0], [0.04, 0.04, w * 0.9], dark) }
            for x in [-0.5, 0.5] { for z in if m.lean > 0.0 && row.size[1] < 1.0 { [0.0, 0.0] } else { [-0.85, 0.85] } { put([m.base * x, rad, w * z], [rad, rad, 0.05], dark) } }
        }
        Motion::Boat(_) => {
            put([0.0, h * 0.15, 0.0], [l, h * 0.25, w], row.paint);
            if aboard { for (a, h, t) in person([-l * 0.2, h * 0.45, 0.0], true) { put(a, h, t) } }
        }
        Motion::Air(m) => {
            let beat = (s.phase * std::f64::consts::TAU).sin();
            if row.person { for (a, h, t) in person([0.0; 3], false) { put(a, h, t) } } else {
                put([0.0, h * 0.45, 0.0], [l * 0.85, h * 0.2, (w * 0.12).max(0.12)], row.paint);
                put([l * 0.45, h * 0.6, 0.0], [l * 0.22, h * 0.12, (w * 0.1).max(0.1)], glass);
                put([-l * 0.85, h * 0.75, 0.0], [l * 0.08, h * 0.2, 0.05], row.paint);
            }
            match m.craft.flight {
                Flight::Rotor | Flight::Omni => for a in [0.0, std::f64::consts::FRAC_PI_2] {
                    let q = s.phase * 9.0 + a;
                    spun.push(Block::new((pose.0, times(pose.1, [0.0, (q / 2.0).sin(), 0.0, (q / 2.0).cos()])), [0.0, h, 0.0], [l.max(w) * 0.8, 0.03, 0.12], dark));
                },
                Flight::Ufo => put([0.0, h * 0.4, 0.0], [l, h * 0.12, w], row.paint),
                Flight::Wing => put([0.0, h * 0.5, 0.0], [l * 0.16, 0.05, w], row.paint),
                Flight::Flap => for z in [-1.0, 1.0] { put([0.0, h * 0.7 + beat * w * 0.25, z * w * 0.55], [l.min(0.6) * 0.5, 0.03, w * 0.45], row.paint) },
            }
        }
        _ => {}
    }
    out.extend(spun);
}
fn times(a: Quat, b: Quat) -> Quat { let ([x, y, z, w], [i, j, k, r]) = (a, b); [w * i + x * r + y * k - z * j, w * j - x * k + y * r + z * i, w * k + x * j - y * i + z * r, w * r - x * i - y * j - z * k] }
/// the turn whose x is `f`, whose y is `u` and whose z is `r`
fn basis(f: V, u: V, r: V) -> Quat {
    let t = f[0] + u[1] + r[2];
    let q = if t > 0.0 { let s = (t + 1.0).sqrt() * 2.0; [(u[2] - r[1]) / s, (r[0] - f[2]) / s, (f[1] - u[0]) / s, s / 4.0] }
        else if f[0] > u[1] && f[0] > r[2] { let s = (1.0 + f[0] - u[1] - r[2]).sqrt() * 2.0; [s / 4.0, (u[0] + f[1]) / s, (r[0] + f[2]) / s, (u[2] - r[1]) / s] }
        else if u[1] > r[2] { let s = (1.0 + u[1] - f[0] - r[2]).sqrt() * 2.0; [(u[0] + f[1]) / s, s / 4.0, (r[1] + u[2]) / s, (r[0] - f[2]) / s] }
        else { let s = (1.0 + r[2] - f[0] - u[1]).sqrt() * 2.0; [(r[0] + f[2]) / s, (r[1] + u[2]) / s, s / 4.0, (f[1] - u[0]) / s] };
    q
}
/// everything that moves
pub fn blocks(w: &World) -> Vec<Block> {
    let mut out = vec![];
    if let (Some(c), Some(d)) = (&w.car, &w.car_def) { car(&mut out, w.car_pose(), [d.size[0] / 2.0, d.size[2] / 2.0, d.size[1] / 2.0], d.paint, c.spec.wheel_radius, c.state.steer) }
    if let Some(r) = &w.rider { if r.view != View::First { figure(&mut out, &r.row, &r.seen(w.alpha), true) } }
    for l in &w.left { match &l.what {
        Empty::Car(c) => { let (p, q) = c.0.pose(&w.physics); let d = turn(q, [0.0, -c.0.contact_drop(), 0.0]); car(&mut out, ([p[0] + d[0], p[1] + d[1], p[2] + d[2]], q), [c.1.size[0] / 2.0, c.1.size[2] / 2.0, c.1.size[1] / 2.0], c.1.paint, c.0.spec.wheel_radius, 0.0) }
        Empty::Mode(m) => figure(&mut out, &m.0, &m.1, false),
    } }
    const PAINTS: [[f32; 3]; 7] = [[0.6, 0.6, 0.62], [0.04, 0.05, 0.06], [0.75, 0.75, 0.72], [0.2, 0.02, 0.02], [0.03, 0.08, 0.2], [0.25, 0.26, 0.27], [0.05, 0.12, 0.08]];
    if let Some(t) = &w.traffic {
        for (i, s) in w.seats().into_iter().enumerate() {
            if (s.at[0] - w.camera.eye[0]).hypot(s.at[2] - w.camera.eye[2]) > 1500.0 { continue }
            let half = t.models.get(s.model).copied().unwrap_or([2.2, 0.72, 0.9]);
            car(&mut out, yaw_pose(s.at, s.yaw, s.pitch), half, PAINTS[(i * 5 + s.model) % PAINTS.len()], 0.32, 0.0);
        }
    }
    out.extend(w.board.marks.iter().map(|m| Block::new(yaw_pose(m.at, m.yaw, 0.0), [0.0; 3], m.half, m.tint)));
    out
}

/// position, normal and colour of one corner
type Corner = [f32; 9];
struct Made { key: Key, fine: bool, tile: Arc<Tile>, photo: Option<Vec<image::RgbaImage>>, solid: Vec<Corner> }
struct Up { fine: bool, round: ([f32; 3], f32), pos: wgpu::Buffer, norm: wgpu::Buffer, uv: wgpu::Buffer, idx: wgpu::Buffer, count: u32, photo: wgpu::BindGroup, solid: Option<(wgpu::Buffer, u32)> }
pub struct Scene {
    ground: wgpu::RenderPipeline, solid: wgpu::RenderPipeline, block: wgpu::RenderPipeline, sky: wgpu::RenderPipeline, flat: wgpu::RenderPipeline, format: wgpu::TextureFormat,
    eye: wgpu::Buffer, common: wgpu::BindGroup, own: wgpu::BindGroupLayout,
    tiles: BTreeMap<Key, Up>, asked: BTreeSet<(Key, bool)>, ask: mpsc::Sender<(Arc<Tile>, bool)>, got: mpsc::Receiver<Made>, photos: BTreeMap<Key, wgpu::BindGroup>,
    blocks: Room, rects: Room, target: Option<([u32; 2], wgpu::TextureView, wgpu::TextureView)>,
    pub triangles: u32,
}
/// a buffer that is made anew when it is too small
#[derive(Default)]
struct Room(Option<wgpu::Buffer>);
impl Room {
    fn fill<T: Copy>(&mut self, g: &Gpu, v: &[T]) -> &wgpu::Buffer {
        let need = core::mem::size_of_val(v) as u64;
        if self.0.as_ref().is_none_or(|b| b.size() < need) { self.0 = Some(g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("rows"), size: need.next_power_of_two().max(16_384), usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false })) }
        let b = self.0.as_ref().unwrap();
        if need > 0 { g.queue.write_buffer(b, 0, bytes(v)) }
        b
    }
}
pub fn bytes<T: Copy>(v: &[T]) -> &[u8] { unsafe { core::slice::from_raw_parts(v.as_ptr().cast(), core::mem::size_of_val(v)) } }
fn v3(a: V) -> [f32; 3] { a.map(|v| v as f32) }

impl Scene {
    pub fn new(g: &Gpu, site: Option<&Site>, format: wgpu::TextureFormat) -> Self {
        let d = &g.device;
        let shader = d.create_shader_module(wgpu::include_wgsl!("scene.wgsl"));
        let entry = |binding, visibility, ty| wgpu::BindGroupLayoutEntry { binding, visibility, ty, count: None };
        let common = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("eye"), entries: &[
            entry(0, wgpu::ShaderStages::VERTEX_FRAGMENT, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }),
            entry(1, wgpu::ShaderStages::FRAGMENT, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
        ] });
        let own = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("photo"), entries: &[
            entry(0, wgpu::ShaderStages::FRAGMENT, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }),
        ] });
        let layout = |groups: &[Option<&wgpu::BindGroupLayout>]| d.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: groups, immediate_size: 0 });
        let (plain, dressed) = (layout(&[Some(&common)]), layout(&[Some(&common), Some(&own)]));
        let pipeline = |vs: &str, fs: &str, layout: &wgpu::PipelineLayout, buffers: &[Option<wgpu::VertexBufferLayout>], write: bool, bias: i32| d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(vs), layout: Some(layout), multiview_mask: None, cache: None,
            vertex: wgpu::VertexState { module: &shader, entry_point: Some(vs), compilation_options: Default::default(), buffers },
            primitive: Default::default(),
            depth_stencil: Some(wgpu::DepthStencilState { format: DEPTH, depth_write_enabled: Some(write), depth_compare: Some(if write { wgpu::CompareFunction::Greater } else { wgpu::CompareFunction::Always }), stencil: Default::default(), bias: wgpu::DepthBiasState { constant: bias, slope_scale: bias as f32 / 4.0, clamp: 0.0 } }),
            multisample: wgpu::MultisampleState { count: SAMPLES, ..Default::default() },
            fragment: Some(wgpu::FragmentState { module: &shader, entry_point: Some(fs), compilation_options: Default::default(), targets: &[Some(wgpu::ColorTargetState { format, blend: Some(wgpu::BlendState::ALPHA_BLENDING), write_mask: wgpu::ColorWrites::ALL })] }),
        });
        let (p, n, u) = (wgpu::vertex_attr_array![0 => Float32x3], wgpu::vertex_attr_array![1 => Float32x3], wgpu::vertex_attr_array![2 => Float32x2]);
        let vertex = |stride, attributes| Some(wgpu::VertexBufferLayout { array_stride: stride, step_mode: wgpu::VertexStepMode::Vertex, attributes });
        let corner = wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32x3];
        let row = wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x4, 2 => Float32x4, 3 => Float32x4, 4 => Float32x4];
        let rect = wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x4];
        let eye = d.create_buffer(&wgpu::BufferDescriptor { label: Some("eye"), size: 96, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let sampler = d.create_sampler(&wgpu::SamplerDescriptor { mag_filter: wgpu::FilterMode::Linear, min_filter: wgpu::FilterMode::Linear, mipmap_filter: wgpu::MipmapFilterMode::Linear, anisotropy_clamp: 8, ..Default::default() });
        let (ask, got) = maker(site);
        Scene {
            ground: pipeline("ground", "earth", &dressed, &[vertex(12, &p), vertex(12, &n), vertex(8, &u)], true, 0),
            solid: pipeline("solid", "paint", &plain, &[vertex(36, &corner)], true, 8),
            block: pipeline("block", "paint", &plain, &[Some(wgpu::VertexBufferLayout { array_stride: 80, step_mode: wgpu::VertexStepMode::Instance, attributes: &row })], true, 0),
            sky: pipeline("sky", "air", &plain, &[], false, 0),
            flat: pipeline("rect", "ink", &plain, &[Some(wgpu::VertexBufferLayout { array_stride: 32, step_mode: wgpu::VertexStepMode::Instance, attributes: &rect })], false, 0),
            format,
            common: d.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &common, entries: &[wgpu::BindGroupEntry { binding: 0, resource: eye.as_entire_binding() }, wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&sampler) }] }),
            eye, own, tiles: BTreeMap::new(), asked: BTreeSet::new(), ask, got, photos: BTreeMap::new(), blocks: Room::default(), rects: Room::default(), target: None, triangles: 0,
        }
    }
    /// Brings what is on the card in line with the tiles there are; `all`: waits until it is.
    pub fn sync(&mut self, g: &Gpu, site: Option<&Site>, all: bool) {
        let Some(site) = site else { return };
        self.tiles.retain(|k, _| site.tiles.contains_key(k));
        self.photos.retain(|k, _| site.tiles.contains_key(k));
        for (k, t) in &site.tiles {
            if self.tiles.get(k).is_some_and(|u| u.fine == t.fine) || !self.asked.insert((*k, t.fine)) { continue }
            let _ = self.ask.send((t.clone(), !self.photos.contains_key(k)));
        }
        loop {
            let made = if all && !self.asked.is_empty() { self.got.recv().ok() } else { self.got.try_recv().ok() };
            let Some(m) = made else { break };
            self.asked.remove(&(m.key, m.fine));
            // (a tile that was let go or changed while it was being made is not wanted any more)
            if site.tiles.get(&m.key).is_some_and(|t| t.fine == m.fine) { self.take(g, m) }
            // one a picture is enough to keep up, and does not show
            if !all { break }
        }
    }
    fn take(&mut self, g: &Gpu, m: Made) {
        let d = &g.device;
        if let Some(levels) = &m.photo {
            let size = wgpu::Extent3d { width: levels[0].width(), height: levels[0].height(), depth_or_array_layers: 1 };
            let t = d.create_texture(&wgpu::TextureDescriptor { label: Some("photo"), size, mip_level_count: levels.len() as u32, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: wgpu::TextureFormat::Rgba8UnormSrgb, usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST, view_formats: &[], texture_binding_view_dimension: None });
            for (i, l) in levels.iter().enumerate() {
                g.queue.write_texture(wgpu::TexelCopyTextureInfo { mip_level: i as u32, ..t.as_image_copy() }, l, wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(l.width() * 4), rows_per_image: None }, wgpu::Extent3d { width: l.width(), height: l.height(), depth_or_array_layers: 1 });
            }
            self.photos.insert(m.key, d.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &self.own, entries: &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&t.create_view(&Default::default())) }] }));
        }
        let Some(photo) = self.photos.get(&m.key).cloned() else { return };
        let buffer = |b: &[u8], usage| d.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("tile"), contents: b, usage });
        let (v, t) = (wgpu::BufferUsages::VERTEX, &m.tile.mesh);
        // a ball round all that is in it, to tell whether any of it is in the picture
        let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
        for p in t_pos(&m) { for i in 0..3 { lo[i] = lo[i].min(p[i]); hi[i] = hi[i].max(p[i]) } }
        let round = ([0, 1, 2].map(|i| (lo[i] + hi[i]) / 2.0), (0..3).map(|i| (hi[i] - lo[i]).powi(2)).sum::<f32>().sqrt() / 2.0);
        self.tiles.insert(m.key, Up {
            round, fine: m.fine, pos: buffer(bytes(&t.pos), v), norm: buffer(bytes(&t.norm), v), uv: buffer(bytes(&t.uv), v), idx: buffer(bytes(&t.idx), wgpu::BufferUsages::INDEX), count: t.idx.len() as u32, photo,
            solid: (!m.solid.is_empty()).then(|| (buffer(bytes(&m.solid), v), m.solid.len() as u32)),
        });
    }
    pub fn draw(&mut self, g: &Gpu, cam: &Camera, blocks: &[Block], rects: &[Rect], view: &wgpu::TextureView, size: [u32; 2]) {
        let d = &g.device;
        if self.target.as_ref().is_none_or(|t| t.0 != size) {
            let make = |format| d.create_texture(&wgpu::TextureDescriptor { label: Some("target"), size: wgpu::Extent3d { width: size[0], height: size[1], depth_or_array_layers: 1 }, mip_level_count: 1, sample_count: SAMPLES, dimension: wgpu::TextureDimension::D2, format, usage: wgpu::TextureUsages::RENDER_ATTACHMENT, view_formats: &[], texture_binding_view_dimension: None }).create_view(&Default::default());
            self.target = Some((size, make(self.format), make(DEPTH)));
        }
        let sight = clip(cam, size);
        let mut eye = sight.to_vec();
        let (at, sun) = (v3(cam.eye), [0.548f32, 0.712, 0.438]);
        eye.extend([at[0], at[1], at[2], 1.0, sun[0], sun[1], sun[2], 0.0]);
        g.queue.write_buffer(&self.eye, 0, bytes(&eye));
        let (at_blocks, at_rects) = (self.blocks.fill(g, blocks), self.rects.fill(g, rects));
        let (_, many, deep) = self.target.as_ref().unwrap();
        let mut e = d.create_command_encoder(&Default::default());
        self.triangles = 0;
        {
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("scene"), timestamp_writes: None, occlusion_query_set: None, multiview_mask: None,
                color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: many, depth_slice: None, resolve_target: Some(view), ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Discard } })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: deep, depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(0.0), store: wgpu::StoreOp::Discard }), stencil_ops: None }),
            });
            r.set_bind_group(0, &self.common, &[]);
            r.set_pipeline(&self.sky);
            r.draw(0..3, 0..1);
            r.set_pipeline(&self.ground);
            for t in self.tiles.values().filter(|t| in_view(&sight, t.round)) {
                r.set_bind_group(1, &t.photo, &[]);
                for (k, b) in [&t.pos, &t.norm, &t.uv].into_iter().enumerate() { r.set_vertex_buffer(k as u32, b.slice(..)) }
                r.set_index_buffer(t.idx.slice(..), wgpu::IndexFormat::Uint32);
                r.draw_indexed(0..t.count, 0, 0..1);
                self.triangles += t.count / 3;
            }
            r.set_pipeline(&self.solid);
            for (b, n) in self.tiles.values().filter(|t| in_view(&sight, t.round)).filter_map(|t| t.solid.as_ref()) { r.set_vertex_buffer(0, b.slice(..)); r.draw(0..*n, 0..1); self.triangles += n / 3 }
            if !blocks.is_empty() {
                r.set_pipeline(&self.block);
                r.set_vertex_buffer(0, at_blocks.slice(..));
                r.draw(0..36, 0..blocks.len() as u32);
                self.triangles += blocks.len() as u32 * 12;
            }
            if !rects.is_empty() {
                r.set_pipeline(&self.flat);
                r.set_vertex_buffer(0, at_rects.slice(..));
                r.draw(0..6, 0..rects.len() as u32);
            }
        }
        g.queue.submit([e.finish()]);
    }
}
fn t_pos(m: &Made) -> impl Iterator<Item = [f32; 3]> + '_ { m.tile.mesh.pos.chunks_exact(3).map(|p| [p[0], p[1], p[2]]).chain(m.solid.iter().map(|c| [c[0], c[1], c[2]])) }
/// Is any of a ball in the picture? By its four sides and the near one, taken out of the matrix; there is no far one.
fn in_view(m: &[f32; 16], (at, r): ([f32; 3], f32)) -> bool {
    let row = |i: usize| [m[i], m[4 + i], m[8 + i], m[12 + i]];
    let (x, y, w) = (row(0), row(1), row(3));
    [(1.0, x), (-1.0, x), (1.0, y), (-1.0, y), (0.0, x)].iter().all(|(s, a)| {
        let p = [0, 1, 2, 3].map(|i| w[i] + s * a[i]);
        p[0] * at[0] + p[1] * at[1] + p[2] * at[2] + p[3] >= -r * (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt()
    })
}
/// columns; depth 1 at the near plane and 0 at infinity, as the page's reversed depth
fn clip(c: &Camera, size: [u32; 2]) -> [f32; 16] {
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
    m
}

/* ---- what is made of a tile, on other threads ---- */

type Asks = (mpsc::Sender<(Arc<Tile>, bool)>, mpsc::Receiver<Made>);
fn maker(site: Option<&Site>) -> Asks {
    let (ask, jobs) = mpsc::channel::<(Arc<Tile>, bool)>();
    let (done, got) = mpsc::channel();
    let Some(site) = site else { return (ask, got) };
    let jobs = Arc::new(std::sync::Mutex::new(jobs));
    for _ in 0..std::thread::available_parallelism().map_or(2, |n| n.get() / 2).clamp(1, 6) {
        let (jobs, done, roads, houses) = (jobs.clone(), done.clone(), site.roads.clone(), site.buildings.clone());
        std::thread::Builder::new().name("scene".into()).spawn(move || loop {
            let Ok((t, with)) = jobs.lock().unwrap().recv() else { return };
            let photo = with.then(|| photo(&t));
            if done.send(Made { key: t.key, fine: t.fine, solid: solid(&t, &roads, &houses), photo, tile: t }).is_err() { return }
        }).expect("a thread");
    }
    (ask, got)
}
/// a tile's photograph and its smaller copies; plain grass where there is none
fn photo(t: &Tile) -> Vec<image::RgbaImage> {
    let first = image::ImageReader::open(&t.photo).ok().and_then(|r| r.decode().ok()).map_or_else(|| image::RgbaImage::from_pixel(1, 1, image::Rgba([96, 112, 72, 255])), |p| p.to_rgba8());
    let mut out = vec![first];
    while let Some(l) = out.last().filter(|l| l.width() > 1 && l.height() > 1) { let next = image::imageops::thumbnail(l, l.width() / 2, l.height() / 2); out.push(next) }
    out
}
fn solid(t: &Tile, roads: &[Road], houses: &[Building]) -> Vec<Corner> {
    let mut out: Vec<Corner> = vec![];
    let mut tri = |a: V, b: V, c: V, n: [f32; 3], tint: [f32; 3]| for p in [a, b, c] { let p = v3(p); out.push([p[0], p[1], p[2], n[0], n[1], n[2], tint[0], tint[1], tint[2]]) };
    // roads: ribbons that follow the ground, three heights across
    let (step, lift) = if t.fine { (3.0, 0.05) } else { (12.0, 0.5) };
    for r in roads {
        let mut was: Option<[V; 3]> = None;
        for w in r.line.windows(2) {
            let (dx, dz) = (w[1][0] - w[0][0], w[1][1] - w[0][1]);
            let len = dx.hypot(dz);
            if len < 0.01 { continue }
            let n = (len / step).ceil().max(1.0);
            for k in 0..=n as usize {
                let (x, z) = (w[0][0] + dx * k as f64 / n, w[0][1] + dz * k as f64 / n);
                let mut row = [[0.0; 3]; 3];
                let whole = [-1.0, 0.0, 1.0].iter().enumerate().all(|(i, s)| {
                    let (x, z) = (x - dz / len * r.half * s, z + dx / len * r.half * s);
                    t.ground(x, z).map(|y| row[i] = [x, y + lift, z]).is_some()
                });
                if !whole { was = None; continue }
                if let Some(o) = was { for i in 0..2 { let grey = [0.075, 0.075, 0.08]; tri(o[i], row[i], row[i + 1], [0.0, 1.0, 0.0], grey); tri(o[i], row[i + 1], o[i + 1], [0.0, 1.0, 0.0], grey) } }
                was = Some(row);
            }
        }
    }
    for (i, b) in houses.iter().enumerate() {
        let Some(y) = t.ground(b.mid[0], b.mid[1]) else { continue };
        let shade = 0.8 + 0.2 * ((i * 7 % 10) as f32 / 10.0);
        let (wall, roof) = ([0.52 * shade, 0.47 * shade, 0.41 * shade], [0.16 * shade, 0.15 * shade, 0.15 * shade]);
        let (n, top) = (b.ring.len(), y + b.height);
        let at = |k: usize, y: f64| [b.ring[k % n][0], y, b.ring[k % n][1]];
        for k in 0..n {
            let (p, q) = (b.ring[k], b.ring[(k + 1) % n]);
            let l = (q[0] - p[0]).hypot(q[1] - p[1]).max(1e-6);
            // outward whichever way round the ring goes
            let mut o = [(q[1] - p[1]) / l, -(q[0] - p[0]) / l];
            if o[0] * (p[0] + q[0] - 2.0 * b.mid[0]) + o[1] * (p[1] + q[1] - 2.0 * b.mid[1]) < 0.0 { o = o.map(|v| -v) }
            let o = [o[0] as f32, 0.0, o[1] as f32];
            tri(at(k, y - 3.0), at(k + 1, y - 3.0), at(k + 1, top), o, wall);
            tri(at(k, y - 3.0), at(k + 1, top), at(k, top), o, wall);
        }
        for [a, c, d] in ears(&b.ring) { tri(at(a, top), at(c, top), at(d, top), [0.0, 1.0, 0.0], roof) }
    }
    out
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn what_is_behind_is_not_drawn() {
        let mut c = Camera::default();
        (c.eye, c.at) = ([0.0; 3], [1.0, 0.0, 0.0]);
        let m = clip(&c, [1280, 720]);
        assert!(in_view(&m, ([50.0, 0.0, 0.0], 1.0)) && in_view(&m, ([5000.0, 0.0, 100.0], 1.0)));
        assert!(!in_view(&m, ([-50.0, 0.0, 0.0], 1.0)) && !in_view(&m, ([5.0, 0.0, 500.0], 1.0)));
        // and one that is stood in is
        assert!(in_view(&m, ([-50.0, 0.0, 0.0], 60.0)));
    }
    #[test]
    fn a_body_is_turned_as_its_axes_say() {
        for (yaw, pitch, roll) in [(0.3, 0.2, -0.4), (2.9, -1.2, 3.0), (-2.0, 0.1, 1.6), (0.0, 0.0, 3.1)] {
            let [f, r, u] = axes(yaw, pitch, roll);
            let q = basis(f, u, r);
            for (a, b) in [([1.0, 0.0, 0.0], f), ([0.0, 1.0, 0.0], u), ([0.0, 0.0, 1.0], r)] { let t = turn(q, a); for i in 0..3 { assert!((t[i] - b[i]).abs() < 1e-9, "{t:?} {b:?}") } }
        }
    }
    #[test]
    fn a_nose_points_where_the_yaw_says() {
        let (_, q) = yaw_pose([0.0; 3], 0.5, 0.1);
        let f = turn(q, [1.0, 0.0, 0.0]);
        assert!((f[2].atan2(f[0]) - 0.5).abs() < 1e-9 && (f[1] - 0.1f64.sin()).abs() < 1e-9, "{f:?}");
    }
}
