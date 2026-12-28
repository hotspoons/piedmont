//! A TypeScript game played in the native engine. `rust/script/native.ts` is the script's side: it runs the web game's
//! own `GameRun` and asks here for what a page would have had from three.js and the page.
//!
//! Three things go between them: `NOW` numbers both can read and write, so that a frame costs no call for each; `num`,
//! a question with a number for an answer; and `ask`, anything rarer, as JSON. `ABI` there and here is their version.
use crate::script::Library;
use piedmont_engine::{car::{turn, Controls}, physics::{only, Layer}, registry::Rate, vehicles::colour, Game, Mark, World};
use serde_json::{json, Value};
use std::{cell::{Cell, RefCell}, path::Path, ptr::NonNull, rc::Rc};

pub const ABI: u32 = 1;
/// numbers both sides write: `N` in native.ts
pub const NOW: usize = 32;
/// ms a script may be busy in one call, loading and all, before it is stopped
pub const PATIENCE_MS: u64 = 5000;
pub const FLOOR: &str = "globalThis.__now = new Float64Array(__buffer);\nglobalThis.performance ??= { now: () => __num(9) };\n";
#[cfg(any(feature = "v8", feature = "quickjs"))]
const MAIN: &str = "import live from 'native'\nimport game from 'game:main'\n\
    let s = __num(10) >>> 0\nMath.random = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), s | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }\n\
    globalThis.__call = (what, dt) => what === 0 ? live.before(dt) : what === 1 ? live.frame(dt) : what === 2 ? live.state() : what === 3 ? live.stop() : live.abi\nlive.begin(game)";

pub trait Door {
    /// `a[0]` is which question
    fn num(&mut self, a: &[f64; 6], now: &mut [f64; NOW]) -> f64;
    fn ask(&mut self, what: &str, v: Value) -> Value;
}
/// What a script engine holds of this side. The door is there only while a call is being made.
pub struct Link { door: Cell<Option<NonNull<dyn Door>>>, now: Box<Cell<[f64; NOW]>>, pub log: RefCell<Vec<String>> }
impl Link {
    fn new() -> Rc<Self> { Rc::new(Link { door: Cell::new(None), now: Box::new(Cell::new([0.0; NOW])), log: RefCell::default() }) }
    pub fn now(&self) -> *mut f64 { self.now.as_ptr().cast() }
    /// `f` with the door open
    pub fn open<T>(&self, door: &mut dyn Door, f: impl FnOnce() -> T) -> T {
        // the lifetime is given up here and kept by hand: the door is shut again before this returns, whatever happens
        let door: NonNull<dyn Door> = unsafe { core::mem::transmute::<NonNull<dyn Door + '_>, NonNull<dyn Door + 'static>>(NonNull::from(door)) };
        struct Shut<'a>(&'a Link);
        impl Drop for Shut<'_> { fn drop(&mut self) { self.0.door.set(None) } }
        self.door.set(Some(door));
        let _shut = Shut(self);
        f()
    }
    /// taken while it is used, so that nothing can come in twice
    fn through<T>(&self, none: T, f: impl FnOnce(&mut dyn Door) -> T) -> T {
        let Some(mut d) = self.door.take() else { return none };
        let r = f(unsafe { d.as_mut() });
        self.door.set(Some(d));
        r
    }
    pub fn num(&self, a: &[f64; 6]) -> f64 {
        let mut now = self.now.get();
        let r = self.through(f64::NAN, |d| d.num(a, &mut now));
        self.now.set(now);
        r
    }
    pub fn ask(&self, what: &str, json: &str) -> String { self.through(Value::Null, |d| d.ask(what, serde_json::from_str(json).unwrap_or(Value::Null))).to_string() }
}
pub trait Script {
    /// 0 before the car moves, 1 a frame, 2 how the game stands (JSON), 3 stop, 4 which `ABI` it was built for
    fn call(&mut self, what: u32, dt: f64, door: &mut dyn Door) -> Result<String, String>;
}

