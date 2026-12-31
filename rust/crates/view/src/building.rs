//! What a building is, before any of it is drawn: its walls, its front, how it stands on a slope, its kind and its
//! colours. `world/footing.ts`, `buildingstyle.ts` and the first halves of `massing.ts` and `dressing.ts` of the web
//! game, in their own frame: x east, y NORTH, z up. All of a building's choices come out of where it stands, so it is
//! the same building every time.
use piedmont_core::Long;
use piedmont_engine::plan::{area as signed, Building};

pub type P = [f64; 2];
pub type S = [f64; 3];
/// how high the ground is
pub type Ground<'a> = &'a dyn Fn(f64, f64) -> Option<f64>;

/* ---- numbers out of a place ---- */
pub fn hash2(x: f64, y: f64) -> f64 {
    let n = |v: f64, k: i32| ((v * 7.3 + 0.5).floor() as i32).wrapping_mul(k);
    let h = n(x, 374_761_393) ^ n(y, 668_265_263);
    let h = (h ^ (h as u32 >> 13) as i32).wrapping_mul(1_274_126_177);
    f64::from((h ^ (h as u32 >> 16) as i32) as u32) / 4_294_967_296.0
}
pub fn house_hash([x, y]: P) -> u32 {
    let n = |v: f64, k: i64| ((v * 10.0 + 0.5).floor() as i64).wrapping_mul(k) as i32;
    let h = n(x, 73_856_093) ^ n(y, 19_349_663);
    let h = (h ^ (h as u32 >> 15) as i32).wrapping_mul(0x2c1b_3c6d);
    (h ^ (h as u32 >> 12) as i32) as u32
}
pub fn pane_id(p: S) -> u32 { let h = (p[0] * 12.9898 + p[1] * 78.233 + p[2] * 37.719).sin() * 43758.5453; ((h - h.floor()) * 4096.0) as u32 }

/* ---- walls ---- */
/// `n`: outward
#[derive(Clone, Copy, Debug)]
pub struct Wall { pub a: P, pub b: P, pub len: f64, pub n: P, pub mid: P }
impl Wall { pub fn at(&self, t: f64, out: f64) -> P { [0, 1].map(|i| self.a[i] + (self.b[i] - self.a[i]) / self.len * t + self.n[i] * out) } }
pub fn ccw(ring: &[P]) -> Vec<P> { let mut r = ring.to_vec(); if signed(&r) < 0.0 { r.reverse() } r }
pub fn walls(ring: &[P]) -> Vec<Wall> {
    let r = ccw(ring);
    (0..r.len()).filter_map(|i| {
        let (a, b) = (r[i], r[(i + 1) % r.len()]);
        let len = (b[0] - a[0]).long(b[1] - a[1]);
        // nothing is hung on a wall of a foot and a half
        (len >= 0.5).then(|| Wall { a, b, len, n: [(b[1] - a[1]) / len, -(b[0] - a[0]) / len], mid: [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0] })
    }).collect()
}
/// the wall that looks at the street, and only then the one that is near it
pub fn front(w: &[Wall], street: Option<P>) -> Option<usize> {
    let Some(s) = street else { return (0..w.len()).reduce(|best, i| if w[i].len > w[best].len { i } else { best }) };
    let score = |w: &Wall| {
        let to = [s[0] - w.mid[0], s[1] - w.mid[1]];
        let d = to[0].long(to[1]).max(1e-6);
        (to[0] * w.n[0] + to[1] * w.n[1]) / d - d / 200.0 - if w.len < 2.6 { 0.45 } else { 0.0 } + w.len.min(10.0) * 0.012
    };
    (0..w.len()).reduce(|best, i| if score(&w[i]) > score(&w[best]) { i } else { best })
}
/// the middles of things `width` wide along a wall, no closer than `gap`
pub fn along(len: f64, width: f64, inset: f64, gap: f64) -> Vec<f64> {
    let usable = len - inset * 2.0;
    if usable < width { return vec![] }
    let n = ((usable + gap) / (width + gap)).floor().clamp(1.0, 64.0);
    let start = inset + (usable - (n * width + (n - 1.0) * gap)) / 2.0 + width / 2.0;
    (0..n as usize).map(|i| start + i as f64 * (width + gap)).collect()
}
/// `classify` of dressing.ts, by size alone as the web game's maps have it
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Class { House, Shop, Block, Shed }
pub fn class(h: f64, area: f64) -> Class {
    if area > 0.0 && area < 25.0 { Class::Shed } else if h > 12.0 { Class::Block } else if h < 3.2 && area < 60.0 { Class::Shed } else if area > 600.0 { Class::Shop } else { Class::House }
}

