//! A loop, a ramp and a corkscrew on a street of a real map, and what is seen of them.
use piedmont::{engine::{Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress};
use serde_json::json;
use std::path::Path;
const DT: f64 = 1.0 / 60.0;
/// Stunts by rule on every map there is, about where one begins: how many, which, and how long looking for them took. They are
/// sound, none is before a house, the same ones come again, and without the wish there are none.
#[test]
#[ignore = "needs maps in PIEDMONT_SITES"]
fn maps_have_some_by_rule() {
    let dir = std::env::var("PIEDMONT_SITES").unwrap_or("/workspace/piedmont/data/sites".into());
    let mut maps: Vec<_> = std::fs::read_dir(dir).unwrap().flatten().map(|d| d.path()).filter(|d| d.join("web/manifest.json").is_file()).collect();
    maps.sort();
    if let Ok(one) = std::env::var("PIEDMONT_ONLY") { maps.retain(|m| m.ends_with(&one)) }
    let mut all = 0;
    for m in maps {
        let name = m.file_name().unwrap().to_string_lossy().into_owned();
        let begin = || { let (site, _) = piedmont_os::map(&Place::find(m.to_str().unwrap(), None).unwrap())?; let mut g = Game::new(Start { traffic: 40, ..Start::default() }, Some(site))?; g.world.patient = true; g.ready(true)?; Ok::<_, String>(g) };
        let run = |stunts: bool| {
            let mut g = begin()?;
            g.world.wishes.stunts = stunts;
            let mut slow = 0.0f64;
            // about the map: whether a loop is in a wood is known only from close by
            let [w, s, e, n] = g.world.site.as_ref().unwrap().bbox;
            for i in 0..3600 {
                if i % 400 == 0 { let k = i / 400; let at = [(w + e) / 2.0 + f64::from(k % 3 - 1) * 1000.0, (s + n) / 2.0 + f64::from(k / 3 - 1) * 1000.0]; if at[0] > w && at[0] < e && at[1] > s && at[1] < n { g.world.place(at[0], -at[1], 0.0) } }
                let t = std::time::Instant::now(); g.frame(DT); slow = slow.max(t.elapsed().as_secs_f64() * 1000.0)
            }
            Ok::<_, String>((g, slow))
        };
        let (g, slow) = match run(true) { Ok(r) => r, Err(e) => { println!("{name}: {e}"); continue } };
        let list = g.world.stunts().map_or(vec![], |s| s.list.clone());
        println!("{name}: {} (the slowest picture {slow:.0} ms) {:?}", list.len(), g.world.said);
        let s = g.world.site.as_ref().unwrap();
        for f in &list {
            println!("    {} at {:.0} {:.0}, {} known", f.name, f.at[0], f.at[1], if g.world.stunts().unwrap().stands(&f.id) { "stands," } else { "not up," });
            let b = s.bbox;
            assert!(f.at[0] > b[0] && f.at[0] < b[2] && f.at[1] > b[1] && f.at[1] < b[3], "{} is off the map", f.name);
            assert!(!s.inside(f.at[0], -f.at[1], 15.0), "{} is before a house", f.name);
        }
        // the same ones again, as far as each of the two has come by now
        let again = run(true).unwrap().0.world.stunts().map_or(vec![], |s| s.list.clone());
        let (few, many) = if list.len() < again.len() { (&list, &again) } else { (&again, &list) };
        assert!(few.iter().filter(|f| !many.contains(f)).count() <= many.len() - few.len(), "{name}: {few:?} {many:?}");
        all += list.len();
        let mut g = g;
        g.world.wishes.stunts = false;
        for _ in 0..3 { g.frame(DT); }
        assert!(g.world.stunts().is_none() && g.world.site.as_ref().unwrap().bare.is_empty() && g.world.site.as_ref().unwrap().ramps.is_empty());
    }
    assert!(all > 0);
}
/// The list of a whole map, which nobody has been on, has what the game puts up for somebody who comes by, and nothing else:
/// each at the same place, turned the same way. Somebody goes to every square of the map for that, with no list to go by.
#[test]
#[ignore = "needs a map in PIEDMONT_MAP"]
fn the_list_of_a_map_is_what_one_finds_there() {
    let at = Place::find(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into()), None).unwrap();
    let began = std::time::Instant::now();
    let text = piedmont_os::survey(&at, at.hands(), |_, _| true).unwrap().unwrap();
    let (mut site, _) = piedmont_os::map(&at).unwrap();
    let list = piedmont::engine::stunts::list::read(text.as_bytes(), &piedmont::engine::stunts::list::mark(&site.text)).unwrap();
    println!("{} in the list, {} bytes, {:.1} s", list.len(), text.len(), began.elapsed().as_secs_f64());
    assert!(!list.is_empty());
    (site.surveyor, site.streets) = (None, false);
    let (wide, squares) = (site.square(), site.squares());
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.world.wishes.stunts = true;
    g.ready(true).unwrap();
    // (from two places each: none is put up where one is. Somebody who stays until what lies there has come, and then a little)
    for k in &squares { for d in [-200.0, 200.0] {
        for _ in 0..2 { g.world.place((f64::from(k.0) + 0.5) * wide + d, -(f64::from(k.1) + 0.5) * wide - d, 0.0); g.frame(DT); }
        for i in 0..4000 { g.frame(DT); let s = g.world.site.as_ref().unwrap(); if i > 3 && s.waiting() == 0 && !s.laying() { break } }
        for _ in 0..150 { g.frame(DT); }
    } }
    assert!(g.world.site.as_mut().unwrap().listing().is_none(), "there is a list with this map: it proves nothing here");
    let found = g.world.stunts().map_or(vec![], |s| s.list.clone());
    println!("{} found on {} squares, {:.0} s", found.len(), squares.len(), began.elapsed().as_secs_f64());
    for (what, a, b) in [("is in the list and not there", &list, &found), ("is there and not in the list", &found, &list)] { for f in a.iter().filter(|f| !b.contains(f)) { println!("{} {} at {:?} {what}", f.id, f.piece, f.at) } }
    assert!(list.len() == found.len() && list.iter().all(|f| found.contains(f)));
}
/// `PIEDMONT_SHOTS`: a folder for the pictures
#[test]
#[ignore = "needs a map in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn what_stands_on_a_map_is_seen() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-world".into());
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let (mut sun, size) = (Sun::default(), [960, 540]);
    let mut g = Game::new(Start::default(), Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    let (p, yaw) = (g.world.here(), { let f = piedmont::engine::car::turn(g.world.car_pose().1, [1.0, 0.0, 0.0]); (-f[2]).atan2(f[0]) });
    let on = |d: f64, side: f64| [p[0] + yaw.cos() * d + yaw.sin() * side, -p[2] + yaw.sin() * d - yaw.cos() * side];
    let one = |id: &str, piece: &str, at: [f64; 2], style: &str| json!({ "id": id, "piece": piece, "at": at, "yaw_deg": yaw.to_degrees(), "style": style });
    let doc = json!({ "fixtures": [one("l", "loop", on(90.0, -20.0), "stuntin"), one("r", "ramp", on(30.0, 0.0), ""), one("c", "corkscrew", on(90.0, 60.0), "stuntin")] });
    g.world.paper("stunts.json", &doc.to_string());
    for _ in 0..60 { g.frame(DT); }
    println!("{:?} {}", g.world.said, g.world.stunts().unwrap().lanes().count());
    assert_eq!(g.world.stunts().unwrap().lanes().count(), 3);
    dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
    let at = on(90.0, -10.0);
    for (name, hour, d, side, up) in [("day", "12:00", -45.0, 25.0, 16.0), ("night", "23:00", -45.0, 25.0, 16.0), ("near", "12:00", 38.0, -8.0, 4.0), ("road", "12:00", -5.0, 0.0, 9.0)] {
        assert!(g.world.set_time(hour));
        let from = on(d, side);
        let c = &mut g.world.camera;
        (c.eye, c.at, c.up, c.fov) = ([from[0], p[1] + up, -from[1]], [at[0], p[1] + 13.0, -at[1]], [0.0, 1.0, 0.0], 60.0);
        let canvas = gpu.canvas(size);
        for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
        gpu::shot(&gpu, &canvas, Path::new(&format!("{}/stunt-{name}.png", std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string())))).unwrap();
    }
}
/// One that stands by rule on a map, seen from beside, from above and from the way to it, and a jump or a hump driven over:
/// the car is in the air or on top of it, and on its wheels afterwards. `PIEDMONT_AT`: east and north of about where it is
#[test]
#[ignore = "needs a map in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn one_by_rule_is_driven_over() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/odenton-md".into());
    let about: Vec<f64> = std::env::var("PIEDMONT_AT").unwrap_or("400,525".into()).split(',').map(|v| v.parse().unwrap()).collect();
    let shots = std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string());
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let name = Path::new(&map).file_name().unwrap().to_string_lossy().into_owned();
    let mut g = Game::new(Start { traffic: 40, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.world.wishes.stunts = true;
    g.ready(true).unwrap();
    let far = |f: &piedmont::engine::stunts::Fixture| (f.at[0] - about[0]).hypot(f.at[1] - about[1]);
    let mut f = None;
    // (from some way off, and from more than one side: which of a square's loops it is has to do with the woods at all of them)
    for i in 0..2400 { if i % 300 == 0 { let (y, x) = (f64::from(i / 300) * std::f64::consts::FRAC_PI_4).sin_cos(); g.world.place(about[0] + x * 450.0, -about[1] - y * 450.0, 0.0) } g.frame(DT); f = g.world.stunts().and_then(|s| s.list.iter().find(|f| far(f) < 60.0 && s.stands(&f.id)).cloned()); if f.is_some() { break } }
    let f = f.unwrap_or_else(|| { let mut l: Vec<_> = g.world.stunts().map_or(vec![], |s| s.list.iter().map(|f| (far(f) as i64, f.piece.clone(), f.at[0] as i64, f.at[1] as i64)).collect()); l.sort(); panic!("nothing stands there; near are {:?}", &l[..l.len().min(24)]) });
    let (s, c) = f.yaw.to_radians().sin_cos();
    let on = |d: f64, side: f64| [f.at[0] + c * d + s * side, f.at[1] + s * d - c * side];
    let start = on(-75.0, 0.0);
    g.world.place(start[0], -start[1], -f.yaw.to_radians());
    for _ in 0..240 { g.frame(DT); }
    let base = g.world.here()[1];
    println!("{} at {:.0} {:.0}, {:?}", f.name, f.at[0], f.at[1], g.world.said);
    if f.lies {
        // (at 120 km/h, and braked behind it: how the road goes on from there is not what this is about)
        let (mut high, mut past, half) = (f64::MIN, false, piedmont::engine::stunts::size(&f.piece).unwrap()[0] / 2.0);
        for i in 0..720 {
            let slow = g.world.car.as_ref().unwrap().state.speed < 34.0;
            g.world.hands = Some(piedmont::engine::car::Controls { throttle: if slow && !past { 1.0 } else { 0.0 }, brake: if past { 0.6 } else { 0.0 }, ..Default::default() });
            g.frame(DT);
            let p = g.world.here();
            let along = (p[0] - f.at[0]) * c + (-p[2] - f.at[1]) * s;
            let ground = g.world.ground(p[0], p[2]).unwrap_or(p[1]);
            high = high.max(p[1] - ground);
            past |= along > half;
            if past && (along > half + 35.0 || g.world.car.as_ref().unwrap().state.speed < 0.5) { break }
            if i % 40 == 0 { println!("  {:.1} s: {along:.0} m along, {:.1} m over the ground, {:.0} km/h", f64::from(i) / 60.0, p[1] - ground, g.world.car.as_ref().unwrap().state.speed * 3.6) }
        }
        let up = piedmont::engine::car::turn(g.world.car_pose().1, [0.0, 1.0, 0.0])[1];
        println!("  highest {high:.1} m, upright {up:.2}");
        // (waves are a metre high)
        assert!(past && high > match &*f.piece { "waves" => 0.8, "tunnel" => 0.0, _ => 2.0 } && up > 0.8);
        g.world.hands = None;
        g.world.place(start[0], -start[1], -f.yaw.to_radians());
        for _ in 0..120 { g.frame(DT); }
    } else {
        // round a loop, from the road it is entered from and back to it
        let way: Vec<_> = g.world.stunts().unwrap().lanes_of(&f.id).flat_map(|l| l.to_vec()).collect();
        g.world.place(way[0].at[0], -way[0].at[1], (-way[0].way[1]).atan2(way[0].way[0]));
        let (mut high, mut head, mut next) = (f64::MIN, 1.0f64, 0);
        for i in 0..1500 {
            let (p, q) = g.world.car_pose();
            let p = [p[0], -p[2], p[1]];
            let off = |k: usize| (0..3).map(|i| (way[k].at[i] - p[i]).powi(2)).sum::<f64>();
            next = (next..(next + 40).min(way.len())).min_by(|a, b| off(*a).total_cmp(&off(*b))).unwrap();
            if next + 2 > way.len() { break }
            let t = way[(next + 14).min(way.len() - 1)].at;
            let d = piedmont::engine::car::turn([-q[0], -q[1], -q[2], q[3]], [t[0] - p[0], t[2] - p[2], p[1] - t[1]]);
            let v = g.world.car.as_ref().unwrap().state.speed;
            g.world.hands = Some(piedmont::engine::car::Controls { throttle: if v < 34.0 { 1.0 } else { 0.0 }, steer: (d[2].atan2(d[0].max(1.0)) * 2.5).clamp(-1.0, 1.0), ..Default::default() });
            g.frame(DT);
            high = high.max(p[2] - base);
            head = head.min(piedmont::engine::car::turn(q, [0.0, 1.0, 0.0])[1]);
            if i % 60 == 0 { println!("  {} s: place {next} of {}, {:.0} m up, {:.0} km/h", i / 60, way.len(), p[2] - base, v * 3.6) }
        }
        println!("  highest {high:.0} m, upright {head:.2}, came to {next} of {}", way.len());
        // (the road one came from may be some metres higher than where it stands; a banked turn turns nobody over)
        assert!(next + 3 > way.len() && if ["loop", "corkscrew"].contains(&&*f.piece) { high > 24.0 && head < -0.8 } else { head > 0.2 });
        g.world.hands = None;
    }
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut sc = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let (mut sun, size) = (Sun::default(), [960, 540]);
    assert!(g.world.set_time("14:00"));
    let up = if f.lies { 1.0 } else { 12.0 };
    for (shot, d, side, high) in [("beside", -30.0, 32.0, 6.0), ("above", -70.0, 50.0, 55.0), ("way", -70.0, 1.5, 3.0), ("close", 6.0, 11.0, 2.2)] {
        let from = on(d, side);
        let cam = &mut g.world.camera;
        (cam.eye, cam.at, cam.up, cam.fov) = ([from[0], base + high, -from[1]], [f.at[0], base + if shot == "close" { 0.5 } else { up }, -f.at[1]], [0.0, 1.0, 0.0], 60.0);
        dress.sync(&gpu, &mut sc, g.world.site.as_mut(), true);
        let canvas = gpu.canvas(size);
        for _ in 0..3 { piedmont_view::draw(&gpu, &mut sc, &mut sun, &g.world, None, None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
        gpu::shot(&gpu, &canvas, Path::new(&format!("{shots}/rule-{name}-{shot}.png"))).unwrap();
    }
}
