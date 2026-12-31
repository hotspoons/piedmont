//! The ground has no cracks: a camera over many borders of a real map's tiles, of every pair of levels there is, and how
//! many dots of a picture show what is behind the ground.
use piedmont::{engine::{site::{Site, Tile}, water::{Waters, Wet}, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{way, Corner, Gpu, Photo, Piece, Scene, COLOR};
use piedmont_view::Dress;
use std::{path::Path, sync::Arc};

const SIZE: [u32; 2] = [960, 600];
/// a canvas's dots, by way of a file as pictures go
fn dots(g: &Gpu, t: &wgpu::Texture, name: &str) -> Vec<u8> {
    let out = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
    gpu::shot(g, t, &out).unwrap();
    let mut r = png::Decoder::new(std::io::BufReader::new(std::fs::File::open(out).unwrap())).read_info().unwrap();
    let mut b = vec![0; r.output_buffer_size().unwrap()];
    r.next_frame(&mut b).unwrap();
    b
}
/// the sky is lighter than any ground at that hour (and what a pond mirrors may change either way)
fn crack(a: &[u8], b: &[u8]) -> bool { a.iter().zip(b).any(|(a, b)| *a > b.saturating_add(12)) && a.iter().zip(b).all(|(a, b)| a >= b) }
/// The same ground a metre and a half lower and all in one, round a place: what is seen of it is seen through a crack.
fn under(w: &piedmont::engine::World, [x, z]: [f64; 2]) -> Piece {
    const N: u32 = 160;
    let mut ground = vec![];
    for k in 0..=N { for i in 0..=N {
        let p = [x + (f64::from(i) - f64::from(N) / 2.0) * 2.5, z + (f64::from(k) - f64::from(N) / 2.0) * 2.5];
        ground.push(Corner { at: [p[0] as f32, (w.ground(p[0], p[1]).unwrap_or(-500.0) - 1.5) as f32, p[1] as f32], n: way([0.0, 1.0, 0.0]), uv: [0.5; 2] });
    } }
    let idx = (0..N).flat_map(|k| (0..N).flat_map(move |i| { let a = k * (N + 1) + i; let (b, c) = (a + 1, a + N + 1); [a, c, b, b, c, c + 1] })).collect();
    Piece { ground, idx, photo: Some(Photo::default()), ..Piece::default() }
}

#[test]
#[ignore = "needs a baked map and a card, or VK_DRIVER_FILES with one of software"]
fn no_sky_shows_between_two_tiles() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
    let (site, files): (Site, Place) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.registry.now = piedmont_os::now;
    g.ready(true).unwrap();
    // some while after the sun has gone: the ground is dark and the sky is not
    g.world.date = piedmont::engine::by_the_sun(20_741, 17.6, g.world.site.as_ref().unwrap().place[0]);
    let gpu = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap().0;
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), 200.0, 1);
    dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
    let canvas = gpu.canvas(SIZE);
    let view = canvas.create_view(&Default::default());
    let tiles: Vec<Arc<Tile>> = g.world.site.as_ref().unwrap().nearest().into_iter().cloned().collect();
    let (mut looked, mut bad, mut most_seen) = ([0; 3], vec![], 0);
    let most = std::env::var("MOST").ok().and_then(|m| m.parse().ok()).unwrap_or(16);
    for t in &tiles { for side in 0..2 {
        // the border to the tile east of it, or south
        let key = if side == 0 { (t.key.0 + 1, t.key.1) } else { (t.key.0, t.key.1 + 1) };
        let Some(o) = tiles.iter().find(|o| o.key == key) else { continue };
        let kind = usize::from(t.fine) + usize::from(o.fine);
        if looked[kind] >= most { continue }
        let site = g.world.site.as_ref().unwrap();
        let water = Waters::of(&site.laid(t.key).map_or_else(|| site.wet.clone(), |(parts, lo, hi)| Arc::new(Wet::join(parts.iter().map(|p| &p.water), lo, hi))));
                for (along, back, up) in [(0.15, 6.0, 2.0), (0.6, 25.0, 9.0)] {
            let of = |v: f64, off: f64| { let p = if side == 0 { t.spot(1.0, v) } else { t.spot(v, 1.0) }; let q = if side == 0 { t.spot(0.0, v) } else { t.spot(v, 0.0) }; let l = (p[0] - q[0]).hypot(p[1] - q[1]); [0, 1].map(|i| p[i] + (p[i] - q[i]) / l * off) };
            let (a, b) = (of(along, back), of(along + 0.12, 0.0));
            // (one sees into water, and the lowered ground in it)
            if (0..17 * 17).any(|i| water.at(b[0] + f64::from(i % 17 - 8) * 15.0, -b[1] - f64::from(i / 17 - 8) * 15.0).is_some()) { continue }
            let high = |p: [f64; 2]| g.world.ground(p[0], p[1]).unwrap_or(0.0);
            let (eye, at) = ([a[0], high(a) + up, a[1]], [b[0], high(b), b[1]]);
            let c = &mut g.world.camera;
            (c.eye, c.at, c.up, c.fov) = (eye, at, [0.0, 1.0, 0.0], 55.0);
            // (what is as high as the eye is the edge of a wood against the sky, and no crack)
            let below = (f64::from(SIZE[1]) / 2.0 * (1.0 - (eye[1] - at[1]) / (at[0] - eye[0]).hypot(at[2] - eye[2]) / 27.5f64.to_radians().tan())).max(0.0) as usize + 12;
            let shot = |s: &mut Scene, name: &str| { let mut sun = piedmont_view::light::Sun::default(); piedmont_view::draw(&gpu, s, &mut sun, &g.world, None, None, &view, SIZE); dots(&gpu, &canvas, name) };
            let plain = shot(&mut s, "seam.png");
            s.put(&gpu, (u32::MAX, u32::MAX), &under(&g.world, b));
            let with = shot(&mut s, "under.png");
            s.keep(|k| k != (u32::MAX, u32::MAX));
            let skip = below * SIZE[0] as usize;
            looked[kind] += 1;
            let seen = plain.chunks_exact(3).zip(with.chunks_exact(3)).skip(skip).filter(|(a, b)| crack(a, b)).count();
            // (a few dots are leaves that a tree stirs before the sky)
            if seen > 4 { bad.push((seen, t.key, side, kind, b.map(f64::round))); if seen > most_seen { most_seen = seen; println!("{key:?}: {:?}", plain.chunks_exact(3).zip(with.chunks_exact(3)).enumerate().skip(skip).filter(|(_, (a, b))| crack(a, b)).step_by((seen / 8).max(1)).map(|(i, c)| (i % SIZE[0] as usize, i / SIZE[0] as usize, c)).collect::<Vec<_>>()); let d = Path::new(env!("CARGO_TARGET_TMPDIR")); for n in ["seam", "under"] { std::fs::copy(d.join(format!("{n}.png")), d.join(format!("worst-{n}.png"))).unwrap(); } } }
        }
    } }
    bad.sort_by_key(|b| std::cmp::Reverse(b.0));
    println!("borders of two coarse tiles, of a coarse and a fine one, of two fine ones: {looked:?}; pictures with a crack: {}, the worst (dots, tile, side, fine ones, where) {:?}", bad.len(), &bad[..bad.len().min(8)]);
    assert!(looked.iter().sum::<usize>() > 8 && bad.is_empty());
}

/// One who makes a scene anew of a map that is open already, as a page does after its card was lost, and has not moved since.
#[test]
#[ignore = "needs a baked map and a card, or VK_DRIVER_FILES with one of software"]
fn a_second_scene_has_the_far_ground_too() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
    let (site, files): (Site, Place) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.registry.now = piedmont_os::now;
    g.ready(true).unwrap();
    let gpu = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap().0;
    let mut far = || {
        let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
        Dress::new(Box::new(Disk::new(&files, "scene")), 200.0, 1).sync(&gpu, &mut s, g.world.site.as_mut(), true);
        s.holds().iter().find(|h| h.0 == "far").unwrap().1
    };
    let (first, second) = (far(), far());
    assert!(first > 0, "the map has no far ground");
    assert_eq!(first, second, "bytes of far ground in the first scene and in the second");
}
