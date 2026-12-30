//! Maps that touch, as one: whoever drives out of the one they began in comes into the next without a stop. Each was baked
//! by itself, with an origin of its own; what is read of another is turned into the frame of the first (`Way`), and each
//! tile of the ground belongs to one of them by a rule that does not depend on what is read (`Owners`). A map that nobody
//! is near is not read at all: of it only the numbers of its tiles are known, and what is there is `Unread`.
//! `joint/around.json` beside a manifest says which maps there are; `python -m piedmont_bake joint` writes it, and beside
//! each of them a `joint/ground.json` with what is there for all of that map, and its squares.
use crate::{bridge::{Bridges, Deck}, files::breath, index::{Index, Is, Piece, Row, Whole}, outer::Id, part::Part, plan::Road, round::Round, site::{Cell, Key}};
use piedmont_core::{geo::Anchor, Long};
use serde_json::Value;
use std::{collections::{BTreeMap, BTreeSet, HashMap}, fmt::Write, sync::Arc};

type P = [f64; 2];
/// what a host reads beside a manifest, if it is there
pub const AROUND: &str = "joint/around.json";
/// the squares of another map have its number in their column
const APART: i32 = 100_000;
/// m: how near somebody has to be to a map before it is read, and how far off it is let go
const OPEN: f64 = 12_000.0;
const SHUT: f64 = 17_000.0;
/// m past a tile that what is built on it may need to know of
const ROUND: f64 = 200.0;
/// the parts of an index that are whole maps are asked for by this level, which no tile has, and their number
const MAP: u32 = 99;
const DEG: f64 = 111_320.0;
fn n(v: &Value) -> f64 { v.as_f64().unwrap_or(0.0) }

/// where on the earth a place of a map is, degrees east and north, on the ellipsoid; `times`: 5 for less than a hundredth of a millimetre, 3 for some millimetres
pub fn lonlat(a: &Anchor, [x, y]: P, times: usize) -> P {
    let mut at = [a.u[1].atan2(a.u[0]).to_degrees(), a.u[2].clamp(-1.0, 1.0).asin().to_degrees()];
    for _ in 0..times {
        let p = a.to_local(at[0], at[1], 0.0);
        at[0] += (x - p[0]) / (DEG * at[1].to_radians().cos().max(0.02));
        at[1] = (at[1] + (y - p[1]) / DEG).clamp(-90.0, 90.0);
    }
    at
}

