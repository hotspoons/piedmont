//! A piece of what lies on a map: the whole of it, as a small map's manifest has it, or one square kilometre of a large
//! one, which is a file of its own (`vt/0/<x>_<y>.json`, bake/vtiles.py). `Plan::join` puts pieces together again.
use crate::{meet::meet, bridge::{Bridges, Deck}, files::breath, lots::Lot, power::Power, stand::Stood, plan::{area, guessed, UNSAID, network_of, road, Building, Crop, Land, Road, Stop, Zone}, water::Wet};
use serde_json::{Map, Value};
use std::{collections::HashMap, sync::Arc};

type P = [f64; 2];
/// `whole`: with what is only seen from close by: walks, drives, car parks, and what the land is used for
#[derive(Default)]
pub struct Part {
    pub whole: bool,
    pub roads: Vec<Arc<Road>>, pub paths: Vec<Arc<Road>>, pub walks: Vec<Arc<Road>>, /** trails and railways, by `trail` */ pub trails: Vec<Arc<Road>>, pub lots: Vec<Arc<Lot>>, pub buildings: Vec<Arc<Building>>, pub pois: Vec<Arc<Poi>>, pub land: Vec<Arc<Land>>,
    /// the junctions as the traffic's network reads them, and its water
    pub junctions: String, pub water: Wet,
    /// bridges that no road is on
    pub loose: Vec<Arc<Deck>>, pub power: Power, pub stood: Stood,
    /// where traffic stops at its junctions
    pub stops: Vec<Stop>,
}
fn stops(list: &Value) -> impl Iterator<Item = Stop> + '_ {
    list.as_array().into_iter().flatten().flat_map(|j| {
        let lights = j["control"] == "signals";
        j["approaches"].as_array().into_iter().flatten().filter(move |a| lights || a["stop"] == true).filter_map(move |a| {
            let (x, y, b) = (a["stop_x"].as_f64()?, a["stop_y"].as_f64()?, a["bearing_deg"].as_f64()?.to_radians());
            Some(Stop { at: [x, -y], dir: [b.sin(), -b.cos()], lights })
        })
    })
}
/// Where people walk beside roads: a place in every eight metres of every pavement a map has.
#[derive(Default)]
struct Footways { at: HashMap<[i32; 2], Vec<P>>, lo: P, hi: P }
/// m: from the middle of a street to a pavement beside it, at most
const BESIDE: f64 = 24.0;
impl Footways {
    fn of<'a>(walks: impl Iterator<Item = &'a Arc<Road>>) -> Self {
        let mut f = Footways { at: HashMap::new(), lo: [f64::MAX; 2], hi: [f64::MIN; 2] };
        for w in walks.filter(|w| w.name == "sidewalk") { for (p, ..) in crate::bridge::stations(&w.line, 6.0) {
            f.at.entry(p.map(|v| (v / BESIDE).floor() as i32)).or_default().push(p);
            for i in 0..2 { f.lo[i] = f.lo[i].min(p[i]); f.hi[i] = f.hi[i].max(p[i]) }
        } }
        f
    }
    /// A larger road is a street of a town, with kerbs and no shoulders, where a pavement goes beside it nearly all of its way. (Between towns one in ten metres has one.) Asked where this piece of the map knows of any.
    fn street(&self, b: &Value) -> bool {
        if !matches!(b["highway"].as_str(), Some("trunk" | "primary" | "secondary" | "trunk_link" | "primary_link" | "secondary_link")) { return false }
        let l: Vec<P> = points(&b["coords"]).into_iter().filter(|p| (0..2).all(|i| p[i] > self.lo[i] - BESIDE && p[i] < self.hi[i] + BESIDE)).collect();
        let beside = |p: &&P| { let c = p.map(|v| (v / BESIDE).floor() as i32); (-1..=1).any(|x| (-1..=1).any(|z| self.at.get(&[c[0] + x, c[1] + z]).is_some_and(|q| q.iter().any(|q| (q[0] - p[0]).hypot(q[1] - p[1]) < BESIDE)))) };
        l.len() > 1 && l.iter().filter(beside).count() * 10 >= l.len() * 9
    }
    fn say(&self, b: &mut Value) { if self.street(b) { b["kerb"] = Value::Bool(true) } }
}
/// A shop or an office that has a name, by the point the map has it at. In the web game's frame: east and NORTH. `trade`: whoever passes is meant to come in
#[derive(Clone, Debug)]
pub struct Poi { pub at: P, pub name: String, pub trade: bool, /** as the map says it: shop=bakery */ pub kind: String }
/// is this kind of place one with a board over its window?
pub fn trade(kind: &str) -> bool {
    const TRADES: [&str; 18] = ["restaurant", "cafe", "fast_food", "bar", "pub", "bank", "pharmacy", "ice_cream", "cinema", "theatre", "clinic", "dentist", "doctors", "post_office", "library", "nightclub", "veterinary", "childcare"];
    let of = |key: &str, all: &[&str]| kind.strip_prefix(key).is_some_and(|k| all.iter().any(|a| k.starts_with(a)));
    kind.starts_with("shop=") || of("tourism=", &["hotel", "hostel", "museum", "gallery"]) || of("amenity=", &TRADES)
}
fn poi(b: &Value) -> Option<Poi> {
    let (kind, name) = (b["kind"].as_str()?, b["name"].as_str().filter(|n| !n.is_empty())?);
    let office = kind.starts_with("office=") || ["school", "college", "university", "courthouse", "townhall", "police", "fire_station"].iter().any(|k| kind.strip_prefix("amenity=").is_some_and(|a| a.starts_with(k)));
    (trade(kind) || office).then(|| Poi { at: [n(&b["x"]), n(&b["y"])], name: name.into(), trade: trade(kind), kind: kind.into() })
}
fn n(v: &Value) -> f64 { v.as_f64().unwrap_or(0.0) }
fn points(v: &Value) -> Vec<P> { v.as_array().into_iter().flatten().map(|c| [n(&c[0]), -n(&c[1])]).collect() }
fn line(b: &Value) -> Option<Vec<P>> { Some(points(&b["coords"])).filter(|l| l.len() > 1) }
fn ring(b: &Value) -> Option<Vec<P>> { Some(points(&b["ring"])).filter(|l| l.len() > 2) }

