//! Every animal with its mouth in the grass and a heap behind it, and a horse that bites somebody, to be looked at.
use piedmont::{engine::{modes::place::From, mouth::{muzzle, Does}, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress};
const DT: f64 = 1.0 / 60.0;
/// `PIEDMONT_SHOTS`: a folder for the pictures; `PIEDMONT_AT`: east and south, a place in the grass
#[test]
#[ignore = "needs data/sites/crofton-md and a card, or VK_DRIVER_FILES with one of software"]
fn animals_graze_bite_and_leave_heaps() {
    let (site, files) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into()), None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let mut sun = Sun::default();
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.world.people.each = 0.0;
    g.ready(true).unwrap();
    for _ in 0..30 { g.frame(DT); }
    // the nearest place well off every road and out of every house
    let p = g.world.here();
    let own = std::env::var("PIEDMONT_AT").ok().and_then(|v| { let mut v = v.split(',').map(|v| v.parse::<f64>().ok()); Some([v.next()??, v.next()??]) });
    let at = own.or_else(|| {
        let site = g.world.site.as_ref()?;
        (1..4000).map(|i| { let (a, r) = (f64::from(i) * 2.4, f64::from(i).sqrt() * 3.0); [p[0] + a.cos() * r, p[2] + a.sin() * r] }).find(|q| (0..8).all(|k| { let (s, c) = (f64::from(k) * 0.785).sin_cos(); let q = [q[0] + c * 6.0, q[1] + s * 6.0]; site.edge(q[0], q[1]).is_none_or(|d| d > 4.0) && !site.inside(q[0], q[1], 2.0) }) && site.wooded(q[0], q[1], 14.0) < 0.05)
    }).expect("no grass near");
    println!("at {at:?}");
    let y = g.world.ground(at[0], at[1]).unwrap();
    let size = [960, 540];
    let mut look = |g: &mut Game, name: &str, far: f64| {
        dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
        let r = g.world.rider.as_ref().unwrap();
        let (a, h) = (r.state.at, r.row.body.height);
        let c = &mut g.world.camera;
        (c.eye, c.at, c.up, c.fov) = ([a[0] + far, a[1] + h * 0.8 + 0.1, a[2] - far * 0.25], [a[0], a[1] + h * 0.4, a[2]], [0.0, 1.0, 0.0], 45.0);
        let canvas = gpu.canvas(size);
        for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
        let to = std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string());
        gpu::shot(&gpu, &canvas, std::path::Path::new(&format!("{to}/beast-{name}.png"))).unwrap();
    };
    let tap = |g: &mut Game, key: &str, n: usize| { g.world.input.press(key); g.frame(DT); g.world.input.release(key); for _ in 0..n { g.frame(DT); } };
    for (id, far) in [("horse", 4.5), ("deer", 3.2), ("fox", 1.6), ("bird", 1.0)] {
        g.world.set_mode(id, Some(From { at: [at[0], y + 0.05, at[1]], yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
        for _ in 0..40 { g.frame(DT); }
        tap(&mut g, "KeyX", 40);
        tap(&mut g, "KeyJ", 70);
        assert!(g.world.rider.as_ref().unwrap().mouth.does == Does::Graze && !g.world.heaps.all.is_empty(), "{id}");
        look(&mut g, id, far);
    }
    g.world.set_mode("horse", Some(From { at: [at[0], y + 0.05, at[1]], yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    for _ in 0..40 { g.frame(DT); }
    g.world.people.each = 1e-6;
    let f = muzzle(&g.world.rider.as_ref().unwrap().row);
    let a = g.world.here();
    g.world.people.stand([a[0] + 0.3, a[2] - f - 0.7], 1.5);
    tap(&mut g, "KeyJ", 9);
    look(&mut g, "bite", 4.5);
    for _ in 0..30 { g.frame(DT); }
    assert_eq!(g.world.people.all[0].body.health, 42.0);
}
