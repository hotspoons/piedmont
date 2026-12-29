//! The names on buildings (`world/shopsigns.ts`): a board over a shop's window, letters along the band of a row of shops, a
//! plate at an office's door, an awning or a small sign over the pavement on some. Only who the map says is there: a
//! front whose tenant nobody mapped stays bare. A letter is a flat piece that knows what it lies on and paints that
//! wherever it is not ink (shaders/joinery.wgsl), so nothing has to be cut out or sorted. A brand's own logo stands in
//! place of its name where the map's `logos.json` has one (`world/logosigns.ts`); a map that is handed out has none.
use crate::{building::*, drives::Town, house::Build, shops::Village};
use ab_glyph::{Font, FontRef, PxScale, ScaleFont, VariableFont};
use piedmont_core::Long;
use piedmont_engine::{part::Poi, plan::{within, Building}};
use piedmont_render::{Lamp, Level};
use std::{collections::{HashMap, HashSet}, sync::LazyLock};

/* ---- the sheet of letters ---- */
const SHEET: [u32; 2] = [2048, 1024];
/// dots: how high a line of it is, and how much is left empty round a letter
const LINE: u32 = 60;
const ROOM: u32 = 6;
/// how much of a line the font's own square takes
const EM: f32 = 0.72;
/// where on the sheet a letter is, in parts of it, and how wide against a line's height
#[derive(Clone, Copy)]
struct Cut { uv: [f64; 4], wide: f64 }
struct Sheet { dots: Vec<u8>, cuts: HashMap<(u8, char), Cut> }
static LETTERS: LazyLock<Sheet> = LazyLock::new(|| {
    let mut road = FontRef::try_from_slice(include_bytes!("../../../../apps/game/src/assets/fonts/overpass.ttf")).expect("a font of ours");
    road.set_variation(b"wght", 800.0);
    let fonts = [road, FontRef::try_from_slice(crate::letters::SEMI).expect("a font of ours"), FontRef::try_from_slice(include_bytes!("../fonts/IBMPlexSans-Regular.ttf")).expect("a font of ours")];
    let [w, h] = SHEET;
    let (mut dots, mut cuts) = (vec![0u8; (w * h) as usize], HashMap::new());
    let (mut x, mut y) = (0, 0);
    for (f, font) in fonts.iter().enumerate() {
        let scale = PxScale::from(LINE as f32 * EM * font.height_unscaled() / font.units_per_em().unwrap_or(1000.0));
        let s = font.as_scaled(scale);
        for c in (32u8..127).map(char::from).chain('\u{c0}'..='\u{ff}').chain(['\u{2019}', '\u{2013}', '\u{b0}']) {
            let id = font.glyph_id(c);
            if id.0 == 0 { continue }
            let wide = s.h_advance(id);
            let cells = wide.ceil() as u32 + 2 * ROOM;
            if x + cells > w { x = 0; y += LINE + ROOM }
            if y + LINE + ROOM > h { break }
            // (its foot is a little under the middle, so that capitals stand in the middle of a line)
            let o = font.outline_glyph(id.with_scale_and_position(scale, ab_glyph::point((x + ROOM) as f32, (y as f32 + LINE as f32 * (0.5 + EM * 0.35)).round())));
            if let Some(o) = o { let b = o.px_bounds(); o.draw(|i, j, v| { let (i, j) = (i as i32 + b.min.x as i32, j as i32 + b.min.y as i32); if (x as i32..(x + cells) as i32).contains(&i) && (y as i32..(y + LINE + ROOM) as i32).contains(&j) { let d = &mut dots[j as usize * w as usize + i as usize]; *d = (*d).max((v.clamp(0.0, 1.0) * 255.0).round() as u8) } }) }
            let from = f64::from(x + ROOM);
            cuts.insert((f as u8, c), Cut { uv: [from / f64::from(w), f64::from(y) / f64::from(h), (from + f64::from(wide)) / f64::from(w), f64::from(y + LINE) / f64::from(h)], wide: f64::from(wide) / f64::from(LINE) });
            x += cells;
        }
        (x, y) = (0, y + LINE + ROOM);
    }
    Sheet { dots, cuts }
});
/// the sheet and its smaller copies, a byte a dot
pub fn sheet() -> Vec<Level> {
    let mut all = vec![Level { size: SHEET, rgba: LETTERS.dots.clone() }];
    // (no further: the letters would run into each other, and from there a name is a blur)
    for _ in 0..4 {
        let l = &all[all.len() - 1];
        let [w, h] = l.size.map(|v| v / 2);
        let at = |x: u32, y: u32| u32::from(l.rgba[(y * l.size[0] + x) as usize]);
        let rgba = (0..w * h).map(|i| { let (x, y) = (i % w * 2, i / w * 2); ((at(x, y) + at(x + 1, y) + at(x, y + 1) + at(x + 1, y + 1) + 2) / 4) as u8 }).collect();
        all.push(Level { size: [w, h], rgba });
    }
    all
}
/// how long a word is in lines' heights
fn long(face: u8, s: &str) -> f64 { s.chars().filter_map(|c| LETTERS.cuts.get(&(face, c))).map(|c| c.wide).sum() }

