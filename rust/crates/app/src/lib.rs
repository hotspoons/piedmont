//! The native game: a window or a picture without one round `piedmont-engine`. A game with Rust of its own is a program
//! of its own: `piedmont::main(|game| ...)` with what it adds hung on `game.registry` (`crates/hover` is one).
pub mod gpu;
pub mod options;
pub mod pad;
mod shot;
mod window;

/// so that a game of its own needs only this crate
pub use piedmont_engine as engine;
use options::Options;
use piedmont_engine::{files::Nobody, registry::Rate, Game, World};
use piedmont_host::modules::{All, Modules};
use piedmont_os::{place, Disk, Place};
use piedmont_view::{Dress, News};
use std::process::ExitCode;

/// Reads the command line, makes the game, hands it to `extend`, and plays it.
pub fn main(extend: impl FnOnce(&mut Game) -> Result<(), String>) -> ExitCode {
    let o = match Options::read(std::env::args().skip(1)) { Ok(Some(o)) => o, Ok(None) => { print!("{}", options::HELP); return ExitCode::SUCCESS } Err(e) => { eprintln!("piedmont: {e}"); return ExitCode::from(2) } };
    match play(o, extend) { Ok(()) => ExitCode::SUCCESS, Err(e) => { eprintln!("piedmont: {e}"); tell(&e); ExitCode::FAILURE } }
}
fn play(mut o: Options, extend: impl FnOnce(&mut Game) -> Result<(), String>) -> Result<(), String> {
    let (mut site, files) = match &o.map {
        Some(m) => { let (s, f) = piedmont_os::map(&Place::find(m, o.data.as_deref())?)?; (Some(s), Some(f)) }
        None => (None, None),
    };
    if let Some(s) = &mut site { s.allow(o.budget) }
    o.files = files;
    place::tidy(place::KEEP);
    let start = piedmont_engine::Start { date: Some(o.date(site.as_ref().map_or(-76.7, |s| s.place[0]))), ..o.start.clone() };
    let mut g = Game::new(start, site)?;
    g.registry.now = piedmont_os::now;
    g.ready(true)?;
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
/// A program that was opened from a Mac's Finder has no terminal to say on what is wrong: there it asks for a box.
fn tell(e: &str) {
    use std::io::IsTerminal;
    if !cfg!(target_os = "macos") || std::io::stderr().is_terminal() || !options::bundled() { return }
    // (the words are an argument of the script and not a part of it)
    let _ = std::process::Command::new("/usr/bin/osascript").args(["-e", "on run a", "-e", "display dialog (item 1 of a) with title \"Piedmont\" buttons {\"OK\"} default button 1", "-e", "end run", "--", e]).status();
}
/// what a module may do in one call, about an instruction each: some milliseconds
const FUEL: u64 = 10_000_000;

/// what dresses the map for the renderer, with threads of its own
fn dress(o: &Options) -> Dress { Dress::new(match &o.files { Some(f) => Box::new(Disk::new(f, "scene")), None => Box::new(Nobody) }) }
/// what somebody was told, on the terminal too
fn hear(n: &mut News, w: &mut World) { for s in n.hear(w) { println!("{:7.2} s  {s}", w.time) } }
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
