//! What the map says stands about: signs and signals, benches, hydrants and the like, and what runs along the ground:
//! fences, walls, hedges and guard rails (`street`, `signals` and `barriers` of a manifest). Metres east and SOUTH.
use piedmont_core::Long;
use serde_json::Value;
use std::sync::Arc;

type P = [f64; 2];
type S = [f64; 3];
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum What { Stop, GiveWay, School, SchoolEnd, Exit, Signal, Bench, Bin, Hydrant, BusStop, Shelter, Bollard, Rack, Table, Flagpole, Fountain, PostBox, Machine, Clock, Lamp, Stone }
/// `yaw`: the way it faces, clockwise from north, where the map says it; `arm`: how far a signal reaches out, over so many `lanes`
#[derive(Clone, Copy, Debug)]
pub struct Stand { pub what: What, pub at: P, pub yaw: Option<f64>, pub arm: f64, pub lanes: u8 }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Run { Boards, Mesh, Bars, Rails, Wall, Holds, Hedge, Guard, Jersey, Cable }
/// `up`: how high the map says the foot of it is at each of its corners, for what stands on a deck; nothing where it does not say
#[derive(Debug)]
pub struct Barrier { pub run: Run, pub line: Vec<P>, pub up: Vec<f64>, pub high: f64 }
/// The names on a junction's post: each with the bearing its street runs at, and the corners it may stand at, the best first.
#[derive(Debug)]
pub struct Named { pub at: P, pub corners: Vec<P>, pub blades: Vec<(String, f64)> }
#[derive(Debug, Default)]
pub struct Stood { pub stands: Vec<Stand>, pub barriers: Vec<Arc<Barrier>>, pub names: Vec<Arc<Named>> }

const TYPE: &[(&str, &str)] = &[("Street", "St"), ("Avenue", "Ave"), ("Road", "Rd"), ("Drive", "Dr"), ("Lane", "Ln"), ("Court", "Ct"), ("Boulevard", "Blvd"), ("Place", "Pl"), ("Parkway", "Pkwy"), ("Circle", "Cir"), ("Highway", "Hwy"), ("Terrace", "Ter"), ("Square", "Sq"), ("Trail", "Trl"), ("Expressway", "Expy"), ("Freeway", "Fwy"), ("Turnpike", "Tpke"), ("Crossing", "Xing"), ("Alley", "Aly")];
const QUARTER: &[(&str, &str)] = &[("Northwest", "NW"), ("Northeast", "NE"), ("Southwest", "SW"), ("Southeast", "SE"), ("North", "N"), ("South", "S"), ("East", "E"), ("West", "W")];
/// a street's name as its sign spells it (`signName` in world/streetfacts.ts): the type and the quarter of the town shortened, the name itself whole
pub fn sign_name(name: &str) -> String {
    let short = |of: &'static [(&str, &str)], w: &str| of.iter().find(|t| t.0 == w).map(|t| t.1);
    let mut w: Vec<&str> = name.split_whitespace().collect();
    let mut end = w.len().saturating_sub(1);
    if end > 0 { if let Some(q) = short(QUARTER, w[end]) { w[end] = q; end -= 1 } }
    if end > 0 { if let Some(q) = short(TYPE, w[end]) { w[end] = q } }
    if end > 1 { if let Some(q) = short(QUARTER, w[0]) { w[0] = q } }
    w.join(" ")
}

