//! Places to be found and gone to, in any order or one after another: `game/session/objectives.ts`. Only the rules, from data to
//! data: where they are, what has been found, and how one says which way it is. Places are the site's, metres east and north.
use piedmont_core::Long;
use serde_json::Value;

/// `what` it is and `on` which road, in words; `up`: how high, where that matters
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Target { pub id: String, pub at: [f64; 2], pub up: Option<f64>, pub what: String, pub on: String }
/// `radius`: m within which one has found it; `height`: and so much higher or lower; `turns`: only the next one counts
#[derive(Clone, Debug, PartialEq)]
pub struct Hunt { pub targets: Vec<Target>, pub radius: f64, pub height: f64, pub turns: bool, found: Vec<bool> }

impl Hunt {
    pub fn new(targets: Vec<Target>) -> Hunt { let targets: Vec<Target> = targets.into_iter().filter(|t| !t.id.is_empty() && t.at.iter().all(|v| v.is_finite())).collect(); Hunt { found: vec![false; targets.len()], targets, radius: 6.0, height: 12.0, turns: false } }
    /// `{ targets: [{ id, name, at, z }], radius, height, order: "any" | "in-turn" }`, as a level says it
    pub fn read(v: &Value) -> Hunt {
        let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
        let mut h = Hunt::new(v["targets"].as_array().into_iter().flatten().filter_map(|t| Some(Target { id: text(&t["id"]), at: [t["at"][0].as_f64()?, t["at"][1].as_f64()?], up: t["z"].as_f64(), what: t["what"].as_str().or(t["name"].as_str()).unwrap_or("something").into(), on: text(&t["on"]) })).collect());
        for (to, k) in [(&mut h.radius, "radius"), (&mut h.height, "height")] { if let Some(m) = v[k].as_f64().filter(|m| *m > 0.0) { *to = m } }
        h.turns = v["order"] == "in-turn";
        h
    }
    pub fn found(&self) -> usize { self.found.iter().filter(|f| **f).count() }
    pub fn has(&self, i: usize) -> bool { self.found.get(i) == Some(&true) }
    pub fn done(&self) -> bool { !self.targets.is_empty() && self.found.iter().all(|f| *f) }
    /// the first that is still to be found
    pub fn next(&self) -> Option<usize> { self.found.iter().position(|f| !f) }
    /// the one to point at from there: the next one, or where any will do the nearest
    pub fn aim(&self, at: [f64; 2]) -> Option<usize> {
        if self.turns { return self.next() }
        (0..self.targets.len()).filter(|i| !self.found[*i]).min_by(|a, b| { let far = |i: usize| (self.targets[i].at[0] - at[0]).long(self.targets[i].at[1] - at[1]); far(*a).total_cmp(&far(*b)) })
    }
    /// Somebody is here, that high: which ones they have found by it.
    pub fn go(&mut self, at: [f64; 2], up: Option<f64>) -> Vec<usize> {
        let mut out = vec![];
        for i in 0..self.targets.len() {
            let t = &self.targets[i];
            let near = (t.at[0] - at[0]).long(t.at[1] - at[1]) <= self.radius && t.up.zip(up).is_none_or(|(a, b)| (a - b).abs() <= self.height);
            if !self.found[i] && near && (!self.turns || self.next() == Some(i)) { self.found[i] = true; out.push(i) }
        }
        out
    }
    /// takes one without being near it, for whoever has a rule of their own
    pub fn take(&mut self, id: &str) -> bool { self.targets.iter().position(|t| t.id == id).is_some_and(|i| !std::mem::replace(&mut self.found[i], true)) }
}

