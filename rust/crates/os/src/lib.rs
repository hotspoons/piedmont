//! What an operating system gives the engine: files read on threads, a clock, and a wait for the next picture.
pub mod place;
pub use place::Place;
use piedmont_engine::{files::{Files, Work}, site::{Beside, Site, OUTER}};
use std::{path::Path, sync::{mpsc, Arc, Mutex, OnceLock}, time::{Duration, Instant}};

/// files of one place, each read and made into something on one of a few threads
pub struct Disk<T> { ask: mpsc::Sender<Work<T>>, got: mpsc::Receiver<T>, out: usize }
impl<T: Send + 'static> Disk<T> {
    pub fn new(at: &Place, name: &str) -> Self {
        let (ask, jobs) = mpsc::channel::<Work<T>>();
        let (done, got) = mpsc::channel();
        let jobs = Arc::new(Mutex::new(jobs));
        for _ in 0..at.hands() {
            let (jobs, done, at) = (jobs.clone(), done.clone(), at.clone());
            std::thread::Builder::new().name(name.into()).spawn(move || loop {
                let Ok(w) = jobs.lock().unwrap().recv() else { return };
                let bytes = w.name.as_ref().map_or(Ok(vec![]), |n| at.read(n));
                if done.send(w.make(bytes).finish()).is_err() { return }
            }).expect("a thread");
        }
        Disk { ask, got, out: 0 }
    }
}
impl<T: Send + 'static> Files<T> for Disk<T> {
    fn want(&mut self, w: Work<T>) { if self.ask.send(w).is_ok() { self.out += 1 } }
    fn arrived(&mut self, wait: bool) -> Option<T> {
        let t = if wait && self.out > 0 { self.got.recv().ok() } else { self.got.try_recv().ok() };
        self.out -= usize::from(t.is_some());
        t
    }
}
/// the map in a folder
pub fn site(at: &Path) -> Result<Site, String> { map(&Place::find(&at.to_string_lossy(), None)?).map(|m| m.0) }
/// a map, and where its files are
pub fn map(at: &Place) -> Result<(Site, Place), String> {
    let (text, files) = at.open()?;
    let [bridges, outer] = ["bridges.json", OUTER].map(|f| files.read(f).ok().and_then(|b| String::from_utf8(b).ok()));
    let site = Site::read(text, Beside { bridges: bridges.as_deref(), outer: outer.as_deref() }, Box::new(Disk::new(&files, "ground"))).map_err(|e| format!("{at}: {e}"))?;
    Ok((site, files))
}
/// seconds since the program first asked
pub fn now() -> f64 { static BEGAN: OnceLock<Instant> = OnceLock::new(); BEGAN.get_or_init(Instant::now).elapsed().as_secs_f64() }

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
