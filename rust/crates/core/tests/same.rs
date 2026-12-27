//! The Rust against what the TypeScript answered (`node rust/tools/fixtures.mjs`), bit for bit; and the faster
//! ways against the ports.
use piedmont_core::{drivers::{Drivers, StepOpts, Walker}, geo, jsmath::{self, Rng}, net::Network, noise::{self, Way}, terrain};
use wide::{f32x4, f64x2};

const EXPECTED: &str = include_str!("fixtures/expected.txt");
const TOWN: &str = include_str!("fixtures/town.txt");
fn expected(what: &str) -> &'static str { EXPECTED.lines().find_map(|l| l.strip_prefix(what)?.strip_prefix(' ')).unwrap() }

/// `Sum` in twin.ts
struct Sum(u32);
impl Sum {
    fn new() -> Self { Sum(0x811c9dc5) }
    fn add(&mut self, w: u32) { self.0 = (self.0 ^ w).wrapping_mul(0x9e3779b1); self.0 ^= self.0 >> 15 }
    fn hex(&self) -> String { format!("{:08x}", self.0) }
    fn floats(v: &[f32]) -> String { let mut s = Sum::new(); v.iter().for_each(|v| s.add(v.to_bits())); s.hex() }
    fn bytes(v: &[u8]) -> String { let mut s = Sum::new(); v.chunks_exact(4).for_each(|v| s.add(u32::from_le_bytes(v.try_into().unwrap()))); s.hex() }
}

#[test]
fn noise_is_the_same() {
    assert_eq!(Sum::bytes(&noise::detail_noise(noise::DETAIL_N)), expected("detail"));
    let (field, levels) = noise::cloud_field(noise::FIELD_N, noise::FIELD_M);
    assert_eq!(Sum::floats(&field), expected("field"));
    assert_eq!(Sum::floats(&levels), expected("levels"));
    for way in [Way::Port, Way::Row64, Way::Simd64] { assert_eq!(Sum::bytes(&noise::shape_noise(noise::SHAPE_N, way)), expected("shape"), "{way:?}") }
}

#[test]
fn noise_in_floats_is_a_byte_out_at_most() {
    let whole = noise::shape_noise(noise::SHAPE_N, Way::Port);
    for way in [Way::Row32, Way::Simd32] {
        let v = noise::shape_noise(noise::SHAPE_N, way);
        let off = whole.iter().zip(&v).filter(|(a, b)| a != b).count();
        assert!(whole.iter().zip(&v).all(|(a, b)| a.abs_diff(*b) <= 1), "{way:?}");
        assert!(off * 1000 < whole.len(), "{way:?}: {off} of {} differ", whole.len());
    }
}

fn patch() -> (terrain::Raster, geo::TileFrame) {
    let mut r = Rng::new(9);
    let data = (0..80 * 64).map(|_| (20.0 + r.next() * 60.0) as f32).collect();
    (terrain::Raster { w: 80, h: 64, data }, geo::TileFrame { bounds: geo::tile_bounds(14, 9398, 4637), anchor: geo::Anchor::new(-76.683, 39.004, 0.0) })
}
#[test]
fn a_tile_is_the_same() {
    let (f, at) = patch();
    for stride in [1, 3] {
        let g = terrain::grid(&f, &at, stride);
        let mut idx = Sum::new();
        g.idx.iter().for_each(|&i| idx.add(i));
        assert_eq!([Sum::floats(&g.pos), Sum::floats(&g.uv), idx.hex(), Sum::floats(&g.norm)].join(" "), expected(&format!("grid{stride}")));
    }
}
#[test]
fn a_tile_in_lanes_is_within_a_millimetre() {
    let (f, at) = patch();
    for stride in [1, 3, 7] {
        let a = terrain::grid(&f, &at, stride);
        for b in [terrain::grid_lanes::<f64, f32>(&f, &at, stride), terrain::grid_lanes::<f64x2, f32x4>(&f, &at, stride)] {
            assert!(a.idx == b.idx && a.uv.len() == b.uv.len() && a.pos.len() == b.pos.len());
            let most = |a: &[f32], b: &[f32]| a.iter().zip(b).fold(0f32, |m, (a, b)| m.max((a - b).abs()));
            assert!(most(&a.pos, &b.pos) < 1e-3, "{}", most(&a.pos, &b.pos));
            assert!(most(&a.uv, &b.uv) < 1e-6);
            // (these heights are 60 m cliffs from pixel to pixel: ordinary ground is closer)
            assert!(most(&a.norm, &b.norm) < 1e-3, "{}", most(&a.norm, &b.norm));
        }
    }
}

