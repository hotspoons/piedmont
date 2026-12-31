//! piedmont-native draw <site>/web <network.txt> <out.png> [ex,ey,ez,lx,ly,lz] : the map and its traffic, without a browser
//! piedmont-native bench <site>/web <network.txt> : the core on one thread and on many, with SIMD and without
//! (<network.txt> is what rust/tools/network.mjs writes)
mod draw;
mod map;

use map::{Lanes, Map, Tile};
use piedmont_core::{drivers::StepOpts, hooks::Alone, net::Network, noise::{Shape, Way}, traffic::Traffic};
use rayon::prelude::*;
use std::{path::Path, time::Instant};

fn matrices(t: &Traffic, tiles: &[Tile]) -> Vec<f32> {
    t.d.cars.iter().filter(|c| !c.out).flat_map(|c| {
        let (s, o) = c.yaw.sin_cos();
        let h = tiles.iter().find_map(|t| t.ground(c.x, -c.y)).unwrap_or(0.0);
        [o as f32, 0.0, -s as f32, 0.0, 0.0, 1.0, 0.0, 0.0, s as f32, 0.0, o as f32, 0.0, c.x as f32, h, -c.y as f32, 1.0]
    }).collect()
}
fn time(name: &str, n: usize, mut f: impl FnMut()) -> f64 {
    f();
    let mut a: Vec<f64> = (0..n).map(|_| { let from = Instant::now(); f(); from.elapsed().as_secs_f64() * 1000.0 }).collect();
    a.sort_by(f64::total_cmp);
    println!("{name:<44} {:8.2} ({:.2} to {:.2})", a[n / 2], a[0], a[n - 1]);
    a[n / 2]
}
fn on<T: Send>(threads: usize, f: impl FnOnce() -> T + Send) -> T { rayon::ThreadPoolBuilder::new().num_threads(threads).build().unwrap().install(f) }
fn noise(way: Way) {
    let (s, n) = (Shape::new(128), 128 * 128);
    let (mut a, mut b) = (vec![0f32; 128 * n], vec![0f32; 128 * n]);
    a.par_chunks_mut(2 * n).zip(b.par_chunks_mut(2 * n)).enumerate().for_each(|(i, (a, b))| s.slab(way, i * 2, i * 2 + 2, a, b));
    std::hint::black_box(Shape::finish(&a, &b));
}

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let [what, web, network, more @ ..] = &a[..] else { eprintln!("see the head of crates/native/src/main.rs"); std::process::exit(2) };
    let map = Map::open(Path::new(web)).expect("a map");
    let text = std::fs::read_to_string(network).expect("the network's text");
    let traffic = |n| Traffic::new(Network::read(&text).unwrap(), 7, n);
    if what == "bench" {
        let cores = std::thread::available_parallelism().map_or(1, usize::from);
        println!("{} {}, {cores} cores; ms, the middle of so many goes (the fastest to the slowest)", std::env::consts::OS, std::env::consts::ARCH);
        for (name, way) in [("noise 128³, line by line", Way::Port), ("noise 128³, by rows", Way::Row64), ("noise 128³, SIMD, 2 doubles", Way::Simd64), ("noise 128³, by rows of floats", Way::Row32), ("noise 128³, SIMD, 4 floats", Way::Simd32)] {
            for t in [1, 2, 4, 8, 16] { if t == 1 || matches!(way, Way::Simd64 | Way::Simd32) { on(t, || time(&format!("{name}, {t} thread(s)"), 7, || noise(way))); } }
        }
        println!("-- {} map tiles, pack to heights and mesh", map.list.len());
        for (name, way) in [("line by line", Lanes::Port), ("in lanes without SIMD", Lanes::Scalar), ("SIMD", Lanes::Simd)] {
            for t in [1, 4, 8, 16] { if t == 1 || way == Lanes::Simd { on(t, || time(&format!("tiles, {name}, {t} thread(s)"), 5, || { std::hint::black_box(map.tiles(way)); })); } }
        }
        println!("-- 2000 cars, 40 steps");
        let mut t = traffic(2000);
        time("traffic", 9, || for _ in 0..40 { t.step(1.0 / 30.0, &StepOpts::default(), &mut Alone) });
        return;
    }
    let from = Instant::now();
    let tiles = map.tiles(Lanes::Simd);
    println!("{} tiles decoded and meshed on {} threads in {:.0} ms", tiles.len(), rayon::current_num_threads(), from.elapsed().as_secs_f64() * 1000.0);
    let mut t = traffic(2000);
    for _ in 0..900 { t.step(1.0 / 30.0, &StepOpts::default(), &mut Alone) }
    let v: Vec<f32> = more.get(1).map_or(vec![-1500.0, 900.0, 2600.0, 200.0, 0.0, -400.0], |s| s.split(',').map(|v| v.parse().expect("six numbers")).collect());
    let view = draw::View { eye: [v[0], v[1], v[2]], look: [v[3], v[4], v[5]], size: [1600, 900] };
    draw::draw(&map, &tiles, &matrices(&t, &tiles), &view, Path::new(more.first().expect("a file for the picture"))).unwrap();
}