/// Picks so many of these places that they lie all over the town and not in one street: each time the one furthest from all that were
/// picked. The same ones for the same seed. Gives back which.
pub fn spread(all: &[[f64; 2]], many: usize, seed: i32) -> Vec<usize> {
    if all.is_empty() || many == 0 { return vec![] }
    let mut out = vec![(hash(seed) * all.len() as f64) as usize % all.len()];
    let mut far = vec![f64::INFINITY; all.len()];
    while out.len() < many.min(all.len()) {
        let last = all[out[out.len() - 1]];
        for (d, p) in far.iter_mut().zip(all) { *d = d.min((p[0] - last[0]).long(p[1] - last[1])) }
        let mut best: Option<usize> = None;
        for i in 0..all.len() { if !out.contains(&i) && best.is_none_or(|b| far[i] > far[b]) { best = Some(i) } }
        out.extend(best)
    }
    out
}
/// 0 to 1 from a whole number, always the same
pub fn hash(n: i32) -> f64 {
    let x = (n as u32 ^ 0x9e37_79b9).wrapping_mul(0x85eb_ca6b);
    let x = (x ^ (x >> 13)).wrapping_mul(0xc2b2_ae35);
    f64::from(x ^ (x >> 16)) / 4_294_967_296.0
}
/// which way that is, `d` metres east and north, in words
pub fn bearing(d: [f64; 2]) -> &'static str {
    let way = (d[0].atan2(d[1]).to_degrees() + 360.0) % 360.0;
    ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"][(way / 45.0 + 0.5).floor() as usize % 8]
}
/// how far, in words: a number of metres is not what helps anybody decide whether to walk
pub fn band(m: f64) -> &'static str { match m { m if m < 25.0 => "right here", m if m < 120.0 => "really close", m if m < 400.0 => "a couple of blocks away", m if m < 1200.0 => "a good walk away", _ => "across town" } }
/// what, which way, how far, and on which road
pub fn hint(t: &Target, from: [f64; 2]) -> String {
    let d = [t.at[0] - from[0], t.at[1] - from[1]];
    let mut s = format!("{}, {}, {}", if t.what.is_empty() { "something" } else { &t.what }, bearing(d), band(d[0].long(d[1])));
    if !t.on.is_empty() { s += &format!(", on {}", t.on) }
    s
}
/// what a place is, in words a person uses, by the map's `kind`; none: nobody would look for anything there
pub fn what_is(kind: &str) -> Option<String> {
    let (k, v) = kind.split_once('=')?;
    // (a map may name several trades, "interior_decoration;clothes": the first)
    let v = v.split(';').next()?.trim();
    Some(match (k, v) {
        ("amenity", "fuel") => "a gas station", ("amenity", "fast_food") => "a burger place", ("amenity", "restaurant") => "a restaurant", ("amenity", "cafe") => "a coffee shop",
        ("amenity", "ice_cream") => "an ice cream shop", ("amenity", "pharmacy") => "a pharmacy", ("amenity", "post_office") => "the post office",
        ("leisure", "playground") => "a playground", ("leisure", "park") => "a park",
        ("shop", "supermarket") => "a supermarket", ("shop", "convenience") => "a corner store", ("shop", "beauty" | "hairdresser") => "a hair salon", ("shop", "clothes") => "a clothes shop", ("shop", "car_repair") => "a garage",
        ("shop", "yes") => "a shop", ("shop", "funeral_directors" | "vacant") => return None,
        ("shop", v) if !v.is_empty() => return Some(format!("{} {} shop", if v.starts_with(['a', 'e', 'i', 'o']) { "an" } else { "a" }, v.replace('_', " "))),
        _ => return None,
    }.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn at(id: &str, x: f64, y: f64) -> Target { Target { id: id.into(), at: [x, y], what: "a park".into(), ..Target::default() } }
    #[test]
    fn being_near_is_finding() {
        let mut h = Hunt::new(vec![at("a", 0.0, 0.0), at("b", 100.0, 0.0), at("", 1.0, 1.0), Target { up: Some(30.0), ..at("c", 100.0, 3.0) }]);
        assert_eq!((h.targets.len(), h.done(), h.aim([90.0, 0.0])), (3, false, Some(1)));
        // under the one on the bridge, and then on it
        assert_eq!((h.go([100.0, 1.0], Some(2.0)), h.go([100.0, 1.0], Some(2.0))), (vec![1], vec![]));
        assert_eq!((h.go([100.0, 1.0], Some(25.0)), h.found(), h.next()), (vec![2], 2, Some(0)));
        assert!(h.take("a") && !h.take("a") && h.done());
        // one after another: what comes later does not count yet
        let mut h = Hunt::read(&serde_json::json!({ "targets": [{ "id": "a", "name": "A", "at": [0, 0] }, { "id": "b", "at": [50, 0] }, { "id": "c" }], "order": "in-turn", "radius": 10 }));
        assert_eq!((h.targets.len(), h.aim([50.0, 0.0]), h.go([50.0, 0.0], None), h.go([9.0, 0.0], None), h.go([50.0, 0.0], None), h.done()), (2, Some(0), vec![], vec![0], vec![1], true));
    }
    #[test]
    fn it_says_and_picks_what_the_web_game_does() {
        // (hash, spread and hintFor of objectives.ts, asked for the same)
        for (n, v) in HASHES { assert_eq!(hash(*n), *v) }
        let all: Vec<[f64; 2]> = (0..40).map(|i| { let i = f64::from(i); [i * 37.0 % 400.0, i * 91.0 % 300.0] }).collect();
        assert_eq!((spread(&all, 8, 7), spread(&all, 5, 1)), (SEVEN.to_vec(), ONE.to_vec()));
        assert!(spread(&all, 100, 3).len() == 40 && spread(&[], 3, 1).is_empty());
        for (d, s) in HINTS { assert_eq!(hint(&at("a", d[0], d[1]), [0.0, 0.0]), *s) }
        assert_eq!((what_is("shop=car_parts").as_deref(), what_is("shop=convenience").as_deref(), what_is("amenity=school")), (Some("a car parts shop"), Some("a corner store"), None));
        // (the web game says "a yes shop" and "a interior decoration;clothes shop")
        assert_eq!((what_is("shop=yes").as_deref(), what_is("shop=interior_decoration;clothes").as_deref(), what_is("shop=vacant")), (Some("a shop"), Some("an interior decoration shop"), None));
    }
    const HASHES: &[(i32, f64)] = &[(0, 0.11478774505667388), (1, 0.24678996880538762), (7, 0.38546495721675456), (42, 0.6052086122799665), (-3, 0.7021963989827782)];
    const SEVEN: [usize; 8] = [15,10,0,32,23,17,39,34];
    const ONE: [usize; 5] = [9,0,23,10,37];
    const HINTS: &[([f64; 2], &str)] = &[([0.0, 10.0], "a park, north, right here"), ([80.0, 80.0], "a park, north-east, really close"), ([300.0, 0.0], "a park, east, a couple of blocks away"), ([-500.0, -500.0], "a park, south-west, a good walk away"), ([10.0, -2000.0], "a park, south, across town")];
}
