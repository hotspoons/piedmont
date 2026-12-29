//! What the game is made of: subsystems with a name and an order, and other people's code before, after and instead
//! of each.
//!
//! A subsystem is a function of the world and a time. Rust code hangs on it by name, from any crate:
//!
//!   `before(name, order, f)`   lower goes first
//!   `after(name, order, f)`    lower goes last, so that the first in order is the outermost
//!   `instead(name, order, f)`  handed what it stands in front of, which it may call, call twice, or leave out; the
//!                              highest in order is the outermost
//!
//! `replace` puts another function in the subsystem's own place. A subsystem with a `Lens` can be hooked by
//! WebAssembly modules too: the lens lays a few of the world's numbers out as columns (`piedmont_core::hooks`) and
//! takes back the ones a module may change. The order round one subsystem, from the outside in: Rust before, the
//! modules' PRE, then (the Rust `instead`s round (a module's REPLACE, or else the subsystem)), the modules' POST, Rust after.
use crate::World;
use piedmont_core::hooks::{Alone, Batch, Phase};

pub type Run = Box<dyn FnMut(&mut World, f64)>;
pub type Around = Box<dyn FnMut(&mut World, f64, &mut dyn FnMut(&mut World, f64))>;

/// how often a subsystem runs
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Rate {
    /// once for each picture, before its steps: input, and what must be there by the time they run
    Poll,
    /// every step of the simulation, `dt` always the same
    Step,
    /// once for each picture, after its steps, `dt` the real time since the last
    Frame,
}
/// How WebAssembly modules see a subsystem: `lay` writes the columns for one thing, `take` reads back what they may have changed.
pub struct Lens { pub sub: u32, pub lay: fn(&World, Phase, &mut [f64]), pub take: fn(&mut World, Phase, &[f64]) }

struct Hook<F> { who: String, order: i32, run: F }
struct System {
    name: String, order: i32, rate: Rate, run: Run, lens: Option<Lens>, off: bool,
    before: Vec<Hook<Run>>, after: Vec<Hook<Run>>, instead: Vec<Hook<Around>>, seconds: f64, longest: f64, calls: u64,
}
/// `now`: seconds, for the table; whoever runs the game sets it, and without it everything takes no time
pub struct Registry { systems: Vec<System>, batch: Batch, pub now: fn() -> f64 }
impl Default for Registry { fn default() -> Self { Registry { systems: vec![], batch: Batch::default(), now: || 0.0 } } }

/// a line of `Registry::table`
#[derive(Debug, Clone, PartialEq)]
pub struct Row { pub name: String, pub order: i32, pub rate: Rate, pub before: Vec<String>, pub instead: Vec<String>, pub after: Vec<String>, pub modules: bool, pub seconds: f64, /** the longest it ever took at once, seconds */ pub longest: f64, pub calls: u64 }

