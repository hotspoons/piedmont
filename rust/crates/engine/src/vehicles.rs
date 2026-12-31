//! The game's vehicle files as they are: `vehicles/check.mjs` (`resolveVehicle`), `compile.ts` (`docOf`) and the parts
//! of `vehicle/vehicles.ts` and the shared engine's `physics/profiles.ts` between a file and a car that drives.
//! `tests/vehicles.rs` holds every file in the library to the numbers the TypeScript makes of it, bit for bit.
use piedmont_core::jsmath::{pow, round};
use serde_json::{Map, Value};
use std::{cell::RefCell, collections::BTreeMap};

mod files { include!(concat!(env!("OUT_DIR"), "/library.rs")); }

type Fields = Map<String, Value>;
const DEEP: usize = 8;

/// What vehicles are sorted by where one chooses among them. It comes out of the file (`Library::group`), so that one of a
/// game or a mod is where it belongs.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Group { Land, Air, Water, /** on one's own feet, or by one's own strength on wheels */ Own }
impl Group {
    pub fn name(self) -> &'static str { match self { Group::Land => "Land", Group::Air => "Air", Group::Water => "Water", Group::Own => "On foot and pedal" } }
}
/// m/s: whatever has wheels, no engine to be heard and does not get faster than this is worked by whoever is on it
const LEGS: f64 = 16.0;

/// every vehicle there is, as written
pub struct Library { /** the files that did not come with the program, as they were written */ pub given: Vec<String>, schema: Value, raw: BTreeMap<String, Value>, /** those that were filled in already: it takes a third of a millisecond each, and Tab asks for all of them */ whole: RefCell<BTreeMap<String, Result<Value, String>>> }
impl Default for Library {
    fn default() -> Self {
        let mut l = Library { given: vec![], schema: serde_json::from_str(files::SCHEMA).expect("schema.json"), raw: BTreeMap::new(), whole: RefCell::default() };
        for f in files::LIBRARY { l.add(f).expect("a vehicle of the library") }
        l.given.clear();
        l
    }
}
impl Library {
    /// A vehicle file: one vehicle, or a pack of them. One of the same id takes the place of the one there was.
    pub fn add(&mut self, text: &str) -> Result<(), String> {
        let v: Value = serde_json::from_str(text).map_err(|e| format!("This is not a vehicle file: {e}."))?;
        self.whole.borrow_mut().clear();
        let all = match &v { Value::Array(a) => a.clone(), Value::Object(o) if o.get("vehicles").is_some_and(Value::is_array) => o["vehicles"].as_array().unwrap().clone(), _ => vec![v] };
        for v in all {
            let id = v["id"].as_str().ok_or("This is not a vehicle file: a vehicle in it has no id.")?.to_string();
            if v["vehicle"].as_f64().unwrap_or(1.0) > 1.0 { return Err(format!("{id} is written for version {} of the format, and this is version 1.", v["vehicle"])) }
            self.raw.insert(id, v);
        }
        self.given.push(text.into());
        Ok(())
    }
    /// what a vehicle is built on
    pub fn parent(&self, id: &str) -> Option<String> { self.raw.get(id)?["extends"].as_str().map(String::from) }
    /// does it move by the car model
    pub fn is_car(&self, id: &str) -> bool { self.resolve(id).is_ok_and(|d| d["movement"]["model"] == "car") }
    /// what Tab goes round, sorted
    pub fn tabs(&self) -> Vec<String> { self.sorted(self.ids().filter(|i| self.resolve(i).is_ok_and(|d| d["tab"] != false && d["abstract"] != true)).map(String::from).collect()) }
    /// What flies, what floats, whoever moves by their own strength, and the rest, which is cars and whatever else has an
    /// engine or a saddle: by how it moves, and not by its name.
    pub fn group(&self, id: &str) -> Group {
        let Ok(d) = self.resolve(id) else { return Group::Land };
        let (model, silent) = (d["movement"]["model"].as_str().unwrap_or(""), d["sounds"]["recipe"].is_null() && d["sounds"]["engine"].is_null());
        match self.model(model)["medium"].as_str() { Some("air") => return Group::Air, Some("water") => return Group::Water, _ => {} }
        let own = d["person"] == true || d["class"] == "board" || (model == "legs" && d["enter"].is_null()) || (model == "wheels" && silent && d["movement"]["top"].as_f64().is_some_and(|t| t <= LEGS));
        if own { Group::Own } else { Group::Land }
    }
    /// by group, those on foot first in theirs, and then by the `order` of their files
    pub fn sorted(&self, mut v: Vec<String>) -> Vec<String> {
        v.sort_by_cached_key(|i| {
            let d = self.resolve(i).unwrap_or_default();
            (self.group(i), !(d["person"] == true && d["movement"]["model"] == "legs"), (d["order"].as_f64().unwrap_or(1000.0) * 1000.0) as i64, i.clone())
        });
        v
    }
    pub fn ids(&self) -> impl Iterator<Item = &str> { self.raw.keys().map(String::as_str) }

