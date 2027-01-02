//! Which squares of the map a picture needs, and how they come: a few at a time, the nearest first, made away from the
//! game (`game/map/mapcore.ts`). Until those of a new size are all there, the last ones stay up under them.
use super::{cells::{build, read, Box4, Cell, Name, Place}, find::{self, Named}, index::{self, Index, Level}, lens::Lens, sea, shapes};
use piedmont_engine::{files::{doing, Files, Work}, route::{look, rule::Rule, Ask, Graph, Route}};
use piedmont_render::{Gpu, Scene, Sheet};
use std::{collections::{HashMap, HashSet}, sync::{atomic::{AtomicBool, Ordering::Relaxed}, Arc}};

/// no more squares than this for one picture of the usual shape: past it, the next coarser size
const MOST: f64 = 64.0;
/// so many are kept that are in no picture, and so many tiles of the sea
const KEEP: usize = 90;
const KEEP_SEA: usize = 48;
/// how many may be on their way at once, and how many that have come go to the card in one picture
const ASKED: usize = 8;
const TAKEN: usize = 2;
/// After so many pictures a square whose file did not come is asked for once more. After the last of them it is empty.
const AGAIN_AT: [u64; 4] = [60, 180, 420, 1800];
/// how many squares are read for their names, of the finest size and of each other, the nearest first; and how many at once. (A square of a large map is most of a megabyte.)
const NAMED: [usize; 2] = [40, 12];
const NAMING: usize = 3;
/// m: who looks for a name this near to where one was looked for before has what is round him read already
const NEAR: f64 = 1500.0;
/// how often a file with names is asked for that does not come; and what the roads' file is called among the lost
const TRIES: usize = 3;
const ROADS: u64 = u64::MAX;
/// what a key begins with, where it is not the number of a size
const WHOLE: u64 = 254;
/// the main roads, waters and woods of a map of one piece, in one
const BROAD: u64 = 253;
const SEA: u64 = 255;
fn key(kind: u64, x: i32, y: i32) -> u64 { const M: u32 = 0x0fff_ffff; kind << 56 | u64::from(x as u32 & M) << 28 | u64::from(y as u32 & M) }