/// From one map's frame into another's. The bake writes where a thing is as the place on the ellipsoid under it, metres east
/// and north, and its height as the frame has it there: the two of them lean away from each other, by metres some miles off.
#[derive(Clone, Debug)]
pub struct Way { pub slug: String, pub slot: i32, from: Anchor, to: Anchor, /** degrees clockwise that north is turned */ angle: f64 }
impl Way {
    pub fn new(slug: &str, slot: i32, from: Anchor, to: Anchor) -> Way {
        let mut w = Way { slug: slug.into(), slot, from, to, angle: 0.0 };
        let (a, b) = (w.at([0.0, 0.0]).0, w.at([0.0, 1000.0]).0);
        w.angle = (b[0] - a[0]).atan2(b[1] - a[1]).to_degrees();
        w
    }
    /// a place, metres east and north, and how much higher everything is there
    pub fn at(&self, p: P) -> (P, f64) {
        let [lon, lat] = lonlat(&self.from, p, 5);
        let (a, b) = (self.from.to_local(lon, lat, 0.0), self.to.to_local(lon, lat, 0.0));
        ([b[0], b[1]], b[2] - a[2])
    }
    /// the box, metres east and south, that all of another's box is in; `back`: from `to` into `from`
    fn square(&self, lo: P, hi: P, back: bool) -> [P; 2] {
        let (a, b) = if back { (&self.to, &self.from) } else { (&self.from, &self.to) };
        let mut out = [[f64::MAX; 2], [f64::MIN; 2]];
        for (x, z) in [(lo[0], lo[1]), (hi[0], lo[1]), (lo[0], hi[1]), (hi[0], hi[1])] {
            let [lon, lat] = lonlat(a, [x, -z], 3);
            let p = b.to_local(lon, lat, 0.0);
            for (i, v) in [p[0], -p[1]].into_iter().enumerate() { out[0][i] = out[0][i].min(v); out[1][i] = out[1][i].max(v) }
        }
        out
    }
    /// Turns whatever of a manifest is a place, a height or a bearing. What is along a road is what it was.
    pub fn turn(&self, v: &mut Value) { self.walk(v, 0.0) }
    fn walk(&self, v: &mut Value, up: f64) {
        match v {
            Value::Array(a) => for v in a { self.walk(v, up) },
            Value::Object(o) => {
                // (what has a height and no place of its own has that of what it is a part of)
                // (a pond's is that of its middle, a line's that of where it begins)
                let point = |p: &Value| Some([p.get(0)?.as_f64()?, p.get(1)?.as_f64()?]);
                let middle = o.get("ring").and_then(Value::as_array).filter(|r| !r.is_empty()).map(|r| { let k = r.len() as f64; r.iter().filter_map(point).fold([0.0; 2], |s, p| [s[0] + p[0] / k, s[1] + p[1] / k]) });
                let first = middle.or_else(|| ["coords", "pts", "line"].iter().find_map(|k| point(o.get(*k)?.get(0)?)));
                let own = o.get("x").and_then(Value::as_f64).zip(o.get("y").and_then(Value::as_f64)).map(|(x, y)| [x, y]);
                let up = own.or(first).map_or(up, |p| self.at(p).1);
                if let Some(p) = own { let (q, _) = self.at(p); o.insert("x".into(), q[0].into()); o.insert("y".into(), q[1].into()); }
                if let Some(p) = o.get("stop_x").and_then(Value::as_f64).zip(o.get("stop_y").and_then(Value::as_f64)) { let (q, _) = self.at([p.0, p.1]); o.insert("stop_x".into(), q[0].into()); o.insert("stop_y".into(), q[1].into()); }
                for (k, v) in o.iter_mut() { match k.as_str() {
                    "x" | "y" | "stop_x" | "stop_y" | "segments" | "tags" | "elev_s" | "under_s" => {}
                    "coords" | "ring" | "pts" | "line" => self.line(v),
                    "holes" => for r in v.as_array_mut().into_iter().flatten() { self.line(r) },
                    "z" => if let Some(z) = v.as_f64() { *v = (z + up).into() },
                    "lift" => for l in v.as_array_mut().into_iter().flatten() { if let Some(z) = l[1].as_f64() { l[1] = (z + up).into() } },
                    "yaw_deg" | "bearing_deg" => if let Some(d) = v.as_f64() { *v = (d + self.angle).into() },
                    _ => self.walk(v, up),
                } }
            }
            _ => {}
        }
    }
    fn line(&self, v: &mut Value) {
        for c in v.as_array_mut().into_iter().flatten() {
            let (Some(x), Some(y)) = (c[0].as_f64(), c[1].as_f64()) else { continue };
            let (q, up) = self.at([x, y]);
            (c[0], c[1]) = (q[0].into(), q[1].into());
            if let Some(z) = c.get(2).and_then(Value::as_f64) { c[2] = (z + up).into() }
        }
    }
    /// The same street has the same number in both maps, and the traffic knows a road by it.
    pub fn name(&self, p: &mut Part) {
        let of = |id: &str| format!("{}:{id}", self.slot);
        for r in &mut p.roads { if let Some(r) = Arc::get_mut(r) { r.id = of(&r.id); for d in &mut r.decks { let mut own = (**d).clone(); own.road.clone_from(&r.id); *d = Arc::new(own) } } }
        p.junctions = p.junctions.split_inclusive('\n').fold(String::with_capacity(p.junctions.len() * 11 / 10), |mut s, l| { match l.strip_prefix("A ") { Some(rest) => { let _ = write!(s, "A {}:{rest}", self.slot); } None => s.push_str(l) } s });
    }
}

