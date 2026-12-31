//! What everything that gets about can do, in numbers one knows from life: how fast, how soon, how far to a stop, how hard round a
//! bend, and what a hill, a fall and an engine that is off make of it. `--ignored --nocapture` prints the table for
//! docs/dev/physics.md; the tests hold what was found wrong and mended.
use piedmont_engine::{car::{Controls, V}, modes::{row::{Body, Flight, Motion, Row}, step, Around, Hit, Intent, State, Steep, Water}, physics::{Layer, Physics}, rapier3d::{parry::utils::Array2, prelude::{ColliderBuilder, Vector}}, vehicles::Library, Game};

/// a slope to the north, or water, and nothing else
struct Plain { slope: f64, sea: bool }
impl Around for Plain {
    fn support(&self, _: f64, z: f64, y: f64) -> Option<f64> { let h = if self.sea { -30.0 } else { -z * self.slope }; (h <= y + 1e-9 || !self.sea).then_some(h) }
    fn sweep(&self, _: V, _: V, _: &Body, _: f64) -> Option<Hit> { None }
    fn soft(&self, _: f64, _: f64) -> f64 { 0.0 }
    fn water(&self, _: f64, _: f64) -> Option<Water> { self.sea.then_some(Water { y: 0.0, depth: 30.0, under: false }) }
}
const DT: f64 = 1.0 / 60.0;
const FLAT: Plain = Plain { slope: 0.0, sea: false };
fn fast(s: &State) -> f64 { (s.vel[0] * s.vel[0] + s.vel[1] * s.vel[1] + s.vel[2] * s.vel[2]).sqrt() }
/// on by so many seconds
fn go(row: &Row, s: &mut State, c: Intent, seconds: f64, w: &Plain) { for _ in 0..(seconds / DT) as usize { step(row, s, &c, DT, w, false) } }
fn standing(at: V) -> State { let mut s = State::new(at, 0.0); s.grounded = at[1] <= 0.0; s }
fn until(row: &Row, s: &mut State, c: Intent, w: &Plain, most: f64, done: impl Fn(&State) -> bool) -> f64 { let mut t = 0.0; while t < most && !done(s) { step(row, s, &c, DT, w, false); t += DT } t }

