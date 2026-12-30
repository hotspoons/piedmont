//! The shapes that mark a race, a way or a place. Each has a name and a maker, a function that makes one shape and knows nothing of
//! any race: a game that wants others gives makers of its own (`instead`), and where they stand stays as it is.
//! x is to the right of whoever drives up to it, y up, and z towards them; metres.
use crate::props::Shape;
use piedmont_render::Shapes;
use std::{collections::HashMap, sync::Mutex};

type S = [f64; 3];
type P = [f64; 2];
/// the `mark` of cloth that hangs and of what gives light by day as well (shaders/thing.wgsl)
const CLOTH: u8 = 7;
const LIT: u8 = 8;
const SHEETING: u8 = 6;
const ALLOY: S = [0.47, 0.48, 0.5];
const DARK: S = [0.018, 0.02, 0.026];
const RUBBER: S = [0.03, 0.03, 0.033];
const CHALK: S = [0.82, 0.82, 0.8];
/// m: how high a gate's posts are and an arch's; where the beam hangs under that; and how large a truss is through
pub const POST: f64 = 8.4;
pub const MAST: f64 = 10.6;
pub const TRUSS: f64 = 0.42;
/// m: a banner's width and drop, and the furthest a beam's module is long
pub const BANNER: P = [4.0, 3.3];
pub const BEAM: f64 = 2.0;
/// m: from a light board's letter to the next, and how high they are
pub const LETTER: P = [0.92, 1.12];

pub type Maker = fn(&mut Shape);
/// every marker by its name; the numbers of the letters come after these
pub const FORMS: &[(&str, Maker)] = &[
    ("marker.post", |o| tower(o, POST)), ("marker.mast", |o| tower(o, MAST)), ("marker.beam", beam), ("marker.banner", banner), ("marker.furl", furl), ("marker.crest", crest), ("marker.cross", cross),
    ("marker.board", board), ("marker.lamp", lamp), ("marker.chequer", chequer), ("marker.mat", mat), ("marker.chevron", chevron), ("marker.bend-left", |o| bend(o, -1.0)), ("marker.bend-right", |o| bend(o, 1.0)),
    ("marker.hoop", hoop), ("marker.dart", dart), ("marker.dash", dash), ("marker.emblem", emblem), ("marker.pin", pin), ("marker.gem", gem),
];
/// which of `FORMS`
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[repr(usize)]
pub enum Form { Post, Mast, Beam, Banner, Furl, Crest, Cross, Board, Lamp, Chequer, Mat, Chevron, BendLeft, BendRight, Hoop, Dart, Dash, Emblem, Pin, Gem }
/// the numbers of the shapes, and those of the letters a light board has
#[derive(Default)]
pub struct Forms { all: Vec<u32>, letters: HashMap<char, u32> }
impl Forms {
    pub fn of(&self, f: Form) -> u32 { self.all[f as usize] }
    pub fn at(&self, i: usize) -> u32 { self.all[i] }
    pub fn letter(&self, c: char) -> Option<u32> { self.letters.get(&c).copied() }
}
static OTHERS: Mutex<Vec<(String, Maker)>> = Mutex::new(vec![]);
/// Another maker for one of `FORMS`, by its name. All shapes are made once, so it has to be said before the first picture. False: there is no such marker.
pub fn instead(name: &str, maker: Maker) -> bool {
    let is = FORMS.iter().any(|f| f.0 == name);
    if is { OTHERS.lock().unwrap().push((name.into(), maker)) }
    is
}
pub fn shapes(s: &mut Shapes) -> Forms {
    let others = OTHERS.lock().unwrap();
    let all = FORMS.iter().map(|(name, own)| { let make = others.iter().rev().find(|o| o.0 == *name).map_or(*own, |o| o.1); let mut o = Shape::new(s); make(&mut o); o.done() }).collect();
    let letters = GLYPHS.iter().map(|(c, rows)| { let mut o = Shape::new(s); glyph(&mut o, *rows); (*c, o.done()) }).collect();
    Forms { all, letters }
}

