//! Does the world keep up with a jet? Somebody flies over a real map as a page has it: one thread, some milliseconds of
//! each picture for making things, and a network that is fast, slow, or fails. Ten times a second rays go out from the eye
//! to the ground, and what they meet is counted: ground, no ground at all, ground without what stands on it. Time is
//! counted and not waited for, and what is made is timed by what this thread itself was busy, so a busy machine changes little.
#![cfg(unix)]
use piedmont::{engine::{files::{long, Files, Work}, hand::{Fetched, Post}, modes::place::From, outer::Lie, water::fall, Game, Start, site::{Beside, Budget, Ground, Key, Site, MB}}, gpu};
use piedmont_render::{Gpu, Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Atlas, Dress, Made};
use std::{cell::RefCell, collections::{BTreeMap, BTreeSet, HashMap}, path::PathBuf, rc::Rc};

const DT: f64 = 1.0 / 60.0;
fn map() -> String { std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-bowie-md".into()) }
fn number(name: &str, or: f64) -> f64 { std::env::var(name).ok().and_then(|s| s.parse().ok()).unwrap_or(or) }
/// s that this thread was busy
fn busy() -> f64 {
    let mut t = libc::timespec { tv_sec: 0, tv_nsec: 0 };
    // SAFETY: it writes to `t` and to nothing else
    unsafe { libc::clock_gettime(libc::CLOCK_THREAD_CPUTIME_ID, &mut t) };
    t.tv_sec as f64 + t.tv_nsec as f64 * 1e-9
}

/// `rate`: megabits a second; `late`: s until an answer begins; `fails`: one request of so many; `gone`: from when to when nothing answers, s
#[derive(Clone, Copy)]
struct Line { name: &'static str, rate: f64, late: f64, fails: Option<u64>, gone: [f64; 2] }
const LINES: [Line; 3] = [
    Line { name: "fast", rate: 100.0, late: 0.04, fails: None, gone: [0.0; 2] },
    Line { name: "slow", rate: 12.0, late: 0.12, fails: None, gone: [0.0; 2] },
    Line { name: "failing", rate: 40.0, late: 0.08, fails: Some(7), gone: [20.0, 26.0] },
];
/// a file of a map, or by `@name/file` one of a map beside it (`engine::joined`)
fn file(dir: &std::path::Path, name: &str) -> PathBuf { match name.strip_prefix('@').and_then(|n| n.split_once('/')) { Some((map, f)) => dir.join("../..").join(map).join("web").join(f), None => dir.join(name) } }
struct Net { post: Rc<RefCell<Post>>, dir: PathBuf, line: Line, open: Vec<(u32, String, f64, f64)>, bytes: f64, asked: u64, t: f64, sizes: HashMap<String, f64> }
impl Net {
    fn tick(&mut self, dt: f64) {
        self.t += dt;
        let mut post = self.post.borrow_mut();
        for id in post.cut() { if let Some(i) = self.open.iter().position(|o| o.0 == id) { self.open.remove(i); post.arrived(id, Err("left".into())) } }
        for l in post.wanted().lines() {
            let (id, name) = l.split_once(' ').unwrap();
            let size = *self.sizes.entry(name.into()).or_insert_with(|| std::fs::metadata(file(&self.dir, name)).map_or(0, |m| m.len()) as f64);
            self.open.push((id.parse().unwrap(), name.into(), self.line.late, size))
        }
        if (self.line.gone[0]..self.line.gone[1]).contains(&self.t) { for o in self.open.drain(..) { post.arrived(o.0, Err("no network".into())) } return }
        // (a page has twelve open at a time)
        let mut left = self.line.rate * 125_000.0 * dt;
        for o in self.open.iter_mut().take(12) { o.2 -= dt }
        loop {
            let n = self.open.iter().take(12).filter(|o| o.2 <= 0.0 && o.3 > 0.0).count();
            if n == 0 || left < 1.0 { break }
            let each = left / n as f64;
            for o in self.open.iter_mut().take(12).filter(|o| o.2 <= 0.0 && o.3 > 0.0) { let b = each.min(o.3); o.3 -= b; left -= b; self.bytes += b }
        }
        let (dir, asked, line) = (&self.dir, &mut self.asked, self.line);
        self.open.retain(|(id, name, late, size)| {
            let done = *late <= 0.0 && *size <= 0.0;
            if done { *asked += 1; let bad = line.fails.is_some_and(|n| *asked % n == 0); post.arrived(*id, if bad { Err("it failed".into()) } else { std::fs::read(file(dir, name)).map_err(|e| e.to_string()) }) }
            !done
        })
    }
}

/// what was asked for, and what became of it
type Tally = Rc<RefCell<BTreeMap<String, u64>>>;
struct Counted<T> { inner: Fetched<T>, tally: Tally, what: fn(&T) -> String }
impl<T> Files<T> for Counted<T> {
    fn want(&mut self, w: Work<T>) {
        let kind = match &w.name { None => "nothing but time".into(), Some(n) => { let mut s = n.split('/'); let (dir, level) = (s.next().unwrap_or(""), s.next().unwrap_or("")); let end = n.rsplit('.').next().unwrap_or(""); if matches!(dir, "pyr" | "outer") { format!("{} {}", if level == "14" { "near" } else { "far" }, if end == "pack" { "ground" } else { "photograph" }) } else { dir.to_string() } } };
        *self.tally.borrow_mut().entry(format!("asked: {kind}")).or_default() += 1;
        self.inner.want(w)
    }
    fn arrived(&mut self, wait: bool) -> Option<T> { let t = self.inner.arrived(wait)?; *self.tally.borrow_mut().entry((self.what)(&t)).or_default() += 1; Some(t) }
}
fn of_ground(g: &Ground) -> String { match g { Ground::Tile((_, fine), r) => format!("made: ground {}{}", if *fine { "fine" } else { "coarse" }, if r.is_ok() { "" } else { ", failed" }), Ground::Cell(_, whole, r) => format!("made: square {}{}", if *whole { "whole" } else { "in part" }, if r.is_ok() { "" } else { ", failed" }), Ground::Left(t, _) => format!("given up: {}", if t.is_some() { "ground" } else { "square" }), Ground::Near(..) => "made: plan".into(), Ground::Net(..) => "made: streets".into(), Ground::Lie(..) => "made: ground past the map".into(), Ground::Spots(..) => "made: spots".into(), Ground::Index(_, r) => format!("made: index{}", if r.is_ok() { "" } else { ", failed" }) } }
fn of_made(m: &Made) -> String { match m { Made::Piece { of, .. } => format!("made: piece {}", if of.fine { "fine" } else { "coarse" }), Made::Left(..) => "given up: piece".into(), Made::Land(_, _, r) => format!("made: far ground{}", if r.is_ok() { "" } else { ", failed" }), Made::Far(..) => "made: far photograph".into(), _ => "made: other".into() } }

/// `at`: metres east and north where it begins; `way`: degrees, clockwise from north; `turn`: degrees a second; `down`: how far below the horizon one looks
#[derive(Clone, Copy)]
struct Flight { name: &'static str, at: [f64; 2], way: f64, turn: f64, speed: f64, up: f64, down: f64 }
const FLIGHTS: [Flight; 4] = [
    Flight { name: "low, straight", at: [-3000.0, -12_500.0], way: 5.0, turn: 0.0, speed: 300.0, up: 120.0, down: 6.0 },
    Flight { name: "low, turning", at: [-1000.0, 0.0], way: 0.0, turn: 6.0, speed: 300.0, up: 120.0, down: 6.0 },
    Flight { name: "high, straight", at: [-3000.0, -12_500.0], way: 5.0, turn: 0.0, speed: 340.0, up: 1500.0, down: 22.0 },
    Flight { name: "high, turning", at: [-1000.0, 0.0], way: 0.0, turn: 6.0, speed: 340.0, up: 1500.0, down: 22.0 },
];
/// the same over the borders of crofton-md, where that is a map with others beside it (web/joint)
const SEAMS: [Flight; 5] = [
    Flight { name: "low, Crofton to Gambrills", at: [500.0, -3000.0], way: 9.0, turn: 0.0, speed: 300.0, up: 120.0, down: 6.0 },
    Flight { name: "low, Crofton to Bowie", at: [4000.0, 2000.0], way: 225.0, turn: 0.0, speed: 300.0, up: 120.0, down: 6.0 },
    Flight { name: "low, round and round over the border", at: [-2900.0, 1500.0], way: 0.0, turn: 6.0, speed: 300.0, up: 120.0, down: 6.0 },
    Flight { name: "high, Crofton to Gambrills", at: [500.0, -3000.0], way: 9.0, turn: 0.0, speed: 340.0, up: 1500.0, down: 22.0 },
    Flight { name: "high, Crofton to Bowie", at: [4000.0, 2000.0], way: 225.0, turn: 0.0, speed: 340.0, up: 1500.0, down: 22.0 },
];
/// what a page may take, here and on the card, for all it has (`share` of the page)
fn share(s: &mut Site, scene: &Scene) { s.allow(Budget { here: 256 * MB, card: ((number("CARD", 768.0) as u64) * MB).saturating_sub(scene.weights()[1]) }) }
/// the picture: so many rays over and down, and half of what it shows, as tangents
const RAYS: [i32; 2] = [25, 15];
const WIDE: [f64; 2] = [0.92, 0.52];
/// m: rays that go further are in the haze
const HAZE: f64 = 40_000.0;
/// m: as far as things stand on the ground of a map that is all there, and how near a piece must not come before it has them
const STANDS: f64 = 4500.0;
const POPS: f64 = 1500.0;
/// m: how near one sees what a photograph is made of
const SHARP: f64 = 2500.0;
/// m that a dot of the photograph covers, for each level of the map's tiles: from the first one there is of it
fn dots(dir: &std::path::Path) -> BTreeMap<u32, f64> {
    let wide = |p: PathBuf| { let b = std::fs::read(&p).ok()?; Some(u32::from_le_bytes(b.get(20..24)?.try_into().ok()?)) };
    let all: BTreeMap<u32, f64> = (6..=14).filter_map(|z| {
        let mut all: Vec<_> = std::fs::read_dir(dir.join(format!("pyr/{z}"))).ok()?.flatten().map(|f| f.path()).filter(|p| p.extension().is_some_and(|e| e == "ktx2")).collect();
        all.sort();
        Some((z, 180.0 / f64::from(1u32 << z) * 111_320.0 * 0.78 / f64::from(all.into_iter().find_map(wide)?)))
    }).collect();
    assert!(all.contains_key(&14), "this map has no packed photographs to count the dots of: {all:?}");
    all
}

/// which tile of the finest level a place is on
fn tile(s: &Site, x: f64, z: f64) -> Key {
    let mut at = s.place;
    for _ in 0..4 { let p = s.anchor.to_local(at[0], at[1], 0.0); at = [at[0] + (x - p[0]) / (111_320.0 * at[1].to_radians().cos()), at[1] + (-z - p[1]) / 111_320.0] }
    let side = 180.0 / f64::from(1u32 << 14);
    (((at[0] + 180.0) / side) as u32, ((90.0 - at[1]) / side) as u32)
}
#[derive(Default, Debug)]
struct Seen { rays: u64, /** met no ground */ holes: u64, /** pictures with any */ holed: u64, pictures: u64, /** met the map's own ground where things should stand and none do */ near: u64, bare: u64, /** and not even the woods of the far ground do */ empty: u64, /** two grounds in one place */ twice: u64, /** pieces that came where they were seen to */ popped: BTreeSet<Key>, came: usize, /** s: the longest without a break that there was a hole */ long: f64, now: f64, /** ms */ longest: f64, over: u64, worst: f64, /** how many m a dot covers where one is near, for each ray */ dots: Vec<f64>, /** tiles there was no room for, at most, and those let go for want of it */ refused: usize, thrown: u64, /** the first holes: how far off, and what the map has there */ where_: Vec<String> }
impl Seen {
    fn look(&mut self, s: &Site, scene: &Scene, eye: [f64; 2], way: f64, f: &Flight, dots: &BTreeMap<u32, f64>) {
        let shown: BTreeMap<_, _> = scene.lands().map(|(k, q, cut)| (*k, (*q, cut.clone()))).collect();
        let (d, c) = (f.down.to_radians().sin(), f.down.to_radians().cos());
        let (mut hole, mut all) = (0, 0);
        let mut meet = |x: f64, z: f64, far: f64| {
            let k = tile(s, x, z);
            let own = scene.shows(k);
            // (the coarser ones over it, and the quarter it is in)
            let by = (1..=14).filter(|up| shown.get(&(14 - up, k.0 >> up, k.1 >> up)).is_some_and(|(q, cut)| q[((k.1 >> (up - 1) & 1) * 2 + (k.0 >> (up - 1) & 1)) as usize] && !cut.iter().any(|c| (c.1, c.2) == (k.0 >> (14 - c.0), k.1 >> (14 - c.0))))).count();
            all += 1;
            hole += u64::from(!own && by == 0);
            if !own && by == 0 && self.where_.len() < 8 { self.where_.push(format!("    {far:.0} m off, tile {k:?}: the map {} it; over it the map has levels {:?}, drawn are {:?}", if s.off(x, z, 0.0_f64.next_up()).any(|o| o.0 == k) { "has" } else { "has not" }, (1..=14).filter(|up| s.far_tile((14 - up, k.0 >> up, k.1 >> up)).is_some()).map(|up| 14 - up).collect::<Vec<_>>(), (1..=14).filter(|up| shown.contains_key(&(14 - up, k.0 >> up, k.1 >> up))).map(|up| 14 - up).collect::<Vec<_>>())) }
            if far.hypot(f.up) < SHARP { let z = if own { Some(14) } else { (1..=14).map(|up| 14 - up).find(|z| shown.contains_key(&(*z, k.0 >> (14 - z), k.1 >> (14 - z)))) }; self.dots.push(z.and_then(|z| dots.get(&z)).copied().unwrap_or(1e3)) }
            self.twice += u64::from(usize::from(own) + by > 1);
            if far < STANDS && s.off(x, z, 0.0_f64.next_up()).any(|o| o.0 == k) { self.near += 1; self.bare += u64::from(!own); let up = (13, k.0 >> 1, k.1 >> 1); self.empty += u64::from(!own && !(shown.contains_key(&up) && scene.wooded(up))) }
        };
        for r in 0..RAYS[1] { for i in 0..RAYS[0] {
            let (u, v) = (f64::from(i * 2 - RAYS[0] + 1) / f64::from(RAYS[0] - 1) * WIDE[0], f64::from(RAYS[1] - 1 - r * 2) / f64::from(RAYS[1] - 1) * WIDE[1]);
            let (ahead, fall) = (c + v * d, d - v * c);
            if fall <= 0.0 { continue }
            let t = f.up / fall;
            let (a, b) = (ahead * t, u * t);
            let far = a.hypot(b);
            if far < HAZE { meet(eye[0] + way.sin() * a + way.cos() * b, eye[1] - way.cos() * a + way.sin() * b, far) }
        } }
        // (and what is right under it, for whoever looks down or from outside)
        for i in 0..8 { let a = f64::from(i) * 0.785; meet(eye[0] + a.sin() * f.up, eye[1] + a.cos() * f.up, f.up) }
        self.rays += all; self.holes += hole; self.pictures += 1; self.holed += u64::from(hole > 0);
        self.worst = self.worst.max(hole as f64 / all as f64);
        self.now = if hole > 0 { self.now + 0.1 } else { 0.0 };
        self.long = self.long.max(self.now);
    }
    fn share(&self, a: u64, b: u64) -> f64 { 100.0 * a as f64 / b.max(1) as f64 }
}
fn fly(gpu: &Gpu, f: &Flight, line: Line) -> Seen {
    let dir = PathBuf::from(map()).join("web");
    let read = |f: &str| std::fs::read_to_string(dir.join(f)).ok();
    let (post, tally) = (Rc::new(RefCell::new(Post::default())), Tally::default());
    let mut site = Site::read_among(read("manifest.json").expect("a map"), Beside { bridges: read("bridges.json").as_deref(), outer: read("outer/index.json").as_deref() }, read("joint/around.json").as_deref(), Box::new(Counted { inner: Fetched::new(post.clone(), busy, true), tally: tally.clone(), what: of_ground })).unwrap();
    let mut scene = Scene::new(gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Counted { inner: Fetched::new(post.clone(), busy, false), tally: tally.clone(), what: of_made }), SEASONS[2].1.day, 1);
    dress.up = f.up;
    let sharp = dots(&dir);
    let mut net = Net { post: post.clone(), dir, line: LINES[0], open: vec![], bytes: 0.0, asked: 0, t: 0.0, sizes: HashMap::new() };
    let (mut at, mut way) = ([f.at[0], -f.at[1]], f.way.to_radians());
    // it begins where everything has come
    let mut calm = 0;
    for n in 0.. {
        assert!(n < 60 * 600, "it never came: {} of the ground, {} pieces, {:?} far off", site.waiting(), dress.waiting(), dress.horizon());
        post.borrow_mut().until = busy() + 0.2;
        site.now += DT;
        share(&mut site, &scene);
        site.stream(at[0], at[1]);
        dress.sync(gpu, &mut scene, Some(&mut site), false);
        gpu.queue.submit([]);
        let _ = gpu.device.poll(wgpu::PollType::Poll);
        net.tick(DT);
        calm = if site.waiting() == 0 && dress.waiting() == 0 && dress.horizon()[1] == 0 { calm + 1 } else { 0 };
        if calm > 60 { break }
    }
    let mut seen = Seen::default();
    let mut on: BTreeSet<i32> = BTreeSet::new();
    seen.look(&site, &scene, at, way, f, &sharp);
    if seen.holes > 0 { println!("{:<8} {:<15} before it begins, with all that is wanted there, {} of {} rays meet no ground", line.name, f.name, seen.holes, seen.rays); println!("{}", seen.where_.join("\n")) }
    println!("{:<8} {:<15} before it begins: {} MB of pieces on the card and {} of all else, ground to {:.1} km, no room for {} tiles", line.name, f.name, scene.weights()[0] / MB, scene.weights()[1] / MB, site.reach / 1000.0, site.refused);
    let took: BTreeMap<&str, f64> = long().into_iter().map(|(k, v)| (k, v[1])).collect();
    tally.borrow_mut().clear();
    seen = Seen::default();
    let thrown = site.thrown;
    (net.line, net.t, net.bytes, net.asked) = (line, 0.0, 0.0, 0);
    let mut had: BTreeSet<Key> = site.off(at[0], at[1], 6000.0).map(|o| o.0).filter(|k| scene.has(*k)).collect();
    // (a page on a slower machine is given less: what this thread does in a millisecond, it does in `SLOW`)
    let slow = number("SLOW", 1.0);
    for n in 0..(number("LONG", 60.0) / DT) as usize {
        way += f.turn.to_radians() * DT;
        at = [at[0] + way.sin() * f.speed * DT, at[1] - way.cos() * f.speed * DT];
        let from = busy();
        post.borrow_mut().until = from + [0.003, 0.005][usize::from(dress.waiting() >= 12)] / slow;
        site.now += DT;
        on.extend(site.map_of(at[0], at[1]));
        share(&mut site, &scene);
        site.stream(at[0], at[1]);
        dress.sync(gpu, &mut scene, Some(&mut site), false);
        let ms = (busy() - from) * 1e3 * slow;
        seen.longest = seen.longest.max(ms);
        seen.over += u64::from(ms > 10.0);
        gpu.queue.submit([]);
        let _ = gpu.device.poll(wgpu::PollType::Poll);
        net.tick(DT);
        for (k, d) in site.off(at[0], at[1], 6000.0).filter(|o| scene.has(o.0)) { if had.insert(k) { seen.came += 1; if d < POPS { seen.popped.insert(k); } } }
        had.retain(|k| scene.has(*k));
        if n % 6 == 0 { seen.look(&site, &scene, at, way, f, &sharp) }
        seen.refused = seen.refused.max(site.refused);
    }
    println!("{:<8} {:<15} holes {:6.2} % of what is seen, {:5.1} % of the pictures, at worst {:5.1} %, {:4.1} s on end; nothing of its own stands on {:5.1} % of the near ground, no trees either on {:5.1} %; {} of {} pieces popped up; {:.2} % twice; the longest {:.0} ms, {} pictures over 10; {:.0} MB; broken {}",
        line.name, f.name, seen.share(seen.holes, seen.rays), seen.share(seen.holed, seen.pictures), seen.worst * 100.0, seen.long, seen.share(seen.bare, seen.near), seen.share(seen.empty, seen.near), seen.popped.len(), seen.came, seen.share(seen.twice, seen.rays), seen.longest, seen.over, net.bytes / 1e6, site.lacks().count());
    if !on.is_empty() { println!("    over {} maps: {on:?}", on.len()); assert!(on.len() > 1, "it never came to another map") }
    seen.thrown = site.thrown - thrown;
    seen.dots.sort_by(f64::total_cmp);
    let at = |q: f64| seen.dots.get((seen.dots.len() as f64 * q) as usize).copied().unwrap_or(0.0);
    println!("    within {SHARP} m a dot is {:.1} m in the middle, {:.1} at 90 %, {:.1} at 99 %; no room for {} tiles at most, {} let go for want of it", at(0.5), at(0.9), at(0.99), seen.refused, seen.thrown);
    if std::env::var("COUNT").is_ok() {
        let mut ms: Vec<(&str, f64)> = long().into_iter().map(|(k, v)| (k, v[1] - took.get(k).unwrap_or(&0.0))).filter(|v| v.1 > 50.0).collect();
        ms.sort_by(|a, b| b.1.total_cmp(&a.1));
        println!("    {}; waiting at the end: {} of the ground, {} pieces, {:?} far off (there, asked for)\n    ms of making, {:.0} in all: {}", tally.borrow().iter().map(|(k, n)| format!("{k} {n}")).collect::<Vec<_>>().join(", "), site.waiting(), dress.waiting(), dress.horizon(), ms.iter().map(|m| m.1).sum::<f64>(), ms.iter().map(|(k, v)| format!("{} {v:.0}", k.rsplit("::").next().unwrap_or(k))).collect::<Vec<_>>().join(", "));
    }
    seen
}
/// `FLIGHT`: only those with this in their name; `LONG`: s
fn all(line: Line) {
    let gpu = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap().0;
    let only = std::env::var("FLIGHT").unwrap_or_default();
    let mut bad = vec![];
    let joined = PathBuf::from(map()).join("web/joint/around.json").exists();
    for f in if joined { &SEAMS[..] } else { &FLIGHTS[..] }.iter().filter(|f| f.name.contains(&only)) {
        let s = fly(&gpu, f, line);
        assert!(s.pictures > 0 && s.rays > 0 && s.near > 0, "nothing was looked at");
        if s.holes > 0 { bad.push(format!("{}: {} rays met no ground", f.name, s.holes)) }
        if s.twice > 0 { bad.push(format!("{}: {} rays met two grounds", f.name, s.twice)) }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}
#[test]
#[ignore = "needs data/sites/crofton-bowie-md and a card, or VK_DRIVER_FILES with one of software"]
fn a_jet_does_not_outrun_the_world() { all(LINES[0]) }
#[test]
#[ignore = "needs data/sites/crofton-bowie-md and a card, or VK_DRIVER_FILES with one of software"]
fn nor_with_a_slow_network() { all(LINES[1]) }
#[test]
#[ignore = "needs data/sites/crofton-bowie-md and a card, or VK_DRIVER_FILES with one of software"]
fn nor_with_one_that_fails() { all(LINES[2]) }
/// The small map in the corner, in a jet across the map and out over its edge: how much of what the map has there is not in the picture.
/// `UP`: m, `SPEED`: m/s; `PIEDMONT_SHOTS`: a folder for pictures of it, at the seconds that `AT` names (12 60 90 97)
#[test]
#[ignore = "needs data/sites/crofton-bowie-md and a card, or VK_DRIVER_FILES with one of software"]
fn the_small_map_keeps_up_with_a_jet() {
    let gpu = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap().0;
    let (up, speed, slow) = (number("UP", 500.0), number("SPEED", 300.0), number("SLOW", 1.0));
    let shots = std::env::var("PIEDMONT_SHOTS").ok().map(PathBuf::from);
    let when: Vec<f64> = std::env::var("AT").unwrap_or("12 60 90 97".into()).split(' ').map(|t| t.parse().expect("seconds")).collect();
    if let Some(d) = &shots { std::fs::create_dir_all(d).unwrap() }
    let mut bad = vec![];
    for line in LINES {
        let dir = PathBuf::from(map()).join("web");
        let read = |f: &str| std::fs::read_to_string(dir.join(f)).ok();
        let post = Rc::new(RefCell::new(Post::default()));
        let of = |ground| Fetched::new(post.clone(), busy, ground);
        let site = Site::read_among(read("manifest.json").expect("a map"), Beside { bridges: read("bridges.json").as_deref(), outer: read("outer/index.json").as_deref() }, read("joint/around.json").as_deref(), Box::new(of(true))).unwrap();
        let mut g = Game::new(Start::default(), Some(site)).unwrap();
        let mut scene = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
        let mut dress = Dress::new(Box::new(Fetched::new(post.clone(), busy, false)), SEASONS[2].1.day, 1);
        let mut atlas = Atlas::new(Box::new(Fetched::new(post.clone(), busy, false).within(250.0)));
        let mut net = Net { post: post.clone(), dir: dir.clone(), line: LINES[0], open: vec![], bytes: 0.0, asked: 0, t: 0.0, sizes: HashMap::new() };
        for n in 0.. { assert!(n < 60 * 600, "it never came"); post.borrow_mut().until = busy() + 0.2; let there = g.ready(false).unwrap(); net.tick(DT); if there { break } }
        let [_, south, _, north] = g.world.site.as_ref().unwrap().bbox;
        let stand = g.world.here();
        // (somebody stands there for as long as it takes to choose a jet, and then flies north and out over the edge)
        let (still, go) = (10.0, (north - south + 6000.0) / speed);
        net.line = line;
        let (mut all, mut bare, mut long, mut now, mut worst) = (0usize, 0usize, 0f64, 0f64, 0f64);
        let mut told = String::new();
        for n in 0..((still + go) / DT) as usize {
            let t = n as f64 * DT;
            if n == (still / DT) as usize { g.world.set_mode("jet", Some(From { at: [stand[0], stand[1] + up, -(south + 1000.0)], yaw: 0.0, vel: [0.0, 0.0, -speed], exact: true })).unwrap(); }
            // (what a page does in a picture: web/src/lib.rs, `frame`)
            let making = [0.003, 0.005][usize::from(dress.waiting() >= 12)] / slow;
            let part = if atlas.busy() { [0.8, 0.3][usize::from(atlas.begun())] * making } else { 0.0 };
            post.borrow_mut().until = busy() + making - part;
            if t >= still {
                let y = g.world.ground(g.world.here()[0], g.world.here()[2]).unwrap_or(0.0) + up;
                let s = &mut g.world.rider.as_mut().unwrap().state;
                (s.yaw, s.pitch, s.roll, s.path) = (0.0, 0.0, 0.0, 0.0);
                (s.vel, s.at[1]) = ([0.0, 0.0, -speed], y);
            }
            g.frame(DT);
            dress.up = g.world.height();
            dress.sync(&gpu, &mut scene, g.world.site.as_mut(), false);
            if part > 0.0 { let mut p = post.borrow_mut(); p.until = p.until.max(busy() + part) }
            atlas.draw(&gpu, &mut scene, &mut g.world, [1920, 1080], DT, false);
            if let Some(d) = shots.as_ref().filter(|_| when.iter().any(|w| (t - w).abs() < DT / 2.0)) {
                const SIZE: [u32; 2] = [1920, 1080];
                let canvas = gpu.canvas(SIZE);
                piedmont_view::draw(&gpu, &mut scene, &mut Sun::of(SEASONS[2].1), &g.world, None, Some(DT), &canvas.create_view(&Default::default()), SIZE);
                let copy = gpu.copy(&canvas, |_| ());
                gpu::finish(&gpu).unwrap();
                std::fs::write(d.join(format!("{}-{t:.0}.ppm", line.name)), [format!("P6 {} {} 255\n", SIZE[0], SIZE[1]).as_bytes(), &copy.rgb().unwrap()].concat()).unwrap();
            }
            gpu.queue.submit([]);
            let _ = gpu.device.poll(wgpu::PollType::Poll);
            net.tick(DT);
            let [level, there, off, none] = atlas.lacks();
            if n % 300 == 0 { let at = g.world.here(); told += &format!("    {t:5.1} s, {:6.0} {:6.0}: size {level}, {there} there, {off} not here, {none} bare; {} of the ground and {} pieces waited for\n", at[0], -at[2], g.world.site.as_ref().map_or(0, |s| s.waiting()), dress.waiting()) }
            if t < still { continue }
            all += there;
            bare += none;
            if there > 0 { worst = worst.max(none as f64 / there as f64) }
            now = if none * 2 > there { now + DT } else { 0.0 };
            long = long.max(now);
        }
        let share = 100.0 * bare as f64 / all.max(1) as f64;
        println!("{:<8} the small map at {speed} m/s, {up} m up: {share:.1} % of what the map has there is bare, at worst {:.0} %, more than half of it for {long:.1} s on end\n{told}", line.name, worst * 100.0);
        println!("    ms of making: {}", long_ms());
        assert!(all > 0, "it was never over the map");
        if long > 2.0 { bad.push(format!("{}: more than half of the small map is bare for {long:.1} s on end", line.name)) }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}
/// Somebody stands on the map while one request of `FAIL` fails (5): what came without its photograph lies there as grass, and gets it all the same.
#[test]
#[ignore = "needs data/sites/crofton-bowie-md and a card, or VK_DRIVER_FILES with one of software"]
fn a_near_photograph_that_failed_comes_later() {
    let gpu = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap().0;
    let dir = PathBuf::from(map()).join("web");
    let read = |f: &str| std::fs::read_to_string(dir.join(f)).ok();
    let post = Rc::new(RefCell::new(Post::default()));
    let mut site = Site::read_among(read("manifest.json").expect("a map"), Beside { bridges: read("bridges.json").as_deref(), outer: read("outer/index.json").as_deref() }, read("joint/around.json").as_deref(), Box::new(Fetched::new(post.clone(), busy, true))).unwrap();
    let mut scene = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Fetched::new(post.clone(), busy, false)), SEASONS[2].1.day, 1);
    let line = Line { fails: Some(number("FAIL", 5.0) as u64), gone: [0.0; 2], ..LINES[2] };
    let mut net = Net { post: post.clone(), dir: dir.clone(), line, open: vec![], bytes: 0.0, asked: 0, t: 0.0, sizes: HashMap::new() };
    let at = [-1000.0, 0.0];
    let (mut grass, mut calm): (BTreeMap<Key, u64>, _) = (BTreeMap::new(), 0);
    for n in 0.. {
        assert!(n < 60 * 600, "{} pieces are grass still, {} are waited for", dress.plain().count(), dress.waiting());
        post.borrow_mut().until = busy() + 0.05;
        site.now += DT;
        share(&mut site, &scene);
        site.stream(at[0], at[1]);
        dress.sync(&gpu, &mut scene, Some(&mut site), false);
        gpu.queue.submit([]);
        let _ = gpu.device.poll(wgpu::PollType::Poll);
        net.tick(DT);
        for k in dress.plain() { let w = scene.weight(k); grass.entry(k).and_modify(|v| *v = w.min(*v)).or_insert(w); }
        calm = if site.waiting() == 0 && dress.waiting() == 0 && dress.plain().next().is_none() { calm + 1 } else { 0 };
        if calm > 120 { break }
    }
    println!("{} of {} pieces came without their photograph; all had it after {:.0} s", grass.len(), site.tiles.len(), net.t - 2.0);
    assert!(!grass.is_empty(), "no photograph of a piece failed");
    // (a photograph is most of what a coarse piece weighs, and hundreds of kilobytes of any)
    for (k, w) in &grass { if site.tiles.contains_key(k) { assert!(scene.weight(*k) > w + 100_000, "{k:?} has {} bytes, and had {w} as grass", scene.weight(*k)) } }
}
/// what was made since the test began, the longest first
fn long_ms() -> String { let mut v: Vec<(&str, f64)> = long().into_iter().map(|(k, v)| (k, v[1])).collect(); v.sort_by(|a, b| b.1.total_cmp(&a.1)); v.iter().take(8).map(|(k, v)| format!("{} {v:.0}", k.rsplit("::").next().unwrap_or(k))).collect::<Vec<_>>().join(", ") }
/// A jet goes out over the edge of the map as low as it can, its nose down, on every network: it is never below the ground that is
/// drawn under it, and its height over the sea is that of the ground there.
#[test]
#[ignore = "needs data/sites/crofton-bowie-md and a card, or VK_DRIVER_FILES with one of software"]
fn past_the_edge_nobody_gets_below_what_is_drawn() {
    let gpu = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap().0;
    for line in LINES {
        let dir = PathBuf::from(map()).join("web");
        let read = |f: &str| std::fs::read_to_string(dir.join(f)).ok();
        let post = Rc::new(RefCell::new(Post::default()));
        let site = Site::read_among(read("manifest.json").expect("a map"), Beside { bridges: read("bridges.json").as_deref(), outer: read("outer/index.json").as_deref() }, read("joint/around.json").as_deref(), Box::new(Fetched::new(post.clone(), busy, true))).unwrap();
        let mut g = Game::new(Start::default(), Some(site)).unwrap();
        let mut scene = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
        let mut dress = Dress::new(Box::new(Fetched::new(post.clone(), busy, false)), SEASONS[2].1.day, 1);
        let mut net = Net { post: post.clone(), dir: dir.clone(), line: LINES[0], open: vec![], bytes: 0.0, asked: 0, t: 0.0, sizes: HashMap::new() };
        for n in 0.. { assert!(n < 60 * 600, "it never came"); post.borrow_mut().until = busy() + 0.2; let up = g.ready(false).unwrap(); net.tick(DT); if up { break } }
        let [_, _, east, north] = g.world.site.as_ref().unwrap().bbox;
        let from = [east - 1500.0, 300.0, -(north - 4000.0)];
        g.world.set_mode("jet", Some(From { at: from, yaw: std::f64::consts::FRAC_PI_2, vel: [370.0, 0.0, 0.0], exact: true })).unwrap();
        (net.line, net.t) = (line, 0.0);
        let mut lies: BTreeMap<(u32, u32, u32), Lie> = BTreeMap::new();
        let (mut under, mut past, mut none, mut low, mut seen) = (0f64, 0, 0, f64::MAX, 0);
        for _ in 0..(number("LONG", 90.0) / DT) as usize {
            post.borrow_mut().until = busy() + 0.004;
            {
                let s = &mut g.world.rider.as_mut().unwrap().state;
                (s.yaw, s.pitch, s.roll, s.path) = (std::f64::consts::FRAC_PI_2, -0.15, 0.0, -0.15);
                s.vel = [370.0, -40.0, 0.0];
            }
            g.frame(DT);
            dress.up = g.world.height();
            dress.sync(&gpu, &mut scene, g.world.site.as_mut(), false);
            gpu.queue.submit([]);
            let _ = gpu.device.poll(wgpu::PollType::Poll);
            net.tick(DT);
            let ([x, y, z], s) = (g.world.here(), g.world.site.as_ref().unwrap());
            if x < east + 300.0 { continue }
            past += 1;
            none += u32::from(s.ground(x, z).is_none());
            // (what is drawn there is read once more from the map, and not taken from whoever draws it)
            let k = tile(s, x, z);
            let by = scene.lands().filter(|(i, q, cut)| { let up = 14 - i.0; (i.1, i.2) == (k.0 >> up, k.1 >> up) && q[((k.1 >> (up - 1) & 1) * 2 + (k.0 >> (up - 1) & 1)) as usize] && !cut.iter().any(|c| (c.1, c.2) == (k.0 >> (14 - c.0), k.1 >> (14 - c.0))) }).map(|l| l.0).next();
            let Some(id) = by else { continue };
            let lie = lies.entry(id).or_insert_with(|| { let (t, pack, _) = s.far_tile(id).expect("what is drawn is in the index"); let anchor = s.anchor; Work::new(None, move |b| async move { Lie::read(b, id, &t, &anchor).await }).make(std::fs::read(file(&dir, &pack)).map_err(|e| e.to_string())).finish().unwrap() });
            let Some(h) = lie.height(x, z) else { continue };
            seen += 1;
            if h - y > 0.1 { println!("    {:.2} s: {:.2} m below {id:?}, {:.0} m past the edge; the map's own there: {}, what it takes for the ground {:?}, for what is drawn {:?}", net.t, h - y, x - east, s.own(x, z), s.ground(x, z), s.floor(x, z)) }
            under = under.max(h - y);
            low = low.min(y - fall(x, z));
        }
        println!("{:<8} past the edge for {:.0} s, {:.0} s of it before the ground there had come: at most {under:.2} m below what is drawn; {low:.0} m over the sea at least", line.name, f64::from(past) * DT, f64::from(none) * DT);
        assert!(past > 600 && seen > past / 2, "it was not there, or nothing was drawn: {past} {seen}");
        assert!(under < 0.5, "{}: {under} m below the ground that is drawn", line.name);
        assert!(low > -30.0, "{}: {low} m over the sea", line.name);
    }
}
