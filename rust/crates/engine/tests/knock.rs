//! What the player got off is hit, thrown and shot at.
use piedmont_engine::{car::Controls, modes::place::From, physics::{Layer, Physics}, rapier3d::prelude::ColliderBuilder, rides::{Empty, Left}, Game};
/// a great slab, and one of these left in the middle of it, across the way of whoever comes from the west
fn left(id: &str) -> Game {
    let mut g = Game::bare();
    g.world.physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::cuboid(800.0, 0.1, 800.0), Layer::Terrain, false));
    g.world.set_mode(id, Some(From { at: [0.0, 0.1, 0.0], yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    pictures(&mut g, 60);
    g.world.alight().unwrap();
    assert!(g.world.left.len() == 1);
    g
}
fn pictures(g: &mut Game, n: u32) { for _ in 0..n { g.frame(1.0 / 60.0); } }
/// a car comes along at `v` m/s from 20 m away
fn drive(g: &mut Game, v: f64) {
    let at = g.world.left[0].stood.at;
    g.world.set_mode("drive", Some(From { at: [at[0] - 20.0, 0.2, at[2]], yaw: std::f64::consts::FRAC_PI_2, vel: [0.0; 3], exact: true })).unwrap();
    pictures(g, 30);
    let w = &mut g.world;
    w.car.as_ref().unwrap().shove(&mut w.physics, [v, 0.0, 0.0], [0.0; 3]);
    // (its foot stays on the pedal until it is there)
    for _ in 0..240 {
        let w = &mut g.world;
        let fast = w.car.as_ref().unwrap().velocity(&w.physics)[0];
        if w.here()[0] > at[0] - 3.5 { break }
        w.hands = Some(Controls { throttle: ((v - fast) * 0.5).clamp(0.1, 1.0), ..Default::default() });
        g.frame(1.0 / 60.0);
    }
    g.world.hands = Some(Controls::default())
}
fn lean(l: &Left) -> f64 { let Empty::Mode(m) = &l.what else { panic!() }; m.1.pitch.abs().max(m.1.roll.abs()) }
fn body(g: &Game) -> [f64; 3] { let c = g.world.physics.colliders.get(g.world.left[0].solid()).unwrap().translation(); [c.x, c.y, c.z].map(f64::from) }

#[test]
fn a_horse_is_run_over_and_gets_up() {
    let mut g = left("horse");
    drive(&mut g, 14.0);
    let mut most = 0.0f64;
    for _ in 0..240 { g.frame(1.0 / 60.0); most = most.max(lean(&g.world.left[0])) }
    let gone = g.world.left[0].stood.at[0];
    assert!(gone > 1.5, "{gone}");
    // the car was not stopped dead by it
    assert!(g.world.here()[0] > -2.0, "{:?}", g.world.here());
    pictures(&mut g, 1500);
    let l = &g.world.left[0];
    let b = body(&g);
    assert!(!l.busy() && lean(l) < 0.01 && l.stood.at[1].abs() < 0.3, "{most} {:?} {}", l.stood.at, lean(l));
    assert!((b[0] - l.stood.at[0]).hypot(b[2] - l.stood.at[2]) < 0.05, "{b:?} {:?}", l.stood.at);
}
#[test]
fn a_motorcycle_lies_where_it_fell_until_somebody_gets_on() {
    let mut g = left("motorcycle");
    drive(&mut g, 14.0);
    pictures(&mut g, 1600);
    let l = &g.world.left[0];
    assert!(!l.busy() && l.lies() && l.stood.at[0] > 1.0, "{:?} {}", l.stood.at, lean(l));
    let at = l.stood.at;
    g.world.set_mode("walk", Some(From { at: [at[0], at[1] + 0.1, at[2] + 1.4], yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    pictures(&mut g, 10);
    assert!(g.world.board() && g.world.mode() == "motorcycle");
    pictures(&mut g, 30);
    let s = &g.world.rider.as_ref().unwrap().state;
    assert!(s.roll.abs() < 0.3 && s.pitch.abs() < 0.3 && (s.at[0] - at[0]).abs() < 1.0, "{s:?}");
}
#[test]
fn whoever_drives_by_moves_nothing() {
    let mut g = left("bicycle");
    let was = g.world.left[0].stood.at;
    let at = [was[0] - 20.0, 0.2, was[2] + 3.4];
    g.world.set_mode("drive", Some(From { at, yaw: std::f64::consts::FRAC_PI_2, vel: [0.0; 3], exact: true })).unwrap();
    pictures(&mut g, 30);
    let w = &mut g.world;
    w.car.as_ref().unwrap().shove(&mut w.physics, [14.0, 0.0, 0.0], [0.0; 3]);
    pictures(&mut g, 240);
    let l = &g.world.left[0];
    assert!(l.stood.at == was && !l.busy() && !l.lies(), "{:?}", l.stood.at);
}
#[test]
fn a_car_that_was_left_is_shunted_and_parked_again() {
    let mut g = left("drive");
    let was = g.world.left[0].stood.at;
    drive(&mut g, 14.0);
    pictures(&mut g, 900);
    let l = &g.world.left[0];
    let Empty::Car(c) = &l.what else { panic!() };
    assert!(l.stood.at[0] > was[0] + 0.5, "{:?} {was:?}", l.stood.at);
    assert!(g.world.physics.bodies[c.0.body].is_fixed());
    // both have it to show
    assert!(g.world.dents(c.0.body) != [0; 8] && g.world.dents(g.world.car.as_ref().unwrap().body) != [0; 8]);
}
#[test]
fn a_blast_throws_and_a_burst_knocks_over() {
    let mut g = left("bicycle");
    let b = g.world.arms.numbers.blast;
    let at = g.world.left[0].stood.at;
    assert!(g.world.blast([at[0] - 3.0, 0.3, at[2]], b) > 0);
    pictures(&mut g, 900);
    assert!(g.world.left[0].stood.at[0] > at[0] + 2.0, "{:?}", g.world.left[0].stood.at);
    let mut g = left("motorcycle");
    let at = g.world.left[0].stood.at;
    // one round rocks it at most
    let shoot = |g: &mut Game| { g.world.bullet([at[0] - 8.0, 0.7, at[2]], [1.0, 0.0, 0.0], 50.0, 7.0, 0.1, [None, None]); };
    shoot(&mut g);
    pictures(&mut g, 300);
    assert!(!g.world.left[0].lies() && (g.world.left[0].stood.at[0] - at[0]).abs() < 1.5);
    for _ in 0..8 { shoot(&mut g); pictures(&mut g, 4) }
    pictures(&mut g, 900);
    assert!(g.world.left[0].stood.at[0] > at[0] + 0.5, "{:?}", g.world.left[0].stood.at);
}
