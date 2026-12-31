//! A vehicle file as the row the modes are moved by: `vehicles/compile.ts` (`rowOf`), for `modes/registry.ts`.
use crate::{rides::View as Sight, vehicles::{colour, Library}};
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Body { pub radius: f64, pub height: f64, pub step: f64 }
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View { pub back: f64, pub up: f64, /** how much speed shows in the view, 1 as usual */ pub feel: f64, pub look: f64, pub eye: [f64; 2], pub first: bool, /** what the camera key goes round, in order; it opens in the first */ pub round: [Option<Sight>; 3] }
/// `base` 0: two legs
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Leg { pub walk: f64, pub run: f64, pub accel: f64, pub turn: f64, pub jump: f64, pub stride: [f64; 2], pub base: f64 }
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Wheel { pub top: f64, pub cruise: f64, pub accel: f64, pub brake: f64, pub roll: f64, pub reverse: f64, pub base: f64, pub steer: f64, pub grip: f64, pub soft: f64, pub lean: f64, pub hop: f64, /** its radius */ pub wheel: f64 }
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Flight { Rotor, Omni, Wing, Flap, Ufo }
/// `rate` is pitch, roll and yaw; `thins` the metres for the air to fall to 1/e, and the least of it
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Craft { pub flight: Flight, pub mass: f64, pub thrust: f64, pub rate: [f64; 3], pub drag: f64, pub lift: f64, pub stall: f64, pub damping: f64, pub clearance: f64, pub hovers: bool, pub thins: Option<[f64; 2]> }
/// `stunts` is roll, pitch and pull
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Air { pub craft: Craft, pub bank: f64, pub climb: f64, pub rise: f64, pub height: f64, pub stunts: Option<[f64; 3]>, pub start: Option<f64>, pub spool: f64, pub turn_g: f64, pub legs: Option<Leg> }
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Boat {
    pub length: f64, pub beam: f64, pub draft: f64, pub floor: Option<[f64; 3]>, pub top: f64, pub cruise: f64, pub reverse: f64, pub accel: f64, pub brake: f64, pub drag: f64, pub keel: f64, pub turn: f64, pub grip: f64,
    pub helm: f64, pub lean: f64, pub plane: f64, pub lift: f64, pub bow: f64, /** 0: an engine */ pub strokes: f64, pub oars: bool,
}
#[derive(Clone, Debug, PartialEq)]
pub enum Motion { Car, Legs(Leg), Wheels(Wheel), Air(Air), Boat(Boat), /** a model the engine has not got, by its name */ Other(String) }
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Medium { Ground, Water, Air }
/// what it says to get in, and half its length, half its width and its height
#[derive(Clone, Debug, PartialEq)]
pub struct Board { pub verb: String, pub size: [f64; 3] }
#[derive(Clone, Debug)]
pub struct Row { pub id: String, pub name: String, /** the picture that stands for it, if it names one */ pub icon: Option<String>, /** the model it is drawn as, if it names one */ pub figure: Option<String>, pub scheme: String, pub body: Body, pub view: View, pub motion: Motion, pub medium: Medium, pub mass: f64, pub board: Option<Board>, /** a person, who can get into things */ pub person: bool, /** what it hits with on foot, against `fists.rs`; none: it does not */ pub fists: Option<crate::fists::Rules>, /** it bites and grazes */ pub animal: bool, pub size: [f64; 3], pub paint: [f32; 3], pub lamps: Option<Lamps>, /** what it can fire, and from where */ pub guns: Option<Mounts>, pub rockets: Option<Mounts>, /** its jet engines */ pub flames: Option<Flames> }
/// The nozzles of its jet engines, ahead, up and to the right, half as wide as each is, and how long the flame is at full burner, m.
#[derive(Clone, Debug, PartialEq)]
pub struct Flames { pub at: Vec<[f64; 3]>, pub wide: f64, pub long: f64 }
/// Where a round or a missile leaves a vehicle: ahead of its middle on the ground, up, and to the right, m. `cone`: rad off its
/// nose that they swing; `hung`: something is to be seen there, and it is no part of the figure.
#[derive(Clone, Debug, PartialEq)]
pub struct Mounts { pub at: Vec<[f64; 3]>, pub cone: f64, pub hung: bool }
/// Where its lamps are: ahead, up and to either side (near the middle there is one), how bright, and whether those behind are red.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Lamps { pub head: [f64; 3], pub tail: [f64; 3], pub power: f64, pub red: bool }
impl Row {
    pub fn on_foot(&self) -> bool { self.scheme == "foot" }
    pub fn lean(&self) -> f64 { if let Motion::Wheels(w) = &self.motion { w.lean } else { 0.0 } }
}

