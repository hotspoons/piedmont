//! `piedmont-core` for a browser, as `tools/glsl2wgsl` does it: no bindings generator, numbers in and addresses
//! out. JavaScript looks at the results where they lie in linear memory.
//!
//! The same file is built three ways (`rust/tools/build-wasm.sh`): plain, with simd128, and with simd128 on shared
//! memory, where every worker starts the same module on a stack of its own and calls `pm_shape_slab` or `pm_tile`.
//!
//! An address given back is good until its `_free`. Growing the memory makes every JavaScript view of it stale
//! (not the bytes): take a view, use it, and take it again next time.
use piedmont_core::{drivers::{Drivers, StepOpts}, geo, jsmath, net::Network, noise::{self, Way}, pack, terrain};
use wide::{f32x4, f64x2};

#[no_mangle]
pub extern "C" fn pm_alloc(n: usize) -> *mut u8 { Box::leak(vec![0u64; n.div_ceil(8)].into_boxed_slice()).as_mut_ptr().cast() }
/// # Safety
/// `p` and `n` are from one `pm_alloc`
#[no_mangle]
pub unsafe extern "C" fn pm_free(p: *mut u8, n: usize) { drop(unsafe { Vec::from_raw_parts(p.cast::<u64>(), n.div_ceil(8), n.div_ceil(8)) }) }

#[no_mangle]
pub extern "C" fn pm_sin(x: f64) -> f64 { jsmath::sin(x) }
#[no_mangle]
pub extern "C" fn pm_cos(x: f64) -> f64 { jsmath::cos(x) }
#[no_mangle]
pub extern "C" fn pm_atan2(y: f64, x: f64) -> f64 { jsmath::atan2(y, x) }
#[no_mangle]
pub extern "C" fn pm_pow(x: f64, y: f64) -> f64 { jsmath::pow(x, y) }

// ---- noise

pub struct ShapeJob { shape: noise::Shape, lumps: *mut [f32], rags: *mut [f32], done: Vec<u8> }
#[no_mangle]
pub extern "C" fn pm_shape_new(n: usize) -> *mut ShapeJob {
    let block = || Box::into_raw(vec![0f32; n * n * n].into_boxed_slice());
    Box::into_raw(Box::new(ShapeJob { shape: noise::Shape::new(n), lumps: block(), rags: block(), done: vec![] }))
}
/// Layers `from..to`. Threads may do different layers of one job at once.
/// # Safety
/// `j` is from `pm_shape_new`, and no two calls at the same time overlap
#[no_mangle]
pub unsafe extern "C" fn pm_shape_slab(j: *mut ShapeJob, way: usize, from: usize, to: usize) {
    unsafe {
        let n = (*j).shape.n;
        let (at, len) = (from * n * n, (to - from) * n * n);
        let part = |p: *mut [f32]| core::slice::from_raw_parts_mut(p.cast::<f32>().add(at), len);
        let (lumps, rags) = (part((*j).lumps), part((*j).rags));
        (*j).shape.slab(Way::ALL[way], from, to, lumps, rags);
    }
}
/// the finished block, n³ × 2 bytes
/// # Safety
/// `j` is from `pm_shape_new`, and every slab is done
#[no_mangle]
pub unsafe extern "C" fn pm_shape_finish(j: *mut ShapeJob) -> *const u8 {
    let j = unsafe { &mut *j };
    j.done = unsafe { noise::Shape::finish(&*j.lumps, &*j.rags) };
    j.done.as_ptr()
}
/// # Safety
/// `j` is from `pm_shape_new`
#[no_mangle]
pub unsafe extern "C" fn pm_shape_free(j: *mut ShapeJob) {
    let j = unsafe { Box::from_raw(j) };
    for p in [j.lumps, j.rags] { drop(unsafe { Box::from_raw(p) }) }
}
/// n³ × 4 bytes, the caller's to `pm_free`
#[no_mangle]
pub extern "C" fn pm_detail(n: usize) -> *mut u8 { give(&noise::detail_noise(n)) }
/// n² × 4 floats and then the 65 levels, the caller's to `pm_free`
#[no_mangle]
pub extern "C" fn pm_field(n: usize, metres: f64) -> *mut u8 {
    let (mut f, l) = noise::cloud_field(n, metres);
    f.extend(l);
    let b: Vec<u8> = f.iter().flat_map(|v| v.to_le_bytes()).collect();
    give(&b)
}
fn give(b: &[u8]) -> *mut u8 {
    let p = pm_alloc(b.len());
    unsafe { core::ptr::copy_nonoverlapping(b.as_ptr(), p, b.len()) };
    p
}

// ---- a map tile

