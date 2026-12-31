//! The bolt of a stroke of lightning (shaders/bolt.wgsl). There is one at a time, for less than a second.
use crate::{kit::{How, Kit}, scene::Room, Gpu};

pub struct Bolt { pipe: wgpu::RenderPipeline, rows: Room, count: u32 }
impl Bolt {
    pub fn new(g: &Gpu, k: &Kit) -> Self {
        let row = wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x4];
        Bolt { pipe: k.pipeline(&g.device, "bolt.wgsl", How { buffers: &[Some(wgpu::VertexBufferLayout { array_stride: 32, step_mode: wgpu::VertexStepMode::Instance, attributes: &row })], behind: true, adds: true, ..Default::default() }), rows: Room::default(), count: 0 }
    }
    pub fn weight(&self) -> u64 { self.rows.size() }
    /// `all`: its pieces, from where to where; the fourths are how strong it is there and how bright it is now
    pub fn aim(&mut self, g: &Gpu, all: &[[[f32; 4]; 2]]) { self.count = all.len() as u32; if !all.is_empty() { self.rows.fill(g, all); } }
    /// how many triangles, and draws
    pub fn draw(&self, r: &mut wgpu::RenderPass) -> [u32; 2] {
        let Some(b) = self.rows.0.as_ref().filter(|_| self.count > 0) else { return [0; 2] };
        r.set_pipeline(&self.pipe);
        r.set_vertex_buffer(0, b.slice(..));
        r.draw(0..6, 0..self.count);
        [self.count * 2, 1]
    }
}
