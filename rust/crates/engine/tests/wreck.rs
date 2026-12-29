//! What breaks, what does not, and what becomes of the vehicle.
use piedmont_engine::{car::Controls, modes::place::From, physics::{Layer, Physics}, rapier3d::prelude::ColliderBuilder, solid::foot, stand::Post, vehicles::Library, wreck::tree, Game};
/// a great slab, and a vehicle in the middle of it that goes at `v`, m/s east and south, and looks that way
fn road(id: &str, v: [f64; 2], posts: &[Post]) -> Game {
    let mut g = Game::bare();
    g.world.physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::cuboid(800.0, 0.1, 800.0), Layer::Terrain, false));
    g.world.set_mode(id, Some(From { at: [0.0, 0.2, 0.0], yaw: v[0].atan2(-v[1]), vel: [0.0; 3], exact: true })).unwrap();
    for _ in 0..60 { g.frame(1.0 / 60.0); }
    for p in posts { g.world.plant(p) }
    let w = &mut g.world;
    let c = w.car.as_ref().unwrap();
    let was = c.velocity(&w.physics);
    c.shove(&mut w.physics, [v[0] - was[0], 0.0, v[1] - was[2]], [0.0; 3]);
    g
}
struct Went { at: [f64; 3], fast: [f64; 3], /** rad it turned over its nose */ over: f64, /** how upright it was at worst: 1 upright, -1 on its roof */ up: f64 }
/// it keeps its speed until it has hit something, and then nothing is asked of it
fn go(g: &mut Game, s: f64) -> Went {
    let (mut over, mut up) = (0.0f64, 1.0f64);
    let mut hit = false;
    let want = { let c = g.world.car.as_ref().unwrap(); let v = c.velocity(&g.world.physics); v[0].hypot(v[2]) };
    for _ in 0..(s * 60.0) as u32 {
        let v = g.world.car.as_ref().unwrap().velocity(&g.world.physics);
        let fast = v[0].hypot(v[2]);
        hit |= fast < want * 0.6;
        g.world.hands = Some(Controls { throttle: if hit { 0.0 } else { ((want - fast) * 0.5).clamp(0.0, 1.0) }, ..Default::default() });
        g.frame(1.0 / 60.0);
        let w = &g.world;
        let b = &w.physics.bodies[w.car.as_ref().unwrap().body];
        let (r, o) = (b.rotation(), b.angvel());
        let side = *r * piedmont_engine::rapier3d::math::Vector::new(0.0, 0.0, 1.0);
        over += f64::from(-o.dot(side)) / 60.0;
        up = up.min(f64::from((*r * piedmont_engine::rapier3d::math::Vector::new(0.0, 1.0, 0.0)).y));
    }
    let w = &g.world;
    if std::env::var("SAY").is_ok() { println!("{:?} {over:.1} {up:.2}", w.here()) }
    Went { at: w.here(), fast: w.car.as_ref().unwrap().velocity(&w.physics), over, up }
}
fn trunk(r: f64) -> Post { Post { tree: 12.0, ..Post::new([20.0, 0.0], 0.1, r, 5.0).breaks(tree(r, 1.0) / 1000.0, 1400.0 * r * r * 12.0) } }
/// a jersey barrier or a parapet across the road, 3 m of it at a time
fn across(kj: f64) -> Vec<Post> { (-3..=3).map(|i| Post { run: [0.0, 1.5], ..Post::new([20.0, f64::from(i) * 3.0], 0.1, 0.2, 0.9).breaks(kj, 1900.0) }).collect() }