fn legs(r: &Row) -> String {
    let run = Intent { fwd: 1.0, boost: true, ..Default::default() };
    let mut s = standing([0.0; 3]);
    go(r, &mut s, Intent { fwd: 1.0, ..Default::default() }, 5.0, &FLAT);
    let walk = s.speed;
    go(r, &mut s, run, 8.0, &FLAT);
    let top = s.speed;
    let z = s.at[2];
    until(r, &mut s, Intent::default(), &FLAT, 20.0, |s| s.speed < 0.1);
    let stop = z - s.at[2];
    let hill = |slope: f64| { let mut s = standing([0.0; 3]); go(r, &mut s, run, 8.0, &Plain { slope, sea: false }); s.speed };
    let mut s = standing([0.0; 3]);
    step(r, &mut s, &Intent { jump: true, ..Default::default() }, DT, &FLAT, false);
    let mut high = 0f64;
    for _ in 0..120 { step(r, &mut s, &Intent::default(), DT, &FLAT, false); high = high.max(s.at[1]) }
    let mut s = State::new([0.0, 20.0, 0.0], 0.0);
    let mut bump = 0f64;
    for _ in 0..240 { step(r, &mut s, &Intent::default(), DT, &FLAT, false); bump = bump.max(s.bump) }
    format!("walks {walk:.1} m/s, runs {top:.1}, stops in {stop:.1} m, jumps {high:.2} m; up 20 % {:.1} m/s, 60 % {:.1}, 100 % {:.1}, 200 % {:.1}; falls 20 m: told {bump:.1} m/s", hill(0.2), hill(0.6), hill(1.0), hill(2.0))
}
fn wheels(r: &Row) -> String {
    let gas = Intent { fwd: 1.0, boost: true, ..Default::default() };
    let mut s = standing([0.0; 3]);
    let t100 = until(r, &mut s, gas, &FLAT, 60.0, |s| s.speed > 13.9);
    go(r, &mut s, gas, 60.0, &FLAT);
    let top = s.speed;
    let mut b = s;
    let z = b.at[2];
    let t = until(r, &mut b, Intent { fwd: -1.0, ..Default::default() }, &FLAT, 60.0, |s| s.speed < 0.3);
    let stop = z - b.at[2];
    let mut c = s;
    let z = c.at[2];
    until(r, &mut c, Intent::default(), &FLAT, 600.0, |s| s.speed < 0.3);
    let coast = z - c.at[2];
    let mut b = s;
    go(r, &mut b, Intent { side: 1.0, ..gas }, 2.0, &FLAT);
    let (y, v) = (b.yaw, b.speed);
    step(r, &mut b, &Intent { side: 1.0, ..gas }, DT, &FLAT, false);
    let side = (b.yaw - y).abs() / DT * v / 9.81;
    let down = |slope: f64| { let mut s = standing([0.0; 3]); s.yaw = std::f64::consts::PI; s.look[0] = s.yaw; s.vel = [0.0, 0.0, 1.0]; go(r, &mut s, Intent::default(), 90.0, &Plain { slope, sea: false }); s.speed };
    let up = |slope: f64| { let mut s = standing([0.0; 3]); go(r, &mut s, gas, 60.0, &Plain { slope, sea: false }); s.speed };
    format!("50 km/h in {t100:.1} s, top {top:.1} m/s, brakes at {:.2} g ({stop:.0} m), coasts {coast:.0} m, {side:.2} g round a bend; rolls down 10 % at {:.1}, up 10 % {:.1}, up 30 % {:.1}, up 60 % {:.1} m/s", top / t / 9.81, down(0.1), up(0.1), up(0.3), up(0.6))
}
fn boat(r: &Row) -> String {
    let sea = Plain { slope: 0.0, sea: true };
    let gas = Intent { fwd: 1.0, boost: true, ..Default::default() };
    let mut s = standing([0.0; 3]);
    go(r, &mut s, gas, 90.0, &sea);
    let top = s.speed;
    let mut s = standing([0.0; 3]);
    let t = until(r, &mut s, gas, &sea, 90.0, |s| s.speed > top * 0.9);
    go(r, &mut s, gas, 60.0, &sea);
    let coast = |c: Intent| { let mut b = s; let z = b.at[2]; let t = until(r, &mut b, c, &sea, 300.0, |s| s.speed < 0.3); (z - b.at[2], t) };
    let (free, back) = (coast(Intent::default()), coast(Intent { fwd: -1.0, ..Default::default() }));
    let mut b = s;
    go(r, &mut b, Intent { side: 1.0, ..gas }, 6.0, &sea);
    let (y, v) = (b.yaw, b.speed);
    step(r, &mut b, &Intent { side: 1.0, ..gas }, DT, &sea, false);
    let rate = (b.yaw - y).abs() / DT;
    format!("top {top:.1} m/s, 90 % of it in {t:.1} s, coasts {:.0} m ({:.0} s), full astern {:.0} m ({:.0} s), turns in a circle of {:.0} m at {v:.1} m/s and {:.2} g", free.0, free.1, back.0, back.1, v / rate.max(1e-6), v * rate / 9.81)
}
fn air(r: &Row) -> String {
    let Motion::Air(m) = &r.motion else { unreachable!() };
    let begin = |v: f64| { let mut s = State::new([0.0, 600.0, 0.0], 0.0); s.vel = [0.0, 0.0, -v]; s.speed = v; s.lever = 0.75; s };
    let hover = matches!(m.craft.flight, Flight::Rotor | Flight::Omni | Flight::Ufo);
    let v0 = if hover { 0.0 } else { m.craft.stall * 1.8 };
    let gas = Intent { fwd: 1.0, boost: true, ..Default::default() };
    let mut s = begin(v0);
    go(r, &mut s, gas, 120.0, &FLAT);
    let (top, at) = (fast(&s), s.at[1]);
    let mut c = begin(v0);
    let up = Intent { lift: 1.0, ..gas };
    go(r, &mut c, up, 10.0, &FLAT);
    let y = c.at[1];
    go(r, &mut c, up, 5.0, &FLAT);
    let climb = (c.at[1] - y) / 5.0;
    // hands off, engine idle
    let mut g = begin(if hover { top } else { m.craft.stall * 2.2 });
    g.lever = 0.0;
    let mut far = 0.0;
    let (y, z) = (g.at[1], g.at[2]);
    for _ in 0..60 * 20 { let l = g.lever; step(r, &mut g, &Intent::default(), DT, &FLAT, false); g.lever = l.min(g.lever); far = z - g.at[2]; if g.grounded { break } }
    // straight into the ground
    let mut f = State::new([0.0, 60.0, 0.0], 0.0);
    f.vel = [0.0, -40.0, -v0];
    (f.pitch, f.lever) = (-0.8, 0.0);
    let (mut told, mut hit) = (0f64, 0.0);
    for _ in 0..600 { let v = f.vel[1]; step(r, &mut f, &Intent { nose: -1.0, ..Default::default() }, DT, &FLAT, false); told = told.max(f.bump); if f.grounded { hit = v; break } }
    format!("top {top:.1} m/s (after 120 s, {:.0} m higher), climbs {climb:.1} m/s, stall {:.0}; engine off in 20 s {far:.0} m on and {:.0} m down, at {:.1} m/s; meets the ground at {hit:.0} m/s: told {told:.1}, then {:.1} m/s along", at - 600.0, m.craft.stall, y - g.at[1], fast(&g), fast(&f))
}
fn ground() -> ColliderBuilder { Physics::describe(ColliderBuilder::heightfield(Array2::repeat(65, 65, 0.0), Vector::new(6400.0, 1.0, 6400.0)), Layer::Terrain, false) }
fn car(id: &str) -> String {
    let new = || { let mut g = Game::bare(); g.world.physics.fixed([0.0; 3], ground()); g.world.enter(id, None).unwrap(); g.world.place(-3000.0, 0.0, 0.0); for _ in 0..90 { g.frame(DT); } g };
    let on = |g: &mut Game, c: Controls, most: f64, done: &dyn Fn(f64) -> bool| { g.world.hands = Some(c); let mut t = 0.0; while t < most { g.frame(DT); t += DT; if done(g.world.car.as_ref().unwrap().state.speed) { break } } t };
    let gas = Controls { throttle: 1.0, ..Controls::default() };
    let mut g = new();
    let t = on(&mut g, gas, 60.0, &|v| v > 27.78);
    on(&mut g, gas, 60.0, &|_| false);
    let top = g.world.car.as_ref().unwrap().state.speed;
    let run = |v: f64| { let mut g = new(); let w = &mut g.world; w.hands = Some(gas); g.frame(DT); let w = &mut g.world; w.car.as_ref().unwrap().shove(&mut w.physics, [v, 0.0, 0.0], [0.0; 3]); g };
    let mut g1 = run(27.78);
    let x = g1.world.here()[0];
    on(&mut g1, Controls { brake: 1.0, ..Controls::default() }, 30.0, &|v| v < 0.7);
    let stop = g1.world.here()[0] - x;
    let mut g1 = run(27.78);
    on(&mut g1, Controls::default(), 10.0, &|_| false);
    let coast = g1.world.car.as_ref().unwrap().state.speed;
    let mut g1 = run(20.0);
    on(&mut g1, Controls { throttle: 0.3, steer: 0.6, ..Controls::default() }, 2.0, &|_| false);
    let (a, v) = (g1.world.heading().0, g1.world.car.as_ref().unwrap().state.speed);
    on(&mut g1, Controls { throttle: 0.3, steer: 0.6, ..Controls::default() }, 0.25, &|_| false);
    let b = g1.world.heading().0;
    let side = (a[0] * b[1] - a[1] * b[0]).asin().abs() / 0.25 * v / 9.81;
    // let fall from 1.5 m: how far it comes up again
    let mut g1 = new();
    let y = g1.world.here()[1];
    { let w = &mut g1.world; let at = w.here(); w.car.as_mut().unwrap().place(&mut w.physics, [at[0], y + 1.5, at[2]], 0.0); }
    let (mut low, mut again) = (f64::MAX, 0f64);
    for _ in 0..180 { g1.frame(DT); let h = g1.world.here()[1]; if h < low { low = h; again = h } else { again = again.max(h) } }
    format!("100 km/h in {t:.1} s, top {top:.0} m/s, stops from it in {stop:.0} m, 100 km/h after 10 s of coasting {:.0}, {side:.2} g round a bend; let fall 1.5 m: down to {:.2} m under where it stands, up again {:.2} m over that", coast * 3.6, y - low, again - y)
}
#[test]
#[ignore = "a table to read"]
fn table() {
    let l = Library::default();
    let mut ids: Vec<String> = l.ids().filter(|i| l.resolve(i).is_ok_and(|d| d["abstract"] != true)).map(String::from).collect();
    ids.sort();
    for id in ids {
        if l.is_car(&id) {
            let p = l.car(&id, None).unwrap().profile;
            println!("car {id}: {}; {}", car(&id), ["powerPerKg", "topSpeed", "brakePerKg", "gripFront", "gripRear", "fanPerKg", "rollingPerKg", "dragPerKg"].map(|k| format!("{k} {:.5}", p.get(k).unwrap_or(0.0))).join(", "));
            continue
        }
        let Ok(r) = l.row(&id) else { continue };
        match &r.motion { Motion::Legs(_) => println!("legs {id}: {}", legs(&r)), Motion::Wheels(_) => println!("wheels {id}: {}", wheels(&r)), Motion::Boat(_) => println!("boat {id}: {}", boat(&r)), Motion::Air(_) => println!("air {id}: {}", air(&r)), _ => {} }
    }
}

