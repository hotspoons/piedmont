//! Every stunt driven cleanly, by several vehicles, at several speeds and a little off the line: what touches the body, what
//! that leaves on it, and where the speed goes. `--nocapture` prints a line for each drive, `STUNT_LOG=1` one for each blow.
use piedmont_engine::{car::{turn, Controls, V}, physics::{Layer, Physics, CARRIES}, rapier3d::{math::Rotation, parry::utils::Array2, prelude::{ColliderBuilder, Vector}}, stunts::Pose, Game, World};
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
    /// pictures in which the body lay on the stunt, however lightly: a blow is told of from 30 kN only
    touched: usize,
    /// and in which it lay on the ground beside or behind it, which is a road like any other
    ground: usize,
    /// J for each kg that neither the air nor the tires' rolling took: until the highest place, and in all
    lost_up: f64, lost: f64,
    high: f64, top: f64, end: f64, slowest: f64,
    /// how high it rose again after its hardest landing, m
    bounce: f64,
}
/// does the car's body lie on what carries it, and not only on the ground beside or behind that?
fn scrapes(w: &World) -> bool { let c = w.car.as_ref().unwrap(); w.physics.narrow.contact_pairs_with(c.collider).any(|p| p.has_any_active_contact() && w.physics.colliders[if p.collider1 == c.collider { p.collider2 } else { p.collider1 }].user_data & CARRIES != 0) }
/// does the car's body lie on anything?
fn touches(w: &World) -> bool { let c = w.car.as_ref().unwrap(); w.physics.narrow.contact_pairs_with(c.collider).any(|p| p.has_any_active_contact()) }
/// Fixtures on a great slab, one after the other from west to east; `coast`: nobody touches the pedals after the start.
fn drive(vehicle: &str, fixtures: &[Value], fast: f64, off: f64, coast: bool) -> Drive { drive_seen(vehicle, fixtures, fast, off, coast, &mut |_, _, _| {}) }
/// the same; `seen` is told each picture's speed, which way the car's roof looks, and which place of the way it is at
fn drive_seen(vehicle: &str, fixtures: &[Value], fast: f64, off: f64, coast: bool, seen: &mut dyn FnMut(V, V, usize)) -> Drive {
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
    if std::env::var("NOSTOP").is_ok() { let mut f = w.car.as_ref().unwrap().profile.clone(); f.bump_stop = Some(0.0); let World { car: Some(c), physics, .. } = w else { panic!() }; c.apply_profile(physics, f) }
    if let Ok(l) = std::env::var("SPRING_LOAD") { let World { car: Some(c), physics, .. } = &mut *w else { panic!() }; let mut f = c.profile.clone(); f.spring_load = l.parse().ok(); c.apply_profile(physics, f) }
    w.car.as_ref().unwrap().shove(&mut w.physics, [fast, 0.0, 0.0], [0.0; 3]);
    w.physics.unheard.clear();
    let (mut d, mut next, mut air, mut roll) = (Drive { slowest: f64::MAX, high: f64::MIN, ..Drive::default() }, 0, 0.0, 0.0);
    let (mut low, mut fell) = (f64::MAX, false);
    let from = fast * fast / 2.0 + 9.81 * w.car.as_ref().unwrap().pose(&w.physics).0[1];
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
        seen(u, turn(q, [0.0, 1.0, 0.0]), next);
        d.touched += usize::from(scrapes(w));
        d.ground += usize::from(touches(w) && !scrapes(w));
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
        if std::env::var("STUNT_TRACE").is_ok() && i % 3 == 0 { println!("      {:.2} s {past:7.1} past, {:.2} up, {s:.1} m/s, {} wheels, upright {:.2}, off {:.1}, energy {left:.1}, air {air:.1}, roll {roll:.1}", f64::from(i) / 60.0, at[1], c.state.grounded, turn(q, [0.0, 1.0, 0.0])[1], long(less([at[0], -at[2], at[1]], way[next].at))) }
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
        ("waves", vec![piece("a", "waves", 1000.0, 500.0)], vec![12.0, 18.0, 25.0, 32.0]),
        ("table", vec![piece("a", "table", 1000.0, 500.0)], vec![12.0, 18.0, 25.0, 32.0]),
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
            let d = drive(v, &f, fast, off, coast);
            println!("  {name:9} {fast:2.0} m/s {} {off:.1} off: {} damage {:.2}, dents {:2} deep in {:2}, {:3} blows to {:.2} m/s, touched {:3}, ground {:3}; {:.1} m high at {:.1}, up again {:.2}, out at {:.1}, lost up {:.0} and in all {:.0} J/kg of {:.0}", if coast { "coasts" } else { "driven" }, if d.through { "through," } else { "NOT THROUGH," }, d.damage, d.dent, d.places, d.blows, d.hardest, d.touched, d.ground, d.high, d.top, d.bounce, d.end, d.lost_up, d.lost, fast * fast / 2.0);
        } } }
    }
}

