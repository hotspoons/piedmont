//! A car before and after what it met, to be looked at.
use piedmont::{engine::{physics::{Layer, Physics}, rapier3d::prelude::ColliderBuilder, Game, Start}, gpu};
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
