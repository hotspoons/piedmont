//! How long the card took over a picture, by its own clock. The answer comes some pictures later, and a picture that
//! finds no free place is not counted.
use std::{collections::VecDeque, sync::{atomic::{AtomicU8, Ordering::SeqCst}, Arc}};

const FREE: u8 = 0;
const AWAY: u8 = 1;
const BACK: u8 = 2;
pub struct Timer { set: wgpu::QuerySet, sum: wgpu::Buffer, places: Vec<(wgpu::Buffer, Arc<AtomicU8>, u32)>, unit: f64, now: Option<usize>, /** of each of the last pictures: ms by `PARTS` */ parts: VecDeque<[f32; 5]>, /** the last one, until somebody has seen it */ last: Option<[f32; 5]> }
/// what lies between one mark and the next
pub const PARTS: [&str; 5] = ["clouds", "shade", "scene", "water", "film"];
/// how many marks a picture has: where its clouds begin (0), its shade (1), its scene (2) and where that ends (3), where the film begins (4) and where all ends (5)
const MARKS: u32 = 6;
impl Timer {
    /// none: this card or this browser does not tell
    pub fn new(d: &wgpu::Device, q: &wgpu::Queue) -> Option<Self> {
        if !d.features().contains(wgpu::Features::TIMESTAMP_QUERY) { return None }
        let buffer = |usage| d.create_buffer(&wgpu::BufferDescriptor { label: Some("time"), size: u64::from(MARKS) * 8, usage, mapped_at_creation: false });
        Some(Timer {
            set: d.create_query_set(&wgpu::QuerySetDescriptor { label: Some("time"), ty: wgpu::QueryType::Timestamp, count: MARKS }), sum: buffer(wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC),
            places: (0..4).map(|_| (buffer(wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ), Arc::new(AtomicU8::new(FREE)), 0)).collect(), unit: f64::from(q.get_timestamp_period()) * 1e-6, now: None, parts: VecDeque::new(), last: None,
        })
    }
    /// where the picture's passes are to leave their marks
    pub fn begin(&mut self) -> Option<wgpu::QuerySet> {
        self.now = self.places.iter().position(|p| p.1.load(SeqCst) == FREE);
        self.now.map(|_| self.set.clone())
    }
    /// after the passes; `first`: the first mark that was made
    pub fn close(&mut self, e: &mut wgpu::CommandEncoder, first: u32) {
        let Some(i) = self.now else { return };
        self.places[i].2 = first;
        e.resolve_query_set(&self.set, first..MARKS, &self.sum, 0);
        e.copy_buffer_to_buffer(&self.sum, 0, &self.places[i].0, 0, u64::from(MARKS - first) * 8);
    }
    /// ms on the card of the last pictures by what was drawn: in the middle, and at 99 %
    pub fn parts(&self) -> Vec<(&'static str, [f32; 2])> {
        if self.parts.is_empty() { return vec![] }
        PARTS.iter().enumerate().map(|(i, w)| { let mut v: Vec<f32> = self.parts.iter().map(|p| p[i]).collect(); v.sort_by(f32::total_cmp); (*w, [v[v.len() / 2], v[v.len() * 99 / 100]]) }).collect()
    }
    /// what the last picture took by `PARTS`, once
    pub fn last(&mut self) -> Option<[f32; 5]> { self.last.take() }
    /// after the picture was handed in
    pub fn send(&mut self) {
        let Some(i) = self.now.take() else { return };
        let (b, s, _) = &self.places[i];
        s.store(AWAY, SeqCst);
        let s = s.clone();
        b.slice(..).map_async(wgpu::MapMode::Read, move |r| s.store(if r.is_ok() { BACK } else { FREE }, SeqCst));
    }
    /// milliseconds of the pictures whose answers are back
    pub fn take(&mut self) -> Vec<f64> {
        let (parts, last) = (&mut self.parts, &mut self.last);
        self.places.iter().filter(|p| p.1.load(SeqCst) == BACK).filter_map(|(b, s, first)| {
            let t = b.slice(..).get_mapped_range().ok().map(|d| {
                // (a mark that was not made is where the first one is)
                let at = |i: u32| { let i = i.saturating_sub(*first) as usize * 8; u64::from_le_bytes(d[i..i + 8].try_into().unwrap()) };
                let ms = |a: u32, b: u32| at(b).saturating_sub(at(a)) as f64 * self.unit;
                parts.push_back(std::array::from_fn(|i| ms(i as u32, i as u32 + 1) as f32));
                *last = parts.back().copied();
                if parts.len() > 900 { parts.pop_front(); }
                ms(0, MARKS - 1)
            });
            b.unmap();
            s.store(FREE, SeqCst);
            t
        }).collect()
    }
}