/// A hill on a map's own ground, a height for each metre: flat, up at so steep a slope, over a crest that is an edge or is as round as a
/// road's, down again and flat. `foot`: m its two feet are bent over. The car coasts.
fn hill(vehicle: &str, slope: f64, foot: f64, crest: f64, fast: f64) -> Drive {
    let mut g = Game::bare();
    let w = &mut g.world;
    const LONG: usize = 700;
    let (from, up) = (120.0, 90.0);
    let steep = |x: f64| { let x = x - from; let k = |a: f64, b: f64, l: f64| if l > 0.0 { ((x - a) / l).clamp(0.0, 1.0) * b } else if x >= a { b } else { 0.0 }; k(0.0, slope, foot) - k(foot + up, 2.0 * slope, crest) + k(foot + up + crest + up, slope, foot) };
    let mut h = vec![0.0; LONG + 1];
    for i in 1..=LONG { h[i] = h[i - 1] + (0..10).map(|k| steep(i as f64 - 1.0 + (f64::from(k) + 0.5) / 10.0) / 10.0).sum::<f64>() }
    let rows = 3;
    let field = Array2::new(rows, LONG + 1, h.iter().flat_map(|h| vec![*h as f32; rows]).collect());
    w.physics.fixed([LONG as f64 / 2.0, 0.0, 0.0], Physics::describe(ColliderBuilder::heightfield(field, Vector::new(LONG as f32, 1.0, 60.0)), Layer::Terrain, false));
    w.enter(vehicle, None).unwrap();
    w.place(60.0, 0.0, 0.0);
    for _ in 0..90 { g.frame(1.0 / 60.0); }
    let w = &mut g.world;
    w.car.as_mut().unwrap().control(Controls { throttle: 1.0, ..Controls::default() });
    w.car.as_mut().unwrap().state.damage = 0.0;
    if std::env::var("NOSTOP").is_ok() { let mut f = w.car.as_ref().unwrap().profile.clone(); f.bump_stop = Some(0.0); let World { car: Some(c), physics, .. } = w else { panic!() }; c.apply_profile(physics, f) }
    w.car.as_ref().unwrap().shove(&mut w.physics, [fast, 0.0, 0.0], [0.0; 3]);
    w.hands = Some(Controls::default());
    let from_e = fast * fast / 2.0 + 9.81 * w.car.as_ref().unwrap().pose(&w.physics).0[1];
    let end = from + foot * 2.0 + crest + up * 2.0 + 60.0;
    let mut d = Drive { slowest: f64::MAX, high: f64::MIN, ..Drive::default() };
    let (mut air, mut roll, mut low, mut fell) = (0.0, 0.0, f64::MAX, false);
    for _ in 0..60 * 40 {
        g.frame(1.0 / 60.0);
        let w = &mut g.world;
        let c = w.car.as_ref().unwrap();
        let (s, at) = (long(c.velocity(&w.physics)), c.pose(&w.physics).0);
        d.touched += usize::from(touches(w));
        air += c.profile.drag_per_kg * s * s * s / 60.0;
        if c.state.grounded > 0 { roll += c.profile.rolling_per_kg * s / 60.0 }
        let left = from_e - (s * s / 2.0 + 9.81 * at[1]) - air - roll;
        if at[1] > d.high { (d.high, d.lost_up, d.top) = (at[1], left, s) }
        (d.lost, d.end, d.slowest) = (left, s, d.slowest.min(s));
        if at[0] > end - 60.0 { fell |= c.state.grounded > 0; if fell { low = low.min(at[1]); d.bounce = d.bounce.max(at[1] - low) } }
        if at[0] > end { d.through = true; break }
        if s < 0.5 { break }
    }
    d.damage = g.world.car.as_ref().unwrap().state.damage;
    d
}
#[test]
#[ignore = "a table to read"]
fn hills() {
    for v in ["everyday-car", "drive", "city-bus", "rally"] { for (slope, foot, crest, what) in [(0.0, 1.0, 1.0, "level"), (0.12, 40.0, 40.0, "a steep road"), (0.2, 25.0, 25.0, "a very steep road"), (0.2, 6.0, 6.0, "a driveway's bends"), (0.12, 40.0, 0.0, "a steep road with an edge on top"), (0.3, 25.0, 0.0, "30 % with an edge on top")] { for fast in [15.0, 25.0, 35.0] {
        let d = hill(v, slope, foot, crest, fast);
        println!("  {v} {what} {fast:.0} m/s: {} touched {:3}, damage {:.2}; {:.1} m high at {:.1}, up again {:.2}, out at {:.1}, lost up {:.1} and in all {:.1} J/kg of {:.0}", if d.through { "over," } else { "NOT OVER," }, d.touched, d.damage, d.high, d.top, d.bounce, d.end, d.lost_up, d.lost, fast * fast / 2.0);
    } } }
}

/// How far a car goes from so fast with the brake down, on the ground or on a stunt.
fn stop_on(stunt: bool, fast: f64) -> f64 {
    let mut g = Game::bare();
    let w = &mut g.world;
    w.physics.fixed([1000.0, 0.0, -500.0], Physics::describe(ColliderBuilder::heightfield(Array2::repeat(65, 65, 0.0), Vector::new(2400.0, 1.0, 1200.0)), Layer::Terrain, false));
    w.enter("everyday-car", None).unwrap();
    if stunt { assert!(w.set_stunts(&json!({ "fixtures": (0..5).map(|i| piece(&format!("s{i}"), "straight", 1000.0 + 40.0 * f64::from(i), 500.0)).collect::<Vec<_>>() })).is_empty()) }
    w.place(990.0, -500.0, 0.0);
    for _ in 0..90 { g.frame(1.0 / 60.0); }
    let w = &mut g.world;
    w.car.as_ref().unwrap().shove(&mut w.physics, [fast, 0.0, 0.0], [0.0; 3]);
    let from = w.here()[0];
    w.hands = Some(Controls { brake: 1.0, ..Controls::default() });
    for _ in 0..600 { g.frame(1.0 / 60.0); if g.world.car.as_ref().unwrap().state.speed < 0.6 { break } }
    g.world.here()[0] - from
}
#[test]
fn a_car_brakes_on_a_stunt_as_it_does_on_the_road() {
    let (road, stunt) = (stop_on(false, 25.0), stop_on(true, 25.0));
    println!("from 25 m/s: {road:.1} m on the road and {stunt:.1} m on a stunt");
    assert!(road > 15.0 && road < 60.0 && (stunt / road - 1.0).abs() < 0.05, "{road} m on the road, {stunt} m on a stunt");
}

