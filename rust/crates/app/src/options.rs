//! The command line.
use piedmont_engine::{flights::Choice as Choice0, site::{Budget, MB}, weather::Choice, Start, World};
use piedmont_os::{place, Place};
use piedmont_rays::Knobs;
use piedmont_sound::{sfx::Volumes, Sky};
use piedmont_view::{MOTION, light::{Season, Sun, SEASONS}, Settings};
use std::{cell::RefCell, path::PathBuf, rc::Rc};

pub const HELP: &str = "\
piedmont [map] [options]
  map                 a baked map's directory, such as data/sites/crofton-world, its web address, or its name in --data;
                      none: an empty world, or the one that comes with the program where it is known where maps are.
                      A map that came with the program is there without --data
  --data <where>      a folder or a web address with sites/<name> in it; also $PIEDMONT_DATA, or \"data\" in the settings file,
                      or that file's own folder. The file may have \"map\" too
  --memory <MB>       what the ground may take of the computer's memory (512) ...
  --card <MB>         ... and with all that stands on it of the graphics card's (1536); near by it is always all there
  --vehicle <id>      a vehicle of the library or walk-third, or a vehicle file (drive)
  --handling <id>     stunts, street ... over the vehicle's own
  --at <east,north>   where to begin: the nearest road to it, metres (0,0)
  --to <east,north>   where to go: a mark on the map
  --time <hour or date>  14.5 is half past two by the sun there, today; 2026-10-15T14:00Z is that instant (two in the afternoon)
  --season <name>     winter, spring, summer or autumn (summer)
  --weather <name>    clear, rain, sleet, snow, ice, cloudy, overcast, storm, or simulated: made up from the place's
                      climate, another every day (clear)
  --traffic <n>       cars on the roads (160)
  --flights <what>    the air traffic: off or simulated (in a window it is what the menu says, and off without one)
  --seed <n>          where chance begins (1 without a window, another each time with one)
  --module <file.wasm[:order]>   a WebAssembly module; as often as you like
  --program <file.ts> a TypeScript game
  --dist <dir>        what tools/build-script.mjs made for it (rust/dist)
  --engine v8|quickjs which engine runs it (v8 where the build has it)
  --volume <0 to 1>   how loud all of it is (0.8); --mute for nothing
  --size <w>x<h>      1280x720, and then in a window
  --full, --window    the whole screen (so in an installed game on Windows), or a window; F11, Alt and Enter or the menu change it
  --backend <name>    vulkan, metal or dx12
  --keys <plan>       somebody at the keys, for so many seconds each: W:4,WA:1.5,S:2,-:1 (small letters: g for G)
  --auto <m/s>        nobody at the keys: it keeps to its lane, that fast
  --seconds <n>       stop after that many
  --rays <quality>    light followed by the card's ray tracing: low, medium, high, ultra or still; off for not (off),
                      whatever the settings say. F9 turns it off in the game. It is tried with small pictures first, and
                      turned off by itself where it is too slow.
                      A card that cannot draws as usual, and says so
  --ray <key=value>   one of its settings: rays, bounces, scale, reflections, reach, lights, denoise, gather
without a window:
  --shot <file.png>   play to the end of --keys or --seconds, and draw the last picture
  --look <east,north,up,heading,pitch,fov>  the camera stands there, in metres (+2 up is 2 m over the ground) and degrees, and nothing is written on the picture.
                      As often as you like: the second picture is <file>-2.png
  --film <s>,<n>      play in place of single pictures: the camera goes from the first --look to the last in <s> seconds, <n> pictures to each,
                      or with none is behind who drives by --keys or --auto; and every half second one is written, <file>-f01.png and on
  --panes             all of them (4 at most) side by side in one picture, a view each, and what each costs in time and memory.
                      The map is there as round the first of them, so none should be far from it
  --set <name=value>  one of the tuning panel's numbers, as worn.shows=1.6; as often as you like
  --whole <east,north,points>  the whole map, open there, and so many points of the screen to a metre (0.3)
  --headless          the same, and draw nothing
  --motion full       how much the view widens and trembles at speed: off, low, full (without a window: off)
  --sound <file.wav>  what was heard meanwhile
  --loudness <none|full|normal|night>  how much there is between the quiet and the loud of it
  --pace <legs>       when things are there against their ground, by the clock: each leg is <m/s>:<bearing>, for --seconds, or
                      a jump to <east>:<north>:0; with commas between them
  --hand <ms>         and with one thread for all of it, that long in each picture, as a page has it
  --empty             no map, even where it is known where maps are