    /// what the schema says of a movement model
    pub fn model(&self, name: &str) -> &Value { &self.schema["models"][name] }
    /// a vehicle with everything it is built on filled in: `resolveVehicle`
    pub fn resolve(&self, id: &str) -> Result<Value, String> {
        if let Some(r) = self.whole.borrow().get(id) { return r.clone() }
        let r = self.fill_in(id);
        self.whole.borrow_mut().insert(id.into(), r.clone());
        r
    }
    fn fill_in(&self, id: &str) -> Result<Value, String> {
        self.filled(id, self.raw.get(id).ok_or_else(|| format!("there is no vehicle called {id}"))?)
    }
    fn filled(&self, id: &str, raw: &Value) -> Result<Value, String> {
        let mut chain = vec![raw];
        while let Some(up) = chain[chain.len() - 1].get("extends").filter(|v| !v.is_null()) {
            let name = up.as_str().unwrap_or("");
            let up = self.raw.get(name).ok_or_else(|| format!("{id} extends \"{name}\", and there is no such vehicle here"))?;
            if chain.iter().any(|c| std::ptr::eq(*c, up)) { return Err(format!("{id} extends itself")) }
            if chain.len() >= DEEP { return Err(format!("the chain of \"extends\" of {id} is longer than {DEEP}")) }
            chain.push(up);
        }
        let mut d = Fields::new();
        let model_of = |o: &Fields| o.get("movement").and_then(|m| m.get("model")).cloned();
        for one in chain.iter().rev() {
            let Value::Object(mut o) = copy(one) else { return Err(format!("{id} is not a vehicle")) };
            if !std::ptr::eq(*one, raw) { for k in self.schema["notInherited"].as_array().into_iter().flatten() { o.shift_remove(k.as_str().unwrap_or("")); } }
            if model_of(&o).is_some() && d.contains_key("movement") && model_of(&o) != model_of(&d) {
                d.shift_remove("movement");
                for k in ["controls", "class"] { if !o.contains_key(k) { d.shift_remove(k); } }
            }
            let one_of = self.schema["fields"]["model"]["oneOf"].as_array();
            if o.get("model").is_some_and(Value::is_object) && d.get("model").is_some_and(Value::is_object)
                && one_of.into_iter().flatten().any(|k| !o["model"][k.as_str().unwrap_or("")].is_null()) { d.shift_remove("model"); }
            lay(&mut d, &o);
        }
        d.shift_remove("extends");
        let name = model_of(&d).and_then(|m| m.as_str().map(String::from)).ok_or_else(|| format!("nothing says how {id} moves: movement.model is missing"))?;
        let m = self.schema["models"].get(&name).ok_or_else(|| format!("no movement model is called \"{name}\" here"))?;
        let sized = d.get("size").filter(|s| s.is_object()).cloned();
        let mut whole = copy(&m["defaults"]).as_object().cloned().unwrap_or_default();
        lay(&mut whole, &d);
        let mut d = whole;
        if d.get("class").is_none_or(Value::is_null) { if let Some(c) = m.get("class") { d.insert("class".into(), c.clone()); } }
        if d.get("controls").is_none_or(Value::is_null) { d.insert("controls".into(), m.get("controls").cloned().unwrap_or("ground".into())); }
        d.insert("vehicle".into(), 1.into());
        let shared = &self.schema["shared"];
        let legs = fields(&self.schema["models"]["legs"], shared);
        fill(&mut d, self.schema["fields"].as_object().ok_or("schema.json has no fields")?, &legs);
        if let Some(mv) = d.get_mut("movement").and_then(Value::as_object_mut) { fill(mv, &fields(m, shared), &legs) }
        work(&mut d, m, &name, sized.as_ref());
        strip(&mut d);
        Ok(Value::Object(d))
    }
}
/// a movement's fields, those it shares with others looked up
fn fields(m: &Value, shared: &Value) -> Fields {
    m["fields"].as_object().into_iter().flatten().map(|(k, f)| {
        let Some(s) = f.get("$").and_then(Value::as_str) else { return (k.clone(), f.clone()) };
        let mut o = shared[s].as_object().cloned().unwrap_or_default();
        for (k, v) in f.as_object().into_iter().flatten() { o.insert(k.clone(), v.clone()); }
        (k.clone(), Value::Object(o))
    }).collect()
}
/// without the notes
fn copy(v: &Value) -> Value {
    match v {
        Value::Array(a) => Value::Array(a.iter().map(copy).collect()),
        Value::Object(o) => Value::Object(o.iter().filter(|(k, _)| !k.starts_with("//") && !k.starts_with('$') && *k != "__proto__").map(|(k, v)| (k.clone(), copy(v))).collect()),
        v => v.clone(),
    }
}
fn lay(under: &mut Fields, over: &Fields) {
    for (k, v) in over {
        match (under.get_mut(k), v) {
            (Some(Value::Object(u)), Value::Object(o)) => lay(u, o),
            _ => { under.insert(k.clone(), v.clone()); }
        }
    }
}
fn fill(o: &mut Fields, fields: &Fields, legs: &Fields) {
    for (k, f) in fields {
        if let (None, Some(d)) = (o.get(k), f.get("default")) { o.insert(k.clone(), copy(d)); }
        match f["type"].as_str() {
            Some("object") => {
                let inner = f["fields"].as_object().cloned().unwrap_or_default();
                let makes = !inner.values().any(|x| x["required"] == true) && inner.values().any(|x| x.get("default").is_some());
                if o.get(k).is_none() && makes { o.insert(k.clone(), Value::Object(Fields::new())); }
                if let Some(Value::Object(x)) = o.get_mut(k) { fill(x, &inner, legs) }
            }
            Some("legs") => if let Some(Value::Object(x)) = o.get_mut(k) { fill(x, legs, legs) },
            Some("list") if f["of"]["type"] == "object" => {
                let inner = f["of"]["fields"].as_object().cloned().unwrap_or_default();
                for x in o.get_mut(k).and_then(Value::as_array_mut).into_iter().flatten() { if let Value::Object(x) = x { fill(x, &inner, legs) } }
            }
            _ => {}
        }
    }
}
fn strip(o: &mut Fields) {
    o.retain(|_, v| !v.is_null());
    for v in o.values_mut() { if let Value::Object(x) = v { strip(x) } }
}
fn r3(n: f64) -> f64 { round(n * 1000.0) / 1000.0 }
fn clamp(v: f64, lo: f64, hi: f64) -> f64 { hi.min(lo.max(v)) }
fn num(o: &Value, k: &str) -> f64 { o[k].as_f64().unwrap_or(f64::NAN) }
/// what a file may leave out and the rest of it says
fn work(d: &mut Fields, info: &Value, model: &str, sized: Option<&Value>) {
    fn mine(o: &mut Fields, k: &str, v: f64) { if !o.contains_key(k) { o.insert(k.into(), r3(v).into()); } }
    if d.get("size").is_none_or(Value::is_null) { d.insert("size".into(), serde_json::json!({ "length": 2, "width": 1, "height": 1 })); }
    let s = d["size"].clone();
    let [length, width, height] = ["length", "width", "height"].map(|k| num(&s, k));
    let seat = d.get("seats").and_then(|s| s.get(0)).map(|s| s["at"].clone()).filter(|a| a.is_array());
    let truck = d.get("class").is_some_and(|c| c == "truck");
    let object = |d: &mut Fields, k: &str| !d.get(k).is_some_and(Value::is_null) && { if !d.contains_key(k) { d.insert(k.into(), Value::Object(Fields::new())); } true };
    let Some(m) = d.get_mut("movement").and_then(Value::as_object_mut) else { return };
    if model == "car" {
        mine(m, "wheelbase", length * 0.6);
        mine(m, "track", width * 0.86);
        mine(m, "cgHeight", height * 0.39);
        if object(d, "camera") {
            let c = d["camera"].as_object_mut().unwrap();
            mine(c, "back", 3.0 + length * 1.02);
            mine(c, "up", 1.15 + height);
            mine(c, "look", height * 0.62);
            if c.get("eye").is_none_or(Value::is_null) { c.insert("eye".into(), serde_json::json!([r3(if truck { length / 2.0 - 1.2 } else { -length * 0.02 }), r3((if truck { 2.1f64 } else { 9.0 }).min(height * 0.8))])); }
        }
        return
    }
    if model == "wheels" { mine(m, "base", length * 0.66); let top = m.get("top").and_then(Value::as_f64).unwrap_or(f64::NAN); mine(m, "cruise", (top * 2.0) / 3.0) }
    if model == "boat" { let top = m.get("top").and_then(Value::as_f64).unwrap_or(f64::NAN); mine(m, "cruise", top * 0.61); mine(m, "length", length * 0.98); mine(m, "beam", width) }
    let wheel = m.get("wheel").and_then(Value::as_f64);
    let ground = info["medium"] == "ground";
    if object(d, "body") {
        let b = d["body"].as_object_mut().unwrap();
        mine(b, "radius", clamp(width.min(length) / 2.0, 0.05, 20.0));
        let radius = b["radius"].as_f64().unwrap_or(f64::NAN);
        mine(b, "height", (radius * 2.0).max(height).max(seat.as_ref().map_or(0.0, |s| s[1].as_f64().unwrap_or(0.0) + 0.85)));
        let tall = b["height"].as_f64().unwrap_or(f64::NAN);
        mine(b, "step", if !ground { 0.3 } else if let Some(w) = wheel { clamp(w * 0.9, 0.12, 0.6) } else { clamp(tall * 0.25, 0.1, 0.6) });
    }
    if object(d, "camera") {
        let l = sized.map_or(length, |s| num(s, "length"));
        let h = height.max(d.get("body").and_then(|b| b["height"].as_f64()).unwrap_or(0.0));
        let c = d["camera"].as_object_mut().unwrap();
        mine(c, "back", if info["medium"] == "air" { 3.0 + l * 2.2 } else { 2.6 + l * 1.35 });
        mine(c, "up", 0.45 + h * 0.5);
        mine(c, "look", h * 0.62);
        if c.get("eye").is_none_or(Value::is_null) {
            c.insert("eye".into(), match &seat { Some(s) => serde_json::json!([r3(num2(s, 0) + 0.12), r3(num2(s, 1) + 0.75)]), None => serde_json::json!([r3(l * 0.04), r3(h * 0.88)]) });
        }
    }
}
fn num2(v: &Value, i: usize) -> f64 { v[i].as_f64().unwrap_or(f64::NAN) }

