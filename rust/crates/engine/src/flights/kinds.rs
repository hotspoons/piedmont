//! Every aircraft there is a shape for, by its measures (`flights/kinds.ts`): metres, degrees, metres a second. A shape is
//! worked out from these numbers (view/src/aircraft.rs), so another kind is another row: `kinds.json` has the built-in
//! ones, and a vehicle file with `aircraft` in it brings one more, or takes the place of one with the same id.
use serde_json::Value;
use std::{collections::BTreeMap, sync::{Arc, OnceLock}};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Sort { Airliner, Regional, Business, Light, Military, Fighter, Helicopter, Glider }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tip { None, Blended, Raked, Fence, Split }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tail { Low, T, Cross, Twin }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hangs { Wing, Tail, Nose, Over, Inside }
/// `d` and `l`: a nacelle across and along; `prop`: a propeller's diameter, 0 for a jet; `out`: how far out each pair hangs, share of the half span
#[derive(Clone, Debug, PartialEq)]
pub struct Engines { pub n: u32, pub at: Hangs, pub d: f64, pub l: f64, pub prop: f64, pub blades: u32, pub out: Vec<f64> }
/// `x`: where its front edge leaves the hull, share of the length from the nose; `kink`: a back edge with a bend in it
#[derive(Clone, Debug, PartialEq)]
pub struct Wing { pub x: f64, pub root: f64, pub tip: f64, pub sweep: f64, pub dihedral: f64, pub high: bool, pub strut: bool, pub kink: bool }
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rotor { pub d: f64, pub blades: u32, pub tandem: bool, pub shrouded: bool }
/// `body`: how wide the hull is, `tall`: how high, `axis`: its middle over the ground; `gear`: the main wheels, share of the length from the nose;
/// `deck`: a second one, 1 for the whole length; `vref`: over the threshold; `climb`: at the start; `fixed`: its wheels stay out
#[derive(Clone, Debug, PartialEq)]
pub struct Kind { pub id: String, pub sort: Sort, pub length: f64, pub span: f64, pub height: f64, pub body: f64, pub tall: f64, pub axis: f64, pub wing: Wing, pub tips: Tip, pub engines: Engines, pub tail: Tail, pub gear: f64, pub deck: f64, pub rotor: Option<Rotor>, pub vref: f64, pub cruise: f64, pub ceiling: f64, pub climb: f64, pub fixed: bool }
impl Kind {
    pub fn jet(&self) -> bool { self.engines.prop <= 0.0 && self.rotor.is_none() && self.sort != Sort::Glider }
    pub fn small(&self) -> bool { matches!(self.sort, Sort::Light | Sort::Glider) }
    /// what the map calls it: what it is, and nobody's name
    pub fn name(&self) -> &'static str {
        match self.sort { Sort::Airliner if self.span > 44.0 => "Wide-body airliner", Sort::Airliner => "Airliner", Sort::Regional => "Regional airliner", Sort::Business => "Business jet", Sort::Light => "Light aircraft", Sort::Military => "Military transport", Sort::Fighter => "Fighter", Sort::Helicopter => "Helicopter", Sort::Glider => "Glider" }
    }
    /// None: something it cannot do without is missing or makes no sense
    pub fn read(v: &Value) -> Option<Kind> {
        let n = |v: &Value| v.as_f64().filter(|n| n.is_finite());
        let size = |k: &str, most: f64| n(&v[k]).filter(|x| *x > 0.0 && *x <= most);
        let (w, e) = (&v["wing"], &v["engines"]);
        let r = &v["rotor"];
        let body = size("body", 20.0)?;
        Some(Kind {
            id: v["id"].as_str().filter(|s| !s.is_empty())?.into(),
            sort: match v["sort"].as_str()? { "airliner" => Sort::Airliner, "regional" => Sort::Regional, "business" => Sort::Business, "light" => Sort::Light, "military" => Sort::Military, "fighter" => Sort::Fighter, "helicopter" => Sort::Helicopter, "glider" => Sort::Glider, _ => return None },
            length: size("length", 200.0)?, span: size("span", 200.0)?, height: size("height", 60.0)?, body, tall: size("tall", 20.0).unwrap_or(body), axis: size("axis", 30.0)?,
            wing: Wing { x: n(&w["x"])?, root: n(&w["root"])?, tip: n(&w["tip"])?, sweep: n(&w["sweep"])?.clamp(-60.0, 75.0), dihedral: n(&w["dihedral"])?.clamp(-30.0, 30.0), high: w["high"] == true, strut: w["strut"] == true, kink: w["kink"] == true },
            tips: match v["tips"].as_str() { Some("blended") => Tip::Blended, Some("raked") => Tip::Raked, Some("fence") => Tip::Fence, Some("split") => Tip::Split, _ => Tip::None },
            engines: Engines { n: n(&e["n"])? as u32, at: match e["at"].as_str()? { "wing" => Hangs::Wing, "tail" => Hangs::Tail, "nose" => Hangs::Nose, "over" => Hangs::Over, "inside" => Hangs::Inside, _ => return None }, d: n(&e["d"])?, l: n(&e["l"])?, prop: n(&e["prop"]).unwrap_or(0.0), blades: n(&e["blades"]).map_or(3, |b| (b as u32).min(12)), out: e["out"].as_array().map_or(vec![0.33], |o| o.iter().filter_map(n).take(4).collect()) },
            tail: match v["tail"].as_str() { Some("T") => Tail::T, Some("cross") => Tail::Cross, Some("twin") => Tail::Twin, _ => Tail::Low },
            gear: n(&v["gear"])?.clamp(0.0, 1.0), deck: n(&v["deck"]).unwrap_or(0.0).clamp(0.0, 1.0),
            rotor: r.is_object().then(|| Some(Rotor { d: n(&r["d"])?, blades: (n(&r["blades"])? as u32).clamp(1, 12), tandem: r["tandem"] == true, shrouded: r["shrouded"] == true })).flatten(),
            vref: size("vref", 200.0)?, cruise: size("cruise", 900.0)?, ceiling: size("ceiling", 30_000.0)?, climb: size("climb", 300.0)?,
            // (what the web game has by id; a file may say it)
            fixed: v["fixed"].as_bool().unwrap_or(matches!(v["id"].as_str(), Some("c172" | "p28a" | "c208"))),
        })
    }
}

