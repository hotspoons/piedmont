//! What walks, rolls, flies and floats goes where the TypeScript's goes: the same bits, over hills, into walls, on to a
//! platform and through a pond. `tools/modes-fixtures.mjs` writes what is expected.
use piedmont_core::jsmath::{cos, sin};
use piedmont_engine::{modes::{around::{Land, PhysicsAround}, step, Intent, State, Steep, Water}, physics::{Layer, Physics, Terrain}, vehicles::Library};
use rapier3d::prelude::ColliderBuilder;

struct Hills;
fn hill(x: f64, z: f64) -> f64 { let far = 0f64.max(1f64.min((x.abs() - 30.0) / 60.0)); far * (2.5 * sin(x * 0.05) + 1.2 * cos(z * 0.07 + x * 0.02)) + if x > 24.0 && x < 26.0 { 0.08 } else { 0.0 } }
impl Land for Hills {
    fn height(&self, x: f64, z: f64) -> Option<f64> { Some(hill(x, z)) }
    fn edge(&self, _: f64, z: f64) -> f64 { z.abs() - 12.0 }
    fn water(&self, x: f64, z: f64) -> Option<Water> { (x > -48.0 && x < -8.0 && z > 20.0 && z < 70.0).then_some(Water { y: 0.1, depth: 2.0, under: false }) }
    fn wave(&self, x: f64, z: f64) -> Option<f64> { Some(0.12 * sin(x * 0.6) + 0.08 * sin(z * 0.9)) }
}
const BOXES: [(Layer, [f64; 3], [f64; 3]); 5] = [(Layer::Structure, [18.0, 0.0, -14.0], [4.0, 6.0, 5.0]), (Layer::Structure, [0.0, 0.0, -18.0], [3.0, 0.2, 3.0]), (Layer::Structure, [60.0, 0.0, 0.0], [0.4, 8.0, 40.0]), (Layer::Prop, [6.0, 0.0, 9.0], [0.3, 5.0, 0.3]), (Layer::Structure, [-7.0, 0.0, 40.0], [1.2, 0.6, 20.0])];

