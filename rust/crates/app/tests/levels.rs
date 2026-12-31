//! A level by rule on every map there is, and the cars its zone puts on the roads.
use piedmont::engine::{car::Controls, files::{Files, Work}, site::{Beside, Ground, Site}, input::Pad, level::{self, Begun}, route::{look, Ask as Way, Follow, Graph}, weather::Choice, Game, Start};
use piedmont_os::Place;
use piedmont_view::{Ask, Menu, Settings};
const DT: f64 = 1.0 / 60.0;
/// maps that are kept as they were baked before there were tiles, which this engine cannot read
const OLD: [&str; 1] = ["dc-core-rd"];
#[test]
#[ignore = "needs maps in PIEDMONT_SITES"]
fn every_map_has_an_evening() {
    let dir = std::env::var("PIEDMONT_SITES").unwrap_or("/workspace/piedmont/data/sites".into());
    let mut maps: Vec<_> = std::fs::read_dir(dir).unwrap().flatten().map(|d| d.path()).filter(|d| d.join("web/manifest.json").is_file()).collect();
    maps.sort();
    assert!(!maps.is_empty());
    let mut none = vec![];
    for m in maps {
        let name = m.file_name().unwrap().to_string_lossy().into_owned();
        // (every other map ought to have tiles, and one without them fails below)
        let papers: serde_json::Value = serde_json::from_slice(&std::fs::read(m.join("web/manifest.json")).unwrap()).unwrap();
        if OLD.contains(&name.as_str()) && papers["layers"]["pyramid"]["dir"].is_null() { println!("{name}: NOT TRIED, baked before there were tiles"); continue }
        let (site, _) = piedmont_os::map(&Place::find(m.to_str().unwrap(), None).unwrap()).unwrap();
        let mut g = Game::new(Start::default(), Some(site)).unwrap();
        g.world.patient = true;
        g.ready(true).unwrap();
        g.frame(DT);
        let (here, large) = (g.world.here(), g.world.site.as_ref().unwrap().pieces());
        let Some(l) = level::evening(g.world.site.as_ref().unwrap().around(), g.world.traffic.as_ref().map(|t| &t.t.d.net), [here[0], -here[2]], 1500.0) else {
            let s = g.world.site.as_ref().unwrap();
            let r = &s.plan.roads;
            let mut ranks = std::collections::BTreeMap::new();
            for x in r.iter() { *ranks.entry(format!("{:.1}{}", x.rank, if x.name.is_empty() { "-" } else { "" })).or_insert(0) += 1 }
            // A map that has streets one can live in ought to have an evening. One that was baked with a few main roads only may have none, and is named.
            // (a stub is what comes off a main road, cut after 59 m: no way to it is known)
            let streets = r.iter().filter(|x| (5.0..=7.5).contains(&x.rank) && !x.stub && !x.link && !x.round && !x.name.is_empty() && !x.name.starts_with('«')).map(|x| &x.name).collect::<std::collections::BTreeSet<_>>().len();
            println!("{name}: NONE, {streets} streets with a name; pieces {}, {} roads, bbox {:?}, at {here:?}, {ranks:?}", s.pieces(), r.len(), s.bbox);
            if streets > 1 { none.push(name) }
            continue };
        let d = g.world.open_level(&l);
        assert!(d.ok && d.skipped.is_empty(), "{name}: {d:?}");
        let mut slow = 0.0f64;
        for i in 0..900 { let t = std::time::Instant::now(); g.frame(DT); if i > 5 { slow = slow.max(t.elapsed().as_secs_f64() * 1000.0) } }
        let w = &g.world;
        let z = w.zones().unwrap();
        let cars: Vec<_> = w.traffic.as_ref().unwrap().t.d.cars.iter().filter(|c| !c.out).collect();
        let jam = cars.iter().filter(|c| z.density([c.x, c.y]) > 0.35).count();
        let up = piedmont::engine::car::turn(w.car_pose().1, [0.0, 1.0, 0.0])[1];
        println!("{name}: {} to {}, {}; {} cars, {jam} of them in the jam, {:.1} m/s, the slowest picture {slow:.0} ms{} {:?}", l["points"]["points"][0]["name"], l["points"]["points"][1]["name"], l["zones"]["zones"][0]["name"], cars.len(), cars.iter().map(|c| c.v).sum::<f64>() / cars.len().max(1) as f64, if large { ", a large map" } else { "" }, w.said);
        // on its wheels where the level begins
        let (p, at) = (w.here(), &l["points"]["points"][0]["at"]);
        assert!(up > 0.9 && (p[0] - at[0].as_f64().unwrap()).hypot(p[2] + at[1].as_f64().unwrap()) < 8.0, "{name}: {p:?} {at} {up}");
        assert!(!cars.is_empty(), "{name}");
        // the big map finds a way for every one of these, whichever comes first
        let graph = std::fs::read(m.join("web/roadgraph.bin")).ok().and_then(|b| now(async move { Graph::read(&b).await.ok() })).map(std::sync::Arc::new);
        let ways = |all: Vec<[f64; 2]>| { let Some(g) = &graph else { return "no graph".to_string() }; let mut bad = vec![]; for (i, a) in all.iter().enumerate() { for (k, b) in all.iter().enumerate() { if i == k { continue } let (q, a) = (g.clone(), Way { from: [a[0], a[1], 0.0], yaw: 0.0, to: *b, again: false }); match now(async move { look(Some(q), a).await }) { None => bad.push(format!("{i}-{k} none")), Some(r) if r.short > 60.0 => bad.push(format!("{i}-{k} {:.0} m short", r.short)), _ => {} } } } format!("{} of {} ways bad {bad:?}", bad.len(), all.len() * (all.len() - 1)) };
        let place = |v: &serde_json::Value| [v[0].as_f64().unwrap(), v[1].as_f64().unwrap()];
        println!("  home: {}", ways(l["points"]["points"].as_array().unwrap().iter().map(|p| place(&p["at"])).collect()));
        let t = std::time::Instant::now();
        let e = level::errands(g.world.site.as_ref().unwrap().around(), g.world.traffic.as_ref().map(|t| &t.t.d.net), [here[0], -here[2]], 6, 1800.0);
        if let Some(l) = &e { println!("  errands made in {:.0} ms: {}", t.elapsed().as_secs_f64() * 1000.0, ways(std::iter::once(place(&l["points"]["points"][0]["at"])).chain(l["hunt"]["targets"].as_array().unwrap().iter().map(|t| place(&t["at"]))).collect())) }
        match e { Some(l) => println!("  errands: {}", l["hunt"]["targets"].as_array().unwrap().iter().map(|t| format!("{} ({})", t["what"].as_str().unwrap(), t["on"].as_str().unwrap())).collect::<Vec<_>>().join("; ")), None => println!("  no errands") }
    }
    assert!(none.is_empty(), "these have streets, and no way home between any two: {none:?}");
}

