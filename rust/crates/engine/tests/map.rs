//! A real map against the web game's own page (`tools/map-fixtures.mjs`): the same places asked, the same journeys
//! made, each engine on the ground it read itself. The map is not in the repository, so this is run by whoever has it:
//!
//! What is allowed: the ground 6 cm at 95 of 100 places (the web game lays the curve of the earth over a tile as a flat
//! patch and stands up to 5 cm lower than what it draws; the native ground is what is drawn), a road's edge 5 cm in the
//! middle, every house and every water the same, and 10 cm for a driver who keeps to the road, over 24 s. What is driven
//! blind is only printed: a hand's breadth of ground grows into metres once something has slid or left the ground.
//!
//!   cargo test -p piedmont-engine --test map -- --ignored --nocapture
use piedmont_core::jsmath::{atan2, sin};
use piedmont_engine::{car::{Car, Controls}, modes::{around::{Land, PhysicsAround}, step, Intent, State}, physics::{Physics, Terrain}, rides::Ground, modes::Water, site::Site, vehicles::Library};
use std::{cell::Cell, collections::HashMap, path::Path};

fn sign(v: f64) -> f64 { if v > 0.0 { 1.0 } else if v < 0.0 { -1.0 } else { 0.0 } }
/// `wheel` in tools/map-twin.ts
fn wheel(t: f64, way: f64) -> Controls {
    if t < 1.0 { return Controls::default() }
    Controls { throttle: if t < 9.0 { 0.7 } else if t < 13.0 { 0.0 } else { 0.5 }, brake: if (13.0..15.0).contains(&t) { 0.6 } else { 0.0 }, steer: way * 0.25 * sign(sin(t * 0.8)), handbrake: false, pitch: None }
}
/// `rein` in tools/map-twin.ts
fn rein(t: f64, way: f64) -> Intent { Intent { fwd: if t < 1.0 { 0.0 } else { 1.0 }, side: way * 0.4 * sign(sin(t * 0.7)), lift: if t < 8.0 { 1.0 } else if t < 14.0 { 0.0 } else { -0.3 }, boost: t > 6.0, ..Default::default() } }

/// `along` in tools/map-twin.ts
fn along(line: &[[f64; 2]], [x, _, z]: [f64; 3], v: [f64; 3], speed: f64) -> Controls {
    let (mut near, mut d) = (0, f64::INFINITY);
    for (i, p) in line.iter().enumerate() { let e = (p[0] - x).powi(2) + (p[1] - z).powi(2); if e < d { (d, near) = (e, i) } }
    let p = line[(near + 1).min(line.len() - 1)];
    let (ax, az) = (p[0] - x, p[1] - z);
    let off = if speed > 1.0 { atan2(v[0] * az - v[2] * ax, v[0] * ax + v[2] * az) } else { 0.0 };
    Controls { throttle: if speed < 13.0 { 0.6 } else { 0.0 }, brake: if speed > 15.0 { 0.4 } else { 0.0 }, steer: (off * 1.5).clamp(-1.0, 1.0), handbrake: false, pitch: None }
}
/// the map with asphalt everywhere
struct Paved<'a>(Ground<'a>);
impl Land for Paved<'_> {
    fn height(&self, x: f64, z: f64) -> Option<f64> { self.0.height(x, z) }
    fn edge(&self, _: f64, _: f64) -> f64 { -3.0 }
    fn water(&self, x: f64, z: f64) -> Option<Water> { self.0.water(x, z) }
}
fn drive(s: &mut Site, id: &str, way: f64, road: bool, [x, z, yaw]: [f64; 3]) -> Vec<[f64; 3]> {
    let d = Library::default().car(id, None).unwrap();
    let (mut p, mut t, mut out) = (Physics::default(), Terrain::default(), vec![]);
    s.settle(x, z);
    t.update(&mut p, x, z, 1000, &|x, z| s.ground(x, z), &[]);
    let mut c = Car::new(&mut p, d.spec, d.profile).unwrap();
    c.place(&mut p, [x, s.ground(x, z).unwrap() + 1.2, z], yaw);
    for i in 0..24 * 120 {
        let (q, v, speed) = (c.pose(&p).0, c.velocity(&p), c.state.speed);
        // the first road is the one the map was baked along
        c.control(if road { along(&s.roads[0].line, q, v, speed) } else { wheel(f64::from(i) / 120.0, way) });
        c.tick(&mut p, 1.0 / 120.0, Some(&|x, _, z| if !road { 1.0 } else { 1.0 - s.edge(x, z).unwrap_or(f64::INFINITY).clamp(0.0, 1.0) }));
        p.step();
        c.hit(&p);
        if i % 60 != 59 { continue }
        let (at, _) = c.pose(&p);
        t.update(&mut p, at[0], at[2], 1000, &|x, z| s.ground(x, z), &[]);
        out.push(at);
    }
    out
}
fn ride(s: &mut Site, id: &str, way: f64, at: [f64; 3]) -> Vec<[f64; 3]> { s.settle(at[0], at[1]); ride_on(&Paved(Ground(Some(s), f64::MAX)), id, way, at) }
fn ride_on(land: &dyn Land, id: &str, way: f64, [x, z, yaw]: [f64; 3]) -> Vec<[f64; 3]> {
    let (mut p, mut t, mut out) = (Physics::default(), Terrain::default(), vec![]);
    t.update(&mut p, x, z, 1000, &|x, z| land.height(x, z), &[]);
    let row = Library::default().row(id).unwrap();
    let mut a = State::new([x, land.water(x, z).map_or_else(|| land.height(x, z).unwrap(), |w| w.y), z], yaw);
    a.grounded = true;
    for i in 0..24 * 60 {
        if i % 30 == 0 { t.update(&mut p, a.at[0], a.at[2], 1000, &|x, z| land.height(x, z), &[]); }
        p.step();
        step(&row, &mut a, &rein(f64::from(i) / 60.0, way), 1.0 / 60.0, &PhysicsAround { physics: &p, land, skip: [None; 2] }, false);
        if i % 30 == 29 { out.push(a.at) }
    }
    out
}
fn part(v: &mut [f64], p: f64) -> f64 { v.sort_by(f64::total_cmp); if v.is_empty() { f64::NAN } else { v[((v.len() - 1) as f64 * p) as usize] } }