/// whose each tile of the finest level is, by the number of the map
#[derive(Clone, Debug)]
pub struct Owners { at: Anchor, finest: u32, by: BTreeMap<Key, i32> }
impl Owners {
    /// The map a place belongs to, metres east and south; none: no map has a tile there.
    pub fn of(&self, x: f64, z: f64) -> Option<i32> {
        let [lon, lat] = lonlat(&self.at, [x, -z], 2);
        let side = 180.0 / f64::from(1u32 << self.finest);
        self.by.get(&(((lon + 180.0) / side).floor().max(0.0) as u32, ((90.0 - lat) / side).floor().max(0.0) as u32)).copied()
    }
    /// What a map has on its own tiles, for whoever puts pieces of several together. A road that goes on into another map ends at the border, where the other's begins.
    pub async fn trim(&self, parts: Vec<(i32, Arc<Part>)>) -> Vec<Arc<Part>> {
        let Some(first) = parts.first().map(|p| p.0) else { return vec![] };
        if parts.iter().all(|p| p.0 == first) { return parts.into_iter().map(|p| p.1).collect() }
        let mut cuts: HashMap<(i32, String), Vec<(f64, f64, String)>> = HashMap::new();
        let mut out = vec![];
        for (slot, p) in &parts {
            let mine = |p: &P| self.of(p[0], p[1]).is_none_or(|o| o == *slot);
            let mid = |l: &[P]| { let k = l.len().max(1) as f64; [0, 1].map(|i| l.iter().map(|p| p[i]).sum::<f64>() / k) };
            let mut q = Part { whole: p.whole, junctions: String::new(), water: crate::water::Wet { streams: p.water.streams.clone(), ponds: p.water.ponds.clone() }, land: p.land.clone(), ..Part::default() };
            for (k, (from, to)) in [(&p.roads, &mut q.roads), (&p.paths, &mut q.paths), (&p.walks, &mut q.walks), (&p.trails, &mut q.trails)].into_iter().enumerate() {
                for (i, r) in from.iter().enumerate() {
                    let runs = cut(r, &mine);
                    if k == 0 && !(runs.len() == 1 && Arc::ptr_eq(&runs[0].2, r)) { cuts.entry((*slot, r.id.clone())).or_insert_with(|| runs.iter().map(|c| (c.0, c.1, c.2.id.clone())).collect()); }
                    to.extend(runs.into_iter().map(|c| c.2));
                    if i % 64 == 63 { breath().await }
                }
            }
            q.lots.extend(p.lots.iter().filter(|l| mine(&mid(&l.ring))).cloned());
            for (i, b) in p.buildings.iter().enumerate() { if mine(&b.mid) { q.buildings.push(b.clone()) } if i % 256 == 255 { breath().await } }
            q.pois.extend(p.pois.iter().filter(|o| mine(&[o.at[0], -o.at[1]])).cloned());
            q.loose.extend(p.loose.iter().filter(|d| d.rows.first().is_some_and(|r| mine(&r.p))).cloned());
            q.power.supports.extend(p.power.supports.iter().filter(|s| mine(&s.at)).cloned());
            q.power.spans.extend(p.power.spans.iter().filter(|s| mine(&s.ends[0].at)).cloned());
            q.stood.stands.extend(p.stood.stands.iter().filter(|s| mine(&s.at)));
            q.stood.barriers.extend(p.stood.barriers.iter().filter(|b| mine(&mid(&b.line))).cloned());
            q.stood.names.extend(p.stood.names.iter().filter(|s| mine(&s.at)).cloned());
            q.stops.extend(p.stops.iter().filter(|s| mine(&s.at)));
            breath().await;
            out.push(q);
        }
        // the junctions, whose arms say how far along a road they are: that may be another piece of it now
        for ((slot, p), q) in parts.iter().zip(&mut out) {
            let mut on = false;
            for (i, l) in p.junctions.split_inclusive('\n').enumerate() {
                if i % 256 == 255 { breath().await }
                let mut w = l.split_whitespace();
                match w.next() {
                    Some("J") => { let mut num = || w.next().and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0); let (x, y) = (num(), num()); on = self.of(x, -y).is_none_or(|o| o == *slot); if on { q.junctions.push_str(l) } }
                    Some("A") if on => {
                        let (id, s) = (w.next().unwrap_or(""), w.next().and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0));
                        match cuts.get(&(*slot, id.to_string())) {
                            None => q.junctions.push_str(l),
                            // (one that meets the junction only past the border keeps its line, for a signal counts them)
                            Some(c) => { let (from, name) = c.iter().find(|c| s >= c.0 - 0.5 && s <= c.1 + 0.5).map_or((0.0, "-"), |c| (c.0, c.2.as_str())); let rest: Vec<&str> = w.collect(); let _ = writeln!(q.junctions, "A {name} {} {}", (s - from).max(0.0), rest.join(" ")); }
                        }
                    }
                    Some("W") | None => q.junctions.push_str(l),
                    _ => if on { q.junctions.push_str(l) },
                }
            }
        }
        out.into_iter().map(Arc::new).collect()
    }
}
/// The pieces of a road that are `mine`: from where to where along it, m, and each as a road of its own.
fn cut(r: &Arc<Road>, mine: &dyn Fn(&P) -> bool) -> Vec<(f64, f64, Arc<Road>)> {
    let l = &r.line;
    let is: Vec<bool> = l.iter().map(mine).collect();
    if is.iter().all(|m| *m) { return vec![(0.0, f64::MAX, r.clone())] }
    if !is.iter().any(|m| *m) { return vec![] }
    let (mut s, mut runs, mut open): (f64, Vec<(f64, f64, Vec<P>)>, Option<(f64, Vec<P>)>) = (0.0, vec![], is[0].then(|| (0.0, vec![l[0]])));
    for (i, w) in l.windows(2).enumerate() {
        let long = (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]);
        if is[i] != is[i + 1] {
            let (mut a, mut b) = (0.0, 1.0);
            let on = |t: f64| [w[0][0] + (w[1][0] - w[0][0]) * t, w[0][1] + (w[1][1] - w[0][1]) * t];
            for _ in 0..24 { let m = (a + b) / 2.0; if mine(&on(m)) == is[i] { a = m } else { b = m } }
            let (at, p) = (s + long * a, on(a));
            match open.take() { Some((from, mut v)) => { v.push(p); runs.push((from, at, v)) } None => open = Some((at, vec![p])) }
        }
        s += long;
        if let Some(o) = &mut open { o.1.push(w[1]) }
    }
    if let Some((from, v)) = open { runs.push((from, s, v)) }
    let whole = s;
    runs.retain(|r| r.1 - r.0 > 0.5 && r.2.len() > 1);
    runs.into_iter().map(|(from, to, line)| {
        let id = if from > 0.0 { format!("{}~{from:.0}", r.id) } else { r.id.clone() };
        let decks = r.decks.iter().filter(|d| d.s[0] < to && d.s[1] > from).filter_map(|d| {
            let rows: Vec<_> = d.rows.iter().filter(|w| w.s >= from - 0.01 && w.s <= to + 0.01).map(|w| crate::bridge::Row { s: w.s - from, ..*w }).collect();
            let of = |v: P| [v[0].max(from) - from, v[1].min(to) - from];
            (rows.len() > 1).then(|| Arc::new(Deck { road: id.clone(), s: of(d.s), rows, under: d.under.map(of).filter(|u| u[1] > u[0]), ..(**d).clone() }))
        }).collect();
        // (what is round at an end is where the road itself ends, and not where it was cut)
        let last = l[l.len() - 1];
        let near = |p: &P, q: &P| (p[0] - q[0]).long(p[1] - q[1]);
        let ends = r.ends.iter().filter(|e| if near(&e.at, &l[0]) < near(&e.at, &last) { from == 0.0 } else { to == whole }).copied().collect();
        (from, to, Arc::new(Road { id, line, decks, ends, low: r.low.iter().filter(|d| mine(&d.a)).cloned().collect(), missed: r.missed.iter().filter(|m| mine(&m.1)).copied().collect(), ..(**r).clone() }))
    }).collect()
}

