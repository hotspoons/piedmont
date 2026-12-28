//! The clouds' noise: `apps/game/src/weather/noise.ts`.
//!
//! `Way` picks how the 128³ block is made. `Port` is the TypeScript, line by line. The others go along a row of
//! voxels at a time: all the voxels of a row that stand in one cell have the same twenty-seven neighbours, so
//! what does not change along the row is worked out once and the rest is done in lanes. `Row64` and `Simd64` do
//! the same sums in the same order as the port and give the same bytes; `Row32` and `Simd32` use half the
//! precision, and a byte may be one out.
use core::future::Future;
use crate::jsmath::{cos, hypot, pow, round, sin};
use crate::lanes::{Lanes, Num};
use wide::{f32x4, f64x2};

pub const SHAPE_N: usize = 128;
pub const DETAIL_N: usize = 32;
pub const FIELD_N: usize = 512;
pub const FIELD_M: f64 = 48_000.0;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Way { Port, Row64, Simd64, Row32, Simd32 }
impl Way {
    pub const ALL: [Way; 5] = [Way::Port, Way::Row64, Way::Simd64, Way::Row32, Way::Simd32];
}

fn hash(x: i32, y: i32, z: i32, s: i32) -> f64 {
    let mut h = (x.wrapping_mul(0x27d4eb2d) ^ y.wrapping_mul(0x165667b1) ^ z.wrapping_mul(0x9e3779b1_u32 as i32) ^ (s + 1).wrapping_mul(0x85ebca6b_u32 as i32)) as u32;
    h = (h ^ (h >> 15)).wrapping_mul(0x2c1b3c6d);
    h = (h ^ (h >> 12)).wrapping_mul(0x297a2d39);
    f64::from(h ^ (h >> 15)) / 4294967296.0
}

/// one random point a cell
pub struct Points { cells: usize, p: Vec<f32> }
impl Points {
    pub fn new(cells: usize, seed: i32) -> Self {
        let mut p = Vec::with_capacity(cells.pow(3) * 3);
        let c = cells as i32;
        for z in 0..c { for y in 0..c { for x in 0..c {
            p.push((f64::from(x) + hash(x, y, z, seed)) as f32);
            p.push((f64::from(y) + hash(x, y, z, seed + 1)) as f32);
            p.push((f64::from(z) + hash(x, y, z, seed + 2)) as f32);
        } } }
        Points { cells, p }
    }
}

fn worley(q: &Points, x: f64, y: f64, z: f64) -> f64 {
    let (cells, c) = (q.cells as i32, q.cells as f64);
    let (x, y, z) = (x * c, y * c, z * c);
    let (ix, iy, iz) = (x.floor() as i32, y.floor() as i32, z.floor() as i32);
    let mut best = 1.0;
    for k in -1..=1 { for j in -1..=1 { for i in -1..=1 {
        let (cx, cy, cz) = (ix + i, iy + j, iz + k);
        let (wx, wy, wz) = ((cx + cells) % cells, (cy + cells) % cells, (cz + cells) % cells);
        let o = (((wz * cells + wy) * cells + wx) * 3) as usize;
        let dx = f64::from(q.p[o]) + f64::from(cx) - f64::from(wx) - x;
        let dy = f64::from(q.p[o + 1]) + f64::from(cy) - f64::from(wy) - y;
        let dz = f64::from(q.p[o + 2]) + f64::from(cz) - f64::from(wz) - z;
        let d = dx * dx + dy * dy + dz * dz;
        if d < best { best = d }
    } } }
    1.0 - best.sqrt()
}

fn fade(t: f64) -> f64 { t * t * t * (t * (t * 6.0 - 15.0) + 10.0) }

