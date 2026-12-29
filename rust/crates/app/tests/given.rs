//! Vehicles from model files, to be looked at: `PIEDMONT_MODELS`, a folder with .glb files, or those made here.
use piedmont::{engine::{Game, Start}, gpu};
use piedmont_model::{find::Told, from::Wish, make, now, sample, skin::unpacked, Pace};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress};
const DT: f64 = 1.0 / 60.0;
/// `PIEDMONT_SHOTS`: a folder for the pictures; `HOUR`: 14:00
#[test]
#[ignore = "needs data/sites/crofton-md and a card, or VK_DRIVER_FILES with one of software"]
fn a_file_stands_on_its_wheels() {
    let (site, files) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into()), None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let mut sun = Sun::default();
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.world.arms.on = false;
    g.ready(true).unwrap();
    g.world.set_time(&std::env::var("HOUR").unwrap_or("14:00".into()));
    let all: Vec<(String, Vec<u8>)> = match std::env::var("PIEDMONT_MODELS") {
        Ok(d) => { let mut l: Vec<_> = std::fs::read_dir(d).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|e| e == "glb")).collect(); l.sort(); l.into_iter().map(|p| (p.file_stem().unwrap().to_string_lossy().into_owned(), std::fs::read(p).unwrap())).collect() }
        _ => sample::SORTS.into_iter().map(|k| (format!("{k:?}").to_lowercase(), sample::glb(k, Default::default()))).collect(),
    };
    let start = (g.world.here(), g.world.heading().0);
    for (name, bytes) in all {
        let from = std::time::Instant::now();
        let id = format!("given-{name}");
        let m = match now(make(&bytes, &Wish::new(&id, &name, "x.glb"), &Told::default(), 96 << 20, &|b, s| Box::pin(async move { unpacked(&b, s) }), &Pace::none())) { Ok(m) => m, Err(e) => { println!("{name}: {e}"); continue } };
        println!("{name}: {} triangles, {} parts, {:.1} MB, {:.0} ms\n  {:#?}", m.triangles, m.parts.len(), m.weight() as f64 / 1048576.0, from.elapsed().as_secs_f64() * 1e3, m.says);
        g.world.library.add(&m.def.as_ref().unwrap().to_string()).unwrap();
        piedmont_view::given::keep(&id, std::sync::Arc::new(m));
        // (what moves by the light vehicles' model stands there and is not driven here)
        if let Err(e) = g.world.enter(&id, None) { println!("  {e}"); continue }
        g.world.place(start.0[0], start.0[2], start.1[1].atan2(start.1[0]));
        for _ in 0..90 { g.frame(DT); }
        let c = g.world.car.as_ref().unwrap();
        println!("  stands on {} wheels, its springs are {:?} from rest", c.state.grounded, c.travel());
        let size = [1280, 720];
        let long = g.world.car_def.as_ref().unwrap().size[0];
        for (side, off) in [("front", [1.15, 0.36, 0.75]), ("side", [0.05, 0.22, 1.25]), ("back", [-1.15, 0.45, -0.7])] {
            let (at, f) = (g.world.here(), g.world.heading().0);
            let off = off.map(|v| v * long);
            let c = &mut g.world.camera;
            (c.up, c.eye, c.at, c.fov) = ([0.0, 1.0, 0.0], [at[0] + f[0] * off[0] - f[1] * off[2], at[1] + off[1], at[2] + f[1] * off[0] + f[0] * off[2]], [at[0], at[1] + long * 0.1, at[2]], 40.0);
            dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
            let canvas = gpu.canvas(size);
            for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
            let to = std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string());
            gpu::shot(&gpu, &canvas, std::path::Path::new(&format!("{to}/given-{name}-{side}.png"))).unwrap();
        }
    }
}
