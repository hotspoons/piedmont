//! A map tile's bytes to heights and a mesh: `lod/tiledecode.worker.ts` and `lod/gridarrays.ts`.
//!
//! `grid` is the TypeScript line by line. `grid_lanes` makes the same mesh with the geodesy taken apart: along a row
//! only the longitude changes and down a column only the latitude, so the sines are per row and per column, not
//! per vertex, and what is left goes in lanes. The tests hold it to a millimetre of the port.
use crate::geo::{TileFrame, DEG, WGS84_A, WGS84_E2};
use crate::jsmath::{cos, sin};
use crate::{at_once, lanes::Lanes};
use core::future::Future;

pub struct Raster { pub w: usize, pub h: usize, pub data: Vec<f32> }

/// a PNG's pixels turned into numbers: `of` is given the first two channels (a grey one twice)
async fn png_to<T, R: Future<Output = ()>>(bytes: &[u8], of: impl Fn(u8, u8) -> T, rest: impl Fn() -> R) -> Result<(usize, usize, Vec<T>), String> {
    let mut d = png::Decoder::new(std::io::Cursor::new(bytes));
    d.set_transformations(png::Transformations::normalize_to_color8());
    let mut r = d.read_info().map_err(|e| e.to_string())?;
    let (w, h, n) = (r.info().width as usize, r.info().height as usize, r.output_color_type().0.samples());
    let g = usize::from(n > 2);
    let mut data = Vec::with_capacity(w.saturating_mul(h).min(1 << 26));
    if r.info().interlaced {
        let mut px = vec![0; r.output_buffer_size().ok_or("png: too big")?];
        r.next_frame(&mut px).map_err(|e| e.to_string())?;
        data.extend(px.chunks_exact(n).take(w * h).map(|p| of(p[0], p[g])));
    } else {
        // (a row at a time, so that a page can stop in between)
        while let Some(l) = r.next_row().map_err(|e| e.to_string())? {
            data.extend(l.data().chunks_exact(n).take(w).map(|p| of(p[0], p[g])));
            if data.len() / w % 32 == 0 { rest().await }
        }
    }
    if data.len() < w * h { return Err("png: it ends too soon".into()) }
    Ok((w, h, data))
}
/// heights: the red channel is the high byte, green the low one
pub fn heights(bytes: &[u8], zmin: f64, zscale: f64) -> Result<Raster, String> {
    at_once(heights_slowly(bytes, zmin, zscale, || core::future::ready(())))
}
/// the same, with a rest now and then
pub async fn heights_slowly<R: Future<Output = ()>>(bytes: &[u8], zmin: f64, zscale: f64, rest: impl Fn() -> R) -> Result<Raster, String> {
    png_to(bytes, move |r, g| (zmin + f64::from((u32::from(r) << 8) | u32::from(g)) * zscale) as f32, rest).await.map(|(w, h, data)| Raster { w, h, data })
}
/// one channel as it is
pub async fn bytes_slowly<R: Future<Output = ()>>(bytes: &[u8], rest: impl Fn() -> R) -> Result<(usize, usize, Vec<u8>), String> { png_to(bytes, |r, _| r, rest).await }
/// one channel, scaled
pub fn scalar(bytes: &[u8], scale: f64) -> Result<Raster, String> {
    at_once(png_to(bytes, |r, _| (f64::from(r) * scale) as f32, || core::future::ready(()))).map(|(w, h, data)| Raster { w, h, data })
}

#[derive(Default)]
pub struct Grid { pub pos: Vec<f32>, pub uv: Vec<f32>, pub idx: Vec<u32>, pub norm: Vec<f32>, pub cols: usize, pub rows: usize }

pub fn stride_for(w: usize, h: usize, most: usize) -> usize {
    (((w * h) as f64 / most as f64).sqrt().ceil() as usize).max(1)
}

/// which pixels a mesh takes along one side, and where they stand, 0 to 1
fn ticks(n: usize, stride: usize) -> Vec<(usize, f64)> {
    let count = (n - 1).div_ceil(stride) + 1;
    (0..count).map(|i| {
        let p = if i == count - 1 { n - 1 } else { (i * stride).min(n - 1) };
        (p, if i == 0 { 0.0 } else if i == count - 1 { 1.0 } else { (p as f64 + 0.5) / n as f64 })
    }).collect()
}
fn triangles(cols: usize, rows: usize) -> Vec<u32> {
    let mut idx = Vec::with_capacity((cols - 1) * (rows - 1) * 6);
    for r in 0..rows - 1 { for c in 0..cols - 1 {
        let a = (r * cols + c) as u32;
        let (b, d) = (a + 1, a + cols as u32);
        idx.extend([a, d, b, b, d, d + 1]);
    } }
    idx
}

