//! What people have put on a map beside what the map is: its races, its stunts, its zones of traffic, how its menu looks. Each is a JSON file that
//! lies next to the map's `web` directory, as the web game has them (`/sites/<map>/courses.json`), and most maps have none.
//! Whoever opens a map brings what there is of them; a game or a plugin can hand one over later in the same way.
use crate::World;
use serde_json::Value;

/// the ones that are read
pub const PAPERS: [&str; 6] = ["courses.json", "stunts.json", "points.json", "zones.json", "menu.json", "tuning.json"];
/// and one that is the map's own, in its `web` directory: the airfields round it
pub const AIRPORTS: &str = "airports.json";
impl World {
    /// Takes one of `PAPERS` in place of the one before; what is wrong with it is told.
    pub fn paper(&mut self, name: &str, text: &str) {
        // (a server that answers every address with a page of its own has no such file)
        if !text.trim_start().starts_with('{') { return }
        let doc: Value = match serde_json::from_str(text) { Ok(v) => v, Err(e) => { self.said.push(format!("{name}: {e}")); return } };
        let bad = match name { "courses.json" => self.set_races(&doc), "stunts.json" => self.set_stunts(&doc), "points.json" => self.set_points(&doc), "zones.json" => self.set_zones(&doc), "menu.json" => self.set_menu(&doc), "tuning.json" => self.set_numbers(&doc["look"]["numbers"]), AIRPORTS => { self.flights.fields.read(&doc); vec![] } _ => vec![] };
        self.said.extend(bad);
    }
    /// The numbers of its own that a world's definition gives it (`look.numbers`: `{ "steep.most": 60, "aircraft.harm": 0 }`), in place
    /// of all it had; what is wrong with them.
    pub fn set_numbers(&mut self, all: &Value) -> Vec<String> {
        for k in std::mem::take(&mut self.own).into_keys() { let _ = self.number(&k, None); }
        all.as_object().into_iter().flatten().filter_map(|(k, v)| match v.as_f64() { Some(n) => self.number(k, Some(n)).err(), None => Some(format!("{k}: {v} is no number")) }).collect()
    }
    /// Gives this world a number of its own, by the name a tuning panel keeps it under (`steep.most`); none: what the game comes with again.
    /// Whoever moved it in the panel still has it as they left it. What it is now.
    pub fn number(&mut self, key: &str, v: Option<f64>) -> Result<f64, String> {
        let (id, row) = key.split_once('.').unwrap_or((key, ""));
        // (that owner is whatever is being driven: a vehicle's numbers are in its own file)
        if id == "handling" { return Err(format!("{key}: how a vehicle drives is in the vehicle's own file")) }
        let mut now = None;
        self.tuned(&mut |o| if let Some(r) = o.rows().iter().find(|r| o.id() == id && r.key == row) {
            now = match v { Some(v) => r.fit(v), None => Some(o.base(r)) };
            if let Some(n) = now { o.set(row, n) }
        });
        let now = now.ok_or_else(|| format!("{key}: the world has no such number"))?;
        if v.is_some() { self.own.insert(key.into(), now); } else { self.own.remove(key); }
        Ok(now)
    }
    /// all of them, for a script, as `say_settings` says those
    pub fn say_numbers(&mut self) -> Value {
        let mut all = serde_json::Map::new();
        self.tuned(&mut |o| for r in o.rows().iter().filter(|_| o.id() != "handling") { all.insert(format!("{}.{}", o.id(), r.key), serde_json::json!({ "name": r.name, "help": r.help, "least": r.range[0], "most": r.range[1], "step": r.range[2], "now": o.get(r.key) })); });
        Value::Object(all)
    }
}

#[cfg(test)]
mod tests {
    use crate::{modes::Steep, World};
    #[test]
    fn a_world_has_numbers_of_its_own() {
        let mut w = World::default();
        w.paper("tuning.json", r#"{"version":1,"values":{"GRASS":2},"look":{"season":"fall","numbers":{"steep.most":61.2,"aircraft.harm":9,"steep.none":1,"handling.mass":3,"steep.slow":"no"}}}"#);
        assert_eq!((w.steep, w.harm.0), (Steep { most: 61.0, ..Steep::default() }, 2.0));
        assert_eq!((w.own.len(), w.said.len()), (2, 3), "{:?}", w.said);
        // the next definition is all there is, and a script can go back to what the game comes with
        w.paper("tuning.json", r#"{"look":{"numbers":{"aircraft.harm":0}}}"#);
        assert_eq!((w.steep, w.harm.0, w.own.len()), (Steep::default(), 0.0, 1));
        assert_eq!((w.number("aircraft.harm", None), w.own.len()), (Ok(1.0), 0));
        assert!(w.number("steep.slow", Some(f64::NAN)).is_err() && w.say_numbers()["steep.slow"]["now"] == 30.0);
    }
}