#[test]
#[ignore = "needs a baked map: data/sites/crofton-md, or PIEDMONT_MAP"]
fn a_real_map_is_the_same_world_in_both() {
    let text = include_str!("fixtures/map.txt");
    let num = |v: &str| v.parse::<f64>().ok();
    let head: Vec<&str> = text.lines().next().unwrap().split(' ').collect();
    let mut s = piedmont_os::site(Path::new(&std::env::var("PIEDMONT_MAP").unwrap_or(format!("/workspace/piedmont/data/sites/{}", head[1])))).unwrap();
    s.settle(num(head[2]).unwrap(), num(head[3]).unwrap());
    let (mut ground, mut road, mut edges, mut houses, mut water, mut level, mut n, mut apart) = (vec![], vec![], vec![], 0, 0, vec![], 0, 0);
    let mut trips: Vec<(Vec<&str>, Vec<[f64; 3]>)> = vec![];
    for l in text.lines().skip(1) {
        let f: Vec<&str> = l.split(' ').collect();
        if ["car", "road", "ride"].contains(&f[0]) { trips.push((f, vec![])); continue }
        if f[0] != "at" { trips.last_mut().unwrap().1.push([0, 1, 2].map(|i| num(f[i]).unwrap())); continue }
        let (x, z) = (num(f[1]).unwrap(), num(f[2]).unwrap());
        n += 1;
        let on = f[8] == "1";
        if let (Some(a), Some(b)) = (num(f[3]), s.ground(x, z)) { ground.push((a - b).abs()); if on { road.push((a - b).abs()) } }
        if on != s.edge(x, z).is_some_and(|e| e < 0.0) { apart += 1 }
        if let (Some(a), Some(b)) = (num(f[4]), s.kerb(x, z)) { if a < 20.0 { edges.push((a - b).abs()) } }
        if s.inside(x, z, 0.01) != (f[5] == "1") { houses += 1 }
        let w = s.water(x, z);
        if w.is_some() != (f[6] != "-") { water += 1 }
        if let (Some(w), Some(y)) = (w, num(f[6])) { level.push((w.y - y).abs()) }
    }
    println!("on a road's asphalt in one and not in the other: {apart}");
    let show = |name: &str, v: &mut Vec<f64>| println!("{name}: {} places, off by {:.4} m in the middle, {:.4} at 95 %, {:.4} at 99 %, {:.4} at most", v.len(), part(v, 0.5), part(v, 0.95), part(v, 0.99), part(v, 1.0));
    println!("{n} places");
    show("height of the ground", &mut ground);
    show("  of it on a road", &mut road);
    show("distance from a road's edge, within 20 m of one", &mut edges);
    show("height of the water", &mut level);
    println!("in a house in one and not in the other: {houses}; in water in one and not in the other: {water}");
    assert!(n > 1500 && part(&mut ground, 0.95) < 0.06 && part(&mut edges, 0.5) < 0.05 && houses == 0 && water == 0);
    for (f, want) in &trips {
        let (way, from) = (num(f[2]).unwrap(), [3, 4, 5].map(|i| num(f[i]).unwrap()));
        let got = if f[0] != "ride" { drive(&mut s, f[1], way, f[0] == "road", from) } else { ride(&mut s, f[1], way, from) };
        let off = |k: usize| got.iter().zip(want).take(k).map(|(g, w)| (0..3).map(|i| (g[i] - w[i]).powi(2)).sum::<f64>().sqrt()).fold(0.0, f64::max);
        let far: f64 = want.windows(2).map(|w| (w[1][0] - w[0][0]).hypot(w[1][2] - w[0][2])).sum();
        if f[0] == "road" { assert!(off(48) < 0.1 && far > 200.0, "{} is {} m off", f[1], off(48)) }
        println!("{} {}: {far:.0} m in 24 s; off by {:.3} m within 5 s, {:.3} within 12 s, {:.3} within 24 s", f[0], f[1], off(10), off(24), off(48));
    }
}
#[test]
#[ignore = "reads a baked map"]
fn a_long_bridge_is_driven_over_and_under() {
    use piedmont_engine::{Game, Start};
    let s = piedmont_os::site(std::path::Path::new("/workspace/piedmont/data/sites/annapolis-md")).unwrap();
    // the Severn River bridge, from its south end
    let mut g = Game::new(Start { at: Some([-900.0, -3172.0]), traffic: 0, ..Start::default() }, Some(s)).unwrap();
    g.world.patient = true;
    assert!(g.ready(true).unwrap());
    let d = g.world.site.as_ref().unwrap().decks.line(-900.0, -3172.0, 27.0).unwrap().0;
    let piedmont_engine::World { car: Some(car), physics, .. } = &mut g.world else { panic!() };
    car.place(physics, [d.p[0] - d.d[1] * 3.0, d.y + 0.8, d.p[1] + d.d[0] * 3.0], d.d[1].atan2(d.d[0]));
    let mut low = f64::MAX;
    for i in 0..60 * 20 {
        g.world.cruise(20.0, 1.0 / 60.0);
        g.frame(1.0 / 60.0);
        let at = g.world.here();
        if i > 30 { if let Some(y) = g.world.site.as_ref().unwrap().decks.under(at[0], at[2], at[1]) { low = low.min(at[1] - y) } }
        if i % 120 == 0 { println!("{:.0?} {:.1} m/s, the water {:?}", at, g.world.heading().1, g.world.ground(at[0], at[2]).map(f64::round)) }
    }
    println!("{low:.2} m over the deck at least");
    assert!(low > 0.0 && (g.world.here()[0] + 900.0).hypot(g.world.here()[2] + 3172.0) > 200.0);
}

