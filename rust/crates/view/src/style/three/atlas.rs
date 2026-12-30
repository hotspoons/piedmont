//! Atlas: a road atlas lies open at where the player is. The menu is a road along its edge and each line of it a stop; the vehicles are the map's key.
use super::*;

/// dark paper, what is written on it, and what is written smaller; `RED` is what the pin and the road are, `CORAL` the same for letters on the paper
const PAPER: Tone = Tone(0x1f1b17, 1.0);
const INK: Tone = Tone(0xf1e6d0, 1.0);
const BROWN: Tone = Tone(0xbcab8e, 1.0);
const RULE: Tone = Tone(0x4d4336, 1.0);
const RED: Tone = Tone(0xbd2e18, 1.0);
const CORAL: Tone = Tone(0xf47a5c, 1.0);
const CREAM: Tone = Tone(0xfff4e2, 1.0);
const DARK: Tone = Tone(0x741a0d, 1.0);
const WARN: Tone = Tone(0xffb58a, 1.0);
pub(super) const SKIN: Skin = Skin {
    plain: READ, bold: READ, grow: 1.06, round: 6.0, lean: 0.0, over: CORAL, soft: BROWN, board: PAPER, edge: Tone(0x6b5c49, 1.0), night: Tone(0x0e0c0a, 1.0), on_board: CORAL, heads: false,
    rest: Paint { plate: NONE, stripe: NONE, name: INK, hint: BROWN, says: BROWN, value: CORAL, danger: WARN, warn: WARN, well: Tone(0x14110e, 1.0), line: RULE, track: Tone(0x5a4d3e, 1.0), fill: RED, knob: CREAM, picked: Tone(0xd9c9a9, 1.0), on_picked: PAPER, other: BROWN, arrow: BROWN, cap: Tone(0x2f2821, 1.0), edge: Tone(0x7a6a54, 1.0), key: INK, button: CORAL },
    hand: Paint { plate: RED, stripe: NONE, name: CREAM, hint: CREAM, says: CREAM, value: CREAM, danger: CREAM, warn: CREAM, well: DARK, line: Tone(0xdf7f68, 1.0), track: DARK, fill: CREAM, knob: CREAM, picked: CREAM, on_picked: PAPER, other: Tone(0xffe7da, 1.0), arrow: CREAM, cap: CREAM, edge: CREAM, key: PAPER, button: DARK },
};
/// the sheet that is written on: left, top, width and height; the map has what it leaves
fn sheet(w: f32, h: f32, inside: bool, vehicles: bool) -> At {
    if tall(w, h) { let top = (h * if inside { 0.17 } else { 0.25 }).round(); return [0.0, top, w, h - top] }
    let side = if vehicles { if w >= 1400.0 { 1010.0 } else { w - 330.0 } } else if inside { 900.0 } else { 540.0f32.min(w * 0.62) };
    [0.0, 0.0, if w - side < 260.0 { if inside { w } else { side } } else { side }, h]
}
/// the map's part of the picture: left, top, right, lower edge
pub(super) fn free(w: f32, h: f32, inside: bool, vehicles: bool) -> At { let [_, y, s, _] = sheet(w, h, inside, vehicles); if tall(w, h) { [0.0, 0.0, w, y] } else { [s, 0.0, w, h] } }

