//! A level: a map dressed as a document says, and where one begins on it (`game/world/level.ts`, and `openLevel` and
//! `goToStart` of `main.ts`). Every part is done on its own and told of: one that cannot be done does not stop the others.
//! What stands on the map for good is in its papers: `points.json` and `zones.json`. `evening` makes a level for any map.
use crate::{fly::Fly, hunt::{self, Hunt}, modes::place::From, plan::Plan, points::{Point, Points}, weather::Choice, zones::{self, Busy, Zone, Zones}, World};
use crate::legs::{on, Legs};
use piedmont_core::{jsmath::Rng, net::Network, Long};
use serde_json::{json, Value};
use std::{collections::BTreeMap, f64::consts::FRAC_PI_2};

/// what the papers and the level say of places and of how busy it is
#[derive(Default)]
struct Places { points: Points, /** the vehicles that stand at points: which point, and its number; none: there is no room for it */ out: Vec<(String, Option<u32>)>, own: Vec<Zone>, /** how busy it is everywhere */ floor: f64, zones: Option<Zones>, /** the streets and the zones the cars were put on the roads for */ laid: Option<(u32, u32)>, finish: Option<Point>, hunt: Option<Hunt>, /** s until it is lost */ left: Option<f64>, /** the levels that come after it: won, and lost */ then: [Option<String>; 2], /** the one that is on its way, and in how many s */ next: Option<(String, f64)>, /** s since the list of the hunt was written */ old: f64, /** levels somebody brought, by their ids */ known: BTreeMap<String, Value>, /** s the last word is still to be read */ word: f64, /** how it was before the level that is played */ before: Option<Before>, /** the cars are to be as many as there were again */ back: bool, /** s each car has stood */ stood: Vec<f64>, /** the level that begins once the map is known here */ wait: Option<Wait>, /** the level that was asked for is not played after all */ gone: bool }
/// `came`: the squares that are missing and how often the ground has changed, `still`: s since either was another, `all`: s in all, `look`: s until it is looked at again
struct Wait { id: String, came: (usize, u64), still: f64, all: f64, look: f64 }
/// what became of a level that was asked for
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Begun { /** it is played */ Yes, /** the map round here is still being read: it begins by itself, or says why not */ Soon, /** it cannot be here, which has been said, and all is as it was */ No, /** there is none of that name, it may be a program's; the level there was has been left */ Unknown }
/// what is put back when a level is left: what the map itself says, and the player's own hour, weather and light. `date`: ms, none once
/// the player has turned the clock; `last`: what the clock was a picture ago; `rains`: the weather the level began with
struct Before { points: Points, own: Vec<Zone>, floor: f64, date: Option<f64>, last: f64, weather: Choice, rains: Choice, looks: (crate::looks::Numbers, i32, f64) }
/// what came of a level
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Done { pub ok: bool, pub applied: Vec<String>, /** a part of it, and why not */ pub skipped: Vec<(String, String)>, /** what is to be run next, by whoever runs programs */ pub program: Option<String> }

/// m: a vehicle is put at its point once somebody is this near
const NEAR: f64 = 400.0;
/// m over the ground one flies at where a point says nothing
const ALOFT: f64 = 30.0;
/// m from a finish at which one is there
const THERE: f64 = 12.0;
/// s from the end of a level to the one after it
const TURN: f64 = 5.0;
/// s the last word of a level stands there
const WORD: f64 = 8.0;
/// the levels that come with the engine, each made by rule on whatever map is open: id, title, and what people read of it
pub const OURS: &[(&str, &str, &str)] = &[("evening", "Home through the rush hour", "Rain, an hour before dark, and everybody is on the road. Drive home."), ("errands", "A few errands", "Shops all over the place, in any order. Afterwards it is time to go home, and so it is for everybody else.")];
/// s without anything new from the map, and s in all, after which a level is waited for no longer
const STALLED: f64 = 45.0;
const LONGEST: f64 = 180.0;
const GETTING: &str = "Getting ready...";
const LOST: &str = "This game cannot begin because part of the map here did not load";
/// Junctions that are full on every side never empty by themselves, and then a jam stands for good. So a car that has stood for so many
/// s, longer than any light is red, goes home if the player is so many m away.
const STUCK: f64 = 80.0;
const UNSEEN: f64 = 150.0;
/// ms the clock goes in a picture at most by itself
const LEAP: f64 = 120_000.0;
/// so many streets are tried as the beginning of a level
const TRIES: usize = 40;
const SEASONS: [&str; 4] = ["winter", "spring", "summer", "autumn"];

impl World {
    fn places(&mut self) -> &mut Places { if self.get::<Places>().is_none() { self.put(Places::default()) } self.get_mut().unwrap() }
    pub fn points(&self) -> Option<&Points> { self.get::<Places>().map(|p| &p.points) }
    pub fn zones(&self) -> Option<&Zones> { self.get::<Places>()?.zones.as_ref() }
    /// Takes a `points.json`; what is wrong with it.
    pub fn set_points(&mut self, doc: &Value) -> Vec<String> {
        let (points, bad) = Points::read(doc, |v| self.library.is_car(v) || self.library.row(v).is_ok_and(|r| r.board.is_some()));
        let old = std::mem::take(&mut self.places().out);
        for n in old.into_iter().filter_map(|o| o.1) { self.unleave(n) }
        self.places().points = points;
        bad
    }
    /// Takes a `zones.json`; what is wrong with it and odd about it.
    pub fn set_zones(&mut self, doc: &Value) -> Vec<String> { let (z, mut bad, odd) = Zones::read(doc); self.places().own = z; self.roll_zones(); bad.extend(odd); bad }
    /// how busy it is where no zone says anything, 0 to 1
    pub fn set_traffic(&mut self, floor: f64) { self.places().floor = if floor.is_finite() { floor.clamp(0.0, 1.0) } else { 0.0 }; self.roll_zones() }
    fn roll_zones(&mut self) {
        let (seed, bbox) = (self.seed, self.site.as_ref().map(|s| s.bbox));
        let p = self.places();
        let mut all = p.own.clone();
        // (the smallest counts, so what is said for everywhere is under all of the others)
        if let (true, Some([w, s, e, n])) = (p.floor > 0.0, bbox) { all.push(Zone { id: "__everywhere".into(), name: "the level".into(), ring: vec![[w, s], [e, s], [e, n], [w, n]], busy: Some(Busy { density: p.floor, ..Busy::default() }) }) }
        let mut r = Rng::new(seed.wrapping_mul(2_654_435_761).wrapping_add(7));
        (p.zones, p.laid) = ((!all.is_empty()).then(|| Zones::new(all, Some(&mut || r.next()))), None);
    }
    /// Asks a zone to become busier or clearer within so many seconds. False: there is none of that name.
    pub fn trigger_zone(&mut self, id: &str, density: f64, seconds: f64) -> bool { self.get_mut::<Places>().and_then(|p| p.zones.as_mut()).is_some_and(|z| z.trigger(id, density, seconds)) }

