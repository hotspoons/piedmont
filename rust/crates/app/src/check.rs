//! `--check <what>[:<number>] <folder>`: a finished package shows by itself that something works that no test without a window
//! can show. tools/check-package.sh starts it, with a HOME of its own. It plays in its window, writes one line to
//! `<folder>/<what>.txt` and what it saw to `<folder>/<what>.png`, and ends with 0 if all is well. The number: s that a
//! leap may take, or m that a missile's blast reaches; 0 shows that the check can fail.
use super::{mark, Play};
use crate::{gpu::shot, options::Options};
use piedmont_engine::{camera::Camera, car::{turn, V}, modes::place::From, parked::{Key, Parked}};
use piedmont_os::place;
use piedmont_view::Words;
use std::{path::{Path, PathBuf}, time::Instant};

/// m: how far the long leap goes, how far off a road may be that they are put down on, and round them all has to be there
const FAR: f64 = 10_000.0;
const OFF: f64 = 300.0;
const ROUND: f64 = 500.0;
/// s a leap may take until all is there, unless the line says otherwise
const LEAP: f64 = 30.0;
/// s after which a check that is not over has failed, unless --seconds says otherwise: a card may have to make its programs first
const LONGEST: f64 = 600.0;
/// m from the side of a car to where the missile is to go off, and how much more or less it may be; how far from where
/// it was aimed, or something was in the way; and how many cars
const BESIDE: f64 = 1.0;
const ABOUT: f64 = 0.3;
const NEAR: f64 = 1.0;
const SHOTS: usize = 5;
const TRIES: usize = 40;
/// s after a blast until it is looked where the car is
const FLIES: f64 = 2.0;
const SEEN: f64 = 0.3;
/// s before anything begins, and s and pictures that the game has to go on after it
const FIRST: f64 = 3.0;
const AFTER: f64 = 3.0;
const DRAWN: u32 = 10;

/// one parked car, from one of its sides
struct Shot { car: Parked, side: f64, aim: V, from: V, /** s of the game's own time, which a slow card stretches */ since: f64, was: u32, sent: bool, hit: Option<(f64, f64)>, /** m/s, the most that was seen */ fast: f64 }
enum Stage {
    Start,
    Leap { to: [f64; 2], way: f64, from: Instant, there: Option<f64>, whole: Option<(f64, Instant)> },
    /// looks about for parked cars; `best`: how many there were, and where
    Look { home: V, n: usize, since: f64, best: (usize, V) },
    Shoot { mid: V, tried: Vec<(Key, bool)>, blasts: Vec<V>, /** m that a missile goes off before what it is aimed at: the first one tells */ early: f64, /** m from the car to the blast, m it was thrown, and m/s at most */ done: Vec<[f64; 3]>, now: Option<Box<Shot>> },
    /// `on`: since when rays run, and since when whole pictures are drawn with them
    Rays { on: Option<Instant>, draws: Option<Instant> },
    After { since: Instant, pictures: u32, says: String },
}
pub struct Check { what: String, limit: f64, reach: Option<f64>, /** there is a picture already */ taken: bool, longest: f64, out: PathBuf, from: Instant, pictures: u32, stage: Stage }
/// none: it goes on
type Is = Option<Result<String, String>>;

