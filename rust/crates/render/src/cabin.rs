//! What is round whoever sits in a vehicle, on the card (shaders/cabin.wgsl). It is there once, in the vehicle's own metres, and
//! goes there again only when they get into another; a picture says how it is turned and what in it has moved. The eye is the middle
//! of all it is drawn with, and what is taken from it is taken in 64 bits before any of it goes to the card.
use crate::{data::{bytes, Eye, Point, V}, kit::{entry, How, Kit}, Gpu};
use std::sync::Arc;
use wgpu::{vertex_attr_array as attrs, ShaderStages, VertexBufferLayout as Buffer, VertexStepMode::Vertex};

/// how many panes light comes in by, how many boxes stand in its way, and how many parts move
pub const PANES: usize = 10;
pub const BOXES: usize = 8;
pub const PARTS: usize = 40;
/// A room and what stands in it. The fourth of a corner's `n` is the part it is of; its `tint` the root of its colour and how much of the sky
/// it sees; its `finish` how rough, how much of a metal, how much of a light, and what stuff (cabin.wgsl). `idx` from `glass` on is what is seen through.
#[derive(Default)]
pub struct Inside { pub id: u64, pub corners: Vec<Point>, pub idx: Vec<u32>, pub glass: u32, /** four corners each, and how much of the light comes through */ pub panes: Vec<([V; 4], f32)>, pub boxes: Vec<[V; 2]>, /** where each wiper turns, and how long it is */ pub wipers: Vec<(V, f64)>, /** across the windscreen, and up it */ pub lean: [V; 2] }
/// One picture of it. `eye`: in the vehicle; `axes`: where its x, y and z point in the world; `parts`: how what moves is put, from the second on, for the first stands still
pub struct Within<'a> { pub inside: &'a Arc<Inside>, pub eye: V, pub axes: [V; 3], pub parts: &'a [[[f32; 4]; 3]], /** how bright the lamps behind the dials are */ pub dials: f32, pub rain: f32, pub seconds: f64, /** the wipers go */ pub wipes: bool }

#[repr(C)]
#[derive(Clone, Copy)]
struct Told { clip: [f32; 16], turn: [[f32; 4]; 3], eye: [f32; 4], sun: [f32; 4], told: [f32; 4], wipe: [[f32; 4]; 2], across: [f32; 4], up: [f32; 4], panes: [[[f32; 4]; 4]; PANES], boxes: [[[f32; 4]; 2]; BOXES], parts: [[[f32; 4]; 3]; PARTS] }

struct On { id: u64, corners: wgpu::Buffer, idx: wgpu::Buffer, solid: u32, all: u32 }
pub struct Cabins { pipe: wgpu::RenderPipeline, glass: wgpu::RenderPipeline, told: wgpu::Buffer, own: wgpu::BindGroup, on: Option<On>, seen: bool }

fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn four(v: V, w: f64) -> [f32; 4] { [v[0] as f32, v[1] as f32, v[2] as f32, w as f32] }
/// From the vehicle's axes, counted from the eye, to the picture: `clip` of scene.rs with nothing in it that is large.
pub fn clip_within(c: &Eye, axes: [V; 3], size: [u32; 2]) -> [f32; 16] {
    let from = Eye { eye: [0.0; 3], at: [0, 1, 2].map(|i| c.at[i] - c.eye[i]), ..*c };
    let (m, _) = crate::scene::clip(&from, size);
    let mut out = m;
    for (k, a) in axes.iter().enumerate() { for r in 0..4 { out[k * 4 + r] = (0..3).map(|i| f64::from(m[i * 4 + r]) * a[i]).sum::<f64>() as f32 } }
    out
}
impl Cabins {
    pub fn new(g: &Gpu, kit: &Kit) -> Cabins {
        let d = &g.device;
        let layout = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("cabin"), entries: &[entry(0, ShaderStages::VERTEX_FRAGMENT, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None })] });
        let told = d.create_buffer(&wgpu::BufferDescriptor { label: Some("cabin"), size: core::mem::size_of::<Told>() as u64, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let own = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("cabin"), layout: &layout, entries: &[wgpu::BindGroupEntry { binding: 0, resource: told.as_entire_binding() }] });
        let corner = attrs![0 => Float32x3, 1 => Snorm8x4, 2 => Unorm8x4, 3 => Unorm8x4];
        let buffers = [Some(Buffer { array_stride: 24, step_mode: Vertex, attributes: &corner })];
        Cabins {
            pipe: kit.pipeline(d, "cabin.wgsl", How { own: Some(&layout), buffers: &buffers, ..Default::default() }),
            glass: kit.pipeline(d, "cabin.wgsl", How { own: Some(&layout), buffers: &buffers, fragment: "glass", behind: true, blend: true, ..Default::default() }),
            told, own, on: None, seen: false,
        }
    }
    pub fn weight(&self) -> u64 { self.told.size() + self.on.as_ref().map_or(0, |o| o.corners.size() + o.idx.size()) }
    pub fn aim(&mut self, g: &Gpu, eye: &Eye, size: [u32; 2], lamp: [f32; 4], w: Option<&Within>) {
        self.seen = w.is_some_and(|w| !w.inside.idx.is_empty());
        let Some(w) = w.filter(|_| self.seen) else { if w.is_none() { self.on = None } return };
        let i = w.inside;
        if self.on.as_ref().is_none_or(|o| o.id != i.id) {
            let buffer = |b: &[u8], usage| { let to = g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("cabin"), size: (b.len() as u64).max(4), usage: usage | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }); g.queue.write_buffer(&to, 0, b); to };
            self.on = Some(On { id: i.id, corners: buffer(bytes(&i.corners), wgpu::BufferUsages::VERTEX), idx: buffer(bytes(&i.idx), wgpu::BufferUsages::INDEX), solid: i.glass, all: i.idx.len() as u32 });
        }
        let sun = [0, 1, 2].map(|k| f64::from(lamp[k]));
        let still = [[1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0]];
        let mut t = Told {
            clip: clip_within(eye, w.axes, size), turn: [0, 1, 2].map(|r| four([w.axes[0][r], w.axes[1][r], w.axes[2][r]], 0.0)),
            eye: four(w.eye, i.panes.len().min(PANES) as f64), sun: four([0, 1, 2].map(|k| dot(sun, w.axes[k])), i.boxes.len().min(BOXES) as f64),
            told: [w.dials, w.rain, (w.seconds % 3600.0) as f32, f32::from(u8::from(w.wipes))], wipe: [[0.0; 4]; 2], across: four(i.lean[0], 0.0), up: four(i.lean[1], 0.0),
            panes: [[[0.0; 4]; 4]; PANES], boxes: [[[0.0; 4]; 2]; BOXES], parts: [still; PARTS],
        };
        for (to, (at, long)) in t.wipe.iter_mut().zip(&i.wipers) { *to = four(*at, *long) }
        for (to, (q, through)) in t.panes.iter_mut().zip(&i.panes) { *to = q.map(|p| four(p, f64::from(*through))) }
        for (to, b) in t.boxes.iter_mut().zip(&i.boxes) { *to = b.map(|p| four(p, 0.0)) }
        for (to, m) in t.parts[1..].iter_mut().zip(w.parts) { *to = *m }
        g.queue.write_buffer(&self.told, 0, bytes(&[t]));
    }
    fn put(&self, r: &mut wgpu::RenderPass, glass: bool) -> [u32; 2] {
        let Some(o) = self.on.as_ref().filter(|_| self.seen) else { return [0; 2] };
        let part = if glass { o.solid..o.all } else { 0..o.solid };
        if part.is_empty() { return [0; 2] }
        r.set_pipeline(if glass { &self.glass } else { &self.pipe });
        r.set_bind_group(1, &self.own, &[]);
        r.set_vertex_buffer(0, o.corners.slice(..));
        r.set_index_buffer(o.idx.slice(..), wgpu::IndexFormat::Uint32);
        r.draw_indexed(part.clone(), 0, 0..1);
        [part.len() as u32 / 3, 1]
    }
    /// all that is solid: before anything else, for it hides much of the rest. How many triangles, and draws
    pub fn draw(&self, r: &mut wgpu::RenderPass) -> [u32; 2] { self.put(r, false) }
    /// the panes: after everything
    pub fn panes(&self, r: &mut wgpu::RenderPass) -> [u32; 2] { self.put(r, true) }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Thirty kilometres out the eye goes a millimetre at a time, and a dial before it stays on the same dot.
    #[test]
    fn nothing_shakes_far_from_the_middle_of_a_map() {
        let (size, dial) = ([1920u32, 1080u32], [0.62, -0.28, 0.05]);
        let mut all: Vec<[f64; 2]> = vec![];
        for i in 0..200 {
            let (yaw, e) = (0.7f64, [30_000.0 + f64::from(i) * 0.001_37, 251.3, -30_000.0 + f64::from(i) * 0.000_91]);
            let axes = [[yaw.cos(), 0.0, yaw.sin()], [0.0, 1.0, 0.0], [-yaw.sin(), 0.0, yaw.cos()]];
            let c = Eye { eye: e, at: [0, 1, 2].map(|k| e[k] + axes[0][k] * 30.0 - axes[1][k] * 2.0), up: axes[1], fov: 60.0 };
            let m = clip_within(&c, axes, size);
            let p = [0, 1, 2, 3].map(|r| (0..3).map(|k| m[k * 4 + r] * dial[k] as f32).sum::<f32>() + m[12 + r]);
            all.push([f64::from(p[0] / p[3]) * 960.0, f64::from(p[1] / p[3]) * 540.0]);
        }
        let worst = all.iter().map(|p| (p[0] - all[0][0]).abs().max((p[1] - all[0][1]).abs())).fold(0.0, f64::max);
        assert!(worst < 0.02, "{worst} dots");
    }
}