/// The body on the way, counted in every step of the physics for twelve seconds, 1,440 of them: steps in which it lay on anything, steps in
/// which its floor did, blows told of and those under the floor, and the damage.
fn lain(vehicle: &str, fast: f64) -> [f64; 5] {
    let mut g = Game::bare();
    let w = &mut g.world;
    w.physics.fixed([1000.0, -1.0, -500.0], Physics::describe(ColliderBuilder::cuboid(600.0, 1.0, 600.0), Layer::Terrain, false));
    w.enter(vehicle, None).unwrap();
    assert!(w.set_stunts(&json!({ "fixtures": [piece("l", "loop", 1000.0, 500.0)] })).is_empty());
    w.place(930.0, -480.0, 0.0);
    w.car.as_ref().unwrap().shove(&mut w.physics, [fast, 0.0, 0.0], [0.0; 3]);
    let mut n = [0.0; 5];
    for _ in 0..1440 {
        let w = &g.world;
        let (p, q) = w.car.as_ref().unwrap().pose(&w.physics);
        let here = [p[0], -p[2], p[1]];
        let far = |a: V| long(less(a, here));
        let on = w.stunts().and_then(|s| { let (l, i) = s.lanes().flat_map(|(l, _)| (0..l.len()).map(move |i| (l, i))).min_by(|a, b| far(a.0[a.1].at).total_cmp(&far(b.0[b.1].at)))?; l.get(i + 14).or(l.last()).map(|p| p.at) });
        let steer = on.map_or(0.0, |t| { let d = turn([-q[0], -q[1], -q[2], q[3]], less(scene(t), p)); (d[2].atan2(d[0].max(1.0)) * 2.5).clamp(-1.0, 1.0) });
        let v = w.car.as_ref().unwrap().state.speed;
        g.world.hands = Some(Controls { throttle: if v < fast { 1.0 } else { 0.0 }, steer, ..Controls::default() });
        g.frame(1.0 / 120.0);
        let w = &mut g.world;
        let c = w.car.as_ref().unwrap();
        let (at, q) = c.pose(&w.physics);
        let low = |spot: V| turn([-q[0], -q[1], -q[2], q[3]], less(spot, at))[1] < -c.spec.half_height * 0.5;
        let (mut any, mut floor) = (false, false);
        for p in w.physics.narrow.contact_pairs_with(c.collider).filter(|p| p.has_any_active_contact()) {
            any = true;
            for m in p.manifolds() { for s in m.points.iter().filter(|s| s.dist < 0.01) { floor |= f64::from(if p.collider1 == c.collider { s.local_p1.y } else { s.local_p2.y }) < -c.spec.half_height * 0.5 } }
        }
        n[0] += f64::from(u8::from(any));
        n[1] += f64::from(u8::from(floor));
        for h in std::mem::take(&mut w.physics.unheard) { n[2] += 1.0; n[3] += f64::from(u8::from(low(h.spot))) }
        n[4] = w.car.as_ref().unwrap().state.damage;
    }
    n
}
#[test]
#[ignore = "a table to read"]
fn steps() {
    for v in ["drive", "everyday-car"] { for fast in [28.0, 30.0, 38.0, 54.0] { let n = lain(v, fast); println!("  {v} {fast} m/s: of 1440 steps {} with the body on something, {} with its floor; {} blows, {} under the floor; damage {:.2}", n[0], n[1], n[2], n[3], n[4]) } }
}

/// An ordinary road, driven with these springs: how far to a stop, where a slalom ends and how it leans, and a curb of 12 cm taken straight.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Road { stop: f64, /** pictures in which the body lay on the road while it braked */ lay: usize, slalom: [f64; 3], curb: [f64; 4], /** the same on ground as a map has it, a height for each metre */ own: [f64; 4] }
fn road(vehicle: &str, kmh: f64, web: bool) -> Road {
    let start = |curb: bool, cell: f64| {
        let mut g = Game::bare();
        let w = &mut g.world;
        let (n, long) = if curb { ((120.0 / cell) as usize, 120.0) } else { (64, 1600.0) };
        let field = Array2::new(3, n + 1, (0..=n).flat_map(|i| vec![if curb && i as f64 * long / n as f64 > 60.0 { 0.12 } else { 0.0f32 }; 3]).collect());
        w.physics.fixed([long / 2.0 - 60.0, 0.0, 0.0], Physics::describe(ColliderBuilder::heightfield(field, Vector::new(long as f32, 1.0, if curb { 40.0 } else { 1600.0 })), Layer::Terrain, false));
        w.enter(vehicle, None).unwrap();
        w.place(-20.0, 0.0, 0.0);
        if web { let mut f = w.car.as_ref().unwrap().profile.clone(); f.bump_stop = Some(0.0); let World { car: Some(c), physics, .. } = w else { panic!() }; c.apply_profile(physics, f) }
        for _ in 0..90 { g.frame(1.0 / 60.0); }
        let w = &mut g.world;
        w.car.as_mut().unwrap().state.damage = 0.0;
        w.car.as_ref().unwrap().shove(&mut w.physics, [kmh / 3.6, 0.0, 0.0], [0.0; 3]);
        g
    };
    let lean = |g: &Game| { let q = g.world.car.as_ref().unwrap().pose(&g.world.physics).1; turn(q, [0.0, 1.0, 0.0])[1].clamp(-1.0, 1.0).acos().to_degrees() };
    let mut g = start(false, 0.0);
    let x = g.world.here()[0];
    g.world.hands = Some(Controls { brake: 1.0, ..Controls::default() });
    let mut lay = 0;
    for _ in 0..900 { g.frame(1.0 / 60.0); lay += usize::from(touches(&g.world)); if g.world.car.as_ref().unwrap().state.speed < 0.5 { break } }
    let stop = g.world.here()[0] - x;
    let (mut g, mut most) = (start(false, 0.0), 0f64);
    for i in 0..360 { g.world.hands = Some(Controls { throttle: 0.3, steer: if i / 45 % 2 == 0 { 0.4 } else { -0.4 }, ..Controls::default() }); g.frame(1.0 / 60.0); most = most.max(lean(&g)) }
    let p = g.world.here();
    let up = |cell: f64| {
    let mut g = start(true, cell);
    let y = g.world.here()[1];
    let (mut high, mut tilt) = (0f64, 0f64);
    for _ in 0..(40.0 / (kmh / 3.6) * 60.0) as usize { let slow = g.world.car.as_ref().unwrap().state.speed < kmh / 3.6; g.world.hands = Some(Controls { throttle: if slow { 0.3 } else { 0.03 }, ..Controls::default() }); g.frame(1.0 / 60.0); high = high.max(g.world.here()[1] - y); tilt = tilt.max(lean(&g)); if !web && std::env::var("CURB_TRACE").is_ok_and(|t| t == format!("{vehicle} {kmh} {cell}")) { let w = &g.world; let c = w.car.as_ref().unwrap(); println!("CURB x {:.2} up {:.3} v {:.2} {:.2} lean {:.1} touches {} wheels {:?}", w.here()[0], w.here()[1] - y, c.velocity(&w.physics)[0], c.velocity(&w.physics)[1], lean(&g), touches(w), (0..4).map(|i| (c.wheel(i).0[1] * 100.0).round()).collect::<Vec<_>>()) } }
    [high, tilt, g.world.car.as_ref().unwrap().state.speed, g.world.car.as_ref().unwrap().state.damage]
    };
    Road { stop, slalom: [p[0], p[2], most], lay, curb: up(0.1), own: up(1.0) }
}
#[test]
#[ignore = "a table to read"]
fn roads() {
    let g = Game::bare();
    let mut all: Vec<String> = g.world.library.ids().filter(|i| g.world.library.is_car(i)).map(String::from).collect();
    all.sort();
    for v in &all { for kmh in [25.0, 50.0] { for web in [true, false] {
        let r = road(v, kmh, web);
        println!("  {v:16} {kmh} km/h {}: stops in {:6.2} m, body on the road {:3}; slalom ends {:7.2} on, {:6.2} aside, leans {:4.1} deg; curb: {:.3} m up, tilts {:4.1} deg, {:5.2} m/s after, damage {:.2}; on a map's ground {:.3} m up, tilts {:4.1}, damage {:.2}", if web { "before" } else { "now   " }, r.stop, r.lay, r.slalom[0], r.slalom[1], r.slalom[2], r.curb[0], r.curb[1], r.curb[2], r.curb[3], r.own[0], r.own[1], r.own[3]);
    } } }
}

