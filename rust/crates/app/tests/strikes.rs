//! A helicopter over a real map fires at what stands and drives there, from far off, and what it hits is seen to go. The
//! same on a flat one, from everywhere, is engine/tests/strikes.rs.
use piedmont::{engine::{car::V, clock::Times, modes::place::From, solid::foot, stand::Post, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{way, Corner, Foot, Part, Photo, Piece, Scene, Tree, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress};
use std::time::Instant;
const DT: f64 = 1.0 / 60.0;

/// it hangs there
fn hang(g: &mut Game, at: V) {
    let r = g.world.rider.as_mut().unwrap();
    r.moved = true;
    (r.state.at, r.state.yaw, r.state.roll, r.state.pitch, r.state.vel, r.state.speed, r.state.grounded) = (at, 0.0, 0.0, 0.0, [0.0; 3], 0.0, false);
}
/// the key, with that in the middle of the picture; where it went off
fn fire(g: &mut Game, at: V, to: V, t: &mut Times) -> Option<V> {
    let (was, fired) = (g.world.arms.landed, g.world.arms.fired);
    assert!(g.world.reaches(true, to), "nobody could fire at {to:.0?} from {at:.0?}");
    let c = &mut g.world.camera;
    (c.taken, c.eye, c.at) = (true, [at[0], at[1] + 4.0, at[2] + 13.0], to);
    hang(g, at);
    g.world.input.press("KeyX");
    for i in 0..840 {
        let now = Instant::now();
        g.frame(DT);
        let s = now.elapsed().as_secs_f64();
        if s > 0.005 { println!("{:.1} ms in picture {i} of a shot from {:.0} m up; {} landed since", s * 1e3, at[1], g.world.arms.landed - was) }
        t.add(s);
        if i == 0 { g.world.input.release("KeyX") }
        hang(g, at);
        if g.world.arms.landed > was { break }
    }
    assert_eq!(g.world.arms.fired, fired + 1);
    (g.world.arms.landed > was).then_some(g.world.arms.last).flatten()
}
/// `PIEDMONT_SHOTS`: a folder for the pictures
#[test]
#[ignore = "needs data/sites/dc-beltway and a card, or VK_DRIVER_FILES with one of software"]
fn a_helicopter_hits_what_it_fires_at() {
    let (site, files) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/dc-beltway".into()), None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let mut sun = Sun::default();
    let mut g = Game::new(Start { at: Some([-1322.0, 1604.0]), ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    let mid = g.world.here();
    let mut calm = Times::default();
    let mut busy = Times::default();
    let (mut bad, mut shots) = (vec![], 0);
    for (high, back) in [(60.0, 110.0), (150.0, 160.0), (300.0, 260.0)] {
        let at = [mid[0], mid[1] + high, mid[2] + back];
        g.world.set_mode("helicopter", Some(From { at, yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
        for _ in 0..90 { hang(&mut g, at); g.frame(DT); dress.sync(&gpu, &mut s, g.world.site.as_mut(), true); }
        for _ in 0..60 { hang(&mut g, at); let now = Instant::now(); g.frame(DT); calm.add(now.elapsed().as_secs_f64()); }
        // (what the 3 MJ in the middle of a blast are plainly enough for)
        let site = g.world.site.as_ref().unwrap();
        let posts: Vec<Post> = site.tiles.values().filter_map(|t| t.posts.get()).flat_map(|p| p.all()).filter(|p| p.run == [0.0; 2] && p.hold < 4e5 && (p.at[0] - mid[0]).hypot(p.at[1] - mid[2]) < 70.0 && !g.world.solid.gone.contains(&foot(p.at)) && !site.inside(p.at[0], p.at[1], 3.0)).copied().collect();
        for (name, tree) in [("tree", true), ("pole", false)] {
            let Some(p) = posts.iter().filter(|p| (p.tree > 0.0) == tree).min_by(|a, b| { let d = |p: &Post| (p.at[0] - mid[0]).hypot(p.at[1] - mid[2]); d(a).total_cmp(&d(b)) }) else { println!("no {name}"); continue };
            let to = [p.at[0], p.y + 0.3, p.at[1]];
            let mut look = |g: &mut Game, when: &str| {
                let c = &mut g.world.camera;
                (c.eye, c.at, c.up, c.fov) = ([to[0] + 16.0, to[1] + 9.0, to[2] + 20.0], [to[0], to[1] + 3.0, to[2]], [0.0, 1.0, 0.0], 55.0);
                let size = [960, 540];
                let canvas = gpu.canvas(size);
                for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
                let dir = std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string());
                gpu::shot(&gpu, &canvas, std::path::Path::new(&format!("{dir}/strike-{name}-{high}-{when}.png"))).unwrap();
            };
            look(&mut g, "before");
            shots += 1;
            let landed = fire(&mut g, at, to, &mut busy);
            for _ in 0..240 { hang(&mut g, at); g.frame(DT); }
            look(&mut g, "after");
            if !g.world.solid.gone.contains(&foot(p.at)) { bad.push(format!("{name} {:?} from {high} m up, {back} m off: it went off at {landed:.1?}", p.at)) }
        }
        // somebody in the traffic, wherever it is by the time the missile is there: it is led by where it will be
        let seat = |g: &Game, i: usize| g.world.traffic.as_ref().unwrap().seat(i, g.world.site.as_ref().unwrap());
        let ahead = |g: &Game, i: usize| {
            let (q, v) = (seat(g, i), g.world.traffic.as_ref().unwrap().t.d.cars[i].v);
            let far = (0..3).map(|k| (q.at[k] - at[k]).powi(2)).sum::<f64>().sqrt() / 120.0 * v;
            [q.at[0] + q.yaw.cos() * far, q.at[1] + 0.5, q.at[2] + q.yaw.sin() * far]
        };
        // (the slowest that it can fire at from there: not one far behind it)
        let slow = (0..g.world.traffic.as_ref().unwrap().len()).filter(|i| { let q = seat(&g, *i); q.seen && !g.world.traffic.as_ref().unwrap().t.d.cars[*i].out && g.world.reaches(true, ahead(&g, *i)) && (q.at[0] - mid[0]).hypot(q.at[2] - mid[2]) < 250.0 }).min_by(|a, b| { let v = |i: usize| g.world.traffic.as_ref().unwrap().t.d.cars[i].v; v(*a).total_cmp(&v(*b)) });
        if let Some(i) = slow {
            shots += 1;
            let (q, v) = (seat(&g, i), g.world.traffic.as_ref().unwrap().t.d.cars[i].v);
            let to = ahead(&g, i);
            let landed = fire(&mut g, at, to, &mut busy);
            if !g.world.arms.flung.iter().any(|f| f.i == i) { bad.push(format!("a car at {v:.1} m/s from {high} m up, {:.0?}: it went off at {landed:.1?}", q.at)) }
        } else { println!("no traffic near") }
        let car = g.world.parked(mid[0], mid[2], 250.0).next().cloned();
        if let Some(c) = car {
            shots += 1;
            let landed = fire(&mut g, at, [c.at[0], c.at[1] + 0.6, c.at[2]], &mut busy);
            for _ in 0..60 { hang(&mut g, at); g.frame(DT); }
            if !g.world.standing.loose.contains_key(&c.key()) { bad.push(format!("a parked car {:.0?} from {high} m up: it went off at {landed:.1?}", c.at)) }
        } else { println!("no parked car near") }
    }
    println!("{shots} shots; ms of the game a picture, hovering: {:?}; with a missile on its way: {:?}", calm.say(), busy.say());
    assert!(shots >= 8 && bad.is_empty(), "{shots} shots, {}", bad.join("\n"));
}
/// What stands on a real map, by how many missiles it takes; whether a tree is known by the same place from far off as
/// from near by; and one of the thick ones before, after a hit and after the next.
#[test]
#[ignore = "needs data/sites/dc-beltway and a card, or VK_DRIVER_FILES with one of software"]
fn trees_take_so_many() {
    let (site, files) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/dc-beltway".into()), None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let mut sun = Sun::default();
    let mut g = Game::new(Start { traffic: 0, at: Some([-1322.0, 1604.0]), ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    let mid = g.world.here();
    let near = |g: &Game, fine: bool| -> Vec<Post> { g.world.site.as_ref().unwrap().tiles.values().filter(|t| t.fine == fine).filter_map(|t| t.posts.get()).flat_map(|p| p.all()).filter(|p| p.tree > 0.0 && (p.at[0] - mid[0]).hypot(p.at[1] - mid[2]) < 250.0).copied().collect() };
    let mut go = |g: &mut Game, at: V, n: u32| { g.world.set_mode("helicopter", Some(From { at, yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap(); for _ in 0..n { hang(g, at); g.frame(DT); dress.sync(&gpu, &mut s, g.world.site.as_mut(), true); } };
    go(&mut g, [mid[0], mid[1] + 40.0, mid[2]], 120);
    let fine = near(&g, true);
    go(&mut g, [mid[0] + 2500.0, mid[1] + 200.0, mid[2]], 200);
    let coarse = near(&g, false);
    let feet: std::collections::HashSet<_> = fine.iter().map(|p| foot(p.at)).collect();
    let same = coarse.iter().filter(|p| feet.contains(&foot(p.at))).count();
    println!("{} trees from near by, {} from far off, {same} of those at the same place", fine.len(), coarse.len());
    let e = piedmont::engine::arms::Numbers::default().blast.energy;
    for n in 1..=4 { println!("{:.2} % are felled by {n}", fine.iter().filter(|p| g.world.stands(p) <= e * 0.93 * f64::from(n)).count() as f64 / fine.len() as f64 * 100.0) }
    println!("the thickest: {:.0} cm through, {:.1} MJ", fine.iter().map(|p| p.r).fold(0.0, f64::max) * 200.0, fine.iter().map(|p| g.world.stands(p)).fold(0.0, f64::max) / 1e6);
    for (from, to) in [(0.0, 15.0), (15.0, 20.0), (20.0, 25.0), (25.0, 30.0), (30.0, 40.0), (40.0, 50.0), (50.0, 60.0), (60.0, 90.0), (90.0, 120.0), (120.0, 150.0), (150.0, 181.0)] {
        let some: Vec<u32> = fine.iter().filter(|p| (from..to).contains(&(p.r * 200.0))).map(|p| (g.world.stands(p) / (e * 0.93)).ceil() as u32).collect();
        println!("{from:.0} to {to:.0} cm: {} trees; felled by the first {}, the second {}, the third {}, later {}", some.len(), some.iter().filter(|n| **n <= 1).count(), some.iter().filter(|n| **n == 2).count(), some.iter().filter(|n| **n == 3).count(), some.iter().filter(|n| **n > 3).count());
    }
    // (`PIEDMONT_COUNT`: only what stands there, without a blast or a picture)
    if std::env::var_os("PIEDMONT_COUNT").is_some() { assert!(!fine.is_empty(), "no trees"); return }
    let at = [mid[0], mid[1] + 60.0, mid[2] + 110.0];
    go(&mut g, at, 200);
    let site = g.world.site.as_ref().unwrap();
    let p = fine.iter().filter(|p| !site.inside(p.at[0], p.at[1], 6.0)).max_by(|a, b| a.hold.total_cmp(&b.hold)).copied().expect("no tree near");
    println!("one of {:.0} cm at {:.0?}", p.r * 200.0, p.at);
    // (where a missile is enough for all there are, one that is not: how it looks in between is to be seen)
    let whole = g.world.stands(&p);
    let blast = piedmont::engine::arms::Blast { energy: e.min(whole * 0.75), ..g.world.arms.numbers.blast };
    println!("each blast brings {:.1} MJ, a missile {:.1}", blast.energy / 1e6, e / 1e6);
    let to = [p.at[0], p.y + 1.2, p.at[1]];
    // (`PIEDMONT_TURN`: from which side, if a bush is in the way; three pictures each time)
    let turn: f64 = std::env::var("PIEDMONT_TURN").ok().and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let mut look = |g: &mut Game, when: &str| {
        for (i, a) in [-0.5, 0.2, 0.9].into_iter().enumerate() {
            let c = &mut g.world.camera;
            let (sin, cos) = f64::sin_cos(turn + a);
            (c.eye, c.at, c.up, c.fov) = ([to[0] + sin * (p.r + 2.6), to[1] + 0.5, to[2] + cos * (p.r + 2.6)], to, [0.0, 1.0, 0.0], 50.0);
            let canvas = gpu.canvas([960, 540]);
            for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &canvas.create_view(&Default::default()), [960, 540]); gpu::finish(&gpu).unwrap() }
            let dir = std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string());
            gpu::shot(&gpu, &canvas, std::path::Path::new(&format!("{dir}/thick-{when}-{i}.png"))).unwrap();
        }
    };
    look(&mut g, "0");
    let most = (whole / (blast.energy * 0.9)).ceil() as u32;
    for n in 1..=most {
        // (straight into it: what is between them on this map is not the matter here)
        g.world.blast([to[0] + turn.sin() * (p.r + 0.45), to[1], to[2] + turn.cos() * (p.r + 0.45)], blast);
        for _ in 0..400 { hang(&mut g, at); g.frame(DT); }
        look(&mut g, &n.to_string());
        assert_eq!(g.world.solid.gone.contains(&foot(p.at)), n == most, "after {n} of {most}");
    }
}
/// s this thread has had a core, and s it stood in line for one: another program's work is not the game's
fn cores() -> [f64; 2] {
    let t = std::fs::read_to_string("/proc/thread-self/schedstat").unwrap_or_default();
    let mut n = t.split_whitespace().map(|v| v.parse::<f64>().unwrap_or(0.0) / 1e9);
    [n.next().unwrap_or(0.0), n.next().unwrap_or(0.0)]
}
/// Eighty missiles into a town, three times over the same: which picture takes longest, and whether it is the same one.
#[test]
#[ignore = "needs data/sites/dc-beltway and a card, or VK_DRIVER_FILES with one of software"]
fn many_missiles_into_a_town() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/dc-beltway".into());
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    for round in 0..3 {
        let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
        let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
        let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
        let mut g = Game::new(Start { at: Some([-1322.0, 1604.0]), ..Start::default() }, Some(site)).unwrap();
        g.world.patient = true;
        g.ready(true).unwrap();
        let mid = g.world.here();
        let at = [mid[0], mid[1] + 150.0, mid[2] + 160.0];
        g.world.set_mode("helicopter", Some(From { at, yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
        for _ in 0..150 { hang(&mut g, at); g.frame(DT); dress.sync(&gpu, &mut s, g.world.site.as_mut(), true); }
        let own = g.world.barrels(true)[0].own;
        let whole = s.standing();
        let (mut wall, mut core, mut slow) = (Times::default(), Times::default(), vec![]);
        for i in 0..1500 {
            // (one in every eighth picture)
            if i % 8 == 0 && i < 640 {
                let k = i / 8;
                let to = [mid[0] + f64::from(k % 10) * 30.0 - 135.0, mid[1], mid[2] + f64::from(k / 10) * 30.0 - 105.0];
                let d = [0, 1, 2].map(|j| to[j] - at[j]);
                let l = d.iter().map(|v| v * v).sum::<f64>().sqrt();
                g.world.launch(at, d.map(|v| v / l), 0.0, 600.0, own);
            }
            hang(&mut g, at);
            let (now, had) = (Instant::now(), cores());
            g.frame(DT);
            let (w, c) = (now.elapsed().as_secs_f64(), cores());
            wall.add(w);
            core.add(c[0] - had[0]);
            slow.push((c[0] - had[0], w, c[1] - had[1], i, g.world.arms.landed, g.world.solid.gone.len()));
            dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
        }
        println!("round {round}: {} landed, {} down; ms a picture {:.2?}, of that on a core {:.2?}", g.world.arms.landed, g.world.solid.gone.len(), wall.say(), core.say());
        slow.sort_by(|a, b| b.1.total_cmp(&a.1));
        for (c, w, l, i, n, down) in &slow[..6] { println!("  picture {i}: {:.2} ms, {:.2} on a core, {:.2} in line for one; {n} landed, {down} down", w * 1e3, c * 1e3, l * 1e3) }
        assert!(g.world.arms.landed >= 80);
        // repaired: all that is drawn stands as before, and what is solid too
        let mut look = |g: &Game, s: &mut Scene, when: &str| {
            let canvas = gpu.canvas([960, 540]);
            for _ in 0..3 { piedmont_view::draw(&gpu, s, &mut Sun::default(), &g.world, None, None, &canvas.create_view(&Default::default()), [960, 540]); gpu::finish(&gpu).unwrap() }
            let dir = std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string());
            if round == 0 { gpu::shot(&gpu, &canvas, std::path::Path::new(&format!("{dir}/town-{when}.png"))).unwrap() }
        };
        let c = &mut g.world.camera;
        (c.taken, c.eye, c.at, c.up, c.fov) = (true, [mid[0], mid[1] + 60.0, mid[2] + 110.0], mid, [0.0, 1.0, 0.0], 60.0);
        look(&g, &mut s, "struck");
        let (down, left) = (g.world.solid.gone.len(), s.standing());
        let now = Instant::now();
        assert_eq!(g.world.mend(None), down);
        println!("  {down} raised in {:.2} ms; trees and things drawn: {whole:?} before, {left:?} after the missiles", now.elapsed().as_secs_f64() * 1e3);
        look(&g, &mut s, "asked");
        for _ in 0..30 { hang(&mut g, at); g.frame(DT); dress.sync(&gpu, &mut s, g.world.site.as_mut(), true); }
        look(&g, &mut s, "mended");
        assert!(down > 0 && left[0] < whole[0], "nothing fell");
        assert_eq!(s.standing(), whole, "not all of it is drawn again");
        assert!(g.world.solid.gone.is_empty() && s.gone.is_empty() && g.world.solid.wreck.all.is_empty() && g.world.standing.loose.is_empty());
    }
}
/// A piece of the map can be there and not be drawn, for coarser ground lies over it. A tree that is broken goes from it too, and once
/// it is repaired that piece is made anew like the others: it would have come back without its tree.
#[test]
#[ignore = "needs a card, or VK_DRIVER_FILES with one of software"]
fn what_is_repaired_stands_also_where_nothing_was_drawn() {
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let (seen, veiled, at) = ((1, 1), (1, 2), [80, 0]);
    let piece = || Piece {
        ground: vec![Corner { at: [0.0; 3], n: way([0.0, 1.0, 0.0]), uv: [0.0; 2] }; 3], idx: vec![0, 1, 2], photo: Some(Photo::default()),
        trees: vec![Tree { at: [8.0, 0.0, 0.0], tall: 10.0, set: [0; 4], turn: [0; 2], lean: [0; 2] }], feet: vec![Foot { at, part: Part::Tree(0) }], ..Piece::default()
    };
    for k in [seen, veiled] { s.put(&gpu, k, &piece()) }
    assert_eq!(s.standing()[0], 2);
    s.veil(&[veiled].into());
    s.lose(&gpu, at);
    s.veil(&Default::default());
    assert_eq!(s.standing()[0], 0, "it is gone from both");
    s.veil(&[veiled].into());
    s.raise(&gpu, &[at]);
    // (as `Dress` does it)
    let anew = s.stale();
    assert_eq!(anew, [seen, veiled].into(), "these are made anew");
    for k in anew { s.put(&gpu, k, &piece()) }
    s.veil(&Default::default());
    assert_eq!(s.standing()[0], 2, "and it stands on both");
}
/// A tree far beyond the ground one drives on, that is only drawn, is hit from high up: it falls, is seen to fall, and is not drawn
/// as it stood. `PIEDMONT_SHOTS`: a folder for the pictures.
#[test]
#[ignore = "needs data/sites/dc-beltway and a card, or VK_DRIVER_FILES with one of software"]
fn a_tree_of_the_far_ground_falls() {
    let (site, files) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/dc-beltway".into()), None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let mut sun = Sun::default();
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    // (the page has as little on a large screen: only what is near has tiles of its own)
    g.world.site.as_mut().unwrap().allow(piedmont::engine::site::Budget { here: 384 << 20, card: 0 });
    g.ready(true).unwrap();
    let mid = g.world.here();
    let at = [mid[0], mid[1] + 300.0, mid[2]];
    g.world.set_mode("helicopter", Some(From { at, yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    for _ in 0..120 { hang(&mut g, at); g.frame(DT); dress.sync(&gpu, &mut s, g.world.site.as_mut(), true); }
    // (one ahead that stands by itself, on ground without a tile that says so)
    let site = g.world.site.as_ref().unwrap();
    let off = |t: &Tree| (f64::from(t.at[0]) - mid[0]).hypot(f64::from(t.at[2]) - mid[2]);
    let mut all: Vec<Tree> = s.yonder([mid[0] - 2400.0, mid[2] - 2400.0], [mid[0] + 2400.0, mid[2] - 100.0]).into_iter().filter(|t| off(t) < 2400.0 && t.tall > 8.0 && site.within_reach(t.at[0].into(), t.at[2].into(), 40.0).next().is_none() && !site.inside(t.at[0].into(), t.at[2].into(), 6.0)).collect();
    println!("{} trees on the far ground", all.len());
    all.sort_by(|a, b| off(a).total_cmp(&off(b)));
    let t = *all.first().expect("none to fire at");
    let (p, to) = ([f64::from(t.at[0]), f64::from(t.at[2])], [f64::from(t.at[0]), f64::from(t.at[1]) + 1.0, f64::from(t.at[2])]);
    println!("one of {:.0} m, {:.0} m off", t.tall, off(&t));
    let mut look = |g: &mut Game, s: &mut Scene, when: &str| {
        let c = &mut g.world.camera;
        (c.taken, c.eye, c.at, c.up, c.fov) = (true, [to[0] + 40.0, to[1] + 30.0, to[2] + 50.0], [to[0], to[1] + 3.0, to[2]], [0.0, 1.0, 0.0], 55.0);
        let size = [960, 540];
        let canvas = gpu.canvas(size);
        for _ in 0..3 { piedmont_view::draw(&gpu, s, &mut sun, &g.world, None, None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
        let dir = std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string());
        gpu::shot(&gpu, &canvas, std::path::Path::new(&format!("{dir}/strike-yonder-{when}.png"))).unwrap();
    };
    look(&mut g, &mut s, "before");
    let own = g.world.barrels(true)[0].own;
    let d: V = [0, 1, 2].map(|i| to[i] - at[i]);
    let (was, mut shots) = (g.world.arms.landed, 0);
    // (a thick one takes more than one)
    while shots < 4 && !g.world.solid.gone.contains(&foot(p)) {
        shots += 1;
        // (as much higher as it falls on its way)
        let (mut e, mut n) = (d, 0.0);
        for _ in 0..8 { n = e.iter().map(|v| v * v).sum::<f64>().sqrt(); e[1] = d[1] + 1.25 * (n / g.world.arms.numbers.speed).powi(2) }
        g.world.launch(at, e.map(|v| v / n), 0.0, 3000.0, own);
        for _ in 0..840 { hang(&mut g, at); g.frame(DT); dress.sync(&gpu, &mut s, g.world.site.as_mut(), true); if g.world.arms.landed >= was + shots { break } }
    }
    println!("{shots} shots, the last went off at {:.1?}, the tree is at {to:.1?}", g.world.arms.last);
    assert!(g.world.solid.gone.contains(&foot(p)) && g.world.solid.swept.contains(&foot(p)), "it still stands");
    for _ in 0..30 { hang(&mut g, at); g.frame(DT); }
    look(&mut g, &mut s, "falling");
    for _ in 0..240 { hang(&mut g, at); g.frame(DT); }
    look(&mut g, &mut s, "after");
    let there = |s: &Scene| s.yonder([p[0] - 0.05, p[1] - 0.05], [p[0] + 0.05, p[1] + 0.05]).len();
    assert_eq!(there(&s), 0, "it is drawn as it stood");
    assert!(g.world.mend(None) > 0);
    look(&mut g, &mut s, "mended");
    assert_eq!(there(&s), 1, "it does not stand again");
}