fn value(cells: i32, seed: i32, x: f64, y: f64, z: f64) -> f64 {
    let c = f64::from(cells);
    let (x, y, z) = (x * c, y * c, z * c);
    let (ix, iy, iz) = (x.floor(), y.floor(), z.floor());
    let (u, v, w) = (fade(x - ix), fade(y - iy), fade(z - iz));
    let (ix, iy, iz) = (ix as i32, iy as i32, iz as i32);
    let (x0, x1, y0, y1, z0, z1) = (ix % cells, (ix + 1) % cells, iy % cells, (iy + 1) % cells, iz % cells, (iz + 1) % cells);
    let row = |yy, zz| { let a = hash(x0, yy, zz, seed); a + (hash(x1, yy, zz, seed) - a) * u };
    let face = |zz| { let a = row(y0, zz); a + (row(y1, zz) - a) * v };
    let a = face(z0);
    a + (face(z1) - a) * w
}

/// as bytes, all but the outer three in a hundred stretched over 0 to 1
fn bytes(v: &[f32]) -> Vec<u8> { crate::at_once(bytes_slowly(v, &|| core::future::ready(()))) }
async fn bytes_slowly<R: Future<Output = ()>>(v: &[f32], rest: &impl Fn() -> R) -> Vec<u8> {
    let mut some: Vec<f32> = (0..4096).map(|i| v[(((f64::from(i) + 0.5) / 4096.0) * v.len() as f64) as usize]).collect();
    some.sort_by(f32::total_cmp);
    let (lo, hi) = (f64::from(some[123]), f64::from(some[3972]));
    let span = if hi - lo == 0.0 { 1.0 } else { hi - lo };
    let mut out = Vec::with_capacity(v.len());
    for v in v.chunks(32_768) { out.extend(v.iter().map(|&v| round((255.0 * (f64::from(v) - lo)) / span).clamp(0.0, 255.0) as u8)); rest().await }
    out
}

// ---- a row at a time

/// where the voxels of a row stand among so many cells, and which run of them stands in which
struct Along<E> { at: Vec<E>, ease: Vec<E>, runs: Vec<(usize, usize, usize)> }
impl<E: Num> Along<E> {
    fn new(n: usize, cells: usize) -> Self {
        let (mut at, mut ease, mut runs) = (vec![E::default(); n + 4], vec![E::default(); n + 4], Vec::<(usize, usize, usize)>::new());
        for x in 0..n {
            let p = ((x as f64 + 0.5) / n as f64) * cells as f64;
            let c = p.floor();
            at[x] = E::of(p);
            ease[x] = E::of(fade(p - c));
            match runs.last_mut() { Some(r) if r.0 == c as usize => r.2 = x + 1, _ => runs.push((c as usize, x, x + 1)) }
        }
        Along { at, ease, runs }
    }
}

struct WorleyRow<E> { along: Along<E>, near: Vec<[E; 3]> }
impl<E: Num> WorleyRow<E> {
    fn new(n: usize, cells: usize) -> Self { WorleyRow { along: Along::new(n, cells), near: vec![[E::default(); 3]; (cells + 2) * 9] } }
    /// `out` is as long as the row and three more
    #[inline(always)]
    fn go<L: Lanes<E = E>>(&mut self, q: &Points, y: f64, z: f64, out: &mut [E]) {
        let (cells, c) = (q.cells as i32, q.cells as f64);
        let (y, z) = (y * c, z * c);
        let (iy, iz) = (y.floor() as i32, z.floor() as i32);
        for cx in -1..=cells { for k in 0..3 { for j in 0..3 {
            let (cy, cz) = (iy + j - 1, iz + k - 1);
            let (wx, wy, wz) = ((cx + cells) % cells, (cy + cells) % cells, (cz + cells) % cells);
            let o = (((wz * cells + wy) * cells + wx) * 3) as usize;
            let dy = f64::from(q.p[o + 1]) + f64::from(cy) - f64::from(wy) - y;
            let dz = f64::from(q.p[o + 2]) + f64::from(cz) - f64::from(wz) - z;
            self.near[((cx + 1) * 9 + k * 3 + j) as usize] = [E::of(f64::from(q.p[o]) + f64::from(cx) - f64::from(wx)), E::of(dy * dy), E::of(dz * dz)];
        } } }
        let one = L::splat(E::of(1.0));
        for &(cell, from, to) in &self.along.runs {
            let near: &[[E; 3]; 27] = self.near[cell * 9..cell * 9 + 27].try_into().unwrap();
            let mut x = from;
            while x < to {
                let at = L::load(&self.along.at[x..]);
                let mut best = one;
                for p in near {
                    let d = L::splat(p[0]) - at;
                    best = best.least(d * d + L::splat(p[1]) + L::splat(p[2]));
                }
                // what runs over the end of the run is written again by the next
                (one - best.root()).store(&mut out[x..]);
                x += L::N;
            }
        }
    }
}

