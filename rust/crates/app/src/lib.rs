//! The native game: a window or a picture without one round `piedmont-engine`. A game with Rust of its own is a program
//! of its own: `piedmont::main(|game| ...)` with what it adds hung on `game.registry` (`crates/hover` is one).
pub mod gpu;
pub mod hud;
pub mod options;
pub mod pad;
pub mod scene;
mod shot;
mod window;

/// so that a game of its own needs only this crate
pub use piedmont_engine as engine;
use options::Options;
use piedmont_engine::{registry::Rate, Game, World};
use piedmont_host::modules::{All, Modules};
use std::{collections::VecDeque, process::ExitCode};

/// Reads the command line, makes the game, hands it to `extend`, and plays it.
pub fn main(extend: impl FnOnce(&mut Game) -> Result<(), String>) -> ExitCode {
    let o = match Options::read(std::env::args().skip(1)) { Ok(Some(o)) => o, Ok(None) => { print!("{}", options::HELP); return ExitCode::SUCCESS } Err(e) => { eprintln!("piedmont: {e}"); return ExitCode::from(2) } };
    match play(o, extend) { Ok(()) => ExitCode::SUCCESS, Err(e) => { eprintln!("piedmont: {e}"); ExitCode::FAILURE } }
}
fn play(o: Options, extend: impl FnOnce(&mut Game) -> Result<(), String>) -> Result<(), String> {
    let mut g = Game::new(&o.start)?;
    extend(&mut g)?;
    if !o.modules.is_empty() {
        let mut m = Modules::default();
        for (f, order) in &o.modules {
            let name = f.file_stem().map_or_else(String::new, |n| n.to_string_lossy().into());
            m.add(&name, *order, &std::fs::read(f).map_err(|e| format!("{}: {e}", f.display()))?, FUEL)?;
        }
        g.world.host = Box::new(All::new(m));
    }
    let program = o.program.as_ref().map(|f| piedmont_host::live::attach(&mut g, f, &o.dist, &o.engine)).transpose()?;
    if let Some(s) = &g.world.site { println!("{}: {} pieces of ground, {} roads, {} houses", s.name, s.count(), s.roads.len(), s.buildings.len()) }
    if o.shot.is_some() || o.headless { shot::run(g, &o, program) } else { window::run(g, o) }
}
/// what a module may do in one call, about an instruction each: some milliseconds
const FUEL: u64 = 10_000_000;

/// the last things somebody was told, each for a few seconds
#[derive(Default)]
struct News(VecDeque<(f64, String)>);
impl News {
    fn hear(&mut self, w: &mut World) { for s in w.said.drain(..) { println!("{:7.2} s  {s}", w.time); self.0.push_back((w.time + 6.0, s)) } while self.0.front().is_some_and(|n| n.0 < w.time) { self.0.pop_front(); } }
    fn lines(&self) -> Vec<String> { self.0.iter().map(|n| n.1.clone()).collect() }
}
/// what each subsystem took and who hangs on it
fn table(g: &Game) {
    println!("subsystem        when   calls    ms each   hooks");
    for r in g.registry.table() {
        let when = match r.rate { Rate::Poll => "poll", Rate::Step => "step", Rate::Frame => "frame" };
        let who = [("before", &r.before), ("instead", &r.instead), ("after", &r.after)].iter().filter(|w| !w.1.is_empty()).map(|(k, w)| format!("{k}: {}", w.join(", "))).collect::<Vec<_>>().join("; ");
        println!("{:<16} {when:<5} {:>6}  {:>9.4}   {who}", r.name, r.calls, r.seconds * 1000.0 / r.calls.max(1) as f64);
    }
    for l in g.world.host.report() { println!("{l}") }
}
