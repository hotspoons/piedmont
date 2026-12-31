//! What is written on the map is made of: its icons, which are the web game's (icons.txt, rust/tools/map-icons.mjs), and
//! the letters of the HUD's heavier font. Each is a square of numbers that say how far a place is from the edge of
//! the shape, so that one serves every size and its edge is sharp in all of them.
use crate::letters::{self, SEMI};
use ab_glyph::{Font, FontRef, OutlineCurve};
use piedmont_engine::files::breath;
use std::sync::OnceLock;

/// dots of an icon's square and of a letter's, and how many squares there are across; the letters begin under the icons
const ICON: usize = 64;
const LETTER: usize = 48;
const WIDE: usize = 1024;
const TOP: usize = 256;
const ACROSS: usize = WIDE / LETTER;
pub const SIZE: [u32; 2] = [WIDE as u32, 768];
/// dots of an icon's square, and of a letter's, from the edge of a shape to nothing at all
const SOFT: f32 = 8.0;
/// the part of an icon's square that its box of 512 is, and the same for a letter's box
const PART: f32 = 0.8;
/// how large a letter's box is, in ems, and how high over the line its middle is: half way up a capital
pub const BOX: f32 = 1.28;
const MID: f32 = 0.35;
/// the map's own, and then those of the ways to get about
fn names() -> impl Iterator<Item = &'static str> { include_str!("icons.txt").lines().chain(letters::ways()) }

