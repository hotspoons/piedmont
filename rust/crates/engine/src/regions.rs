//! How nature looks where: by files of rules, from the general one down to a kind of ground (docs/dev/regions.md). A bake says what was
//! measured; what that looks like is said here, so that another colour needs no other bake. Whatever a file leaves out, or has wrong, comes
//! from the level above it, and the general file has everything.
use serde_json::Value;
use std::{collections::BTreeMap, sync::OnceLock};

const FILES: [&str; 6] = [
    include_str!("../data/regions/general.json"), include_str!("../data/regions/us.json"), include_str!("../data/regions/mid-atlantic.json"),
    include_str!("../data/regions/humid-subtropical.json"), include_str!("../data/regions/coastal-plain.json"), include_str!("../data/regions/piedmont.json"),
];
/// who says it, the last one goes before the others
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum By { Ours, /** a plugin, or the map itself */ Plugin, Game }
/// how many sorts of ground one map can show, and what a stream runs over: mud, sand, gravel, rock
pub const GROUPS: usize = 8;
const BEDS: [&str; 4] = ["mud", "sand", "gravel", "rock"];
/// For the shaders (`beds` of frame.wgsl), four to a sort of ground: dark with how gray it goes where it is wet, light with how much grain it has, and a stain with how much of it there is. Linear light.
pub type Table = [[[f32; 4]; 3]; GROUPS * 4];

/// the bake's words for a rock (`ROCK_TYPES` of bake/piedmont_bake/cuts.py, which counts them in the same way)
const ROCKS: [(&str, &[&str]); 8] = [
    ("greenstone", &["metabasalt", "greenstone", "basalt", "metavolcanic", "metaandesite", "metarhyolite", "diabase"]), ("phyllite", &["phyllite", "slate", "phyllonite"]),
    ("schist", &["schist", "gneiss", "metagraywacke", "migmatite"]), ("granite", &["granodiorite", "granite", "diorite", "gabbro", "tonalite", "intrusive"]),
    ("sandstone", &["sandstone", "quartzite", "conglomerate", "arkose", "graywacke"]), ("shale", &["shale", "siltstone", "mudstone", "argillite", "claystone"]),
    ("limestone", &["limestone", "dolostone", "dolomite", "marble", "calcareous"]), ("sand", &["gravel", "sand", "clay", "silt", "glauconitic", "unconsolidated"]),
];
fn rock_of(unit: &Value) -> Option<&'static str> {
    let text = format!("{} {}", unit["lith"].as_str().unwrap_or(""), unit["descrip"].as_str().unwrap_or("")).to_lowercase();
    ROCKS.iter().fold((None, 0), |best, (name, words)| { let n = words.iter().map(|w| text.matches(w).count()).sum(); if n > best.1 { (Some(*name), n) } else { best } }).0
}

