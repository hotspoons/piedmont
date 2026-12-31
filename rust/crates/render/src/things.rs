//! What moves and has a shape: cars, people, animals, boats. Every shape is on the card once; a picture says which of them stand where.
use crate::{data::{bytes, Shapes, Thing, DARK}, kit::{How, Kit}, scene::{in_view, Room}, shade::Shade, Gpu};
use wgpu::{vertex_attr_array as attrs, VertexBufferLayout as Buffer, VertexStepMode::{Instance, Vertex}};

#[repr(C)]
#[derive(Clone, Copy)]
struct Row { m: [[f32; 4]; 3], tint: [[u8; 4]; 4] }
pub struct Things { pub(crate) corners: wgpu::Buffer, pub(crate) idx: wgpu::Buffer, pub(crate) parts: Vec<(u32, u32, f32)>, pipe: wgpu::RenderPipeline, cast: wgpu::RenderPipeline, dark: wgpu::RenderPipeline, rows: Room, /** which shape, and which rows: those in the picture, and then all that throw a shadow into it */ seen: Vec<(u32, std::ops::Range<u32>)>, thrown: Vec<(u32, std::ops::Range<u32>)> }
impl Things {
    pub fn new(g: &Gpu, kit: &Kit, shade: &Shade, s: &Shapes) -> Things {
        let d = &g.device;
        let buffer = |b: &[u8], usage| { let to = d.create_buffer(&wgpu::BufferDescriptor { label: Some("shapes"), size: (b.len() as u64).max(4), usage: usage | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }); g.queue.write_buffer(&to, 0, b); to };
        let corner = attrs![0 => Float32x3, 1 => Snorm8x4, 2 => Unorm8x4, 3 => Unorm8x4];
        // (a shadow needs to know where a car was pressed in, and which of its corners give)
        let point = [corner[0], corner[3]];
        let row = attrs![4 => Float32x4, 5 => Float32x4, 6 => Float32x4, 7 => Uint32x4];
        let (rows, bare) = (Buffer { array_stride: 64, step_mode: Instance, attributes: &row }, Buffer { array_stride: 64, step_mode: Instance, attributes: &row[..3] });
        Things {
            corners: buffer(bytes(&s.corners), wgpu::BufferUsages::VERTEX), idx: buffer(bytes(&s.idx), wgpu::BufferUsages::INDEX), parts: s.parts.clone(),
            pipe: kit.pipeline(d, "thing.wgsl", How { buffers: &[Some(Buffer { array_stride: 24, step_mode: Vertex, attributes: &corner }), Some(rows.clone())], ..Default::default() }),
            cast: shade.pipe(d, "cast.wgsl", &["THING"], None, &[Some(Buffer { array_stride: 24, step_mode: Vertex, attributes: &point }), Some(rows)], false),
            dark: kit.pipeline(d, "thing.wgsl", How { flags: &["DARK"], buffers: &[None, Some(bare)], behind: true, blend: true, bias: 8, ..Default::default() }),
            rows: Room::default(), seen: vec![], thrown: vec![],
        }
    }
    pub fn weight(&self) -> u64 { self.corners.size() + self.idx.size() + self.rows.size() }
    /// puts them in order: those of a shape are drawn at once
    pub fn aim(&mut self, g: &Gpu, eye: [f64; 3], sight: &[f32; 16], things: &[Thing], props: &[&[Thing]], litter: &[Thing], [most, thin, shaded]: [f32; 3]) {
        // (as far off as 300 times its size, a thing is some three dots)
        let props: Vec<&Thing> = props.iter().flat_map(|p| p.iter()).filter(|t| { let far = [0, 1, 2].map(|i| t.m[i][3] - eye[i] as f32).iter().map(|v| v * v).sum::<f32>(); let up = if t.m[1][1] > 0.0 { t.m[1][1] } else { (0..3).map(|k| (0..3).map(|i| t.m[i][k] * t.m[i][k]).sum::<f32>()).fold(0.0, f32::max).sqrt() }; far < (self.parts[t.shape as usize].2 * up * 300.0).min(most).powi(2) }).collect();
        let off = |t: &Thing| (0..3).map(|i| (t.m[i][3] - eye[i] as f32).powi(2)).sum::<f32>();
        (self.seen, self.thrown) = (vec![], vec![]);
        let mut rows: Vec<Row> = Vec::with_capacity(things.len() * 2);
        for all in [false, true] {
            let mut v: Vec<&Thing> = things.iter().chain(props.iter().copied()).chain(litter.iter().filter(|t| { let to = (self.parts[t.shape as usize].2 * 420.0).min(if all { shaded } else { thin }); off(t) < to * to })).filter(|t| {
                let at = [t.m[0][3], t.m[1][3], t.m[2][3]];
                let r = if t.shape == DARK { 3.5 } else { self.parts[t.shape as usize].2 * (0..3).map(|k| (0..3).map(|i| t.m[i][k].powi(2)).sum::<f32>()).fold(0f32, f32::max).sqrt() };
                if all { t.shape != DARK && (0..3).map(|i| (f64::from(at[i]) - eye[i]).powi(2)).sum::<f64>() < 250.0 * 250.0 } else { in_view(sight, (at, r)) }
            }).collect();
            v.sort_by_key(|t| t.shape);
            for same in v.chunk_by(|a, b| a.shape == b.shape) {
                let first = rows.len() as u32;
                rows.extend(same.iter().map(|t| Row { m: t.m, tint: t.tint }));
                if all { &mut self.thrown } else { &mut self.seen }.push((same[0].shape, first..rows.len() as u32));
            }
        }
        if !rows.is_empty() { self.rows.fill(g, &rows); }
    }
    fn put(&self, r: &mut wgpu::RenderPass, list: &[(u32, std::ops::Range<u32>)]) -> [u32; 2] {
        let mut sum = [0, 0];
        r.set_vertex_buffer(0, self.corners.slice(..));
        r.set_vertex_buffer(1, self.rows.0.as_ref().unwrap().slice(..));
        r.set_index_buffer(self.idx.slice(..), wgpu::IndexFormat::Uint32);
        for (s, rows) in list.iter().filter(|s| s.0 != DARK) { let (first, n, _) = self.parts[*s as usize]; r.draw_indexed(first..first + n, 0, rows.clone()); sum[0] += n / 3 * rows.len() as u32; sum[1] += 1 }
        sum
    }
    /// how many triangles, and draws
    pub fn draw(&self, r: &mut wgpu::RenderPass) -> [u32; 2] {
        if self.seen.is_empty() { return [0; 2] }
        r.set_pipeline(&self.pipe);
        self.put(r, &self.seen)
    }
    /// the dark under a car: the sun's shadow falls beside it, but what seats it on the road is the sky it hides
    pub fn under(&self, r: &mut wgpu::RenderPass) {
        let Some((_, rows)) = self.seen.iter().find(|s| s.0 == DARK) else { return };
        r.set_pipeline(&self.dark);
        r.set_vertex_buffer(1, self.rows.0.as_ref().unwrap().slice(..));
        r.draw(0..6, rows.clone());
    }
    pub fn throw(&self, r: &mut wgpu::RenderPass) -> u32 {
        if self.thrown.is_empty() { return 0 }
        r.set_pipeline(&self.cast);
        self.put(r, &self.thrown)[1]
    }
}
