//! Animals bite, graze and leave heaps, by the keys: `modes/mouth.ts` and `tickBeast` of the web game.
use piedmont_engine::{modes::place::From, mouth::{muzzle, Does, Heard}, physics::{Layer, Physics}, rapier3d::prelude::ColliderBuilder, rides::Empty, Game};

/// a great slab, and the player on it as an animal that looks north
fn field(id: &str) -> Game {
    let mut g = Game::bare();
    g.world.physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::cuboid(800.0, 0.1, 800.0), Layer::Terrain, false));
    g.world.set_mode(id, Some(From { at: [0.0, 0.1, 0.0], yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    pictures(&mut g, 30);
    g
}
fn pictures(g: &mut Game, n: usize) { for _ in 0..n { g.frame(1.0 / 60.0); } }
fn tap(g: &mut Game, key: &str, then: usize) { g.world.input.press(key); g.frame(1.0 / 60.0); g.world.input.release(key); pictures(g, then) }
fn far(g: &Game) -> f64 { muzzle(&g.world.rider.as_ref().unwrap().row) }
fn does(g: &Game) -> Does { g.world.rider.as_ref().unwrap().mouth.does }
fn heard(g: &mut Game) -> Vec<Heard> { std::mem::take(&mut g.world.heaps.unheard).into_iter().map(|h| h.0).collect() }

#[test]
fn whoever_stands_before_it_is_bitten_once_and_shoved() {
    for (id, hurt) in [("horse", 18.0), ("deer", 10.0), ("fox", 6.0)] {
        let mut g = field(id);
        let ahead = -(far(&g) + 0.6);
        g.world.people.stand([0.0, ahead], 1.0);
        let whole = g.world.people.all[0].body.health;
        tap(&mut g, "KeyJ", 5);
        assert_eq!((g.world.people.all[0].body.health, does(&g)), (whole, Does::Bite), "{id}: before the teeth close");
        let head = g.world.rider.as_ref().unwrap().state.mouth;
        assert!(head.k > 0.3 && head.y > 0.8 && head.yaw.abs() < 0.05, "{id}: {head:?}");
        pictures(&mut g, 60);
        assert_eq!(whole - g.world.people.all[0].body.health, hurt, "{id}");
        assert!(g.world.people.all[0].at[1] < ahead - 0.02, "{id}: {:?}", g.world.people.all[0].at);
        assert_eq!((heard(&mut g), does(&g)), (vec![Heard::Bite], Does::Nothing), "{id}");
    }
}
#[test]
fn nobody_behind_it_or_out_of_its_reach_is_bitten_and_it_grazes_until_it_walks() {
    let mut g = field("horse");
    let f = far(&g);
    g.world.people.stand([0.0, 1.5], 1.0);
    g.world.people.stand([0.0, -(f + 1.4)], 1.0);
    tap(&mut g, "KeyJ", 240);
    assert!(g.world.people.all.iter().all(|p| p.body.health == 60.0) && does(&g) == Does::Graze);
    let m = g.world.rider.as_ref().unwrap().state.mouth;
    assert!(m.k == 1.0 && m.y == 0.0, "{m:?}");
    let crops = heard(&mut g);
    assert!(crops.len() > 1 && crops.iter().all(|h| *h == Heard::Crop), "{crops:?}");
    g.world.input.press("KeyW");
    pictures(&mut g, 40);
    assert!(does(&g) == Does::Nothing && g.world.rider.as_ref().unwrap().state.mouth.k == 0.0 && g.world.here()[2] < -0.3);
}
#[test]
fn a_horse_that_is_bitten_runs_from_it_and_then_stands_where_it_is_solid() {
    let mut g = field("deer");
    let row = g.world.library.row("horse").unwrap();
    // (this slab is no map, so the horse is left there by somebody who got off it)
    let deer = far(&g);
    g.world.set_mode("horse", Some(From { at: [0.0, 0.1, -(deer + 0.4 + row.size[1] / 2.0)], yaw: std::f64::consts::FRAC_PI_2, vel: [0.0; 3], exact: true })).unwrap();
    pictures(&mut g, 30);
    g.world.alight().unwrap();
    g.world.set_mode("deer", Some(From { at: [0.0, 0.1, 0.0], yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    pictures(&mut g, 2);
    let from = g.world.left[0].stood.at;
    tap(&mut g, "Mouse0", 60);
    assert!(g.world.left[0].runs(), "{from:?} {:?}", g.world.here());
    pictures(&mut g, 300);
    let l = &g.world.left[0];
    let Empty::Mode(m) = &l.what else { panic!() };
    assert!(!l.runs() && l.stood.at[2] < from[2] - 10.0 && m.1.at == l.stood.at && m.1.speed == 0.0, "{from:?} {:?}", l.stood.at);
    let body = g.world.physics.colliders.get(l.solid()).unwrap().translation();
    assert!((f64::from(body.x) - l.stood.at[0]).hypot(f64::from(body.z) - l.stood.at[2]) < 0.05, "{body:?} {:?}", l.stood.at);
}
#[test]
fn a_car_gets_a_dent_and_a_wall_none() {
    let mut g = field("horse");
    let at = [0.0, 0.1, -(far(&g) + 1.4)];
    g.world.set_mode("drive", Some(From { at, yaw: std::f64::consts::FRAC_PI_2, vel: [0.0; 3], exact: true })).unwrap();
    pictures(&mut g, 60);
    g.world.alight().unwrap();
    g.world.set_mode("horse", Some(From { at: [0.0, 0.1, 0.0], yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    pictures(&mut g, 2);
    tap(&mut g, "KeyJ", 40);
    let Empty::Car(c) = &g.world.left[0].what else { panic!() };
    assert!((c.0.state.damage - 0.05).abs() < 1e-9, "{}", c.0.state.damage);
    assert_eq!(heard(&mut g), [Heard::Metal]);
    // a wall is nothing to bite: there it grazes
    let mut g = field("horse");
    let z = -(far(&g) + 0.9);
    g.world.physics.fixed([0.0, 2.0, z], Physics::describe(ColliderBuilder::cuboid(5.0, 2.0, 0.2), Layer::Structure, false));
    tap(&mut g, "KeyJ", 5);
    assert_eq!(does(&g), Does::Graze);
}
#[test]
fn a_heap_lies_behind_it_on_the_ground() {
    for (id, r, white) in [("horse", 0.18, false), ("bird", 0.02, true)] {
        let mut g = field(id);
        tap(&mut g, "KeyX", 60);
        let h = g.world.heaps.all[0];
        assert!(g.world.heaps.all.len() == 1 && (h.r - r).abs() < 0.006 && h.white == white && (h.at[1] - 0.1).abs() < 0.03 && h.at[2] > 0.05, "{id}: {h:?}");
        assert_eq!(heard(&mut g), [Heard::Heap], "{id}");
    }
    // nobody else does that
    let mut g = field("walk-third");
    tap(&mut g, "KeyX", 10);
    tap(&mut g, "KeyJ", 10);
    assert!(g.world.heaps.all.is_empty() && does(&g) == Does::Nothing);
}
#[test]
fn what_it_bites_with_never_switches_its_lights_or_fires() {
    let mut g = field("bird");
    g.world.input.pad.connected = true;
    for b in [1, 2] { g.world.input.pad.buttons[b] = 1.0; pictures(&mut g, 2); g.world.input.pad.buttons[b] = 0.0; pictures(&mut g, 2) }
    assert!(g.world.said.is_empty() && g.world.arms.fired == 0 && g.world.heaps.all.len() == 1 && does(&g) == Does::Graze, "{:?}", g.world.said);
}
