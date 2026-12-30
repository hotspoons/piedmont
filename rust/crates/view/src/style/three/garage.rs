//! Garage: a room in the paint of what is in hand. It stands on a turning floor, before its own name.
use super::*;

const LEAN: f32 = 16.0;
/// the paint of the vehicle, so light (0 to 1)
fn room(p: &Page, light: f32) -> Tone {
    let c = if p.prints.have[VEHICLE - 1] { p.prints.paint } else { [0.36, 0.45, 0.55] };
    let (most, least) = (c[0].max(c[1]).max(c[2]), c[0].min(c[1]).min(c[2]));
    let (mid, half) = ((most + least) / 2.0, ((most - least) / 2.0).max(1e-3));
    // (as strong a colour as it can be at that light, but never more than its paint was by half)
    let far = (half * 1.5).min(light.min(1.0 - light) * 0.92).min(0.42);
    let v = c.map(|v| (((v - mid) / half * far + light).clamp(0.0, 1.0) * 255.0) as u32);
    Tone(v[0] << 16 | v[1] << 8 | v[2], 1.0)
}
pub(super) fn page(p: &mut Page, f: &Face, m: &mut Motion, hand: f32) {
    let vehicles = f.row.is_some();
    let w = p.w;
    let mid = if vehicles { w / 2.0 } else { w * 0.665 };
    let floor = if vehicles { 590.0 } else { 690.0 };
    p.fill([0.0, 0.0, w, 900.0], room(p, 0.40));
    // light from above on the wall, and the floor before it
    p.draw([mid - 900.0, -500.0, 1800.0, 1300.0], room(p, 0.56), How { ellipse: true, soft: 420.0, ..How::default() });
    p.draw([0.0, floor - 60.0, w, 960.0 - floor], room(p, 0.20), How { down: -1.0, ..How::default() });
    p.draw([mid - 760.0, floor - 130.0, 1520.0, 330.0], room(p, 0.60).of(0.8), How { ellipse: true, soft: 130.0, ..How::default() });
    let name = if let (Some(pane), Some(r)) = (&f.pane, f.row) { pane.rows[r].name.clone() } else { f.nav.iter().find(|i| i.icon == "playing").map_or(String::new(), |i| i.value.clone()) };
    // the name, as large as the wall
    let (left, right) = if vehicles { (70.0, w - 70.0) } else { (500.0, w - 40.0) };
    let word = name.to_uppercase();
    let em = p.fitting(&word, if vehicles { 330.0 } else { 440.0 }, BROAD, right - left);
    let foot = if vehicles { 120.0 + em * 0.72 } else { 250.0 + em * 0.52 };
    p.mid((left + right) / 2.0, foot, &word, em, BROAD, WHITE.of(0.96));
    // the turning floor
    let (rx, ry) = if vehicles { (520.0, 92.0) } else { (560.0, 112.0) };
    p.draw([mid - rx - 6.0, floor - ry + 16.0, 2.0 * rx + 12.0, 2.0 * ry + 18.0], BLACK.of(0.55), How { ellipse: true, soft: 26.0, ..How::default() });
    p.draw([mid - rx, floor - ry + 12.0, 2.0 * rx, 2.0 * ry], room(p, 0.13), How { ellipse: true, ..How::default() });
    p.draw([mid - rx, floor - ry, 2.0 * rx, 2.0 * ry], room(p, 0.30), How { ellipse: true, ..How::default() });
    p.draw([mid - rx * 0.9, floor - ry * 0.9, 1.8 * rx, 1.8 * ry], room(p, 0.46), How { ellipse: true, soft: 60.0, ..How::default() });
    p.draw([mid - rx, floor - ry, 2.0 * rx, 2.0 * ry], WHITE.of(0.75), How { ellipse: true, line: 2.0, ..How::default() });
    p.draw([mid - rx * 0.93, floor - ry * 0.93, 1.86 * rx, 1.86 * ry], WHITE.of(0.22), How { ellipse: true, line: 1.5, ..How::default() });
    if p.prints.have[VEHICLE - 1] {
        let (long, high) = if vehicles { (820.0, 330.0) } else { (900.0, 430.0) };
        let (at, [x, y, cw, ch]) = p.stand([mid - long / 2.0, floor + ry * 0.42 - high, long, high]);
        let low = y + ch;
        p.draw([x - cw * 0.05, low - ch * 0.30, cw * 1.10, ch * 0.42], BLACK.of(0.85), How { ellipse: true, soft: ch * 0.17, ..How::default() });
        p.draw([x + cw * 0.04, low - ch * 0.20, cw * 0.92, ch * 0.22], BLACK.of(0.8), How { ellipse: true, soft: ch * 0.07, ..How::default() });
        p.draw(at, WHITE, How { print: VEHICLE, src: Some([0.0, 0.0, 1.0, 1.0]), ..How::default() });
    }
    if vehicles { row(p, f, m, hand) } else { list(p, f, m, hand) }
}
fn list(p: &mut Page, f: &Face, m: &mut Motion, hand: f32) {
    // (it is darker where one reads)
    p.draw([0.0, 0.0, 620.0, 900.0], room(p, 0.10).of(0.62), How { right: 1.0, ..How::default() });
    p.caps(72.0, 86.0, "Paused", 15.0, FIRM, WHITE.of(0.75), 4.0);
    let em = p.fitting(&f.place, 38.0, BROAD, 430.0);
    p.say(70.0, 128.0, &f.place, em, BROAD, WHITE);
    let n = f.nav.len() as f32;
    let (top, step) = (176.0, (640.0 / n).min(56.0));
    let y = top + hand * step;
    let ink = room(p, 0.22);
    p.draw([44.0, y - 2.0, 440.0, step + 26.0], BLACK.of(0.45), How { round: 10.0, soft: 18.0, lean: LEAN, ..How::default() });
    p.draw([50.0, y - 3.0, 424.0, step + 6.0], WHITE, How { round: 5.0, lean: LEAN, ..How::default() });
    p.draw([50.0, y - 3.0, 12.0, step + 6.0], ink, How { round: 3.0, lean: LEAN, ..How::default() });
    for (i, item) in f.nav.iter().enumerate() {
        let (mid, on) = (top + (i as f32 + 0.5) * step, i == f.at);
        p.zone(m, [40.0, mid - step / 2.0, 440.0, step], Hit::Nav(i));
        let tone = if on { ink } else if item.danger { WHITE.of(0.72) } else { WHITE };
        if let Some(c) = p.of(item) { p.sign(96.0, mid, c, if on { 27.0 } else { 21.0 }, if on { ink } else { WHITE.of(0.8) }) }
        let (em, hand) = if on { (27.0, BROAD) } else { (21.0, FIRM) };
        let end = p.say(128.0, mid + em * 0.35, &item.name, em, hand, tone);
        let room = 452.0 - end - 16.0;
        if !item.value.is_empty() && room > 46.0 { let s = p.b.fit(&item.value, false, 14.0, room); p.end(454.0, mid + 5.0, &s, 15.0, EVEN, if on { ink } else { WHITE.of(0.62) }) }
    }
    p.hints(72.0, 852.0, f, false, EVEN, [WHITE, ink, WHITE.of(0.8)])
}
/// the vehicles of one kind in a row of slanted plates, and the other kinds over it
fn row(p: &mut Page, f: &Face, m: &mut Motion, hand: f32) {
    let (Some(pane), Some(at)) = (&f.pane, f.row) else { return };
    let (all, w, ink) = (groups(&pane.rows), p.w, room(p, 0.22));
    let Some(g) = all.iter().position(|g| g.1.contains(&at)) else { return };
    p.draw([0.0, 640.0, w, 260.0], room(p, 0.07).of(0.85), How { down: -1.0, ..How::default() });
    p.caps(72.0, 66.0, &pane.title, 15.0, FIRM, WHITE.of(0.8), 4.0);
    // the kinds, in the middle
    let long: f32 = all.iter().map(|g| p.wide(&g.0, 21.0, FIRM) + 44.0).sum();
    let mut x = (w - long) / 2.0;
    for (n, (name, rows)) in all.iter().enumerate() {
        let wide = p.wide(name, 21.0, FIRM) + 44.0;
        if n == g { p.draw([x + 4.0, 700.0, wide - 8.0, 34.0], WHITE, How { round: 4.0, lean: 9.0, ..How::default() }) }
        p.mid(x + wide / 2.0, 724.0, name, 21.0, FIRM, if n == g { ink } else { WHITE.of(0.8) });
        if let Some(r) = rows.first() { p.zone(m, [x, 698.0, wide, 38.0], Hit::Row(*r)) }
        x += wide
    }
    let rows = &all[g].1;
    let (step, big) = (112.0, 150.0);
    // (all of them if there is room, and else round the one in hand)
    let whole = rows.len() as f32 * step + big - step;
    let pos = hand - rows[0] as f32;
    let from = if whole < w - 140.0 { (w - whole) / 2.0 } else { ((w - big) / 2.0 - pos * step).clamp(w - 70.0 - whole, 70.0) };
    for (n, r) in rows.iter().enumerate() {
        let (i, on) = (&pane.rows[*r], *r == at);
        let shift = ((n as f32 - pos).clamp(0.0, 1.0)) * (big - step);
        let x = from + n as f32 * step + shift;
        if on || x + step < -20.0 || x > w + 20.0 { continue }
        p.draw([x + 4.0, 756.0, step - 8.0, 84.0], WHITE.of(0.15), How { round: 5.0, lean: LEAN, ..How::default() });
        if let Some(c) = i.pic { p.sign(x + step / 2.0, 798.0, c, 50.0, WHITE.of(0.92)) }
        p.zone(m, [x, 750.0, step, 96.0], Hit::Row(*r))
    }
    let x = from + pos * step;
    p.draw([x - 6.0, 744.0, big + 12.0, 128.0], BLACK.of(0.5), How { round: 14.0, soft: 22.0, lean: 22.0, ..How::default() });
    p.draw([x + 2.0, 744.0, big - 4.0, 108.0], WHITE, How { round: 7.0, lean: 20.0, ..How::default() });
    if let Some(c) = pane.rows[at].pic { p.sign(x + big / 2.0, 798.0, c, 78.0, ink) }
    p.hints(72.0, 874.0, f, true, EVEN, [WHITE, ink, WHITE.of(0.85)])
}