/// ground of any shape, x east and z south
struct Shaped(fn(f64, f64) -> f64);
impl Around for Shaped {
    fn support(&self, x: f64, z: f64, y: f64) -> Option<f64> { let h = self.0(x, z); (h <= y + 1e-9).then_some(h) }
    fn sweep(&self, _: V, _: V, _: &Body, _: f64) -> Option<Hit> { None }
    fn soft(&self, _: f64, _: f64) -> f64 { 0.0 }
}
/// what docs/dev/physics.md says is natural
const NATURAL: Steep = Steep { slow: 30.0, most: 47.0, slides: 50.0 };
fn feet() -> Vec<Row> { let l = Library::default(); ["walk", "walk-third", "horse", "deer", "fox"].into_iter().map(|i| l.row(i).unwrap()).collect() }
/// runs up a slope of so many degrees for six seconds from where it is that steep all round: m further up, and m/s at the end
fn climbs(r: &Row, degrees: f64, steep: Steep, ask: f64) -> (f64, f64) {
    let hill = Plain { slope: degrees.to_radians().tan(), sea: false };
    let mut s = standing([0.0; 3]);
    let c = Intent { fwd: ask, boost: true, steep, ..Default::default() };
    for _ in 0..360 { step(r, &mut s, &c, DT, &hill, false) }
    (s.at[1], s.speed)
}
#[test]
fn nobody_runs_up_a_wall_once_slopes_count() {
    for r in feet() {
        let sure = if r.animal { 5.0 } else { 0.0 };
        let flat = climbs(&r, 0.0, NATURAL, 1.0).1;
        let up = |a: f64| climbs(&r, a, NATURAL, 1.0);
        println!("STEEP {}: {flat:.1} m/s on the flat; {}", r.id, [20.0, 29.0, 35.0, 40.0, 45.0, 49.0, 55.0, 63.0].map(|a| format!("{a}: {:.1} m/s, {:.1} m up", up(a).1, up(a).0)).join("; "));
        // gentle slopes cost nothing, and it gets worse from there on
        assert_eq!(up(29.0).1, flat, "{}", r.id);
        let (a, b) = (up(35.0 + sure).1, up(42.0 + sure).1);
        assert!(a < flat * 0.8 && b < a * 0.6 && b > 0.0, "{}: {flat} {a} {b}", r.id);
        // no further up than the steepest, still standing there
        let (h, v) = up(49.0 + sure);
        assert!(h.abs() < 0.3 && v < 0.05, "{}: {h} m up, {v} m/s", r.id);
        assert!(climbs(&r, 49.0 + sure, NATURAL, 0.0).0.abs() < 0.05, "{} does not stand", r.id);
        // down it goes, whatever it asks for
        for ask in [0.0, 1.0] { assert!(climbs(&r, 60.0, NATURAL, ask).0 < -3.0, "{} holds on to 60 degrees", r.id) }
        // and as long as nobody turns the rows, all is as it was
        assert_eq!(climbs(&r, 60.0, Steep::OFF, 1.0).1, climbs(&r, 60.0, Steep { slow: 89.0, most: 90.0, slides: 90.0 }, 1.0).1);
        assert!(climbs(&r, 60.0, Steep::OFF, 1.0).0 > 20.0);
    }
    // four legs climb what two do not
    let l = Library::default();
    assert!(climbs(&l.row("deer").unwrap(), 49.0, NATURAL, 1.0).0 > 3.0 && climbs(&l.row("walk").unwrap(), 49.0, NATURAL, 1.0).0 < 0.3);
}
#[test]
fn nobody_jumps_up_a_wall_either() {
    let hill = Plain { slope: 60f64.to_radians().tan(), sea: false };
    for r in feet() {
        let mut s = standing([0.0; 3]);
        // (where their feet are down: a deer leaps three metres high)
        let mut high = 0f64;
        for i in 0..600 { step(&r, &mut s, &Intent { fwd: 1.0, boost: true, jump: i % 50 == 0, steep: Steep::default(), ..Default::default() }, DT, &hill, false); if s.grounded { high = high.max(s.at[1]) } }
        println!("JUMPS {}: {high:.2} m up, {:.1} m in the end", r.id, s.at[1]);
        assert!(high < 1.0 && s.at[1] < 4.0, "{} jumped {high} m up", r.id);
    }
}
#[test]
fn stairs_and_kerbs_are_no_slopes() {
    // stairs indoors and steep ones, on their own and slantwise; a kerb; a porch with three steps; a porch that the ground was drawn up to; a bank a metre high
    let all: [(&str, fn(f64, f64) -> f64); 7] = [
        ("stairs", |_, z| (-z / 0.28).floor().clamp(0.0, 40.0) * 0.17),
        ("steep stairs", |_, z| (-z / 0.22).floor().clamp(0.0, 40.0) * 0.21),
        ("stairs slantwise", |x, z| ((x * 0.6 - z * 0.8) / 0.28).floor().clamp(0.0, 40.0) * 0.17),
        ("kerb", |_, z| if z < -2.0 { 0.15 } else { 0.0 }),
        ("porch", |_, z| ((-z - 2.0) / 0.3 + 1.0).floor().clamp(0.0, 3.0) * 0.2),
        ("ground up to a porch", |_, z| ((-z - 2.0) * 0.9).clamp(0.0, 0.9)),
        ("bank", |_, z| ((-z - 2.0) * 1.2).clamp(0.0, 1.0)),
    ];
    for r in feet() { for (name, ground) in all { for boost in [false, true] {
        let run = |steep: Steep| {
            let (mut s, w, mut path) = (standing([0.0, 0.0, 0.1]), Shaped(ground), vec![]);
            // up, and down again
            for i in 0..600 { step(&r, &mut s, &Intent { fwd: if i < 300 { 1.0 } else { -1.0 }, boost, steep, ..Default::default() }, DT, &w, false); path.push(s.at) }
            path
        };
        let (plain, steep) = (run(Steep::OFF), run(Steep::default()));
        assert!(plain[299][1] > 0.1 || r.body.step < 0.21, "{} does not get up the {name} at all", r.id);
        assert!(plain == steep, "{} goes otherwise on the {name}: {:?} {:?}", r.id, plain[299], steep[299]);
    } } }
}