keys: W A S D or the arrows, left shift for the handbrake or to run, space to jump, G in and out, Tab the next vehicle of its kind, H or a pad's D-pad up another kind (land, air, water, on foot), B on foot, C camera, F horn, N or a pad's D-pad down the map, L lights, V the free camera, M hides the display, Escape or a pad's Start the menu, F6 the tuning panel, F9 ray tracing off, ` memory and times,
mouse to look round. On foot J K I X fight, T casts. In the air R and F are up and down, Q and E turn, the arrows are the stick, X rolls or loops
";
pub struct Options {
    /** the whole screen */ pub full: bool, /** what a finished package is to show of itself, and the folder for it: `check.rs` */ pub check: Option<(String, PathBuf)>,
    pub start: Start, pub map: Option<String>, pub data: Option<String>, /** where the map's files turned out to be */ pub files: Option<Place>, pub budget: Budget, pub vehicles: Vec<PathBuf>, pub modules: Vec<(PathBuf, i32)>, pub program: Option<PathBuf>, pub dist: PathBuf, pub engine: String, pub size: [u32; 2], pub backend: Option<String>,
    pub keys: Vec<(Vec<&'static str>, f64)>, pub auto: Option<f64>, pub seconds: Option<f64>, pub shot: Option<PathBuf>, pub headless: bool, /** no map, whatever else is known */ pub empty: bool,
    /** what is kept between runs, and with what the command line says instead */ pub kept: Settings, /** how much of what speed does to the view is in pictures and in this window, which of MOTION */ pub motion: Option<usize>, pub volumes: Volumes, /** no sound at all, not even a device */ pub silent: bool, /** where to write what was heard */ pub sound: Option<PathBuf>,
    /// legs to be gone over the map while it is watched what is late: a speed and a bearing, or a place and 0
    pub pace: Vec<Vec<f64>>, pub hand: Option<f64>,
    /// an hour by the sun, or an instant
    pub time: Result<f64, f64>, pub season: usize, pub look: Option<[f64; 6]>, /** its height is over the ground */ pub over: bool, /** all of them, where a picture of each is wanted */ pub looks: Vec<([f64; 6], bool)>, /** what the tuning panel would turn, for a picture */ pub set: Vec<(String, f64)>, /** the ray tracer's settings, which it reads for every picture */ pub rays: Rc<RefCell<Knobs>>,
    /** the air traffic, if that was said */ pub flights: Option<Choice0>,
    /// metres east and north: a mark on the map; and what of the whole map a picture shows
    pub to: Option<[f64; 2]>, pub whole: Option<[f64; 3]>, /** those of `looks` side by side */ pub panes: bool, /** along `looks` in so many seconds, and how many pictures to each */ pub film: Option<[f64; 2]>,
}
const LETTERS: [&str; 26] = ["KeyA", "KeyB", "KeyC", "KeyD", "KeyE", "KeyF", "KeyG", "KeyH", "KeyI", "KeyJ", "KeyK", "KeyL", "KeyM", "KeyN", "KeyO", "KeyP", "KeyQ", "KeyR", "KeyS", "KeyT", "KeyU", "KeyV", "KeyW", "KeyX", "KeyY", "KeyZ"];
fn keys(plan: &str) -> Result<Vec<(Vec<&'static str>, f64)>, String> {
    plan.split(',').map(|p| {
        let (k, s) = p.split_once(':').ok_or_else(|| format!("--keys: \"{p}\" is not keys:seconds"))?;
        let codes = k.chars().filter(|c| *c != '-').map(|c| Ok(match c { 'W' => "KeyW", 'A' => "KeyA", 'S' => "KeyS", 'D' => "KeyD", 'R' => "KeyR", 'H' => "ShiftLeft", 'J' => "Space", 'T' => "Tab", 'a'..='z' => LETTERS[c as usize - 'a' as usize], _ => return Err(format!("--keys knows W A S D R, H for the left shift, J for the space bar, T for Tab and a small letter for its own key, not {c}")) })).collect::<Result<_, _>>()?;
        Ok((codes, s.parse().map_err(|_| format!("--keys: {s} is not a number of seconds"))?))
    }).collect()
}
fn home() -> String { piedmont_view::ours().swap_remove(0).0 }
/// The map nobody named on the command line. The one played last may be gone, with another version of the program: then it is one that came with it.
fn there(name: String, data: Option<&str>) -> String {
    let ours = packed().map(|p| place::maps(&p)).unwrap_or_default();
    if ours.is_empty() || ours.iter().any(|m| m.0 == name) || data.is_some_and(|d| Place::find(&name, Some(d)).is_ok()) { return name }
    if ours.iter().any(|m| m.0 == home()) { home() } else { ours[0].0.clone() }
}
/// milliseconds since 1970 of `2026-10-15T14:00Z` or `2026-10-15`
fn instant(s: &str) -> Option<f64> {
    let (d, t) = s.trim_end_matches('Z').split_once('T').unwrap_or((s, "0:0"));
    let d: Vec<i64> = d.split('-').map(|v| v.parse().ok()).collect::<Option<_>>()?;
    let t: Vec<f64> = t.split(':').map(|v| v.parse().ok()).collect::<Option<_>>()?;
    let [y, m, d] = d[..] else { return None };
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || !(1..=3).contains(&t.len()) { return None }
    // days since 1970, with the year beginning in March
    let (y, m) = if m > 2 { (y, m - 3) } else { (y - 1, m + 9) };
    let days = y * 365 + y.div_euclid(4) - y.div_euclid(100) + y.div_euclid(400) + (153 * m + 2) / 5 + d - 1 - 719_468;
    Some((days as f64 * 24.0 + t[0] + t.get(1).unwrap_or(&0.0) / 60.0 + t.get(2).unwrap_or(&0.0) / 3600.0) * 3_600_000.0)
}
/// beside the program in a game that was packed ($PIEDMONT_PACKED as it was built), and in the source tree while working on it
fn dist() -> PathBuf {
    let beside = beside("dist");
    beside.unwrap_or_else(|| if option_env!("PIEDMONT_PACKED").is_some() { "dist" } else { concat!(env!("CARGO_MANIFEST_DIR"), "/../../dist") }.into())
}
/// something that was packed with the program: next to it, or in a Mac's bundle
fn beside(what: &str) -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    ["", "../Resources"].iter().map(|d| exe.parent().unwrap_or(&exe).join(d).join(what)).find(|d| d.exists())
}
/// how loud the settings have it
pub fn volumes(s: &Settings) -> Volumes { Volumes { range: s.range + 1, all: s.volume, engine: s.engine, effects: s.effects, families: s.families, menus: s.menus, mute: s.mute } }
/// Keeps what was chosen in the menu, beside whatever else the file says.
pub fn keep(s: &Settings) { kept(|v| s.write(v)) }
/// the same for the ray tracer
pub fn keep_rays(k: &Knobs) { kept(|v| { if !v.is_object() { *v = serde_json::json!({}) } v["rays"] = k.write() }) }
/// They are off from the next start on, and all else about them stays
pub fn rays_off() { kept(|v| if v["rays"].is_object() { v["rays"]["on"] = false.into() }) }
fn kept(write: impl FnOnce(&mut serde_json::Value)) {
    let f = place::settings();
    let mut v = std::fs::read_to_string(&f).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    write(&mut v);
    let done = f.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|()| std::fs::write(&f, format!("{v:#}\n")));
    if let Err(e) = done { eprintln!("piedmont: the settings are not kept: {}: {e}", f.display()) }
}
/// the clips of the sound bank: packed with the program, or the web game's own
pub fn sounds() -> PathBuf { beside("sounds").unwrap_or_else(|| if option_env!("PIEDMONT_PACKED").is_some() { "sounds" } else { concat!(env!("CARGO_MANIFEST_DIR"), "/../../../apps/game/public/sounds") }.into()) }
/// the folder with the maps that came with the program, as `--data` would say it
pub fn packed() -> Option<String> { beside("sites").and_then(|d| Some(d.parent()?.to_string_lossy().into())) }
/// is this the program in a Mac's Piedmont.app, or one that was packed for Windows or Linux?
pub fn bundled() -> bool { (cfg!(windows) || cfg!(target_os = "linux")) && option_env!("PIEDMONT_PACKED").is_some() || std::env::current_exe().is_ok_and(|p| p.parent().is_some_and(|d| d.ends_with("Contents/MacOS"))) }
impl Options {
    /// none: only help was asked for
    pub fn read(args: impl Iterator<Item = String>) -> Result<Option<Options>, String> {
        let mut o = Options { check: None, kept: Settings::default(), motion: None, volumes: Volumes::default(), silent: false, sound: None, start: Start::default(), map: None, data: None, files: None, budget: Budget { here: 512 * MB, card: 1536 * MB }, vehicles: vec![], modules: vec![], program: None, dist: dist(), engine: if cfg!(feature = "v8") { "v8" } else { "quickjs" }.into(), size: [1280, 720], full: cfg!(windows) && bundled(), backend: None, keys: vec![], auto: None, seconds: None, shot: None, headless: false, empty: false, pace: vec![], hand: None, time: Ok(14.0), season: 2, look: None, over: false, looks: vec![], set: vec![], rays: Default::default(), to: None, whole: None, panes: false, film: None, flights: None };
        let kept: serde_json::Value = std::fs::read_to_string(place::settings()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        // (a run without a window is the same every time, whatever somebody chose in the menu)
        let args: Vec<String> = args.collect();
        if !args.iter().any(|a| matches!(a.as_str(), "--shot" | "--headless" | "--sound")) {
            let k = Settings::read(&kept);
            (o.start.vehicle, o.start.weather, o.season) = (k.vehicle.clone(), k.weather, k.season);
            if let Some(h) = k.hour { o.time = Ok(h) }
            o.volumes = volumes(&k);
            if let Some(f) = k.full { o.full = f }
            *o.rays.borrow_mut() = Knobs::read(&kept["rays"]);
        }
        let mut a = args.into_iter();
        let mut seed = None;
        while let Some(k) = a.next() {
            let mut v = || a.next().ok_or_else(|| format!("{k} wants something after it"));
            let num = |s: String| s.parse::<f64>().ok().filter(|n| n.is_finite()).ok_or_else(|| format!("{s} is not a number"));
            match k.as_str() {
                "-h" | "--help" => return Ok(None),
                "--vehicle" => { let id = v()?; if id.ends_with(".json") { o.vehicles.push(id.into()) } else { o.start.vehicle = id } }
                "--handling" => o.start.handling = Some(v()?),
                "--at" => { let s = v()?; let (x, y) = s.split_once(',').ok_or("--at wants east,north")?; o.start.at = Some([num(x.into())?, -num(y.into())?]) }
                "--to" => { let s = v()?; let (x, y) = s.split_once(',').ok_or("--to wants east,north")?; o.to = Some([num(x.into())?, num(y.into())?]) }
                "--whole" => o.whole = Some(v()?.split(',').map(|v| num(v.into())).collect::<Result<Vec<_>, _>>()?.try_into().map_err(|_| "--whole wants three numbers")?),
                "--panes" => o.panes = true,
                "--film" => { let s = v()?; let (t, n) = s.split_once(',').ok_or("--film wants seconds,pictures")?; o.film = Some([num(t.into())?.clamp(0.5, 600.0), num(n.into())?.clamp(2.0, 120.0)]) }
                "--seed" => seed = Some(num(v()?)? as u32),
                "--time" => { let s = v()?; o.time = match s.parse() { Ok(h) => Ok(h), Err(_) => Err(instant(&s).ok_or_else(|| format!("--time: {s} is neither an hour nor a date as 2026-10-15T14:00Z"))?) } }
                "--look" => { let s = v()?; o.over = s.split(',').nth(2).is_some_and(|h| h.starts_with('+')); let n = s.split(',').map(|v| num(v.into())).collect::<Result<Vec<_>, _>>()?; o.look = Some(n.try_into().map_err(|_| "--look wants six numbers")?); o.looks.extend(o.look.map(|l| (l, o.over))) }
                "--set" => { let s = v()?; let (k, n) = s.split_once('=').ok_or("--set wants name=value")?; o.set.push((k.into(), num(n.into())?)) }
                "--rays" => { let s = v()?; let mut r = o.rays.borrow_mut(); r.on = s != "off"; if r.on { r.preset(&s)? } }
                "--ray" => o.rays.borrow_mut().say(&v()?)?,
                "--season" => { let s = v()?; o.season = SEASONS.iter().position(|x| x.0 == s).ok_or_else(|| format!("no season is called {s}"))? }
                "--weather" => { let s = v()?; o.start.weather = Choice::named(&s).ok_or_else(|| format!("no weather is called {s}"))? }
                "--traffic" => o.start.traffic = num(v()?)? as usize,
                "--flights" => { let s = v()?; o.flights = Some(Choice0::named(&s).ok_or_else(|| format!("--flights: off or simulated, not {s}"))?) }
                "--data" => o.data = Some(v()?),
                "--memory" => o.budget.here = num(v()?)?.max(0.0) as u64 * MB,
                "--card" => o.budget.card = num(v()?)?.max(0.0) as u64 * MB,
                // (an old Finder gives this to what it opens)
                _ if k.starts_with("-psn_") => {}
                "--module" => { let s = v()?; let (f, n) = s.rsplit_once(':').and_then(|(f, n)| Some((f.to_string(), n.parse().ok()?))).unwrap_or((s, 0)); o.modules.push((f.into(), n)) }
                "--program" => o.program = Some(v()?.into()),
                "--dist" => o.dist = v()?.into(),
                "--engine" => o.engine = v()?,
                "--full" => o.full = true,
                "--window" => o.full = false,
                "--size" => { o.full = false; let s = v()?; let (w, h) = s.split_once('x').ok_or("--size wants 1280x720")?; o.size = [(num(w.into())? as u32).clamp(16, 16384), (num(h.into())? as u32).clamp(16, 16384)] }
                "--backend" => o.backend = Some(v()?),
                "--keys" => o.keys = keys(&v()?)?,
                "--auto" => o.auto = Some(num(v()?)?),
                "--seconds" => o.seconds = Some(num(v()?)?),
                "--loudness" => { let k = v()?; o.volumes.range = ["none", "full", "normal", "night"].iter().position(|n| *n == k).ok_or_else(|| format!("--loudness {k}: one of none, full, normal, night"))? }
                "--volume" => o.volumes.all = num(v()?)?.clamp(0.0, 1.0),
                "--mute" => o.silent = true,
                "--motion" => { let s = v()?; o.motion = Some(MOTION.iter().position(|m| m.0 == s).ok_or_else(|| format!("--motion is off, low or full, not {s}"))?) }
                "--sound" => { o.sound = Some(v()?.into()); o.headless = true }
                "--shot" => o.shot = Some(v()?.into()),
                "--pace" => { o.pace = v()?.split(',').map(|l| l.split(':').map(|n| num(n.into())).collect::<Result<Vec<_>, _>>()).collect::<Result<_, _>>()?; if o.pace.iter().any(|l| !(2..=3).contains(&l.len())) { return Err("--pace wants <m/s>:<bearing> or <east>:<north>:0".into()) } o.headless = true }
                "--hand" => o.hand = Some(num(v()?)?),
                "--empty" => o.empty = true,
                // (not in the help: it is for tools/check-package.sh)
                "--check" => { o.check = Some((v()?, v()?.into())); (o.silent, o.full) = (true, false) }
                "--headless" => o.headless = true,
                _ if k.starts_with('-') => return Err(format!("no option {k}; --help lists them")),
                _ => o.map = Some(k.into()),
            }
        }
        let set = |k: &str| kept[k].as_str().filter(|s| !s.is_empty()).map(String::from);
        o.data = o.data.or_else(|| std::env::var("PIEDMONT_DATA").ok().filter(|d| !d.is_empty())).or_else(|| set("data")).or_else(|| place::settings().parent().filter(|d| d.join("sites").is_dir()).map(|d| d.to_string_lossy().into())).or_else(|| option_env!("PIEDMONT_DATA_URL").filter(|d| !d.is_empty()).map(String::from));
        if o.map.is_none() && !o.empty { o.map = if o.data.is_some() || bundled() || packed().is_some() { Some(there(set("map").unwrap_or_else(home), o.data.as_deref())) } else { None } }
        let now = || std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |t| t.subsec_nanos());
        o.start.seed = seed.unwrap_or_else(|| if o.headless || o.shot.is_some() { 1 } else { now() });
        // a file is meant by its id from here on, the last one if there are more
        for f in &o.vehicles {
            let t = std::fs::read_to_string(f).map_err(|e| format!("{}: {e}", f.display()))?;
            o.start.vehicle = serde_json::from_str::<serde_json::Value>(&t).ok().and_then(|d| d["id"].as_str().map(String::from)).ok_or_else(|| format!("{} is not a vehicle file", f.display()))?;
            o.start.vehicles.push(t);
        }
        o.kept = Settings { map: o.map.clone(), vehicle: o.start.vehicle.clone(), weather: o.start.weather, hour: o.time.ok(), season: o.season, volume: o.volumes.all, engine: o.volumes.engine, effects: o.volumes.effects, full: Settings::read(&kept).full, flights: o.flights.map_or(Settings::read(&kept).flights, |f| f != Choice0::Off), motion: o.motion.or(Settings::read(&kept).motion), ..Settings::read(&kept) };
        // (what the command line says of the time goes before what the menu kept)
        if std::env::args().any(|a| a == "--time") { (o.kept.clock, o.kept.day) = (false, None) }
        Ok(Some(o))
    }
    /// when it is, on a map that many degrees east. A run without a window has the same day every time, 15 October 2026.
    pub fn date(&self, east: f64) -> f64 {
        let today = || std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |t| t.as_secs() as i64 / 86_400);
        match self.time { Ok(hour) => piedmont_engine::by_the_sun(if self.headless || self.shot.is_some() { 20_741 } else { today() }, hour, east), Err(date) => date }
    }
    /// the season as it is on the world's day
    pub fn grown(&self, w: &World) -> Season { Season::on(self.season, w.date, w.whereabouts()) }
    pub fn sun(&self, w: &World) -> Sun { Sun::of(self.grown(w)) }
    /// what a sound has to know of the hour
    pub fn sky(&self, w: &World) -> Sky { let at = w.site.as_ref().map_or([-76.7, 39.0], |s| s.place); Sky::at(w.date, at, piedmont_view::light::sun::sun(w.date, at[1], at[0]).0, self.grown(w).day) }
    /// which keys are down at a time of the plan; none once it is over
    pub fn held(&self, t: f64) -> Option<&[&'static str]> { let mut end = 0.0; self.keys.iter().find(|k| { end += k.1; t < end }).map(|k| k.0.as_slice()) }
    /// when to stop, if that was said
    pub fn end(&self) -> Option<f64> { self.seconds.or((!self.keys.is_empty()).then(|| self.keys.iter().map(|k| k.1).sum())) }
}
/// holds the plan's keys and lets go of the rest, or steers down the lane
pub fn press(o: &Options, w: &mut World, t: f64) {
    if let Some(v) = o.auto { w.cruise(v, 1.0 / 60.0) }
    let i = &mut w.input;
    if o.keys.is_empty() { return }
    let now = o.held(t).unwrap_or(&[]);
    for k in LETTERS.iter().chain(&["ShiftLeft", "Space", "Tab"]) { if now.contains(k) { i.press(k) } else { i.release(k) } }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn read(s: &str) -> Result<Option<Options>, String> { Options::read(s.split(' ').map(String::from)) }
    #[test]
    fn a_plan_of_keys() {
        let o = read("map --keys W:2,WA:1,-:1 --at 10,20 --module a.wasm:3 --module b.wasm --headless").unwrap().unwrap();
        assert_eq!((o.held(0.0), o.held(2.5), o.held(3.5), o.held(9.0)), (Some(&["KeyW"][..]), Some(&["KeyW", "KeyA"][..]), Some(&[][..]), None));
        assert_eq!((o.end(), o.start.at), (Some(4.0), Some([10.0, -20.0])));
        assert_eq!((o.start.seed, read("--seed 7").unwrap().unwrap().start.seed), (1, 7));
        assert_eq!(o.modules, [("a.wasm".into(), 3), ("b.wasm".into(), 0)]);
    }
    #[test]
    fn a_wrong_line_says_so() {
        assert!(read("--nothing").err().unwrap().contains("--help"));
        assert!(read("--keys Q:1").err().unwrap().contains("not Q"));
        assert!(read("--rays best").is_err() && read("--ray bounces").is_err());
        assert!(!read("map").unwrap().unwrap().rays.borrow().on && read("map --headless --rays high --ray bounces=5").unwrap().unwrap().rays.borrow().get("bounces") == 5.0);
        assert!(read("--at here").is_err() && read("--size").is_err());
    }
}
