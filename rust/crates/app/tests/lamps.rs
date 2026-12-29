//! The brake lamps, the indicators and the lamp for going back, by day and by night, to be looked at.
use piedmont::{engine::{car::Controls, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress};
const DT: f64 = 1.0 / 60.0;
/// `PIEDMONT_SHOTS`: a folder for the pictures
#[test]
#[ignore = "needs data/sites/crofton-md and a card, or VK_DRIVER_FILES with one of software"]
fn lamps_say_what_a_car_is_about_to_do() {
    let (site, files) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into()), None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let mut sun = Sun::default();
    let mut g = Game::new(Start { traffic: 60, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    for _ in 0..60 { g.frame(DT); }
    let size = [640, 360];
    let start = g.world.here();
    let ahead = { let f = g.world.heading().0; f[1].atan2(f[0]) };
    // from behind or before a place and a way in the plane
    let mut look = |g: &mut Game, name: &str, at: [f64; 3], f: [f64; 2], off: [f64; 3]| {
        let was = (g.world.camera.eye, g.world.camera.at, g.world.camera.fov);
        let c = &mut g.world.camera;
        c.up = [0.0, 1.0, 0.0];
        (c.eye, c.at, c.fov) = ([at[0] + f[0] * off[0] - f[1] * off[2], at[1] + off[1], at[2] + f[1] * off[0] + f[0] * off[2]], [at[0], at[1] + 0.8, at[2]], 40.0);
        dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
        let canvas = gpu.canvas(size);
        for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
        let to = std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string());
        gpu::shot(&gpu, &canvas, std::path::Path::new(&format!("{to}/lamp-{name}.png"))).unwrap();
        (g.world.camera.eye, g.world.camera.at, g.world.camera.fov) = was;
    };
    for (hour, when) in [("14:00", "day"), ("22:30", "night")] {
        g.world.set_time(hour);
        // (backwards for so long ends on the roof now and then)
        g.world.place(start[0], start[2], ahead);
        g.world.camera.up = [0.0, 1.0, 0.0];
        g.world.hands = Some(Controls { throttle: 1.0, ..Default::default() });
        for _ in 0..150 { g.frame(DT); }
        g.world.hands = Some(Controls { brake: 1.0, ..Default::default() });
        for _ in 0..12 { g.frame(DT); }
        let (at, (f, _)) = (g.world.here(), g.world.heading());
        look(&mut g, &format!("brake-{when}"), at, f, [-6.0, 1.7, 1.5]);
        for _ in 0..240 { g.frame(DT); }
        let (at, (f, v)) = (g.world.here(), g.world.heading());
        assert!(v.abs() > 0.3);
        look(&mut g, &format!("back-{when}"), at, f, [-6.0, 1.7, 1.5]);
        // one of the traffic, that is about to turn right
        let here = g.world.here();
        let seat = g.world.seats().into_iter().min_by(|a, b| (a.at[0] - here[0]).hypot(a.at[2] - here[2]).total_cmp(&(b.at[0] - here[0]).hypot(b.at[2] - here[2]))).expect("no traffic");
        let c = &mut g.world.traffic.as_mut().unwrap().t.d.cars[seat.who];
        (c.signal, c.braking) = (1, true);
        // (while it is on: it goes on and off)
        while piedmont_view::blinks(g.world.time, seat.who) != 1.0 { g.world.time += DT }
        look(&mut g, &format!("turn-{when}"), seat.at, [seat.yaw.cos(), seat.yaw.sin()], [-6.0, 1.7, 1.5]);
        look(&mut g, &format!("turn-front-{when}"), seat.at, [seat.yaw.cos(), seat.yaw.sin()], [6.0, 1.7, 1.5]);
    }
}