struct ValueRow<E> { cells: i32, seed: i32, along: Along<E>, corner: Vec<[f64; 4]>, of: Option<(i32, i32)> }
impl<E: Num> ValueRow<E> {
    fn new(n: usize, cells: i32, seed: i32) -> Self { ValueRow { cells, seed, along: Along::new(n, cells as usize), corner: vec![[0.0; 4]; cells as usize], of: None } }
    #[inline(always)]
    fn go<L: Lanes<E = E>>(&mut self, y: f64, z: f64, out: &mut [E]) {
        let (n, c, s) = (self.cells, f64::from(self.cells), self.seed);
        let (y, z) = (y * c, z * c);
        let (iy, iz) = (y.floor() as i32, z.floor() as i32);
        if self.of != Some((iy, iz)) {
            self.of = Some((iy, iz));
            let (y0, y1, z0, z1) = (iy % n, (iy + 1) % n, iz % n, (iz + 1) % n);
            for x in 0..n { self.corner[x as usize] = [hash(x, y0, z0, s), hash(x, y1, z0, s), hash(x, y0, z1, s), hash(x, y1, z1, s)] }
        }
        let (v, w) = (L::splat(E::of(fade(y - f64::from(iy)))), L::splat(E::of(fade(z - f64::from(iz)))));
        for &(cell, from, to) in &self.along.runs {
            let (a, b) = (self.corner[cell], self.corner[(cell + 1) % n as usize]);
            let lo: [L; 4] = core::array::from_fn(|i| L::splat(E::of(a[i])));
            let up: [L; 4] = core::array::from_fn(|i| L::splat(E::of(b[i] - a[i])));
            let mut x = from;
            while x < to {
                let u = L::load(&self.along.ease[x..]);
                let row = |i: usize| lo[i] + up[i] * u;
                let (p, q) = (row(0), row(2));
                let f = p + (row(1) - p) * v;
                let g = q + (row(3) - q) * v;
                (f + (g - f) * w).store(&mut out[x..]);
                x += L::N;
            }
        }
    }
}

/// what every slab of the big block needs
pub struct Shape { pub n: usize, a: Points, b: Points, c: Points }
impl Shape {
    pub fn new(n: usize) -> Self { Shape { n, a: Points::new(7, 11), b: Points::new(15, 23), c: Points::new(31, 37) } }

    /// layers `from..to` of the block, unscaled, into slices that hold just those: any thread may do any slab
    pub fn slab(&self, way: Way, from: usize, to: usize, lumps: &mut [f32], rags: &mut [f32]) {
        match way {
            Way::Port => self.port(from, to, lumps, rags),
            Way::Row64 => self.rows::<f64>(from, to, lumps, rags),
            Way::Simd64 => self.rows::<f64x2>(from, to, lumps, rags),
            Way::Row32 => self.rows::<f32>(from, to, lumps, rags),
            Way::Simd32 => self.rows::<f32x4>(from, to, lumps, rags),
        }
    }

    fn port(&self, from: usize, to: usize, v: &mut [f32], rags: &mut [f32]) {
        let n = self.n;
        let mut o = 0;
        for z in from..to { for y in 0..n { for x in 0..n {
            let (x, y, z) = ((x as f64 + 0.5) / n as f64, (y as f64 + 0.5) / n as f64, (z as f64 + 0.5) / n as f64);
            let lumps = 0.5 * worley(&self.a, x, y, z) + 0.3 * worley(&self.b, x, y, z) + 0.2 * worley(&self.c, x, y, z);
            v[o] = (lumps + 0.2 * value(4, 5, x, y, z) + 0.12 * value(9, 7, x, y, z)) as f32;
            rags[o] = (0.4 * value(5, 41, x, y, z) + 0.26 * value(10, 42, x, y, z) + 0.17 * value(20, 43, x, y, z) + 0.1 * value(39, 44, x, y, z) + 0.07 * value(63, 45, x, y, z)) as f32;
            o += 1;
        } } }
    }