    /// Puts the player at a point: as it says, else as `mode` does, else as they are.
    pub fn go_to(&mut self, p: &Point, mode: Option<&str>) -> Result<(), String> {
        let (x, z) = (p.at[0], -p.at[1]);
        if let Some(s) = &mut self.site { if s.ground(x, z).is_none() { s.settle(x, z) } }
        let ground = self.ground(x, z);
        let (yaw, base) = (FRAC_PI_2 - p.yaw_deg.to_radians(), ground.unwrap_or(0.0));
        let up = p.z.unwrap_or(base + p.lift);
        match p.mode.as_deref().or(mode).unwrap_or("") {
            "fly" => {
                let up = if p.z.is_none() && p.lift <= 0.0 { base + ALOFT } else { up };
                self.fly = Some(Fly::from([x, up, z], [x + yaw.sin() * 25.0, up, z - yaw.cos() * 25.0]));
                return Ok(())
            }
            "walk" => { self.fly = None; let id = self.last_foot.clone(); self.set_mode(&id, Some(From { at: [x, up + 0.1, z], yaw, vel: [0.0; 3], exact: false }))? }
            "drive" if self.car.is_none() => { self.fly = None; self.set_mode("drive", Some(From { at: [x, up + 0.5, z], yaw, vel: [0.0; 3], exact: false }))?; self.set_down([x, up, z], yaw - FRAC_PI_2) }
            _ if self.car.is_some() => { self.fly = None; self.set_down([x, up, z], yaw - FRAC_PI_2) }
            _ => { let id = self.mode().to_string(); if !id.is_empty() { self.set_mode(&id, Some(From { at: [x, up + 0.1, z], yaw, vel: [0.0; 3], exact: false }))? } }
        }
        self.camera.snap = true;
        Ok(())
    }
    /// one of `OURS` as it would be from here; none: there is nothing here to make it of
    fn made(&self, id: &str) -> Option<Value> {
        let (s, net, h) = (self.site.as_ref()?, self.traffic.as_ref().map(|t| &t.t.d.net), self.here());
        let (plan, at) = (s.around(), [h[0], -h[2]]);
        match id { "errands" => errands(plan, net, at, 6, 1800.0), "evening" => evening(plan, net, at, 1500.0), _ => None }
    }
    /// Are the streets round here all known, to the traffic too? None: they are still on their way; true: but for some that could not be read.
    fn surveyed(&self) -> Option<bool> {
        let Some(s) = &self.site else { return Some(false) };
        let (at, taken) = (self.seen_from(), s.fresh.is_none() || self.traffic.is_none());
        Some(s.streets(at[0], at[2])).filter(|k| k.made && taken).map(|k| k.failed)
    }
    /// Why a level cannot begin here, in a sentence for whoever is about to choose it; none: it can, or nobody knows yet. It is made to find out, which takes some ms.
    pub fn level_lacks(&self, id: &str) -> Option<&'static str> {
        let known = self.get::<Places>().is_some_and(|p| p.known.contains_key(id));
        (!known && OURS.iter().any(|o| o.0 == id) && self.surveyed() == Some(false) && self.made(id).is_none()).then(|| lacks(id))
    }
    /// Has a level that was asked for come to nothing since this was last asked? Then none is played.
    pub fn level_gone(&mut self) -> bool { self.get_mut::<Places>().is_some_and(|p| std::mem::take(&mut p.gone)) }
    /// is one waited for?
    pub fn level_waits(&self) -> bool { self.get::<Places>().is_some_and(|p| p.wait.is_some()) }
    fn stop_waiting(&mut self) { if self.places().wait.take().is_some() { self.board.title.clear(); self.board.goal.clear() } }
    fn begin(&mut self, l: &Value) -> Begun { for (part, why) in self.open_level(l).skipped { self.said.push(format!("{part}: {why}")) } Begun::Yes }
    /// Plays one of `OURS`, or one that was learned, and leaves the level that was played; nothing is left for one that cannot begin.
    pub fn play_level(&mut self, id: &str) -> Begun {
        self.stop_waiting();
        self.places().gone = false;
        if let Some(l) = self.places().known.get(id).cloned() { return self.begin(&l) }
        let Some(name) = OURS.iter().find(|o| o.0 == id).map(|o| o.1) else { self.close_level(); /* (a program of that name may begin now) */ if !id.is_empty() { self.mend(None); } return Begun::Unknown };
        if let Some(l) = self.made(id) { return self.begin(&l) }
        match self.surveyed() {
            Some(false) => { self.said.push(lacks(id).into()); let p = self.places(); p.gone = p.before.is_none(); return Begun::No }
            // (what could not be read is asked for once more: somebody wants it)
            Some(true) => if let Some(s) = &mut self.site { s.forgive() },
            None => {}
        }
        self.close_level();
        self.places().wait = Some(Wait { id: id.into(), came: (0, 0), still: 0.0, all: 0.0, look: 0.0 });
        (self.board.title, self.board.goal) = (name.into(), GETTING.into());
        Begun::Soon
    }
    /// Takes levels by their ids, to be played by `play_level` or to come after another; how many.
    pub fn learn_levels(&mut self, docs: &[Value]) -> usize { let k = &mut self.places().known; for d in docs { if let Some(id) = d["id"].as_str().filter(|s| !s.is_empty()) { k.insert(id.into(), d.clone()); } } k.len() }
    /// The level is won or lost, with a last word: by its finish, its hunt or its time, or by a program that says so. What comes after it
    /// (`next`; `onFail`, or else `next`) begins soon.
    pub fn end_level(&mut self, won: bool, word: &str) {
        self.board.end = Some(word.into());
        (self.board.waypoint, self.board.goal) = (None, String::new());
        let p = self.places();
        (p.word, p.finish, p.hunt, p.left) = (WORD, None, None, None);
        let [win, lose] = std::mem::take(&mut p.then);
        p.next = if won { win } else { lose.or(win) }.map(|n| (n, TURN))
    }
    /// The map's own points, zones and cars again, and the player's hour, weather and light, but for what they have chosen since. (In the
    /// web game the hour and the weather of a level stay.)
    pub fn close_level(&mut self) {
        self.stop_waiting();
        let Some(b) = self.places().before.take() else { return };
        if let Some(d) = b.date.filter(|_| (self.date - b.last).abs() < LEAP) { self.date = d }
        if self.weather.choice == b.rains { self.weather.choose(b.weather) }
        self.looks_back(b.looks);
        let out = std::mem::take(&mut self.places().out);
        for n in out.into_iter().filter_map(|o| o.1) { self.unleave(n) }
        let p = self.places();
        (p.hunt, p.left, p.then, p.next) = (None, None, [None, None], None);
        (p.points, p.own, p.floor, p.finish, p.word, p.back) = (b.points, b.own, b.floor, None, 0.0, true);
        self.roll_zones();
        let b = &self.board;
        self.board = crate::Board { hidden: b.hidden, folded: b.folded, ..Default::default() };
    }
    /// Opens a level on the map that is there.
    pub fn open_level(&mut self, level: &Value) -> Done {
        let mut d = Done { ok: true, ..Done::default() };
        let text = |v: &Value| v.as_str().filter(|s| !s.is_empty()).map(String::from);
        let here = self.site.as_ref().map(|s| s.name.clone()).unwrap_or_default();
        // (a level by rule is for whatever map it was made on, and says none)
        if let Some(world) = text(&level["world"]).filter(|w| *w != here) { return Done { skipped: vec![("world".into(), format!("this level is for \"{world}\" and \"{here}\" is loaded"))], ..Done::default() } }
        self.close_level();
        // (a level begins in a whole world, whatever was broken before it)
        self.mend(None);
        let (date, weather, looks) = (self.date, self.weather.choice, self.looks_now());
        let p = self.places();
        p.before = Some(Before { points: p.points.clone(), own: p.own.clone(), floor: p.floor, date: Some(date), last: date, weather, rains: weather, looks });
        let mut skip = |part: &str, why: String| d.skipped.push((part.into(), why));
        // the vehicle first: where one begins is where it is put
        if let Some(v) = text(&level["player"]["vehicle"]) { match self.set_mode(&v, None) { Ok(()) => d.applied.push(format!("vehicle {v}")), Err(e) => skip("vehicle", e) } }
        // the look, and then what the level changes of it
        let look = &level["preset"];
        if !look.is_null() { if self.look(look, 0.0, Default::default()) { d.applied.push(format!("preset {}", look.as_str().map_or("of its own".into(), String::from))) } else { skip("preset", format!("no preset {look} in this world's library")) } }
        let how = &level["defaults"];
        if let Some(t) = text(&how["time"]) { if self.set_time(&t) { d.applied.push(format!("time {t}")) } else { skip("time", format!("\"{t}\" is no hour here")) } }
        if let Some(t) = text(&how["weather"]) { match Choice::ALL.iter().find(|c| c.0 == t) { Some(c) => { self.weather.choose(c.1); d.applied.push(format!("weather {t}")) } None => skip("weather", format!("there is no weather \"{t}\"")) } }
        if let Some(t) = text(&how["season"]) { match SEASONS.iter().position(|s| *s == t || t == "fall" && *s == "autumn") { Some(i) => { self.look(&json!({ "SEASON": i }), 0.0, Default::default()); d.applied.push(format!("season {t}")) } None => skip("season", format!("there is no season \"{t}\"")) } }
        if !how["upkeep"].is_null() { skip("upkeep", "a level cannot say yet how well a place is kept".into()) }
        for (part, why) in [("placements", "nothing can be put in yet by its name in the catalogue"), ("splats", "captures are not drawn")] { if level[part].as_array().is_some_and(|a| !a.is_empty()) { skip(part, why.into()) } }
        if level["points"].is_object() { for b in self.set_points(&level["points"]) { skip("points", b) } }
        if level["zones"].is_object() { for b in self.set_zones(&level["zones"]) { skip("zones", b) } }
        let mut busy = 0.0;
        for s in level["simulations"].as_array().into_iter().flatten() {
            if s["kind"] != "traffic" { skip(&format!("simulation:{}", s["kind"].as_str().unwrap_or("?")), "only traffic is run".into()); continue }
            let v = &s["density"];
            busy = v.as_f64().or_else(|| { let n = v.as_str()?; if n == "rush" { return Some(0.8) } zones::LEVELS.iter().find(|l| l.0 == n).map(|l| l.2) }).unwrap_or(0.0);
            d.applied.push("traffic".into())
        }
        if !level["scenario"].is_null() { skip("scenario", "goals and scores are a program's".into()) }
        self.set_traffic(busy);
        let (date, rains) = (self.date, self.weather.choice);
        if let Some(b) = &mut self.places().before { (b.last, b.rains) = (date, rains) }
        self.left.iter().filter(|l| !l.kept).map(|l| l.n).collect::<Vec<_>>().into_iter().for_each(|n| self.unleave(n));
        // where one begins: the level's point, the map's, or where one is
        let (start, mode) = (text(&level["start"]), text(&level["mode"]));
        let at = self.points().and_then(|p| p.start(start.as_deref())).cloned();
        if let (Some(s), true) = (&start, at.as_ref().map(|p| &p.id) != start.as_ref()) { skip("start", format!("there is no point \"{s}\"")) }
        if let Some(p) = at { match self.go_to(&p, mode.as_deref()) { Ok(()) => d.applied.push(format!("start {}", p.id)), Err(e) => skip("start", e) } }
        let end = self.points().and_then(|p| match text(&level["finish"]) { Some(f) => p.get(&f), None => None }).cloned();
        if let Some(p) = &end { self.board.waypoint = Some(([p.at[0], -p.at[1]], p.name.clone())); self.board.goal = format!("To {}", p.name) }
        let (hunt, limit) = (level["hunt"].is_object().then(|| Hunt::read(&level["hunt"])), level["limit_s"].as_f64().filter(|s| *s > 0.0));
        if hunt.as_ref().is_some_and(|h| h.targets.is_empty()) { skip("hunt", "it says no place to find".into()) }
        let p = self.places();
        (p.finish, p.hunt, p.left, p.old) = (end, hunt.filter(|h| !h.targets.is_empty()), limit, f64::INFINITY);
        // (as in the web game no level comes after itself)
        p.then = ["next", "onFail"].map(|k| text(&level[k]).filter(|n| level["id"] != n.as_str()));
        if let Some(t) = text(&level["name"]) { self.board.title = t }
        d.program = text(&level["program"]);
        d
    }
}
/// Vehicles at their points as somebody comes near, zones that become busier, their cars on the roads, and the finish.
pub(crate) fn tick(w: &mut World, dt: f64) {
    let Some(mut p) = w.take::<Places>() else { return };
    if let Some(b) = &mut p.before { if (w.date - b.last).abs() > LEAP { b.date = None } b.last = w.date }
    let at = w.seen_from();
    let next = p.points.list.iter().find(|q| q.kind == "vehicle" && (q.at[0] - at[0]).long(q.at[1] + at[2]) < NEAR && p.out.iter().all(|o| o.0 != q.id) && w.ground(q.at[0], -q.at[1]).is_some()).cloned();
    if let Some(q) = next {
        let n = w.leave(q.vehicle.as_deref().unwrap_or(""), [q.at[0], -q.at[1]], FRAC_PI_2 - q.yaw_deg.to_radians());
        if let Err(e) = &n { w.said.push(format!("{}: {e}", q.name)) }
        p.out.push((q.id, n.ok()))
    }
    let (seed, night) = (w.seed, w.night() > 0.5);
    if let Some(z) = &mut p.zones {
        if !w.paused { z.step(dt) }
        if let (Some(t), Some(s)) = (&mut w.traffic, &w.site) {
            p.stood.resize(t.len(), 0.0);
            if !w.paused { for (c, s) in t.t.d.cars.iter_mut().zip(&mut p.stood) {
                *s = if c.out || c.v > 0.3 { 0.0 } else { *s + dt };
                if *s > STUCK && (c.x - at[0]).long(c.y + at[2]) > UNSEEN { (c.out, *s) = (true, 0.0) }
            } }
            // (on a large map they are put about the player, a few for every picture: `Roads::gather`)
            if s.pieces() { t.busy = Some(z.clone()).filter(|_| p.laid.is_none_or(|l| l.1 != z.stamp)).or(t.busy.take()); p.laid = Some((0, z.stamp)) }
            else if p.laid.is_none_or(|l| l.0 != t.streets) { t.lay(z, seed, crate::roads::MOST, &s.plan.floors, night); p.laid = Some((t.streets, z.stamp)) }
        }
    } else if let Some(t) = &mut w.traffic {
        t.busy = None;
        // (as many as before, all over the map)
        if let (true, Some(s)) = (std::mem::take(&mut p.back), &w.site) { if !s.pieces() {
            let [x0, y0, x1, y1] = s.bbox;
            let all = Zone { id: String::new(), name: String::new(), ring: vec![[x0, y0], [x1, y0], [x1, y1], [x0, y1]], busy: Some(Busy { density: 0.3, ..Busy::default() }) };
            t.lay(&Zones::new(vec![all], None), seed, t.begun, &s.plan.floors, night)
        } }
    }
    let here = w.here();
    let mut over = None;
    if let Some(s) = p.left.as_mut().filter(|_| !w.paused) { *s -= dt; if *s <= 0.0 { over = Some((false, "Time is up".to_string())) } }
    if let Some(h) = &mut p.hunt {
        let at = [here[0], -here[2]];
        let got = h.go(at, Some(here[1]));
        for i in &got { w.said.push(format!("{}: {} of {}", h.targets[*i].what, h.found(), h.targets.len())) }
        p.old += dt;
        if !got.is_empty() || p.old > 0.5 {
            p.old = 0.0;
            // (it stays with one until another is a good deal nearer, or it goes to and fro between two)
            let far = |i: usize| (h.targets[i].at[0] - at[0]).long(h.targets[i].at[1] - at[1]);
            let aim = h.aim(at).map(|a| w.board.pick.filter(|k| *k < h.targets.len() && !h.has(*k) && !h.turns && far(*k) < far(a) * 1.5).unwrap_or(a));
            let b = &mut w.board;
            b.todo = h.targets.iter().enumerate().map(|(i, t)| (t.what.clone(), h.has(i))).collect();
            b.hints = h.targets.iter().map(|t| hunt::hint(t, at)).collect();
            b.pick = aim;
            b.waypoint = aim.map(|i| { let t = &h.targets[i]; ([t.at[0], -t.at[1]], t.what.clone()) });
            b.pins = h.targets.iter().enumerate().filter(|t| !h.has(t.0)).map(|(_, t)| ([t.at[0], -t.at[1]], [0.95, 0.62, 0.12])).collect();
            b.score = p.left.map_or(format!("{} of {}", h.found(), h.targets.len()), |s| format!("{} of {}, {}:{:02} left", h.found(), h.targets.len(), s as i64 / 60, s as i64 % 60));
        }
        if h.done() {
            p.hunt = None;
            (w.board.todo, w.board.hints, w.board.pick, w.board.pins) = (vec![], vec![], None, vec![]);
            // (a finish comes after it)
            match &p.finish { Some(f) => (w.board.waypoint, w.board.goal) = (Some(([f.at[0], -f.at[1]], f.name.clone())), format!("To {}", f.name)), None => over = Some((true, "You have found them all".into())) }
        }
    }
    else if let Some(f) = p.finish.take_if(|f| (f.at[0] - here[0]).long(f.at[1] + here[2]) < THERE) {
        over = Some((true, if f.note.is_empty() { format!("You are at {}", f.name) } else { f.note }))
    }
    if p.word > 0.0 { p.word -= dt; if p.word <= 0.0 { w.board.end = None } }
    let next = p.next.as_mut().filter(|_| !w.paused).is_some_and(|n| { n.1 -= dt; n.1 <= 0.0 }).then(|| p.next.take()).flatten();
    w.put(p);
    if let Some((won, word)) = over { w.end_level(won, &word) }
    if let Some((id, _)) = next { match w.play_level(&id) { Begun::Unknown => { w.said.push(format!("there is no level \"{id}\" to go on to")); w.places().gone = true } Begun::No => { w.close_level(); w.places().gone = true } _ => {} } }
    if !w.paused { wait(w, dt) }
}
/// Goes on waiting for the map round a level that is to begin: begins it, or says why it cannot.
fn wait(w: &mut World, dt: f64) {
    let Some(mut t) = w.places().wait.take() else { return };
    let at = w.seen_from();
    let came = w.site.as_ref().map_or((0, 0), |s| (s.streets(at[0], at[2]).missing, s.changes));
    t.still = if came == t.came { t.still + dt } else { 0.0 };
    (t.came, t.all, t.look) = (came, t.all + dt, t.look - dt);
    let over = t.still > STALLED || t.all > LONGEST;
    let knows = if t.look > 0.0 && !over { None } else { t.look = 0.25; w.surveyed() };
    if knows.is_none() && !over { w.places().wait = Some(t); return }
    let l = w.made(&t.id);
    // (what `stop_waiting` takes away)
    w.board.title.clear(); w.board.goal.clear();
    match l { Some(l) => { w.begin(&l); } None => { w.said.push(if knows == Some(false) { lacks(&t.id) } else { LOST }.into()); w.places().gone = true } }
}

