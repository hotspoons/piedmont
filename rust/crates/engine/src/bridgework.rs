//! What kind of bridge a deck is, by what it has to do (`world/bridges/bridgetype.ts`), and the shape that carries it
//! (`bridgemesh.ts`, abridged: piers stand square to the deck, and a bridge is not made like the one it runs into).
//! Every piece of a map must build the same bridge, so what a tile cannot know of the ground elsewhere decides nothing
//! but how far down a pier goes.
use crate::{bridge::{Deck, On, Row}, plan::Plan, stand::Post};
use piedmont_core::Long;
use serde_json::Value;

type P = [f64; 2];
type S = [f64; 3];
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Kind { Culvert, Slab, #[default] Beam, Steel, Box, Haunched, Truss, Arch, Cable, Suspension, Timber }
use Kind::*;
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Rail { #[default] Barrier, Balustrade, Guard, Railing }
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Pier { #[default] Columns, Wall, Single }
/// how a bridge is made; `room`: how deep it may be over what passes below; `high`: from the lowest earth to the road
#[derive(Clone, Debug)]
pub struct Work { pub kind: Kind, pub span: f64, pub rail: Rail, pub pier: Pier, pub paint: S, pub high: f64, pub room: f64 }
impl Default for Work { fn default() -> Self { Work { kind: Beam, span: 30.0, rail: Rail::Barrier, pier: Pier::Columns, paint: CONCRETE, high: 7.0, room: 9.0 } } }

const CONCRETE: S = [0.63, 0.61, 0.57];
const PALE: S = [0.665, 0.655, 0.625];
const SHADE: S = [0.5, 0.485, 0.455];
const BALLAST: S = [0.36, 0.34, 0.32];
const STONE: S = [0.68, 0.65, 0.59];
const ZINC: S = [0.64, 0.65, 0.66];
const WOOD: S = [0.53, 0.45, 0.36];
const WHITE: S = [0.87, 0.87, 0.86];
const GREEN: S = [0.31, 0.43, 0.36];
const GREY: S = [0.52, 0.55, 0.56];
const RUST: S = [0.4, 0.28, 0.21];

/// is a face of that colour concrete or cut stone? Which of them: true for stone
pub fn cast(tint: S) -> Option<bool> { if tint == STONE { Some(true) } else { [CONCRETE, PALE, SHADE].contains(&tint).then_some(false) } }

/// what is asked of a bridge. `need`: the longest stretch of road or railway below, where no pier can stand; `water`: of water
pub struct Facts<'a> { pub on: On, pub class: &'a str, pub long: f64, pub wide: f64, pub high: f64, pub need: f64, pub water: f64, pub radius: f64, pub room: f64, pub tags: &'a Value }
impl Facts<'_> {
    fn tagged(&self) -> Option<Kind> {
        let t = |k: &str| self.tags[k].as_str().unwrap_or("");
        let (s, b) = (t("structure"), t("bridge"));
        if s.contains("suspension") { return Some(Suspension) }
        if s.contains("cable") { return Some(Cable) }
        if s.contains("truss") || s.contains("cantilever") || b == "cantilever" { return Some(Truss) }
        if s == "arch" || b == "aqueduct" || s == "humpback" && self.long < 60.0 { return Some(Arch) }
        if s.contains("floating") || b == "pontoon" { return Some(Slab) }
        if b == "boardwalk" || b == "trestle" && self.on != On::Rail || b == "covered" || t("covered") == "yes" && self.long < 80.0 || t("material") == "wood" || t("surface") == "wood" { return Some(Timber) }
        (!t("movable").is_empty() && self.long > 120.0).then_some(Haunched)
    }
    fn big(&self) -> bool { ["motorway", "trunk", "primary"].iter().any(|b| self.class.starts_with(b)) }
    fn ruled(&self) -> Kind {
        let (l, big, link) = (self.long, self.big(), self.class.ends_with("_link"));
        match self.on {
            On::Path if l < 9.0 => Slab,
            On::Path if self.high < 3.0 && l < 40.0 => Timber,
            On::Path if l <= 48.0 || self.need.max(self.water) >= 30.0 => Truss,
            On::Path => Steel,
            On::Rail if l <= 9.0 => Slab,
            On::Rail if self.need >= 45.0 => Truss,
            On::Rail => Steel,
            On::Road if l <= 12.0 && self.need < 8.0 => if self.high < 3.5 { Culvert } else { Slab },
            On::Road if l <= 20.0 => Slab,
            On::Road if self.water > 900.0 && big && self.high > 35.0 => Suspension,
            On::Road if self.water > 500.0 && big && self.high > 32.0 => Cable,
            On::Road if self.need >= 45.0 => Steel,
            On::Road if self.radius < 260.0 && l > 60.0 || link && l > 110.0 => Box,
            On::Road if self.water >= 150.0 && l >= 250.0 && self.high > 12.0 && big => Haunched,
            On::Road if !big && !link && self.water > 28.0 && (32.0..=75.0).contains(&l) && self.wide < 13.0 => Truss,
            On::Road if self.high > 22.0 => Steel,
            On::Road => Beam,
        }
    }
    pub fn design(&self) -> Work {
        let kind = self.tagged().unwrap_or_else(|| self.ruled());
        let (usual, most): (f64, f64) = match kind { Culvert => (8.0, 14.0), Slab => (12.0, 18.0), Beam => (30.0, 44.0), Steel => (48.0, 90.0), Box => (42.0, 80.0), Haunched => (72.0, 150.0), Truss => (55.0, 130.0), Arch => (38.0, 90.0), Cable => (260.0, 480.0), Suspension => (600.0, 1400.0), Timber => (6.0, 12.0) };
        let mut span = match (self.on, kind) { (On::Path, Steel) => 28.0, (On::Rail, Steel) => 24.0, (_, Truss) if self.long <= 70.0 => self.long, _ => usual };
        // tall piers are dear: fewer of them, and further apart
        if matches!(kind, Beam | Steel | Box) { span = span.max(most.min(1.5 * self.high + 8.0)) }
        if kind == Arch { span = most.min(usual.max(1.3 * self.high).min(4.5 * self.high).max(14.0)) }
        if self.need + 5.0 > span { span = most.min(self.need + 5.0) }
        let old = self.tags["built"].as_str().and_then(|b| b.as_bytes().windows(4).find(|w| w.iter().all(u8::is_ascii_digit)).and_then(|w| std::str::from_utf8(w).ok()?.parse::<u32>().ok())).is_some_and(|y| y < 1945);
        let rail = if self.on != On::Road { Rail::Railing } else if kind == Timber || kind == Culvert && !self.big() { Rail::Guard } else if kind == Arch || old { Rail::Balustrade } else { Rail::Barrier };
        let pier = if matches!(kind, Arch | Haunched) || self.on == On::Rail { Pier::Wall } else if kind == Box || self.wide < 9.0 { Pier::Single } else { Pier::Columns };
        let paint = match (kind, self.on) { (Timber, _) => WOOD, (Arch, _) => STONE, (Steel, On::Road) => if self.long > 200.0 { GREEN } else { GREY }, (Steel, _) | (Truss, On::Path) => RUST, (Truss, _) => GREEN, (Cable | Suspension, _) => WHITE, _ => CONCRETE };
        Work { kind, span, rail, pier, paint, high: self.high, room: self.room.max(0.55) }
    }
}
/// how deep a deck is with a span of `l` metres, at the pier and in the middle
fn depths(kind: Kind, l: f64, on: On) -> P {
    if on == On::Path { return [match kind { Steel => (l / 24.0).clamp(0.5, 1.2), Truss | Cable | Suspension | Timber => 0.35, _ => (l / 24.0).clamp(0.25, 0.9) }; 2] }
    if kind == Haunched { return [(l / 17.0).clamp(2.2, 7.0), (l / 38.0).clamp(1.5, 3.0)] }
    [match kind { Culvert => 0.45, Slab => (l / 22.0).clamp(0.45, 0.9), Beam => (l / 19.0 + 0.25).clamp(0.9, 2.2), Steel => (l / if on == On::Rail { 12.0 } else { 24.0 } + 0.25).clamp(1.1, 3.6), Box => (l / 20.0).clamp(1.8, 4.0), Truss => 1.1, Arch | Timber => 0.7, _ => 2.2 }; 2]
}

/// A flat piece of a bridge, its corners in turn as seen from outside. `paved`: what is driven on, which is drawn as a
/// road; not `seen`: only there to be hit; not `solid`: only to be seen; `rail`: it is
/// of the parapet or railing after that cut of the deck, on its left (0) or its right (1), and goes when that breaks
#[derive(Clone)]
pub struct Face { pub at: [S; 4], pub tint: S, pub paved: bool, pub seen: bool, pub solid: bool, pub rail: Option<(u32, u8)> }
fn less(a: S, b: S) -> S { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
fn plus(a: S, b: S, t: f64) -> S { [a[0] + b[0] * t, a[1] + b[1] * t, a[2] + b[2] * t] }
fn cross(a: S, b: S) -> S { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
fn unit(a: S) -> S { let l = (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt().max(1e-9); a.map(|v| v / l) }
struct Out(Vec<Face>);
impl Out {
    fn face(&mut self, at: [S; 4], tint: S, solid: bool) { self.0.push(Face { at, tint, paved: false, seen: true, solid, rail: None }) }
    /// all since `n` is a parapet or a railing
    fn rail(&mut self, n: usize, k: usize, side: usize) { for f in &mut self.0[n..] { f.rail = Some((k as u32, side as u8)) } }
    fn hit(&mut self, at: [S; 4]) { self.0.push(Face { at, tint: SHADE, paved: false, seen: false, solid: true, rail: None }) }
    /// a bar from a to b, `w` wide and `h` high; its ends stay open
    fn bar(&mut self, a: S, b: S, w: f64, h: f64, tint: S) {
        let way = unit(less(b, a));
        let side = unit(if way[1].abs() > 0.99 { [1.0, 0.0, 0.0] } else { cross(way, [0.0, 1.0, 0.0]) });
        let up = cross(side, way);
        let c = |p: S, i: usize| { let (x, y) = [(1.0, 1.0), (1.0, -1.0), (-1.0, -1.0), (-1.0, 1.0)][i % 4]; plus(plus(p, side, x * w / 2.0), up, y * h / 2.0) };
        for i in 0..4 { self.face([c(a, i), c(a, i + 1), c(b, i + 1), c(b, i)], tint, false) }
    }
    /// a block across the deck at a cut, `t` thick each way along it, from `lo` (from, to across; height) up to `hi`
    fn block(&mut self, q: &Row, t: f64, lo: (P, f64), hi: (P, f64), tint: S) {
        let at = |a: f64, o: f64, y: f64| { let p = q.across(o); [p[0] + q.d[0] * a, y, p[1] + q.d[1] * a] };
        for [(a, i), (c, j)] in [[(-t, 0), (-t, 1)], [(t, 1), (t, 0)], [(-t, 1), (t, 1)], [(t, 0), (-t, 0)]] { self.face([at(a, lo.0[i], lo.1), at(c, lo.0[j], lo.1), at(c, hi.0[j], hi.1), at(a, hi.0[i], hi.1)], tint, true) }
        let ([u, w], y) = hi; self.face([at(-t, u, y), at(-t, w, y), at(t, w, y), at(t, u, y)], tint, true);
        let ([u, w], y) = lo; self.face([at(t, u, y), at(t, w, y), at(-t, w, y), at(-t, u, y)], tint, true);
    }
    fn column(&mut self, m: P, r: f64, y0: f64, y1: f64, tint: S) {
        let c = |i: usize| { let (s, c) = (i as f64 * std::f64::consts::FRAC_PI_4).sin_cos(); [m[0] + c * r, m[1] + s * r] };
        for i in 0..8 { let (a, b) = (c(i + 1), c(i)); self.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], tint, true) }
    }
}

/// a cut turned so that its way across, which was square to the deck, goes `turn` radians towards where the deck goes
fn turned(q: &Row, turn: f64) -> Row { let (s, c) = turn.sin_cos(); Row { d: [q.d[0] * c + q.d[1] * s, q.d[1] * c - q.d[0] * s], ..*q } }
/// how far that is for a way across that runs along `dir`, less than a quarter turn either way
fn along(q: &Row, dir: P) -> f64 { let t = (dir[0] * q.d[0] + dir[1] * q.d[1]).atan2(dir[1] * q.d[0] - dir[0] * q.d[1]); if t > std::f64::consts::FRAC_PI_2 { t - std::f64::consts::PI } else if t < -std::f64::consts::FRAC_PI_2 { t + std::f64::consts::PI } else { t } }
/// m: a road no further from the height of a deck is on one level with it
const LEVEL: f64 = 0.6;
/// The slab a road goes on over from the end of its bridge to where the ground carries it. Many a map has the valley's ground up to the end of the deck
/// and some metres beyond, and even where it has not, the solid ground is squares of a metre, the last of which goes down under the deck: a ditch right
/// across the road. Where there is a ditch to be seen the slab is seen too, and has sides. `k`: the cut it begins at; `way`: 1 where the road goes on, -1 before it.
fn approach(out: &mut Out, d: &Deck, k: usize, way: f64, [l, r]: P, ground: &dyn Fn(P) -> Option<f64>) {
    /// m: as far as a ditch is looked for, and such a square from corner to corner and a little
    const FAR: usize = 8;
    const SQUARE: f64 = 1.6;
    let q = d.rows[k];
    let before = d.rows[if k == 0 { 1 } else { k - 1 }];
    let climb = ((q.y - before.y) / (q.s - before.s).abs().max(0.5)).clamp(-0.1, 0.1);
    let at = |t: f64| Row { p: [q.p[0] + q.d[0] * way * t, q.p[1] + q.d[1] * way * t], y: q.y + climb * t, ..q };
    let many = ((r - l) / 2.0).ceil().max(1.0) as usize;
    let across = |i: usize| l + (r - l) * i as f64 / many as f64;
    let sinks = |t: f64| { let q = at(t); (0..=many).map(across).map(|o| o.clamp(d.off - d.half + 0.3, d.off + d.half - 0.3)).any(|o| ground(q.across(o)).is_some_and(|g| g < q.y - 0.2 - 0.04 * t)) };
    let ditch = (1..=FAR * 2).map(|i| i as f64 / 2.0).filter(|t| sinks(*t)).last();
    let end = at(ditch.unwrap_or(0.0) + SQUARE);
    let v = |q: &Row, o: f64, y: f64| { let p = q.across(o); [p[0], y, p[1]] };
    let low = |o: f64| ground(end.across(o)).map_or(end.y, |g| (g - 0.02).clamp(end.y - LEVEL, end.y + LEVEL));
    let mut put = |a: [S; 2], b: [S; 2]| { let at = if way > 0.0 { [a[0], a[1], b[1], b[0]] } else { [b[0], b[1], a[1], a[0]] }; if ditch.is_some() { out.face(at, CONCRETE, true) } else { out.hit(at) } };
    for i in 0..many { let (a, b) = (across(i), across(i + 1)); put([v(&q, a, q.y), v(&q, b, q.y)], [v(&end, a, low(a)), v(&end, b, low(b))]) }
    if ditch.is_none() { return }
    let foot = |q: &Row, o: f64| ground(q.across(o)).unwrap_or(q.y).min(q.y) - 1.0;
    for (o, right) in [(l, false), (r, true)] {
        let (a, b) = ([v(&q, o, q.y), v(&q, o, foot(&q, o))], [v(&end, o, low(o)), v(&end, o, foot(&end, o).min(low(o) - 0.1))]);
        // (seen from outside)
        out.face(if right == (way > 0.0) { [a[0], a[1], b[1], b[0]] } else { [b[0], b[1], a[1], a[0]] }, CONCRETE, true)
    }
}
/// The shape of a deck between those of its cuts that are `mine`, with what holds it up. `ground`: the earth, where somebody knows it.
pub fn shape(plan: &Plan, d: &Deck, mine: &dyn Fn(usize) -> bool, ground: &dyn Fn(P) -> Option<f64>) -> Vec<Face> {
    const PARAPET: f64 = 0.3;
    let mut out = Out(vec![]);
    let (work, kind, path, rail) = (&d.work, d.work.kind, d.on == On::Path, d.on == On::Rail);
    let last = d.rows.len() - 1;
    let (s0, s1) = (d.rows[0].s, d.rows[last].s);
    let long = s1 - s0;
    let at = |s: f64| { let k = d.rows.partition_point(|q| q.s < s).clamp(1, last); let (a, b) = (d.rows[k - 1], d.rows[k]); let t = ((s - a.s) / (b.s - a.s).max(1e-6)).clamp(0.0, 1.0); let m = |x: f64, y: f64| x + (y - x) * t; (k - 1, Row { p: [m(a.p[0], b.p[0]), m(a.p[1], b.p[1])], d: b.d, s, y: m(a.y, b.y) }) };
    // where it rests: at its ends, at its towers, and evenly between
    let mut rests = vec![s0];
    let even = |rests: &mut Vec<f64>, to: f64, span: f64| { let from = rests[rests.len() - 1]; let n = ((to - from) / span - 0.12).ceil().max(1.0); for k in 1..=n as usize { rests.push(from + (to - from) * k as f64 / n) } };
    let hung = matches!(kind, Cable | Suspension) && long > 90.0;
    let (main, back) = { let m = work.span.min(long * if kind == Cable { 0.52 } else { 0.58 }); (m, (m * 0.42).min((long - m) / 2.0)) };
    let towers = [(s0 + s1 - main) / 2.0, (s0 + s1 + main) / 2.0];
    if hung {
        if towers[0] - back - s0 > 12.0 { even(&mut rests, towers[0] - back, 44.0) }
        rests.extend(towers);
        if s1 - towers[1] - back > 12.0 { rests.push(towers[1] + back) }
        even(&mut rests, s1, if s1 - towers[1] - back > 12.0 { 44.0 } else { f64::MAX });
    } else { even(&mut rests, s1, work.span) }
    let each = if hung { 44.0 } else { rests[1] - rests[0] };
    let deep = depths(kind, each, d.on).map(|v| v.min(work.room));
    let slab: f64 = if path { 0.28 } else if kind == Timber { 0.3 } else { 0.4 };
    let depth = |s: f64| {
        if !matches!(kind, Arch | Haunched) { return deep[1].max(slab + 0.02) }
        let k = (((s - s0) / each) as usize).min(rests.len() - 2);
        let u = ((s - rests[k]) / each * 2.0 - 1.0).clamp(-1.0, 1.0);
        (deep[1] + if kind == Haunched {
            // the ends of the bridge are shallow: only over a pier is it deep
            if k == 0 && u < 0.0 || k == rests.len() - 2 && u > 0.0 { 0.0 } else { (deep[0] - deep[1]) * u * u }
        } else {
            let v = ((u * each / 2.0) / (each / 2.0 - 0.5)).clamp(-1.0, 1.0);
            (each * 0.38).min(work.high - deep[1] - 1.2).min(work.room - deep[1] + 0.6).clamp(0.4, 40.0) * (1.0 - (1.0 - v * v).sqrt())
        }).max(slab + 0.02)
    };
    let [l, r] = d.out();
    let v = |q: &Row, o: f64, y: f64| { let p = q.across(o); [p[0], q.y + y, p[1]] };
    // where another deck goes on beside this one there is no wall between them
    let open = |q: &Row, o: f64| { let p = q.across(o); plan.decks.over(p[0], p[1], 0.3).any(|(e, y)| e.road != d.road && (y - q.y).abs() < 1.2) };
    // nor where another road comes on to it or leaves it: the ground of that one is as high as the deck, and its paving lies where the wall would stand
    let joined = |q: &Row, o: f64| { let p = q.across(o); ground(p).is_some_and(|g| (g - q.y).abs() < LEVEL) && [&plan.roads, &plan.paths].iter().any(|w| w.beside_in(p[0], p[1], 0.5, |i| w[i].id != d.road).is_some_and(|h| h.d < -0.3)) };
    let (body, light, under) = match kind { Timber => (WOOD, WOOD, SHADE), Arch => (STONE, STONE, STONE), Cable | Suspension => (WHITE, WHITE, CONCRETE), _ => (CONCRETE, PALE, SHADE) };
    let wide = r - l + 2.0 * PARAPET;
    let (pl, pr) = (d.off - d.half, d.off + d.half);
    for k in 0..last {
        if !mine(k) { continue }
        let (a, b) = (&d.rows[k], &d.rows[k + 1]);
        out.face([v(a, pl, 0.0), v(a, pr, 0.0), v(b, pr, 0.0), v(b, pl, 0.0)], if rail { BALLAST } else if kind == Timber { WOOD } else { CONCRETE }, true);
        if d.on == On::Road { let n = out.0.len() - 1; out.0[n].paved = true }
        let mut shuts = [true; 2];
        for (i, (side, edge, pave, walk)) in [(-1.0, l, pl, d.walk[0]), (1.0, r, pr, d.walk[1])].into_iter().enumerate() {
            // (turned round for the other side, so that every face looks out)
            let both = |f: [S; 4]| if side > 0.0 { f } else { [f[1], f[0], f[3], f[2]] };
            let half = Row { p: [(a.p[0] + b.p[0]) / 2.0, (a.p[1] + b.p[1]) / 2.0], y: (a.y + b.y) / 2.0, ..*a };
            let shut = !(open(a, edge + side * 0.1) || open(b, edge + side * 0.1) || d.on == On::Road && [a, &half, b].iter().any(|q| joined(q, edge + side * 0.15)));
            shuts[i] = shut;
            let up = if walk > 0.0 { 0.15 } else { 0.0 };
            if up > 0.0 { out.face(both([v(a, pave, 0.0), v(a, pave, up), v(b, pave, up), v(b, pave, 0.0)]), PALE, true) }
            out.face(both([v(a, pave, up), v(a, edge, up), v(b, edge, up), v(b, pave, up)]), light, true);
            let rim = edge + side * PARAPET;
            let wall = shut && matches!(work.rail, Rail::Barrier | Rail::Balustrade);
            let top = if wall { up + if work.rail == Rail::Balustrade { 1.0 } else { 0.85 } } else { up };
            let first = out.0.len();
            if wall {
                out.face(both([v(a, edge, up), v(a, edge + side * 0.06, top), v(b, edge + side * 0.06, top), v(b, edge, up)]), light, true);
                out.face(both([v(a, edge + side * 0.06, top), v(a, rim, top), v(b, rim, top), v(b, edge + side * 0.06, top)]), light, true);
                if work.rail == Rail::Balustrade { out.bar(v(a, edge + side * 0.17, top + 0.05), v(b, edge + side * 0.17, top + 0.05), 0.42, 0.14, light) }
                out.face(both([v(a, rim, top), v(a, rim, up), v(b, rim, up), v(b, rim, top)]), light, true);
            } else if shut {
                {
                    out.hit(both([v(a, edge, up), v(a, edge, 1.1), v(b, edge, 1.1), v(b, edge, up)]));
                    out.hit(both([v(a, edge, 1.1), v(a, rim, 1.1), v(b, rim, 1.1), v(b, edge, 1.1)]));
                    let mut line = |y: f64, w: f64, h: f64, tint: S| out.bar(v(a, edge + side * 0.15, up + y), v(b, edge + side * 0.15, up + y), w, h, tint);
                    if work.rail == Rail::Railing { let t = if work.paint == CONCRETE { ZINC } else { work.paint }; line(1.1, 0.07, 0.06, t); for y in [0.2, 0.5, 0.8] { line(y, 0.03, 0.03, t) } }
                    else if kind == Timber { line(0.95, 0.12, 0.14, WOOD); line(0.55, 0.06, 0.2, WOOD) }
                    else { line(0.58, 0.05, 0.31, ZINC) }
                }
            }
            out.rail(first, k, i);
            // (what is under a parapet is seen once that is gone)
            out.face(both([v(a, edge, up), v(a, rim, up), v(b, rim, up), v(b, edge, up)]), light, true);
            out.face(both([v(a, rim, up), v(a, rim, -slab), v(b, rim, -slab), v(b, rim, up)]), light, true);
        }
        // the posts of its rails
        if work.rail != Rail::Barrier {
            let gap = if work.rail == Rail::Balustrade { 4.0 } else { 2.0 };
            for n in (a.s / gap).ceil() as i64..(b.s / gap).ceil() as i64 {
                let q = at(n as f64 * gap).1;
                for (i, (side, edge, walk)) in [(-1.0, l, d.walk[0]), (1.0, r, d.walk[1])].into_iter().enumerate() {
                    if !shuts[i] { continue }
                    let up = if walk > 0.0 { 0.15 } else { 0.0 };
                    let (w, h, t) = match work.rail { Rail::Balustrade => (0.46, 1.16, light), Rail::Railing => (0.06, 1.1, if work.paint == CONCRETE { ZINC } else { work.paint }), _ if kind == Timber => (0.14, 1.0, WOOD), _ => (0.11, 0.72, ZINC) };
                    let first = out.0.len();
                    out.bar(v(&q, edge + side * 0.15, up), v(&q, edge + side * 0.15, up + h), w, w, t);
                    if work.rail == Rail::Balustrade { let c = |x: f64, z: f64| { let p = v(&q, edge + side * 0.15 + x * 0.23, up + h); [p[0] + q.d[0] * z * 0.23, p[1], p[2] + q.d[1] * z * 0.23] }; out.face([c(-1.0, -1.0), c(1.0, -1.0), c(1.0, 1.0), c(-1.0, 1.0)], light, false) }
                    out.rail(first, k, i);
                }
            }
        }
        // what carries it, cut finer where it is bent
        let n = match kind { Arch => 6, Haunched => 2, _ => 1 };
        let (x, y) = (l - PARAPET, r + PARAPET);
        for i in 0..n {
            let of = |i: usize| at(a.s + (b.s - a.s) * i as f64 / n as f64).1;
            let (a, b) = if n == 1 { (*a, *b) } else { (of(i), of(i + 1)) };
            let (da, db) = (depth(a.s), depth(b.s));
            // a section from its right side round below to its left, as deep as `f` is told
            let mut hull = |f: &dyn Fn(f64) -> Vec<P>, tint: S, solid: bool| { let (u, w) = (f(da), f(db)); for i in 0..u.len() - 1 { let c = |q: &Row, p: P| v(q, p[0], -p[1]); out.face([c(&a, u[i]), c(&a, u[i + 1]), c(&b, w[i + 1]), c(&b, w[i])], tint, solid) } };
            match kind {
                Slab | Culvert => hull(&|d| vec![[y, slab], [y - 0.25, slab], [y - 0.25, d], [x + 0.25, d], [x + 0.25, slab], [x, slab]], under, true),
                Arch => { hull(&|d| vec![[y, slab], [y, d]], body, true); hull(&|d| vec![[y, d], [x, d]], SHADE, true); hull(&|d| vec![[x, d], [x, slab]], body, true) }
                Box | Haunched | Cable | Suspension => {
                    let cells = if wide > 19.0 { 2 } else { 1 };
                    let w = wide / f64::from(cells);
                    let arm = (w * 0.22).min(2.6);
                    for c in 0..cells { let (p, q) = (x + f64::from(c) * w, x + f64::from(c + 1) * w); hull(&|d| { let t = (d * 0.2).min(0.7); vec![[q, slab], [q - arm, slab + 0.12], [q - arm - t, d.max(slab + 0.14)], [p + arm + t, d.max(slab + 0.14)], [p + arm, slab + 0.12], [p, slab]] }, body, true) }
                }
                _ => {
                    hull(&|_| vec![[y, slab], [x, slab]], under, true);
                    let round = |v: f64| v.round().max(1.0) as usize;
                    let (many, web, flange, inset, tint) = match kind {
                        Timber => (round(wide / 1.6).max(2), 0.1, 0.1, 0.25, WOOD),
                        Beam => (round((wide - 2.0) / 2.5) + 1, 0.16, 0.36, 1.0, under),
                        _ if path => (2, 0.05, 0.14, 0.25, work.paint),
                        _ if rail => (2, 0.04, 0.25, (wide * 0.25).min(1.1), work.paint),
                        _ => (round((wide - 2.0) / 3.0) + 1, 0.04, 0.25, 1.1, work.paint),
                    };
                    for i in 0..many { let c = x + inset + (wide - 2.0 * inset) * i as f64 / (many - 1).max(1) as f64; hull(&|d| { let t = (d - slab) * 0.8 + slab; if web == flange { vec![[c + web, slab], [c + web, d], [c - web, d], [c - web, slab]] } else { vec![[c + web, slab], [c + web, t], [c + flange, d], [c - flange, d], [c - web, t], [c - web, slab]] } }, tint, false) }
                }
            }
        }
    }
    // the earth holds it at either end, unless another deck goes on from there
    for (k, out_of) in [(0, -1.0), (last, 1.0)] {
        if !mine(k.min(last - 1)) { continue }
        let q = d.rows[k];
        let deep = depth(q.s);
        let on = [q.p[0] + q.d[0] * out_of * 1.5, q.p[1] + q.d[1] * out_of * 1.5];
        if plan.decks.over(on[0], on[1], 0.0).any(|(e, y)| !std::ptr::eq(&**e, d) && (y - q.y).abs() < 1.5) { continue }
        approach(&mut out, d, k, out_of, [l, r], ground);
        let Some(foot) = [q.across(l), q.p, q.across(r)].iter().filter_map(|p| ground(*p)).reduce(f64::min) else { continue };
        let r0 = Row { p: [q.p[0] - q.d[0] * out_of * 0.5, q.p[1] - q.d[1] * out_of * 0.5], ..q };
        let w = [l - PARAPET, r + PARAPET];
        out.block(&r0, 0.5, (w, (foot - 2.0).min(q.y - deep - 0.5)), (w, q.y - 0.04), body);
    }
    // piers, never in a road that passes below: each is moved along until it stands clear, or left out
    for s in &rests[1..rests.len() - 1] {
        let tower = hung && towers.contains(s);
        let near: &[f64] = if tower || kind == Arch { &[0.0] } else if kind == Haunched { &[0.0, 3.0, -3.0] } else { &[0.0, 3.0, -3.0, 6.0, -6.0, 9.0, -9.0, 12.0, -12.0] };
        // it stands square to the deck where it can, and else along the road that passes below
        let turns = { let q = at(*s).1; [0.0, -10.0, 10.0, -20.0, 20.0].iter().find_map(|o| plan.roads.beside(q.p[0] + q.d[0] * o, q.p[1] + q.d[1] * o, |w| plan.roads[w].id != d.road).filter(|h| h.d < 6.0)).map(|h| along(&q, h.dir)).filter(|t| t.abs() > 0.12 && t.abs() < 0.88 && !tower).map_or(vec![0.0], |t| vec![0.0, t]) };
        for (by, turn) in near.iter().filter(|b| b.abs() < each * 0.42).flat_map(|b| turns.iter().map(move |t| (b, *t))) {
            let (k, q) = at(s + by);
            // (turned, the way across is longer)
            let (q, tight) = (turned(&q, turn), 1.0 / turn.cos());
            let cap = q.y - depth(q.s);
            let high = work.high.min(60.0);
            let clear = |o: f64, half: f64| { let p = q.across(o); let far = |h: Option<crate::plan::Hit>| h.is_none_or(|h| h.d > half + 0.9); far(plan.roads.beside(p[0], p[1], |_| true)) && far(plan.paths.edge(p[0], p[1], |_| true)) && !plan.decks.over(p[0], p[1], half + 0.6).any(|(e, y)| !std::ptr::eq(&**e, d) && y < q.y - 2.0) };
            if tower {
                if !mine(k) { break }
                let half = (main * 0.006).clamp(0.9, 2.6);
                let up = work.span.max(60.0) * if kind == Cable { 0.22 } else { 0.115 } + 4.0;
                let legs = [l - PARAPET - half - 0.4, r + PARAPET + half + 0.4];
                for o in legs { let foot = ground(q.across(o)).unwrap_or(q.y - work.high) - 4.0; let w = [o - half, o + half]; out.block(&q, half * 1.3, (w, foot), (w, q.y + up), light); let w = [o - half * 1.5, o + half * 1.5]; out.block(&q, half * 2.0, (w, foot), (w, (foot + 7.0).min(q.y - 3.0).max(foot + 0.1)), body) }
                for y in [cap - 2.2, q.y + up * 0.55, q.y + up - 3.0] { if y > q.y + 5.5 || y < q.y { out.block(&q, half * 0.9, (legs, y), (legs, y + 2.0), light) } }
                break;
            }
            let (m, inner, wide) = ((l + r) / 2.0 * tight, (wide - 1.0) * tight, wide * tight);
            let (slim, thick) = (kind == Timber || path, match kind { Timber => 0.16, _ if path => 0.35, Arch => (work.span * 0.045).clamp(0.5, 2.2), _ => (0.55 + high * 0.02).clamp(0.6, 1.6) });
            let pier = if kind == Timber { Pier::Columns } else if path { Pier::Single } else { work.pier };
            let half = match pier { _ if slim => thick, Pier::Wall if kind == Haunched => inner * 0.33, Pier::Wall => wide / 2.0 - if kind == Arch { 0.0 } else { 0.3 }, Pier::Single => (inner / tight * 0.17).clamp(0.7, 2.6), Pier::Columns => (0.45 + high * 0.018).clamp(0.5, 1.1) };
            let cols: Vec<f64> = if pier == Pier::Columns { let n = ((inner / tight / 6.5).round() as usize + 1).max(2); let reach = inner / 2.0 - half - 0.35; (0..n).map(|c| m - reach + 2.0 * reach * c as f64 / (n - 1) as f64).collect() } else { vec![m] };
            let stands = |half: f64| if pier == Pier::Wall { (0..5).all(|c| clear(m + half * (f64::from(c) / 2.0 - 1.0), thick)) } else { cols.iter().all(|o| clear(*o, half)) };
            if !stands(half) { continue }
            if !mine(k) { break }
            let feet: Vec<Option<f64>> = cols.iter().map(|o| ground(q.across(*o))).collect();
            if feet.iter().flatten().fold(f64::MAX, |a, b| a.min(*b)) > cap - 1.0 { break }
            let ends = [m - inner / 2.0, m + inner / 2.0];
            let tall = match pier { _ if kind == Arch => 0.0, _ if slim => 0.3, Pier::Wall => 0.35, Pier::Columns => 1.15, Pier::Single => 1.5 };
            for (o, foot) in cols.iter().zip(&feet) { if let Some(f) = foot {
                let (low, top) = (f - 4.0, cap - tall + 0.02);
                if pier == Pier::Columns && kind != Timber { out.column(q.across(*o), half, low, top, body) } else { let w = [o - half, o + half]; out.block(&q, thick, (w, low), (w, top), body) }
            } }
            if tall > 0.0 && pier == Pier::Single && !slim {
                // its arms are thin at their ends
                out.block(&q, thick + 0.12, ([m - half, m + half], cap - tall), (ends, cap - 0.6), body);
                out.block(&q, thick + 0.12, (ends, cap - 0.6), (ends, cap), body);
            } else if tall > 0.0 { let e = if pier == Pier::Wall { [m - half - 0.1, m + half + 0.1] } else { ends }; out.block(&q, thick.min(if pier == Pier::Columns { half } else { thick }) + 0.12, (e, cap - tall), (e, cap), body) }
            break;
        }
    }
    if hung { hang(d, work, &mut out, &at, mine, towers, back, [l - PARAPET, r + PARAPET]) }
    if kind == Truss { truss(d, work, &mut out, &at, mine, &rests, [l - PARAPET, r + PARAPET]) }
    out.0
}

/// The parapet or railing of a deck from one cut to the next, as something to be hit. What each takes is what such things are
/// tested for: a concrete one holds a lorry, a guard rail a car that comes at a slant, a railing somebody who leans on it.
pub fn rail(d: &Deck, k: usize, side: u8) -> Post {
    let (s, i) = (if side > 0 { 1.0 } else { -1.0 }, usize::from(side));
    let (a, b, o, up) = (&d.rows[k], &d.rows[k + 1], d.out()[i] + s * 0.15, if d.walk[i] > 0.0 { 0.15 } else { 0.0 });
    let (p, q) = (a.across(o), b.across(o));
    let l = (q[0] - p[0]).long(q[1] - p[1]);
    let (kj, high, kg) = match d.work.rail { Rail::Barrier => (600.0, 0.85, 500.0), Rail::Balustrade => (300.0, 1.14, 450.0), Rail::Guard => (140.0, 1.1, 25.0), Rail::Railing => (35.0, 1.1, 30.0) };
    Post { run: [(q[0] - p[0]) / 2.0, (q[1] - p[1]) / 2.0], ..Post::new([(p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0], a.y.min(b.y) + up, 0.15, high + (a.y - b.y).abs()).breaks(kj, kg * l).of(if kg > 100.0 { crate::stand::Made::Stone } else { crate::stand::Made::Metal }) }
}
type At<'a> = &'a dyn Fn(f64) -> (usize, Row);
/// the cables of a bridge that hangs from two towers
#[allow(clippy::too_many_arguments)]
fn hang(d: &Deck, work: &Work, out: &mut Out, at: At, mine: &dyn Fn(usize) -> bool, t: P, back: f64, edges: P) {
    let main = t[1] - t[0];
    let up = work.span.max(60.0) * if work.kind == Cable { 0.22 } else { 0.115 } + 4.0;
    let low = |s: f64, k: usize| { let (i, q) = at(s); let p = q.across(edges[k] + if k == 1 { 0.3 } else { -0.3 }); (i, [p[0], q.y + 0.2, p[1]]) };
    for k in 0..2 {
        if work.kind == Cable {
            for (s, dir) in [(t[0], 1.0), (t[1], -1.0)] { for (way, reach) in [(dir, main / 2.0 - 4.0), (-dir, back)] {
                let n = (reach / 12.0).round().max(3.0) as usize;
                let top = low(s, k).1;
                for i in 1..=n { let (j, p) = low(s + way * reach * i as f64 / n as f64, k); if mine(j) { out.bar([top[0], top[1] + up - 1.2 - (n - i) as f64 / n as f64 * up * 0.35, top[2]], p, 0.18, 0.18, WHITE) } }
            } }
            continue;
        }
        let mid = low((t[0] + t[1]) / 2.0, k).1[1] + 2.0;
        let cable = |s: f64| {
            let (i, p) = low(s, k);
            let end = if s < (t[0] + t[1]) / 2.0 { t[0] } else { t[1] };
            let top = low(end, k).1[1] + up - 0.2;
            let y = if s >= t[0] && s <= t[1] { let v = 2.0 * (s - t[0]) / main - 1.0; mid + (top - mid) * v * v } else { let u = (s - end).abs() / back.max(1.0); top + (p[1] - top) * (u + 0.25 * u * (u - 1.0)) };
            (i, [p[0], y, p[2]], p)
        };
        let n = ((main + 2.0 * back) / 12.0).ceil() as usize;
        let mut pts: Vec<f64> = (0..=n).map(|i| t[0] - back + (main + 2.0 * back) * i as f64 / n as f64).chain(t).collect();
        pts.sort_by(f64::total_cmp);
        for w in pts.windows(2) {
            let ((i, a, foot), (_, b, _)) = (cable(w[0]), cable(w[1]));
            if !mine(i) || w[1] - w[0] < 0.01 { continue }
            out.bar(a, b, 0.6, 0.6, work.paint);
            if a[1] - foot[1] > 0.8 { out.bar(foot, a, 0.12, 0.12, work.paint) }
        }
    }
    let _ = d;
}
/// what stands beside a deck and carries it, from one rest to the next
fn truss(d: &Deck, work: &Work, out: &mut Out, at: At, mine: &dyn Fn(usize) -> bool, rests: &[f64], edges: P) {
    let path = d.on == On::Path;
    for w in rests.windows(2) {
        let (a, long) = (w[0] + 0.4, w[1] - w[0] - 0.8);
        if long < 5.0 { continue }
        let pony = long < if path { 34.0 } else { 32.0 };
        let high = match (path, pony) { (true, true) => 1.45, (true, _) => 3.1, (_, true) => 2.1, _ => (long / 7.5).clamp(6.4, 11.0) };
        let n = ((long / if pony { 1.5 } else { 1.0 } / high / 2.0).round() as usize * 2).max(2);
        let (t, foot, over) = if path { (0.14, -0.2, 0.2) } else { (if pony { 0.3 } else { 0.42 }, -0.7, 0.7) };
        let node = |k: usize, side: usize, up: bool| { let q = at(a + long * k as f64 / n as f64).1; let p = q.across(edges[side] + if side == 1 { 0.25 } else { -0.25 }); [p[0], q.y + if up { foot + high + over } else { foot }, p[1]] };
        for k in 0..=n {
            if !mine(at(a + long * (k as f64 + 0.01).min(n as f64) / n as f64).0) { continue }
            out.bar(node(k, 0, false), node(k, 1, false), t * 0.8, t, work.paint);
            let inside = k > 0 && k < n;
            if !pony && inside {
                out.bar(node(k, 0, true), node(k, 1, true), t * 0.7, t * 0.8, work.paint);
                if k < n - 1 { out.bar(node(k, 0, true), node(k + 1, 1, true), t * 0.35, t * 0.35, work.paint); out.bar(node(k, 1, true), node(k + 1, 0, true), t * 0.35, t * 0.35, work.paint) }
            }
            if k == n { continue }
            for side in 0..2 {
                out.bar(node(k, side, false), node(k + 1, side, false), t, t * 1.2, work.paint);
                if inside && k < n - 1 { out.bar(node(k, side, true), node(k + 1, side, true), t, t, work.paint) }
                out.bar(node(k, side, k % 2 > 0), node(k + 1, side, k % 2 == 0 && k + 1 < n), t * 0.8, t * 0.8, work.paint);
                if inside { out.bar(node(k, side, false), node(k, side, true), t * 0.6, t * 0.6, work.paint) }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn facts(tags: &Value) -> Facts<'_> { Facts { on: On::Road, class: "secondary", long: 50.0, wide: 11.0, high: 6.0, need: 0.0, water: 0.0, radius: f64::INFINITY, room: 9.0, tags } }
    #[test]
    fn a_pier_is_turned_along_the_road_below() {
        let q = Row { p: [3.0, 4.0], d: [0.6, 0.8], s: 0.0, y: 0.0 };
        for a in [0.3f64, 1.2, 2.0, 4.0] {
            let dir = [a.cos(), a.sin()];
            let (t, to) = (along(&q, dir), |t: f64| { let p = turned(&q, t).across(5.0); [(p[0] - 3.0) / 5.0, (p[1] - 4.0) / 5.0] });
            let got = to(t);
            assert!(t.abs() <= 1.5708 && (got[0] * dir[1] - got[1] * dir[0]).abs() < 1e-9, "{a}: {t} {got:?} {dir:?}");
        }
        assert_eq!(turned(&q, 0.0).across(2.0), q.across(2.0));
    }
    #[test]
    fn a_kind_for_each_task() {
        let none = Value::Null;
        let k = |f: Facts| f.design().kind;
        assert_eq!(k(facts(&none)), Beam);
        assert_eq!(k(Facts { long: 10.0, high: 2.0, ..facts(&none) }), Culvert);
        assert_eq!(k(Facts { water: 40.0, ..facts(&none) }), Truss);
        assert_eq!(k(Facts { class: "motorway", long: 1500.0, water: 1000.0, high: 40.0, ..facts(&none) }), Suspension);
        assert_eq!(k(Facts { on: On::Path, long: 30.0, ..facts(&none) }), Truss);
        let arch = serde_json::json!({ "structure": "arch", "built": "ca. 1931" });
        let d = facts(&arch).design();
        assert_eq!((d.kind, d.rail, d.pier), (Arch, Rail::Balustrade, Pier::Wall));
    }
    /// a map's `bridges.json` in PIEDMONT_BRIDGES: how many of each kind there are, and where the longest of each is
    #[test]
    #[ignore = "wants a map"]
    fn on_a_map() {
        let text = std::fs::read_to_string(std::env::var("PIEDMONT_BRIDGES").unwrap()).unwrap();
        let all: Value = serde_json::from_str(&text).unwrap();
        let mut by: std::collections::BTreeMap<String, Vec<(f64, String)>> = Default::default();
        for b in all["bridges"].as_array().unwrap() { let d = crate::bridge::facts(b, 9.0, f64::INFINITY).design(); by.entry(format!("{:?} {}", d.kind, b["on"])).or_default().push((b["length"].as_f64().unwrap_or(0.0), format!("{} high {}", b["at"], b["high"]))) }
        for (k, mut v) in by { v.sort_by(|a, b| b.0.total_cmp(&a.0)); println!("{k}: {} {:?}", v.len(), &v[..v.len().min(3)]) }
    }
}
