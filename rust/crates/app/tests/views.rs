//! Several who look at one scene, each on a part of one surface: everybody sees there, dot for dot, what he sees when nobody
//! else looks and the surface is his alone. So nobody has a ghost of another's picture in his own, or his shadows, his clouds,
//! what his ponds mirror or his eyes' getting used to the light, and no program takes a place on the surface for one in the view.
use piedmont::{engine::{weather::Choice, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Gpu, Pane, Scene, View, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Atlas, Dress, Words};

const DT: f64 = 1.0 / 60.0;
/// how many pictures in a row: the clouds build theirs up over four of them, and the furthest shadows are drawn every eighth
const ROW: u32 = 12;
struct Stand { g: Game, gpu: Gpu, files: Place, start: f64 }
/// metres east and south of where the game begins, how high over the ground, and which way, in degrees from north
#[derive(Clone, Copy)]
struct Looks { off: [f64; 2], up: f64, way: f64 }
fn stand(map: &str, at: Option<[f64; 2]>, hour: &str, sky: &str) -> Stand {
    let map = std::env::var("PIEDMONT_MAPS").unwrap_or("/workspace/piedmont/data/sites".into()) + "/" + map;
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let mut g = Game::new(Start { traffic: 40, weather: Choice::named(sky).unwrap(), at, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    g.world.set_time(hour);
    for _ in 0..60 { g.frame(DT); }
    let gpu = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap().0;
    Stand { start: g.world.time, g, gpu, files }
}
impl Stand {
    /// The same scene from its beginning, so that nothing is left in it of those who looked before. (The map is loaded round the camera, so that has to stand in one place for all of them, or what is far off is as fine as the last one had it.)
    fn scene(&mut self) -> Scene {
        self.look(Looks { off: [0.0; 2], up: 2.0, way: 0.0 }, 0);
        let mut s = Scene::new(&self.gpu, COLOR, &piedmont_view::stuff());
        Dress::new(Box::new(Disk::new(&self.files, "scene")), SEASONS[0].1.day, 1).sync(&self.gpu, &mut s, self.g.world.site.as_mut(), true);
        s
    }
    /// the camera goes on a little with every picture, and turns
    fn look(&mut self, l: Looks, i: u32) {
        let w = &mut self.g.world;
        let ((s, c), p, i) = ((l.way + f64::from(i) * 0.5).to_radians().sin_cos(), w.here(), f64::from(i));
        let eye = [p[0] + l.off[0] + s * i * 0.3, p[2] + l.off[1] - c * i * 0.3];
        let y = w.ground(eye[0], eye[1]).unwrap_or(p[1]) + l.up;
        (w.camera.eye, w.camera.at, w.camera.up, w.camera.fov) = ([eye[0], y, eye[1]], [eye[0] + s, y - 0.06, eye[1] - c], [0.0, 1.0, 0.0], 60.0);
        w.time = self.start + i * DT;
    }
    /// A row of pictures by all of these on one surface, each with a view of his own, or all with one and the same; what is on it at the end, and the views
    fn row(&mut self, all: &[(Looks, Pane)], size: [u32; 2], one: bool) -> (Vec<u8>, Vec<View>) {
        let mut s = self.scene();
        let mut own: Vec<(View, Sun)> = all.iter().map(|_| (s.view(&self.gpu), Sun::default())).collect();
        let canvas = self.gpu.canvas(size);
        let to = canvas.create_view(&Default::default());
        for i in 0..ROW {
            for (n, (l, pane)) in all.iter().enumerate() {
                self.look(*l, i);
                let (v, sun) = &mut own[if one { 0 } else { n }];
                piedmont_view::draw_in(&self.gpu, &mut s, v, sun, &self.g.world, Some(&Words::default()), Some(DT), &to, *pane, n == 0);
            }
            gpu::finish(&self.gpu).unwrap();
        }
        (dots(&self.gpu, &canvas), own.into_iter().map(|o| o.0).collect())
    }
}
fn dots(g: &Gpu, t: &wgpu::Texture) -> Vec<u8> { let c = g.copy(t, |_| ()); gpu::finish(g).unwrap(); c.rgb().unwrap() }
/// a part of a picture that is `wide`
fn cut(all: &[u8], wide: u32, p: Pane) -> Vec<u8> { all.chunks_exact(wide as usize * 3).skip(p.origin[1] as usize).take(p.size[1] as usize).flat_map(|l| &l[p.origin[0] as usize * 3..][..p.size[0] as usize * 3]).copied().collect() }
/// how many dots are not the same, and by how much at most
fn off(a: &[u8], b: &[u8]) -> (usize, u8) { assert_eq!(a.len(), b.len()); a.chunks_exact(3).zip(b.chunks_exact(3)).filter(|(a, b)| a != b).fold((0, 0), |(n, m), (a, b)| (n + 1, (0..3).map(|i| a[i].abs_diff(b[i])).max().unwrap().max(m))) }
fn keep(name: &str, size: [u32; 2], rgb: &[u8]) {
    let Ok(to) = std::env::var("PIEDMONT_SHOTS") else { return };
    let mut p = png::Encoder::new(std::fs::File::create(format!("{to}/views-{name}.png")).unwrap(), size[0], size[1]);
    p.set_color(png::ColorType::Rgb);
    p.write_header().unwrap().write_image_data(rgb).unwrap()
}

/// `PIEDMONT_SHOTS`: a folder for the pictures
#[test]
#[ignore = "needs data/sites and a card, or VK_DRIVER_FILES with one of software"]
fn nobody_sees_anything_of_another() {
    let size = [760, 430];
    // (no two as large as each other, none in a corner, and nothing divides where they are)
    let panes = [Pane { origin: [13, 7], size: [400, 226] }, Pane { origin: [421, 45], size: [322, 240] }, Pane { origin: [101, 291], size: [250, 130] }];
    let here = [Looks { off: [0.0, 9.0], up: 2.5, way: 10.0 }, Looks { off: [130.0, -60.0], up: 6.0, way: 200.0 }, Looks { off: [-90.0, 40.0], up: 30.0, way: 95.0 }];
    // (by the water, one low over it and one who looks away from it)
    let shore = [Looks { off: [0.0, 0.0], up: 4.0, way: 153.0 }, Looks { off: [-60.0, 40.0], up: 9.0, way: 330.0 }, Looks { off: [40.0, 40.0], up: 25.0, way: 120.0 }];
    let mut wrong = vec![];
    for (name, map, at, hour, sky, looks) in [("noon", "crofton-md", None, "12:30", "clear", here), ("night", "crofton-md", None, "22:30", "rain", here), ("sea", "annapolis-md", Some([-178.3, -776.0]), "17:30", "cloudy", shore)] {
        let mut st = stand(map, at, hour, sky);
        let all: Vec<(Looks, Pane)> = looks.into_iter().zip(panes).collect();
        let (together, views) = st.row(&all, size, false);
        keep(name, size, &together);
        for (n, (l, pane)) in all.iter().enumerate() {
            let (alone, _) = st.row(&[(*l, Pane::whole(pane.size))], pane.size, false);
            let there = cut(&together, size[0], *pane);
            assert!(alone.chunks_exact(3).any(|c| c != &alone[..3]), "{name} {n}: there is nothing to be seen");
            if there != alone {
                keep(&format!("{name}-{n}-alone"), pane.size, &alone);
                keep(&format!("{name}-{n}-others"), pane.size, &there.iter().zip(&alone).map(|(a, b)| a.abs_diff(*b).saturating_mul(4)).collect::<Vec<_>>());
                wrong.push((name, n, off(&there, &alone)))
            }
        }
        // and nothing was laid beside the panes
        let bare = (0..size[0] * size[1]).filter(|i| { let (x, y) = (i % size[0], i / size[0]); !panes.iter().any(|p| (p.origin[0]..p.origin[0] + p.size[0]).contains(&x) && (p.origin[1]..p.origin[1] + p.size[1]).contains(&y)) }).all(|i| together[i as usize * 3..][..3] == [0; 3]);
        assert!(bare, "{name}: something lies beside the panes");
        // (what would be seen if they were not kept apart: or none of this proves a thing)
        let (mixed, _) = st.row(&all, size, true);
        let ghosts: Vec<usize> = panes.iter().map(|p| off(&cut(&mixed, size[0], *p), &cut(&together, size[0], *p)).0).collect();
        println!("{name}: {:?} MB of each view: {:?}; dots that differ where all look with one view: {ghosts:?}", views.iter().map(|v| (v.weight() as f64 / 1e5).round() / 10.0).collect::<Vec<_>>(), views[0].holds());
        assert!(ghosts.iter().all(|n| *n > 500), "{name}: {ghosts:?}");
    }
    assert!(wrong.is_empty(), "dots that are others than when he looks alone, how many and by how much: {wrong:?}");
}

/// the small map in the corner, and the whole one
#[test]
#[ignore = "needs data/sites/crofton-md and a card, or VK_DRIVER_FILES with one of software"]
fn a_map_lies_in_its_pane() {
    let mut st = stand("crofton-md", None, "12:30", "clear");
    let mut s = st.scene();
    let mut a = Atlas::new(Box::new(Disk::new(&st.files, "map")));
    let (size, pane) = ([640, 400], Pane { origin: [117, 63], size: [480, 300] });
    for whole in [false, true] {
        a.show(&mut st.g.world, whole);
        a.settle(&st.gpu, &mut s, &mut st.g.world, pane.size);
        let mut shot = |pane: Pane, size: [u32; 2]| {
            let (mut v, mut sun, canvas) = (s.view(&st.gpu), Sun::default(), st.gpu.canvas(size));
            piedmont_view::draw_in(&st.gpu, &mut s, &mut v, &mut sun, &st.g.world, Some(&Words::default()), None, &canvas.create_view(&Default::default()), pane, true);
            dots(&st.gpu, &canvas)
        };
        let (alone, there) = (shot(Pane::whole(pane.size), pane.size), shot(pane, size));
        keep(if whole { "map-whole" } else { "map-small" }, size, &there);
        assert_eq!(off(&cut(&there, size[0], pane), &alone), (0, 0), "whole: {whole}");
    }
}
