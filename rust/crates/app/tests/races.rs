//! A race made by rule on a real map, driven through its gates, and what is seen of it by day and at night; marks, and a look that is come to.
use piedmont::{engine::{race::{Entry, Phase, Stand}, route::{rule::Rule, Ahead, Ask, Graph}, weather::Choice, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress, Words};
use std::{future::Future, path::Path, pin::pin, task::{Context, Poll, Waker}};
const DT: f64 = 1.0 / 60.0;
fn finish<F: Future>(f: F) -> F::Output { let mut f = pin!(f); loop { if let Poll::Ready(v) = f.as_mut().poll(&mut Context::from_waker(Waker::noop())) { return v } } }
/// `PIEDMONT_SHOTS`: a folder for the pictures
#[test]
#[ignore = "needs a map in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn a_race_is_seen_by_day_and_at_night() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-world".into());
    let g = finish(Graph::read(&std::fs::read(Path::new(&map).join("web/roadgraph.bin")).unwrap())).unwrap();
    let doc = finish(g.races(Rule::default()));
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let mut sun = Sun::default();
    let c = piedmont::engine::race::read(&doc)[0].clone();
    let (Entry { at, .. }, line) = (c.entry.unwrap(), c.start().unwrap().clone());
    let way = line.way();
    // some metres before its ring
    let mut g = Game::new(Start { at: Some([at[0] - way[0] * 30.0, -at[1] + way[1] * 30.0]), ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    assert!(g.world.wants_races() && g.world.set_rule_races(&doc).is_empty() && !g.world.wants_races());
    dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
    let size = [960, 540];
    let mut look = |g: &mut Game, name: &str, from: [f64; 2], to: [f64; 2], up: f64| {
        dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
        let w = &mut g.world;
        let [a, b] = [from, to].map(|p| [p[0], w.ground(p[0], -p[1]).unwrap_or(0.0), -p[1]]);
        (w.camera.eye, w.camera.at, w.camera.up, w.camera.fov) = ([a[0], a[1] + up, a[2]], [b[0], b[1] + 2.5, b[2]], [0.0, 1.0, 0.0], 60.0);
        let canvas = gpu.canvas(size);
        for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, w, None, None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
        let to = std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string());
        gpu::shot(&gpu, &canvas, Path::new(&format!("{to}/race-{name}.png"))).unwrap();
    };
    let on = |p: [f64; 2], d: f64| [p[0] + way[0] * d, p[1] + way[1] * d];
    let drive = |g: &mut Game, p: [f64; 2], yaw: [f64; 2]| { g.world.place(p[0], -p[1], (-yaw[1]).atan2(yaw[0])); g.frame(DT); };
    for _ in 0..60 { g.frame(DT); }
    let mid = line.mid();
    for (when, hour) in [("day", "12:00"), ("night", "23:00")] {
        assert!(g.world.set_time(hour));
        look(&mut g, &format!("{when}-ring"), on(at, -28.0), at, 4.0);
        g.world.races_mut().unwrap().start(&c.id);
        look(&mut g, &format!("{when}-line"), on(mid, -22.0), mid, 3.0);
        g.world.races_mut().unwrap().reset();
    }
    // into the ring, over the line, held there, and through the first gate
    assert!(g.world.set_time("12:00"));
    for d in [-6.0, -3.0, 0.0] { drive(&mut g, on(at, d), way) }
    assert_eq!(g.world.races().unwrap().phase, Phase::Armed);
    for d in [-6.0, -2.0, 2.0] { drive(&mut g, on(mid, d), way) }
    assert_eq!(g.world.races().unwrap().phase, Phase::Countdown);
    for _ in 0..200 { g.frame(DT); }
    assert_eq!(g.world.races().unwrap().phase, Phase::Running);
    let first = c.ordered()[0].clone();
    let (m, w) = (first.mid(), first.way());
    look(&mut g, "day-next", [m[0] - w[0] * 30.0, m[1] - w[1] * 30.0], m, 3.0);
    println!("{:?} {:?}", g.world.race_line(), g.world.race_goal());
    // marks, and half way to another look
    let up = on(mid, 14.0);
    g.world.board.pins = vec![(([up[0], -up[1]]), [1.0, 0.2, 0.1]), ([up[0] + 4.0, -up[1]], [0.1, 0.5, 1.0])];
    look(&mut g, "marks", on(mid, -10.0), up, 3.0);
    let grey = serde_json::json!({ "SATURATION": 0.0, "EXPOSURE": 0.7, "CONTRAST": 1.6 });
    assert!(g.world.look(&grey, 2.0, piedmont::engine::looks::Ease::Linear));
    for _ in 0..60 { g.frame(DT); }
    look(&mut g, "look-half", on(mid, -22.0), mid, 3.0);
    for _ in 0..70 { g.frame(DT); }
    assert!(!g.world.looks_change());
    look(&mut g, "look-whole", on(mid, -22.0), mid, 3.0);
}
/// the map of a world makes races for it while somebody plays, and shows where they are
#[test]
#[ignore = "needs a map in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn a_map_without_races_gets_some_while_playing() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-world".into());
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut atlas = piedmont_view::Atlas::new(Box::new(Disk::new(&files, "map")));
    let mut g = Game::new(Start::default(), Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    let size = [960, 540];
    let mut n = 0;
    while g.world.races().is_none() && n < 1200 { g.frame(DT); atlas.draw(&gpu, &mut s, &mut g.world, size, DT, false); std::thread::sleep(std::time::Duration::from_millis(2)); n += 1 }
    let r = g.world.races().expect("no races came");
    println!("{} races after {n} pictures", r.courses.len());
    assert!(r.rule && r.courses.len() >= 3 && n > 300 && !g.world.wants_races());
    atlas.show(&mut g.world, true);
    atlas.settle(&gpu, &mut s, &mut g.world, size);
    let canvas = gpu.canvas(size);
    piedmont_view::draw(&gpu, &mut s, &mut Sun::default(), &g.world, None, None, &canvas.create_view(&Default::default()), size);
    gpu::finish(&gpu).unwrap();
    gpu::shot(&gpu, &canvas, Path::new(&format!("{}/race-map.png", std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string())))).unwrap();
}
/// a light hit on a car of the traffic: seen from behind before it, and while it is out of its lane
#[test]
#[ignore = "needs a map in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn a_car_that_is_hit_swerves() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-world".into());
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let (mut sun, size) = (Sun::default(), [960, 540]);
    let mut g = Game::new(Start::default(), Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    for _ in 0..120 { g.frame(DT); }
    let here = g.world.here();
    let far = |c: &[f64; 3]| (c[0] - here[0]).hypot(-c[1] - here[2]);
    let of = |g: &Game, i: usize| { let c = &g.world.traffic.as_ref().unwrap().t.d.cars[i]; [c.x, c.y, c.yaw] };
    let n = g.world.traffic.as_ref().unwrap().t.d.cars.len();
    // the nearest that somebody sees
    let mut near: Vec<usize> = (0..n).filter(|i| !g.world.traffic.as_ref().unwrap().t.d.cars[*i].out).collect();
    near.sort_by(|a, b| far(&of(&g, *a)).total_cmp(&far(&of(&g, *b))));
    dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
    let mut look = |g: &mut Game, name: &str, c: [f64; 3]| {
        let w = &mut g.world;
        let (dx, dz) = (c[2].cos(), -c[2].sin());
        let (x, z) = (c[0], -c[1]);
        let y = w.ground(x, z).unwrap_or(0.0);
        (w.camera.eye, w.camera.at, w.camera.up, w.camera.fov) = ([x - dx * 16.0, y + 7.0, z - dz * 16.0], [x + dx * 4.0, y + 0.5, z + dz * 4.0], [0.0, 1.0, 0.0], 55.0);
        let canvas = gpu.canvas(size);
        for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, w, None, None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
        gpu::shot(&gpu, &canvas, Path::new(&format!("{}/swerve-{name}.png", std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string())))).unwrap();
    };
    let i = *near.first().expect("no traffic");
    let c = of(&g, i);
    look(&mut g, "before", c);
    let right = [c[2].sin(), 0.0, c[2].cos()];
    assert_eq!(g.world.hit_car(i, right, 14.0, 0.0, None, "program"), Some(piedmont::engine::hits::Effect::Swerve));
    for _ in 0..24 { g.frame(DT); }
    let c = of(&g, i);
    println!("{i}: {c:?}");
    look(&mut g, "out", c);
}
/// what is written of a race before one is in it, and of a game's list with a hint under the one in hand
#[test]
#[ignore = "needs a map in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn the_way_to_a_race_and_a_hint_are_written() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-world".into());
    let g = finish(Graph::read(&std::fs::read(Path::new(&map).join("web/roadgraph.bin")).unwrap())).unwrap();
    let doc = finish(g.races(Rule::default()));
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let (mut sun, size) = (Sun::default(), [960, 540]);
    let c = piedmont::engine::race::read(&doc)[0].clone();
    let (at, way) = (c.entry.unwrap().at, c.start().unwrap().way());
    let mut g = Game::new(Start { at: Some([at[0] - way[0] * 60.0, -at[1] + way[1] * 60.0]), traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    g.world.set_rule_races(&doc);
    dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
    let mut look = |g: &mut Game, name: &str| {
        for _ in 0..60 { g.frame(DT); }
        let canvas = gpu.canvas(size);
        for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, Some(&Words { news: &[], panel: &[], menu: None, aside: 0.0, gear: None }), None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
        gpu::shot(&gpu, &canvas, Path::new(&format!("{}/words-{name}.png", std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string())))).unwrap();
    };
    look(&mut g, "race");
    assert!(g.world.goal().is_some() && g.world.race_line().is_none());
    let b = &mut g.world.board;
    (b.title, b.todo) = ("Errands".into(), vec![("Fetch the ladder".into(), false), ("Light the lamps".into(), false)]);
    (b.hints, b.pick) = (vec!["It stands behind the shed".into(), String::new()], Some(0));
    look(&mut g, "hint");
    assert!(g.world.race_rests());
}
/// Each state of a gate, driven through in a world with no map: how it stands, and what is there to be seen of it.
#[test]
fn each_state_of_a_gate_is_told_and_shown() {
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, None).unwrap();
    let gate = |id: &str, role: &str, order: i32, x: f64| serde_json::json!({ "id": id, "name": id, "role": role, "order": order, "a": [x, 7], "b": [x, -7] });
    let doc = serde_json::json!({ "courses": [{ "id": "a", "name": "A", "kind": "stage", "entry": { "x": -40, "y": 0, "r": 8 }, "gates": [gate("Start", "start", 0, 0.0), gate("1", "checkpoint", 1, 100.0), gate("2", "checkpoint", 2, 200.0), gate("3", "checkpoint", 3, 300.0), gate("Finish", "finish", 0, 400.0)] }] });
    assert!(g.world.set_races(&doc).is_empty());
    let mut marks = piedmont_view::markers::Markers::default();
    // (nobody has a car here: whoever plays is where they look from)
    let to = |g: &mut Game, x: f64, z: f64| { g.world.camera.eye = [x, 2.0, z]; g.frame(DT); };
    let wait = |g: &mut Game, s: f64| for _ in 0..(s / DT).round() as usize { g.frame(DT); };
    let of = |g: &Game| { let s = g.world.races().unwrap(); s.courses[0].gates.iter().map(|g| match s.stand(g) { Stand::Next => 'n', Stand::After => 'a', Stand::Later => '.', Stand::Passed(_) => 'p', Stand::Missed(_) => 'm' }).collect::<String>() };
    let mut seen = |g: &mut Game| { let m = marks.see(&g.world); ["crest", "banner", "furl", "cross", "lamp", "emblem"].map(|n| m.many(&format!("marker.{n}"))) };
    // on offer: the flag on the ground, and every gate rolled up
    to(&mut g, -70.0, 0.0);
    assert_eq!((of(&g).as_str(), seen(&mut g)), (".....", [0, 0, 3 * 3 + 2, 0, 0, 1]));
    to(&mut g, -44.0, 0.0); to(&mut g, -40.0, 0.0);
    assert_eq!((g.world.races().unwrap().phase, of(&g).as_str(), seen(&mut g)), (Phase::Armed, "na...", [1, 1 + 3, 2 * 3 + 1, 0, 0, 0]));
    to(&mut g, -4.0, 0.0); to(&mut g, 2.0, 0.0);
    // the lamps of the start instead of its crest
    assert_eq!((g.world.races().unwrap().phase, of(&g).as_str(), seen(&mut g)), (Phase::Countdown, "na...", [0, 1 + 3, 2 * 3 + 1, 0, 3, 0]));
    wait(&mut g, 3.1);
    assert_eq!((g.world.races().unwrap().phase, of(&g).as_str(), seen(&mut g)[4]), (Phase::Running, "pna..", 3));
    to(&mut g, 96.0, 0.0); to(&mut g, 104.0, 0.0);
    assert_eq!(of(&g), "ppna.");
    assert!(g.world.races().unwrap().split.as_ref().is_some_and(|s| s.name == "1" && s.diff.is_none()));
    // past the second and through the third
    to(&mut g, 190.0, 40.0); to(&mut g, 296.0, 40.0); to(&mut g, 296.0, 0.0); to(&mut g, 304.0, 0.0);
    assert_eq!((of(&g).as_str(), seen(&mut g)[3]), ("ppmpn", 1));
    // what is over goes, and the finish is all there is
    wait(&mut g, 6.0);
    assert_eq!((of(&g).as_str(), seen(&mut g)), ("ppmpn", [1, 1, 0, 0, 0, 0]));
    to(&mut g, 396.0, 0.0); to(&mut g, 404.0, 0.0);
    let s = g.world.races().unwrap();
    assert!(s.phase == Phase::Finished && s.best(&s.courses[0]).is_some() && s.outcome.as_ref().unwrap().penalties > 0.0);
    // all of it can be turned off
    for k in ["gates", "road-guides"] { g.world.wishes.hidden.insert(k.into()); }
    assert_eq!(seen(&mut g), [0; 6]);
}
/// What each state of a race's markers looks like on a real map, always from the same places: 200 m before the next gate by day, at
/// night, in rain and in snow, and from near by. `PIEDMONT_SHOTS`: a folder for the pictures; `PIEDMONT_ONLY`: only those whose name has this in it
#[test]
#[ignore = "needs a map in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn each_state_of_a_race_has_its_picture() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-world".into());
    let only = std::env::var("PIEDMONT_ONLY").unwrap_or_default();
    let to = std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string());
    let roads = finish(Graph::read(&std::fs::read(Path::new(&map).join("web/roadgraph.bin")).unwrap())).unwrap();
    let all = piedmont::engine::race::read(&finish(roads.races(Rule::default())));
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let (mut sun, size) = (Sun::default(), [1920, 1080]);
    let from = all[0].start().unwrap().mid();
    let mut g = Game::new(Start { at: Some([from[0], -from[1]]), traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    // the straightest of the streets that races begin on: along it every gate is seen from the one before
    let mut best = (f64::INFINITY, [0.0; 2], [0.0; 2]);
    for c in &all {
        let (m, w) = (c.start().unwrap().mid(), c.start().unwrap().way());
        g.world.site.as_mut().unwrap().settle(m[0], -m[1]);
        let off = (-10..=11).map(|i| { let d = f64::from(i) * 24.0; g.world.site.as_ref().unwrap().road_at(m[0] + w[0] * d, -m[1] - w[1] * d, 60.0).map_or(60.0, |r| r.1) }).fold(0.0, f64::max);
        println!("{off:.1} m off the line");
        if off < best.0 { best = (off, m, w) }
    }
    let (_, mid, way) = best;
    g.world.site.as_mut().unwrap().settle(mid[0], -mid[1]);
    // (metres along that street, in its own middle, and the way it runs there)
    let on = |w: &piedmont::engine::World, d: f64| { let p = [mid[0] + way[0] * d, mid[1] + way[1] * d]; w.site.as_ref().unwrap().road_at(p[0], -p[1], 30.0).map_or((p, way), |(_, _, at, dir)| { let v = [dir[0], -dir[1]]; let k = if v[0] * way[0] + v[1] * way[1] < 0.0 { -1.0 } else { 1.0 }; ([at[0], -at[1]], v.map(|c| c * k)) }) };
    let gate = |w: &piedmont::engine::World, id: &str, role: &str, order: i32, d: f64| { let (p, v) = on(w, d); serde_json::json!({ "id": id, "name": id, "role": role, "order": order, "a": [p[0] - v[1] * 7.0, p[1] + v[0] * 7.0], "b": [p[0] + v[1] * 7.0, p[1] - v[0] * 7.0] }) };
    let w = &mut g.world;
    let ring = on(w, -205.0).0;
    let doc = serde_json::json!({ "courses": [{ "id": "demo", "name": "Harbor Sprint", "kind": "stage", "length_m": 1840, "intro": "Harbor Sprint begins at the marker", "entry": { "x": ring[0], "y": ring[1], "r": 8 }, "gates": [gate(w, "Start", "start", 0, -160.0), gate(w, "Gate 1", "checkpoint", 1, 40.0), gate(w, "Gate 2", "checkpoint", 2, 120.0), gate(w, "Gate 3", "checkpoint", 3, 170.0), gate(w, "Finish", "finish", 0, 230.0)] }] });
    assert!(w.set_races(&doc).is_empty());
    w.wishes.hidden.insert("street-names".into());
    let place = |g: &mut Game, d: f64| { let (p, v) = on(&g.world, d); g.world.place(p[0], -p[1], (-v[1]).atan2(v[0])); };
    let mut snap = |g: &mut Game, name: &str, eye: [f64; 3], at: [f64; 3]| {
        if !name.contains(&only) { return }
        dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
        let w = &mut g.world;
        (w.camera.eye, w.camera.at, w.camera.up, w.camera.fov) = (eye, at, [0.0, 1.0, 0.0], 60.0);
        let canvas = gpu.canvas(size);
        for _ in 0..6 { piedmont_view::draw(&gpu, &mut s, &mut sun, w, Some(&Words::default()), None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
        let mut m = piedmont_view::markers::Markers::default();
        let cost = m.see(w).cost();
        let t = std::time::Instant::now();
        for _ in 0..200 { m.see(w); }
        println!("{name}: {} triangles, {} draws; markers: {} triangles, {} draws, {:.1} µs", s.triangles, s.draws, cost.0, cost.1, t.elapsed().as_secs_f64() * 1e6 / 200.0);
        gpu::shot(&gpu, &canvas, Path::new(&format!("{to}/{name}.png"))).unwrap();
    };
    let mut look = |g: &mut Game, name: &str, from: f64, to_: f64, [side, up]: [f64; 2]| {
        let ((a, v), (b, _)) = (on(&g.world, from), on(&g.world, to_));
        let a = [a[0] + v[1] * side, a[1] - v[0] * side];
        let y = |p: [f64; 2]| g.world.ground(p[0], -p[1]).unwrap_or(0.0);
        let (eye, at) = ([a[0], y(a) + up, -a[1]], [b[0], y(b) + 3.0, -b[1]]);
        snap(g, name, eye, at)
    };
    let go = |g: &mut Game, seconds: f64| for _ in 0..(seconds / DT) as usize { g.frame(DT); };
    assert!(g.world.set_time("13:00"));
    place(&mut g, -235.0);
    go(&mut g, 1.0);
    let quiet = |g: &mut Game, on: bool| for k in ["goals", "way"] { if on { g.world.wishes.hidden.insert(k.into()); } else { g.world.wishes.hidden.remove(k); } };
    quiet(&mut g, true);
    look(&mut g, "entry-day", -238.0, -205.0, [2.0, 3.2]);
    g.world.set_time("22:30");
    look(&mut g, "entry-night", -238.0, -205.0, [2.0, 3.2]);
    quiet(&mut g, false);
    g.world.set_time("13:00");
    for d in [-212.0, -208.0, -205.0] { place(&mut g, d); g.frame(DT); }
    assert_eq!(g.world.races().unwrap().phase, Phase::Armed);
    go(&mut g, 0.5);
    look(&mut g, "start-day", -190.0, -160.0, [2.0, 2.6]);
    for d in [-166.0, -162.0, -158.0] { place(&mut g, d); g.frame(DT); }
    assert_eq!(g.world.races().unwrap().phase, Phase::Countdown);
    go(&mut g, 1.2);
    look(&mut g, "countdown-day", -178.0, -150.0, [1.0, 2.8]);
    go(&mut g, 3.0);
    assert_eq!(g.world.races().unwrap().phase, Phase::Running);
    let sky = |g: &mut Game, c: Choice, hour: &str| { g.world.weather.choose(c); g.world.set_time(hour); for _ in 0..90 { g.frame(1.0); } };
    for (name, c, hour) in [("day", Choice::Clear, "13:00"), ("night", Choice::Clear, "22:30"), ("rain", Choice::Rain, "13:00"), ("snow", Choice::Snow, "13:00")] {
        sky(&mut g, c, hour);
        place(&mut g, -150.0);
        // (until it stands on its wheels)
        go(&mut g, 2.0);
        assert!(!g.world.car.as_ref().unwrap().state.airborne);
        // the way as the map finds it
        let ((a, _), b) = (on(&g.world, -150.0), g.world.races().unwrap().coming().unwrap().mid());
        let r = finish(roads.find(Ask { from: [a[0], a[1], 0.0], yaw: way[1].atan2(way[0]), to: b, again: false })).unwrap();
        g.world.put(Ahead { to: Some(b), turns: r.turns.iter().map(|t| t.at).collect(), line: r.line, s: r.s, stamp: 1, ..Ahead::default() });
        look(&mut g, &format!("next-200m-{name}"), -160.0, 40.0, [0.0, 2.8]);
        look(&mut g, &format!("next-40m-{name}"), 0.0, 40.0, [1.5, 2.8]);
    }
    sky(&mut g, Choice::Clear, "13:00");
    look(&mut g, "next-behind-day", 80.0, 40.0, [2.0, 2.8]);
    look(&mut g, "next-side-day", 22.0, 44.0, [-13.0, 4.0]);
    let through = |g: &mut Game, d: f64| for k in [-3.0, 0.0, 3.0] { place(g, d + k); g.frame(DT); };
    through(&mut g, 40.0);
    go(&mut g, 0.12);
    look(&mut g, "passed-now", 14.0, 40.0, [2.0, 2.8]);
    go(&mut g, 0.6);
    look(&mut g, "passed-fades", 14.0, 40.0, [2.0, 2.8]);
    // round the second, through the third
    let (p, v) = on(&g.world, 120.0);
    for k in [-8.0, 0.0, 8.0] { g.world.place(p[0] + v[1] * 30.0 + v[0] * k, -(p[1] - v[0] * 30.0 + v[1] * k), (-v[1]).atan2(v[0])); g.frame(DT); }
    through(&mut g, 170.0);
    go(&mut g, 0.3);
    look(&mut g, "missed-day", 92.0, 120.0, [2.0, 2.8]);
    go(&mut g, 3.0);
    look(&mut g, "finish-day", 198.0, 230.0, [2.0, 2.8]);
    through(&mut g, 230.0);
    assert_eq!(g.world.races().unwrap().phase, Phase::Finished);
    g.world.races_mut().unwrap().reset();
    quiet(&mut g, true);
    let up = on(&g.world, -10.0).0;
    g.world.board.pins = vec![([up[0], -up[1]], [1.0, 0.2, 0.1]), ([up[0] + way[1] * 4.0, -up[1] + way[0] * 4.0], [0.1, 0.5, 1.0])];
    look(&mut g, "pins-day", -34.0, -10.0, [1.0, 2.8]);
    g.world.set_time("22:30");
    look(&mut g, "pins-night", -34.0, -10.0, [1.0, 2.8]);
    g.world.board.pins.clear();
    quiet(&mut g, false);
    // one's car from far off, while one flies about
    g.world.set_time("13:00");
    place(&mut g, 60.0);
    go(&mut g, 0.3);
    g.world.races_mut().unwrap().courses.clear();
    g.world.fly_free(true);
    look(&mut g, "beacon-day", -40.0, 60.0, [0.0, 7.0]);
    g.world.fly_free(false);
    // gates in the air
    let mut gates = [gate(&g.world, "Start", "start", 0, -20.0), gate(&g.world, "Ring 1", "checkpoint", 1, 45.0), gate(&g.world, "Ring 2", "checkpoint", 2, 120.0), gate(&g.world, "Finish", "finish", 0, 200.0)];
    for (i, v) in gates.iter_mut().enumerate() { (v["height"], v["radius"], v["pitch"]) = ((14.0 + 4.0 * i as f64).into(), 7.0.into(), 8.0.into()) }
    assert!(g.world.set_races(&serde_json::json!({ "courses": [{ "id": "air", "name": "Harbor Rings", "kind": "stage", "gates": gates }] })).is_empty());
    assert!(g.world.races_mut().unwrap().start("air"));
    look(&mut g, "air-day", -58.0, -20.0, [3.0, 9.0]);
    // the first place on the way of a race where boards stand on a bend, with the way as the map finds it
    g.world.set_races(&finish(roads.races(Rule::default())));
    quiet(&mut g, true);
    let mut bend = None;
    'all: for c in &all {
        let (Some(a), Some(b)) = (c.start().map(|g| g.mid()), c.finish().map(|g| g.mid())) else { continue };
        let b = if c.circuit { c.ordered()[0].mid() } else { b };
        let Some(r) = finish(roads.find(Ask { from: [a[0], a[1], 0.0], yaw: 0.0, to: b, again: false })) else { continue };
        // (a race that has just been entered wants its start: here its way is to look as it does later on)
        let mut way = Ahead { to: Some(a), turns: r.turns.iter().map(|t| t.at).collect(), line: r.line, s: r.s, stamp: 2, ..Ahead::default() };
        g.world.races_mut().unwrap().reset();
        assert!(g.world.races_mut().unwrap().start(&c.id));
        let run = |d: f64| { let (p, q) = (way.at(d)?, way.at(d + 6.0)?); Some((q[1] - p[1]).atan2(q[0] - p[0])) };
        let turns: Vec<f64> = (10..(way.s.last().unwrap() / 5.0) as i32 - 24).map(|i| f64::from(i) * 5.0).filter(|d| run(d - 15.0).zip(run(d + 15.0)).is_some_and(|(a, b)| ((b - a + 9.42477796).rem_euclid(6.28318531) - 3.14159265).abs() > 0.45)).collect();
        for d in turns {
            let p = way.at(d).unwrap();
            g.world.site.as_mut().unwrap().settle(p[0], -p[1]);
            (way.along, way.stamp) = (d - 45.0, way.stamp + 1);
            g.world.put(way.clone());
            g.world.camera.eye = [p[0], p[2] + 2.0, -p[1]];
            let m = piedmont_view::markers::Markers::default().see(&g.world);
            let near = |name: &str, room: f64| m.places(name).iter().filter(|q| (q[0] - p[0]).hypot(q[2] + p[1]) < room).count();
            let (boards, chevrons) = (near("marker.bend-left", 40.0) + near("marker.bend-right", 40.0), near("marker.chevron", 60.0));
            println!("{} at {d} m: {boards} boards, {chevrons} chevrons", c.id);
            if boards > 2 && chevrons > 2 { bend = Some((way, d)); break 'all }
        }
    }
    let (way, d) = bend.expect("no race here has a bend with boards");
    let at = |d: f64| { let p = way.at(d).unwrap(); [p[0], p[2], -p[1]] };
    let (eye, to_) = (at(d - 48.0), at(d + 4.0));
    let y = |g: &Game, p: [f64; 3], up: f64| [p[0], g.world.ground(p[0], p[2]).unwrap_or(p[1]) + up, p[2]];
    for (name, hour) in [("bend-day", "13:00"), ("bend-night", "22:30")] { g.world.set_time(hour); let (a, b) = (y(&g, eye, 2.4), y(&g, to_, 1.0)); snap(&mut g, name, a, b) }
}