pub enum Made { /** what it is made of did not come */ Nothing(String), Index(Box<Result<Index, String>>), Shapes(Vec<u8>), Cell(u64, Option<Box<Cell>>), /** its file did not come */ Lost(u64), /** it was out of sight before it was made */ Left(u64), Graph(Option<Arc<Graph>>), Way(Ask, Option<Route>), Races(Option<serde_json::Value>), /** or the file that did not come */ Names(Result<Vec<Named>, String>), /** the cities and towns, or none */ Towns(Vec<Town>) }
/// a city or town of the map: metres east and north, and how readily it is chosen
#[derive(Clone, Debug)]
pub struct Town { pub name: String, pub state: String, pub rank: u8, pub at: [f64; 2] }
/// the city and state of a place, as "Arlington, VA"
pub fn town_at(towns: &[Town], at: [f64; 2]) -> Option<String> {
    let near = |least: u8| towns.iter().filter(|t| t.rank >= least).min_by(|a, b| (a.at[0] - at[0]).hypot(a.at[1] - at[1]).total_cmp(&(b.at[0] - at[0]).hypot(b.at[1] - at[1])));
    let t = near(4).filter(|t| (t.at[0] - at[0]).hypot(t.at[1] - at[1]) < 25_000.0).or_else(|| near(3).filter(|t| (t.at[0] - at[0]).hypot(t.at[1] - at[1]) < 12_000.0)).or_else(|| near(0).filter(|t| (t.at[0] - at[0]).hypot(t.at[1] - at[1]) < 8_000.0))?;
    Some(if t.state.is_empty() { t.name.clone() } else { format!("{}, {}", t.name, t.state) })
}
/// what `places.json` holds; a map without one has no towns
pub fn towns_of(bytes: &[u8]) -> Vec<Town> {
    let Ok(v) = serde_json::from_slice::<serde_json::Value>(bytes) else { return vec![] };
    v["towns"].as_array().into_iter().flatten().filter_map(|t| Some(Town { name: t["name"].as_str()?.into(), state: t["state"].as_str().unwrap_or("").into(), rank: t["rank"].as_u64().unwrap_or(0) as u8, at: [t["at"][0].as_f64()?, t["at"][1].as_f64()?] })).collect()
}
struct Held { cell: Cell, used: u64 }
#[derive(Clone, Copy, PartialEq, Eq)]
enum Stage { New, Asked, Ready }
pub struct Squares {
    files: Box<dyn Files<Made>>, stage: Stage, pub index: Option<Arc<Index>>,
    /// why there is no map
    pub why: Option<String>,
    /// none: there is nothing in that one
    held: HashMap<u64, Option<Held>>, /** on their way; true: out of sight since */ asked: HashMap<u64, Arc<AtomicBool>>, shown: Vec<u64>, wet: Vec<u64>, turn: u64,
    /// what the map is made of did not come: in how many pictures it is asked for again, and how often it was in vain
    anew: Option<u64>, fails: usize,
    /// of what is looked at itself nothing has come yet
    bare: bool,
    /// what did not come: how often, and from which picture on it is asked for again
    lost: HashMap<u64, (usize, u64)>,
    /// of the last picture: the size of its squares and which they are, each with its middle; and what was drawn
    sought_for: (usize, Vec<(u64, [f64; 2])>), drawn: Vec<u64>,
    /// the roads of the whole map, once somebody has wanted to go somewhere; none in it: it has none
    graph: Option<Option<Arc<Graph>>>, reading: bool, seek: Option<Ask>, seeking: bool,
    /// a way that was looked for
    pub way: Option<(Ask, Option<Route>)>,
    /// races made by rule, for whoever takes them; and where the last were asked for
    pub races: Option<serde_json::Value>, raced: Option<[f64; 2]>, racing: bool,
    /// What has a name, as it comes: what is written on the squares that are drawn, and once somebody has wanted to find something, every street of the map and what stands round him.
    /// The files that are still to be read for that, the last first, and how many are on their way; the places it was wanted from, and every file that was asked for, and how often in vain
    pub names: Vec<Vec<Named>>, unread: Vec<String>, naming: usize, about: Vec<[f64; 2]>, named: HashMap<String, usize>,
    /// the streets' names are wanted, and not on their way yet
    streets: bool,
    /// a file with names never came
    pub part: bool, /** how often the roads' file did not come */ roadless: usize,
    /// the cities and towns, once their file has come
    pub towns: Vec<Town>, towns_asked: bool,
}
fn meets(a: Box4, b: Box4) -> bool { a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1] }
fn inside(b: Box4, p: [f64; 2]) -> bool { p[0] >= b[0] && p[0] < b[2] && p[1] >= b[1] && p[1] < b[3] }
fn of(side: f64, x: i32, y: i32) -> Box4 { let (x, y) = (f64::from(x) * side, f64::from(y) * side); [x, y, x + side, y + side] }
/// the squares there are of one size that a box touches; none: more than `most`
fn across(l: &Level, b: Box4, sees: &dyn Fn(Box4) -> bool, most: usize) -> Option<Vec<(i32, i32)>> {
    let [x0, y0, x1, y1] = b.map(|v| (v / l.side).floor() as i64);
    let all = (x1 - x0 + 1).saturating_mul(y1 - y0 + 1);
    let mut v = vec![];
    if all <= 4 * l.there.len() as i64 {
        for x in x0..=x1 { for y in y0..=y1 { let k = (x as i32, y as i32); if l.there.contains(&k) && sees(of(l.side, k.0, k.1)) { v.push(k); if v.len() > most { return None } } } }
    } else { for k in &l.there { if (x0..=x1).contains(&i64::from(k.0)) && (y0..=y1).contains(&i64::from(k.1)) && sees(of(l.side, k.0, k.1)) { v.push(*k); if v.len() > most { return None } } } }
    Some(v)
}
/// the finest size of which few enough are in sight, and which those are
fn choose(levels: &[Level], b: Box4, sees: &dyn Fn(Box4) -> bool, most: usize) -> (usize, Vec<(i32, i32)>) {
    let last = levels.len().saturating_sub(1);
    levels.iter().enumerate().find_map(|(i, l)| Some((i, across(l, b, sees, if i == last { usize::MAX } else { most })?))).unwrap_or_default()
}

