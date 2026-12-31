//! The native game: a window or a picture without one round `piedmont-engine`. A game with Rust of its own is a program
//! of its own: `piedmont::main(|game| ...)` with what it adds hung on `game.registry` (`crates/hover` is one).
pub mod gpu;
mod log;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(windows)]
mod win;
pub mod options;
pub mod pad;
mod pace;
mod shot;
mod window;

/// so that a game of its own needs only this crate
pub use piedmont_engine as engine;
pub use piedmont_engine::make;
use options::Options;
use piedmont_engine::{files::Nobody, registry::Rate, site::Site, Game, World};
use piedmont_host::{live::Program, modules::{All, Modules}};
use piedmont_os::{place, Disk, Place};
use piedmont_view::{Atlas, Dress, News};
use std::{cell::RefCell, process::ExitCode, rc::Rc};

/// (so that the picture can say what is held)
#[global_allocator]
static ALL: piedmont_engine::held::Counted = piedmont_engine::held::Counted;

/// what a game adds to the engine; asked again when another map is opened
type Extend<'a> = &'a dyn Fn(&mut Game) -> Result<(), String>;
type Live = Option<Rc<RefCell<Program>>>;

/// Reads the command line, makes the game, hands it to `extend`, and plays it.
pub fn main(extend: impl Fn(&mut Game) -> Result<(), String>) -> ExitCode {
    #[cfg(windows)]
    win::terminal();
    let o = match Options::read(std::env::args().skip(1)) { Ok(Some(o)) => o, Ok(None) => { print!("{}", options::HELP); return ExitCode::SUCCESS } Err(e) => { eprintln!("piedmont: {e}"); return ExitCode::from(2) } };
    log::begin();
    match play(o, &extend) { Ok(()) => ExitCode::SUCCESS, Err(e) => { eprintln!("piedmont: {e}"); log::tell(&e); ExitCode::FAILURE } }
}
fn play(mut o: Options, extend: Extend) -> Result<(), String> {
    place::tidy(place::KEEP);
    if o.pace.is_empty() && o.shot.is_none() && !o.headless { return window::run(o, extend) }
    let (g, program) = begin(&mut o, extend)?;
    if o.pace.is_empty() { shot::run(g, &o, program) } else { pace::run(g, &o) }
}
/// The map that is asked for, or the one of that name that came with the program where the other cannot be had.
fn map(m: &str, data: Option<&str>) -> Result<(Site, Place), String> {
    Place::find(m, data).and_then(|p| piedmont_os::map(&p)).or_else(|e| {
        let ours = options::packed().filter(|p| place::maps(p).iter().any(|n| n.0 == m)).ok_or_else(|| e.clone())?;
        // (without --data nobody asked for another)
        if data.is_some() { eprintln!("piedmont: {e}; the {m} that came with the program is used") }
        piedmont_os::map(&Place::find(m, Some(&ours))?)
    })
}
/// a game on the map `o` names, with all that is added to it
fn begin(o: &mut Options, extend: Extend) -> Result<(Game, Live), String> { let mut g = opened(o)?; let p = filled(&mut g, o, extend)?; Ok((g, p)) }
/// the same without anybody in it: its ground is still to come (`Game::coming`)
fn opened(o: &mut Options) -> Result<Game, String> {
    let (mut site, files) = match &o.map { Some(m) => { let (s, f) = map(m, o.data.as_deref())?; (Some(s), Some(f)) } None => (None, None) };
    if let Some(s) = &mut site { s.allow(o.budget) }
    o.files = files;
    let start = piedmont_engine::Start { date: Some(o.date(site.as_ref().map_or(-76.7, |s| s.place[0]))), ..o.start.clone() };
    let mut g = Game::new(start, site)?;
    g.registry.now = piedmont_os::now;
    // (a window's menu goes on from here; a picture has it only if it was asked for)
    if let Some(m) = o.motion { g.world.camera.felt.much = piedmont_view::MOTION[m].1 }
    Ok(g)
}
/// and the rest of it, which waits for the ground
fn filled(g: &mut Game, o: &Options, extend: Extend) -> Result<Live, String> {
    g.ready(true)?;
    extend(g)?;
    if !o.modules.is_empty() {
        let mut m = Modules::default();
        for (f, order) in &o.modules {
            let name = f.file_stem().map_or_else(String::new, |n| n.to_string_lossy().into());
            m.add(&name, *order, &std::fs::read(f).map_err(|e| format!("{}: {e}", f.display()))?, FUEL)?;
        }
        g.world.host = Box::new(All::new(m));
    }
    let program = o.program.as_ref().map(|f| piedmont_host::live::attach(g, f, &o.dist, &o.engine)).transpose()?;
    if let (Some(s), Some(f)) = (&g.world.site, &o.files) { println!("{}: {} pieces of ground, {} roads, {} houses, from {f}", s.name, s.count(), s.roads.len(), s.buildings.len()) }
    Ok(program)
}
/// what a module may do in one call, about an instruction each: some milliseconds
const FUEL: u64 = 10_000_000;

/// what dresses the map for the renderer, with threads of its own
fn dress(o: &Options, g: &Game) -> Dress { Dress::new(match &o.files { Some(f) => Box::new(Disk::new(f, "scene")), None => Box::new(Nobody) }, o.grown(&g.world).day, 1).with(&g.world.makers) }
/// and the map one looks at, with one more
fn atlas(o: &Options) -> Atlas { let mut a = Atlas::new(match &o.files { Some(f) => Box::new(Disk::new(f, "map")), None => Box::new(Nobody) }); a.goal = o.to; a }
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
