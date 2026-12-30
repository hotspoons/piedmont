//! What the native game is heard through. `Speaker` plays a world as it goes: one thread reads clips, one runs the engine
//! simulator a little ahead, and the device's own mixes. `Tape` does the same without a device and as fast as it can, for
//! a file: the only way to look at a sound on a computer that has none.
mod device;
mod simulator;

pub use simulator::Simulator;
use piedmont_engine::World;
use piedmont_mixer::{Mixer, BLOCK};
use piedmont_sound::{bank::{Bank, Clip}, sfx::MEASURED, Ears, Motor, Sky, Source};
use std::{collections::VecDeque, fs, path::{Path, PathBuf}, sync::{atomic::{AtomicU32, Ordering}, mpsc::{channel, Receiver, Sender}, Arc, Condvar, Mutex}, time::Instant};

/// samples a second, everywhere: the simulator's own
pub const RATE: u32 = 48_000;
/// samples of the engine that are made before they are wanted: 32 ms
const AHEAD: usize = 12 * BLOCK;
/// the simulator's file in the folder with the clips
pub const SIMULATOR: &str = "enginesim.wasm";

pub struct Sound { pub rate: f32, pub channels: usize, /** one channel after the other */ pub all: Vec<f32> }
/// a clip's file
pub fn read(dir: &Path, c: &Clip) -> Result<Sound, String> {
    let f = dir.join(format!("{}.ogg", c.file));
    let wrong = |e: &dyn std::fmt::Display| format!("{}: {e}", f.display());
    let mut r = lewton::inside_ogg::OggStreamReader::new(std::io::Cursor::new(fs::read(&f).map_err(|e| wrong(&e))?)).map_err(|e| wrong(&e))?;
    let (rate, channels) = (r.ident_hdr.audio_sample_rate as f32, usize::from(r.ident_hdr.audio_channels));
    let mut v = vec![vec![]; channels];
    while let Some(p) = r.read_dec_packet_generic::<Vec<Vec<f32>>>().map_err(|e| wrong(&e))? { for (v, p) in v.iter_mut().zip(p) { v.extend(p) } }
    v.truncate(2);
    let k = if c.measured { MEASURED } else { 1.0 };
    Ok(Sound { rate, channels: v.len(), all: v.concat().into_iter().map(|s| s * k).collect() })
}
fn ears(dir: &Path) -> Result<Ears, String> {
    let f = dir.join("bank.json");
    let mut e = Ears::default();
    e.sfx.bank = Some(Bank::read(&fs::read_to_string(&f).map_err(|e| format!("{}: {e}", f.display()))?)?);
    Ok(e)
}
/// (in the source tree it is where `npm install` put it)
fn simulator(dir: &Path) -> Result<Simulator, String> {
    let f = [dir.join(SIMULATOR), dir.join("../../../../node_modules/@apex/enginesim/wasm").join(SIMULATOR)].into_iter().find(|f| f.exists()).ok_or_else(|| format!("no {SIMULATOR} in {}", dir.display()))?;
    Simulator::new(&fs::read(&f).map_err(|e| format!("{}: {e}", f.display()))?, RATE)
}

enum Word { Orders(Vec<f32>), Clip(u32, Sound) }
type Came = (u32, Option<(usize, f64)>);
/// what the engine's thread and the device's have between them
#[derive(Default)]
struct Shaft { motor: Motor, quiet: bool, over: bool, made: VecDeque<f32>, name: Option<Result<String, String>> }
type Shared = Arc<(Mutex<Shaft>, Condvar)>;
/// thousandths of what there is time for that the mixer took; how many samples of the engine there were, and came too late; how often the device asked
#[derive(Default)]
struct Cost { mixer: AtomicU32, engine: AtomicU32, made: AtomicU32, late: AtomicU32, asked: AtomicU32 }
/// what of it the log has been told
#[derive(Default)]
struct Told { since: f64, first: bool, dead: bool, asked: u32, made: u32, late: u32 }

