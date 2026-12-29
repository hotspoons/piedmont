//! Lit windows as lights. Every wall that can have windows is cut into stretches of a storey or two; how much light one
//! gives off its own material says, once, when the eye first comes near it by night (glow.wgsl). Those that are lit lie in
//! a grid round the eye, so that a place asks only the ones that can reach it. Nothing about it is a map's own.
use crate::{bytes, world::World};
use piedmont_render::{Gpu, House};
use std::sync::{atomic::{AtomicU8, Ordering::SeqCst}, Arc};
use wgpu::BufferUsages as Use;

/// squares of the grid along a side, how wide one is, m, how many windows it holds, and how many there are at most
const SIDE: usize = 64;
const WIDE: f32 = 4.0;
const EACH: usize = 16;
const MOST: usize = 2048;
/// m: how far the light of a window is followed to it, and how far off the eye windows are lights (`PANE_FAR` and `PANE_EYE` of path.wgsl)
const FAR: f32 = 22.0;
const EYE: f32 = 90.0;
/// m the eye goes before they are chosen again
const STEP: f32 = 6.0;
const HEAD: usize = 16;
const CELLS: usize = SIDE * SIDE * EACH * 2;
const SIZE: u64 = (HEAD + CELLS + MOST * 64) as u64;
/// how many are asked at once
const ASKS: usize = 4096;