/* ---- how a car handles ---- */

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Drive { Rwd, Fwd, Awd }
impl Drive { fn of(s: &str) -> Self { match s { "awd" => Drive::Awd, "fwd" => Drive::Fwd, _ => Drive::Rwd } } }

macro_rules! profile { ($($field:ident $key:literal),* $(,)?) => {
    /// A handling profile's numbers; `physics/profiles.ts` says what each one does.
    #[derive(Clone, Debug, PartialEq)]
    pub struct Profile { pub drive: Drive, pub chassis_friction: Option<f64>, pub drive_share: Option<f64>, pub traction_floor: Option<f64>, /** how hard the rubber at the end of the springs is: `Car::stops` */ pub bump_stop: Option<f64>, /** how many times the weight of the whole vehicle one spring can push at least: `Profile::most` */ pub spring_load: Option<f64>, $(pub $field: f64),* }
    impl Profile {
        pub const KEYS: &'static [&'static str] = &["chassisFriction", "driveShare", "tractionFloor", "bumpStop", "springLoad", $($key),*];
        fn from(v: &Value) -> Self { Profile { drive: Drive::of(v["drive"].as_str().unwrap_or("")), chassis_friction: v["chassisFriction"].as_f64(), drive_share: v["driveShare"].as_f64(), traction_floor: v["tractionFloor"].as_f64(), bump_stop: v["bumpStop"].as_f64(), spring_load: v["springLoad"].as_f64(), $($field: v[$key].as_f64().unwrap_or(0.0)),* } }
        pub fn get(&self, key: &str) -> Option<f64> { match key { "chassisFriction" => self.chassis_friction, "driveShare" => self.drive_share, "tractionFloor" => self.traction_floor, "bumpStop" => self.bump_stop, "springLoad" => self.spring_load, $($key => Some(self.$field),)* _ => None } }
        /// false: there is no number of that name
        pub fn set(&mut self, key: &str, v: f64) -> bool { match key { "chassisFriction" => self.chassis_friction = Some(v), "driveShare" => self.drive_share = Some(v), "tractionFloor" => self.traction_floor = Some(v), "bumpStop" => self.bump_stop = Some(v), "springLoad" => self.spring_load = Some(v), $($key => self.$field = v,)* _ => return false } true }
    }
} }
profile!(
    suspension_rest "suspensionRest", suspension_travel "suspensionTravel", suspension_stiffness "suspensionStiffness", compression "compression", relaxation "relaxation", max_suspension_force "maxSuspensionForce",
    grip_front "gripFront", grip_rear "gripRear", side_stiffness "sideStiffness", offroad_grip "offroadGrip", power_per_kg "powerPerKg", top_speed "topSpeed", brake_per_kg "brakePerKg", handbrake_per_kg "handbrakePerKg",
    reverse "reverse", steer_max "steerMax", steer_rate "steerRate", steer_at_speed "steerAtSpeed", steer_full_speed "steerFullSpeed", counter_steer "counterSteer", yaw_assist "yawAssist", yaw_grip_limited "yawGripLimited",
    drift_hold "driftHold", drift_yaw "driftYaw", slide_decay "slideDecay", rolling_per_kg "rollingPerKg", drag_per_kg "dragPerKg", downforce_per_kg "downforcePerKg", fan_per_kg "fanPerKg", fan_rear_bias "fanRearBias",
    air_pitch "airPitch", air_roll "airRoll", air_yaw "airYaw", air_damping "airDamping", anti_roll_per_kg "antiRollPerKg", roll_resist "rollResist", landing_tolerance "landingTolerance",
);
impl Profile {
    /// has it rubber at the end of its springs? Without, it is the web game's car.
    pub fn stops(&self) -> bool { self.bump_stop != Some(0.0) }
    /// N: the most that one spring pushes in a vehicle of so many kg. What a profile says is the same number for a small car and for a bus,
    /// which is twelve tons and lay on the road with it, standing still. One spring holds the whole of a vehicle, whatever it weighs:
    /// four of them bear it, what the fan and the air press it down with, and have as much again for a bend and a curb.
    pub fn most(&self, mass: f64) -> f64 { self.max_suspension_force.max(self.spring_load.unwrap_or(1.0) * mass * 9.81) }
    /// Where a car really runs out of speed, m/s: `computeVmax` in `vehicle/vehicles.ts`. The engine, or what the driven
    /// tyres hold, against the air. `front`: the share of the weight on the front wheels.
    pub fn vmax(&self, front: f64) -> f64 {
        let (p, top) = (self.power_per_kg, self.top_speed);
        if !(top > 0.0 && p > 0.0) { return 0.0 }
        if !(self.drag_per_kg > 0.0) { return top }
        let (share, grip) = match self.drive { Drive::Fwd => (front, self.grip_front), Drive::Awd => (1.0, self.grip_front * front + self.grip_rear * (1.0 - front)), Drive::Rwd => (1.0 - front, self.grip_rear) };
        let left = self.drag_per_kg - grip * share * self.downforce_per_kg;
        let held = if left > 0.0 { (grip * share * 9.81 / left).sqrt() } else { f64::INFINITY };
        let taper = p / (self.drag_per_kg + p / (top * top));
        held.min(if taper <= 0.85 * top * top { taper.sqrt() } else { (0.15 * p / self.drag_per_kg).sqrt() })
    }
}
static PROFILES: std::sync::LazyLock<BTreeMap<String, Profile>> = std::sync::LazyLock::new(|| {
    let v: Fields = serde_json::from_str(include_str!("../data/profiles.json")).expect("profiles.json");
    v.iter().map(|(k, p)| (k.clone(), Profile::from(p))).collect()
});
pub fn profile(id: &str) -> Option<&'static Profile> { PROFILES.get(id) }

