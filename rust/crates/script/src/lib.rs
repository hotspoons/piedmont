//! A TypeScript game played in the engine, whatever runs the script: V8 or QuickJS in the native game (crates/host), the
//! page's own engine on the web (crates/web). `rust/script/native.ts` is the script's side: it runs the web game's
//! own `GameRun` and asks here for what a page would have had from three.js and the page.
//!
//! Three things go between them: `NOW` numbers both can read and write, so that a frame costs no call for each; `num`,
//! a question with a number for an answer; and `ask`, anything rarer, as JSON. `ABI` there and here is their version.
use piedmont_engine::{armout::{ArmOut, Held, IDS}, arms::{Blast, Glow, Noise, Numbers}, car::{turn, Controls}, looks::Ease, modes::{place::From, row::Body, Intent}, physics::{only, Layer}, registry::Rate, rides, Board, Person, Spell, vehicles::colour, weather::Choice, Game, Kind, Mark, World};
use serde_json::{json, Value};
use std::{cell::{Cell, RefCell}, ptr::NonNull, rc::Rc};

pub const ABI: u32 = 1;
/// numbers both sides write: `N` in native.ts
pub const NOW: usize = 64;
/// ms a script may be busy in one call, loading and all, before it is stopped
pub const PATIENCE_MS: u64 = 5000;
pub const FLOOR: &str = "globalThis.__now = new Float64Array(__buffer);\nglobalThis.performance ??= { now: () => __num(9) };\n";
/// the module that begins a game; a page does the same by hand (rust/web/main.ts)
pub const MAIN: &str = "import live from 'native'\nimport game from 'game:main'\n\
    let s = __num(10) >>> 0\nMath.random = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), s | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }\n\
    globalThis.__call = (what, dt) => what === 0 ? live.before(dt) : what === 1 ? live.frame(dt) : what === 2 ? live.state() : what === 3 ? live.stop() : live.abi\nlive.begin(game)";

/// m: how far round the player a game chooses its places, on a map that is not read at once
const ABOUT: f64 = 1500.0;

