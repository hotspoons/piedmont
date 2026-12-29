//! Fire, smoke and dust, the flash of a muzzle and the streak of a round: soft round dots that face the eye, and ribbons.
//! There is no store of them here: whoever draws a picture says what there is in it.
use crate::{data::Puff, kit::{How, Kit}, scene::{in_view, Room}, Gpu};

/// no more than this many in a picture; the nearest stay
const MOST: usize = 2048;
pub struct Puffs { pipe: wgpu::RenderPipeline, rows: Room, count: u32 }
impl Puffs {
    pub fn new(g: &Gpu, k: &Kit) -> Self {
        let row = wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x4, 2 => Float32x4, 3 => Float32x4];
        let pipe = k.pipeline(&g.device, "puff.wgsl", How { buffers: &[Some(wgpu::VertexBufferLayout { array_stride: 64, step_mode: wgpu::VertexStepMode::Instance, attributes: &row })], behind: true, blend: true, ..Default::default() });
        Puffs { pipe, rows: Room::default(), count: 0 }
    }
    pub fn weight(&self) -> u64 { self.rows.size() }
    /// those in the picture, the furthest first: each lies over what is behind it
    pub fn aim(&mut self, g: &Gpu, eye: [f64; 3], sight: &[f32; 16], all: &[Puff]) {
        self.count = 0;
        if all.is_empty() { return }
        let far = |p: &Puff| (0..3).map(|i| (p.at[i] - eye[i] as f32).powi(2)).sum::<f32>();
        let mut on: Vec<(f32, Puff)> = all.iter().filter(|p| in_view(sight, (p.at, p.size * 1.5 + p.axis.iter().map(|v| v * v).sum::<f32>().sqrt()))).map(|p| (far(p), *p)).collect();
        on.sort_unstable_by(|a, b| b.0.total_cmp(&a.0));
        let rows: Vec<Puff> = on[on.len().saturating_sub(MOST)..].iter().map(|p| p.1).collect();
        if rows.is_empty() { return }
        self.count = rows.len() as u32;
        self.rows.fill(g, &rows);
    }
    /// how many triangles, and draws
    pub fn draw(&self, r: &mut wgpu::RenderPass) -> [u32; 2] {
        let Some(b) = self.rows.0.as_ref().filter(|_| self.count > 0) else { return [0; 2] };
        r.set_pipeline(&self.pipe);
        r.set_vertex_buffer(0, b.slice(..));
        r.draw(0..6, 0..self.count);
        [self.count * 2, 1]
    }
}
