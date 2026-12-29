//! How long the card takes over a traced picture, by its own clock, and a line of it for the log every so often: what is
//! known of a card one cannot look at.
use std::{sync::{atomic::{AtomicU8, Ordering::SeqCst}, Arc}, time::Instant};

/// marks: where tracing begins and ends, and where the picture is ready
pub const MARKS: u32 = 3;
const EVERY: f64 = 5.0;
struct Card { set: wgpu::QuerySet, sum: wgpu::Buffer, back: wgpu::Buffer, state: Arc<AtomicU8>, unit: f64 }
#[derive(Default)]
pub struct Clock { card: Option<Card>, /** of each picture since the last line: tracing, and all else, ms */ took: Vec<[f64; 2]>, /** from one picture to the next, ms */ apart: Vec<f64>, last: Option<Instant>, said: Option<Instant>, /** the middle of all three when the last line was due */ was: Option<[f64; 3]> }
fn mid(mut v: Vec<f64>) -> f64 { v.sort_by(f64::total_cmp); v.get(v.len() / 2).copied().unwrap_or(0.0) }
impl Clock {
    pub fn new(d: &wgpu::Device, q: &wgpu::Queue) -> Clock {
        if !d.features().contains(wgpu::Features::TIMESTAMP_QUERY) { return Clock::default() }
        let buffer = |usage| d.create_buffer(&wgpu::BufferDescriptor { label: Some("rays: time"), size: u64::from(MARKS) * 8, usage, mapped_at_creation: false });
        Clock { card: Some(Card { set: d.create_query_set(&wgpu::QuerySetDescriptor { label: Some("rays: time"), ty: wgpu::QueryType::Timestamp, count: MARKS }), sum: buffer(wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC), back: buffer(wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ), state: Arc::default(), unit: f64::from(q.get_timestamp_period()) * 1e-6 }), ..Clock::default() }
    }
    /// Where this picture is to leave its marks; none if the answer to an earlier one is still on its way.
    pub fn begin(&mut self) -> Option<wgpu::QuerySet> {
        let now = Instant::now();
        if let Some(l) = self.last.replace(now) { self.apart.push((now - l).as_secs_f64() * 1000.0) }
        let c = self.card.as_ref()?;
        if c.state.load(SeqCst) == 2 {
            if let Ok(m) = c.back.slice(..).get_mapped_range() {
                let at = |i: usize| u64::from_le_bytes(m[i * 8..i * 8 + 8].try_into().unwrap());
                self.took.push([at(1).saturating_sub(at(0)), at(2).saturating_sub(at(1))].map(|t| t as f64 * c.unit));
            }
            c.back.unmap();
            c.state.store(0, SeqCst);
        }
        (c.state.load(SeqCst) == 0).then(|| c.set.clone())
    }
    pub fn close(&self, e: &mut wgpu::CommandEncoder) { if let Some(c) = &self.card { e.resolve_query_set(&c.set, 0..MARKS, &c.sum, 0); e.copy_buffer_to_buffer(&c.sum, 0, &c.back, 0, u64::from(MARKS) * 8) } }
    /// after the picture was handed in
    pub fn send(&self) {
        let Some(c) = &self.card else { return };
        c.state.store(1, SeqCst);
        let s = c.state.clone();
        c.back.slice(..).map_async(wgpu::MapMode::Read, move |r| s.store(if r.is_ok() { 2 } else { 0 }, SeqCst));
    }
    /// what was before is of something else
    pub fn forget(&mut self) { self.took.clear(); self.apart.clear(); self.was = None }
    /// ms in the middle of all three: tracing, what comes after it, from one picture to the next
    pub fn now(&self) -> Option<[f64; 3]> {
        if self.took.len() < 5 { return self.was }
        let [traced, rest] = [0, 1].map(|i| mid(self.took.iter().map(|t| t[i]).collect()));
        Some([traced, rest, mid(self.apart.clone())])
    }
    /// ms in the middle of what came since the last time, when a line is due
    pub fn due(&mut self) -> Option<String> {
        let now = Instant::now();
        let from = *self.said.get_or_insert(now);
        if (now - from).as_secs_f64() < EVERY || self.apart.is_empty() { return None }
        self.said = Some(now);
        let [traced, rest] = [0, 1].map(|i| mid(self.took.iter().map(|t| t[i]).collect()));
        let (apart, n) = (mid(std::mem::take(&mut self.apart)), self.took.len());
        self.took.clear();
        let card = if n > 0 { self.was = Some([traced, rest, apart]); format!("{:.1} ms a picture on the card (tracing {traced:.1}, denoising {rest:.1})", traced + rest) } else { "the card does not tell how long it takes".into() };
        Some(format!("{card}, {apart:.1} ms from one picture to the next"))
    }
}
