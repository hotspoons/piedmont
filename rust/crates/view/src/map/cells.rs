//! What the map draws, from what the bake wrote: a square of the world as triangles, names and places
//! (`game/map/mapcells.ts`). A square is a file of one kilometre, a coarser one from the far end of the bake's levels, or
//! one cut here from a map small enough to come whole; all three go through `build`, so every map is drawn the same.
//! It is made away from the game, a little at a time where there is only one thread.
use piedmont_engine::{files::breath, part::Json};
use piedmont_render::{Mesh, Patch, Sheet, Stroke, RUNS};
use serde_json::Value;
use std::{collections::HashMap, sync::Arc};

pub type P = [f64; 3];
/// west, south, east, north
pub type Box4 = [f64; 4];

/// how each kind of line is drawn: colour, never thinner than that many points, and from which scale (dots to a metre) on; at twice that it is all there
pub const LINES: [(u32, f32, f64); 10] = [(0x234a61, 1.0, 0.02), (0x4a5148, 0.8, 0.35), (0x6d6474, 1.2, 0.02), (0x4b5157, 0.9, 0.3), (0x7f868b, 1.1, 0.045), (0x959b9e, 1.5, 0.018), (0xb0b3b1, 2.0, 0.0), (0xcfcec6, 2.6, 0.0), (0xb9b9b3, 1.4, 0.03), (0xffc533, 5.0, 0.0)];
pub const STREAM: u8 = 0;
const TRAIL: u8 = 1;
pub const RAIL: u8 = 2;
const SERVICE: u8 = 3;
pub const STREET: u8 = 4;
const COLLECTOR: u8 = 5;
pub const AVENUE: u8 = 6;
pub const HIGHWAY: u8 = 7;
const RAMP: u8 = 8;
pub const WAY: u8 = 9;
/// the roads by weight, least first
pub const ORDER: [&[u8]; RUNS] = [&[SERVICE], &[STREET], &[COLLECTOR, RAMP], &[AVENUE], &[HIGHWAY]];
/// built, green, wood, lot, water
pub const FILLS: [u32; 5] = [0x23272b, 0x212c25, 0x1e2a22, 0x2a2e33, 0x234a61];
pub const WATER: u32 = 4;

pub fn line_of(highway: &str) -> u8 {
    match highway {
        "motorway" | "trunk" => HIGHWAY, "motorway_link" | "trunk_link" | "primary_link" | "secondary_link" | "tertiary_link" => RAMP,
        "primary" | "secondary" => AVENUE, "tertiary" => COLLECTOR, "service" | "track" => SERVICE, _ => STREET,
    }
}
fn fill_of(class: &str) -> Option<u32> {
    Some(match class {
        "forest" | "wood" => 2,
        "grass" | "meadow" | "recreation_ground" | "religious" | "cemetery" | "village_green" | "orchard" | "vineyard" | "farmland" | "park" | "golf_course" | "pitch" => 1,
        "retail" | "commercial" | "industrial" | "construction" | "railway" | "military" | "garages" => 0,
        _ => return None,
    })
}
/// what stands at the places worth a picture: its icon, what the legend calls it, and how much it matters
fn place_of(kind: &str) -> Option<(&'static str, u8)> {
    let (k, v) = kind.split_once('=').unwrap_or((kind, ""));
    Some(match v {
        "fuel" => ("fuel", 7), "car_repair" | "car_parts" | "tyres" => ("repair", 5), "cafe" | "coffee" | "ice_cream" => ("cafe", 4), "restaurant" | "fast_food" | "pub" | "bar" | "food_court" | "biergarten" => ("food", 4),
        "hospital" | "clinic" | "doctors" | "pharmacy" => ("health", 6), "school" | "college" | "university" | "kindergarten" | "prep_school" => ("school", 5), "place_of_worship" => ("worship", 3), "park" | "nature_reserve" | "garden" => ("park", 5),
        "bank" => ("bank", 3), "police" => ("police", 7), "fire_station" => ("fire", 6), "swimming_pool" | "water_park" => ("pool", 0), "hotel" | "motel" | "hostel" | "guest_house" => ("hotel", 5), "museum" | "gallery" | "monument" | "memorial" | "attraction" => ("museum", 5),
        "post_office" => ("post", 3), "playground" => ("playground", 2), "dog_park" | "veterinary" => ("dog", 2), "theatre" | "cinema" | "arts_centre" => ("theatre", 5), "library" => ("library", 5),
        _ if k == "shop" && !v.starts_with("vacant") && !v.starts_with("storage_rental") => ("shop", 3),
        _ => return None,
    })
}