/// what is read of each kind of thing, and nothing else is even looked at
const KINDS: &[(&str, bool, &[&str])] = &[
    ("branches", false, &["id", "name", "ref", "ident", "highway", "lanes", "oneway", "circle", "length_m", "coords", "segments", "elev_s", "under_s", "junctions", "dead_ends"]),
    ("buildings", false, &["ring", "tags", "rect", "area_m2", "height_m", "height_src", "roof"]),
    ("intersections", false, &["list"]),
    ("driveways", true, &["service", "width_m", "coords"]), ("stubs", false, &["highway", "name", "lanes", "oneway", "service", "width_m", "coords"]), ("sidewalks", true, TRAIL),
    ("landuse", true, &["class", "crop", "ring"]), ("parking", true, &["kind", "surface", "ring", "holes"]), ("trails", true, TRAIL), ("rail", true, TRAIL), ("water", false, &["lines", "areas"]), ("power", false, &["lines", "supports"]),
    ("pois", false, &["kind", "name", "x", "y"]), ("street", true, &["kind", "x", "y", "tags"]), ("barriers", true, &["kind", "height_m", "material", "coords"]), ("signals", true, &["masts", "signs"]),
];
const TRAIL: &[&str] = &["kind", "width_m", "marked", "surface", "trailblazed", "coords"];
/// what is asked of a building's tags anywhere
const TAGS: &[&str] = &["building", "building:levels", "amenity", "shop", "office", "tourism", "name", "parking", "roof:shape", "start_date", "building:start_date"];