fn n(v: &Value, k: &str) -> f64 { v[k].as_f64().unwrap_or(0.0) }
fn leg(m: &Value) -> Leg { Leg { walk: n(m, "walk"), run: n(m, "run"), accel: n(m, "accel"), turn: n(m, "turn"), jump: n(m, "jump"), stride: [0, 1].map(|i| m["stride"][i].as_f64().unwrap_or(1.0)), base: n(m, "base") } }
/// `"fists": false`: it has none; or numbers by the names of `fists::Rules`, against what a person has
fn fists(v: &Value, person: bool) -> Option<crate::fists::Rules> {
    use piedmont_tune::Tuned;
    if *v == false || v.is_null() && !person { return None }
    let mut r = crate::fists::Rules::default();
    for (k, v) in v.as_object().into_iter().flatten() { if let Some(v) = v.as_f64().filter(|v| v.is_finite() && *v >= 0.0) { r.set(k, v) } }
    Some(r)
}
fn mounts(v: &Value) -> Option<Mounts> {
    let at: Vec<_> = v["at"].as_array()?.iter().map(|p| [0, 1, 2].map(|i| p[i].as_f64().unwrap_or(0.0))).collect();
    (!at.is_empty()).then(|| Mounts { at, cone: v["cone"].as_f64().unwrap_or(0.2), hung: v["hung"] == true })
}
/// The views of a vehicle: those its file names, or by how it moves. What flies like an aeroplane or a helicopter has a flight
/// simulator's one view from outside, bolted to it; what hovers, flaps or is a saucer has the choice, and the rest has no such view.
fn round(said: &Value, medium: Medium, motion: &Motion) -> [Option<Sight>; 3] {
    let mut out = [None; 3];
    let named = said.as_array().into_iter().flatten().filter_map(|v| match v.as_str()? { "behind" => Some(Sight::Behind), "locked" => Some(Sight::Locked), "first" => Some(Sight::First), _ => None });
    let mut n = 0;
    for v in named.filter(|v| *v != Sight::Locked || medium == Medium::Air) { if n < 3 && !out.contains(&Some(v)) { out[n] = Some(v); n += 1 } }
    if n > 0 { return out }
    match motion {
        Motion::Air(a) if matches!(a.craft.flight, Flight::Rotor | Flight::Wing) => [Some(Sight::Locked), Some(Sight::First), None],
        _ if medium == Medium::Air => [Some(Sight::Behind), Some(Sight::Locked), Some(Sight::First)],
        _ => [Some(Sight::Behind), Some(Sight::First), None],
    }
}
impl Library {
    pub fn row(&self, id: &str) -> Result<Row, String> {
        let d = self.resolve(id)?;
        let (m, b, c, s) = (&d["movement"], &d["body"], &d["camera"], &d["size"]);
        let model = m["model"].as_str().unwrap_or("");
        let info = self.model(model);
        let car = model == "car";
        let or = |v: &Value, k: &str, o: f64| v[k].as_f64().unwrap_or(o);
        let radius = or(b, "radius", 1.0);
        let flight = match info["flight"].as_str() { Some("rotor") => Some(Flight::Rotor), Some("omni") => Some(Flight::Omni), Some("wing") => Some(Flight::Wing), Some("flap") => Some(Flight::Flap), Some("ufo") => Some(Flight::Ufo), _ => None };
        let motion = match (model, flight) {
            ("car", _) => Motion::Car,
            ("legs", _) => Motion::Legs(leg(m)),
            ("wheels", _) => Motion::Wheels(Wheel { top: n(m, "top"), cruise: n(m, "cruise"), accel: n(m, "accel"), brake: n(m, "brake"), roll: n(m, "roll"), reverse: n(m, "reverse"), base: n(m, "base"), steer: n(m, "steer"), grip: n(m, "grip"), soft: n(m, "soft"), lean: n(m, "lean"), hop: n(m, "hop"), wheel: or(m, "wheel", 0.3) }),
            ("boat", _) => Motion::Boat(Boat {
                length: n(m, "length"), beam: n(m, "beam"), draft: n(m, "draft"), floor: m["floor"].is_array().then(|| [0, 1, 2].map(|i| m["floor"][i].as_f64().unwrap_or(0.0))), top: n(m, "top"), cruise: n(m, "cruise"), reverse: n(m, "reverse"), accel: n(m, "accel"), brake: n(m, "brake"), drag: n(m, "drag"), keel: n(m, "keel"),
                turn: n(m, "turn"), grip: n(m, "grip"), helm: n(m, "helm"), lean: n(m, "lean"), plane: n(m, "plane"), lift: n(m, "lift"), bow: n(m, "bow"), strokes: n(m, "strokes"), oars: m["oars"] == true,
            }),
            (_, Some(flight)) => {
                // a saucer has neither weight nor thrust: it is moved
                let free = flight == Flight::Ufo;
                let r = &m["rate"];
                Motion::Air(Air {
                    craft: Craft {
                        flight, mass: if free { 1.0 } else { n(&d, "mass") }, thrust: if free { 1.0 } else { n(m, "thrustN") }, rate: if r.is_object() { [n(r, "pitch"), n(r, "roll"), n(r, "yaw")] } else { [0.0, 0.0, n(m, "yaw")] },
                        drag: n(m, "drag"), lift: n(m, "lift"), stall: n(m, "stallMs"), damping: n(m, "damping"), clearance: n(m, "clearance"), hovers: info["hovers"] == true, thins: m["thins"].is_object().then(|| [n(&m["thins"], "scale"), n(&m["thins"], "least")]),
                    },
                    bank: n(m, "bank"), climb: n(m, "climb"), rise: n(m, "rise"), height: n(m, "height"), stunts: m["stunts"].is_object().then(|| [n(&m["stunts"], "roll"), n(&m["stunts"], "pitch"), n(&m["stunts"], "pull")]),
                    start: m["start"].as_f64(), spool: or(m, "spool", 0.45), turn_g: n(m, "turnG"), legs: m["legs"].is_object().then(|| leg(&m["legs"])),
                })
            }
            _ => Motion::Other(model.into()),
        };
        let size = ["length", "width", "height"].map(|k| n(s, k));
        let paint = [&d["finish"]["paint"], &d["finish"]["colour"], &d["paints"][0]].iter().find_map(|v| v.as_str().and_then(colour)).unwrap_or([0.3, 0.32, 0.36]);
        let medium = match info["medium"].as_str() { Some("water") => Medium::Water, Some("air") => Medium::Air, _ => Medium::Ground };
        Ok(Row {
            id: id.into(), name: d["name"].as_str().unwrap_or(id).into(), icon: d["icon"].as_str().map(str::to_string), figure: d["model"]["figure"].as_str().map(str::to_string), scheme: d["controls"].as_str().unwrap_or("ground").into(),
            body: Body { radius, height: (if car { 0.0 } else { radius * 2.0 }).max(or(b, "height", 1.5)), step: or(b, "step", 0.25) },
            view: View { back: or(c, "back", 7.5), up: or(c, "up", 2.6), feel: or(c, "feel", 1.0), look: or(c, "look", 1.0), eye: [c["eye"][0].as_f64().unwrap_or(0.0), c["eye"][1].as_f64().unwrap_or(1.2)], first: c["first"] == true, round: round(&c["views"], medium, &motion) },
            motion, medium, mass: n(&d, "mass"),
            board: d["enter"].as_str().map(|v| Board { verb: v.into(), size: [size[0] / 2.0, size[1] / 2.0, size[2]] }), person: d["person"] == true, fists: fists(&d["fists"], d["person"] == true), animal: d["class"] == "animal", size, paint,
            lamps: { let at = |k: &str| { let a = d["lamps"][k].as_array()?; Some([a.first()?.as_f64()?, a.get(1)?.as_f64()?, a.get(2)?.as_f64()?]) }; at("head").zip(at("tail")).map(|(head, tail)| Lamps { head, tail, power: d["lamps"]["power"].as_f64().unwrap_or(1.0), red: d["lamps"]["noRed"] != true }) },
            guns: mounts(&d["guns"]), rockets: mounts(&d["rockets"]),
            flames: mounts(&d["flames"]).map(|m| Flames { at: m.at, wide: or(&d["flames"], "wide", 0.3), long: or(&d["flames"], "long", 5.0) }),
        })
    }
}
