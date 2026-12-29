//! Points: the named places a game starts, ends and passes through, and where a map opens (`game/world/points.ts`). A map's
//! `points.json` holds them. A point is a place in metres east and north, a heading in degrees anticlockwise from east, a kind,
//! and how one is there: driving, walking or flying. Its height is the ground unless it says otherwise.
use serde_json::Value;

pub const KINDS: [&str; 6] = ["home", "start", "finish", "checkpoint", "spot", "vehicle"];
pub const MODES: [&str; 3] = ["drive", "walk", "fly"];

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Point {
    pub id: String, pub name: String, pub kind: String,
    /// how one is there; none: as the level says, or else driving
    pub mode: Option<String>,
    pub at: [f64; 2], pub yaw_deg: f64,
    /// metres over the ground there; and a height of its own, where the ground is not what counts
    pub lift: f64, pub z: Option<f64>,
    /// for the kind `vehicle`: what stands there for anybody to get into
    pub vehicle: Option<String>,
    pub note: String,
}
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Points { /** the one a map opens at when no level says */ pub home: Option<String>, pub list: Vec<Point> }

fn text(v: &Value) -> String { v.as_str().unwrap_or_default().into() }
impl Points {
    /// What a document says and what is wrong with it, in words. One that has no place or no name is left out. `board`: is this something to get into?
    pub fn read(doc: &Value, board: impl Fn(&str) -> bool) -> (Points, Vec<String>) {
        let (mut out, mut bad) = (Points { home: doc["home"].as_str().filter(|h| !h.is_empty()).map(Into::into), list: vec![] }, vec![]);
        for (i, v) in doc["points"].as_array().into_iter().flatten().enumerate() {
            let mut say = |s: String| bad.push(format!("points[{i}]{s}"));
            let p = Point { id: text(&v["id"]), name: text(&v["name"]), kind: text(&v["kind"]), mode: v["mode"].as_str().map(Into::into), at: [0, 1].map(|k| v["at"][k].as_f64().unwrap_or(f64::NAN)), yaw_deg: v["yaw_deg"].as_f64().unwrap_or(f64::NAN), lift: v["lift_m"].as_f64().unwrap_or(0.0), z: v["z"].as_f64(), vehicle: v["vehicle"].as_str().map(Into::into), note: text(&v["note"]) };
            let twice = out.list.iter().any(|o| o.id == p.id);
            if p.id.is_empty() { say(" has no id".into()) } else if twice { say(format!(": id {} is used twice", p.id)) }
            let kind = KINDS.contains(&p.kind.as_str());
            if !kind { say(format!(": kind {} is not one of {}", v["kind"], KINDS.join(", "))) }
            let mode = p.mode.as_ref().is_none_or(|m| MODES.contains(&m.as_str()));
            if !mode { say(format!(": mode {} is not one of {}", v["mode"], MODES.join(", "))) }
            let placed = v["at"].as_array().is_some_and(|a| a.len() == 2) && p.at.iter().all(|v| v.is_finite());
            if !placed { say(": at is [x, y] metres".into()) }
            if !p.yaw_deg.is_finite() { say(": yaw_deg is a number".into()) }
            let rides = p.kind != "vehicle" || p.vehicle.as_deref().is_some_and(&board);
            if !rides { say(format!(": vehicle {} is not something to get into", v["vehicle"])) }
            if v.get("lift_m").is_some_and(|l| l.as_f64().is_none_or(|l| l < 0.0)) { say(": lift_m is metres above the ground".into()) }
            if placed && kind && mode && rides && !p.id.is_empty() && !twice { out.list.push(Point { yaw_deg: if p.yaw_deg.is_finite() { p.yaw_deg } else { 0.0 }, lift: p.lift.max(0.0), ..p }) }
        }
        // (one that was left out for something else is still named)
        if let Some(h) = &out.home { if !doc["points"].as_array().into_iter().flatten().any(|p| p["id"] == h.as_str()) { bad.push(format!("home names {h}, which is not a point")) } }
        (out, bad)
    }
    pub fn get(&self, id: &str) -> Option<&Point> { self.list.iter().find(|p| p.id == id) }
    /// the point a map opens at, if it has one
    pub fn home(&self) -> Option<&Point> { self.home.as_deref().and_then(|h| self.get(h)).or_else(|| self.list.iter().find(|p| p.kind == "home")) }
    /// the point a level starts at: its own, or else the map's
    pub fn start(&self, level: Option<&str>) -> Option<&Point> { level.and_then(|s| self.get(s)).or_else(|| self.home()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn point(more: Value) -> Value { let mut v = json!({ "id": "a", "name": "A", "kind": "spot", "at": [10, 20], "yaw_deg": 90 }); for (k, x) in more.as_object().unwrap() { v[k] = x.clone() } v }
    fn read(home: Value, points: Vec<Value>) -> (Points, Vec<String>) { Points::read(&json!({ "version": 1, "home": home, "points": points }), |v| v == "boat") }
    #[test]
    fn where_a_level_and_a_map_begin() {
        let (p, bad) = read(json!("b"), vec![point(json!({ "kind": "home" })), point(json!({ "id": "b", "lift_m": 30, "mode": "fly" })), point(json!({ "id": "c", "z": 120.5 }))]);
        assert!(bad.is_empty(), "{bad:?}");
        let id = |p: Option<&Point>| p.map(|p| p.id.clone());
        // the one the document names, and not the first of that kind; a level's own before it, unless there is none of that name
        assert_eq!([id(p.home()), id(p.start(None)), id(p.start(Some("c"))), id(p.start(Some("nowhere")))], [Some("b"), Some("b"), Some("c"), Some("b")].map(|s| s.map(String::from)));
        assert!(p.get("b").unwrap().lift == 30.0 && p.get("c").unwrap().z == Some(120.5) && p.get("a").unwrap().at == [10.0, 20.0]);
        assert_eq!(id(read(Value::Null, vec![point(json!({ "id": "x" })), point(json!({ "kind": "home" }))]).0.home()).as_deref(), Some("a"));
        assert!(read(Value::Null, vec![point(json!({}))]).0.home().is_none() && Points::default().start(Some("a")).is_none());
    }
    #[test]
    fn what_is_wrong_is_said_in_words() {
        let (p, bad) = read(json!("z"), vec![point(json!({})), point(json!({})), point(json!({ "id": "", "kind": "castle" })), point(json!({ "id": "m", "mode": "swim" })), point(json!({ "id": "n", "at": [1] })), point(json!({ "id": "y", "yaw_deg": "north" })), point(json!({ "id": "v", "kind": "vehicle", "vehicle": "spoon" })), point(json!({ "id": "w", "kind": "vehicle", "vehicle": "boat" })), point(json!({ "id": "l", "lift_m": -2 }))]);
        let all = bad.join("\n");
        for s in ["points[1]: id a is used twice", "points[2] has no id", "points[2]: kind \"castle\" is not one of home, start, finish, checkpoint, spot, vehicle", "points[3]: mode \"swim\" is not one of drive, walk, fly", "points[4]: at is [x, y] metres", "points[5]: yaw_deg is a number", "points[6]: vehicle \"spoon\" is not something to get into", "points[8]: lift_m is metres above the ground", "home names z, which is not a point"] { assert!(all.contains(s), "{s} in\n{all}") }
        assert_eq!((bad.len(), p.list.iter().map(|p| p.id.as_str()).collect::<Vec<_>>()), (9, vec!["a", "y", "w", "l"]));
    }
}
