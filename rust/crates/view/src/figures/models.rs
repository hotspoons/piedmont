//! The web game's own people, animals, bicycles, boats and aircraft: their shapes and how they move, as `tools/figures.mjs` wrote them down out of
//! `game/modes/figures.ts`; and the cars, which are made here (loft.rs). A figure is parts that hang on parts, and for each that moves, how it is turned at
//! sixteen places of a round: at a walk, at a run, in the air and in water. Between those it is on its way from one to the other.
use super::loft::{body, wheel, Part, Spec, COUPE, SEDAN, SUV};
use piedmont_engine::{car::{Quat, V}, fight::Pose as Blow, modes::State};
use piedmont_render::{Point, Shapes, Thing};
use serde_json::Value;
use std::{collections::BTreeMap, sync::{Arc, OnceLock}};

type Pose = (Quat, V);
/// three rows
pub type M = [[f64; 4]; 3];
struct Node { up: Option<usize>, rest: Pose, size: V, mesh: Option<u32>, /** it goes when nobody is on it */ rider: bool, roll: f64, turn: Option<(usize, f64, f64)>, go: Vec<Pose>, run: Vec<Pose>, swim: Vec<Pose>, air: Option<Pose>, steer: Option<[Quat; 2]>, /** by `engine::fight::Pose` */ blow: Vec<Pose> }
#[derive(Clone, Copy, PartialEq)]
enum By { Phase, Metres, Seconds }
pub struct Figure { by: By, round: f64, slow: f64, fast: f64, pub tints: [[u8; 4]; 4], nodes: Vec<Node> }
/// how many metres off each of a car's shapes gives way to the next
const LEVELS: [(f64, f64); 5] = [(1.0, 9.0), (0.65, 22.0), (0.35, 60.0), (0.2, 150.0), (0.05, f64::INFINITY)];
/// the first of them that has its wheels in it
const STANDING: usize = 3;
/// m: half the length of what is still a car
pub const LONGEST: f64 = 2.9;
pub const SPECS: [&Spec; 3] = [&COUPE, &SEDAN, &SUV];
pub struct Models { pub figures: BTreeMap<String, Figure>, /** by its kind and how near it is */ cars: [[u32; 5]; 3], wheels: [u32; 3], pub kit: crate::props::Kit }

static BOTH: OnceLock<(Models, Arc<Shapes>)> = OnceLock::new();
pub fn models() -> &'static Models { &both().0 }
pub fn shapes() -> &'static Arc<Shapes> { &both().1 }
fn both() -> &'static (Models, Arc<Shapes>) { BOTH.get_or_init(read) }

