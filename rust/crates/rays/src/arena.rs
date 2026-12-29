//! Every corner and every triangle of the scene in a few large buffers, so that a shader gets at whatever a ray met by a
//! number. A buffer for each piece would need as many bindings as there are pieces, which D3D12 has not in wgpu.
use crate::works::Works;
use piedmont_render::Gpu;

/// how many buffers a shader knows (`text::corners`) where one can be large, and where a card has only small ones
pub const CHUNKS: usize = 8;
pub const MANY: usize = 16;
/// and the place after them, of what a program is told
pub const TOLD_AT: u32 = 16;
/// how many this card has, by what it was opened with: beside them the programs read five more
pub fn chunks(d: &wgpu::Device) -> usize { (d.limits().max_storage_buffers_per_shader_stage as usize).saturating_sub(5).min(if d.limits().max_storage_buffer_binding_size >= SIZE { CHUNKS } else { MANY }) }
/// how large one is, where the card allows it
const SIZE: u64 = 256 << 20;

/// a place in a chunk, in words of four bytes
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Span { pub chunk: u32, pub from: u32, pub len: u32 }
/// what is free of one chunk, in order, no two parts beside each other
#[derive(Debug)]
struct Free(Vec<(u32, u32)>);
impl Free {
    /// `len` words from a multiple of `step`; each part gives of its beginning
    fn take(&mut self, len: u32, step: u32) -> Option<u32> {
        let i = self.0.iter().position(|(a, n)| a.next_multiple_of(step) - a + len <= *n)?;
        let (a, n) = self.0.remove(i);
        let from = a.next_multiple_of(step);
        let (before, after) = (from - a, n - (from - a) - len);
        if after > 0 { self.0.insert(i, (from + len, after)) }
        if before > 0 { self.0.insert(i, (a, before)) }
        Some(from)
    }
    fn give(&mut self, from: u32, len: u32) {
        let i = self.0.partition_point(|p| p.0 < from);
        self.0.insert(i, (from, len));
        if i + 1 < self.0.len() && self.0[i].0 + self.0[i].1 == self.0[i + 1].0 { self.0[i].1 += self.0[i + 1].1; self.0.remove(i + 1); }
        if i > 0 && self.0[i - 1].0 + self.0[i - 1].1 == self.0[i].0 { self.0[i - 1].1 += self.0[i].1; self.0.remove(i); }
    }
}
pub struct Arena { /** which structures over what lies here are finished */ pub works: Works, chunks: Vec<(wgpu::Buffer, Free)>, most: usize, size: u64, used: u64, /** another whenever there is another buffer */ pub stamp: u64 }
impl Arena {
    pub fn new(d: &wgpu::Device, works: Works) -> Self { let l = d.limits(); Arena { works, chunks: vec![], most: chunks(d), size: SIZE.min(l.max_buffer_size).min(l.max_storage_buffer_binding_size) & !3, used: 0, stamp: 0 } }
    /// Puts something there, its first word at a multiple of `step`: a corner's length, for whoever builds from it counts in corners. None: there is no room left.
    pub fn put(&mut self, g: &Gpu, data: &[u8], step: u32) -> Option<Span> {
        let s = self.room(g, (data.len() / 4) as u32, step)?;
        g.queue.write_buffer(self.buffer(s), u64::from(s.from) * 4, data);
        Some(s)
    }
    /// room for as many words, for what the card itself will write there
    pub fn room(&mut self, g: &Gpu, len: u32, step: u32) -> Option<Span> {
        if len == 0 || u64::from(len) * 4 > self.size { return None }
        let mut at = self.chunks.iter_mut().enumerate().find_map(|(i, c)| Some((i, c.1.take(len, step)?)));
        if at.is_none() && self.chunks.len() < self.most {
            let (b, full) = crate::full(&g.device, || g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: corners"), size: self.size, usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::BLAS_INPUT, mapped_at_creation: false }));
            // (the card has no more: what is there has to do)
            if full { self.most = self.chunks.len(); println!("rays: the card gave no more than {} MB for the map", self.holds() / 1_000_000); return None }
            self.chunks.push((b, Free(vec![(0, (self.size / 4) as u32)])));
            self.stamp += 1;
            let i = self.chunks.len() - 1;
            at = self.chunks[i].1.take(len, step).map(|from| (i, from));
        }
        let (chunk, from) = at?;
        self.used += u64::from(len) * 4;
        Some(Span { chunk: chunk as u32, from, len })
    }
    pub fn free(&mut self, s: Span) { self.used -= u64::from(s.len) * 4; self.chunks[s.chunk as usize].1.give(s.from, s.len) }
    pub fn buffer(&self, s: Span) -> &wgpu::Buffer { &self.chunks[s.chunk as usize].0 }
    pub fn buffers(&self) -> impl Iterator<Item = &wgpu::Buffer> { self.chunks.iter().map(|c| &c.0) }
    /// how many bytes there can be in all
    pub fn holds(&self) -> u64 { self.most as u64 * self.size }
    /// bytes that are taken on the card, and how many of them are in use
    pub fn weight(&self) -> [u64; 2] { [self.chunks.len() as u64 * self.size, self.used] }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn what_is_given_back_is_whole_again() {
        let mut f = Free(vec![(0, 100)]);
        let (a, b, c) = (f.take(10, 7).unwrap(), f.take(20, 7).unwrap(), f.take(14, 7).unwrap());
        assert_eq!((a, b, c), (0, 14, 35));
        assert!(f.take(60, 1).is_none());
        // (what was left over before the second is found by something small)
        assert_eq!(f.take(4, 1), Some(10));
        f.give(10, 4); f.give(b, 20); f.give(a, 10); f.give(c, 14);
        assert_eq!(f.0, [(0, 100)]);
    }
}