    fn rows<L: Lanes>(&self, from: usize, to: usize, lumps: &mut [f32], rags: &mut [f32]) {
        let n = self.n;
        let mut w = [(&self.a, 7), (&self.b, 15), (&self.c, 31)].map(|(p, c)| (p, WorleyRow::<L::E>::new(n, c)));
        let mut v = [(4, 5), (9, 7), (5, 41), (10, 42), (20, 43), (39, 44), (63, 45)].map(|(c, s)| ValueRow::<L::E>::new(n, c, s));
        let mut t = vec![vec![L::E::default(); n + 4]; 10];
        for (row, (lumps, rags)) in lumps.chunks_exact_mut(n).zip(rags.chunks_exact_mut(n)).take((to - from) * n).enumerate() {
            let (y, z) = (((row % n) as f64 + 0.5) / n as f64, ((from + row / n) as f64 + 0.5) / n as f64);
            for (i, (p, w)) in w.iter_mut().enumerate() { w.go::<L>(p, y, z, &mut t[i]) }
            for (i, v) in v.iter_mut().enumerate() { v.go::<L>(y, z, &mut t[3 + i]) }
            mix::<L>(&t[..5], [0.5, 0.3, 0.2, 0.2, 0.12], lumps);
            mix::<L>(&t[5..], [0.4, 0.26, 0.17, 0.1, 0.07], rags);
        }
    }

    /// the two numbers a voxel, scaled to bytes, side by side
    pub fn finish(lumps: &[f32], rags: &[f32]) -> Vec<u8> { crate::at_once(Self::finish_slowly(lumps, rags, &|| core::future::ready(()))) }
    /// the same, with a rest now and then
    pub async fn finish_slowly<R: Future<Output = ()>>(lumps: &[f32], rags: &[f32], rest: &impl Fn() -> R) -> Vec<u8> {
        let (a, b) = (bytes_slowly(lumps, rest).await, bytes_slowly(rags, rest).await);
        let mut out = Vec::with_capacity(a.len() * 2);
        for (a, b) in a.chunks(65_536).zip(b.chunks(65_536)) { out.extend(a.iter().zip(b).flat_map(|(a, b)| [*a, *b])); rest().await }
        out
    }
}

/// a weighted sum of five rows, added up in the order they are given
#[inline(always)]
fn mix<L: Lanes>(rows: &[Vec<L::E>], by: [f64; 5], out: &mut [f32]) {
    let k = by.map(|k| L::splat(L::E::of(k)));
    let mut some = [L::E::default(); 4];
    let mut x = 0;
    while x < out.len() {
        let at = |i: usize| k[i] * L::load(&rows[i][x..]);
        (at(0) + at(1) + at(2) + at(3) + at(4)).store(&mut some);
        for (o, s) in out[x..].iter_mut().zip(&some[..L::N]) { *o = s.to() as f32 }
        x += L::N;
    }
}

pub fn shape_noise(n: usize, way: Way) -> Vec<u8> {
    let (mut v, mut r) = (vec![0.0; n * n * n], vec![0.0; n * n * n]);
    Shape::new(n).slab(way, 0, n, &mut v, &mut r);
    Shape::finish(&v, &r)
}

