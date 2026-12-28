//! What is written on the map is made of: its icons, which are the web game's (icons.txt, rust/tools/map-icons.mjs), and
//! for the time being the letters of the HUD. Each is a square of numbers that say how far a place is from the edge of
//! the shape, so that one serves every size and its edge is sharp in all of them.
use font8x8::{UnicodeFonts, BASIC_FONTS, LATIN_FONTS};
use piedmont_engine::files::breath;

/// dots of an icon's square and of a letter's, and how many squares there are across; the letters begin under the icons
const ICON: usize = 64;
const LETTER: usize = 32;
const WIDE: usize = 1024;
const TOP: usize = 128;
pub const SIZE: [u32; 2] = [WIDE as u32, 512];
/// dots of an icon's square, and of a letter's, from the edge of a shape to nothing at all
const SOFT: f32 = 8.0;
/// the part of an icon's square that its box of 512 is, and the same for a letter's 8 by 8
const PART: f32 = 0.8;
const NAMES: &str = include_str!("icons.txt");

/// the letters there are: as they are written, from the space on, and what the maps of Europe need
fn letters() -> impl Iterator<Item = char> { (' '..='~').chain('\u{a0}'..='\u{ff}') }
pub async fn make() -> Vec<u8> {
    let mut out = vec![0u8; WIDE * SIZE[1] as usize];
    for (n, l) in NAMES.lines().enumerate() {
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
    for (n, c) in letters().enumerate() {
        let Some(rows) = BASIC_FONTS.get(c).or_else(|| LATIN_FONTS.get(c)) else { continue };
        let (x0, y0) = (n * LETTER % WIDE, TOP + n * LETTER / WIDE * LETTER);
        let per = 8.0 / (LETTER as f32 * PART);
        for y in 0..LETTER {
            for x in 0..LETTER {
                let p = [x, y].map(|v| ((v as f32 + 0.5) / LETTER as f32 - 0.5) / PART * 8.0 + 4.0);
                let ink = |x: i32, y: i32| (0..8).contains(&x) && (0..8).contains(&y) && rows[y as usize] >> x & 1 == 1;
                let here = ink(p[0].floor() as i32, p[1].floor() as i32);
                // the nearest dot that is the other way
                let mut near = 9.0f32;
                for r in -2..10 { for c in -2..10 { if ink(c, r) != here { let d = [(c, p[0]), (r, p[1])].map(|(k, v)| (k as f32 - v).max(v - k as f32 - 1.0).max(0.0)); near = near.min(d[0].hypot(d[1])) } } }
                let d = near / per * if here { 1.0 } else { -1.0 };
                out[(y0 + y) * WIDE + x0 + x] = ((0.5 + d / (2.0 * SOFT)) * 255.0).clamp(0.0, 255.0) as u8;
            }
        }
        if n % 4 == 3 { breath().await }
    }
    out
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
pub fn icon(name: &str) -> Option<([f32; 2], [f32; 2])> { NAMES.lines().position(|l| l.split(' ').next() == Some(name)).map(|n| square(n * ICON % WIDE, n * ICON / WIDE * ICON, ICON)) }
pub fn letter(c: char) -> Option<([f32; 2], [f32; 2])> {
    let c = match c { '\u{2019}' | '\u{2018}' => '\'', '\u{2013}' | '\u{2014}' | '\u{2212}' => '-', c => c };
    let n = match c { ' '..='~' => c as usize - 32, '\u{a0}'..='\u{ff}' => c as usize - 0xa0 + 95, _ => '?' as usize - 32 };
    (c != ' ').then(|| square(n * LETTER % WIDE, TOP + n * LETTER / WIDE * LETTER, LETTER))
}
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
        assert!(at(i, -1.0, 0.0) > 128 && at(i, 14.0, 0.0) < 100);
        assert!(icon("health").is_some() && icon("pin").is_some() && icon("nothing").is_none());
        for l in NAMES.lines() { let n = l.split(' ').next().unwrap(); let (m, h) = icon(n).unwrap(); let (x, y) = (((m[0] - h[0]) * WIDE as f32) as usize, ((m[1] - h[1]) * SIZE[1] as f32) as usize); let ink = (0..ICON * ICON).filter(|k| v[(y + k / ICON) * WIDE + x + k % ICON] > 128).count(); assert!((ICON * ICON / 24..ICON * ICON * 3 / 5).contains(&ink), "{n}: {ink}") }
        assert!(NAMES.lines().count() * ICON * ICON <= WIDE * TOP && letters().count() * LETTER * LETTER <= WIDE * (SIZE[1] as usize - TOP));
    }
}
