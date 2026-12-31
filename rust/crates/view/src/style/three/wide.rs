//! Wide shot: the game itself, sharp and whole, between two dark bars as in a film. On the lower one is one line of very large words: the one in hand stands still and the line moves.
use super::*;

const LIME: Tone = Tone(0xd9ff43, 1.0);
const NIGHT: Tone = Tone(0x07090c, 1.0);
/// words that wait
const DIM: Tone = Tone(0x858e99, 1.0);
const SOFT: Tone = Tone(0xb9c1cb, 1.0);
const DARK: Tone = Tone(0x20262d, 1.0);
pub(super) const SKIN: Skin = Skin {
    plain: SLIM, bold: SLIMMER, grow: 1.2, round: 0.0, lean: 0.0, over: LIME, soft: SOFT, board: Tone(0x0d1115, 1.0), edge: Tone(0x4a525c, 1.0), night: NIGHT, on_board: LIME, heads: false,
    rest: Paint { plate: NONE, stripe: NONE, name: WHITE, hint: SOFT, says: SOFT, value: WHITE, danger: Tone(0xff9a8c, 1.0), warn: Tone(0xffb765, 1.0), well: Tone(0x1a2027, 1.0), line: Tone(0x2c343d, 1.0), track: Tone(0x47505a, 1.0), fill: LIME, knob: WHITE, picked: Tone(0x3a434d, 1.0), on_picked: WHITE, other: SOFT, arrow: WHITE, cap: DARK, edge: Tone(0x4a525c, 1.0), key: WHITE, button: LIME },
    hand: Paint { plate: LIME, stripe: NONE, name: NIGHT, hint: DARK, says: DARK, value: NIGHT, danger: Tone(0x9a1408, 1.0), warn: Tone(0x7a3000, 1.0), well: Tone(0xb4d62c, 1.0), line: Tone(0x9dbb28, 1.0), track: Tone(0x8fab22, 1.0), fill: NIGHT, knob: NIGHT, picked: NIGHT, on_picked: LIME, other: DARK, arrow: NIGHT, cap: NIGHT, edge: NIGHT, key: WHITE, button: LIME },
};
pub(super) fn page(p: &mut Page, f: &Face, m: &mut Motion, hand: f32) {
    let (inside, vehicles, w, h) = (f.row.is_some(), pictures(f), p.w, p.h);
    let up = tall(w, h);
    let k = if up { 0.85 } else { (h / 900.0).clamp(0.6, 1.0) };
    let edge = if w < 900.0 { 30.0 } else { 84.0 };
    let head = (104.0 * k).round();
    if inside && !vehicles { return column(p, f, m, k, edge, head, up) }
    // (until the vehicle is there its sign has its place, and that is to be seen before a white sky too)
    if vehicles { p.fill([0.0, 0.0, w, h], NIGHT.of(0.6 + 0.35 * (1.0 - p.here))) }
    over(p, f, k, edge, head, w - edge, w);
    // what stands on the line
    let empty = vec![];
    let rows = f.pane.as_ref().filter(|_| vehicles).map_or(&empty, |p| &p.rows);
    let (items, first): (Vec<(usize, &Item)>, usize) = if vehicles { let all: Vec<_> = rows.iter().enumerate().filter(|r| r.1.pic.is_some()).collect(); let at = all.iter().position(|r| Some(r.0) == f.row).unwrap_or(0); (all, at) } else { (f.nav.iter().enumerate().collect(), f.at) };
    if items.is_empty() { return }
    // (`hand` counts titles too: it says how far the line still is from where it goes)
    let pos = (first as f32 + hand - items[first].0 as f32).clamp(0.0, items.len() as f32 - 1.0);
    let hit = |n: usize| if vehicles { Hit::Row(items[n].0) } else { Hit::Nav(n) };
    let bar = if up { (h * if vehicles { 0.50 } else { 0.40 }).round() } else { (h - 312.0 * k).round() };
    // what is in hand is in a light of its own
    let (top, foot) = (head + 24.0, bar - if up { 40.0 } else { 14.0 });
    let (mid, long) = (w / 2.0, (w - 2.0 * edge).min(1180.0));
    // (all of its floor is over the lower bar)
    let stand = p.stand((long * 0.5).min((foot - top) * 1.5), (foot - top) * 0.76);
    let floor = foot - stand[1].min((foot - top) * 0.24);
    if vehicles { p.draw([mid - stand[0] * 1.5, floor - stand[1] * 1.5, stand[0] * 3.0, stand[1] * 3.0], Tone(0xaab6c4, 0.42 * p.here), How { ellipse: true, soft: stand[1] * 1.3, ..How::default() }) }
    p.draw([0.0, bar - 90.0 * k, w, 90.0 * k], NIGHT.of(0.8), How { down: -1.0, ..How::default() });
    p.fill([0.0, bar, w, h - bar], NIGHT);
    if vehicles {
        p.vehicle(mid, floor, stand, items[first].1.pic, SOFT);
        let i = items[first].1;
        if i.wrong { let s = p.cut(&i.hint, 24.0, SLIM, w - 2.0 * edge - 36.0); let l = p.wide(&s, 24.0, SLIM) + 36.0; p.fill([mid - l / 2.0, head + 18.0, l, 40.0], NIGHT); p.mid(mid, head + 46.0, &s, 24.0, SLIM, Tone(0xffb765, 1.0)) }
    }
    // over the line: which kinds there are, or what is to be said of the one in hand
    let line = bar + if up { 44.0 } else { 37.0 } * k;
    let (x0, icons) = if up { (edge, 0.0) } else if w < 900.0 { (edge + 84.0 * k, 84.0 * k) } else { ((if vehicles { 300.0 } else { 236.0 }) * k.max(0.8), if vehicles { 150.0 } else { 92.0 } * k) };
    if vehicles {
        let all = groups(rows);
        let from = if up { edge } else { x0 };
        let long: f32 = all.iter().map(|g| p.caps_wide(&g.0, 30.0, SLIMMER, 1.0) + 34.0).sum();
        let em = 30.0 * k.max(0.8) * ((w - from - edge) / (long * k.max(0.8))).min(1.0);
        let mut x = from;
        for (name, of) in &all {
            let on = of.contains(&items[first].0);
            let wide = p.caps_wide(name, em, SLIMMER, 1.0);
            if let Some(r) = of.first() { p.zone(m, [x - em * 0.5, line - 34.0, wide + em, 46.0], Hit::Row(*r)) }
            p.caps(x, line, name, em, if on { SLIMMER } else { SLIM }, if on { LIME } else { SOFT }, 1.0);
            x += wide + em * 34.0 / 30.0
        }
    } else if !up {
        let i = items[first].1;
        let s = if i.value.is_empty() { p.note(f).unwrap_or("") } else { &i.value };
        let em = 34.0 * k.max(0.75);
        let s = p.cut(s, em, SLIM, w - x0 - edge);
        p.say(x0, line, &s, em, SLIM, WHITE);
    }
    if up { return stack(p, f, m, &items, first, pos, [edge, line + if vehicles { 22.0 } else { -14.0 }, h - 74.0], vehicles) }
    m.across = true;
    let (em, foot, room) = (190.0 * k, bar + 212.0 * k, 54.0 * k);
    let words: Vec<String> = items.iter().map(|i| i.1.name.to_uppercase()).collect();
    let long: Vec<f32> = words.iter().map(|s| p.wide(s, em, TALL)).collect();
    let mut from = vec![0.0f32];
    for l in &long { from.push(from.last().unwrap() + l + room) }
    let n = pos.floor() as usize;
    let begins = from[n] + (from[n + 1] - from[n]) * pos.fract();
    let wide = long[n] + (long[(n + 1).min(long.len() - 1)] - long[n]) * pos.fract();
    for (n, s) in words.iter().enumerate() {
        // (those before it leave room for its picture)
        let x = x0 + from[n] - begins - (pos - n as f32).clamp(0.0, 1.0) * (icons + 40.0 * k);
        if x > w || x + long[n] < 0.0 { continue }
        p.say(x, foot, s, em, TALL, if n == first { WHITE } else { DIM });
        p.zone(m, [x, foot - 152.0 * k, long[n] + room, 172.0 * k], hit(n))
    }
    // the bar over the word in hand, and its picture
    p.fill([x0, foot - 156.0 * k, wide.min(w - x0), 8.0 * k], LIME);
    if let Some(c) = p.of(items[first].1) { p.sign(x0 - icons / 2.0 - 22.0 * k, foot - 68.0 * k, c, icons, LIME) }
    // where in the line one is
    let (y, long) = (bar + 242.0 * k, w - 2.0 * edge);
    p.fill([edge, y, long, 2.0], DIM.of(0.5));
    let part = long / items.len() as f32;
    p.fill([edge + pos * part, y - 2.0, part, 6.0], LIME);
    p.hints(m, [edge, h - 28.0 * k.max(0.8), w - edge], f, SLIM, 22.0, [WHITE, NIGHT, SOFT])
}
/// the upper bar: where one is, and what is on
fn over(p: &mut Page, f: &Face, k: f32, edge: f32, head: f32, right: f32, wide: f32) {
    let (foot, em) = (head * 0.65, 34.0 * k.max(0.75));
    p.fill([0.0, 0.0, wide, head], NIGHT);
    let title = f.pane.as_ref().filter(|_| f.row.is_some()).map_or(&f.title, |p| &p.title);
    // (all of it stays on the bar: past its end there may be a white sky)
    let em = em * ((right - edge) / p.caps_wide(title, em, SLIM, 1.5).max(1.0)).min(1.0);
    let more = p.caps_wide(title, em, SLIM, 1.5) + 34.0;
    let most = right - edge - more;
    let mut place = p.cut(&f.place.to_uppercase(), em, SLIMMER, most * 0.9);
    if most < 80.0 { place.clear() }
    let mut x = edge;
    if !place.is_empty() { x = p.caps(x, foot, &place, em, SLIMMER, WHITE, 1.5) + 34.0; p.fill([x - 18.0, foot - em * 0.76, 2.0, em * 0.82], DIM) }
    let end = p.caps(x, foot, title, em, SLIM, SOFT, 1.5);
    let em = em * 0.82;
    if p.wide(&f.detail, em, SLIM) < right - end - 30.0 { p.end(right, foot, &f.detail, em, SLIM, SOFT) }
}
/// where the picture is higher than wide the words stand under each other
fn stack(p: &mut Page, f: &Face, m: &mut Motion, items: &[(usize, &Item)], first: usize, pos: f32, [x, top, foot]: [f32; 3], vehicles: bool) {
    let right = p.w - x;
    let (step, far) = steps(items.len(), foot - top, 50.0, 74.0, pos);
    let y = top + pos * step - far;
    p.fill([x - 14.0, y + step * 0.14, 6.0, step * 0.72], LIME);
    for (n, (row, i)) in items.iter().enumerate() {
        let (mid, on) = (top + (n as f32 + 0.5) * step - far, n == first);
        if mid - step / 2.0 < top - 2.0 || mid + step / 2.0 > foot + 2.0 { continue }
        p.zone(m, [0.0, mid - step / 2.0, p.w, step], if vehicles { Hit::Row(*row) } else { Hit::Nav(n) });
        let word = i.name.to_uppercase();
        let em = p.fitting(&word, step * if on { 1.02 } else { 0.8 }, TALL, right - x - 66.0);
        if let Some(c) = p.of(i) { p.sign(x + 24.0, mid, c, step * if on { 0.62 } else { 0.5 }, if on { LIME } else { DIM }) }
        let end = p.say(x + 62.0, mid + em * 0.36, &word, em, TALL, if on { WHITE } else { DIM });
        let s = if !i.value.is_empty() { &i.value } else if on { p.note(f).unwrap_or("") } else { "" };
        let room = right - end - 20.0;
        if room > 60.0 && !s.is_empty() { let s = p.cut(s, 24.0, SLIM, room); p.end(right, mid + 8.0, &s, 24.0, SLIM, if on { WHITE } else { SOFT }) }
    }
    p.hints(m, [x, p.h - 32.0, right], f, SLIM, 22.0, [WHITE, NIGHT, SOFT])
}
/// a page of settings: a column at the right, and its name on the lower bar
fn column(p: &mut Page, f: &Face, m: &mut Motion, k: f32, edge: f32, head: f32, up: bool) {
    let (w, h) = (p.w, p.h);
    let title = f.pane.as_ref().map_or(String::new(), |p| p.title.to_uppercase());
    let wide = 880.0f32.min(w);
    let left = w - wide;
    let beside = left > 300.0;
    let (x, top) = if beside {
        over(p, f, k, edge, head, left - 30.0, left);
        let bar = h - 236.0 * k;
        p.draw([0.0, bar - 90.0 * k, left, 90.0 * k], NIGHT.of(0.8), How { down: -1.0, ..How::default() });
        p.fill([0.0, bar, left, h - bar], NIGHT);
        let em = p.fitting(&title, 230.0 * k, TALL, left - edge - 40.0);
        let foot = h - 52.0 * k;
        let long = p.say(edge, foot, &title, em, TALL, WHITE) - edge;
        p.fill([edge, foot - em * 0.72 - 22.0 * k, long, 8.0 * k], LIME);
        (left, 40.0 * k)
    } else { (left, 0.0) };
    p.fill([x, 0.0, wide, h], NIGHT.of(0.96));
    let (from, side) = (x + if wide < 700.0 { 14.0 } else { 34.0 }, if wide < 700.0 { 28.0 } else { 68.0 });
    let top = if beside { top } else {
        let em = if up { 84.0 } else { 62.0 };
        let em = p.fitting(&title, em, TALL, wide - side - 30.0);
        p.fill([from + 14.0, 20.0, p.wide(&title, em, TALL), 6.0], LIME);
        p.say(from + 14.0, 34.0 + em * 0.72, &title, em, TALL, WHITE);
        34.0 + em * 0.72 + 18.0
    };
    p.rows(m, f, [from, top, wide - side, h - 66.0], 1.25, SKIN);
    p.hints(m, [from + 16.0, h - 30.0, w - 24.0], f, SLIM, 22.0, [WHITE, NIGHT, SOFT])
}