pub fn detail_noise(n: usize) -> Vec<u8> { crate::at_once(detail_slowly(n, || core::future::ready(()))) }
/// the same, with a rest now and then
pub async fn detail_slowly<R: Future<Output = ()>>(n: usize, rest: impl Fn() -> R) -> Vec<u8> {
    let (a, b) = (Points::new(3, 51), Points::new(7, 67));
    let (mut lumps, mut pull) = (Vec::with_capacity(n * n * n), Vec::with_capacity(n * n * n * 3));
    let e = 1.0 / n as f64;
    let at = |s, x: f64, y: f64, z: f64| value(4, s, x + 1.0, y + 1.0, z + 1.0);
    for z in 0..n { for y in 0..n { if y % 4 == 0 { rest().await } for x in 0..n {
        let (x, y, z) = ((x as f64 + 0.5) / n as f64, (y as f64 + 0.5) / n as f64, (z as f64 + 0.5) / n as f64);
        lumps.push((0.62 * worley(&a, x, y, z) + 0.38 * worley(&b, x, y, z)) as f32);
        let dx = |s| at(s, x + e, y, z) - at(s, x - e, y, z);
        let dy = |s| at(s, x, y + e, z) - at(s, x, y - e, z);
        let dz = |s| at(s, x, y, z + e) - at(s, x, y, z - e);
        pull.extend([(dy(83) - dz(82)) as f32, (dz(81) - dx(83)) as f32, (dx(82) - dy(81)) as f32]);
    } } }
    let most = pull.iter().fold(1e-6, |m: f64, v| m.max(f64::from(v.abs())));
    bytes(&lumps).into_iter().zip(pull.chunks_exact(3))
        .flat_map(|(l, p)| { let c = |i: usize| round(127.5 + (127.5 * f64::from(p[i])) / most) as u8; [l, c(0), c(1), c(2)] }).collect()
}

/// Numbers in their order, equals as they came: some at a time, and then two runs into one until there is one, with rests.
async fn sorted<T: Copy, R: Future<Output = ()>>(mut v: Vec<T>, less: impl Fn(&T, &T) -> core::cmp::Ordering, rest: &impl Fn() -> R) -> Vec<T> {
    const SOME: usize = 4096;
    for c in v.chunks_mut(SOME) { c.sort_by(&less); rest().await }
    let mut long = SOME;
    while long < v.len() {
        let mut out = Vec::with_capacity(v.len());
        for two in v.chunks(long * 2) {
            let (a, b) = two.split_at(long.min(two.len()));
            let (mut i, mut k) = (0, 0);
            while i < a.len() || k < b.len() {
                if k == b.len() || i < a.len() && less(&b[k], &a[i]).is_ge() { out.push(a[i]); i += 1 } else { out.push(b[k]); k += 1 }
                if out.len() % 32_768 == 0 { rest().await }
            }
        }
        v = out;
        long *= 2;
    }
    v
}
/// each value replaced by its place in the order, 0 to 1
pub fn ranked(v: &[f32]) -> Vec<f32> { crate::at_once(ranked_slowly(v, &|| core::future::ready(()))) }
async fn ranked_slowly<R: Future<Output = ()>>(v: &[f32], rest: &impl Fn() -> R) -> Vec<f32> {
    let order = sorted((0..v.len() as u32).collect(), |a, b| v[*a as usize].total_cmp(&v[*b as usize]), rest).await;
    let mut out = vec![0.0; v.len()];
    for (i, &o) in order.iter().enumerate() { out[o as usize] = ((i as f64 + 0.5) / v.len() as f64) as f32 }
    out
}

