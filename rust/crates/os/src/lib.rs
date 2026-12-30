//! What an operating system gives the engine: files read on threads, a clock, and a wait for the next picture.
pub mod place;
pub use place::Place;
use piedmont_engine::{files::{Files, Work}, hand::least, site::{Beside, Site, OUTER}};
use std::{path::Path, sync::{mpsc, Arc, Condvar, Mutex, OnceLock}, time::{Duration, Instant}};

/// what is to be made, and whether nobody wants it any more
type Shelf<T> = (Mutex<(Vec<Work<T>>, bool)>, Condvar);
/// files of one place, each read and made into something on one of a few threads, the nearest first
pub struct Disk<T> { shelf: Arc<Shelf<T>>, got: mpsc::Receiver<T>, out: usize }
impl<T: Send + 'static> Disk<T> {
    pub fn new(at: &Place, name: &str) -> Self {
        let shelf: Arc<Shelf<T>> = Arc::new((Mutex::new((vec![], false)), Condvar::new()));
        let (done, got) = mpsc::channel();
        for _ in 0..at.hands() {
            let (shelf, done, at) = (shelf.clone(), done.clone(), at.clone());
            std::thread::Builder::new().name(name.into()).spawn(move || loop {
                let w = {
                    let mut s = shelf.0.lock().unwrap();
                    loop { if s.1 { return } if let Some(i) = s.0.iter().position(Work::left).or_else(|| least(s.0.iter().map(|w| w.off))) { break s.0.remove(i) } s = shelf.1.wait(s).unwrap() }
                };
                let bytes = w.name.as_ref().filter(|_| !w.left()).map_or(Ok(vec![]), |n| at.read(n));
                if done.send(w.make(bytes).finish()).is_err() { return }
            }).expect("a thread");
        }
        Disk { shelf, got, out: 0 }
    }
}
impl<T> Drop for Disk<T> { fn drop(&mut self) { if let Ok(mut s) = self.shelf.0.lock() { *s = (vec![], true) } self.shelf.1.notify_all() } }
impl<T: Send + 'static> Files<T> for Disk<T> {
    fn want(&mut self, w: Work<T>) { self.shelf.0.lock().unwrap().0.push(w); self.shelf.1.notify_one(); self.out += 1 }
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
    let [bridges, outer, around] = ["bridges.json", OUTER, piedmont_engine::joined::AROUND].map(|f| files.read(f).ok().and_then(|b| String::from_utf8(b).ok()));
    let mut site = Site::read_among(text, Beside { bridges: bridges.as_deref(), outer: outer.as_deref() }, around.as_deref(), Box::new(Disk::new(&files, "ground"))).map_err(|e| format!("{at}: {e}"))?;
    site.papers = files.papers();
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
