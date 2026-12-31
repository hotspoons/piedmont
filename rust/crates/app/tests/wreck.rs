//! What breaks on a real map, and what is seen of it.
use piedmont::{engine::{stand::{Made, Post}, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress};
const DT: f64 = 1.0 / 60.0;
/// `PIEDMONT_SHOTS`: a folder for pictures of each before and after; `PIEDMONT_KIND`: only this one
#[test]
#[ignore = "needs data/sites/dc-beltway and a card, or VK_DRIVER_FILES with one of software"]
fn a_tree_a_lamp_and_a_parapet_leave_their_place_and_lie_there() {
    let (site, files) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/dc-beltway".into()), None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[0].1.day, 1);
    let mut sun = Sun::default();
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    let kinds: [(&str, fn(&Post) -> bool); 6] = [("pole", |p| p.made == Made::Wood && p.tree == 0.0 && p.r == 0.17), ("tree", |p| p.tree > 7.0 && p.r > 0.1 && p.r < 0.3), ("lamp", |p| p.r == 0.14 && p.high > 3.0), ("parapet", |p| p.run != [0.0; 2] && p.hold == 600_000.0), ("signal", |p| p.high == 6.4), ("fence", |p| p.run != [0.0; 2] && p.hold < 40_000.0)];
    let mut seen = 0;
    let only = std::env::var("PIEDMONT_KIND").ok();
    for (name, is) in kinds.into_iter().filter(|k| only.as_ref().is_none_or(|o| o == k.0)) {
        let mut one = None;
        // where there is one of them
        for (x, z) in [(-1322.0, 1604.0), (-1798.0, 2126.0), (-2700.0, -200.0), (900.0, 1500.0), (2500.0, 1500.0), (2657.0, 526.0), (0.0, 0.0)] {
            g.world.place(x, z, 0.0);
            g.frame(DT);
            // (what stands somewhere is known once it was made to be drawn)
            dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
            for _ in 0..90 { g.frame(DT); }
            let at = g.world.here();
            one = g.world.solid.who.iter().filter(|(_, w)| is(&w.0)).map(|(c, w)| (*c, w.0)).min_by(|a, b| { let d = |p: &Post| (p.at[0] - at[0]).hypot(p.at[1] - at[2]); d(&a.1).total_cmp(&d(&b.1)) });
            if one.is_some() { break }
        }
        let Some((c, p)) = one else { println!("no {name} was found"); continue };
        dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
        let l = p.run[0].hypot(p.run[1]);
        let push = if l > 0.0 { [-p.run[1] / l * 9.0, 0.0, p.run[0] / l * 9.0] } else { [-9.0, 0.0, 0.0] };
        let size = [960, 540];
        let mut look = |g: &mut Game, when: &str| {
            let k = p.high.max(p.tree).max(3.0);
            let cam = &mut g.world.camera;
            // from beside it
            (cam.eye, cam.at, cam.up, cam.fov) = ([p.at[0] + push[2] / 9.0 * k * 1.8 + push[0] / 9.0 * k, p.y + k * 0.7 + 1.0, p.at[1] - push[0] / 9.0 * k * 1.8 + push[2] / 9.0 * k], [p.at[0], p.y + k * 0.3, p.at[1]], [0.0, 1.0, 0.0], 55.0);
            let canvas = gpu.canvas(size);
            for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
            let to = std::env::var("PIEDMONT_SHOTS").unwrap_or(std::env::temp_dir().display().to_string());
            gpu::shot(&gpu, &canvas, std::path::Path::new(&format!("{to}/wreck-{name}-{when}.png"))).unwrap();
            let copy = gpu.copy(&canvas, |_| ()); gpu::finish(&gpu).unwrap(); copy.rgb().unwrap()
        };
        let was = look(&mut g, "before");
        assert!(g.world.knock(c, 1e9, push).is_some());
        for _ in 0..240 { g.frame(DT); }
        let now = look(&mut g, "after");
        let other = was.iter().zip(&now).filter(|(a, b)| a.abs_diff(**b) > 12).count();
        println!("{name}: {p:?}, it lies at {:?}, {other} of {} values of the picture are others", g.world.lies(g.world.solid.wreck.all.last().unwrap()).translation, was.len());
        assert!(other > 1500, "{name}: nothing is seen of it");
        let f = g.world.solid.wreck.all.last().unwrap();
        assert!(f.post.tree > 0.0 && f.lean > 0.5 || (g.world.lies(f).translation.y as f64) < p.y + p.high * 0.5 + 0.3);
        assert!(s.loose.get(&f.n).is_some_and(|l| l.1.is_some() == (p.tree > 0.0) && (p.tree > 0.0 || !l.0.is_empty())), "{name}: it has no shape of its own");
        seen += 1;
    }
    assert!(seen >= if only.is_some() { 1 } else { 5 }, "{seen}");
}