fn metal(o: &mut Shape) { (o.finish, o.slot, o.mark) = ([105, 150, 0], 0, 0) }
fn matt(o: &mut Shape) { (o.finish, o.slot, o.mark) = ([215, 0, 0], 0, 0) }
/// it gives light, of the colour its place says
fn light(o: &mut Shape, slot: i8) { (o.finish, o.slot, o.mark) = ([110, 0, 255], slot, LIT) }
/// a flat piece with a thickness: its outline, against the clock as it is seen from +z, between two depths. Its outline may be hollow, so it is given as pieces that are not
fn slab(o: &mut Shape, pieces: &[Vec<P>], [back, front]: P, tint: S) {
    for p in pieces {
        let f: Vec<S> = p.iter().map(|q| [q[0], q[1], front]).collect();
        o.face(&f, tint);
        let b: Vec<S> = p.iter().rev().map(|q| [q[0], q[1], back]).collect();
        o.face(&b, tint);
        for i in 0..p.len() { let (a, b) = (p[i], p[(i + 1) % p.len()]); o.face(&[[a[0], a[1], back], [b[0], b[1], back], [b[0], b[1], front], [a[0], a[1], front]], tint) }
    }
}
/// a chevron that points up: half its width, how far its arms go down, how thick they are up and down, and where its point is
fn vee(half: f64, drop: f64, thick: f64, tip: P) -> [Vec<P>; 2] {
    let [x, y] = tip;
    [vec![[x, y], [x - half, y - drop], [x - half, y - drop - thick], [x, y - thick]], vec![[x, y], [x, y - thick], [x + half, y - drop - thick], [x + half, y - drop]]]
}
/// a post of truss with a foot that is weighted down, and a strip of light up the side one drives at
fn tower(o: &mut Shape, high: f64) {
    let h = TRUSS / 2.0 - 0.03;
    // the foot: a plate, two weights on it, and their straps
    metal(o);
    o.block([-0.75, 0.0, -0.75], [0.75, 0.05, 0.75], ALLOY);
    matt(o);
    for z in [-1.0, 1.0] { o.block([-0.68, 0.05, z * 0.49 - 0.2], [0.68, 0.5, z * 0.49 + 0.2], RUBBER); o.block([-0.69, 0.3, z * 0.49 - 0.21], [0.69, 0.38, z * 0.49 + 0.21], [0.85, 0.5, 0.02]) }
    metal(o);
    for (x, z) in [(-h, -h), (h, -h), (h, h), (-h, h)] { o.tube([x, 0.05, z], [x, high, z], [0.03, 0.03], 6, ALLOY) }
    let n = ((high - 0.1) / 0.72).round();
    let step = (high - 0.1) / n;
    for k in 0..n as i32 {
        let (a, b) = (0.05 + f64::from(k) * step, 0.05 + f64::from(k + 1) * step);
        let (a, b) = if k % 2 == 0 { (a, b) } else { (b, a) };
        for (p, q) in [([-h, h], [h, h]), ([h, h], [h, -h]), ([h, -h], [-h, -h]), ([-h, -h], [-h, h])] { o.tube([p[0], a, p[1]], [q[0], b, q[1]], [0.014, 0.014], 4, ALLOY) }
    }
    o.block([-h - 0.05, high - 0.04, -h - 0.05], [h + 0.05, high, h + 0.05], ALLOY);
    light(o, 1);
    o.block([-0.045, 0.7, h + 0.02], [0.045, high - 0.3, h + 0.07], CHALK);
}
/// a length of the beam, from 0 to `BEAM` along x, its middle at 0
fn beam(o: &mut Shape) {
    let h = TRUSS / 2.0 - 0.03;
    metal(o);
    let c = [[-h, -h], [h, -h], [h, h], [-h, h]];
    for [y, z] in c { o.tube([0.0, y, z], [BEAM, y, z], [0.03, 0.03], 6, ALLOY) }
    for k in 0..3 { for i in 0..4 {
        let (p, q, l) = (c[i], c[(i + 1) % 4], BEAM / 3.0);
        let (a, b) = if k % 2 == 0 { (p, q) } else { (q, p) };
        o.tube([f64::from(k) * l, a[0], a[1]], [f64::from(k + 1) * l, b[0], b[1]], [0.014, 0.014], 4, ALLOY)
    } }
}
/// A cloth that hangs from 0 downwards, `BANNER` large: two chevrons that point the way through on the side one drives at, and on the
/// other a bar across, as on a sign that says no entry. Colours of its places: 1 the cloth, 2 and 3 the lower and the upper chevron.
fn banner(o: &mut Shape) {
    let [w, high] = BANNER;
    const N: [i32; 2] = [6, 8];
    let from = o.len();
    // (every point moves with the cloth it is on: how much is how far down it hangs)
    let cut = |o: &mut Shape, y: P, x: &dyn Fn(f64, f64) -> P, z: f64, tint: S| for i in 0..N[0] { for k in 0..N[1] {
        let t = |k: i32| y[0] + (y[1] - y[0]) * f64::from(k) / f64::from(N[1]);
        let p = |i: i32, k: i32| { let [x, dy] = x(f64::from(i) / f64::from(N[0]), t(k)); [x, t(k) + dy, z] };
        let q = [p(i, k), p(i + 1, k), p(i + 1, k + 1), p(i, k + 1)];
        if z > 0.0 { o.face(&q, tint) } else { o.face(&[q[1], q[0], q[3], q[2]], tint) }
    } };
    (o.finish, o.slot, o.mark) = ([220, 0, 12], 1, CLOTH);
    let whole = |u: f64, _: f64| [(u - 0.5) * (w - 0.08), 0.0];
    cut(o, [-high, 0.0], &whole, 0.012, CHALK);
    (o.finish, o.slot) = ([220, 0, 0], 0);
    cut(o, [-high, 0.0], &whole, -0.012, [0.03, 0.034, 0.045]);
    o.finish = [200, 0, 200];
    let arm = |u: f64, _: f64| { let x = (u - 0.5) * (w - 0.7); [x, -x.abs() * 0.62] };
    for (slot, top) in [(2, -1.42), (3, -0.18)] { o.slot = slot; cut(o, [top - 0.72, top], &arm, 0.028, CHALK) }
    (o.slot, o.finish) = (0, [200, 0, 120]);
    cut(o, [-high * 0.5 - 0.36, -high * 0.5 + 0.36], &|u, _| [(u - 0.5) * (w - 0.9), 0.0], -0.028, [0.75, 0.1, 0.06]);
    for p in o.corners(from) { let down = (f64::from(-p.at[1]) / high).clamp(0.0, 1.0); p.tint[3] = ((1.0 - down * down) * 255.0) as u8 }
}
/// the same cloth when it is rolled up, a metre of it along x
fn furl(o: &mut Shape) {
    (o.finish, o.slot, o.mark) = ([220, 0, 0], 1, 0);
    o.tube([-0.5, 0.0, 0.0], [0.5, 0.0, 0.0], [0.13, 0.13], 10, CHALK);
    matt(o);
    for x in [-0.3, 0.3] { o.tube([x - 0.03, 0.0, 0.0], [x + 0.03, 0.0, 0.0], [0.142, 0.142], 10, RUBBER) }
}
/// the great chevron on top of the beam, which is what is seen of a gate from far off; its foot at 0; its light is place 4's, its rim's 1
fn crest(o: &mut Shape) {
    let v = vee(3.0, 1.75, 1.3, [0.0, 3.55]);
    light(o, 4);
    slab(o, &v, [0.02, 0.12], CHALK);
    // (from behind it is dark: it shows no way there)
    matt(o);
    slab(o, &vee(3.3, 1.92, 1.72, [0.0, 3.8]), [-0.1, 0.02], DARK);
    metal(o);
    for x in [-1.6, 1.6] { o.tube([x, -0.15, -0.04], [x, 1.3, -0.04], [0.035, 0.035], 6, ALLOY) }
}
/// a cross for a gate that was missed, its middle at 0
fn cross(o: &mut Shape) {
    for (half, [back, front], lit) in [([2.35, 0.52], [0.0, 0.08], false), ([2.2, 0.36], [0.08, 0.16], true)] {
        if lit { light(o, 1) } else { matt(o) }
        for turn in [0.7f64, -0.7] {
            let (s, c) = turn.sin_cos();
            let p = [[-half[0], -half[1]], [half[0], -half[1]], [half[0], half[1]], [-half[0], half[1]]].map(|[x, y]| [x * c - y * s, x * s + y * c]);
            slab(o, &[p.to_vec()], [back, front + if turn > 0.0 { 0.004 } else { 0.0 }], if lit { CHALK } else { CHALK })
        }
    }
}
/// the case of a light board, a metre wide to be drawn out, its middle at 0: a dark face in a rim
fn board(o: &mut Shape) {
    metal(o);
    o.block([-0.5, -0.95, -0.2], [0.5, 0.95, 0.1], [0.1, 0.105, 0.115]);
    (o.finish, o.slot, o.mark) = ([90, 0, 0], 0, 0);
    o.face(&[[-0.485, -0.84, 0.104], [0.485, -0.84, 0.104], [0.485, 0.84, 0.104], [-0.485, 0.84, 0.104]], [0.006, 0.007, 0.009]);
    light(o, 1);
    for y in [-0.92, 0.86] { o.block([-0.5, y, 0.1], [0.5, y + 0.06, 0.13], CHALK) }
}
/// one of the lamps that count, its middle at 0
fn lamp(o: &mut Shape) {
    matt(o);
    o.tube([0.0, 0.0, -0.16], [0.0, 0.0, 0.05], [0.36, 0.36], 16, DARK);
    o.tube([0.0, 0.0, 0.05], [0.0, 0.0, 0.2], [0.36, 0.38], 16, DARK);
    light(o, 1);
    o.tube([0.0, 0.0, 0.05], [0.0, 0.0, 0.215], [0.29, 0.27], 16, CHALK);
}
/// chequers on a board, a metre wide and high from 0 up, four by four
fn chequer(o: &mut Shape) {
    matt(o);
    o.block([-0.5, 0.0, -0.05], [0.5, 1.0, 0.0], DARK);
    o.finish = [200, 0, 40];
    for i in 0..4 { for k in 0..4 { if (i + k) % 2 == 0 { let (x, y) = (f64::from(i) / 4.0 - 0.5, f64::from(k) / 4.0); o.face(&[[x, y, 0.006], [x + 0.25, y, 0.006], [x + 0.25, y + 0.25, 0.006], [x, y + 0.25, 0.006]], CHALK) } } }
}
/// a quad that lies on the ground: its corners seen from above, against the clock
fn flat(o: &mut Shape, p: &[P], y: f64, tint: S) { let f: Vec<S> = p.iter().map(|q| [q[0], y, -q[1]]).collect(); o.face(&f, tint) }
/// chequers on the road, a metre each way to be drawn out, four by four; here and in all that lies, the second of a place is ahead
fn mat(o: &mut Shape) {
    (o.finish, o.slot, o.mark) = ([225, 0, 0], 0, 0);
    for i in 0..4 { for k in 0..4 { let (x, y) = (f64::from(i) / 4.0 - 0.5, f64::from(k) / 4.0 - 0.5); flat(o, &[[x, y], [x + 0.25, y], [x + 0.25, y + 0.25], [x, y + 0.25]], 0.0, if (i + k) % 2 == 0 { CHALK } else { [0.012; 3] }) } }
}
/// a chevron on the road, a metre each way to be drawn out, with a dark edge that holds it on pale ground
fn chevron(o: &mut Shape) {
    (o.finish, o.slot, o.mark) = ([225, 0, 0], 0, LIT);
    for p in vee(0.5, 0.5, 0.5, [0.0, 0.5]) { flat(o, &p, 0.0, [0.02; 3]) }
    (o.finish, o.slot, o.mark) = ([170, 0, 170], 1, LIT);
    for p in vee(0.46, 0.46, 0.4, [0.0, 0.45]) { flat(o, &p, 0.012, CHALK) }
}
/// a board on a bend, with an arrow head to the side the road goes to: `way` 1 right; sheeting that sends a headlamp back
fn bend(o: &mut Shape, way: f64) {
    metal(o);
    for x in [-0.32, 0.32] { o.tube([x, 0.0, -0.05], [x, 1.9, -0.05], [0.03, 0.03], 6, ALLOY) }
    matt(o);
    o.block([-0.62, 0.72, -0.03], [0.62, 1.96, 0.0], [0.1, 0.1, 0.105]);
    (o.finish, o.mark) = ([110, 0, 0], SHEETING);
    let face = |o: &mut Shape, p: &[P], z: f64, tint: S| { let mut f: Vec<S> = p.iter().map(|q| [q[0] * way, q[1], z]).collect(); if way < 0.0 { f.reverse() } o.face(&f, tint) };
    face(o, &[[-0.59, 0.75], [0.59, 0.75], [0.59, 1.93], [-0.59, 1.93]], 0.006, [0.9, 0.55, 0.01]);
    o.mark = 0;
    // (the head points along +x)
    let (m, tip, arm, thick) = (1.34, 0.4, 0.46, 0.4);
    face(o, &[[tip - thick, m], [tip - thick - arm, m - arm], [tip - arm, m - arm], [tip, m]], 0.012, [0.012; 3]);
    face(o, &[[tip - thick, m], [tip, m], [tip - arm, m + arm], [tip - thick - arm, m + arm]], 0.012, [0.012; 3]);
}
/// a hoop in the air a metre in radius, which one flies through along -z: a dark tube with light inside of it
fn hoop(o: &mut Shape) {
    const N: usize = 48;
    const M: usize = 8;
    for (r, thick, lit) in [(1.0, 0.035, false), (0.965, 0.018, true)] {
        if lit { light(o, 1) } else { metal(o) }
        o.tint = if lit { CHALK } else { [0.08, 0.085, 0.1] };
        let ids: Vec<u32> = (0..N * M).map(|i| {
            let ((s, c), (sj, cj)) = (((i / M) as f64 / N as f64 * std::f64::consts::TAU).sin_cos(), ((i % M) as f64 / M as f64 * std::f64::consts::TAU).sin_cos());
            o.point([c * (r + thick * cj), s * (r + thick * cj), thick * 1.6 * sj], [c * cj, s * cj, sj])
        }).collect();
        for i in 0..N { for j in 0..M { let at = |i: usize, j: usize| ids[i % N * M + j % M]; let q = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]; o.three([q[0], q[1], q[2]]); o.three([q[0], q[2], q[3]]) } }
    }
}
/// a dart that flies along -z, a metre long
fn dart(o: &mut Shape) {
    light(o, 1);
    let (nose, tail) = ([0.0, 0.0, -0.5], [0.0, 0.0, 0.2]);
    let c = [[0.45, -0.12, 0.5], [0.0, 0.3, 0.3], [-0.45, -0.12, 0.5], [0.0, 0.06, 0.4]];
    for i in 0..4 { let (a, b) = (c[i], c[(i + 1) % 4]); o.face(&[nose, b, a], CHALK); o.face(&[tail, a, b], CHALK) }
}
/// a piece of a ring on the ground, a metre long along x and wide, to be drawn out
fn dash(o: &mut Shape) {
    (o.finish, o.slot, o.mark) = ([170, 0, 200], 1, LIT);
    flat(o, &[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]], 0.0, CHALK);
}
/// where a race begins: a chequered flag on its staff, lying on the ground, about two metres each way
fn emblem(o: &mut Shape) {
    let wave = |x: f64| 0.09 * (x * 4.2).sin();
    let at = |i: i32, k: i32| { let x = -0.55 + f64::from(i) * 0.3; [x, 0.9 - f64::from(k) * 0.3 + wave(x)].map(|v| v / 2.0) };
    (o.finish, o.mark) = ([170, 0, 170], LIT);
    for i in 0..5 { for k in 0..4 {
        (o.slot, o.finish[2]) = if (i + k) % 2 == 0 { (1, 170) } else { (0, 0) };
        flat(o, &[at(i, k + 1), at(i + 1, k + 1), at(i + 1, k), at(i, k)], 0.0, DARK)
    } }
    (o.slot, o.finish[2]) = (1, 170);
    flat(o, &[[-0.35, -0.5], [-0.29, -0.5], [-0.29, 0.5], [-0.35, 0.5]], 0.0, CHALK);
}
/// what holds a pin's head up, and the ring at its foot
fn pin(o: &mut Shape) {
    matt(o);
    o.tube([0.0, 0.0, 0.0], [0.0, 0.1, 0.0], [0.34, 0.26], 16, DARK);
    metal(o);
    o.tube([0.0, 0.1, 0.0], [0.0, 2.35, 0.0], [0.045, 0.022], 8, ALLOY);
    light(o, 1);
    o.tube([0.0, 0.42, 0.0], [0.0, 0.52, 0.0], [0.06, 0.06], 8, CHALK);
}
/// a pin's head: cut like a stone, wide above and with a point below, that is at 0
fn gem(o: &mut Shape) {
    light(o, 1);
    o.finish = [40, 0, 130];
    const N: usize = 8;
    let ring = |r: f64, y: f64, by: f64| -> Vec<S> { (0..N).map(|i| { let (s, c) = ((i as f64 + by) / N as f64 * std::f64::consts::TAU).sin_cos(); [c * r, y, -s * r] }).collect() };
    let (low, mid, top) = (ring(0.24, 0.42, 0.5), ring(0.46, 0.86, 0.0), ring(0.27, 1.14, 0.5));
    for i in 0..N {
        let j = (i + 1) % N;
        o.face(&[[0.0; 3], low[j], low[i]], CHALK);
        o.face(&[low[i], mid[j], mid[i]], CHALK);
        o.face(&[low[i], low[j], mid[j]], CHALK);
        o.face(&[mid[i], mid[j], top[i]], CHALK);
        o.face(&[mid[j], top[j], top[i]], CHALK);
    }
    o.face(&top, CHALK);
}
/// a letter of lamps, five wide and seven high, `LETTER` from 0 to the right and up
fn glyph(o: &mut Shape, rows: [u8; 7]) {
    light(o, 1);
    let d = LETTER[1] / 7.0;
    for (k, row) in rows.iter().enumerate() { for i in 0..5 { if row >> (4 - i) & 1 == 1 {
        let (x, y, r) = ((f64::from(i) + 0.5) * d, (6.5 - k as f64) * d, d * 0.45);
        // (eight corners: round enough from where one reads it)
        let p: Vec<S> = (0..8).map(|n| { let (s, c) = ((f64::from(n) + 0.5) / 8.0 * std::f64::consts::TAU).sin_cos(); [x + c * r, y + s * r, 0.0] }).collect();
        o.face(&p, CHALK)
    } } }
}
/// all that START, FINISH, LAP, GO and the time to it are written with
const GLYPHS: &[(char, [u8; 7])] = &[
    ('0', [14, 17, 19, 21, 25, 17, 14]), ('1', [4, 12, 4, 4, 4, 4, 14]), ('2', [14, 17, 1, 2, 4, 8, 31]), ('3', [31, 2, 4, 2, 1, 17, 14]), ('4', [2, 6, 10, 18, 31, 2, 2]), ('5', [31, 16, 30, 1, 1, 17, 14]), ('6', [6, 8, 16, 30, 17, 17, 14]), ('7', [31, 1, 2, 4, 8, 8, 8]), ('8', [14, 17, 17, 14, 17, 17, 14]), ('9', [14, 17, 17, 15, 1, 2, 12]), ('/', [1, 1, 2, 4, 8, 16, 16]),
    ('A', [14, 17, 17, 31, 17, 17, 17]), ('F', [31, 16, 16, 30, 16, 16, 16]), ('G', [14, 17, 16, 23, 17, 17, 15]), ('H', [17, 17, 17, 31, 17, 17, 17]), ('I', [14, 4, 4, 4, 4, 4, 14]), ('L', [16, 16, 16, 16, 16, 16, 31]), ('N', [17, 17, 25, 21, 19, 17, 17]), ('O', [14, 17, 17, 17, 17, 17, 14]), ('P', [30, 17, 17, 30, 16, 16, 16]), ('R', [30, 17, 17, 30, 20, 18, 17]), ('S', [15, 16, 16, 14, 1, 1, 30]), ('T', [31, 4, 4, 4, 4, 4, 4]),
];

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_marker_is_made_and_is_small_enough() {
        let mut s = Shapes::default();
        let f = shapes(&mut s);
        assert_eq!(FORMS.len(), Form::Gem as usize + 1);
        assert_eq!((FORMS[Form::BendRight as usize].0, FORMS[Form::Hoop as usize].0), ("marker.bend-right", "marker.hoop"));
        for (i, (name, _)) in FORMS.iter().enumerate() {
            let (from, n, _) = s.parts[f.all[i] as usize];
            println!("{name}: {} triangles", n / 3);
            assert!(n > 0 && n / 3 < 1600, "{name}: {n}");
            for t in s.idx[from as usize..(from + n) as usize].chunks(3) {
                // no face is a line, and each looks the way its corners say
                let [a, b, c] = [t[0], t[1], t[2]].map(|i| s.corners[i as usize].at);
                let (u, v) = ([0, 1, 2].map(|i| b[i] - a[i]), [0, 1, 2].map(|i| c[i] - a[i]));
                let x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
                let p = s.corners[t[0] as usize].n;
                assert!((0..3).map(|i| x[i] * f32::from(p[i])).sum::<f32>() > 0.0, "{name}: {a:?} {b:?} {c:?}");
            }
        }
        for word in ["START", "FINISH", "LAP 1234567890/", "GO"] { for c in word.chars().filter(|c| *c != ' ') { assert!(f.letter(c).is_some(), "{c}") } }
        assert!(!instead("marker.nothing", gem));
    }
}