pub(super) fn page(p: &mut Page, f: &Face, m: &mut Motion, hand: f32) {
    let (inside, vehicles, w, h) = (f.row.is_some(), pictures(f), p.w, p.h);
    let (at, map) = (sheet(w, h, inside, vehicles), free(w, h, inside, vehicles));
    let [x, y, sw, sh] = at;
    // (its paper, until its streets are there)
    if p.shown.chart.is_none() { p.fill([0.0, 0.0, w, h], Tone(0x27221c, 1.0)) }
    if map[2] - map[0] > 60.0 {
        frame(p, map);
        if let Some((spot, dots)) = p.shown.chart {
            let (px, py) = (spot[0] * w, spot[1] * h);
            if !vehicles { let k = ((map[3] - map[1]) / 420.0).clamp(0.55, 1.0); pin(p, px, py, f.nav.iter().find(|i| i.pic.is_some()).and_then(|i| i.pic).or_else(|| icon("playing")), k) }
            if map[3] - map[1] > if vehicles { 640.0 } else { 400.0 } { scale(p, dots / p.b.u) }
        }
        if let Some(s) = p.note(f) { label(p, map, s) }
    }
    // the sheet, which was folded once
    p.draw([x + 30.0, y - 24.0, sw + 30.0, sh + 60.0], BLACK.of(0.34), How { soft: 44.0, round: 30.0, ..How::default() });
    p.fill(at, PAPER);
    for (dx, wide) in [(0.0, 26.0), (sw / 2.0, 34.0)] { p.draw([x + dx, y, wide, sh], BLACK.of(0.30), How { right: 1.0, ..How::default() }) }
    let low = sh < 640.0;
    if vehicles { key(p, f, m, at, low) } else if inside {
        let (head, title) = (if low { 52.0 } else { 74.0 }, f.pane.as_ref().map_or("", |p| p.title.as_str()));
        let edge = if sw < 700.0 { 34.0 } else { 62.0 };
        if !low { p.caps(x + edge + 4.0, y + 58.0, &f.title, 14.0, BOLD, CORAL, 3.0); }
        let em = p.fitting(title, head, SERIF, sw - 2.0 * edge);
        p.say(x + edge, y + if low { 62.0 } else { 126.0 }, title, em, SERIF, INK);
        let top = y + if low { 84.0 } else { 156.0 };
        p.fill([x + edge, top - 8.0, sw - 2.0 * edge, 1.5], RULE);
        p.rows(m, f, [x + edge - 16.0, top + 4.0, sw - 2.0 * edge + 32.0, y + sh - 74.0], 1.28, SKIN)
    } else { road(p, f, m, hand, at, low) }
    p.hints(m, [x + if sw < 700.0 { 34.0 } else { 64.0 }, h - 42.0, x + sw - 24.0], f, READ, 17.0, [INK, PAPER, BROWN]);
}
/// the map's edge: letters along it and numbers down it, as one looks a place up
fn frame(p: &mut Page, [l, t, r, b]: At) {
    let below = b >= p.h;
    const E: f32 = 30.0;
    p.fill([l, t, r - l, E], PAPER);
    p.fill([r - E, t, E, b - t], PAPER);
    if below { p.fill([l, b - E, r - l, E], PAPER) } else { p.fill([l, t, E, b - t], PAPER) }
    let (l, b2) = if below { (l, b - E) } else { (l + E, b) };
    p.fill([l, t + E, r - E - l, 2.0], INK);
    p.fill([r - E - 2.0, t + E, 2.0, b2 - t - E], INK);
    if below { p.fill([l, b2 - 2.0, r - E - l, 2.0], INK) } else { p.fill([l, t + E, 2.0, b2 - t - E], INK) }
    const STEP: f32 = 210.0;
    for i in 0..=((r - E) / STEP) as usize {
        let x = i as f32 * STEP;
        let ends: &[f32] = if below { &[4.0, 0.0] } else { &[4.0] };
        let foot = |y: &f32| if *y > 0.0 { t + 4.0 } else { b - E + 4.0 };
        if x > l + 20.0 && x < r - E { for y in ends { p.fill([x, foot(y), 1.5, E - 8.0], INK.of(0.5)) } p.fill([x, t + E, 1.0, b2 - t - E], INK.of(0.10)) }
        if x + STEP / 2.0 > l + 20.0 && x + STEP / 2.0 < r - E { let s = ((b'A' + (i % 26) as u8) as char).to_string(); for y in ends { p.mid(x + STEP / 2.0, foot(y) + 17.5, &s, 17.0, READ, INK) } }
    }
    for i in 0..((b2 - t - E) / STEP) as usize + 1 {
        let y = t + E + i as f32 * STEP;
        if i > 0 { p.fill([r - E + 4.0, y, E - 8.0, 1.5], INK.of(0.5)); p.fill([l, y, r - E - l, 1.0], INK.of(0.10)) }
        if y + 116.0 < b2 { p.mid(r - E / 2.0, y + 111.0, &(i + 1).to_string(), 17.0, READ, INK) }
    }
}
/// `metre`: points to one
fn scale(p: &mut Page, metre: f32) {
    let feet = if metre > 0.3 { 500.0 } else { 2000.0 };
    let long = feet * 0.3048 * metre;
    let (x, y) = (p.w - 72.0 - long, p.h - 62.0);
    p.draw([x - 22.0, y - 32.0, long + 44.0, 48.0], PAPER, How { round: 5.0, ..How::default() });
    for i in 0..4 { p.fill([x + long * i as f32 / 4.0, y, long / 4.0, 6.0], if i % 2 == 0 { INK } else { PAPER }) }
    p.draw([x - 1.0, y - 1.0, long + 2.0, 8.0], INK, How { line: 1.0, ..How::default() });
    p.say(x, y - 9.0, &format!("{feet:.0} feet"), 16.0, READ, INK);
}
/// something that is pasted on the map, for the line in hand
fn label(p: &mut Page, [l, t, r, b]: At, s: &str) {
    let most = (r - l - 120.0).min(460.0);
    if most < 150.0 { return }
    let lines = p.lines(s, 18.0, READ, most);
    let wide = lines.iter().map(|s| p.wide(s, 18.0, READ)).fold(0.0, f32::max) + 40.0;
    let (high, x) = (26.0 + 25.0 * lines.len() as f32, (l + r - wide) / 2.0);
    let y = if b - t > 400.0 { t + 62.0 } else { b - high - 14.0 };
    p.draw([x - 6.0, y - 2.0, wide + 12.0, high + 12.0], BLACK.of(0.3), How { round: 12.0, soft: 14.0, ..How::default() });
    p.draw([x, y, wide, high], PAPER, How { round: 5.0, ..How::default() });
    for (i, s) in lines.iter().enumerate() { p.mid(x + wide / 2.0, y + 31.0 + 25.0 * i as f32, s, 18.0, READ, INK) }
}
/// a pin that stands on the map, with what one is in on it
fn pin(p: &mut Page, x: f32, y: f32, sign: Option<char>, k: f32) {
    p.draw([x - 34.0 * k, y - 11.0 * k, 68.0 * k, 24.0 * k], BLACK.of(0.45), How { round: 12.0 * k, soft: 13.0 * k, ..How::default() });
    let top = y - 86.0 * k;
    // (its point, whose sides go on from the round without a corner)
    let (r, from) = (36.7 * k, top + 20.5 * k);
    let (high, n) = (y - from, (24.0 * k) as usize);
    for i in 0..n { let t = i as f32 / n as f32; let r = r * (1.0 - t - 1.0 / n as f32); if r > 0.0 { p.fill([x - r, from + t * high, 2.0 * r, high / n as f32 + 0.7], RED) } }
    // (both sides end in the middle, on a small round: further in they would cross)
    let w = 4.0 * k;
    for s in [-1.0, 1.0] { let out = r - w / 2.0; p.draw([x + s * out / 2.0 - w / 2.0, from, w, high], RED, How { lean: s * out, ..How::default() }) }
    p.disc(x, y, w / 2.0, RED);
    p.disc(x, top, 42.0 * k, RED);
    p.disc(x, top, 34.0 * k, INK);
    if let Some(c) = sign { p.sign(x, top, c, 44.0 * k, PAPER) }
}
/// the list, as a road that has been driven as far as the hand is
fn road(p: &mut Page, f: &Face, m: &mut Motion, hand: f32, [x0, y0, sw, sh]: At, low: bool) {
    let right = x0 + sw - 44.0;
    let em = p.fitting(&f.place, if low { 46.0 } else { 74.0 }, SERIF, sw - 62.0 - 40.0);
    p.caps(x0 + 66.0, y0 + if low { 40.0 } else { 66.0 }, if f.place.is_empty() { &f.title } else { "Paused in" }, 14.0, BOLD, CORAL, 3.0);
    p.say(x0 + 62.0, y0 + if low { 46.0 } else { 74.0 } + em * 0.86, &f.place, em, SERIF, INK);
    let (top, foot) = (y0 + if low { 104.0 } else { 172.0 }, y0 + sh - 84.0);
    let n = f.nav.len();
    // (there is more room about the one in hand)
    let much = |i: f32| { let d = (i - hand).abs(); (1.0 - d / 1.2).max(0.0) };
    let sum: f32 = (0..n).map(|i| 1.0 + 1.25 * much(i as f32)).sum();
    let step = ((foot - top) / sum).clamp(35.0, 52.0);
    let mut y = 0.0;
    let mut places: Vec<f32> = (0..n).map(|i| { let h = step * (1.0 + 1.25 * much(i as f32)); let at = y + h / 2.0; y += h; at }).collect();
    let k = (hand.floor() as usize).min(n - 1);
    let here = places[k] + (places[(k + 1).min(n - 1)] - places[k]) * hand.fract();
    let far = top - (here - (foot - top) / 2.0).clamp(0.0, (y - (foot - top)).max(0.0));
    for y in &mut places { *y += far }
    let here = here + far;
    let x = x0 + 88.0;
    let (first, last) = (places[0].max(top - 6.0), places[n - 1].min(foot + 6.0));
    let seen = |y: f32| y > top - 4.0 && y < foot + 4.0;
    p.draw([x - 9.0, first - 9.0, 18.0, last - first + 18.0], Tone(0xa5834f, 1.0), How { round: 9.0, ..How::default() });
    p.draw([x - 6.5, first - 6.5, 13.0, last - first + 13.0], Tone(0xf6c667, 1.0), How { round: 6.5, ..How::default() });
    p.draw([x - 6.5, first - 6.5, 13.0, here - first + 13.0], RED, How { round: 6.5, ..How::default() });
    let (small, large) = ((step * 0.56).clamp(20.0, 25.0), (step * 1.1).clamp(36.0, 46.0));
    for (i, item) in f.nav.iter().enumerate() {
        let (y, on, near) = (places[i], i == f.at, much(i as f32));
        if !seen(y) { continue }
        let high = step * (1.0 + 1.25 * near);
        p.zone(m, [x0 + 40.0, y - high / 2.0, sw - 80.0, high], Hit::Nav(i));
        if near < 0.6 { p.disc(x, y, 7.5, INK); p.disc(x, y, 4.5, PAPER) }
        let em = small + (large - small) * near;
        let tone = if on { CORAL } else if item.danger { WARN } else { INK };
        let (from, foot, serif) = (x0 + 128.0 + 14.0 * near, y + em * 0.34, near > 0.5);
        let em = if serif { p.fitting(&item.name, em, SERIF, right - from) } else { em };
        let end = if near > 0.0 && near < 1.0 { p.grown(from, foot, &item.name, em, if serif { large } else { small }, if serif { SERIF } else { READ }, tone) } else { p.say(from, foot, &item.name, em, if serif { SERIF } else { READ }, tone) };
        if !item.value.is_empty() && !on { let room = right - end - 24.0; if room > 60.0 { let s = p.cut(&item.value, 16.0, READ, room); p.end(right, y + 6.0, &s, 16.0, READ, BROWN) } }
    }
    p.draw([x - 34.0, here - 22.0, 68.0, 60.0], BLACK.of(0.3), How { round: 30.0, soft: 16.0, ..How::default() });
    p.disc(x, here, 27.0, RED);
    p.disc(x, here, 22.5, CREAM);
    p.disc(x, here, 20.5, RED);
    if let Some(c) = p.of(&f.nav[f.at]) { p.sign(x, here, c, 25.0, CREAM) }
    if let Some(i) = f.nav.get(f.at).filter(|i| !i.value.is_empty()) { let s = p.cut(&i.value, 17.0, READ, right - x - 55.0); p.say(x + 55.0, here + (step * 0.8).min(40.0).max(large * 0.34 + 20.0), &s, 17.0, READ, BROWN); }
}
/// the vehicles, as a map explains its signs
fn key(p: &mut Page, f: &Face, m: &mut Motion, [x0, y0, sw, sh]: At, low: bool) {
    let (Some(pane), Some(row)) = (&f.pane, f.row) else { return };
    let edge = if sw < 700.0 { 34.0 } else { 64.0 };
    if !low { p.caps(x0 + edge + 2.0, y0 + 58.0, "Key to", 14.0, BOLD, CORAL, 3.0); }
    p.say(x0 + edge - 2.0, y0 + if low { 58.0 } else { 126.0 }, &pane.title, if low { 48.0 } else { 74.0 }, SERIF, INK);
    let all = groups(&pane.rows);
    let columns = (((sw - 2.0 * edge) / 230.0) as usize).clamp(1, 3);
    let (top, wide) = (y0 + if low { 82.0 } else { 166.0 }, (sw - 2.0 * edge + 26.0) / columns as f32);
    let room = y0 + sh - 76.0 - top;
    // (a group stands in one column if that can be, and else begins where three of it still fit; the step is the largest with which all have room)
    let flow = |step: f32, room: f32, whole: bool| -> Option<Vec<(usize, Option<usize>, f32, f32)>> {
        let (mut out, mut c, mut y) = (vec![], 0, 0.0);
        for (g, (_, rows)) in all.iter().enumerate() {
            if y > 0.0 { y += step * 0.5 }
            if y + step * (1.4 + if whole { rows.len() } else { rows.len().min(3) } as f32) > room + 0.5 { c += 1; y = 0.0 }
            out.push((g, None, c as f32, y));
            y += step * 1.4;
            for r in rows { if y + step > room + 0.5 { c += 1; y = step * 1.4 } out.push((g, Some(*r), c as f32, y)); y += step }
        }
        (c < columns).then_some(out)
    };
    // (where there is not room for all of them, they go on under it)
    let mut step = (34..=46).rev().map(|s| s as f32).find(|s| flow(*s, room, true).is_some()).unwrap_or(46.0);
    let (places, long) = loop {
        if let Some(v) = flow(step, room, true).or_else(|| flow(step, room, false)) { break (v, room) }
        if step > 32.0 { step -= 1.0; continue }
        let mut long = room;
        break loop { long += step; if let Some(v) = flow(step, long, false) { break (v, long) } if long > 9000.0 { return } }
    };
    let far = places.iter().find(|q| q.1 == Some(row)).map_or(0.0, |q| (q.3 + step / 2.0 - room / 2.0).clamp(0.0, long - room));
    m.far[1] = if m.now - m.turned < 0.02 { far } else { near(m.far[1], far, p.dt) };
    let em = (step * 0.56).min(21.0);
    for (g, r, c, y) in places {
        let (x, y) = (x0 + edge + c * wide, top + y - m.far[1]);
        let w = wide - 26.0;
        if y < top - 2.0 || y + step > top + room + 2.0 { continue }
        let Some(r) = r else { p.say(x, y + step * 0.86, &all[g].0, em * 1.25, SERIF, CORAL); p.fill([x, y + step * 1.12, w, 1.5], RULE); continue };
        let (i, mid, on) = (&pane.rows[r], y + step / 2.0, r == row);
        p.zone(m, [x, y, w, step], Hit::Row(r));
        if on {
            p.draw([x - 14.0, mid - step * 0.56 + 5.0, w + 24.0, step * 1.12 + 6.0], BLACK.of(0.35), How { round: 12.0, soft: 14.0, ..How::default() });
            p.draw([x - 10.0, mid - step * 0.56, w + 16.0, step * 1.12], RED, How { round: 7.0, ..How::default() })
        }
        if let Some(c) = i.pic { p.sign(x + step * 0.42, mid, c, step * if on { 0.86 } else { 0.74 }, if on { CREAM } else { INK }) }
        let from = x + step * 1.02;
        let hand = if on { SERIF } else { READ };
        let size = p.fitting(&i.name, if on { em * 1.16 } else { em }, hand, x + w - from - if i.value.is_empty() { 0.0 } else { 16.0 });
        p.say(from, mid + size * 0.34, &i.name, size, hand, if on { CREAM } else { INK });
        // (the one that is driven now)
        if !i.value.is_empty() { p.disc(x + w - 6.0, mid, 5.0, if on { CREAM } else { CORAL }) }
    }
    if let Some(w) = pane.rows[row].wrong.then(|| pane.rows[row].hint.clone()) { let s = p.cut(&w, 17.0, READ, sw - 2.0 * edge); p.say(x0 + edge, y0 + sh - 64.0, &s, 17.0, READ, WARN); }
    // the one in hand, large, on the map
    let [l, t, r, b] = free(p.w, p.h, true, true);
    let (wide, high) = (r - l - 30.0, b - t);
    if wide < 150.0 || high < 120.0 { return }
    let i = &pane.rows[row];
    let k = (high / 270.0).min(wide / 130.0).min(3.1).min(if high < 400.0 { 0.9 } else { 3.1 });
    let (x, y) = if high < 400.0 { (l + 30.0 + 60.0 * k, t + high * 0.5 + 60.0 * k) } else { (l + wide / 2.0, t + high * 0.6) };
    pin(p, x, y, i.pic, k);
    let (x, y, most) = if high < 400.0 { (x + 60.0 * k, t + high * 0.5 + 2.0, r - x - 60.0 * k - 60.0) } else { (x, y + 88.0, wide - 40.0) };
    let em = p.fitting(&i.name, if high < 400.0 { 36.0 } else { 44.0 }, SERIF, most - 56.0);
    let w = p.wide(&i.name, em, SERIF) + 56.0;
    let x = if high < 400.0 { x + w / 2.0 } else { x };
    p.draw([x - w / 2.0 - 8.0, y - 10.0, w + 16.0, 86.0], BLACK.of(0.35), How { round: 16.0, soft: 18.0, ..How::default() });
    p.draw([x - w / 2.0, y - 12.0, w, 72.0], PAPER, How { round: 6.0, ..How::default() });
    p.draw([x - w / 2.0 + 5.0, y - 7.0, w - 10.0, 62.0], RED, How { round: 3.0, line: 1.5, ..How::default() });
    p.mid(x, y + 24.0 + em * 0.34, &i.name, em, SERIF, INK)
}
