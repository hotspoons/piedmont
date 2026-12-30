//! The air traffic (shaders/air.wgsl): aircraft by their shapes, one draw for all of a kind, strokes for contrails and for
//! those far off, and lamps. Whoever draws a picture says what there is in it. Nothing of it is on the card before the first
//! aircraft, and nothing after there is no traffic any more.
use crate::{data::bytes, kit::{How, Kit}, scene::Room, Gpu};
use std::{collections::BTreeMap, ops::Range, sync::Arc};
use wgpu::{vertex_attr_array as attrs, VertexBufferLayout as Buffer, VertexStepMode::{Instance, Vertex}};

/// A corner of an aircraft: where, how it faces, about what it moves; its paint and what it does; and its place among the seat windows
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Rivet { pub at: [f32; 3], pub n: [f32; 3], pub pivot: [f32; 3], pub how: [f32; 2], pub win: [f32; 2] }
#[derive(Clone, Debug, Default)]
pub struct Airframe { pub corners: Vec<Rivet>, pub idx: Vec<u32> }
/// One aircraft: where, its nose, what is up for it, and the paint of body, tail and engines. The fourths: how much of it is there, gear, flaps, and how far what spins has turned
pub type Flown = [[f32; 4]; 6];
#[derive(Default)]
pub struct Traffic {
    /// by kind: its name, its shape, and all of it
    pub craft: Vec<(String, Arc<Airframe>, Vec<Flown>)>,
    /// from where to where, each with how wide it is; its colour and how much it covers; is it ice, and how thick at either end
    pub strokes: Vec<[[f32; 4]; 4]>,
    /// where, and how many dots wide; its light
    pub lamps: Vec<[[f32; 4]; 2]>,
}
struct Shape { of: Arc<Airframe>, corners: wgpu::Buffer, idx: wgpu::Buffer }
#[derive(Default)]
pub(crate) struct Air { pipes: Option<[wgpu::RenderPipeline; 3]>, shapes: BTreeMap<String, Shape>, rows: [Room; 3], craft: Vec<(String, Range<u32>)>, count: [u32; 2] }
impl Air {
    pub fn weight(&self) -> u64 { self.shapes.values().map(|s| s.corners.size() + s.idx.size()).sum::<u64>() + self.rows.iter().map(Room::size).sum::<u64>() }
    pub fn aim(&mut self, g: &Gpu, k: &Kit, t: Option<&Traffic>) {
        let Some(t) = t else { if self.pipes.is_some() { *self = Air::default() } return };
        self.craft.clear();
        self.count = [t.strokes.len() as u32, t.lamps.len() as u32];
        let mut all: Vec<Flown> = vec![];
        for (id, of, rows) in t.craft.iter().filter(|c| !c.2.is_empty()) {
            if self.shapes.get(id).is_none_or(|s| !Arc::ptr_eq(&s.of, of)) {
                let buffer = |b: &[u8], usage| { let to = g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("aircraft"), size: b.len() as u64, usage: usage | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }); g.queue.write_buffer(&to, 0, b); to };
                self.shapes.insert(id.clone(), Shape { of: of.clone(), corners: buffer(bytes(&of.corners), wgpu::BufferUsages::VERTEX), idx: buffer(bytes(&of.idx), wgpu::BufferUsages::INDEX) });
            }
            let first = all.len() as u32;
            all.extend(rows);
            self.craft.push((id.clone(), first..all.len() as u32));
        }
        if all.is_empty() && self.count == [0; 2] { return }
        self.pipes.get_or_insert_with(|| {
            let (corner, row) = (attrs![0 => Float32x3, 1 => Float32x3, 2 => Float32x3, 3 => Float32x2, 4 => Float32x2], attrs![5 => Float32x4, 6 => Float32x4, 7 => Float32x4, 8 => Float32x4, 9 => Float32x4, 10 => Float32x4]);
            let line = attrs![0 => Float32x4, 1 => Float32x4, 2 => Float32x4, 3 => Float32x4];
            let rows = |array_stride, attributes| Some(Buffer { array_stride, step_mode: Instance, attributes });
            [
                k.pipeline(&g.device, "air.wgsl", How { flags: &["CRAFT"], buffers: &[Some(Buffer { array_stride: size_of::<Rivet>() as u64, step_mode: Vertex, attributes: &corner }), rows(96, &row)], blend: true, ..Default::default() }),
                k.pipeline(&g.device, "air.wgsl", How { flags: &["STROKE"], buffers: &[rows(64, &line)], behind: true, blend: true, ..Default::default() }),
                k.pipeline(&g.device, "air.wgsl", How { flags: &["LAMP"], buffers: &[rows(32, &line[..2])], behind: true, adds: true, ..Default::default() }),
            ]
        });
        if !all.is_empty() { self.rows[0].fill(g, &all); }
        if !t.strokes.is_empty() { self.rows[1].fill(g, &t.strokes); }
        if !t.lamps.is_empty() { self.rows[2].fill(g, &t.lamps); }
    }
    /// how many triangles, and draws
    pub fn draw(&self, r: &mut wgpu::RenderPass) -> [u32; 2] {
        let (Some([craft, stroke, lamp]), mut sum) = (&self.pipes, [0; 2]) else { return [0; 2] };
        let mut flat = |r: &mut wgpu::RenderPass, pipe, i: usize| if let (n @ 1.., Some(b)) = (self.count[i - 1], &self.rows[i].0) { r.set_pipeline(pipe); r.set_vertex_buffer(0, b.slice(..)); r.draw(0..6, 0..n); sum[0] += n * 2; sum[1] += 1 };
        // shapes over the strokes of what is behind them, and the lamps last
        flat(r, stroke, 1);
        let mut near = [0; 2];
        if let Some(b) = self.rows[0].0.as_ref().filter(|_| !self.craft.is_empty()) {
            r.set_pipeline(craft);
            r.set_vertex_buffer(1, b.slice(..));
            for (id, rows) in &self.craft {
                let Some(s) = self.shapes.get(id) else { continue };
                r.set_vertex_buffer(0, s.corners.slice(..));
                r.set_index_buffer(s.idx.slice(..), wgpu::IndexFormat::Uint32);
                r.draw_indexed(0..s.of.idx.len() as u32, 0, rows.clone());
                near[0] += s.of.idx.len() as u32 / 3 * rows.len() as u32; near[1] += 1
            }
        }
        flat(r, lamp, 2);
        [sum[0] + near[0], sum[1] + near[1]]
    }
}