/// the letters there are: as they are written, from the space on, and what the maps of Europe need
fn letters() -> impl Iterator<Item = char> { (' '..='~').chain('\u{a0}'..='\u{ff}') }
pub async fn make() -> Vec<u8> {
    let mut out = vec![0u8; WIDE * SIZE[1] as usize];
    for (n, l) in names().enumerate() {
        let rings: Vec<Vec<[f32; 2]>> = l.split_once(' ').map_or("", |l| l.1).split(';').map(|r| r.split(' ').filter_map(|p| { let (x, y) = p.split_once(',')?; Some([x.parse().ok()?, y.parse().ok()?]) }).collect()).collect();
        let edges: Vec<[[f32; 2]; 2]> = rings.iter().flat_map(|r| (0..r.len()).map(|i| [r[i], r[(i + 1) % r.len()]])).collect();
        let (x0, y0) = (n * ICON % WIDE, n * ICON / WIDE * ICON);
        let per = 512.0 / (ICON as f32 * PART);
        for y in 0..ICON {
            for x in 0..ICON {
                let p = [x, y].map(|v| ((v as f32 + 0.5) / ICON as f32 - 0.5) / PART * 512.0 + 256.0);
                let d = far(&edges, p) / per;
                out[(y0 + y) * WIDE + x0 + x] = ((0.5 + d / (2.0 * SOFT)) * 255.0).clamp(0.0, 255.0) as u8;
            }
            if y % 4 == 3 { breath().await }
        }
    }
    let font = FontRef::try_from_slice(SEMI).expect("a font of ours");
    for (n, c) in letters().enumerate() {
        let (x0, y0) = (n % ACROSS * LETTER, TOP + n / ACROSS * LETTER);
        let (edges, per) = (outline(&font, c), BOX / (LETTER as f32 * PART));
        if edges.is_empty() { continue }
        for y in 0..LETTER {
            for x in 0..LETTER {
                let p = [x, y].map(|v| ((v as f32 + 0.5) / LETTER as f32 - 0.5) / PART * BOX);
                out[(y0 + y) * WIDE + x0 + x] = ((0.5 + far(&edges, p) / per / (2.0 * SOFT)) * 255.0).clamp(0.0, 255.0) as u8;
            }
            if y % 8 == 7 { breath().await }
        }
    }
    out
}
/// a letter's edge in ems about the middle of its box, down the picture
fn outline(font: &FontRef, c: char) -> Vec<[[f32; 2]; 2]> {
    let (id, per) = (font.glyph_id(c), font.units_per_em().unwrap_or(1000.0));
    let (mid, Some(o)) = (font.h_advance_unscaled(id) / per / 2.0, font.outline(id)) else { return vec![] };
    let at = |x: f32, y: f32| [x / per - mid, MID - y / per];
    // (a bend in so many pieces: no more than a hundredth of an em is lost)
    let bend = |n: usize, f: &dyn Fn(f32, f32) -> [f32; 2]| (0..n).map(|i| [i, i + 1].map(|i| { let t = i as f32 / n as f32; f(t, 1.0 - t) })).collect::<Vec<_>>();
    o.curves.iter().flat_map(|c| match c {
        OutlineCurve::Line(a, b) => vec![[at(a.x, a.y), at(b.x, b.y)]],
        OutlineCurve::Quad(a, b, c) => bend(4, &|t, u| { let f = |a: f32, b: f32, c: f32| u * u * a + 2.0 * u * t * b + t * t * c; at(f(a.x, b.x, c.x), f(a.y, b.y, c.y)) }),
        OutlineCurve::Cubic(a, b, c, d) => bend(5, &|t, u| { let f = |a: f32, b: f32, c: f32, d: f32| u * u * u * a + 3.0 * u * u * t * b + 3.0 * u * t * t * c + t * t * t * d; at(f(a.x, b.x, c.x, d.x), f(a.y, b.y, c.y, d.y)) }),
    }).collect()
}
/// how far it is from a letter to the next one, in ems. A map full of names asks this ten thousand times a picture.
pub fn wide(c: char) -> f64 {
    static KNOWN: OnceLock<Vec<f64>> = OnceLock::new();
    let known = KNOWN.get_or_init(|| { let f = FontRef::try_from_slice(SEMI).expect("a font of ours"); let per = f.units_per_em().unwrap_or(1000.0); letters().map(|c| f64::from(f.h_advance_unscaled(f.glyph_id(c)) / per)).collect() });
    known[number(c)]
}
/// how far a place is inside of some rings, less than nothing outside; what they go round, whichever way, is inside
fn far(edges: &[[[f32; 2]; 2]], p: [f32; 2]) -> f32 {
    let (mut near, mut round) = (f32::MAX, 0);
    for [a, b] in edges {
        let (d, q) = ([b[0] - a[0], b[1] - a[1]], [p[0] - a[0], p[1] - a[1]]);
        let l = d[0] * d[0] + d[1] * d[1];
        let t = if l > 0.0 { ((q[0] * d[0] + q[1] * d[1]) / l).clamp(0.0, 1.0) } else { 0.0 };
        near = near.min((q[0] - d[0] * t).powi(2) + (q[1] - d[1] * t).powi(2));
        let side = d[0] * q[1] - d[1] * q[0];
        if a[1] <= p[1] { if b[1] > p[1] && side > 0.0 { round += 1 } } else if b[1] <= p[1] && side < 0.0 { round -= 1 }
    }
    near.sqrt() * if round != 0 { 1.0 } else { -1.0 }
}
/// where on the shapes one is, its middle and half its side, 0 to 1; and how large that square is beside the thing in it
fn square(x: usize, y: usize, side: usize) -> ([f32; 2], [f32; 2]) { let s = side as f32 / 2.0; ([(x as f32 + s) / WIDE as f32, (y as f32 + s) / SIZE[1] as f32], [s / WIDE as f32, s / SIZE[1] as f32]) }
pub const ROUND: f32 = 1.0 / PART;
pub fn icon(name: &str) -> Option<([f32; 2], [f32; 2])> { names().position(|l| l.split(' ').next() == Some(name)).map(|n| square(n * ICON % WIDE, n * ICON / WIDE * ICON, ICON)) }
/// which of the letters it is; what is not among them is a question mark
fn number(c: char) -> usize {
    let c = match c { '\u{2019}' | '\u{2018}' => '\'', '\u{2013}' | '\u{2014}' | '\u{2212}' => '-', c => c };
    match c { ' '..='~' => c as usize - 32, '\u{a0}'..='\u{ff}' => c as usize - 0xa0 + 95, _ => '?' as usize - 32 }
}
pub fn letter(c: char) -> Option<([f32; 2], [f32; 2])> { let n = number(c); (c != ' ').then(|| square(n % ACROSS * LETTER, TOP + n / ACROSS * LETTER, LETTER)) }
/// how much a shape grows by a share of its square: for the dark edge round what is written
pub fn grow(of_icon: bool, share: f32) -> f32 { share * if of_icon { ICON } else { LETTER } as f32 * PART / (2.0 * SOFT) }

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::files::Work;
    #[test]
    fn a_shape_is_there_and_nothing_is_beside_it() {
        let v = Work::new(None, |_| make()).make(Ok(vec![])).finish();
        let at = |(m, _): ([f32; 2], [f32; 2]), dx: f32, dy: f32| v[((m[1] * SIZE[1] as f32 + dy) as usize) * WIDE + (m[0] * WIDE as f32 + dx) as usize];
        // an I has its stem in its middle and nothing at its side; the health cross the same, and a pin has a hole
        let i = letter('I').unwrap();
        assert!(at(i, -1.0, 0.0) > 128 && at(i, 16.0, 0.0) < 100);
        assert!(wide('W') > 1.5 * wide('i') && wide('\u{4e00}') == wide('?'));
        assert!(icon("health").is_some() && icon("pin").is_some() && icon("nothing").is_none());
        for l in names() { let n = l.split(' ').next().unwrap(); let (m, h) = icon(n).unwrap(); let (x, y) = (((m[0] - h[0]) * WIDE as f32) as usize, ((m[1] - h[1]) * SIZE[1] as f32) as usize); let ink = (0..ICON * ICON).filter(|k| v[(y + k / ICON) * WIDE + x + k % ICON] > 128).count(); assert!((ICON * ICON / 24..ICON * ICON * 3 / 5).contains(&ink), "{n}: {ink}") }
        // (one of two that are called the same would never be seen)
        let mut called: Vec<&str> = names().filter_map(|l| l.split(' ').next()).collect();
        called.sort_unstable();
        assert!(called.windows(2).all(|w| w[0] != w[1]), "{called:?}");
        assert!(names().count() * ICON * ICON <= WIDE * TOP && letters().count().div_ceil(ACROSS) * LETTER <= SIZE[1] as usize - TOP);
    }
}