impl Registry {
    /// Lower orders run first; the built-in ones are hundreds apart. A name can be taken once: `replace` changes who has it.
    pub fn add(&mut self, name: &str, order: i32, rate: Rate, run: impl FnMut(&mut World, f64) + 'static) -> Result<&mut Self, String> {
        if self.systems.iter().any(|s| s.name == name) { return Err(format!("there is a subsystem called {name} already; replace() puts another in its place")) }
        self.systems.push(System { name: name.into(), order, rate, run: Box::new(run), lens: None, off: false, before: vec![], after: vec![], instead: vec![], seconds: 0.0, longest: 0.0, calls: 0 });
        self.systems.sort_by_key(|s| s.order);
        Ok(self)
    }
    fn at(&mut self, name: &str) -> Result<&mut System, String> {
        let names = self.systems.iter().map(|s| s.name.as_str()).collect::<Vec<_>>().join(", ");
        self.systems.iter_mut().find(|s| s.name == name).ok_or_else(|| format!("no subsystem is called {name}; there are {names}"))
    }
    pub fn lens(&mut self, name: &str, lens: Lens) -> Result<(), String> { self.at(name)?.lens = Some(lens); Ok(()) }
    pub fn replace(&mut self, name: &str, run: impl FnMut(&mut World, f64) + 'static) -> Result<(), String> { self.at(name)?.run = Box::new(run); Ok(()) }
    pub fn before(&mut self, name: &str, who: &str, order: i32, run: impl FnMut(&mut World, f64) + 'static) -> Result<(), String> { put(&mut self.at(name)?.before, who, order, Box::new(run)); Ok(()) }
    pub fn after(&mut self, name: &str, who: &str, order: i32, run: impl FnMut(&mut World, f64) + 'static) -> Result<(), String> { put(&mut self.at(name)?.after, who, order, Box::new(run)); Ok(()) }
    pub fn instead(&mut self, name: &str, who: &str, order: i32, run: impl FnMut(&mut World, f64, &mut dyn FnMut(&mut World, f64)) + 'static) -> Result<(), String> { put(&mut self.at(name)?.instead, who, order, Box::new(run)); Ok(()) }
    /// takes away everything one party hung anywhere
    pub fn unhook(&mut self, who: &str) {
        for s in &mut self.systems { s.before.retain(|h| h.who != who); s.after.retain(|h| h.who != who); s.instead.retain(|h| h.who != who) }
    }
    /// takes a subsystem out; false: there was none of that name
    pub fn remove(&mut self, name: &str) -> bool { let n = self.systems.len(); self.systems.retain(|s| s.name != name); n > self.systems.len() }
    pub fn switch(&mut self, name: &str, on: bool) -> Result<(), String> { self.at(name)?.off = !on; Ok(()) }

    /// runs every subsystem of one rate, in order
    pub fn run(&mut self, w: &mut World, rate: Rate, dt: f64) {
        let Registry { systems, batch, now } = self;
        for s in systems.iter_mut().filter(|s| s.rate == rate && !s.off) {
            let from = now();
            for h in &mut s.before { (h.run)(w, dt) }
            if let Some(l) = &s.lens { modules(w, l, Phase::Pre, batch, dt); }
            let (run, lens) = (&mut s.run, &s.lens);
            let mut inner = |w: &mut World, dt: f64| {
                if lens.as_ref().is_some_and(|l| modules(w, l, Phase::Replace, batch, dt)) { return }
                run(w, dt)
            };
            nest(&mut s.instead, w, dt, &mut inner);
            if let Some(l) = &s.lens { modules(w, l, Phase::Post, batch, dt); }
            for h in s.after.iter_mut().rev() { (h.run)(w, dt) }
            let took = now() - from;
            s.seconds += took;
            s.longest = s.longest.max(took);
            s.calls += 1;
        }
    }
    /// the longest ones from here on: a start is slower than what follows
    pub fn forget(&mut self) { for s in &mut self.systems { s.longest = 0.0 } }
    pub fn table(&self) -> Vec<Row> {
        fn who<F>(v: &[Hook<F>]) -> Vec<String> { v.iter().map(|h| h.who.clone()).collect() }
        self.systems.iter().map(|s| Row { name: s.name.clone(), order: s.order, rate: s.rate, before: who(&s.before), instead: who(&s.instead), after: who(&s.after), modules: s.lens.is_some(), seconds: s.seconds, longest: s.longest, calls: s.calls }).collect()
    }
}
fn put<F>(v: &mut Vec<Hook<F>>, who: &str, order: i32, run: F) { v.push(Hook { who: who.into(), order, run }); v.sort_by_key(|h| h.order) }
/// the last hook is the outermost; what it is handed is the rest of them round the subsystem
fn nest(hooks: &mut [Hook<Around>], w: &mut World, dt: f64, inner: &mut dyn FnMut(&mut World, f64)) {
    match hooks.split_last_mut() {
        None => inner(w, dt),
        Some((h, rest)) => (h.run)(w, dt, &mut |w, dt| nest(rest, w, dt, inner)),
    }
}
/// one phase of the WebAssembly side; true if a module did something
fn modules(w: &mut World, l: &Lens, phase: Phase, batch: &mut Batch, dt: f64) -> bool {
    if !w.host.wants(l.sub, phase) { return false }
    batch.begin(l.sub, phase, 1, dt, w.time);
    (l.lay)(w, phase, &mut batch.words[piedmont_core::hooks::HEAD..]);
    // out of the world while it runs: it is handed the batch and nothing else
    let mut host = std::mem::replace(&mut w.host, Box::new(Alone));
    let did = host.hook(l.sub, phase, batch);
    w.host = host;
    if did { (l.take)(w, phase, &batch.words[piedmont_core::hooks::HEAD..]) }
    did
}
