//! Whole drives against the TypeScript's car on the page's own Rapier (tools/car-fixtures.mjs): the same file, the same
//! ground, the same hands. The page's Rapier is a wasm of the same version.
use piedmont_engine::{car::{Car, Controls}, physics::{Layer, Physics, Terrain}, vehicles::Library};
use piedmont_core::jsmath::{cos, sin};

fn hill(x: f64, z: f64) -> f64 {
    let far = 0f64.max(1f64.min((x.abs() - 30.0) / 60.0));
    far * (2.5 * sin(x * 0.05) + 1.2 * cos(z * 0.07 + x * 0.02)) + if x > 24.0 && x < 26.0 { 0.08 } else { 0.0 }
}
fn hands(t: f64, way: f64) -> Controls {
    let c = |throttle, brake, steer, handbrake| Controls { throttle, brake, steer, handbrake, pitch: None };
    if t.floor() < 1.0 { return Controls::default() }
    match (t.floor() as usize - 1) % 8 { 0 => c(1.0, 0.0, 0.0, false), 1 => c(1.0, 0.0, 0.4 * way, false), 2 => c(0.6, 0.0, -0.7 * way, false), 3 => c(0.0, 1.0, 0.0, false), 4 => c(1.0, 0.0, way, true), 5 => c(0.0, 0.0, 0.0, false), 6 => c(0.0, 1.0, 0.3, false), _ => c(1.0, 0.0, 0.0, false) }
}
fn drive(id: &str, way: f64, rows: usize, wall: bool) -> Vec<[f64; 16]> {
    let mut d = Library::default().car(id, None).unwrap();
    // (the page's car has no rubber at the end of its springs)
    d.profile.bump_stop = Some(0.0);
    let (mut p, mut t, mut out) = (Physics::default(), Terrain::default(), vec![]);
    t.update(&mut p, 0.0, 0.0, 1000, &|x, z| Some(hill(x, z)), &[]);
    if wall { p.fixed([60.0, 0.0, 0.0], Physics::describe(rapier3d::prelude::ColliderBuilder::cuboid(1.0, 20.0, 60.0).friction(0.8).restitution(0.0), Layer::Structure, true)); }
    let mut c = Car::new(&mut p, d.spec, d.profile).unwrap();
    c.place(&mut p, [0.0, 1.2, 0.0], 0.3 * way);
    for i in 0..rows * 60 {
        c.control(hands(i as f64 / 120.0, way));
        c.tick(&mut p, 1.0 / 120.0, Some(&|_, _, z| 1.0 - 0f64.max(1f64.min((z.abs() - 12.0) / 1.0))));
        p.step();
        c.hit(&p);
        if i % 60 != 59 { continue }
        let ((at, q), v, s) = (c.pose(&p), c.velocity(&p), c.state);
        t.update(&mut p, at[0], at[2], 1000, &|x, z| Some(hill(x, z)), &[]);
        out.push([at[0], at[1], at[2], q[0], q[1], q[2], q[3], v[0], v[1], v[2], s.speed, s.slide, s.steer, s.wheelslip, s.damage, f64::from(s.grounded)]);
    }
    out
}
#[test]
fn drives_where_the_game_drives() {
    let mut all: Vec<(String, Vec<Vec<f64>>)> = vec![];
    for l in include_str!("fixtures/drives.txt").lines() {
        if l.starts_with("car ") { all.push((l.into(), vec![])) } else { all.last_mut().unwrap().1.push(l.split(' ').map(|v| v.parse().unwrap()).collect()) }
    }
    assert!(all.len() > 4);
    let mut bad = vec![];
    for (name, want) in &all {
        let f: Vec<&str> = name.split(' ').collect();
        let got = drive(f[1], f[2].parse().unwrap(), want.len(), f[3] == "1");
        let same = got.iter().zip(want).take_while(|(g, w)| g.iter().zip(w.iter()).all(|(g, w)| g.to_bits() == w.to_bits() || g == w)).count();
        let off = |n: usize| got.iter().zip(want).take(n).map(|(g, w)| (0..3).map(|i| (g[i] - w[i]).powi(2)).sum::<f64>().sqrt()).fold(0.0, f64::max);
        let far = want.iter().map(|w| w[0].hypot(w[2])).fold(0.0, f64::max);
        let line = format!("{name}: the same bits for {same} of {} half seconds; off by {:.2e} m at 5 s, {:.2e} m at 24 s, having been {far:.0} m away", want.len(), off(10), off(want.len()));
        println!("{line}");
        if same < want.len() { bad.push(line) }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

/// a stop from speed on the flat, m, with so much of the grip left
fn stop(weather: f64) -> f64 {
    let d = Library::default().car("drive", None).unwrap();
    let (mut p, mut t) = (Physics::default(), Terrain::default());
    t.update(&mut p, 0.0, 0.0, 1000, &|_, _| Some(0.0), &[]);
    let mut c = Car::new(&mut p, d.spec, d.profile).unwrap();
    c.place(&mut p, [0.0, 0.8, 0.0], 0.0);
    c.weather = weather;
    let (mut from, mut braking) = ([0.0; 3], false);
    for _ in 0..120 * 60 {
        let at = c.pose(&p).0;
        if !braking && c.state.speed > 15.0 { braking = true; from = at }
        if braking && c.state.speed < 0.5 { return (at[0] - from[0]).hypot(at[2] - from[2]) }
        c.control(if braking { Controls { throttle: 0.0, brake: 1.0, ..Controls::default() } } else { Controls { throttle: 0.6, brake: 0.0, ..Controls::default() } });
        c.tick(&mut p, 1.0 / 120.0, Some(&|_, _, _| 1.0));
        p.step();
        t.update(&mut p, at[0], at[2], 1000, &|_, _| Some(0.0), &[]);
    }
    f64::INFINITY
}
#[test]
fn ice_makes_a_stop_longer() {
    let (dry, ice) = (stop(1.0), stop(0.25));
    println!("{dry:.1} m dry, {ice:.1} m on ice");
    assert!(ice.is_finite() && ice > dry * 1.3);
}
