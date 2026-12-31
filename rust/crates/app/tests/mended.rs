//! "Repair the world" on a real map: what was broken stands again where the player is, and also at a place that was left,
//! whose pieces had gone and come back meanwhile; and a level begins in a whole world.
//!   VK_DRIVER_FILES=<lvp_icd.json> PIEDMONT_SHOTS=<a folder> cargo nextest run -p piedmont --test mended --run-ignored only --no-capture
use piedmont::{engine::{car::V, level::Begun, modes::place::From, parked::Key, solid::foot, stand::Post, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Gpu, Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress, Menu, Settings};
use std::collections::{BTreeMap, BTreeSet};
const DT: f64 = 1.0 / 60.0;

struct Stage { g: Game, s: Scene, dress: Dress, gpu: Gpu }
/// a place, and what stands there: what was struck, all that is solid, and the parked cars
struct Had { mid: V, struck: Vec<Post>, solid: BTreeSet<[i32; 2]>, cars: BTreeMap<Key, V> }
fn over(mid: V) -> V { [mid[0], mid[1] + 45.0, mid[2] + 30.0] }
fn off(a: [f64; 2], mid: V) -> f64 { (a[0] - mid[0]).hypot(a[1] - mid[2]) }
impl Stage {
    fn turn(&mut self) { self.g.frame(DT); self.dress.sync(&self.gpu, &mut self.s, self.g.world.site.as_mut(), true); }
    /// a small picture: what fell is taken off the scene, and what was repaired put back, as one is drawn
    fn look(&mut self) {
        let canvas = self.gpu.canvas([320, 180]);
        piedmont_view::draw(&self.gpu, &mut self.s, &mut Sun::default(), &self.g.world, None, None, &canvas.create_view(&Default::default()), [320, 180]);
        gpu::finish(&self.gpu).unwrap()
    }
    /// it hangs there for so many steps
    fn hang(&mut self, at: V, n: usize) {
        for i in 0..n {
            let r = self.g.world.rider.as_mut().unwrap();
            r.moved = true;
            (r.state.at, r.state.yaw, r.state.roll, r.state.pitch, r.state.vel, r.state.speed, r.state.grounded) = (at, 0.0, 0.0, 0.0, [0.0; 3], 0.0, false);
            self.turn();
            if n > 1 && (i % 50 == 0 || i + 1 == n) { self.look() }
        }
    }
    fn posts(&self, mid: V, r: f64) -> Vec<Post> {
        let site = self.g.world.site.as_ref().unwrap();
        let mut seen = BTreeSet::new();
        let mut v: Vec<Post> = site.tiles.values().filter_map(|t| t.posts.get()).flat_map(|p| p.all()).filter(|p| p.run == [0.0; 2] && p.hold < 4e5 && off(p.at, mid) < r && !site.inside(p.at[0], p.at[1], 3.0) && seen.insert(foot(p.at))).copied().collect();
        v.sort_by(|a, b| off(a.at, mid).total_cmp(&off(b.at, mid)));
        v
    }
    /// where the most cars are parked about there, with trees and a pole beside them
    fn fullest(&mut self, about: V) -> Option<V> {
        let mut best: Option<(usize, V)> = None;
        for i in 0..9 {
            let at = [about[0] + f64::from(i % 3 - 1) * 450.0, about[1] + 90.0, about[2] + f64::from(i / 3 - 1) * 450.0];
            self.hang(at, 150);
            let cars: Vec<V> = self.g.world.parked(at[0], at[2], 320.0).map(|c| c.at).collect();
            for c in &cars {
                let n = cars.iter().filter(|o| off([o[0], o[2]], *c) < 35.0).count();
                if n < 4 || best.is_some_and(|b| b.0 >= n) { continue }
                let p = self.posts(*c, 40.0);
                if p.iter().filter(|p| p.tree > 0.0).count() >= 4 && p.iter().any(|p| p.tree == 0.0) { best = Some((n, *c)) }
            }
        }
        best.map(|b| b.1)
    }
    fn solid(&self, mid: V) -> BTreeSet<[i32; 2]> { self.g.world.solid.who.values().map(|w| w.0.at).filter(|p| off(*p, mid) < 25.0).map(foot).collect() }
    fn cars(&self, mid: V) -> BTreeMap<Key, V> { self.g.world.parked(mid[0], mid[2], 45.0).map(|c| (c.key(), c.at)).collect() }
    /// missiles at the trees, the poles and the cars there; what stood there before, and which of it fell
    fn wreck(&mut self, mid: V) -> Had {
        self.hang(over(mid), 400);
        let (solid, cars, posts) = (self.solid(mid), self.cars(mid), self.posts(mid, 40.0));
        assert!(posts.iter().all(|p| self.s.stands(foot(p.at)) != Some(false)), "something is down before it began");
        let some = |tree: bool, n: usize| posts.iter().filter(move |p| (p.tree > 0.0) == tree).take(n).map(|p| [p.at[0], p.y + 0.4, p.at[1]]);
        let to: Vec<V> = some(true, 8).chain(some(false, 4)).chain(cars.values().take(6).map(|c| [c[0], c[1] + 0.6, c[2]])).collect();
        for t in to {
            let (from, was, own) = (over(mid), self.g.world.arms.landed, self.g.world.barrels(true)[0].own);
            let d = [0, 1, 2].map(|i| t[i] - from[i]);
            let l = d.iter().map(|v| v * v).sum::<f64>().sqrt();
            self.g.world.launch(from, d.map(|v| v / l), 0.0, 600.0, own);
            for _ in 0..200 { self.hang(from, 1); if self.g.world.arms.landed > was { break } }
            assert!(self.g.world.arms.landed > was);
            self.look()
        }
        self.hang(over(mid), 240);
        let struck: Vec<Post> = posts.into_iter().filter(|p| self.g.world.solid.gone.contains(&foot(p.at))).collect();
        let (trees, now) = (struck.iter().filter(|p| p.tree > 0.0).count(), self.cars(mid));
        let hit = cars.keys().filter(|k| !now.contains_key(*k)).count();
        println!("at {mid:.0?}: {trees} trees and {} poles fell, {hit} of {} parked cars were struck", struck.len() - trees, cars.len());
        assert!(trees >= 3 && struck.len() > trees && hit >= 3);
        let odd: Vec<_> = struck.iter().map(|p| (p, self.s.stands(foot(p.at)))).filter(|p| p.1 != Some(false)).collect();
        assert!(odd.is_empty(), "what fell is still drawn, or no piece knows it: {odd:?}");
        Had { mid, struck, solid, cars }
    }
    /// whole again: it is drawn, it is solid, it holds as much as ever, and the cars are in their places
    fn whole(&mut self, h: &Had, when: &str) {
        self.hang(over(h.mid), 400);
        let w = &self.g.world;
        let undrawn: Vec<_> = h.struck.iter().filter(|p| self.s.stands(foot(p.at)) != Some(true)).map(|p| (p.at, self.s.stands(foot(p.at)))).collect();
        assert!(undrawn.is_empty(), "{when}: not drawn {undrawn:?}");
        assert!(h.struck.iter().all(|p| w.holds(p) == p.hold * w.solid.wreck.numbers.strong), "{when}: one remembers a hit");
        let (solid, cars) = (self.solid(h.mid), self.cars(h.mid));
        let lacks: Vec<_> = h.solid.difference(&solid).collect();
        assert!(lacks.is_empty(), "{when}: not solid {lacks:?}");
        for (k, at) in &h.cars { assert_eq!(cars.get(k), Some(at), "{when}: a parked car is not in its place") }
        println!("{when}: {} trees and poles are drawn, {} solid within 25 m, {} cars in their places", h.struck.len(), solid.len(), h.cars.len());
        self.shot(h.mid, when)
    }
    fn shot(&mut self, mid: V, when: &str) {
        let Ok(dir) = std::env::var("PIEDMONT_SHOTS") else { return };
        let c = &mut self.g.world.camera;
        let had = (c.taken, c.eye, c.at, c.up, c.fov);
        (c.taken, c.eye, c.at, c.up, c.fov) = (true, [mid[0], mid[1] + 28.0, mid[2] + 42.0], mid, [0.0, 1.0, 0.0], 60.0);
        let canvas = self.gpu.canvas([960, 540]);
        for _ in 0..3 { piedmont_view::draw(&self.gpu, &mut self.s, &mut Sun::default(), &self.g.world, None, None, &canvas.create_view(&Default::default()), [960, 540]); gpu::finish(&self.gpu).unwrap() }
        gpu::shot(&self.gpu, &canvas, std::path::Path::new(&format!("{dir}/mended-{}.png", when.replace(' ', "-")))).unwrap();
        let c = &mut self.g.world.camera;
        (c.taken, c.eye, c.at, c.up, c.fov) = had
    }
    fn clear(&self) -> bool { let w = &self.g.world; w.solid.gone.is_empty() && w.solid.wreck.all.is_empty() && w.solid.wreck.scars.is_empty() && w.standing.loose.is_empty() }
}
#[test]
#[ignore = "needs data/sites/crofton-bowie-md and a card, or VK_DRIVER_FILES with one of software"]
fn a_real_map_is_repaired_near_and_where_one_came_from() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-bowie-md".into());
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[2].1.day, 1);
    let g = Game::new(Start { traffic: 40, ..Start::default() }, Some(site)).unwrap();
    let mut t = Stage { g, s, dress, gpu };
    t.g.world.patient = true;
    t.g.ready(true).unwrap();
    let home = t.g.world.here();
    let fly = |t: &mut Stage, at: V| t.g.world.set_mode("helicopter", Some(From { at: over(at), yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    fly(&mut t, home);
    let a = t.fullest(home).expect("nowhere near have cars, trees and a pole a place together");
    let left = t.wreck(a);
    t.shot(a, "a struck");
    // so far off that none of its pieces is here any more, and there the same again
    let keys: Vec<_> = t.g.world.site.as_ref().unwrap().off(a[0], a[2], 60.0).map(|o| o.0).collect();
    let mut b = None;
    'found: for far in [2500.0, 4000.0, 6000.0, 8000.0] { for i in 0..8 {
        let (z, x) = (f64::from(i) * std::f64::consts::FRAC_PI_4).sin_cos();
        let at = [a[0] + x * far, a[1], a[2] + z * far];
        if t.g.world.site.as_ref().unwrap().off(at[0], at[2], 700.0).count() == 0 { continue }
        t.hang(over(at), 300);
        if keys.iter().any(|k| t.g.world.site.as_ref().unwrap().tiles.contains_key(k)) { continue }
        if let Some(p) = t.fullest(at) { b = Some(p); break 'found }
    } }
    let b = b.expect("nowhere far enough is there such a place");
    let near = t.wreck(b);
    let here = |t: &Stage| keys.iter().filter(|k| t.g.world.site.as_ref().unwrap().tiles.contains_key(k)).count();
    println!("{:.1} km from there, {} of its {} pieces are here", off([b[0], b[2]], a) / 1000.0, here(&t), keys.len());
    assert!(!keys.is_empty() && here(&t) == 0);
    // back once: it is still broken there, though its pieces were made anew
    t.hang(over(a), 400);
    assert!(here(&t) == keys.len() && left.struck.iter().all(|p| t.s.stands(foot(p.at)) == Some(false)), "it had mended by itself");
    t.hang(over(b), 400);
    assert!(here(&t) == 0 && near.struck.iter().all(|p| t.s.stands(foot(p.at)) == Some(false)));
    // the row, as one presses it
    let mut m = Menu::new(Settings::default(), true);
    assert!(m.key(&mut t.g.world, "Escape", false) && t.g.world.paused);
    for _ in 0..30 { if m.reads(&t.g.world).starts_with("Repair the world") { break } m.key(&mut t.g.world, "ArrowDown", false); }
    assert!(m.reads(&t.g.world).starts_with("Repair the world"));
    m.key(&mut t.g.world, "Enter", false);
    assert!(!m.open && !t.g.world.paused && t.clear());
    t.whole(&near, "b after the row");
    t.whole(&left, "a after the row");
    // a level begins in a whole world, near and far
    let (left, near) = (t.wreck(a), { t.hang(over(b), 300); t.wreck(b) });
    let is = t.g.world.play_level("evening");
    assert!(matches!(is, Begun::Yes | Begun::Soon), "{:?}", t.g.world.said);
    for _ in 0..3600 { if !t.g.world.level_waits() { break } t.turn() }
    t.look();
    assert!(!t.g.world.level_waits() && !t.g.world.level_gone() && t.g.world.board.waypoint.is_some(), "{:?}", t.g.world.said);
    println!("\"{}\" began", t.g.world.board.title);
    assert!(t.clear());
    fly(&mut t, b);
    t.whole(&near, "b after a level began");
    t.whole(&left, "a after a level began");
}
