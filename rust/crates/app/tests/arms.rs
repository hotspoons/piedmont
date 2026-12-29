//! Guns, missiles and blasts on a real map, and what is seen of them.
use piedmont::{engine::{arms::Blast, clock::Times, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress};
use std::time::Instant;
const DT: f64 = 1.0 / 60.0;
/// `PIEDMONT_SHOTS`: a folder for the pictures
#[test]
#[ignore = "needs data/sites/dc-beltway and a card, or VK_DRIVER_FILES with one of software"]
fn a_blast_throws_the_traffic_and_is_seen() {
    let (site, files) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/dc-beltway".into()), None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let mut sun = Sun::default();
    let mut g = Game::new(Start { at: Some([-1322.0, 1604.0]), ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
    for _ in 0..240 { g.frame(DT); }
    let size = [960, 540];
    let mut look = |g: &mut Game, name: &str, view: Option<([f64; 3], [f64; 3])>| {
        dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
        if let Some((eye, at)) = view { let c = &mut g.world.camera; (c.eye, c.at, c.up, c.fov) = (eye, at, [0.0, 1.0, 0.0], 55.0) }
        let canvas = gpu.canvas(size);
        for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
        let to = std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string());
        gpu::shot(&gpu, &canvas, std::path::Path::new(&format!("{to}/arms-{name}.png"))).unwrap();
    };
    let p = g.world.here();
    look(&mut g, "car", Some(([p[0] + 4.0, p[1] + 2.0, p[2] + 4.0], [p[0], p[1] + 0.6, p[2]])));
    g.world.input.press("Space"); g.world.input.press("ControlLeft");
    for _ in 0..10 { g.frame(DT); }
    look(&mut g, "fired", None);
    g.world.input.release("Space"); g.world.input.release("ControlLeft");
    for _ in 0..600 { g.frame(DT); if g.world.arms.missiles.is_empty() { break } }
    // among the traffic: where most of it is near one car
    let seats = g.world.seats();
    let near = |a: [f64; 3]| seats.iter().filter(|b| (a[0] - b.at[0]).hypot(a[2] - b.at[2]) < 9.0).count();
    let mid = seats.iter().filter(|s| (s.at[0] - p[0]).hypot(s.at[2] - p[2]) < 200.0).max_by_key(|s| near(s.at)).expect("no traffic near").at;
    let on = [mid[0] + 1.5, mid[1] + 0.4, mid[2] + 2.5];
    let n = g.world.blast(on, Blast::default());
    println!("{n} were moved, {} of the traffic thrown", g.world.arms.flung.len());
    assert!(!g.world.arms.flung.is_empty());
    let view = Some(([on[0] + 24.0, on[1] + 9.0, on[2] + 18.0], [on[0], on[1] + 3.0, on[2]]));
    let mut gone = 0.0;
    for (name, age) in [("blast-1", 0.05), ("blast-2", 0.25), ("blast-3", 0.8), ("blast-4", 2.0), ("blast-5", 4.6)] {
        while gone < age - 1e-6 { g.frame(DT); gone += DT }
        look(&mut g, name, view);
    }
    let high = g.world.arms.flung.iter().map(|f| g.world.physics.bodies[f.body].translation().y as f64 - on[1]).fold(f64::MIN, f64::max);
    assert!(high < 6.0, "it hangs in the air: {high}");
    // the same in the dark
    g.world.date += 9.0 * 3_600_000.0;
    g.world.blast([on[0] + 6.0, on[1], on[2] + 4.0], Blast::default());
    for _ in 0..9 { g.frame(DT); }
    look(&mut g, "night", view);
    // how long a picture's worth of the game takes with ten blasts about, one after the other
    let mut t = Times::default();
    for i in 0..300 {
        let now = Instant::now();
        if i % 30 == 0 { g.world.blast([on[0] + f64::from(i % 90) / 5.0, on[1], on[2]], Blast::default()); }
        g.frame(DT);
        t.add(now.elapsed().as_secs_f64())
    }
    println!("ms of the game, ten blasts in five seconds: {:?}", t.say());
    g.world.set_mode("helicopter", None).unwrap();
    for _ in 0..30 { g.frame(DT); }
    let h = g.world.here();
    look(&mut g, "helicopter", Some(([h[0] + 7.0, h[1] + 2.0, h[2] + 7.0], [h[0], h[1] + 1.0, h[2]])));
}
