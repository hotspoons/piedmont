//! The command line.
use piedmont_engine::{car::{turn, Controls}, Start, World};
use std::path::PathBuf;

pub const HELP: &str = "\
piedmont [map] [options]
  map                 a baked map's directory, such as data/sites/crofton-md; none: an empty world
  --vehicle <id>      a vehicle of the library or walk-third, or a vehicle file (drive)
  --handling <id>     stunts, street ... over the vehicle's own
  --at <east,north>   where to begin: the nearest road to it, metres (0,0)
  --traffic <n>       cars on the roads (160)
  --seed <n>          where chance begins (1 without a window, another each time with one)
  --module <file.wasm[:order]>   a WebAssembly module; as often as you like
  --program <file.ts> a TypeScript game
  --dist <dir>        what tools/build-script.mjs made for it (rust/dist)
  --engine v8|quickjs which engine runs it (v8)
  --size <w>x<h>      1280x720
  --backend <name>    vulkan, metal or dx12
  --keys <plan>       somebody at the keys, for so many seconds each: W:4,WA:1.5,S:2,-:1 (small letters: g for G)
  --auto <m/s>        nobody at the keys: it keeps to its lane, that fast
  --seconds <n>       stop after that many
without a window:
  --shot <file.png>   play to the end of --keys or --seconds, and draw the last picture
  --headless          the same, and draw nothing