/// a car's box, weight and wheels: `VehicleSpec` in `physics/vehicle.ts`
#[derive(Clone, Debug, PartialEq)]
pub struct Spec {
    pub mass: f64, pub half_length: f64, pub half_height: f64, pub half_width: f64, pub com_x: f64, pub com_y: f64,
    pub wheelbase: f64, pub track: f64, pub wheel_radius: f64, pub axle_y: f64, pub skid_radius: f64,
}
pub const DEFAULT_SPEC: Spec = Spec { mass: 1400.0, half_length: 2.2, half_height: 0.55, half_width: 0.95, com_x: 0.0, com_y: -0.25, wheelbase: 2.8, track: 1.8, wheel_radius: 0.34, axle_y: -0.35, skid_radius: 0.18 };

/// a vehicle whose movement is `car`, ready to be built
#[derive(Clone, Debug)]
pub struct CarDef { pub id: String, pub name: String, pub spec: Spec, pub profile: Profile, pub back: f64, pub up: f64, /** how much speed shows in the view, 1 as usual */ pub feel: f64, /** where the driver's eyes are: ahead of the middle, and up */ pub eye: [f64; 2], pub size: [f64; 3], /** m/s it gets to */ pub vmax: f64, pub paint: [f32; 3], pub def: Value }

