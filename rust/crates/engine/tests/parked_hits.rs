//! A parked car that was struck stays struck: real missiles, the game's own loop, and minutes of it. Nobody parks there again
//! while the player is near or looks that way, and never where a stunt or a race wants the room.
mod field;
use field::*;
use piedmont_engine::parked::{Key, Parked};
use serde_json::json;

const HERE: [f64; 2] = [0.0, -60.0];
/// is somebody parked at this place, whatever they are called?
fn stands(f: &Field, [x, z]: [f64; 2]) -> bool { f.g.world.parked(x, z, 1.2).next().is_some() }
fn key(f: &Field, i: usize) -> Key { f.cars[i].key() }
/// a missile that goes off so far from the middle of the car, m
fn strike(f: &mut Field, at: [f64; 2], off: [f64; 3]) {
    let y = f.ground(at);
    let own = f.g.world.barrels(true)[0].own;
    // (from straight above, so that it lands where it is wanted)
    f.g.world.launch([at[0] + off[0], y + 40.0, at[1] + off[2]], [0.0, -1.0, 0.0], 0.0, 200.0, own);
    let was = f.g.world.arms.landed;
    for _ in 0..240 { f.turn(); if f.g.world.arms.landed > was { return } }
    panic!("it never went off")
}
fn wait(f: &mut Field, s: f64) { for _ in 0..(s * 60.0) as u32 { f.turn() } }
/// in the air at a place, looking at another
fn look(f: &mut Field, from: [f64; 2], to: [f64; 2]) {
    let y = f.ground([0.0, 0.0]) + 40.0;
    f.hang([from[0], y, from[1]], 0.0);
    let c = &mut f.g.world.camera;
    (c.taken, c.eye, c.at, c.up) = (true, [from[0], y, from[1]], [to[0], y - 30.0, to[1]], [0.0, 1.0, 0.0]);
}
fn stay(f: &mut Field, from: [f64; 2], to: [f64; 2], s: f64) { for _ in 0..(s * 60.0) as u32 { look(f, from, to); f.turn() } }