/// what JavaScript reads first: ten numbers, then seven addresses
#[repr(C)]
pub struct TileOut {
    w: u32, h: u32, bare_w: u32, bare_h: u32, chm_w: u32, chm_h: u32, cols: u32, rows: u32, verts: u32, indices: u32,
    dem: *const f32, bare: *const f32, chm: *const f32, pos: *const f32, uv: *const f32, idx: *const u32, norm: *const f32,
    keep: Option<(terrain::Raster, Option<terrain::Raster>, Option<terrain::Raster>, terrain::Grid)>,
}
/// One `.pack` to heights and a mesh. `a` is thirteen numbers: anchor lon, lat, h; tile z, x, y; dem zmin, zscale;
/// bare zmin, zscale (scale 0: none wanted); canopy scale; the most vertices; and 1 for lanes, 0 for the port.
/// Null when the pack cannot be read.
/// # Safety
/// `pack` is `len` bytes and `a` thirteen doubles
#[no_mangle]
pub unsafe extern "C" fn pm_tile(pack: *const u8, len: usize, a: *const f64) -> *mut TileOut {
    let (bytes, a) = unsafe { (core::slice::from_raw_parts(pack, len), core::slice::from_raw_parts(a, 13)) };
    tile(bytes, a).map_or(core::ptr::null_mut(), |t| Box::into_raw(Box::new(t)))
}
fn tile(bytes: &[u8], a: &[f64]) -> Option<TileOut> {
    let dem = terrain::heights(pack::file(bytes, "dem.png")?, a[6], a[7]).ok()?;
    let bare = if a[9] != 0.0 { pack::file(bytes, "bare.png").and_then(|b| terrain::heights(b, a[8], a[9]).ok()) } else { None };
    let chm = pack::file(bytes, "chm.png").and_then(|b| terrain::scalar(b, a[10]).ok());
    let at = geo::TileFrame { bounds: geo::tile_bounds(a[3] as u32, a[4] as u32, a[5] as u32), anchor: geo::Anchor::new(a[0], a[1], a[2]) };
    let stride = terrain::stride_for(dem.w, dem.h, a[11] as usize);
    let g = if a[12] != 0.0 { terrain::grid_lanes::<f64x2, f32x4>(&dem, &at, stride) } else { terrain::grid(&dem, &at, stride) };
    let of = |r: &Option<terrain::Raster>| r.as_ref().map_or((0, 0, core::ptr::null()), |r| (r.w as u32, r.h as u32, r.data.as_ptr()));
    let ((bw, bh, bp), (cw, ch, cp)) = (of(&bare), of(&chm));
    Some(TileOut {
        w: dem.w as u32, h: dem.h as u32, bare_w: bw, bare_h: bh, chm_w: cw, chm_h: ch, cols: g.cols as u32, rows: g.rows as u32, verts: (g.cols * g.rows) as u32, indices: g.idx.len() as u32,
        dem: dem.data.as_ptr(), bare: bp, chm: cp, pos: g.pos.as_ptr(), uv: g.uv.as_ptr(), idx: g.idx.as_ptr(), norm: g.norm.as_ptr(),
        keep: Some((dem, bare, chm, g)),
    })
}
/// # Safety
/// `t` is from `pm_tile`
#[no_mangle]
pub unsafe extern "C" fn pm_tile_free(t: *mut TileOut) { let mut t = unsafe { Box::from_raw(t) }; t.keep = None; }

// ---- traffic

pub struct Traffic { d: Drivers, state: Vec<f64>, mats: Vec<f32> }
/// the network as text (`Network::read`), `n` cars scattered over it. Null when it cannot be read.
/// # Safety
/// `text` is `len` bytes
#[no_mangle]
pub unsafe extern "C" fn pm_traffic_new(text: *const u8, len: usize, seed: u32, n: usize) -> *mut Traffic {
    let text = unsafe { core::slice::from_raw_parts(text, len) };
    let Some(net) = core::str::from_utf8(text).ok().and_then(|t| Network::read(t).ok()) else { return core::ptr::null_mut() };
    let mut d = Drivers::new(net, jsmath::Rng::new(seed));
    d.scatter(n);
    Box::into_raw(Box::new(Traffic { d, state: vec![], mats: vec![] }))
}
/// # Safety
/// `t` is from `pm_traffic_new`
#[no_mangle]
pub unsafe extern "C" fn pm_traffic_step(t: *mut Traffic, dt: f64, times: usize) {
    let t = unsafe { &mut *t };
    for _ in 0..times { t.d.step(dt, &StepOpts::default()) }
}
/// four doubles a car: x, y, yaw, speed
/// # Safety
/// `t` is from `pm_traffic_new`
#[no_mangle]
pub unsafe extern "C" fn pm_traffic_state(t: *mut Traffic) -> *const f64 {
    let t = unsafe { &mut *t };
    t.state.clear();
    t.state.extend(t.d.cars.iter().flat_map(|c| [c.x, c.y, c.yaw, c.v]));
    t.state.as_ptr()
}
/// a matrix a car, columns first, in three's axes: what an InstancedMesh reads. A car that is out has size 0.
/// # Safety
/// `t` is from `pm_traffic_new`
#[no_mangle]
pub unsafe extern "C" fn pm_traffic_matrices(t: *mut Traffic) -> *const f32 {
    let t = unsafe { &mut *t };
    t.mats.clear();
    for c in &t.d.cars {
        let k = if c.out { 0.0 } else { 1.0 };
        let (s, o) = (jsmath::sin(c.yaw) * k, jsmath::cos(c.yaw) * k);
        t.mats.extend([o, 0.0, -s, 0.0, 0.0, k, 0.0, 0.0, s, 0.0, o, 0.0, c.x, 0.0, -c.y, 1.0].map(|v| v as f32));
    }
    t.mats.as_ptr()
}
/// # Safety
/// `t` is from `pm_traffic_new`
#[no_mangle]
pub unsafe extern "C" fn pm_traffic_free(t: *mut Traffic) { drop(unsafe { Box::from_raw(t) }) }
