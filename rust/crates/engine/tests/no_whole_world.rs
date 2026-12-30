//! Nothing may grow with the size of the world (docs/dev/world-format.md): the same few kilometres are opened and driven
//! in a small made-up world and in one a hundred times as large, and what was asked for, held and looked at is compared.
//! What still grows is in `GROWS` with its size. Those numbers only ever go down, and at last there are none.
use piedmont_engine::{files::{work, Files, Work}, held::{held, most, Counted}, route::{look, rule::Rule, Ask, Graph}, site::{Beside, Ground, Site}};
use std::{cell::RefCell, collections::{BTreeMap, VecDeque}, fmt::Write, future::Future, path::Path, rc::Rc, sync::Arc};
#[global_allocator]
static ALL: Counted = Counted;

/// What grows today, and by how many bytes for each more tile of the finest level, bridge or stretch of road. More fails;
/// and so does much less, so that whoever makes one smaller writes it down here, and nobody can take it back unseen.
const GROWS: &[(&str, f64)] = &[
    ("manifest.json: held once it is read, a tile", 267.5),
    ("manifest.json: held while it is read, a tile", 2533.0),
    ("outer/index.json: held once it is read, a tile", 153.0),
    ("bridges.json: held once it is read, a bridge", 1684.0),
    ("roadgraph.bin: held once it is read, a stretch", 67.5),
    ("roadgraph.bin: held to find a way of a few streets, a stretch", 26.0),
];
/// Files that are asked for by a name of their own, and not by a tile's: each is one for a whole map. Another one needs a
/// reason, and room in the root of the world's index.
const NAMED: &[(&str, &str)] = &[
    ("manifest.json", "the index of a map as it was baked until now: GROWS"),
    ("bridges.json", "GROWS"),
    ("outer/index.json", "GROWS"),
    ("joint/around.json", "the maps that touch this one, and the numbers of their tiles; to be the blocks of the index"),
    ("roadgraph.bin", "GROWS; it is also read for races, without anybody asking for a way"),
    ("courses.json", "what somebody put on the map by hand; to be by place"),
    ("stunts.json", "the same"),
    ("points.json", "the same"),
    ("zones.json", "the same"),
    ("logos.json", "the shops of a whole map that have a logo; to be in the tiles"),
    ("greenness.json", "some hundred bytes, one place for all of a map; to be by place"),
    ("nightsky.json", "the same"),
    ("index.json", "the names of all files, and the list of maps; to be the blocks of the index"),
];

