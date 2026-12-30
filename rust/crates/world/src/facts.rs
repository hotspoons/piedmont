//! What must be said of each kind of thing, and what each fact may be (docs/dev/world-tables.md, section 8). Numbers have
//! bounds: whoever builds a thing goes by them, and a road of a thousand million lanes would never be finished.
use crate::land::{Role, Thing};
use serde_json::{Map, Value};

#[derive(Debug)]
pub enum Is {
    Word, Yes, Num(f64, f64), Whole(i64, i64),
    /// the number of one of the thing's own points
    Point,
    /// names and what they are: words, numbers, yes or no
    Tags,
    List(&'static Is), Two(&'static Is), Obj(&'static [Fact]),
    /// or null
    OrNot(&'static Is),
}
use Is::{List, Num, Obj, OrNot, Point, Tags, Two, Whole, Word, Yes};
/// its name, whether it has to be there, and what it is. One that need not be there may be null.
#[derive(Debug)]
pub struct Fact(pub &'static str, pub bool, pub Is);
/// how a kind lies there: a line; two lines with as many points, the lower one first; rings with holes; one place; places
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shape { Line, Pair, Area, Place, Places }
pub struct Kind { pub n: u8, pub name: &'static str, pub shape: Shape, pub facts: &'static [Fact] }

const M: Is = Num(-1.0, 1e8);
const S: Is = Two(&M);
const WIDE: Is = Num(0.0, 500.0);
const HIGH: Is = Num(0.0, 1000.0);
const LEVEL: Is = Num(-12_000.0, 9000.0);
const TURN: Is = Num(-360.0, 360.0);
const AREA: Is = Num(0.0, 1e13);
const LANES: Is = Whole(1, 32);
const ID: Is = Whole(i64::MIN, i64::MAX);
const TRAIL: &[Fact] = &[Fact("kind", true, Word), Fact("s", true, S), Fact("width_m", false, WIDE), Fact("marked", false, Yes), Fact("surface", false, Word), Fact("trailblazed", false, Word)];
const fn kind(n: u8, name: &'static str, shape: Shape, facts: &'static [Fact]) -> Kind { Kind { n, name, shape, facts } }
pub const KINDS: &[Kind] = &[
    kind(1, "road", Shape::Line, &[
        Fact("highway", true, Word), Fact("s", true, S), Fact("of", true, S), Fact("way_m", true, M), Fact("next_m", true, Two(&OrNot(&M))), Fact("kerb", true, Yes),
        Fact("name", false, Word), Fact("ref", false, Word), Fact("ident", false, Word), Fact("lanes", false, LANES), Fact("oneway", false, Word), Fact("circle", false, Yes), Fact("surface", false, Word),
        Fact("end_lanes", false, Two(&OrNot(&LANES))), Fact("fork_lanes", false, Two(&OrNot(&LANES))), Fact("elev_s", false, List(&S)), Fact("under_s", false, List(&S)),
        Fact("joints", false, List(&Obj(&[Fact("node", true, ID), Fact("s", true, M), Fact("with", true, List(&Word))]))),
        Fact("ends", false, List(&Obj(&[Fact("s", true, M), Fact("kind", true, Word), Fact("radius_m", false, WIDE)]))),
        Fact("structures", false, List(&Obj(&[Fact("kind", true, Word), Fact("s", true, S), Fact("deck_h", true, Two(&OrNot(&LEVEL))), Fact("clearance_m", false, HIGH)]))),
    ]),
    kind(2, "drive", Shape::Line, &[Fact("s", true, S), Fact("width_m", true, WIDE), Fact("service", false, Word), Fact("surface", false, Word)]),
    kind(3, "stub", Shape::Line, &[Fact("s", true, S), Fact("width_m", false, WIDE), Fact("service", false, Word), Fact("highway", false, Word), Fact("name", false, Word), Fact("lanes", false, LANES), Fact("oneway", false, Word)]),
    kind(4, "walk", Shape::Line, &[Fact("kind", true, Word), Fact("width_m", true, WIDE), Fact("s", false, S), Fact("road", false, Word), Fact("side", false, Word), Fact("marked", false, Yes), Fact("source", false, Word)]),
    kind(5, "trail", Shape::Line, TRAIL),
    kind(6, "rail", Shape::Line, TRAIL),
    kind(7, "building", Shape::Area, &[Fact("area_m2", true, AREA), Fact("height_m", true, HIGH), Fact("tags", true, Tags), Fact("height_src", false, Word), Fact("roof", false, Word), Fact("rect", false, Obj(&[Fact("w", true, Num(0.0, 1e4)), Fact("d", true, Num(0.0, 1e4)), Fact("yaw", true, TURN)]))]),
    kind(8, "land use", Shape::Area, &[Fact("class", true, Word), Fact("area_m2", true, AREA), Fact("name", false, Word), Fact("crop", false, List(&Word))]),
    kind(9, "car park", Shape::Area, &[Fact("kind", true, Word), Fact("area_m2", true, AREA), Fact("surface", false, Word), Fact("access", false, Word), Fact("name", false, Word), Fact("inferred", false, Yes)]),
    kind(10, "stream", Shape::Line, &[
        Fact("kind", true, Word), Fact("s", true, S), Fact("widths_m", true, List(&WIDE)), Fact("name", false, Word), Fact("culvert", false, Yes), Fact("intermittent", false, Yes), Fact("fall_m", false, HIGH),
        Fact("falls", false, List(&Obj(&[Fact("i0", true, Point), Fact("i1", true, Point), Fact("kind", true, Word)]))), Fact("banks", false, List(&Whole(0, 600))), Fact("rough", false, Word), Fact("bed", false, Word), Fact("under", false, List(&Two(&Point))), Fact("rock", false, Word),
    ]),
    kind(11, "pond", Shape::Area, &[Fact("kind", true, Word), Fact("area_m2", true, AREA), Fact("level", true, LEVEL), Fact("name", false, Word)]),
    kind(12, "power line", Shape::Line, &[Fact("kind", true, Word), Fact("on", true, List(&Obj(&[Fact("kind", true, Word), Fact("height_m", true, HIGH), Fact("yaw", true, TURN)]))), Fact("s", false, S), Fact("voltage", false, Word), Fact("circuits", false, Word)]),
    kind(13, "support", Shape::Place, &[Fact("kind", true, Word), Fact("height_m", true, HIGH), Fact("yaw", false, TURN)]),
    kind(14, "place", Shape::Place, &[Fact("kind", true, Word), Fact("name", false, Word)]),
    kind(15, "furniture", Shape::Place, &[Fact("kind", true, Word), Fact("tags", false, Tags)]),
    kind(16, "barrier", Shape::Line, &[Fact("kind", true, Word), Fact("height_m", true, HIGH), Fact("material", false, Word), Fact("s", false, S)]),
    kind(17, "signal mast", Shape::Place, &[Fact("yaw", true, TURN), Fact("arm_m", true, WIDE), Fact("lanes", true, LANES), Fact("travel", false, TURN), Fact("phase", false, Whole(0, 64)), Fact("arm", false, Whole(0, 64)), Fact("junction", false, Word), Fact("road", false, Word), Fact("road_name", false, Word), Fact("road_ref", false, Word), Fact("far_side", false, Yes)]),
    kind(18, "sign", Shape::Place, &[Fact("kind", true, Word), Fact("yaw", true, TURN), Fact("travel", false, TURN), Fact("junction", false, Word), Fact("arm", false, Whole(0, 64)), Fact("label", false, Word)]),
    kind(19, "junction", Shape::Places, &[
        Fact("nodes", true, List(&ID)), Fact("control", true, Word), Fact("superior", false, Word), Fact("circle", false, Yes), Fact("cycle_s", false, Num(0.0, 3600.0)),
        Fact("approaches", true, List(&Obj(&[Fact("road", true, Word), Fact("s", true, M), Fact("sgn", true, Whole(-1, 1)), Fact("bearing", true, TURN), Fact("at", true, Point), Fact("stop", true, Yes), Fact("lanes", false, LANES), Fact("width_m", false, WIDE), Fact("through", false, Yes), Fact("superior", false, Yes), Fact("phase", false, Whole(0, 64))]))),
        Fact("phases", false, List(&Obj(&[Fact("arms", true, List(&Whole(0, 64))), Fact("green_s", true, Num(0.0, 3600.0)), Fact("amber_s", true, Num(0.0, 3600.0)), Fact("all_red_s", true, Num(0.0, 3600.0)), Fact("superior", false, Yes)]))),
        Fact("blades", false, List(&Obj(&[Fact("text", true, Word), Fact("full", false, Word), Fact("yaw", true, TURN)]))),
        Fact("corners", false, List(&Obj(&[Fact("at", true, Point)]))),
    ]),
    kind(20, "bridge", Shape::Line, &[
        Fact("on", true, Word), Fact("ways", true, List(&Obj(&[Fact("way", true, ID), Fact("s", true, S)]))), Fact("class", true, Word), Fact("length", true, M), Fact("high", true, HIGH), Fact("tags", false, Tags), Fact("width", false, WIDE),
        Fact("walk", false, Obj(&[Fact("left", false, WIDE), Fact("right", false, WIDE)])), Fact("lift", false, List(&S)),
        Fact("under", false, List(&Obj(&[Fact("on", true, Word), Fact("s", true, S), Fact("h", false, LEVEL), Fact("class", false, Word)]))),
    ]),
    kind(21, "node", Shape::Place, &[Fact("on", true, List(&Two(&Word)))]),
    kind(22, "bank", Shape::Pair, &[Fact("side", true, Word), Fact("height_m", true, HIGH), Fact("s", true, S), Fact("slope", false, Num(0.0, 1000.0)), Fact("class", false, Word), Fact("rock_type", false, Word), Fact("formation", false, Word)]),
    kind(23, "retaining wall", Shape::Pair, &[Fact("yaw", true, TURN)]),
    kind(24, "radio mast", Shape::Place, &[Fact("height_m", true, HIGH), Fact("made", false, Word), Fact("phone", false, Yes)]),
    kind(25, "bare rock", Shape::Area, &[Fact("area_m2", true, AREA), Fact("rock_type", false, Word), Fact("formation", false, Word), Fact("slope_deg", false, Num(0.0, 90.0)), Fact("relief_m", false, HIGH), Fact("in_cut", false, Yes)]),
];
/// none: a kind that this reader does not know yet
pub fn kind_of(n: u8) -> Option<&'static Kind> { KINDS.iter().find(|k| k.n == n) }

/// what is wrong with a thing of a known kind: where, and what
pub fn check(k: &Kind, t: &Thing) -> Result<(), String> {
    let n: usize = t.parts.iter().map(|p| p.points.len()).sum();
    let long = |i: usize| t.parts[i].points.len();
    let roles = |r: Role, least: usize| t.parts.iter().all(|p| p.role == r && p.points.len() >= least);
    let lies = match k.shape {
        Shape::Line => t.parts.len() == 1 && roles(Role::Line, 2),
        Shape::Pair => t.parts.len() == 2 && roles(Role::Line, 2) && long(0) == long(1),
        Shape::Area => t.parts.first().is_some_and(|p| p.role == Role::Ring) && t.parts.iter().all(|p| matches!(p.role, Role::Ring | Role::Hole) && p.points.len() > 2),
        Shape::Place => t.parts.len() == 1 && roles(Role::Places, 1) && n == 1,
        Shape::Places => t.parts.len() == 1 && roles(Role::Places, 1),
    };
    if !lies { return Err(format!("it does not lie there as a {} does", k.name)) }
    all(k.facts, &t.facts, n, "")?;
    let many = |key: &str| t.facts.get(key).and_then(Value::as_array).map(Vec::len);
    // what is said point by point is said of every point
    match k.name {
        "stream" => {
            if many("widths_m") != Some(n) { return Err("widths_m is not one for each point".into()) }
            if many("banks").is_some_and(|b| b != 0 && b != 8 * n) { return Err("banks are not eight for each point".into()) }
            if t.facts.get("rough").and_then(Value::as_str).is_some_and(|r| !r.is_empty() && (r.len() != n || !r.bytes().all(|b| b.is_ascii_digit()))) { return Err("rough is not a digit for each point".into()) }
        }
        "power line" if many("on") != Some(n) => return Err("on is not one for each point".into()),
        "walk" if t.s().is_none() && !(t.facts.get("road").is_some_and(Value::is_string) && t.facts.get("side").is_some_and(Value::is_string)) => return Err("neither s, nor road and side".into()),
        _ => {}
    }
    Ok(())
}
fn all(facts: &[Fact], o: &Map<String, Value>, n: usize, at: &str) -> Result<(), String> {
    for Fact(name, must, is) in facts {
        let here = || if at.is_empty() { name.to_string() } else { format!("{at}.{name}") };
        match o.get(*name) {
            None if *must => return Err(format!("{} is missing", here())),
            None => {}
            Some(Value::Null) if !must => {}
            Some(v) => one(is, v, n, &here())?,
        }
    }
    Ok(())
}
fn one(is: &Is, v: &Value, n: usize, at: &str) -> Result<(), String> {
    let no = |what: &str| Err(format!("{at} is {what}"));
    match is {
        Word => if v.is_string() { Ok(()) } else { no("no text") },
        Yes => if v.is_boolean() { Ok(()) } else { no("not true or false") },
        Num(lo, hi) => match v.as_f64() { None => no("no number"), Some(f) if f >= *lo && f <= *hi => Ok(()), Some(f) => no(&format!("{f}, which is not between {lo} and {hi}")) },
        Whole(lo, hi) => match v.as_i64() { None => no("no whole number"), Some(f) if f >= *lo && f <= *hi => Ok(()), Some(f) => no(&format!("{f}, which is not between {lo} and {hi}")) },
        Point => if v.as_u64().is_some_and(|i| i < n as u64) { Ok(()) } else { no("none of its points") },
        Tags => match v.as_object() { Some(o) if o.values().all(|v| v.is_string() || v.is_number() || v.is_boolean()) => Ok(()), _ => no("no list of names and what they are") },
        List(of) => match v.as_array() { Some(a) => a.iter().enumerate().try_for_each(|(i, v)| one(of, v, n, &format!("{at}[{i}]"))), None => no("no list") },
        Two(of) => match v.as_array() { Some(a) if a.len() == 2 => a.iter().enumerate().try_for_each(|(i, v)| one(of, v, n, &format!("{at}[{i}]"))), _ => no("not two of a kind") },
        Obj(facts) => match v.as_object() { Some(o) => all(facts, o, n, at), None => no("no object") },
        OrNot(of) => if v.is_null() { Ok(()) } else { one(of, v, n, at) },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_kind_has_its_number() { for (i, k) in KINDS.iter().enumerate() { assert_eq!(usize::from(k.n), i + 1, "{}", k.name) } }
    /// Each fact of a road that is there: without it, or as something else, it is named.
    #[test]
    fn what_is_missing_or_of_another_type_is_named() {
        let world: std::collections::BTreeMap<String, Vec<u8>> = crate::made::world().unwrap().into_iter().collect();
        let mut seen = std::collections::BTreeSet::new();
        for (name, b) in world.iter().filter(|w| w.0.ends_with(".land")) {
            let of = (0..4).map(|i| (14, crate::made::MID.1 - i % 2, crate::made::MID.2 - i / 2)).find_map(|id| crate::land::Land::read(b.clone(), id).ok()).unwrap_or_else(|| panic!("{name}"));
            for t in &of.things {
                let k = kind_of(t.kind).unwrap();
                seen.insert(k.name);
                for Fact(f, must, is) in k.facts {
                    let mut u = t.clone();
                    let had = u.facts.remove(*f);
                    match check(k, &u) { Ok(()) => assert!(!must, "{} {f}", k.name), Err(e) => assert!(*must && e == format!("{f} is missing"), "{e}") }
                    // (nothing may be an object with one odd key but an object of names)
                    if had.is_some() && !matches!(is, Tags) { u.facts.insert((*f).into(), serde_json::json!({ "?": [] })); assert!(check(k, &u).unwrap_err().starts_with(f), "{} {f}", k.name) }
                }
            }
        }
        assert_eq!(seen.len(), 4);
    }
}