pub struct Speaker { pub ears: Ears, words: Sender<Word>, asks: Sender<(u32, Clip)>, came: Receiver<Came>, shaft: Shared, cost: Arc<Cost>, told: Told, _device: device::Device }
impl Speaker {
    /// `dir`: bank.json with its clips, and the simulator
    pub fn open(dir: &Path) -> Result<Speaker, String> {
        let ears = ears(dir)?;
        let ((words, heard), (asks, asked), (tell, came)) = (channel(), channel::<(u32, Clip)>(), channel());
        let (shaft, cost, to, from) = (Shared::default(), Arc::<Cost>::default(), words.clone(), dir.to_path_buf());
        let _device = device::open(mix(heard, shaft.clone(), cost.clone()))?;
        std::thread::spawn(move || for (id, c) in asked {
            let s = read(&from, &c).map_err(|e| eprintln!("piedmont: {e}")).ok();
            let is = s.as_ref().map(|s| (s.all.len() * 4, (s.all.len() / s.channels.max(1)) as f64 / f64::from(s.rate)));
            if let Some(s) = s { if to.send(Word::Clip(id, s)).is_err() { return } }
            if tell.send((id, is)).is_err() { return }
        });
        let (s, c, from) = (shaft.clone(), cost.clone(), dir.to_path_buf());
        std::thread::Builder::new().name("engine".into()).spawn(move || turn(&from, &s, &c)).map_err(|e| e.to_string())?;
        println!("sound: {} samples a second through {}", RATE, device::NAME);
        Ok(Speaker { ears, words, asks, came, shaft, cost, told: Told::default(), _device })
    }
    /// Once a picture, after the camera. `alone`: the window is behind another.
    pub fn tick(&mut self, w: &mut World, dt: f64, sky: &Sky, alone: bool) {
        for (id, what) in self.came.try_iter() { self.ears.sfx.came(id, what) }
        self.ears.tick(w, dt, sky, alone);
        for a in self.ears.sfx.asks.drain(..) { let _ = self.asks.send(a); }
        let _ = self.words.send(Word::Orders(std::mem::take(&mut self.ears.sfx.out)));
        let mut s = self.shaft.0.lock().unwrap();
        if s.motor.source != self.ears.motor.source { s.name = None }
        (s.motor, s.quiet) = (self.ears.motor.clone(), alone || w.paused);
        drop(s);
        self.shaft.1.notify_all();
        self.log(dt);
    }
    /// How it goes, for the log: ten seconds after the first engine began, and from then on whenever some of it came too late.
    fn log(&mut self, dt: f64) {
        self.told.since += dt;
        if self.told.since < 10.0 { return }
        let (now, t) = ([&self.cost.asked, &self.cost.made, &self.cost.late].map(|a| a.load(Ordering::Relaxed)), &mut self.told);
        let [asked, made, late] = [now[0].wrapping_sub(t.asked), now[1].wrapping_sub(t.made), now[2].wrapping_sub(t.late)];
        (t.since, t.asked, t.made, t.late) = (0.0, now[0], now[1], now[2]);
        if (asked == 0) != t.dead { t.dead = asked == 0; eprintln!("piedmont: the sound device {}", if t.dead { "has asked for nothing for ten seconds: nothing is heard" } else { "asks for sound again" }) }
        let (ms, of) = (|n: u32| u64::from(n) * 1000 / u64::from(RATE), f64::from(self.cost.engine.load(Ordering::Relaxed)) / 10.0);
        if late > 0 { eprintln!("piedmont: the engine simulator falls behind: {} of {} ms came too late and were silent, {of:.0} % of a core", ms(late), ms(late + made)) }
        else if made > 0 && !t.first { t.first = true; println!("sound: the engine simulator keeps up: {} ms of the last ten seconds, none too late, {of:.0} % of a core", ms(made)) }
    }
    /// for the box with the times
    pub fn say(&self) -> String {
        let of = |a: &AtomicU32| f64::from(a.load(Ordering::Relaxed)) / 10.0;
        let late = self.cost.late.load(Ordering::Relaxed);
        format!("sound {:.1} % of a core, engine {:.0} %{}", of(&self.cost.mixer), of(&self.cost.engine), if late > 0 { format!(", {} ms late", late * 1000 / RATE) } else { String::new() })
    }
    /// which engine is heard, or why none is
    pub fn engine(&self) -> Option<Result<String, String>> { self.shaft.0.lock().unwrap().name.clone() }
}
impl Drop for Speaker { fn drop(&mut self) { self.shaft.0.lock().unwrap().over = true; self.shaft.1.notify_all() } }