/// one sort of ground as it looks here
#[derive(Clone, Copy, Debug, PartialEq)]
struct Look { rocky: f64, stones: f64, from: f64, many: f64, beds: [[[f32; 4]; 3]; 4] }
impl Look {
    fn read(v: &Value) -> Look {
        let b = &v["bed"];
        let c = |v: &Value, w: f32| { let [r, g, b] = colour(v).unwrap_or([0.1; 3]); [r, g, b, w] };
        Look { rocky: b["rocky"].as_f64().unwrap_or(0.0), stones: b["stones"].as_f64().unwrap_or(1.0), from: v["slope"]["from"].as_f64().unwrap_or(45.0), many: v["slope"]["many"].as_f64().unwrap_or(0.0), beds: BEDS.map(|k| { let b = &b[k]; [("dark", "grayed"), ("light", "grain"), ("stain", "stained")].map(|(k, much)| c(&b[k], b[much].as_f64().unwrap_or(0.0) as f32)) }) }
    }
    fn mix(&self, o: &Look, t: f64) -> Look {
        let m = |a: f64, b: f64| a + (b - a) * t;
        Look { rocky: m(self.rocky, o.rocky), stones: m(self.stones, o.stones), from: m(self.from, o.from), many: m(self.many, o.many), beds: std::array::from_fn(|k| std::array::from_fn(|c| std::array::from_fn(|i| m(f64::from(self.beds[k][c][i]), f64::from(o.beds[k][c][i])) as f32))) }
    }
}
/// `#rrggbb` as light
fn colour(v: &Value) -> Option<[f32; 3]> {
    let s = v.as_str()?.strip_prefix('#').filter(|s| s.len() == 6 && s.bytes().all(|b| b.is_ascii_hexdigit()))?;
    Some([0, 2, 4].map(|i| { let v = f64::from(u8::from_str_radix(&s[i..i + 2], 16).unwrap()) / 255.0; (if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }) as f32 }))
}
/// Takes out of a file what is no use, and says so: the level above stands in for it.
fn clean(v: &mut Value, id: &str, notes: &mut Vec<String>) {
    let within = |v: &Value, hi: f64| v.as_f64().is_some_and(|n| (0.0..=hi).contains(&n));
    let mut drop = |o: &mut Value, at: &str, good: &dyn Fn(&str, &Value) -> bool| match o {
        Value::Object(m) => m.retain(|k, v| { let ok = good(k, v); if !ok { notes.push(format!("region {id}: {at}{k} is not understood and left out")) } ok }),
        Value::Null => {}
        _ => { notes.push(format!("region {id}: {at} is not understood and left out")); *o = Value::Null }
    };
    drop(v, "", &|k, v| match k { "id" | "kind" | "in" | "name" | "climate" => v.is_string(), "where" | "rock" | "province" => v.is_array(), "bed" | "slope" => v.is_object(), _ => false });
    if v.get("slope").is_some() { drop(&mut v["slope"], "slope.", &|k, v| match k { "from" => within(v, 90.0), "many" => within(v, 10.0), _ => false }) }
    if v.get("bed").is_none() { return }
    drop(&mut v["bed"], "bed.", &|k, v| match k { "rocky" => within(v, 1.0), "stones" => within(v, 10.0), _ => BEDS.contains(&k) && v.is_object() });
    for k in BEDS { if v["bed"].get(k).is_some() { drop(&mut v["bed"][k], &format!("bed.{k}."), &|k, v| match k { "dark" | "light" | "stain" => colour(v).is_some(), "stained" | "grayed" | "grain" => within(v, 1.0), _ => false }) } }
}
fn lay(over: &mut Value, v: &Value) {
    match (over, v) { (Value::Object(a), Value::Object(b)) => for (k, v) in b { lay(a.entry(k.clone()).or_insert(Value::Null), v) }, (a, b) => *a = b.clone() }
}

/// Which province of the lower 48 states a place is in, by squares of about 4 km (bake/scripts/provinces.py).
struct Provinces { from: [f64; 2], by: [f64; 2], cols: usize, names: Vec<String>, at: Vec<u8> }
impl Provinces {
    fn read(t: &str) -> Option<Provinces> {
        let mut p: Option<Provinces> = None;
        for l in t.lines().filter(|l| !l.starts_with('#')) {
            let (k, rest) = l.split_once(' ').unwrap_or((l, ""));
            match k {
                "grid" => { let n: Vec<f64> = rest.split(' ').map(|v| v.parse().ok()).collect::<Option<_>>()?; let [w, n, x, y, cols, rows] = n[..] else { return None }; p = Some(Provinces { from: [w, n], by: [x, y], cols: cols as usize, names: vec![String::new()], at: Vec::with_capacity((cols * rows) as usize) }) }
                "name" => p.as_mut()?.names.push(rest.split_once(' ')?.1.into()),
                "row" => { let p = p.as_mut()?; let end = p.at.len() + p.cols; for r in rest.split(' ').filter(|r| !r.is_empty()) { let (v, n) = r.split_once('*')?; let n: usize = n.parse().ok()?; p.at.extend(std::iter::repeat_n(v.parse::<u8>().ok()?, n)) } if p.at.len() > end { return None } p.at.resize(end, 0) }
                _ => return None,
            }
        }
        p
    }
    fn ours() -> Option<&'static Provinces> { static P: OnceLock<Option<Provinces>> = OnceLock::new(); P.get_or_init(|| Provinces::read(include_str!("../data/provinces.txt"))).as_ref() }
    fn at(&self, [lon, lat]: [f64; 2]) -> Option<&str> {
        let (c, r) = ((lon - self.from[0]) / self.by[0], (self.from[1] - lat) / self.by[1]);
        if !(c >= 0.0 && r >= 0.0 && c < self.cols as f64) { return None }
        self.at.get(r as usize * self.cols + c as usize).filter(|v| **v > 0).and_then(|v| self.names.get(usize::from(*v))).map(String::as_str)
    }
}
/// km: a border of the provinces may be so far off, and over as much to each side of it one goes over into the other
const UNSURE: f64 = 6.0;
const DEGREE: f64 = 111.2;