/* ---- logos ---- */
/// one on the sheet of them; `light`, `dark`: does it read on a board like that; `back`: the board it is best on, as light
#[derive(Clone, Debug)]
struct Face { uv: [f64; 4], aspect: f64, light: bool, dark: bool, back: S }
#[derive(Default)]
pub struct Logos { pub file: String, faces: Vec<Face>, places: HashMap<String, Vec<(P, usize)>> }
impl Logos {
    /// none: there are none, which is no error
    pub fn read(b: &[u8]) -> Option<Logos> {
        let d: serde_json::Value = serde_json::from_slice(b).ok()?;
        let n = |v: &serde_json::Value| v.as_f64().unwrap_or(0.0);
        let (w, h) = (n(&d["size"][0]).max(1.0), n(&d["size"][1]).max(1.0));
        let faces: Vec<Face> = d["logos"].as_array()?.iter().map(|l| { let a = [0, 1, 2, 3].map(|i| n(&l["at"][i])); Face { uv: [a[0] / w, a[1] / h, (a[0] + a[2]) / w, (a[1] + a[3]) / h], aspect: a[2] / a[3].max(1.0), light: l["light"] == true, dark: l["dark"] == true, back: [0, 1, 2].map(|i| n(&l["back"][i])) } }).collect();
        let mut places: HashMap<String, Vec<(P, usize)>> = HashMap::new();
        for p in d["places"].as_array()? { let i = n(&p[3]) as usize; if i < faces.len() { places.entry(p[2].as_str()?.into()).or_default().push(([n(&p[0]), n(&p[1])], i)) } }
        (d["v"] == 1 && !faces.is_empty() && !places.is_empty()).then(|| Logos { file: d["file"].as_str().unwrap_or("").into(), faces, places })
    }
    /// by place and not by name alone: a shop of its own may have a chain's name
    fn find(&self, name: &str, lo: P, hi: P) -> Option<&Face> { self.places.get(name)?.iter().find(|(p, _)| (0..2).all(|i| p[i] >= lo[i] - 1.5 && p[i] <= hi[i] + 1.5)).map(|(_, i)| &self.faces[*i]) }
}
/// how wide and high one is on a sign: a long one is as tall as lettering, a round one fills the board
fn fit(aspect: f64, tallest: f64, room: f64) -> P { let h = tallest.min((1.6 / aspect).sqrt().max(0.42)).min(room / aspect); [h * aspect, h] }