/// PIEDMONT_MAP=<dc-beltway>: Beach Drive goes under a hill near the zoo. A car goes in at one end and comes out at the other.
#[test]
#[ignore = "wants a map with a tunnel"]
fn a_car_goes_through_a_tunnel() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/dc-beltway".into());
    let site = piedmont_os::site(std::path::Path::new(&map)).unwrap();
    let from = [-951.0, -2158.0];
    let mut g = piedmont_engine::Game::new(piedmont_engine::Start { traffic: 0, at: Some(from), ..Default::default() }, Some(site)).unwrap();
    g.world.patient = true;
    while !g.ready(true).unwrap() {}
    // (its bearing there: a little south of west)
    g.world.place(from[0], from[1], (5.2f64).atan2(-8.6));
    let (mut most, mut inside, mut stopped, mut steep, mut close) = (0f64, 0, 0, 0f64, f64::MAX);
    for i in 0..60 * 40 {
        g.world.cruise(12.0, 1.0 / 60.0);
        g.frame(1.0 / 60.0);
        let at = g.world.here();
        let hill = g.world.ground(at[0], at[2]).unwrap();
        if hill - at[1] > 4.0 { inside += 1 }
        most = most.max(hill - at[1]);
        // the camera is behind the car all the way, in and out, and not over it
        let eye = g.world.camera.eye;
        if i > 60 { close = close.min((eye[0] - at[0]).hypot(eye[2] - at[2])); steep = steep.max(eye[1] - at[1]) }
        if i > 180 && g.world.car.as_ref().unwrap().state.speed.abs() < 1.0 { stopped += 1 }
        if i % 120 == 0 { println!("{:.0} s: {:.1} {:.1} {:.1}, the hill at {hill:.1}", f64::from(i) / 60.0, at[0], at[1], at[2]) }
    }
    println!("under the hill for {:.1} s, {most:.1} m at most", f64::from(inside) / 60.0);
    println!("the camera is {close:.1} m behind at least, and {steep:.1} m higher at most");
    assert!(close > 5.0 && steep < 3.5);
    assert!(inside > 60 * 8 && stopped < 30, "{inside} {stopped}");
}

