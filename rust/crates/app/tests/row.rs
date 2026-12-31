//! A row of pictures of a real map as one player has them, each as a number: rust/tools/same.sh compares those of two
//! commits, so that work on the renderer that is to change nothing is seen to change nothing. In a row, because much of a
//! picture is kept from the ones before it: clouds, far shadows, what ponds mirror, how the eyes have got used to the light.
use piedmont::{engine::{weather::Choice, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress, Words};
use std::hash::{DefaultHasher, Hash, Hasher};

const DT: f64 = 1.0 / 60.0;
const ROW: u32 = 26;
fn told(name: &str, or: &str) -> String { std::env::var(name).unwrap_or(or.into()) }

/// `PIEDMONT_MAP`, `HOUR`, `SKY`; `AT`: metres east and south, and degrees from north; `OUT`: a folder for the first and last picture
#[test]
#[ignore = "needs a baked map and a card, or VK_DRIVER_FILES with one of software"]
fn a_row_of_pictures() {
    let at: Vec<f64> = told("AT", "").split(',').filter_map(|v| v.parse().ok()).collect();
    let (site, files) = piedmont_os::map(&Place::find(&told("PIEDMONT_MAP", "/workspace/piedmont/data/sites/crofton-md"), None).unwrap()).unwrap();
    let mut g = Game::new(Start { traffic: 40, weather: Choice::named(&told("SKY", "clear")).unwrap(), at: (at.len() == 3).then(|| [at[0], at[1]]), ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    g.world.set_time(&told("HOUR", "12:30"));
    for _ in 0..60 { g.frame(DT); }
    let gpu = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap().0;
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1).sync(&gpu, &mut s, g.world.site.as_mut(), true);
    let (mut sun, p, start, way) = (Sun::default(), g.world.here(), g.world.time, at.get(2).copied().unwrap_or(10.0));
    let mut seen = std::collections::HashSet::new();
    for i in 0..ROW {
        // it goes on and turns a little; later it is somewhere else at once, and the window is another size
        let (n, leap) = (f64::from(i), if i >= 16 { 45.0 } else { 0.0 });
        let size = if i >= 21 { [480, 300] } else { [640, 360] };
        let (s_, c) = (way + n * 0.5 + leap * 2.0).to_radians().sin_cos();
        let eye = [p[0] + s_ * n * 0.3 + leap, p[2] - c * n * 0.3 + leap];
        let w = &mut g.world;
        let y = w.ground(eye[0], eye[1]).unwrap_or(p[1]).max(0.0) + 2.5 + leap / 5.0;
        (w.camera.eye, w.camera.at, w.camera.up, w.camera.fov) = ([eye[0], y, eye[1]], [eye[0] + s_, y - 0.06, eye[1] - c], [0.0, 1.0, 0.0], 60.0);
        w.time = start + n * DT;
        let canvas = gpu.canvas(size);
        // (the last one stands alone, as those of --shot do)
        piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, Some(&Words::default()), (i + 1 < ROW).then_some(DT), &canvas.create_view(&Default::default()), size);
        let copy = gpu.copy(&canvas, |_| ());
        gpu::finish(&gpu).unwrap();
        let rgb = copy.rgb().unwrap();
        assert!(rgb.chunks_exact(3).any(|c| c != &rgb[..3]), "picture {i}: there is nothing to be seen");
        let mut h = DefaultHasher::new();
        rgb.hash(&mut h);
        println!("\npicture {i} {:016x}", h.finish());
        seen.insert(h.finish());
        if let (Ok(to), true) = (std::env::var("OUT"), i == 0 || i + 1 == ROW) {
            let mut e = png::Encoder::new(std::fs::File::create(format!("{to}/{i}.png")).unwrap(), size[0], size[1]);
            e.set_color(png::ColorType::Rgb);
            e.write_header().unwrap().write_image_data(&rgb).unwrap()
        }
    }
    // (or the same picture is compared with itself)
    assert!(seen.len() as u32 > ROW / 2, "only {} of {ROW} pictures are different", seen.len())
}