pub fn root(c: V) -> [u8; 4] { let b = |v: f64| (v.clamp(0.0, 1.0).sqrt() * 255.0).round() as u8; [b(c[0]), b(c[1]), b(c[2]), 255] }
fn read() -> (Models, Arc<Shapes>) {
    let file: &[u8] = include_bytes!("figures.bin");
    let long = u32::from_le_bytes(file[..4].try_into().unwrap()) as usize;
    let (d, data) = (serde_json::from_slice::<Value>(&file[4..4 + long]).expect("figures.bin"), &file[4 + long..]);
    let n = |v: &Value| v.as_f64().unwrap_or(0.0);
    let v3 = |v: &Value| [0, 1, 2].map(|i| n(&v[i]));
    let v4 = |v: &Value| [0, 1, 2, 3].map(|i| n(&v[i]));
    let both = |v: &Value| (v4(v), [4, 5, 6].map(|i| n(&v[i])));
    let mut s = Shapes::default();
    let all = n(&d["corners"]) as usize;
    let word = |o: usize| i16::from_le_bytes([data[o], data[o + 1]]);
    for m in d["meshes"].as_array().into_iter().flatten() {
        let [first, count, from, many] = [0, 1, 2, 3].map(|i| n(&m[i]) as usize);
        let (w, finish) = (n(&m[4]) as f32 / 32767.0, [n(&m[5]) as u8, n(&m[6]) as u8, n(&m[7]) as u8, 0]);
        let (base, start) = (s.corners.len() as u32, s.idx.len() as u32);
        s.corners.extend((first..first + count).map(|i| {
            let o = i * 14;
            Point { at: [0, 2, 4].map(|k| f32::from(word(o + k)) * w), n: [data[o + 6] as i8, data[o + 7] as i8, data[o + 8] as i8, data[o + 12] as i8], tint: [data[o + 9], data[o + 10], data[o + 11], 255], finish }
        }));
        s.idx.extend((from..from + many).map(|i| base + u32::from(word(all * 14 + i * 2) as u16)));
        s.end(base, start);
    }
    let figures = d["figures"].as_array().into_iter().flatten().map(|f| {
        let nodes = f["nodes"].as_array().into_iter().flatten().map(|o| {
            let list = |k: &str| o[k].as_array().into_iter().flatten().map(both).collect::<Vec<_>>();
            Node {
                up: (n(&o["up"]) >= 0.0).then(|| n(&o["up"]) as usize), rest: (v4(&o["q"]), v3(&o["p"])), size: if o["s"].is_array() { v3(&o["s"]) } else { [1.0; 3] }, mesh: o["mesh"].as_f64().map(|m| m as u32), rider: o["rider"] == true, roll: n(&o["roll"]),
                turn: o["turn"].is_array().then(|| (n(&o["turn"][0]) as usize, n(&o["turn"][1]), n(&o["turn"][2]))), go: list("go"), run: list("run"), swim: list("swim"), air: o["air"].is_array().then(|| both(&o["air"])), steer: o["steer"].is_array().then(|| [v4(&o["steer"][0]), v4(&o["steer"][1])]), blow: list("blow"),
            }
        }).collect();
        let by = match f["by"].as_str() { Some("phase") => By::Phase, Some("metres") => By::Metres, _ => By::Seconds };
        (f["name"].as_str().unwrap_or("").to_string(), Figure { by, round: n(&f["round"]), slow: n(&f["slow"]), fast: n(&f["fast"]), tints: [0, 1, 2, 3].map(|i| root(v3(&f["tints"][i]))), nodes })
    }).collect();
    // cars: the paint is the first of the places for a colour of one's own
    let wheel_of = |s: &mut Shapes, at: V, r: f64, detail: f64| { let (v, idx) = wheel(r, 0.23, detail); let base = s.corners.len() as u32; s.corners.extend(v.iter().map(|(p, n, c)| point([p[0] + at[0], p[1] + at[1], p[2] + at[2]], *n, 0, *c, [0.55, 0.2, 0.0]))); s.idx.extend(idx.iter().map(|i| base + i)) };
    let cars = SPECS.map(|spec| LEVELS.map(|(detail, _)| {
        let b = body(spec, detail);
        let (base, start) = (s.corners.len() as u32, s.idx.len() as u32);
        let mut seen: BTreeMap<(usize, u8), u32> = BTreeMap::new();
        for (part, face) in &b.faces { for v in face {
            let next = s.corners.len() as u32;
            let i = *seen.entry((*v, *part as u8)).or_insert(next);
            if i == next { let (slot, tint, finish) = look(*part); s.corners.push(point(b.at[*v], b.n[*v], slot, tint, finish)) }
            s.idx.push(i);
        } }
        if detail <= LEVELS[STANDING].0 { for x in spec.axles { for z in [-1.0, 1.0] { wheel_of(&mut s, [x, spec.wheel, z * (spec.wide - 0.15)], spec.wheel, detail) } } }
        s.end(base, start)
    }));
    let wheels = [0, 1, 2].map(|i| { let (base, start) = (s.corners.len() as u32, s.idx.len() as u32); wheel_of(&mut s, [0.0; 3], 1.0, LEVELS[i].0); s.end(base, start) });
    let kit = crate::props::shapes(&mut s);
    (Models { figures, cars, wheels, kit }, Arc::new(s))
}
fn point(at: V, n: V, slot: i8, tint: V, finish: V) -> Point { let b = |v: f64| (v * 255.0).round() as u8; Point { at: at.map(|v| v as f32), n: [(n[0] * 127.0) as i8, (n[1] * 127.0) as i8, (n[2] * 127.0) as i8, slot], tint: root(tint), finish: [b(finish[0]), b(finish[1]), b(finish[2]), 0] } }
/// a place for paint or not, its colour as light, and how rough, how much of a metal and how much of a lamp it is: `PART` of world/parkedcars.ts
fn look(p: Part) -> (i8, V, V) {
    match p {
        Part::Paint => (1, [1.0; 3], [0.3, 0.3, 0.0]),
        Part::Glass => (0, [0.012, 0.016, 0.02], [0.07, 0.2, 0.0]),
        Part::Trim => (0, [0.012, 0.012, 0.013], [0.85, 0.0, 0.0]),
        Part::Head => (0, [0.62, 0.65, 0.68], [0.12, 0.3, 0.5]),
        Part::Tail => (0, [0.3, 0.012, 0.012], [0.2, 0.0, 0.5]),
        Part::Plate => (0, [0.6, 0.62, 0.6], [0.6, 0.0, 0.0]),
    }
}

/* ---- turning --------------------------------------------------------------------------------- */

