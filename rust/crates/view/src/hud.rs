//! What is written over the picture. The web game's interface is a page and is not here (PLAN-RUST-ENGINE.md, "Not solved: the HUD").
use crate::{letters::{Pen, SHEET}, menu, Words};
use piedmont_core::Long;
use piedmont_engine::World;
use piedmont_render::{Letters, Rect};
use std::cell::RefCell;

thread_local! { static PEN: RefCell<Pen> = RefCell::default() }
/// Draws with what is on the picture, and with the sheet its letters are on.
pub fn with<T>(w: &World, words: Option<&Words>, size: [u32; 2], f: impl FnOnce(&[Rect], Option<Letters>) -> T) -> T {
    let Some(words) = words else { return f(&[], None) };
    PEN.with_borrow_mut(|pen| {
        pen.begin();
        let r = page(w, words, size, pen);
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
    fn text(&mut self, mut x: f32, y: f32, s: &str, ink: Ink, bold: bool) -> f32 {
        let (em, foot, [sx, sy]) = (EM * self.dot, (y + FOOT * self.dot).round(), self.size);
        for c in s.chars() {
            let (cut, next) = self.pen.put(c, bold, em, x);
            if let Some((c, at)) = cut { let [w, h] = c.size.map(f32::from); self.out.push(Rect { at: [(at + c.off[0]) / sx, (foot + c.off[1]) / sy, w / sx, h / sy], ink: [ink[0], ink[1], ink[2], 1.0], uv: [f32::from(c.from[0]), f32::from(c.from[1]), w, h] }) }
            x = next
        }
        x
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
fn page(w: &World, words: &Words, size: [u32; 2], pen: &mut Pen) -> Vec<Rect> {
    let dot = menu::dot(size);
    let mut p = Page { out: vec![], size: size.map(|v| v as f32), dot, pen };
    let (left, step) = (14.0 * dot, STEP * dot);
    let most = (p.size[0] - 2.0 * left).min(420.0 * dot);
    let (b, at) = (&w.board, w.here());
    if b.hidden || w.hides("hud") { menu(&mut p, w, words, size); return p.out }
    let mut y = left;
    for (s, ink, bold) in [(&b.title, SAND, true), (&b.goal, WHITE, false), (&b.score, WHITE, false)] { if !s.is_empty() { for l in p.wrap(s, bold, most) { p.line(left, y, &l, ink, bold); y += step } } }
    for (s, done) in b.todo.iter().filter(|_| !b.folded) { p.line(left, y, &format!("{} {s}", if *done { "✓" } else { "–" }), if *done { DIM } else { WHITE }, false); y += step }
    if let Some(s) = w.race_line() { p.line(left, y, &s, WHITE, true); y += step }
    if let Some((to, what)) = &w.goal() {
        // which way to turn: 0 is straight on
        let (dx, dz) = (to[0] - at[0], to[1] - at[2]);
        let (f, _) = w.heading();
        let by = (f[0] * dz - f[1] * dx).atan2(f[0] * dx + f[1] * dz);
        let way = if by.abs() < 0.35 { "ahead" } else if by.abs() > 2.6 { "behind" } else if by > 0.0 { "right" } else { "left" };
        p.line(left, y, &format!("{what}: {:.0} m, {way}", dx.long(dz)), SAND, false);
    }
    if let Some(e) = &b.end { p.amid(p.size[1] * 0.4, e, SAND) }
    let mut foot = p.size[1] - 22.0 * dot;
    if !w.name().is_empty() {
        let up = w.rider.as_ref().filter(|r| !r.state.grounded).and_then(|r| Some(r.state.at[1] - w.level(r.state.at[0], r.state.at[2], r.state.at[1])?)).map_or(String::new(), |h| format!("   {h:.0} m up"));
        // (the speed is as wide with one figure as with three, so that nothing beside it moves)
        let (speed, rest) = (format!("{:.0}", w.heading().1 * 2.236_936), format!("mph   {}{up}{}", w.name(), if w.paused { "   paused" } else { "" }));
        let (room, gap) = (p.wide("000", true), 4.0 * dot);
        let wide = room + gap + p.wide(&rest, false);
        let left = left + words.aside;
        p.strip(left, foot, wide);
        let x = left + room - p.wide(&speed, true).min(room);
        p.text(x, foot, &speed, WHITE, true);
        p.text(left + room + gap, foot, &rest, WHITE, false);
        foot -= step * 1.3;
    }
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
    if let Some(t) = &b.prompt { p.amid(p.size[1] * 0.7, &format!("G   {t}"), SAND) }
    for l in words.news.iter().rev().take(4).flat_map(|n| { let mut v = p.wrap(n, false, (most - words.aside).max(120.0 * dot)); v.reverse(); v }).collect::<Vec<_>>() { p.line(left + words.aside, foot, &l, WHITE, false); foot -= step }
    // all lines of the box are as wide as the widest, so that it is one box
    let wide = words.panel.iter().map(|l| p.wide(l, false)).fold(0.0, f32::max).min(most).ceil();
    let mut y = left;
    for l in words.panel { let (x, l) = (p.size[0] - left - wide, p.cut(l, false, most)); p.strip(x, y, wide); p.text(x, y, &l, WHITE, false); y += step }
    if let Some(m) = &b.menu {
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
    p.out
}
fn menu(p: &mut Page, w: &World, words: &Words, size: [u32; 2]) {
    let Some(m) = words.menu.filter(|m| m.open) else { return };
    let dot = p.dot;
    p.rect(0.0, 0.0, p.size[0], p.size[1], [0.0, 0.0, 0.0, 0.35]);
    let [x, y, wide, h] = m.place(size);
    p.rect(x - 12.0 * dot, y - 10.0 * dot, wide + 24.0 * dot, h + 16.0 * dot, [0.008, 0.012, 0.016, 0.93]);
    for (i, l) in m.lines(w).iter().enumerate() {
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