pub fn grid(f: &Raster, at: &TileFrame, stride: usize) -> Grid {
    let (us, vs) = (ticks(f.w, stride), ticks(f.h, stride));
    let (cols, rows) = (us.len(), vs.len());
    let (mut pos, mut uv) = (Vec::with_capacity(cols * rows * 3), Vec::with_capacity(cols * rows * 2));
    for &(y, v) in &vs { for &(x, u) in &us {
        let [e, n, up] = at.to_enu(u, v, f64::from(f.data[y * f.w + x]));
        pos.extend([e as f32, up as f32, -n as f32]);
        uv.extend([u as f32, (1.0 - v) as f32]);
    } }
    let idx = triangles(cols, rows);
    let norm = normals(&pos, &idx);
    Grid { pos, uv, idx, norm, cols, rows }
}

/// every triangle's normal added to its corners, then made one long
pub fn normals(pos: &[f32], idx: &[u32]) -> Vec<f32> {
    let mut out = vec![0f32; pos.len()];
    let p = |i: usize| f64::from(pos[i]);
    for t in idx.chunks_exact(3) {
        let [a, b, c] = [t[0] as usize * 3, t[1] as usize * 3, t[2] as usize * 3];
        let (abx, aby, abz) = (p(b) - p(a), p(b + 1) - p(a + 1), p(b + 2) - p(a + 2));
        let (acx, acy, acz) = (p(c) - p(a), p(c + 1) - p(a + 1), p(c + 2) - p(a + 2));
        let n = [aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx];
        for v in [a, b, c] { for i in 0..3 { out[v + i] = (f64::from(out[v + i]) + n[i]) as f32 } }
    }
    for v in out.chunks_exact_mut(3) {
        let [x, y, z] = [f64::from(v[0]), f64::from(v[1]), f64::from(v[2])];
        let l = (x * x + y * y + z * z).sqrt();
        let l = if l == 0.0 { 1.0 } else { l };
        v.copy_from_slice(&[(x / l) as f32, (y / l) as f32, (z / l) as f32]);
    }
    out
}

/// `D` does the geodesy in doubles, `F` the normals in floats: `<f64, f32>` for one at a time, `<f64x2, f32x4>` for lanes
pub fn grid_lanes<D: Lanes<E = f64>, F: Lanes<E = f32>>(f: &Raster, at: &TileFrame, stride: usize) -> Grid { at_once(grid_slowly::<D, F, _>(f, at, stride, || core::future::ready(()))) }
/// the same, with a rest now and then
pub async fn grid_slowly<D: Lanes<E = f64>, F: Lanes<E = f32>, R: Future<Output = ()>>(f: &Raster, at: &TileFrame, stride: usize, rest: impl Fn() -> R) -> Grid {
    let (us, vs) = (ticks(f.w, stride), ticks(f.h, stride));
    let (cols, rows) = (us.len(), vs.len());
    let wide = cols + 4;
    let [w, s, e, n] = at.bounds;
    let (mut co, mut si) = (vec![0.0; wide], vec![0.0; wide]);
    for (c, &(_, u)) in us.iter().enumerate() { let lo = (w * (1.0 - u) + e * u) * DEG; co[c] = cos(lo); si[c] = sin(lo) }
    let a = &at.anchor;
    // x, y and z apart, a few to spare at the end of every row
    let mut soa = [vec![0f32; wide * rows], vec![0f32; wide * rows], vec![0f32; wide * rows]];
    let (mut h, mut out) = (vec![0.0; wide], [0.0; 4]);
    // (with room for the wall that is hung from its edge)
    let all = cols * rows + 4 * (cols + rows);
    let mut uv = Vec::with_capacity(all * 2);
    for (r, &(y, v)) in vs.iter().enumerate() {
        if r % 32 == 31 { rest().await }
        for (h, &(x, _)) in h.iter_mut().zip(&us) { *h = f64::from(f.data[y * f.w + x]) }
        let la = (s * v + n * (1.0 - v)) * DEG;
        let (sl, cl) = (sin(la), cos(la));
        let nn = WGS84_A / (1.0 - WGS84_E2 * sl * sl).sqrt();
        let (nv, clv, slv, low) = (D::splat(nn), D::splat(cl), D::splat(sl), D::splat(nn * (1.0 - WGS84_E2)));
        let (x0, y0, z0) = (D::splat(a.ecef[0]), D::splat(a.ecef[1]), D::splat(a.ecef[2]));
        // three's axes: east, up, south
        let axes = [a.e, a.u, a.n.map(|v| -v)].map(|b| b.map(D::splat));
        let mut c = 0;
        while c < cols {
            let up = D::load(&h[c..]);
            let far = (nv + up) * clv;
            let (dx, dy, dz) = (far * D::load(&co[c..]) - x0, far * D::load(&si[c..]) - y0, (low + up) * slv - z0);
            for (axis, to) in axes.iter().zip(&mut soa) {
                (axis[0] * dx + axis[1] * dy + axis[2] * dz).store(&mut out);
                for i in 0..D::N { to[r * wide + c + i] = out[i] as f32 }
            }
            c += D::N;
        }
        uv.extend(us.iter().flat_map(|&(_, u)| [u as f32, (1.0 - v) as f32]));
    }
    let norm = normals_lanes::<F, R>(&soa, [cols, rows, wide], &rest).await;
    let mut pos = Vec::with_capacity(all * 3);
    for r in 0..rows { if r % 64 == 63 { rest().await } let k = r * wide; pos.extend(soa[0][k..k + cols].iter().zip(&soa[1][k..k + cols]).zip(&soa[2][k..k + cols]).flat_map(|((x, y), z)| [*x, *y, *z])) }
    rest().await;
    Grid { pos, uv, idx: triangles(cols, rows), norm, cols, rows }
}