/// nothing of the body lay on anything in any picture, no blow was told of, and it came out on its wheels
fn clean(what: &str, d: &Drive) { assert!(d.through && d.damage == 0.0 && d.blows == 0 && d.touched == 0, "{what}: {d:?}") }
fn course(name: &str) -> Vec<Value> { courses().into_iter().find(|c| c.0 == name).unwrap().1 }
/// Up a ramp, along it and down again: nothing is scraped, and all that it costs is the air and the rolling of the tires.
#[test]
fn a_ramp_costs_only_drag_and_rolling() {
    let f = course("ramps");
    for fast in [20.0, 25.0, 32.0] {
        let d = drive("everyday-car", &f, fast, 0.0, true);
        clean(&format!("{fast} m/s"), &d);
        assert!(d.lost_up.abs() < 3.0, "{fast} m/s: {} J/kg lost on the way up", d.lost_up);
        // (at 32 m/s it leaves the ground over the edge, and a landing takes what fell)
        assert!(d.lost.abs() < if fast < 30.0 { 5.0 } else { 40.0 }, "{fast} m/s: {} J/kg lost in all", d.lost);
        for off in [0.0, 1.5] { clean(&format!("{fast} m/s, driven, {off} m off"), &drive("everyday-car", &f, fast, off, false)) }
    }
}
/// (28 m/s is not enough to roll over the top of it with the engine off: that needs 26.6 m/s and what the air and the tires take)
#[test]
fn a_loop_is_no_scrape_and_no_brake() {
    let f = course("loop");
    for (fast, most) in [(28.0, 0.0), (38.0, 100.0), (54.0, 220.0)] {
        for off in [0.0, 1.5] { clean(&format!("{fast} m/s, driven, {off} m off"), &drive("everyday-car", &f, fast, off, false)) }
        if most == 0.0 { continue }
        let d = drive("everyday-car", &f, fast, 0.0, true);
        clean(&format!("{fast} m/s"), &d);
        assert!(d.lost < most && d.lost > -5.0 && d.bounce < 0.05, "{fast} m/s: {d:?}");
    }
}
/// Does its body lie on an ordinary road when it does nothing but roll along? Some of the heavy ones hang that low.
fn drags(vehicle: &str) -> bool { lies(vehicle, 1.0) > 20 }
/// In how many of the 180 pictures of three seconds at 72 km/h.
fn lies(vehicle: &str, load: f64) -> usize {
    let mut g = Game::bare();
    let w = &mut g.world;
    w.physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::heightfield(Array2::repeat(65, 65, 0.0), Vector::new(1600.0, 1.0, 1600.0)), Layer::Terrain, false));
    w.enter(vehicle, None).unwrap();
    w.place(-300.0, 0.0, 0.0);
    for _ in 0..90 { g.frame(1.0 / 60.0); }
    let w = &mut g.world;
    { let World { car: Some(c), physics, .. } = &mut *w else { panic!() }; let mut f = c.profile.clone(); f.spring_load = Some(load); c.apply_profile(physics, f) }
    w.car.as_ref().unwrap().shove(&mut w.physics, [20.0, 0.0, 0.0], [0.0; 3]);
    w.hands = Some(Controls { throttle: 0.1, ..Controls::default() });
    let mut lay = 0;
    for _ in 0..180 { g.frame(1.0 / 60.0); lay += usize::from(touches(&g.world)) }
    lay
}
/// Whatever it weighs, it stands and drives on its wheels: at rest its floor is where its springs are meant to hold it, and no part of its body
/// lies on a level road when it rolls along; nor when a heavy one brakes as hard as it can.
#[test]
fn none_drags_its_floor_along_an_ordinary_road() {
    let g = Game::bare();
    let l = &g.world.library;
    let (mut n, mut heaviest, mut bad) = (0, 0.0, vec![]);
    for id in l.ids().filter(|i| l.is_car(i)) {
        let Ok(c) = l.car(id, None) else { continue };
        n += 1;
        heaviest = f64::max(heaviest, c.spec.mass);
        let mut g = Game::bare();
        let w = &mut g.world;
        w.physics.fixed([0.0, -1.0, 0.0], Physics::describe(ColliderBuilder::cuboid(600.0, 1.0, 600.0), Layer::Terrain, false));
        w.enter(id, None).unwrap();
        w.place(0.0, 0.0, 0.0);
        for _ in 0..240 { g.frame(1.0 / 60.0); }
        let w = &g.world;
        let low = w.car.as_ref().unwrap().contact_drop() - w.here()[1];
        let (rolls, brakes) = (lies(id, 1.0), road(id, 50.0, false).lay);
        let governed = c.profile.most(c.spec.mass) > c.profile.max_suspension_force;
        // (some light cars touch the road with their nose in a full stop, and the lowest of them for a moment as it settles, as in the web game: docs/dev/physics.md)
        if touches(w) || low > 0.02 || rolls > 20 || governed && rolls + brakes > 0 { bad.push(format!("{id}: {low:.3} m too low, {rolls} pictures on the road when it rolls, {brakes} when it brakes")) }
    }
    assert!(n > 18 && heaviest > 12_000.0 && bad.is_empty(), "{n} {heaviest} {bad:#?}");
    // (and this would see it)
    assert!(lies("city-bus", 0.0) > 100);
}
/// Every car and van there is. Not asked is what is longer than ten metres, whose ends reach the way before its wheels do, and what is driven
/// as a car and is as narrow as a motorcycle, which falls over in it; both are named here, so that nobody gets out of it unseen.
#[test]
fn a_loop_leaves_nothing_on_any_car() {
    let g = Game::bare();
    let l = &g.world.library;
    let (mut all, mut not) = (vec![], vec![]);
    for id in l.ids().filter(|i| l.is_car(i)) { let Ok(c) = l.car(id, None) else { continue }; if c.spec.half_width < 0.5 || c.spec.half_length > 5.0 || drags(id) { not.push(id.to_string()) } else { all.push(id.to_string()) } }
    not.sort();
    assert_eq!(not, ["city-bus", "plain-bus", "plain-motorcycle", "road-bike"]);
    assert!(all.len() >= 15, "{all:?}");
    let f = course("loop");
    // (the lowest of them brushes the edge of the way when it drives on to it, and the road before that)
    let low = all.iter().position(|v| v == "supercar").map(|i| all.remove(i)).unwrap();
    for (fast, coast) in [(28.0, false), (38.0, false), (54.0, false), (38.0, true), (54.0, true)] { let d = drive(&low, &f, fast, 0.0, coast); assert!(d.through && d.damage < 0.03 && d.touched <= 3, "{low} at {fast} m/s: {d:?}") }
    for v in &all {
        for fast in [28.0, 38.0, 54.0] { clean(&format!("{v} at {fast} m/s, driven"), &drive(v, &f, fast, 0.0, false)) }
        for fast in [38.0, 54.0] { clean(&format!("{v} at {fast} m/s, coasting"), &drive(v, &f, fast, 0.0, true)) }
    }
}
/// let fall on a stunt from so high, level: the damage, and how far it came up again
fn fall(vehicle: &str, high: f64, web: bool) -> (f64, f64) {
    let mut g = Game::bare();
    let w = &mut g.world;
    w.enter(vehicle, None).unwrap();
    assert!(w.set_stunts(&json!({ "fixtures": [piece("a", "straight", 1000.0, 500.0)] })).is_empty());
    w.place(1000.0, -500.0, 0.0);
    for _ in 0..90 { g.frame(1.0 / 60.0); }
    let w = &mut g.world;
    if web { let mut f = w.car.as_ref().unwrap().profile.clone(); f.bump_stop = Some(0.0); let World { car: Some(c), physics, .. } = w else { panic!() }; c.apply_profile(physics, f) }
    let at = w.here();
    w.car.as_mut().unwrap().state.damage = 0.0;
    w.car.as_mut().unwrap().place(&mut w.physics, [at[0], at[1] + high, at[2]], 0.0);
    let (mut low, mut again) = (f64::MAX, 0f64);
    for _ in 0..240 { g.frame(1.0 / 60.0); let y = g.world.here()[1]; if y < low { (low, again) = (y, 0.0) } else { again = again.max(y - at[1]) } }
    (g.world.car.as_ref().unwrap().state.damage, again)
}
#[test]
fn a_hard_landing_still_counts_and_none_bounces() {
    for h in [0.5, 1.0, 2.0, 3.0, 5.0, 8.0, 12.0] { println!("fall of {h} m: before {:.2?}, now {:.2?}", fall("everyday-car", h, true), fall("everyday-car", h, false)) }
    let (soft, hard) = (fall("everyday-car", 0.5, false), fall("everyday-car", 8.0, false));
    println!("from 0.5 m: damage {:.2}, up again {:.2} m; from 8 m: {:.2}, {:.2} m", soft.0, soft.1, hard.0, hard.1);
    assert!(soft.0 == 0.0 && soft.1 < 0.1, "{soft:?}");
    // (a fall from so high is what it was without the rubber: the floor comes down and it is a blow)
    assert!(hard.0 > 0.05 && hard.0 == fall("everyday-car", 8.0, true).0 && hard.1 < 0.1, "{hard:?}");
}
/// What becomes of one that is too long for the loop: how fast it ever went, how fast upward, how fast it turned, and whether it gets away again in
/// reverse once it stands.
fn too_long(vehicle: &str, fast: f64) -> [f64; 5] {
    let mut g = Game::bare();
    let w = &mut g.world;
    w.physics.fixed([1000.0, 0.0, -500.0], Physics::describe(ColliderBuilder::heightfield(Array2::repeat(65, 65, 0.0), Vector::new(2400.0, 1.0, 1200.0)), Layer::Terrain, false));
    w.enter(vehicle, None).unwrap();
    assert!(w.set_stunts(&json!({ "fixtures": course("loop") })).is_empty());
    w.place(850.0, -500.0, 0.0);
    for _ in 0..30 { g.frame(1.0 / 60.0); }
    let w = &mut g.world;
    let a = w.stunts().unwrap().lanes().next().unwrap().0[0];
    w.place(a.at[0] - a.way[0] * 40.0, -(a.at[1] - a.way[1] * 40.0), 0.0);
    for _ in 0..90 { g.frame(1.0 / 60.0); }
    let w = &mut g.world;
    w.hands = Some(Controls { throttle: 0.01, ..Controls::default() });
    w.car.as_ref().unwrap().shove(&mut w.physics, [fast, 0.0, 0.0], [0.0; 3]);
    let mut n = [0f64; 5];
    for i in 0..60 * 40 {
        if i == 60 * 20 { n[3] = g.world.here()[0]; g.world.hands = Some(Controls { brake: 1.0, ..Controls::default() }) }
        g.frame(1.0 / 60.0);
        let w = &g.world;
        let c = w.car.as_ref().unwrap();
        let v = c.velocity(&w.physics);
        let o = w.physics.bodies[c.body].angvel();
        (n[0], n[1], n[2]) = (n[0].max(long(v)), n[1].max(v[1]), n[2].max(f64::from(o.length())));
    }
    n[3] -= g.world.here()[0];
    n[4] = turn(g.world.car_pose().1, [0.0, 1.0, 0.0])[1];
    n
}
#[test]
#[ignore = "a table to read"]
fn buses() {
    for v in ["city-bus", "plain-bus"] { for fast in [15.0, 28.0, 38.0, 54.0] { let n = too_long(v, fast); println!("  {v} {fast} m/s: {:.1} m/s at most, {:.1} upward, turned at {:.2} rad/s; {:.1} m away in reverse in 20 s; upright {:.2}", n[0], n[1], n[2], n[3], n[4]) } }
}