/// what a stream is told of its bed: which sort of ground, how much of a measured roughness counts there, how many stones lie in it
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bed { pub group: u8, pub rocky: f64, pub stones: f64 }
/// what a steep place is told: from how many degrees on it is rock, how many stones it has against the usual, and their colour, as light
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Slope { pub from: f64, pub many: f64, pub tint: [f64; 3] }
/// a sort of ground, or some of one and some of another in quarters; none: what the region says
type Sort = (Option<usize>, Option<usize>, u8);
pub struct Regions {
    /// the regions this place is in, the most exact last
    pub chain: Vec<String>,
    /// what was left out of the files, and why
    pub notes: Vec<String>,
    place: [f64; 2], bbox: [f64; 4], grounds: Vec<Kind>, main: Option<usize>, groups: Vec<(Sort, Look)>,
}
struct Kind { id: String, rock: Vec<String>, province: Vec<String>, look: Look }
impl Default for Regions { fn default() -> Self { Regions::of([-76.7, 39.0], [0.0; 4], &Value::Null, &[]) } }
impl Regions {
    /// `place`: degrees east and north of the map's middle; `bbox`: how far it goes, m; `units`: the geology that its manifest lists; `more`: files over ours
    pub fn of(place: [f64; 2], bbox: [f64; 4], units: &Value, more: &[(By, Value)]) -> Regions { Self::with(place, bbox, units, more, Provinces::ours()) }
    fn with(place: [f64; 2], bbox: [f64; 4], units: &Value, more: &[(By, Value)], provinces: Option<&Provinces>) -> Regions {
        let mut notes = vec![];
        // each file by its name, and what each of the three says in it
        let mut files: BTreeMap<String, [Value; 3]> = BTreeMap::new();
        for (by, mut v) in FILES.iter().map(|t| (By::Ours, serde_json::from_str(t).expect("a region of ours"))).chain(more.iter().cloned()) {
            let Some(id) = v["id"].as_str().map(String::from) else { notes.push("a region without an id is left out".into()); continue };
            clean(&mut v, &id, &mut notes);
            lay(&mut files.entry(id).or_default()[by as usize], &v);
        }
        let heads: BTreeMap<&str, Value> = files.iter().map(|(id, l)| { let mut h = Value::Null; for v in l { if v.is_object() { lay(&mut h, v) } } (id.as_str(), h) }).collect();
        let up = |id: &str| { let mut c = vec![id.to_string()]; while let Some(o) = heads.get(c[c.len() - 1].as_str()).and_then(|h| h["in"].as_str()) { if c.iter().any(|i| i == o) || !heads.contains_key(o) { break } c.push(o.into()) } c.reverse(); c };
        let here = |h: &Value| h["where"].as_array().is_some_and(|l| l.iter().any(|b| { let n = |i: usize| b[i].as_f64().unwrap_or(f64::NAN); place[0] >= n(0) && place[1] >= n(1) && place[0] <= n(2) && place[1] <= n(3) }));
        let mut chain = vec!["general".to_string()];
        for (id, h) in &heads { if h["kind"] == "region" && here(h) { let c = up(id); if c.len() > chain.len() { chain = c } } }
        if chain[0] != "general" { chain.insert(0, "general".into()) }
        let climate = chain.iter().rev().find_map(|r| heads[r.as_str()]["climate"].as_str()).filter(|c| files.contains_key(*c)).map(String::from);
        // what a game says goes before what a plugin says, whatever it is about; and within each the ground goes before the climate, and that before the region
        let look = |ground: Option<&str>| {
            let mut all = Value::Object(Default::default());
            for by in 0..3 { for id in chain.iter().map(String::as_str).chain(climate.as_deref()).chain(ground) { let v = &files[id][by]; if v.is_object() { lay(&mut all, v) } } }
            Look::read(&all)
        };
        let words = |v: &Value| v.as_array().into_iter().flatten().filter_map(|w| w.as_str().map(String::from)).collect();
        let grounds: Vec<Kind> = heads.iter().filter(|(_, h)| h["kind"] == "ground" && h["in"].as_str().is_none_or(|r| chain.iter().any(|c| c == r))).map(|(id, h)| Kind { id: id.to_string(), rock: words(&h["rock"]), province: words(&h["province"]), look: look(Some(id)) }).collect();
        // the units have no places: they say something only where they all say the same
        let said: Vec<Option<usize>> = units.as_array().into_iter().flatten().filter_map(rock_of).map(|r| grounds.iter().position(|g| g.rock.iter().any(|o| o == r))).collect();
        let main = (0..grounds.len()).find(|g| said.len() >= 3 && said.iter().filter(|s| **s == Some(*g)).count() * 10 >= said.len() * 9);
        let none = look(None);
        let mut r = Regions { chain, notes, place, bbox, grounds, main, groups: vec![] };
        let first = if main.is_some() { (main, None, 0) } else { r.province(place, provinces) };
        let alone = |g| (g, None, 0);
        let mut sorts = vec![first];
        for s in std::iter::once(alone(None)).chain((0..r.grounds.len()).map(|g| alone(Some(g)))) { if !sorts.contains(&s) { sorts.push(s) } }
        // (the edge of a province goes through few maps, and is then one between two of them)
        if main.is_none() { for i in 0..=16 { for k in 0..=16 {
            let at = |a: f64, b: f64, n: i32| a + (b - a) * f64::from(n) / 16.0;
            let s = r.province(r.whereabouts([at(bbox[0], bbox[2], i), at(bbox[1], bbox[3], k)]), provinces);
            if !sorts.contains(&s) { sorts.push(s) }
        } } }
        if sorts.len() > GROUPS { r.notes.push(format!("this map has {} sorts of ground, and {GROUPS} are shown", sorts.len())); sorts.truncate(GROUPS) }
        let of = |g: Option<usize>| g.map_or(none, |g| r.grounds[g].look);
        r.groups = sorts.into_iter().map(|s| (s, of(s.0).mix(&of(s.1), f64::from(s.2) / 4.0))).collect();
        r
    }
    /// degrees of a place that is so many metres east and north of the map's middle: near enough for squares of 4 km
    fn whereabouts(&self, [x, y]: [f64; 2]) -> [f64; 2] { [self.place[0] + x / 1000.0 / (DEGREE * self.place[1].to_radians().cos().max(0.01)), self.place[1] + y / 1000.0 / DEGREE] }
    /// the ground of a province, and near its border some of the next one's
    fn province(&self, [lon, lat]: [f64; 2], p: Option<&Provinces>) -> Sort {
        let Some(p) = p else { return (None, None, 0) };
        let mut n: BTreeMap<Option<usize>, u32> = BTreeMap::new();
        // (places round it as far as the border may be off; what is in no province, as the sea is, says nothing)
        for (ring, many) in [(0.0, 1), (0.5, 8), (1.0, 16)] { for i in 0..many {
            let (s, c) = (f64::from(i) / f64::from(many) * std::f64::consts::TAU).sin_cos();
            let d = ring * UNSURE / DEGREE;
            let Some(name) = p.at([lon + c * d / lat.to_radians().cos().max(0.01), lat + s * d]) else { continue };
            *n.entry(self.grounds.iter().position(|g| g.province.iter().any(|o| o == name))).or_default() += 1;
        } }
        let mut n: Vec<_> = n.into_iter().collect();
        n.sort_by_key(|k| std::cmp::Reverse(k.1));
        match n[..] {
            [] => (None, None, 0),
            [a] => (a.0, None, 0),
            // (the same two always in the same order, or there would be twice as many sorts)
            [a, b, ..] => { let (a, b) = if a.0 < b.0 { (a, b) } else { (b, a) }; match (f64::from(b.1) / f64::from(a.1 + b.1) * 4.0).round() as u8 { 0 => (a.0, None, 0), 4 => (b.0, None, 0), t => (a.0, b.0, t) } }
        }
    }
    /// The bed of a stream. `rock`: what the bake found it runs over; `counted`: how much of its roughness the bake let count; `at`: a place on it, metres east and north.
    pub fn bed(&self, rock: Option<&str>, counted: f64, at: [f64; 2]) -> Bed {
        let known = rock.filter(|r| ROCKS.iter().any(|o| o.0 == *r));
        let of = |s: Sort| self.groups.iter().position(|g| g.0 == s).or_else(|| self.groups.iter().position(|g| g.0 == (if s.2 > 2 { s.1 } else { s.0 }, None, 0))).unwrap_or(0);
        let g = match known {
            Some(r) => match self.grounds.iter().position(|g| g.rock.iter().any(|o| o == r)) { Some(g) => of((Some(g), None, 0)), None => { let g = of((None, None, 0)); return Bed { group: g as u8, rocky: counted, stones: self.groups[g].1.stones } } },
            None if self.main.is_some() => 0,
            None => of(self.province(self.whereabouts(at), Provinces::ours())),
        };
        let l = &self.groups[g].1;
        // (what nobody knows never makes a bed rockier than the bake took it for)
        Bed { group: g as u8, rocky: if known.is_some() { l.rocky } else { l.rocky.min(counted) }, stones: l.stones }
    }
    /// A steep place, by the same ground as a stream there has.
    pub fn slope(&self, rock: Option<&str>, at: [f64; 2]) -> Slope {
        let l = &self.groups[usize::from(self.bed(rock, 0.0, at).group)].1;
        Slope { from: l.from, many: l.many, tint: std::array::from_fn(|i| f64::from(l.beds[3][0][i] + l.beds[3][1][i]) / 2.0) }
    }
    /// from how many degrees on anything can be rock on this map; none: nothing is
    pub fn steepest(&self) -> Option<f64> { self.groups.iter().filter(|g| g.1.many > 0.0).map(|g| g.1.from).reduce(f64::min) }
    /// Is a place, metres east and north, at least `by` within what was surveyed? Past that the ground is drawn from something coarser, and there is a step between the two.
    pub fn surveyed(&self, [x, y]: [f64; 2], by: f64) -> bool { let b = self.bbox; b[0] >= b[2] || x > b[0] + by && x < b[2] - by && y > b[1] + by && y < b[3] - by }
    /// the names of the sorts of ground this map can show, for whoever wants to know
    pub fn shown(&self) -> Vec<String> { let name = |g: Option<usize>| g.map_or("region", |g| &self.grounds[g].id).to_string(); self.groups.iter().map(|((a, b, t), _)| if *t > 0 { format!("{} and {}/4 {}", name(*a), t, name(*b)) } else { name(*a) }).collect() }
    pub fn table(&self) -> Table { std::array::from_fn(|i| self.groups.get(i / 4).unwrap_or(&self.groups[0]).1.beds[i % 4]) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const HERE: [f64; 2] = [-76.7, 39.0];
    const SIDE: [f64; 4] = [-1000.0, -1000.0, 1000.0, 1000.0];
    fn of(place: [f64; 2], units: Value, more: &[(By, Value)]) -> Regions { Regions::of(place, SIDE, &units, more) }
    #[test]
    fn our_files_have_nothing_wrong_and_the_general_one_has_everything() {
        assert_eq!(Regions::default().notes, Vec::<String>::new());
        let g: Value = serde_json::from_str(FILES[0]).unwrap();
        for k in BEDS { for c in ["dark", "light", "stain"] { assert!(colour(&g["bed"][k][c]).is_some(), "{k} {c}") } for much in ["stained", "grayed", "grain"] { assert!(g["bed"][k][much].is_number(), "{k} {much}") } }
        assert!(g["bed"]["rocky"].is_number() && g["bed"]["stones"].is_number() && g["slope"]["from"].is_number() && g["slope"]["many"].is_number());
        assert!(FILES.iter().all(|t| serde_json::from_str::<Value>(t).unwrap()["id"].is_string()));
    }
    #[test]
    fn a_place_is_in_the_most_exact_region_there_is() {
        assert_eq!(of(HERE, Value::Null, &[]).chain, ["general", "us", "mid-atlantic"]);
        assert_eq!(of([-105.0, 40.0], Value::Null, &[]).chain, ["general", "us"]);
        assert_eq!(of([13.4, 52.5], Value::Null, &[]).chain, ["general"]);
        // Alaska and Hawaii have a region and no province; nobody's ground is anybody's there
        for p in [[-149.9, 61.2], [-157.8, 21.3], [13.4, 52.5]] { let r = of(p, Value::Null, &[]); assert_eq!((r.bed(None, 0.8, [0.0; 2]).rocky, r.shown()[0].as_str()), (0.25, "region"), "{p:?}") }
    }
    #[test]
    fn unknown_ground_is_not_rocky_and_known_rock_is_as_it_was() {
        let r = of([13.4, 52.5], Value::Null, &[]);
        assert_eq!(r.bed(None, 0.8, [0.0; 2]).rocky, 0.25);
        assert_eq!(r.bed(Some("nothing known"), 0.8, [0.0; 2]).rocky, 0.25);
        // (there is no file for the ground of Berlin, and what the bake knew of its rock stays)
        assert_eq!((r.bed(Some("schist"), 1.0, [0.0; 2]).rocky, r.bed(Some("sand"), 0.25, [0.0; 2]).rocky), (1.0, 0.25));
        let r = of(HERE, Value::Null, &[]);
        assert_eq!((r.bed(Some("schist"), 1.0, [0.0; 2]).rocky, r.bed(Some("sand"), 0.25, [0.0; 2]).rocky), (1.0, 0.25));
        assert_ne!(r.bed(Some("schist"), 1.0, [0.0; 2]).group, r.bed(Some("sand"), 0.25, [0.0; 2]).group);
    }
    #[test]
    fn a_streams_own_rock_goes_before_the_units_and_those_before_the_province() {
        let (soft, hard) = (json!({ "lith": "sand, clay" }), json!({ "lith": "schist" }));
        // a place far into the province of the piedmont
        let west = [-77.6, 39.0];
        let name = |r: &Regions, rock: Option<&str>| r.shown()[usize::from(r.bed(rock, 0.8, [0.0; 2]).group)].clone();
        assert_eq!(name(&of(west, Value::Null, &[]), None), "piedmont");
        let r = of(west, json!([soft, soft, soft]), &[]);
        assert_eq!((name(&r, None).as_str(), name(&r, Some("granite")).as_str()), ("coastal-plain", "piedmont"));
        // units that do not agree say nothing, and neither do two of them, nor a number of them
        for u in [json!([soft, soft, hard]), json!([soft, soft]), json!(17)] { assert_eq!(name(&of(west, u, &[]), None), "piedmont") }
        // a province never makes it rockier than the bake took it for
        assert_eq!(of(west, Value::Null, &[]).bed(None, 0.8, [0.0; 2]).rocky, 0.8);
    }
    #[test]
    fn between_two_provinces_one_goes_over_into_the_other() {
        let r = Regions::of([-77.0, 39.0], [-40_000.0, -5000.0, 40_000.0, 5000.0], &Value::Null, &[]);
        let row: Vec<(String, f64)> = (-40..=40).map(|k| { let b = r.bed(None, 1.0, [f64::from(k) * 1000.0, 0.0]); (r.shown()[usize::from(b.group)].clone(), b.rocky) }).collect();
        assert_eq!((row[0].0.as_str(), row[80].0.as_str()), ("piedmont", "coastal-plain"), "{row:?}");
        // no step of more than a quarter of the way from one kilometre to the next, but where a border turns back on itself, and there two
        let steps: Vec<f64> = row.windows(2).map(|w| (w[0].1 - w[1].1).abs()).collect();
        assert!(steps.iter().all(|s| *s <= 0.75 * 0.5 + 1e-9), "{row:?}");
        assert!(row.iter().filter(|b| b.1 > 0.26 && b.1 < 0.99).count() >= 4, "{row:?}");
    }
    #[test]
    fn a_game_goes_before_a_plugin_and_that_before_us() {
        let red = |c: &str| json!({ "id": "coastal-plain", "bed": { "sand": { "dark": c } } });
        let dark = |more: &[(By, Value)]| { let r = of(HERE, Value::Null, more); r.table()[usize::from(r.bed(Some("sand"), 0.25, [0.0; 2]).group) * 4 + 1] };
        let ours = dark(&[]);
        let (plugin, game) = (dark(&[(By::Plugin, red("#ff0000"))]), dark(&[(By::Game, red("#0000ff")), (By::Plugin, red("#ff0000"))]));
        assert_eq!((&plugin[0][..3], &game[0][..3]), (&[1.0, 0.0, 0.0][..], &[0.0, 0.0, 1.0][..]));
        // what they do not say stays
        assert_eq!((plugin[0][3], plugin[1], plugin[2]), (ours[0][3], ours[1], ours[2]));
        // a game's word on a whole region goes before ours on a kind of ground
        assert_eq!(dark(&[(By::Game, json!({ "id": "general", "bed": { "sand": { "dark": "#ffffff" } } }))])[0][0], 1.0);
    }
    #[test]
    fn what_is_wrong_is_left_out_and_said() {
        let bad = json!({ "id": "coastal-plain", "bed": { "rocky": 7, "sand": { "dark": "rust", "stained": "much" }, "lava": {} }, "sky": 1 });
        let r = of(HERE, Value::Null, &[(By::Game, bad), (By::Game, json!({ "bed": {} })), (By::Game, json!(3)), (By::Game, json!({ "id": "x", "bed": 4 }))]);
        assert_eq!(r.table(), of(HERE, Value::Null, &[]).table());
        assert_eq!(r.notes.len(), 8, "{:?}", r.notes);
    }
    #[test]
    fn without_the_provinces_the_region_says_it() {
        let r = Regions::with([-77.6, 39.0], SIDE, &Value::Null, &[], None);
        assert_eq!(r.shown()[0], "region");
        assert!(Provinces::read("grid 1 2").is_none() && Provinces::read("no such thing").is_none() && Provinces::read("").is_none());
    }
    #[test]
    fn the_provinces_are_where_they_are() {
        let p = Provinces::ours().expect("provinces.txt");
        for (at, name) in [([-76.5, 38.98], "COASTAL PLAIN"), ([-77.6, 39.0], "PIEDMONT"), ([-78.3, 38.6], "BLUE RIDGE"), ([-90.0, 30.3], "COASTAL PLAIN"), ([-105.9, 39.5], "SOUTHERN ROCKY MOUNTAINS"), ([-100.0, 41.0], "GREAT PLAINS")] { assert_eq!(p.at(at), Some(name), "{at:?}") }
        assert_eq!((p.at([-60.0, 35.0]), p.at([10.0, 50.0]), p.at([-149.9, 61.2])), (None, None, None));
    }
}
