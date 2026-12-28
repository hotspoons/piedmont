//! Real time cut into equal steps, and a picture's place among them.
use std::time::{Duration, Instant};

/// steps in a second, as the page's physics (`PhysicsWorld`) has it
pub const HZ: f64 = 120.0;
/// Steps for one picture at most. What is over is dropped and not owed: a game that stalled for a second goes on
/// from where it was, a little late, and does not run to catch up.
pub const MOST: u32 = 12;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Clock { pub step: f64, pub most: u32, left: f64, pub dropped: f64 }
impl Default for Clock { fn default() -> Self { Clock { step: 1.0 / HZ, most: MOST, left: 0.0, dropped: 0.0 } } }
impl Clock {
    /// how many steps to take for `dt` more seconds, and how far (0 to 1) the picture is past the last of them
    pub fn cut(&mut self, dt: f64) -> (u32, f64) {
        self.left += if dt.is_finite() { dt.max(0.0) } else { 0.0 };
        // a hair under a step is a step: 1/60 is two of 1/120 whatever the last digit says
        let due = (self.left / self.step + 1e-9).floor();
        let n = due.min(f64::from(self.most));
        self.left = (self.left - due * self.step).max(0.0);
        self.dropped += (due - n) * self.step;
        (n as u32, (self.left / self.step).min(1.0))
    }
}

/// Waits for the next picture's turn when nothing else does (no vertical sync, or none that holds). It sleeps to
/// just short of the time and turns over the rest, because a sleep is late by as much as the system likes.
pub struct Pacer { every: Option<Duration>, next: Instant }
impl Pacer {
    pub fn new(fps: Option<f64>) -> Self { Pacer { every: fps.filter(|f| *f > 0.0).map(|f| Duration::from_secs_f64(1.0 / f)), next: Instant::now() } }
    /// when the next picture is due
    pub fn due(&self) -> Option<Instant> { self.every.map(|_| self.next) }
    pub fn wait(&mut self) {
        let Some(every) = self.every else { return };
        const CLOSE: Duration = Duration::from_micros(1500);
        let now = Instant::now();
        if let Some(d) = self.next.checked_duration_since(now + CLOSE) { std::thread::sleep(d) }
        while Instant::now() < self.next { std::hint::spin_loop() }
        // late by more than a picture: start counting again from here
        self.next = if now > self.next + every { now + every } else { self.next + every };
    }
}

/// how long pictures took: the middle one, the slow ones, and how many were over budget
#[derive(Default)]
pub struct Times { all: Vec<f64> }
impl Times {
    pub fn add(&mut self, s: f64) { self.all.push(s) }
    pub fn len(&self) -> usize { self.all.len() }
    pub fn is_empty(&self) -> bool { self.all.is_empty() }
    /// milliseconds: the middle one, the 95th and 99th in a hundred, the longest
    pub fn say(&self) -> [f64; 4] {
        let mut v = self.all.clone();
        v.sort_by(f64::total_cmp);
        let at = |p: f64| v.get(((v.len() as f64 - 1.0) * p).round().max(0.0) as usize).copied().unwrap_or(0.0) * 1000.0;
        [at(0.5), at(0.95), at(0.99), at(1.0)]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn whole_steps_and_what_is_left() {
        let mut c = Clock::default();
        assert_eq!(c.cut(1.0 / 60.0).0, 2);
        let (n, a) = c.cut(1.0 / 240.0);
        assert!(n == 0 && (a - 0.5).abs() < 1e-6);
        assert_eq!(c.cut(1.0 / 240.0).0, 1);
    }
    #[test]
    fn the_same_second_however_it_is_cut() {
        for fps in [24.0, 59.94, 60.0, 144.0, 1000.0] {
            let mut c = Clock::default();
            let n: u32 = (0..(fps * 10.0) as u32).map(|_| c.cut(1.0 / fps).0).sum();
            assert!((i64::from(n) - 1200).abs() <= 1, "{fps}: {n}");
        }
    }
    #[test]
    fn a_stall_is_not_owed() {
        let mut c = Clock::default();
        assert_eq!(c.cut(3.0).0, MOST);
        assert!(c.dropped > 2.8);
        assert_eq!(c.cut(1.0 / 60.0).0, 2);
        assert_eq!(c.cut(f64::NAN).0, 0);
    }
}