/// A small level for any map with shops: `many` of them, spread as far as `reach` m from here, to be driven to in any order, and then
/// `evening`. Each is at the road before it. From data to data. None: there are not three of them.
/// `net`: the streets of the traffic; then only shops one can drive to and come back from, or one would be sent where no road goes.
pub fn errands(plan: &Plan, net: Option<&Network>, about: [f64; 2], many: usize, reach: f64) -> Option<Value> {
    // it begins on the road that is nearest, or on the next where that one leads nowhere
    let mut near: Vec<_> = plan.roads.iter().enumerate().filter(|(_, r)| (1.0..=7.5).contains(&r.rank) && !r.link && !r.stub && !r.round && r.decks.is_empty() && r.low.is_empty()).flat_map(|(i, r)| r.line.windows(2).filter_map(move |w| {
        let d = [w[1][0] - w[0][0], w[1][1] - w[0][1]];
        let l = d[0].long(d[1]);
        let t = (((about[0] - w[0][0]) * d[0] + (-about[1] - w[0][1]) * d[1]) / (l * l).max(1e-9)).clamp(0.0, 1.0);
        let q = [w[0][0] + d[0] * t, w[0][1] + d[1] * t];
        (l > 0.0).then(|| (i, (q[0] - about[0]).long(q[1] + about[1]), q, d.map(|v| v / l)))
    })).filter(|n| n.1 < 600.0).collect();
    near.sort_by(|a, b| a.1.total_cmp(&b.1));
    let mut seen = std::collections::HashSet::new();
    near.retain(|n| seen.insert(n.0));
    let legs = net.map(Legs::new);
    near.into_iter().take(TRIES).find_map(|n| errands_from(plan, legs.as_ref(), n, many, reach)).map(|mut l| {
        // (home afterwards, where there is a way home)
        if evening(plan, net, about, 1500.0).is_some() { l["next"] = "evening".into() }
        l
    })
}
fn errands_from(plan: &Plan, legs: Option<&Legs>, (r, _, q, d): (usize, f64, [f64; 2], [f64; 2]), many: usize, reach: f64) -> Option<Value> {
    let from = [q[0], -q[1]];
    let half = plan.roads[r].half / 2.0;
    let at = [from[0] - d[1] * half, from[1] - d[0] * half].map(|v| (v * 10.0).round() / 10.0);
    let start = json!({ "id": "here", "kind": "start", "name": "Here", "mode": "drive", "at": at, "yaw_deg": (-d[1]).atan2(d[0]).to_degrees().round() });
    let round = legs.map(|l| Some(l.round(l.at(&plan.roads[r].id, from)?)));
    if matches!(round, Some(None)) { return None }
    let gets = |id: &str, p: [f64; 2]| legs.zip(round.as_ref()).is_none_or(|(l, r)| r.as_ref().zip(l.at(id, p)).is_some_and(|(r, a)| on(r, a)));
    // (among houses the shops are farther off)
    let targets = [1.0, 2.0, 3.5].into_iter().find_map(|k| shops(plan, &gets, from, many, reach * k))?;
    Some(json!({ "id": "errands", "name": "A few errands", "mode": "drive", "start": "here", "defaults": { "time": "14:30" }, "simulations": [{ "kind": "traffic", "density": "light" }], "points": { "version": 1, "points": [start] }, "hunt": { "targets": targets, "radius": 14 } }))
}
fn shops(plan: &Plan, gets: &dyn Fn(&str, [f64; 2]) -> bool, about: [f64; 2], many: usize, reach: f64) -> Option<Vec<Value>> {
    let mut all: Vec<(String, String, String, [f64; 2])> = vec![];
    for p in &plan.pois {
        let Some(what) = hunt::what_is(&p.kind).filter(|_| (p.at[0] - about[0]).long(p.at[1] - about[1]) < reach) else { continue };
        let Some((r, _, q, _)) = plan.road_at(p.at[0], -p.at[1], 90.0) else { continue };
        let at = [q[0], -q[1]];
        // (one does not stand before it already)
        if (at[0] - about[0]).long(at[1] - about[1]) < 90.0 { continue }
        // (nobody stops on a motorway)
        if plan.roads[r].rank < 1.0 { continue }
        // (two shops of one kind at one kerb are one errand)
        if all.iter().any(|a| (a.3[0] - at[0]).long(a.3[1] - at[1]) < 60.0) { continue }
        if !gets(&plan.roads[r].id, at) { continue }
        let on = &plan.roads[r].name;
        all.push((p.name.clone(), what, if named(on) { on.clone() } else { String::new() }, at))
    }
    let which = hunt::spread(&all.iter().map(|a| a.3).collect::<Vec<_>>(), many, 7);
    if which.len() < 3 { return None }
    Some(which.into_iter().map(|i| { let (name, what, on, at) = &all[i]; json!({ "id": format!("{name} {i}"), "what": format!("{name}, {what}"), "on": on, "at": at.map(|v| (v * 10.0).round() / 10.0) }) }).collect())
}