/// "Home through the rush hour", as somebody plays it: out of the menu, home, and back to the menu.
/// PIEDMONT_MAP: another map than crofton-bowie-md
#[test]
#[ignore = "needs a map: PIEDMONT_MAP"]
fn the_way_home_is_driven() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-bowie-md".into());
    let (site, _) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let mut g = Game::new(Start::default(), Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    g.frame(DT);
    let mut m = Menu::new(Settings::default(), true);
    // (as the window and the page answer it)
    let asked = |m: &mut Menu, g: &mut Game| for a in std::mem::take(&mut m.asks) { if let Ask::Game(id) = a { m.playing = String::new(); g.world.close_level(); if matches!(g.world.play_level(&id), Begun::Yes | Begun::Soon) { m.playing = id } } };
    let reads = |m: &Menu, g: &Game| m.reads(&g.world);
    for pad in [false, true] {
        let had = (g.world.date, g.world.weather.choice);
        let press = |m: &mut Menu, g: &mut Game, key: &str, button: usize| {
            if !pad { assert!(m.key(&mut g.world, key, false)); return }
            let mut p = Pad { connected: true, ..Pad::default() };
            for v in [1.0, 0.0] { p.buttons[button] = v; m.pad(&mut g.world, p, DT); }
        };
        let find = |m: &mut Menu, g: &mut Game, title: &str| {
            press(m, g, "Escape", 9);
            assert!(m.open && g.world.paused);
            for _ in 0..30 { if reads(m, g).starts_with("Games ") { break } press(m, g, "ArrowDown", 13) }
            press(m, g, "Enter", 0);
            for _ in 0..30 { if reads(m, g).starts_with(title) { break } press(m, g, "ArrowDown", 13) }
            assert!(reads(m, g).starts_with(title), "{}", reads(m, g));
            press(m, g, "Enter", 0);
            asked(m, g);
        };
        find(&mut m, &mut g, "Home through");
        assert!(!m.open && !g.world.paused && m.playing == "evening" && g.world.weather.choice == Choice::Rain && g.world.date != had.0);
        println!("begun by {}: \"{}\", \"{}\" {:?}", if pad { "a pad" } else { "the keys" }, g.world.board.title, g.world.board.goal, g.world.board.waypoint);
        for _ in 0..60 { g.frame(DT); }
        if pad { home(&mut g, &map) }
        find(&mut m, &mut g, "Free driving");
        assert!(m.playing.is_empty() && g.world.board.title.is_empty() && g.world.zones().is_none());
        assert_eq!((g.world.date, g.world.weather.choice), had);
        g.frame(DT);
    }
}
/// "A few errands", every one of them driven to, and the way home that comes after them. PIEDMONT_MAP: another map than crofton-md
#[test]
#[ignore = "needs a map: PIEDMONT_MAP"]
fn the_errands_are_run_and_then_it_is_time_to_go_home() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
    let (site, _) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let mut g = Game::new(Start::default(), Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    g.frame(DT);
    let had = (g.world.date, g.world.weather.choice);
    assert_eq!(g.world.play_level("errands"), Begun::Yes);
    g.frame(DT);
    let n = g.world.board.todo.len();
    assert!(n >= 3 && g.world.board.pins.len() == n && g.world.board.hints.len() == n, "{:?}", g.world.said);
    home(&mut g, &map);
    println!("said {:?}", g.world.said);
    for _ in 0..60 * 6 { g.frame(DT); }
    // (no way home on this map: then the last word goes, and that was it)
    if g.world.board.title == "A few errands" { println!("nothing comes after them"); g.world.close_level(); assert_eq!((g.world.date, g.world.weather.choice), had); return }
    assert!(g.world.board.title == "Home through the rush hour" && g.world.weather.choice == Choice::Rain && g.world.board.todo.is_empty(), "{:?}", g.world.board.title);
    home(&mut g, &map);
    g.world.close_level();
    assert_eq!((g.world.date, g.world.weather.choice), had);
}
fn now<T: Send + 'static>(f: impl std::future::Future<Output = T> + Send + 'static) -> T { Work::new(None, move |_| f).make(Ok(vec![])).finish() }
/// drives to where the arrow points, over the roads the big map would show, and stays behind whoever is in front
fn home(g: &mut Game, map: &str) {
    let bytes = std::fs::read(std::path::Path::new(map).join("web/roadgraph.bin")).unwrap();
    let graph = std::sync::Arc::new(now(async move { Graph::read(&bytes).await.unwrap() }));
    let find = |g: &Game| { let to = g.world.board.waypoint.clone().unwrap().0; let (p, f) = (g.world.here(), g.world.heading().0); let (q, a) = (graph.clone(), Way { from: [p[0], -p[2], p[1]], yaw: (-f[1]).atan2(f[0]), to: [to[0], -to[1]], again: true }); Follow::new(now(async move { look(Some(q), a).await }).unwrap_or_else(|| panic!("no way from {:?} to {:?}, {:?}", g.world.here(), g.world.board.waypoint, g.world.board.pins.iter().map(|p| p.0).collect::<Vec<_>>()))) };
    let mut way = find(g);
    println!("{:.0} m to go, {:.0} m of it off the road", way.left(), way.route.short);
    let (mut still, mut put, mut slow, mut jam, mut crawl, mut back) = (0.0, 0, 0.0f64, 0.0, 0.0, 0.0);
    // (metres that were left when they last got on, and s since then)
    let mut least = (f64::INFINITY, 0.0);
    let mut to = g.world.board.waypoint.clone();
    for i in 0..60 * 60 * 40 {
        let p = g.world.here();
        // (the next of several)
        if to != g.world.board.waypoint { to = g.world.board.waypoint.clone(); way = find(g); println!("  on to {:?}, {:.0} m", to.as_ref().unwrap().1, way.left()) }
        way.go(p[0], -p[2]);
        if g.world.zones().unwrap().density([p[0], -p[2]]) > 0.35 { jam += DT }
        if way.off > 25.0 { way = find(g) }
        let v = g.world.car.as_ref().unwrap().state.speed;
        if v < 5.0 { crawl += DT }
        let s = way.along + 6.0 + v.abs() * 0.7;
        let line = &way.route.line;
        let k = way.route.s.partition_point(|x| *x < s).clamp(1, line.len() - 1);
        let (a, b) = (line[k - 1], line[k]);
        let l = (b[0] - a[0]).hypot(b[1] - a[1]).max(1e-6);
        let (u, t) = ([(b[0] - a[0]) / l, (b[1] - a[1]) / l], ((s - way.route.s[k - 1]) / l).clamp(0.0, 1.0));
        // on the right of the road, and behind those who stand: whoever goes round a queue at a light meets those who come, and then nobody gets on
        let side = 1.8;
        let aim = [a[0] + (b[0] - a[0]) * t + u[1] * side, a[1] + (b[1] - a[1]) * t - u[0] * side];
        let f = g.world.heading().0;
        let (dx, dz) = (aim[0] - p[0], -aim[1] - p[2]);
        let by = (f[0] * dz - f[1] * dx).atan2(f[0] * dx + f[1] * dz);
        // somebody in the way ahead?
        let ahead = g.world.traffic.as_ref().unwrap().t.d.cars.iter().filter(|c| !c.out).filter_map(|c| { let (x, z) = (c.x - p[0], -c.y - p[2]); let (on, side) = (x * f[0] + z * f[1], f[0] * z - f[1] * x); let same = c.yaw.cos() * f[0] - c.yaw.sin() * f[1] > 0.0; (same && on > 0.0 && on < 40.0 && side.abs() < 1.9).then_some(on) }).fold(999.0, f64::min);
        // or somebody who comes, nose to nose: then one goes back a little, as people do
        let meets = g.world.traffic.as_ref().unwrap().t.d.cars.iter().any(|c| { let (x, z) = (c.x - p[0], -c.y - p[2]); let (on, side) = (x * f[0] + z * f[1], f[0] * z - f[1] * x); !c.out && on > 0.0 && on < 7.0 && side.abs() < 1.9 && c.yaw.cos() * f[0] - c.yaw.sin() * f[1] <= 0.0 });
        back -= DT;
        if still > 5.0 && ahead > 15.0 { (back, still) = (2.5, 0.0) }
        let want = if meets { 0.0 } else { (15.0 * (1.0 - by.abs() * 1.3).max(0.25)).min(((ahead - 9.0) * 0.6).max(0.0)) };
        let over = v - want;
        let steer = (by * 2.2).clamp(-1.0, 1.0);
        g.world.hands = Some(if back > 0.0 { Controls { brake: 0.6, steer: -steer, ..Default::default() } } else { Controls { throttle: (-over * 0.3).clamp(0.0, 0.8), brake: if want < 0.1 && v > 0.2 { 1.0 } else { ((over - 1.0) * 0.25).clamp(0.0, 1.0) }, steer, handbrake: want < 0.1 && v < 0.5, ..Default::default() } });
        let t = std::time::Instant::now();
        g.frame(DT);
        slow = slow.max(t.elapsed().as_secs_f64() * 1000.0);
        still = if v.abs() < 0.5 { still + DT } else { 0.0 };
        least = if way.left() < least.0 - 3.0 || way.left() > least.0 + 60.0 { (way.left(), 0.0) } else { (least.0, least.1 + DT) };
        // Whoever has not got on for that long, and longer behind a queue, which has lights to wait for, does not get there: further on along the way, where there is room, and counted
        if least.1 > if ahead < 15.0 { 240.0 } else { 60.0 } {
            println!("  stands at {:.0} {:.0}, {:.0} m left, {ahead:.0} m behind somebody, steers {by:.2}", p[0], -p[2], way.left());
            for c in g.world.traffic.as_ref().unwrap().t.d.cars.iter().filter(|c| !c.out && (c.x - p[0]).hypot(c.y + p[2]) < 25.0) { println!("    a car at {:.1} {:.1}, yaw {:.2}, {:.1} m/s", c.x, c.y, c.yaw, c.v) }
            // what it touches: a wall or a post on the road is a fault of the map or the engine, and nobody gets past it
            let (y, w) = (&g.world.physics, &g.world);
            for c in y.bodies[w.car.as_ref().unwrap().body].colliders() { for pair in y.narrow.contact_pairs_with(*c).filter(|p| p.has_any_active_contact()) {
                let o = if pair.collider1 == *c { pair.collider2 } else { pair.collider1 };
                let o = &y.colliders[o];
                let b = o.compute_aabb();
                println!("    touches layers {:b}, a {:?} from {:?} to {:?}", o.collision_groups().memberships.bits(), o.shape().shape_type(), b.mins, b.maxs)
            } }
            println!("    I am at {p:?}, facing {f:?}, the ground at {:?}, 4 m ahead {:?}, up {:?}", w.ground(p[0], p[2]), w.ground(p[0] + f[0] * 4.0, p[2] + f[1] * 4.0), piedmont::engine::car::turn(w.car_pose().1, [0.0, 1.0, 0.0]));
            let spot = |s: f64| { let k = way.route.s.partition_point(|x| *x < s).clamp(1, line.len() - 1); let (a, b) = (line[k - 1], line[k]); let l = (b[0] - a[0]).hypot(b[1] - a[1]).max(1e-6); let (u, t) = ([(b[0] - a[0]) / l, (b[1] - a[1]) / l], ((s - way.route.s[k - 1]) / l).clamp(0.0, 1.0)); ([a[0] + (b[0] - a[0]) * t + u[1] * 1.8, a[1] + (b[1] - a[1]) * t - u[0] * 1.8], u) };
            let free = |q: [f64; 2]| g.world.traffic.as_ref().unwrap().t.d.cars.iter().all(|c| c.out || (c.x - q[0]).hypot(c.y - q[1]) > 9.0);
            let (q, u) = (1..40).map(|n| spot(way.along + 10.0 * f64::from(n))).find(|q| free(q.0)).unwrap_or_else(|| spot(way.along + 10.0));
            g.world.place(q[0], -q[1], (-u[1]).atan2(u[0]));
            (still, put, least) = (0.0, put + 1, (f64::INFINITY, 0.0))
        }
        if i % 1800 == 0 { println!("  {:.0} s: {:.0} m left, {:.0} km/h, {} cars about", f64::from(i) * DT, way.left(), v * 3.6, g.world.traffic.as_ref().unwrap().t.d.cars.iter().filter(|c| !c.out).count()) }
        if let Some(e) = &g.world.board.end { println!("{e}, after {:.0} s, {jam:.0} s of it in the rush hour and {crawl:.0} s slower than 18 km/h, put on {put} times, the slowest picture {slow:.1} ms", f64::from(i) * DT); g.world.hands = None; return }
    }
    panic!("not there in 40 minutes: {:.0} m left, put on {put} times", way.left())
}
/// Do the cars get on by themselves? Fifteen minutes of a level with nobody driving, and who has stood for how long.
#[test]
#[ignore = "needs a map: PIEDMONT_MAP"]
fn nobody_stands_for_ever() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/odenton-md".into());
    let (site, _) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let mut g = Game::new(Start::default(), Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    // PIEDMONT_BUSY: how dense the rush hour is, at least and at most; 0: no level at all
    let busy: Vec<f64> = std::env::var("PIEDMONT_BUSY").unwrap_or_default().split(',').filter_map(|v| v.parse().ok()).collect();
    if busy != [0.0] {
        let h = g.world.here();
        let mut l = level::evening(g.world.site.as_ref().unwrap().around(), g.world.traffic.as_ref().map(|t| &t.t.d.net), [h[0], -h[2]], 1500.0).unwrap();
        if let [a, b] = busy[..] { let t = &mut l["zones"]["zones"][0]["traffic"]; (t["density"], t["densityMax"]) = (a.into(), b.into()) }
        g.world.open_level(&l);
    }
    // (off the road: nobody waits for the player)
    g.world.fly_free(true);
    let mut stood = std::collections::HashMap::new();
    for i in 0..60 * 60 * 15 {
        g.frame(DT);
        for (k, c) in g.world.traffic.as_ref().unwrap().t.d.cars.iter().enumerate() { let s = stood.entry(k).or_insert(0.0); if c.v < 0.3 && !c.out { *s += DT } else { *s = 0.0 } }
        if i % 10_800 == 10_799 {
            let t = g.world.traffic.as_ref().unwrap();
            let all = t.t.d.cars.iter().filter(|c| !c.out).count();
            let over = |m: f64| stood.values().filter(|s| **s > m).count();
            println!("{:.0} min: {all} cars, {} standing, {} for over a minute, {} for over three", f64::from(i) * DT / 60.0, over(0.0), over(60.0), over(180.0));
        }
    }
}
/// On a map in squares the shops of all the squares that are loaded count, not only those next door; and a level says that it cannot begin before anybody chooses it.
#[test]
#[ignore = "needs maps in PIEDMONT_SITES"]
fn a_level_begins_or_says_beforehand_that_it_cannot() {
    let dir = std::env::var("PIEDMONT_SITES").unwrap_or("/workspace/piedmont/data/sites".into());
    let only = std::env::var("PIEDMONT_ONLY").unwrap_or("crofton-bowie-md,crofton-md,dc-beltway,columbia-md".into());
    for m in only.split(',') {
        let (site, _) = piedmont_os::map(&Place::find(&format!("{dir}/{m}"), None).unwrap()).unwrap();
        let mut g = Game::new(Start::default(), Some(site)).unwrap();
        g.world.patient = true;
        g.ready(true).unwrap();
        for _ in 0..5 { g.frame(DT); }
        for (id, title, _) in level::OURS {
            let t = std::time::Instant::now();
            let why = g.world.level_lacks(id);
            let ms = t.elapsed().as_secs_f64() * 1000.0;
            g.world.said.clear();
            assert_eq!(g.world.play_level(id), if why.is_none() { Begun::Yes } else { Begun::No });
            let b = &g.world.board;
            println!("{m} {id}: {why:?}, asked in {ms:.0} ms, said {:?}", g.world.said);
            assert_eq!(why.is_none(), b.title == *title, "{m} {id}");
            assert_eq!(why.map(String::from).into_iter().collect::<Vec<_>>(), g.world.said, "{m} {id}");
            for _ in 0..5 { g.frame(DT); }
            println!("  {:?} to {:?}", g.world.board.hints, g.world.board.waypoint);
            g.world.close_level();
            g.frame(DT);
        }
    }
}
/// Both levels as somebody begins them who has just come in, while the squares are still being read. PIEDMONT_MAPS: whole paths
#[test]
#[ignore = "needs maps: PIEDMONT_MAPS"]
fn begun_where_one_starts() {
    for m in std::env::var("PIEDMONT_MAPS").unwrap_or("/workspace/piedmont/data/sites/crofton-bowie-md".into()).split(',') { for id in ["evening", "errands"] { for wait in [true, false] {
        let (site, _) = piedmont_os::map(&Place::find(m, None).unwrap()).unwrap();
        let mut g = Game::new(Start::default(), Some(site)).unwrap();
        g.world.patient = wait;
        let from = std::time::Instant::now();
        while !g.ready(wait).unwrap() { std::thread::sleep(std::time::Duration::from_millis(5)) }
        let ready = from.elapsed().as_secs_f64();
        let mut first = None;
        for i in 0..1200 {
            g.frame(DT);
            let why = g.world.level_lacks(id);
            if i == 0 { first = Some(why) }
            if why.is_none() { println!("{m} {id}, waits {wait}: ready after {ready:.2} s, can begin after {:.2} s (picture {i}); at first {first:?}", from.elapsed().as_secs_f64()); break }
            if i == 1199 { println!("{m} {id}, waits {wait}: NEVER, {why:?}; at {:?}", g.world.here()) }
            if !wait { std::thread::sleep(std::time::Duration::from_millis(10)) }
        }
    } } }
}

