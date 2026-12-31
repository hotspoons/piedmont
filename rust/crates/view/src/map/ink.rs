//! What is written and marked on the map: street names, places, where to go, the player (`game/map/mapink.ts`). Marks
//! stand upright and keep their size; the player's arrow lies on the ground, so it leans with the map.
use super::{cells::{Name, Of, Place}, lens::{to_edge, Lens, Spot, FAR}, shapes};
use crate::style;
use piedmont_render::Ink;
use std::collections::HashMap;

/// colours as a page has them, and how much of it
pub fn rgba(c: u32, a: f32) -> [u8; 4] { [(c >> 16) as u8, (c >> 8) as u8, c as u8, (a * 255.0) as u8] }
pub const DARK: u32 = 0x0f1215;
pub const SAND: u32 = style::ACCENT.0;
pub const ROSE: u32 = 0xff6f91;
pub const PALE: u32 = style::INK.0;
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Side { Left, Middle, Right }

/// Draws with triangles, in dots of the map's picture. `u`: how many dots one point of the interface has.
pub struct Pen { pub out: Vec<Ink>, pub u: f64, /** on paper, and in which colours */ pub paper: Option<style::dress::Print> }
impl Pen {
    fn corner(&mut self, p: [f64; 2], ink: [u8; 4]) { self.out.push(Ink { at: p.map(|v| v as f32), uv: [-1.0; 2], ink, grow: 0.0 }) }
    /// a shape without dents
    pub fn poly(&mut self, p: &[[f64; 2]], ink: [u8; 4]) { for i in 2..p.len() { for q in [p[0], p[i - 1], p[i]] { self.corner(q, ink) } } }
    pub fn rect(&mut self, x: f64, y: f64, w: f64, h: f64, ink: [u8; 4]) { self.poly(&[[x, y], [x + w, y], [x + w, y + h], [x, y + h]], ink) }
    fn round(x: f64, y: f64, r: f64) -> [[f64; 2]; 28] { std::array::from_fn(|i| { let (s, c) = (i as f64 / 28.0 * std::f64::consts::TAU).sin_cos(); [x + c * r, y + s * r] }) }
    pub fn disc(&mut self, x: f64, y: f64, r: f64, ink: [u8; 4]) { self.poly(&Self::round(x, y, r), ink) }
    /// a part of a ring, from the top round to the right; `part`: 0 to 1
    pub fn ring(&mut self, x: f64, y: f64, r: f64, wide: f64, part: f64, ink: [u8; 4]) {
        let n = (48.0 * part).ceil() as usize;
        let at = |i: usize, r: f64| { let (s, c) = (i as f64 / n as f64 * part * std::f64::consts::TAU).sin_cos(); [x + s * r, y - c * r] };
        for i in 0..n { let (a, b) = (r - wide / 2.0, r + wide / 2.0); self.poly(&[at(i, a), at(i, b), at(i + 1, b), at(i + 1, a)], ink) }
    }
    /// a board with a line round it, as the menu's are
    pub fn board(&mut self, x: f64, y: f64, w: f64, h: f64) { let l = self.u.round().max(1.0); self.rounded([x, y, w, h], 10.0 * self.u, rgba(style::EDGE.0, 1.0)); self.rounded([x + l, y + l, w - 2.0 * l, h - 2.0 * l], 10.0 * self.u - l, rgba(style::BOARD.0, 1.0)) }
    /// a key on a board
    pub fn cap(&mut self, x: f64, y: f64, w: f64, h: f64) { let l = self.u.round().max(1.0); self.rounded([x, y, w, h], 5.0 * self.u, rgba(style::EDGE.0, 1.0)); self.rounded([x + l, y + l, w - 2.0 * l, h - 2.0 * l], 5.0 * self.u - l, rgba(style::RAISED.0, 1.0)) }
    /// a box with round corners
    pub fn panel(&mut self, x: f64, y: f64, w: f64, h: f64, ink: [u8; 4]) { self.rounded([x, y, w, h], 6.0 * self.u, ink) }
    fn rounded(&mut self, [x, y, w, h]: [f64; 4], r: f64, ink: [u8; 4]) {
        let r = r.min(w / 2.0).min(h / 2.0);
        let mut p = vec![];
        for (cx, cy, from) in [(x + w - r, y + r, 0.75), (x + w - r, y + h - r, 0.0), (x + r, y + h - r, 0.25), (x + r, y + r, 0.5)] { for i in 0..=5 { let (s, c) = ((from + f64::from(i) / 20.0) * std::f64::consts::TAU).sin_cos(); p.push([cx + c * r, cy + s * r]) } }
        self.poly(&p, ink)
    }
    /// a square of the shapes, `side` dots wide, turned by `a`
    fn stamp(&mut self, (mid, half): ([f32; 2], [f32; 2]), [x, y]: [f64; 2], side: f64, a: f64, ink: [u8; 4], grow: f32) {
        let (s, c) = a.sin_cos();
        let q = [[-1.0, -1.0], [1.0, -1.0], [1.0, 1.0], [-1.0, 1.0]].map(|[u, v]: [f64; 2]| { let (dx, dy) = (u * side / 2.0, v * side / 2.0); Ink { at: [(x + dx * c - dy * s) as f32, (y + dx * s + dy * c) as f32], uv: [mid[0] + half[0] * u as f32, mid[1] + half[1] * v as f32], ink, grow } });
        self.out.extend([0, 1, 2, 0, 2, 3].map(|i| q[i]));
    }
    /// `edge`: a dark edge round it, dots wide
    pub fn icon(&mut self, name: &str, x: f64, y: f64, size: f64, ink: [u8; 4], edge: Option<(f64, [u8; 4])>) {
        let Some(s) = shapes::icon(name) else { return };
        let side = size * f64::from(shapes::ROUND);
        if let Some((w, dark)) = edge { self.stamp(s, [x, y], side, 0.0, dark, shapes::grow(true, (w / size) as f32)) }
        self.stamp(s, [x, y], side, 0.0, ink, 0.0)
    }
    /// how wide a line is that is written `size` dots high
    pub fn wide(s: &str, size: f64) -> f64 { s.chars().map(shapes::wide).sum::<f64>() * size * EM }
    /// a line, turned by `a` about `x`, `y`, which is at half its height
    #[allow(clippy::too_many_arguments)]
    pub fn turned(&mut self, s: &str, x: f64, y: f64, size: f64, a: f64, side: Side, ink: [u8; 4], edge: Option<(f64, [u8; 4])>) {
        let (em, (sin, cos)) = (size * EM, a.sin_cos());
        let tall = em * f64::from(shapes::BOX);
        let from = match side { Side::Left => 0.0, Side::Middle => -Self::wide(s, size) / 2.0, Side::Right => -Self::wide(s, size) };
        for (ink, grow) in edge.map(|(w, dark)| (dark, shapes::grow(false, (w / tall) as f32))).into_iter().chain([(ink, 0.0)]) {
            let mut at = from;
            for c in s.chars() {
                let wide = shapes::wide(c) * em;
                if let Some(q) = shapes::letter(c) { let d = at + wide / 2.0; self.stamp(q, [x + d * cos, y + d * sin], tall * f64::from(shapes::ROUND), a, ink, grow) }
                at += wide;
            }
        }
    }
    pub fn text(&mut self, s: &str, x: f64, y: f64, size: f64, side: Side, ink: [u8; 4]) { self.turned(s, x, y, size, 0.0, side, ink, None) }
}
/// how large an em is beside a line's size, which is about that of a capital and what it needs round it
const EM: f64 = 1.08;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind { Stunt, /** an aircraft: it lies over what is on the ground, and takes no room from it */ Air, Yours, Thing, Other, Goal, Own }
/// a thing worth finding; `held`: at the edge of the picture while it is outside of it
#[derive(Clone, Debug, PartialEq)]
pub struct Mark { pub at: [f64; 2], pub kind: Kind, /** of a stunt, or of what one left standing */ pub icon: &'static str, pub label: String, pub held: bool }
/// the ground a stunt's picture stands on
pub const LILAC: u32 = 0xc3a6ff;
/// and an aircraft's
pub const SKY: u32 = 0x8fd0ff;
/// What a piece of a stunt is on the map: its picture, and what the legend calls it. None: it is only road between two of them.
pub fn stunt(piece: &str) -> Option<(&'static str, &'static str)> {
    Some(match piece { "loop" => ("loop", "Loop"), "corkscrew" => ("corkscrew", "Corkscrew"), "jump" => ("jump", "Jump"), "ramp" | "rampDown" | "table" => ("ramp", "Ramp"), "hump" | "waves" => ("hump", "Hump"), "turn" | "bank2" | "bank6" => ("banked", "Banked curve"), "drawbridge" | "bridge" => ("drawbridge", "Drawbridge"), "tunnel1" | "tunnel" | "tunnel2" => ("tunnel", "Tunnel"), _ => return None })
}
/// where and which way the player goes
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Me { pub at: [f64; 2], pub yaw: f64 }

/// a page of taken squares, so that names do not lie over each other
pub struct Room { side: f64, wide: i32, high: i32, taken: Vec<bool>, mine: Vec<usize> }
impl Room {
    fn new(l: &Lens, u: f64) -> Room { let side = 14.0 * u; let [wide, high] = [l.w, l.h].map(|v| (v / side).ceil() as i32 + 2 * BESIDE); Room { side, wide, high, taken: vec![false; (wide * high).max(0) as usize], mine: vec![] } }
    /// takes a box about a place, turned by `a`; false when somebody is there
    fn claim(&mut self, x: f64, y: f64, w: f64, h: f64, a: f64) -> bool {
        let (side, (s, c)) = (self.side, a.sin_cos());
        let steps = |l: f64| { let n = (l / (side * 0.8)).ceil().max(1.0); (0..=n as usize).map(move |i| -l / 2.0 + l * i as f64 / n) };
        self.mine.clear();
        for p in steps(w) {
            for q in steps(h) {
                // (what is almost beside the eye of a leaning map is as far out as a number goes)
                let [i, j] = [x + p * c - q * s, y + p * s + q * c].map(|v| ((v / side).floor() as i32).saturating_add(BESIDE));
                // (far outside of the picture there is room for all)
                if i < 0 || j < 0 || i >= self.wide || j >= self.high { continue }
                let k = (j * self.wide + i) as usize;
                if self.taken[k] { return false }
                self.mine.push(k)
            }
        }
        for k in &self.mine { self.taken[*k] = true }
        true
    }
}
/// squares that are kept of beside the picture, where names reach in from
const BESIDE: i32 = 6;
const EDGE: [u8; 4] = [20, 23, 26, 224];

/// everything on the drawing itself; `line`: from the end of the road straight to where to go
pub fn write(p: &mut Pen, l: &Lens, me: Option<Me>, marks: &[Mark], cells: &[(&[Name], &[Place])], line: Option<[[f64; 2]; 2]>, whole: bool) {
    let u = p.u;
    let (mut room, mut spots) = (Room::new(l, u), Vec::<[f64; 2]>::new());
    let many = |m: &Mark| matches!(m.kind, Kind::Stunt | Kind::Yours);
    for m in marks.iter().filter(|m| !many(m) && m.kind != Kind::Air) { let at = l.project(m.at[0], m.at[1]); if at.deep > 0.0 { spots.push([at.x, at.y]); room.claim(at.x, at.y - 8.0 * u, 26.0 * u, 30.0 * u, 0.0); } }
    // Of what one left standing and of the stunts as many as there is room for, the first of them always. By how far they are from each other and not by the page's
    // squares: the small map turns under them, and none may come and go with that.
    let side = u * if whole { 26.0 } else { 20.0 };
    let clear = |spots: &[[f64; 2]], p: [f64; 2]| spots.iter().all(|s| (s[0] - p[0]).hypot(s[1] - p[1]) >= side);
    let mut shown: Vec<(Mark, bool)> = marks.iter().filter(|m| !many(m)).map(|m| (m.clone(), true)).collect();
    for kind in [Kind::Yours, Kind::Stunt] {
        let (from, mut crowded) = (spots.len(), vec![]);
        for m in marks.iter().filter(|m| m.kind == kind) {
            let at = l.project(m.at[0], m.at[1]);
            if at.deep <= 0.0 || at.x < -side || at.y < -side || at.x > l.w + side || at.y > l.h + side { continue }
            if clear(&spots, [at.x, at.y]) { spots.push([at.x, at.y]); room.claim(at.x, at.y, side, side, 0.0); shown.push((m.clone(), true)) } else if kind == Kind::Stunt { crowded.push((m, [at.x, at.y])) }
        }
        // (Where a race begins, or something was left, a stunt in the same place is seen beside that. One is enough: where another stunt is near by, that one tells of it from this far off.)
        for (m, p) in crowded {
            if spots[from..].iter().any(|s| (s[0] - p[0]).hypot(s[1] - p[1]) < side * 3.3) { continue }
            let beside = (1..4).flat_map(|r| (0..8).map(move |i| { let (s, c) = (f64::from(i) * std::f64::consts::FRAC_PI_4).sin_cos(); [p[0] + c * side * 1.05 * f64::from(r), p[1] + s * side * 1.05 * f64::from(r)] })).find(|q| clear(&spots, *q));
            if let Some(q) = beside { spots.push(q); room.claim(q[0], q[1], side, side, 0.0); shown.push((Mark { at: l.ground(q[0], q[1]), ..m.clone() }, true)) }
        }
    }
    // (and the name of one, of what was left standing or of a race, only where it lies over nothing)
    for (m, told) in shown.iter_mut().filter(|m| (many(&m.0) || m.0.kind == Kind::Thing) && named(l, u, &m.0, whole)) { let (at, wide) = (l.project(m.at[0], m.at[1]), Pen::wide(&m.label, 12.5 * u)); *told = !spots.iter().any(|s| (s[1] - at.y).abs() < 18.0 * u && s[0] > at.x + u && s[0] < at.x + 31.0 * u + wide) && room.claim(at.x + 33.0 * u + wide / 2.0 - 7.0 * u, at.y, (wide - 14.0 * u).max(u), 14.0 * u, 0.0) }
    if let Some(s) = line { dashes(p, l, s) }
    if whole { names(p, l, cells, &mut room) }
    if p.paper.is_some() { return }
    places(p, l, cells, &mut room, whole);
    let mut order = shown;
    order.sort_by_key(|m| m.0.kind as u8);
    for (m, told) in order { mark(p, l, &m, whole, me, told) }
    if let Some(m) = me { arrow(p, l, m, whole) }
    if !whole { north(p, l) }
}
fn dashes(p: &mut Pen, l: &Lens, [a, b]: [[f64; 2]; 2]) {
    let n = (((b[0] - a[0]).hypot(b[1] - a[1]) * l.scale / (9.0 * p.u)).ceil() as usize).min(400);
    for i in 0..=n {
        let t = i as f64 / n.max(1) as f64;
        let q = l.project(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
        if q.deep > 0.0 && q.x > 0.0 && q.y > 0.0 && q.x < l.w && q.y < l.h { p.disc(q.x, q.y, 1.7 * p.u, rgba(ROSE, 0.8)) }
    }
}
fn names(p: &mut Pen, l: &Lens, cells: &[(&[Name], &[Place])], room: &mut Room) {
    let (u, f, scale) = (p.u, l.focal(), l.scale / p.u);
    let most = l.away() * (1.0 + (FAR - 1.0) * 0.45);
    let mut found: Vec<(&Name, Spot, f64)> = vec![];
    for n in cells.iter().flat_map(|c| c.0) {
        if n.kind == Of::Road && (n.rank < 6 && scale < 0.22 || n.rank < 8 && scale < 0.06) { continue }
        let q = l.project(n.at[0], n.at[1]);
        if q.deep <= 0.0 || q.deep > most || q.x < -20.0 || q.y < -10.0 || q.x > l.w + 20.0 || q.y > l.h + 10.0 { continue }
        found.push((n, q, f / q.deep));
    }
    // the great roads first, and of two alike always the same one, so that nothing jumps as the map moves
    found.sort_by(|(a, ..), (b, ..)| b.rank.cmp(&a.rank).then(a.at[0].total_cmp(&b.at[0])).then(a.at[1].total_cmp(&b.at[1])));
    let mut said: HashMap<&str, Vec<[f64; 2]>> = HashMap::new();
    // (a wide screen has room for more of them)
    let mut left = (160.0 * (l.w / l.h / 1.78).max(1.0)) as usize;
    for (n, q, k) in found {
        if left == 0 { break }
        let size = u * if n.kind != Of::Road { 11.0 } else if n.rank >= 8 { 12.5 } else if n.rank >= 6 { 11.5 } else { 10.5 };
        if said.get(&*n.text).is_some_and(|v| v.iter().any(|s| (s[0] - q.x).hypot(s[1] - q.y) < 260.0 * u)) { continue }
        let (w, mut a) = (Pen::wide(&n.text, size), 0.0);
        if n.kind != Of::Area {
            let (s, c) = n.turn.sin_cos();
            let [e, g] = [-10.0, 10.0].map(|d| l.project(n.at[0] + c * d / k, n.at[1] + s * d / k));
            if (g.x - e.x).hypot(g.y - e.y) / 20.0 * n.room * k < w * 0.9 { continue }
            a = (g.y - e.y).atan2(g.x - e.x);
            if a > std::f64::consts::FRAC_PI_2 { a -= std::f64::consts::PI } else if a < -std::f64::consts::FRAC_PI_2 { a += std::f64::consts::PI }
        } else if n.room * k < w * 0.8 { continue }
        if !room.claim(q.x, q.y, w + 8.0 * u, size + 5.0 * u, a) { continue }
        let ink = match n.kind { Of::Water => 0x7fb3cf, Of::Area => 0x86917f, Of::Road if n.rank >= 8 => 0xfbfaf5, Of::Road => 0xdadcd8 };
        let (ink, edge) = if let Some(print) = p.paper { let [r, g, b] = [16, 8, 0].map(|by| (print.ground >> by & 255) as u8); (print.names[match n.kind { Of::Water => 0, Of::Area => 1, Of::Road => 2 }], [r, g, b, 230]) } else { (ink, EDGE) };
        p.turned(&n.text, q.x, q.y, size, a, Side::Middle, rgba(ink, 1.0), Some((1.5 * u, edge)));
        said.entry(&n.text).or_default().push([q.x, q.y]);
        left -= 1;
    }
}
fn places(p: &mut Pen, l: &Lens, cells: &[(&[Name], &[Place])], room: &mut Room, whole: bool) {
    let (u, scale) = (p.u, l.scale / p.u);
    if scale < if whole { 0.3 } else { 0.28 } { return }
    let most = l.away() * if whole { 2.4 } else { 2.0 };
    let mut found: Vec<(&Place, Spot)> = vec![];
    for o in cells.iter().flat_map(|c| c.1) {
        // the small map shows only what one might want in passing
        if !whole && o.rank < 4 || whole && scale < 0.7 && o.rank < 5 { continue }
        let q = l.project(o.at[0], o.at[1]);
        if q.deep > 0.0 && q.deep < most && q.x > 0.0 && q.y > 0.0 && q.x < l.w && q.y < l.h { found.push((o, q)) }
    }
    found.sort_by(|a, b| b.0.rank.cmp(&a.0.rank).then(a.0.at[0].total_cmp(&b.0.at[0])));
    let size = u * if whole { 15.0 } else { 11.0 };
    for (o, q) in found.into_iter().take(if whole { 400 } else { 14 }) {
        if !room.claim(q.x, q.y, size + 6.0 * u, size + 6.0 * u, 0.0) { continue }
        if whole { p.disc(q.x, q.y, size * 0.72, rgba(0x14171a, 0.8)) }
        p.icon(o.icon, q.x, q.y, size * if whole { 0.86 } else { 1.0 }, if whole { rgba(0xc9d2cc, 1.0) } else { rgba(0xd6ded8, 0.72) }, None);
        if let Some(n) = o.name.as_ref().filter(|_| whole && scale > 0.9) {
            let (small, y) = (10.5 * u, q.y + size * 0.75 + 7.0 * u);
            let n: String = if n.chars().count() > 26 { n.chars().take(25).chain(['.']).collect() } else { n.to_string() };
            if room.claim(q.x, y, Pen::wide(&n, small), 12.0 * u, 0.0) { p.turned(&n, q.x, y, small, 0.0, Side::Middle, rgba(0xb8c1bb, 1.0), Some((1.5 * u, EDGE))) }
        }
    }
}
/// is what it is called written beside it, if there is room
fn named(l: &Lens, u: f64, m: &Mark, whole: bool) -> bool { whole && !m.label.is_empty() && (!matches!(m.kind, Kind::Stunt | Kind::Air) || l.scale / u > 0.5) }
fn mark(p: &mut Pen, l: &Lens, m: &Mark, whole: bool, me: Option<Me>, told: bool) {
    let (u, at) = (p.u, l.project(m.at[0], m.at[1]));
    let r = u * match m.kind { Kind::Other => 5.0, _ if !m.icon.is_empty() => 9.0, _ => 7.0 } * if whole { 1.25 } else { 1.0 };
    let edge = u * if whole { 26.0 } else { 13.0 };
    let (mut x, mut y, mut out) = (at.x, at.y, false);
    if at.deep <= 0.0 || x < edge || y < edge || x > l.w - edge || y > l.h - edge {
        if !m.held { if at.deep <= 0.0 || x < -r || y < -r || x > l.w + r || y > l.h + r { return } } else {
            // which way it lies on the ground, as the picture has the ground turned
            out = true;
            let from = me.filter(|_| !whole).map_or([l.x, l.y], |m| m.at);
            let q = l.project(from[0], from[1]);
            let c = [q.x.clamp(edge, l.w - edge), q.y.clamp(edge, l.h - edge)];
            let (dx, dy, (s, k)) = (m.at[0] - from[0], m.at[1] - from[1], l.yaw.sin_cos());
            [x, y] = to_edge(l.w, l.h, edge, c, if at.deep > 0.0 { [at.x - c[0], at.y - c[1]] } else { [dx * s - dy * k, -(dx * k + dy * s)] });
        }
    }
    let colour = match m.kind { Kind::Goal | Kind::Other => SAND, Kind::Own => ROSE, Kind::Thing => 0x7fd6a2, Kind::Yours => 0xffffff, Kind::Stunt => LILAC, Kind::Air => SKY };
    let ink = rgba(DARK, 1.0);
    match m.kind {
        // a pin that stands on the place itself
        Kind::Own if !out => { let k = if whole { 1.25 } else { 1.0 }; p.icon("pin", x, y - 11.0 * k * u, 25.0 * k * u, rgba(colour, 1.0), Some((2.0 * u, ink))) }
        Kind::Goal | Kind::Other | Kind::Own => {
            let d = r * 1.15;
            let diamond = |d: f64| [[x, y - d], [x + d, y], [x, y + d], [x - d, y]];
            p.poly(&diamond(d + 1.8 * u), ink);
            p.poly(&diamond(d), rgba(colour, 1.0));
            if m.kind == Kind::Other { p.poly(&diamond(d - 2.4 * u), ink) } else { p.disc(x, y, r * 0.3, ink) }
        }
        _ => { p.disc(x, y, r + 1.2 * u, ink); p.disc(x, y, r, rgba(colour, 1.0)); if !m.icon.is_empty() { p.icon(m.icon, x, y, r * 1.45, ink, None) } }
    }
    if told && !out && named(l, u, m, whole) { p.turned(&m.label, x + r + 8.0 * u, if m.kind == Kind::Own { y - 13.0 * u } else { y }, 12.5 * u, 0.0, Side::Left, rgba(colour, 1.0), Some((1.8 * u, rgba(DARK, 0.9)))) }
}
fn arrow(p: &mut Pen, l: &Lens, me: Me, whole: bool) {
    let q = l.project(me.at[0], me.at[1]);
    if q.deep <= 0.0 { return }
    let (m, (s, c)) = (q.deep / l.focal() * p.u, me.yaw.sin_cos());
    // on the ground, and longer than it is wide: from the side of the eye it is still an arrow
    let mut draw = |size: f64, more: f64, ink: [u8; 4]| {
        let v = [[1.45 + more * 1.5, 0.0], [-0.95 - more, 0.88 + more], [-0.42 - more * 0.8, 0.0], [-0.95 - more, -0.88 - more]].map(|[a, b]| { let q = l.project(me.at[0] + (c * a - s * b) * size, me.at[1] + (s * a + c * b) * size); [q.x, q.y] });
        p.poly(&[v[0], v[1], v[2]], ink);
        p.poly(&[v[0], v[2], v[3]], ink);
    };
    let size = if whole { 12.0 } else { 10.0 } * m;
    draw(size, 0.24, rgba(0x0c0e11, 0.85));
    draw(size, 0.0, rgba(0xffffff, 1.0));
}
fn north(p: &mut Pen, l: &Lens) {
    // north on the ground from the middle, as the picture shows it
    let (c, u) = ([l.w / 2.0, l.h / 2.0], p.u);
    let g = l.ground(c[0], c[1]);
    let (a, b) = (l.project(g[0], g[1]), l.project(g[0], g[1] + l.away() * 0.02));
    let e = to_edge(l.w, l.h, 10.0 * u, c, [b.x - a.x, b.y - a.y]);
    p.turned("N", e[0], e[1], 11.0 * u, 0.0, Side::Middle, rgba(PALE, 1.0), Some((1.6 * u, rgba(0x0c0e11, 0.85))));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_kind_of_stunt_has_its_picture() {
        let mut seen = std::collections::BTreeSet::new();
        for (p, ..) in piedmont_engine::stunts::PIECES { match stunt(p) { Some((i, _)) => { assert!(shapes::icon(i).is_some(), "{p}"); seen.insert(i); } None => assert!(["start", "straight", "curve", "curve2", "cross", "split", "join"].contains(&p), "{p}") } }
        assert_eq!(seen.len(), 8);
    }
    #[test]
    fn stunts_are_marked_where_there_is_room() {
        let l = Lens { x: 0.0, y: 0.0, yaw: std::f64::consts::FRAC_PI_2, pitch: 0.0, scale: 1.0, ax: 0.5, ay: 0.5, w: 800.0, h: 600.0 };
        let m = |x: f64| Mark { at: [x, 0.0], kind: Kind::Stunt, icon: "loop", label: String::new(), held: false };
        let n = |v: &[Mark], whole: bool| { let mut p = Pen { out: vec![], u: 1.0, paper: None }; write(&mut p, &l, None, v, &[], None, whole); p.out.len() };
        for whole in [true, false] {
            let (none, one) = (n(&[], whole), n(&[m(0.0)], whole));
            assert!(one > none + 20);
            assert_eq!(n(&[m(0.0), m(4.0)], whole), one);
            assert_eq!(n(&[m(0.0), m(200.0)], whole) - none, 2 * (one - none));
            assert_eq!(n(&[m(5000.0)], whole), none);
        }
    }
    #[test]
    fn many_stunts_together_are_no_heap() {
        // thirty in a row, 15 m from each other: at every zoom some are there, and no two of them touch
        let row: Vec<Mark> = (0..30).map(|i| Mark { at: [f64::from(i) * 15.0 - 225.0, 0.0], kind: Kind::Stunt, icon: "loop", label: "A long name of a loop".into(), held: false }).collect();
        for (whole, side) in [(true, 26.0), (false, 20.0)] {
            for scale in [0.01, 0.05, 0.2, 0.45, 1.0, 3.0] {
                for yaw in [0.0, 0.3, 1.1] {
                    let l = Lens { x: 0.0, y: 0.0, yaw, pitch: 0.0, scale, ax: 0.5, ay: 0.5, w: 800.0, h: 600.0 };
                    let count = |v: &[Mark]| { let mut p = Pen { out: vec![], u: 1.0, paper: None }; write(&mut p, &l, None, v, &[], None, whole); p.out.len() };
                    let bare: Vec<Mark> = row.iter().map(|m| Mark { label: String::new(), ..m.clone() }).collect();
                    let (none, one) = (count(&[]), count(&[Mark { at: [0.0, 0.0], ..bare[0].clone() }]));
                    let n = (count(&bare) - none) / (one - none);
                    let every = (side / (15.0 * scale)).ceil().max(1.0);
                    assert!(n >= 1 && n as f64 <= (30.0 / every).ceil(), "{whole} {scale} {yaw}: {n}");
                    // names are written for some of them at most, and take no picture away
                    assert!(count(&row) >= count(&bare));
                }
            }
        }
    }
    #[test]
    fn stunts_are_seen_beside_what_was_left_in_the_same_place() {
        let m = |kind, icon, x: f64| Mark { at: [x, 0.0], kind, icon, label: String::new(), held: false };
        for whole in [true, false] {
            for scale in [0.001, 0.03, 1.0] {
                let l = Lens { x: 0.0, y: 0.0, yaw: 0.4, pitch: 0.5, scale, ax: 0.5, ay: 0.5, w: 800.0, h: 600.0 };
                let n = |v: &[Mark]| { let mut p = Pen { out: vec![], u: 1.0, paper: None }; write(&mut p, &l, None, v, &[], None, whole); p.out.len() };
                let (none, car, stunt) = (n(&[]), n(&[m(Kind::Yours, "m-car", 0.0)]), n(&[m(Kind::Stunt, "loop", 0.0)]));
                // five of what was left are one, and one stunt of three stands by it
                let all: Vec<Mark> = (0..5).map(|i| m(Kind::Yours, "m-car", f64::from(i))).chain((0..3).map(|i| m(Kind::Stunt, "loop", f64::from(i)))).collect();
                assert_eq!(n(&all) - none, (car - none) + (stunt - none), "{whole} {scale}");
                // and what is left there is not written over it
                let told: Vec<Mark> = all.iter().map(|m| if m.kind == Kind::Yours { Mark { label: "Everyday car".into(), ..m.clone() } } else { m.clone() }).collect();
                assert_eq!(n(&told), n(&all), "{whole} {scale}");
            }
        }
    }
    #[test]
    fn a_mark_may_be_as_far_out_as_it_likes() {
        let l = Lens { x: 0.0, y: 0.0, yaw: 0.4, pitch: 1.0, scale: 1.6, ax: 0.5, ay: 0.5, w: 800.0, h: 600.0 };
        // (across the ground through the place under the eye, where nothing is any distance in front of it)
        let row: Vec<Mark> = (0..200_000).map(|i| Mark { at: [-(f64::from(i) * 0.005), 0.0], kind: Kind::Thing, icon: "", label: "A race".into(), held: false }).collect();
        let far = row.iter().map(|m| l.project(m.at[0], m.at[1])).filter(|q| q.deep > 0.0).map(|q| q.x.abs().max(q.y.abs())).fold(0.0, f64::max);
        assert!(far > 1e4, "{far}");
        let mut room = Room::new(&l, 1.0);
        for v in [far, 1e12, -1e12, f64::MAX, f64::NAN] { assert!(room.claim(v, v, 20.0, 20.0, 0.3)) }
        write(&mut Pen { out: vec![], u: 1.0, paper: None }, &l, None, &row[..2000], &[], None, true);
    }
    #[test]
    fn a_stunt_where_a_race_begins_is_seen_beside_it() {
        let m = |kind, icon, x: f64, label: &str| Mark { at: [x, 0.0], kind, icon, label: label.into(), held: false };
        for whole in [true, false] {
            let l = Lens { x: 0.0, y: 0.0, yaw: std::f64::consts::FRAC_PI_2, pitch: 0.0, scale: 1.6, ax: 0.5, ay: 0.5, w: 800.0, h: 600.0 };
            let n = |v: &[Mark]| { let mut p = Pen { out: vec![], u: 1.0, paper: None }; write(&mut p, &l, None, v, &[], None, whole); p.out.len() };
            let (race, stunt) = (m(Kind::Thing, "", 0.0, ""), |x| m(Kind::Stunt, "loop", x, ""));
            let (none, begins, one) = (n(&[]), n(&[race.clone()]), n(&[stunt(0.0)]));
            // another that is far from it does not take its place, and one that is near does
            assert_eq!(n(&[race.clone(), stunt(1.0), stunt(160.0)]) - none, begins - none + 2 * (one - none), "{whole}");
            assert_eq!(n(&[race.clone(), stunt(1.0), stunt(30.0)]) - none, begins - none + (one - none), "{whole}");
            // the race's name is not written over a stunt
            assert_eq!(n(&[m(Kind::Thing, "", 0.0, "A race with a long name"), stunt(40.0)]), n(&[race, stunt(40.0)]), "{whole}");
        }
    }
    #[test]
    fn what_was_left_has_its_picture() {
        let l = Lens { x: 0.0, y: 0.0, yaw: 0.0, pitch: 0.0, scale: 1.0, ax: 0.5, ay: 0.5, w: 800.0, h: 600.0 };
        let n = |icon: &'static str| { let mut p = Pen { out: vec![], u: 1.0, paper: None }; write(&mut p, &l, None, &[Mark { at: [0.0, 0.0], kind: Kind::Yours, icon, label: String::new(), held: false }], &[], None, true); p.out.len() };
        for i in ["m-car", "m-winged", "m-ornithopter", "m-helicopter", "m-horse"] { assert_eq!(n(i), n("") + 6, "{i}") }
    }
    #[test]
    fn names_leave_each_other_room() {
        let l = Lens { x: 0.0, y: 0.0, yaw: std::f64::consts::FRAC_PI_2, pitch: 0.0, scale: 1.0, ax: 0.5, ay: 0.5, w: 800.0, h: 600.0 };
        let n = |text: &str, x: f64, y: f64, rank: u8| Name { text: text.into(), at: [x, y], turn: 0.0, room: 400.0, rank, kind: Of::Road };
        let letters = |v: &[Name]| { let mut p = Pen { out: vec![], u: 1.0, paper: None }; names(&mut p, &l, &[(v, &[])], &mut Room::new(&l, 1.0)); p.out.len() };
        let one = letters(&[n("Main St", 0.0, 0.0, 9)]);
        assert!(one > 0);
        // another in the same place is not written, one beside it is, and the same name again only far off
        assert_eq!(letters(&[n("Main St", 0.0, 0.0, 9), n("Side St", 5.0, 3.0, 4)]), one);
        assert_eq!(letters(&[n("Main St", 0.0, 0.0, 9), n("Side St", 0.0, 100.0, 6)]), 2 * one);
        assert_eq!(letters(&[n("Main St", 0.0, 0.0, 9), n("Main St", 0.0, 100.0, 9)]), one);
        assert_eq!(letters(&[Name { room: 10.0, ..n("Main St", 0.0, 0.0, 9) }]), 0);
    }
}