/// The rubber is for what carries it: on every other ground each car drives as it does without, to the last digit.
#[test]
fn an_ordinary_road_knows_nothing_of_it() {
    let g = Game::bare();
    let l = &g.world.library;
    let all: Vec<&str> = l.ids().filter(|i| l.is_car(i) && l.car(i, None).is_ok()).collect();
    assert!(all.len() > 18);
    for v in all { for kmh in [25.0, 50.0] { assert_eq!(road(v, kmh, false), road(v, kmh, true), "{v} at {kmh} km/h") } }
}
/// Through a hollow of 150 m radius whose two halves are surfaces of their own, with the mark or without: how hard the car is pushed upward in
/// each step of the physics, m/s², and whether its body lay on the road.
fn hollow(vehicle: &str, marked: [bool; 2], fast: f64) -> (Vec<f64>, usize) {
    let mut g = Game::bare();
    let w = &mut g.world;
    let (half, wide, round, cells) = (100.0f64, 30.0f64, 150.0f64, 800);
    let high = |x: f64| { let a = x.abs().min(wide); round - (round * round - a * a).sqrt() + (x.abs() - a) * wide / (round * round - wide * wide).sqrt() };
    for (k, on) in marked.into_iter().enumerate() {
        let from = if k == 0 { -half } else { 0.0 };
        let field = Array2::new(3, cells + 1, (0..=cells).flat_map(|i| [high(from + half * i as f64 / cells as f64) as f32; 3]).collect());
        let b = w.physics.fixed([from + half / 2.0, 0.0, 0.0], Physics::describe(ColliderBuilder::heightfield(field, Vector::new(half as f32, 1.0, 40.0)), Layer::Structure, false));
        w.physics.carries(b, on);
    }
    w.enter(vehicle, None).unwrap();
    // (down the slope with the brake off: it is let go on it, and has its speed before the hollow begins)
    let slope = (high(-61.0) - high(-60.0)).atan();
    let up = w.car.as_ref().unwrap().contact_drop();
    w.car.as_mut().unwrap().place(&mut w.physics, [-60.0 + up * slope.sin(), high(-60.0) + up * slope.cos(), 0.0], 0.0);
    let body = w.car.as_ref().unwrap().body;
    w.physics.bodies[body].set_rotation(Rotation::from_xyzw(0.0, 0.0, (-slope / 2.0).sin() as f32, (slope / 2.0).cos() as f32), true);
    w.hands = Some(Controls { throttle: 0.02, ..Controls::default() });
    for _ in 0..30 { g.frame(1.0 / 120.0); }
    let w = &mut g.world;
    let was = w.car.as_ref().unwrap().velocity(&w.physics);
    w.car.as_ref().unwrap().shove(&mut w.physics, [fast * slope.cos() - was[0], -fast * slope.sin() - was[1], 0.0], [0.0; 3]);
    let (mut all, mut lay) = (vec![], 0);
    loop {
        let w = &g.world;
        let before = w.car.as_ref().unwrap().velocity(&w.physics)[1];
        g.frame(1.0 / 120.0);
        let w = &g.world;
        let (x, v) = (w.here()[0], w.car.as_ref().unwrap().velocity(&w.physics)[1]);
        if x > 12.0 { return (all, lay) }
        if x > -12.0 { all.push((v - before) * 120.0); lay += usize::from(touches(w)) }
        if std::env::var("STUNT_TRACE").is_ok() { println!("HOLLOW {vehicle} {marked:?} x {x:.2} y {:.2} over {:.2}, up {v:.3}, wheels {}, touches {}", w.here()[1], w.here()[1] - high(x), w.car.as_ref().unwrap().state.grounded, touches(w)) }
        assert!(all.len() < 600, "{vehicle} does not come through");
    }
}
/// Where a surface with the mark begins or ends in the middle of a hollow, no spring gives the car a knock.
#[test]
fn nothing_jumps_where_the_mark_begins_and_ends() {
    let mut differ = 0.0;
    let most = |a: &[f64]| a.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f64::max);
    for v in ["everyday-car", "drive", "muscle", "plain-van", "city-bus"] { for fast in [15.0, 20.0] {
        let [(none, a), (all, b), (begins, c), (ends, d)] = [[false; 2], [true; 2], [false, true], [true, false]].map(|m| hollow(v, m, fast));
        let apart = none.iter().zip(&all).map(|(a, b)| (a - b).abs()).fold(0.0, f64::max);
        println!("BORDER {v} {fast} m/s: from step to step at most {:.2} m/s2 without the mark, {:.2} with it, {:.2} where it begins, {:.2} where it ends; the two kinds are {apart:.2} apart; body on the road {a} {b} {c} {d}", most(&none), most(&all), most(&begins), most(&ends));
        // (a body that lies on the road is a jump of its own: this is about the springs)
        assert_eq!([a, b, c, d], [0; 4], "{v} at {fast} m/s: its body lies on the road");
        // (0.3 of its weight, and within a second it is gone. It was one weight, and five where the rubber came all at once)
        let here = most(&begins).max(most(&ends));
        assert!(here < 3.0, "{v} at {fast} m/s: {here} m/s2 from one step to the next at the border");
        differ = f64::max(differ, apart);
    } }
    // (or there would be nothing to see)
    assert!(differ > 0.2, "{differ}");
}
/// How each stands on a level road, and how much its springs could carry: `--ignored --nocapture stands`
#[test]
#[ignore = "a table to read"]
fn stands() {
    let g = Game::bare();
    let l = &g.world.library;
    for id in l.ids().filter(|i| l.is_car(i)) {
        let Ok(c) = l.car(id, None) else { continue };
        let (s, p) = (&c.spec, &c.profile);
        let mut g = Game::bare();
        let w = &mut g.world;
        w.physics.fixed([0.0, -1.0, 0.0], Physics::describe(ColliderBuilder::cuboid(600.0, 1.0, 600.0), Layer::Terrain, false));
        w.enter(id, None).unwrap();
        w.place(0.0, 0.0, 0.0);
        for _ in 0..240 { g.frame(1.0 / 60.0); }
        let w = &g.world;
        let c = w.car.as_ref().unwrap();
        println!("STANDS {id}: {:.0} kg, half height {:.2}, axle {:.2}, wheel {:.2}; spring {} m, travel {}, stiffness {}, at most {:.0} N, four of them {:.2} times its weight; meant to hang {:.3} m up, floor then {:.3}; stands with its middle at {:.3}, floor {:.3} over the road, springs {:?}, touches {}, drags {}", s.mass, s.half_height, s.axle_y, s.wheel_radius, p.suspension_rest, p.suspension_travel, p.suspension_stiffness, p.max_suspension_force, p.max_suspension_force * 4.0 / (s.mass * 9.81), c.contact_drop(), c.contact_drop() - s.half_height, w.here()[1], w.here()[1] - s.half_height, (0..4).map(|i| ((s.axle_y - c.wheel(i).0[1]) * 1000.0).round() / 1000.0).collect::<Vec<_>>(), touches(w), drags(id));
    }
}
/// What it does to one on an ordinary road that a spring can push its whole weight; `load` 0: only what its profile says, as it was.
#[test]
#[ignore = "a table to read"]
fn heavy() {
    let ids = std::env::var("STUNT_VEHICLES").unwrap_or("city-bus,plain-bus,box-truck,plain-truck,panel-van".into());
    for id in ids.split(',') { for load in [0.0, 1.0] {
        let start = |fast: f64, curb: bool| {
            let mut g = Game::bare();
            let w = &mut g.world;
            let (n, long) = if curb { (120, 120.0) } else { (64, 1600.0) };
            let field = Array2::new(3, n + 1, (0..=n).flat_map(|i| [if curb && i as f64 * long / n as f64 > 60.0 { 0.12 } else { 0.0f32 }; 3]).collect());
            w.physics.fixed([long / 2.0 - 60.0, 0.0, 0.0], Physics::describe(ColliderBuilder::heightfield(field, Vector::new(long as f32, 1.0, if curb { 40.0 } else { 1600.0 })), Layer::Terrain, false));
            w.enter(id, None).unwrap();
            let World { car: Some(c), physics, .. } = &mut *w else { panic!() };
            let mut f = c.profile.clone();
            f.spring_load = Some(load);
            c.apply_profile(physics, f);
            w.place(-20.0, 0.0, 0.0);
            for _ in 0..180 { g.frame(1.0 / 60.0); }
            let w = &mut g.world;
            w.car.as_mut().unwrap().state.damage = 0.0;
            w.car.as_ref().unwrap().shove(&mut w.physics, [fast / 3.6, 0.0, 0.0], [0.0; 3]);
            g
        };
        let pose = |g: &Game| { let (p, q) = g.world.car.as_ref().unwrap().pose(&g.world.physics); (p, turn(q, [0.0, 1.0, 0.0]), turn(q, [1.0, 0.0, 0.0])) };
        let mut said = format!("HEAVY {id} {load}: stands {:.3}", pose(&start(0.0, false)).0[1]);
        // rolling along at 72 km/h
        let mut g = start(72.0, false);
        let (mut lay, mut nose, mut low) = (0, [0f64; 2], f64::MAX);
        for i in 0..180 {
            g.world.hands = Some(Controls { throttle: 0.1, ..Controls::default() });
            g.frame(1.0 / 60.0);
            let (p, _, f) = pose(&g);
            lay += usize::from(touches(&g.world));
            nose = [nose[0].min(f[1]), nose[1].max(f[1])];
            low = low.min(p[1]);
            if load == 0.0 && std::env::var("STUNT_TRACE").is_ok() && i % 3 == 0 { let c = g.world.car.as_ref().unwrap(); println!("ROLL {id} {i} v {:.2} y {:.3} nose {:.4} touches {} springs {:?}", c.state.speed, p[1], f[1], touches(&g.world), (0..4).map(|i| ((c.spec.axle_y - c.wheel(i).0[1]) * 1000.0).round()).collect::<Vec<_>>()) }
        }
        said += &format!("; rolls: body on the road {lay} of 180, lowest {low:.3}, nose {:.1} to {:.1} deg, {:.1} m/s after", nose[0].asin().to_degrees(), nose[1].asin().to_degrees(), g.world.car.as_ref().unwrap().state.speed);
        for fast in [50.0, 80.0] {
            let mut g = start(fast, false);
            let x = g.world.here()[0];
            g.world.hands = Some(Controls { brake: 1.0, ..Controls::default() });
            let (mut lay, mut dive) = (0, 0f64);
            for _ in 0..900 { g.frame(1.0 / 60.0); lay += usize::from(touches(&g.world)); dive = dive.min(pose(&g).2[1]); if g.world.car.as_ref().unwrap().state.speed < 0.5 { break } }
            said += &format!("; stops from {fast} in {:.1} m, body {lay}, dives {:.1} deg", g.world.here()[0] - x, -dive.asin().to_degrees());
        }
        let mut g = start(50.0, false);
        let (mut lean, mut lay) = (0f64, 0);
        for i in 0..360 { g.world.hands = Some(Controls { throttle: 0.3, steer: if i / 45 % 2 == 0 { 0.4 } else { -0.4 }, ..Controls::default() }); g.frame(1.0 / 60.0); lay += usize::from(touches(&g.world)); lean = lean.max(pose(&g).1[1].clamp(-1.0, 1.0).acos()) }
        said += &format!("; slalom leans {:.1} deg, body {lay}", lean.to_degrees());
        for fast in [25.0, 50.0] {
            let mut g = start(fast, true);
            let y = pose(&g).0[1];
            let (mut high, mut lay, mut tilt) = (0f64, 0, 0f64);
            for _ in 0..(40.0 / (fast / 3.6) * 60.0) as usize { let slow = g.world.car.as_ref().unwrap().state.speed < fast / 3.6; g.world.hands = Some(Controls { throttle: if slow { 0.3 } else { 0.03 }, ..Controls::default() }); g.frame(1.0 / 60.0); let p = pose(&g); high = high.max(p.0[1] - y - 0.12); tilt = tilt.max(p.1[1].clamp(-1.0, 1.0).acos()); lay += usize::from(touches(&g.world)) }
            said += &format!("; curb at {fast}: {high:.3} m over its height, tilts {:.1}, body {lay}, damage {:.2}", tilt.to_degrees(), g.world.car.as_ref().unwrap().state.damage);
        }
        println!("{said}");
    } }
}
/// A slab with the mark and one without, side by side, and a fall of a metre and a half on each.
#[test]
fn any_surface_can_carry() {
    let low = |on: bool| {
        let mut g = Game::bare();
        let b = g.world.physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::cuboid(100.0, 0.5, 100.0), Layer::Structure, false));
        g.world.physics.carries(b, on);
        g.world.enter("everyday-car", None).unwrap();
        g.world.set_down([0.0, 0.5, 0.0], 0.0);
        for _ in 0..90 { g.frame(1.0 / 60.0); }
        let w = &mut g.world;
        let at = w.here();
        w.car.as_mut().unwrap().place(&mut w.physics, [at[0], at[1] + 1.5, at[2]], 0.0);
        let (mut low, mut lay) = (f64::MAX, 0);
        for _ in 0..90 { g.frame(1.0 / 60.0); low = low.min(g.world.here()[1] - at[1]); lay += usize::from(touches(&g.world)) }
        (low, lay)
    };
    let (with, without) = (low(true), low(false));
    println!("falls 1.5 m: with {with:?}, without {without:?}");
    assert!(with.1 == 0 && without.1 > 0, "{with:?} {without:?}");
}

