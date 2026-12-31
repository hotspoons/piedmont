//! Letters, from the outlines of two fonts: IBM Plex Sans on the picture, as dots on a sheet the card keeps, and Overpass on
//! signs, as flat shapes that stand in the world. Both are under the SIL Open Font License (fonts/).
use ab_glyph::{Font, FontRef, Glyph, Outline, OutlineCurve, OutlinedGlyph, PxScale, PxScaleFactor, VariableFont};
use piedmont_render::Rect;
use std::{cell::{Cell, RefCell}, collections::HashMap, rc::Rc};

type P = [f64; 2];
/// dots each way of the sheet, to begin with
pub const SHEET: u32 = 2048;
/// the heavier one, whose outlines the map's names are made of too
pub(crate) const SEMI: &[u8] = include_bytes!("../fonts/IBMPlexSans-SemiBold.ttf");
/// how many places between two dots a letter can begin at: letters stand unevenly without, large ones too
const PARTS: f32 = 4.0;
/// dots: a letter larger than this is cut in this size and drawn larger, with its edges made sharp again (rect.wgsl)
const BIG: f32 = 170.0;
/// the most the sheet grows to, and how many lines are remembered as they were set
const MOST: u32 = 4096;
const LINES: usize = 4000;
/// the pictures of the menu, which are written as letters no font has: outlines in a box of 512, drawn at their true size (tools/map-icons.mjs; Phosphor, MIT)
const ICONS: &str = include_str!("style/icons.txt");
const FIRST: u32 = 0xe000;
fn icons() -> &'static [&'static str] { static ALL: std::sync::OnceLock<Vec<&'static str>> = std::sync::OnceLock::new(); ALL.get_or_init(|| ICONS.lines().collect()) }
/// the lines of those that stand for ways to get about, which the map has too
pub(crate) fn ways() -> impl Iterator<Item = &'static str> { icons().iter().copied().filter(|l| l.starts_with("m-")) }
/// its own name, if there is one that is called so
pub(crate) fn named(name: &str) -> Option<&'static str> { icons().iter().filter_map(|l| l.split(' ').next()).find(|n| *n == name) }
pub(crate) fn icon(name: &str) -> Option<char> { icons().iter().position(|l| l.split(' ').next() == Some(name)).and_then(|n| char::from_u32(FIRST + n as u32)) }
fn drawn(c: char) -> Option<&'static str> { (c as u32).checked_sub(FIRST).and_then(|n| icons().get(n as usize).copied()) }

/// `from` and `size` on the sheet, and where its top left corner is from where it is written
#[derive(Clone, Copy, Debug)]
pub struct Cut { pub from: [u16; 2], pub size: [u16; 2], pub off: [f32; 2], /** so many times larger than on the sheet; 0: dot for dot */ pub k: f32 }
impl Cut {
    /// where `put` said, from where the line stands, `foot` dots down a picture of that size
    pub(crate) fn laid(self, [x, y]: [f32; 2], foot: f32, [sx, sy]: [f32; 2], ink: [f32; 4]) -> Rect {
        let ([w, h], [l, t]) = (self.size.map(f32::from), self.from.map(f32::from));
        if self.k == 0.0 { return Rect { at: [x / sx, (foot + y) / sy, w / sx, h / sy], ink, uv: [l, t, w, h], ..Rect::default() } }
        // (half a dot more on each side, for an edge that is between two of them)
        let k = self.k;
        Rect { at: [(x - k / 2.0) / sx, (foot + y - k / 2.0) / sy, (w + 1.0) * k / sx, (h + 1.0) * k / sy], ink, uv: [l - 0.5, t - 0.5, w + 1.0, h + 1.0], src: [k, 0.0, 0.0, 0.0], ..Rect::default() }
    }
}
/// a letter of a font by its number there, or a picture
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum Sign { Letter(u16), Icon(char) }
/// a line as its font sets it, pairs drawn together: what stands where, and how long all is, in parts of its size
#[derive(Debug, Default)]
struct Line { signs: Vec<(Sign, [f32; 2])>, long: f32, /** the font that has all of its letters */ hand: Option<Hand> }
/// Writes on the sheet what is asked for the first time, row under row. When it is full the next picture has a larger one, or begins it again.
pub struct Pen { /** none: it is not there (yet) */ fonts: Vec<Option<(FontRef<'static>, rustybuzz::Face<'static>)>>, lines: RefCell<Vec<HashMap<String, Rc<Line>>>>, cuts: HashMap<(Sign, Hand, u32, u8), Option<Cut>>, at: [u32; 3], full: bool, pub side: u32, pub sheet: Vec<u8>, /** another whenever the sheet is */ pub stamp: u64, /** the stamp this picture began with, and the first row that is new since */ pub since: (u64, u32), /** What may still be made now, in dots of letters: what is asked for before anybody is to see it is made in many small parts. None: all that is needed. */ pub budget: Cell<Option<i64>>, /** something was left out for that */ pub short: Cell<bool> }
fn open(n: usize) -> Option<(FontRef<'static>, rustybuzz::Face<'static>)> { let b = held(n)?; Some((FontRef::try_from_slice(b).ok()?, rustybuzz::Face::from_slice(b, 0)?)) }
impl Default for Pen {
    fn default() -> Self {
        let fonts: Vec<_> = (0..HANDS.len()).map(open).collect();
        Pen { lines: RefCell::new(fonts.iter().map(|_| HashMap::new()).collect()), fonts, cuts: HashMap::new(), at: [0; 3], full: false, side: SHEET, sheet: vec![0; (SHEET * SHEET) as usize], stamp: 1, since: (0, 0), budget: Cell::new(None), short: Cell::new(false) }
    }
}
/// Which of the fonts: the plain one and the heavier one, as true and false have them, and those of the three looks (`style/three.rs`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Hand(pub u8);
impl From<bool> for Hand { fn from(b: bool) -> Hand { Hand(u8::from(b)) } }
/// (tools/fonts.py makes those of the looks: they have the letters that are used, drawn in one way each)
const HANDS: [&str; 10] = ["IBMPlexSans-Regular", "IBMPlexSans-SemiBold", "Fraunces-Title", "Fraunces-Text", "Archivo-Broad", "Archivo-Firm", "Archivo-Even", "LeagueGothic", "BarlowCondensed-Medium", "BarlowCondensed-SemiBold"];
/// Those that are there. A page has only the first two in it and fetches the others when a menu is drawn with them (`bring`).
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
static HELD: [std::sync::OnceLock<&'static [u8]>; 10] = [const { std::sync::OnceLock::new() }; 10];
fn held(n: usize) -> Option<&'static [u8]> {
    match n { 0 => return Some(include_bytes!("../fonts/IBMPlexSans-Regular.ttf")), 1 => return Some(SEMI), _ => {} }
    #[cfg(not(target_arch = "wasm32"))]
    { Some([&include_bytes!("../fonts/Fraunces-Title.ttf")[..], include_bytes!("../fonts/Fraunces-Text.ttf"), include_bytes!("../fonts/Archivo-Broad.ttf"), include_bytes!("../fonts/Archivo-Firm.ttf"), include_bytes!("../fonts/Archivo-Even.ttf"), include_bytes!("../fonts/LeagueGothic.ttf"), include_bytes!("../fonts/BarlowCondensed-Medium.ttf"), include_bytes!("../fonts/BarlowCondensed-SemiBold.ttf")][n - 2]) }
    #[cfg(target_arch = "wasm32")]
    { HELD[n].get().copied() }
}
/// the file of a font that is not there
pub(crate) fn lacks(n: u8) -> Option<&'static str> { held(n.into()).is_none().then(|| HANDS[usize::from(n)]) }
/// how many are there
pub(crate) fn there() -> usize { (0..HANDS.len()).filter(|n| held(*n).is_some()).count() }
/// A font that was fetched. Until then, and if it is no font, its lines are written in the usual one.
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub fn bring(name: &str, bytes: Vec<u8>) -> bool {
    let Some(n) = HANDS.iter().position(|h| *h == name) else { return false };
    if FontRef::try_from_slice(&bytes).is_err() || rustybuzz::Face::from_slice(&bytes, 0).is_none() { return false }
    HELD[n].set(Box::leak(bytes.into_boxed_slice())).is_ok()
}
impl Pen {
    fn font(&self, h: Hand) -> &FontRef<'static> { &self.fonts[usize::from(h.0)].as_ref().or(self.fonts[1].as_ref()).expect("a font of ours").0 }
    /// before a picture is written on
    pub fn begin(&mut self) {
        self.since = (self.stamp, self.side);
        // (one that has come since: what was written in its place is set anew)
        for n in 0..self.fonts.len() { if self.fonts[n].is_none() { self.fonts[n] = open(n); if self.fonts[n].is_some() { self.lines.borrow_mut()[n].clear() } } }
        if !std::mem::take(&mut self.full) { return }
        self.side = (self.side * 2).min(MOST);
        self.cuts.clear();
        self.sheet.clear();
        self.sheet.resize((self.side * self.side) as usize, 0);
        self.at = [0; 3];
        self.stamp += 1;
        self.since = (0, 0)
    }
    /// (a letter's height is measured from the font's own square, as everywhere else, and not from its highest and lowest letters)
    fn scale(&self, bold: Hand, em: f32) -> PxScale { let f = self.font(bold); PxScale::from(em * f.height_unscaled() / f.units_per_em().unwrap_or(1000.0)) }
    /// what a font has not is a question mark
    fn known(&self, c: char, bold: Hand) -> char { if (c as u32) < FIRST && self.font(bold).glyph_id(c).0 == 0 { '?' } else { c } }
    #[cfg(test)]
    pub(crate) fn has(&self, c: char, bold: bool) -> bool { let bold = Hand::from(bold); self.font(bold).glyph_id(c).0 != 0 }
    /// the rows of the sheet that anything was ever written on
    pub fn used(&self) -> u32 { (self.at[1] + self.at[2] + 1).min(self.side) }
    /// takes from the budget, where there is one; false: it is used up, and this is not made now
    fn may(&self, much: f32) -> bool { match self.budget.get() { None => true, Some(b) if b <= 0 => { self.short.set(true); false } Some(b) => { self.budget.set(Some(b - much as i64)); true } } }
    fn set(&self, s: &str, bold: Hand) -> Rc<Line> {
        if let Some(l) = self.lines.borrow()[usize::from(bold.0)].get(s) { return l.clone() }
        if !self.may(1500.0 + 300.0 * s.len() as f32) { return Rc::default() }
        // (a name with a letter that a look's font has not is written in the usual one)
        let asked = bold;
        let bold = if bold.0 > 1 && (self.fonts[usize::from(bold.0)].is_none() || s.chars().any(|c| (c as u32) < FIRST && self.font(bold).glyph_id(c).0 == 0)) { Hand(1) } else { bold };
        let (face, mut line, mut run) = (&self.fonts[usize::from(bold.0)].as_ref().or(self.fonts[1].as_ref()).expect("a font of ours").1, Line::default(), String::new());
        let part = 1.0 / face.units_per_em() as f32;
        let end = |line: &mut Line, run: &mut String| {
            if run.is_empty() { return }
            let mut b = rustybuzz::UnicodeBuffer::new();
            b.push_str(run);
            b.set_direction(rustybuzz::Direction::LeftToRight);
            let g = rustybuzz::shape(face, &[], b);
            for (i, p) in g.glyph_infos().iter().zip(g.glyph_positions()) {
                line.signs.push((Sign::Letter(i.glyph_id as u16), [line.long + p.x_offset as f32 * part, -p.y_offset as f32 * part]));
                line.long += p.x_advance as f32 * part
            }
            run.clear()
        };
        for c in s.chars() { if drawn(c).is_some() { end(&mut line, &mut run); line.signs.push((Sign::Icon(c), [line.long, 0.0])); line.long += 1.0 } else { run.push(self.known(c, bold)) } }
        end(&mut line, &mut run);
        line.hand = Some(bold);
        let (line, mut all) = (Rc::new(line), self.lines.borrow_mut());
        let all = &mut all[usize::from(asked.0)];
        if all.len() >= LINES { all.clear() }
        all.insert(s.into(), line.clone());
        line
    }
    pub fn wide(&self, s: &str, bold: impl Into<Hand>, em: f32) -> f32 { self.set(s, bold.into()).long * em }
    /// a line written from `x`: `f` is told what of the sheet goes where, from `x` = 0 and from where it stands; gives back where it ends
    pub fn put(&mut self, s: &str, bold: impl Into<Hand>, em: f32, x: f32, f: impl FnMut(Cut, [f32; 2])) -> f32 { self.put_as(s, bold, em, em, x, f) }
    /// the same, with the letters as they are cut for another size: for those that grow, which would be cut anew for every picture
    pub fn put_as(&mut self, s: &str, bold: impl Into<Hand>, em: f32, cut: f32, x: f32, mut f: impl FnMut(Cut, [f32; 2])) -> f32 {
        let line = self.set(s, bold.into());
        let Some(bold) = line.hand else { return x + line.long * em };
        let cut = cut.min(BIG);
        let k = if (em / cut - 1.0).abs() < 1e-3 { 0.0 } else { em / cut };
        for (sign, [off, up]) in &line.signs {
            let to = x + off * em;
            let at = (to * PARTS).round() / PARTS;
            let part = if k > 0.0 { 0 } else { ((at - at.floor()) * PARTS) as u8 };
            let key = (*sign, bold, (cut * 16.0).round() as u32, part);
            let found = match self.cuts.get(&key) { Some(c) => *c, None => { if !self.may(500.0 + cut * cut) { continue } let c = self.cut(*sign, bold, cut, f32::from(part) / PARTS); self.cuts.insert(key, c); c } };
            let Some(c) = found else { continue };
            f(Cut { k, ..c }, if k > 0.0 { [to + c.off[0] * k, up * em + c.off[1] * k] } else { [at.floor() + c.off[0], (up * em).round() + c.off[1]] })
        }
        x + line.long * em
    }
    fn cut(&mut self, sign: Sign, bold: Hand, em: f32, part: f32) -> Option<Cut> {
        let position = ab_glyph::point(part, 0.0);
        let o = match sign {
            Sign::Icon(c) => {
                let mut curves = vec![];
                for r in drawn(c)?.split_once(' ')?.1.split(';') {
                    let p: Vec<_> = r.split(' ').filter_map(|p| { let (x, y) = p.split_once(',')?; Some(ab_glyph::point(x.parse().ok()?, 512.0 - y.parse::<f32>().ok()?)) }).collect();
                    curves.extend((0..p.len()).map(|i| OutlineCurve::Line(p[i], p[(i + 1) % p.len()])))
                }
                OutlinedGlyph::new(Glyph { id: ab_glyph::GlyphId(0), scale: PxScale::from(em), position }, Outline { bounds: ab_glyph::Rect { min: ab_glyph::point(0.0, 512.0), max: ab_glyph::point(512.0, 0.0) }, curves }, PxScaleFactor { horizontal: em / 512.0, vertical: em / 512.0 })
            }
            Sign::Letter(id) => self.font(bold).outline_glyph(Glyph { id: ab_glyph::GlyphId(id), scale: self.scale(bold, em), position })?,
        };
        let (b, side) = (o.px_bounds(), self.side);
        let size = [b.width().ceil() as u32, b.height().ceil() as u32];
        // (an empty dot between two of them)
        if self.at[0] + size[0] + 1 > side { self.at = [0, self.at[1] + self.at[2] + 1, 0] }
        let [x, y, tall] = self.at;
        if y + size[1] > side || size[0] > side { self.full = true; return None }
        self.at = [x + size[0] + 1, y, tall.max(size[1])];
        let sheet = &mut self.sheet;
        o.draw(|i, j, v| if i < size[0] && j < size[1] { sheet[((y + j) * side + x + i) as usize] = (v.clamp(0.0, 1.0) * 255.0).round() as u8 });
        self.stamp += 1;
        self.since.1 = self.since.1.min(y);
        Some(Cut { from: [x, y].map(|v| v as u16), size: size.map(|v| v as u16), off: [b.min.x, b.min.y], k: 0.0 })
    }
}

/// The letters of signs: four-cornered pieces, against the clock, of a letter whose capitals are a metre high, and how wide it is with its room.
pub struct Signs { font: FontRef<'static>, cap: f32 }
impl Default for Signs {
    fn default() -> Self {
        let mut font = FontRef::try_from_slice(include_bytes!("../../../../apps/game/src/assets/fonts/overpass.ttf")).expect("a font of ours");
        font.set_variation(b"wght", 700.0);
        let cap = font.outline(font.glyph_id('H')).map_or(700.0, |o| o.bounds.height().abs());
        Signs { font, cap }
    }
}
impl Signs {
    pub fn cut(&self, c: char) -> Option<(Vec<[P; 4]>, f64)> {
        let id = self.font.glyph_id(c);
        if id.0 == 0 { return None }
        let wide = f64::from(self.font.h_advance_unscaled(id) / self.cap);
        let Some(o) = self.font.outline(id) else { return Some((vec![], wide)) };
        // (on a grid, so that corners which are nearly as high as each other are as high)
        let at = |x: f32, y: f32| [f64::from(x / self.cap), (f64::from(y / self.cap) * 48.0).round() / 48.0];
        let mut sides: Vec<[P; 2]> = vec![];
        for c in &o.curves {
            let p: Vec<P> = match c {
                OutlineCurve::Line(a, b) => vec![at(a.x, a.y), at(b.x, b.y)],
                OutlineCurve::Quad(a, b, c) => (0..=3).map(|i| { let t = i as f32 / 3.0; let u = 1.0 - t; let f = |a: f32, b: f32, c: f32| u * u * a + 2.0 * u * t * b + t * t * c; at(f(a.x, b.x, c.x), f(a.y, b.y, c.y)) }).collect(),
                OutlineCurve::Cubic(a, b, c, d) => (0..=5).map(|i| { let t = i as f32 / 5.0; let u = 1.0 - t; let f = |a: f32, b: f32, c: f32, d: f32| u * u * u * a + 3.0 * u * u * t * b + 3.0 * u * t * t * c + t * t * t * d; at(f(a.x, b.x, c.x, d.x), f(a.y, b.y, c.y, d.y)) }).collect(),
            };
            sides.extend(p.windows(2).map(|w| [w[0], w[1]]).filter(|w| w[0][1] != w[1][1]))
        }
        Some((bands(&sides), wide))
    }
}
/// What is inside of some closed lines, cut across at the height of every corner: holes need no care that way.
fn bands(sides: &[[P; 2]]) -> Vec<[P; 4]> {
    let mut high: Vec<f64> = sides.iter().flatten().map(|p| p[1]).collect();
    high.sort_by(f64::total_cmp);
    high.dedup();
    let mut out = vec![];
    for w in high.windows(2) {
        let (low, top) = (w[0], w[1]);
        let x = |s: &[P; 2], y: f64| s[0][0] + (s[1][0] - s[0][0]) * (y - s[0][1]) / (s[1][1] - s[0][1]);
        let mut over: Vec<(f64, f64, i32)> = sides.iter().filter(|s| s[0][1].min(s[1][1]) <= low && s[0][1].max(s[1][1]) >= top).map(|s| (x(s, low), x(s, top), if s[1][1] > s[0][1] { 1 } else { -1 })).collect();
        over.sort_by(|a, b| (a.0 + a.1).total_cmp(&(b.0 + b.1)));
        let (mut deep, mut from) = (0, (0.0, 0.0));
        for (a, b, way) in over {
            if deep == 0 { from = (a, b) }
            deep += way;
            if deep == 0 && (a - from.0).max(b - from.1) > 1e-6 { out.push([[from.0, low], [a, low], [b, top], [from.1, top]]) }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    fn holds(v: &[[P; 4]]) -> f64 { v.iter().map(|q| (0..4).map(|i| { let (a, b) = (q[i], q[(i + 1) % 4]); a[0] * b[1] - b[0] * a[1] }).sum::<f64>() / 2.0).sum() }
    #[test]
    fn a_ring_has_its_hole() {
        let ring = |a: f64, b: f64, back: bool| { let mut p = vec![[a, a], [b, a], [b, b], [a, b]]; if back { p.reverse() } (0..4).map(|i| [p[i], p[(i + 1) % 4]]).filter(|s| s[0][1] != s[1][1]).collect::<Vec<_>>() };
        let both = [ring(0.0, 3.0, false), ring(1.0, 2.0, true)].concat();
        assert!((holds(&bands(&both)) - 8.0).abs() < 1e-9);
    }
    #[test]
    fn signs_have_their_letters() {
        let s = Signs::default();
        for c in "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'-.&é".chars() {
            let (v, wide) = s.cut(c).unwrap_or_else(|| panic!("{c}"));
            assert!(!v.is_empty() && v.len() < 90 && wide > 0.15 && wide < 1.5 && holds(&v) > 0.01, "{c}: {} pieces, {wide} wide, {}", v.len(), holds(&v));
            assert!(v.iter().flatten().all(|p| p[1] > -0.45 && p[1] < 1.5), "{c}");
        }
        assert!(s.cut(' ').is_some_and(|c| c.0.is_empty() && c.1 > 0.1) && s.cut('\u{4e00}').is_none());
    }
    #[test]
    fn the_menus_pictures_are_letters() {
        let mut p = Pen::default();
        for l in ICONS.lines() {
            let c = icon(l.split(' ').next().unwrap()).unwrap().to_string();
            let mut all = vec![];
            let next = p.put(&c, false, 18.0, 5.0, |c, at| all.push((c, at)));
            let (cut, at) = all[0];
            assert!(all.len() == 1 && next == 23.0 && p.wide(&c, false, 18.0) == 18.0 && cut.size == [18, 18] && at == [5.0, -18.0], "{l:.20}: {cut:?}");
            let ink = (0..18 * 18).filter(|i| p.sheet[((u32::from(cut.from[1]) + i / 18) * SHEET + u32::from(cut.from[0]) + i % 18) as usize] > 127).count();
            assert!((20..300).contains(&ink), "{l:.20}: {ink} dots");
        }
        assert!(icon("frog").is_none())
    }
    #[test]
    fn a_letter_is_written_once_and_a_full_sheet_grows() {
        let mut p = Pen::default();
        p.begin();
        let mut all = vec![];
        let next = p.put("a", false, 20.0, 3.0, |c, _| all.push(c.from));
        let stamp = p.stamp;
        p.begin();
        assert_eq!(p.since, (stamp, SHEET));
        p.put("a", false, 20.0, 40.0, |c, _| all.push(c.from));
        assert!(p.stamp == stamp && all[0] == all[1] && next > 10.0 && (p.wide("a", false, 20.0) - (next - 3.0)).abs() < 1e-4);
        assert!(p.sheet.iter().any(|v| *v == 255));
        p.put("b", false, 20.0, 40.0, |_, _| ());
        assert_eq!(p.since, (stamp, 0));
        for em in 20..200 { p.put("abcdefghijklmnopqrstuvwxyz", true, em as f32, 0.0, |_, _| ()); }
        assert!(p.full);
        p.begin();
        assert!(!p.full && p.side == 2 * SHEET && p.sheet.len() == (4 * SHEET * SHEET) as usize && p.since == (0, 0));
        for _ in 0..4 { p.full = true; p.begin() }
        assert_eq!(p.side, MOST);
    }
    #[test]
    fn pairs_are_drawn_together() {
        let p = Pen::default();
        for bold in [false, true] { for s in ["AV", "To", "Ty"] { let apart: f32 = s.chars().map(|c| p.wide(&c.to_string(), bold, 100.0)).sum(); assert!(p.wide(s, bold, 100.0) < apart - 0.5, "{s}: {} of {apart}", p.wide(s, bold, 100.0)) } }
        // figures all stand in columns
        assert!(('0'..='9').all(|c| (p.wide(&c.to_string(), false, 100.0) - p.wide("0", false, 100.0)).abs() < 1e-3));
    }
}