impl Part {
    fn take(&mut self, kind: &str, b: &Value, up: &Bridges) {
        let way = |name: &str, half: f64, marked: bool| Some(Arc::new(Road { name: name.into(), line: line(b)?, half, marked, ..Road::default() }));
        match kind {
            "branches" => self.roads.extend(line(b).map(|l| { let mut r = road(b, l); up.of(b, &mut r); Arc::new(r) })),
            // (a track is no street: it stays the lane it is)
            "stubs" if b["highway"].as_str().is_some_and(|h| h != "track" && h != "service") => self.roads.extend(line(b).map(|l| Arc::new(stub(b, l)))),
            "stubs" if !self.whole => {}
            "driveways" | "stubs" => self.paths.extend(way(b["service"].as_str().unwrap_or(""), b["width_m"].as_f64().unwrap_or(3.6) / 2.0 + 0.4, false)),
            "sidewalks" if matches!(b["kind"].as_str(), Some("sidewalk" | "crossing") | None) => self.walks.extend(way(b["kind"].as_str().unwrap_or(""), b["width_m"].as_f64().unwrap_or(1.5) / 2.0, b["marked"] == true)),
            "sidewalks" | "trails" | "rail" => self.trails.extend(trail(b, kind == "rail").map(Arc::new)),
            "parking" => self.lots.extend(ring(b).and_then(|r| Lot::new(r, b["holes"].as_array().into_iter().flatten().map(points).collect(), b["kind"].as_str().unwrap_or(""), b["surface"].as_str().unwrap_or(""))).map(Arc::new)),
            "landuse" => self.land.extend(land(b).map(Arc::new)),
            "buildings" => self.buildings.extend(building(b).map(Arc::new)),
            "pois" => self.pois.extend(poi(b).map(Arc::new)),
            "intersections" => { if self.whole { self.stood.take("names", b); self.stops.extend(stops(&b["list"])) } self.junctions += network_of(&serde_json::json!({ "intersections": b })).trim_start_matches("W 3.6\n") }
            "power" => self.power = Power::read(b),
            "water" => self.water = Wet::read(b),
            k => self.stood.take(k, b),
        }
    }
    /// all of a manifest
    pub fn of(m: &Value, up: &Bridges) -> Part {
        let mut p = Part { whole: true, loose: up.loose.clone(), ..Part::default() };
        // the road the map was baked along is kept apart from the others
        for b in m["sidewalks"].as_array().into_iter().flatten() { p.take("sidewalks", b, up) }
        let feet = Footways::of(p.walks.iter());
        p.take("branches", &m["spine"], up);
        let mut roads = m["branches"].as_array().cloned().unwrap_or_default();
        meet(&mut roads, &m["intersections"]["list"], &up.main);
        crate::tunnel::streets_over(&mut roads);
        for b in &mut roads { feet.say(b); p.take("branches", b, up) }
        for b in m["stubs"].as_array().into_iter().flatten() { let mut b = b.clone(); feet.say(&mut b); p.take("stubs", &b, up) }
        for (k, ..) in KINDS[1..].iter().filter(|k| k.0 != "sidewalks" && k.0 != "stubs") { match &m[*k] { Value::Array(a) => for b in a { p.take(k, b, up) }, Value::Null => {} o if *k != "intersections" => p.take(k, o, up), _ => {} } }
        p.stood.take("names", &m["intersections"]);
        p.stops.extend(stops(&m["intersections"]["list"]));
        p
    }
    /// one square kilometre's file, a few things at a time
    pub async fn read(bytes: &[u8], whole: bool, up: &Bridges) -> Result<Part, String> {
        let mut p = Part { whole, ..Part::default() };
        let mut j = Json { b: bytes, i: 0 };
        let mut done = 0;
        // (roads are bent to each other, and wait until all of them are here)
        let (mut roads, mut stubs, mut crossings) = (vec![], vec![], Value::Null);
        j.want(b'{')?;
        while let Some(key) = j.key()? {
            let Some((kind, _, keys)) = KINDS.iter().find(|k| k.0 == key && (whole || !k.1)) else { j.skip()?; if j.i - done > READ { done = j.i; breath().await } continue };
            if j.peek() == Some(b'[') {
                j.want(b'[')?;
                while j.item()? {
                    let b = j.pick(keys)?;
                    if *kind == "branches" { roads.push(b) } else if *kind == "stubs" { stubs.push(b) } else { p.take(kind, &b, up) }
                    if j.i - done > READ { done = j.i; breath().await }
                }
            } else { let mut b = j.pick(keys)?; p.take(kind, &b, up); if *kind == "intersections" { crossings = b["list"].take() } done = j.i; breath().await }
        }
        meet(&mut roads, &crossings, &up.main);
        breath().await;
        crate::tunnel::streets_over(&mut roads);
        breath().await;
        let feet = Footways::of(p.walks.iter());
        breath().await;
        for (i, b) in roads.iter_mut().enumerate() { feet.say(b); p.take("branches", b, up); if i % 16 == 15 { breath().await } }
        for (i, b) in stubs.iter_mut().enumerate() { feet.say(b); p.take("stubs", b, up); if i % 16 == 15 { breath().await } }
        Ok(p)
    }
    /// bytes it holds, nearly
    pub fn weight(&self) -> u64 {
        let ways: usize = [&self.roads, &self.paths, &self.walks, &self.trails].iter().flat_map(|w| w.iter()).map(|r| 200 + r.line.len() * 16).sum();
        let houses: usize = self.buildings.iter().map(|b| 220 + b.ring.len() * 16 + b.tags.len() * 90).sum();
        (ways + houses + self.land.iter().map(|l| 100 + l.ring.len() * 16).sum::<usize>() + self.lots.iter().map(|l| l.weight()).sum::<usize>() + self.pois.iter().map(|p| 80 + p.name.len()).sum::<usize>() + self.junctions.len() + self.water.weight() + self.stood.weight()) as u64
    }
}
/// bytes that are read between two breaths: a millisecond of a slow machine
const READ: usize = 40_000;

