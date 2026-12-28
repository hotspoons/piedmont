//! How long the card took over a picture, by its own clock. The answer comes some pictures later, and a picture that
//! finds no free place is not counted.
use std::sync::{atomic::{AtomicU8, Ordering::SeqCst}, Arc};

const FREE: u8 = 0;
const AWAY: u8 = 1;
const BACK: u8 = 2;
pub struct Timer { set: wgpu::QuerySet, sum: wgpu::Buffer, places: Vec<(wgpu::Buffer, Arc<AtomicU8>)>, unit: f64, now: Option<usize> }
impl Timer {
    /// none: this card or this browser does not tell
    pub fn new(d: &wgpu::Device, q: &wgpu::Queue) -> Option<Self> {
        if !d.features().contains(wgpu::Features::TIMESTAMP_QUERY) { return None }
        let buffer = |usage| d.create_buffer(&wgpu::BufferDescriptor { label: Some("time"), size: 16, usage, mapped_at_creation: false });
        Some(Timer {
            set: d.create_query_set(&wgpu::QuerySetDescriptor { label: Some("time"), ty: wgpu::QueryType::Timestamp, count: 2 }), sum: buffer(wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC),
            places: (0..4).map(|_| (buffer(wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ), Arc::new(AtomicU8::new(FREE)))).collect(), unit: f64::from(q.get_timestamp_period()) * 1e-6, now: None,
        })
    }
    /// for the picture's first pass and its last
    pub fn writes(&mut self) -> Option<(wgpu::RenderPassTimestampWrites<'_>, wgpu::RenderPassTimestampWrites<'_>)> {
        self.now = self.places.iter().position(|p| p.1.load(SeqCst) == FREE);
        let at = |a, b| wgpu::RenderPassTimestampWrites { query_set: &self.set, beginning_of_pass_write_index: a, end_of_pass_write_index: b };
        self.now.map(|_| (at(Some(0), None), at(None, Some(1))))
    }
    /// after the passes
    pub fn close(&self, e: &mut wgpu::CommandEncoder) {
        let Some(i) = self.now else { return };
        e.resolve_query_set(&self.set, 0..2, &self.sum, 0);
        e.copy_buffer_to_buffer(&self.sum, 0, &self.places[i].0, 0, 16);
    }
    /// after the picture was handed in
    pub fn send(&mut self) {
        let Some(i) = self.now.take() else { return };
        let (b, s) = &self.places[i];
        s.store(AWAY, SeqCst);
        let s = s.clone();
        b.slice(..).map_async(wgpu::MapMode::Read, move |r| s.store(if r.is_ok() { BACK } else { FREE }, SeqCst));
    }
    /// milliseconds of the pictures whose answers are back
    pub fn take(&mut self) -> Vec<f64> {
        self.places.iter().filter(|p| p.1.load(SeqCst) == BACK).filter_map(|(b, s)| {
            let t = b.slice(..).get_mapped_range().ok().map(|d| { let at = |i: usize| u64::from_le_bytes(d[i..i + 8].try_into().unwrap()); at(8).saturating_sub(at(0)) as f64 * self.unit });
            b.unmap();
            s.store(FREE, SeqCst);
            t
        }).collect()
    }
}