fn people(t: f64) -> Vec<Walker> {
    (0..24).map(|i| {
        let (f, still) = (f64::from(i), i % 3 == 0 && t % 40.0 < 20.0);
        let u = if still { if i % 2 == 1 { 1.2 } else { -1.9 } } else { ((t * 1.3 + f * 5.0) % 40.0) - 20.0 };
        let v = if still { 0.0 } else { 1.3 };
        let (x, y) = (((f * 7.0) % 6.0) * 170.0 + 80.0, ((f * 5.0) % 6.0) * 170.0 + u);
        if i % 2 == 1 { Walker { x, y, vx: 0.0, vy: v } } else { Walker { x: y, y: x, vx: v, vy: 0.0 } }
    }).collect()
}
fn town(seed: u32, n: usize, dressed: bool) -> Drivers {
    let mut d = Drivers::new(Network::read(TOWN).unwrap(), Rng::new(seed));
    if dressed { for r in 0..2 {
        let out = if r == 0 { 3.4 } else { 6.8 };
        d.parked[r] = (0..(d.net.roads[r].length / 23.0) as usize).map(|i| (12.0 + i as f64 * 23.0, if i % 3 != 0 { out } else { -out })).collect();
    } }
    d.scatter(n);
    d
}
#[test]
fn every_car_is_where_it_was_for_three_minutes() {
    for l in EXPECTED.lines().filter_map(|l| l.strip_prefix("traffic ")) {
        let f: Vec<&str> = l.split(' ').collect();
        let dressed = f[2] == "1";
        let mut d = town(f[0].parse().unwrap(), f[1].parse().unwrap(), dressed);
        let (mut s, mut t) = (Sum::new(), 0.0);
        for _ in 0..30 * 180 {
            let mut p = if dressed { people(t) } else { vec![] };
            if dressed && t % 40.0 < 25.0 {
                // somebody who walks along at every ninth car's door
                p.extend(d.cars.iter().step_by(9).map(|c| Walker { x: c.x - jsmath::sin(c.yaw) * 1.55, y: c.y + jsmath::cos(c.yaw) * 1.55, vx: 0.0, vy: 0.0 }));
            }
            d.step(1.0 / 30.0, &StepOpts { people: &p, ..StepOpts::default() });
            t += 1.0 / 30.0;
            for c in &d.cars {
                for v in [c.x, c.y, c.yaw, c.v, c.s, c.road as f64, f64::from(c.lane), f64::from(u8::from(c.out))] { let b = v.to_bits(); s.add(b as u32); s.add((b >> 32) as u32) }
            }
        }
        assert_eq!(s.hex(), f[3], "seed {} with {} cars", f[0], f[1]);
        assert!(d.cars.iter().any(|c| c.v > 5.0), "nobody moves");
    }
}

#[test]
fn a_pack_that_is_cut_short_is_refused() {
    let mut p = 60u32.to_le_bytes().to_vec();
    p.extend(br#"{"rev": 1, "files": {"dem.png": [0, 5], "chm.png": [5, 9]}} "#);
    p.extend(b"HELLOthere");
    assert_eq!(piedmont_core::pack::file(&p, "dem.png"), Some(&b"HELLO"[..]));
    assert_eq!(piedmont_core::pack::file(&p, "chm.png"), None);
    assert_eq!(piedmont_core::pack::file(&p[..20], "dem.png"), None);
    assert_eq!(piedmont_core::pack::file(&p, "naip.jpg"), None);
    assert!(terrain::heights(b"no picture", 0.0, 1.0).is_err());
}
#[test]
fn javascripts_rounding() {
    assert_eq!([2.5, -2.5, -0.4, 0.49999999999999994].map(jsmath::round), [3.0, -2.0, 0.0, 0.0]);
}
