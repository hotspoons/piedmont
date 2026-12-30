//! Wide shot: the game itself, sharp and whole, and along its foot one line of very large words. The one in hand stands still and the line moves.
use super::*;

const LIME: Tone = Tone(0xd9ff43, 1.0);
const NIGHT: Tone = Tone(0x07090c, 1.0);

pub(super) fn page(p: &mut Page, f: &Face, m: &mut Motion, hand: f32) {
    let (vehicles, w) = (f.row.is_some(), p.w);
    let print = if vehicles { CLOSE } else { WORLD };
    p.ground(print, 0.0, WHITE, NIGHT);
    // out of focus and dark where one reads, and nowhere else
    if p.prints.have[print - 1] { for (from, small) in [(500.0, 3.0), (620.0, 3.0)] { p.draw([0.0, from, w, 900.0 - from], Tone(0x8a8f96, 1.0), How { print, small, down: -1.0, ..How::default() }) } }
    p.draw([0.0, 440.0, w, 460.0], NIGHT.of(0.92), How { down: -1.0, ..How::default() });
    p.draw([0.0, 0.0, w, 260.0], NIGHT.of(0.85), How { down: 1.0, ..How::default() });
    let end = p.caps(84.0, 82.0, &f.place, 34.0, SLIMMER, WHITE, 1.5);
    p.fill([end + 16.0, 56.0, 2.0, 28.0], WHITE.of(0.5));
    p.caps(end + 34.0, 82.0, if vehicles { "Vehicles" } else { &f.title }, 34.0, SLIM, WHITE.of(0.75), 1.5);
    p.end(w - 84.0, 82.0, &f.detail, 28.0, SLIM, WHITE.of(0.75));
    // what stands on the line
    let empty = vec![];
    let rows = f.pane.as_ref().filter(|_| vehicles).map_or(&empty, |p| &p.rows);
    let (items, first): (Vec<(usize, &Item)>, usize) = if vehicles { let all: Vec<_> = rows.iter().enumerate().filter(|r| r.1.pic.is_some()).collect(); let at = all.iter().position(|r| Some(r.0) == f.row).unwrap_or(0); (all, at) } else { (f.nav.iter().enumerate().collect(), f.at) };
    if items.is_empty() { return }
    // (`hand` counts titles too: it says how far the line still is from where it goes)
    let pos = (first as f32 + hand - items[first].0 as f32).clamp(0.0, items.len() as f32 - 1.0);
    let (em, foot, room) = (216.0, 806.0, 58.0);
    let words: Vec<String> = items.iter().map(|i| i.1.name.to_uppercase()).collect();
    let long: Vec<f32> = words.iter().map(|s| p.wide(s, em, TALL)).collect();
    let mut from = vec![0.0f32];
    for l in &long { from.push(from.last().unwrap() + l + room) }
    let k = pos.floor() as usize;
    let begins = from[k] + (from[k + 1] - from[k]) * pos.fract();
    let x0 = if vehicles { 300.0 } else { 236.0 };
    let wide = long[k] + (long[(k + 1).min(long.len() - 1)] - long[k]) * pos.fract();
    for (n, s) in words.iter().enumerate() {
        // (those before it leave room for its picture)
        let x = x0 + from[n] - begins - (pos - n as f32).clamp(0.0, 1.0) * if vehicles { 190.0 } else { 130.0 };
        if x > w || x + long[n] < 0.0 { continue }
        let on = n == first;
        p.say(x, foot, s, em, TALL, if on { WHITE } else { WHITE.of(0.26) });
        p.zone(m, [x, foot - 170.0, long[n] + room, 190.0], if vehicles { Hit::Row(items[n].0) } else { Hit::Nav(n) })
    }
    // the bar over the word in hand, and its picture
    p.draw([x0, foot - 190.0, wide, 9.0], LIME, How::default());
    if let Some(c) = p.of(items[first].1).filter(|_| vehicles) { p.sign(x0 - 104.0, foot - 78.0, c, 150.0, LIME) } else if let Some(c) = p.of(items[first].1) { p.sign(x0 - 84.0, foot - 78.0, c, 92.0, LIME) }
    // where in the line one is
    if vehicles {
        let all = groups(rows);
        let mut x = x0;
        for (name, of) in &all {
            let on = of.contains(&items[first].0);
            if let Some(r) = of.first() { let wide = p.caps_wide(name, 30.0, SLIMMER, 1.0); p.zone(m, [x - 10.0, foot - 250.0, wide + 20.0, 44.0], Hit::Row(*r)) }
            x = p.caps(x, foot - 212.0, name, 30.0, if on { SLIMMER } else { SLIM }, if on { LIME } else { WHITE.of(0.62) }, 1.0) + 34.0
        }
    } else if !items[first].1.value.is_empty() { p.say(x0, foot - 208.0, &items[first].1.value, 34.0, SLIM, WHITE); }
    let (x, long) = (84.0, w - 168.0);
    p.fill([x, 838.0, long, 2.0], WHITE.of(0.25));
    let part = long / items.len() as f32;
    p.fill([x + pos * part, 836.0, part, 6.0], LIME);
    p.hints(84.0, 868.0, f, vehicles, SLIM, [WHITE, NIGHT, WHITE.of(0.85)])
}