/// A small level for any map: home through the rush hour, in the rain before sunset. It begins on a quiet street and ends on
/// another about `far` metres away, with the busiest main road between them jammed for a stretch. From data to data: what a file
/// of a level says, with its own points and zones in it. None: there are no two such streets.
/// `net`: the streets of the traffic; then the one can be reached from the other.
pub fn evening(plan: &Plan, net: Option<&Network>, about: [f64; 2], far: f64) -> Option<Value> {
    let legs = net.map(Legs::new);
    let len = |l: &[[f64; 2]]| l.windows(2).map(|w| (w[1][0] - w[0][0]).long(w[1][1] - w[0][1])).sum::<f64>();
    // a place half way along a street, on the right of it, east and north, and the way it goes
    let mid = |r: &crate::plan::Road| {
        let (mut left, l) = (len(&r.line) / 2.0, &r.line);
        for w in l.windows(2) {
            let (d, s) = ([w[1][0] - w[0][0], w[1][1] - w[0][1]], (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]));
            if s > 0.0 && left <= s { let (u, o) = (d.map(|v| v / s), r.half / 2.0); return Some(([w[0][0] + u[0] * left - u[1] * o, -(w[0][1] + u[1] * left + u[0] * o)], (-u[1]).atan2(u[0]).to_degrees())) }
            left -= s
        }
        None
    };
    // (some maps have main roads only, and of a large one only the squares about the player are known: then a larger road, or less far)
    [(5.0, 0.5), (5.0, 0.2), (2.0, 0.5), (2.0, 0.2)].into_iter().find_map(|(rank, least)| {
    let streets: Vec<_> = plan.roads.iter().filter(|r| (rank..=7.5).contains(&r.rank) && !r.link && !r.stub && named(&r.name) && !r.round && r.decks.is_empty() && r.low.is_empty() && len(&r.line) > 80.0).filter_map(|r| mid(r).map(|m| (r, m))).collect();
    let off = |a: [f64; 2], b: [f64; 2]| (a[0] - b[0]).long(a[1] - b[1]);
    // (a street that is shut to cars at both ends, or that leads nowhere on this map, is no place to begin or to end)
    let joined = |r: &crate::plan::Road| [r.line[0], r.line[r.line.len() - 1]].iter().any(|e| plan.roads.iter().any(|o| o.id != r.id && o.rank <= 7.5 && o.line.windows(2).any(|w| {
        let (d, p) = ([w[1][0] - w[0][0], w[1][1] - w[0][1]], [e[0] - w[0][0], e[1] - w[0][1]]);
        let t = ((p[0] * d[0] + p[1] * d[1]) / (d[0] * d[0] + d[1] * d[1]).max(1e-9)).clamp(0.0, 1.0);
        (p[0] - d[0] * t).long(p[1] - d[1] * t) < o.half + 3.0
    })));
    let first = |mut v: Vec<(f64, usize)>| { v.sort_by(|a, b| a.0.total_cmp(&b.0)); v.into_iter().find(|s| joined(streets[s.1].0)).map(|s| &streets[s.1]) };
    let mut near: Vec<_> = streets.iter().map(|s| (off(s.1 .0, about), s)).collect();
    near.sort_by(|a, b| a.0.total_cmp(&b.0));
    near.into_iter().map(|n| n.1).filter(|s| joined(s.0)).take(TRIES).find_map(|from| {
    let round = legs.as_ref().map(|l| l.at(&from.0.id, from.1 .0).map(|a| l.round(a)));
    let gets = |s: &(&std::sync::Arc<crate::plan::Road>, ([f64; 2], f64))| legs.as_ref().zip(round.as_ref()).is_none_or(|(l, r)| r.as_ref().zip(l.at(&s.0.id, s.1 .0)).is_some_and(|(r, a)| on(r, a)));
    if matches!(round, Some(None)) { return None }
    let to = first(streets.iter().enumerate().filter(|(_, s)| gets(s) && s.0.name != from.0.name && off(s.1 .0, from.1 .0) > far * least).map(|(i, s)| ((off(s.1 .0, from.1 .0) - far).abs(), i)).collect())?;
    let half = [0, 1].map(|k| (from.1 .0[k] + to.1 .0[k]) / 2.0);
    // (one sets off the way home lies, where the street goes both ways: on its other side then)
    let (u, o) = (from.1 .1.to_radians().sin_cos(), from.0.half);
    let away = (to.1 .0[0] - from.1 .0[0]) * u.1 + (to.1 .0[1] - from.1 .0[1]) * u.0 < 0.0;
    let begin = if away && from.0.two_way { ([from.1 .0[0] - u.0 * o, from.1 .0[1] + u.1 * o], from.1 .1 + 180.0) } else { from.1 };
    // a large road where it comes nearest to the middle of the way: a somewhat smaller one that is nearer goes before it
    let main = plan.roads.iter().filter(|r| (1.0..4.6).contains(&r.rank) && !r.link && !r.stub && len(&r.line) > 150.0).filter_map(|r| r.line.windows(2).flat_map(|w| { let n = ((w[1][0] - w[0][0]).long(w[1][1] - w[0][1]) / 40.0).ceil().max(1.0); (0..=n as usize).map(move |i| { let t = i as f64 / n; [w[0][0] + (w[1][0] - w[0][0]) * t, -(w[0][1] + (w[1][1] - w[0][1]) * t)] }) }).min_by(|a, b| off(*a, half).total_cmp(&off(*b, half))).map(|p| (r, p))).filter(|m| off(m.1, half) < far).min_by(|a, b| { let of = |m: &(_, [f64; 2])| { let (r, p): (&std::sync::Arc<crate::plan::Road>, _) = *m; r.rank + off(p, half) / far * 8.0 }; of(a).total_cmp(&of(b)) });
    let zones: Vec<Value> = main.iter().map(|(r, m)| { let [x, y] = m.map(f64::round); let s = 250.0; json!({ "id": "rush", "name": if !named(&r.name) { "Rush hour".into() } else { format!("Rush hour on {}", r.name) }, "kind": "traffic", "polygon": [[x - s, y - s], [x + s, y - s], [x + s, y + s], [x - s, y + s]], "traffic": { "density": 0.4, "densityMax": 0.55, "obeyRate": 0.95 } }) }).collect();
    let point = |id: &str, kind: &str, name: &str, m: ([f64; 2], f64)| json!({ "id": id, "kind": kind, "name": name, "mode": "drive", "at": m.0.map(|v| (v * 10.0).round() / 10.0), "yaw_deg": m.1.round() });
    Some(json!({
        "id": "evening", "name": "Home through the rush hour", "mode": "drive", "start": "work", "finish": "home",
        "defaults": { "time": "sunset-45m", "weather": "rain" }, "simulations": [{ "kind": "traffic", "density": "light" }],
        "points": { "version": 1, "points": [point("work", "start", &from.0.name, begin), point("home", "finish", &to.0.name, to.1)] },
        "zones": { "version": 1, "zones": zones },
    }))
    })
    })
}
/// what a level of `OURS` did not find
fn lacks(id: &str) -> &'static str { if id == "errands" { "There are no shops here that one can drive to" } else { "There are no two streets here that one can drive between" } }
/// a road with a name of its own (the maps write one without as «unnamed»)
fn named(name: &str) -> bool { !name.is_empty() && !name.starts_with('«') }

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Game;
    fn world() -> Game { let mut g = Game::bare(); g.world.enter("drive", None).unwrap(); g }
    fn doc(more: Value) -> Value { let mut v = json!({ "id": "l", "points": { "points": [{ "id": "a", "name": "A", "kind": "start", "at": [40, 20], "yaw_deg": 90 }, { "id": "sky", "name": "Sky", "kind": "start", "mode": "fly", "at": [0, 0], "z": 200, "yaw_deg": 0 }, { "id": "f", "name": "the End", "kind": "finish", "at": [40, 220], "yaw_deg": 90 }] } }); for (k, x) in more.as_object().unwrap() { v[k] = x.clone() } v }
    #[test]
    fn a_level_sets_what_it_says_and_tells_what_it_cannot() {
        let mut g = world();
        let d = g.world.open_level(&doc(json!({ "start": "a", "defaults": { "time": "18:30", "weather": "rain", "season": "fall", "upkeep": "spotless" }, "placements": [{ "asset": "x", "at": [0, 0] }], "simulations": [{ "kind": "traffic", "density": "rush" }, { "kind": "birds" }], "program": "crofton/jam.ts" })));
        assert!(d.ok && d.program.as_deref() == Some("crofton/jam.ts"));
        assert_eq!(d.applied, ["time 18:30", "weather rain", "season fall", "traffic", "start a"]);
        assert_eq!(d.skipped.iter().map(|s| s.0.as_str()).collect::<Vec<_>>(), ["upkeep", "placements", "simulation:birds"]);
        assert!(g.world.weather.choice == Choice::Rain && g.world.season_asked() == Some(3));
        // at the point, and north
        let (p, f) = (g.world.here(), g.world.heading().0);
        assert!((p[0] - 40.0).abs() < 0.1 && (p[2] + 20.0).abs() < 0.1 && f[1] < -0.99, "{p:?} {f:?}");
        // one that is for another map does nothing at all
        let d = g.world.open_level(&doc(json!({ "world": "elsewhere", "defaults": { "weather": "clear" } })));
        assert!(!d.ok && d.skipped[0].0 == "world" && g.world.weather.choice == Choice::Rain);
        let d = g.world.open_level(&doc(json!({ "start": "nowhere", "defaults": { "weather": "frogs", "time": "noon" } })));
        assert_eq!(d.skipped.iter().map(|s| s.0.as_str()).collect::<Vec<_>>(), ["time", "weather", "start"]);
    }
    #[test]
    fn one_begins_in_the_air_and_comes_to_an_end() {
        let mut g = world();
        g.world.open_level(&doc(json!({ "start": "sky" })));
        assert!(g.world.fly.as_ref().is_some_and(|f| f.eye == [0.0, 200.0, 0.0] && f.at[0] > 20.0 && f.at[2].abs() < 1e-6));
        g.world.open_level(&doc(json!({ "start": "a", "finish": "f", "mode": "drive" })));
        assert!(g.world.fly.is_none() && g.world.board.waypoint == Some(([40.0, -220.0], "the End".into())));
        tick(&mut g.world, 0.1);
        assert!(g.world.board.end.is_none());
        g.world.place(40.0, -212.0, 0.0);
        tick(&mut g.world, 0.1);
        assert!(g.world.board.end.as_deref() == Some("You are at the End") && g.world.board.waypoint.is_none());
        tick(&mut g.world, 8.1);
        assert!(g.world.board.end.is_none());
    }
    #[test]
    fn a_map_is_as_it_was_after_a_level() {
        let mut g = world();
        g.world.set_points(&json!({ "points": [{ "id": "own", "name": "Own", "kind": "start", "at": [1, 2], "yaw_deg": 0 }] }));
        g.world.board.folded = true;
        g.world.open_level(&doc(json!({ "name": "One", "start": "a", "finish": "f", "simulations": [{ "kind": "traffic", "density": "rush" }] })));
        // (another one straight after it does not take the first one's points for the map's)
        g.world.open_level(&doc(json!({ "name": "Two", "start": "a" })));
        assert!(g.world.points().unwrap().get("own").is_none() && g.world.board.title == "Two");
        assert_eq!(g.world.play_level("sprint"), Begun::Unknown);
        assert!(g.world.points().unwrap().get("own").is_some() && g.world.zones().is_none() && g.world.board.title.is_empty() && g.world.board.folded);
        // no streets: it says so, and the level that is played goes on
        g.world.open_level(&doc(json!({ "name": "Two", "start": "a" })));
        assert!(g.world.play_level("evening") == Begun::No && g.world.board.title == "Two" && g.world.said == [lacks("evening")] && !g.world.level_gone());
    }
    #[test]
    fn the_player_has_their_own_hour_and_weather_again() {
        let mut g = world();
        g.world.weather.choose(Choice::Clear);
        let (date, light) = (g.world.date, g.world.numbers());
        let rainy = doc(json!({ "preset": { "exposure": 0.2, "TIME_RATE": 60 }, "defaults": { "time": "03:00", "weather": "rain", "season": "winter" } }));
        g.world.open_level(&rainy);
        assert!(g.world.date != date && g.world.season_asked() == Some(0));
        for _ in 0..50 { g.frame(0.1); }
        g.world.close_level();
        assert!(g.world.date == date && g.world.weather.choice == Choice::Clear && g.world.numbers() == light && g.world.season_asked().is_some());
        // but what they chose while it was played stays
        g.world.open_level(&rainy);
        g.frame(0.1);
        g.world.weather.choose(Choice::Snow);
        g.world.set_time("12:00");
        let noon = g.world.date;
        g.frame(0.1);
        g.world.close_level();
        assert!((g.world.date - noon).abs() < 60_000.0 && g.world.weather.choice == Choice::Snow);
    }
    #[test]
    fn one_level_comes_after_another() {
        let mut g = world();
        g.world.weather.choose(Choice::Clear);
        let hunt = json!({ "targets": [{ "id": "p", "what": "a park", "at": [100, 0] }, { "id": "q", "what": "a cafe", "at": [0, 100], "on": "Main Street" }], "radius": 10 });
        g.world.learn_levels(&[doc(json!({ "id": "one", "start": "a", "hunt": hunt, "limit_s": 60, "next": "two", "onFail": "three" })), json!({ "id": "two", "name": "Two", "defaults": { "weather": "rain" } }), json!({ "id": "three", "name": "Three" })]);
        assert_eq!(g.world.play_level("one"), Begun::Yes);
        tick(&mut g.world, 0.1);
        let b = &g.world.board;
        assert_eq!((b.todo.len(), b.pins.len(), b.score.as_str(), b.hints[1].as_str()), (2, 2, "0 of 2, 0:59 left", "a cafe, north-west, really close, on Main Street"));
        for (x, y) in [(100.0, 3.0), (0.0, 97.0)] { g.world.place(x, -y, 0.0); tick(&mut g.world, 0.1) }
        assert!(g.world.board.end.as_deref() == Some("You have found them all") && g.world.board.todo.is_empty() && g.world.board.pins.is_empty());
        tick(&mut g.world, 4.0);
        assert!(g.world.board.title != "Two");
        tick(&mut g.world, 1.1);
        assert!(g.world.board.title == "Two" && g.world.weather.choice == Choice::Rain && g.world.board.end.is_none());
        g.world.close_level();
        // what was before the first of them is there again
        assert!(g.world.weather.choice == Choice::Clear && g.world.points().unwrap().list.is_empty());
        // too late
        g.world.play_level("one");
        tick(&mut g.world, 61.0);
        assert!(g.world.board.end.as_deref() == Some("Time is up"));
        tick(&mut g.world, 5.1);
        assert_eq!(g.world.board.title, "Three");
        // whoever leaves goes nowhere else
        g.world.play_level("one");
        tick(&mut g.world, 61.0);
        g.world.close_level();
        tick(&mut g.world, 9.0);
        assert!(g.world.board.title.is_empty());
    }
    #[test]
    fn errands_are_at_the_road_before_a_shop() {
        let shop = |name: &str, x: f64, y: f64| json!({ "kind": "shop=bakery", "name": name, "x": x, "y": y });
        let m = |pois: Vec<Value>| Plan::read(&json!({ "branches": [{ "id": "r", "name": "Main Street", "highway": "tertiary", "lanes": 2, "coords": [[0, 0, 30], [1000, 0, 30]], "length_m": 1000 }], "pois": pois }));
        let four = || vec![shop("A", 100.0, 40.0), shop("B", 500.0, 30.0), shop("B2", 510.0, 30.0), shop("C", 900.0, -50.0), shop("Far off the road", 300.0, 400.0)];
        let l = errands(&m(four()), None, [0.0, 0.0], 6, 1800.0).unwrap();
        let t = l["hunt"]["targets"].as_array().unwrap();
        assert_eq!(t.len(), 3);
        assert!(t.iter().all(|t| t["at"][1].as_f64().unwrap().abs() < 0.2 && t["on"] == "Main Street" && t["what"].as_str().unwrap().ends_with(", a bakery shop")), "{t:?}");
        assert!(errands(&m(four()[..2].to_vec()), None, [0.0, 0.0], 6, 1800.0).is_none());
    }
    /// Every file comes `late` seconds after it was asked for; `bad`: which never do well, `never`: which never come at all
    struct Shop { now: std::rc::Rc<std::cell::Cell<f64>>, late: f64, bad: &'static str, never: &'static str, streets: bool, out: Vec<(f64, crate::files::Work<crate::site::Ground>)> }
    impl crate::files::Files<crate::site::Ground> for Shop {
        fn want(&mut self, w: crate::files::Work<crate::site::Ground>) { let late = match &w.name { None => 0.0, Some(n) if !self.never.is_empty() && n.contains(self.never) => f64::INFINITY, _ => self.late }; self.out.push((self.now.get() + late, w)) }
        fn arrived(&mut self, _: bool) -> Option<crate::site::Ground> {
            let w = self.out.remove(self.out.iter().position(|o| o.0 <= self.now.get())?).1;
            // (two squares side by side, a street in each and one that joins them; the ground itself never comes)
            let road = |id: &str, x: f64, l: f64| json!({ "id": id, "name": id, "highway": "residential", "lanes": 2, "coords": [[x, 100, 30], [x + l, 100, 30]], "length_m": l });
            let b = match w.name.as_deref() {
                None => Ok(vec![]),
                Some(n) if !n.starts_with("vt/") || !self.bad.is_empty() && n.contains(self.bad) => Err("no answer".into()),
                Some(n) => Ok(json!({ "branches": if !self.streets { vec![] } else if n.ends_with("/0_0.json") { vec![road("First", 100.0, 300.0), road("Join", 400.0, 590.0)] } else { vec![road("Second", 1000.0, 300.0)] } }).to_string().into_bytes()),
            };
            Some(w.make(b).finish())
        }
    }
    /// a map in two squares whose files are slow, with a car on it, and its clock
    fn slow(late: f64, bad: &'static str, never: &'static str, streets: bool) -> (Game, std::rc::Rc<std::cell::Cell<f64>>) {
        let b = piedmont_core::geo::tile_bounds(14, 9401, 4641);
        let list: Vec<_> = (0..9).map(|i| json!({ "z": 14, "x": 9400 + i % 3, "y": 4640 + i / 3, "dem": { "zmin": 20, "zscale": 1 }, "naip": false })).collect();
        let m = json!({ "slug": "x", "bbox": [-2000, -2000, 2000, 2000], "frame": { "anchor": { "lon": (b[0] + b[2]) / 2.0, "lat": (b[1] + b[3]) / 2.0, "h": 0 } }, "layers": { "pyramid": { "dir": "pyr", "zmax": 14, "zmin": 14, "list": list } }, "vt": { "dir": "vt/0", "size_m": 1000, "cells": [{ "x": 0, "y": 0 }, { "x": 1, "y": 0 }] } });
        let now = std::rc::Rc::new(std::cell::Cell::new(0.0));
        let mut g = world();
        g.world.site = Some(crate::site::Site::read(m.to_string(), Default::default(), Box::new(Shop { now: now.clone(), late, bad, never, streets, out: vec![] })).unwrap());
        g.world.weather.choose(Choice::Clear);
        (g, now)
    }
    fn turn(g: &mut Game, now: &std::cell::Cell<f64>, s: f64) { for _ in 0..(s * 20.0) as usize { now.set(now.get() + 0.05); g.frame(0.05); } }
    fn waits(g: &Game) -> bool { g.world.level_waits() && g.world.board.goal == GETTING && g.world.board.title == OURS[0].1 && g.world.weather.choice == Choice::Clear }
    fn told(g: &Game, what: &str) -> bool { g.world.said.iter().any(|s| s == what) }
    #[test]
    fn a_level_waits_for_the_map_and_begins_by_itself() {
        let (mut g, now) = slow(6.0, "", "", true);
        turn(&mut g, &now, 1.0);
        // nobody knows yet, so nobody says that it cannot be
        assert!(g.world.level_lacks("evening").is_none() && g.world.play_level("evening") == Begun::Soon && waits(&g));
        turn(&mut g, &now, 4.0);
        assert!(waits(&g));
        turn(&mut g, &now, 4.0);
        assert!(!g.world.level_waits() && g.world.board.title == OURS[0].1 && g.world.board.waypoint.is_some() && g.world.weather.choice == Choice::Rain && !g.world.level_gone(), "{:?} {:?}", g.world.said, g.world.board.goal);
    }
    #[test]
    fn whoever_goes_back_to_driving_waits_no_longer() {
        let (mut g, now) = slow(6.0, "", "", true);
        for left in ["", "sprint"] { g.world.play_level("evening"); assert!(waits(&g)); if left.is_empty() { g.world.close_level() } else { g.world.play_level(left); } assert!(!g.world.level_waits() && g.world.board.title.is_empty() && g.world.board.goal.is_empty()) }
        turn(&mut g, &now, 15.0);
        assert!(g.world.weather.choice == Choice::Clear && g.world.board.title.is_empty());
    }
    #[test]
    fn a_level_is_refused_once_all_is_known_and_nothing_is_changed() {
        let (mut g, now) = slow(3.0, "", "", false);
        let date = g.world.date;
        g.world.play_level("evening");
        turn(&mut g, &now, 8.0);
        assert!(told(&g, lacks("evening")) && !told(&g, LOST) && g.world.level_gone() && !g.world.level_gone());
        assert!(g.world.board.title.is_empty() && g.world.board.goal.is_empty() && g.world.weather.choice == Choice::Clear && (g.world.date - date).abs() < 60_000.0);
        // and now it is known beforehand
        assert!(g.world.level_lacks("evening") == Some(lacks("evening")) && g.world.play_level("evening") == Begun::No);
    }
    #[test]
    fn a_square_that_does_not_load_is_not_waited_for_for_ever() {
        // it fails, or it does not even do that
        for (bad, never, most) in [("/0_0", "", 60.0), ("", "/0_0", 60.0)] {
            let (mut g, now) = slow(1.0, bad, never, true);
            g.world.play_level("evening");
            while g.world.level_waits() && now.get() < 400.0 { turn(&mut g, &now, 0.5) }
            println!("bad \"{bad}\", never \"{never}\": given up after {:.1} s, {:?}", now.get(), g.world.said);
            assert!(now.get() < most && told(&g, LOST) && !told(&g, lacks("evening")) && g.world.level_gone() && g.world.board.title.is_empty() && g.world.weather.choice == Choice::Clear);
            // it may be tried again
            assert!(g.world.level_lacks("evening").is_none() && g.world.play_level("evening") == Begun::Soon);
        }
    }
    #[test]
    fn a_level_begins_on_what_did_load_where_that_is_enough() {
        let (mut g, now) = slow(1.0, "/1_0", "", true);
        g.world.play_level("evening");
        while g.world.level_waits() && now.get() < 400.0 { turn(&mut g, &now, 0.5) }
        assert!(now.get() < 60.0 && g.world.weather.choice == Choice::Rain && g.world.board.waypoint.is_some() && !told(&g, LOST) && !g.world.level_gone());
    }
    #[test]
    fn an_evening_is_made_of_the_streets_there_are() {
        let road = |id: &str, class: &str, x: f64, y: f64| json!({ "id": id, "name": id, "highway": class, "lanes": 2, "coords": [[x, y, 30], [x + 300.0, y, 30]], "length_m": 300 });
        let of = |r: Vec<Value>| evening(&Plan::read(&json!({ "branches": r })), None, [0.0, 0.0], 1500.0);
        // (a lane that joins them, or none of them led anywhere)
        let all = || vec![json!({ "id": "join", "name": "", "highway": "tertiary", "lanes": 2, "coords": [[0, 0, 30], [6000, 0, 30]], "length_m": 6000 }), road("Shut", "residential", 0.0, 60.0), road("First", "residential", 0.0, 0.0), road("Second", "residential", 1400.0, 0.0), road("Third", "residential", 5000.0, 0.0), road("Pike", "primary", 700.0, 300.0)];
        let l = of(all()).unwrap();
        assert_eq!((l["points"]["points"][0]["name"].as_str(), l["points"]["points"][1]["name"].as_str(), l["zones"]["zones"][0]["name"].as_str()), (Some("First"), Some("Second"), Some("Rush hour on Pike")));
        assert_eq!(l, of(all()).unwrap());
        let mut g = world();
        let d = g.world.open_level(&l);
        assert!(d.ok && d.skipped.is_empty() && d.applied.iter().any(|a| a == "start work"), "{d:?}");
        assert!(g.world.zones().unwrap().density([850.0, 300.0]) >= 0.4);
        assert!(of(vec![road("Only", "residential", 0.0, 0.0)]).is_none());
    }
}