/// What somebody in the seat feels of a way: the load across the car's floor in g, a tenth of a second at a time. The most of
/// it, how fast it grows at worst (g/s), the least it is while the way is under the car, and how the car comes through.
fn felt(vehicle: &str, course: &[Value], fast: f64) -> ([f64; 3], Drive) {
    let mut load = vec![];
    let d = drive_seen(vehicle, course, fast, 0.0, false, &mut |v, up, next| load.push((v, up, next)));
    // (from one picture to the next what drives it on is more than half noise: over a tenth of a second)
    let g: Vec<(f64, usize)> = load.windows(7).map(|w| { let a = [0, 1, 2].map(|i| (w[6].0[i] - w[0].0[i]) * 10.0 + if i == 1 { 9.81 } else { 0.0 }); (dot(a, w[3].1) / 9.81, w[3].2) }).collect();
    let on: Vec<f64> = g.iter().filter(|g| g.1 > 2).map(|g| g.0).collect();
    let most = on.iter().copied().fold(0.0, f64::max);
    let grows = g.windows(4).map(|w| (w[3].0 - w[0].0) * 20.0).fold(0.0, f64::max);
    ([most, grows, on.iter().copied().fold(f64::MAX, f64::min)], d)
}
#[test]
#[ignore = "a table to read"]
fn feels() {
    for v in VEHICLES { for name in ["loop", "corkscrew"] { for fast in [20.0, 22.0, 24.0, 26.0, 30.0, 36.0, 46.0] {
        let ([most, grows, least], d) = felt(v, &course(name), fast);
        println!("  {v:12} {name:9} {fast:2.0} m/s: {} load up to {most:4.1} g, grows by {grows:5.1} g/s, least {least:4.1}; slowest {:.1}, out at {:.1}, touched {}, {:.1} m high", if d.through { "through,    " } else { "NOT THROUGH," }, d.slowest, d.end, d.touched, d.high);
    } } }
}
