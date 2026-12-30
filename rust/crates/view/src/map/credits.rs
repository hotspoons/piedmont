//! Who made the data a map is built from (`world/attribution.ts`): it says what this map used, by what its manifest says of
//! itself, and what this engine draws. Some licences ask to be named on the screen; those lines are `asked`.
use serde_json::Value;

/// `what`: which part of the world it is; `licence`: where one asks for something
#[derive(Clone, Debug, PartialEq)]
pub struct Credit { pub what: &'static str, pub line: String, pub licence: &'static str, pub asked: bool }

/// `any`: there are roads, houses or anything else of OpenStreetMap's
pub fn credits(m: &Value, any: bool) -> Vec<Credit> {
    let mut out = vec![];
    let mut say = |what, line: &str, licence, asked| out.push(Credit { what, line: line.into(), licence, asked });
    if any { say("Roads, buildings, water, names", "© OpenStreetMap contributors", "ODbL", true) }
    if m["geology"]["units"].as_array().map_or(m["geology"]["units"].as_f64().is_some_and(|n| n > 0.0), |u| !u.is_empty()) { say("Geology", "© Macrostrat", "CC BY 4.0", true) }
    let has = |v: &Value, words: &[&str]| v.as_str().is_some_and(|s| { let s = s.to_lowercase(); words.iter().any(|w| s.contains(w)) });
    if has(&m["flora"]["canopy"]["source"], &["meta", "wri", "global"]) { say("Tree heights", "© Meta, WRI", "CC BY 4.0", true) }
    if let Some(d) = m["lidar"]["dataset"].as_str() {
        if has(&m["lidar"]["dataset"], &["copernicus", "glo30", "glo-30", "eea"]) { say("Elevation", "Copernicus GLO-30 © DLR, Airbus DS, ESA", "", true) } else { say("Elevation", &format!("USGS 3DEP ({})", d.trim_start_matches("TNM:")), "", false) }
    }
    if m["naip"].is_object() { if has(&m["naip"]["source"], &["sentinel", "s2"]) { say("Imagery", "Copernicus Sentinel-2", "", true) } else { say("Imagery", "USDA NAIP", "", false) } }
    let used = |id: &str| m["outer"]["sources"].as_array().into_iter().flatten().any(|s| s["id"] == id);
    if used("s2") || used("cover") { say("Far ground", "© ESA WorldCover 2021, with modified Copernicus Sentinel data", "CC BY 4.0", true) }
    if used("glo") { say("Far elevation", "Copernicus DEM © DLR, Airbus DS, ESA", "", true) }
    if used("dem") { say("Far elevation", "USGS 3DEP", "", false) }
    if used("naip") { say("Far imagery", "USDA NAIP", "", false) }
    say("Kinds of ground", "U.S. Geological Survey, Physiographic divisions of the conterminous U.S. (Fenneman and Johnson 1946), doi 10.5066/P9B1S3K8", "", false);
    say("Stars", "Yale Bright Star Catalogue, 5th edition", "", false);
    say("Milky Way", "NASA/Goddard SVS (Ernie Wright), Gaia DR2: ESA/Gaia/DPAC", "", false);
    say("Night sky glow", "NASA Black Marble (GIBS) and NASA POWER", "", false);
    say("Seasons", "NASA MODIS MOD13Q1 (LP DAAC), by the land cover of © ESA WorldCover 2021, with modified Copernicus Sentinel data", "CC BY 4.0", true);
    say("Icons of the map and the menu", "game-icons.net, by Lorc, Delapouite and contributors", "CC BY 3.0", true);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn a_map_names_what_it_used_and_nothing_else() {
        let lines = |m: Value| credits(&m, true).into_iter().filter(|c| c.asked).map(|c| c.line).collect::<Vec<_>>().join("; ");
        let a = lines(json!({ "naip": {}, "lidar": { "dataset": "NOAA:10311" }, "outer": { "sources": [{ "id": "cover" }, { "id": "dem" }] } }));
        assert!(a.starts_with("© OpenStreetMap contributors") && a.contains("WorldCover") && a.contains("game-icons.net") && !a.contains("Macrostrat") && !a.contains("DLR"));
        assert!(lines(json!({ "geology": { "units": [1] }, "lidar": { "dataset": "Copernicus GLO-30" } })).contains("Macrostrat"));
        assert!(!credits(&json!({}), false).iter().any(|c| c.line.contains("OpenStreetMap")));
    }
}