/// what there is of another map for all of it
pub struct Land { pub whole: Whole, pub base: Arc<Part>, pub up: Arc<Bridges>, pub way: Arc<Way>, /** the squares that a tile of its own wants */ wanted: BTreeSet<Cell> }
impl Land {
    /// Reads its `joint/ground.json`, in the frame of the map one began in.
    pub async fn read(bytes: Vec<u8>, way: Arc<Way>) -> Result<Land, String> {
        let bad = |e: &dyn std::fmt::Display| format!("{}: {e}", way.slug);
        let mut m: Value = serde_json::from_slice(&bytes).map_err(|e| bad(&e))?;
        drop(bytes);
        breath().await;
        if m["format"] != "piedmont-joint-1" { return Err(bad(&"joint/ground.json is of another kind")) }
        let whole = Whole::read(&m["layers"]["pyramid"], m.get("outer").filter(|o| o["scheme"] == "geo-quadtree" && o["format"] == "pack-1"), &m["vt"], &way.to);
        if whole.count() == 0 { return Err(bad(&"it has no ground")) }
        breath().await;
        for k in ["layers", "outer", "vt", "frame"] { if let (Some(o), false) = (m.as_object_mut(), k == "layers") { o.remove(k); } }
        let layers = m["layers"].take();
        way.turn(&mut m);
        m["layers"] = layers;
        breath().await;
        let up = Arc::new(Bridges::of_list(&m["bridges"], &m));
        breath().await;
        let mut base = Part::of(&m, &up);
        way.name(&mut base);
        Ok(Land { whole, base: Arc::new(base), up, way, wanted: BTreeSet::new() })
    }
}
enum State { /** nobody is near */ Far, Asked, Here(Box<Land>), /** it cannot be had, and is as if it were not there */ Broken }
struct Side { way: Arc<Way>, state: State, /** where its own tiles are, metres east and south */ lo: P, hi: P }
impl Side { fn off(&self, at: &[P]) -> f64 { at.iter().map(|p| (0..2).map(|i| (self.lo[i] - p[i]).max(p[i] - self.hi[i])).fold(0.0, f64::max)).fold(f64::INFINITY, f64::min) } }

