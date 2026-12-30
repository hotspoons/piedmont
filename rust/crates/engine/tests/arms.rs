//! Guns and missiles. What is fired leaves what it is fired from: every rail and every barrel of everything armed, standing,
//! at full speed and in a turn, against the real colliders (`apps/game/test/tubes.test.ts`); and what a blast does.
use piedmont_engine::{arms::{Barrel, Blast}, car::V, fight::Act, modes::{place::From, row::Medium}, physics::{Layer, Physics}, rapier3d::prelude::ColliderBuilder, stand::Post, vehicles::Library, Game};
const F: f64 = 1.0 / 60.0;
const UP: f64 = 200.0;

/// nothing but the vehicle, `up` over a great slab
fn game(id: &str, up: f64) -> Game {
    let mut g = Game::bare();
    g.world.physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::cuboid(800.0, 0.1, 800.0), Layer::Terrain, false));
    g.world.set_mode(id, Some(From { at: [0.0, up, 0.0], yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    g
}
fn armed(missiles: bool) -> Vec<String> { let l = Library::default(); let all: Vec<String> = l.ids().map(String::from).collect(); all.into_iter().filter(|i| l.row(i).is_ok_and(|r| if missiles { r.rockets.is_some() } else { r.guns.is_some() })).collect() }
fn unit(a: V) -> V { let l = a.iter().map(|v| v * v).sum::<f64>().sqrt(); a.map(|v| v / l) }
fn dot(a: V, b: V) -> f64 { (0..3).map(|i| a[i] * b[i]).sum() }
/// its nose, swung `by` rad to the right about its own up
fn swung(b: &Barrel, by: f64) -> V {
    let (f, u) = (b.nose, b.up);
    let r = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
    unit([0, 1, 2].map(|i| f[i] * by.cos() + r[i] * by.sin()))
}
/// how fast (of its best), how it turns, rad/s, how it leans and how its nose stands
const WAYS: [(&str, f64, f64, f64, f64); 4] = [("standing", 0.0, 0.0, 0.0, 0.0), ("at full speed", 1.0, 0.0, 0.0, -0.3), ("in a turn to the right", 0.8, 0.9, 0.45, -0.1), ("in a turn to the left", 0.8, -0.9, -0.45, -0.1)];
/// It flies that way, and every rail fires in turn as fast as it goes, straight ahead and swung as far as it may be. How
/// many went off, by rail. `tell`: whether the missile knows what fired it.
fn fly(id: &str, (_, k, turn, roll, pitch): (&str, f64, f64, f64, f64), tell: bool) -> Vec<u32> {
    let mut g = game(id, UP);
    let fast = k * if g.world.rider.as_ref().unwrap().row.medium == Medium::Air { 80.0 } else { 30.0 };
    let mut bad = vec![0; g.world.barrels(true).len()];
    assert!(!bad.is_empty(), "{id} has no rails");
    let (mut at, mut yaw) = ([0.0, UP, 0.0], 0.0f64);
    let go = |g: &mut Game, at: &mut V, yaw: &mut f64| {
        *yaw += turn * F;
        let v = [yaw.sin() * fast, 0.0, -yaw.cos() * fast];
        *at = [0, 1, 2].map(|i| at[i] + v[i] * F);
        // (moved by hand: what is asked here is not how it flies)
        let r = g.world.rider.as_mut().unwrap();
        r.moved = true;
        (r.state.at, r.state.yaw, r.state.roll, r.state.pitch, r.state.vel, r.state.speed, r.state.grounded) = (*at, *yaw, roll, pitch, v, fast, false);
        g.frame(F);
    };
    for _ in 0..10 { go(&mut g, &mut at, &mut yaw) }
    for i in 0..bad.len() { for swing in [0.0, 1.0, -1.0] { for _ in 0..4 {
        let b = g.world.barrels(true)[i];
        let (dir, was) = (swung(&b, swing * b.cone), g.world.arms.landed);
        g.world.launch(b.from, dir, dot(b.vel, dir).max(0.0), 3000.0, if tell { b.own } else { [None; 2] });
        for _ in 0..30 { go(&mut g, &mut at, &mut yaw) }
        bad[i] += g.world.arms.landed - was;
        g.world.arms.missiles.clear();
    } } }
    bad
}
#[test]
fn every_missile_leaves_its_rail() {
    let all = armed(true);
    assert!(all.iter().any(|i| i == "helicopter") && all.iter().any(|i| i == "jet"), "{all:?}");
    for id in &all { for w in WAYS { let bad = fly(id, w, true); assert!(bad.iter().all(|n| *n == 0), "{id} {}: {bad:?}", w.0) } }
}
#[test]
fn because_what_fired_it_is_no_target_and_told_nothing_the_helicopter_shoots_itself() {
    let all: Vec<_> = WAYS.iter().map(|w| fly("helicopter", *w, false)).collect();
    assert!(all.iter().flatten().sum::<u32>() > 0, "this could not see the fault it is here for: {all:?}");
}
#[test]
fn the_keys_fire_every_rail_in_turn() {
    for id in armed(true) {
        let mut g = game(&id, UP);
        for _ in 0..10 { g.frame(F); }
        let rails = g.world.barrels(true).len() as u32;
        let mut from = vec![];
        for n in 0..rails * 3 {
            g.world.input.press("KeyX");
            g.frame(F);
            g.world.input.release("KeyX");
            assert_eq!(g.world.arms.fired, n + 1, "{id}");
            // (which side of its nose it is on)
            let (m, b) = (g.world.arms.missiles.last().unwrap().at, g.world.barrels(true));
            from.push((0..b.len()).min_by(|i, k| { let d = |i: usize| { let q = [0, 1, 2].map(|c| m[c] - b[i].from[c]); dot(q, q) - dot(q, b[i].nose).powi(2) }; d(*i).total_cmp(&d(*k)) }).unwrap() as u32);
            for _ in 0..16 { g.frame(F); }
            assert_eq!(g.world.arms.landed, 0, "{id}: missile {n} went off at {:?}", g.world.arms.last);
        }
        for r in 0..rails { assert_eq!(from.iter().filter(|f| **f == r).count(), 3, "{id}: {from:?}") }
    }
}
#[test]
fn and_it_still_meets_what_stands_in_its_way() {
    let mut g = game("helicopter", UP);
    let p = Post { ..Post::new([0.0, -20.0], UP - 2.0, 1.0, 5.0) };
    g.world.plant(&p);
    for _ in 0..5 { g.frame(F); }
    let own = g.world.barrels(true)[0].own;
    g.world.launch([0.0, UP + 0.6, 0.0], [0.0, 0.0, -1.0], 0.0, 3000.0, own);
    for _ in 0..30 { g.frame(F); }
    let at = g.world.arms.last.expect("it went through");
    assert!(g.world.arms.landed == 1 && (at[2] + 18.9).abs() < 0.1, "{at:?}");
}
/// All round a helicopter and near and far below it: what it fires at what one looks at goes off there, or it is not fired, and one is told.
#[test]
fn a_missile_goes_where_one_looks_or_stays_on_its_rail() {
    let mut g = game("helicopter", 60.0);
    let at = [0.0, 60.0, 0.0];
    let hang = |g: &mut Game| { let r = g.world.rider.as_mut().unwrap(); r.moved = true; (r.state.at, r.state.yaw, r.state.roll, r.state.pitch, r.state.vel, r.state.speed, r.state.grounded) = (at, 0.0, 0.0, 0.0, [0.0; 3], 0.0, false) };
    for _ in 0..10 { hang(&mut g); g.frame(F); }
    let mut n = [0; 2];
    // (the first: a car in the traffic of a real map, behind it to the right, which one from a test was to hit; it went off 73 m from there)
    let round = (0..16).flat_map(|k| [30.0, 95.0, 220.0].map(|far| { let a = f64::from(k) * std::f64::consts::TAU / 16.0; [a.sin() * far, 0.1, -a.cos() * far] }));
    for to in std::iter::once([43.0, 0.1, 83.0]).chain(round) {
        let (fired, landed) = (g.world.arms.fired, g.world.arms.landed);
        g.world.said.clear();
        let c = &mut g.world.camera;
        (c.taken, c.eye, c.at) = (true, [at[0], at[1] + 4.0, at[2] + 13.0], to);
        let can = g.world.reaches(true, to);
        g.world.input.press("KeyX");
        for i in 0..600 {
            hang(&mut g); g.frame(F);
            if i % 60 == 0 { g.world.input.release("KeyX") }
            // (pressed again and again it is said once, and once more after some seconds)
            if !can && i < 240 && i % 60 == 59 { g.world.input.press("KeyX") }
            if g.world.arms.landed > landed || !can && i > 380 { break }
        }
        assert_eq!((g.world.arms.fired - fired, g.world.said.len()), if can { (1, 0) } else { (0, 1) }, "at {to:?}");
        if can { let l = g.world.arms.last.unwrap(); let off = (l[0] - to[0]).hypot(l[2] - to[2]); assert!(g.world.arms.landed > landed && off < 3.0, "at {to:?}: it went off {off:.1} m from there, {l:?}") }
        n[usize::from(can)] += 1;
        if to == [43.0, 0.1, 83.0] { assert!(!can) }
        // ahead, and to both sides
        if to[2] <= 0.0 { assert!(can, "{to:?}") }
    }
    println!("{} it can fire at, {} it cannot", n[1], n[0]);
    assert!(n[0] > 5 && n[1] > 25, "{n:?}");
}
#[test]
fn a_round_leaves_its_barrel() {
    let all = armed(false);
    assert!(all.len() >= 3, "{all:?}");
    for id in all {
        let mut g = game(&id, UP);
        for _ in 0..5 { g.frame(F); }
        for b in g.world.barrels(false) { for k in [0.0, 1.0, -1.0] { assert_eq!(g.world.bullet(b.from, swung(&b, k * b.cone), 60.0, 7.0, 0.12, b.own), None, "{id} {k}") } }
    }
}
#[test]
fn a_cars_missile_leaves_the_launcher_whichever_way_it_points() {
    for id in Library::default().tabs().into_iter().filter(|i| Library::default().is_car(i)) { for fast in [0.0, 60.0] { for i in 0..8 {
        let mut g = game(&id, 0.3);
        for _ in 0..40 { g.frame(F); }
        let w = &mut g.world;
        w.car.as_ref().unwrap().shove(&mut w.physics, [0.0, 0.0, -fast], [0.0; 3]);
        g.frame(F);
        g.world.camera.yaw = f64::from(i) * std::f64::consts::FRAC_PI_4;
        g.world.input.press("ControlLeft"); g.world.input.press("Space");
        g.frame(F);
        assert_eq!(g.world.arms.fired, 1, "{id}");
        for _ in 0..26 { g.frame(F); }
        assert_eq!(g.world.arms.landed, 0, "{id} at {fast}, {i} eighths round: {:?}", g.world.arms.last);
        let m = g.world.arms.missiles[0];
        assert!(m.flown > 50.0, "{}", m.flown);
        // and its guns hit nothing of its own either: what they hit is the ground, far off
        assert!(!g.world.arms.unheard.iter().any(|n| matches!(n.0, piedmont_engine::arms::Noise::Hit { metal: true })), "{id}");
    } } }
}
#[test]
fn a_blast_throws_a_car_and_people_and_breaks_what_stands_there() {
    let mut g = game("drive", 0.3);
    for _ in 0..60 { g.frame(F); }
    let here = g.world.here();
    g.world.people.stand([here[0] + 12.0, here[2] + 4.0], 0.0);
    g.world.people.stand([here[0] + 60.0, here[2]], 0.0);
    // a sign's pole by the blast, one far off, and a trunk that is too much for it
    let post = |x: f64, kj: f64| Post::new([x, here[2] - 3.0], 0.1, 0.1, 3.0).breaks(kj, 60.0);
    for (x, kj) in [(here[0] + 8.0, 45.0), (here[0] + 40.0, 45.0), (here[0] + 9.0, 9e6)] { g.world.plant(&post(x, kj)) }
    let n = g.world.blast([here[0] + 6.0, 0.3, here[2]], Blast::default());
    assert_eq!(n, 3, "the car, somebody and a pole");
    assert!(g.world.people.all[0].body.act == Act::Down && g.world.people.all[1].body.act == Act::Ready && g.world.solid.wreck.all.len() == 1);
    let mut high = 0f64;
    for _ in 0..240 { g.frame(F); high = high.max(g.world.here()[1]); }
    let w = &g.world;
    assert!(high > here[1] + 0.6 && w.car.as_ref().unwrap().state.damage > 0.05, "{high} {}", w.car.as_ref().unwrap().state.damage);
    assert!((w.people.all[0].at[0] - here[0] - 12.0).hypot(w.people.all[0].at[1] - here[2] - 4.0) > 1.0);
}
#[test]
fn a_burst_knocks_somebody_down_and_the_gun_keeps_its_time() {
    let mut g = game("drive", 0.3);
    for _ in 0..60 { g.frame(F); }
    let at = g.world.here();
    g.world.people.stand([at[0] + 0.55, at[2] - 25.0], 0.0);
    g.world.input.press("Space");
    let mut hit = 0;
    for _ in 0..120 { g.frame(F); hit += g.world.arms.unheard.drain(..).filter(|n| matches!(n.0, piedmont_engine::arms::Noise::Gun)).count() }
    assert!((26..=30).contains(&hit), "{hit} rounds in two seconds");
    // (three rounds knock them over, and the others go where they stood)
    assert!(g.world.people.all[0].body.floored() && g.world.people.all[0].body.health < 30.0, "{:?}", g.world.people.all[0].body);
    g.world.input.release("Space");
    for _ in 0..30 { g.frame(F); }
    assert!(g.world.arms.streaks.is_empty() && g.world.arms.flashes.is_empty());
}