/* ---- which name goes where ---- */
/// What is asked of a building. `over`: how high its names go, m; `row`: is it a row of shops; `village`: the shingled kind; `key`: a corner that is the whole building's
pub struct Host<'a> { pub b: &'a Building, pub ring: Vec<P>, pub over: f64, pub row: bool, pub village: Option<&'a Village>, pub key: P }
/// `at`: its middle on the wall; `n`: outward; `room`: the most the wall leaves it; `row`: letters on the band of a row, which is drawn with the first of them on each wall (its middle along from here, and how long it is)
struct Sign<'a> { text: String, board: bool, at: S, n: P, along: f64, room: f64, letter: f64, seed: f64, row: bool, band: Option<P>, logo: Option<&'a Face> }
const LOGO: f64 = 0.72;
fn frac(x: f64) -> f64 { x - x.floor() }
/// `buildingKey` of world/facades.ts
pub fn key(ring: &[P]) -> u32 {
    let q = |i: usize| (ring.iter().map(|p| p[i]).sum::<f64>() / ring.len().max(1) as f64 * 10.0 + 0.5).floor() as i64 as i32;
    let h = q(0).wrapping_mul(374_761_393) ^ q(1).wrapping_mul(668_265_263);
    let h = (h ^ (h as u32 >> 13) as i32).wrapping_mul(1_274_126_177);
    (h ^ (h as u32 >> 16) as i32) as u32
}
/// a name short enough to go over a door: what comes before a dash or a bracket, or nothing
fn short(name: &str) -> Option<String> {
    let mut end = name.find('(').unwrap_or(name.len());
    for (i, c) in name.char_indices() { if matches!(c, '-' | '\u{2013}' | '\u{2014}' | '|') && i > 0 && name[..i].ends_with(char::is_whitespace) { end = end.min(i) } }
    let t = name[..end].split_whitespace().collect::<Vec<_>>().join(" ");
    (2..=44).contains(&t.chars().count()).then_some(t)
}
struct Side { a: P, len: f64, e: P, far: f64, taken: Vec<P> }
/// Where a name goes on a wall that is not all one face: the middle and the width of its place, wholly on one of `faces` and clear of
/// what is `taken`, near where it wanted to be. It moves before it shrinks, and shrinks to no less than half.
fn spot(faces: &[P], taken: &[P], at: f64, want: f64) -> Option<P> {
    let mut free: Vec<P> = faces.iter().map(|f| [f[0] + 0.4, f[1] - 0.4]).collect();
    for t in taken { free = free.iter().flat_map(|f| [[f[0], f[1].min(t[0] - 0.5)], [f[0].max(t[1] + 0.5), f[1]]]).filter(|f| f[1] > f[0]).collect() }
    let fits = free.iter().filter_map(|f| { let room = want.min(f[1] - f[0]); (room >= want * 0.5).then(|| [at.clamp(f[0] + room / 2.0, (f[1] - room / 2.0).max(f[0] + room / 2.0)), room]) });
    let cost = |p: &P| (p[0] - at).abs() + (want - p[1]) * 3.0;
    fits.min_by(|a, b| cost(a).total_cmp(&cost(b)))
}
fn plan<'a>(h: &Host, pois: &[&Poi], town: &Town, logos: Option<&'a Logos>) -> Vec<Sign<'a>> {
    let r = ccw(&h.ring);
    let reach = if h.row { 160.0 } else { 60.0 };
    let mut sides: Vec<Side> = (0..r.len()).map(|i| {
        let (a, c) = (r[i], r[(i + 1) % r.len()]);
        let len = (c[0] - a[0]).long(c[1] - a[1]).max(1e-6);
        let e = [(c[0] - a[0]) / len, (c[1] - a[1]) / len];
        let m = [(a[0] + c[0]) / 2.0 + e[1] * 1.5, (a[1] + c[1]) / 2.0 - e[0] * 1.5];
        // a wall that looks away from its nearest street is a back or a party wall
        let far = (len > 3.0).then(|| town.lane(m, reach)).flatten().map_or(f64::INFINITY, |s| { let d = (s[0] - m[0]).long(s[1] - m[1]); if ((s[0] - m[0]) * e[1] - (s[1] - m[1]) * e[0]) / d.max(1e-6) > 0.25 { d } else { f64::INFINITY } });
        Side { a, len, e, far, taken: vec![] }
    }).collect();
    // (a village has one front, before whatever steps its footprint has, and gables stand out of it)
    let faces = h.village.map(|v| { sides = vec![Side { a: v.f.o, len: v.f.l, e: v.f.u, far: 0.0, taken: vec![] }]; v.faces() });
    let id = f64::from(key(&r) % 9973);
    let mut out: Vec<(usize, Sign)> = vec![];
    let mut place = |text: &str, p: P, trade: bool, logo: Option<&'a Face>| -> bool {
        let score = |w: &Side| { let s = ((p[0] - w.a[0]) * w.e[0] + (p[1] - w.a[1]) * w.e[1]).clamp(0.0, w.len); (p[0] - w.a[0] - w.e[0] * s).long(p[1] - w.a[1] - w.e[1] * s) + w.far * 0.8 - w.len.min(20.0) * 0.2 };
        let Some(i) = (0..sides.len()).filter(|i| sides[*i].len >= 3.4 && sides[*i].far <= reach).min_by(|a, b| score(&sides[*a]).total_cmp(&score(&sides[*b]))) else { return false };
        let w = &mut sides[i];
        let letter = if trade { 0.42 } else { 0.5 };
        let want = (w.len - 1.2).min(logo.map_or(text.chars().count() as f64 * letter * 0.62 + 0.8, |l| fit(l.aspect, LOGO, f64::INFINITY)[0] + 0.6).max(2.2));
        let at = ((p[0] - w.a[0]) * w.e[0] + (p[1] - w.a[1]) * w.e[1]).max(want / 2.0 + 0.5).min(w.len - want / 2.0 - 0.5);
        if let Some(faces) = &faces {
            let Some([s, room]) = spot(faces, &w.taken, at, want) else { return false };
            w.taken.push([s - room / 2.0, s + room / 2.0]);
            let seed = frac((id + s * 12.9898).sin() * 43758.5453);
            out.push((i, Sign { text: text.into(), board: trade, at: [w.a[0] + w.e[0] * s, w.a[1] + w.e[1] * s, h.over], n: [w.e[1], -w.e[0]], along: s, room, letter, seed, row: h.row, band: None, logo }));
            return true;
        }
        // along the wall from where it wanted to be, to the first gap that takes it
        for k in 0..14 {
            let s = at + if k % 2 == 1 { 1.0 } else { -1.0 } * f64::from((k + 1) / 2) * 2.4;
            if s - want / 2.0 < 0.4 || s + want / 2.0 > w.len - 0.4 || w.taken.iter().any(|t| s + want / 2.0 + 0.5 > t[0] && s - want / 2.0 - 0.5 < t[1]) { continue }
            w.taken.push([s - want / 2.0, s + want / 2.0]);
            let seed = frac((id + s * 12.9898).sin() * 43758.5453);
            out.push((i, Sign { text: text.into(), board: trade, at: [w.a[0] + w.e[0] * s, w.a[1] + w.e[1] * s, h.over], n: [w.e[1], -w.e[0]], along: s, room: want, letter, seed, row: h.row, band: None, logo }));
            return true;
        }
        false
    };
    let (mut said, mut trades) = (HashSet::new(), 0);
    let find = |name: &str, lo: P, hi: P| logos.and_then(|l| l.find(name, lo, hi));
    for p in pois {
        // (the offices upstairs do not each have a board on the street)
        if !within(&r, p.at[0], p.at[1]) || !p.trade && !said.is_empty() || trades > 10 { continue }
        let Some(text) = short(&p.name).filter(|t| !said.contains(t)) else { continue };
        if place(&text, p.at, p.trade, find(&p.name, p.at, p.at)) { said.insert(text); trades += i32::from(p.trade) }
    }
    if let Some(own) = short(h.b.tag("name")).filter(|t| !said.contains(t)) {
        let of = |i: usize, f: fn(f64, f64) -> f64| r.iter().map(|p| p[i]).reduce(f).unwrap_or(0.0);
        let mid = [0, 1].map(|i| r.iter().map(|p| p[i]).sum::<f64>() / r.len() as f64);
        place(&own, mid, !h.b.tag("shop").is_empty() || piedmont_engine::part::trade(&format!("amenity={}", h.b.tag("amenity"))), find(h.b.tag("name"), [of(0, f64::min), of(1, f64::min)], [of(0, f64::max), of(1, f64::max)]));
    }
    if h.row {
        // the front is every wall that looks at the car park, however the bays step in and out; one with a name on it has a band
        let near = sides.iter().filter(|w| w.len > 8.0).map(|w| w.far).fold(f64::INFINITY, f64::min);
        let mut had = HashSet::new();
        for (i, s) in &mut out {
            s.letter = if h.village.is_some() { 0.46 } else { 0.5 };
            let w = &sides[*i];
            if h.village.is_none() && w.len >= 5.0 && w.far <= near + 18.0 && w.far <= 160.0 && had.insert(*i) { s.band = Some([w.len / 2.0 - s.along, w.len - 0.5]) }
        }
    }
    out.into_iter().map(|s| s.1).collect()
}

