//! A level: a map dressed as a document says, and where one begins on it (`game/world/level.ts`, and `openLevel` and
//! `goToStart` of `main.ts`). Every part is done on its own and told of: one that cannot be done does not stop the others.
//! What stands on the map for good is in its papers: `points.json` and `zones.json`. `evening` makes a level for any map.
use crate::{fly::Fly, modes::place::From, plan::Plan, points::{Point, Points}, weather::Choice, zones::{self, Busy, Zone, Zones}, World};
use piedmont_core::{jsmath::Rng, Long};
use serde_json::{json, Value};
use std::f64::consts::FRAC_PI_2;

/// what the papers and the level say of places and of how busy it is
#[derive(Default)]
struct Places { points: Points, /** the vehicles that stand at points: which point, and its number; none: there is no room for it */ out: Vec<(String, Option<u32>)>, own: Vec<Zone>, /** how busy it is everywhere */ floor: f64, zones: Option<Zones>, /** the streets and the zones the cars were put on the roads for */ laid: Option<(u32, u32)>, finish: Option<Point>, /** s the last word is still to be read */ word: f64, /** how it was before the level that is played */ before: Option<Before>, /** the cars are to be as many as there were again */ back: bool, /** s each car has stood */ stood: Vec<f64> }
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
/// s the last word of a level stands there
const WORD: f64 = 8.0;
/// the levels that come with the engine, each made by rule on whatever map is open: id, title, and what people read of it
pub const OURS: &[(&str, &str, &str)] = &[("evening", "Home through the rush hour", "Rain, an hour before dark, and everybody is on the road. Drive home.")];
/// Junctions that are full on every side never empty by themselves, and then a jam stands for good. So a car that has stood for so many
/// s, longer than any light is red, goes home if the player is so many m away.
const STUCK: f64 = 80.0;
const UNSEEN: f64 = 150.0;
/// ms the clock goes in a picture at most by itself
const LEAP: f64 = 120_000.0;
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
    /// Plays one of `OURS` and leaves the level that was played. False: there is none of that name, it may be a program's.
    pub fn play_level(&mut self, id: &str) -> bool {
        self.close_level();
        if !OURS.iter().any(|o| o.0 == id) { return false }
        let h = self.here();
        match self.site.as_ref().and_then(|s| evening(&s.plan, [h[0], -h[2]], 1500.0)) {
            Some(l) => for (part, why) in self.open_level(&l).skipped { self.said.push(format!("{part}: {why}")) },
            None => self.said.push("There are no two streets with a name here to drive between".into()),
        }
        true
    }
    /// The map's own points, zones and cars again, and the player's hour, weather and light, but for what they have chosen since. (In the
    /// web game the hour and the weather of a level stay.)
    pub fn close_level(&mut self) {
        let Some(b) = self.places().before.take() else { return };
        if let Some(d) = b.date.filter(|_| (self.date - b.last).abs() < LEAP) { self.date = d }
        if self.weather.choice == b.rains { self.weather.choose(b.weather) }
        self.looks_back(b.looks);
        let out = std::mem::take(&mut self.places().out);
        for n in out.into_iter().filter_map(|o| o.1) { self.unleave(n) }
        let p = self.places();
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
        self.places().finish = end;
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
    if let Some(f) = p.finish.take_if(|f| (f.at[0] - here[0]).long(f.at[1] + here[2]) < THERE) {
        (w.board.waypoint, w.board.goal) = (None, String::new());
        w.board.end = Some(if f.note.is_empty() { format!("You are at {}", f.name) } else { f.note });
        p.word = WORD
    } else if p.word > 0.0 { p.word -= dt; if p.word <= 0.0 { w.board.end = None } }
    w.put(p)
}