/// one thing of a map, as much of it as is drawn
#[derive(Clone, Debug)]
pub enum Item {
    Road { name: Option<Arc<str>>, kind: u8, half: f64, line: Vec<P>, /** where it is a bridge, metres along it */ up: Vec<[f64; 2]> },
    /// a point's third number is how wide it is there
    Stream { name: Option<Arc<str>>, line: Vec<P> }, Path { kind: u8, half: f64, line: Vec<P> },
    House { ring: Vec<P>, high: f64 }, Land { kind: u32, ring: Vec<P>, area: f64, name: Option<Arc<str>> }, Lot { rings: Vec<Vec<P>> },
    Place { at: [f64; 2], icon: &'static str, name: Option<Arc<str>>, rank: u8 },
}
/// what is read of each kind of thing
const KINDS: &[(&str, &[&str])] = &[
    ("branches", &["name", "ref", "highway", "lanes", "oneway", "circle", "coords", "elev_s"]), ("stubs", &["highway", "name", "lanes", "oneway", "coords"]), ("driveways", &["width_m", "coords"]), ("trails", &["width_m", "coords"]), ("rail", &["coords"]),
    ("buildings", &["ring", "area_m2", "height_m"]), ("landuse", &["class", "ring", "area_m2", "name"]), ("parking", &["ring", "holes", "area_m2"]), ("water", &["lines", "areas"]), ("pois", &["x", "y", "kind", "name"]),
];
fn points(v: &Value) -> Vec<P> { v.as_array().into_iter().flatten().filter_map(|p| Some([p[0].as_f64()?, p[1].as_f64()?, p[2].as_f64().unwrap_or(0.0)])).collect() }
fn word(v: &Value) -> Option<Arc<str>> { v.as_str().filter(|s| !s.is_empty() && *s != "«unnamed»").map(Arc::from) }
/// lanes are a number, a word of one, or all that were seen where a road is of several
fn lanes(v: &Value) -> f64 {
    let one = |v: &Value| v.as_f64().or_else(|| v.as_str()?.trim().parse().ok()).filter(|n| *n > 0.0 && n.is_finite());
    match v { Value::Array(a) => a.iter().filter_map(one).reduce(f64::min), v => one(v) }.unwrap_or(2.0)
}
fn road(b: &Value) -> Option<Item> {
    let (line, highway) = (points(&b["coords"]), b["highway"].as_str()?);
    if line.len() < 2 { return None }
    let both = match b["oneway"].as_str() { Some("yes" | "-1") => false, Some("no") => true, _ => !matches!(highway, "motorway" | "motorway_link" | "trunk_link" | "primary_link") };
    let n = lanes(&b["lanes"]);
    let n = if n == 1.0 && !matches!(b["circle"], Value::Null | Value::Bool(false)) { 1.4 } else { n };
    let up = b["elev_s"].as_array().into_iter().flatten().filter_map(|e| Some([e[0].as_f64()?, e[1].as_f64()?])).filter(|[a, b]| b > a).collect();
    Some(Item::Road { name: word(&b["name"]).or_else(|| word(&b["ref"])).map(|s| short(&s)), kind: line_of(highway), half: ((n * 3.6 + if both { 0.6 } else { 1.8 }) / 2.0).max(2.0), line, up })
}
/// the road the map was baked along, which is kept apart from the others and has its tags on its pieces
pub fn spine(b: &Value) -> Option<Item> {
    let t = &b["segments"][0]["tags"];
    let of = |k: &str, or: &Value| if b[k].is_null() { or.clone() } else { b[k].clone() };
    let mut r = serde_json::json!({ "name": of("name", if t["name"].is_null() { &b["ident"] } else { &t["name"] }), "ref": of("ref", &t["ref"]), "highway": t["highway"].as_str().unwrap_or("secondary"), "lanes": t["lanes"], "oneway": t["oneway"] });
    (r["coords"], r["elev_s"]) = (b["coords"].clone(), b["elev_s"].clone());
    road(&r)
}
fn take(kind: &str, b: &Value, out: &mut Vec<Item>) {
    let n = |v: &Value, or: f64| v.as_f64().unwrap_or(or);
    let line = |b: &Value| Some(points(&b["coords"])).filter(|l| l.len() > 1);
    let area = |b: &Value, ring: &[P]| b["area_m2"].as_f64().unwrap_or_else(|| size(ring).abs());
    match kind {
        "branches" | "stubs" => out.extend(road(b)),
        "driveways" => out.extend(line(b).map(|line| Item::Road { name: None, kind: SERVICE, half: (((n(&b["width_m"], 4.0) / 3.6).max(0.8) * 3.6 + 0.6) / 2.0).max(2.0), line, up: vec![] })),
        "trails" => out.extend(line(b).map(|line| Item::Path { kind: TRAIL, half: n(&b["width_m"], 1.5) / 2.0, line })),
        "rail" => out.extend(line(b).map(|line| Item::Path { kind: RAIL, half: 1.1, line })),
        "buildings" => { let ring = points(&b["ring"]); if ring.len() > 2 && n(&b["area_m2"], 100.0) >= 45.0 { out.push(Item::House { ring, high: (n(&b["height_m"], 5.0) * 0.6).clamp(3.0, 16.0) }) } }
        "landuse" => if let Some(kind) = b["class"].as_str().and_then(fill_of) { let ring = points(&b["ring"]); if ring.len() > 2 { out.push(Item::Land { kind, area: area(b, &ring), ring, name: word(&b["name"]) }) } },
        "parking" => if n(&b["area_m2"], 1000.0) > 250.0 { let rings: Vec<_> = std::iter::once(&b["ring"]).chain(b["holes"].as_array().into_iter().flatten()).map(points).collect(); if rings[0].len() > 2 { out.push(Item::Lot { rings }) } },
        "water" => {
            for l in b["lines"].as_array().into_iter().flatten().filter(|l| l["culvert"] != true) {
                let wide = n(&l["width_m"], 2.0);
                let line: Vec<P> = l["pts"].as_array().into_iter().flatten().filter_map(|p| Some([p[0].as_f64()?, p[1].as_f64()?, p[3].as_f64().unwrap_or(wide)])).collect();
                if line.len() > 1 { out.push(Item::Stream { name: word(&l["name"]), line }) }
            }
            for a in b["areas"].as_array().into_iter().flatten() { let ring = points(&a["ring"]); if ring.len() > 2 { out.push(Item::Land { kind: WATER, area: area(a, &ring), ring, name: word(&a["name"]) }) } }
        }
        "pois" => if let (Some((icon, rank)), Some(x), Some(y)) = (b["kind"].as_str().and_then(place_of), b["x"].as_f64(), b["y"].as_f64()) { let name = word(&b["name"]); out.push(Item::Place { at: [x, y], icon, rank: rank + u8::from(name.is_some()), name }) },
        _ => {}
    }
}
/// bytes that are read between two breaths
const READ: usize = 40_000;
/// Whatever of one key of a manifest or of a square's file is drawn, a few things at a time; false: it is of no use to a map, and nothing of it was read.
pub async fn read_kind(j: &mut Json<'_>, key: &str, out: &mut Vec<Item>) -> Result<bool, String> {
    let Some((kind, keys)) = KINDS.iter().find(|k| k.0 == key) else { return Ok(false) };
    if j.peek() != Some(b'[') { let b = j.pick(keys)?; take(kind, &b, out); breath().await; return Ok(true) }
    j.want(b'[')?;
    let mut done = j.i;
    while j.item()? { let b = j.pick(keys)?; take(kind, &b, out); if j.i - done > READ { done = j.i; breath().await } }
    Ok(true)
}
/// all of a square's file
pub async fn read(bytes: &[u8]) -> Result<Vec<Item>, String> {
    let (mut j, mut out, mut done) = (Json { b: bytes, i: 0 }, vec![], 0);
    j.want(b'{')?;
    while let Some(k) = j.key()? { if !read_kind(&mut j, &k, &mut out).await? { j.skip()?; if j.i - done > READ * 10 { breath().await } } done = j.i }
    Ok(out)
}

/// `at`: metres; `turn`: the way the street runs; `room`: metres of it that are straight enough to write along
#[derive(Clone, Debug, PartialEq)]
pub struct Name { pub text: Arc<str>, pub at: [f64; 2], pub turn: f64, pub room: f64, pub rank: u8, pub kind: Of }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Of { Road, Area, Water }
#[derive(Clone, Debug, PartialEq)]
pub struct Place { pub at: [f64; 2], pub icon: &'static str, pub name: Option<Arc<str>>, pub rank: u8 }
/// `mid`: what its corners are told from; `reach`: how far its drawing really goes, for a wood begins here and ends three squares on
pub struct Cell { pub mid: [f64; 2], /** the square itself */ pub own: Box4, pub reach: Box4, pub sheet: Sheet, pub names: Vec<Name>, pub places: Vec<Place> }

/// the parts of squares that a map of one piece is cut into: a line goes to every square it crosses, by the middles of its pieces, everything else to one
pub async fn cut(items: Vec<Item>, side: f64) -> HashMap<(i32, i32), Vec<Arc<Item>>> {
    let mut out: HashMap<(i32, i32), Vec<Arc<Item>>> = HashMap::new();
    let of = |x: f64, y: f64| ((x / side).floor() as i32, (y / side).floor() as i32);
    for (n, i) in items.into_iter().enumerate() {
        if n % 64 == 63 { breath().await }
        let mut to = match &i {
            Item::Road { line, .. } | Item::Stream { line, .. } | Item::Path { line, .. } => line.windows(2).map(|p| of((p[0][0] + p[1][0]) / 2.0, (p[0][1] + p[1][1]) / 2.0)).collect(),
            Item::House { ring, .. } | Item::Land { ring, .. } => vec![of(ring[0][0], ring[0][1])], Item::Lot { rings } => vec![of(rings[0][0][0], rings[0][0][1])], Item::Place { at, .. } => vec![of(at[0], at[1])],
        };
        to.sort_unstable();
        to.dedup();
        let i = Arc::new(i);
        for k in to { out.entry(k).or_default().push(i.clone()) }
    }
    out
}

/// What is seen of a map of one piece from far off: its main roads, and its larger waters and woods. None: there are so few squares of it that they are all here soon.
pub async fn broad(whole: &HashMap<(i32, i32), Vec<Arc<Item>>>, side: f64) -> Option<(Box4, Vec<Arc<Item>>)> {
    if whole.len() < 5 { return None }
    let of = |i: fn(&(i32, i32)) -> i32, most: bool| f64::from(if most { whole.keys().map(i).max() } else { whole.keys().map(i).min() }.unwrap_or(0));
    let b = [of(|k| k.0, false) * side, of(|k| k.1, false) * side, (of(|k| k.0, true) + 1.0) * side, (of(|k| k.1, true) + 1.0) * side];
    let (mut had, mut out) = (std::collections::HashSet::new(), vec![]);
    let mut keys: Vec<_> = whole.keys().collect();
    keys.sort_unstable();
    for k in keys {
        breath().await;
        for i in &whole[k] {
            let large = match &**i { Item::Road { kind, .. } => matches!(*kind, COLLECTOR | RAMP | AVENUE | HIGHWAY), Item::Stream { line, .. } => line.iter().any(|p| p[2] > 6.0), Item::Land { area, .. } => *area > 40_000.0, _ => false };
            // (a road is in every square it crosses)
            if large && had.insert(Arc::as_ptr(i) as usize) { out.push(i.clone()) }
        }
    }
    Some((b, out))
}
/// a line as a strip, which is widened on the card so that it is never too thin to see. `high`: how high each point is; `own`: a point's third number is its width; `edge`: it is the dark edge under a bridge
#[allow(clippy::too_many_arguments)]
pub fn ribbon(out: &mut Mesh<Stroke>, line: &[P], half: f64, kind: u8, o: [f64; 2], high: Option<&dyn Fn(&P) -> f64>, own: bool, caps: bool, edge: bool) {
    let n = line.len();
    if n < 2 { return }
    let side: Vec<[f64; 2]> = line.windows(2).map(|p| { let (dx, dy) = (p[1][0] - p[0][0], p[1][1] - p[0][1]); let l = dx.hypot(dy).max(1e-9); [-dy / l, dx / l] }).collect();
    let mut put = |i: usize, w: [f64; 2]| {
        let p = &line[i];
        out.v.push(Stroke { at: [(p[0] - o[0]) as f32, (p[1] - o[1]) as f32], out: w.map(|v| (v * 8192.0).round() as i16), high: high.map_or(0, |h| (h(p) * 100.0) as i16), half: ((if own { p[2] / 2.0 } else { half }) * 100.0).min(32_000.0) as i16, kind: [kind, u8::from(edge), 0, 0] });
        out.v.len() as u32 - 1
    };
    let mut idx = Vec::with_capacity(n * 6 + 36);
    for i in 0..n {
        let (a, b) = (side[i.saturating_sub(1)], side[i.min(n - 2)]);
        let (mx, my) = (a[0] + b[0], a[1] + b[1]);
        let l = mx * mx + my * my;
        // the mitre, no longer than twice the width at a hairpin
        let m = if l < 0.5 { b } else { [mx * 2.0 / l, my * 2.0 / l] };
        put(i, m);
        let q = put(i, [-m[0], -m[1]]) - 1;
        if i > 0 { idx.extend([q - 2, q - 1, q, q, q - 1, q + 1]) }
    }
    if caps { for end in [0, n - 1] {
        let s = side[if end > 0 { n - 2 } else { 0 }];
        let e = if end > 0 { [s[1], -s[0]] } else { [-s[1], s[0]] };
        let c = put(end, [0.0; 2]);
        for j in 0..=6u32 { let (w, u) = (f64::from(j) / 6.0 * std::f64::consts::PI).sin_cos(); put(end, [s[0] * u + e[0] * w, s[1] * u + e[1] * w]); if j > 0 { idx.extend([c, c + j, c + j + 1]) } }
    } }
    out.i.extend(idx);
}
/// Douglas-Peucker: the bake has a point every few metres, and a map wants the bends
pub fn simplify(line: &[P], tol: f64) -> Vec<P> {
    if line.len() < 3 { return line.to_vec() }
    let mut keep = vec![false; line.len()];
    (keep[0], keep[line.len() - 1]) = (true, true);
    let mut open = vec![(0, line.len() - 1)];
    while let Some((a, b)) = open.pop() {
        let (p, d) = (line[a], [line[b][0] - line[a][0], line[b][1] - line[a][1]]);
        let l = d[0] * d[0] + d[1] * d[1];
        let (mut far, mut at) = (tol * tol, 0);
        for (i, q) in line.iter().enumerate().take(b).skip(a + 1) {
            let (x, y) = (q[0] - p[0], q[1] - p[1]);
            let t = if l > 0.0 { ((x * d[0] + y * d[1]) / l).clamp(0.0, 1.0) } else { 0.0 };
            let e = (x - t * d[0]).powi(2) + (y - t * d[1]).powi(2);
            if e > far { (far, at) = (e, i) }
        }
        if at > 0 { keep[at] = true; open.extend([(a, at), (at, b)]) }
    }
    line.iter().zip(keep).filter(|k| k.1).map(|k| *k.0).collect()
}
/// the parts of a line that belong to a square: a long road is in the file of every one it crosses, and drawn once
fn within(line: &[P], b: Box4) -> Vec<&[P]> {
    let mine = |i: usize| { let (x, y) = ((line[i][0] + line[i + 1][0]) / 2.0, (line[i][1] + line[i + 1][1]) / 2.0); inside(b, x, y) };
    let (mut out, mut from) = (vec![], None);
    for i in 0..line.len().saturating_sub(1) { match (mine(i), from) { (true, None) => from = Some(i), (false, Some(f)) => { out.push(&line[f..=i]); from = None } _ => {} } }
    if let Some(f) = from { out.push(&line[f..]) }
    out
}
fn inside(b: Box4, x: f64, y: f64) -> bool { x >= b[0] && x < b[2] && y >= b[1] && y < b[3] }
/// a line with a point at every `step` or less, whose third number is how far along it is
fn measured(line: &[P], step: f64) -> Vec<P> {
    let (mut out, mut s) = (vec![[line[0][0], line[0][1], 0.0]], 0.0);
    for w in line.windows(2) {
        let (a, b) = (w[0], w[1]);
        let d = (b[0] - a[0]).hypot(b[1] - a[1]);
        if d < 1e-3 { continue }
        let n = (d / step).ceil().max(1.0);
        out.extend((1..=n as usize).map(|k| { let t = k as f64 / n; [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, s + d * t] }));
        s += d;
    }
    out
}
const APPROACH: f64 = 14.0;
/// How far a bridge stands off the drawing, at `s` metres of its road: up over the first of it and down over the last, by how long it is.
pub fn deck(s: f64, a: f64, b: f64) -> f64 {
    let d = (s - a + APPROACH).min(b + APPROACH - s);
    if d <= 0.0 { return 0.0 }
    let t = (d / 30.0).min(1.0);
    (2.0 + (b - a) * 0.05).min(7.0) * t * t * (3.0 - 2.0 * t)
}
fn size(r: &[P]) -> f64 { (0..r.len()).map(|i| { let (a, b) = (r[i], r[(i + 1) % r.len()]); a[0] * b[1] - b[0] * a[1] }).sum::<f64>() / 2.0 }
fn middle(r: &[P]) -> [f64; 2] {
    let o = r[0];
    let (mut a, mut m) = (0.0, [0.0; 2]);
    for i in 0..r.len() { let (p, q) = (r[i], r[(i + 1) % r.len()]); let c = (p[0] - o[0]) * (q[1] - o[1]) - (q[0] - o[0]) * (p[1] - o[1]); a += c; for (k, m) in m.iter_mut().enumerate() { *m += (p[k] + q[k] - 2.0 * o[k]) * c } }
    if a.abs() < 1e-6 { [o[0], o[1]] } else { [o[0] + m[0] / (3.0 * a), o[1] + m[1] / (3.0 * a)] }
}
/// once round, and no point twice
fn clean(r: &[P]) -> Vec<P> {
    let near = |a: &P, b: &P| (a[0] - b[0]).hypot(a[1] - b[1]) <= 0.05;
    let mut out: Vec<P> = Vec::with_capacity(r.len());
    for p in r { if out.last().is_none_or(|q| !near(p, q)) { out.push(*p) } }
    while out.len() > 1 && near(&out[0], &out[out.len() - 1]) { out.pop(); }
    out
}
/// "Robert Crain Highway" on a map is "Robert Crain Hwy"
pub fn short(name: &str) -> Arc<str> {
    const SHORT: [(&str, &str); 17] = [("Street", "St"), ("Avenue", "Ave"), ("Road", "Rd"), ("Drive", "Dr"), ("Lane", "Ln"), ("Court", "Ct"), ("Boulevard", "Blvd"), ("Highway", "Hwy"), ("Parkway", "Pkwy"), ("Place", "Pl"), ("Circle", "Cir"), ("Terrace", "Ter"), ("Expressway", "Expy"), ("Northwest", "NW"), ("Northeast", "NE"), ("Southwest", "SW"), ("Southeast", "SE")];
    name.split(' ').enumerate().map(|(i, w)| if i > 0 { SHORT.iter().find(|s| s.0 == w).map_or(w, |s| s.1) } else { w }).collect::<Vec<_>>().join(" ").into()
}

struct Making { b: Box4, o: [f64; 2], coarse: bool, tol: f64, ears: earcut::Earcut<f64>, flat: Vec<[f64; 2]>, found: Vec<u32>, done: usize, c: Cell }
impl Making {
    fn ears(&mut self, rings: &[&[P]]) {
        self.flat.clear();
        self.flat.extend(rings.iter().flat_map(|r| r.iter()).map(|p| [p[0] - self.o[0], p[1] - self.o[1]]));
        let mut holes = vec![];
        let mut n = 0;
        for r in &rings[..rings.len() - 1] { n += r.len(); holes.push(n as u32) }
        self.found.clear();
        self.ears.earcut(self.flat.iter().copied(), &holes, &mut self.found);
    }
    fn fill(&mut self, rings: &[Vec<P>], kind: u32) {
        let mut r: Vec<Vec<P>> = rings.iter().map(|r| clean(r)).collect();
        r[0] = simplify(&r[0], 0.8);
        if r[0].len() < 3 { return }
        let r: Vec<&[P]> = r.iter().filter(|r| r.len() > 2).map(|r| &r[..]).collect();
        self.ears(&r);
        let (m, reach) = (&mut self.c.sheet.fills, &mut self.c.reach);
        let from = m.v.len() as u32;
        m.v.extend(self.flat.iter().map(|p| Patch { at: p.map(|v| v as f32), kind }));
        m.i.extend(self.found.iter().map(|i| from + i));
        for p in r[0] { *reach = [reach[0].min(p[0]), reach[1].min(p[1]), reach[2].max(p[0]), reach[3].max(p[1])] }
    }
    fn house(&mut self, ring: &[P], high: f64) {
        let mut r = simplify(&clean(ring), 0.7);
        if r.len() < 3 { return }
        if size(&r) < 0.0 { r.reverse() }
        let o = self.o;
        let put = |p: &P, z: f64, light: f64| [((p[0] - o[0]) * 10.0) as i16, ((p[1] - o[1]) * 10.0) as i16, (z * 10.0) as i16, (light * 1000.0) as i16];
        for i in 0..r.len() {
            let (p, q) = (r[i], r[(i + 1) % r.len()]);
            let l = (q[0] - p[0]).hypot(q[1] - p[1]).max(1e-9);
            // the light is over the north-west
            let light = 0.5 + 0.22 * (-(q[1] - p[1]) / l * 0.6 - (q[0] - p[0]) / l * 0.8);
            let m = &mut self.c.sheet.blocks;
            let k = m.v.len() as u32;
            m.v.extend([put(&p, 0.0, light), put(&q, 0.0, light), put(&q, high, light), put(&p, high, light)]);
            m.i.extend([k, k + 1, k + 2, k, k + 2, k + 3]);
        }
        // the roof last, so that it lies over its own walls
        self.ears(&[&r]);
        let m = &mut self.c.sheet.blocks;
        let k = m.v.len() as u32;
        m.v.extend(r.iter().map(|p| put(p, high, 1.0)));
        m.i.extend(self.found.iter().map(|i| k + i));
    }
    fn along(&mut self, text: &Arc<str>, line: &[P], rank: u8, kind: Of) {
        let m = measured(line, if self.coarse { 400.0 } else { 20.0 });
        // the straightest stretches, one in every so many metres
        let (every, off) = if self.coarse { (8, 60.0) } else { (14, 4.0) };
        for i in (0..m.len() - 1).step_by(every) {
            let mid = (m.len() - 1).min(i + every / 2);
            if !inside(self.b, m[mid][0], m[mid][1]) { continue }
            let (mut a, mut b) = (mid, mid);
            let straight = |a: usize, b: usize| { let (p, q) = (m[a], m[b]); let d = [q[0] - p[0], q[1] - p[1]]; let l = d[0].hypot(d[1]).max(1e-9); m[a..b].iter().skip(1).all(|r| (d[0] * (r[1] - p[1]) - d[1] * (r[0] - p[0])).abs() / l <= off) };
            for _ in 0..30 {
                let was = (a, b);
                if a > 0 && straight(a - 1, b) { a -= 1 }
                if b < m.len() - 1 && straight(a, b + 1) { b += 1 }
                if was == (a, b) { break }
            }
            let (p, q) = (m[a], m[b]);
            let room = (q[0] - p[0]).hypot(q[1] - p[1]);
            if room > 40.0 { self.c.names.push(Name { text: text.clone(), at: [(p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0], turn: (q[1] - p[1]).atan2(q[0] - p[0]), room, rank, kind }) }
        }
    }
}
/// a square as it is drawn; `coarse`: of the far levels, whose lines are thinned already
pub async fn build<I: std::borrow::Borrow<Item>>(items: &[I], b: Box4, coarse: bool) -> Cell {
    let o = [(b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0];
    let mut m = Making { b, o, coarse, tol: if coarse { 4.0 } else { 0.35 }, ears: earcut::Earcut::new(), flat: vec![], found: vec![], done: 0, c: Cell { mid: o, own: b, reach: b, sheet: Sheet::default(), names: vec![], places: vec![] } };
    let all = || items.iter().map(|i| i.borrow());
    // (a breath whenever some hundred corners more have been made)
    macro_rules! rest { ($n:expr) => {{ m.done += $n; if m.done > 400 { m.done = 0; breath().await } }} }
    // largest first, so that the park in the middle of an estate is on top of it; water over all of it
    let mut land: Vec<_> = all().filter_map(|i| if let Item::Land { kind, ring, area, name } = i { Some((*kind, ring, *area, name)) } else { None }).collect();
    land.sort_by(|a, b| b.2.total_cmp(&a.2));
    for water in [false, true] {
        if water { for i in all() { if let Item::Lot { rings } = i { m.fill(rings, 3); rest!(rings[0].len()) } } }
        for (kind, ring, area, name) in land.iter().filter(|l| (l.0 == WATER) == water) {
            m.fill(std::slice::from_ref(*ring), *kind);
            rest!(ring.len());
            let (least, room, rank, of) = if water { (3000.0, 1.6, 2, Of::Water) } else { (6000.0, 1.3, 3, Of::Area) };
            if let Some(n) = name.as_ref().filter(|_| *area > least) { let at = middle(ring); if inside(b, at[0], at[1]) { m.c.names.push(Name { text: n.clone(), at, turn: 0.0, room: area.sqrt() * room, rank, kind: of }) } }
        }
    }
    for i in all() {
        match i {
            Item::Stream { name, line } => { for r in within(line, b) { ribbon(&mut m.c.sheet.under, &simplify(r, m.tol), 0.0, STREAM, o, None, true, true, false) } if let Some(n) = name { m.along(n, line, 1, Of::Water) } rest!(line.len()) }
            Item::House { ring, high } if inside(b, ring[0][0], ring[0][1]) => { m.house(ring, *high); rest!(ring.len() * 3) }
            Item::Place { at, icon, name, rank } if inside(b, at[0], at[1]) => m.c.places.push(Place { at: *at, icon, name: name.clone(), rank: *rank }),
            _ => {}
        }
    }
    for k in [TRAIL, RAIL] { for i in all() { if let Item::Path { kind, half, line } = i { if *kind == k { for r in within(line, b) { ribbon(&mut m.c.sheet.under, &simplify(r, m.tol), *half, k, o, None, false, true, false) } rest!(line.len()) } } } }
    let mut bridges: Vec<(f64, Vec<P>, f64, u8, [f64; 2])> = vec![];
    for (n, kinds) in ORDER.iter().enumerate() {
        let from = m.c.sheet.roads.i.len() as u32;
        for k in *kinds { for i in all() {
            let Item::Road { kind, half, line, up, .. } = i else { continue };
            if kind != k { continue }
            rest!(line.len());
            if up.is_empty() || coarse { for r in within(line, b) { ribbon(&mut m.c.sheet.roads, &simplify(r, m.tol), *half, *k, o, None, false, true, false) } continue }
            // on the ground between the bridges, and each bridge a strip of its own
            let along = measured(line, 6.0);
            let cut = |a: f64, b: f64| &along[along.partition_point(|p| p[2] < a)..along.partition_point(|p| p[2] <= b)];
            let mut last = 0.0;
            for [x, y] in up.iter().copied().chain([[f64::INFINITY; 2]]) {
                let to = x - APPROACH + 7.0;
                if to > last { let g = cut(last, to); if g.len() > 1 { for r in within(g, b) { ribbon(&mut m.c.sheet.roads, &simplify(r, m.tol), *half, *k, o, None, false, true, false) } } }
                if x.is_infinite() { break }
                last = y + APPROACH - 7.0;
                let d = cut(x - APPROACH, y + APPROACH);
                if d.len() < 2 { continue }
                let z = line[((x + y) / 2.0 / along[along.len() - 1][2].max(1.0) * (line.len() - 1) as f64).round().clamp(0.0, (line.len() - 1) as f64) as usize][2];
                bridges.extend(within(d, b).into_iter().map(|r| (z, r.to_vec(), *half, *k, [x, y])));
            }
        } }
        m.c.sheet.runs[n] = [from, m.c.sheet.roads.i.len() as u32 - from];
    }
    // the lower of two bridges first; each has its edge under it, so that the higher one cuts across
    bridges.sort_by(|a, b| a.0.total_cmp(&b.0));
    for (_, line, half, kind, [x, y]) in &bridges { for edge in [true, false] { ribbon(&mut m.c.sheet.decks, line, *half, *kind, o, Some(&|p| deck(p[2], *x, *y)), false, false, edge) } rest!(line.len() * 2) }
    for i in all() { if let Item::Road { name: Some(n), kind, line, .. } = i { if let Some(rank) = match *kind { HIGHWAY => Some(9), AVENUE => Some(8), COLLECTOR => Some(6), STREET => Some(4), _ => None } { m.along(n, line, rank, Of::Road); rest!(line.len()) } } }
    m.c
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::files::Work;
    fn made(t: &str, b: Box4) -> Cell { let t = t.as_bytes().to_vec(); Work::new(None, move |_| async move { build(&read(&t).await.unwrap(), b, false).await }).make(Ok(vec![])).finish() }
    const TOWN: &str = r#"{"slug": "x", "branches": [{"id": "a", "name": "Long Bridge Road", "highway": "primary", "lanes": 4, "coords": [[-500, 100, 3], [500, 100, 9], [1500, 100, 3]], "elev_s": [[950, 1050]]}, {"name": "Side Street", "highway": "residential", "coords": [[100, 0], [100, 400]]}],
        "buildings": [{"ring": [[200, 200], [220, 200], [220, 210], [200, 210], [200, 200]], "area_m2": 200, "height_m": 10}, {"ring": [[0, 0], [2, 0], [2, 2]], "area_m2": 4}], "parking": [{"ring": [[300, 300], [400, 300], [400, 400], [300, 400]], "holes": [[[340, 340], [360, 340], [360, 360], [340, 360]]], "area_m2": 9600}],
        "water": {"lines": [{"pts": [[0, 500, 1, 4], [900, 500, 1, 12]], "name": "Broad Run"}], "areas": []}, "landuse": [{"class": "wood", "ring": [[600, 600], [2600, 600], [2600, 900]], "name": "Far Wood"}], "pois": [{"x": 5, "y": 5, "kind": "amenity=fuel", "name": "Gas"}, {"x": 5, "y": 5, "kind": "shop=vacant"}]}"#;
    fn area(m: &Mesh<Patch>, kind: u32) -> f64 { m.i.chunks(3).filter(|t| m.v[t[0] as usize].kind == kind).map(|t| { let p = [0, 1, 2].map(|i| m.v[t[i] as usize].at.map(f64::from)); ((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])).abs() / 2.0 }).sum() }
    #[test]
    fn a_square_is_drawn_from_its_file() {
        let c = made(TOWN, [0.0, 0.0, 1000.0, 1000.0]);
        assert_eq!(c.mid, [500.0, 500.0]);
        // one house, whose walls and roof are there, and a lot with a hole in it
        assert_eq!((c.sheet.blocks.v.len(), c.sheet.blocks.i.len()), (20, 30));
        assert!((area(&c.sheet.fills, 3) - 9600.0).abs() < 1.0);
        // the wood goes on past the square, and is known to
        assert_eq!(c.reach[2], 2600.0);
        // of the long road only what is in the square, and its bridge apart from it
        let east = c.sheet.roads.v.iter().map(|v| v.at[0]).fold(0.0, f32::max);
        assert!(east <= 500.0 && !c.sheet.decks.i.is_empty() && c.sheet.decks.v.iter().any(|v| v.high > 300));
        assert!(c.sheet.runs[3][1] > 0 && c.sheet.runs[1][1] > 0 && c.sheet.runs[4][1] == 0);
        assert!(c.sheet.under.v.iter().any(|v| v.half > 300) && c.sheet.under.v.iter().any(|v| v.half == 200));
        let n: Vec<_> = c.names.iter().map(|n| &*n.text).collect();
        assert!(n.contains(&"Long Bridge Rd") && n.contains(&"Side St") && n.contains(&"Broad Run"), "{n:?}");
        assert_eq!(c.places, [Place { at: [5.0, 5.0], icon: "fuel", name: Some("Gas".into()), rank: 8 }]);
    }
    #[test]
    fn a_map_of_one_piece_is_cut_into_the_same_squares() {
        let t = TOWN.as_bytes().to_vec();
        let all = Work::new(None, move |_| async move { cut(read(&t).await.unwrap(), 1000.0).await }).make(Ok(vec![])).finish();
        let mut k: Vec<_> = all.keys().copied().collect();
        k.sort_unstable();
        assert_eq!(k, [(0, 0), (1, 0)]);
        // so small a map needs nothing coarser; of a larger one the long road is in that once, and the side street, the house and the lot are not
        let far = |w: HashMap<(i32, i32), Vec<Arc<Item>>>| Work::new(None, move |_| async move { broad(&w, 1000.0).await }).make(Ok(vec![])).finish();
        assert!(far(all.clone()).is_none());
        let mut more = all.clone();
        for x in 2..6 { more.insert((x, 1), all[&(1, 0)].clone()); }
        let (b, items) = far(more).unwrap();
        assert_eq!((b, items.iter().filter(|i| matches!(***i, Item::Road { .. })).count()), ([0.0, 0.0, 6000.0, 2000.0], 1));
        assert!(!items.iter().any(|i| matches!(**i, Item::House { .. } | Item::Lot { .. } | Item::Place { .. })) && items.iter().any(|i| matches!(**i, Item::Land { .. })));
        assert!((deck(1000.0, 950.0, 1050.0) - 7.0).abs() < 1e-9 && deck(900.0, 950.0, 1050.0) == 0.0);
        assert!(simplify(&[[0.0; 3], [5.0, 0.1, 0.0], [10.0, 0.0, 0.0]], 0.35).len() == 2);
    }
}
