//! What gives light of its own at night: lamps in a grid round the eye, so that a dot asks only those that can reach it
//! (visuals/lightgrid.ts), and their glass, which is never drawn smaller than two dots (visuals/steadylamp.ts).
use crate::{data::{bytes, Lamp}, kit::{How, Kit}, scene::Room, Gpu};

/// squares of the grid along a side, how wide one is, m, and how many lamps it holds
pub const SIDE: usize = 64;
const WIDE: f32 = 8.0;
const EACH: usize = 16;
/// lamps that light something, at most: a number of 16 bits, and 0 is none
const MOST: usize = 1024;
const HEAD: usize = 32;
const CELLS: usize = SIDE * SIDE * EACH * 2;
/// bytes on the card
pub const WEIGHT: u64 = (HEAD + CELLS + MOST * 48) as u64;
/// from here on a lamp lights less and less of its ground, m, and past the second nothing
const FADE: f32 = 65.0;

/// as shaders/lamps.wgsl reads one
#[repr(C)]
#[derive(Clone, Copy)]
struct Row { at: [f32; 4], dir: [f32; 4], colour: [f32; 4] }
pub struct Lights { bulb: wgpu::RenderPipeline, bulbs: Room, count: u32, cells: Vec<u16>, held: Vec<u8>, rows: Vec<Row>, lit: bool }
impl Lights {
    pub fn buffer(d: &wgpu::Device) -> wgpu::Buffer { d.create_buffer(&wgpu::BufferDescriptor { label: Some("lamps"), size: WEIGHT, usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }) }
    pub fn new(g: &Gpu, k: &Kit) -> Self {
        let row = wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x4, 2 => Float32x4];
        let bulb = k.pipeline(&g.device, "bulb.wgsl", How { buffers: &[Some(wgpu::VertexBufferLayout { array_stride: 48, step_mode: wgpu::VertexStepMode::Instance, attributes: &row })], behind: true, blend: true, ..Default::default() });
        Lights { bulb, bulbs: Room::default(), count: 0, cells: vec![], held: vec![], rows: vec![], lit: false }
    }
    pub fn weight(&self) -> u64 { WEIGHT + self.bulbs.size() }
    /// `standing`: those of the map; `moving`: those of what drives, the nearest and most wanted first; `night`: 0 by day, 1 in the dark; `own`: so many of `moving` have a switch, and are so lit
    pub fn aim<'a>(&mut self, g: &Gpu, to: &wgpu::Buffer, eye: [f64; 3], night: f32, standing: impl Iterator<Item = &'a [Lamp]>, moving: &[Lamp], own: (usize, f32), most: f32) {
        self.count = 0;
        let dark = night >= 0.05;
        if !dark && (own.0 == 0 || own.1 < 0.05) {
            // (once, so that nothing of the night before is left)
            if std::mem::take(&mut self.lit) { g.queue.write_buffer(to, 0, bytes(&[0f32; 4])) }
            return;
        }
        self.lit = true;
        let e = eye.map(|v| v as f32);
        let half = SIDE as f32 / 2.0;
        let from = [e[0], e[2]].map(|v| ((v / WIDE).floor() - half) * WIDE);
        self.cells.clear(); self.cells.resize(SIDE * SIDE * EACH, 0);
        self.held.clear(); self.held.resize(SIDE * SIDE, 0);
        self.rows.clear();
        let (mut bulbs, mut mine) = (vec![], 0);
        let mut standing: Vec<(f32, &Lamp)> = standing.filter(|_| dark).flatten().map(|l| ((0..3).map(|i| (l.at[i] - e[i]).powi(2)).sum::<f32>().sqrt(), l)).collect();
        standing.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
        for (i, (far, l)) in moving.iter().map(|l| ((0..3).map(|i| (l.at[i] - e[i]).powi(2)).sum::<f32>().sqrt(), l)).chain(standing.iter().copied()).enumerate() {
            let night = if i < own.0 { own.1 } else { night };
            if night < 0.05 { continue }
            if l.wide != 0.0 && far < 4000.0 { bulbs.push([[l.at[0], l.at[1], l.at[2], l.wide], [l.dir[0], l.dir[1], l.dir[2], if l.inner < -1.5 { 0.0 } else { 1.0 }], [l.glass[0] * night, l.glass[1] * night, l.glass[2] * night, 0.0]]) }
            let near = 1.0 - ((far - most + FADE) / FADE).clamp(0.0, 1.0);
            if near <= 0.0 || l.range == 0.0 || self.rows.len() + 1 >= MOST { continue }
            let id = self.rows.len() as u16 + 1;
            if self.spread(l, from, id) {
                let k = night * near / std::f32::consts::PI;
                self.rows.push(Row { at: [l.at[0], l.at[1], l.at[2], l.range], dir: [l.dir[0], l.dir[1], l.dir[2], l.inner], colour: [l.colour[0] * k, l.colour[1] * k, l.colour[2] * k, l.outer] });
                // (they come first, so that their rows do)
                if i < own.0 { mine += 1 }
            }
        }
        g.queue.write_buffer(to, 0, bytes(&[from[0], from[1], 1.0 / WIDE, self.rows.len() as f32, mine as f32, own.1, 0.0, 0.0]));
        g.queue.write_buffer(to, HEAD as u64, bytes(&self.cells));
        if !self.rows.is_empty() { g.queue.write_buffer(to, (HEAD + CELLS) as u64, bytes(&self.rows)) }
        self.count = bulbs.len() as u32;
        self.bulbs.fill(g, &bulbs);
    }
    /// puts a lamp down in every square it can reach; false: in none
    fn spread(&mut self, l: &Lamp, from: [f32; 2], id: u16) -> bool {
        let (x, z) = ((l.at[0] - from[0]) / WIDE, (l.at[2] - from[1]) / WIDE);
        let r = l.range.abs() / WIDE;
        let of = |v: f32| ((v - r).floor().max(0.0) as usize, ((v + r).floor() + 1.0).clamp(0.0, SIDE as f32) as usize);
        let ((x0, x1), (z0, z1)) = (of(x), of(z));
        let flat = (l.dir[0] * l.dir[0] + l.dir[2] * l.dir[2]).sqrt();
        // (a beam that lies nearly level reaches only what is before it)
        let beam = (flat > 0.9).then(|| ([l.dir[0] / flat, l.dir[2] / flat], (1.0 - l.outer * l.outer).max(0.0).sqrt(), l.outer));
        let mut any = false;
        for k in z0..z1 { for i in x0..x1 {
            let (dx, dz) = (i as f32 + 0.5 - x, k as f32 + 0.5 - z);
            let far = (dx * dx + dz * dz).sqrt();
            if far > r + 0.71 { continue }
            if let Some((d, sin, cos)) = beam { if far > 0.71 {
                let (on, off) = (dx * d[0] + dz * d[1], (dx * d[1] - dz * d[0]).abs());
                // how far outside the edge of the beam the square's middle is
                if off * cos - on * sin > 0.71 || (cos > 0.0 && on < -0.71) { continue }
            } }
            let c = k * SIDE + i;
            let n = usize::from(self.held[c]);
            if n == EACH { continue }
            self.cells[c * EACH + n] = id;
            self.held[c] += 1;
            any = true;
        } }
        any
    }
    pub fn draw(&self, r: &mut wgpu::RenderPass) -> [u32; 2] {
        let Some(b) = self.bulbs.0.as_ref().filter(|_| self.count > 0) else { return [0; 2] };
        r.set_pipeline(&self.bulb);
        r.set_vertex_buffer(0, b.slice(..));
        r.draw(0..6, 0..self.count);
        [self.count * 2, 1]
    }
}