struct Hands(u32);
impl Hands {
    fn pick(&mut self, of: &[f64]) -> f64 { self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223); of[(self.0 >> 8) as usize % of.len()] }
    fn next(&mut self, first: bool, was: Intent) -> Intent {
        if !first { return Intent { jump: false, ..was } }
        Intent { fwd: self.pick(&[1.0, 1.0, 0.6, 0.0, -0.5, -1.0]), side: self.pick(&[0.0, 0.0, 0.5, -0.4, 1.0, -1.0]), strafe: self.pick(&[0.0, 0.0, 0.0, 1.0, -0.7]), turn: self.pick(&[0.0, 0.0, 0.6, -1.0]), lift: self.pick(&[0.0, 0.0, 1.0, -1.0]), nose: self.pick(&[0.0, 0.0, 0.8, -0.5]), boost: self.pick(&[0.0, 1.0]) > 0.0, jump: self.pick(&[0.0, 0.0, 1.0]) > 0.0, quick: None, steep: Steep::OFF, dumps: false }
    }
}
fn ride(lib: &Library, id: &str, seed: u32, from: [f64; 5], lines: usize, first: bool) -> Vec<Vec<f64>> {
    let (mut p, mut t, mut out) = (Physics::default(), Terrain::default(), vec![]);
    for (l, at, s) in BOXES { p.fixed(at, Physics::describe(ColliderBuilder::cuboid(s[0] as f32, s[1] as f32, s[2] as f32).friction(0.8), l, true)); }
    let ground = |x: f64, z: f64| Some(hill(x, z));
    t.update(&mut p, from[0], from[2], 1000, &ground, &[]);
    let row = lib.row(id).unwrap();
    let mut s = State::new([from[0], from[1], from[2]], from[3]);
    s.vel = [sin(from[3]) * from[4], 0.0, -cos(from[3]) * from[4]];
    s.speed = from[4];
    s.grounded = from[1] < 5.0;
    let (mut h, mut c) = (Hands(seed), Intent::default());
    for i in 0..lines * 15 {
        c = h.next(i % 60 == 0, c);
        if i % 30 == 0 { t.update(&mut p, s.at[0], s.at[2], 1000, &ground, &[]); }
        p.step();
        step(&row, &mut s, &c, [1.0 / 60.0, 1.0 / 40.0, 1.0 / 130.0][i % 3], &PhysicsAround { physics: &p, land: &Hills, skip: [None; 2] }, first);
        if i % 15 != 14 { continue }
        let n = |v: bool| f64::from(u8::from(v));
        out.push(vec![s.at[0], s.at[1], s.at[2], s.vel[0], s.vel[1], s.vel[2], s.yaw, s.pitch, s.roll, s.phase, n(s.stalled), n(s.grounded), s.speed, s.slide, s.look[0], s.steer, s.effort, s.lever, n(s.parked), s.path, s.spin, n(s.lit), n(s.wet), s.bump, s.climb, s.rolling, s.heading]);
    }
    out
}
fn holds(text: &str) {
    let (lib, mut all, mut bad) = (Library::default(), Vec::<(&str, Vec<Vec<f64>>)>::new(), vec![]);
    for l in text.lines() { if l.starts_with("ride ") { all.push((l, vec![])) } else { all.last_mut().unwrap().1.push(l.split(' ').map(|v| v.parse().unwrap()).collect()) } }
    for (name, want) in &all {
        let f: Vec<&str> = name.split(' ').collect();
        let from = [3, 4, 5, 6, 7].map(|i| f[i].parse().unwrap());
        let got = ride(&lib, f[1], f[2].parse().unwrap(), from, want.len(), f[8] == "1");
        let same = got.iter().zip(want).take_while(|(g, w)| g == w).count();
        let far = want.iter().map(|w| (w[0] - from[0]).hypot(w[2] - from[2])).fold(0.0, f64::max);
        let line = format!("{name}: the same bits for {same} of {} quarter seconds; {far:.0} m away at most", want.len());
        println!("{line}");
        if same < want.len() { let k = (0..want[same].len()).filter(|k| got[same][*k] != want[same][*k]).map(|k| format!("{k}: {} for {}", got[same][k], want[same][k])).collect::<Vec<_>>().join(", "); bad.push(format!("{line}\n   {k}")) }
    }
    assert!(all.len() > 2 && bad.is_empty(), "\n{}", bad.join("\n"));
}
#[test]
fn legs() { holds(include_str!("fixtures/legs.txt")) }
#[test]
fn wheels() { holds(include_str!("fixtures/wheels.txt")) }
#[test]
fn air() { holds(include_str!("fixtures/air.txt")) }
#[test]
fn boats() { holds(include_str!("fixtures/boats.txt")) }
struct River;
impl Land for River {
    fn height(&self, _: f64, _: f64) -> Option<f64> { Some(-5.0) }
    fn edge(&self, _: f64, _: f64) -> f64 { 50.0 }
    fn water(&self, _: f64, _: f64) -> Option<Water> { Some(Water { y: 0.0, depth: 5.0, under: false }) }
    fn drift(&self, _: f64, _: f64) -> [f64; 2] { [0.3, 0.0] }
}
/// nobody rows: the river takes the boat along, and its own speed stays nought
#[test]
fn a_river_takes_a_boat_along() {
    let (p, row) = (Physics::default(), Library::default().row("rowboat").unwrap());
    let mut s = State::new([0.0; 3], 0.0);
    s.grounded = true;
    for _ in 0..600 { step(&row, &mut s, &Intent::default(), 1.0 / 60.0, &PhysicsAround { physics: &p, land: &River, skip: [None; 2] }, false) }
    assert!((s.at[0] - 3.0).abs() < 0.1 && s.at[2].abs() < 0.05 && s.speed.abs() < 0.01, "{:?} {}", s.at, s.speed);
}
struct Marsh(bool);
impl Land for Marsh {
    fn height(&self, _: f64, _: f64) -> Option<f64> { Some(0.0) }
    fn edge(&self, _: f64, _: f64) -> f64 { 50.0 }
    fn mire(&self, _: f64, _: f64) -> bool { self.0 }
}
/// a marsh is crossed on foot, at little more than half the pace
#[test]
fn a_marsh_is_slow_to_cross() {
    let (p, row) = (Physics::default(), Library::default().row("walk").unwrap());
    let far = |mire: bool| {
        let mut s = State::new([0.0; 3], 0.0);
        s.grounded = true;
        for _ in 0..600 { step(&row, &mut s, &Intent { fwd: 1.0, ..Intent::default() }, 1.0 / 60.0, &PhysicsAround { physics: &p, land: &Marsh(mire), skip: [None; 2] }, false) }
        s.at[0].hypot(s.at[2])
    };
    let (marsh, lawn) = (far(true), far(false));
    assert!(lawn > 5.0 && (0.5..0.6).contains(&(marsh / lawn)), "{marsh} {lawn}");
}
/// The gravity of the tuning panel is everybody's: a jump, a bicycle off an edge, a boat off a wave and a wing without
/// its engine fall by it, as a car does, and a helicopter holds itself up against it for as long as it can.
#[test]
fn everything_falls_as_hard_as_the_panel_says() {
    let lib = Library::default();
    let fall = |id: &str, g: f64| {
        let (mut p, row) = (Physics::default(), lib.row(id).unwrap());
        p.gravity[1] = -g;
        let mut s = State::new([0.0, 60.0, 0.0], 0.0);
        s.grounded = false;
        let around = PhysicsAround { physics: &p, land: &River, skip: [None; 2] };
        for _ in 0..60 { step(&row, &mut s, &Intent::default(), 1.0 / 60.0, &around, false) }
        60.0 - s.at[1]
    };
    for id in ["walk", "bicycle", "horse", "motorboat", "jet"] {
        let [none, moon, earth, heavy] = [0.0, 1.62, 9.81, 25.0].map(|g| fall(id, g));
        println!("{id}: in a second {none:.2} m, on the moon {moon:.2}, here {earth:.2}, at 25 m/s² {heavy:.2}");
        assert!(none.abs() < 0.3 && moon > none + 0.3 && earth > moon * 3.0 && heavy > earth * 1.6, "{id}: {none} {moon} {earth} {heavy}");
    }
    let [earth, heavy] = [9.81, 30.0].map(|g| fall("helicopter", g));
    println!("helicopter: {earth:.2} m, at 30 m/s² {heavy:.2}");
    assert!(earth < 0.5 && heavy > earth + 1.0, "helicopter: {earth} {heavy}");
    let jump = |g: f64| {
        let (mut p, row) = (Physics::default(), lib.row("walk").unwrap());
        p.gravity[1] = -g;
        let (mut s, mut high) = (State::new([0.0; 3], 0.0), 0f64);
        s.grounded = true;
        for i in 0..240 { step(&row, &mut s, &Intent { jump: i == 0, ..Intent::default() }, 1.0 / 60.0, &PhysicsAround { physics: &p, land: &Marsh(false), skip: [None; 2] }, i == 0); high = high.max(s.at[1]) }
        high
    };
    let (moon, earth) = (jump(1.62), jump(9.81));
    println!("a jump: {earth:.2} m, on the moon {moon:.2}");
    assert!(moon > earth * 4.0, "{earth} {moon}");
}
