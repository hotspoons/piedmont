//! What people have put on a map beside what the map is: its races, its stunts, its zones of traffic, how its menu looks. Each is a JSON file that
//! lies next to the map's `web` directory, as the web game has them (`/sites/<map>/courses.json`), and most maps have none.
//! Whoever opens a map brings what there is of them; a game or a plugin can hand one over later in the same way.
use crate::World;
use serde_json::Value;

/// the ones that are read
pub const PAPERS: [&str; 5] = ["courses.json", "stunts.json", "points.json", "zones.json", "menu.json"];
/// and one that is the map's own, in its `web` directory: the airfields round it
pub const AIRPORTS: &str = "airports.json";
impl World {
    /// Takes one of `PAPERS` in place of the one before; what is wrong with it is told.
    pub fn paper(&mut self, name: &str, text: &str) {
        // (a server that answers every address with a page of its own has no such file)
        if !text.trim_start().starts_with('{') { return }
        let doc: Value = match serde_json::from_str(text) { Ok(v) => v, Err(e) => { self.said.push(format!("{name}: {e}")); return } };
        let bad = match name { "courses.json" => self.set_races(&doc), "stunts.json" => self.set_stunts(&doc), "points.json" => self.set_points(&doc), "zones.json" => self.set_zones(&doc), "menu.json" => self.set_menu(&doc), AIRPORTS => { self.flights.fields.read(&doc); vec![] } _ => vec![] };
        self.said.extend(bad);
    }
}