impl Squares {
    pub fn new(files: Box<dyn Files<Made>>) -> Self { Squares { files, stage: Stage::New, index: None, why: None, held: HashMap::new(), asked: HashMap::new(), shown: vec![], wet: vec![], turn: 0, sought_for: (0, vec![]), drawn: vec![], anew: None, fails: 0, bare: false, lost: HashMap::new(), graph: None, reading: false, seek: None, seeking: false, way: None, races: None, raced: None, racing: false, names: vec![], unread: vec![], naming: 0, about: vec![], named: HashMap::new(), streets: false, part: false, roadless: 0, towns: vec![], towns_asked: false } }
    /// the city and state of a place on this map
    pub fn town(&self, at: [f64; 2]) -> Option<String> { town_at(&self.towns, at) }
    /// is anything still to come for the last picture
    pub fn waiting(&self) -> bool { self.stage == Stage::Asked && self.why.is_none() || !self.asked.is_empty() || self.seeking }
    /// is anything being made, for a picture or not
    pub fn busy(&self) -> bool { self.waiting() || self.racing }
    /// is there still nothing to draw of the place that is looked at?
    pub fn bare(&self) -> bool { self.bare }
    /// how far the map is, and where races were asked for
    pub fn stands(&self) -> (&'static str, Option<[f64; 2]>) { (match self.stage { Stage::New => "new", Stage::Asked if self.why.is_some() => "none", Stage::Asked => "asked", Stage::Ready => "ready" }, self.raced) }
    /// looks for a way; it is in `way` once it is there
    pub fn seek(&mut self, a: Ask) { (self.seek, self.seeking) = (Some(a), true) }
    /// Asks for races about a place, once for each few kilometres. The roads are read for that and let go again, unless somebody wants a way.
    pub fn race(&mut self, about: [f64; 2]) {
        if self.stage != Stage::Ready && self.why.is_none() || self.raced.is_some_and(|p| (p[0] - about[0]).hypot(p[1] - about[1]) < 5000.0) { return }
        self.raced = Some(about);
        self.racing = !matches!(self.graph, Some(None));
        let (g, name) = match &self.graph { Some(None) => return, Some(g) => (g.clone(), None), None => (None, Some("roadgraph.bin".into())) };
        self.files.want(Work::new(name, move |b| async move {
            doing("races");
            let g = match (g, b) { (Some(g), _) => g, (None, Ok(b)) => match Graph::read(&b).await { Ok(g) => Arc::new(g), Err(_) => return Made::Races(None) }, _ => return Made::Races(None) };
            Made::Races(Some(g.races(Rule { about, ..Rule::default() }).await))
        }))
    }
    /// Reads what has a name: every street of the map at once, out of the roads' file, and places and houses from here outwards. Asked
    /// again from about the same place it does nothing, and from another it reads what is new there, and that first.
    pub fn name(&mut self, about: [f64; 2]) { if let Some(ix) = self.index.clone() { self.about(&ix.levels, about) } }
    fn about(&mut self, levels: &[Level], about: [f64; 2]) {
        if self.about.iter().any(|p| (p[0] - about[0]).hypot(p[1] - about[1]) < NEAR) { return }
        self.streets |= self.about.is_empty();
        self.about.push(about);
        let mut v = vec!["manifest.json".to_string()];
        for (i, l) in levels.iter().enumerate() {
            let far = |k: &(i32, i32)| ((f64::from(k.0) + 0.5) * l.side - about[0]).hypot((f64::from(k.1) + 0.5) * l.side - about[1]);
            let mut all: Vec<_> = l.there.iter().collect();
            all.sort_by(|a, b| far(a).total_cmp(&far(b)).then(a.cmp(b)));
            v.extend(all.into_iter().take(NAMED[i.min(1)]).map(|(x, y)| format!("{}/{x}_{y}.json", l.dir)))
        }
        v.retain(|f| !self.named.contains_key(f));
        self.named.extend(v.iter().map(|f| (f.clone(), 0)));
        v.reverse();
        self.unread.extend(v)
    }
    /// are there names still to come?
    pub fn reads(&self) -> bool { self.streets || self.naming > 0 || !self.names.is_empty() || !self.unread.is_empty() }
    fn spell(&mut self) {
        if self.streets {
            match self.graph.clone() {
                None => self.roads(),
                Some(g) => {
                    self.streets = false;
                    if let Some(g) = g { self.naming += 1; self.files.want(Work::new(None, move |_| async move { doing("names"); Made::Names(Ok(find::streets(&g).await)) }).first()) }
                }
            }
        }
        while self.naming < NAMING {
            let Some(file) = self.unread.pop() else { return };
            self.naming += 1;
            self.files.want(Work::new(Some(file.clone()), |b| async move { doing("names"); Made::Names(match b { Ok(b) => Ok(find::read(&b).await.unwrap_or_default()), Err(_) => Err(file) }) }))
        }
    }
    /// names came, or a file did not: it is asked for again after all the others, and not for ever
    fn spelt(&mut self, v: Result<Vec<Named>, String>) {
        self.naming -= 1;
        match v {
            Ok(v) => self.names.extend(v.chunks(500).map(<[Named]>::to_vec)),
            Err(f) => { let n = self.named.entry(f.clone()).or_default(); *n += 1; if *n < TRIES { self.unread.insert(0, f) } else { self.part = true } }
        }
    }
    /// asks for the roads of the whole map, once
    fn roads(&mut self) {
        if std::mem::replace(&mut self.reading, true) { return }
        self.files.want(Work::new(Some("roadgraph.bin".into()), |b| async move { doing("roads"); match b { Ok(b) => Made::Graph(Graph::read(&b).await.ok().map(Arc::new)), Err(_) => Made::Lost(ROADS) } }).first())
    }
    fn sought(&mut self) {
        let Some(a) = self.seek else { return };
        let Some(g) = self.graph.clone() else { return self.roads() };
        self.seek = None;
        self.files.want(Work::new(None, move |_| async move { doing("way"); Made::Way(a, look(g, a).await) }).first())
    }
    /// asks for what the map is made of
    fn begin(&mut self) {
        self.files.want(Work::new(Some("manifest.json".into()), |b| async move { doing("map"); match b { Ok(b) => Made::Index(Box::new(index::read(&b).await)), Err(e) => Made::Nothing(e) } }));
        if !std::mem::replace(&mut self.towns_asked, true) { self.files.want(Work::new(Some("places.json".into()), |b| async move { doing("map"); Made::Towns(b.ok().map(|b| towns_of(&b)).unwrap_or_default()) })) }
    }
    /// asks for what every picture of the map needs, and takes in what has come
    fn take(&mut self, g: &Gpu, s: &mut Scene, wait: bool) {
        if self.stage == Stage::New {
            self.files.want(Work::new(None, |_| async { doing("map"); Made::Shapes(shapes::make().await) }));
            self.begin();
            self.stage = Stage::Asked;
        }
        // (what a map is made of came to nothing: without it there is none, so it is asked for as long as somebody looks)
        if let Some(left) = self.anew { self.anew = left.checked_sub(1); if left == 0 { self.begin() } }
        for i in 0..TAKEN {
            let Some(m) = self.files.arrived(wait && i == 0 && self.waiting()) else { break };
            match m {
                Made::Towns(v) => self.towns = v,
                Made::Names(v) => self.spelt(v),
                Made::Races(r) => (self.races, self.racing) = (r, false),
                Made::Graph(g) => self.graph = Some(g),
                Made::Way(a, r) => { self.seeking = self.seek.is_some(); self.way = Some((a, r)) }
                Made::Shapes(v) => { s.chart.shapes(g, &v, shapes::SIZE); s.chart.clear(); if self.index.is_some() { self.stage = Stage::Ready } }
                Made::Nothing(e) => { self.anew = Some(AGAIN_AT[self.fails.min(AGAIN_AT.len() - 1)]); self.fails += 1; self.why = Some(e) }
                Made::Index(i) => match *i { Ok(i) => { self.why = None; self.index = Some(Arc::new(i)); if s.chart.ready() { self.stage = Stage::Ready } } Err(e) => self.why = Some(e) },
                Made::Left(k) => { self.asked.remove(&k); }
                Made::Lost(ROADS) => { self.roadless += 1; if self.roadless < TRIES { self.reading = false } else { self.graph = Some(None) } }
                Made::Lost(k) => { self.asked.remove(&k); self.miss(k) }
                Made::Cell(k, c) => {
                    self.asked.remove(&k);
                    self.lost.remove(&k);
                    if let Some(c) = c.as_ref().filter(|_| k >> 56 != BROAD) { self.names.push(find::written(c)) }
                    let held = c.map(|mut c| { let sheet = std::mem::take(&mut c.sheet); if sheet_there(&sheet) { s.chart.put(g, k, &sheet) } Held { cell: *c, used: self.turn } });
                    self.held.insert(k, held);
                }
            }
        }
    }
    /// it did not come: another time, or never
    fn miss(&mut self, k: u64) {
        let n = self.lost.get(&k).map_or(0, |l| l.0);
        match AGAIN_AT.get(n) { Some(wait) => { self.lost.insert(k, (n + 1, self.turn + wait)); } None => { self.lost.remove(&k); self.held.insert(k, None); } }
    }
    /// is it to be asked for: it is not here, not on its way, and did not fail just now
    fn free(&self, k: u64) -> bool { !self.held.contains_key(&k) && !self.asked.contains_key(&k) && self.lost.get(&k).is_none_or(|l| l.1 <= self.turn) }
    /// Asks for one, unless it is here, on its way, or went wrong a moment ago.
    fn ask<F: std::future::Future<Output = Result<Option<Cell>, String>> + Send + 'static>(&mut self, id: u64, file: Option<String>, off: f64, make: impl FnOnce(Vec<u8>) -> F + Send + 'static) {
        if !self.free(id) { return }
        let gone = Arc::new(AtomicBool::new(false));
        self.asked.insert(id, gone.clone());
        let (g, named) = (gone.clone(), file.is_some());
        self.files.want(Work::new(file, move |b| async move {
            doing("map");
            // (whoever is told it was left has no bytes for it, and it may be wanted again by now)
            if g.load(Relaxed) || named && b.as_ref().is_ok_and(Vec::is_empty) { return Made::Left(id) }
            match b { Ok(b) => make(b).await.map_or(Made::Lost(id), |c| Made::Cell(id, c.map(Box::new))), Err(_) => Made::Lost(id) }
        }).off(off).unless(move || gone.load(Relaxed)))
    }
    /// one of a size of squares, which has a file of its own
    fn fetch(&mut self, l: &Level, id: u64, (x, y): (i32, i32), off: f64) {
        let (coarse, b) = (l.coarse, of(l.side, x, y));
        self.ask(id, Some(format!("{}/{x}_{y}.json", l.dir)), off, move |bytes| async move { Ok(Some(build(&read(&bytes).await?, b, coarse).await)) })
    }
    /// What there is to draw for this picture, in the order it is drawn in, and how far each is from what is looked at.
    /// `wait`: somebody who waits for one more piece that is on its way.
    pub fn sync(&mut self, g: &Gpu, s: &mut Scene, lens: &Lens, scale: f64, wait: bool) -> Vec<(u64, [f32; 2])> {
        self.take(g, s, wait);
        self.sought();
        self.spell();
        // (the chart alone would say yes to that of the map before this one)
        let Some(ix) = self.index.clone().filter(|_| self.stage == Stage::Ready) else { return vec![] };
        self.turn += 1;
        let l = lens;
        let b = l.sees();
        let most = (MOST * (l.w / l.h / 1.78).max(1.0)) as usize;
        let (level, want) = choose(&ix.levels, b, &|b| l.has(b), most);
        let mut want: Vec<(u64, [f64; 2])> = want.into_iter().map(|(x, y)| { let q = of(ix.levels[level].side, x, y); (key(level as u64, x, y), [(q[0] + q[2]) / 2.0, (q[1] + q[3]) / 2.0]) }).collect();
        let near = |p: [f64; 2]| (p[0] - l.x).hypot(p[1] - l.y);
        let mut base: Vec<(u64, (i32, i32), f64)> = ix.whole.keys().filter_map(|k| {
            let (id, q) = (key(WHOLE, k.0, k.1), of(ix.side, k.0, k.1));
            let q = match self.held.get(&id) { Some(None) => return None, Some(Some(h)) => h.cell.reach, None => q };
            meets(q, b).then(|| (id, *k, near([(q[0] + q[2]) / 2.0, (q[1] + q[3]) / 2.0])))
        }).collect();
        base.sort_by(|a, b| a.2.total_cmp(&b.2));
        want.sort_by(|a, b| near(a.1).total_cmp(&near(b.1)));
        self.bare = [base.first().map(|b| b.0), want.first().map(|w| w.0)].iter().flatten().any(|k| !self.held.contains_key(k));
        // What the next coarser size has of the same ground is small and soon here. It is asked for first, and lies under the wanted ones until they are all there.
        let wide: Vec<(u64, (i32, i32))> = if let Some(l) = ix.levels.get(level + 1) { across(l, b, &|b| lens.has(b), most).unwrap_or_default().into_iter().map(|k| (key(level as u64 + 1, k.0, k.1), k)).collect() } else if !base.is_empty() && ix.broad.is_some() { vec![(key(BROAD, 0, 0), (0, 0))] } else { vec![] };
        // what is out of sight makes room for what is in it
        let wet = ix.sea.want(b, scale);
        let now: HashSet<u64> = base.iter().map(|b| b.0).chain(want.iter().map(|w| w.0)).chain(wide.iter().map(|w| w.0)).chain(wet.iter().map(|i| key(SEA, *i as i32, 0))).collect();
        for (k, gone) in &self.asked { gone.store(!now.contains(k), Relaxed) }
        for (id, k) in &wide {
            if let (BROAD, Some((b, items))) = (*id >> 56, &ix.broad) { let (b, items) = (*b, items.clone()); self.ask(*id, None, 0.0, move |_| async move { Ok(Some(build(&items, b, true).await)) }) }
            else if let Some(l) = ix.levels.get(level + 1) { self.fetch(l, *id, *k, 0.0) }
        }
        for (id, k, _) in &base {
            if self.asked.len() >= ASKED { break }
            let (items, b) = (ix.whole[k].clone(), of(ix.side, k.0, k.1));
            self.ask(*id, None, 1e6, move |_| async move { Ok(Some(build(&items, b, false).await)) })
        }
        for (id, mid) in &want {
            if self.asked.len() >= ASKED { break }
            let l = &ix.levels[level];
            self.fetch(l, *id, ((mid[0] / l.side).floor() as i32, (mid[1] / l.side).floor() as i32), 1e6)
        }
        self.sought_for = (level, base.iter().filter(|b| !ix.whole.is_empty() && b.0 >> 56 == WHOLE).map(|b| { let q = of(ix.side, b.1.0, b.1.1); (b.0, [(q[0] + q[2]) / 2.0, (q[1] + q[3]) / 2.0]) }).chain(want.iter().copied()).collect());
        let bare = base.iter().map(|b| &b.0).chain(want.iter().map(|w| &w.0)).any(|k| !self.held.contains_key(k));
        // (it is kept for as long as it could be of use)
        for (k, _) in &wide { if let Some(Some(h)) = self.held.get_mut(k) { h.used = self.turn } }
        let mut list: Vec<u64> = wide.iter().filter(|_| bare).map(|w| w.0).chain(base.iter().map(|b| b.0)).collect();
        // (the last ones may be of the size that lies under them already)
        let last: Vec<u64> = Self::over(&self.held, &mut self.shown, want.iter().map(|w| w.0).collect()).into_iter().filter(|k| !list.contains(k)).collect();
        list.extend(last);
        // last, so that it lies over the woods and lawns that reach into it, and under everything built
        for i in &wet {
            let id = key(SEA, *i as i32, 0);
            if self.asked.keys().filter(|k| **k >> 56 == SEA).count() >= 3 { break }
            let (at, i) = (ix.clone(), *i);
            self.ask(id, Some(ix.sea.file(i)), 1e6, move |b| async move { Ok(sea::build(&b, &at.sea.tiles[i], at.anchor, at.bbox).await.ok()) })
        }
        list.extend(Self::over(&self.held, &mut self.wet, wet.into_iter().map(|i| key(SEA, i as i32, 0)).collect()));
        let mut out = vec![];
        for k in list {
            let Some(Some(h)) = self.held.get_mut(&k) else { continue };
            h.used = self.turn;
            if meets(h.cell.reach, b) { out.push((k, [(h.cell.mid[0] - l.x) as f32, (h.cell.mid[1] - l.y) as f32])) }
        }
        self.trim(s);
        self.drawn = out.iter().map(|o| o.0).collect();
        out
    }
    /// for whoever asks how things stand: the size of the squares in the last picture (0: the finest), how many of them the map has there, how many of those are not here, and for how many of these nothing else is drawn either
    pub fn lacks(&self) -> [usize; 4] {
        let held = |k: &u64| self.held.contains_key(k);
        let over = |p: [f64; 2]| self.drawn.iter().filter(|k| **k >> 56 < WHOLE).filter_map(|k| self.held.get(k)?.as_ref()).any(|h| inside(h.cell.own, p));
        let (level, all) = &self.sought_for;
        let none: Vec<_> = all.iter().filter(|w| !held(&w.0)).collect();
        [*level, all.len(), none.len(), none.iter().filter(|w| !over(w.1)).count()]
    }
    /// what is drawn of the wanted ones: they alone once all of them are there, else the last ones too, under them
    fn over(held: &HashMap<u64, Option<Held>>, shown: &mut Vec<u64>, want: Vec<u64>) -> Vec<u64> {
        if want.iter().all(|k| held.contains_key(k)) { shown.clone_from(&want); return want }
        let mut v: Vec<u64> = shown.iter().filter(|k| !want.contains(k)).copied().collect();
        v.extend(want);
        v
    }
    fn trim(&mut self, s: &mut Scene) {
        for (sea, keep) in [(false, KEEP), (true, KEEP_SEA)] {
            let mut v: Vec<(u64, u64)> = self.held.iter().filter(|(k, _)| !matches!(**k >> 56, WHOLE | BROAD) && (**k >> 56 == SEA) == sea).filter_map(|(k, h)| Some((h.as_ref()?.used, *k))).collect();
            if v.len() <= keep { continue }
            v.sort_unstable();
            for (used, k) in &v[..v.len() - keep] { if *used < self.turn { self.held.remove(k); s.chart.drop(*k) } }
        }
    }
    /// every name there is on the squares that are drawn now
    pub fn labels(&self) -> Vec<Arc<str>> { self.held.values().flatten().filter(|h| h.used == self.turn).flat_map(|h| h.cell.names.iter().map(|n| n.text.clone()).chain(h.cell.places.iter().filter_map(|p| p.name.clone()))).collect() }
    /// what is written on the squares that were given back
    pub fn written(&self, list: &[(u64, [f32; 2])]) -> Vec<(&[Name], &[Place])> { list.iter().filter_map(|(k, _)| self.held.get(k)?.as_ref()).map(|h| (&h.cell.names[..], &h.cell.places[..])).collect() }
}
fn sheet_there(s: &Sheet) -> bool { !(s.fills.i.is_empty() && s.blocks.i.is_empty() && s.under.i.is_empty() && s.roads.i.is_empty() && s.decks.i.is_empty()) }

