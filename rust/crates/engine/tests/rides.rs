//! Out of the car and into everything else, by the keys.
use piedmont_engine::{modes::{place::From, row::Motion}, physics::{Layer, Physics}, rapier3d::prelude::ColliderBuilder, Game};

/// a great slab with a wall on it, and somebody on foot
fn slab() -> Game {
    let mut g = Game::bare();
    g.world.physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::cuboid(800.0, 0.1, 800.0), Layer::Terrain, false));
    g.world.physics.fixed([0.0, 2.0, -20.0], Physics::describe(ColliderBuilder::cuboid(30.0, 4.0, 0.3), Layer::Structure, false));
    g.world.set_mode("walk-third", Some(From { at: [0.0, 0.2, 0.0], yaw: 0.0, vel: [0.0; 3], exact: false })).unwrap();
    g.world.told.clear();
    g
}
fn play(g: &mut Game, keys: &[&str], seconds: f64) {
    for k in keys { g.world.input.press(k) }
    for _ in 0..(seconds * 60.0) as usize { g.frame(1.0 / 60.0); }
    for k in keys { g.world.input.release(k) }
    g.frame(1.0 / 60.0);
}
#[test]
fn somebody_walks_and_a_wall_stops_them() {
    let mut g = slab();
    play(&mut g, &["KeyW"], 2.0);
    let a = g.world.here();
    assert!(a[2] < -2.0 && a[2] > -5.0 && (a[1] - 0.1).abs() < 0.02, "{a:?}");
    play(&mut g, &["KeyW", "ShiftLeft"], 6.0);
    let b = g.world.here();
    assert!(b[2] < -18.5 && b[2] > -19.7, "{b:?}");
    // the camera is behind them, over the ground
    let e = g.world.camera.eye;
    assert!(e[2] > b[2] + 1.0 && e[1] > 1.0, "{e:?}");
}
#[test]
fn a_car_is_got_into_driven_and_got_out_of() {
    let mut g = slab();
    let w = &mut g.world;
    let def = w.library.car("drive", None).unwrap();
    // (this slab is no map, so the car is put there by hand)
    w.set_mode("drive", Some(From { at: [3.0, 0.0, 6.0], yaw: std::f64::consts::FRAC_PI_2, vel: [0.0; 3], exact: true })).unwrap();
    assert_eq!((w.mode(), def.id.as_str()), ("drive", "drive"));
    play(&mut g, &[], 1.0);
    play(&mut g, &["KeyG"], 0.1);
    assert_eq!((g.world.mode(), g.world.left.len()), ("walk-third", 1));
    assert_eq!(g.world.told.iter().map(|t| t.kind).collect::<Vec<_>>(), ["change", "exit", "change"]);
    let (at, car) = (g.world.here(), g.world.left[0].stood.at);
    let d = (at[0] - car[0]).hypot(at[2] - car[2]);
    assert!(d > 1.0 && d < 2.5, "{d} from the middle of it");
    assert!(g.world.board.prompt.as_ref().is_some_and(|p| p.starts_with("Get in")), "{:?}", g.world.board.prompt);
    // it is solid and stays where it is
    play(&mut g, &["KeyD"], 2.0);
    assert_eq!(g.world.left[0].stood.at, car);
    g.world.told.clear();
    play(&mut g, &["KeyA"], 0.4);
    play(&mut g, &["KeyG"], 0.1);
    if g.world.mode() != "drive" { panic!("{:?} {:?}", g.world.here(), g.world.said) }
    assert_eq!(g.world.told.iter().map(|t| t.kind).collect::<Vec<_>>(), ["enter", "change"]);
    let from = g.world.here();
    play(&mut g, &["KeyW"], 3.0);
    assert!(g.world.here()[0] > from[0] + 10.0);
    // nobody steps out at that speed
    play(&mut g, &["KeyG"], 0.1);
    assert_eq!(g.world.mode(), "drive");
    assert!(g.world.said.iter().any(|s| s == "stop first"));
}
#[test]
fn tab_goes_round_everything_and_each_of_them_moves() {
    let mut g = slab();
    let all = g.world.offered();
    assert!(all.len() > 12, "{all:?}");
    let mut been = vec![];
    for _ in 0..all.len() {
        play(&mut g, &["Tab"], 0.05);
        let id = g.world.mode().to_string();
        let from = g.world.here();
        // (R is up in the air, and on the ground the way back to the road)
        let up = matches!(g.world.input.scheme.as_str(), "rotor" | "wing" | "flap");
        play(&mut g, if up { &["KeyW", "KeyR"] } else { &["KeyW"] }, 1.5);
        let to = g.world.here();
        assert!(to.iter().all(|v| v.is_finite()) && to[1] > -0.2, "{id}: {to:?}");
        assert!((to[0] - from[0]).hypot(to[2] - from[2]).hypot(to[1] - from[1]) > 0.5, "{id} stood still");
        been.push(id);
    }
    // on dry land there are no boats, and walking as one sees it oneself is a view (C) and no vehicle
    let boat = |id: &String| g.world.library.row(id).is_ok_and(|r| matches!(r.motion, Motion::Boat(_)));
    let mut dry: Vec<_> = all.iter().filter(|i| !boat(i) && *i != "walk").cloned().collect();
    been.sort();
    been.dedup();
    dry.sort();
    assert_eq!(been, dry);
}
#[test]
fn the_same_keys_are_the_same_walk() {
    let end = || { let mut g = slab(); play(&mut g, &["KeyW", "KeyE"], 2.0); play(&mut g, &["Tab"], 0.05); play(&mut g, &["KeyW", "KeyD"], 3.0); (g.world.mode().to_string(), g.world.here().map(f64::to_bits)) };
    assert_eq!(end(), end());
}
