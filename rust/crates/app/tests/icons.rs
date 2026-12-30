//! Pictures, by day and by night, of where the icons of the ways to get about and of the stunts are: the menu's vehicles, the
//! moment one is in another, the small map and the whole one near and far. For whoever changes them:
//!   VK_DRIVER_FILES=<lvp_icd.json> PIEDMONT_MAP=<a folder> PIEDMONT_SHOTS=<another> cargo test -p piedmont --test icons -- --ignored --nocapture
use piedmont::{engine::{input::Pad, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, map::aside, Atlas, Dress, Menu, Settings, Words};
use serde_json::json;
use std::path::Path;

const DT: f64 = 1.0 / 60.0;
const SIZE: [u32; 2] = [1920, 1080];
#[test]
#[ignore = "needs a map in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn icons_by_day_and_by_night() {
    let env = |k: &str, or: &str| std::env::var(k).unwrap_or(or.into());
    let (map, to) = (env("PIEDMONT_MAP", "/workspace/piedmont/data/sites/crofton-md"), env("PIEDMONT_SHOTS", &std::env::temp_dir().display().to_string()));
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[2].1.day, 1);
    let mut atlas = Atlas::new(Box::new(Disk::new(&files, "map")));
    let (mut sun, mut m) = (Sun::default(), Menu::new(Settings::default(), true));
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    let p = g.world.here();
    let at = |east: f64, north: f64| [p[0] + east, -p[2] + north];
    // one of each kind about the player, and a row of them that touch
    let one = |id: String, piece: &str, at: [f64; 2]| json!({ "id": id, "name": piece, "piece": piece, "at": at, "yaw_deg": 0 });
    let kinds = ["loop", "corkscrew", "jump", "ramp", "hump", "bank2", "drawbridge", "tunnel"];
    let mut all: Vec<_> = kinds.iter().enumerate().map(|(i, k)| { let (s, c) = (i as f64 / 8.0 * std::f64::consts::TAU).sin_cos(); one(format!("k{i}"), k, at(c * 130.0, s * 130.0)) }).collect();
    all.extend((0..24).map(|i| one(format!("r{i}"), kinds[i % 8], at(260.0 + (i % 6) as f64 * 16.0, (i / 6) as f64 * 16.0))));
    println!("{:?}", g.world.set_stunts(&json!({ "fixtures": all })));
    let mut stood = 0;
    for (i, id) in ["everyday-car", "helicopter", "horse", "motorcycle", "ornithopter", "ufo"].iter().enumerate() { let a = at(-60.0, (i as f64 - 2.5) * 45.0); match g.world.leave(id, [a[0], -a[1]], 0.0) { Ok(_) => stood += 1, Err(e) => println!("{id}: {e}") } }
    assert!(stood > 3);
    for _ in 0..60 { g.frame(DT); }
    dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
    let canvas = gpu.canvas(SIZE);
    let view = canvas.create_view(&Default::default());
    for (when, hour) in [("day", "12:00"), ("night", "23:00")] {
        assert!(g.world.set_time(hour));
        let mut shot = |g: &mut Game, a: &mut Atlas, m: Option<&mut Menu>, name: &str| {
            a.settle(&gpu, &mut s, &mut g.world, SIZE);
            let menu = m.map(|m| { for _ in 0..60 { m.pad(&mut g.world, Pad::default(), 0.02); } &*m });
            let words = Words { menu, aside: aside(SIZE), ..Words::default() };
            for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, (!a.open).then_some(&words), None, &view, SIZE); gpu::finish(&gpu).unwrap() }
            gpu::shot(&gpu, &canvas, Path::new(&format!("{to}/{when}-{name}.png"))).unwrap();
            println!("{when} {name}")
        };
        g.world.set_mode("everyday-car", None).unwrap();
        for _ in 0..10 { g.frame(DT); }
        shot(&mut g, &mut atlas, None, "small-car");
        for id in ["winged", "ornithopter"] {
            g.world.set_mode(id, None).unwrap();
            for _ in 0..3 { g.frame(DT); }
            // (its name is written from the first picture in which it is another)
            shot(&mut g, &mut atlas, None, &format!("small-{id}"));
        }
        g.world.set_mode("winged", None).unwrap();
        m.show(&mut g.world, true);
        // (with no other maps to go to there is no row for them)
        for k in ["ArrowDown", "ArrowDown", "Enter"] { m.key(&mut g.world, k, false); }
        assert!(m.reads(&g.world).contains("Winged person"), "{}", m.reads(&g.world));
        shot(&mut g, &mut atlas, Some(&mut m), "menu-winged");
        for n in 1..3 { m.key(&mut g.world, "ArrowRight", false); shot(&mut g, &mut atlas, Some(&mut m), &format!("menu-group-{n}")) }
        m.show(&mut g.world, false);
        let c = at(80.0, 0.0);
        for (name, scale) in [("whole-far", 0.03), ("whole-some", 0.3), ("whole-near", 1.6)] {
            atlas.see(&mut g.world, [c[0], c[1], scale]);
            shot(&mut g, &mut atlas, None, name);
            atlas.show(&mut g.world, false);
        }
    }
}
