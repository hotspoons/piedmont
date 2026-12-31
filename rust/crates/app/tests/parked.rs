//! Parked cars of a real map: struck by missiles they stay struck, and none stands where a stunt is. The same on a flat map
//! with every way to hit one is engine/tests/parked_hits.rs.
use piedmont::{engine::{car::V, modes::place::From, parked::Key, stunts::inside, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::SEASONS, Dress};
use std::collections::BTreeMap;
const DT: f64 = 1.0 / 60.0;

fn hang(g: &mut Game, at: V) {
    let r = g.world.rider.as_mut().unwrap();
    r.moved = true;
    (r.state.at, r.state.yaw, r.state.roll, r.state.pitch, r.state.vel, r.state.speed, r.state.grounded) = (at, 0.0, 0.0, 0.0, [0.0; 3], 0.0, false);
}
#[test]
#[ignore = "needs data/sites/crofton-bowie-md and a card, or VK_DRIVER_FILES with one of software"]
fn struck_cars_stay_struck_on_a_real_map() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-bowie-md".into());
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let mut g = Game::new(Start { traffic: 40, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.world.wishes.stunts = true;
    g.ready(true).unwrap();
    let home = g.world.here();
    g.world.set_mode("helicopter", Some(From { at: [home[0], home[1] + 60.0, home[2]], yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    let mut go = |g: &mut Game, at: V, n: usize| for i in 0..n { hang(g, at); g.frame(DT); dress.sync(&gpu, &mut s, g.world.site.as_mut(), true); /* (what goes to the card is let go of when it has it, and nothing is drawn here) */ if i % 100 == 99 { gpu::finish(&gpu).unwrap() } };
    // the fullest place there is about
    let mut best: (usize, V) = (0, home);
    for i in 0..9 {
        let at = [home[0] + f64::from(i % 3 - 1) * 500.0, home[1] + 60.0, home[2] + f64::from(i / 3 - 1) * 500.0];
        go(&mut g, at, 150);
        let some: Vec<V> = g.world.parked(at[0], at[2], 350.0).map(|c| c.at).collect();
        for c in &some { let n = some.iter().filter(|o| (o[0] - c[0]).hypot(o[2] - c[2]) < 25.0).count(); if n > best.0 { best = (n, *c) } }
    }
    let (n, mid) = best;
    println!("{n} cars within 25 m of {:.0?}", mid);
    assert!(n >= 5, "nowhere have five parked together");
    let over = [mid[0], mid[1] + 60.0, mid[2] + 60.0];
    go(&mut g, over, 200);
    let were: BTreeMap<Key, V> = g.world.parked(mid[0], mid[2], 60.0).map(|c| (c.key(), c.at)).collect();
    let own = g.world.barrels(true)[0].own;
    for at in were.values().filter(|c| (c[0] - mid[0]).hypot(c[2] - mid[2]) < 25.0).copied().collect::<Vec<_>>() {
        let was = g.world.arms.landed;
        let d = [0, 1, 2].map(|i| at[i] + if i == 1 { 0.6 } else { 0.0 } - over[i]);
        let l = d.iter().map(|v| v * v).sum::<f64>().sqrt();
        g.world.launch(over, d.map(|v| v / l), 0.0, 600.0, own);
        for _ in 0..400 { go(&mut g, over, 1); if g.world.arms.landed > was { break } }
        assert!(g.world.arms.landed > was);
    }
    let struck: Vec<V> = g.world.standing.loose.values().map(|l| l.car.at).collect();
    println!("{} of {} struck", struck.len(), were.len());
    assert!(struck.len() >= 5);
    let back = |g: &Game| struck.iter().filter(|p| g.world.parked(p[0], p[2], 1.2).next().is_some()).count();
    for i in 0..30 { go(&mut g, over, 600); assert_eq!(back(&g), 0, "after {} s", (i + 1) * 10) }
    for (x, z) in [(200.0, 0.0), (-280.0, 0.0), (0.0, 290.0)] {
        go(&mut g, [mid[0] + x, over[1], mid[2] + z], 600);
        assert_eq!(back(&g), 0, "from {x} {z}");
        go(&mut g, over, 600);
        assert_eq!(back(&g), 0, "back from {x} {z}");
    }
    // far off, with one's back to it, it fills again
    let far = [mid[0] + 420.0, over[1], mid[2]];
    for _ in 0..600 { let c = &mut g.world.camera; (c.taken, c.eye, c.at) = (true, far, [far[0] + 100.0, far[1], far[2]]); go(&mut g, far, 1) }
    println!("{} of {} are back once one is 420 m off and looks away", back(&g), struck.len());
    // and nobody is parked on what is driven
    let all = g.world.stunts().map_or(vec![], |s| s.list.clone());
    // (some of each kind, from all over the map: there are a thousand)
    let mut kinds: BTreeMap<&str, usize> = BTreeMap::new();
    let list: Vec<_> = all.iter().filter(|f| { let n = kinds.entry(&f.piece).or_default(); *n += 1; *n <= 5 }).collect();
    let mut looked = 0;
    for f in list.iter().copied() {
        go(&mut g, [f.at[0] + 130.0, home[1] + 90.0, -f.at[1]], 300);
        let q = f.under();
        let on: Vec<V> = g.world.parked(f.at[0], -f.at[1], 220.0).map(|c| c.at).collect();
        looked += on.len();
        let (a, b) = (f.port(true, 0.0), f.port(false, 0.0));
        // (straight on from both its ends as well)
        let way = |p: &V, e: &piedmont::engine::stunts::Pose, k: f64| { let d = [p[0] - e.at[0], -p[2] - e.at[1]]; let (l, r) = ((d[0] * e.way[0] + d[1] * e.way[1]) * k, d[1] * e.way[0] - d[0] * e.way[1]); (0.0..70.0).contains(&l) && r.abs() < 5.0 };
        for p in &on { assert!(!inside(&q, p[0], -p[2]) && !way(p, &a, -1.0) && !way(p, &b, 1.0), "{} at {:.0?}: somebody is parked at {p:.0?}", f.name, f.at) }
    }
    println!("{} stunts, {looked} cars parked round about them, none in the way", list.len());
}
/// Every parked car of the fullest place is struck, and for a minute after nobody's middle goes under the ground.
#[test]
#[ignore = "needs data/sites/crofton-bowie-md and a card, or VK_DRIVER_FILES with one of software"]
fn nobody_goes_through_the_ground_of_a_real_map() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-bowie-md".into());
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    let home = g.world.here();
    g.world.set_mode("helicopter", Some(From { at: [home[0], home[1] + 60.0, home[2]], yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    let mut go = |g: &mut Game, at: V, n: usize| for _ in 0..n { hang(g, at); g.frame(DT); dress.sync(&gpu, &mut s, g.world.site.as_mut(), true) };
    let mut best: (usize, V) = (0, home);
    for i in 0..9 {
        let at = [home[0] + f64::from(i % 3 - 1) * 500.0, home[1] + 60.0, home[2] + f64::from(i / 3 - 1) * 500.0];
        go(&mut g, at, 150);
        let some: Vec<V> = g.world.parked(at[0], at[2], 350.0).map(|c| c.at).collect();
        for c in &some { let n = some.iter().filter(|o| (o[0] - c[0]).hypot(o[2] - c[2]) < 40.0).count(); if n > best.0 { best = (n, *c) } }
    }
    let mid = best.1;
    let over = [mid[0], mid[1] + 60.0, mid[2] + 60.0];
    go(&mut g, over, 200);
    let all: Vec<V> = g.world.parked(mid[0], mid[2], 40.0).map(|c| c.at).collect();
    assert!(all.len() >= 5, "nowhere have five parked together");
    let own = g.world.barrels(true)[0].own;
    let (mut seen, mut gone) = (std::collections::HashSet::new(), vec![]);
    for i in 0..all.len() * 15 + 3600 {
        // (four a second)
        if i % 15 == 0 { if let Some(c) = all.get(i / 15) {
            let d = [0, 1, 2].map(|k| c[k] + [0.8, 0.6, 0.8][k] - over[k]);
            let l = d.iter().map(|v| v * v).sum::<f64>().sqrt();
            g.world.launch(over, d.map(|v| v / l), 0.0, 600.0, own)
        } }
        go(&mut g, over, 1);
        let w = &g.world;
        let s = w.site.as_ref().unwrap();
        for (k, l) in &w.standing.loose {
            let Some(b) = l.body().and_then(|b| w.physics.bodies.get(b)) else { continue };
            let p = [b.translation().x, b.translation().y, b.translation().z].map(f64::from);
            if s.level(p[0], p[2], p[1] + 2.0).is_some_and(|y| p[1] < y - 0.1) && seen.insert(*k) { gone.push(format!("{:.1} s at {p:.1?}: ground {:.1?}, nothing {}, solid {}, asleep {}, {:.1} m/s", i as f64 * DT, s.ground(p[0], p[2]), s.nothing(p[0], p[2]), w.terrain.has(p[0], p[2]), b.is_sleeping(), b.linvel().length())) }
        }
    }
    let w = &g.world;
    let awake = w.standing.loose.values().filter(|l| l.body().and_then(|b| w.physics.bodies.get(b)).is_some_and(|b| !b.is_sleeping())).count();
    let steep = all.iter().filter_map(|c| { let y = |x: f64, z: f64| w.ground(c[0] + x, c[2] + z); Some((y(3.0, 0.0)? - y(-3.0, 0.0)?).hypot(y(0.0, 3.0)? - y(0.0, -3.0)?) / 6.0 * 100.0) }).fold(0.0, f64::max);
    println!("{map}: {} struck of {}, on ground up to {steep:.0} % steep, {} went under, {awake} still awake a minute later", w.standing.loose.len(), all.len(), gone.len());
    for g in gone.iter().take(8) { println!("   {g}") }
    assert!(gone.is_empty(), "{} went under the ground", gone.len());
    assert_eq!(awake, 0, "they never come to rest");
}
