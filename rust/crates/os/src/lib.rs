//! What an operating system gives the engine: files read on threads, a clock, and a wait for the next picture.
use piedmont_engine::{files::{Files, Work}, site::Site};
use std::{path::{Path, PathBuf}, sync::{mpsc, Arc, Mutex, OnceLock}, time::{Duration, Instant}};

/// files of one directory, each read and made into something on one of a few threads
pub struct Disk<T> { ask: mpsc::Sender<Work<T>>, got: mpsc::Receiver<T>, out: usize }
impl<T: Send + 'static> Disk<T> {
    pub fn new(dir: &Path, name: &str) -> Self {
        let (ask, jobs) = mpsc::channel::<Work<T>>();
        let (done, got) = mpsc::channel();
        let jobs = Arc::new(Mutex::new(jobs));
        for _ in 0..std::thread::available_parallelism().map_or(2, |n| n.get() / 2).clamp(1, 6) {
            let (jobs, done, dir) = (jobs.clone(), done.clone(), dir.to_path_buf());
            std::thread::Builder::new().name(name.into()).spawn(move || loop {
                let Ok(w) = jobs.lock().unwrap().recv() else { return };
                let bytes = w.name.as_ref().map_or(Ok(vec![]), |n| { let f = dir.join(n); std::fs::read(&f).map_err(|e| format!("{}: {e}", f.display())) });
                if done.send(w.make(bytes)).is_err() { return }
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
/// a map's `web` directory, given that or the directory over it (which has a manifest.json too, the bake's own)
pub fn web(at: &Path) -> PathBuf { if at.join("web/manifest.json").exists() { at.join("web") } else { at.to_path_buf() } }
pub fn site(at: &Path) -> Result<Site, String> {
    let web = web(at);
    let text = std::fs::read_to_string(web.join("manifest.json")).map_err(|e| format!("no map at {}: {e}", at.display()))?;
    Site::read(text, Box::new(Disk::new(&web, "ground"))).map_err(|e| format!("{}: {e}", web.display()))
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