/// What the web game's jet ski was told of the ground and the water, place by place.
struct Told { ground: HashMap<(i64, i64), Option<f64>>, water: HashMap<(i64, i64), Option<Water>>, lost: Cell<usize> }
/// (a place is the same if it is within a micrometre)
fn spot(x: f64, z: f64) -> (i64, i64) { ((x * 1e6).round() as i64, (z * 1e6).round() as i64) }
impl Told { fn say<T: Copy>(&self, v: Option<&Option<T>>) -> Option<T> { if v.is_none() { self.lost.set(self.lost.get() + 1) } *v? } }
impl Land for Told {
    fn height(&self, x: f64, z: f64) -> Option<f64> { self.say(self.ground.get(&spot(x, z))) }
    fn edge(&self, _: f64, _: f64) -> f64 { -3.0 }
    fn water(&self, x: f64, z: f64) -> Option<Water> { self.say(self.water.get(&spot(x, z))) }
}
/// On our own ground, which is some centimetres another, the jet ski runs up a bank elsewhere and ends a hundred metres
/// off. On the web game's it goes the web game's way, and asks for no place that one did not.
#[test]
#[ignore = "reads target/ski.txt, which tools/map-fixtures.mjs writes"]
fn on_the_same_ground_the_jet_ski_goes_the_same_way() {
    let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/ski.txt")).unwrap();
    let (mut t, mut want, mut from) = (Told { ground: HashMap::new(), water: HashMap::new(), lost: Cell::new(0) }, vec![], [0.0; 3]);
    for l in text.lines() {
        let f: Vec<&str> = l.split(' ').collect();
        let n = |i: usize| f[i].parse::<f64>().ok();
        let three = || [1, 2, 3].map(|i| n(i).unwrap());
        match f[0] {
            "from" => from = three(),
            "s" => want.push(three()),
            "g" => { t.ground.insert(spot(n(1).unwrap(), n(2).unwrap()), n(3)); }
            _ => { t.water.insert(spot(n(1).unwrap(), n(2).unwrap()), n(3).map(|y| Water { y, depth: n(4).unwrap(), under: false })); }
        }
    }
    let got = ride_on(&t, "jetski", 1.0, from);
    let off = got.iter().zip(&want).map(|(g, w)| (0..3).map(|i| (g[i] - w[i]).powi(2)).sum::<f64>().sqrt()).fold(0.0, f64::max);
    println!("off by {off:e} m in 24 s; {} places the web game did not ask for", t.lost.get());
    assert!(got.len() == want.len() && off < 1e-6 && t.lost.get() == 0);
}

/// Whoever starts in a boat while the map is still coming, as in a page, waits for the water and lies on it; where there is none they stand there and are told.
#[test]
#[ignore = "reads a baked map"]
fn a_boat_waits_for_its_water() {
    use piedmont_engine::{Game, Start};
    for (map, at, boat, wet) in [("annapolis-md", [30.0, 420.0], "rowboat", true), ("annapolis-md", [8.3, 557.7], "motorboat", true), ("crofton-world", [0.0, 0.0], "motorboat", true), ("dc-beltway", [-9000.0, -9000.0], "motorboat", false)] {
        let s = piedmont_os::site(std::path::Path::new("/workspace/piedmont/data/sites").join(map).as_path()).unwrap();
        let mut g = Game::new(Start { at: Some(at), vehicle: boat.into(), traffic: 0, ..Start::default() }, Some(s)).unwrap();
        let mut n = 0;
        while !g.ready(false).unwrap() { n += 1; assert!(n < 6000, "{map}: it waits for ever"); std::thread::sleep(std::time::Duration::from_millis(5)) }
        let here = g.world.here();
        println!("{map}: {n} pictures, {} at {here:.0?}, {:?}", g.world.mode(), g.world.said);
        assert_eq!(g.world.mode() == boat, wet);
        assert_eq!(g.world.said.iter().any(|s| s.starts_with("no water")), !wet);
        for _ in 0..120 { g.frame(1.0 / 60.0); }
        assert!((g.world.here()[1] - here[1]).abs() < 1.5);
    }
}
