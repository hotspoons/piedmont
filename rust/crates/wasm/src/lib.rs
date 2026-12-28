//! `piedmont-core` for a browser, as `tools/glsl2wgsl` does it: no bindings generator, numbers in and addresses
//! out. JavaScript looks at the results where they lie in linear memory.
//!
//! The same file is built three ways (`rust/tools/build-wasm.sh`): plain, with simd128, and with simd128 on shared
//! memory, where every worker starts the same module on a stack of its own and calls `pm_shape_slab` or `pm_tile`.
//!
//! An address given back is good until its `_free`. Growing the memory makes every JavaScript view of it stale
//! (not the bytes): take a view, use it, and take it again next time.
use core::sync::atomic::{AtomicPtr, Ordering};
use piedmont_core::{bind, drivers::StepOpts, geo, hooks::{take_back, Batch, Host, Phase}, jsmath, net::Network, noise::{self, Way}, pack, terrain, traffic::{Kind, Traffic}};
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
pub extern "C" fn pm_exp(x: f64) -> f64 { jsmath::exp(x) }
#[no_mangle]
pub extern "C" fn pm_asin(x: f64) -> f64 { jsmath::asin(x) }
#[no_mangle]
pub extern "C" fn pm_acos(x: f64) -> f64 { jsmath::acos(x) }
#[no_mangle]
pub extern "C" fn pm_atan(x: f64) -> f64 { jsmath::atan(x) }
#[no_mangle]
pub extern "C" fn pm_tan(x: f64) -> f64 { jsmath::tan(x) }
#[no_mangle]
pub extern "C" fn pm_tanh(x: f64) -> f64 { jsmath::tanh(x) }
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
/// bare zmin, zscale (scale 0: none wanted); canopy scale; the most vertices; and 1 for lanes, 0 for the port, with 2 more for a wall round the rim.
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
    let how = a[12] as u32;
    let mut g = if how & 1 != 0 { terrain::grid_lanes::<f64x2, f32x4>(&dem, &at, stride) } else { terrain::grid(&dem, &at, stride) };
    if how & 2 != 0 { terrain::wall(&mut g) }
    let of = |r: &Option<terrain::Raster>| r.as_ref().map_or((0, 0, core::ptr::null()), |r| (r.w as u32, r.h as u32, r.data.as_ptr()));
    let ((bw, bh, bp), (cw, ch, cp)) = (of(&bare), of(&chm));
    Some(TileOut {
        w: dem.w as u32, h: dem.h as u32, bare_w: bw, bare_h: bh, chm_w: cw, chm_h: ch, cols: g.cols as u32, rows: g.rows as u32, verts: (g.pos.len() / 3) as u32, indices: g.idx.len() as u32,
        dem: dem.data.as_ptr(), bare: bp, chm: cp, pos: g.pos.as_ptr(), uv: g.uv.as_ptr(), idx: g.idx.as_ptr(), norm: g.norm.as_ptr(),
        keep: Some((dem, bare, chm, g)),
    })
}
/// # Safety
/// `t` is from `pm_tile`
#[no_mangle]
pub unsafe extern "C" fn pm_tile_free(t: *mut TileOut) { let mut t = unsafe { Box::from_raw(t) }; t.keep = None; }

// ---- traffic, and what comes between

#[link(wasm_import_module = "host")]
extern "C" {
    /// `Host::hook`: the batch is `words` doubles at `batch`; there is room for as many at `answer`. The page writes a
    /// module's copy there and calls `pm_take_back`.
    fn hook(sub: u32, phase: u32, batch: *mut f64, words: usize, answer: *mut f64) -> u32;
    /// `Host::each`: `n` cars' numbers at `which`, and at `part` what was decided for each
    fn each(kind: u32, which: *const u32, part: *mut f64, n: usize, dt: f64) -> u32;
}
struct Page { wants: u32, answer: Vec<f64>, dt: f64 }
/// the batch a page is being asked about, for `pm_take_back`
static BATCH: AtomicPtr<Batch> = AtomicPtr::new(core::ptr::null_mut());
impl Host for Page {
    fn wants(&self, _: u32, phase: Phase) -> bool { self.wants >> phase as u32 & 1 != 0 }
    fn hook(&mut self, sub: u32, phase: Phase, batch: &mut Batch) -> bool {
        self.answer.resize(batch.words.len(), 0.0);
        let (at, words) = (batch.words.as_mut_ptr(), batch.words.len());
        BATCH.store(batch, Ordering::Relaxed);
        unsafe { hook(sub, phase as u32, at, words, self.answer.as_mut_ptr()) != 0 }
    }
    fn each(&mut self, _: u32, kind: u32, which: &[u32], out: &mut [f64]) -> bool { unsafe { each(kind, which.as_ptr(), out.as_mut_ptr(), which.len(), self.dt) != 0 } }
}
/// takes the columns a module may change out of its answer; 0, and nothing is changed, if they are not all numbers
/// # Safety
/// called from inside `host.hook` only, with the address that was given
#[no_mangle]
pub unsafe extern "C" fn pm_take_back(sub: u32, phase: u32, answer: *const f64) -> u32 {
    let batch = unsafe { &mut *BATCH.load(Ordering::Relaxed) };
    let theirs = unsafe { core::slice::from_raw_parts(answer, batch.words.len()) };
    u32::from(take_back(sub, Phase::ALL[phase as usize], theirs, batch))
}

