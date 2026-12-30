//! The air traffic over a real map, by day and by night: the nearest of each sort from beside it, the sky from the ground,
//! and the map with its marks; and what it costs. For whoever changes it:
//!   VK_DRIVER_FILES=<lvp_icd.json> PIEDMONT_MAP=<a folder with airports.json> PIEDMONT_SHOTS=<another> cargo test -p piedmont --test air -- --ignored --nocapture
use piedmont::{engine::{flights::{self, kinds::Sort, Choice, Shown}, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, map::aside, Atlas, Dress, Fleet, Words};
use std::{collections::BTreeMap, path::Path, time::Instant};

const SIZE: [u32; 2] = [1600, 900];
#[test]
#[ignore = "needs a map with airports.json in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn aircraft_by_day_and_by_night() {
    let env = |k: &str, or: &str| std::env::var(k).unwrap_or(or.into());
    let (map, to) = (env("PIEDMONT_MAP", "/workspace/piedmont/data/sites/crofton-md"), env("PIEDMONT_SHOTS", &std::env::temp_dir().display().to_string()));
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[2].1.day, 1);
    let mut atlas = Atlas::new(Box::new(Disk::new(&files, "map")));
    let mut sun = Sun::default();
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    for _ in 0..60 { g.frame(1.0 / 60.0); }
    // nobody asked for any: there is none, and what asks whether there is takes no time
    assert!(g.world.flights.shown.is_empty());
    let mut fleet = Fleet::default();
    let ms = |t: Instant, n: u32| t.elapsed().as_secs_f64() * 1000.0 / f64::from(n);
    let t = Instant::now();
    for _ in 0..1000 { flights::tick(&mut g.world, 1.0 / 60.0); assert!(fleet.see(&g.world, SIZE, false).is_none()) }
    println!("off: {:.5} ms a picture", ms(t, 1000));
    assert!(ms(t, 1000) < 0.01);
    println!("{} airfields", g.world.flights.fields.len());
    assert!(g.world.flights.fields.len() > 5);
    g.world.wishes.flights = Some(Choice::Simulated);
    dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
    let canvas = gpu.canvas(SIZE);
    let view = canvas.create_view(&Default::default());
    for (when, hour) in [("day", "15:00"), ("night", "21:30")] {
        assert!(g.world.set_time(hour));
        let t = Instant::now();
        flights::tick(&mut g.world, 0.0);
        println!("{when}: {} aircraft, worked out in {:.1} ms", g.world.flights.shown.len(), ms(t, 1));
        assert!(g.world.flights.shown.len() > 20);
        let here = g.world.here();
        // what each picture of play costs once they are there; the longest has a new shape in it, or looks for new flights
        let mut all: Vec<[f64; 2]> = (0..600).map(|_| {
            g.world.date += 1000.0 / 60.0; g.world.time += 1.0 / 60.0;
            let t = Instant::now(); flights::tick(&mut g.world, 1.0 / 60.0); let a = ms(t, 1);
            let t = Instant::now(); let seen = fleet.see(&g.world, SIZE, false).unwrap(); let b = ms(t, 1);
            assert!(seen.strokes.len() <= 2400 && seen.lamps.len() <= 900); [a, b]
        }).collect();
        for (i, what) in ["worked out", "made ready to draw"].iter().enumerate() { all.sort_by(|a, b| a[i].total_cmp(&b[i])); println!("  {what}: {:.3} ms in the middle, {:.3} at 95 %, {:.3} at most", all[300][i], all[570][i], all[599][i]) }
        let mut shot = |g: &mut Game, eye: [f64; 3], at: [f64; 3], fov: f64, name: &str| {
            (g.world.camera.eye, g.world.camera.at, g.world.camera.up, g.world.camera.fov) = (eye, at, [0.0, 1.0, 0.0], fov);
            for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &view, SIZE); gpu::finish(&gpu).unwrap() }
            gpu::shot(&gpu, &canvas, Path::new(&format!("{to}/air-{when}-{name}.png"))).unwrap();
            println!("{when} {name}: {} triangles in {} draws", s.triangles, s.draws);
        };
        let mut near: BTreeMap<String, Shown> = BTreeMap::new();
        let far = |s: &Shown| (s.at[0] - here[0]).hypot(s.at[2] - here[2]);
        for c in g.world.flights.shown.values().filter(|c| !c.ground) { let e = near.entry(format!("{:?}{}", c.kind.sort, if c.kind.sort == Sort::Light && c.kind.wing.high { "-high" } else { "" })).or_insert_with(|| c.clone()); if far(c) < far(e) { *e = c.clone() } }
        assert!(near.len() > 2);
        for (sort, c) in &near {
            println!("  {sort}: {} {:.1} km off, {:.0} m up, {:.0} m/s, gear {:.1}", c.kind.id, far(c) / 1000.0, c.above, c.speed, c.gear);
            let right = flights::cross(c.nose, c.back);
            let from = |x: f64, y: f64, z: f64| -> [f64; 3] { std::array::from_fn(|i| c.at[i] + (c.nose[i] * x + right[i] * z) * c.kind.length + if i == 1 { y * c.kind.length } else { 0.0 }) };
            let mid: [f64; 3] = std::array::from_fn(|i| c.at[i] + c.back[i] * c.kind.axis);
            shot(&mut g, from(1.0, 0.25, 1.0), mid, 40.0, &format!("{}-front", sort.to_lowercase()));
            if c.kind.sort == Sort::Airliner { shot(&mut g, from(-1.1, -0.35, -0.9), mid, 40.0, "airliner-back"); shot(&mut g, from(14.0, -5.0, 2.0), mid, 14.0, "airliner-comes") }
        }
        // from the ground, and the whole of the sky toward the nearest that leaves a trail
        let eye = [here[0], here[1] + 30.0, here[2]];
        let high = g.world.flights.shown.values().filter(|c| c.above > 8000.0).min_by(|a, b| far(a).total_cmp(&far(b))).cloned();
        if let Some(c) = high { println!("  over head: {} {:.1} km off", c.kind.id, far(&c) / 1000.0); shot(&mut g, eye, [c.at[0], c.at[1] * 0.6, c.at[2]], 75.0, "sky") }
        if let Some(c) = near.values().min_by(|a, b| far(a).total_cmp(&far(b))) { shot(&mut g, eye, c.at, 50.0, "from-the-ground") }
        g.frame(1.0 / 60.0);
        for whole in [false, true] {
            if whole { atlas.see(&mut g.world, [here[0], -here[2], 0.035]) }
            atlas.settle(&gpu, &mut s, &mut g.world, SIZE);
            let words = Words { aside: aside(SIZE), ..Words::default() };
            for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, (!whole).then_some(&words), None, &view, SIZE); gpu::finish(&gpu).unwrap() }
            gpu::shot(&gpu, &canvas, Path::new(&format!("{to}/air-{when}-map-{}.png", if whole { "whole" } else { "small" }))).unwrap();
            if whole { atlas.show(&mut g.world, false); atlas.settle(&gpu, &mut s, &mut g.world, SIZE) }
        }
    }
    // and off again, nothing of it stays
    g.world.wishes.flights = None;
    flights::tick(&mut g.world, 1.0 / 60.0);
    assert!(g.world.flights.shown.is_empty() && fleet.see(&g.world, SIZE, false).is_none());
}