/* ---- how it stands on a slope ---- */
/// its lowest floor, the bottom of its foundation, from the floor to the top, and the ground at each corner
#[derive(Clone)]
pub struct Stand { pub base: f64, pub foot: f64, pub height: f64, pub grounds: Vec<f64> }
pub const STOREY: f64 = 3.0;
pub fn footing(ring: &[P], ground: Ground, height: f64, house: bool) -> Option<Stand> {
    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
    let mut see = |x, y| { let g = ground(x, y).unwrap_or(f64::NAN); if g.is_finite() { lo = lo.min(g); hi = hi.max(g) } g };
    let mut grounds: Vec<f64> = ring.iter().map(|p| see(p[0], p[1])).collect();
    for (i, a) in ring.iter().enumerate() {
        let b = ring[(i + 1) % ring.len()];
        let n = ((b[0] - a[0]).long(b[1] - a[1]) / 6.0).floor().min(8.0);
        for k in 1..=n as usize { let t = k as f64 / (n + 1.0); see(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t); }
    }
    if !lo.is_finite() { return None }
    for g in &mut grounds { if g.is_nan() { *g = lo } }
    let rise = if house { 0.4 } else { 0.1 };
    // the whole storeys that fit under the uphill floor and still stand on the ground downhill
    let below = ((hi + rise - 0.05 - lo) / STOREY).floor().max(0.0);
    let base = hi + rise - below * STOREY;
    Some(Stand { base, foot: lo - 0.6, height: ((lo + hi) / 2.0 + height - base).max(below * STOREY + height.min(if house { 3.9 } else { 3.0 })), grounds })
}
/// the ground along each wall of a ring, at its two ends, as the straight line that nothing of it stands over
pub fn rises(ring: &[P], ground: Ground) -> Vec<P> {
    (0..ring.len()).map(|i| {
        let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
        let l = (b[0] - a[0]).long(b[1] - a[1]);
        let n = (l / 2.5).ceil().clamp(1.0, 24.0);
        let out = [(b[1] - a[1]) / l.max(1e-9) * 0.5, -(b[0] - a[0]) / l.max(1e-9) * 0.5];
        let g: Vec<P> = (0..=n as usize).filter_map(|k| {
            let t = k as f64 / n;
            let p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
            [ground(p[0], p[1]), ground(p[0] + out[0], p[1] + out[1])].into_iter().flatten().reduce(f64::max).map(|v| [t, v])
        }).collect();
        if g.is_empty() { return [-1e4; 2] }
        let mean = |i: usize| g.iter().map(|p| p[i]).sum::<f64>() / g.len() as f64;
        let (mt, mv) = (mean(0), mean(1));
        let tt = g.iter().map(|p| (p[0] - mt).powi(2)).sum::<f64>();
        let k = if tt > 0.0 { g.iter().map(|p| (p[0] - mt) * (p[1] - mv)).sum::<f64>() / tt } else { 0.0 };
        let up = g.iter().map(|p| p[1] - (mv + k * (p[0] - mt))).fold(0.0, f64::max);
        [mv - k * mt + up, mv + k * (1.0 - mt) + up]
    }).collect()
}

