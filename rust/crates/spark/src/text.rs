//! A text layer painted once, as a picture with what covers it: its box, its shadow and its letters. What moves, turns, grows or
//! fades after that is the card's work and needs no new picture.
use crate::style::{Side, Style};
use ab_glyph::{Font, FontRef, PxScale, ScaleFont};

/// `at`: its top left corner from the box's, in dots of the stage; `dots`: red, green, blue and cover of each, multiplied by the cover
pub struct Picture { pub size: [u32; 2], pub at: [f64; 2], pub dots: Vec<u8> }
/// a side of a picture at most: what every card can hold
const MOST: f64 = 8192.0;
pub struct Fonts([FontRef<'static>; 2]);
impl Default for Fonts {
    fn default() -> Self { Fonts([&include_bytes!("../../view/fonts/IBMPlexSans-Regular.ttf")[..], &include_bytes!("../../view/fonts/IBMPlexSans-SemiBold.ttf")[..]].map(|b| FontRef::try_from_slice(b).expect("a font of ours"))) }
}
fn part(s: Side) -> f64 { match s { Side::Start => 0.0, Side::Middle => 0.5, Side::End => 1.0 } }

/// `size`: the layer's box; `k`: how many dots of the picture there are for one of the stage. None: there is nothing to be seen
pub fn paint(text: &str, s: &Style, size: [f64; 2], k: f64, fonts: &Fonts) -> Option<Picture> {
    let font = &fonts.0[usize::from(s.weight >= 550.0)];
    let em = (s.size * k) as f32;
    let f = font.as_scaled(PxScale::from(em * font.height_unscaled() / font.units_per_em().unwrap_or(1000.0)));
    let space = s.space * k;
    let wide = |l: &str| { let mut was = None; l.chars().map(|c| { let g = f.glyph_id(c); let v = was.map_or(0.0, |w| f.kern(w, g)) + f.h_advance(g); was = Some(g); f64::from(v) + space }).sum::<f64>() };
    // lines, broken where there is a space
    let room = [size[0] - s.pad[1] - s.pad[3], size[1] - s.pad[0] - s.pad[2]].map(|v| v * k);
    let mut lines: Vec<String> = vec![];
    for p in text.split('\n') {
        let mut line = String::new();
        for w in p.split_whitespace() {
            let more = if line.is_empty() { w.to_string() } else { format!("{line} {w}") };
            if !line.is_empty() && wide(&more) > room[0] { lines.push(std::mem::replace(&mut line, w.into())) } else { line = more }
        }
        lines.push(line)
    }
    let (step, block) = (s.size * s.line * k, lines.iter().map(|l| wide(l)).fold(0.0, f64::max).min(room[0]));
    let left = s.pad[3] * k + (room[0] - block) * part(s.place[0]);
    let top = s.pad[0] * k + (room[1] - step * lines.len() as f64) * part(s.place[1]);
    // where a line's letters stand: what the font has over and under them is in the middle of it
    let foot = (step - f64::from(f.ascent() - f.descent())) / 2.0 + f64::from(f.ascent());
    let mut letters = vec![];
    for (i, l) in lines.iter().enumerate() {
        let (mut x, mut was) = (left + (block - wide(l)) * part(s.lines), None);
        for c in l.chars() {
            let g = f.glyph_id(c);
            x += was.map_or(0.0, |w| f64::from(f.kern(w, g)));
            letters.extend(font.outline_glyph(g.with_scale_and_position(f.scale(), ab_glyph::point(x as f32, (top + step * i as f64 + foot) as f32))));
            x += f64::from(f.h_advance(g)) + space;
            was = Some(g)
        }
    }
    // as large as what is seen: the box if it has a colour, the letters, and as far as the shadow goes
    let (soft, off, ink) = s.shadow.map_or((0.0, [0.0; 2], [0.0; 4]), |s| (s.blur / 2.0 * k, s.off.map(|v| v * k), s.ink));
    let far = (soft * 3.0).ceil();
    let mut b = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
    let mut holds = |x0: f64, y0: f64, x1: f64, y1: f64| b = [b[0].min(x0), b[1].min(y0), b[2].max(x1), b[3].max(y1)];
    if s.back[3] > 0.0 { holds(0.0, 0.0, size[0] * k, size[1] * k) }
    for l in &letters {
        let p = l.px_bounds();
        let p = [p.min.x, p.min.y, p.max.x, p.max.y].map(f64::from);
        holds(p[0], p[1], p[2], p[3]);
        if ink[3] > 0.0 { holds(p[0] + off[0] - far, p[1] + off[1] - far, p[2] + off[0] + far, p[3] + off[1] + far) }
    }
    if b[0] >= b[2] || b[1] >= b[3] { return None }
    let from = [b[0].floor() - 1.0, b[1].floor() - 1.0];
    let [w, h] = [b[2] - from[0], b[3] - from[1]].map(|v| (v.ceil() + 1.0).min(MOST) as usize);
    let mut cover = vec![0f32; w * h];
    for l in &letters {
        let p = l.px_bounds().min;
        let (x, y) = ((f64::from(p.x) - from[0]) as i64, (f64::from(p.y) - from[1]) as i64);
        l.draw(|i, j, v| { let (x, y) = (x + i64::from(i), y + i64::from(j)); if x >= 0 && y >= 0 && (x as usize) < w && (y as usize) < h { let c = &mut cover[y as usize * w + x as usize]; *c = (*c + v).min(1.0) } })
    }
    let mut all = vec![[0f32; 4]; w * h];
    let over = |to: &mut [f32; 4], c: [f32; 4], k: f32| { let a = c[3] * k; for i in 0..3 { to[i] = c[i] * a + to[i] * (1.0 - a) } to[3] = a + to[3] * (1.0 - a) };
    if s.back[3] > 0.0 {
        let half = size.map(|v| v * k / 2.0);
        let round = (s.round * k).min(half[0]).min(half[1]);
        for (i, to) in all.iter_mut().enumerate() {
            let q = [((i % w) as f64 + 0.5 + from[0] - half[0]).abs() - half[0] + round, ((i / w) as f64 + 0.5 + from[1] - half[1]).abs() - half[1] + round];
            let out = q[0].max(0.0).hypot(q[1].max(0.0)) + q[0].max(q[1]).min(0.0) - round;
            over(to, s.back, (0.5 - out).clamp(0.0, 1.0) as f32)
        }
    }
    if ink[3] > 0.0 {
        let shade = blur(&cover, w, h, soft);
        let (x, y) = (off[0].round() as i64, off[1].round() as i64);
        for (i, to) in all.iter_mut().enumerate() { let (x, y) = ((i % w) as i64 - x, (i / w) as i64 - y); if x >= 0 && y >= 0 && (x as usize) < w && (y as usize) < h { over(to, ink, shade[y as usize * w + x as usize]) } }
    }
    for (to, k) in all.iter_mut().zip(&cover) { over(to, s.ink, *k) }
    Some(Picture { size: [w as u32, h as u32], at: from.map(|v| v / k), dots: all.into_iter().flatten().map(|v| (v * 255.0).round() as u8).collect() })
}
/// `soft`: the deviation of the bell, dots; first across and then down
fn blur(v: &[f32], w: usize, h: usize, soft: f64) -> Vec<f32> {
    if soft < 0.1 { return v.to_vec() }
    let r = (soft * 3.0).ceil() as usize;
    let bell: Vec<f32> = (0..=r).map(|i| (-((i * i) as f64) / (2.0 * soft * soft)).exp() as f32).collect();
    let sum = bell[0] + 2.0 * bell[1..].iter().sum::<f32>();
    // (turned over each time, so that it is the same work twice)
    let once = |v: &[f32], w: usize, h: usize| { let mut out = vec![0.0; w * h]; for (y, row) in v.chunks(w).enumerate() { if row.iter().all(|v| *v == 0.0) { continue } for x in 0..w { let mut t = bell[0] * row[x]; for (i, b) in bell.iter().enumerate().skip(1) { t += b * (if x >= i { row[x - i] } else { 0.0 } + row.get(x + i).copied().unwrap_or(0.0)) } out[x * h + y] = t / sum } } out };
    once(&once(v, w, h), h, w)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn seen(text: &str, s: serde_json::Value) -> Option<Picture> { paint(text, &Style::read(&s), [400.0, 200.0], 1.0, &Fonts::default()) }
    #[test]
    fn it_is_as_large_as_what_is_seen() {
        let plain = seen("Hello", json!({ "textShadow": "none" })).unwrap();
        // in the middle of its box, and no larger than its letters
        assert!(plain.size[0] < 200 && plain.size[1] < 60 && (plain.at[0] + f64::from(plain.size[0]) / 2.0 - 200.0).abs() < 6.0, "{:?} {:?}", plain.size, plain.at);
        assert!(seen("Hello", json!({})).unwrap().size[1] > plain.size[1] + 30);
        assert!(seen(" ", json!({})).is_none());
        assert_eq!(seen("", json!({ "background": "#000" })).map(|p| (p.size, p.dots[0], p.dots[(20 * 402 + 20) * 4 + 3])), Some(([402, 202], 0, 255)));
        assert!(plain.dots.chunks(4).all(|d| d[0] <= d[3]) && plain.dots.iter().any(|d| *d == 255));
    }
    #[test]
    fn lines_break_and_stand_where_they_should() {
        let one = seen("one two three four five six", json!({ "textShadow": "none" })).unwrap();
        assert!(one.size[0] <= 402 && one.size[1] > 90, "{:?}", one.size);
        assert!(seen("Hi", json!({ "justifyContent": "flex-start", "textShadow": "none" })).unwrap().at[0] < 8.0);
    }
}
