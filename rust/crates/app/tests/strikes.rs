//! A helicopter over a real map fires at what stands and drives there, from far off, and what it hits is seen to go. The
//! same on a flat one, from everywhere, is engine/tests/strikes.rs.
use piedmont::{engine::{car::V, clock::Times, modes::place::From, solid::foot, stand::Post, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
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
    let was = g.world.arms.landed;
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
    let (mut bad, mut shots, mut parked) = (vec![], 0, 0);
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
        let slow = (0..g.world.traffic.as_ref().unwrap().len()).filter(|i| { let q = seat(&g, *i); q.seen && !g.world.traffic.as_ref().unwrap().t.d.cars[*i].out && (q.at[0] - mid[0]).hypot(q.at[2] - mid[2]) < 250.0 }).min_by(|a, b| { let v = |i: usize| g.world.traffic.as_ref().unwrap().t.d.cars[i].v; v(*a).total_cmp(&v(*b)) });
        if let Some(i) = slow {
            shots += 1;
            let (q, v) = (seat(&g, i), g.world.traffic.as_ref().unwrap().t.d.cars[i].v);
            let far = (0..3).map(|k| (q.at[k] - at[k]).powi(2)).sum::<f64>().sqrt() / 120.0 * v;
            let landed = fire(&mut g, at, [q.at[0] + q.yaw.cos() * far, q.at[1] + 0.5, q.at[2] + q.yaw.sin() * far], &mut busy);
            if !g.world.arms.flung.iter().any(|f| f.i == i) { bad.push(format!("a car at {v:.1} m/s from {high} m up, {:.0?}: it went off at {landed:.1?}", q.at)) }
        } else { println!("no traffic near") }
        // one that is parked, from where nothing stands between: no house, and no tree or pole that is as high as the missile flies there
        let site = g.world.site.as_ref().unwrap();
        let free = |c: V, at: V| {
            let (d, n) = ([0, 1, 2].map(|k| at[k] - c[k]), (high as usize + back as usize) / 2);
            let near: Vec<Post> = site.tiles.values().filter_map(|t| t.posts.get()).flat_map(|p| p.all()).filter(|p| (p.at[0] - c[0]).hypot(p.at[1] - c[2]) < 90.0).copied().collect();
            (2..n).map(|i| i as f64 / n as f64).map(|t| [c[0] + d[0] * t, c[1] + 0.6 + d[1] * t, c[2] + d[2] * t]).take_while(|q| q[1] - c[1] < 40.0).all(|q| !site.inside(q[0], q[2], 2.5) && !near.iter().any(|p| (p.at[0] - q[0]).hypot(p.at[1] - q[2]) < p.r + p.run[0].hypot(p.run[1]) + 2.0 && q[1] < p.y + p.high + 1.0))
        };
        let car = g.world.parked(mid[0], mid[2], 250.0).find_map(|c| (0..16).map(|k| (f64::from(k) * std::f64::consts::TAU / 16.0).sin_cos()).map(|(s, o)| [c.at[0] + s * back, c.at[1] + high, c.at[2] + o * back]).find(|at| free(c.at, *at)).map(|at| (c.clone(), at)));
        if let Some((c, at)) = car {
            shots += 1;
            parked += 1;
            let landed = fire(&mut g, at, [c.at[0], c.at[1] + 0.6, c.at[2]], &mut busy);
            for _ in 0..60 { hang(&mut g, at); g.frame(DT); }
            if !g.world.standing.loose.contains_key(&c.key()) { bad.push(format!("a parked car {:.0?} from {high} m up: it went off at {landed:.1?}", c.at)) }
        } else { println!("no parked car near that one can see from there") }
    }
    println!("{shots} shots; ms of the game a picture, hovering: {:?}; with a missile on its way: {:?}", calm.say(), busy.say());
    assert!(shots >= 8 && parked > 0 && bad.is_empty(), "{shots} shots, {parked} of them at parked cars, {}", bad.join("\n"));
}