fn n(v: &Value) -> f64 { v.as_f64().unwrap_or(0.0) }
impl Stood {
    /// one thing of the manifest's `street`, one of its `barriers`, or all of its `signals`
    pub fn take(&mut self, kind: &str, b: &Value) {
        let at = |b: &Value| [n(&b["x"]), -n(&b["y"])];
        let tag = |k: &str| b["tags"][k].as_str().unwrap_or("");
        match kind {
            "street" => {
                let what = match b["kind"].as_str().unwrap_or("") {
                    "bench" => What::Bench, "bin" => What::Bin, "hydrant" if !matches!(tag("fire_hydrant:type"), "underground" | "wall" | "pipe") => What::Hydrant,
                    "bus_stop" => if tag("shelter") == "yes" || tag("covered") == "yes" { What::Shelter } else { What::BusStop },
                    "bollard" => What::Bollard, "bike_rack" => What::Rack, "picnic_table" => What::Table, "flagpole" => What::Flagpole, "fountain" => What::Fountain, "post_box" => What::PostBox,
                    "vending" | "cabinet" | "phone" => What::Machine, "clock" => What::Clock, "lamp" => What::Lamp, "memorial" | "monument" => What::Stone, _ => return,
                };
                let yaw = b["tags"]["direction"].as_f64().or_else(|| { let d = tag("direction"); d.parse().ok().or_else(|| ["N", "NE", "E", "SE", "S", "SW", "W", "NW"].iter().position(|q| *q == d).map(|i| i as f64 * 45.0)) });
                self.stands.push(Stand { what, at: at(b), yaw, arm: 0.0, lanes: 0 });
            }
            "signals" => {
                for s in b["signs"].as_array().into_iter().flatten() {
                    let what = match s["kind"].as_str().unwrap_or("") { "stop" => What::Stop, "give_way" => What::GiveWay, "school" => What::School, "school_end" => What::SchoolEnd, "exit" => What::Exit, _ => continue };
                    self.stands.push(Stand { what, at: at(s), yaw: s["yaw_deg"].as_f64(), arm: 0.0, lanes: 0 });
                }
                for m in b["masts"].as_array().into_iter().flatten() { self.stands.push(Stand { what: What::Signal, at: at(m), yaw: m["yaw_deg"].as_f64(), arm: m["arm_m"].as_f64().unwrap_or(4.7), lanes: n(&m["lanes"]).clamp(1.0, 6.0) as u8 }) }
            }
            "names" => for j in b["list"].as_array().into_iter().flatten() {
                let blades: Vec<(String, f64)> = j["blades"].as_array().into_iter().flatten().filter_map(|l| Some((sign_name(l["full"].as_str().filter(|s| !s.is_empty()).or(l["text"].as_str())?), n(&l["yaw_deg"])))).collect();
                let corners: Vec<P> = j["corners"].as_array().into_iter().flatten().map(at).collect();
                let many = blades.len();
                // (the bake says so of a street without a name, and no town puts that on a sign)
                let blades: Vec<_> = blades.into_iter().filter(|l| !l.0.starts_with('\u{ab}')).collect();
                if many > 1 && !blades.is_empty() && !corners.is_empty() { self.names.push(Arc::new(Named { at: at(j), corners, blades })) }
            },
            "barriers" => {
                let line: Vec<P> = b["coords"].as_array().into_iter().flatten().map(|c| [n(&c[0]), -n(&c[1])]).collect();
                let of = b["material"].as_str().unwrap_or("");
                let run = match b["kind"].as_str().unwrap_or("") {
                    "wall" => Run::Wall, "retaining_wall" => Run::Holds, "hedge" => Run::Hedge, "guard_rail" => Run::Guard, "jersey_barrier" => Run::Jersey, "cable_barrier" => Run::Cable,
                    "fence" => match of { "chain_link" | "wire" | "chain" | "net" | "barbed_wire" | "grate" => Run::Mesh, "wood" | "slatted" | "plastic" | "ipe;steel;stainless_steel" => Run::Boards, "split_rail" => Run::Rails, "stone" | "concrete" => Run::Wall, "" => if (line.first().map_or(0.0, |p| p[0]) * 10.0) as i64 % 3 == 0 { Run::Bars } else { Run::Mesh }, _ => Run::Bars },
                    _ => return,
                };
                let up: Vec<f64> = if matches!(run, Run::Guard | Run::Jersey | Run::Cable) { b["coords"].as_array().into_iter().flatten().filter_map(|c| c[2].as_f64()).collect() } else { vec![] };
                if line.len() > 1 { self.barriers.push(Arc::new(Barrier { run, up: if up.len() == line.len() { up } else { vec![] }, line, high: b["height_m"].as_f64().unwrap_or(match run { Run::Jersey => 0.81, Run::Cable => 0.75, _ => 1.5 }).clamp(0.4, 6.0) })) }
            }
            _ => {}
        }
    }
    pub fn weight(&self) -> usize { self.stands.len() * 56 + self.barriers.iter().map(|b| 84 + b.line.len() * 16 + b.up.len() * 8).sum::<usize>() + self.names.iter().map(|b| 90 + b.corners.len() * 16 + b.blades.len() * 56).sum::<usize>() }
}
/// Something that stops whoever runs into it: how thick and how high it is, from the ground at `y`; `run`: half the way
/// it goes along, if it is no post but a piece of a wall; `hold`: J of a vehicle that it takes to break it (`wreck.rs`), and
/// what then comes off weighs `mass` kg; `tree`: how high it is, if it is one; `arm`: the end
/// of what sticks out of it: east, up and south of its foot; `made`: what is heard when it breaks
#[derive(Clone, Copy, Debug)]
pub struct Post { pub at: P, pub y: f64, pub r: f64, pub high: f64, pub run: P, pub hold: f64, pub mass: f64, /** half of how thick a trunk is where a car meets it, as it is drawn, m; 0: `r` */ pub bark: f64, pub tree: f64, pub arm: S, pub made: Made }
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Made { Wood, #[default] Metal, Stone, Glass }
impl Post {
    pub fn new(at: P, y: f64, r: f64, high: f64) -> Post { Post { at, y, r, high, run: [0.0; 2], hold: f64::INFINITY, mass: 100.0, bark: 0.0, tree: 0.0, arm: [0.0; 3], made: Made::default() } }
    pub fn of(self, made: Made) -> Post { Post { made, ..self } }
    /// one that breaks: how many kJ of a vehicle that takes, and how many kg come off
    pub fn breaks(self, kj: f64, mass: f64) -> Post { Post { hold: kj * 1000.0, mass, ..self } }
    /// from a little under the ground
    pub(crate) fn collider(&self) -> rapier3d::prelude::ColliderBuilder {
        use rapier3d::prelude::*;
        let (half, long) = (self.high as f32 / 2.0 + 0.25, self.run[0].long(self.run[1]) as f32);
        let c = if long > 0.0 { ColliderBuilder::cuboid(long, half, self.r as f32).rotation(Vector::new(0.0, (-self.run[1]).atan2(self.run[0]) as f32, 0.0)) } else { ColliderBuilder::cylinder(half, self.r as f32) };
        c.translation(Vector::new(self.at[0] as f32, self.y as f32 + half - 0.5, self.at[1] as f32))
    }
}

#[test]
fn what_stands_is_read() {
    let mut s = Stood::default();
    s.take("street", &serde_json::json!({ "kind": "bench", "x": 1, "y": 2, "tags": { "direction": "E" } }));
    s.take("street", &serde_json::json!({ "kind": "kerb", "x": 1, "y": 2 }));
    s.take("signals", &serde_json::json!({ "masts": [{ "x": 3, "y": 4, "yaw_deg": 90, "arm_m": 8.5, "lanes": 3 }], "signs": [{ "kind": "stop", "x": 5, "y": 6, "yaw_deg": 10 }, { "kind": "of tomorrow" }] }));
    s.take("barriers", &serde_json::json!({ "kind": "fence", "material": "wood", "coords": [[0, 0, 1], [2, 0, 1]] }));
    assert_eq!(s.stands.iter().map(|s| (s.what, s.at, s.yaw)).collect::<Vec<_>>(), [(What::Bench, [1.0, -2.0], Some(90.0)), (What::Stop, [5.0, -6.0], Some(10.0)), (What::Signal, [3.0, -4.0], Some(90.0))]);
    s.take("names", &serde_json::json!({ "list": [{ "x": 1, "y": 2, "corners": [{ "x": 9, "y": 9 }], "blades": [{ "text": "NORTH CAPITOL ST", "full": "North Capitol Street Northwest", "yaw_deg": 5 }, { "text": "K St", "yaw_deg": 90 }] }, { "x": 3, "y": 4, "blades": [] }] }));
    assert_eq!((s.names.len(), s.names[0].corners[0], &s.names[0].blades[..]), (1, [9.0, -9.0], &[("N Capitol St NW".to_string(), 5.0), ("K St".to_string(), 90.0)][..]));
    assert_eq!(["West Street", "The Alley", "Court", "East West Highway"].map(sign_name), ["West St", "The Aly", "Court", "E West Hwy"]);
    assert_eq!((s.barriers.len(), s.barriers[0].run, s.barriers[0].high), (1, Run::Boards, 1.5));
    for kind in ["jersey_barrier", "cable_barrier", "of tomorrow"] { s.take("barriers", &serde_json::json!({ "kind": kind, "material": null, "inferred": true, "coords": [[0, 0, 7], [2, 0, 7.5]] })) }
    assert_eq!(s.barriers[1..].iter().map(|b| (b.run, b.high, &b.up[..])).collect::<Vec<_>>(), [(Run::Jersey, 0.81, &[7.0, 7.5][..]), (Run::Cable, 0.75, &[7.0, 7.5][..])]);
}