/// A real map as a slow page has it: every file comes `late` seconds after it was asked for, a dozen at a time; `bad`: never
struct Slow { dir: std::path::PathBuf, now: std::rc::Rc<std::cell::Cell<f64>>, late: f64, bad: String, wants: Vec<Work<Ground>>, open: Vec<(f64, Work<Ground>)> }
impl Files<Ground> for Slow {
    fn want(&mut self, w: Work<Ground>) { self.wants.push(w) }
    fn arrived(&mut self, _: bool) -> Option<Ground> {
        while let Some(i) = self.wants.iter().position(|w| w.name.is_none()) { let w = self.wants.remove(i); self.open.push((0.0, w)) }
        while self.open.len() < 12 && !self.wants.is_empty() { let i = (0..self.wants.len()).min_by(|a, b| self.wants[*a].off.total_cmp(&self.wants[*b].off)).unwrap(); let w = self.wants.remove(i); self.open.push((self.now.get() + self.late, w)) }
        let i = self.open.iter().position(|o| o.0 <= self.now.get())?;
        let w = self.open.remove(i).1;
        let b = match &w.name { None => Ok(vec![]), Some(n) if !self.bad.is_empty() && n.ends_with(&self.bad) => Err("no answer".into()), Some(n) => std::fs::read(self.dir.join(n)).map_err(|e| e.to_string()) };
        Some(w.make(b).finish())
    }
}
/// Chosen the moment one stands there, on a slow network, and with a square that never loads. PIEDMONT_MAPS: whole paths; PIEDMONT_LATE: s for each file
#[test]
#[ignore = "needs maps: PIEDMONT_MAPS"]
fn a_level_begins_on_a_slow_network() {
    let late: f64 = std::env::var("PIEDMONT_LATE").ok().and_then(|v| v.parse().ok()).unwrap_or(4.0);
    for m in std::env::var("PIEDMONT_MAPS").unwrap_or("/workspace/piedmont/data/sites/crofton-bowie-md".into()).split(',') {
        let mut bad = String::new();
        for fails in [false, true] {
            let dir = std::path::Path::new(m).join("web");
            let read = |f: &str| std::fs::read_to_string(dir.join(f)).ok();
            let now = std::rc::Rc::new(std::cell::Cell::new(0.0));
            let files = Slow { dir: dir.clone(), now: now.clone(), late, bad: bad.clone(), wants: vec![], open: vec![] };
            let mut site = Site::read(read("manifest.json").unwrap(), Beside { bridges: read("bridges.json").as_deref(), outer: read("outer/index.json").as_deref() }, Box::new(files)).unwrap();
            if let Ok(p) = std::fs::read_to_string(std::path::Path::new(m).join("points.json")) { site.papers.push(("points.json".into(), p)) }
            let mut g = Game::new(Start::default(), Some(site)).unwrap();
            while !g.ready(false).unwrap() { now.set(now.get() + DT); assert!(now.get() < 600.0, "never ready") }
            let ready = now.get();
            g.frame(DT);
            // (in the second round the square a kilometre east of here never comes)
            let h = g.world.here();
            let size = g.world.site.as_ref().unwrap().square();
            bad = format!("/{}_{}.json", (h[0] / size).floor() as i32 + 1, (-h[2] / size).floor() as i32);
            let (weather, is) = (g.world.weather.choice, g.world.play_level("evening"));
            assert!(is == Begun::Yes || is == Begun::Soon && g.world.board.goal == "Getting ready..." && g.world.weather.choice == weather);
            while g.world.level_waits() { now.set(now.get() + DT); g.frame(DT); assert!(now.get() < ready + 400.0, "it waits for ever") }
            let began = g.world.weather.choice == Choice::Rain && g.world.board.waypoint.is_some();
            println!("{m}, {late} s a file, one fails: {fails}: could drive after {ready:.1} s, {is:?}, {} {:.1} s later; {:?} {:?}", if began { "begun" } else { "refused" }, now.get() - ready, g.world.board.goal, g.world.said);
            assert!(began || fails && g.world.level_gone() && g.world.said.last().is_some_and(|s| s.contains("did not load")));
        }
    }
}