/* ---- and what it looks like ---- */
// (as light, not as a screen shows them)
const BOARDS: [S; 8] = [[0.012, 0.014, 0.016], [0.010, 0.035, 0.026], [0.012, 0.022, 0.060], [0.085, 0.012, 0.012], [0.50, 0.49, 0.45], [0.045, 0.028, 0.016], [0.16, 0.055, 0.012], [0.020, 0.055, 0.070]];
/// the band of a row of shops, and the colours of letters that read on it
const BANDS: [(S, &[S]); 4] = [
    ([0.52, 0.48, 0.40], &[[0.42, 0.02, 0.02], [0.02, 0.05, 0.30], [0.01, 0.14, 0.05], [0.03, 0.03, 0.03]]),
    ([0.60, 0.59, 0.55], &[[0.45, 0.02, 0.02], [0.02, 0.06, 0.34], [0.02, 0.15, 0.07]]),
    ([0.06, 0.09, 0.08], &[[0.8, 0.78, 0.72], [0.75, 0.5, 0.08], [0.8, 0.78, 0.72]]),
    ([0.30, 0.22, 0.15], &[[0.8, 0.78, 0.72], [0.75, 0.55, 0.15]]),
];
fn pick<T: Copy>(l: &[T], seed: f64) -> T { l[(frac(seed) * l.len() as f64) as usize % l.len()] }
/// light as a screen shows it, which is how `Build` takes its colours
fn shown(c: S) -> S { c.map(|v| if v <= 0.003_130_8 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 }) }
/// what a letter lies on: a colour, or siding with its own numbers (`Village::siding_at`)
#[derive(Clone, Copy)]
enum On { Flat(S), Siding(S, f64, [f64; 4]) }
/// a sign's own axes: along the wall as one reads it, out of it, and up
#[derive(Clone, Copy)]
struct Axes { o: S, n: P }
impl Axes { fn at(&self, s: f64, out: f64, up: f64) -> S { [self.o[0] - self.n[1] * s + self.n[0] * out, self.o[1] + self.n[0] * s + self.n[1] * out, self.o[2] + up] } }

