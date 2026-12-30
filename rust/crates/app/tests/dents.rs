//! A car before and after what it met, to be looked at.
use piedmont::{engine::{physics::{Layer, Physics}, rapier3d::prelude::{ColliderBuilder, RigidBodyBuilder, Vector}, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress};
const DT: f64 = 1.0 / 60.0;
/// `PIEDMONT_SHOTS`: a folder for the pictures
#[test]
#[ignore = "needs data/sites/crofton-md and a card, or VK_DRIVER_FILES with one of software"]
fn a_car_shows_what_it_met() {
    let (site, files) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into()), None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let mut sun = Sun::default();
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.world.arms.on = false;
    g.ready(true).unwrap();
    g.world.set_time("14:00");
    for _ in 0..60 { g.frame(DT); }
    let start = g.world.here();
    let f = g.world.heading().0;
    let size = [960, 540];
    let mut look = |g: &mut Game, name: &str, off: [f64; 3]| {
        let (at, f) = (g.world.here(), g.world.heading().0);
        let c = &mut g.world.camera;
        (c.up, c.eye, c.at, c.fov) = ([0.0, 1.0, 0.0], [at[0] + f[0] * off[0] - f[1] * off[2], at[1] + off[1], at[2] + f[1] * off[0] + f[0] * off[2]], [at[0], at[1] + 0.2, at[2]], 40.0);
        dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
        let canvas = gpu.canvas(size);
        for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
        let to = std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string());
        gpu::shot(&gpu, &canvas, std::path::Path::new(&format!("{to}/dent-{name}.png"))).unwrap();
    };
    look(&mut g, "before", [4.8, 1.4, 2.6]);
    // a wall that nobody sees, across its way, and it goes at it with 11 m/s
    let w = &mut g.world;
    let wall = w.physics.fixed([start[0] + f[0] * 9.0, start[1] + 1.0, start[2] + f[1] * 9.0], Physics::describe(ColliderBuilder::ball(2.0), Layer::Structure, false));
    let c = w.car.as_ref().unwrap();
    c.shove(&mut w.physics, [f[0] * 11.0, 0.0, f[1] * 11.0], [0.0; 3]);
    for _ in 0..300 { g.frame(DT); }
    let w = &mut g.world;
    let b = w.car.as_ref().unwrap().body;
    let d = w.dents(b);
    println!("{d:?}");
    assert!(d[0] | d[1] != 0);
    w.physics.remove(wall);
    look(&mut g, "front", [4.8, 1.4, 2.6]);
    look(&mut g, "front-far", [14.0, 2.4, 5.0]);
    // R puts it on its wheels again, as good as new
    g.world.input.press("KeyR");
    g.frame(DT);
    g.world.input.release("KeyR");
    for _ in 0..60 { g.frame(DT); }
    assert_eq!(g.world.dents(b), [0; 8]);
    look(&mut g, "mended", [4.8, 1.4, 2.6]);
}

/// something of a car's weight that comes at a place from the side with 14 m/s
fn ram(g: &mut Game, at: [f64; 3], yaw: f64) {
    let (p, side) = (&mut g.world.physics, [-yaw.sin(), yaw.cos()]);
    let v = |x: f64, y: f64, z: f64| Vector::new(x as f32, y as f32, z as f32);
    let b = p.bodies.insert(RigidBodyBuilder::dynamic().ccd_enabled(true).translation(v(at[0] + side[0] * 3.0, at[1] + 0.9, at[2] + side[1] * 3.0)).linvel(v(-side[0] * 14.0, 0.0, -side[1] * 14.0)));
    p.colliders.insert_with_parent(Physics::describe(ColliderBuilder::ball(0.6).mass(1400.0), Layer::Prop, true), b, &mut p.bodies);
    for _ in 0..40 { g.frame(DT); }
    g.world.physics.remove(b);
}
#[test]
#[ignore = "needs data/sites/crofton-md, or PIEDMONT_MAP, and a card, or VK_DRIVER_FILES with one of software"]
fn a_far_car_keeps_its_dents() {
    let (site, files) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into()), None).unwrap()).unwrap();
    let mut g = Game::new(Start { traffic: 120, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.world.arms.on = false;
    g.ready(true).unwrap();
    for _ in 0..60 { g.frame(DT); }
    // (who is parked is said by whoever dresses the ground)
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
    let home = g.world.here();
    // one that is parked, wherever the nearest is
    let c = g.world.parked(home[0], home[2], 400.0).min_by(|a, b| { let d = |c: &piedmont::engine::parked::Parked| (c.at[0] - home[0]).hypot(c.at[2] - home[2]); d(a).total_cmp(&d(b)) }).cloned().expect("nobody has parked here");
    let k = c.key();
    let go = |g: &mut Game, x: f64, z: f64, n: u32| { g.world.place(x, z, 0.0); for _ in 0..n { g.frame(DT); } };
    go(&mut g, c.at[0] + 12.0, c.at[2] + 12.0, 60);
    ram(&mut g, c.at, piedmont::engine::parked::yaw_of(c.turn));
    let had = g.world.dents_lying(&g.world.standing.loose[&k]);
    assert!(had.iter().any(|d| *d > 0), "{had:?}");
    // (it has a body until it has come to rest, however far off one is)
    go(&mut g, c.at[0] + 300.0, c.at[2] + 60.0, 90);
    let mut n = 90;
    while g.world.standing.loose[&k].body().is_some() && n < 900 { g.frame(DT); n += 1; }
    println!("it lay still after {n} pictures");
    assert!(g.world.standing.loose[&k].body().is_none(), "after {n} pictures it still moves, at {:?}", g.world.standing.loose[&k].at);
    assert_eq!(g.world.dents_lying(&g.world.standing.loose[&k]), had);
    go(&mut g, c.at[0] + 12.0, c.at[2] + 12.0, 90);
    assert!(g.world.standing.loose[&k].body().is_some());
    assert_eq!(g.world.dents_lying(&g.world.standing.loose[&k]), had);
    // and one that drives
    let s = g.world.seats().into_iter().find(|s| { let d = (s.at[0] - home[0]).hypot(s.at[2] - home[2]); d < 900.0 }).expect("nobody drives here");
    go(&mut g, s.at[0] + 14.0, s.at[2] + 14.0, 2);
    let now = |g: &Game| g.world.seats().into_iter().find(|o| o.who == s.who).expect("it is gone");
    let o = now(&g);
    ram(&mut g, o.at, o.yaw);
    let had = g.world.dents_driven(s.who);
    assert!(had.iter().any(|d| *d > 0), "{had:?}");
    let o = now(&g);
    go(&mut g, o.at[0] + 500.0, o.at[2], 30);
    assert!(g.world.traffic.as_ref().unwrap().body(s.who).is_none());
    assert_eq!(g.world.dents_driven(s.who), had);
    let o = now(&g);
    go(&mut g, o.at[0] + 14.0, o.at[2] + 14.0, 10);
    assert!(g.world.traffic.as_ref().unwrap().body(s.who).is_some());
    assert_eq!(g.world.dents_driven(s.who), had);
}
