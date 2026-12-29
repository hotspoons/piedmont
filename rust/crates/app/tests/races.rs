//! A race made by rule on a real map, driven through its gates, and what is seen of it by day and at night; marks, and a look that is come to.
use piedmont::{engine::{race::{Entry, Phase}, route::{rule::Rule, Graph}, Game, Start}, gpu};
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
