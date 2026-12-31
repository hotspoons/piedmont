//! Leaps right across a large map: how long it takes until they stand there, with a disk and as a page has it, and what is
//! seen on the way. That nothing goes wrong with a slow store and with one that fails is tested without a map, in view/src/map/hop.rs.
use piedmont::{engine::{hand::{Fetched, Post}, site::{Beside, Site}, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Gpu, Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Atlas, Dress, Words};
use std::{cell::RefCell, path::PathBuf, rc::Rc, time::{Duration, Instant}};

const DT: f64 = 1.0 / 60.0;
const FIRST: [f64; 2] = [-1471.0, 8881.0];
/// metres east and north: right across it, to two of its edges, and to its river
const PLACES: [(&str, [f64; 2]); 7] = [("the south-east", [4770.0, -8991.0]), ("the west", [-5287.0, -4439.0]), ("the north", FIRST), ("the south-west edge", [-10_900.0, -13_500.0]), ("the north-east edge", [5900.0, 14_300.0]), ("the river", [-7700.0, 2600.0]), ("the south-east", [4770.0, -8991.0])];
fn map() -> String { std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-bowie-md".into()) }
fn number(name: &str, or: f64) -> f64 { std::env::var(name).ok().and_then(|s| s.parse().ok()).unwrap_or(or) }

/// A page's network: what is wanted comes at so many bytes a second, shared by all that are open, each a while after it was asked for
struct Net { post: Rc<RefCell<Post>>, dir: PathBuf, rate: f64, open: Vec<(u32, String, f64, f64)>, bytes: f64 }
impl Net {
    fn tick(&mut self, dt: f64) {
        let mut post = self.post.borrow_mut();
        for id in post.cut() { if let Some(i) = self.open.iter().position(|o| o.0 == id) { self.open.remove(i); post.arrived(id, Err("left".into())) } }
        for l in post.wanted().lines() {
            let (id, name) = l.split_once(' ').unwrap();
            self.open.push((id.parse().unwrap(), name.into(), 0.05, std::fs::metadata(self.dir.join(name)).map_or(0, |m| m.len()) as f64))
        }
        // (a page has twelve open at a time)
        let mut left = self.rate * dt;
        for o in self.open.iter_mut().take(12) { o.2 -= dt }
        loop {
            let n = self.open.iter().take(12).filter(|o| o.2 <= 0.0 && o.3 > 0.0).count();
            if n == 0 || left < 1.0 { break }
            let each = left / n as f64;
            for o in self.open.iter_mut().take(12).filter(|o| o.2 <= 0.0 && o.3 > 0.0) { let b = each.min(o.3); o.3 -= b; left -= b; self.bytes += b }
        }
        let dir = self.dir.clone();
        self.open.retain(|(id, name, late, size)| { let done = *late <= 0.0 && *size <= 0.0; if done { post.arrived(*id, std::fs::read(dir.join(name)).map_err(|e| e.to_string())) } !done })
    }
}
/// a game with all that asks for files; `net`: it does everything on one thread, as a page does (web/src/lib.rs, `frame`)
struct Stand { g: Game, a: Atlas, gpu: Gpu, scene: Scene, dress: Dress, net: Option<Net>, longest: f64 }
impl Stand {
    fn new(rate: Option<f64>) -> Stand {
        let gpu = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap().0;
        let scene = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
        let start = Start { at: Some([FIRST[0], -FIRST[1]]), ..Start::default() };
        let day = SEASONS[2].1.day;
        let mut s = if let Some(rate) = rate {
            let dir = PathBuf::from(map()).join("web");
            let read = |f: &str| std::fs::read_to_string(dir.join(f)).ok();
            let post = Rc::new(RefCell::new(Post::default()));
            let of = |ground| Fetched::new(post.clone(), piedmont_os::now, ground);
            let site = Site::read(read("manifest.json").unwrap(), Beside { bridges: read("bridges.json").as_deref(), outer: read("outer/index.json").as_deref() }, Box::new(of(true))).unwrap();
            Stand { g: Game::new(start, Some(site)).unwrap(), a: Atlas::new(Box::new(Fetched::new(post.clone(), piedmont_os::now, false).within(250.0))), gpu, scene, dress: Dress::new(Box::new(Fetched::new(post.clone(), piedmont_os::now, false)), day, 1), net: Some(Net { post, dir, rate: rate * 125_000.0, open: vec![], bytes: 0.0 }), longest: 0.0 }
        } else {
            let (site, files) = piedmont_os::map(&Place::find(&map(), None).unwrap()).unwrap();
            Stand { g: Game::new(start, Some(site)).unwrap(), a: Atlas::new(Box::new(Disk::new(&files, "map"))), gpu, scene, dress: Dress::new(Box::new(Disk::new(&files, "scene")), day, 1), net: None, longest: 0.0 }
        };
        while !s.g.ready(false).unwrap() { if let Some(n) = &mut s.net { n.post.borrow_mut().until = piedmont_os::now() + 0.09; n.tick(DT) } else { std::thread::sleep(Duration::from_millis(5)) } }
        s
    }
    fn turn(&mut self) {
        let (from, Stand { g, a, gpu, scene, dress, net, .. }) = (Instant::now(), &mut *self);
        let mut part = 0.0;
        if let Some(n) = net {
            let making = if a.traveling() { 0.01 } else if dress.waiting() >= 12 { 0.005 } else { 0.003 };
            if a.busy() && !a.flying() { part = [0.8, 0.3][usize::from(a.begun())] * making }
            let mut p = n.post.borrow_mut();
            (p.ground, p.until) = (a.wants_ground(), piedmont_os::now() + making - part)
        }
        g.frame(DT);
        dress.up = g.world.height();
        dress.sync(gpu, scene, g.world.site.as_mut(), false);
        if let Some(n) = net { if part > 0.0 { let mut p = n.post.borrow_mut(); p.until = p.until.max(piedmont_os::now() + part) } }
        a.draw(gpu, scene, &mut g.world, [1280, 720], DT, false);
        gpu.queue.submit([]);
        gpu.device.poll(wgpu::PollType::Poll).unwrap();
        self.longest = self.longest.max(from.elapsed().as_secs_f64());
        if let Some(n) = &mut self.net { n.tick(DT) } else if let Some(d) = Duration::from_secs_f64(DT).checked_sub(from.elapsed()) { std::thread::sleep(d) }
    }
    /// every pair, and s from the press until the game goes on
    fn all(&mut self) {
        let stay = number("LONG", 5.0);
        for (name, to) in PLACES {
            for _ in 0..(stay / DT) as usize { self.turn() }
            self.a.go(&mut self.g.world, to);
            assert!(self.a.traveling(), "{name}");
            let (mut n, mut solid, bytes) = (0, None, self.net.as_ref().map_or(0.0, |n| n.bytes));
            self.longest = 0.0;
            while self.a.traveling() && n < 60 * 120 { self.turn(); n += 1; if solid.is_none() && !self.a.wants_ground() { solid = Some(f64::from(n) * DT) } }
            let at = self.g.world.here();
            let off = (at[0] - to[0]).hypot(-at[2] - to[1]);
            println!("to {name}: the ground after {:.1} s, there after {:.1} s, {off:.0} m from it; {:.1} MB came; the longest picture {:.0} ms; {:?}", solid.unwrap_or(f64::NAN), f64::from(n) * DT, (self.net.as_ref().map_or(0.0, |n| n.bytes) - bytes) / 1e6, self.longest * 1e3, std::mem::take(&mut self.g.world.said));
            assert!(off < 300.0);
            // (and the small map of where they stand now)
            let mut m = 0;
            while (self.a.bare() || m == 0) && m < 60 * 60 { self.turn(); m += 1 }
            println!("  the small map {:.1} s after that", f64::from(m) * DT);
            assert!(f64::from(m) * DT < number("MAP_IN", 5.0), "the small map is dark for {:.1} s", f64::from(m) * DT);
        }
    }
}
#[test]
#[ignore = "needs data/sites/crofton-bowie-md and a card, or VK_DRIVER_FILES with one of software"]
fn how_long_a_leap_takes_with_a_disk() { Stand::new(None).all() }
/// `RATE`: megabits a second; `LONG`: s they are where they are before each leap
#[test]
#[ignore = "needs data/sites/crofton-bowie-md and a card, or VK_DRIVER_FILES with one of software"]
fn how_long_a_leap_takes_on_a_page() { let r = number("RATE", 100.0); println!("{r} Mbit/s"); Stand::new(Some(r)).all() }
/// `PIEDMONT_SHOTS`: a folder for the pictures, as .ppm; `RATE`: 0 has it from the disk
#[test]
#[ignore = "needs data/sites/crofton-bowie-md and a card, or VK_DRIVER_FILES with one of software"]
fn what_is_seen_on_the_way() {
    const SIZE: [u32; 2] = [960, 540];
    let out = PathBuf::from(std::env::var("PIEDMONT_SHOTS").expect("a folder for the pictures"));
    let mut s = Stand::new(Some(number("RATE", 50.0)).filter(|r| *r > 0.0));
    for _ in 0..60 * 20 { s.turn() }
    let mut sun = Sun::of(SEASONS[2].1);
    let canvas = s.gpu.canvas(SIZE);
    s.a.go(&mut s.g.world, PLACES[0].1);
    let (mut n, mut end) = (0, 60);
    while end > 0 && n < 3000 {
        if n % 24 == 0 {
            let view = canvas.create_view(&Default::default());
            for _ in 0..2 { piedmont_view::draw(&s.gpu, &mut s.scene, &mut sun, &s.g.world, Some(&Words::default()), None, &view, SIZE) }
            let copy = s.gpu.copy(&canvas, |_| ());
            gpu::finish(&s.gpu).unwrap();
            let e = s.g.world.camera.eye;
            println!("{n:04}: {:.1} s, {:.0?}, {:.0} m up, {}", f64::from(n) * DT, e, s.g.world.height(), s.g.world.aloft.hint);
            std::fs::write(out.join(format!("leap{n:04}.ppm")), [format!("P6 {} {} 255\n", SIZE[0], SIZE[1]).as_bytes(), &copy.rgb().unwrap()].concat()).unwrap()
        }
        s.turn();
        n += 1;
        if !s.a.traveling() { end -= 1 }
    }
}
