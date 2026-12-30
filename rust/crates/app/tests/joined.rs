//! From one baked map into the next without a stop: every road that crosses from one into another where they touch goes on
//! there, on ground that does not step, and a car is driven over. `PIEDMONT_MAP` is a map with a web/joint of its own
//! (`python -m piedmont_bake joint`), and beside it are the maps that touch it.
use piedmont::{engine::{plan::Road, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress, Words};
use std::{collections::{BTreeMap, BTreeSet}, path::PathBuf, sync::Arc};

const DT: f64 = 1.0 / 60.0;
type P = [f64; 2];
fn map() -> String { std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/scratch/stream/sites/crofton-md".into()) }
fn number(name: &str, or: f64) -> f64 { std::env::var(name).ok().and_then(|s| s.parse().ok()).unwrap_or(or) }
fn far(a: P, b: P) -> f64 { (a[0] - b[0]).hypot(a[1] - b[1]) }

fn open(traffic: usize) -> (Game, Place) {
    let (site, files) = piedmont_os::map(&Place::find(&map(), None).unwrap()).unwrap();
    let mut g = Game::new(Start { traffic, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    (g, files)
}
/// Places along every border between two of the maps, metres east and south, some 300 m apart, and the names of the maps by their numbers.
fn borders(g: &mut Game) -> (Vec<P>, Vec<String>) {
    let dir = PathBuf::from(map()).join("web/joint/around.json");
    let j: serde_json::Value = serde_json::from_slice(&std::fs::read(&dir).unwrap_or_else(|e| panic!("{}: {e}", dir.display()))).unwrap();
    let s = g.world.site.as_mut().unwrap();
    let (z, a) = (s.finest(), s.anchor);
    let side = 180.0 / f64::from(1u32 << z);
    let at = |x: f64, y: f64| { let p = a.to_local(x * side - 180.0, 90.0 - y * side, 0.0); [p[0], -p[1]] };
    let mut keys = BTreeSet::new();
    let mut names = vec![s.name.clone()];
    for m in j["maps"].as_array().unwrap() {
        names.push(m["slug"].as_str().unwrap().into());
        for k in m["tiles"][z.to_string()].as_array().unwrap() { keys.insert((k[0].as_u64().unwrap() as u32, k[1].as_u64().unwrap() as u32)); }
    }
    let mut out = vec![];
    for (x, y) in &keys { for (dx, dy) in [(0, 0), (1, 0)] { for i in 0..4 {
        // (its west side and its north one, and for the last of a row the other two)
        let t = (f64::from(i) + 0.5) / 4.0;
        for (p, n) in [([f64::from(*x + dx), f64::from(*y) + t], [0.004, 0.0]), ([f64::from(*x) + t, f64::from(*y + dx + dy)], [0.0, 0.004])] {
            let (q, r) = (at(p[0] - n[0], p[1] - n[1]), at(p[0] + n[0], p[1] + n[1]));
            if let (Some(a), Some(b)) = (s.map_of(q[0], q[1]), s.map_of(r[0], r[1])) { if a != b { out.push(at(p[0], p[1])) } }
        }
    } } }
    out.sort_by(|a, b| a[0].total_cmp(&b[0]).then(a[1].total_cmp(&b[1])));
    out.dedup_by(|a, b| far(*a, *b) < 1.0);
    (out, names)
}
/// a road that comes to the border, and what goes on there in the other map
#[derive(Clone)]
struct Cross { at: P, /** the way over */ way: P, maps: [i32; 2], roads: [Arc<Road>; 2], gap: f64, step: f64, bend: f64 }
/// an end of a road: where it is and the way out of it
fn ends(r: &Road) -> [(P, P); 2] {
    let of = |p: P, mut l: &mut dyn Iterator<Item = &P>| { let q = Iterator::find(&mut l, |q| far(p, **q) > 4.0).copied().unwrap_or(r.line[r.line.len() / 2]); let d = far(p, q).max(1e-6); (p, [(p[0] - q[0]) / d, (p[1] - q[1]) / d]) };
    let (a, b) = (r.line[0], r.line[r.line.len() - 1]);
    [of(a, &mut r.line.iter()), of(b, &mut r.line.iter().rev())]
}
/// All the roads that end at a border: those that go on, and the places where one does not.
fn crossings(g: &mut Game) -> (Vec<Cross>, Vec<(P, i32, i32, String)>, Vec<String>) {
    let (places, names) = borders(g);
    let (mut all, mut lone): (BTreeMap<(i64, i64), Cross>, BTreeMap<(i64, i64), (P, i32, i32, String)>) = Default::default();
    let key = |p: P| ((p[0] / 8.0).round() as i64, (p[1] / 8.0).round() as i64);
    for p in &places {
        let s = g.world.site.as_mut().unwrap();
        s.settle(p[0], p[1]);
        assert!(s.lacks().next().is_none(), "{:?}", s.lacks().collect::<Vec<_>>());
        let of = |p: P| s.map_of(p[0], p[1]);
        // (the ends of the pieces a border has cut: a metre on it is another map's)
        let cut: Vec<_> = s.roads.iter().filter(|r| r.line.len() > 1 && !r.round).flat_map(|r| ends(r).map(|e| (r, e))).filter_map(|(r, (at, out))| {
            let (own, next) = (of([at[0] - out[0] * 2.0, at[1] - out[1] * 2.0])?, of([at[0] + out[0] * 2.0, at[1] + out[1] * 2.0])?);
            (own != next && far(at, *p) < 400.0).then_some((r, at, out, own, next))
        }).collect();
        for (r, at, out, own, next) in &cut {
            let on = cut.iter().filter(|c| c.3 == *next && c.4 == *own && out[0] * c.2[0] + out[1] * c.2[1] < -0.5).min_by(|a, b| far(a.1, *at).total_cmp(&far(b.1, *at))).filter(|c| far(c.1, *at) < 6.0);
            match on {
                Some(c) => if own < next {
                    let high = |d: f64| s.ground(at[0] + out[0] * d, at[1] + out[1] * d).expect("ground beside a border");
                    // (what is more than the slope of the road there)
                    let slope = ((high(-1.0) - high(-3.0)) + (high(3.0) - high(1.0))) / 2.0;
                    let step = (-8..8).map(|i| (high(f64::from(i + 1) * 0.25) - high(f64::from(i) * 0.25) - slope / 8.0).abs()).fold(0.0, f64::max);
                    all.entry(key(*at)).or_insert(Cross { at: *at, way: *out, maps: [*own, *next], roads: [(*r).clone(), c.0.clone()], gap: far(c.1, *at), step, bend: (-(out[0] * c.2[0] + out[1] * c.2[1])).clamp(-1.0, 1.0).acos().to_degrees() });
                },
                None => { lone.entry(key(*at)).or_insert((*at, *own, *next, format!("{} ({:.1} m wide)", if r.name.is_empty() { "a way without a name" } else { "a road" }, r.half * 2.0))); }
            }
        }
    }
    (all.into_values().collect(), lone.into_values().collect(), names)
}
fn middle(mut v: Vec<f64>) -> [f64; 3] { v.sort_by(f64::total_cmp); if v.is_empty() { return [f64::NAN; 3] } [v[v.len() / 2], v[v.len() * 9 / 10], v[v.len() - 1]] }

#[test]
#[ignore = "needs baked maps that were joined (python -m piedmont_bake joint)"]
fn roads_go_on_in_the_next_map_and_a_car_drives_over() {
    let (mut g, _) = open(0);
    let (all, lone, names) = crossings(&mut g);
    let mut pairs: BTreeMap<[i32; 2], Vec<&Cross>> = BTreeMap::new();
    for c in &all { pairs.entry(c.maps).or_default().push(c) }
    for (m, v) in &pairs {
        let of = |f: fn(&Cross) -> f64| middle(v.iter().map(|c| f(c)).collect());
        let ends = lone.iter().filter(|l| [l.1.min(l.2), l.1.max(l.2)] == *m).count();
        println!("{} and {}: {} roads go over, {ends} end at the border; between their ends {:.2?} m, the ground steps {:.2?} m, they bend {:.1?} degrees (middle, 90 %, most)", names[m[0] as usize], names[m[1] as usize], v.len(), of(|c| c.gap), of(|c| c.step), of(|c| c.bend));
    }
    for l in lone.iter().take(30) { println!("    ends at the border: {} at {:.0?}, from {} to {}", l.3, l.0, names[l.1 as usize], names[l.2 as usize]) }
    assert!(!all.is_empty(), "no road goes over");
    // over the widest of each pair of maps, and back
    let mut bad = vec![];
    for (m, v) in &pairs {
        let mut v: Vec<&&Cross> = v.iter().filter(|c| c.roads.iter().all(|r| !r.link && long(r) > 60.0)).collect();
        v.sort_by(|a, b| b.roads[0].half.total_cmp(&a.roads[0].half));
        for c in v.into_iter().take(number("EACH", 3.0) as usize) { for back in [false, true] {
            let d = drive(&mut g, c, back, 15.0, &mut |_, _| ());
            println!("driven {} {} at {:.0?}, {:.1} m wide: {d:?}", names[m[usize::from(back)] as usize], names[m[usize::from(!back)] as usize], c.at, c.roads[0].half * 2.0);
            if !d.over || d.jump > 0.7 || d.under > 0.6 || d.fall > 1.5 || !d.said.is_empty() { bad.push(format!("{:.0?}, back: {back}: {d:?}", c.at)) }
        } }
    }
    let worst = all.iter().max_by(|a, b| a.step.total_cmp(&b.step)).unwrap();
    println!("the highest step {:.2} m at {:.0?}", worst.step, worst.at);
    assert!(bad.is_empty(), "{bad:#?}");
}
fn long(r: &Road) -> f64 { r.line.windows(2).map(|w| far(w[0], w[1])).sum() }
#[derive(Debug, Default)]
struct Driven { /** it came into the other map */ over: bool, went: f64, /** m in a picture at most */ jump: f64, /** m under and over the ground at most, near the border */ under: f64, fall: f64, /** m/s, the slowest near the border */ slow: f64, said: Vec<String> }
/// A car goes along a road from 60 m before the border to 60 m past it, or as far as `more` metres more on each side.
fn drive(g: &mut Game, c: &Cross, back: bool, fast: f64, each: &mut dyn FnMut(&mut Game, f64)) -> Driven {
    let run = number("RUN", 60.0);
    let way = if back { c.way.map(|v| -v) } else { c.way };
    let from = &c.roads[usize::from(back)];
    // where it begins: along the road it comes by
    let mut line = from.line.clone();
    if far(line[0], c.at) < far(line[line.len() - 1], c.at) { line.reverse() }
    let (mut at, mut left, mut d) = (line[line.len() - 1], run.min(long(from) - 5.0), way);
    for w in line.windows(2).rev() { let l = far(w[0], w[1]); if l < 1e-6 { continue } d = [(w[1][0] - w[0][0]) / l, (w[1][1] - w[0][1]) / l]; if l >= left { at = [w[1][0] - d[0] * left, w[1][1] - d[1] * left]; break } left -= l; at = w[0] }
    let lane = if from.two_way { from.half / 2.0 } else { 0.0 };
    let at = [at[0] - d[1] * lane, at[1] + d[0] * lane];
    g.world.site.as_mut().unwrap().settle(at[0], at[1]);
    let deck = g.world.site.as_ref().unwrap().level(at[0], at[1], 1e4);
    g.world.place(at[0], at[1], d[1].atan2(d[0]));
    if let Some(y) = deck { g.world.set_down([at[0], y, at[1]], d[1].atan2(d[0])) }
    for _ in 0..30 { g.frame(DT); }
    g.world.said.clear();
    let (own, next) = (c.maps[usize::from(back)], c.maps[usize::from(!back)]);
    let (mut out, mut was) = (Driven { slow: f64::INFINITY, ..Driven::default() }, g.world.here());
    let (mut past, mut t) = (0.0, 0.0);
    while t < 60.0 && past < run {
        g.world.cruise(fast, DT);
        g.frame(DT);
        t += DT;
        let p = g.world.here();
        let gone = far([p[0], p[2]], [was[0], was[2]]);
        out.went += gone;
        let s = g.world.site.as_ref().unwrap();
        let on = s.map_of(p[0], p[2]);
        if far([p[0], p[2]], c.at) < 40.0 {
            out.jump = out.jump.max(gone);
            let level = s.level(p[0], p[2], p[1] + 1.0).unwrap_or(f64::INFINITY);
            (out.under, out.fall) = (out.under.max(level - p[1]), out.fall.max(p[1] - level));
            out.slow = out.slow.min(g.world.car.as_ref().map_or(0.0, |c| c.state.speed.abs()));
        }
        if on == Some(next) { out.over = true }
        if out.over && on != Some(own) { past += gone }
        was = p;
        each(g, t);
    }
    out.said.clone_from(&g.world.said);
    out
}
/// `PIEDMONT_SHOTS`: a folder for the pictures; `FROM`, `TO`: the maps' names; `RUN`: metres before and after the border; `RATE`: pictures a second
#[test]
#[ignore = "needs baked maps that were joined, and a card, or VK_DRIVER_FILES with one of software"]
fn the_drive_over_the_border_as_pictures() {
    const SIZE: [u32; 2] = [960, 540];
    let out = PathBuf::from(std::env::var("PIEDMONT_SHOTS").expect("a folder for the pictures"));
    std::fs::create_dir_all(&out).unwrap();
    let (mut g, files) = open(number("TRAFFIC", 60.0) as usize);
    g.registry.now = piedmont_os::now;
    let (all, _, names) = crossings(&mut g);
    let name = |v: &str, or: &str| { let n = std::env::var(v).unwrap_or(or.into()); names.iter().position(|m| *m == n).unwrap_or_else(|| panic!("{n} is none of {names:?}")) as i32 };
    let (from, to) = (name("FROM", "crofton-md"), name("TO", "bowie-md"));
    let run = number("RUN", 60.0);
    let mut v: Vec<&Cross> = all.iter().filter(|c| (c.maps == [from, to] || c.maps == [to, from]) && c.roads.iter().all(|r| !r.link)).collect();
    // (the widest of those that are long enough on both sides)
    v.sort_by(|a, b| { let of = |c: &Cross| (c.roads.iter().all(|r| long(r) > run.min(400.0)), c.roads[0].half); let (a, b) = (of(a), of(b)); b.0.cmp(&a.0).then(b.1.total_cmp(&a.1)) });
    let c = (*v.first().expect("no road goes from one into the other")).clone();
    let gpu = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap().0;
    let mut scene = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[2].1.day, 1);
    let mut sun = Sun::of(SEASONS[2].1);
    let canvas = gpu.canvas(SIZE);
    let view = canvas.create_view(&Default::default());
    let (rate, mut next, mut n, mut rows) = (number("RATE", 12.0), 0.0, 0, vec![]);
    let d = drive(&mut g, &c, c.maps[0] != from, 15.0, &mut |g, t| {
        if t < next { return }
        next += 1.0 / rate;
        dress.up = g.world.height();
        dress.sync(&gpu, &mut scene, g.world.site.as_mut(), true);
        let p = g.world.here();
        let on = g.world.site.as_ref().unwrap().map_of(p[0], p[2]).map_or("no map", |m| names[m as usize].as_str());
        let lines = [format!("{on}   {:.0} m to the border", far([p[0], p[2]], c.at))];
        let words = Words { panel: &lines, ..Words::default() };
        for _ in 0..if n == 0 { 3 } else { 1 } { piedmont_view::draw(&gpu, &mut scene, &mut sun, &g.world, Some(&words), Some(1.0 / rate), &view, SIZE) }
        let copy = gpu.copy(&canvas, |_| ());
        gpu::finish(&gpu).unwrap();
        std::fs::write(out.join(format!("{n:04}.ppm")), [format!("P6 {} {} 255\n", SIZE[0], SIZE[1]).as_bytes(), &copy.rgb().unwrap()].concat()).unwrap();
        rows.push(format!("{n} {t:.2} s {on} {:.1} m from the border", far([p[0], p[2]], c.at)));
        n += 1;
    });
    println!("{}\n{} pictures; {d:?}", rows.join("\n"), n);
    assert!(d.over && n > 10);
}