impl CarDef {
    /// Where the driver's eyes are, from the ground under the middle of the car: ahead, up, and to the right. The file says it from
    /// the middle of the body as the web game has it, which rides that much over the ground; the seat is on the left.
    pub fn head(&self) -> [f64; 3] { [self.eye[0], (self.eye[1] + 0.35).min(self.size[2] - 0.08).max(0.6), -0.2 * self.size[1]] }
}
impl Library {
    /// `level`: the handling the level asks for, over the one the file is based on
    pub fn car(&self, id: &str, level: Option<&str>) -> Result<CarDef, String> {
        Self::car_of(id, self.resolve(id)?, level)
    }
    fn car_of(id: &str, d: Value, level: Option<&str>) -> Result<CarDef, String> {
        let m = &d["movement"];
        if m["model"] != "car" { return Err(format!("{id} moves by \"{}\"; the native engine drives the car model only so far", m["model"].as_str().unwrap_or("?"))) }
        let base = level.filter(|l| profile(l).is_some()).or(m["handling"]["base"].as_str()).unwrap_or("street");
        let p = drive_profile(&d, base)?;
        let paint = d["finish"]["paint"].as_str().or(d["finish"]["colour"].as_str()).or(d["paints"][0].as_str()).and_then(colour).unwrap_or([0.72, 0.09, 0.07]);
        Ok(CarDef {
            id: id.into(), name: d["name"].as_str().unwrap_or(id).into(), spec: vehicle_spec(&d, &p), vmax: p.vmax(front_share(m)), profile: p,
            back: d["camera"]["back"].as_f64().unwrap_or(7.5), up: d["camera"]["up"].as_f64().unwrap_or(2.6), feel: d["camera"]["feel"].as_f64().unwrap_or(1.0),
            eye: if id == "drive" { [0.35, 1.15] } else { [(0, 0.35), (1, 1.15)].map(|(i, or)| d["camera"]["eye"][i].as_f64().unwrap_or(or)) },
            size: ["length", "width", "height"].map(|k| num(&d["size"], k)), paint, def: d,
        })
    }
    /// The three cars most people drive, which no file describes (`parked::SIZES`): a coupe, a sedan, and something higher.
    pub fn everyday(&self) -> [CarDef; 3] {
        [("coupe", 1450.0, 0.52, 0.34), ("sedan", 1500.0, 0.57, 0.34), ("suv", 1820.0, 0.68, 0.38)].into_iter().zip(crate::parked::SIZES).map(|((loft, mass, cg, wheel), [l, h, w])| {
            let id = format!("everyday-{loft}");
            let raw = serde_json::json!({ "id": id, "name": "Car", "extends": "everyday-car", "mass": mass, "size": { "length": l * 2.0, "width": w * 2.0, "height": h * 2.0 }, "movement": { "wheelbase": 2.8, "cgHeight": cg, "wheelRadius": wheel }, "model": { "loft": loft } });
            self.filled(&id, &raw).and_then(|d| Self::car_of(&id, d, None)).expect("everyday-car is in the library")
        }).collect::<Vec<_>>().try_into().expect("three")
    }
    /// What the traffic is made of, and the share of each: on an ordinary road, on a fast one, and in the middle
    /// of a large city. First the everyday cars, which together are 100; then whatever has a share in its `places`.
    pub fn traffic(&self) -> Vec<(CarDef, [f64; 3])> {
        let says = |id: &str, k: &str| self.raw[id]["places"][k].as_f64().map(|v| v.max(0.0));
        let own = self.ids().filter_map(|id| {
            let s = says(id, "traffic").filter(|s| *s > 0.0)?;
            let c = self.car(id, None).ok().filter(|c| c.def["abstract"] != true)?;
            Some((c, [s, s * says(id, "fast").unwrap_or(1.0), s * says(id, "city").unwrap_or(1.0)]))
        });
        self.everyday().into_iter().zip([6.0, 44.0, 50.0]).map(|(c, s)| (c, [s; 3])).chain(own).collect()
    }
    /// the vehicles whose file draws them from simple shapes, and those shapes
    pub fn drawn(&self) -> impl Iterator<Item = (&str, &Vec<Value>)> { self.raw.iter().filter_map(|(id, v)| Some((id.as_str(), v["model"]["parts"].as_array()?))) }
}
/// "#rrggbb" as light, not as it is written
pub fn colour(s: &str) -> Option<[f32; 3]> {
    Some(light(u32::from_str_radix(s.strip_prefix('#').filter(|s| s.len() == 6)?, 16).ok()?))
}
pub fn light(n: u32) -> [f32; 3] { [16, 8, 0].map(|b| { let v = ((n >> b) & 255) as f32 / 255.0; if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) } }) }