#[test]
fn a_thin_tree_falls_and_a_thick_one_stands() {
    let mut g = road("drive", [20.0, 0.0], &[trunk(0.07)]);
    let w = go(&mut g, 3.0);
    let f = &g.world.solid.wreck.all[0];
    assert!(w.at[0] > 40.0 && w.up > 0.8 && w.over.abs() < 0.5, "{:?} {} {}", w.at, w.up, w.over);
    // away from whoever hit it, and it lies
    assert!(f.way[0] > 0.9 && f.lean > 1.3 && g.world.solid.gone.contains(&foot([20.0, 0.0])), "{:?} {}", f.way, f.lean);
    let mut g = road("drive", [20.0, 0.0], &[trunk(0.3)]);
    let w = go(&mut g, 3.0);
    assert!(g.world.solid.wreck.all.is_empty() && w.at[0] < 20.0, "{:?}", w.at);
}
#[test]
fn a_light_pole_comes_down_and_the_car_goes_on() {
    let mut g = road("drive", [20.0, 0.0], &[Post::new([20.0, 0.3], 0.1, 0.14, 8.6).breaks(45.0, 180.0)]);
    let w = go(&mut g, 3.0);
    let f = &g.world.solid.wreck.all[0];
    let (at, top) = (g.world.lies(f), g.world.lies(f).rotation * piedmont_engine::rapier3d::math::Vector::new(0.0, 1.0, 0.0));
    assert!(w.at[0] > 38.0 && w.up > 0.8, "{:?} {}", w.at, w.up);
    assert!(at.translation.y < 1.0 && at.translation.y > 0.0 && top.y.abs() < 0.2, "{at:?}");
    assert!(g.world.car.as_ref().unwrap().state.damage > 0.0);
}
/// the heaviest there is, and what it weighs
fn heavy() -> (String, f64) {
    let l = Library::default();
    let mut all: Vec<_> = l.ids().filter(|i| l.is_car(i) && l.resolve(i).is_ok_and(|d| d["abstract"] != true)).map(|i| (i.to_string(), l.car(i, None).unwrap().spec.mass)).collect();
    all.sort_by(|a, b| a.1.total_cmp(&b.1));
    all.pop().unwrap()
}
#[test]
fn a_barrier_that_stops_a_car_gives_way_to_a_lorry() {
    let mut g = road("drive", [22.0, 0.0], &across(600.0));
    let w = go(&mut g, 4.0);
    assert!(g.world.solid.wreck.all.is_empty(), "a car broke it");
    // over what is low, and end over end
    assert!(w.over.abs() > 4.0 && w.up < -0.5, "{:?} {} {}", w.at, w.over, w.up);
    let (id, mass) = heavy();
    assert!(mass > 6000.0, "{id} {mass}");
    let mut g = road(&id, [22.0, 0.0], &across(600.0));
    let w = go(&mut g, 4.0);
    assert!(!g.world.solid.wreck.all.is_empty() && w.at[0] > 24.0 && w.up > 0.8, "{id} {:?} {:?} {}", w.at, w.fast, w.up);
}
#[test]
fn against_what_cannot_move_it_goes_over_end_over_end() {
    let mut wall = Post::new([24.0, 0.0], 0.1, 0.5, 9.0);
    wall.run = [0.0, 12.0];
    let mut g = road("drive", [30.0, 0.0], &[wall]);
    let w = go(&mut g, 5.0);
    println!("{:?} {:.1} rad, {:.2}", w.at, w.over, w.up);
    assert!(w.at[0] < 24.0 && w.at[1] > -0.5 && w.at[1] < 4.0 && w.over.abs() > 4.5, "{:?} {} {}", w.at, w.over, w.up);
    // slowly, it only stops
    let mut g = road("drive", [8.0, 0.0], &[wall]);
    let w = go(&mut g, 5.0);
    assert!(w.up > 0.9 && w.over.abs() < 0.6, "{} {}", w.up, w.over);
}
#[test]
fn along_a_railing_it_slides() {
    // 90 m of it in pieces of 5 m, and the car at it at 8 degrees
    let all: Vec<_> = (0..18).map(|i| Post { run: [2.5, 0.0], ..Post::new([12.5 + f64::from(i) * 5.0, 3.0], 0.1, 0.2, 0.9).breaks(600.0, 3000.0) }).collect();
    let a = 8f64.to_radians();
    let mut g = road("drive", [25.0 * a.cos(), 25.0 * a.sin()], &all);
    let w = go(&mut g, 2.5);
    println!("{:?} {:?} {:.2}", w.at, w.fast, w.up);
    assert!(g.world.solid.wreck.all.is_empty() && w.up > 0.9 && w.at[2] < 3.0 && w.fast[0] > 14.0, "{:?} {:?} {}", w.at, w.fast, w.up);
}
#[test]
fn whoever_else_breaks_things_asks_the_same() {
    let mut g = road("drive", [0.0, 0.0], &[trunk(0.1), Post::new([30.0, 0.0], 0.1, 0.5, 3.0)]);
    let who: Vec<_> = g.world.solid.who.iter().map(|(c, w)| (*c, w.0)).collect();
    for (c, p) in who {
        assert!(g.world.knock(c, p.hold.min(1e12) * 0.9, [5.0, 0.0, 0.0]).is_none());
        assert!(g.world.knock(c, 1e12, [5.0, 0.0, 0.0]).is_some() == p.hold.is_finite());
    }
    assert!(g.world.solid.wreck.all.len() == 1 && g.world.solid.who.len() == 1);
    // and no more of it is kept than so many
    for i in 0..90 { let p = Post::new([40.0 + f64::from(i), 9.0], 0.1, 0.05, 2.0).breaks(1.0, 10.0); g.world.plant(&p) }
    let all: Vec<_> = g.world.solid.who.keys().copied().collect();
    for c in all { g.world.knock(c, 1e6, [0.0, 0.0, 4.0]); }
    go(&mut g, 0.5);
    assert_eq!(g.world.solid.wreck.all.len(), 60);
}
