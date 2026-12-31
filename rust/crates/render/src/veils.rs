//! Triangles that come from whoever draws the picture (`Veil`): what a race hangs over a road, the wake of a boat, and,
//! kept from one picture to the next, roads somebody has built in the air.
use crate::{data::Veil, kit::{How, Kit}, scene::Room, Gpu};

pub struct Veils { thin: wgpu::RenderPipeline, solid: wgpu::RenderPipeline, rows: Room, count: u32, built: Room, /** how many corners of them, and which they are */ of: (u32, u64) }
impl Veils {
    pub fn new(g: &Gpu, k: &Kit) -> Self {
        let row = wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x4, 2 => Float32x4];
        let buffers = [Some(wgpu::VertexBufferLayout { array_stride: 44, step_mode: wgpu::VertexStepMode::Vertex, attributes: &row })];
        let thin = k.pipeline(&g.device, "veil.wgsl", How { buffers: &buffers, behind: true, blend: true, ..Default::default() });
        let solid = k.pipeline(&g.device, "veil.wgsl", How { flags: &["SOLID"], buffers: &buffers, ..Default::default() });
        Veils { thin, solid, rows: Room::default(), count: 0, built: Room::default(), of: (0, 0) }
    }
    pub fn weight(&self) -> u64 { self.rows.size() + self.built.size() }
    /// `built`: goes up only when its number changes
    pub fn aim(&mut self, g: &Gpu, all: &[Veil], built: (u64, &[Veil])) {
        self.count = all.len() as u32;
        if self.count > 0 { self.rows.fill(g, all); }
        if self.of.1 != built.0 { self.of = (built.1.len() as u32, built.0); if self.of.0 > 0 { self.built.fill(g, built.1); } }
    }
    fn one(r: &mut wgpu::RenderPass, p: &wgpu::RenderPipeline, b: &Room, n: u32) -> [u32; 2] {
        let Some(b) = b.0.as_ref().filter(|_| n > 0) else { return [0; 2] };
        r.set_pipeline(p);
        r.set_vertex_buffer(0, b.slice(..));
        r.draw(0..n, 0..1);
        [n / 3, 1]
    }
    /// how many triangles, and draws
    pub fn draw(&self, r: &mut wgpu::RenderPass) -> [u32; 2] { Self::one(r, &self.thin, &self.rows, self.count) }
    pub fn solid(&self, r: &mut wgpu::RenderPass) -> [u32; 2] { Self::one(r, &self.solid, &self.built, self.of.0) }
}
