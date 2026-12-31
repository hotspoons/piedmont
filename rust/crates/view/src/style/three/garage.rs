//! Garage: a room in the paint of what is in hand. It stands on a turning floor, before its own name. Every colour of the room is one of its paint that sends back
//! so much light and no more, so that white letters on it are read as well in a yellow room as in a blue one.
use super::*;

const LEAN: f32 = 16.0;
/// white that is a little less than that
const PALE: Tone = Tone(0xe2e6ec, 1.0);
/// a wall, where a lamp shines on it, the floor, and what is darkest
const WALL: f32 = 0.095;
const LAMP: f32 = 0.165;
const FLOOR: f32 = 0.035;
const DEEP: f32 = 0.012;
pub(super) fn skin(room: [f32; 3]) -> Skin {
    let (ink, soft) = (lit(room, 0.02), lit(room, 0.05));
    Skin {
        plain: EVEN, bold: FIRM, grow: 0.98, round: 5.0, lean: 8.0, over: WHITE, soft: PALE, board: lit(room, 0.03), edge: lit(room, 0.3), night: lit(room, 0.006), on_board: WHITE, heads: false,
        rest: Paint { plate: NONE, stripe: NONE, name: WHITE, hint: PALE, says: PALE, value: WHITE, danger: Tone(0xffd0ca, 1.0), warn: Tone(0xffdfab, 1.0), well: lit(room, 0.012), line: lit(room, 0.16), track: lit(room, 0.085), fill: WHITE, knob: WHITE, picked: lit(room, 0.15), on_picked: WHITE, other: PALE, arrow: WHITE, cap: lit(room, 0.012), edge: lit(room, 0.3), key: WHITE, button: WHITE },
        hand: Paint { plate: WHITE, stripe: NONE, name: ink, hint: soft, says: ink, value: soft, danger: Tone(0xa61c12, 1.0), warn: Tone(0x8a3d00, 1.0), well: Tone(0xe4e7ec, 1.0), line: Tone(0xbfc5ce, 1.0), track: Tone(0xb7bec8, 1.0), fill: soft, knob: ink, picked: ink, on_picked: WHITE, other: soft, arrow: ink, cap: ink, edge: ink, key: WHITE, button: WHITE },
    }
}
pub(super) fn wall(c: u32) -> [u32; 2] { let [r, g, b, _] = Tone(c, 1.0).ink(); [WALL, LAMP].map(|y| lit([r, g, b], y).0) }
impl Page<'_, '_> { fn paint(&self, y: f32) -> Tone { lit(self.room, y) } }
pub(super) fn page(p: &mut Page, f: &Face, m: &mut Motion, hand: f32) {
    let (inside, vehicles, w, h) = (f.row.is_some(), pictures(f), p.w, p.h);
    let (up, low) = (tall(w, h), h < 700.0);
    // where the vehicle has room: left, right, and how high its floor is
    let list = 440.0f32.min(w * 0.5);
    let rows = 880.0f32.min(w - 88.0);
    let (left, right, floor) = if vehicles { (40.0, w - 40.0, if up { (74.0 + (h - 364.0) * 0.7).min(h - 310.0) } else { h - 310.0 }) } else if up { (30.0, w - 30.0, h * if inside { 0.27 } else { 0.36 }) } else if inside { (rows + 70.0, w - 20.0, h * 0.74) } else { (list + 70.0, w - 20.0, h * 0.767) };
    let there = right - left > 300.0 && !(up && inside && h < 1000.0);
    let mid = (left + right) / 2.0;
    // the turning floor; in a low picture it is as large as leaves room for what stands on it, over the kinds
    let (tight, rx) = (vehicles && low && !up, ((right - left) * 0.52).min(560.0));
    let rx = if tight { rx.min((h - 275.0) / 0.95) } else { rx };
    let floor = if vehicles && !up { h - 218.0 - rx * SLANT } else { floor };
    p.fill([0.0, 0.0, w, h], p.paint(WALL));
    // light from above on the wall, and the floor before it
    p.draw([mid - 900.0, -h * 0.55, 1800.0, h * 1.44], p.paint(LAMP), How { ellipse: true, soft: 420.0, ..How::default() });
    p.draw([0.0, floor - 60.0, w, h + 60.0 - floor], p.paint(FLOOR), How { down: -1.0, ..How::default() });
    if there {
        // the name, as large as the wall
        let on = if let (true, Some(pane), Some(r)) = (vehicles, &f.pane, f.row) { &pane.rows[r].name } else { f.nav.iter().find(|i| i.icon == "playing").map_or(&f.title, |i| &i.value) };
        let word = on.to_uppercase();
        let (long, sky) = (right - left - if vehicles { 60.0 } else { 0.0 }, if tight { 60.0 } else if vehicles && !up { 86.0 } else if up { 104.0 } else { 40.0 });
        // (in a low picture it ends over the far edge of the floor, whose white line would cross it)
        let stand = p.stand(rx, (floor - sky) * if tight { 0.98 } else if vehicles { 0.78 } else if up { 0.95 } else { 0.8 });
        let [rx, ry, ..] = stand;
        let em = p.fitting(&word, if tight { (floor - ry - 8.0 - sky) / 0.72 } else { (floor - sky) * if vehicles { 0.66 } else { 0.8 } }, BROAD, long);
        // (and where there is height to spare it stands close behind the vehicle all the same)
        let foot = if tight { sky + em * 0.72 } else if vehicles { (sky + 24.0 + em * 0.72).max(floor - rx * 0.73 + em * 0.12) } else if up { sky + em * 0.72 } else { h * 0.278 + em * 0.52 };
        p.draw([mid - 760.0f32.min(w * 0.7), floor - 130.0, 1520.0f32.min(w * 1.4), 330.0], p.paint(LAMP).of(0.8), How { ellipse: true, soft: 130.0, ..How::default() });
        p.mid(mid, foot, &word, em, BROAD, WHITE);
        // the turning floor
        p.draw([mid - rx - 6.0, floor - ry + 16.0, 2.0 * rx + 12.0, 2.0 * ry + 18.0], BLACK.of(0.55), How { ellipse: true, soft: 26.0, ..How::default() });
        p.draw([mid - rx, floor - ry + 12.0, 2.0 * rx, 2.0 * ry], p.paint(0.018), How { ellipse: true, ..How::default() });
        p.draw([mid - rx, floor - ry, 2.0 * rx, 2.0 * ry], p.paint(0.07), How { ellipse: true, ..How::default() });
        p.draw([mid - rx * 0.9, floor - ry * 0.9, 1.8 * rx, 1.8 * ry], p.paint(LAMP), How { ellipse: true, soft: ry * 0.55, ..How::default() });
        p.draw([mid - rx, floor - ry, 2.0 * rx, 2.0 * ry], WHITE.of(0.75), How { ellipse: true, line: 2.0, ..How::default() });
        p.draw([mid - rx * 0.93, floor - ry * 0.93, 1.86 * rx, 1.86 * ry], WHITE.of(0.22), How { ellipse: true, line: 1.5, ..How::default() });
        let sign = if let (true, Some(pane), Some(r)) = (vehicles, &f.pane, f.row) { pane.rows[r].pic } else { f.nav.iter().find(|i| i.icon == "playing").and_then(|i| i.pic) };
        p.vehicle(mid, floor, stand, sign.or_else(|| icon("playing")), WHITE)
    }
    if vehicles { row(p, f, m, hand) } else if inside {
        let title = f.pane.as_ref().map_or("", |p| p.title.as_str());
        let (x, top) = if up { (24.0, if there { floor + h * 0.075 } else { 40.0 }) } else { (44.0, if low { 34.0 } else { 62.0 }) };
        let wide = if up { w - 48.0 } else { rows };
        let em = p.fitting(&title.to_uppercase(), if low || up { 44.0 } else { 78.0 }, BROAD, wide - 20.0);
        // (it is darker where one reads)
        let head = top + em * 0.86;
        p.draw([x - 14.0, top - 26.0, wide + 28.0, h - top + 60.0], p.paint(DEEP).of(0.86), How { round: 12.0, ..How::default() });
        p.say(x + 12.0, head, &title.to_uppercase(), em, BROAD, WHITE);
        p.rows(m, f, [x, head + 22.0, wide, h - 66.0], if up { 1.2 } else { 1.28 });
        let ink = p.paint(DEEP);
        p.hints(m, [x + 16.0, h - 32.0, x + wide], f, EVEN, 16.0, [WHITE, ink, PALE])
    } else { list_(p, f, m, hand, if up { [30.0, floor + h * 0.07, w - 60.0] } else { [50.0, 0.0, list] }, low && !up) }
    if up && !inside || up && vehicles { let ink = p.paint(DEEP); p.fill([0.0, 0.0, w, 74.0], ink.of(0.8)); let s = p.cut(&f.place, 26.0, BROAD, w - 60.0); p.say(30.0, 48.0, &s, 26.0, BROAD, WHITE); }
}
/// the first page's lines, on slanted plates; `top` 0: from the head of the picture
fn list_(p: &mut Page, f: &Face, m: &mut Motion, hand: f32, [x, top, wide]: [f32; 3], low: bool) {
    let h = p.h;
    // (it is darker where one reads)
    if top == 0.0 { p.draw([0.0, 0.0, x + wide * 1.32, h], p.paint(DEEP).of(0.9), How { right: 1.0, ..How::default() }) } else { p.draw([0.0, top - 60.0, p.w, h - top + 60.0], p.paint(DEEP).of(0.8), How { down: -1.0, ..How::default() }); p.fill([0.0, top - 14.0, p.w, h - top + 14.0], p.paint(DEEP).of(0.6)) }
    let top = if top > 0.0 { top } else {
        p.caps(x + 22.0, if low { 40.0 } else { 86.0 }, "Paused", 15.0, FIRM, PALE, 4.0);
        let em = p.fitting(&f.place, if low { 30.0 } else { 38.0 }, BROAD, wide - 10.0);
        p.say(x + 20.0, if low { 72.0 } else { 128.0 }, &f.place, em, BROAD, WHITE);
        if low { 92.0 } else { 168.0 }
    };
    let note = p.note(f).map(|s| p.lines(s, 16.0, EVEN, wide - 40.0));
    let foot = h - 66.0 - if note.is_some() { 48.0 } else { 0.0 };
    let (step, far) = steps(f.nav.len(), foot - top, 38.0, 54.0, hand);
    let ink = p.paint(0.02);
    let y = top + hand * step - far;
    p.draw([x - 6.0, y - 2.0, wide + 16.0, step + 26.0], BLACK.of(0.45), How { round: 10.0, soft: 18.0, lean: LEAN, ..How::default() });
    p.draw([x, y - 3.0, wide, step + 6.0], WHITE, How { round: 5.0, lean: LEAN, ..How::default() });
    p.draw([x, y - 3.0, 12.0, step + 6.0], p.paint(0.16), How { round: 3.0, lean: LEAN, ..How::default() });
    let right = x + wide - 24.0;
    for (i, item) in f.nav.iter().enumerate() {
        let (mid, on) = (top + (i as f32 + 0.5) * step - far, i == f.at);
        if mid - step / 2.0 < top - 2.0 || mid + step / 2.0 > foot + 2.0 { continue }
        p.zone(m, [x - 10.0, mid - step / 2.0, wide + 10.0, step], Hit::Nav(i));
        // (while the plate is on its way there, what it has not reached yet is not dark on dark)
        let on = on && (hand - i as f32).abs() < 0.5;
        let tone = if on { ink } else if item.danger { Tone(0xffd0ca, 1.0) } else { WHITE };
        if let Some(c) = p.of(item) { p.sign(x + 46.0, mid, c, if on { 27.0 } else { 21.0 }, if on { ink } else { PALE }) }
        let (em, font) = if on { ((step * 0.55).min(26.0), BROAD) } else { ((step * 0.5).min(21.0), FIRM) };
        let em = p.fitting(&item.name, em, font, right - x - 78.0);
        let end = p.say(x + 78.0, mid + em * 0.35, &item.name, em, font, tone);
        let room = right - end - 16.0;
        if !item.value.is_empty() && room > 46.0 { let s = p.cut(&item.value, 15.0, EVEN, room); p.end(right, mid + 5.0, &s, 15.0, EVEN, if on { ink } else { PALE }) }
    }
    for (i, l) in note.iter().flatten().enumerate() { p.say(x + 22.0, foot + 24.0 + 21.0 * i as f32, l, 16.0, EVEN, PALE); }
    p.hints(m, [x + 22.0, h - 38.0, x + wide + 20.0], f, EVEN, 16.0, [WHITE, ink, PALE])
}
/// the vehicles of one kind in a row of slanted plates, and the other kinds over it
fn row(p: &mut Page, f: &Face, m: &mut Motion, hand: f32) {
    let (Some(pane), Some(at)) = (&f.pane, f.row) else { return };
    let (all, w, h, ink) = (groups(&pane.rows), p.w, p.h, p.paint(0.02));
    let Some(g) = all.iter().position(|g| g.1.contains(&at)) else { return };
    m.across = true;
    p.draw([0.0, h - 290.0, w, 110.0], p.paint(DEEP).of(0.9), How { down: -1.0, ..How::default() });
    p.fill([0.0, h - 180.0, w, 180.0], p.paint(DEEP).of(0.9));
    if !tall(w, h) { p.caps(72.0, if h < 700.0 { 40.0 } else { 66.0 }, &pane.title, 15.0, FIRM, WHITE, 4.0); }
    if pane.rows[at].wrong { let s = p.cut(&pane.rows[at].hint, 18.0, EVEN, w - 60.0); let l = p.wide(&s, 18.0, EVEN) + 36.0; p.draw([(w - l) / 2.0, h - 254.0, l, 36.0], p.paint(DEEP), How { round: 5.0, ..How::default() }); p.mid(w / 2.0, h - 230.0, &s, 18.0, EVEN, WHITE) }
    // the kinds, in the middle
    let gap = if w < 700.0 { 22.0 } else { 44.0 };
    let one: f32 = all.iter().map(|g| p.wide(&g.0, 21.0, FIRM)).sum();
    let em = 21.0 * ((w - 40.0 - gap * all.len() as f32) / one.max(1.0)).min(1.0);
    let mut x = (w - one * em / 21.0 - gap * all.len() as f32) / 2.0;
    for (n, (name, rows)) in all.iter().enumerate() {
        let wide = p.wide(name, em, FIRM) + gap;
        if n == g { p.draw([x + 4.0, h - 200.0, wide - 8.0, 34.0], WHITE, How { round: 4.0, lean: 9.0, ..How::default() }) } else { p.draw([x + 4.0, h - 200.0, wide - 8.0, 34.0], p.paint(DEEP).of(0.7), How { round: 4.0, lean: 9.0, ..How::default() }) }
        p.mid(x + wide / 2.0, h - 183.0 + em * 0.34, name, em, FIRM, if n == g { ink } else { WHITE });
        if let Some(r) = rows.first() { p.zone(m, [x, h - 204.0, wide, 42.0], Hit::Row(*r)) }
        x += wide
    }
    let rows = &all[g].1;
    let (step, big) = (112.0, 150.0);
    // (all of them if there is room, and else round the one in hand)
    let whole = rows.len() as f32 * step + big - step;
    let pos = (hand - rows[0] as f32).clamp(0.0, rows.len() as f32 - 1.0);
    let from = if whole < w - 140.0 { (w - whole) / 2.0 } else { ((w - big) / 2.0 - pos * step).clamp((w - 30.0 - whole).min(30.0), 30.0) };
    for (n, r) in rows.iter().enumerate() {
        let (i, on) = (&pane.rows[*r], *r == at);
        let shift = ((n as f32 - pos).clamp(0.0, 1.0)) * (big - step);
        let x = from + n as f32 * step + shift;
        if on || x + step < -20.0 || x > w + 20.0 { continue }
        p.draw([x + 4.0, h - 144.0, step - 8.0, 84.0], p.paint(0.10), How { round: 5.0, lean: LEAN, ..How::default() });
        if let Some(c) = i.pic { p.sign(x + step / 2.0, h - 102.0, c, 50.0, PALE) }
        p.zone(m, [x, h - 150.0, step, 96.0], Hit::Row(*r))
    }
    let x = from + pos * step;
    p.draw([x - 6.0, h - 156.0, big + 12.0, 128.0], BLACK.of(0.5), How { round: 14.0, soft: 22.0, lean: 22.0, ..How::default() });
    p.draw([x + 2.0, h - 156.0, big - 4.0, 108.0], WHITE, How { round: 7.0, lean: 20.0, ..How::default() });
    if let Some(c) = pane.rows[at].pic { p.sign(x + big / 2.0, h - 102.0, c, 78.0, ink) }
    p.zone(m, [x, h - 156.0, big, 108.0], Hit::Row(at));
    p.hints(m, [if w < 700.0 { 30.0 } else { 72.0 }, h - 26.0, w - 20.0], f, EVEN, 16.0, [WHITE, ink, PALE])
}
