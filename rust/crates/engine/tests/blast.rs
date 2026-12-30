//! What a missile's blast does to things of different weights: a car goes up some metres, turns over and lies near by, a light
//! one goes farther, and a bus hardly moves.
mod field;
use field::*;
use piedmont_engine::{physics::{Layer, Physics}, rapier3d::prelude::*};

/// how high it went, how far off it lies, how far it was turned over at most (degrees), and the fastest it was
#[derive(Debug)]
struct Went { up: f64, off: f64, over: f64, fast: f64 }
/// a box of this weight, half as long, high and wide as that, and a missile's blast a metre from its side
fn blown(kg: f32, half: [f32; 3]) -> Went {
    let mut f = Field::new(&[]);
    let (x, z) = (0.0, -60.0);
    let y = f.ground([x, z]);
    let p = &mut f.g.world.physics;
    let b = p.bodies.insert(RigidBodyBuilder::dynamic().translation(Vector::new(x as f32, y as f32 + half[1], z as f32)).angular_damping(0.6).linear_damping(0.1));
    let c = p.colliders.insert_with_parent(Physics::describe(ColliderBuilder::cuboid(half[0], half[1], half[2]).mass(kg).friction(0.7).restitution(0.15), Layer::Vehicle, true), b, &mut p.bodies);
    p.show(c);
    for _ in 0..30 { f.turn() }
    let was = f.g.world.physics.bodies[b].translation();
    let blast = f.g.world.arms.numbers.blast;
    assert!(f.g.world.blast([x, y + 0.5, z + f64::from(half[2]) + 1.0], blast) > 0);
    let mut w = Went { up: 0.0, off: 0.0, over: 0.0, fast: 0.0 };
    for _ in 0..600 {
        let b = &f.g.world.physics.bodies[b];
        let (p, up) = (b.translation(), b.rotation() * Vector::new(0.0, 1.0, 0.0));
        w.up = w.up.max(f64::from(p.y - was.y));
        w.off = f64::from(p.x - was.x).hypot(f64::from(p.z - was.z));
        w.over = w.over.max(f64::from(up.y).clamp(-1.0, 1.0).acos().to_degrees());
        w.fast = w.fast.max(f64::from(b.linvel().length()));
        f.turn()
    }
    println!("{kg} kg: {w:.1?}");
    w
}
#[test]
fn the_heavier_the_less_it_is_thrown() {
    let [small, car, van, bus, truck] = [(900.0, [1.8, 0.7, 0.8]), (1500.0, [2.22, 0.65, 0.95]), (2600.0, [2.6, 0.95, 1.0]), (12_000.0, [6.0, 1.5, 1.25]), (30_000.0, [8.0, 1.9, 1.25])].map(|(kg, half)| blown(kg, half));
    assert!((2.0..4.0).contains(&car.up) && (4.0..15.0).contains(&car.off) && car.over > 90.0, "a car: {car:?}");
    assert!(small.up > car.up && small.off > car.off && small.off < 30.0, "a small one: {small:?}");
    assert!(van.up < car.up && van.up > 0.2 && van.off < car.off, "a van: {van:?}");
    assert!(bus.up < 0.5 && bus.off < 2.0 && bus.over < 30.0, "a bus: {bus:?}");
    assert!(truck.up < 0.2 && truck.off < 1.0 && truck.over < 10.0, "a truck: {truck:?}");
}
/// real missiles beside parked cars, all round, as near as they come
#[test]
fn a_struck_car_lies_near_by() {
    let (mut most, mut least) = (0f64, f64::MAX);
    for i in 0..8 {
        let (sin, cos) = (f64::from(i) * std::f64::consts::TAU / 8.0).sin_cos();
        let at = [0.0, -60.0];
        let mut f = Field::new(&[(Car, at)]);
        let y = f.ground(at);
        let own = f.g.world.barrels(true)[0].own;
        f.g.world.launch([at[0] + cos * 3.2, y + 40.0, at[1] + sin * 2.0], [0.0, -1.0, 0.0], 0.0, 200.0, own);
        let mut up = 0f64;
        for _ in 0..900 { f.turn(); if let Some(l) = f.g.world.standing.loose.values().next() { up = up.max(l.at[1] - y) } }
        let l = f.g.world.standing.loose.values().next().expect("it was not struck");
        let off = (l.at[0] - at[0]).hypot(l.at[2] - at[1]);
        println!("from {:.0} degrees: {up:.1} m up, {off:.1} m off", f64::from(i) * 45.0);
        (most, least) = (most.max(off), least.min(off));
        assert!(up < 5.0, "{up:.1} m up");
    }
    assert!(least > 2.0 && most < 15.0, "{least:.1} to {most:.1} m off");
}
