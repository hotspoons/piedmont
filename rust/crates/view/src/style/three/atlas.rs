//! Atlas: a road atlas lies open at where the player is. The menu is a road along its edge and each line of it a stop; the vehicles are the map's key.
use super::*;

const PAPER: Tone = Tone(0xf8f0de, 1.0);
const INK: Tone = Tone(0x2a2018, 1.0);
const BROWN: Tone = Tone(0x86745c, 1.0);
const RULE: Tone = Tone(0xcdbb99, 1.0);
const RED: Tone = Tone(0xdc3a1b, 1.0);

pub(super) fn page(p: &mut Page, f: &Face, m: &mut Motion, hand: f32) {
    let vehicles = f.row.is_some();
    let side = if vehicles { 1010.0 } else { 540.0 };
    p.ground(MAP, 0.0, WHITE, Tone(0xf3ead6, 1.0));
    frame(p, side);
    if p.prints.have[MAP - 1] {
        let at = [p.prints.spot[0] * p.w, p.prints.spot[1] * 900.0];
        let at = if vehicles { None } else { Some(at) };
        if let Some([x, y]) = at.filter(|a| a[0] > side + 60.0 && a[0] < p.w - 60.0 && a[1] > 120.0 && a[1] < 840.0) { pin(p, x, y, f.nav.iter().find(|i| i.pic.is_some()).and_then(|i| i.pic).or_else(|| icon("playing")), 1.0) }
        scale(p)
    }
    // the sheet it is written on, which was folded once
    p.draw([side - 30.0, -40.0, 90.0, 980.0], BLACK.of(0.34), How { soft: 44.0, round: 30.0, ..How::default() });
    p.fill([0.0, 0.0, side, 900.0], PAPER);
    p.draw([side - 120.0, 0.0, 120.0, 900.0], Tone(0xb89f74, 0.0), How::default());
    for (x, w) in [(0.0, 26.0), (side / 2.0, 34.0)] { p.draw([x, 0.0, w, 900.0], Tone(0x8f7648, 0.16), How { right: 1.0, ..How::default() }) }
    p.fill([side / 2.0 - 1.5, 0.0, 1.5, 900.0], WHITE.of(0.8));
    if vehicles { key(p, f, m, side) } else { road(p, f, m, hand, side) }
    p.hints(64.0, 852.0, f, vehicles, READ, [INK, PAPER, BROWN]);
}
/// the map's edge: letters along it and numbers down it, as one looks a place up
fn frame(p: &mut Page, from: f32) {
    let w = p.w;
    const E: f32 = 30.0;
    for at in [[0.0, 0.0, w, E], [0.0, 900.0 - E, w, E], [w - E, 0.0, E, 900.0]] { p.fill(at, PAPER) }
    p.fill([from, E, w - E - from, 2.0], INK);
    p.fill([from, 900.0 - E - 2.0, w - E - from, 2.0], INK);
    p.fill([w - E - 2.0, E, 2.0, 900.0 - 2.0 * E], INK);
    const STEP: f32 = 210.0;
    let n = ((w - E) / STEP) as usize;
    for i in 0..=n {
        let x = i as f32 * STEP;
        if x > from + 20.0 && x < w - E { for y in [4.0, 900.0 - E + 4.0] { p.fill([x, y, 1.5, E - 8.0], INK.of(0.5)) } p.fill([x, E, 1.0, 900.0 - 2.0 * E], INK.of(0.10)) }
        if x + STEP / 2.0 > from + 20.0 && x + STEP / 2.0 < w - E { let s = ((b'A' + i as u8) as char).to_string(); p.mid(x + STEP / 2.0, 21.5, &s, 17.0, READ, INK); p.mid(x + STEP / 2.0, 891.5, &s, 17.0, READ, INK) }
    }
    for i in 0..4 {
        let y = 30.0 + i as f32 * 210.0;
        if i > 0 { p.fill([w - E + 4.0, y, E - 8.0, 1.5], INK.of(0.5)); p.fill([from, y, w - E - from, 1.0], INK.of(0.10)) }
        p.mid(w - E / 2.0, y + 111.0, &(i + 1).to_string(), 17.0, READ, INK)
    }
}
fn scale(p: &mut Page) {
    let (w, feet) = (p.w, if p.prints.metre > 0.3 { 500.0 } else { 2000.0 });
    let long = feet * 0.3048 * p.prints.metre;
    let (x, y) = (w - 72.0 - long, 838.0);
    p.draw([x - 22.0, y - 32.0, long + 44.0, 48.0], PAPER.of(0.94), How { round: 5.0, ..How::default() });
    for i in 0..4 { p.fill([x + long * i as f32 / 4.0, y, long / 4.0, 6.0], if i % 2 == 0 { INK } else { WHITE }) }
    p.draw([x - 1.0, y - 1.0, long + 2.0, 8.0], INK, How { line: 1.0, ..How::default() });
    p.say(x, y - 9.0, &format!("{feet:.0} feet"), 16.0, READ, INK);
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
    p.disc(x, top, 34.0 * k, PAPER);
    if let Some(c) = sign { p.sign(x, top, c, 44.0 * k, INK) }
}
/// the list, as a road that has been driven as far as the hand is
fn road(p: &mut Page, f: &Face, m: &mut Motion, hand: f32, side: f32) {
    let em = p.fitting(&f.place, 74.0, SERIF, side - 64.0 - 40.0);
    p.caps(66.0, 66.0, "Paused in", 14.0, BOLD, RED, 3.0);
    p.say(62.0, 74.0 + em * 0.86, &f.place, em, SERIF, INK);
    let (top, foot) = (196.0, 796.0);
    let n = f.nav.len();
    // (there is more room about the one in hand)
    let much = |i: f32| { let d = (i - hand).abs(); (1.0 - d / 1.2).max(0.0) };
    let sum: f32 = (0..n).map(|i| 1.0 + 1.25 * much(i as f32)).sum();
    let step = (foot - top) / sum;
    let mut y = top;
    let places: Vec<f32> = (0..n).map(|i| { let h = step * (1.0 + 1.25 * much(i as f32)); let at = y + h / 2.0; y += h; at }).collect();
    let k = (hand.floor() as usize).min(n - 1);
    let here = places[k] + (places[(k + 1).min(n - 1)] - places[k]) * hand.fract();
    const X: f32 = 88.0;
    let (first, last) = (places[0], places[n - 1]);
    p.draw([X - 9.0, first - 9.0, 18.0, last - first + 18.0], Tone(0xa5834f, 1.0), How { round: 9.0, ..How::default() });
    p.draw([X - 6.5, first - 6.5, 13.0, last - first + 13.0], Tone(0xf6c667, 1.0), How { round: 6.5, ..How::default() });
    p.draw([X - 6.5, first - 6.5, 13.0, here - first + 13.0], RED, How { round: 6.5, ..How::default() });
    for (i, item) in f.nav.iter().enumerate() {
        let (y, on, near) = (places[i], i == f.at, much(i as f32));
        p.zone(m, [40.0, y - step / 2.0, side - 80.0, step], Hit::Nav(i));
        if near < 0.6 { p.disc(X, y, 7.5, INK); p.disc(X, y, 4.5, PAPER) }
        let em = 25.0 + 21.0 * near;
        let tone = if on { RED } else if item.danger { Tone(0x9c2a12, 1.0) } else { INK };
        let end = p.say(128.0 + 14.0 * near, y + em * 0.34, &item.name, em, if near > 0.5 { SERIF } else { READ }, tone);
        if !item.value.is_empty() && !on { let room = side - 48.0 - end - 24.0; let s = p.b.fit(&item.value, false, 15.0, room); if room > 60.0 { p.end(side - 48.0, y + 6.0, &s, 16.0, READ, BROWN) } }
    }
    p.draw([X - 34.0, here - 22.0, 68.0, 60.0], BLACK.of(0.3), How { round: 30.0, soft: 16.0, ..How::default() });
    p.disc(X, here, 27.0, RED);
    p.disc(X, here, 22.5, PAPER);
    p.disc(X, here, 20.5, RED);
    if let Some(c) = p.of(&f.nav[f.at]) { p.sign(X, here, c, 25.0, PAPER) }
    if let Some(i) = f.nav.get(f.at).filter(|i| !i.value.is_empty()) { p.say(143.0, here + 40.0, &i.value, 17.0, READ, BROWN); }
}
/// the vehicles, as a map explains its signs
fn key(p: &mut Page, f: &Face, m: &mut Motion, side: f32) {
    let (Some(pane), Some(row)) = (&f.pane, f.row) else { return };
    p.caps(66.0, 66.0, "Key to", 14.0, BOLD, RED, 3.0);
    p.say(62.0, 138.0, &pane.title, 74.0, SERIF, INK);
    let all = groups(&pane.rows);
    const COLUMNS: usize = 3;
    let (top, room, wide) = (186.0, 624.0, (side - 128.0 + 26.0) / COLUMNS as f32);
    // (a group begins where three of it still fit; the step is the largest with which all have room)
    let flow = |step: f32| -> Option<Vec<(usize, Option<usize>, f32, f32)>> {
        let (mut out, mut c, mut y) = (vec![], 0, 0.0);
        for (g, (_, rows)) in all.iter().enumerate() {
            if y > 0.0 { y += step * 0.5 }
            if y + step * (1.4 + rows.len().min(3) as f32) > room { c += 1; y = 0.0 }
            out.push((g, None, c as f32, y));
            y += step * 1.4;
            for r in rows { if y + step > room + 0.5 { c += 1; y = step * 1.4 } out.push((g, Some(*r), c as f32, y)); y += step }
        }
        (c < COLUMNS).then_some(out)
    };
    let mut step = 46.0;
    let places = loop { if let Some(v) = flow(step) { break v } step -= 1.0; if step < 14.0 { return } };
    let em = (step * 0.56).min(21.0);
    for (g, r, c, y) in places {
        let (x, y) = (64.0 + c * wide, top + y);
        let w = wide - 26.0;
        let Some(r) = r else { p.say(x, y + step * 0.86, &all[g].0, em * 1.25, SERIF, RED); p.fill([x, y + step * 1.12, w, 1.5], RULE); continue };
        let (i, mid, on) = (&pane.rows[r], y + step / 2.0, r == row);
        p.zone(m, [x, y, w, step], Hit::Row(r));
        if on {
            p.draw([x - 14.0, mid - step * 0.56 + 5.0, w + 24.0, step * 1.12 + 6.0], BLACK.of(0.35), How { round: 12.0, soft: 14.0, ..How::default() });
            p.draw([x - 10.0, mid - step * 0.56, w + 16.0, step * 1.12], RED, How { round: 7.0, ..How::default() })
        }
        if let Some(c) = i.pic { p.sign(x + step * 0.42, mid, c, step * if on { 0.86 } else { 0.74 }, if on { PAPER } else { INK }) }
        let from = x + step * 1.02;
        let size = p.fitting(&i.name, if on { em * 1.16 } else { em }, if on { SERIF } else { READ }, x + w - from - if i.value.is_empty() { 0.0 } else { 16.0 });
        p.say(from, mid + size * 0.34, &i.name, size, if on { SERIF } else { READ }, if on { PAPER } else { INK });
        // (the one that is driven now)
        if !i.value.is_empty() { p.disc(x + w - 6.0, mid, 5.0, if on { PAPER } else { RED }) }
    }
    // the one in hand, large, on the map
    let i = &pane.rows[row];
    let (x, y) = ((side + p.w - 30.0) / 2.0, 500.0);
    pin(p, x, y + 40.0, i.pic, 3.1);
    let em = p.fitting(&i.name, 44.0, SERIF, p.w - side - 130.0);
    let w = p.wide(&i.name, em, SERIF) + 56.0;
    p.draw([x - w / 2.0 - 8.0, 618.0, w + 16.0, 86.0], BLACK.of(0.35), How { round: 16.0, soft: 18.0, ..How::default() });
    p.draw([x - w / 2.0, 616.0, w, 72.0], PAPER, How { round: 6.0, ..How::default() });
    p.draw([x - w / 2.0 + 5.0, 621.0, w - 10.0, 62.0], RED, How { round: 3.0, line: 1.5, ..How::default() });
    p.mid(x, 652.0 + em * 0.34, &i.name, em, SERIF, INK)
}