pub trait Door {
    /// `a[0]` is which question
    fn num(&mut self, a: &[f64; 6], now: &mut [f64; NOW]) -> f64;
    fn ask(&mut self, what: &str, v: Value) -> Value;
}
/// What a script engine holds of this side. The door is there only while a call is being made.
pub struct Link { door: Cell<Option<NonNull<dyn Door>>>, now: Box<Cell<[f64; NOW]>>, pub log: RefCell<Vec<String>> }
impl Link {
    /// the numbers, where they are not the script's own memory
    pub fn numbers(&self) -> [f64; NOW] { self.now.get() }
    pub fn set(&self, n: [f64; NOW]) { self.now.set(n) }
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
            5 => w.around(None, |m| m.support(a[1], a[3], a[2])).unwrap_or(f64::NAN),
            6 => {
                let body = Body { radius: a[4].max(0.05), height: a[5], step: 0.0 };
                // (its feet were lifted already, which is what a height over 0 says to `sweep`)
                let Some(h) = w.around(None, |m| m.sweep([a[1], a[2], a[3]], [now[51], now[52], now[53]], &body, 0.0)) else { return f64::NAN };
                now[51..54].copy_from_slice(&h.n);
                h.t
            }
            7 => block(w, [a[1], a[3], -a[2]], [now[51], now[53], -now[52]]).unwrap_or(f64::NAN),
            8 => { let Some(p) = rides::room(w, [x, a[3], z]) else { return 0.0 }; now[51..54].copy_from_slice(&[p[0], -p[2], p[1]]); 1.0 }
            9 => w.time * 1000.0,
            10 => f64::from(w.seed),
            11 => w.around(None, |m| m.soft(a[1], a[2])),
            12 => { let Some(v) = w.around(None, |m| m.water(a[1], a[2])) else { return f64::NAN }; now[51] = v.y; v.depth }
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
                Some(s) => {
                    let (at, ring) = (w.here(), |l: &[[f64; 2]]| l.iter().map(|p| json!([p[0], -p[1]])).collect::<Value>());
                    let (roads, houses) = s.round_about(at[0], at[2], ABOUT);
                    let roads: Value = roads.iter().map(|r| json!({ "coords": ring(&r.line), "name": Some(&r.name).filter(|n| !n.is_empty()), "ident": r.id, "lanes": r.lanes })).collect();
                    let houses: Value = houses.iter().map(|b| json!({ "ring": ring(&b.ring), "area_m2": b.area, "height_m": b.height, "roof": (["", "flat", "pitched", "front"][usize::from(b.roof.min(3))]), "rect": b.rect.map(|r| json!({ "yaw_deg": r[2] })) })).collect();
                    json!({ "bbox": s.bbox, "branches": roads, "buildings": houses })
                }
                None => json!({ "bbox": [-1000, -1000, 1000, 1000] }),
            },
            "vehicle" => json!(mode(w)),
            "offered" => json!(w.offered()),
            "dodges" => json!(w.people.dodge),
            "rules" => {
                if let Some(o) = v.get("offer") { w.rules.offer = o.as_array().filter(|a| !a.is_empty()).map(|a| a.iter().map(text).collect()) }
                if let Some(on) = v["lock"].as_bool() { w.rules.locked = on }
                if let Some(on) = v["keys"].as_bool() { w.rules.keys = on }
                if let Some(b) = v.get("bounds") { w.rules.bounds = b.as_array().and_then(|b| <[f64; 4]>::try_from(b.iter().filter_map(Value::as_f64).collect::<Vec<_>>()).ok()).filter(|b| b.iter().all(|v| v.is_finite()) && b[0] < b[2] && b[1] < b[3]) }
                if let Some(on) = v["cross"].as_bool() { w.rules.cross = on }
                Value::Null
            }
            "unplace" => { w.unleave(n(&v) as u32); Value::Null }
            "mode" => {
                let (id, mut made) = (text(&v["id"]), Value::Null);
                // (one of the library's own is there already, and as it was written)
                let r = if v["def"].is_object() && !w.library.ids().any(|i| i == id) { w.library.add(&v["def"].to_string()) } else { Ok(()) };
                let at = v["at"].is_array().then(|| (n(&v["at"][0]), -n(&v["at"][1]), v["at"][2].as_f64()));
                // a program may send somebody where nobody has been yet
                if let (Some((x, z, _)), Some(s)) = (at, &mut w.site) { if s.ground(x, z).is_none() { s.settle(x, z) } }
                let north = |d: Option<f64>, else_: f64| d.map_or(else_, |d| std::f64::consts::FRAC_PI_2 - d.to_radians());
                let r = r.and_then(|()| match text(&v["op"]).as_str() {
                    "set" => {
                        let from = at.map(|(x, z, d)| From { at: [x, w.ground(x, z).unwrap_or(0.0) + 0.5, z], yaw: north(d, w.whence().yaw), vel: [0.0; 3], exact: false });
                        // the car they are in already is only moved
                        if w.car.is_some() && w.fly.is_none() && w.mode() == id { if let Some(f) = from { w.place(f.at[0], f.at[2], f.yaw - std::f64::consts::FRAC_PI_2) } Ok(()) } else { w.set_mode(&id, from) }
                    }
                    "place" => { let (x, z, d) = at.ok_or("where?")?; w.leave(&id, [x, z], north(d, 0.0)).map(|n| made = json!(n)) }
                    // a new one on the nearest road, as when the key is held
                    "fresh" => { let id = if id.is_empty() { w.mode().to_string() } else { id.clone() }; w.fresh(&id) }
                    // the free camera
                    "fly" => { w.fly_free(true); Ok(()) }
                    "enter" => w.board().then_some(()).ok_or_else(|| "nothing here to get into".into()),
                    "exit" => w.alight().map_err(String::from),
                    _ => Ok(()),
                });
                let told: Vec<Value> = w.told.drain(..).map(|t| json!({ "kind": t.kind, "mode": t.mode, "was": t.was, "vehicle": t.vehicle, "traffic": t.traffic, "x": t.at[0], "y": -t.at[2] })).collect();
                json!({ "id": mode(w), "told": told, "no": r.err(), "n": made })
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
                near.extend(w.arms.flung.iter().filter_map(|f| { let p = w.physics.bodies.get(f.body)?.translation(); Some(((f64::from(p.x) - x).hypot(f64::from(p.z) - z), f.i)) }).filter(|c| c.0 <= r));
                near.sort_by(|a, b| a.0.total_cmp(&b.0));
                Value::Array(near.iter().take(n(&v["max"]) as usize).map(|(_, i)| {
                    if let Some(b) = w.arms.flung.iter().find(|f| f.i == *i).and_then(|f| w.physics.bodies.get(f.body)) {
                        let (p, way) = (b.translation(), b.rotation() * piedmont_engine::rapier3d::prelude::Vector::X);
                        return json!({ "entity": i, "x": p.x, "y": -p.z, "z": p.y, "heading_deg": (90.0 + f64::from(way.z).atan2(f64::from(way.x)).to_degrees()).rem_euclid(360.0), "speed": 0, "loose": true })
                    }
                    let (c, s) = (&t.t.d.cars[*i], t.seat(*i, site));
                    json!({ "entity": i, "x": c.x, "y": c.y, "z": s.at[1], "heading_deg": (90.0 - c.yaw.to_degrees()).rem_euclid(360.0), "speed": c.v, "loose": c.held })
                }).collect())
            }
            "hit" => {
                let v3 = |v: &Value| [n(&v["x"]), n(&v["z"]), -n(&v["y"])];
                let car = n(&v["entity"]) as usize;
                let dir = if v["dir"].is_object() { v3(&v["dir"]) } else {
                    let here = w.here();
                    let from = if v["from"].is_object() { let f = v3(&v["from"]); [f[0], if v["from"]["z"].is_number() { f[1] } else { here[1] }, f[2]] } else { here };
                    let at = w.traffic.as_ref().zip(w.site.as_ref()).filter(|(t, _)| car < t.len()).map_or(from, |(t, s)| t.seat(car, s).at);
                    [at[0] - from[0], at[1] - from[1], at[2] - from[2]]
                };
                let l = piedmont_engine::car::hypot3(dir[0], dir[1], dir[2]).max(1e-6);
                json!(w.hit_car(car, dir.map(|d| d / l), n(&v["force"]), v["lift"].as_f64().unwrap_or(0.55), v["damage"].as_f64(), "program").map(|e| e.name()))
            }
            // the hits since the last time; null: nobody listens any more
            "hits" => if v == false { w.deaf(); Value::Null } else { Value::Array(w.hits().into_iter().map(|h| json!({ "entity": h.car, "effect": h.effect.name(), "force": h.force, "weapon": h.by, "at": { "x": h.at[0], "y": -h.at[2], "z": h.at[1] } })).collect()) },
            // (what a blast brings to bear on what can break is said in the web's as `breakAt`, a share of what the physics take)
            "explode" => { let push = n(&v["impulse"]); json!(w.blast([n(&v["x"]), n(&v["z"]), -n(&v["y"])], Blast { reach: n(&v["radius"]), push, lift: v["lift"].as_f64().unwrap_or(0.55), harm: v["damage"].as_f64().unwrap_or(0.6), energy: 1e5 * push / v["breakAt"].as_f64().filter(|b| *b > 0.0).unwrap_or(1.0) })) }
            "weapons" => {
                let a = &mut w.arms.numbers;
                if v.is_null() { let d = Numbers::default(); (a.push, a.dent, a.blast) = (d.push, d.dent, d.blast) }
                for (k, to) in [("gunImpulse", &mut a.push), ("gunDamage", &mut a.dent), ("missileImpulse", &mut a.blast.push), ("missileRadius", &mut a.blast.reach), ("missileLift", &mut a.blast.lift), ("missileDamage", &mut a.blast.harm)] { if let Some(v) = v[k].as_f64() { *to = v } }
                json!({ "gunImpulse": a.push, "gunDamage": a.dent, "missileImpulse": a.blast.push, "missileRadius": a.blast.reach, "missileLift": a.blast.lift, "missileDamage": a.blast.harm })
            }
            "races" => json!(w.races().map_or(vec![], |s| s.courses.iter().map(|c| c.id.clone()).collect())),
            "stunts" => json!(w.stunts().map_or(vec![], |s| s.list.iter().map(|f| json!({ "id": f.id, "x": f.at[0], "y": f.at[1] })).collect())),
            "race" => {
                let id = text(&v["id"]);
                match v["op"].as_str().unwrap_or("") {
                    "get" => w.races().and_then(|s| s.courses.iter().find(|c| c.id == id)).map_or(Value::Null, |c| json!({ "id": c.id, "name": c.name, "kind": if c.circuit { "circuit" } else { "stage" }, "laps": c.laps, "gates": c.gates.len() })),
                    "start" => json!(w.races_mut().is_some_and(|s| s.start(&id))),
                    "abandon" => { if let Some(s) = w.races_mut() { s.abandon() } Value::Null }
                    _ => w.race_state(),
                }
            }
            "say" => { w.said.push(text(&v)); Value::Null }
            "title" => { w.board.title = text(&v); Value::Null }
            "board" => { (w.board.goal, w.board.score) = (text(&v[0]), text(&v[1])); Value::Null }
            // a gun that is held out, or in a hand on foot: what it is and whether it is aimed; what a driver is lent; and what came of the trigger
            "gun" => { let o = &mut w.arms.out; (o.game, o.given) = (true, v[0].as_str().and_then(Held::named).map(|h| (h, v[1] == true))); Value::Null }
            "lent" => json!((w.arms.numbers.hand as usize).checked_sub(1).and_then(|i| IDS.get(i))),
            "fired" => { w.arms.out.fired(n(&v)); Value::Null }
            "aircraft" => { w.arms.craft = v != false; Value::Null }
            "shot" => { let at = [n(&v[0]), n(&v[2]), -n(&v[1])]; w.arms.flashes.push((at, 0.9, 0.0)); w.arms.unheard.push((Noise::Gun, at)); Value::Null }
            // spells and rounds as they fly, and what they do to all that is no person: `field` in main.ts
            "glows" => {
                w.arms.glows = v.as_array().into_iter().flatten().take(160).map(|g| { let p = |i: usize| [n(&g[i]), n(&g[i + 2]), -n(&g[i + 1])]; Glow { at: p(0), tail: p(3), tint: colour(g[6].as_str().unwrap_or("")).unwrap_or([1.0; 3]), size: n(&g[7]), round: g[8] == true } }).collect();
                Value::Null
            }
            "knock" => {
                let (at, d) = ([n(&v[0]), n(&v[2]), -n(&v[1])], [n(&v[3]), n(&v[5]), -n(&v[4])]);
                let l = piedmont_engine::car::hypot3(d[0], d[1], d[2]);
                if l > 1e-6 && at.iter().chain(&d).all(|v| v.is_finite()) { w.struck(at, d.map(|v| v / l), n(&v[6]).clamp(0.0, 9.0) * 3.0, n(&v[7]).clamp(0.0, 1.0)); }
                Value::Null
            }
            // (what does the harm of a grenade burns and is heard; a spell only shoves)
            "bang" => {
                let (at, reach, push, harm) = ([n(&v[0]), n(&v[2]), -n(&v[1])], n(&v[3]), n(&v[4]), n(&v[5]).clamp(0.0, 1.0));
                let b = Blast { reach, push, lift: v[6].as_f64().unwrap_or(0.55), harm, energy: 1e5 * push };
                if reach > 0.0 && at.iter().all(|v| v.is_finite()) { if harm > 0.95 { w.blast(at, b); } else { w.gust(at, b); } }
                Value::Null
            }
            "person" => {
                let part = |v: &Value| v.as_f64().map(|v| v.clamp(0.0, 1.0));
                w.board.person = Person {
                    health: part(&v["health"]), breath: part(&v["breath"]), danger: v["danger"] == true,
                    spells: v["spells"].as_array().into_iter().flatten().map(|s| Spell { name: text(&s[0]), cooling: part(&s[1]).unwrap_or(0.0), picked: s[2] == true, dear: s[3] == true }).collect(),
                    weapon: v["weapon"].is_array().then(|| (text(&v["weapon"][0]), text(&v["weapon"][1]))),
                };
                Value::Null
            }
            // what is not shown from now on, and what is again
            // what the program round the engine lets one set, and one of them set: false if there is none of that name
            "settings" => w.say_settings(),
            "setting" => json!(w.set_setting(&text(&v[0]), n(&v[1]))),
            "hide" => { w.hide(&text(&v[0]), v[1] == true); Value::Null }
            "time" => json!(w.set_time(&text(&v))),
            "weather" => { let t = text(&v); match Choice::named(match t.as_str() { "cloud" => "cloudy", "wet" => "overcast", "real" => "simulated", t => t }) { Some(c) => { w.weather.choose(c); json!(true) } None => json!(false) } }
            "preset" => json!(w.look(&v["to"], n(&v["over"]), Ease::named(v["ease"].as_str().unwrap_or("")))),
            // posts at places, as a level's start has one
            "pins" => { w.board.pins = v.as_array().into_iter().flatten().map(|p| ([n(&p[0]), -n(&p[1])], colour(p[2].as_str().unwrap_or("")).unwrap_or([1.0; 3]))).collect(); Value::Null }
            // what the program did nothing with
            "spare" => { if !w.paused { w.cross(n(&v) as usize) } Value::Null }
            "menu" => {
                w.board.menu = v.is_object().then(|| piedmont_engine::Choices { title: text(&v["title"]), at: n(&v["at"]) as usize, depth: n(&v["depth"]) as usize, rows: v["rows"].as_array().into_iter().flatten().map(|r| (text(&r[0]), text(&r[1]), r[2] != true)).collect() });
                w.input.claim(w.board.menu.is_some());
                Value::Null
            }
            "waypoint" => { w.board.waypoint = v["at"].is_array().then(|| ([n(&v["at"][0]), -n(&v["at"][1])], text(&v["text"]))); Value::Null }
            "todo" => {
                let all = v["items"].as_array().map_or(&[][..], Vec::as_slice);
                w.board.todo = all.iter().map(|i| (text(&i[0]), i[1] == true)).collect();
                w.board.hints = all.iter().map(|i| text(&i[2])).collect();
                w.board.pick = v["pick"].as_u64().map(|i| i as usize).filter(|i| *i < all.len());
                Value::Null
            }
            "end" => { w.board.end = Some(text(&v)); Value::Null }
            "failed" => { w.said.push(format!("the game's setup failed: {}", text(&v))); Value::Null }
            "marks" => {
                let light = |v: f64| colour(&format!("#{0:02x}{0:02x}{0:02x}", v.clamp(0.0, 255.0) as u8)).map_or(0.0, |c| c[0]);
                w.board.marks = v.as_array().into_iter().flatten().filter_map(|m| {
                    let m: Vec<f64> = m.as_array()?.iter().map(n).collect();
                    let [x, y, z, l, b, h, yaw, r, g, u, kind] = m[..] else { return None };
                    // what has no height of its own stands on the ground there
                    Some(Mark { at: [x, z, -y], half: [l, h, b], yaw: -yaw, tint: [light(r), light(g), light(u)], kind: match kind as u32 { 1 => Kind::Prize, 2 => Kind::Friend, 3 => Kind::Foe, _ => Kind::Thing } })
                }).collect();
                Value::Null
            }
            _ => Value::Null,
        }
    }
}