/// A small level for any map: home through the rush hour, in the rain before sunset. It begins on a quiet street and ends on
/// another about `far` metres away, with the busiest main road between them jammed for a stretch. From data to data: what a file
/// of a level says, with its own points and zones in it. None: there are no two such streets.
pub fn evening(plan: &Plan, about: [f64; 2], far: f64) -> Option<Value> {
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
    let streets: Vec<_> = plan.roads.iter().filter(|r| (rank..=7.5).contains(&r.rank) && !r.link && named(&r.name) && !r.round && r.decks.is_empty() && r.low.is_empty() && len(&r.line) > 80.0).filter_map(|r| mid(r).map(|m| (r, m))).collect();
    let off = |a: [f64; 2], b: [f64; 2]| (a[0] - b[0]).long(a[1] - b[1]);
    // (a street that is shut to cars at both ends, or that leads nowhere on this map, is no place to begin or to end)
    let joined = |r: &crate::plan::Road| [r.line[0], r.line[r.line.len() - 1]].iter().any(|e| plan.roads.iter().any(|o| o.id != r.id && o.rank <= 7.5 && o.line.windows(2).any(|w| {
        let (d, p) = ([w[1][0] - w[0][0], w[1][1] - w[0][1]], [e[0] - w[0][0], e[1] - w[0][1]]);
        let t = ((p[0] * d[0] + p[1] * d[1]) / (d[0] * d[0] + d[1] * d[1]).max(1e-9)).clamp(0.0, 1.0);
        (p[0] - d[0] * t).long(p[1] - d[1] * t) < o.half + 3.0
    })));
    let first = |mut v: Vec<(f64, usize)>| { v.sort_by(|a, b| a.0.total_cmp(&b.0)); v.into_iter().find(|s| joined(streets[s.1].0)).map(|s| &streets[s.1]) };
    let from = first(streets.iter().enumerate().map(|(i, s)| (off(s.1 .0, about), i)).collect())?;
    let to = first(streets.iter().enumerate().filter(|(_, s)| s.0.name != from.0.name && off(s.1 .0, from.1 .0) > far * least).map(|(i, s)| ((off(s.1 .0, from.1 .0) - far).abs(), i)).collect())?;
    let half = [0, 1].map(|k| (from.1 .0[k] + to.1 .0[k]) / 2.0);
    // a large road where it comes nearest to the middle of the way: a somewhat smaller one that is nearer goes before it
    let main = plan.roads.iter().filter(|r| (1.0..4.6).contains(&r.rank) && !r.link && len(&r.line) > 150.0).filter_map(|r| r.line.windows(2).flat_map(|w| { let n = ((w[1][0] - w[0][0]).long(w[1][1] - w[0][1]) / 40.0).ceil().max(1.0); (0..=n as usize).map(move |i| { let t = i as f64 / n; [w[0][0] + (w[1][0] - w[0][0]) * t, -(w[0][1] + (w[1][1] - w[0][1]) * t)] }) }).min_by(|a, b| off(*a, half).total_cmp(&off(*b, half))).map(|p| (r, p))).filter(|m| off(m.1, half) < far).min_by(|a, b| { let of = |m: &(_, [f64; 2])| { let (r, p): (&std::sync::Arc<crate::plan::Road>, _) = *m; r.rank + off(p, half) / far * 8.0 }; of(a).total_cmp(&of(b)) });
    let zones: Vec<Value> = main.iter().map(|(r, m)| { let [x, y] = m.map(f64::round); let s = 250.0; json!({ "id": "rush", "name": if !named(&r.name) { "Rush hour".into() } else { format!("Rush hour on {}", r.name) }, "kind": "traffic", "polygon": [[x - s, y - s], [x + s, y - s], [x + s, y + s], [x - s, y + s]], "traffic": { "density": 0.4, "densityMax": 0.55, "obeyRate": 0.95 } }) }).collect();
    let point = |id: &str, kind: &str, name: &str, m: ([f64; 2], f64)| json!({ "id": id, "kind": kind, "name": name, "mode": "drive", "at": m.0.map(|v| (v * 10.0).round() / 10.0), "yaw_deg": m.1.round() });
    Some(json!({
        "id": "evening", "name": "Home through the rush hour", "mode": "drive", "start": "work", "finish": "home",
        "defaults": { "time": "sunset-45m", "weather": "rain" }, "simulations": [{ "kind": "traffic", "density": "light" }],
        "points": { "version": 1, "points": [point("work", "start", &from.0.name, from.1), point("home", "finish", &to.0.name, to.1)] },
        "zones": { "version": 1, "zones": zones },
    }))
    })
}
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
        assert!(!g.world.play_level("sprint"));
        assert!(g.world.points().unwrap().get("own").is_some() && g.world.zones().is_none() && g.world.board.title.is_empty() && g.world.board.folded);
        // no streets: it says so, and it was a level all the same
        assert!(g.world.play_level("evening"));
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
    fn an_evening_is_made_of_the_streets_there_are() {
        let road = |id: &str, class: &str, x: f64, y: f64| json!({ "id": id, "name": id, "highway": class, "lanes": 2, "coords": [[x, y, 30], [x + 300.0, y, 30]], "length_m": 300 });
        let of = |r: Vec<Value>| evening(&Plan::read(&json!({ "branches": r })), [0.0, 0.0], 1500.0);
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