/// the world, as a script may touch it
struct Hands<'a>(&'a mut World);
impl Door for Hands<'_> {
    fn num(&mut self, a: &[f64; 6], now: &mut [f64; NOW]) -> f64 {
        let w = &mut *self.0;
        let (x, z) = (a[1], -a[2]);
        match a[0] as u32 {
            0 => w.ground(x, z).unwrap_or(f64::NAN),
            1 => { const REACH: f64 = 160.0; w.site.as_ref().and_then(|s| s.road_at(x, z, REACH).map(|(r, d, ..)| d - s.roads[r].half)).unwrap_or(REACH) }
            2 => f64::from(u8::from(w.site.as_ref().is_some_and(|s| s.inside(x, z, a[3])))),
            3 => {
                let (dx, dz) = (a[4], -a[5]);
                let (l, girth) = (dx.hypot(dz), 0.3);
                if l < 1e-6 { return f64::NAN }
                let Some((t, n, _)) = w.physics.ray([x, a[3] + 0.9, z], [dx / l, 0.0, dz / l], l + girth, only(Layer::Structure), None) else { return f64::NAN };
                // a wall is seen from either side, and what is wanted is the way out of it
                let way = if n[0] * dx + n[2] * dz > 0.0 { -1.0 } else { 1.0 };
                (now[20], now[21]) = (n[0] * way, -n[2] * way);
                ((t - girth) / l).clamp(0.0, 1.0)
            }
            4 => { if let (Some(c), true) = (&w.car, a[1..4].iter().all(|v| v.is_finite())) { c.shove(&mut w.physics, [a[1], a[2], a[3]], [0.0; 3]) } 0.0 }
            9 => w.time * 1000.0,
            10 => f64::from(w.seed),
            _ => f64::NAN,
        }
    }
    fn ask(&mut self, what: &str, v: Value) -> Value {
        let w = &mut *self.0;
        let text = |v: &Value| v.as_str().unwrap_or("").to_string();
        let n = |v: &Value| v.as_f64().unwrap_or(0.0);
        let told = |r: Result<(), String>| r.map_or_else(Value::String, |()| Value::Null);
        match what {
            "map" => match &w.site {
                Some(s) => std::fs::read_to_string(s.dir.join("manifest.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).map_or(Value::Null, |mut m| json!({ "bbox": m["bbox"].take(), "spine": m["spine"].take(), "branches": m["branches"].take(), "buildings": m["buildings"].take() })),
                None => json!({ "bbox": [-1000, -1000, 1000, 1000] }),
            },
            "vehicle" => json!(w.car_def.as_ref().map_or("", |d| &d.id)),
            "ride" => {
                let id = text(&v["id"]);
                // (one of the library's own is there already, and as it was written)
                let r = if v["def"].is_object() && !w.library.ids().any(|i| i == id) { w.library.add(&v["def"].to_string()) } else { Ok(()) };
                let r = r.and_then(|()| if w.car_def.as_ref().is_some_and(|d| d.id == id) { Ok(()) } else { w.enter(&id, None) });
                if r.is_ok() && v["at"].is_array() {
                    let f = turn(w.car_pose().1, [1.0, 0.0, 0.0]);
                    w.place(n(&v["at"][0]), -n(&v["at"][1]), v["at"][2].as_f64().map_or(f[2].atan2(f[0]), |d| -d.to_radians()))
                }
                told(r)
            }
            "handling" => told((|| {
                let (d, c) = (w.car_def.as_ref().ok_or("nobody is in a car")?, w.car.as_mut().ok_or("nobody is in a car")?);
                let id = text(&v["id"]);
                piedmont_engine::vehicles::profile(&id).ok_or_else(|| format!("there is no handling called \"{id}\""))?;
                let mut p = w.library.car(&d.id, Some(&id))?.profile;
                for (k, v) in v["over"].as_object().into_iter().flatten() { if let Some(v) = v.as_f64() { p.set(k, v); } }
                c.apply_profile(&mut w.physics, p);
                Ok(())
            })()),
            "cars" => {
                let (Some(t), Some(site)) = (&w.traffic, &w.site) else { return json!([]) };
                let (x, z, r) = (n(&v["x"]), -n(&v["y"]), n(&v["radius"]));
                let mut near: Vec<(f64, usize)> = t.t.d.cars.iter().enumerate().filter(|(_, c)| !c.out).map(|(i, c)| ((c.x - x).hypot(-c.y - z), i)).filter(|c| c.0 <= r).collect();
                near.sort_by(|a, b| a.0.total_cmp(&b.0));
                Value::Array(near.iter().take(n(&v["max"]) as usize).map(|(_, i)| {
                    let (c, s) = (&t.t.d.cars[*i], t.seat(*i, site));
                    json!({ "entity": i, "x": c.x, "y": c.y, "z": s.at[1], "heading_deg": (90.0 - c.yaw.to_degrees()).rem_euclid(360.0), "speed": c.v, "loose": c.held })
                }).collect())
            }
            "say" => { w.said.push(text(&v)); Value::Null }
            "title" => { w.board.title = text(&v); Value::Null }
            "board" => { (w.board.goal, w.board.score) = (text(&v[0]), text(&v[1])); Value::Null }
            "waypoint" => { w.board.waypoint = v["at"].is_array().then(|| ([n(&v["at"][0]), -n(&v["at"][1])], text(&v["text"]))); Value::Null }
            "todo" => { w.board.todo = v.as_array().into_iter().flatten().map(|i| (text(&i[0]), i[1] == true)).collect(); Value::Null }
            "end" => { w.board.end = Some(text(&v)); Value::Null }
            "failed" => { w.said.push(format!("the game's setup failed: {}", text(&v))); Value::Null }
            "marks" => {
                let light = |v: f64| colour(&format!("#{0:02x}{0:02x}{0:02x}", v.clamp(0.0, 255.0) as u8)).map_or(0.0, |c| c[0]);
                w.board.marks = v.as_array().into_iter().flatten().filter_map(|m| {
                    let m: Vec<f64> = m.as_array()?.iter().map(n).collect();
                    let [x, y, z, l, b, h, yaw, r, g, u] = m[..] else { return None };
                    // what has no height of its own stands on the ground there
                    Some(Mark { at: [x, z, -y], half: [l, h, b], yaw: -yaw, tint: [light(r), light(g), light(u)] })
                }).collect();
                Value::Null
            }
            _ => Value::Null,
        }
    }
}

/// the numbers a script is shown, before each of its calls
fn show(w: &World, link: &Link) {
    let mut n = link.now.get();
    let ((p, q), v) = (w.car_pose(), w.car.as_ref().map_or([0.0; 3], |c| c.velocity(&w.physics)));
    let (f, r) = (turn(q, [1.0, 0.0, 0.0]), turn(q, [0.0, 0.0, 1.0]));
    let (yaw, s, c) = (f[2].atan2(f[0]), w.car.as_ref().map(|c| c.state).unwrap_or_default(), w.controls);
    n[..20].copy_from_slice(&[p[0], -p[2], p[1], (90.0 + yaw.to_degrees()).rem_euclid(360.0), s.speed, s.slide, s.slip, s.wheelslip, f64::from(s.grounded), s.damage, yaw, f[1].clamp(-1.0, 1.0).asin(), (-r[1]).clamp(-1.0, 1.0).asin(), v[0], v[1], v[2], c.throttle, c.brake, c.steer, f64::from(u8::from(c.handbrake))]);
    n[22] = f64::from(u8::from(w.car.is_some()));
    link.now.set(n);
}
fn hear(w: &mut World, link: &Link) { w.said.append(&mut link.log.borrow_mut()) }

/// a game that is running; whoever holds it can ask how it stands
pub struct Program { script: Box<dyn Script>, link: Rc<Link>, dead: bool }
impl Program {
    fn call(&mut self, w: &mut World, what: u32, dt: f64) -> Option<String> {
        if self.dead { return None }
        show(w, &self.link);
        let r = self.script.call(what, dt, &mut Hands(w));
        hear(w, &self.link);
        match r { Ok(s) => Some(s), Err(e) => { self.dead = true; w.said.push(format!("the game's program stopped: {e}")); None } }
    }
    /// outcome, error, score, goal and what it said, or null
    pub fn state(&mut self, w: &mut World) -> Value { self.call(w, 2, 0.0).and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null) }
    pub fn stop(&mut self, w: &mut World) { self.call(w, 3, 0.0); self.dead = true; w.board = Default::default() }
}