/// what the player is in; nothing while the camera flies free
fn mode(w: &World) -> &str { if w.fly.is_some() { "" } else { w.mode() } }
/// how much of the way is clear for something the size of a fist, 0 to 1: `field` in main.ts
fn block(w: &World, from: [f64; 3], d: [f64; 3]) -> Option<f64> {
    use piedmont_engine::rapier3d::prelude::{Group, InteractionGroups, InteractionTestMode};
    let len = piedmont_engine::car::hypot3(d[0], d[1], d[2]);
    if len < 1e-4 { return None }
    let solid = InteractionGroups::new(Group::from_bits_truncate(0xffff), Group::from_bits_truncate(0b1111), InteractionTestMode::And);
    let mut k = w.physics.ray(from, d.map(|v| v / len), len, solid, w.car.as_ref().map(|c| c.body).or(w.rider.as_ref().and_then(|r| r.body()))).map(|h| h.0 / len);
    // past the ground's own colliders, which are only near the player, the ground is still there
    let n = (len / 12.0).ceil().min(12.0) as usize;
    for i in 1..=n {
        let at = i as f64 / n as f64;
        if k.is_some_and(|k| at >= k) { break }
        if w.ground(from[0] + d[0] * at, from[2] + d[2] * at).is_some_and(|g| from[1] + d[1] * at < g - 0.05) { k = Some(at); break }
    }
    k
}
/// the numbers a script is shown, before each of its calls
fn show(w: &World, link: &Link) {
    let mut n = link.now.get();
    let ((p, q), v) = (w.car_pose(), w.car.as_ref().map_or([0.0; 3], |c| c.velocity(&w.physics)));
    let (f, r) = (turn(q, [1.0, 0.0, 0.0]), turn(q, [0.0, 0.0, 1.0]));
    let (yaw, s, c) = (f[2].atan2(f[0]), w.car.as_ref().map(|c| c.state).unwrap_or_default(), w.controls);
    n[..20].copy_from_slice(&[p[0], -p[2], p[1], (90.0 + yaw.to_degrees()).rem_euclid(360.0), s.speed, s.slide, s.slip, s.wheelslip, f64::from(s.grounded), s.damage, yaw, f[1].clamp(-1.0, 1.0).asin(), (-r[1]).clamp(-1.0, 1.0).asin(), v[0], v[1], v[2], c.throttle, c.brake, c.steer, f64::from(u8::from(c.handbrake))]);
    n[22] = f64::from(u8::from(w.car.is_some()));
    let (one, on) = (|b: bool| f64::from(u8::from(b)), |a: &str| w.input.tapped(a));
    (n[23], n[24]) = (one(w.rider.is_some()), 0.0);
    if let Some(r) = &w.rider {
        let (s, c, half) = (&r.state, &r.want, std::f64::consts::FRAC_PI_2);
        n[..16].copy_from_slice(&[s.at[0], -s.at[2], s.at[1], s.yaw.to_degrees().rem_euclid(360.0), s.speed, s.slide, 0.0, 0.0, one(s.grounded), 0.0, s.yaw - half, s.pitch, s.roll, s.vel[0], s.vel[1], s.vel[2]]);
        (n[24], n[25]) = (one(r.row.on_foot()), one(r.view == rides::View::First));
        n[26..39].copy_from_slice(&[s.look[0], s.look[1], s.yaw, c.fwd, c.side, c.strafe, c.turn, c.lift, c.nose, one(c.boost), one(c.jump), 0.0, f64::NAN]);
        (n[48], n[54], n[55], n[56], n[57], n[58]) = (r.row.body.radius, s.phase, s.effort, s.steer, s.path, s.lever);
        if r.row.on_foot() { n[3] = s.look[0].to_degrees().rem_euclid(360.0) }
    }
    n[39] = [on("strike"), on("heavy"), w.input.held("guard"), on("dodge"), on("cast"), on("nextSpell"), on("nextWeapon"), w.input.held("strike"), on("objPrev"), on("objNext"), w.arms.out.seat, w.arms.out.wanted, w.arms.out.pulled.is_some()].iter().rev().fold(0.0, |s, b| s * 2.0 + one(*b));
    n[60] = if w.paused { 0.0 } else { w.input.game.iter().rev().fold(0.0, |s, b| s * 2.0 + one(*b)) };
    if let Some(p) = w.arms.out.pulled { n[61..64].copy_from_slice(&p) }
    let (e, a) = (w.camera.eye, w.camera.at);
    let d = [a[0] - e[0], a[1] - e[1], a[2] - e[2]];
    let l = piedmont_engine::car::hypot3(d[0], d[1], d[2]).max(1e-9);
    n[42..45].copy_from_slice(&e);
    n[45..48].copy_from_slice(&d.map(|v| v / l));
    n[50] = w.told.len() as f64;
    link.now.set(n);
}
fn hear(w: &mut World, link: &Link) { w.said.append(&mut link.log.borrow_mut()) }

