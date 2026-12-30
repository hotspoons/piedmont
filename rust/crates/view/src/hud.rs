//! What is written over the picture. The frame of it is the web game's (`ui/gamehud.ts`): everything stands round the small map, and nothing
//! else is there until it matters.
use crate::{letters::{Pen, SHEET}, map::corner, menu, Words};
use piedmont_core::Long;
use piedmont_engine::{modes::row::Medium, World};
use piedmont_render::{Letters, Rect};
use std::cell::RefCell;

thread_local! { static PEN: RefCell<(Pen, Mind)> = RefCell::default() }
/// Draws with what is on the picture, and with the sheet its letters are on.
pub fn with<T>(w: &World, words: Option<&Words>, size: [u32; 2], f: impl FnOnce(&[Rect], Option<Letters>) -> T) -> T {
    let Some(words) = words else { return f(&[], None) };
    PEN.with_borrow_mut(|(pen, mind)| {
        pen.begin();
        let r = page(w, words, size, pen, mind);
        f(&r, Some(Letters { side: SHEET, ink: &pen.sheet, stamp: pen.stamp }))
    })
}

type Ink = [f32; 3];
const WHITE: Ink = [0.95, 0.95, 0.92];
const SAND: Ink = [0.95, 0.72, 0.3];
const DIM: Ink = [0.55, 0.6, 0.62];
const DARK: [f32; 4] = [0.01, 0.015, 0.02, 0.6];
/// in units of `dot`: a letter's size, from a line's top to where its letters stand, from one line to the next, and how much of the strip is beside the letters
const EM: f32 = 10.5;
const FOOT: f32 = 8.0;
const STEP: f32 = 13.0;
const SIDE: f32 = 5.0;
struct Page<'a> { out: Vec<Rect>, size: [f32; 2], dot: f32, pen: &'a mut Pen }
impl Page<'_> {
    /// whole dots of the picture, so that no edge is a blur
    fn rect(&mut self, x: f32, y: f32, w: f32, h: f32, ink: [f32; 4]) {
        let ([sx, sy], [x, y, r, b]) = (self.size, [x, y, x + w, y + h].map(f32::round));
        self.out.push(Rect { at: [x / sx, y / sy, (r - x) / sx, (b - y) / sy], ink, uv: [0.0; 4] })
    }
    fn wide(&self, s: &str, bold: bool) -> f32 { self.pen.wide(s, bold, EM * self.dot) }
    /// `y`: the top of the line; gives back where it ends
    fn text(&mut self, x: f32, y: f32, s: &str, ink: Ink, bold: bool) -> f32 { let d = self.dot; self.at(x, y + FOOT * d, s, [ink[0], ink[1], ink[2], 1.0], bold, EM * d) }
    fn at(&mut self, mut x: f32, foot: f32, s: &str, ink: [f32; 4], bold: bool, em: f32) -> f32 {
        let (foot, [sx, sy]) = (foot.round(), self.size);
        for c in s.chars() {
            let (cut, next) = self.pen.put(c, bold, em, x);
            if let Some((c, at)) = cut { let [w, h] = c.size.map(f32::from); self.out.push(Rect { at: [(at + c.off[0]) / sx, (foot + c.off[1]) / sy, w / sx, h / sy], ink, uv: [f32::from(c.from[0]), f32::from(c.from[1]), w, h] }) }
            x = next
        }
        x
    }
    /// The same on nothing at all, with a dark edge round every letter; `foot`: where they stand.
    fn ink(&mut self, x: f32, foot: f32, s: &str, ink: Ink, bold: bool, em: f32) -> f32 {
        let by = (0.55 * self.dot).round().max(1.0);
        for (i, j) in [(by, 0.0), (-by, 0.0), (0.0, by), (0.0, -by)] { self.at(x + i, foot + j, s, [0.0, 0.0, 0.0, 0.5], bold, em); }
        self.at(x, foot, s, [ink[0], ink[1], ink[2], 1.0], bold, em)
    }
    /// a dark strip behind a line that is so wide
    fn strip(&mut self, x: f32, y: f32, wide: f32) { let d = self.dot; self.rect(x - SIDE * d, y - 2.0 * d, wide + 2.0 * SIDE * d, STEP * d, DARK) }
    /// a line on a strip of its own
    fn line(&mut self, x: f32, y: f32, s: &str, ink: Ink, bold: bool) { let w = self.wide(s, bold); self.strip(x, y, w); self.text(x, y, s, ink, bold); }
    /// the same, in the middle of the picture
    fn amid(&mut self, y: f32, s: &str, ink: Ink) { let x = (self.size[0] - self.wide(s, true)) / 2.0; self.line(x, y, s, ink, true) }
    /// as much of a line as there is room for
    fn cut(&self, s: &str, bold: bool, most: f32) -> String {
        if self.wide(s, bold) <= most { return s.into() }
        let mut s = s.to_string();
        while !s.is_empty() && self.wide(&s, bold) + self.wide("…", bold) > most { s.pop(); }
        s + "…"
    }
    /// longer lines are cut where there is a space
    fn wrap(&self, s: &str, bold: bool, most: f32) -> Vec<String> {
        let mut out = vec![String::new()];
        for w in s.split_whitespace() {
            let l = out.last_mut().unwrap();
            if l.is_empty() { l.push_str(w) } else if self.wide(l, bold) + self.wide(" ", bold) + self.wide(w, bold) > most { out.push(w.into()) } else { l.push(' '); l.push_str(w) }
        }
        out
    }
}
/// What the next picture has to know of this one: the words of the job in hand, and until when its list stands open.
#[derive(Default)]
struct Mind { words: String, until: f64, /** the same for health, for breath and for what is in the hand; and what that was */ health: f64, breath: f64, hand: f64, has: String }
/// letters about a thing to do that fit beside it
const SHORT: usize = 14;
/// s the list stands open when it has changed
const OPEN: f64 = 7.0;
/// s the bars stay when they are full again, and the names of what is in the hand when nothing has come of it
const BARS: f64 = 3.5;
const HAND: f64 = 4.0;
/// is it still before then? (a clock may have run past what it was set for: then it is a new world)
fn before(w: &World, until: f64, long: f64) -> bool { w.time < until && until - w.time <= long + 1.0 }
/// which of the eight ways an arrow points: `by` is 0 straight on and grows to the right
fn arrow(by: f64) -> char { ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'][(by / std::f64::consts::FRAC_PI_4).round().rem_euclid(8.0) as usize] }
fn compass(f: [f64; 2]) -> &'static str { ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][(f[0].atan2(-f[1]) / std::f64::consts::FRAC_PI_4).round().rem_euclid(8.0) as usize] }
/// 1234 is 1,234
fn round(v: f64, to: f64) -> String { let v = (v / to).round() * to; let n = format!("{:.0}", v.abs()); let mut s = String::new(); for (i, c) in n.chars().enumerate() { if i > 0 && (n.len() - i) % 3 == 0 { s.push(',') } s.push(c) } if v < 0.0 { s.insert(0, '-') } s }
/// The job in hand, one line on `at` (its left, its foot, its width): which way, what, how far. What else there is to say of it stands over it for a few seconds when it is new.
fn job(p: &mut Page, w: &World, mind: &mut Mind, [x, foot, wide]: [f32; 3]) {
    let (none, d) = (piedmont_engine::Board::default(), p.dot);
    // (without the goals there is still the way to them)
    let (b, goal, race) = if w.hides("goals") { (&none, w.goal().filter(|_| !w.hides("way")), None) } else { (&w.board, w.goal(), w.race_line()) };
    let pick = b.pick.filter(|i| *i < b.todo.len()).or_else(|| b.todo.iter().position(|t| !t.1));
    let next = pick.map(|i| b.todo[i].0.as_str());
    let hint = |i: usize| b.hints.get(i).map_or("", String::as_str);
    let of = goal.as_ref().map(|g| g.1.as_str()).filter(|s| !s.is_empty());
    let title = race.as_deref().or(next).or(of).or(Some(b.goal.as_str()).filter(|s| !s.is_empty())).unwrap_or(&b.title);
    let words = format!("{}|{}|{of:?}|{:?}|{:?}|{}", b.title, b.goal, b.todo, b.pick, b.folded);
    if words != mind.words { (mind.words, mind.until) = (words, w.time + OPEN) }
    if title.is_empty() { return }
    let inside = wide - 2.0 * SIDE * d;
    let far = goal.as_ref().filter(|_| !w.hides("way")).map(|(to, _)| {
        let (at, c) = (w.here(), &w.camera);
        // the camera's way and not the car's: it is read on the screen
        let (dx, dz, f) = (to[0] - at[0], to[1] - at[2], [c.at[0] - c.eye[0], c.at[2] - c.eye[2]]);
        (arrow((f[0] * dz - f[1] * dx).atan2(f[0] * dx + f[1] * dz)), crate::map::far_text(dx.long(dz), w.wishes.metric))
    });
    let mut rows: Vec<(String, Ink, bool)> = vec![];
    if !b.folded && before(w, mind.until, OPEN) {
        for (s, ink, bold) in [(&b.title, SAND, true), (&b.goal, WHITE, false)] { if !s.is_empty() && s != title { rows.extend(p.wrap(s, bold, inside).into_iter().map(|l| (l, ink, bold))) } }
        if let Some(s) = of.filter(|s| *s != title && *s != b.goal) { rows.extend(p.wrap(s, false, inside).into_iter().map(|l| (l, WHITE, false))) }
        if b.todo.len() > 1 || pick.is_some_and(|i| !hint(i).is_empty()) { for (i, (s, done)) in b.todo.iter().enumerate() {
            // (a word or two stands beside it; a hint only under the one in hand, or the list is a page)
            let (h, mine) = (hint(i), pick == Some(i));
            let long = h.chars().count() > SHORT;
            let beside = if h.is_empty() || long { String::new() } else { format!("  {h}") };
            rows.extend(p.wrap(&format!("{} {s}{beside}", if *done { "✓" } else { "–" }), mine, inside).into_iter().map(|l| (l, if *done { DIM } else { WHITE }, mine)));
            if long && mine { rows.extend(p.wrap(h, false, inside).into_iter().map(|l| (l, SAND, false))) }
        } }
    }
    let end = if let Some((_, far)) = &far { far.clone() } else { String::new() };
    let score = !b.score.is_empty() && b.score != title;
    if score && (!rows.is_empty() || far.is_some()) { rows.push((b.score.clone(), SAND, false)) }
    let end = if score && end.is_empty() && rows.is_empty() { b.score.clone() } else { end };
    // (a name that is too long for the line it has begins in the one above)
    let room = inside - p.wide(&end, false) - 4.0 * d - far.as_ref().map_or(0.0, |(way, _)| p.wide(&way.to_string(), true) + 4.0 * d);
    let mut lines = p.wrap(title, true, room);
    let title = lines.pop().unwrap_or_default();
    rows.extend(lines.into_iter().map(|l| (l, WHITE, true)));
    let title = title.as_str();
    let (high, step) = (15.0 * d, STEP * d);
    let more = if rows.is_empty() { 0.0 } else { rows.len() as f32 * step + 4.0 * d };
    let top = foot - high - more;
    p.rect(x, top, wide, foot - top, [DARK[0], DARK[1], DARK[2], 0.72]);
    for (i, (l, ink, bold)) in rows.iter().enumerate() { let l = p.cut(l, *bold, inside); p.text(x + SIDE * d, top + 4.0 * d + i as f32 * step, &l, *ink, *bold); }
    let (y, mut at) = (foot - high + 3.0 * d, x + SIDE * d);
    if let Some((way, _)) = &far { at = p.text(at, y, &way.to_string(), SAND, true) + 4.0 * d }
    let w = p.wide(&end, false);
    let l = p.cut(title, true, x + wide - SIDE * d - w - 4.0 * d - at);
    p.text(at, y, &l, WHITE, true);
    p.text(x + wide - SIDE * d - w, y, &end, DIM, false);
}
/// Beside the map, on its lower edge: the street, how high and which way, on what, how fast and in what gear. Gives back the top of the next line over it.
fn read(p: &mut Page, w: &World, words: &Words, x: f32, foot: f32) -> f32 {
    let d = p.dot;
    if w.fly.is_some() || w.name().is_empty() { return foot - STEP * d }
    let (r, c, at) = (w.rider.as_ref(), w.car.as_ref().filter(|_| w.rider.is_none()), w.here());
    let foot_ = r.is_some_and(|r| r.row.on_foot());
    let (f, speed) = w.heading();
    let flies = r.is_some_and(|r| r.row.medium == Medium::Air && !r.state.grounded);
    const BIG: f32 = 25.0;
    let mut y = foot;
    let metric = w.wishes.metric;
    let high = |m: f64, to: f64| if metric { format!("{} m", round(m, if to > 1.0 { 5.0 } else { 1.0 })) } else { format!("{} ft", round(m * 3.280_84, to)) };
    if !foot_ && !w.hides("speed") {
        let (n, em) = (format!("{:.0}", speed * if metric { 3.6 } else { 2.236_936 }), BIG * d);
        let end = p.ink(x, y, &n, WHITE, true, em);
        let end = p.ink(end + 3.0 * d, y, if metric { "km/h" } else { "mph" }, WHITE, false, EM * d);
        if let Some((gear, hot)) = words.gear.filter(|_| c.is_some() && !w.hides("gear")) {
            let g = if c.is_some_and(|c| c.state.speed < -0.3) { "R".into() } else if gear > 0 { gear.to_string() } else { "N".into() };
            p.ink(end + 5.0 * d, y, &g, if hot > 0.93 { [1.0, 0.25, 0.16] } else { WHITE }, true, EM * d);
        }
        y -= BIG * 0.86 * d
    }
    let mut tags: Vec<String> = if foot_ { vec![] } else { vec![w.name().into()] };
    if let Some(c) = c { if c.state.slide.abs() > 1.0 { tags.push("sliding".into()) } if c.state.airborne { tags.push("in the air".into()) } }
    if flies { if let Some(g) = w.level(at[0], at[2], at[1]) { tags.push(high(at[1] - g, 10.0) + " up") } }
    if w.paused { tags.push("paused".into()) }
    let road = w.site.as_ref().filter(|_| !flies && !w.hides("street-names")).and_then(|s| s.road_at(at[0], at[2], 20.0).map(|(r, off, ..)| (&s.roads[r], off))).filter(|(r, off)| *off < r.half + 3.0).map_or(String::new(), |(r, _)| r.name.clone());
    let place = [(w.site.is_some() && !w.hides("height")).then(|| high(at[1], if flies { 10.0 } else { 1.0 })), (!w.hides("heading")).then(|| compass(f).into())].into_iter().flatten().collect::<Vec<String>>().join("   ");
    for (s, bold) in [(tags.join("   "), false), (place, false), (road, true)] { if !s.is_empty() { p.ink(x, y, &s, WHITE, bold, EM * d); y -= STEP * d } }
    y - STEP * d
}
/// Health and breath, side by side, `at`: their left, their foot and their width; nothing while there is nothing to say of them. `setHealth`, `setPowers` of the web's.
fn bars(p: &mut Page, w: &World, mind: &mut Mind, [x, foot, wide]: [f32; 3]) {
    let (me, d) = (&w.board.person, p.dot);
    if me.danger || me.health.is_some_and(|k| k < 0.995) { mind.health = w.time + BARS }
    if me.breath.is_some_and(|k| k < 0.995) { mind.breath = w.time + BARS }
    let low = me.health.is_some_and(|k| k < 0.3);
    let all = [(me.health.filter(|_| before(w, mind.health, BARS)), 2.0, if low { [1.0, 0.14, 0.09] } else { [0.17, 0.62, 0.24] }), (me.breath.filter(|_| before(w, mind.breath, BARS)), 1.0, [0.28, 0.57, 0.89])];
    let (gap, high) = (4.0 * d, 4.0 * d);
    let (sum, n) = all.iter().filter(|b| b.0.is_some()).fold((0.0, 0), |s, b| (s.0 + b.1, s.1 + 1));
    let mut x = x;
    for (i, (k, share, ink)) in all.into_iter().enumerate() {
        let Some(k) = k else { continue };
        let long = (wide - gap * (n - 1) as f32) * share / sum;
        // it beats while there is little left
        let beat = if i == 0 && low { 0.5 - 0.5 * (w.time * std::f64::consts::TAU / 0.9).cos() as f32 } else { 0.0 };
        if beat > 0.0 { p.rect(x - 2.0 * d, foot - high - 2.0 * d, long + 4.0 * d, high + 4.0 * d, [ink[0], ink[1], ink[2], beat]) }
        p.rect(x - d, foot - high - d, long + 2.0 * d, high + 2.0 * d, [0.0, 0.0, 0.0, 0.62]);
        p.rect(x, foot - high, long * k as f32, high, [ink[0], ink[1], ink[2], 1.0]);
        x += long + gap
    }
}
/// The spells and what is in the hand, in the lower corner on the right: all of them when something has changed, and then only the one in hand.
fn hand(p: &mut Page, w: &World, mind: &mut Mind, foot: f32) {
    let (me, d) = (&w.board.person, p.dot);
    let has = format!("{:?}{:?}", me.spells.iter().map(|s| (&s.name, s.picked)).collect::<Vec<_>>(), me.weapon);
    if has != mind.has { (mind.has, mind.hand) = (has, w.time + HAND) }
    if me.spells.iter().any(|s| s.cooling > 0.0) { mind.hand = w.time + HAND }
    let (live, right) = (me.danger || before(w, mind.hand, HAND), p.size[0] - 14.0 * d);
    let mut y = foot;
    if let Some((name, rounds)) = &me.weapon {
        let mut end = right;
        if !rounds.is_empty() { end -= p.pen.wide(rounds, true, 17.0 * d); p.ink(end, y, rounds, WHITE, true, 17.0 * d); end -= 7.0 * d }
        if live || rounds.is_empty() { p.ink(end - p.wide(name, false), y, name, WHITE, false, EM * d); }
        y -= 22.0 * d
    }
    let wide = me.spells.iter().filter(|s| live || s.picked).map(|s| p.wide(&s.name, true)).fold(0.0, f32::max);
    let step = (STEP + 2.0) * d;
    for s in me.spells.iter().rev().filter(|s| live || s.picked) {
        let (x, top, long, high) = (right - wide - 2.0 * SIDE * d, y - step + 3.0 * d, wide + 2.0 * SIDE * d, STEP * d);
        let on = live && s.picked;
        p.rect(x, top, long, high, if on { [SAND[0], SAND[1], SAND[2], 0.95] } else { DARK });
        let ink = if on { [0.03, 0.025, 0.02] } else if s.dear { DIM } else { WHITE };
        p.text(x + SIDE * d, top + 2.0 * d, &s.name, ink, s.picked);
        // (the shade goes from it as it can be cast again)
        if s.cooling > 0.0 { p.rect(x, top, long * s.cooling as f32, high, [0.0, 0.0, 0.0, 0.55]) }
        y -= step
    }
}
fn page(w: &World, words: &Words, size: [u32; 2], pen: &mut Pen, mind: &mut Mind) -> Vec<Rect> {
    let dot = menu::dot(size);
    let mut p = Page { out: vec![], size: size.map(|v| v as f32), dot, pen };
    let (left, step) = (14.0 * dot, STEP * dot);
    let most = (p.size[0] - 2.0 * left).min(420.0 * dot);
    let b = &w.board;
    if b.hidden || w.hides("hud") { menu(&mut p, w, words, size); return p.out }
    let a = &w.aloft;
    if a.left > 0.0 && !a.name.is_empty() {
        let em = 26.0 * dot;
        let x = (p.size[0] - p.pen.wide(&a.name, true, em)) / 2.0;
        let y = p.size[1] * 0.3;
        p.ink(x, y, &a.name, WHITE, true, em);
    }
    if a.on {
        if !a.hint.is_empty() { p.amid(p.size[1] * 0.88, &a.hint, WHITE) }
        menu(&mut p, w, words, size);
        return p.out
    }
    if let Some(e) = &b.end { p.amid(p.size[1] * 0.4, e, SAND) }
    // the small map, if there is one: the job in hand stands on top of it, and what one drives, how fast and where beside it
    let map = (words.aside > 0.0 && w.site.is_some() && !w.hides("minimap")).then(|| corner(size).map(|v| v as f32));
    let aside = map.map_or(0.0, |m| m[0] + m[2]);
    let (x, low) = map.map_or((left, p.size[1] - 14.0 * dot), |m| (aside + 9.0 * dot, m[1] + m[3]));
    let mut foot = read(&mut p, w, words, x, low);
    job(&mut p, w, mind, map.map_or([left, foot, 190.0 * dot], |m| [m[0], m[1] - 4.0 * dot, m[2].max(150.0 * dot)]));
    if map.is_none() { foot -= step * 1.5 }
    bars(&mut p, w, mind, map.map_or([left, low + 9.0 * dot, 150.0 * dot], |m| [m[0] + 5.0 * dot, m[1] + m[3] - 4.0 * dot, m[2] - 10.0 * dot]));
    hand(&mut p, w, mind, low);
    if let Some((what, part)) = b.hold {
        // the one ring for everything that is held
        const N: usize = 40;
        let (x, y, r) = (p.size[0] / 2.0, p.size[1] * 0.6, 13.0 * dot);
        for i in 0..N {
            let (s, c) = (i as f32 / N as f32 * std::f32::consts::TAU).sin_cos();
            let ink = if (i as f64) < part * N as f64 { [SAND[0], SAND[1], SAND[2], 1.0] } else { [0.02, 0.03, 0.04, 0.55] };
            p.rect((x + s * r - 1.5 * dot).round(), (y - c * r - 1.5 * dot).round(), 3.0 * dot, 3.0 * dot, ink)
        }
        p.amid(y + r + 8.0 * dot, what, WHITE)
    }
    if let Some(t) = &b.prompt { p.amid(p.size[1] * 0.7, &format!("{}   {t}", menu::key_of(w, "enter")), SAND) }
    if b.packed { p.amid(p.size[1] * 0.7 + step, &format!("{}   What is in the car", menu::either(w, "gear", "hold")), SAND) }
    for l in words.news.iter().rev().take(4).flat_map(|n| { let mut v = p.wrap(n, false, (most - aside).max(120.0 * dot)); v.reverse(); v }).collect::<Vec<_>>() { p.line(x + SIDE * dot, foot, &l, WHITE, false); foot -= step }
    // all lines of the box are as wide as the widest, so that it is one box
    let wide = words.panel.iter().map(|l| p.wide(l, false)).fold(0.0, f32::max).min(most).ceil();
    let mut y = left;
    for l in words.panel { let (x, l) = (p.size[0] - left - wide, p.cut(l, false, most)); p.strip(x, y, wide); p.text(x, y, &l, WHITE, false); y += step }
    if let Some(m) = b.trunk.as_ref().or(b.menu.as_ref()) {
        let gap = 14.0 * dot;
        let wide = m.rows.iter().map(|r| p.wide(&r.0, false) + p.wide(&r.1, false) + gap).chain([p.wide(&m.title, true), 150.0 * dot]).fold(0.0, f32::max).min(most).ceil();
        let (x, mut y) = (p.size[0] - left - wide, p.size[1] * 0.25);
        p.strip(x, y, wide);
        let t = p.cut(&m.title, true, wide);
        p.text(x, y, &t, SAND, true);
        // (as many as there is room for, round the one that is chosen)
        let room = ((p.size[1] * 0.6 / step) as usize).max(3);
        let from = (m.at + 1).saturating_sub(room);
        for (i, (l, d, can)) in m.rows.iter().enumerate().skip(from).take(room) {
            y += step;
            let ink = if i == m.at { SAND } else if *can { WHITE } else { DIM };
            p.strip(x, y, wide);
            if i == m.at { p.rect(x - SIDE * dot, y - 2.0 * dot, wide + 2.0 * SIDE * dot, step, [SAND[0], SAND[1], SAND[2], 0.1]) }
            let (l, at) = (p.cut(l, false, wide - p.wide(d, false) - gap / 2.0), x + wide - p.wide(d, false));
            p.text(x, y, &l, ink, false);
            p.text(at, y, d, ink, false);
        }
        y += step;
        p.strip(x, y, wide);
        p.text(x, y, if m.depth > 0 { "A  choose     B  back" } else { "A  choose     B  close" }, DIM, false);
    }
    menu(&mut p, w, words, size);
    if let Some(m) = words.menu.filter(|m| m.turns()) { let (at, lines) = m.tuner.sheet(&m.now.tuning, size); sheet(&mut p, at, &lines) }
    p.out
}
fn menu(p: &mut Page, w: &World, words: &Words, size: [u32; 2]) {
    let Some(m) = words.menu.filter(|m| m.open) else { return };
    p.rect(0.0, 0.0, p.size[0], p.size[1], [0.0, 0.0, 0.0, 0.35]);
    sheet(p, m.place(size), &m.lines(w))
}
/// lines on a dark sheet: a place and a size in dots of the picture
fn sheet(p: &mut Page, [x, y, wide, h]: [f32; 4], lines: &[menu::Line]) {
    let dot = p.dot;
    p.rect(x - 12.0 * dot, y - 10.0 * dot, wide + 24.0 * dot, h + 16.0 * dot, [0.008, 0.012, 0.016, 0.93]);
    for (i, l) in lines.iter().enumerate() {
        let at = y + i as f32 * menu::STEP * dot;
        if l.on { p.rect(x - 6.0 * dot, at - 2.0 * dot, wide + 12.0 * dot, menu::STEP * dot, [SAND[0], SAND[1], SAND[2], 0.1]) }
        let ink = if l.on || l.head { SAND } else { WHITE };
        for (k, (from, s)) in l.cells.iter().enumerate() {
            let from = x + from * dot;
            // (up to the next one, or to the end)
            let s = p.cut(s, l.head, x + l.cells.get(k + 1).map_or(wide, |n| n.0 * dot) - from);
            p.text(from, at, &s, ink, l.head);
        }
        if let Some((from, part)) = l.bar {
            const LONG: f32 = 120.0;
            for (part, ink) in [(1.0, [1.0, 1.0, 1.0, 0.14]), (part, [ink[0], ink[1], ink[2], 1.0])] { p.rect(x + from * dot, at + 3.0 * dot, LONG * part * dot, 3.0 * dot, ink) }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn which_way_and_how_much() {
        assert_eq!([0.0, 0.8, 1.6, 3.1, -3.1, -1.5].map(arrow), ['↑', '↗', '→', '↓', '↓', '←']);
        assert_eq!([[0.0, -1.0], [1.0, 0.0], [0.0, 1.0], [-1.0, -1.0]].map(compass), ["N", "E", "S", "NW"]);
        assert_eq!([7.0, 1234.4, -1_234_567.0].map(|v| round(v, 1.0)), ["7", "1,234", "-1,234,567"]);
    }
    #[test]
    fn the_font_has_what_is_written() { let pen = Pen::default(); for c in "↑↗→↘↓↙←↖✓–…".chars() { for bold in [false, true] { assert!(pen.has(c, bold), "{c}") } } }
    #[test]
    fn what_is_in_the_car_is_said_and_then_listed() {
        let (mut w, mut pen, mut mind) = (World::default(), Pen::default(), Mind::default());
        let words = Words { news: &[], panel: &[], menu: None, aside: 0.0, gear: None };
        let mut n = |w: &World| page(w, &words, [1280, 720], &mut pen, &mut mind).len();
        let none = n(&w);
        w.board.packed = true;
        let said = n(&w);
        w.input.pad.connected = true;
        assert!(said > none + 10 && n(&w) > said + 4, "a pad's button is said too");
        w.board.packed = false;
        w.board.trunk = Some(piedmont_engine::Choices { title: "In the car".into(), rows: vec![("Skates".into(), String::new(), true)], ..Default::default() });
        assert!(n(&w) > none + 15);
    }
    #[test]
    fn a_new_job_opens_and_folds_again() {
        let (mut w, mut pen, mut mind) = (World::default(), Pen::default(), Mind::default());
        w.board.todo = vec![("light the lamp".into(), false), ("go home".into(), false)];
        let words = Words { news: &[], panel: &[], menu: None, aside: 0.0, gear: None };
        let mut n = |w: &World| page(w, &words, [1280, 720], &mut pen, &mut mind).len();
        let open = n(&w);
        w.time = 10.0;
        let shut = n(&w);
        w.board.todo[0].1 = true;
        assert!(shut > 5 && open > shut + 10 && n(&w) > shut + 10, "{open} {shut}");
        w.board.folded = true;
        assert!(n(&w) < open);
    }
    #[test]
    fn health_and_what_is_in_the_hand_are_there_while_they_matter() {
        use piedmont_engine::{Person, Spell};
        let (mut w, mut pen, mut mind) = (World::default(), Pen::default(), Mind::default());
        let words = Words { news: &[], panel: &[], menu: None, aside: 0.0, gear: None };
        let mut n = |w: &World| { let p = page(w, &words, [1280, 720], &mut pen, &mut mind); (p.len(), p.iter().filter(|r| r.ink[0] == 1.0 && r.ink[1] == 0.14).count()) };
        let none = n(&w).0;
        w.board.person = Person { health: Some(1.0), ..Person::default() };
        assert_eq!(n(&w).0, none, "in full health, with nobody about");
        w.board.person.health = Some(0.5);
        assert_eq!(n(&w), (none + 2, 0));
        (w.board.person.health, w.time) = (Some(0.2), 0.45);
        assert_eq!(n(&w), (none + 3, 2), "red, and it beats");
        (w.board.person.health, w.time) = (Some(1.0), 3.0);
        assert_eq!(n(&w).0, none + 2);
        w.time = 4.5;
        assert_eq!(n(&w).0, none);
        let spell = |name: &str, picked: bool| Spell { name: name.into(), picked, ..Spell::default() };
        w.board.person = Person { spells: vec![spell("Spark", true), spell("Ward", false)], weapon: Some(("Pistol".into(), "15 / 30".into())), breath: Some(1.0), ..Person::default() };
        let all = n(&w).0;
        w.time = 9.0;
        let few = n(&w).0;
        assert!(all > few + 6 && few > none + 6, "{all} {few} {none}");
        w.board.person.spells[1].cooling = 0.5;
        assert_eq!(n(&w).0, all + 1);
    }
}