fn less(a: V, b: V) -> V { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn long(a: V) -> f64 { dot(a, a).sqrt() }
fn plus(a: V, b: V, k: f64) -> V { [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k] }
fn flat(a: V, b: V) -> f64 { (a[0] - b[0]).hypot(a[2] - b[2]) }
/// an eye beside a struck car's place that looks at where it is
fn seen(c: &Camera, s: &Shot, to: V) -> Camera {
    let side = turn(s.car.turn, [0.0, 0.0, s.side]);
    let mut c = c.clone();
    (c.taken, c.at, c.eye) = (true, plus(to, [0.0, 1.0, 0.0], 0.7), plus(plus(s.car.at, side, 11.0), [0.0, 1.0, 0.0], 3.0));
    c
}
/// m from a point to the box of a car that stands at its place
fn gap(c: &Parked, p: V) -> f64 {
    let (d, h) = (less(p, c.at), c.half());
    let [l, u, s] = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]].map(|a| dot(d, turn(c.turn, a)));
    long([(l.abs() - h[0]).max(0.0), ((u - h[1]).abs() - h[1]).max(0.0), (s.abs() - h[2]).max(0.0)])
}
fn span(v: impl Iterator<Item = f64>) -> String { let (a, b) = v.fold((f64::MAX, 0.0f64), |(a, b), v| (a.min(v), b.max(v))); format!("{a:.1} to {b:.1}") }