const TYRE_MM: f64 = 225.0;
fn front_share(m: &Value) -> f64 { m["weightFront"].as_f64().map_or(0.5, |f| 0.2f64.max(0.8f64.min(f))) }
/// `toDriveProfile`: the base, what lies between it and another, what the drivetrain says, and what the file says itself
fn drive_profile(d: &Value, base: &str) -> Result<Profile, String> {
    let m = &d["movement"];
    let (e, h) = (&m["engine"], &m["handling"]);
    let mut p = profile(base).ok_or_else(|| format!("there is no handling called \"{base}\""))?.clone();
    if let (Some(b), Some(t)) = (h["blendWith"].as_str().and_then(profile), h["blend"].as_f64()) {
        let t = 0f64.max(1f64.min(t));
        let mut out = if t < 0.5 { p.clone() } else { b.clone() };
        for k in Profile::KEYS { if let (Some(x), Some(y)) = (p.get(k), b.get(k)) { out.set(k, x + (y - x) * t); } }
        p = out;
    }
    if let Some(d) = m["drive"].as_str() { p.drive = Drive::of(d) }
    let (r, mass) = (num(m, "wheelRadius"), num(d, "mass"));
    let pi = std::f64::consts::PI;
    if e.is_object() && r > 0.0 && mass > 0.0 {
        let gears: Vec<f64> = e["gears"].as_array().into_iter().flatten().filter_map(Value::as_f64).collect();
        let (redline, last) = (num(e, "redline_rpm"), num(e, "final_drive"));
        let nm = e["torque_nm"].as_f64().filter(|n| *n > 0.0).unwrap_or_else(|| (num(e, "power_kw") * 1000.0) / ((1f64.max(redline * 0.75) * 2.0 * pi) / 60.0));
        p.power_per_kg = (nm * gears.first().copied().unwrap_or(1.0) * last) / 0.05f64.max(r) / mass;
        p.top_speed = redline / 60.0 / (gears.last().copied().unwrap_or(1.0) * last) * 2.0 * pi * r;
        p.brake_per_kg = 3.0 * num(e, "brake_torque_nm") / 0.05f64.max(r) / mass;
    }
    let f = front_share(m);
    let grip = |share: f64, mm: &Value| {
        let mass = if mass > 0.0 { mass } else { 1400.0 };
        let w = mm.as_f64().filter(|w| *w > 0.0).unwrap_or(TYRE_MM);
        0.7f64.max(1.35f64.min(pow((mass / (4.0 * TYRE_MM)) / ((mass * share) / (2.0 * w)), 0.25)))
    };
    p.grip_front *= grip(f, &m["tyreFront_mm"]);
    p.grip_rear *= grip(1.0 - f, &m["tyreRear_mm"]);
    if num(m, "steer_deg") > 0.0 { p.steer_max = (num(m, "steer_deg") * pi) / 180.0 }
    for (k, v) in h["overrides"].as_object().into_iter().flatten() {
        if k == "drive" { p.drive = Drive::of(v.as_str().unwrap_or("")) } else if let Some(v) = v.as_f64() { p.set(k, v); }
    }
    Ok(p)
}
/// how far the springs give under the car's own weight
pub fn sag(p: &Profile) -> f64 { 9.81 / (4.0 * 1e-3f64.max(p.suspension_stiffness)) }
/// `toVehicleSpec`
fn vehicle_spec(d: &Value, p: &Profile) -> Spec {
    let m = &d["movement"];
    let half = |k: &str| num(&d["size"], k) / 2.0;
    let (wheelbase, wheel_radius, half_height) = (num(m, "wheelbase"), num(m, "wheelRadius"), half("height"));
    let origin = m["rideHeight"].as_f64().unwrap_or(0.16) + half_height;
    Spec {
        mass: num(d, "mass"), half_length: half("length"), half_height, half_width: half("width"),
        com_x: wheelbase * (front_share(m) - 0.5), com_y: (-half_height).max(half_height.min(num(m, "cgHeight") - origin)),
        wheelbase, track: num(m, "track"), wheel_radius, axle_y: wheel_radius + p.suspension_rest - sag(p) - origin, skid_radius: 0.18,
    }
}