/* ---- what kind it is ---- */
/// a house, a shed or a church
pub const NONE: i32 = -1;
const MASONRY: i32 = 0;
pub const CLASSICAL: i32 = 1;
const RIBBON: i32 = 2;
pub const CURTAIN: i32 = 3;
const GRID: i32 = 4;
pub const RETAIL: i32 = 5;
pub const SHED: i32 = 6;
pub const DECK: i32 = 7;
fn draw(seed: f64, list: &[(i32, f64)]) -> i32 {
    let mut at = seed * list.iter().map(|l| l.1).sum::<f64>();
    for (v, w) in list { at -= w; if at < 0.0 { return *v } }
    list[list.len() - 1].0
}
pub fn style_of(b: &Building, seed: f64) -> i32 {
    const LOW: f64 = 11.0;
    let (kind, amenity, h, a) = (b.tag("building"), b.tag("amenity"), b.height.max(2.4), b.area);
    let one = |s: &str| s.split(' ').any(|w| w == kind);
    if one("house detached semidetached_house bungalow cabin farmhouse villa static_caravan shed garage garages carport barn farm farm_auxiliary greenhouse hut roof church chapel cathedral temple mosque synagogue stable terrace townhouse boathouse pavilion gazebo") { return NONE }
    if kind == "parking" || amenity == "parking" || b.tag("parking") == "multi-storey" { return if a > 350.0 { DECK } else { NONE } }
    let shop = one("retail supermarket kiosk shop restaurant fast_food") || !b.tag("shop").is_empty() || ["restaurant", "fast_food", "cafe"].contains(&amenity);
    if h < LOW && ((a < 450.0 && !shop) || a < 120.0) { return NONE }
    if one("industrial warehouse hangar manufacture storage_tank service depot") { return SHED }
    if one("school university college kindergarten hospital fire_station police") || amenity == "school" { return if h >= 18.0 { draw(seed, &[(MASONRY, 2.0), (RIBBON, 1.0), (GRID, 1.0)]) } else { MASONRY } }
    const CIVIC: &[&str] = &["department", "federal", "court", "courthouse", "commission", "museum", "archive", "archives", "national", "treasury", "gallery", "library", "bank", "embassy", "memorial", "bureau", "administration", "senate"];
    let civic = || { let n = b.tag("name").to_lowercase(); n.contains("house office") || n.split(|c: char| !c.is_alphanumeric()).any(|w| CIVIC.contains(&w)) };
    if h >= LOW && (one("government civic public") || b.tag("office") == "government" || ["courthouse", "townhall"].contains(&amenity) || b.tag("tourism") == "museum" || civic()) { return draw(seed, &[(CLASSICAL, 3.0), (GRID, 1.0)]) }
    if h < 9.5 { return if shop { RETAIL } else if a >= 5000.0 { draw(seed, &[(SHED, 3.0), (RETAIL, 2.0)]) } else { draw(seed, &[(RETAIL, 5.0), (RIBBON, 2.0), (MASONRY, 2.0)]) } }
    if one("apartments residential dormitory flats hotel condominium") { return draw(seed, &[(MASONRY, 6.0), (GRID, 3.0), (RIBBON, 1.0)]) }
    if h >= 60.0 { return draw(seed, &[(CURTAIN, 6.0), (GRID, 2.0), (RIBBON, 2.0)]) }
    if h >= 20.0 { return draw(seed, &[(RIBBON, 25.0), (CURTAIN, 24.0), (GRID, 25.0), (CLASSICAL, 12.0), (MASONRY, 14.0)]) }
    draw(seed, &[(MASONRY, 7.0), (CLASSICAL, 1.0), (RIBBON, 2.0)])
}
/// the ground floor, a storey over it, and the parapet
pub fn storeys(style: i32, height: f64, levels: f64) -> [f64; 3] {
    let parapet = if height < 5.0 { 0.45 } else if style == RETAIL { 1.3 } else { 1.1 };
    let tall = (height - parapet).max(2.0);
    let mut ground = match style { CLASSICAL => 5.2, DECK => 3.2, SHED => tall, MASONRY => 3.9, _ => 4.6 };
    let nominal = match style { MASONRY => 3.2, CLASSICAL => 4.1, DECK => 3.1, _ => 3.8 };
    if tall - ground < nominal * 0.75 { return [tall, nominal, parapet] }
    let mut upper = ((tall - ground) / nominal).round().max(1.0);
    if levels > 1.0 { let s = (tall - ground) / (levels - 1.0); if s > 2.6 && s < 5.6 { upper = levels - 1.0 } }
    let each = (tall - ground) / upper;
    if each > 5.6 { ground += each - 5.6 }
    [ground, (tall - ground) / upper, parapet]
}