/// an aircraft that comes at the ground at `down` m/s and `along`, with its nose and its wings so: how damaged it is, and where it ends
fn comes_down(id: &str, harm: f64, [down, along]: [f64; 2], [pitch, roll]: [f64; 2]) -> (f64, State) {
    let mut g = Game::bare();
    g.world.physics.fixed([0.0; 3], ground());
    g.world.set_mode(id, None).unwrap();
    g.world.tuned(&mut |o| if o.id() == "aircraft" { o.set("harm", harm) });
    let r = g.world.rider.as_mut().unwrap();
    let mut s = State::new([0.0, down / 60.0 * 2.0, 0.0], 0.0);
    (s.vel, s.speed, s.pitch, s.roll, s.lever) = ([0.0, -down, -along], along, pitch, roll, 0.0);
    r.state = s;
    for _ in 0..600 { g.frame(DT); }
    let s = g.world.rider.as_ref().unwrap().state;
    (s.damage, s)
}
#[test]
fn a_dive_wrecks_an_aircraft_and_a_landing_does_not() {
    for (id, along) in [("plane", 30.0), ("jet", 70.0), ("helicopter", 5.0), ("omnicopter", 3.0)] {
        let say = |what: &str, d: f64| println!("CRASH {id} {what}: damage {d:.2}");
        let (soft, hard) = (comes_down(id, 1.0, [1.5, along], [0.05, 0.0]).0, comes_down(id, 1.0, [4.5, along], [0.05, 0.1]).0);
        let rough = comes_down(id, 1.0, [if id == "helicopter" { 14.0 } else { 10.0 }, along], [0.0, 0.0]).0;
        let (dive, s) = comes_down(id, 1.0, [43.0, 43.0], [-0.78, 0.0]);
        let side = comes_down(id, 1.0, [4.0, 61.0], [0.0, 1.2]).0;
        for (w, d) in [("softly", soft), ("hard", hard), ("very hard", rough), ("in a dive at 61 m/s", dive), ("on a wing at 61 m/s", side)] { say(w, d) }
        assert!(soft == 0.0 && hard == 0.0, "{id} {soft} {hard}");
        assert!(rough > 0.1 && rough < 1.0, "{id} {rough}");
        assert!(dive == 1.0 && side == 1.0, "{id} {dive} {side}");
        assert!(s.grounded && s.speed.abs() < 0.5 && s.effort < 0.05 && s.hot < 0.05, "{id} goes on: {s:?}");
        // with the row at nought nothing harms it
        assert_eq!(comes_down(id, 0.0, [43.0, 43.0], [-0.78, 0.0]).0, 0.0);
    }
}
#[test]
fn whoever_only_holds_the_keys_lands_unharmed() {
    // straight down with the key for it
    for id in ["helicopter", "omnicopter"] {
        let l = Library::default();
        let r = l.row(id).unwrap();
        let mut s = State::new([0.0, 60.0, 0.0], 0.0);
        let (mut most, mut fell) = (0f64, 0f64);
        for _ in 0..1800 { fell = fell.min(s.vel[1]); step(&r, &mut s, &Intent { lift: -1.0, ..Default::default() }, DT, &FLAT, false); most = most.max(s.strike) }
        println!("LANDS {id}: at {fell:.1} m/s, strike {most:.2}");
        assert!(s.grounded && most == 0.0, "{id} {most}");
    }
    // over a field that is not flat, along the ground as fast as it takes off
    for id in ["plane", "jet"] {
        let l = Library::default();
        let r = l.row(id).unwrap();
        let w = Shaped(|x, z| (x / 9.0).sin() * 0.15 + (z / 14.0).sin() * 0.25);
        let mut s = State::new([0.0, 0.3, 0.0], 0.0);
        s.grounded = true;
        let mut most = 0f64;
        for i in 0..900 { step(&r, &mut s, &Intent { fwd: if i < 500 { 1.0 } else { -1.0 }, ..Default::default() }, DT, &w, false); most = most.max(s.strike) }
        println!("ROLLS {id}: at {:.1} m/s in the end, strike {most:.2}", s.speed);
        assert_eq!(most, 0.0, "{id}");
    }
}
