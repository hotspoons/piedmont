//! What the ground and the streets are made of, worked out at the start and not shipped: four square pictures that
//! repeat. Stone and wear are visuals/pavetex.ts number for number; litter and sward are drawn after the recipes of
//! world/groundcover.ts and flora/turf.ts.
use piedmont_core::Long;
use piedmont_render::{Level, Stuff};

/// mulberry32
struct Dice(u32);
impl Dice {
    fn roll(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        f64::from(t ^ (t >> 14)) / 4_294_967_296.0
    }
}
/// one point in each cell of a square that repeats: where, its tone and its size
fn points(n: usize, seed: u32) -> Vec<[f64; 4]> { let mut r = Dice(seed); (0..n * n).map(|_| [0.1 + 0.8 * r.roll(), 0.1 + 0.8 * r.roll(), r.roll(), r.roll()].map(|v| f64::from(v as f32))).collect() }
fn byte(v: f64) -> u8 { (v.clamp(0.0, 1.0) * 255.0 + 0.5).floor() as u8 }
/// (almost always it is on the square already, and a division takes long)
fn wrap(v: i64, n: usize) -> usize { if (0..n as i64).contains(&v) { v as usize } else { v.rem_euclid(n as i64) as usize } }

/// Half a metre of stone in binder. Red: the tone of each stone; green: how far it stands out of the binder; blue and alpha: how the surface leans.
pub fn stone(size: usize) -> Vec<u8> {
    const CELLS: usize = 54;
    let p = points(CELLS, 7);
    let (mut h, mut t) = (vec![0f32; size * size], vec![0f32; size * size]);
    for y in 0..size { for x in 0..size {
        let (u, v) = (x as f64 / size as f64 * CELLS as f64, y as f64 / size as f64 * CELLS as f64);
        let (cx, cy) = (u.floor() as i64, v.floor() as i64);
        let (mut d1, mut d2, mut id) = (9.0, 9.0, 0);
        for j in -1..=1 { for i in -1..=1 {
            let k = wrap(cy + j, CELLS) * CELLS + wrap(cx + i, CELLS);
            // the larger stones claim more ground
            let d = ((cx + i) as f64 + p[k][0] - u).long((cy + j) as f64 + p[k][1] - v) - p[k][3] * 0.3;
            if d < d1 { (d2, d1, id) = (d1, d, k) } else if d < d2 { d2 = d }
        } }
        let gap = ((d2 - d1 - 0.05) / 0.32).clamp(0.0, 1.0);
        h[y * size + x] = (gap * gap * (3.0 - 2.0 * gap) * if p[id][3] < 0.3 { 0.25 } else { 0.6 + 0.4 * p[id][2] }) as f32;
        t[y * size + x] = p[id][2] as f32;
    } }
    let at = |x: i64, y: i64| f64::from(h[wrap(y, size) * size + wrap(x, size)]);
    (0..size * size).flat_map(|i| {
        let (x, y) = ((i % size) as i64, (i / size) as i64);
        [byte(f64::from(t[i])), byte(f64::from(h[i])), byte(0.5 - (at(x + 1, y) - at(x - 1, y)) * 0.7), byte(0.5 - (at(x, y + 1) - at(x, y - 1)) * 0.7)]
    }).collect()
}
struct Noise(usize, Vec<f32>);
impl Noise {
    fn new(n: usize, seed: u32) -> Self { let mut r = Dice(seed); Noise(n, (0..n * n).map(|_| r.roll() as f32).collect()) }
    fn at(&self, u: f64, v: f64) -> f64 {
        let n = self.0;
        let (x, y) = (u * n as f64, v * n as f64);
        let (x0, y0) = (x.floor(), y.floor());
        let ease = |f: f64| f * f * (3.0 - 2.0 * f);
        let (fx, fy) = (ease(x - x0), ease(y - y0));
        let g = |i: i64, j: i64| f64::from(self.1[wrap(y0 as i64 + j, n) * n + wrap(x0 as i64 + i, n)]);
        (g(0, 0) * (1.0 - fx) + g(1, 0) * fx) * (1.0 - fy) + (g(0, 1) * (1.0 - fx) + g(1, 1) * fx) * fy
    }
}
fn clouds(n: usize, octaves: u32, seed: u32) -> impl Fn(f64, f64) -> f64 {
    let l: Vec<Noise> = (0..octaves).map(|i| Noise::new(n << i, seed + i * 131)).collect();
    move |u, v| { let (mut s, mut a, mut w) = (0.0, 0.5, 0.0); for l in &l { s += l.at(u, v) * a; w += a; a *= 0.5 } s / w }
}
/// Four fields to be read at any scale. Red and green: clouds; blue: how far it is to the next crack; alpha: fine noise.
pub fn wear(size: usize) -> Vec<u8> {
    const SEED: u32 = 23;
    const N: usize = 7;
    let (f1, f2, wx, wy, fine) = (clouds(4, 5, SEED), clouds(8, 4, SEED + 17), clouds(9, 4, SEED + 5), clouds(9, 4, SEED + 6), Noise::new(96, SEED + 9));
    let p = points(N, SEED + 3);
    let spread = |x: f64| (x - 0.5) * 1.9 + 0.5;
    (0..size * size).flat_map(|i| {
        let (u, v) = ((i % size) as f64 / size as f64, (i / size) as f64 / size as f64);
        // bent, so that a crack wanders
        let (cu, cv) = ((u + (wx(u, v) - 0.5) * 0.09) * N as f64, (v + (wy(u, v) - 0.5) * 0.09) * N as f64);
        let (gx, gy) = (cu.floor() as i64, cv.floor() as i64);
        let to = |i: i64, j: i64| { let q = p[wrap(gy + j, N) * N + wrap(gx + i, N)]; [(gx + i) as f64 + q[0] - cu, (gy + j) as f64 + q[1] - cv] };
        let mut b = [0.0; 2];
        let mut bd = 9.0;
        for j in -1..=1 { for i in -1..=1 { let q = to(i, j); let d = q[0] * q[0] + q[1] * q[1]; if d < bd { (bd, b) = (d, q) } } }
        let mut wall = 9f64;
        for j in -2..=2 { for i in -2..=2 {
            let q = to(i, j);
            let (ex, ey) = (q[0] - b[0], q[1] - b[1]);
            let l = ex.long(ey);
            if l >= 1e-5 { wall = wall.min(((b[0] + q[0]) * 0.5 * ex + (b[1] + q[1]) * 0.5 * ey) / l) }
        } }
        [byte(spread(f1(u, v))), byte(spread(f2(u, v))), byte(wall * 4.0), byte(fine.at(u, v))]
    }).collect()
}
/// dots to be painted over one another, round the edges to the other side
struct Sheet { n: usize, px: Vec<[f32; 3]> }
impl Sheet {
    fn new(n: usize, c: [f32; 3]) -> Self { Sheet { n, px: vec![c; n * n] } }
    /// paints where `of` says how much, 0 to 1, by the way from the middle; `reach`: no further than this
    fn put(&mut self, x: f64, y: f64, reach: f64, c: [f32; 3], of: impl Fn(f64, f64) -> f64) {
        for j in (y - reach).floor() as i64..=(y + reach).ceil() as i64 { for i in (x - reach).floor() as i64..=(x + reach).ceil() as i64 {
            let a = of(i as f64 + 0.5 - x, j as f64 + 0.5 - y).clamp(0.0, 1.0) as f32;
            if a > 0.0 { let p = &mut self.px[wrap(j, self.n) * self.n + wrap(i, self.n)]; for k in 0..3 { p[k] += (c[k] - p[k]) * a } }
        } }
    }
    fn rgba(self, mut grain: impl FnMut() -> f32) -> Vec<u8> { self.px.iter().flat_map(|p| { let g = grain(); [p[0] + g, p[1] + g, p[2] + g * 0.7, 255.0].map(|v| v.clamp(0.0, 255.0) as u8) }).collect() }
}
/// The floor of a wood: what has rotted, needles, leaves of every size lying over one another, each with its rib and its bent half, twigs, and grain. sRGB; 2.4 m of it at the shader's scale.
pub fn litter(size: usize) -> Vec<u8> {
    let (mut s, mut r, k) = (Sheet::new(size, [50.0, 40.0, 30.0]), Dice(20_260_921), size as f64 / 1024.0);
    let n = size as f64;
    for _ in 0..1100 {
        let (rad, c) = ((6.0 + r.roll() * 46.0) * k, [34.0 + r.roll() * 34.0, 27.0 + r.roll() * 26.0, 19.0 + r.roll() * 18.0].map(|v| v as f32));
        s.put(r.roll() * n, r.roll() * n, rad, c, |x, y| 0.5 * (rad - x.long(y)));
    }
    let line = |s: &mut Sheet, r: &mut Dice, long: [f64; 2], wide: [f64; 2], c: [f64; 3], cover: f64| {
        let (x, y, a, l, w, t) = (r.roll() * n, r.roll() * n, r.roll() * std::f64::consts::PI, (long[0] + r.roll().powi(2) * long[1]) * k, (wide[0] + r.roll() * wide[1]) * k, 0.75 + 0.5 * r.roll());
        // (nothing that grew is straight)
        let bend = (r.roll() - 0.5) * 0.5 / l;
        let (sn, cs) = a.sin_cos();
        s.put(x, y, l, c.map(|v| (v * t) as f32), |x, y| { let (u, v) = (x * cs + y * sn, y * cs - x * sn); if u.abs() > l { 0.0 } else { cover * (w * (1.0 - 0.5 * (u / l).max(0.0)) + 0.5 - (v - bend * u * u).abs()) } });
    };
    for _ in 0..2600 { line(&mut s, &mut r, [7.0, 14.0], [0.2, 0.5], [104.0, 76.0, 46.0], 0.6) }
    // what lies on top is newer: the first are the colour of the ground, the last still have some of their own
    const OLD: [[f64; 3]; 3] = [[70.0, 53.0, 38.0], [60.0, 49.0, 38.0], [82.0, 66.0, 48.0]];
    const TONES: [[f64; 3]; 7] = [[112.0, 78.0, 46.0], [100.0, 66.0, 38.0], [126.0, 94.0, 60.0], [130.0, 104.0, 72.0], [92.0, 74.0, 50.0], [108.0, 60.0, 36.0], [110.0, 96.0, 77.0]];
    const MANY: usize = 7200;
    for i in 0..MANY {
        let (x, y, a, new) = (r.roll() * n, r.roll() * n, r.roll() * std::f64::consts::TAU, i as f64 / MANY as f64);
        // (many scraps, and now and then one as long as a hand)
        let w = (4.5 + 14.0 * r.roll().powi(3) + 7.5 * r.roll()) * k;
        let h = w * (0.34 + r.roll() * 0.3);
        let (old, t) = (OLD[(r.roll() * 3.0) as usize], TONES[(r.roll() * 7.0) as usize]);
        let (mixed, shade, cover) = ((new * 1.3 - 0.3 + (r.roll() - 0.5) * 0.5).clamp(0.0, 1.0), 0.74 + r.roll() * 0.42, 0.8 + r.roll() * 0.2);
        let c = [0, 1, 2].map(|i| (old[i] + (t[i] - old[i]) * mixed) * shade);
        let (sn, cs) = a.sin_cos();
        // two in five have lobes, as oak and maple have; the rest are pointed at both ends
        let (lobes, bend, curl) = ([0.0, 4.5, 0.0, 3.5, 0.0][i % 5], (r.roll() - 0.5) * 0.35, (r.roll() - 0.5) * 0.5);
        let of = |x: f64, y: f64| {
            let u = (x * cs + y * sn) / w;
            if u.abs() >= 1.0 { return (0.0, 0.0) }
            let v = (y * cs - x * sn) / h - bend * (1.0 - u * u) * 2.0;
            let edge = (1.0 - u * u) * (1.0 - 0.25 * u) * if lobes > 0.0 { 0.72 + 0.42 * (u * lobes * std::f64::consts::TAU * 0.5).cos() } else { 1.0 };
            ((edge - v.abs()) * h, v)
        };
        // its shadow, then one half in the light and one out of it, and its rib
        s.put(x + 1.6 * k, y + 2.0 * k, w * 1.1, [24.0, 19.0, 14.0], |x, y| 0.5 * of(x, y).0.min(1.0));
        for (side, light) in [(-1.0, 1.0 + curl * 0.5), (1.0, 1.0 - curl * 0.5)] {
            s.put(x, y, w * 1.1, c.map(|v| (v * light).min(255.0) as f32), |x, y| { let (d, v) = of(x, y); if v * side < 0.0 { 0.0 } else { cover * d } });
        }
        if w > 9.0 * k { s.put(x, y, w, c.map(|v| (v * 0.72) as f32), |x, y| { let (d, v) = of(x, y); if d <= 0.0 { 0.0 } else { 0.6 * (0.9 * k - v.abs() * h) } }) }
    }
    for _ in 0..230 { line(&mut s, &mut r, [8.0, 60.0], [0.5, 1.6], [62.0, 50.0, 38.0], 0.9) }
    s.rgba(|| ((r.roll() - 0.5) * 14.0) as f32)
}
/// metres of `sward`
pub const SWARD_M: f64 = 2.4;
/// Grass from above. Red: how far up its blade; green: the blade's own number; blue: how high it is over the soil, which is 0.
pub fn sward(size: usize) -> Vec<u8> {
    let (mut s, mut r) = (Sheet::new(size, [0.0, 128.0, 0.0]), Dice(7));
    let px = size as f64 / SWARD_M;
    let n = (SWARD_M * SWARD_M * 3400.0) as usize;
    for i in 0..n {
        // the lowest first: a tall one lies over the rest
        let (high, x, y, a) = (0.25 + 0.75 * i as f64 / n as f64, r.roll() * size as f64, r.roll() * size as f64, r.roll() * std::f64::consts::TAU);
        let l = (0.035 + 0.075 * r.roll()) * px;
        let (bend, own, w) = ((r.roll() - 0.5) * l * 0.7, (r.roll() * 255.0) as f32, (0.0045 + 0.004 * r.roll()) * px);
        let (sn, cs) = a.sin_cos();
        let at = |t: f64| { let q = 2.0 * t * (1.0 - t) * bend; [cs * l * t - sn * q, sn * l * t + cs * q] };
        for k in 0..3 {
            let (t0, t1) = (f64::from(k) / 3.0, f64::from(k + 1) / 3.0);
            let (p, q, t) = (at(t0), at(t1 + 0.03), (t0 + t1) / 2.0);
            let (mid, d) = ([(p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0], [q[0] - p[0], q[1] - p[1]]);
            let (len, half) = (d[0].long(d[1]), (w * (1.1 - 0.7 * t)).max(0.8) / 2.0);
            let c = [255.0 * t, f64::from(own), 255.0 * high * (0.45 + 0.55 * t)].map(|v| v as f32);
            s.put(x + mid[0], y + mid[1], len / 2.0 + 1.0, c, |x, y| if (x * d[0] + y * d[1]).abs() > len * len / 2.0 { 0.0 } else { half + 0.5 - ((y * d[0] - x * d[1]) / len).abs() });
        }
    }
    s.rgba(|| 0.0)
}
/// a square picture and its smaller copies
fn levels(size: usize, rgba: Vec<u8>) -> Vec<Level> { crate::dress::levels(image::RgbaImage::from_raw(size as u32, size as u32, rgba).expect("four bytes a dot")) }
/// what each takes, for whoever waits for it
#[cfg(test)]
#[test]
#[ignore = "says how long"]
fn how_long() { let t = std::time::Instant::now(); let lap = |w: &str, _: Vec<Level>| println!("{w} {:?}", t.elapsed()); lap("stone", levels(512, stone(512))); lap("wear", levels(512, wear(512))); lap("litter", levels(1024, litter(1024))); lap("sward", levels(1024, sward(1024))); crate::figures::shapes(); println!("shapes {:?}", t.elapsed()) }
/// all four: about a fifth of a second of work
pub fn stuff() -> Stuff { Stuff { stars: crate::night::stars(), stone: levels(512, stone(512)), wear: levels(512, wear(512)), litter: levels(1024, litter(1024)), sward: levels(1024, sward(1024)), letters: crate::signs::sheet(), shapes: crate::figures::shapes().clone() } }

#[cfg(test)]
mod tests {
    /// `node tools/stuff-fixtures.mjs` writes what the web game's own files paint
    #[test]
    fn the_same_stone_and_wear_as_the_page() {
        for l in include_str!("../tests/fixtures/stuff.txt").lines() {
            let mut w = l.split(' ');
            let (name, d) = match w.next().unwrap() { "stone" => ("stone", super::stone(512)), _ => ("wear", super::wear(512)) };
            let off = w.enumerate().map(|(i, v)| (i32::from(d[i * 1301 % d.len()]) - v.parse::<i32>().unwrap()).abs()).max().unwrap();
            assert!(off <= 1, "{name} is {off} off");
        }
    }
}
