//! The fields round a map with their runways: its `web/airports.json` (bake/piedmont_bake/airports.py). They are kept by
//! the degree they lie in, so that whoever asks looks at those near by and not at all there are; another piece of a large
//! world can bring its own, and one that is there already is not taken twice.
use super::track::LAT_M;
use serde_json::Value;
use std::{collections::BTreeMap, sync::Arc};

/// an end of a runway: degrees, metres above the sea, and how far in the threshold stands for those that land
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct End { pub lon: f64, pub lat: f64, pub alt: f64, pub inset: f64 }
#[derive(Clone, Debug, PartialEq)]
pub struct Runway { pub ends: [End; 2], pub length: f64 }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Size { Large, Medium, Small, Heliport }
/// `airline`: they fly there by the timetable
#[derive(Clone, Debug, PartialEq)]
pub struct Airport { pub id: String, pub size: Size, pub lon: f64, pub lat: f64, pub elev: f64, pub airline: bool, pub military: bool, pub runways: Vec<Runway> }

pub fn metres(a: [f64; 2], b: [f64; 2]) -> f64 { ((b[0] - a[0]) * LAT_M * a[1].to_radians().cos()).hypot((b[1] - a[1]) * LAT_M) }

#[derive(Clone, Debug, Default)]
pub struct Airports(BTreeMap<(i32, i32), Vec<Arc<Airport>>>);
impl Airports {
    pub fn is_empty(&self) -> bool { self.0.is_empty() }
    pub fn len(&self) -> usize { self.0.values().map(Vec::len).sum() }
    /// takes what a file has; a field that makes no sense is left out. How many are new
    pub fn read(&mut self, doc: &Value) -> usize {
        if doc["v"] != 1 { return 0 }
        let n = |v: &Value| v.as_f64().filter(|n| n.is_finite());
        let end = |v: &Value| Some(End { lon: n(&v[0])?, lat: n(&v[1])?, alt: n(&v[2])?, inset: n(&v[3])? });
        let mut new = 0;
        for a in doc["airports"].as_array().into_iter().flatten() {
            let (Some(id), Some(lon), Some(lat), Some(elev)) = (a["id"].as_str(), n(&a["lon"]), n(&a["lat"]), n(&a["elev"])) else { continue };
            if lat.abs() > 89.0 || lon.abs() > 180.0 { continue }
            let runways = a["runways"].as_array().into_iter().flatten().filter_map(|r| Some(Runway { ends: [end(&r["a"])?, end(&r["b"])?], length: n(&r["length"])? })).collect();
            let size = match a["size"].as_str() { Some("large") => Size::Large, Some("medium") => Size::Medium, Some("heliport") => Size::Heliport, _ => Size::Small };
            let there = self.0.entry((lon.floor() as i32, lat.floor() as i32)).or_default();
            if there.iter().any(|b| b.id == id) { continue }
            there.push(Arc::new(Airport { id: id.into(), size, lon, lat, elev, airline: a["airline"] == true, military: a["military"] == true, runways }));
            new += 1;
        }
        new
    }
    /// those within so many metres of a place
    pub fn near(&self, at: [f64; 2], within: f64) -> impl Iterator<Item = &Arc<Airport>> {
        let (dy, dx) = (within / LAT_M, within / (LAT_M * at[1].to_radians().cos().max(0.05)));
        let cells = ((at[0] - dx).floor() as i32..=(at[0] + dx).floor() as i32).flat_map(move |x| ((at[1] - dy).floor() as i32..=(at[1] + dy).floor() as i32).map(move |y| (x, y)));
        cells.filter_map(|c| self.0.get(&c)).flatten().filter(move |a| metres(at, [a.lon, a.lat]) < within)
    }
    /// how high the ground is at a field: the nearest one's word, or `otherwise`
    pub fn height(&self, at: [f64; 2], otherwise: f64) -> f64 {
        self.near(at, 12_000.0).filter(|a| a.size != Size::Heliport).map(|a| (metres(at, [a.lon, a.lat]), a.elev)).min_by(|a, b| a.0.total_cmp(&b.0)).map_or(otherwise, |a| a.1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn by_their_place_and_once() {
        let one = |id: &str, lon: f64, lat: f64| json!({ "id": id, "size": "small", "lon": lon, "lat": lat, "elev": 12.0, "runways": [{ "a": [lon, lat, 12.0, 0], "b": [lon, lat + 0.01, 12.0, 60], "length": 1100 }, { "a": [1], "length": 5 }] });
        let mut all = Airports::default();
        assert_eq!(all.read(&json!({ "v": 1, "airports": [one("A", -76.99, 38.99), one("B", -77.01, 39.01), one("C", -70.0, 39.0), { "id": "D" }] })), 3);
        assert_eq!((all.read(&json!({ "v": 1, "airports": [one("A", -76.99, 38.99)] })), all.read(&json!({ "v": 2 }))), (0, 0));
        let near: Vec<_> = all.near([-77.0, 39.0], 5000.0).map(|a| (a.id.as_str(), a.runways.len())).collect();
        assert_eq!(near.len(), 2);
        assert!(near.iter().all(|a| a.1 == 1));
        assert_eq!((all.height([-77.0, 39.0], 3.0), all.height([-60.0, 39.0], 3.0)), (12.0, 3.0));
    }
}