/// a game that is running; whoever holds it can ask how it stands
pub struct Program { script: Box<dyn Script>, link: Rc<Link>, dead: bool, /** how many people were about before it began, for each road */ each: f64 }
/// the one that runs in this world
struct Running(Rc<RefCell<Program>>);
/// Ends the game that runs, if one does, and gives back what it changed. The hour and the weather stay as it left them.
pub fn leave(w: &mut World) { if let Some(r) = w.take::<Running>() { r.0.borrow_mut().stop(w) } }
impl Program {
    fn call(&mut self, w: &mut World, what: u32, dt: f64) -> Option<String> {
        if self.dead { return None }
        show(w, &self.link);
        let r = self.script.call(what, dt, &mut Hands(w));
        hear(w, &self.link);
        match r { Ok(s) => Some(s), Err(e) => { self.dead = true; w.rules.cross = false; w.board.menu = None; w.input.claim(false); w.said.push(format!("the game's program stopped: {e}")); None } }
    }
    /// outcome, error, score, goal and what it said, or null
    pub fn state(&mut self, w: &mut World) -> Value { self.call(w, 2, 0.0).and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null) }
    pub fn stop(&mut self, w: &mut World) { self.call(w, 3, 0.0); self.dead = true; let b = &w.board; w.board = Board { hidden: b.hidden, folded: b.folded, ..Board::default() }; w.rules = Default::default(); w.arms.out = ArmOut::default(); w.arms.craft = true; w.arms.glows.clear(); w.people.each = self.each; w.show_all(); w.fly_free(false); w.told.clear(); w.input.claim(false); w.input.hands = false }
}