/// what the device calls for more
fn mix(heard: Receiver<Word>, shaft: Shared, cost: Arc<Cost>) -> device::Fill {
    let mut m = Mixer::new(RATE as f32);
    let (mut out, mut left) = ([[0.0; BLOCK]; 2], 0);
    let mut share = 0.0;
    Box::new(move |to| {
        let from = Instant::now();
        cost.asked.fetch_add(1, Ordering::Relaxed);
        for w in heard.try_iter() { match w { Word::Orders(o) => m.take(&o), Word::Clip(id, s) => m.clip(id, s.rate, s.channels, &s.all) } }
        for f in to.chunks_exact_mut(2) {
            if left == 0 {
                let mut e = [0.0; BLOCK];
                let mut s = shaft.0.lock().unwrap();
                let runs = !s.quiet && s.motor.source.is_some() && matches!(s.name, Some(Ok(_)));
                let n = s.made.len().min(BLOCK);
                for (e, v) in e.iter_mut().zip(s.made.drain(..n)) { *e = v }
                drop(s);
                shaft.1.notify_all();
                cost.made.fetch_add(n as u32, Ordering::Relaxed);
                if runs && n < BLOCK { cost.late.fetch_add((BLOCK - n) as u32, Ordering::Relaxed); }
                m.block(Some(&e), &mut out);
                left = BLOCK;
            }
            (f[0], f[1]) = (out[0][BLOCK - left], out[1][BLOCK - left]);
            left -= 1;
        }
        share += (from.elapsed().as_secs_f64() * f64::from(RATE) / (to.len() / 2).max(1) as f64 - share) * 0.05;
        cost.mixer.store((share * 1000.0) as u32, Ordering::Relaxed);
    })
}
/// The engine's thread. It makes the simulator when there is the first engine, which takes a second or so.
fn turn(dir: &Path, shaft: &Shared, cost: &Cost) {
    let (mut sim, mut has, mut share) = (None, None, 0.0);
    let (lock, more) = &**shaft;
    device::first();
    loop {
        let mut s = lock.lock().unwrap();
        while !s.over && (s.quiet || (s.motor.source == has && (has.is_none() || s.made.len() >= AHEAD || !matches!(s.name, Some(Ok(_)))))) { s = more.wait(s).unwrap() }
        if s.over { return }
        let m = s.motor.clone();
        if m.source != has {
            s.made.clear();
            drop(s);
            let from = Instant::now();
            let name = m.source.as_ref().map(|e| { let sim = sim.get_or_insert_with(|| simulator(dir)); sim.as_mut().map_err(|e| e.clone()).and_then(|s| s.load(e)) });
            match (&name, &mut sim) {
                (Some(Ok(n)), Some(Ok(s))) => println!("sound: the engine simulator runs \"{n}\", {:.0} steps a second, ready after {:.0} ms", s.steps(), from.elapsed().as_secs_f64() * 1000.0),
                _ => {}
            }
            match (&name, &mut sim) {
                (Some(Ok(n)), Some(Ok(s))) if !s.right => eprintln!("piedmont: \"{n}\" runs backwards after three starts: it will sound the same whatever the pedal does"),
                (Some(Err(e)), _) => eprintln!("piedmont: no engine is heard, the simulator did not start: {e}"),
                _ => {}
            }
            has = m.source;
            // (somebody may have got into another one meanwhile)
            let mut s = lock.lock().unwrap();
            if s.motor.source == has { s.name = name }
            continue
        }
        drop(s);
        let Some(Ok(e)) = &mut sim else { continue };
        let (from, mut b) = (Instant::now(), [0.0; BLOCK]);
        let bad = e.block(m.rpm, m.pedal, f64::from(RATE), &mut b).err();
        share += (from.elapsed().as_secs_f64() * f64::from(RATE) / BLOCK as f64 - share) * 0.01;
        cost.engine.store((share * 1000.0) as u32, Ordering::Relaxed);
        let mut s = lock.lock().unwrap();
        s.made.extend(b);
        if let Some(e) = bad { eprintln!("piedmont: {e}"); s.name = Some(Err(e)) }
    }
}