impl Build {
    fn lit(&mut self, p: &[S], c: S) { self.plain(p, shown(c)) }
    /// a piece with ink on it, its corners against the clock from the bottom left; `code`: 28 a letter, 29 a logo
    fn ink(&mut self, p: [S; 4], code: f64, uv: [f64; 4], ink: S, glow: f64, on: On) {
        let ink = ink.iter().fold(0.0, |a, c| a * 256.0 + (c.sqrt() * 255.0).round());
        let (tint, own, wall) = match on { On::Flat(c) => (shown(c), -1.0, [0.0; 4]), On::Siding(c, seed, w) => (c, seed, w) };
        let l = (p[1][0] - p[0][0]).long(p[1][1] - p[0][1]);
        self.face(&p, tint, |i| { let r = i == 1 || i == 2; ([wall[0] + if r { l } else { 0.0 }, wall[1], wall[2], wall[3]], [code, ink, glow, own], [uv[if r { 2 } else { 0 }], uv[if i > 1 { 1 } else { 3 }]]) });
    }
    /// a word in the middle of a sign, `h` m to a line and drawn in to `room`; `on`: what is behind it at a place along, and how far out
    fn word(&mut self, x: &Axes, s: &str, face: u8, [h, room]: P, ink: S, glow: f64, on: impl Fn(f64) -> (f64, On)) {
        let all = long(face, s) * h;
        // (first a little narrower, as sign writers do, then smaller)
        let (slim, k) = ((room / all).clamp(0.82, 1.0), (room / (all * 0.82)).min(1.0));
        let (h, w) = (h * k, h * k * slim);
        let mut at = -long(face, s) * w / 2.0;
        for c in s.chars() {
            let Some(c) = LETTERS.cuts.get(&(face, c)) else { continue };
            let (a, b) = (at, at + c.wide * w);
            at = b;
            let (out, on) = on((a + b) / 2.0);
            let on = match on { On::Siding(t, seed, m) => On::Siding(t, seed, [m[0] - (b - a) / 2.0, m[1], m[2], m[3]]), o => o };
            self.ink([x.at(a, out, -h / 2.0), x.at(b, out, -h / 2.0), x.at(b, out, h / 2.0), x.at(a, out, h / 2.0)], 28.0, c.uv, ink, glow, on);
        }
    }
    /// a flat box on a wall: half its width and height, and from where to where it stands out
    fn panel(&mut self, x: &Axes, w: P, h: P, [i, o]: P, c: S) {
        let ([l, r], [lo, hi]) = (w, h);
        self.lit(&[x.at(l, o, lo), x.at(r, o, lo), x.at(r, o, hi), x.at(l, o, hi)], c);
        self.lit(&[x.at(l, i, hi), x.at(l, o, hi), x.at(r, o, hi), x.at(r, i, hi)], c);
        self.lit(&[x.at(l, i, lo), x.at(r, i, lo), x.at(r, o, lo), x.at(l, o, lo)], c);
        self.lit(&[x.at(r, o, lo), x.at(r, i, lo), x.at(r, i, hi), x.at(r, o, hi)], c);
        self.lit(&[x.at(l, i, lo), x.at(l, o, lo), x.at(l, o, hi), x.at(l, i, hi)], c);
    }
    /// all the names of one building, and the light that falls from its windows at night
    pub fn names(&mut self, h: &Host, pois: &[&Poi], town: &Town, logos: Option<&Logos>, lamps: &mut Vec<Lamp>) {
        let tone = frac(f64::from(key(&[h.key]) % 9973) * 0.618_033_9);
        for s in plan(h, pois, town, logos) {
            let x = Axes { o: s.at, n: s.n };
            let (band, inks) = pick(&BANDS, tone);
            let board = s.logo.map_or_else(|| pick(&BOARDS, s.seed * 29.0), |l| l.back);
            let dark = board[0] < 0.3;
            let line = s.letter / f64::from(EM);
            let face = if s.board || s.row { [0, 1, 0, 1, 2][(frac(s.seed * 13.0) * 5.0) as usize % 5] } else { 2 };
            // (a third of them are all capitals; a name of one word more often)
            let text = if frac(s.seed * 17.0) < if s.text.contains(' ') { 0.25 } else { 0.45 } { s.text.to_uppercase() } else { s.text.clone() };
            if let Some([mid, long]) = s.band {
                let (l, e) = (mid - long / 2.0, mid + long / 2.0);
                self.panel(&x, [l, e], [-0.52, 0.52], [0.0, 0.22], band);
                // a thin coping, so the top edge reads against the wall behind
                self.panel(&x, [l, e], [0.45, 0.53], [0.2, 0.25], band.map(|v| v * 0.45));
            }
            // how far along the front of its row a village's sign is
            let along = h.village.map(|v| (s.at[0] - v.f.o[0]) * v.f.u[0] + (s.at[1] - v.f.o[1]) * v.f.u[1]);
            let behind = |a: f64| match (h.village, along) { (Some(v), Some(o)) => { let (out, m) = v.siding_at(o + a); (out + 0.02, On::Siding(v.siding, v.seed, m)) } _ => (0.235, On::Flat(band)) };
            if let Some(l) = s.logo {
                let [w, t] = fit(l.aspect, if s.row { 0.84 } else { LOGO }, s.room - 0.3);
                let (mut back, mut out) = (board, 0.105);
                if s.row {
                    // fixed to the band as it is where it reads there, in a case of its own where it does not
                    const DEEP: f64 = 0.22;
                    if h.village.is_none() && if band[1] > 0.4 { l.light } else { l.dark } { back = band; out = 0.235 } else { self.panel(&x, [-w / 2.0 - 0.1, w / 2.0 + 0.1], [-(t / 2.0 + 0.08).min(0.5), (t / 2.0 + 0.08).min(0.5)], [0.0, DEEP + 0.12], board); out = DEEP + 0.135 }
                } else if s.board { let t = (t / 2.0 + 0.06).max(0.35); self.panel(&x, [-s.room / 2.0, s.room / 2.0], [-t, t], [0.0, 0.09], board) }
                else { self.panel(&x, [-w / 2.0 - 0.12, w / 2.0 + 0.12], [-t / 2.0 - 0.1, t / 2.0 + 0.1], [0.0, 0.05], board); out = 0.065 }
                self.ink([x.at(-w / 2.0, out, -t / 2.0), x.at(w / 2.0, out, -t / 2.0), x.at(w / 2.0, out, t / 2.0), x.at(-w / 2.0, out, t / 2.0)], 29.0, l.uv, [0.0; 3], if s.row { 2.2 } else if s.board { 1.2 } else { 0.35 }, On::Flat(back));
            } else if s.row {
                let ink = pick(if h.village.is_some() { BANDS[0].1 } else { inks }, s.seed * 31.0);
                self.word(&x, &text, face, [line, s.room - 0.1], ink, 2.2, behind);
            } else if s.board {
                self.panel(&x, [-s.room / 2.0, s.room / 2.0], [-0.35, 0.35], [0.0, 0.09], board);
                let ink = if !dark { [0.02, 0.02, 0.022] } else if frac(s.seed * 31.0) > 0.7 { [0.72, 0.50, 0.16] } else { [0.78, 0.76, 0.70] };
                self.word(&x, &text, face, [line, s.room - 0.3], ink, 1.0, |_| (0.105, On::Flat(board)));
            } else {
                // a plate at the door: letters alone would have to be cut out of whatever wall there is
                let bronze = frac(s.seed * 31.0) > 0.5;
                let (plate, ink) = if bronze { ([0.05, 0.035, 0.02], [0.62, 0.46, 0.2]) } else { ([0.44, 0.42, 0.37], [0.025, 0.022, 0.018]) };
                let w = (long(2, &s.text) * line).min(s.room - 0.3) / 2.0 + 0.18;
                self.panel(&x, [-w, w], [-line * 0.55, line * 0.55], [0.0, 0.04], plate);
                self.word(&x, &s.text, 2, [line, s.room - 0.3], ink, 0.35, |_| (0.055, On::Flat(plate)));
            }
            let loose = s.board && !s.row;
            if loose && s.seed > 0.62 {
                let (w, top, foot, out) = (s.room / 2.0 + 0.1, -0.42, -1.05, 1.15);
                let c = if dark { board.map(|v| v * 2.2 + 0.02) } else { [0.13, 0.02, 0.018] };
                let strips = (w * 2.0 / 0.5).round().max(2.0);
                for i in 0..strips as usize {
                    let (a, b) = (-w + 2.0 * w * i as f64 / strips, -w + 2.0 * w * (i + 1) as f64 / strips);
                    let c = if i % 2 == 1 && frac(s.seed * 41.0) > 0.5 { [0.55, 0.53, 0.48] } else { c };
                    self.lit(&[x.at(a, out, foot), x.at(b, out, foot), x.at(b, 0.02, top), x.at(a, 0.02, top)], c);
                    self.lit(&[x.at(b, out, foot), x.at(a, out, foot), x.at(a, 0.02, top), x.at(b, 0.02, top)], c.map(|v| v * 0.6));
                    self.lit(&[x.at(a, out, foot - 0.24), x.at(b, out, foot - 0.24), x.at(b, out, foot), x.at(a, out, foot)], c);
                }
            }
            if loose && frac(s.seed * 7.0) > 0.6 {
                // hung at right angles, read by whoever walks along
                let (e, y0, y1, d0, d1) = (s.room / 2.0 - 0.2, -1.0, -0.5, 0.25, 1.25);
                for side in [1.0, -1.0] {
                    let own = Axes { o: x.at(e + side * 0.03, (d0 + d1) / 2.0, (y0 + y1) / 2.0), n: [-s.n[1] * side, s.n[0] * side] };
                    let (w, t) = ((d1 - d0) / 2.0, (y1 - y0) / 2.0);
                    self.lit(&[own.at(-w, 0.0, -t), own.at(w, 0.0, -t), own.at(w, 0.0, t), own.at(-w, 0.0, t)], board);
                    if let Some(l) = s.logo { let [w, t] = fit(l.aspect, 0.4, w * 2.0 - 0.12); self.ink([own.at(-w / 2.0, 0.012, -t / 2.0), own.at(w / 2.0, 0.012, -t / 2.0), own.at(w / 2.0, 0.012, t / 2.0), own.at(-w / 2.0, 0.012, t / 2.0)], 29.0, l.uv, [0.0; 3], 0.8, On::Flat(board)) }
                    else { self.word(&own, &text, face, [0.34, w * 2.0 - 0.12], if dark { [0.78, 0.76, 0.70] } else { [0.02, 0.02, 0.022] }, 0.8, |_| (0.012, On::Flat(board))) }
                }
            }
            if s.board || s.row {
                let (p, warm) = (x.at(0.0, 1.6, -0.9), frac(s.seed * 5.0) as f32);
                lamps.push(Lamp { at: [p[0] as f32, p[2] as f32, -p[1] as f32], range: 9.0, dir: [0.0, -1.0, 0.0], inner: -2.0, colour: [13.0, 10.5 + warm, 6.5 + warm * 4.0], outer: -3.0, glass: [0.0; 3], wide: 0.0 });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_name_is_what_goes_over_a_door() {
        for (a, b) in [("Blue Dolphin", Some("Blue Dolphin")), ("Giant - Crofton (Pharmacy)", Some("Giant")), ("7-Eleven", Some("7-Eleven")), ("Hall(way)", Some("Hall")), ("X", None), ("  A   B ", Some("A B"))] { assert_eq!(short(a).as_deref(), b, "{a}") }
        assert_eq!(short(&"long ".repeat(12)), None);
    }
    #[test]
    fn a_name_stands_on_one_face() {
        let faces = [[0.0, 8.0], [8.4, 20.0], [20.4, 28.0]];
        // over an edge: moved off it; no wider than what is left: drawn in; nothing left: none
        let mut taken = vec![];
        for (at, want) in [(8.0, 5.0), (19.0, 6.0), (24.0, 9.0), (14.0, 12.0), (10.0, 4.0), (3.0, 7.0)] {
            let Some([s, w]) = spot(&faces, &taken, at, want) else { continue };
            assert!(w <= want && w >= want * 0.5);
            assert!(faces.iter().any(|f| s - w / 2.0 >= f[0] + 0.399 && s + w / 2.0 <= f[1] - 0.399), "{s} {w}");
            assert!(taken.iter().all(|t: &P| s + w / 2.0 <= t[0] - 0.499 || s - w / 2.0 >= t[1] + 0.499), "{s} {w} {taken:?}");
            taken.push([s - w / 2.0, s + w / 2.0]);
        }
        assert!(taken.len() >= 3, "{taken:?}");
        assert!(spot(&faces, &[[0.0, 28.0]], 5.0, 3.0).is_none() && spot(&faces, &[], 5.0, 40.0).is_none());
    }
    #[test]
    fn every_letter_is_on_the_sheet() {
        for f in 0..3u8 { for c in "ABCXYZabcxyz0189&'.,-!é\u{2019}".chars() {
            let l = LETTERS.cuts.get(&(f, c)).unwrap_or_else(|| panic!("{c} of {f}"));
            let [x0, y0, x1, y1] = [l.uv[0] * 2048.0, l.uv[1] * 1024.0, l.uv[2] * 2048.0, l.uv[3] * 1024.0].map(|v| v.round() as usize);
            let ink = (y0..y1).flat_map(|y| (x0..x1).map(move |x| y * 2048 + x)).filter(|i| LETTERS.dots[*i] > 127).count();
            assert!(ink > 8 && y1 <= 1024 && l.wide > 0.1 && l.wide < 0.95, "{c} of {f}: {ink} dots, {} wide", l.wide);
        } }
        let s = sheet();
        assert!(s.len() == 5 && s.iter().all(|l| l.rgba.len() == (l.size[0] * l.size[1]) as usize));
    }
}