/// Wherever beside it or on it the missile lands: also right on top, which throws it straight up and back into its own place.
#[test]
fn whatever_lands_beside_it_looses_it() {
    let mut bad = vec![];
    for (x, z) in [(0.0, 0.0), (0.4, 0.0), (1.0, 0.0), (0.0, 1.0), (-1.0, 0.0), (0.0, -1.0), (2.8, 0.0), (3.4, 0.0), (0.0, 1.9), (0.0, 2.5)] {
        let mut f = Field::new(&[(Car, HERE)]);
        strike(&mut f, HERE, [x, 0.0, z]);
        wait(&mut f, 5.0);
        if !f.g.world.standing.loose.contains_key(&key(&f, 0)) || stands(&f, HERE) { bad.push(format!("{x} m east and {z} m south of its middle")) }
    }
    assert!(bad.is_empty(), "it stands there as if nothing had been:\n{}", bad.join("\n"));
}
/// Five minutes beside it, then off 200 m and back, twice.
#[test]
fn it_does_not_come_back_while_one_is_about() {
    let mut f = Field::new(&[(Car, HERE)]);
    strike(&mut f, HERE, [1.0, 0.0, 0.0]);
    wait(&mut f, 10.0);
    let lay = f.g.world.standing.loose[&key(&f, 0)].at;
    for _ in 0..30 { wait(&mut f, 10.0); assert!(!stands(&f, HERE)) }
    for _ in 0..2 {
        // (with its back to it)
        stay(&mut f, [0.0, 140.0], [0.0, 900.0], 20.0);
        assert!(!stands(&f, HERE), "it came back from 200 m off");
        stay(&mut f, [0.0, 0.0], HERE, 10.0);
        assert!(!stands(&f, HERE));
    }
    let lies = f.g.world.standing.loose[&key(&f, 0)].at;
    assert!((0..3).all(|i| (lies[i] - lay[i]).abs() < 0.3), "it lay at {lay:?} and lies at {lies:?}");
}
/// However many were struck: none of those near by is forgotten for another.
#[test]
fn a_whole_lot_of_them_stays_empty() {
    let all: Vec<_> = (0..140).map(|i| (Car, [f64::from(i % 14) * 6.0 - 40.0, -40.0 - f64::from(i / 14) * 4.0])).collect();
    let mut f = Field::new(&all);
    for i in 0..5 { for k in 0..8 { strike(&mut f, [f64::from(k) * 12.0 - 40.0, -40.0 - f64::from(i) * 8.0], [0.0; 3]) } }
    let struck: Vec<[f64; 2]> = f.g.world.standing.loose.values().map(|l| [l.car.at[0], l.car.at[2]]).collect();
    assert!(struck.len() > 80, "only {} were struck", struck.len());
    for _ in 0..12 { wait(&mut f, 5.0); let back = struck.iter().filter(|p| stands(&f, **p)).count(); assert_eq!(back, 0, "of {} came back", struck.len()) }
}
/// Also over the limit of how many are remembered none comes back while one looks that way, however far off one is.
#[test]
fn over_the_limit_none_comes_back_before_ones_eyes() {
    let all: Vec<_> = (0..560).map(|i| (Car, [f64::from(i % 14) * 6.0 - 40.0, -40.0 - f64::from(i / 14) * 4.0])).collect();
    let mut f = Field::new(&all);
    for i in 0..20 { for k in 0..8 { strike(&mut f, [f64::from(k) * 12.0 - 40.0, -40.0 - f64::from(i) * 8.0], [0.0; 3]) } }
    wait(&mut f, 10.0);
    let struck: Vec<[f64; 2]> = f.g.world.standing.loose.values().map(|l| [l.car.at[0], l.car.at[2]]).collect();
    assert!(struck.len() > 420, "only {} were struck", struck.len());
    let back = |f: &Field| struck.iter().filter(|p| stands(f, **p)).count();
    stay(&mut f, [0.0, 320.0], [0.0, -120.0], 10.0);
    assert_eq!(back(&f), 0, "of {} came back while one looked", struck.len());
    stay(&mut f, [0.0, 320.0], [0.0, 2000.0], 10.0);
    // (who was thrown so far this way that it lies nearer than that stays, and its place with it)
    let w = &f.g.world;
    let far = |p: [f64; 3]| p[0].hypot(p[2] - 320.0);
    let stuck: Vec<_> = w.standing.loose.values().filter(|l| far(l.at).min(far(l.car.at)) > 305.0).map(|l| (l.car.at, l.at, l.body().map(|b| (w.physics.bodies[b].is_sleeping(), w.physics.bodies[b].linvel().length(), w.physics.bodies[b].angvel().length())))).collect();
    assert!(stuck.is_empty(), "{} of {} left never come back: {:.1?}", stuck.len(), w.standing.loose.len(), &stuck[..stuck.len().min(12)]);
    assert_eq!(back(&f) + w.standing.loose.len(), struck.len());
    println!("{} back, {} lie within 305 m", back(&f), w.standing.loose.len());
}
/// The map near by is made again when one goes on, and then the same car may stand a hand's breadth from where it did.
#[test]
fn it_is_the_same_place_also_when_it_was_worked_out_anew() {
    let mut f = Field::new(&[(Car, HERE)]);
    strike(&mut f, HERE, [1.0, 0.0, 0.0]);
    wait(&mut f, 5.0);
    let c = f.cars[0].clone();
    for (x, z) in [(0.03, 0.0), (-0.2, 0.1), (0.0, -0.5)] {
        let n = Parked { at: [c.at[0] + x, c.at[1], c.at[2] + z], ..c.clone() };
        assert!(n.key() != c.key() && f.g.world.standing.left(&n.key()), "a new one stands {x} {z} m from it");
    }
    // (and not the one in the next bay)
    assert!(!f.g.world.standing.left(&Parked { at: [c.at[0], c.at[1], c.at[2] + 2.6], ..c }.key()));
}
/// From a thousand feet off, and not while one looks that way.
#[test]
fn it_comes_back_when_nobody_is_near_or_looks() {
    let mut f = Field::new(&[(Car, HERE)]);
    strike(&mut f, HERE, [1.0, 0.0, 0.0]);
    wait(&mut f, 10.0);
    stay(&mut f, [0.0, HERE[1] + 290.0], [0.0, 2000.0], 10.0);
    assert!(!stands(&f, HERE), "from 290 m off");
    stay(&mut f, [0.0, HERE[1] + 340.0], HERE, 10.0);
    assert!(!stands(&f, HERE), "while one looks that way");
    stay(&mut f, [0.0, HERE[1] + 340.0], [0.0, 2000.0], 5.0);
    assert!(stands(&f, HERE) && f.g.world.standing.loose.is_empty(), "it never came back");
}
/// Whoever comes later, the stunt or the car: on it, on the way to it and where one comes down nobody is parked.
#[test]
fn nobody_is_parked_on_a_stunt_or_at_the_start_of_a_race() {
    // a loop that is entered from the west, and a race whose line lies across the way north
    let spots = [("on it", [-20.0, -100.0]), ("on its run-up", [-90.0, -90.0]), ("where it lets go", [90.0, -110.0]), ("at the start", [300.0, -100.0]), ("in the ring", [300.0, -40.0])];
    let free = [[-90.0, -140.0], [340.0, -100.0], [0.0, -220.0]];
    let all: Vec<_> = spots.iter().map(|s| (Car, s.1)).chain(free.iter().map(|p| (Car, *p))).collect();
    let stunt = json!({ "fixtures": [{ "id": "l1", "name": "Loop", "piece": "loop", "at": [0, 100], "yaw_deg": 0 }] });
    let race = json!({ "courses": [{ "id": "s1", "name": "Stage", "kind": "stage", "penalty_s": 10, "entry": { "x": 300, "y": 40, "r": 8 }, "gates": [
        { "id": "a", "name": "a", "role": "start", "a": [306, 100], "b": [294, 100], "order": 0 }, { "id": "c", "name": "c", "role": "checkpoint", "a": [306, 200], "b": [294, 200], "order": 1 },
        { "id": "b", "name": "b", "role": "finish", "a": [306, 400], "b": [294, 400], "order": 0 }] }] });
    let ask = |f: &mut Field, when: &str| {
        wait(f, 3.0);
        for (what, p) in spots { assert!(!stands(f, p), "somebody is parked {what}, {when}") }
        for p in free { assert!(stands(f, p), "nobody is parked at {p:?} any more, {when}") }
    };
    // they were there before it
    let mut f = Field::new(&all);
    wait(&mut f, 1.0);
    for (_, p) in spots { assert!(stands(&f, p)) }
    f.g.world.set_stunts(&stunt);
    f.g.world.set_races(&race);
    ask(&mut f, "though it was built after them");
    // they come to it
    let mut f = Field::early(&all);
    f.g.world.set_stunts(&stunt);
    f.g.world.set_races(&race);
    wait(&mut f, 1.0);
    f.early = false;
    ask(&mut f, "though it was built before them");
}