/// where cloud stands (four numbers a texel), and how far inside a heap one must be for a given cover
pub fn cloud_field(n: usize, metres: f64) -> (Vec<f32>, Vec<f32>) {
    crate::at_once(cloud_field_slowly(n, metres, || core::future::ready(())))
}
/// the same, with a rest every millisecond or so
pub async fn cloud_field_slowly<R: Future<Output = ()>>(n: usize, metres: f64, rest: impl Fn() -> R) -> (Vec<f32>, Vec<f32>) {
    let nn = n * n;
    let (mut heap, mut sheet, mut tall, mut cells) = (vec![0f32; nn], vec![0f32; nn], vec![0f32; nn], vec![0f32; nn]);
    let (big, small) = (Points::new(19, 131), Points::new(47, 137));
    for o in 0..nn {
        let (x, y) = (((o % n) as f64 + 0.5) / n as f64, ((o / n) as f64 + 0.5) / n as f64);
        let (mut s, mut a, mut c) = (0.0, 0.5, 6);
        for k in 0..5 { s += a * value(c, 101 + k, x, y, 0.0); c *= 2; a *= 0.55 }
        sheet[o] = s as f32;
        heap[o] = (-900.0 + 300.0 * s) as f32;
        let bx = x + 0.03 * (value(17, 141, x, y, 0.0) - 0.5) + 0.012 * (value(53, 142, x, y, 0.0) - 0.5);
        let by = y + 0.03 * (value(17, 143, x, y, 0.0) - 0.5) + 0.012 * (value(53, 144, x, y, 0.0) - 0.5);
        let (wx, wy) = (bx - bx.floor(), by - by.floor());
        if o % (n * 2) == 0 { rest().await }
        cells[o] = (0.42 * worley(&big, wx, wy, 0.4) + 0.26 * worley(&small, wx, wy, 0.4) + 0.25 * s) as f32;
    }
    let (nf, px) = (n as f64, metres / n as f64);
    let count = round(pow(metres / 1000.0, 2.0) * 0.62) as i32;
    for i in 0..count {
        if i % 8 == 0 { rest().await }
        let h = |k| hash(i, k, 0, 7);
        let (cx, cy) = (h(1), h(2));
        let crowd = 0.6 * value(5, 201, cx, cy, 0.0) + 0.4 * value(13, 203, cx, cy, 0.0);
        if h(3) > (crowd - 0.3) * 3.2 { continue }
        let r0 = 200.0 * pow(1.0 - h(4) * 0.965, -0.62);
        let (long, turn) = (1.0 + 1.1 * h(5), core::f64::consts::PI * h(6));
        let (c, s) = (cos(turn), sin(turn));
        let vigour = 0.55 + 0.75 * h(7);
        let kids = (2.0 + round(2.4 * pow(r0 / 200.0, 1.35))).min(34.0) as i32;
        for j in 0..kids {
            let g = |k| hash(i, j, k, 9);
            let (off, way) = (g(1).sqrt() * 0.95, 2.0 * core::f64::consts::PI * g(2));
            let (u0, w0) = (cos(way) * off * r0 * long, sin(way) * off * r0);
            let r = r0 * (0.24 + 0.4 * pow(g(3), 1.5)) * (1.15 - 0.55 * off);
            let top = ((r + r0 * 0.4 * (1.0 - off * off)) * vigour * (0.7 + 0.6 * g(4))).min(1500.0);
            let (kx, ky) = (cx * nf + (u0 * c - w0 * s) / px, cy * nf + (u0 * s + w0 * c) / px);
            let reach = ((r + 500.0) / px).ceil() as i32;
            let (ox, oy, n) = (kx.floor() as i32, ky.floor() as i32, n as i32);
            for b in -reach..=reach { for a in -reach..=reach {
                let d = (hypot(f64::from(ox + a) + 0.5 - kx, f64::from(oy + b) + 0.5 - ky) * px) / r;
                let o = (((oy + b + 4 * n) % n) * n + ((ox + a + 4 * n) % n)) as usize;
                heap[o] = f64::from(heap[o]).max(r * (1.0 - d)) as f32;
                if d < 1.0 { tall[o] = f64::from(tall[o]).max(top * (1.0 - d * d).sqrt()) as f32 }
            } }
        }
    }
    rest().await;
    let f = ranked_slowly(&sheet, &rest).await;
    rest().await;
    let k = ranked_slowly(&cells, &rest).await;
    rest().await;
    let field = (0..nn).flat_map(|i| [heap[i], f[i], tall[i], k[i]]).collect();
    rest().await;
    let heap = sorted(heap, f32::total_cmp, &rest).await;
    let levels = (0..65).map(|i| heap[(((1.0 - f64::from(i) / 64.0) * nn as f64) as usize).min(nn - 1)]).collect();
    (field, levels)
}