fn blend(a: Quat, b: Quat, t: f64) -> Quat {
    let s = if (0..4).map(|i| a[i] * b[i]).sum::<f64>() < 0.0 { -1.0 } else { 1.0 };
    let q = [0, 1, 2, 3].map(|i| a[i] + (b[i] * s - a[i]) * t);
    let l = q.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-12);
    q.map(|v| v / l)
}
fn mix(a: Pose, b: Pose, t: f64) -> Pose { (blend(a.0, b.0, t), [0, 1, 2].map(|i| a.1[i] + (b.1[i] - a.1[i]) * t)) }
/// at a place of the round, 0 to 1
fn round(f: &[Pose], c: f64, or: Pose) -> Pose { if f.is_empty() { return or } let x = c.rem_euclid(1.0) * f.len() as f64; let i = x as usize % f.len(); mix(f[i], f[(i + 1) % f.len()], x.fract()) }
pub fn about(axis: usize, a: f64) -> Quat { let mut q = [0.0, 0.0, 0.0, (a / 2.0).cos()]; q[axis] = (a / 2.0).sin(); q }
pub fn matrix((q, p): Pose, s: V) -> M {
    let [x, y, z, w] = q;
    let r = [[1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y - z * w), 2.0 * (x * z + y * w)], [2.0 * (x * y + z * w), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z - x * w)], [2.0 * (x * z - y * w), 2.0 * (y * z + x * w), 1.0 - 2.0 * (x * x + y * y)]];
    [0, 1, 2].map(|i| [r[i][0] * s[0], r[i][1] * s[1], r[i][2] * s[2], p[i]])
}
pub fn on(a: &M, b: &M) -> M { [0, 1, 2].map(|i| [0, 1, 2, 3].map(|k| a[i][0] * b[0][k] + a[i][1] * b[1][k] + a[i][2] * b[2][k] + if k == 3 { a[i][3] } else { 0.0 })) }
fn thing(shape: u32, m: &M, tint: [[u8; 4]; 4]) -> Thing { Thing { shape, m: m.map(|r| r.map(|v| v as f32)), tint } }

/// A person somebody has hit, from one pose to the next. `base` as in `figure`.
pub fn struck(out: &mut Vec<Thing>, f: &Figure, (a, b, k): (Blow, Blow, f64), base: &M, tints: [[u8; 4]; 4]) {
    let mut all: Vec<M> = Vec::with_capacity(f.nodes.len());
    for n in &f.nodes {
        let p = if n.blow.is_empty() { n.rest } else { mix(n.blow[a as usize], n.blow[b as usize], k) };
        let m = on(n.up.map_or(base, |u| &all[u]), &matrix(p, n.size));
        if let Some(k) = n.mesh { out.push(thing(k, &m, tints)) }
        all.push(m);
    }
}
/// One of them as it stands at a moment. `base`: where, how it is turned and how large; `time`: s, for what turns by itself; `tints`: somebody's own shirt, trousers, skin and hair.
pub fn figure(out: &mut Vec<Thing>, f: &Figure, s: &State, base: &M, time: f64, aboard: bool, tints: Option<[[u8; 4]; 4]>) {
    let speed = s.speed.abs();
    let flies = f.nodes.iter().any(|n| n.turn.is_some()) || !s.grounded && f.by == By::Phase && f.slow > 8.0;
    let (go, run) = ((speed / (0.7 * f.slow)).min(1.0), ((speed - f.slow) / (f.fast - f.slow)).clamp(0.0, 1.0));
    // (what flaps does so on the spot as well)
    let go = if flies && !s.grounded { 1.0 } else { go };
    let c = match f.by { By::Phase | By::Metres => s.phase / f.round, By::Seconds => time / f.round };
    let mut all: Vec<(M, bool)> = Vec::with_capacity(f.nodes.len());
    for n in &f.nodes {
        let mut p = mix(n.rest, mix(round(&n.go, c, n.rest), round(&n.run, c, n.rest), run), go);
        if s.wet && !n.swim.is_empty() { p = round(&n.swim, time / 1.75, n.rest) }
        else if let (Some(a), false, false) = (n.air, s.grounded, flies || s.wet) { p = a }
        if let Some(q) = &n.steer { p.0 = times(p.0, blend([0.0, 0.0, 0.0, 1.0], q[usize::from(s.steer > 0.0)], (s.steer.abs() / 0.5).min(1.4))) }
        if n.roll != 0.0 { p.0 = times(p.0, about(2, (n.roll * s.phase).rem_euclid(std::f64::consts::TAU))) }
        if let Some((k, idle, busy)) = n.turn { p.0 = times(p.0, about(k, (if s.grounded && s.effort < 0.05 { if aboard { idle } else { 0.0 } } else { busy } * time).rem_euclid(std::f64::consts::TAU))) }
        let own = matrix(p, n.size);
        let (up, shown) = n.up.map_or((base, true), |u| (&all[u].0, all[u].1));
        let (m, shown) = (on(up, &own), shown && (aboard || !n.rider));
        if let (Some(k), true) = (n.mesh, shown) { out.push(thing(k, &m, tints.unwrap_or(f.tints))) }
        all.push((m, shown));
    }
}
pub fn times(a: Quat, b: Quat) -> Quat { let ([x, y, z, w], [i, j, k, r]) = (a, b); [w * i + x * r + y * k - z * j, w * j - x * k + y * r + z * i, w * k + x * j - y * i + z * r, w * r - x * i - y * j - z * k] }

