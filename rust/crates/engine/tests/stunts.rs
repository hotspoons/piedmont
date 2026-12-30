//! Every stunt driven cleanly, by several vehicles, at several speeds and a little off the line: what touches the body, what
//! that leaves on it, and where the speed goes. `--nocapture` prints a line for each drive, `STUNT_LOG=1` one for each blow.
use piedmont_engine::{car::{turn, Controls, V}, physics::{Layer, Physics}, rapier3d::{parry::utils::Array2, prelude::{ColliderBuilder, Vector}}, stunts::Pose, Game};
use serde_json::{json, Value};

fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn less(a: V, b: V) -> V { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
fn long(a: V) -> f64 { dot(a, a).sqrt() }
/// from the map's axes to the scene's
fn scene(p: V) -> V { [p[0], p[2], -p[1]] }

/// what became of one drive
#[derive(Debug, Default, Clone)]
struct Drive {
    /// it came to the end of the way, on its wheels
    through: bool,
    damage: f64,
    /// the deepest dent, of 15, and how many of the sixteen places have one
    dent: u8, places: usize,
    /// blows over the least that is told of, and the hardest, N s for each kg
    blows: usize, hardest: f64,
    /// J for each kg that neither the air nor the tires' rolling took: until the highest place, and in all
    lost_up: f64, lost: f64,
    high: f64, top: f64, end: f64, slowest: f64,
    /// how high it rose again after its hardest landing, m
    bounce: f64,
}
/// Fixtures on a great slab, one after the other from west to east; `coast`: nobody touches the pedals after the start.
fn drive(vehicle: &str, fixtures: &[Value], fast: f64, off: f64, coast: bool) -> Drive {
    let log = std::env::var("STUNT_LOG").is_ok();
    let mut g = Game::bare();
    let w = &mut g.world;
    // (the ground of a map is a field of heights, and what lies on that is not told of)
    w.physics.fixed([1000.0, 0.0, -500.0], Physics::describe(ColliderBuilder::heightfield(Array2::repeat(65, 65, 0.0), Vector::new(2400.0, 1.0, 1200.0)), Layer::Terrain, false));
    w.enter(vehicle, None).unwrap();
    assert_eq!(w.set_stunts(&json!({ "fixtures": fixtures })), Vec::<String>::new());
    w.place(850.0, -500.0, 0.0);
    for _ in 0..30 { g.frame(1.0 / 60.0); }
    let w = &mut g.world;
    let mut way: Vec<Vec<Pose>> = w.stunts().unwrap().lanes().map(|(l, _)| l.to_vec()).collect();
    assert_eq!(way.len(), fixtures.len());
    way.sort_by(|a, b| a[0].at[0].total_cmp(&b[0].at[0]));
    let way: Vec<Pose> = way.concat();
    let first = way[0];
    let start = 40.0;
    w.place(first.at[0] - first.way[0] * start, -(first.at[1] - first.way[1] * start) + off, 0.0);
    // (settled before it is given its speed)
    for _ in 0..60 { g.frame(1.0 / 60.0); }
    let w = &mut g.world;
    // (one that nobody has driven yet has its brake on)
    w.car.as_mut().unwrap().control(Controls { throttle: 1.0, ..Controls::default() });
    w.car.as_mut().unwrap().state.damage = 0.0;
    w.car.as_ref().unwrap().shove(&mut w.physics, [fast, 0.0, 0.0], [0.0; 3]);
    w.physics.unheard.clear();
    let (mut d, mut next, mut air, mut roll) = (Drive { slowest: f64::MAX, high: f64::MIN, ..Drive::default() }, 0, 0.0, 0.0);
    let (mut low, mut fell) = (f64::MAX, false);
    let (p, _) = w.car_pose();
    let from = fast * fast / 2.0 + 9.81 * p[1];
    let kg = w.car.as_ref().unwrap().spec.mass;
    for i in 0..60 * 25 {
        let w = &mut g.world;
        let (p, q) = w.car_pose();
        let here = [p[0], -p[2], p[1]];
        while next + 1 < way.len() && dot(less(way[next + 1].at, here), way[next + 1].way) < 0.0 && long(less(way[next + 1].at, here)) < 14.0 { next += 1 }
        let v = w.car.as_ref().unwrap().state.speed;
        // a look ahead of half a second, on the line the drive began on
        let mut k = next;
        let mut run = 0.0;
        while k + 1 < way.len() && run < (v * 0.45).max(6.0) { run += long(less(way[k + 1].at, way[k].at)); k += 1 }
        let aim = scene(way[k].at);
        let l = turn([-q[0], -q[1], -q[2], q[3]], less(aim, p));
        let steer = if next + 2 < way.len() && l[0] > 1.0 { (l[2].atan2(l[0]) * 2.5).clamp(-1.0, 1.0) } else { 0.0 };
        w.hands = Some(Controls { throttle: if !coast && v < fast { 1.0 } else { 0.0 }, steer, ..Controls::default() });
        g.frame(1.0 / 60.0);
        let w = &mut g.world;
        let c = w.car.as_ref().unwrap();
        let (u, (at, q)) = (c.velocity(&w.physics), c.pose(&w.physics));
        let s = long(u);
        air += c.profile.drag_per_kg * s * s * s / 60.0;
        if coast && c.state.grounded > 0 { roll += c.profile.rolling_per_kg * s / 60.0 }
        let left = from - (s * s / 2.0 + 9.81 * at[1]) - air - roll;
        if at[1] > d.high { (d.high, d.lost_up, d.top) = (at[1], left, s) }
        if next > 2 { d.slowest = d.slowest.min(s) }
        for h in std::mem::take(&mut w.physics.unheard) {
            let blow = h.impulse / kg;
            (d.blows, d.hardest) = (d.blows + 1, d.hardest.max(blow));
            if !log { continue }
            let l = turn([-q[0], -q[1], -q[2], q[3]], less(h.spot, at));
            let n = scene(way[next].up);
            println!("    {vehicle} {:.2} s, {:.1} m along: {:.0} N s ({blow:.2} m/s) at {:.2} ahead {:.2} up {:.2} right of its middle (half {:.2} {:.2} {:.2}); on {:?}; {:.1} m/s, {:.2} m/s into the way, {} wheels", f64::from(i) / 60.0, way[next].at[0] - way[0].at[0], h.impulse, l[0], l[1], l[2], c.spec.half_length, c.spec.half_height, c.spec.half_width, [h.a, h.b].iter().filter(|x| **x != c.collider).map(|x| w.physics.colliders[*x].collision_groups().memberships.bits()).collect::<Vec<_>>(), s, -dot(u, n), c.state.grounded);
        }
        (d.lost, d.end) = (left, s);
        // past the end of it: down, and up again?
        let past = at[0] - way[way.len() - 1].at[0];
        if past > 0.0 { fell |= c.state.grounded > 0; if fell { low = low.min(at[1]); d.bounce = d.bounce.max(at[1] - low) } }
        if std::env::var("STUNT_TRACE").is_ok() && i % 3 == 0 { println!("      {:.2} s {past:7.1} past, {:.2} up, {s:.1} m/s, {} wheels, upright {:.2}, off {:.1}, energy {left:.0}", f64::from(i) / 60.0, at[1], c.state.grounded, turn(q, [0.0, 1.0, 0.0])[1], long(less([at[0], -at[2], at[1]], way[next].at))) }
        if next + 2 >= way.len() && past > 60.0 { d.through = turn(w.car_pose().1, [0.0, 1.0, 0.0])[1] > 0.9 && c.state.grounded > 2; break }
        if s < 0.5 && i > 30 { break }
    }
    let w = &g.world;
    let c = w.car.as_ref().unwrap();
    d.damage = c.state.damage;
    let n: Vec<u8> = w.dents(c.body).iter().flat_map(|b| [b & 15, b >> 4]).collect();
    (d.dent, d.places) = (n.iter().copied().max().unwrap(), n.iter().filter(|v| **v > 0).count());
    d
}
fn piece(id: &str, piece: &str, x: f64, y: f64) -> Value { json!({ "id": id, "piece": piece, "at": [x, y], "yaw_deg": 0, "lift_m": 0.02 }) }
/// what there is to drive over, and the speeds it is meant for, m/s
fn courses() -> Vec<(&'static str, Vec<Value>, Vec<f64>)> {
    vec![
        ("flat", vec![piece("a", "straight", 1000.0, 500.0), piece("b", "straight", 1040.0, 500.0)], vec![15.0, 25.0, 40.0]),
        ("ramps", vec![piece("a", "ramp", 1000.0, 500.0), piece("b", "rampDown", 1040.0, 500.0)], vec![15.0, 20.0, 25.0, 32.0]),
        ("hump", vec![piece("a", "hump", 1000.0, 500.0)], vec![12.0, 18.0, 25.0, 32.0]),
        ("jump", vec![piece("a", "jump", 1000.0, 500.0)], vec![15.0, 20.0, 25.0, 32.0]),
        ("loop", vec![piece("a", "loop", 1000.0, 500.0)], vec![28.0, 32.0, 38.0, 46.0, 54.0]),
        ("corkscrew", vec![piece("a", "corkscrew", 1000.0, 500.0)], vec![28.0, 34.0, 42.0]),
    ]
}
const VEHICLES: [&str; 3] = ["drive", "everyday-car", "taxi"];

#[test]
#[ignore = "a table to read"]
fn table() {
    let g = Game::bare();
    let own = std::env::var("STUNT_VEHICLES").unwrap_or_default();
    let list: Vec<String> = if own == "all" { g.world.library.ids().filter(|i| g.world.library.is_car(i)).map(String::from).collect() } else if own.is_empty() { VEHICLES.map(String::from).to_vec() } else { own.split(',').map(String::from).collect() };
    let only = std::env::var("STUNT_ONLY").unwrap_or_default();
    for v in &list {
        let Ok(c) = g.world.library.car(v, None) else { println!("{v}: no car"); continue };
        let (s, p) = (&c.spec, &c.profile);
        println!("{v}: {:.0} kg, {:.1} x {:.1} x {:.1}, wheelbase {:.1}; springs {} over {} m, power {:.1} to {:.0} m/s, drag {}, rolling {}, fan {}, downforce {}, body friction {:?}", s.mass, s.half_length * 2.0, s.half_width * 2.0, s.half_height * 2.0, s.wheelbase, p.suspension_stiffness, p.suspension_travel, p.power_per_kg, p.top_speed, p.drag_per_kg, p.rolling_per_kg, p.fan_per_kg, p.downforce_per_kg, p.chassis_friction);
        for (name, f, speeds) in courses().into_iter().filter(|c| only.is_empty() || only == c.0) { for &fast in &speeds { for (off, coast) in [(0.0, true), (0.0, false), (1.5, false)] {
            *piedmont_engine::car::TOOK.lock().unwrap() = [0.0; 8];
            let d = drive(v, &f, fast, off, coast);
            { let t = *piedmont_engine::car::TOOK.lock().unwrap(); println!("  took: springs and tires {:.0}, stops {:.0}, slide {:.0}, air {:.0}, fan {:.0}", t[0], t[1], t[2], t[3], t[4]); }
            println!("  {name:9} {fast:2.0} m/s {} {off:.1} off: {} damage {:.2}, dents {:2} deep in {:2}, {:3} blows to {:.2} m/s; {:.1} m high at {:.1}, up again {:.2}, out at {:.1}, lost up {:.0} and in all {:.0} J/kg of {:.0}", if coast { "coasts" } else { "driven" }, if d.through { "through," } else { "NOT THROUGH," }, d.damage, d.dent, d.places, d.blows, d.hardest, d.high, d.top, d.bounce, d.end, d.lost_up, d.lost, fast * fast / 2.0);
        } } }
    }
}