impl Check {
    pub fn new(o: &Options) -> Result<Option<Check>, String> {
        let Some((what, out)) = o.check.clone() else { return Ok(None) };
        // (it changes settings, and nobody's own are to be touched)
        if !place::settings().starts_with(&out) || !place::cache().starts_with(&out) { return Err("--check keeps its settings and its cache in the folder it is given; tools/check-package.sh starts it so".into()) }
        let (what, n) = match what.split_once(':') { Some((w, s)) => (w.to_string(), Some(s.parse::<f64>().map_err(|_| format!("--check: {s} is not a number"))?)), None => (what, None) };
        if !["leap", "missile", "slow", "f9"].contains(&what.as_str()) { return Err(format!("--check knows leap, missile, slow and f9, not {what}")) }
        Ok(Some(Check { what, limit: n.unwrap_or(LEAP), reach: n, taken: false, longest: o.seconds.unwrap_or(LONGEST), out, from: Instant::now(), pictures: 0, stage: Stage::Start }))
    }
}
impl Play<'_> {
    /// Before each picture. True: it is over, and the program ends
    pub(super) fn looks(&mut self) -> bool {
        let Some(mut c) = self.check.take() else { return false };
        c.pictures += 1;
        let is = match self.look(&mut c) { None if c.from.elapsed().as_secs_f64() > c.longest => Some(Err(format!("it was not over after {} s", c.longest))), is => is };
        let Some(is) = is else { self.check = Some(c); return false };
        // (a picture of what went wrong is worth as much)
        let is = if is.is_ok() && c.taken { is } else { match self.photo(&c.out.join(format!("{}.png", c.what))) { Ok(()) => is, Err(e) => Err(format!("{}; and there is no picture: {e}", is.unwrap_or_else(|e| e))) } };
        let line = match &is { Ok(s) => format!("ok   {}: {s}", c.what), Err(s) => format!("FAIL {}: {s}", c.what) };
        println!("check: {line}");
        self.failed = std::fs::write(c.out.join(format!("{}.txt", c.what)), format!("{line}\n")).map_err(|e| e.to_string()).and(is.map(|_| ())).err();
        true
    }
    fn look(&mut self, c: &mut Check) -> Is {
        match &mut c.stage {
            Stage::Start => {
                if c.what == "slow" || c.what == "f9" { c.stage = Stage::Rays { on: None, draws: None }; return None }
                if c.from.elapsed().as_secs_f64() < FIRST || c.pictures < 30 { return None }
                let home = self.game.world.here();
                if c.what == "leap" { return match self.leaps(home) { Ok(s) => { c.stage = s; None } Err(e) => Some(Err(e)) } }
                let up = [home[0], home[1] + 60.0, home[2]];
                if let Err(e) = self.game.world.set_mode("helicopter", Some(From { at: up, yaw: 0.0, vel: [0.0; 3], exact: true })) { return Some(Err(format!("there is no helicopter: {e}"))) }
                if let Some(r) = c.reach { self.game.world.arms.numbers.blast.reach = r }
                c.stage = Stage::Look { home: up, n: 0, since: self.game.world.time, best: (0, up) };
                None
            }
            Stage::Leap { to, way, from, there, whole } => {
                let (t, w) = (from.elapsed().as_secs_f64(), &self.game.world);
                let (at, Some(site)) = (w.here(), &w.site) else { return Some(Err("the map is gone".into())) };
                if there.is_none() && !self.screen.as_ref().is_some_and(|s| s.atlas.traveling()) { *there = Some(t) }
                let up = w.ground(at[0], at[2]).map(|g| at[1] - g);
                let stands = up.is_some_and(|u| (-0.5..3.0).contains(&u));
                if there.is_some() && whole.is_none() && stands && site.near(at[0], at[2]) && site.dressed(at[0], at[2], ROUND) { *whole = Some((t, Instant::now())) }
                let Some((all, since)) = whole else {
                    return (t > c.limit + 15.0).then(|| Err(format!("not whole {t:.0} s after a leap of {:.1} km ({} s are allowed); {}; {}", *way / 1000.0, c.limit, there.map_or("still on the way".into(), |t| format!("put down after {t:.1} s")), up.map_or("no ground there".into(), |u| format!("{u:.1} m over the ground")))))
                };
                // (whoever falls through the ground does so now)
                if since.elapsed().as_secs_f64() < AFTER { return None }
                let off = (at[0] - to[0]).hypot(at[2] - to[1]);
                let says = format!("{:.1} km; put down after {:.1} s, everything within {ROUND:.0} m there after {all:.1} s ({} s are allowed), {off:.0} m from the goal, {:.1} m over the ground {AFTER:.0} s later", *way / 1000.0, there.unwrap_or(0.0), c.limit, up.unwrap_or(f64::NAN));
                Some(if *all <= c.limit && off < OFF && stands { Ok(says) } else { Err(says) })
            }
            Stage::Look { home, n, since, best } => {
                let spot = |n: usize| [home[0] + (n % 3) as f64 * 500.0 - 500.0, home[1], home[2] + (n / 3) as f64 * 500.0 - 500.0];
                let at = spot(*n);
                self.hang(at, 0.0);
                if self.game.world.time - *since < FIRST { return None }
                let some = self.game.world.parked(at[0], at[2], 300.0).count();
                if some > best.0 { *best = (some, at) }
                (*n, *since) = (*n + 1, self.game.world.time);
                if *n == 9 || best.0 >= TRIES {
                    if best.0 == 0 { return Some(Err("no car is parked anywhere about".into())) }
                    println!("check: {} cars are parked within 300 m of {:.0?}", best.0, best.1);
                    c.stage = Stage::Shoot { mid: best.1, tried: vec![], blasts: vec![], early: 0.0, done: vec![], now: None }
                }
                None
            }
            Stage::Shoot { mid, tried, blasts, early, done, now } => {
                let Some(s) = now else {
                    let all = |done: &[[f64; 3]]| format!("the blast {} m from the car's side; {FLIES:.0} s later the car was {} m away, its top speed {} m/s", span(done.iter().map(|d| d[0])), span(done.iter().map(|d| d[1])), span(done.iter().map(|d| d[2])));
                    if done.len() == SHOTS { return Some(Ok(format!("{SHOTS} of {SHOTS} parked cars were struck by missiles from a helicopter, {}", all(done)))) }
                    let w = &self.game.world;
                    let free = |c: &&Parked| blasts.iter().all(|b| flat(*b, c.at) > 25.0);
                    // (from its other side, where something is in the way from the first)
                    let next = w.parked(mid[0], mid[2], 300.0).filter(free).flat_map(|c| [(c, true), (c, false)]).filter(|(c, s)| !tried.contains(&(c.key(), *s))).min_by(|a, b| flat(a.0.at, *mid).total_cmp(&flat(b.0.at, *mid))).map(|(c, s)| (c.clone(), s));
                    let Some((car, side)) = next.filter(|_| tried.len() < TRIES) else {
                        self.hang(*mid, 0.0);
                        return Some(Err(format!("only {} of {SHOTS} missiles went off beside a car as they should, of {} tried", done.len(), tried.len())))
                    };
                    tried.push((car.key(), side));
                    let side = if side { 1.0 } else { -1.0 };
                    let out = turn(car.turn, [0.0, 0.0, side]);
                    let mut aim = plus(car.at, out, car.half()[2] + BESIDE - *early);
                    aim[1] = w.ground(aim[0], aim[2]).unwrap_or(aim[1]);
                    let from = plus([aim[0], aim[1] + 45.0, aim[2]], out, 50.0);
                    *now = Some(Box::new(Shot { car, side, aim, from, since: w.time, was: 0, sent: false, hit: None, fast: 0.0 }));
                    return None
                };
                let from = s.from;
                let yaw = (s.aim[2] - from[2]).atan2(s.aim[0] - from[0]);
                self.hang(from, yaw);
                let w = &mut self.game.world;
                let late = w.time - s.since;
                if !s.sent {
                    if late < 1.5 { return None }
                    let Some(b) = w.barrels(true).first().copied() else { return Some(Err("the helicopter has no missiles".into())) };
                    (s.sent, s.was, s.since) = (true, w.arms.landed, w.time);
                    w.launch(b.from, less(s.aim, b.from), 0.0, 600.0, b.own);
                    return None
                }
                let Some((m, since)) = s.hit else {
                    if w.arms.landed == s.was { if late > 10.0 { println!("check: a missile at {:.1?} never landed", s.aim); *now = None } return None }
                    let at = w.arms.last.unwrap_or_default();
                    blasts.push(at);
                    if long(less(at, s.aim)) > NEAR { println!("check: something was in the way of {:.1?}, it went off at {at:.1?}", s.aim); *now = None } else { s.hit = Some((gap(&s.car, at), w.time)) }
                    return None
                };
                if let Some(b) = w.standing.loose.get(&s.car.key()).and_then(|l| l.body()) { let v = w.physics.bodies[b].linvel(); s.fast = s.fast.max(long([0, 1, 2].map(|i| f64::from(v[i])))) }
                // the picture is of the last one while it flies, from where the missile came
                if !c.taken && done.len() + 1 == SHOTS && w.time - since >= SEEN {
                    let (was, to) = (w.camera.clone(), w.standing.loose.get(&s.car.key()).map_or(s.car.at, |l| l.at));
                    w.camera = seen(&was, s, to);
                    c.taken = true;
                    let done = self.photo(&c.out.join("missile.png"));
                    self.game.world.camera = was;
                    return done.err().map(Err)
                }
                if w.time - since < FLIES { return None }
                let to = w.standing.loose.get(&s.car.key()).map(|l| l.at);
                let moved = to.map(|a| long(less(a, s.car.at)));
                // (what is wrong is to be seen where it stands)
                if moved.is_none() { w.camera = seen(&w.camera, s, s.car.at) }
                *early = (*early + m - BESIDE).clamp(-NEAR, NEAR);
                let Some(moved) = moved else { return Some(Err(format!("a missile went off {m:.1} m from the side of a parked car and the car was not struck ({} were before it)", done.len()))) };
                println!("check: a blast {m:.2} m from a parked car threw it {moved:.1} m in {FLIES:.0} s, at {:.1} m/s at most", s.fast);
                if (m - BESIDE).abs() < ABOUT { done.push([m, moved, s.fast]) }
                *now = None;
                None
            }
            Stage::Rays { on, draws } => {
                let now = Instant::now();
                if self.safe.on() { on.get_or_insert(now); }
                let Some(s) = &self.screen else { return None };
                let off = !self.o.rays.borrow().on || self.turn.is_none() && s.scene.tracer.is_none() && s.scene.refused.is_some();
                let went = self.went.clone().or(s.scene.refused.clone()).unwrap_or("nobody asked for them".into());
                let slow = c.what == "slow";
                if off {
                    let Some(on) = on.filter(|_| slow) else { return Some(Err(format!("rays went off before they were to: {went}"))) };
                    c.stage = Stage::After { since: now, pictures: c.pictures, says: format!("off by itself {:.1} s after the trial began. \"{went}\"", on.elapsed().as_secs_f64()) };
                    return None
                }
                if slow { return self.safe.passed().then(|| Err("rays passed their trial, slow as they were".into())) }
                if s.scene.tracer.is_none() || !self.safe.on() || self.safe.small().is_some() { return None }
                if draws.get_or_insert(now).elapsed().as_secs_f64() < 1.0 { return None }
                self.key("F9", true, false);
                self.key("F9", false, false);
                c.stage = Stage::After { since: now, pictures: c.pictures, says: "rays drew for a second, and what the key does turned them off".into() };
                None
            }
            Stage::After { since, pictures, says } => {
                let on = self.o.rays.borrow().on || self.turn.is_some() || self.screen.as_ref().is_some_and(|s| s.scene.tracer.is_some());
                if on { return Some(Err(format!("{says}; but rays are on"))) }
                let n = c.pictures - *pictures;
                if since.elapsed().as_secs_f64() < AFTER || n < DRAWN { return None }
                let kept = std::fs::read_to_string(place::settings()).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()).is_some_and(|v| v["rays"]["on"] == false);
                let says = format!("{says}; {n} pictures in the {:.0} s after it; {}", since.elapsed().as_secs_f64(), if kept { "off in the settings too" } else { "but not off in the settings" });
                Some(if kept && !mark().0.exists() { Ok(says) } else { Err(says) })
            }
        }
    }
    fn leaps(&mut self, home: V) -> Result<Stage, String> {
        let (w, Some(s)) = (&mut self.game.world, &mut self.screen) else { return Err("there is no window".into()) };
        let site = w.site.as_ref().ok_or("there is no map")?;
        let inside = |p: [f64; 2]| w.rules.bounds.is_none_or(|b| p[0] > b[0] && -p[1] > b[1] && p[0] < b[2] && -p[1] < b[3]);
        let to = (0..32).map(|i| (f64::from(i) * std::f64::consts::TAU / 32.0).sin_cos()).map(|(a, b)| [home[0] + a * FAR, home[2] + b * FAR]).find(|p| inside(*p) && site.land(p[0], p[1])).ok_or("the map has no ground 10 km from here")?;
        s.atlas.go(w, [to[0], -to[1]]);
        if !s.atlas.traveling() { return Err("the leap did not begin".into()) }
        Ok(Stage::Leap { to, way: (to[0] - home[0]).hypot(to[1] - home[2]), from: Instant::now(), there: None, whole: None })
    }
    /// the helicopter stays where it is put
    fn hang(&mut self, at: V, yaw: f64) {
        let Some(r) = &mut self.game.world.rider else { return };
        r.moved = true;
        (r.state.at, r.state.yaw, r.state.roll, r.state.pitch, r.state.vel, r.state.speed, r.state.grounded) = (at, yaw, 0.0, 0.0, [0.0; 3], 0.0, false);
    }
    /// what the window shows, drawn once more to be kept
    fn photo(&mut self, out: &Path) -> Result<(), String> {
        let Some(s) = &mut self.screen else { return Err("no window".into()) };
        let size = [s.config.width, s.config.height];
        let t = s.gpu.device.create_texture(&wgpu::TextureDescriptor { label: Some("check"), size: wgpu::Extent3d { width: size[0], height: size[1], depth_or_array_layers: 1 }, mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: s.view, usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC, view_formats: &[], texture_binding_view_dimension: None });
        let view = t.create_view(&Default::default());
        for _ in 0..2 { piedmont_view::draw(&s.gpu, &mut s.scene, &mut s.sun, &self.game.world, Some(&Words::default()), None, &view, size) }
        shot(&s.gpu, &t, out)
    }
}