async fn normals_lanes<L: Lanes<E = f32>, R: Future<Output = ()>>(p: &[Vec<f32>; 3], [cols, rows, wide]: [usize; 3], rest: &impl Fn() -> R) -> Vec<f32> {
    let line = || [vec![0f32; wide + 4], vec![0f32; wide + 4], vec![0f32; wide + 4]];
    let cross = |a: [L; 3], b: [L; 3]| [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    // a quad's first triangle, its second, and both: for the row of quads above a row of vertices, and the one below.
    // They start one place in, so that the quad left of the first vertex is there, and nothing
    let (mut above, mut below) = ([line(), line(), line()], [line(), line(), line()]);
    let mut out = Vec::with_capacity((cols * rows + 4 * (cols + rows)) * 3);
    let (mut nx, mut ny, mut nz) = (vec![0f32; wide], vec![0f32; wide], vec![0f32; wide]);
    for r in 0..rows {
        if r % 16 == 15 { rest().await }
        core::mem::swap(&mut above, &mut below);
        for l in below.iter_mut().flatten() { l.fill(0.0) }
        if r + 1 < rows {
            let (k, m) = (r * wide, (r + 1) * wide);
            let mut c = 0;
            while c < cols - 1 {
                let get = |o: usize| [L::load(&p[0][o + c..]), L::load(&p[1][o + c..]), L::load(&p[2][o + c..])];
                let sub = |a: [L; 3], b: [L; 3]| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
                let (a, b, d, e) = (get(k), get(k + 1), get(m), get(m + 1));
                let (one, two) = (cross(sub(d, a), sub(b, a)), cross(sub(d, b), sub(e, b)));
                for i in 0..3 {
                    one[i].store(&mut below[0][i][c + 1..]);
                    two[i].store(&mut below[1][i][c + 1..]);
                    (one[i] + two[i]).store(&mut below[2][i][c + 1..]);
                }
                c += L::N;
            }
            // what ran past the last quad is no quad
            for l in below.iter_mut().flatten() { l[cols..].fill(0.0) }
        }
        let mut c = 0;
        while c < cols {
            let v: [L; 3] = core::array::from_fn(|i| L::load(&below[0][i][c + 1..]) + L::load(&below[2][i][c..]) + L::load(&above[2][i][c + 1..]) + L::load(&above[1][i][c..]));
            for (v, to) in v.iter().zip([&mut nx, &mut ny, &mut nz]) { v.store(&mut to[c..]) }
            c += L::N;
        }
        for c in 0..cols {
            let (x, y, z) = (nx[c], ny[c], nz[c]);
            let l = (x * x + y * y + z * z).sqrt();
            let k = if l == 0.0 { 1.0 } else { 1.0 / l };
            out.extend([x * k, y * k, z * k]);
        }
    }
    out
}

/// the grid's edge, round once and closed: `rimOf` in lod/sheetcover.ts
pub fn rim(cols: usize, rows: usize) -> Vec<usize> {
    let last = rows - 1;
    (0..cols - 1).chain((0..last).map(|r| r * cols + cols - 1)).chain((1..cols).rev().map(|c| last * cols + c)).chain((1..rows).rev().map(|r| r * cols)).chain([0]).collect()
}
/// Hangs a wall from the grid's edge, `RimWall` in lod/sheetcover.ts: the rim's vertices twice more, the second lot to be let down
/// by the page to whatever the neighbour's ground is, and both faces of the strip between.
pub fn wall(g: &mut Grid) {
    let (rim, n) = (rim(g.cols, g.rows), g.cols * g.rows);
    let m = rim.len();
    for (a, size) in [(&mut g.pos, 3), (&mut g.norm, 3), (&mut g.uv, 2)] {
        a.reserve_exact(2 * m * size);
        for _ in 0..2 { for &r in &rim { a.extend_from_within(r * size..(r + 1) * size) } }
    }
    g.idx.reserve_exact((m - 1) * 12);
    for k in 0..m - 1 {
        let a = (n + k) as u32;
        let (b, c) = (a + 1, a + m as u32);
        let d = b + m as u32;
        g.idx.extend([a, c, b, b, c, d, a, b, c, b, d, c]);
    }
}
