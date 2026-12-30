//! What everything that gets about can do, in numbers one knows from life: how fast, how soon, how far to a stop, how hard round a
//! bend, and what a hill, a fall and an engine that is off make of it. `--ignored --nocapture` prints the table for
//! docs/dev/physics.md; the tests hold what was found wrong and mended.
use piedmont_engine::{car::{Controls, V}, modes::{row::{Body, Flight, Motion, Row}, step, Around, Hit, Intent, State, Water}, physics::{Layer, Physics}, rapier3d::{parry::utils::Array2, prelude::{ColliderBuilder, Vector}}, vehicles::Library, Game};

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
        if l.is_car(&id) { println!("car {id}: {}", car(&id)); continue }
        let Ok(r) = l.row(&id) else { continue };
        match &r.motion { Motion::Legs(_) => println!("legs {id}: {}", legs(&r)), Motion::Wheels(_) => println!("wheels {id}: {}", wheels(&r)), Motion::Boat(_) => println!("boat {id}: {}", boat(&r)), Motion::Air(_) => println!("air {id}: {}", air(&r)), _ => {} }
    }
}