keys: W A S D or the arrows, left shift for the handbrake or to run, space to jump, G in and out, Tab the next vehicle, B on foot, C camera, Escape pause,
mouse to look round. On foot J K I X fight, T casts. In the air R and F are up and down, Q and E turn, the arrows are the stick, X rolls or loops
";
pub struct Options {
    pub start: Start, pub map: Option<PathBuf>, pub vehicles: Vec<PathBuf>, pub modules: Vec<(PathBuf, i32)>, pub program: Option<PathBuf>, pub dist: PathBuf, pub engine: String, pub size: [u32; 2], pub backend: Option<String>,
    pub keys: Vec<(Vec<&'static str>, f64)>, pub auto: Option<f64>, pub seconds: Option<f64>, pub shot: Option<PathBuf>, pub headless: bool,
}
const LETTERS: [&str; 26] = ["KeyA", "KeyB", "KeyC", "KeyD", "KeyE", "KeyF", "KeyG", "KeyH", "KeyI", "KeyJ", "KeyK", "KeyL", "KeyM", "KeyN", "KeyO", "KeyP", "KeyQ", "KeyR", "KeyS", "KeyT", "KeyU", "KeyV", "KeyW", "KeyX", "KeyY", "KeyZ"];
fn keys(plan: &str) -> Result<Vec<(Vec<&'static str>, f64)>, String> {
    plan.split(',').map(|p| {
        let (k, s) = p.split_once(':').ok_or_else(|| format!("--keys: \"{p}\" is not keys:seconds"))?;
        let codes = k.chars().filter(|c| *c != '-').map(|c| Ok(match c { 'W' => "KeyW", 'A' => "KeyA", 'S' => "KeyS", 'D' => "KeyD", 'R' => "KeyR", 'H' => "ShiftLeft", 'J' => "Space", 'a'..='z' => LETTERS[c as usize - 'a' as usize], _ => return Err(format!("--keys knows W A S D R, H for the left shift, J for the space bar and a small letter for its own key, not {c}")) })).collect::<Result<_, _>>()?;
        Ok((codes, s.parse().map_err(|_| format!("--keys: {s} is not a number of seconds"))?))
    }).collect()
}
/// beside the program in a game that was packed, and in the source tree while working on it
fn dist() -> PathBuf {
    let beside = std::env::current_exe().ok().and_then(|p| Some(p.parent()?.join("dist")));
    beside.filter(|d| d.exists()).unwrap_or_else(|| concat!(env!("CARGO_MANIFEST_DIR"), "/../../dist").into())
}
impl Options {
    /// none: only help was asked for
    pub fn read(args: impl Iterator<Item = String>) -> Result<Option<Options>, String> {
        let mut o = Options { start: Start::default(), map: None, vehicles: vec![], modules: vec![], program: None, dist: dist(), engine: "v8".into(), size: [1280, 720], backend: None, keys: vec![], auto: None, seconds: None, shot: None, headless: false };
        let mut a = args;
        let mut seed = None;
        while let Some(k) = a.next() {
            let mut v = || a.next().ok_or_else(|| format!("{k} wants something after it"));
            let num = |s: String| s.parse::<f64>().ok().filter(|n| n.is_finite()).ok_or_else(|| format!("{s} is not a number"));
            match k.as_str() {
                "-h" | "--help" => return Ok(None),
                "--vehicle" => { let id = v()?; if id.ends_with(".json") { o.vehicles.push(id.into()) } else { o.start.vehicle = id } }
                "--handling" => o.start.handling = Some(v()?),
                "--at" => { let s = v()?; let (x, y) = s.split_once(',').ok_or("--at wants east,north")?; o.start.at = Some([num(x.into())?, -num(y.into())?]) }
                "--seed" => seed = Some(num(v()?)? as u32),
                "--traffic" => o.start.traffic = num(v()?)? as usize,
                "--module" => { let s = v()?; let (f, n) = s.rsplit_once(':').and_then(|(f, n)| Some((f.to_string(), n.parse().ok()?))).unwrap_or((s, 0)); o.modules.push((f.into(), n)) }
                "--program" => o.program = Some(v()?.into()),
                "--dist" => o.dist = v()?.into(),
                "--engine" => o.engine = v()?,
                "--size" => { let s = v()?; let (w, h) = s.split_once('x').ok_or("--size wants 1280x720")?; o.size = [(num(w.into())? as u32).clamp(16, 16384), (num(h.into())? as u32).clamp(16, 16384)] }
                "--backend" => o.backend = Some(v()?),
                "--keys" => o.keys = keys(&v()?)?,
                "--auto" => o.auto = Some(num(v()?)?),
                "--seconds" => o.seconds = Some(num(v()?)?),
                "--shot" => o.shot = Some(v()?.into()),
                "--headless" => o.headless = true,
                _ if k.starts_with('-') => return Err(format!("no option {k}; --help lists them")),
                _ => o.map = Some(k.into()),
            }
        }
        let now = || std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |t| t.subsec_nanos());
        o.start.seed = seed.unwrap_or_else(|| if o.headless || o.shot.is_some() { 1 } else { now() });
        // a file is meant by its id from here on, the last one if there are more
        for f in &o.vehicles {
            let t = std::fs::read_to_string(f).map_err(|e| format!("{}: {e}", f.display()))?;
            o.start.vehicle = serde_json::from_str::<serde_json::Value>(&t).ok().and_then(|d| d["id"].as_str().map(String::from)).ok_or_else(|| format!("{} is not a vehicle file", f.display()))?;
            o.start.vehicles.push(t);
        }
        Ok(Some(o))
    }
    /// which keys are down at a time of the plan; none once it is over
    pub fn held(&self, t: f64) -> Option<&[&'static str]> { let mut end = 0.0; self.keys.iter().find(|k| { end += k.1; t < end }).map(|k| k.0.as_slice()) }
    /// when to stop, if that was said
    pub fn end(&self) -> Option<f64> { self.seconds.or((!self.keys.is_empty()).then(|| self.keys.iter().map(|k| k.1).sum())) }
}
/// holds the plan's keys and lets go of the rest, or steers down the lane
pub fn press(o: &Options, w: &mut World, t: f64) {
    if let Some(v) = o.auto { w.hands = Some(lane(w, v)) }
    let i = &mut w.input;
    if o.keys.is_empty() { return }
    let now = o.held(t).unwrap_or(&[]);
    for k in LETTERS.iter().chain(&["ShiftLeft", "Space"]) { if now.contains(k) { i.press(k) } else { i.release(k) } }
}
/// a driver who looks a little way ahead and steers for the lane there
fn lane(w: &World, fast: f64) -> Controls {
    let (Some(s), Some(c)) = (&w.site, &w.car) else { return Controls::default() };
    let (p, q) = c.pose(&w.physics);
    let f = turn(q, [1.0, 0.0, 0.0]);
    let far = 7.0 + c.state.speed.abs() * 0.6;
    let Some((r, _, mid, dir)) = s.road_at(p[0] + f[0] * far, p[2] + f[2] * far, 40.0) else { return Controls { brake: 0.5, ..Default::default() } };
    let (way, off) = (if dir[0] * f[0] + dir[1] * f[2] < 0.0 { -1.0 } else { 1.0 }, s.roads[r].half / 2.0);
    let (dx, dz) = (mid[0] - dir[1] * way * off - p[0], mid[1] + dir[0] * way * off - p[2]);
    let by = (f[0] * dz - f[2] * dx).atan2(f[0] * dx + f[2] * dz);
    let want = fast * (1.0 - by.abs() * 1.2).max(0.3);
    let over = c.state.speed - want;
    Controls { throttle: (-over * 0.25).clamp(0.0, 0.7), brake: ((over - 1.0) * 0.2).clamp(0.0, 1.0), steer: (by * 2.2).clamp(-1.0, 1.0), ..Default::default() }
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
        assert!(read("--at here").is_err() && read("--size").is_err());
    }
}
