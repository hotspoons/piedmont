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
            for _ in 0..600 { let t = std::time::Instant::now(); g.frame(DT); slow = slow.max(t.elapsed().as_secs_f64() * 1000.0) }
            Ok::<_, String>((g, slow))
        };
        let (g, slow) = match run(true) { Ok(r) => r, Err(e) => { println!("{name}: {e}"); continue } };
        let list = g.world.stunts().map_or(vec![], |s| s.list.clone());
        println!("{name}: {} (the slowest picture {slow:.0} ms) {:?}", list.len(), g.world.said);
        let s = g.world.site.as_ref().unwrap();
        for f in &list {
            println!("    {} at {:.0} {:.0}, {} known", f.name, f.at[0], f.at[1], if g.world.stunts().unwrap().stands(&f.id) { "stands," } else { "not up," });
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
