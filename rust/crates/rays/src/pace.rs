//! How long pictures really take, from when one is begun until the card has done it, and that none of them holds the machine
//! up: at most one waits while another is drawn, one that will take long goes to the card in bands, and one that takes too
//! long is given up between two of them.
use piedmont_render::Gpu;
use std::{collections::VecDeque, sync::{Arc, Mutex}, time::{Duration, Instant}};
use wgpu::{PollType, SubmissionIndex};

/// ms a band is to take, how many there are at most, and how many while nobody knows how long one takes
const BAND: f64 = 40.0;
const MOST: f64 = 48.0;
const UNKNOWN: u32 = 16;
/// ms from which on a picture is not begun before the last one is done
const LONG: f64 = 50.0;

/// A card made slow on purpose, `PIEDMONT_RAYS_SLOW=<ms>[@<s>][x<n>]`: each whole picture takes that many ms longer, from so many seconds after the first whole one on, and so many pictures only.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Slow { ms: f64, from: f64, left: u32 }
impl Slow {
    pub fn read(s: &str) -> Option<Slow> {
        let (s, left) = s.split_once('x').map_or((s, Some(u32::MAX)), |(s, n)| (s, n.parse().ok()));
        let (ms, from) = s.split_once('@').map_or((s, Some(0.0)), |(s, f)| (s, f.parse().ok()));
        Some(Slow { ms: ms.parse().ok()?, from: from?, left: left? })
    }
}
#[derive(Default)]
pub struct Pace { /** those on their way: which, and since when */ sent: VecDeque<(SubmissionIndex, Instant)>, /** when each was done, as the card's driver tells */ done: Arc<Mutex<VecDeque<Instant>>>, last: Option<Instant>, /** ms of those that are done, and what they were asked to do */ took: Vec<f64>, asked: VecDeque<f64>, /** ms for so much work */ each: Option<f64>, slow: Option<Slow>, whole: Option<Instant> }
impl Pace {
    pub fn new() -> Pace { Pace { slow: std::env::var("PIEDMONT_RAYS_SLOW").ok().and_then(|s| Slow::read(&s)), ..Pace::default() } }
    /// what is done since the last time, ms each
    pub fn took(&mut self) -> Vec<f64> { self.hear(); std::mem::take(&mut self.took) }
    fn hear(&mut self) {
        let mut done = self.done.lock().unwrap();
        while let Some(at) = done.pop_front() {
            let (Some((_, from)), Some(work)) = (self.sent.pop_front(), self.asked.pop_front()) else { break };
            // (while another was still being drawn it had to wait)
            let ms = at.saturating_duration_since(self.last.map_or(from, |l| l.max(from))).as_secs_f64() * 1000.0;
            self.last = Some(at);
            self.took.push(ms);
            self.each = Some(ms / work.max(1.0));
        }
    }
    /// ms so much work is likely to take
    fn guess(&self, work: f64) -> Option<f64> { self.each.map(|e| e * work) }
    /// into how many bands a picture goes
    pub fn bands(&self, work: f64) -> u32 { self.guess(work).map_or(UNKNOWN, |ms| (ms / BAND).ceil().clamp(1.0, MOST) as u32) }
    /// Before a picture is begun: waits until there is room for it, no longer than `most` ms.
    pub fn room(&mut self, g: &Gpu, work: f64, most: f64) -> Result<(), String> {
        let _ = g.device.poll(PollType::Poll);
        self.hear();
        let may = usize::from(self.guess(work).is_some_and(|ms| ms < LONG));
        while self.sent.len() > may {
            let (i, from) = self.sent[0].clone();
            wait(g, i, from, most)?;
            // (the driver has told, or will never)
            let was = self.sent.len();
            self.hear();
            if self.sent.len() == was { self.sent.pop_front(); self.asked.pop_front(); }
        }
        Ok(())
    }
    /// A picture was handed in that was begun at `from`. `share`: how much of a whole one it is, for a card that is made slow
    pub fn sent(&mut self, g: &Gpu, i: SubmissionIndex, from: Instant, work: f64, share: f64) {
        if share >= 1.0 { self.whole.get_or_insert_with(Instant::now); }
        let since = self.whole.map_or(0.0, |w| w.elapsed().as_secs_f64());
        if let Some(s) = self.slow.as_mut().filter(|s| s.left > 0 && since >= s.from) { s.left -= 1; std::thread::sleep(Duration::from_secs_f64((s.ms * share / 1000.0).clamp(0.0, 30.0))) }
        self.sent.push_back((i, from));
        self.asked.push_back(work);
        let done = self.done.clone();
        g.queue.on_submitted_work_done(move || done.lock().unwrap().push_back(Instant::now()));
    }
}
/// Waits for something at the card; why not, if the picture it belongs to, begun at `from`, takes longer than `most` ms.
pub fn wait(g: &Gpu, i: SubmissionIndex, from: Instant, most: f64) -> Result<(), String> {
    let left = most.is_finite().then(|| Duration::from_secs_f64((most / 1000.0).clamp(0.05, 60.0)).saturating_sub(from.elapsed()).max(Duration::from_millis(1)));
    match g.device.poll(PollType::Wait { submission_index: Some(i), timeout: left }) {
        Err(wgpu::PollError::Timeout) => Err(format!("{LATE} {:.1} s", from.elapsed().as_secs_f64())),
        _ => Ok(()),
    }
}
/// how the reason begins if a picture was given up
pub const LATE: &str = "one frame was stopped after";

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_slow_card_can_be_pretended() {
        assert_eq!(Slow::read("600"), Some(Slow { ms: 600.0, from: 0.0, left: u32::MAX }));
        assert_eq!(Slow::read("1500@15x1"), Some(Slow { ms: 1500.0, from: 15.0, left: 1 }));
        assert!(Slow::read("much").is_none() && Slow::read("5@x").is_none());
    }
    #[test]
    fn what_takes_long_goes_in_bands() {
        let mut p = Pace::default();
        assert_eq!(p.bands(1e6), UNKNOWN);
        p.each = Some(1e-5);
        assert_eq!((p.bands(1e6), p.bands(1.9e7), p.bands(1e12)), (1, 5, 48));
    }
}