/// A car: `half` its length, height and width; `off`: how far the eye is. One that is too long for these is not drawn.
#[allow(clippy::too_many_arguments)]
pub fn car(out: &mut Vec<Thing>, m: &Models, (at, q): (V, Quat), half: V, paint: [u8; 4], radius: f64, steer: f64, spin: f64, off: f64) {
    let [l, h, w] = half;
    if l > LONGEST { return }
    let kind = if h > 0.8 { 2 } else if h < 0.68 { 0 } else { 1 };
    let (s, level) = (SPECS[kind], LEVELS.iter().position(|v| off < v.1).unwrap_or(4));
    let size = [l / s.long, 2.0 * h / s.top, w / s.wide];
    let (own, whole) = (matrix((q, at), [1.0; 3]), matrix((q, at), size));
    let tints = [paint; 4];
    out.push(thing(m.cars[kind][level], &whole, tints));
    if off < 90.0 { out.push(thing(piedmont_render::DARK, &whole, tints)) }
    if level < STANDING { for (i, x) in s.axles.iter().enumerate() { for z in [-1.0, 1.0] {
        let turned = times(about(1, if i == 0 { -steer } else { 0.0 }), about(2, -spin.rem_euclid(std::f64::consts::TAU)));
        out.push(thing(m.wheels[level], &on(&own, &matrix((turned, [x * size[0], radius, z * (s.wide - 0.15) * size[2]]), [radius, radius, 1.0])), tints));
    } } }
}
#[test]
fn everything_reads_and_stands_on_its_feet() {
    let m = models();
    assert_eq!(m.figures.len(), 23);
    let stands = |f: &Figure, s: &State| {
        let mut out = vec![];
        figure(&mut out, f, s, &matrix(([0.0, 0.0, 0.0, 1.0], [0.0; 3]), [1.0; 3]), 0.3, true, None);
        let (mut lo, mut hi) = (9f32, -9f32);
        for t in &out { let (first, n, _) = shapes().parts[t.shape as usize]; for i in first..first + n { let p = shapes().corners[shapes().idx[i as usize] as usize].at; let y = t.m[1][0] * p[0] + t.m[1][1] * p[1] + t.m[1][2] * p[2] + t.m[1][3]; lo = lo.min(y); hi = hi.max(y) } }
        (lo, hi)
    };
    let mut s = State::new([0.0; 3], 0.0);
    s.grounded = true;
    for (name, f) in &m.figures { let (lo, hi) = stands(f, &s); assert!(lo > -0.75 && lo < 0.8 && hi > 0.2 && hi < 5.0, "{name} {lo} {hi}") }
    // somebody who was hit lies flat, and is on a knee before they stand
    let person = &m.figures["person"];
    let tall = |a: Blow, over: f64| {
        let mut out = vec![];
        struck(&mut out, person, (a, a, 0.0), &matrix((about(2, over), [0.0, 0.15 * over.sin().abs(), 0.0]), [1.0; 3]), person.tints);
        let (mut lo, mut hi) = (9f32, -9f32);
        for t in &out { let (first, n, _) = shapes().parts[t.shape as usize]; for i in first..first + n { let p = shapes().corners[shapes().idx[i as usize] as usize].at; let y = t.m[1][0] * p[0] + t.m[1][1] * p[1] + t.m[1][2] * p[2] + t.m[1][3]; lo = lo.min(y); hi = hi.max(y) } }
        (lo, hi)
    };
    for side in [-1.0, 1.0] { let (lo, hi) = tall(Blow::Lie, side * std::f64::consts::FRAC_PI_2); assert!(lo > -0.15 && hi < 0.75, "{lo} {hi}") }
    let ((_, stands_), (_, kneels)) = (tall(Blow::Stance, 0.0), tall(Blow::Kneel, 0.0));
    assert!(stands_ > 1.6 && kneels < 1.4 && kneels > 0.8, "{stands_} {kneels}");
    // somebody who walks keeps a foot on the ground, all the way round
    (s.speed, s.effort) = (1.5, 0.35);
    for k in 0..40 { s.phase = f64::from(k) / 40.0; let (lo, hi) = stands(&m.figures["person"], &s); assert!(lo > -0.06 && lo < 0.09 && hi > 1.7 && hi < 1.85, "{k} {lo} {hi}") }
}
