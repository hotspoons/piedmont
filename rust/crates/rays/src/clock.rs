//! How long the card takes over a traced picture, by its own clock, and a line of it for the log every so often: what is
//! known of a card one cannot look at.
use std::{sync::{atomic::{AtomicU8, Ordering::SeqCst}, Arc}, time::Instant};

/// what lies between one mark and the next
pub const PARTS: [&str; 5] = ["tracing", "earlier frames", "smoothing", "color and haze", "full size"];
/// marks: where tracing begins (0) and ends (1), and where each pass of the denoiser ends (`Even::run`); the last is where the picture is ready
pub const MARKS: u32 = 6;
const EVERY: f64 = 5.0;
struct Card { set: wgpu::QuerySet, sum: wgpu::Buffer, back: wgpu::Buffer, state: Arc<AtomicU8>, unit: f64 }
#[derive(Default)]
pub struct Clock { card: Option<Card>, /** of each picture since the last line, by `PARTS`, ms */ took: Vec<[f64; 5]>, /** from one picture to the next, ms */ apart: Vec<f64>, last: Option<Instant>, said: Option<Instant>, /** the middle of all parts when the last line was due, and from one picture to the next */ was: Option<([f64; 5], f64)> }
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
                self.took.push(std::array::from_fn(|i| at(i + 1).saturating_sub(at(i)) as f64 * c.unit));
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
        let (p, apart) = self.mids()?;
        Some([p[0], p[1..].iter().sum(), apart])
    }
    /// ms in the middle by `PARTS`
    pub fn parts(&self) -> Vec<(&'static str, f64)> { self.mids().map_or(vec![], |(p, _)| PARTS.into_iter().zip(p).collect()) }
    fn mids(&self) -> Option<([f64; 5], f64)> { if self.took.len() < 5 { self.was } else { Some((self.each(), mid(self.apart.clone()))) } }
    fn each(&self) -> [f64; 5] { std::array::from_fn(|i| mid(self.took.iter().map(|t| t[i]).collect())) }
    /// ms in the middle of what came since the last time, when a line is due
    pub fn due(&mut self) -> Option<String> {
        let now = Instant::now();
        let from = *self.said.get_or_insert(now);
        if (now - from).as_secs_f64() < EVERY || self.apart.is_empty() { return None }
        self.said = Some(now);
        let each = self.each();
        let (apart, n) = (mid(std::mem::take(&mut self.apart)), self.took.len());
        self.took.clear();
        let card = if n > 0 { self.was = Some((each, apart)); format!("{:.1} ms a picture on the card (tracing {:.1}, denoising {:.1}: {})", each.iter().sum::<f64>(), each[0], each[1..].iter().sum::<f64>(), PARTS.iter().zip(each).skip(1).map(|(n, t)| format!("{n} {t:.2}")).collect::<Vec<_>>().join(", ")) } else { "the card does not tell how long it takes".into() };
        Some(format!("{card}, {apart:.1} ms from one picture to the next"))
    }
}
