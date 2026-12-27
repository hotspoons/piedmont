//! Where somebody else's code may come between: one mechanism for every subsystem.
//!
//! A subsystem is a row of `SUBSYSTEMS`: a number, a name, and columns. Once a step the core lays out what the
//! subsystem is about to work on, or has worked out, as a `Batch`: a small head and a column of doubles for each
//! quantity, one number a thing. A host hands that to whoever has asked for it:
//!
//!   PRE      before the core's own work: may change the columns marked for it, which are what goes in
//!   REPLACE  instead of it: fills in the columns marked for it, which are what comes out
//!   POST     after it: may change them
//!
//! So a hook costs one call a step and not one a car. The core takes back only the columns marked for that phase,
//! and only when every number in them is one: a module that fails, or answers nonsense, has not happened.
//!
//! The core knows nothing of WebAssembly here. `Host` is wasmtime in the native host and a few lines of
//! JavaScript in a page; both speak the module's side of the bargain, `docs/dev/specs/PLAN-RUST-ENGINE.md` §6.

/// goes up when the head or the meaning of a column changes; new columns go at the end and do not count
pub const ABI: u32 = 1;
/// words before the first column: abi, subsystem, phase, count, columns, dt, time, 0
pub const HEAD: usize = 8;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum Phase { Pre = 0, Replace = 1, Post = 2 }
impl Phase { pub const ALL: [Phase; 3] = [Phase::Pre, Phase::Replace, Phase::Post]; }

/// a column: its name, what it is, and the phases it is taken back from
pub struct Column(pub &'static str, pub &'static str, pub &'static [Phase]);
pub struct Subsystem { pub id: u32, pub name: &'static str, pub columns: &'static [Column] }

pub const TRAFFIC_DECIDE: u32 = 1;
pub static SUBSYSTEMS: &[Subsystem] = &[Subsystem {
    id: TRAFFIC_DECIDE, name: "traffic.decide",
    columns: &[
        Column("id", "the car", &[]),
        Column("x", "metres east", &[]),
        Column("y", "metres north", &[]),
        Column("yaw", "radians from east, anticlockwise", &[]),
        Column("v", "m/s", &[]),
        Column("pace", "how fast it goes for what is allowed, 1 for the driver's own habit", &[Phase::Pre]),
        Column("a", "the hardest it pulls away, m/s²", &[]),
        Column("limit", "what is allowed here, m/s", &[]),
        Column("gap", "metres to whoever is ahead, 1e9 for nobody (REPLACE: now; else as of the last step)", &[]),
        Column("lead", "how fast they go, m/s", &[]),
        Column("line", "metres to its stop line, 1e9 for none (REPLACE only)", &[]),
        Column("light", "the light there: 0 green, 1 amber, 2 red (REPLACE only)", &[]),
        Column("acc", "what it does about it all, m/s²", &[Phase::Replace, Phase::Post]),
    ],
}];
pub fn subsystem(id: u32) -> &'static Subsystem { SUBSYSTEMS.iter().find(|s| s.id == id).expect("a subsystem in the table") }

#[derive(Default)]
pub struct Batch { pub words: Vec<f64>, count: usize }
impl Batch {
    pub fn begin(&mut self, sub: u32, phase: Phase, count: usize, dt: f64, time: f64) {
        let columns = subsystem(sub).columns.len();
        self.words.clear();
        self.words.extend([f64::from(ABI), f64::from(sub), f64::from(phase as u32), count as f64, columns as f64, dt, time, 0.0]);
        self.words.resize(HEAD + columns * count, 0.0);
        self.count = count;
    }
    pub fn column(&mut self, i: usize) -> &mut [f64] { let at = HEAD + i * self.count; &mut self.words[at..at + self.count] }
    pub fn count(&self) -> usize { self.count }
}
/// Copies what a module may have changed out of its copy of a batch. False, and nothing changed, if it is not all numbers.
pub fn take_back(sub: u32, phase: Phase, theirs: &[f64], ours: &mut Batch) -> bool {
    if theirs.len() != ours.words.len() { return false }
    let n = ours.count;
    let mine = || subsystem(sub).columns.iter().enumerate().filter(|(_, c)| c.2.contains(&phase)).map(|(i, _)| HEAD + i * n..HEAD + (i + 1) * n);
    if !mine().all(|r| theirs[r].iter().all(|v| v.is_finite())) { return false }
    for r in mine() { ours.words[r.clone()].copy_from_slice(&theirs[r]) }
    true
}

/// Whoever runs the modules and the scripts.
pub trait Host {
    fn wants(&self, sub: u32, phase: Phase) -> bool;
    /// May change the columns marked for the phase. False: nobody did anything, go on as if there were no hook.
    fn hook(&mut self, sub: u32, phase: Phase, batch: &mut Batch) -> bool;
    /// A script's own say for things of one kind: `which` are their numbers, `out` is what the core decided and may be
    /// changed. False: leave them.
    fn each(&mut self, sub: u32, kind: u32, which: &[u32], out: &mut [f64]) -> bool;
}
/// nobody
pub struct Alone;
impl Host for Alone {
    fn wants(&self, _: u32, _: Phase) -> bool { false }
    fn hook(&mut self, _: u32, _: Phase, _: &mut Batch) -> bool { false }
    fn each(&mut self, _: u32, _: u32, _: &[u32], _: &mut [f64]) -> bool { false }
}