/// Hangs a game on the loop: after `input.read`, where its vehicle's hooks see the keys, and as `program.frame`, before
/// the camera. `open` makes the script engine and begins the game in it (`MAIN`), with the door open.
pub fn hang(g: &mut Game, open: impl FnOnce(Rc<Link>, &mut dyn Door) -> Result<Box<dyn Script>, String>) -> Result<Rc<RefCell<Program>>, String> {
    // (one at a time)
    leave(&mut g.world);
    g.registry.unhook("program");
    g.registry.remove("program.frame");
    let link = Link::new();
    let each = g.world.people.each;
    // (whose people are out is the program's business)
    g.world.people.each = 0.0;
    show(&g.world, &link);
    let w = &mut g.world;
    let script = open(link.clone(), &mut Hands(w));
    hear(w, &link);
    let mut p = Program { script: script?, link, dead: false, each };
    let abi = p.call(w, 4, 0.0);
    if abi != Some(ABI.to_string()) { return Err(format!("its modules are of version {} and this is {ABI}: build them again", abi.unwrap_or_default())) }
    let p = Rc::new(RefCell::new(p));
    g.world.put(Running(p.clone()));
    let (a, b) = (p.clone(), p.clone());
    g.registry.after("input.read", "program", 0, move |w, dt| {
        if w.paused || a.borrow_mut().call(w, 0, dt).is_none() { return }
        let n = a.borrow().link.now.get();
        if let Some(r) = &mut w.rider {
            // what the script did to them, or what it was shown
            let s = &mut r.state;
            (s.at, s.vel, s.yaw, s.pitch, s.roll, s.look, s.speed) = ([n[0], n[2], -n[1]], [n[13], n[14], n[15]], n[28], n[11], n[12], [n[26], n[27]], n[4]);
            r.want = Intent { fwd: n[29], side: n[30], strafe: n[31], turn: n[32], lift: n[33], nose: n[34], boost: n[35] > 0.5, jump: n[36] > 0.5, quick: Some(n[38]).filter(|q| q.is_finite()) };
            r.moved = n[49] > 0.5;
            return
        }
        w.controls = Controls { throttle: n[16], brake: n[17], steer: n[18], handbrake: n[19] > 0.5, pitch: w.controls.pitch };
    })?;
    g.registry.add("program.frame", 50, Rate::Frame, move |w, dt| if !w.paused {
        // (one that has ended has nobody to hit any more, whatever its last numbers were)
        let on = b.borrow_mut().call(w, 1, dt).is_some();
        w.input.hands = on && b.borrow().link.now.get()[40] > 0.5
    })?;
    Ok(p)
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::{files::{Files, Work}, site::{Beside, Ground, Site}};
    use std::collections::VecDeque;
    const STREET: &str = r#"{"id": "r1", "name": "Main Street", "highway": "residential", "lanes": 2, "coords": [[100, 200, 5], [1300, 200, 5]]}"#;
    const LANE: &str = r#"{"id": "r2", "highway": "residential", "coords": [[300, 200, 5], [300, 500, 5]]}"#;
    const HALL: &str = r#"{"ring": [[400, 300], [430, 300], [430, 320], [400, 320]], "area_m2": 600, "height_m": 9, "roof": "flat", "rect": {"w": 30, "d": 20, "yaw_deg": 15}}"#;
    /// two squares, and a street that goes through both and is written in both
    #[derive(Default)]
    struct Two(VecDeque<Ground>);
    impl Files<Ground> for Two {
        fn want(&mut self, w: Work<Ground>) {
            let b = match w.name.as_deref() { None => Ok(String::new()), Some("vt/0/0_0.json") => Ok(format!(r#"{{"branches": [{STREET}, {LANE}], "buildings": [{HALL}]}}"#)), Some("vt/0/1_0.json") => Ok(format!(r#"{{"branches": [{STREET}]}}"#)), Some(n) => Err(format!("no {n}")) };
            self.0.push_back(w.make(b.map(String::into_bytes)).finish())
        }
        fn arrived(&mut self, _: bool) -> Option<Ground> { self.0.pop_front() }
    }
    fn map(more: &str) -> Value {
        let mut g = Game::bare();
        let text = format!(r#"{{"slug": "x", "bbox": [-1000, -1000, 2000, 1000], "frame": {{"anchor": {{"lon": -76.7, "lat": 39, "h": 0}}}}, "layers": {{"pyramid": {{"dir": "pyr", "zmax": 14, "zmin": 14, "list": [{{"z": 14, "x": 9402, "y": 4642, "dem": {{"zmin": 0, "zscale": 1}}}}]}}}}, {more}}}"#);
        let mut s = Site::read(text, Beside::default(), Box::<Two>::default()).unwrap();
        s.settle(0.0, 0.0);
        g.world.site = Some(s);
        Hands(&mut g.world).ask("map", Value::Null)
    }
    #[test]
    fn a_game_has_the_same_roads_and_roofs_whether_a_map_comes_whole_or_in_squares() {
        let whole = map(&format!(r#""branches": [{STREET}, {LANE}], "buildings": [{HALL}]"#));
        let cut = map(r#""branches": [], "buildings": [], "vt": {"size_m": 1000, "dir": "vt/0", "cells": [{"x": 0, "y": 0}, {"x": 1, "y": 0}]}"#);
        let sorted = |m: &Value| { let mut v: Vec<String> = m["branches"].as_array().unwrap().iter().map(Value::to_string).collect(); v.sort(); v };
        assert_eq!((sorted(&whole).len(), sorted(&whole)), (2, sorted(&cut)));
        assert_eq!((&whole["bbox"], &whole["buildings"]), (&cut["bbox"], &cut["buildings"]));
        let (road, roof) = (&whole["branches"][0], &whole["buildings"][0]);
        assert_eq!((&road["name"], &road["coords"][1], &road["lanes"]), (&json!("Main Street"), &json!([1300.0, 200.0]), &json!(2.0)));
        assert_eq!((&roof["roof"], &roof["height_m"], &roof["area_m2"], &roof["rect"]["yaw_deg"], &roof["ring"][2]), (&json!("flat"), &json!(9.0), &json!(600.0), &json!(15.0), &json!([430.0, 320.0])));
    }
}