/// Loads a TypeScript game and hangs it on the loop: after `input.read`, where its vehicle's hooks see the keys, and as
/// `program.frame`, before the camera. `dist` is what `tools/build-script.mjs` made.
#[cfg_attr(not(any(feature = "v8", feature = "quickjs")), allow(unused_variables))]
pub fn attach(g: &mut Game, file: &Path, dist: &Path, engine: &str) -> Result<Rc<RefCell<Program>>, String> {
    if !dist.join("lib/native.js").exists() { return Err(format!("the game's own modules are not in {}: run `node rust/tools/build-script.mjs`", dist.display())) }
    let mut lib = Library::new(dist);
    lib.main = Some(file.into());
    let link = Link::new();
    show(&g.world, &link);
    let (l, w) = (link.clone(), &mut g.world);
    let script: Result<Box<dyn Script>, String> = match engine {
        #[cfg(feature = "v8")]
        "v8" => crate::v8host::Live::open(&lib, MAIN, l, &mut Hands(w)).map(|s| Box::new(s) as _),
        #[cfg(feature = "quickjs")]
        "quickjs" => crate::quickjs::Live::open(&lib, MAIN, l, &mut Hands(w)).map(|s| Box::new(s) as _),
        e => Err(format!("this build has no script engine called \"{e}\"")),
    };
    hear(w, &link);
    let mut p = Program { script: script.map_err(|e| format!("{}: {e}", file.display()))?, link, dead: false };
    let abi = p.call(w, 4, 0.0);
    if abi != Some(ABI.to_string()) { return Err(format!("the scripts in {} are of version {} and this is {ABI}: build them again", dist.display(), abi.unwrap_or_default())) }
    let p = Rc::new(RefCell::new(p));
    let (a, b) = (p.clone(), p.clone());
    g.registry.after("input.read", "program", 0, move |w, dt| {
        if w.paused || a.borrow_mut().call(w, 0, dt).is_none() { return }
        let n = a.borrow().link.now.get();
        w.controls = Controls { throttle: n[16], brake: n[17], steer: n[18], handbrake: n[19] > 0.5, pitch: w.controls.pitch };
    })?;
    g.registry.add("program.frame", 50, Rate::Frame, move |w, dt| if !w.paused { b.borrow_mut().call(w, 1, dt); })?;
    Ok(p)
}