/// what a `Tape`'s mixer is given, for another mixer that is to be compared with it (the page's)
pub enum Given<'a> { /** its number, samples a second, channels, and one after the other */ Clip(u32, f32, usize, &'a [f32]), Orders(&'a [f32]), /** make the next block, with this of the engine */ Block(&'a [f32; BLOCK]) }
/// The same without a device: everything is waited for, and what would have been heard is kept.
pub struct Tape { /** hears all that the mixer is given */ pub also: Option<Box<dyn FnMut(Given)>>, pub ears: Ears, dir: PathBuf, mixer: Mixer, sim: Result<Simulator, String>, has: Option<Source>, owed: f64, all: Vec<[f32; 2]>, pub engine: Option<Result<String, String>> }
impl Tape {
    pub fn new(dir: &Path) -> Result<Tape, String> { Ok(Tape { also: None, ears: ears(dir)?, dir: dir.into(), mixer: Mixer::new(RATE as f32), sim: simulator(dir), has: None, owed: 0.0, all: vec![], engine: None }) }
    pub fn tick(&mut self, w: &mut World, dt: f64, sky: &Sky) {
        self.ears.tick(w, dt, sky, false);
        for (id, c) in std::mem::take(&mut self.ears.sfx.asks) {
            let s = read(&self.dir, &c).map_err(|e| eprintln!("piedmont: {e}")).ok();
            self.ears.sfx.came(id, s.as_ref().map(|s| (s.all.len() * 4, (s.all.len() / s.channels.max(1)) as f64 / f64::from(s.rate))));
            if let Some(s) = s { self.mixer.clip(id, s.rate, s.channels, &s.all); if let Some(f) = &mut self.also { f(Given::Clip(id, s.rate, s.channels, &s.all)) } }
        }
        let orders = std::mem::take(&mut self.ears.sfx.out);
        self.mixer.take(&orders);
        if let Some(f) = &mut self.also { f(Given::Orders(&orders)) }
        let m = &self.ears.motor;
        if m.source != self.has { self.has = m.source.clone(); self.engine = m.source.as_ref().map(|e| self.sim.as_mut().map_err(|e| e.clone()).and_then(|s| s.load(e))) }
        self.owed += dt * f64::from(RATE);
        while self.owed >= BLOCK as f64 {
            self.owed -= BLOCK as f64;
            let (mut e, mut o) = ([0.0; BLOCK], [[0.0; BLOCK]; 2]);
            if let (Ok(s), Some(Ok(_))) = (&mut self.sim, &self.engine) { if let Err(e) = s.block(m.rpm, m.pedal, f64::from(RATE), &mut e) { eprintln!("piedmont: {e}") } }
            self.mixer.block(Some(&e), &mut o);
            if let Some(f) = &mut self.also { f(Given::Block(&e)) }
            self.all.extend((0..BLOCK).map(|i| [o[0][i], o[1][i]]));
        }
    }
    /// how loud the last `s` seconds were, both sides together: the root of the mean square
    pub fn loud(&self, s: f64) -> f64 {
        let v = &self.all[self.all.len().saturating_sub((s * f64::from(RATE)) as usize)..];
        (v.iter().flatten().map(|v| f64::from(*v).powi(2)).sum::<f64>() / (v.len() * 2).max(1) as f64).sqrt()
    }
    /// a WAV of 16 bits
    pub fn write(&self, to: &Path) -> Result<String, String> {
        let n = self.all.len() as u32 * 4;
        let mut b = Vec::with_capacity(n as usize + 44);
        let four = |b: &mut Vec<u8>, v: u32| b.extend(v.to_le_bytes());
        b.extend(b"RIFF"); four(&mut b, n + 36); b.extend(b"WAVEfmt "); four(&mut b, 16); four(&mut b, 0x0002_0001); four(&mut b, RATE); four(&mut b, RATE * 4); four(&mut b, 0x0010_0004); b.extend(b"data"); four(&mut b, n);
        for s in self.all.iter().flatten() { b.extend(((s * 32767.0) as i16).to_le_bytes()) }
        fs::write(to, b).map_err(|e| format!("{}: {e}", to.display()))?;
        let mean = |c: usize| (self.all.iter().map(|s| f64::from(s[c]).powi(2)).sum::<f64>() / self.all.len().max(1) as f64).sqrt();
        Ok(format!("{:.1} s of sound, {:.3} left and {:.3} right in the mean, {:.2} at most; engine: {}", self.all.len() as f64 / f64::from(RATE), mean(0), mean(1), self.mixer.peak, match &self.engine { Some(Ok(n)) => n, Some(Err(e)) => e, None => "none" }))
    }
}