type Log = Rc<RefCell<BTreeMap<String, usize>>>;
/// a world from memory that writes down what is asked for; ground is not there, for it is the same in both
struct Told { log: Log, made: VecDeque<Ground>, square: Arc<str> }
impl Files<Ground> for Told {
    fn want(&mut self, w: Work<Ground>) {
        let b = match &w.name { None => Ok(vec![]), Some(n) if n.starts_with("vt/") => Ok(self.square.as_bytes().to_vec()), Some(n) => Err(format!("no {n}")) };
        if let Some(n) = &w.name { *self.log.borrow_mut().entry(n.clone()).or_default() += b.as_ref().map_or(0, Vec::len) }
        self.made.push_back(w.make(b).finish())
    }
    fn arrived(&mut self, _: bool) -> Option<Ground> { self.made.pop_front() }
}
/// (the corner of a tile of level 10, and `n` a multiple of 32: no coarser tile hangs out over the edge of the world, where it would be ground to go on over)
const MID: (u32, u32) = (9408, 4640);
/// an index of `n` by `n` of the finest tiles and all over them, and as many squares
fn index(n: u32) -> String {
    let b = piedmont_core::geo::tile_bounds(14, MID.0, MID.1);
    let mut t = format!("{{\"slug\":\"x\",\"bbox\":[-1000,-1000,1000,1000],\"frame\":{{\"anchor\":{{\"lon\":{},\"lat\":{},\"h\":0}}}},\"layers\":{{\"pyramid\":{{\"dir\":\"pyr\",\"zmax\":14,\"zmin\":10,\"texture\":\"jpg\",\"list\":[", (b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0);
    for z in 10..=14 { let up = 14 - z; for x in (MID.0 - n / 2) >> up..(MID.0 + n / 2) >> up { for y in (MID.1 - n / 2) >> up..(MID.1 + n / 2) >> up { write!(t, "{{\"z\":{z},\"x\":{x},\"y\":{y},\"dem\":{{\"zmin\":29.5,\"zscale\":0.01}},\"naip\":true}},").unwrap() } } }
    t.pop();
    t.push_str("]}},\"vt\":{\"size_m\":1000,\"dir\":\"vt/0\",\"cells\":[");
    let h = n as i32 / 2;
    for x in -h..h { for y in -h..h { write!(t, "{{\"x\":{x},\"y\":{y}}},").unwrap() } }
    t.pop();
    t.push_str("]}}");
    // (no longer than it is, for its room is counted)
    t.into_boxed_str().into_string()
}
fn tiles(n: u32) -> f64 { f64::from(n).powi(2) }
/// what a drive asks for, the most that it looks at for one picture and the least time one took, s; the bytes held after opening and at the most
struct Went { asked: BTreeMap<String, usize>, looked: f64, quick: f64, more: f64, kept: u64, peak: u64 }
fn drive(n: u32) -> Went {
    let (text, log, square) = (index(n), Log::default(), r#"{"branches": [{"id": "r1", "highway": "residential", "coords": [[0, 0, 1], [90, 0, 1]]}]}"#);
    let long = text.len();
    let was = held();
    most();
    let mut s = Site::read(text, Beside::default(), Box::new(Told { log: log.clone(), made: VecDeque::new(), square: square.into() })).unwrap();
    let peak = most() - was;
    // (whoever draws the map of the map takes it)
    s.manifest.take();
    let kept = (held() + long as u64) - was;
    s.settle(0.0, 0.0);
    let (begun, mut looked, mut quick) = (held(), 0f64, f64::MAX);
    for i in 0..300 {
        let (x, from, began) = (f64::from(i) * 10.0, work(), std::time::Instant::now());
        s.stream(x, 0.0);
        // what is asked of it all the time, near and far
        (s.land(x, 0.0), s.nothing(x, 0.0), s.near(x, 0.0), s.there(x, 0.0, 900.0), s.ahead(x, 0.0, [1.0, 0.0], 300.0).count(), s.off(x, 0.0, 100.0).count(), s.nothing(9e8, 9e8));
        quick = quick.min(began.elapsed().as_secs_f64());
        looked = looked.max((work() - from) * 1000.0);
    }
    assert!(!s.network.is_empty());
    let asked = log.borrow().clone();
    Went { asked, looked, quick, more: held() as f64 - begun as f64, kept, peak }
}

/// a grid of `n` by `n` streets a hundred metres apart, as the bake writes it
fn streets(n: u32) -> Vec<u8> {
    let node = |x: u32, y: u32| x * (n + 1) + y;
    let e: Vec<(u32, u32)> = (0..=n).flat_map(|x| (0..=n).flat_map(move |y| [(x < n).then(|| (node(x, y), node(x + 1, y))), (y < n).then(|| (node(x, y), node(x, y + 1)))])).flatten().collect();
    let (nodes, half) = ((n + 1) * (n + 1), i64::from(n / 2));
    let whole = |v: &mut dyn Iterator<Item = u32>| v.flat_map(u32::to_le_bytes).collect::<Vec<u8>>();
    let at = |i: u32, along: bool| ((i64::from(if along { i / (n + 1) } else { i % (n + 1) }) - half) * 1000) as u32;
    let (nil, one) = (|k: usize| vec![0u8; k], |k: usize, v: u8| vec![v; k]);
    let m = e.len();
    let t: Vec<(&str, u32, Vec<u8>)> = vec![
        ("node_x", 4, whole(&mut (0..nodes).map(|i| at(i, true)))), ("node_y", 4, whole(&mut (0..nodes).map(|i| at(i, false)))), ("node_z", 4, nil(nodes as usize * 4)), ("node_piece", 3, nil(nodes as usize * 4)), ("node_main", 1, one(nodes as usize, 3)),
        ("edge_from", 3, whole(&mut e.iter().map(|e| e.0))), ("edge_to", 3, whole(&mut e.iter().map(|e| e.1))), ("edge_len", 5, e.iter().flat_map(|_| 100f32.to_le_bytes()).collect()), ("edge_oneway", 1, nil(m)), ("edge_class", 1, nil(m)), ("edge_kmh", 1, one(m, 50)), ("edge_flags", 1, nil(m)), ("edge_name", 3, nil(m * 4)), ("edge_ref", 3, nil(m * 4)), ("edge_pts", 3, nil(m * 4 + 4)),
        ("point_x", 4, vec![]), ("point_y", 4, vec![]), ("point_z", 4, vec![]), ("text", 1, vec![]), ("text_at", 3, nil(8)), ("class_name", 3, nil(4)), ("turn_from", 3, vec![]), ("turn_to", 3, vec![]),
    ];
    let (mut dir, mut body) = (vec![], vec![]);
    for (name, kind, b) in &t {
        let from = 16 + 28 * t.len() + body.len();
        let mut k = name.as_bytes().to_vec();
        k.resize(16, 0);
        dir.extend(k);
        for v in [*kind, from as u32, (b.len() / if *kind <= 2 { 1 } else { 4 }) as u32] { dir.extend(v.to_le_bytes()) }
        body.extend(b);
        body.resize(body.len().next_multiple_of(4), 0);
    }
    let mut f = b"PMRG".to_vec();
    for v in [1, t.len() as u32, (16 + dir.len() + body.len()) as u32] { f.extend(v.to_le_bytes()) }
    [f, dir, body].concat().into_boxed_slice().into_vec()
}
fn now<T: Send + 'static>(f: impl Future<Output = T> + Send + 'static) -> T { Work::new(None, move |_| f).make(Ok(vec![])).finish() }
/// stretches, what the graph holds, the most a short way takes, what the races look at
fn roads(n: u32) -> [f64; 4] {
    let b = streets(n);
    let (long, was) = (b.len(), held());
    let g = Arc::new(now(async move { Graph::read(&b).await.unwrap() }));
    let kept = held() + long as u64 - was;
    most();
    let (before, r) = (held(), g.clone());
    let way = now(async move { look(Some(r), Ask { from: [10.0, 0.0, 0.0], yaw: 0.0, to: [390.0, 300.0], again: false }).await }).unwrap();
    assert!((way.s.last().unwrap() - 680.0).abs() < 1.0, "{way:?}");
    let (peak, from, r) = (most() - before, work(), g.clone());
    let races = now(async move { r.races(Rule { far: 1500.0, ..Rule::default() }).await });
    assert!(races["courses"].as_array().is_some());
    [g.size().1 as f64, kept as f64, peak as f64, (work() - from) * 1000.0]
}

/// one test at a time: the memory is counted for the whole program
static ALONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
#[test]
fn a_world_a_hundred_times_as_large_costs_no_more() {
    let _alone = ALONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut got: BTreeMap<&str, f64> = BTreeMap::new();
    let (few, many) = (32, 320);
    let (a, b) = (drive(few), drive(many));
    // what is near is the same, and so must be what it costs
    assert!(a.asked.keys().filter(|k| k.starts_with("vt/")).count() > 20, "{:?}", a.asked);
    let other: Vec<_> = a.asked.iter().filter(|(k, v)| b.asked.get(*k) != Some(v)).chain(b.asked.iter().filter(|(k, v)| a.asked.get(*k) != Some(v))).collect();
    assert!(other.is_empty(), "a larger world was asked for something else: {other:?}");
    assert!(b.looked <= a.looked * 1.05, "a picture looks at {} things in a large world, and at {} in a small one", b.looked, a.looked);
    // (who goes through a list and does not say so is seen by the clock: the quickest of three hundred, for the machine may be busy)
    println!("a picture takes {:.3} ms in a small world and {:.3} in a large one", a.quick * 1e3, b.quick * 1e3);
    assert!(b.quick <= a.quick * 4.0 + 2e-5, "a picture takes {} s in a large world, and {} in a small one", b.quick, a.quick);
    assert!(b.more <= a.more + a.more.abs() * 0.05 + 20_000.0, "a drive leaves {} bytes behind in a large world, and {} in a small one", b.more, a.more);
    let each = |b: f64, a: f64| (b - a) / (tiles(many) - tiles(few));
    got.insert(GROWS[0].0, each(b.kept as f64, a.kept as f64));
    got.insert(GROWS[1].0, each(b.peak as f64, a.peak as f64));
    // the ground past the map, and the bridges, which `Site::read` is handed beside its manifest
    let beside = |n: u32, outer: bool| {
        let (one, list) = (index(4), (0..n).map(|i| if outer { format!("{{\"z\":13,\"x\":{},\"y\":{},\"dem\":{{\"zmin\":29.5,\"zscale\":0.01}},\"naip\":true}}", i % 100, i / 100) } else { format!("{{\"id\":\"b{i}\",\"road\":\"r{i}\",\"on\":\"road\",\"s\":[10,60],\"high\":6,\"lift\":[[10,0],[60,1]],\"walk\":{{\"left\":1.5,\"right\":0}}}}") }).collect::<Vec<_>>().join(","));
        let t = if outer { format!("{{\"scheme\":\"geo-quadtree\",\"format\":\"pack-1\",\"dir\":\"outer\",\"texture\":\"jpg\",\"list\":[{list}]}}") } else { format!("{{\"version\":1,\"bridges\":[{list}]}}") };
        drop(list);
        let was = held();
        let mut s = Site::read(one, if outer { Beside { outer: Some(&t), bridges: None } } else { Beside { bridges: Some(&t), outer: None } }, Box::new(piedmont_engine::files::Nobody)).unwrap();
        let text = s.manifest.take().map_or(0, |m| m.len());
        (held() + text as u64) as f64 - was as f64
    };
    for (k, outer) in [(2, true), (3, false)] { got.insert(GROWS[k].0, (beside(9000, outer) - beside(1000, outer)) / 8000.0); }
    let (a, b) = (roads(30), roads(300));
    // (what lies on the edge of the squares it looks in may differ a little)
    assert!(b[3] <= a[3] * 1.3, "races look at {} stretches in a large world, and at {} in a small one", b[3], a[3]);
    for (k, i) in [(4, 1), (5, 2)] { got.insert(GROWS[k].0, (b[i] - a[i]) / (b[0] - a[0])); }
    for (k, v) in &got { println!("{k}: {v:.1}") }
    let bad: Vec<String> = GROWS.iter().filter_map(|(k, most)| { let v = got[k]; if v > most * 1.02 + 0.5 { Some(format!("{k} was {most} bytes and is {v:.1}: something new is there for a whole world")) } else if v < most * 0.9 - 0.5 { Some(format!("{k} was {most} bytes and is {v:.1}: write the smaller number down in GROWS")) } else { None } }).collect();
    assert!(bad.is_empty(), "{bad:#?}");
}

/// what is written between quotes in a file's code, without its tests
fn said(text: &str, quote: char) -> Vec<String> { text.split("#[cfg(test)]").next().unwrap().lines().filter(|l| !l.trim_start().starts_with("//")).flat_map(|l| l.split(quote).skip(1).step_by(2).map(String::from).collect::<Vec<_>>()).collect() }
#[test]
fn no_other_file_is_one_for_a_whole_map() {
    let _alone = ALONE.lock().unwrap_or_else(|e| e.into_inner());
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut all = vec![];
    for (c, q) in [("engine", '"'), ("view", '"'), ("os", '"'), ("web", '"'), ("app", '"'), ("rays", '"'), ("render", '"'), ("sound", '"')] {
        let mut open = vec![root.join("crates").join(c).join("src")];
        while let Some(d) = open.pop() { for f in std::fs::read_dir(&d).unwrap().flatten().map(|f| f.path()) { if f.is_dir() { open.push(f) } else if f.extension().is_some_and(|e| e == "rs") { let t = std::fs::read_to_string(&f).unwrap(); all.extend(said(&t, q).into_iter().map(|s| (f.display().to_string(), s))) } } }
    }
    let page = root.join("web/main.ts");
    all.extend(said(&std::fs::read_to_string(&page).unwrap(), '\'').into_iter().map(|s| ("web/main.ts".to_string(), s)));
    // (built into the game, the player's own, or a part of a file)
    const OURS: &[&str] = &["profiles.json", "schema.json", "settings.json", "bank.json", "games.json", "maps.json", "figures.bin", "milkyway.bin", "stars.bin", "icons.txt", "slots.txt", "edge.bin", ".json"];
    let map = |s: &str| [".json", ".bin", ".ktx2", ".webp", ".csv", ".txt"].iter().any(|e| s.ends_with(e)) && !s.contains('{') && !s.contains(' ') && !OURS.iter().any(|o| s.ends_with(o) && (o.len() > 5 || s == *o));
    let new: Vec<_> = all.iter().filter(|(_, s)| map(s) && !NAMED.iter().any(|n| s == n.0 || s.strip_prefix("web/") == Some(n.0))).collect();
    assert!(new.is_empty(), "files for a whole map that are not in NAMED: {new:#?}");
    let gone: Vec<_> = NAMED.iter().filter(|n| !all.iter().any(|a| a.1 == n.0)).collect();
    assert!(gone.is_empty(), "nobody asks for these any more, take them out of NAMED: {gone:?}");
    // the big map and the search for a place read the manifest at most once between them, and only where the ground's copy is gone
    assert_eq!(all.iter().filter(|a| a.0.contains("/view/") && a.1 == "manifest.json").count(), 1);
    // the page and the desktop begin with the same files
    for f in ["manifest.json", "bridges.json", "outer/index.json", "courses.json", "stunts.json"] { assert!(all.iter().any(|a| a.0 == "web/main.ts" && a.1 == f), "the page does not ask for {f}") }
}