/* ---- colours, as a screen shows them ---- */
const WALLS: [S; 7] = [[0.82, 0.78, 0.70], [0.72, 0.73, 0.68], [0.68, 0.60, 0.52], [0.55, 0.42, 0.36], [0.80, 0.80, 0.80], [0.48, 0.52, 0.50], [0.64, 0.56, 0.44]];
const TOWERS: [S; 5] = [[0.52, 0.60, 0.66], [0.64, 0.63, 0.60], [0.36, 0.34, 0.31], [0.74, 0.74, 0.72], [0.58, 0.56, 0.52]];
const BLOCKS: [S; 7] = [[0.76, 0.72, 0.62], [0.70, 0.60, 0.46], [0.56, 0.35, 0.29], [0.60, 0.60, 0.58], [0.68, 0.60, 0.56], [0.50, 0.38, 0.32], [0.72, 0.68, 0.60]];
const LOWS: [S; 6] = [[0.56, 0.35, 0.29], [0.74, 0.72, 0.68], [0.50, 0.38, 0.32], [0.70, 0.60, 0.46], [0.76, 0.70, 0.58], [0.42, 0.44, 0.46]];
const ROOFS: [S; 4] = [[0.28, 0.26, 0.25], [0.34, 0.30, 0.27], [0.24, 0.24, 0.26], [0.38, 0.28, 0.24]];
const FLATS: [S; 4] = [[0.30, 0.30, 0.30], [0.48, 0.46, 0.42], [0.56, 0.56, 0.54], [0.36, 0.34, 0.32]];
pub const FOOTINGS: [S; 4] = [[0.66, 0.64, 0.60], [0.58, 0.57, 0.54], [0.72, 0.70, 0.66], [0.52, 0.30, 0.24]];
const STYLED: [&[S]; 8] = [
    &[[0.42, 0.20, 0.15], [0.50, 0.27, 0.19], [0.36, 0.19, 0.15], [0.58, 0.44, 0.31], [0.48, 0.33, 0.24], [0.62, 0.55, 0.45], [0.33, 0.24, 0.20]],
    &[[0.66, 0.62, 0.53], [0.70, 0.67, 0.60], [0.62, 0.58, 0.50], [0.68, 0.63, 0.55]],
    &[[0.58, 0.55, 0.49], [0.50, 0.48, 0.45], [0.62, 0.57, 0.48], [0.44, 0.35, 0.29], [0.66, 0.64, 0.60]],
    &[[0.20, 0.21, 0.22], [0.46, 0.47, 0.48], [0.16, 0.14, 0.12], [0.60, 0.61, 0.62]],
    &[[0.62, 0.59, 0.53], [0.56, 0.54, 0.51], [0.67, 0.65, 0.60], [0.52, 0.47, 0.41]],
    &[[0.45, 0.24, 0.18], [0.66, 0.59, 0.48], [0.60, 0.50, 0.38], [0.70, 0.67, 0.61], [0.52, 0.34, 0.25]],
    &[[0.62, 0.62, 0.60], [0.55, 0.54, 0.50], [0.68, 0.66, 0.60], [0.44, 0.49, 0.53]],
    &[[0.56, 0.54, 0.50], [0.62, 0.60, 0.56]],
];
pub fn one(list: &[S], t: f64) -> S { list[(t * list.len() as f64) as usize % list.len()] }
pub fn wall_colour(style: i32, h: f64, area: f64, seed: f64) -> S {
    let (c, by) = if style >= 0 { (one(STYLED[style as usize], seed * 61.7 % 1.0), 0.14) } else {
        (one(if h >= 40.0 { &TOWERS } else if h >= 18.0 || area >= 1500.0 { &BLOCKS } else if h >= 9.0 || area >= 400.0 { &LOWS } else { &WALLS }, seed), 0.12)
    };
    let j = 1.0 + (seed * 7919.0 % 1.0 - 0.5) * by;
    c.map(|v| (v * j).min(1.0))
}
pub fn roof_colour(h: f64, area: f64, seed: f64) -> S { one(if h >= 9.0 || area >= 400.0 { &FLATS } else { &ROOFS }, seed) }
