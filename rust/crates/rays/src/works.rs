//! What the card has finished of the structures it was given to build.
//!
//! A whole is put together out of pieces, and wgpu puts one after the other: a barrier on Vulkan and D3D12, and nothing at all
//! on Metal, which cannot see by itself that the whole reads the pieces, for they are only numbers in a buffer
//! (gfx-rs/wgpu#9215, still so in 31.0.1). A piece that is not finished then is missing from the whole until it is next put
//! together: the ground is gone for some seconds. So there each piece has a number, the card says how far it has come, and no
//! whole is made of what is not finished. gfx-rs/wgpu#10292 proposes to mend it in wgpu; it was not merged in December 2026 as
//! far as could be found. Once a release has that, and it holds for pieces and wholes of two submissions, `apart` can go.
use std::{cell::{Cell, RefCell}, collections::VecDeque, sync::{atomic::{AtomicU64, Ordering}, Arc}};

#[derive(Default)]
pub struct Works {
    /// has it to be asked at all?
    pub apart: bool, sent: Cell<u64>, done: Arc<AtomicU64>, /** `done` as this picture knows it: all of one whole goes by the same answer */ seen: Cell<u64>, last: RefCell<Option<wgpu::SubmissionIndex>>,
    /// for a test: so many pictures late is each finished, whatever the card says
    late: Option<(usize, RefCell<VecDeque<u64>>)>,
    /// how often everything stood still until all was finished
    pub stops: Cell<u32>,
}
impl Works {
    pub fn new(apart: bool) -> Works { Works { apart, ..Works::default() } }
    pub fn late(pictures: usize) -> Works { Works { apart: true, late: Some((pictures, RefCell::default())), ..Works::default() } }
    /// Structures went to the card, and their number is this. 0: they can be used at once.
    pub fn began(&self, q: &wgpu::Queue, i: Option<wgpu::SubmissionIndex>) -> u64 {
        if !self.apart { return 0 }
        let n = self.sent.get() + 1;
        self.sent.set(n);
        *self.last.borrow_mut() = i;
        if self.late.is_none() { let d = self.done.clone(); q.on_submitted_work_done(move || { d.fetch_max(n, Ordering::AcqRel); }) }
        n
    }
    pub fn sent(&self) -> u64 { self.sent.get() }
    pub fn done(&self) -> u64 { self.seen.get() }
    /// is it finished?
    pub fn has(&self, n: u64) -> bool { n <= self.done() }
    /// another picture begins
    pub fn tick(&self) { if let Some((n, v)) = &self.late { let mut v = v.borrow_mut(); v.push_back(self.sent()); if v.len() > *n { let d = v.pop_front().unwrap(); self.done.fetch_max(d, Ordering::AcqRel); } } self.seen.set(self.done.load(Ordering::Acquire)) }
    /// Stands still until all is finished: for a picture on its own, and where there is nothing to show meanwhile.
    pub fn wait(&self, d: &wgpu::Device) {
        if self.has(self.sent()) { return }
        self.stops.set(self.stops.get() + 1);
        // (without a number it is for all that was sent)
        if let Err(e) = d.poll(wgpu::PollType::Wait { submission_index: self.last.borrow_mut().take(), timeout: None }) { println!("rays: the card was waited for in vain: {e}"); return }
        self.done.fetch_max(self.sent(), Ordering::AcqRel);
        self.seen.set(self.sent());
    }
}
/// One structure as it was made again and again, each with its number, the newest last.
pub struct Made(Vec<(u64, wgpu::Blas)>);
impl Made {
    pub fn new(v: (u64, wgpu::Blas)) -> Made { Made(vec![v]) }
    /// the newest that is finished
    pub fn ready(&self, w: &Works) -> Option<&wgpu::Blas> { self.0.iter().rev().find(|m| w.has(m.0)).map(|m| &m.1) }
    pub fn newest(&self) -> &wgpu::Blas { &self.0[self.0.len() - 1].1 }
    /// is the newest one finished?
    pub fn whole(&self, w: &Works) -> bool { w.has(self.0[self.0.len() - 1].0) }
    /// made anew; the one before is used until this one is finished
    pub fn again(&mut self, v: (u64, wgpu::Blas), w: &Works) { let from = self.0.iter().rposition(|m| w.has(m.0)).unwrap_or(0); self.0.drain(..from); if w.has(v.0) { self.0.clear() } self.0.push(v) }
}