/// The index of a map and of those round it, as many as there are.
pub struct Joined { own: Whole, sides: Vec<Side>, owners: Arc<Owners>, /** the tiles of the others that are theirs whichever is read, by level */ named: BTreeMap<Id, i32>, near: Vec<Round<Id>>, roots: Vec<Id>, /** the squares of the first map that a tile of its own wants */ wanted: BTreeSet<Cell>, asks: Vec<(Id, String, f64)>, more: bool }
impl Joined {
    /// `around`: what `AROUND` says; none: it says nothing of use
    pub fn new(own: Whole, around: &Value, slug: &str, at: Anchor) -> Result<Joined, Whole> {
        if around["format"] != "piedmont-joint-1" { return Err(own) }
        let finest = own.finest();
        let ids = |v: &Value, z: u32| -> Vec<Id> { v.as_array().into_iter().flatten().filter_map(|k| Some((z, u32::try_from(k[0].as_u64()?).ok()?, u32::try_from(k[1].as_u64()?).ok()?))).collect() };
        let full = |id: &Id| own.at(*id).there().is_some_and(|r| !r.past);
        let (mut sides, mut named, mut edges, mut by) = (vec![], BTreeMap::new(), vec![], BTreeMap::new());
        for m in around["maps"].as_array().into_iter().flatten() {
            // (a name goes into an address)
            let Some(name) = m["slug"].as_str().filter(|s| *s != slug && !s.is_empty() && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')) else { continue };
            if m["finest"].as_u64() != Some(u64::from(finest)) { continue }
            let slot = sides.len() as i32 + 1;
            let a = &m["anchor"];
            let way = Way::new(name, slot, Anchor::new(n(&a[0]), n(&a[1]), n(&a[2])), at);
            let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
            let mut within = |id: Id| { let (mid, half) = crate::index::place(id, &at); for i in 0..2 { lo[i] = lo[i].min(mid[i] - half); hi[i] = hi[i].max(mid[i] + half) } };
            for (z, list) in m["tiles"].as_object().into_iter().flatten() {
                let Ok(z) = z.parse::<u32>() else { continue };
                for id in ids(list, z).into_iter().filter(|_| z <= finest) { if z == finest { within(id) } if !full(&id) { named.entry(id).or_insert(slot); } }
            }
            for id in ids(&m["edge"], finest) { within(id); edges.push((id, slot)) }
            if lo[0] > hi[0] { continue }
            sides.push(Side { way: Arc::new(way), state: State::Far, lo, hi });
        }
        if sides.is_empty() { return Err(own) }
        // (what no map has whole is the first's that has any of it)
        for (id, s) in edges { if own.at(id).there().is_none() { named.entry(id).or_insert(s); } }
        for id in own.level(finest) { if !named.contains_key(&id) { by.insert((id.1, id.2), 0); } }
        by.extend(named.range((finest, 0, 0)..).map(|(id, s)| ((id.1, id.2), *s)));
        let near = (0..=finest).map(|z| Round::new(named.range((z, 0, 0)..(z + 1, 0, 0)).map(|(id, _)| { let (mid, half) = crate::index::place(*id, &at); (*id, mid, half) }))).collect();
        let owners = Arc::new(Owners { at, finest, by });
        let mut j = Joined { own, sides, owners, named, near, roots: vec![], wanted: BTreeSet::new(), asks: vec![], more: false };
        j.wanted = j.wants(0, &j.own, |lo, hi| [lo, hi]);
        j.root();
        Ok(j)
    }
    /// which squares of a map lie on or round its own tiles; `into`: a box in its frame
    fn wants(&self, slot: i32, w: &Whole, into: impl Fn(P, P) -> [P; 2]) -> BTreeSet<Cell> {
        self.owners.by.iter().filter(|o| *o.1 == slot).filter_map(|(k, _)| w.at((self.owners.finest, k.0, k.1)).there()).flat_map(|r| {
            let [lo, hi] = into([0, 1].map(|i| r.mid[i] - r.half - ROUND), [0, 1].map(|i| r.mid[i] + r.half + ROUND));
            w.land(lo, hi).there().unwrap_or_default()
        }).collect()
    }
    fn here(&self, slot: i32) -> Option<&Land> { match &self.sides.get(usize::try_from(slot).ok()?.checked_sub(1)?)?.state { State::Here(l) => Some(l), _ => None } }
    fn lands(&self) -> impl Iterator<Item = &Land> { self.sides.iter().filter_map(|s| match &s.state { State::Here(l) => Some(&**l), _ => None }) }
    /// whose a tile is as things stand; none: it is not known yet
    fn whose(&self, id: Id) -> Is<(i32, &Row)> {
        if let Some(s) = self.named.get(&id) {
            match &self.sides[*s as usize - 1].state { State::Here(l) => if let Is::There(r) = l.whole.at(id) { return Is::There((*s, r)) }, State::Broken => {} _ => return Is::Unread }
        }
        if let Is::There(r) = self.own.at(id) { return Is::There((0, r)) }
        // (of the ground that is no map's own there is as much as those have that are read; at the finest level only what is named)
        if id.0 < self.owners.finest { for l in self.lands() { if let Is::There(r) = l.whole.at(id) { return Is::There((l.way.slot, r)) } } }
        Is::Nothing
    }
    fn root(&mut self) {
        let mut all: BTreeSet<Id> = self.own.roots().iter().copied().collect();
        for l in self.lands() { all.extend(l.whole.roots()) }
        self.roots = all.iter().filter(|id| (0..id.0).all(|z| self.whose((z, id.1 >> (id.0 - z), id.2 >> (id.0 - z))).there().is_none())).copied().collect();
    }
}
fn local(c: Cell) -> (i32, Cell) { let s = (c.0 + APART / 2).div_euclid(APART); (s, (c.0 - s * APART, c.1)) }
/// which map a square is of
pub fn slot_of(c: Cell) -> i32 { local(c).0 }
impl Index for Joined {
    fn finest(&self) -> u32 { self.own.finest() }
    fn roots(&self) -> &[Id] { &self.roots }
    fn at(&self, id: Id) -> Is<&Row> { match self.whose(id) { Is::There(r) => Is::There(r.1), Is::Nothing => Is::Nothing, Is::Unread => Is::Unread } }
    fn files(&self, id: Id) -> Option<(String, Option<String>)> {
        let slot = self.whose(id).there()?.0;
        if slot == 0 { return self.own.files(id) }
        let l = self.here(slot)?;
        let of = |f: String| format!("@{}/{f}", l.way.slug);
        l.whole.files(id).map(|(a, b)| (of(a), b.map(of)))
    }
    fn near(&self, level: u32, x: f64, z: f64, r: f64) -> Vec<Id> {
        let mut v = self.own.near(level, x, z, r);
        if let Some(l) = self.near.get(level as usize) { v.extend(l.near(x, z, r)) }
        if level < self.owners.finest { for l in self.lands() { v.extend(l.whole.near(level, x, z, r)) } }
        v.sort_unstable();
        v.dedup();
        v
    }
    fn land(&self, lo: P, hi: P) -> Is<Vec<Cell>> {
        let mut all = vec![];
        for s in 0..=self.sides.len() as i32 { match self.land_of(s, lo, hi) { Is::There(v) => all.extend(v), Is::Unread => return Is::Unread, Is::Nothing => {} } }
        Is::There(all)
    }
    fn land_of(&self, slot: i32, lo: P, hi: P) -> Is<Vec<Cell>> {
        if slot == 0 { return match self.own.land(lo, hi) { Is::There(v) if self.sides.iter().all(|s| !matches!(s.state, State::Broken)) => Is::There(v.into_iter().filter(|c| self.wanted.contains(c)).collect()), o => o } }
        let Some(s) = self.sides.get(slot as usize - 1) else { return Is::Nothing };
        if (0..2).any(|i| hi[i] < s.lo[i] - ROUND || lo[i] > s.hi[i] + ROUND) { return Is::Nothing }
        match &s.state {
            State::Broken => Is::Nothing,
            State::Far | State::Asked => Is::Unread,
            State::Here(l) => { let [lo, hi] = s.way.square(lo, hi, true); Is::There(l.whole.land(lo, hi).there().unwrap_or_default().into_iter().filter(|c| l.wanted.contains(c)).map(|c| (c.0 + slot * APART, c.1)).collect()) }
        }
    }
    fn piece(&self, c: Cell) -> Piece {
        let (slot, c) = local(c);
        match self.here(slot) {
            Some(l) => { let p = l.whole.piece(c); let [lo, hi] = l.way.square(p.lo, p.hi, false); Piece { file: format!("@{}/{}", l.way.slug, p.file), lo, hi } }
            None => self.own.piece(c),
        }
    }
    fn slot(&self, (x, y): Key) -> i32 { self.whose((self.owners.finest, x, y)).there().map_or(0, |w| w.0) }
    fn guest(&self, slot: i32) -> Option<&Land> { self.here(slot) }
    fn owners(&self) -> Option<Arc<Owners>> { Some(self.owners.clone()) }
    fn reads(&self, id: Id) -> Option<Arc<Way>> { (id.0 == MAP).then(|| self.sides.get((id.1 as usize).checked_sub(1)?).map(|s| s.way.clone())).flatten() }
    fn seek(&mut self, at: &[P]) -> bool {
        for (i, s) in self.sides.iter_mut().enumerate() {
            let d = s.off(at);
            match s.state {
                State::Far if d < OPEN => { s.state = State::Asked; self.asks.push(((MAP, i as u32 + 1, 0), format!("@{}/joint/ground.json", s.way.slug), d)) }
                State::Here(_) | State::Broken if d > SHUT => { s.state = State::Far; self.more = true }
                _ => {}
            }
        }
        if self.more { self.root() }
        std::mem::take(&mut self.more)
    }
    fn asks(&mut self) -> Vec<(Id, String, f64)> { std::mem::take(&mut self.asks) }
    fn take(&mut self, id: Id, b: Result<crate::index::Found, String>) {
        if id.0 != MAP { return }
        let Some(i) = (id.1 as usize).checked_sub(1).filter(|i| *i < self.sides.len()) else { return };
        let state = match b {
            Ok(crate::index::Found::Map(mut l)) => { l.wanted = self.wants(i as i32 + 1, &l.whole, |lo, hi| l.way.square(lo, hi, true)); State::Here(l) }
            _ => State::Broken,
        };
        self.sides[i].state = state;
        self.more = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::index::Found;
    use piedmont_core::geo::tile_bounds;
    use serde_json::json;
    use std::{future::Future, pin::pin, task::{Context, Poll, Waker}};
    fn finish<T>(f: impl Future<Output = T>) -> T { let mut f = pin!(f); loop { if let Poll::Ready(t) = f.as_mut().poll(&mut Context::from_waker(Waker::noop())) { return t } } }
    const HERE: Id = (14, 4000, 6000);
    const THERE: Id = (14, 4001, 6000);
    fn corner((z, x, y): Id) -> Anchor { let b = tile_bounds(z, x, y); Anchor::new(b[0], b[1], 0.0) }
    fn row((z, x, y): Id) -> Value { json!({ "z": z, "x": x, "y": y, "dem": { "zmin": 1, "zscale": 0.5 } }) }
    fn squares() -> Value { json!({ "size_m": 1000, "dir": "vt/0", "cells": [{ "x": 0, "y": 0 }, { "x": 1, "y": 0 }] }) }
    fn pyramid(id: Id) -> Value { json!({ "zmax": 14, "dir": "pyr", "texture": "jpg", "list": [row(id), row((13, 2000, 3000))] }) }
    /// a map of one tile, and east of it another
    fn two() -> Joined {
        let (a, b) = (corner(HERE), tile_bounds(14, 4001, 6000));
        let around = json!({ "format": "piedmont-joint-1", "maps": [{ "slug": "east", "finest": 14, "anchor": [b[0], b[1], 0.0], "tiles": { "14": [[4001, 6000]] }, "edge": [] }] });
        Joined::new(Whole::read(&pyramid(HERE), None, &squares(), &a), &around, "west", a).ok().unwrap()
    }
    fn east(j: &Joined) -> Result<Found, String> {
        let m = json!({ "format": "piedmont-joint-1", "layers": { "pyramid": pyramid(THERE) }, "vt": squares() });
        finish(Land::read(serde_json::to_vec(&m).unwrap(), j.sides[0].way.clone())).map(|l| Found::Map(Box::new(l)))
    }
    #[test]
    fn a_place_of_another_map_is_the_same_place_on_the_earth() {
        let (a, b) = (Anchor::new(10.0, 50.0, 30.0), Anchor::new(10.2, 50.1, 80.0));
        let (to, back) = (Way::new("b", 1, a, b), Way::new("a", 1, b, a));
        for p in [[0.0, 0.0], [9000.0, -7000.0], [-12_000.0, 15_000.0]] {
            let (q, up) = to.at(p);
            let (r, down) = back.at(q);
            assert!((r[0] - p[0]).abs() < 1e-4 && (r[1] - p[1]).abs() < 1e-4 && (up + down).abs() < 1e-4, "{p:?} {q:?} {r:?} {up} {down}");
            let (l, m) = (lonlat(&a, p, 5), lonlat(&b, q, 5));
            assert!((l[0] - m[0]).abs() < 1e-9 && (l[1] - m[1]).abs() < 1e-9);
        }
        // what stands on a line is turned with it, and only once
        let ([p, up], mut v) = ([to.at([100.0, 200.0]).0, [to.at([100.0, 200.0]).1; 2]], json!({ "coords": [[100.0, 200.0, 5.0]], "yaw_deg": 90.0, "parts": [{ "z": 7.0 }], "elev_s": [3.0] }));
        to.turn(&mut v);
        assert_eq!(v["coords"][0], json!([p[0], p[1], 5.0 + up[0]]));
        assert_eq!((&v["parts"][0]["z"], &v["elev_s"][0]), (&json!(7.0 + up[0]), &json!(3.0)));
        assert!((v["yaw_deg"].as_f64().unwrap() - 90.0 - to.angle).abs() < 1e-9 && to.angle.abs() > 0.05 && to.angle.abs() < 0.5, "{}", to.angle);
    }
    #[test]
    fn the_next_map_is_unread_until_it_comes_and_nothing_if_it_cannot_be_had() {
        let mut j = two();
        assert!(j.at(HERE).there().is_some() && j.at(THERE).unread() && j.at((14, 4002, 6000)) == Is::Nothing);
        assert!(j.land([1200.0, -500.0], [1500.0, -400.0]).unread() && j.files(THERE).is_none());
        assert!(j.near(14, 1500.0, -500.0, 10.0).contains(&THERE));
        // nobody is near
        assert!(!j.seek(&[[-30_000.0, 0.0]]) && j.asks().is_empty());
        assert!(!j.seek(&[[100.0, -100.0]]));
        let asks = j.asks();
        assert_eq!((asks.len(), asks[0].1.as_str()), (1, "@east/joint/ground.json"));
        assert!(j.reads(asks[0].0).is_some() && j.reads(HERE).is_none());
        // it is asked for once
        assert!(!j.seek(&[[100.0, -100.0]]) && j.asks().is_empty());
        j.take(asks[0].0, Err("no such file".into()));
        assert!(j.seek(&[[100.0, -100.0]]) && j.at(THERE) == Is::Nothing && j.at(HERE).there().is_some());
        assert_eq!(j.land([10.0, -500.0], [20.0, -400.0]), Is::There(vec![(0, 0)]));
        // whoever comes back later may find it
        assert!(j.seek(&[[-30_000.0, 0.0]]) && j.at(THERE).unread());
        j.seek(&[[100.0, -100.0]]);
        let (id, _, _) = j.asks()[0].clone();
        let land = east(&j);
        j.take(id, land);
        assert!(j.seek(&[[100.0, -100.0]]) && j.at(THERE).there().is_some());
        assert_eq!(j.files(THERE), Some(("@east/pyr/14/4001_6000.pack".into(), Some("@east/pyr/14/4001_6000.jpg".into()))));
        assert_eq!((j.slot((4000, 6000)), j.slot((4001, 6000)), j.guest(1).is_some()), (0, 1, true));
        // the squares of both, each with its map
        let c = j.land([10.0, -500.0], [1500.0, -400.0]).there().unwrap();
        assert_eq!(c.iter().map(|c| slot_of(*c)).collect::<BTreeSet<_>>(), BTreeSet::from([0, 1]));
        let p = j.piece(*c.iter().find(|c| slot_of(**c) == 1).unwrap());
        let edge = j.sides[0].way.at([0.0, 0.0]).0[0];
        assert!(p.file == "@east/vt/0/0_0.json" && (p.lo[0] - edge).abs() < 1.0, "{p:?} {edge}");
        // it is let go only a good way off
        assert!(!j.seek(&[[-13_000.0, 0.0]]) && j.at(THERE).there().is_some());
        assert!(j.seek(&[[-30_000.0, 0.0]]) && j.at(THERE).unread());
    }
    #[test]
    fn a_road_that_both_maps_have_is_there_once_and_goes_on_at_the_border() {
        let j = two();
        let o = j.owners().unwrap();
        let line: Vec<P> = (0..=20).map(|i| [f64::from(i) * 100.0, -300.0]).collect();
        let road = |id: &str| Arc::new(Road { id: id.into(), line: line.clone(), half: 4.0, ..Road::default() });
        let part = |id: &str, js: &str| Arc::new(Part { roads: vec![road(id)], junctions: js.into(), ..Part::default() });
        let js = |id: &str| format!("J 200 300 0\nA {id} 200 1\nJ 1800 300 0\nA {id} 1800 1\n");
        let out = finish(o.trim(vec![(0, part("r", &js("r"))), (1, part("1:r", &js("1:r")))]));
        let (a, b) = (&out[0].roads[..], &out[1].roads[..]);
        assert_eq!((a.len(), b.len()), (1, 1));
        let (end, begin) = (a[0].line[a[0].line.len() - 1], b[0].line[0]);
        assert!((end[0] - begin[0]).abs() < 0.01 && end[0] > 1000.0 && end[0] < 1200.0, "{end:?} {begin:?}");
        assert_eq!((o.of(end[0] - 1.0, -300.0), o.of(end[0] + 1.0, -300.0)), (Some(0), Some(1)));
        assert!(a[0].id == "r" && b[0].id == format!("1:r~{:.0}", begin[0]), "{}", b[0].id);
        // each junction is of one map, and says how far along its own piece it is
        assert_eq!(out[0].junctions, "J 200 300 0\nA r 200 1\n");
        let arm: Vec<&str> = out[1].junctions.lines().nth(1).unwrap().split(' ').collect();
        assert!(out[1].junctions.starts_with("J 1800 300 0\n") && arm[1] == b[0].id && (arm[2].parse::<f64>().unwrap() - (1800.0 - begin[0])).abs() < 0.01, "{arm:?}");
    }
}