pub struct Road { t: Traffic, page: Page, mats: Vec<f32> }
/// the network as text (`Network::read`), `n` cars scattered over it. Null when it cannot be read.
/// # Safety
/// `text` is `len` bytes
#[no_mangle]
pub unsafe extern "C" fn pm_traffic_new(text: *const u8, len: usize, seed: u32, n: usize) -> *mut Road {
    let text = unsafe { core::slice::from_raw_parts(text, len) };
    let Some(net) = core::str::from_utf8(text).ok().and_then(|t| Network::read(t).ok()) else { return core::ptr::null_mut() };
    Box::into_raw(Box::new(Road { t: Traffic::new(net, seed, n), page: Page { wants: 0, answer: vec![], dt: 0.0 }, mats: vec![] }))
}
/// `Op` in rust/script/core.ts, and 5: which phases anybody wants, a bit each. `a` is eight doubles.
/// # Safety
/// `t` is from `pm_traffic_new`
#[no_mangle]
pub unsafe extern "C" fn pm_traffic_op(t: *mut Road, code: u32, a: *const f64) -> f64 {
    let (r, a) = unsafe { (&mut *t, core::slice::from_raw_parts(a, 8)) };
    let v = |i: usize| Some(a[i]).filter(|v| v.is_finite());
    match code {
        0 => { r.page.dt = a[0]; for _ in 0..a[1] as usize { r.t.step(a[0], &StepOpts::default(), &mut r.page) } 0.0 }
        1 => f64::from(r.t.add_kind(Kind { keen: v(0), a: v(1), b: v(2), t: v(3), s0: v(4), half: v(5), pace: v(6), scripted: a[7] != 0.0 })),
        2 => f64::from(u8::from(r.t.set_kind(a[0] as usize, a[1] as u32))),
        5 => { r.page.wants = a[0] as u32; 0.0 }
        _ => f64::NAN,
    }
}
/// the cars themselves, laid out as `pm_layout` says
/// # Safety
/// `t` is from `pm_traffic_new`
#[no_mangle]
pub unsafe extern "C" fn pm_traffic_cars(t: *const Road) -> *const u8 { unsafe { (*t).t.d.cars.as_ptr().cast() } }
/// `bind::layout` of a car, and a 0 after it
#[no_mangle]
pub extern "C" fn pm_layout() -> *const u8 { Box::leak((bind::layout(&bind::CAR) + "\0").into_boxed_str()).as_ptr() }
/// a matrix a car, columns first, in three's axes: what an InstancedMesh reads. A car that is out has size 0.
/// # Safety
/// `t` is from `pm_traffic_new`
#[no_mangle]
pub unsafe extern "C" fn pm_traffic_matrices(t: *mut Road) -> *const f32 {
    let r = unsafe { &mut *t };
    r.mats.clear();
    for c in &r.t.d.cars {
        let k = if c.out { 0.0 } else { 1.0 };
        let (s, o) = (jsmath::sin(c.yaw) * k, jsmath::cos(c.yaw) * k);
        r.mats.extend([o, 0.0, -s, 0.0, 0.0, k, 0.0, 0.0, s, 0.0, o, 0.0, c.x, 0.0, -c.y, 1.0].map(|v| v as f32));
    }
    r.mats.as_ptr()
}
/// # Safety
/// `t` is from `pm_traffic_new`
#[no_mangle]
pub unsafe extern "C" fn pm_traffic_free(t: *mut Road) { drop(unsafe { Box::from_raw(t) }) }