/// m: the bake follows a way it has no road for only this far from where it meets one, and then cuts it. A shorter one is all there.
const CUT: f64 = 59.0;
/// A street the bake has only as what comes off another: too short to be a road of its own, or not asked for. It is as wide as any of its
/// class, with its kerbs, and where all of it is there it may have a round end.
fn stub(b: &Value, line: Vec<P>) -> Road {
    let r = road(b, line);
    let ends = if r.length() < CUT { crate::ends::both(&r) } else { vec![] };
    Road { id: format!("stub:{:.1},{:.1}", r.line[0][0], r.line[0][1]), stub: true, ends, ..r }
}
/// what a trail is made of (`trailPaving` of world/trail.ts), or a railway: that is its `name`. What nobody has said anything of is earth: it is nearly always the wild one.
fn trail(b: &Value, rail: bool) -> Option<Road> {
    let line = line(b)?;
    let kind = b["kind"].as_str().unwrap_or("");
    if rail || kind == "rail" { return Some(Road { name: "rail".into(), line, half: 1.7, ..Road::default() }) }
    let word = |k: &str| b[k].as_str().unwrap_or("").split(';').next().unwrap_or("").trim().to_lowercase();
    let name = match word("surface").as_str() {
        "" => if matches!(word("trailblazed").as_str(), "paved" | "sealed") { "paved" } else { "dirt" },
        "asphalt" | "concrete" | "paved" | "paving_stones" | "concrete:plates" | "metal" | "wood" | "chipseal" | "sealed" => "paved",
        "gravel" | "fine_gravel" | "pebblestone" | "compacted" | "unpaved" | "cobblestone" | "sett" => "gravel",
        s if s.contains("asphalt") || s.contains("concrete") || (s.contains("pav") && s != "grass_paver") => "paved",
        s if s.contains("gravel") || s.contains("compact") => "gravel",
        _ => "dirt",
    };
    let wide = b["width_m"].as_f64().filter(|w| *w > 0.0).unwrap_or(match kind { "cycleway" => 2.0, "bridleway" => 1.6, "pedestrian" => 3.0, _ => 1.4 });
    Some(Road { name: name.into(), line, half: wide.clamp(0.6, 6.0) / 2.0, ..Road::default() })
}
fn building(b: &Value) -> Option<Building> {
    let ring = ring(b)?;
    let k = ring.len() as f64;
    let tags: HashMap<String, String> = b["tags"].as_object().into_iter().flatten().filter(|(k, _)| TAGS.contains(&k.as_str())).filter_map(|(k, v)| Some((k.clone(), v.as_str().map(String::from).or_else(|| v.as_f64().map(|n| n.to_string()))?))).collect();
    let (r, area, given) = (&b["rect"], b["area_m2"].as_f64().unwrap_or(100.0), b["height_m"].as_f64().unwrap_or(6.0));
    let height = if b["height_src"] == "default" { guessed(tags.get("building").map_or("yes", |s| s), area, given, ring[0][0], -ring[0][1]) } else { given };
    Some(Building { mid: [ring.iter().map(|p| p[0]).sum::<f64>() / k, ring.iter().map(|p| p[1]).sum::<f64>() / k], ring, height, area, rect: r.is_object().then(|| [n(&r["w"]), n(&r["d"]), n(&r["yaw_deg"])]), tags, roof: match b["roof"].as_str() { Some("flat") => 1, Some("pitched") => 2, Some("front") => 3, _ => 0 } })
}
/// how much less, or more, than elsewhere land is looked after, by its class (`USE` of world/upkeep.ts): the higher, the less
const CARE: &[(&str, f64)] = &[
    ("industrial", 0.24), ("railway", 0.3), ("brownfield", 0.36), ("landfill", 0.36), ("construction", 0.3), ("quarry", 0.24), ("garages", 0.18), ("depot", 0.24), ("retail", 0.13), ("commercial", 0.06),
    ("farmyard", 0.14), ("farmland", 0.06), ("basin", 0.1), ("scrub", 0.12), ("military", -0.06), ("residential", 0.0), ("education", -0.05), ("school", -0.05), ("religious", -0.1), ("institutional", -0.08),
    ("civic_admin", -0.12), ("cemetery", -0.16), ("grass", 0.0), ("village_green", -0.14), ("recreation_ground", -0.05), ("park", -0.08), ("garden", -0.18), ("flowerbed", -0.2), ("golf_course", -0.3), ("pitch", -0.12),
];
/// What grows on a field: what the map says, and where it says nothing corn or beans, by where the field lies, so that a run of them is not one (scene.ts of the web game).
fn crop(l: &Value, ring: &[P]) -> Option<Crop> {
    if l["class"] != "farmland" { return None }
    let said = l["crop"].as_str().or_else(|| l["crop"].as_array()?.first()?.as_str()).unwrap_or("").to_lowercase();
    let any = |all: &[&str]| all.iter().any(|a| said.contains(a));
    if any(&["corn", "maize"]) { return Some(Crop::Corn) }
    if any(&["soy", "bean", "pumpkin", "potato", "vegetable", "tomato", "cabbage", "melon", "strawberr"]) { return Some(Crop::Soy) }
    if any(&["wheat", "barley", "rye", "oat", "grain", "cereal"]) { return Some(Crop::Wheat) }
    if any(&["hay", "grass", "alfalfa", "clover", "pasture"]) { return Some(Crop::Hay) }
    let k = ring.len() as f64;
    let m = [0, 1].map(|i| (ring.iter().map(|p| p[i]).sum::<f64>() / k * 7.3).round() as i64);
    let h = (m[0].wrapping_mul(374_761_393) ^ m[1].wrapping_mul(668_265_263)) as u32;
    Some(if (h ^ h >> 13).wrapping_mul(1_274_126_177) >> 31 == 0 { Crop::Corn } else { Crop::Soy })
}
fn land(l: &Value) -> Option<Land> {
    let class = l["class"].as_str()?;
    let care = CARE.iter().find(|c| c.0 == class).map(|c| c.1);
    let zone = match class {
        "residential" | "commercial" | "retail" | "industrial" | "recreation_ground" | "religious" | "education" | "civic_admin" | "cemetery" | "construction" | "grass" | "flowerbed" | "military" | "garages" | "institutional" | "school" | "village_green" => Some(Zone::Kept),
        "farmland" | "farmyard" | "meadow" | "forest" | "orchard" | "vineyard" | "quarry" | "basin" | "greenhouse_horticulture" | "plant_nursery" | "wood" | "scrub" | "grassland" | "heath" => Some(Zone::Rural),
        _ if care.is_none() => return None,
        _ => None,
    };
    let ring = ring(l)?;
    let of = |f: fn(f64, f64) -> f64| [0, 1].map(|i| ring.iter().map(|p| p[i]).reduce(f).unwrap());
    Some(Land { zone, care: care.unwrap_or(UNSAID), crop: crop(l, &ring), lo: of(f64::min), hi: of(f64::max), size: area(&ring).abs(), ring })
}