#[cfg(test)]
mod tests {
    use super::*;
    fn nobody() -> Squares { Squares::new(Box::new(piedmont_engine::files::Nobody)) }
    #[test]
    fn names_are_read_round_everybody_who_looks_for_one() {
        let there = (-60..60).flat_map(|x| (-3..3).map(move |y| (x, y))).collect();
        let mut s = nobody();
        s.name([0.0; 2]);
        assert!(!s.reads());
        let l = [Level { dir: "a".into(), side: 1000.0, there, coarse: false }];
        s.about(&l, [500.0, 500.0]);
        // (from the nearest outwards, the manifest before all)
        let first = s.unread.clone();
        assert!(s.streets && first.len() == 41 && first[40] == "manifest.json" && first[39] == "a/0_0.json", "{first:?}");
        s.about(&l, [900.0, 500.0]);
        assert_eq!(s.unread, first);
        // another place, far away: its own squares first, and what the first is waiting for after them
        s.about(&l, [40_500.0, 500.0]);
        assert!(s.unread.len() == 81 && s.unread[80] == "a/40_0.json" && s.unread[..41] == first[..]);
        // each of them again: nothing. Between places that are near each other no file is read twice
        s.about(&l, [500.0, 500.0]);
        s.about(&l, [40_500.0, 500.0]);
        assert_eq!(s.unread.len(), 81);
        s.about(&l, [3500.0, 500.0]);
        assert!(s.unread.len() > 81 && s.unread.len() < 121 && s.unread.iter().collect::<HashSet<_>>().len() == s.unread.len());
    }
    #[test]
    fn names_that_did_not_come_are_asked_for_again_and_not_for_ever() {
        let mut s = nobody();
        s.unread = vec!["b".into()];
        for n in 1..=TRIES {
            s.naming = 1;
            s.spelt(Err("a".into()));
            // (after all the others)
            assert_eq!(s.unread, if n < TRIES { vec!["a", "b"] } else { vec!["b"] });
            assert_eq!(s.part, n == TRIES);
            s.unread.retain(|f| f != "a");
        }
    }
    #[test]
    fn a_square_that_did_not_come_is_asked_for_again_and_not_for_ever() {
        let mut s = Squares::new(Box::new(piedmont_engine::files::Nobody));
        let k = key(0, 3, 4);
        assert!(s.free(k));
        for wait in AGAIN_AT {
            s.miss(k);
            s.turn += wait - 1;
            assert!(!s.free(k) && !s.held.contains_key(&k));
            s.turn += 1;
            assert!(s.free(k));
        }
        // (then it is empty, so that nothing waits for it)
        s.miss(k);
        assert!(!s.free(k) && s.held.contains_key(&k) && s.lost.is_empty());
    }
    #[test]
    fn the_finest_squares_that_are_few_enough() {
        let level = |side: f64, n: i32| Level { dir: String::new(), side, there: (-n..n).flat_map(|x| (-n..n).map(move |y| (x, y))).collect(), coarse: side > 1000.0 };
        let l = [level(1000.0, 20), level(8000.0, 3), level(64_000.0, 1)];
        let at = |half: f64| { let (i, v) = choose(&l, [-half, -half, half, half], &|_| true, 42); (i, v.len()) };
        assert_eq!((at(900.0), at(2900.0), at(9000.0)), ((0, 4), (0, 36), (1, 16)));
        // far outside there is nothing, and it takes no time to say so; and the last size is taken however many there are
        assert_eq!(choose(&l, [9e8, 9e8, 9.1e8, 9.1e8], &|_| true, 42).1.len(), 0);
        assert_eq!(choose(&l[..1], [-3e4, -3e4, 3e4, 3e4], &|_| true, 42).1.len(), 1600);
        assert_ne!(key(0, -1, 0), key(0, 0, -1));
        assert_ne!(key(0, 5, 5), key(1, 5, 5));
    }
    #[test]
    fn what_is_out_of_sight_makes_room_and_what_failed_is_asked_for_again() {
        use piedmont_engine::hand::{Fetched, Post};
        use std::{cell::RefCell, rc::Rc};
        let post = Rc::new(RefCell::new(Post::default()));
        post.borrow_mut().until = 1.0;
        let mut s = Squares::new(Box::new(Fetched::new(post.clone(), || 0.0, false).within(250.0)));
        let l = Level { dir: "vt/0".into(), side: 1000.0, there: HashSet::new(), coarse: false };
        for x in 0..3 { s.fetch(&l, key(0, x, 0), (x, 0), 1e6) }
        s.fetch(&l, key(1, 0, 0), (9, 9), 0.0);
        // the coarse one goes first, though it was asked for last
        let sent = post.borrow_mut().wanted();
        assert!(sent.lines().next().unwrap().ends_with("vt/0/9_9.json") && sent.lines().count() == 4, "{sent}");
        s.asked[&key(0, 1, 0)].store(true, Relaxed);
        let id = |name: &str| sent.lines().find(|l| l.ends_with(name)).unwrap().split(' ').next().unwrap().parse().unwrap();
        post.borrow_mut().arrived(id("/0_0.json"), Err("no network".into()));
        post.borrow_mut().arrived(id("/2_0.json"), Ok(b"{\"branches\": []}".to_vec()));
        let mut got = vec![];
        while let Some(m) = s.files.arrived(false) { got.push(match m { Made::Left(k) => ("left", k), Made::Lost(k) => ("failed", k), Made::Cell(k, Some(_)) => ("made", k), _ => ("?", 0) }) }
        got.sort_unstable();
        assert_eq!(got, [("failed", key(0, 0, 0)), ("left", key(0, 1, 0)), ("made", key(0, 2, 0))]);
        // one that went wrong rests for a while
        s.asked.clear();
        s.lost.insert(key(0, 0, 0), (1, 60));
        s.fetch(&l, key(0, 0, 0), (0, 0), 1e6);
        assert!(s.asked.is_empty());
        s.turn = 60;
        s.fetch(&l, key(0, 0, 0), (0, 0), 1e6);
        assert_eq!(s.asked.len(), 1);
    }
    #[test]
    fn a_place_is_named_by_the_city_and_the_state() {
        let towns = towns_of(br#"{"towns":[{"name":"Washington","state":"DC","rank":5,"at":[0.0,0.0]},{"name":"Arlington","state":"VA","rank":5,"at":[-4000.0,-2000.0]},{"name":"Capitol Hill","state":"DC","rank":2,"at":[3000.0,-2000.0]}]}"#);
        assert_eq!(town_at(&towns, [200.0, -100.0]).as_deref(), Some("Washington, DC"));
        assert_eq!(town_at(&towns, [-4200.0, -1800.0]).as_deref(), Some("Arlington, VA"));
        assert_eq!(town_at(&towns, [80_000.0, 0.0]), None);
        assert!(towns_of(b"not json").is_empty());
    }
}
