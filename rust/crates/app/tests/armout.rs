//! A gun held out of a car's window and in a rider's hand, one in the hand of somebody on foot, and the same through their own eyes, to be looked at.
use piedmont::{engine::{armout::Held, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress};
const DT: f64 = 1.0 / 60.0;
/// `PIEDMONT_SHOTS`: a folder for the pictures
#[test]
#[ignore = "needs data/sites/crofton-md and a card, or VK_DRIVER_FILES with one of software"]
fn a_gun_is_held_out_of_what_has_none() {
    let (site, files) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into()), None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let mut sun = Sun::default();
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.world.people.each = 0.0;
    g.ready(true).unwrap();
    let size = [640, 360];
    // `from`: ahead, up and to the right of where they stand, looking on past them; none: as whoever plays sees it
    let mut look = |g: &mut Game, name: &str, from: Option<[f64; 3]>| {
        dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
        let was = (g.world.camera.eye, g.world.camera.at, g.world.camera.fov);
        let (at, (f, _)) = (g.world.here(), g.world.heading());
        // (it is aimed where the camera looks, so that has to look on ahead)
        if let Some([a, u, r]) = from { let c = &mut g.world.camera; (c.eye, c.at, c.fov) = ([at[0] + f[0] * a - f[1] * r, at[1] + u, at[2] + f[1] * a + f[0] * r], [at[0] + f[0] * 6.0, at[1] + 1.2, at[2] + f[1] * 6.0], 45.0) }
        let canvas = gpu.canvas(size);
        for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
        let to = std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string());
        gpu::shot(&gpu, &canvas, std::path::Path::new(&format!("{to}/arm-{name}.png"))).unwrap();
        (g.world.camera.eye, g.world.camera.at, g.world.camera.fov) = was;
    };
    for _ in 0..60 { g.frame(DT); }
    g.world.arms.bare = g.world.car.as_ref().map(|c| c.body);
    g.world.arms.numbers.hand = 1.0;
    g.world.input.press("ControlLeft");
    for _ in 0..40 { g.frame(DT); }
    assert!(g.world.arm().is_some());
    look(&mut g, "car", None);
    look(&mut g, "car-side", Some([-1.5, 1.9, -4.0]));
    g.world.arms.numbers.hand = 2.0;
    for id in ["bicycle", "motorcycle"] {
        g.world.set_mode(id, None).unwrap();
        for _ in 0..40 { g.frame(DT); }
        assert!(g.world.grip().left && g.world.grip().k > 0.9, "{id}");
        look(&mut g, id, None);
        look(&mut g, &format!("{id}-side"), Some([-1.6, 1.7, -2.2]));
    }
    g.world.input.release("ControlLeft");
    g.world.set_mode("walk-third", None).unwrap();
    g.world.arms.out.game = true;
    for (name, held, aimed) in [("pistol", Held::Short, true), ("rifle", Held::Long, true), ("tube", Held::Tube, true), ("club", Held::Club, false)] {
        g.world.arms.out.given = Some((held, aimed));
        for _ in 0..40 { g.frame(DT); }
        assert_eq!(g.world.grip().what, Some(held));
        look(&mut g, name, Some([-1.2, 1.7, 1.5]));
    }
    for _ in 0..3 { if !g.world.first() { g.world.input.press("KeyC"); g.frame(DT); g.world.input.release("KeyC"); g.frame(DT); } }
    g.world.arms.out.given = Some((Held::Long, true));
    for _ in 0..40 { g.frame(DT); }
    assert!(g.world.first() && g.world.arm().is_some());
    look(&mut g, "eyes", None);
}