/// JSON a piece at a time: what nobody asked for is gone over and not made into anything
pub struct Json<'a> { pub b: &'a [u8], pub i: usize }
impl<'a> Json<'a> {
    pub fn peek(&mut self) -> Option<u8> { while self.b.get(self.i).is_some_and(|c| matches!(c, b' ' | b'\n' | b'\r' | b'\t')) { self.i += 1 } self.b.get(self.i).copied() }
    pub fn want(&mut self, c: u8) -> Result<(), String> { if self.peek() == Some(c) { self.i += 1; Ok(()) } else { Err(format!("{:?} was expected at {}", c as char, self.i)) } }
    /// the next key of an object that is open; none: it ends here
    pub fn key(&mut self) -> Result<Option<String>, String> {
        if self.peek() == Some(b',') { self.i += 1 }
        if self.peek() == Some(b'}') { self.i += 1; return Ok(None) }
        let from = self.i;
        self.want(b'"')?;
        self.i = from;
        self.skip()?;
        let k = serde_json::from_slice(&self.b[from..self.i]).map_err(|e| e.to_string())?;
        self.want(b':')?;
        self.peek();
        Ok(Some(k))
    }
    /// is there another thing in the list that is open?
    pub fn item(&mut self) -> Result<bool, String> {
        if self.peek() == Some(b',') { self.i += 1 }
        match self.peek() { Some(b']') => { self.i += 1; Ok(false) } Some(_) => Ok(true), None => Err("it ends in the middle".into()) }
    }
    pub fn skip(&mut self) -> Result<(), String> {
        let mut deep = 0;
        self.peek();
        while let Some(&c) = self.b.get(self.i) {
            match c {
                b'"' => { self.i += 1; while let Some(&c) = self.b.get(self.i) { if c == b'\\' { self.i += 1 } else if c == b'"' { break } self.i += 1 } self.i += 1; if deep == 0 { return Ok(()) } continue }
                b'[' | b'{' => deep += 1,
                b']' | b'}' => { if deep == 0 { return Ok(()) } deep -= 1; if deep == 0 { self.i += 1; return Ok(()) } }
                b',' if deep == 0 => return Ok(()),
                _ => {}
            }
            self.i += 1;
        }
        if deep == 0 { Ok(()) } else { Err("it ends in the middle".into()) }
    }
    pub fn value(&mut self) -> Result<Value, String> { self.peek(); let from = self.i; self.skip()?; serde_json::from_slice(self.b.get(from..self.i).ok_or("it ends in the middle")?).map_err(|e| e.to_string()) }
    /// an object with those of its keys that are wanted
    pub fn pick(&mut self, keys: &[&str]) -> Result<Value, String> {
        if self.peek() != Some(b'{') { self.skip()?; return Ok(Value::Null) }
        self.i += 1;
        let mut m = Map::new();
        while let Some(k) = self.key()? { if keys.contains(&k.as_str()) { m.insert(k, self.value()?); } else { self.skip()? } }
        Ok(Value::Object(m))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::files::Work;
    fn read(t: &str, whole: bool) -> Result<Part, String> { let b = t.as_bytes().to_vec(); Work::new(None, move |_| async move { Part::read(&b, whole, &Bridges::default()).await }).make(Ok(vec![])).finish() }
    #[test]
    fn a_street_of_a_town_has_kerbs() {
        let t = |walk: f64| format!(r#"{{ "sidewalks": [{{"kind": "sidewalk", "width_m": 2, "coords": [[0, 9, 0], [{walk}, 9, 0]]}}, {{"kind": "sidewalk", "coords": [[0, 500, 0], [100, 500, 0]]}}], "branches": [{{"id": "r1", "highway": "secondary", "lanes": 2, "coords": [[0, 0, 1], [20, 0, 1], [40, 0, 1], [60, 0, 1], [80, 0, 1], [100, 0, 1]]}}] }}"#);
        for (walk, town) in [(100.0, true), (30.0, false)] { for p in [read(&t(walk), true).unwrap(), Part::of(&serde_json::from_str(&t(walk)).unwrap(), &Bridges::default())] {
            assert_eq!((p.roads[0].kerbed, p.roads[0].half < 4.5, p.walks.len()), (town, town, 2));
        } }
    }
    /// What the bake writes and `KINDS` has not, and why. What is in neither fails the test under this: the ends of streets were
    /// written for months, and no map that is cut into squares had one.
    const LEFT: &[(&str, &[&str])] = &[
        ("the bake's own notes: where along the first road, who said it, how large", &[
            "branches.s_on_primary", "branches.profile", "branches.closed", "buildings.s", "buildings.lat", "pois.s", "pois.lat", "pois.building", "street.id", "street.z", "trails.id", "trails.source", "rail.id", "rail.source",
            "sidewalks.source", "sidewalks.road", "sidewalks.side", "parking.name", "parking.area_m2", "parking.z", "parking.inferred", "landuse.name", "landuse.area_m2", "intersections.counts", "water.summary", "water.thresholds", "siblings", "roads", "profile", "network", "ident", "slug",
        ]),
        ("read elsewhere: site.rs, meet.rs, bridge.rs, the map and its credits", &["spine", "layers", "world", "vt", "frame", "bbox", "lidar", "photos", "geology", "junctions", "structures", "branches.structures", "surface"]),
        ("the game in the browser has a use for it, and this engine has none so far (docs/dev/rust-parity.md)", &[
            "branches.end_lanes", "branches.fork_lanes", "branches.over_s", "branches.surface", "buildings.holes", "driveways.surface", "landuse_area", "parking.access", "street.h_m", "signals.bars", "intersections.paint", "sidewalk_zones",
            "crossings", "masts", "walls", "rock", "cuts", "flora",
        ]),
    ];
    fn squares(map: &str) -> Vec<String> {
        let of = |d: &str| std::fs::read_dir(format!("{map}/web/{d}")).into_iter().flatten().map(|f| f.unwrap().path()).filter(|f| f.extension().is_some_and(|e| e == "json")).collect::<Vec<_>>();
        of("vt/0").into_iter().chain([format!("{map}/web/manifest.json").into()]).map(|f| std::fs::read_to_string(f).unwrap()).collect()
    }
    /// Why what is written of an end of a street is no end: 0 the map means something else, 1 a larger road stops there, 2 the street comes back to itself.
    /// None: it is one. A turning circle that somebody has mapped always is.
    fn no_end(b: &Value, e: &Value) -> Option<usize> {
        if e["kind"] != "cul_de_sac" { return Some(0) }
        if e["source"] == "osm" { return None }
        let highway = b["highway"].as_str().or(b["segments"][0]["tags"]["highway"].as_str()).unwrap_or("");
        if ["motorway", "trunk", "primary", "secondary"].contains(&highway.trim_end_matches("_link")) { return Some(1) }
        let l = line(b)?;
        let long: f64 = l.windows(2).map(|w| (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1])).sum();
        let at = if n(&e["s"]) > long / 2.0 { l[l.len() - 1] } else { l[0] };
        crate::ends::comes_home(&l, at, road(b, l.clone()).half).then_some(2)
    }
    #[test]
    fn a_street_ends_where_it_does_and_not_where_it_comes_home() {
        let end = |s: f64, source: &str| serde_json::json!([{ "s": s, "kind": "cul_de_sac", "source": source, "radius_m": 9 }]);
        let street = |highway: &str, coords: Value, ends: Value| serde_json::json!({ "id": "r", "highway": highway, "lanes": 2, "coords": coords, "dead_ends": ends });
        // out, round a block and back on to itself; and one that only bends, as far
        let home = serde_json::json!([[0, 0, 0], [100, 0, 0], [100, 80, 0], [30, 80, 0], [30, 1, 0]]);
        let bends = serde_json::json!([[0, 0, 0], [100, 0, 0], [100, 80, 0], [30, 80, 0], [30, 40, 0]]);
        for (b, ends, why) in [
            (street("residential", home.clone(), end(329.0, "topology")), 0, Some(2)), (street("residential", bends.clone(), end(290.0, "topology")), 1, None),
            (street("residential", home, end(329.0, "osm")), 1, None), (street("primary", bends.clone(), end(290.0, "topology")), 0, Some(1)),
            (street("primary", bends.clone(), end(290.0, "osm")), 1, None), (street("residential", bends, serde_json::json!([{ "s": 290, "kind": "border" }])), 0, Some(0)),
        ] {
            let p = Part::of(&serde_json::json!({ "branches": [b.clone()] }), &Bridges::default());
            assert_eq!((p.roads[0].ends.len(), no_end(&b, &b["dead_ends"][0])), (ends, why), "{b}");
        }
    }
    /// Every place of real maps, read as a square and as a map in one piece: each road and every other thing is the same, whatever is written of it.
    #[test]
    #[ignore = "reads baked maps: PIEDMONT_MAP, or two of them"]
    fn a_real_square_says_the_same_as_a_manifest() {
        let left = |k: &str| LEFT.iter().any(|l| l.1.contains(&k));
        let maps = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/bowie-md,/workspace/piedmont/data/sites/crofton-md".into());
        let (mut bad, mut unread) = (std::collections::BTreeMap::<&str, usize>::new(), std::collections::BTreeMap::<String, usize>::new());
        for map in maps.split(',') {
            let (mut files, mut ends, mut written, mut out) = (0, 0, 0, [0; 3]);
            for t in squares(map) {
                let mut m: Value = serde_json::from_str(&t).unwrap();
                // (the road a whole map was baked along is no part of a square)
                m["spine"] = Value::Null;
                let t = m.to_string();
                let (a, b) = (read(&t, true).unwrap(), Part::of(&m, &Bridges::default()));
                files += 1;
                // each street has the ends that are written of it, but for those that are none (`ends::of`)
                let streets = m["branches"].as_array().into_iter().flatten().filter(|b| b["coords"].as_array().is_some_and(|c| c.len() > 1));
                let read_: Vec<_> = a.roads.iter().filter(|r| !r.stub).collect();
                assert_eq!(read_.len(), streets.clone().count());
                for (r, b) in read_.iter().zip(streets) {
                    let all = b["dead_ends"].as_array().map_or(&[][..], |e| e);
                    let none: Vec<usize> = all.iter().filter_map(|e| no_end(b, e)).collect();
                    for k in &none { out[*k] += 1 }
                    (written, ends) = (written + all.len(), ends + r.ends.len());
                    assert_eq!(r.ends.len(), all.len() - none.len(), "{}: {all:?}", r.id);
                }
                let houses = |p: &Part| p.buildings.iter().map(|b| format!("{:?} {:?}", Building { tags: Default::default(), ..(**b).clone() }, b.tags.iter().collect::<std::collections::BTreeMap<_, _>>())).collect::<String>();
                // (in whatever order the kinds come; the junctions of a map in one piece are read by `network_of`)
                let stands = |p: &Part| { let mut s: Vec<_> = p.stood.stands.iter().map(|s| format!("{s:?}")).collect(); s.sort(); s.concat() };
                // (drives and the stubs of lanes are one list, and a square has them in the order of its file)
                let paths = |p: &Part| { let mut s: Vec<_> = p.paths.iter().map(|r| format!("{r:?}")).collect(); s.sort(); s.concat() };
                let say = |p: &Part| [("roads", format!("{:?}", p.roads)), ("paths", paths(p)), ("walks", format!("{:?}", p.walks)), ("trails", format!("{:?}", p.trails)), ("buildings", houses(p)), ("pois", format!("{:?}", p.pois)), ("land", format!("{:?}", p.land)), ("lots", format!("{:?}", p.lots)), ("water", format!("{:?}", p.water)), ("power", format!("{:?}", p.power)), ("stands", stands(p)), ("barriers", format!("{:?}{:?}", p.stood.barriers, p.stood.names))];
                for ((k, x), (_, y)) in say(&a).iter().zip(&say(&b)) { if x != y { *bad.entry(k).or_default() += 1 } }
                for (k, v) in m.as_object().unwrap() {
                    let Some(read) = KINDS.iter().find(|r| r.0 == k) else { if !left(k) { *unread.entry(k.clone()).or_default() += 1 } continue };
                    for o in v.as_array().map_or_else(|| vec![v], |a| a.iter().collect()) { for f in o.as_object().into_iter().flat_map(|o| o.keys()) { let f = format!("{k}.{f}"); if !read.2.contains(&&f[k.len() + 1..]) && !left(&f) { *unread.entry(f).or_default() += 1 } } }
                }
            }
            println!("{}: {files} files, {written} ends of streets written, {ends} read; {} are no turning place, {} on a larger road, {} on a loop that comes home", map.rsplit('/').next().unwrap(), out[0], out[1], out[2]);
            assert!(ends > 0 && ends + out.iter().sum::<usize>() == written);
        }
        println!("not the same: {bad:?}\nread by nobody and not in LEFT: {unread:?}");
        assert!(bad.is_empty() && unread.is_empty());
    }
    #[test]
    fn a_file_says_the_same_as_a_manifest() {
        let t = r#"{ "pois": [{"name": "a \"]} b", "x": [1, {"y": []}]}, {"name": "Tea", "kind": "amenity=cafe", "x": 3, "y": 4}], "branches": [{"id": "r1", "name": "Main \u00c4 Street", "highway": "residential", "lanes": 2, "profile": [[1, 2], [3, 4]], "length_m": 100, "coords": [[0, 0, 1], [100, 0, 1]], "dead_ends": [{"s": 100, "kind": "cul_de_sac", "radius_m": 9}]}, {"id": "r2", "highway": "primary", "coords": [[0, 5, 1]]}],
            "sidewalks": [{"kind": "crossing", "width_m": 2, "marked": true, "coords": [[1, 1, 0], [2, 2, 0]]}], "trails": [{"kind": "path", "surface": "fine_gravel", "coords": [[1, 1, 0], [2, 2, 0]]}, {"kind": "footway", "coords": [[1, 1, 0], [2, 2, 0]]}], "rail": [{"kind": "rail", "coords": [[1, 1, 0], [2, 2, 0]]}], "parking": [{"kind": "surface", "ring": [[0, 0], [9, 0], [9, 9], [0, 0]], "holes": [[[1, 1], [2, 1], [2, 2]]]}], "buildings": [{"ring": [[0, 0], [10, 0], [10, 10]], "height_m": 7, "area_m2": 50, "tags": {"building": "house", "addr:street": "x", "building:levels": 2}}],
            "landuse": [{"class": "farmland", "ring": [[0, 0], [1, 0], [1, 1]]}, {"class": "beach", "ring": [[0, 0], [1, 0], [1, 1]]}], "intersections": {"list": [{"x": 1, "y": 2, "control": "stop", "approaches": [{"road": "r1", "s": 3, "sgn": 1}]}]}, "water": {"areas": []}, "last": -1.5e3 }"#;
        let (a, b) = (read(t, true).unwrap(), Part::of(&serde_json::from_str(t).unwrap(), &Bridges::default()));
        for p in [&a, &b] {
            assert_eq!((p.roads.len(), p.walks.len(), p.buildings.len(), p.land.len()), (1, 1, 1, 1));
            assert_eq!((p.roads[0].name.as_str(), p.roads[0].line.clone(), p.walks[0].marked), ("Main \u{c4} Street", vec![[0.0, 0.0], [100.0, 0.0]], true));
            assert_eq!(p.roads[0].ends, [crate::ends::End { at: [100.0, 0.0], out: [1.0, 0.0], r: 3.96, circle: false, isle: 0.0 }]);
            assert_eq!(p.trails.iter().map(|t| (t.name.as_str(), t.half)).collect::<Vec<_>>(), [("gravel", 0.7), ("dirt", 0.7), ("rail", 1.7)]);
            assert_eq!(p.pois.iter().map(|p| (p.name.as_str(), p.at, p.trade)).collect::<Vec<_>>(), [("Tea", [3.0, 4.0], true)]);
            assert_eq!((p.lots.len(), p.lots[0].len(), p.lots[0].holes.len()), (1, 3, 1));
            assert_eq!((p.buildings[0].tag("building"), p.buildings[0].tag("building:levels"), p.buildings[0].tag("addr:street")), ("house", "2", ""));
        }
        assert!(a.junctions.contains("J 1 2 stop") && a.water.ponds.is_empty());
        let far = read(t, false).unwrap();
        assert_eq!((far.roads.len(), far.walks.len(), far.buildings.len()), (1, 0, 1));
        assert!(read(&t[..t.len() / 2], true).is_err() && read("<html>", true).is_err());
    }
}