/// A stretch of wall: its middle, half its width and height as ways, where its corners are and which part of the wall it is
#[derive(Clone, Copy, Debug)]
pub struct Pane { at: [f32; 3], along: [f32; 3], up: [f32; 3], first: u32, part: [f32; 4], /** how much more light it gives than it shows: a lamp beside a door is bright in its middle, and drawn as if seen through a dirty pane */ much: f32, /** none: nobody asked yet; for a night at its darkest, and how much brighter it is from below */ glow: Option<[f32; 4]> }
impl Pane {
    pub fn says(&mut self, g: [f32; 4]) { let m = self.much; self.glow = Some([g[0] * m, g[1] * m, g[2] * m, g[3]]) }
    /// these corners of the piece's walls are gone
    pub fn fell(&mut self, gone: std::ops::Range<u32>) { if gone.contains(&(self.first / 16)) { self.glow = Some([0.0; 4]) } }
}
/// `Ask` of glow.wgsl
#[repr(C)]
#[derive(Clone, Copy)]
struct Ask { chunk: u32, first: u32, part: [f32; 4], spare: [f32; 2] }
/// the stretches of a piece's walls; words of `first` are from where its corners begin
pub fn walls(v: &[House], idx: &[u32]) -> Vec<Pane> {
    let mut out = vec![];
    let mut i = 0;
    while i + 6 <= idx.len() {
        let f = idx[i];
        // (four corners in turn, as building.rs has them, are two triangles from the first of them)
        if idx[i..i + 6] != [f, f + 1, f + 2, f, f + 2, f + 3] { i += 3; continue }
        i += 6;
        let q = &v[f as usize..f as usize + 4];
        let code = q[0].kind[0];
        let lamp = (25.5..26.5).contains(&code);
        if !(code < 7.5 || (20.5..24.5).contains(&code) || lamp) { continue }
        let of = |k: usize| -> [f32; 3] { std::array::from_fn(|i| q[k].at[i] - q[0].at[i]) };
        let (along, over, up) = (of(1), of(2), of(3));
        if (0..3).any(|i| (along[i] + up[i] - over[i]).abs() > 0.02) { continue }
        let long = |a: [f32; 3]| a.iter().map(|v| v * v).sum::<f32>().sqrt();
        let (wide, tall) = (long(along), long(up));
        if !lamp && (wide < 0.3 || tall < 0.3) { continue }
        // a window is one, and a front goes by its storeys: the ground floor, and then two and two
        let mut rows = vec![0.0];
        if code < 7.5 {
            let (low, each) = (q[0].kind[2], q[0].kind[3].max(2.0));
            let mut y = low;
            while y < tall - 1.0 && rows.len() < 24 { rows.push(y / tall); y += each * 2.0 }
        }
        rows.push(1.0);
        let n = if code < 7.5 { (wide / 6.0).round().clamp(1.0, 24.0) as usize } else { 1 };
        for r in rows.windows(2).filter(|r| r[1] > r[0]) { for k in 0..n {
            let part = [k as f32 / n as f32, r[0], (k + 1) as f32 / n as f32, r[1]];
            let (mx, my) = ((part[0] + part[2]) / 2.0, (part[1] + part[3]) / 2.0);
            let (hx, hy) = ((part[2] - part[0]) / 2.0, (part[3] - part[1]) / 2.0);
            out.push(Pane { at: std::array::from_fn(|i| q[0].at[i] + along[i] * mx + up[i] * my), along: along.map(|v| v * hx), up: up.map(|v| v * hy), first: f * 16, part, much: if lamp { 12.0 } else { 1.0 }, glow: None });
        } }
    }
    out
}
pub type Key = (u32, u32);
/// what was asked and is on its way back
struct Asked { who: Vec<(Key, u32, u32)>, back: wgpu::Buffer, state: Arc<AtomicU8>, night: f32 }
pub struct Panes { pub buffer: wgpu::Buffer, asked: Option<Asked>, at: Option<[f32; 3]>, /** the pieces' `stamp` they were chosen from */ stamp: u64, /** how strong they are in the buffer */ night: f32, pub count: usize }
/// what has to be run for an answer: the questions, room for the answers, and how many there are
pub struct Batch { pub asks: wgpu::Buffer, pub out: wgpu::Buffer, pub count: u32 }
impl Panes {
    pub fn new(d: &wgpu::Device) -> Panes { Panes { buffer: d.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: windows"), size: SIZE, usage: Use::STORAGE | Use::COPY_DST, mapped_at_creation: false }), asked: None, at: None, stamp: 0, night: -1.0, count: 0 } }
    /// Those near the eye nobody asked yet; none while an answer is awaited. `night`: 0 by day, 1 in the dark
    pub fn wants(&mut self, g: &Gpu, w: &World, eye: [f64; 3], night: f32) -> Option<Batch> {
        if night < 0.05 || self.asked.is_some() { return None }
        let e = eye.map(|v| v as f32);
        if self.at.is_some_and(|at| dist(at, e) < STEP) && self.stamp == w.walls { return None }
        let mut who = vec![];
        let mut asks = vec![];
        for (k, t) in w.windows(e, EYE + STEP) { for (i, p) in t.panes.iter().enumerate() {
            if p.glow.is_some() || dist(p.at, e) > EYE + STEP || asks.len() >= ASKS { continue }
            who.push((k, i as u32, t.born));
            asks.push(Ask { chunk: t.chunk, first: t.first + p.first, part: p.part, spare: [0.0; 2] });
        } }
        if asks.is_empty() { return None }
        let d = &g.device;
        let buffer = |size, usage| d.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: asked"), size, usage, mapped_at_creation: false });
        let (q, out, back) = (buffer(std::mem::size_of_val(&asks[..]) as u64, Use::STORAGE | Use::COPY_DST), buffer(asks.len() as u64 * 16, Use::STORAGE | Use::COPY_SRC), buffer(asks.len() as u64 * 16, Use::COPY_DST | Use::MAP_READ));
        g.queue.write_buffer(&q, 0, bytes(&asks));
        self.asked = Some(Asked { who, back, state: Arc::default(), night });
        Some(Batch { asks: q, out, count: asks.len() as u32 })
    }
    pub fn close(&self, e: &mut wgpu::CommandEncoder, b: &Batch) { if let Some(a) = &self.asked { e.copy_buffer_to_buffer(&b.out, 0, &a.back, 0, u64::from(b.count) * 16) } }
    /// after they were handed in
    pub fn send(&self) { if let Some(a) = &self.asked { let s = a.state.clone(); a.back.slice(..).map_async(wgpu::MapMode::Read, move |r| s.store(if r.is_ok() { 1 } else { 2 }, SeqCst)) } }
    /// Takes an answer that has come. True: there was one.
    fn hear(&mut self, w: &mut World) -> bool {
        let Some(a) = self.asked.take_if(|a| a.state.load(SeqCst) > 0) else { return false };
        if a.state.load(SeqCst) == 1 { if let Ok(m) = a.back.slice(..).get_mapped_range() {
            for ((k, i, born), c) in a.who.iter().zip(m.chunks_exact(16)) {
                let v: [f32; 4] = std::array::from_fn(|k| f32::from_le_bytes(c[k * 4..k * 4 + 4].try_into().unwrap()));
                w.lit(*k, *born, *i, std::array::from_fn(|k| if !v[k].is_finite() { 0.0 } else if k < 3 { v[k] / a.night } else { v[k] }));
            }
        } }
        true
    }
    /// Brings the lit ones near the eye into the grid. True: something is another than it was.
    pub fn aim(&mut self, g: &Gpu, w: &mut World, eye: [f64; 3], night: f32) -> bool {
        let night = if night < 0.05 { 0.0 } else { night };
        let heard = self.hear(w);
        let e = eye.map(|v| v as f32);
        let moved = self.at.is_none_or(|at| dist(at, e) >= STEP) || self.stamp != w.walls;
        if !heard && night == self.night && (night == 0.0 || !moved) { return false }
        // (in between the evening only turns them up)
        if !heard && !moved && (night - self.night).abs() < 0.02 && (night == 0.0) == (self.night == 0.0) { return false }
        self.night = night;
        if night == 0.0 { self.count = 0; self.at = None; g.queue.write_buffer(&self.buffer, 0, bytes(&[0f32; 4])); return true }
        let from = [e[0], e[2]].map(|v| ((v / WIDE).floor() - SIDE as f32 / 2.0) * WIDE);
        let mut all: Vec<(f32, &Pane, [f32; 4])> = w.windows(e, EYE).flat_map(|(_, t)| &t.panes).filter_map(|p| { let c = p.glow?; let far = dist(p.at, e); (far < EYE && c[..3].iter().sum::<f32>() > 0.006).then_some((far, p, c)) }).collect();
        all.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
        all.truncate(MOST);
        let mut held: Vec<Vec<(f32, u16)>> = vec![vec![]; SIDE * SIDE];
        let mut rows: Vec<[[f32; 4]; 4]> = vec![];
        for (_, p, c) in &all {
            let n = cross(p.along, p.up);
            let l = n.iter().map(|v| v * v).sum::<f32>().sqrt().max(1e-6);
            let (n, power) = (n.map(|v| v / l), (c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722) * l * 4.0);
            rows.push([[p.at[0], p.at[1], p.at[2], l * 4.0], [p.along[0], p.along[1], p.along[2], 0.0], [p.up[0], p.up[1], p.up[2], 0.0], [c[0] * night, c[1] * night, c[2] * night, c[3]]]);
            let id = rows.len() as u16;
            let (x, z) = ((p.at[0] - from[0]) / WIDE, (p.at[2] - from[1]) / WIDE);
            let r = FAR / WIDE;
            let of = |v: f32| ((v - r).floor().max(0.0) as usize, ((v + r).floor() + 1.0).clamp(0.0, SIDE as f32) as usize);
            let ((x0, x1), (z0, z1)) = (of(x), of(z));
            for k in z0..z1 { for i in x0..x1 {
                let (dx, dz) = ((i as f32 + 0.5 - x) * WIDE, (k as f32 + 0.5 - z) * WIDE);
                let before = dx * n[0] + dz * n[2];
                let d2 = dx * dx + dz * dz;
                // (nothing is lit behind a window, but the square has some of it before it)
                if before < -WIDE || d2 > (FAR + WIDE * 0.71).powi(2) { continue }
                held[k * SIDE + i].push((power / (d2 + 6.0) * (before.max(0.0) + 1.5) / (d2.sqrt() + 1.5), id));
            } }
        }
        let mut cells = vec![0u16; SIDE * SIDE * EACH];
        for (c, h) in held.iter_mut().enumerate() { h.sort_unstable_by(|a, b| b.0.total_cmp(&a.0)); for (i, (_, id)) in h.iter().take(EACH).enumerate() { cells[c * EACH + i] = *id } }
        g.queue.write_buffer(&self.buffer, 0, bytes(&[from[0], from[1], 1.0 / WIDE, rows.len() as f32]));
        g.queue.write_buffer(&self.buffer, HEAD as u64, bytes(&cells));
        if !rows.is_empty() { g.queue.write_buffer(&self.buffer, (HEAD + CELLS) as u64, bytes(&rows)) }
        self.count = rows.len();
        // (if some have not answered yet they are looked for again)
        let whole = w.windows(e, EYE + STEP).all(|(_, t)| t.panes.iter().all(|p| p.glow.is_some() || dist(p.at, e) > EYE + STEP));
        (self.at, self.stamp) = (whole.then_some(e), w.walls);
        true
    }
    /// did all near the eye answer?
    pub fn whole(&self) -> bool { self.at.is_some() && self.asked.is_none() }
    pub fn waits(&self) -> bool { self.asked.is_some() }
}
fn dist(a: [f32; 3], b: [f32; 3]) -> f32 { (0..3).map(|i| (a[i] - b[i]).powi(2)).sum::<f32>().sqrt() }
fn cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_front_is_cut_by_its_storeys_and_faces_out() {
        let c = |x: f32, y: f32, s: f32| House { at: [x, y, 0.0], n: [0, 0, 32767, 0], tint: [255; 4], wall: [s, 12.0, 13.0, 0.0], kind: [0.0, 0.5, 4.0, 3.0], hill: [-9999.0, 0.0] };
        let v = [c(0.0, 0.0, 0.0), c(12.0, 0.0, 12.0), c(12.0, 13.0, 12.0), c(0.0, 13.0, 0.0)];
        let p = walls(&v, &[0, 1, 2, 0, 2, 3]);
        // two stretches of 6 m, on the ground and on the storeys over it
        assert_eq!(p.len(), 6);
        assert_eq!((p[0].at, p[0].part[3]), ([3.0, 2.0, 0.0], 4.0 / 13.0));
        assert!(cross(p[0].along, p[0].up)[2] > 0.0);
        // a gable, and a wall without windows, have none
        let mut gable = v; gable[2].at[1] = 9.0;
        assert!(walls(&gable, &[0, 1, 2, 0, 2, 3]).is_empty());
        assert!(walls(&v.map(|h| House { kind: [8.0, 0.0, 0.0, 0.0], ..h }), &[0, 1, 2, 0, 2, 3]).is_empty());
    }
}
