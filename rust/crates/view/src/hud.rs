//! What is written over the picture, in the 8 by 8 letters of the old PCs. The web game's interface is a page and is not
//! here (PLAN-RUST-ENGINE.md, "Not solved: the HUD").
use piedmont_core::Long;
use font8x8::{UnicodeFonts, BASIC_FONTS, LATIN_FONTS};
use crate::{menu, Words};
use piedmont_engine::World;
use piedmont_render::Rect;

struct Page { out: Vec<Rect>, size: [f32; 2], dot: f32 }
impl Page {
    fn rect(&mut self, x: f32, y: f32, w: f32, h: f32, ink: [f32; 4]) { let [sx, sy] = self.size; self.out.push(Rect { at: [x / sx, y / sy, w / sx, h / sy], ink }) }
    fn wide(&self, s: &str) -> f32 { s.chars().count() as f32 * 8.0 * self.dot }
    /// a line on a dark strip; `y` is its top
    fn line(&mut self, x: f32, y: f32, s: &str, ink: [f32; 3]) {
        let d = self.dot;
        self.rect(x - 4.0 * d, y - 2.0 * d, self.wide(s) + 8.0 * d, 12.0 * d, [0.02, 0.03, 0.04, 0.6]);
        self.text(x, y, s, ink)
    }
    fn text(&mut self, x: f32, y: f32, s: &str, ink: [f32; 3]) {
        let d = self.dot;
        for (i, c) in s.chars().enumerate() {
            let Some(rows) = BASIC_FONTS.get(c).or_else(|| LATIN_FONTS.get(c)).or_else(|| BASIC_FONTS.get('?')) else { continue };
            for (k, row) in rows.iter().enumerate() {
                // dots next to each other are one rectangle
                let mut b = 0;
                while b < 8 {
                    let n = (row >> b).trailing_ones();
                    if n > 0 { self.rect(x + (i as f32 * 8.0 + b as f32) * d, y + k as f32 * d, n as f32 * d, d, [ink[0], ink[1], ink[2], 1.0]) }
                    b += n + 1;
                }
            }
        }
    }
}
/// longer lines are cut where there is a space
fn wrap(s: &str, most: usize) -> Vec<String> {
    let mut out = vec![String::new()];
    for w in s.split_whitespace() {
        let l = out.last_mut().unwrap();
        if !l.is_empty() && l.chars().count() + 1 + w.chars().count() > most { out.push(w.into()) } else { if !l.is_empty() { l.push(' ') } l.push_str(w) }
    }
    out
}
pub fn page(w: &World, words: &Words, size: [u32; 2]) -> Vec<Rect> {
    let dot = menu::dot(size);
    let mut p = Page { out: vec![], size: size.map(|v| v as f32), dot };
    let (white, sand, dim) = ([0.95, 0.95, 0.92], [0.95, 0.72, 0.3], [0.55, 0.6, 0.62]);
    let (left, step) = (12.0 * dot, 13.0 * dot);
    let most = ((p.size[0] / (8.0 * dot)) as usize).saturating_sub(6).max(10);
    let (b, at) = (&w.board, w.here());
    if b.hidden { menu(&mut p, w, words, size); return p.out }
    let mut y = left;
    for (s, ink) in [(&b.title, sand), (&b.goal, white), (&b.score, white)] { if !s.is_empty() { for l in wrap(s, most) { p.line(left, y, &l, ink); y += step } } }
    for (s, done) in b.todo.iter().filter(|_| !b.folded) { p.line(left, y, &format!("{} {s}", if *done { "x" } else { "-" }), if *done { dim } else { white }); y += step }
    if let Some((to, what)) = &b.waypoint {
        // which way to turn: 0 is straight on
        let (dx, dz) = (to[0] - at[0], to[1] - at[2]);
        let (f, _) = w.heading();
        let by = (f[0] * dz - f[1] * dx).atan2(f[0] * dx + f[1] * dz);
        let way = if by.abs() < 0.35 { "ahead" } else if by.abs() > 2.6 { "behind" } else if by > 0.0 { "right" } else { "left" };
        p.line(left, y, &format!("{what}: {:.0} m, {way}", dx.long(dz)), sand);
    }
    if let Some(e) = &b.end { let x = (p.size[0] - p.wide(e)) / 2.0; p.line(x, p.size[1] * 0.4, e, sand) }
    let mut foot = p.size[1] - 22.0 * dot;
    if !w.name().is_empty() {
        let up = w.rider.as_ref().filter(|r| !r.state.grounded).and_then(|r| Some(r.state.at[1] - w.level(r.state.at[0], r.state.at[2], r.state.at[1])?)).map_or(String::new(), |h| format!("  {h:.0} m up"));
        p.line(left + words.aside, foot, &format!("{:>3.0} mph  {}{up}{}", w.heading().1 * 2.236_936, w.name(), if w.paused { "  paused" } else { "" }), white);
        foot -= step * 1.3;
    }
    if let Some((what, part)) = b.hold {
        // the one ring for everything that is held
        const N: usize = 40;
        let (x, y, r) = (p.size[0] / 2.0, p.size[1] * 0.6, 13.0 * dot);
        for i in 0..N {
            let (s, c) = (i as f32 / N as f32 * std::f32::consts::TAU).sin_cos();
            let ink = if (i as f64) < part * N as f64 { [sand[0], sand[1], sand[2], 1.0] } else { [0.02, 0.03, 0.04, 0.55] };
            p.rect((x + s * r - 1.5 * dot).round(), (y - c * r - 1.5 * dot).round(), 3.0 * dot, 3.0 * dot, ink)
        }
        let t = x - p.wide(what) / 2.0;
        p.line(t, y + r + 8.0 * dot, what, white)
    }
    if let Some(t) = &b.prompt { let t = format!("G  {t}"); let x = (p.size[0] - p.wide(&t)) / 2.0; p.line(x, p.size[1] * 0.7, &t, sand) }
    for l in words.news.iter().rev().take(4).flat_map(|n| { let mut v = wrap(n, most.saturating_sub((words.aside / (8.0 * dot)) as usize).max(10)); v.reverse(); v }) { p.line(left + words.aside, foot, &l, white); foot -= step }
    // all lines of the box are as wide as the widest, so that it is one box
    let wide = words.panel.iter().map(|l| l.chars().count()).max().unwrap_or(0).min(most);
    let mut y = left;
    for l in words.panel { let l: String = l.chars().take(wide).collect(); p.line(p.size[0] - left - wide as f32 * 8.0 * dot, y, &format!("{l:<wide$}"), white); y += 12.0 * dot }
    if let Some(m) = &b.menu {
        let wide = m.rows.iter().map(|r| r.0.chars().count() + r.1.chars().count() + 4).chain([m.title.chars().count(), 24]).max().unwrap_or(24).min(most);
        let (x, mut y) = (p.size[0] - left - wide as f32 * 8.0 * dot, p.size[1] * 0.25);
        let at = |s: String| format!("{:<wide$}", s.chars().take(wide).collect::<String>());
        p.line(x, y, &at(m.title.clone()), sand);
        // (as many as there is room for, round the one that is chosen)
        let room = ((p.size[1] * 0.6 / step) as usize).max(3);
        let from = (m.at + 1).saturating_sub(room);
        for (i, (l, d, can)) in m.rows.iter().enumerate().skip(from).take(room) { y += step; let gap = wide.saturating_sub(l.chars().count() + d.chars().count() + 4).max(1); p.line(x, y, &at(format!("{} {l}{}{d}", if i == m.at { ">" } else { " " }, " ".repeat(gap))), if i == m.at { sand } else if *can { white } else { dim }) }
        p.line(x, y + step, &at(if m.depth > 0 { "A choose   B back".into() } else { "A choose   B close".into() }), dim);
    }
    menu(&mut p, w, words, size);
    p.out
}
fn menu(p: &mut Page, w: &World, words: &Words, size: [u32; 2]) {
    let (white, sand, dot) = ([0.95, 0.95, 0.92], [0.95, 0.72, 0.3], p.dot);
    if let Some(m) = words.menu.filter(|m| m.open) {
        p.rect(0.0, 0.0, p.size[0], p.size[1], [0.0, 0.0, 0.0, 0.35]);
        let [x, y, w_, h] = m.place(size);
        p.rect(x - 8.0 * dot, y - 8.0 * dot, w_ + 16.0 * dot, h + 12.0 * dot, [0.008, 0.012, 0.016, 0.93]);
        for (i, (l, on)) in m.lines(w).iter().enumerate() {
            let at = y + i as f32 * menu::STEP * dot;
            if *on { p.rect(x - 4.0 * dot, at - 2.0 * dot, w_ + 8.0 * dot, 12.0 * dot, [0.95, 0.72, 0.3, 0.22]) }
            p.text(x, at, l, if *on || i == 0 { sand } else { white })
        }
    }
}