/// the kinds there are, by id
#[derive(Clone, Debug)]
pub struct Kinds(BTreeMap<String, Arc<Kind>>);
impl Default for Kinds { fn default() -> Self { built_in().clone() } }
pub fn built_in() -> &'static Kinds {
    static ALL: OnceLock<Kinds> = OnceLock::new();
    ALL.get_or_init(|| Kinds(serde_json::from_str::<Vec<Value>>(include_str!("kinds.json")).expect("kinds.json").iter().map(|v| { let k = Kind::read(v).unwrap_or_else(|| panic!("kinds.json: {v}")); (k.id.clone(), Arc::new(k)) }).collect()))
}
impl Kinds {
    pub fn get(&self, id: &str) -> Option<&Arc<Kind>> { self.0.get(id) }
    pub fn all(&self) -> impl Iterator<Item = &Arc<Kind>> { self.0.values() }
    /// a row of somebody's own, `aircraft` of a vehicle file
    pub fn add(&mut self, v: &Value) -> Result<(), String> {
        let k = Kind::read(v).ok_or_else(|| format!("aircraft {}: a measure is missing or makes no sense", v["id"].as_str().unwrap_or("without an id")))?;
        self.0.insert(k.id.clone(), Arc::new(k));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn all_of_them_are_there_and_named_after_nobody() {
        let all = built_in();
        assert_eq!(all.all().count(), 78);
        assert!(all.all().all(|k| k.length > 5.0 && k.cruise > k.vref * 0.9 && k.gear > 0.2));
        assert!(!include_str!("kinds.json").contains("\"name\""));
    }
    #[test]
    fn a_row_of_ones_own() {
        let mut all = Kinds::default();
        let mut v: Value = serde_json::from_str::<Vec<Value>>(include_str!("kinds.json")).unwrap().swap_remove(0);
        v["id"] = "mine".into();
        all.add(&v).unwrap();
        assert!(all.get("mine").is_some());
        v["length"] = (-3.0).into();
        assert!(all.add(&v).is_err());
    }
}
