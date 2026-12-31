//! The web game's own people, animals, bicycles, boats and aircraft: their shapes and how they move, as `tools/figures.mjs` wrote them down out of
//! `game/modes/figures.ts`; and the cars, which are made here (loft.rs). A figure is parts that hang on parts, and for each that moves, how it is turned at
//! sixteen places of a round: at a walk, at a run, in the air and in water. Between those it is on its way from one to the other.
use super::lorry::{self, Large};
use super::loft::{body, wheel, Part, Spec, COUPE, PICKUP, SEDAN, SUV, VAN};
use crate::props::Shape;
use piedmont_engine::{car::{Quat, V}, fight::Pose as Blow, modes::State, vehicles::{colour, CarDef, Library}};
use piedmont_render::{Point, Shapes, Thing};
use serde_json::Value;
use std::{collections::BTreeMap, sync::{Arc, OnceLock}};

type Pose = (Quat, V);
/// three rows
pub type M = [[f64; 4]; 3];
struct Node { up: Option<usize>, rest: Pose, size: V, mesh: Option<u32>, /** it goes when nobody is on it */ rider: bool, /** it goes up behind an aircraft: `State::gear` */ folds: bool, roll: f64, turn: Option<(usize, f64, f64)>, go: Vec<Pose>, run: Vec<Pose>, swim: Vec<Pose>, air: Option<Pose>, steer: Option<[Quat; 2]>, /** by `engine::fight::Pose` */ blow: Vec<Pose>, /** with the mouth at so many heights, from the ground to `Figure::reach` */ bite: Vec<Pose>, /** that comes on top of how it goes */ adds: bool, /** its share of a turn to a side, and of a mouthful, rad */ aside: f64, chew: f64, /** 1 and 2: the left arm and its forearm; 3 and 4: the right */ arm: u8 }
#[derive(Clone, Copy, PartialEq)]
enum By { Phase, Metres, Seconds }
pub struct Figure { by: By, /** m: how high the last of `Node::bite` is */ reach: f64, round: f64, slow: f64, fast: f64, pub tints: [[u8; 4]; 4], nodes: Vec<Node> }
/// how many metres off each of a car's shapes gives way to the next
const LEVELS: [(f64, f64); 5] = [(1.0, 9.0), (0.65, 22.0), (0.35, 60.0), (0.2, 150.0), (0.05, f64::INFINITY)];
/// the first of them that has its wheels in it
const STANDING: usize = 3;
/// m: half the length of what is still a car, if its file does not say what it looks like
pub const LONGEST: f64 = 2.9;
pub const SPECS: [&Spec; 5] = [&COUPE, &SEDAN, &SUV, &PICKUP, &VAN];
/// A vehicle that is written down as simple shapes (`model.parts` of its file): all but its wheels, the same with them,
/// and where those are, how large and how wide, and whether they steer, with the shapes of each from near by and from farther off.
pub struct Built { body: u32, still: u32, wheels: Vec<((V, f64, f64, bool), [u32; 2])> }
/// what a vehicle of the car model looks like: one of `SPECS`, shapes of its own, one of the figures, or a few blocks
#[derive(Clone, Copy)]
pub enum Body { Loft(usize), Built(&'static Built), Figure(&'static Figure), Blocks }
impl Body {
    pub fn of(d: &CarDef) -> Body {
        let (m, model) = (models(), &d.def["model"]);
        if let Some(f) = model["figure"].as_str().and_then(|f| m.figures.get(f)) { return Body::Figure(f) }
        if model["parts"].is_array() { return d.def["id"].as_str().and_then(|id| m.built.get(id)).map_or(Body::Blocks, Body::Built) }
        if let Some(i) = model["loft"].as_str().and_then(|l| ["coupe", "sedan", "suv", "pickup", "van"].iter().position(|n| *n == l)) { return Body::Loft(i) }
        let [l, _, h] = d.size;
        if l / 2.0 > LONGEST { Body::Blocks } else { Body::Loft(if h > 1.6 { 2 } else if h < 1.36 { 0 } else { 1 }) }
    }
}
/// Says of each corner how far up its car it is, for what the road throws at it (`mark` of shaders/dirt.wgsl); `lo`: how high the road is
fn risen(all: &mut [Point], lo: f64) {
    let high = all.iter().map(|p| f64::from(p.at[1])).fold(lo + 0.1, f64::max) - lo;
    for p in all { p.finish[3] = (100.0 + 155.0 * ((f64::from(p.at[1]) - lo) / high).clamp(0.0, 1.0)).round() as u8 }
}
/// a block of a file: where, how large, its colour if it has its own, and is it glass
pub(super) type Piece = (V, V, Option<[f32; 3]>, bool);
/// m: a number plate with its recess
const PLATE: V = [0.05, 0.2, 0.42];
/// Which part of a car (`PART` of car_look.wgsl, and ten) a block of something that rolls is: a thin red one at its tail and a thin
/// pale one at its nose are lamps, what is nearly black is trim, and all else is large and painted. `long`: how far it reaches; `hall`: it has a row of windows
fn made_of(at: V, size: V, own: Option<[f32; 3]>, glass: bool, long: f64, hall: bool) -> u8 {
    let Some([r, g, b]) = own else { return LARGE };
    let end = size[0] < 0.12 && size[1] < 0.5 && size[2] < 0.6 && at[0].abs() > long - 0.2;
    if glass { if hall { HALL } else { CAB } }
    else if end && at[0] < 0.0 && r > 3.0 * g.max(b) { TAIL }
    else if end && at[0] > 0.0 && r.min(g).min(b) > 0.5 { HEAD }
    else if hall && size[0] < 0.12 && at[0] > long - 0.2 && r > 4.0 * b { SIGN }
    else if r.max(g).max(b) < 0.06 { TRIM } else { LARGE }
}
/// a mirror on each side of whoever drives, on its arm: at the foremost pane, if that is a windscreen
fn mirrors(blocks: &[Piece], hall: bool) -> Vec<(V, V)> {
    let Some((mut at, size, ..)) = blocks.iter().copied().filter(|b| b.3 && b.1[0] < 0.1 && b.0[0] > 0.0).max_by(|a, b| a.0[0].total_cmp(&b.0[0])) else { return vec![] };
    // (a cab leans back from there)
    if !hall { at[0] -= 0.2 }
    let wide = blocks.iter().filter(|b| (b.0[0] - at[0]).abs() < b.1[0] / 2.0 + 0.3 && (b.0[1] - at[1]).abs() < b.1[1] / 2.0 + 0.5).map(|b| b.0[2].abs() + b.1[2] / 2.0).fold(size[2] / 2.0, f64::max);
    [-1.0, 1.0].iter().flat_map(|z| [([at[0] - 0.02, at[1] + 0.05, z * (wide + 0.13)], [0.09, 0.42, 0.19]), ([at[0] - 0.07, at[1] + 0.2, z * (wide + 0.02)], [0.04, 0.04, 0.12])]).collect()
}
impl Shape<'_> {
    /// A box between two corners whose edges are taken off, if it is thick enough to have some: no sheet of metal is bent to a line.
    /// Its corners look the way its faces do, so that an edge turns from one to the other. `free`: do its lower and its upper edge lie against nothing. It gives the first of its corners.
    fn block_round(&mut self, a: V, b: V, tint: V, free: [bool; 2]) -> usize {
        let least = [0, 1, 2].map(|i| b[i] - a[i]).into_iter().fold(f64::MAX, f64::min);
        let from = self.len();
        if least < 0.3 { self.block(a, b, tint); return from }
        self.tint = tint;
        let r = (least / 6.0).min(0.08);
        let (side, bit) = (|k: usize, i: usize| if k >> i & 1 == 1 { 1.0 } else { -1.0 }, |i: usize| 1usize << i);
        let place = |k: usize, f: usize| [0, 1, 2].map(|i| { let e = if side(k, i) > 0.0 { b[i] } else { a[i] }; if i == f { e } else { e - side(k, i) * if (i == 1 || f == 1) && !free[k >> 1 & 1] { 0.012 } else { r } } });
        // three points at each of the eight corners, one on each face that meets there
        let at: Vec<[u32; 3]> = (0..8).map(|k| [0, 1, 2].map(|f| {
            let p = place(k, f);
            let mut n = [0.0; 3]; n[f] = side(k, f);
            self.point(p, n)
        })).collect();
        let mut turned = |out: V, ids: &[(u32, V)]| {
            // (against the clock as it is seen, whichever corner it was made from)
            let (u, v) = ([0, 1, 2].map(|i| ids[1].1[i] - ids[0].1[i]), [0, 1, 2].map(|i| ids[2].1[i] - ids[0].1[i]));
            let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
            let right = (0..3).map(|i| n[i] * out[i]).sum::<f64>() > 0.0;
            for k in 1..ids.len() - 1 { let (p, q) = (ids[k].0, ids[k + 1].0); self.three(if right { [ids[0].0, p, q] } else { [ids[0].0, q, p] }) }
        };
        let one = |k: usize, f: usize| (at[k][f], place(k, f));
        for f in 0..3 {
            let (u, v) = (bit((f + 1) % 3), bit((f + 2) % 3));
            for s in [0, bit(f)] { let mut o = [0.0; 3]; o[f] = side(s, f); turned(o, &[one(s, f), one(s | u, f), one(s | u | v, f), one(s | v, f)]) }
            // the four edges that run along `f`
            let (g, h) = ((f + 1) % 3, (f + 2) % 3);
            for s in [0, u, v, u | v] { let mut o = [0.0; 3]; (o[g], o[h]) = (side(s, g), side(s, h)); turned(o, &[one(s, g), one(s | bit(f), g), one(s | bit(f), h), one(s, h)]) }
        }
        for k in 0..8 { turned([0, 1, 2].map(|i| side(k, i)), &[one(k, 0), one(k, 1), one(k, 2)]) }
        from
    }
    /// Says of the corners from there on where on their lamp or pane they are, instead of a colour: across (of a lamp from the middle of the car outwards), up, and how wide it is of four metres
    fn placed(&mut self, from: usize, at: V, size: V, lamp: bool) {
        let across = if size[0] < size[2] { 2 } else { 0 };
        for p in self.corners(from) {
            let u = (f64::from(p.at[across]) - at[across]) / size[across] * if lamp && at[across] < 0.0 { -1.0 } else { 1.0 } + 0.5;
            p.tint = root([u, (f64::from(p.at[1]) - at[1]) / size[1] + 0.5, if lamp { 0.0 } else { size[across] / 4.0 }]);
        }
    }
}
/// None: there is something in it that is not made here
fn built(s: &mut Shapes, parts: &[Value]) -> Option<Built> {
    let v3 = |v: &Value| Some([v[0].as_f64()?, v[1].as_f64()?, v[2].as_f64()?]);
    let (mut blocks, mut wheels) = (vec![], vec![]);
    for p in parts {
        let at = v3(&p["at"])?;
        match p["shape"].as_str()? {
            "block" if p["turn"].is_null() && p["does"].is_null() => blocks.push((at, v3(&p["size"])?, p["colour"].as_str().and_then(colour), p["glass"] == true)),
            "wheel" => wheels.push((at, p["radius"].as_f64()?, p["width"].as_f64()?, p["does"] == "steer-roll")),
            _ => return None,
        }
    }
    let lo = wheels.iter().map(|w| w.0[1] - w.1).reduce(f64::min).unwrap_or(0.0);
    // What rolls is made as a car is, of paint, panes, trim and lamps; a boat of blocks stays as it was.
    let rolls = !wheels.is_empty();
    let long = blocks.iter().map(|b| b.0[0].abs() + b.1[0] / 2.0).fold(0.0, f64::max);
    let hall = blocks.iter().filter(|b| b.3 && b.1[2] < 0.1).count() > 4;
    if rolls {
        for (at, size) in mirrors(&blocks, hall) { blocks.push((at, size, Some([0.012, 0.012, 0.013]), false)) }
        // a number plate at each end, as high as the lamps there
        let ends: Vec<(V, V)> = blocks.iter().filter(|b| b.0[2] > 0.0 && matches!(made_of(b.0, b.1, b.2, b.3, long, hall), HEAD | TAIL)).map(|b| ([b.0[0], b.0[1], 0.0], PLATE)).collect();
        for (at, size) in ends { blocks.push((at, size, Some([0.6; 3]), false)) }
    }
    let large = rolls.then(|| Large::of(&blocks, &wheels, hall, long));
    let boxes = |o: &mut Shape| for (i, (at, size, own, glass)) in blocks.iter().enumerate() {
        if large.as_ref().is_some_and(|l| l.takes(i)) { continue }
        let tint = own.map_or([1.0; 3], |c| c.map(f64::from));
        (o.slot, o.finish) = (i8::from(own.is_none()), if *glass { [18, 51, 0] } else if own.is_none() { [90, 40, 0] } else { [150, 20, 0] });
        let (a, b) = ([0, 1, 2].map(|i| at[i] - size[i] / 2.0), [0, 1, 2].map(|i| at[i] + size[i] / 2.0));
        if !rolls { o.block(a, b, tint); continue }
        o.mark = if *size == PLATE { Part::Plate as u8 + 11 } else { made_of(*at, *size, *own, *glass, long, hall) };
        // (where one lies on another the two are one body, and only a seam is seen)
        let meets = |y: f64, up: bool| blocks.iter().any(|(p, s, ..)| (p[1] + if up { -s[1] } else { s[1] } / 2.0 - y).abs() < 0.06 && s[1] < 1.6 && [0, 2].iter().all(|i| (p[*i] - at[*i]).abs() < (s[*i] + size[*i]) / 2.0 - 0.1));
        let from = o.block_round(a, b, tint, [!meets(a[1], false), !meets(b[1], true)]);
        if matches!(o.mark, HEAD | TAIL | HALL | CAB | SIGN) || *size == PLATE { o.placed(from, *at, *size, matches!(o.mark, HEAD | TAIL)) }
    };
    let from = s.corners.len();
    let mut o = Shape::new(s);
    boxes(&mut o);
    if let Some(l) = &large { l.draw(&mut o, LARGE, true) }
    let body = o.done();
    if !rolls { risen(&mut s.corners[from..], lo) }
    let (first, start) = (s.corners.len() as u32, s.idx.len() as u32);
    let mut o = Shape::new(s);
    boxes(&mut o);
    if let Some(l) = &large { l.draw(&mut o, LARGE, false) }
    for (at, r, wide, steers) in &wheels { lorry::wheel(&mut o, *at, at[2].signum(), (*r, *wide, *steers), 10, false) }
    drop(o);
    if !rolls { risen(&mut s.corners[first as usize..], lo) }
    let still = s.end(first, start);
    // (a wheel's metres are its own radius)
    let wheels = wheels.into_iter().map(|w| (w, [(28, true), (14, false)].map(|(n, fine)| { let mut o = Shape::new(s); lorry::wheel(&mut o, [0.0; 3], w.0[2].signum(), (1.0, w.2 / w.1, w.3), n, fine); o.done() }))).collect();
    Some(Built { body, still, wheels })
}
pub struct Models { pub figures: BTreeMap<String, Figure>, /** by its kind and how near it is */ cars: [[u32; 5]; 5], wheels: [u32; 3], /** by the id of the vehicle */ built: BTreeMap<String, Built>, pub kit: crate::props::Kit }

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
                up: (n(&o["up"]) >= 0.0).then(|| n(&o["up"]) as usize), rest: (v4(&o["q"]), v3(&o["p"])), size: if o["s"].is_array() { v3(&o["s"]) } else { [1.0; 3] }, mesh: o["mesh"].as_f64().map(|m| m as u32), rider: o["rider"] == true, folds: o["folds"] == true, roll: n(&o["roll"]),
                turn: o["turn"].is_array().then(|| (n(&o["turn"][0]) as usize, n(&o["turn"][1]), n(&o["turn"][2]))), go: list("go"), run: list("run"), swim: list("swim"), air: o["air"].is_array().then(|| both(&o["air"])), steer: o["steer"].is_array().then(|| [v4(&o["steer"][0]), v4(&o["steer"][1])]), blow: list("blow"), bite: list("bite"), adds: o["adds"] == true, aside: n(&o["aside"]), chew: n(&o["chew"]), arm: n(&o["arm"]) as u8,
            }
        }).collect();
        let by = match f["by"].as_str() { Some("phase") => By::Phase, Some("metres") => By::Metres, _ => By::Seconds };
        (f["name"].as_str().unwrap_or("").to_string(), Figure { by, reach: n(&f["reach"]), round: n(&f["round"]), slow: n(&f["slow"]), fast: n(&f["fast"]), tints: [0, 1, 2, 3].map(|i| root(v3(&f["tints"][i]))), nodes })
    }).collect();
    // cars: the paint is the first of the places for a colour of one's own
    let wheel_of = |s: &mut Shapes, at: V, r: f64, wide: f64, detail: f64| { let (v, idx) = wheel(r, wide, detail); let base = s.corners.len() as u32; s.corners.extend(v.iter().map(|(p, n, c)| point([p[0] + at[0], p[1] + at[1], p[2] + at[2]], *n, 0, *c, [0.55, 0.2, 0.0], if c[0] > 0.2 { RIM } else { RUBBER }))); s.idx.extend(idx.iter().map(|i| base + i)) };
    let cars = SPECS.map(|spec| LEVELS.map(|(detail, _)| {
        let b = body(spec, detail);
        let (base, start) = (s.corners.len() as u32, s.idx.len() as u32);
        let mut seen: BTreeMap<(usize, u8), u32> = BTreeMap::new();
        // a lamp's and a plate's corners say where on it they are, and not a colour
        let field = |part: Part| {
            let across = |v: &usize| if part == Part::Plate { b.at[*v][2] } else { b.at[*v][2].abs() };
            let (mut lo, mut hi) = ([9.0f64; 2], [-9.0f64; 2]);
            for (_, f) in b.faces.iter().filter(|f| f.0 == part) { for v in f { for (i, x) in [across(v), b.at[*v][1]].into_iter().enumerate() { (lo[i], hi[i]) = (lo[i].min(x), hi[i].max(x)) } } }
            move |p: V| [((if part == Part::Plate { p[2] } else { p[2].abs() }) - lo[0]) / (hi[0] - lo[0]).max(1e-6), (p[1] - lo[1]) / (hi[1] - lo[1]).max(1e-6), 0.0]
        };
        let (head, tail, plate) = (field(Part::Head), field(Part::Tail), field(Part::Plate));
        for (part, face) in &b.faces { for v in face {
            let next = s.corners.len() as u32;
            let i = *seen.entry((*v, *part as u8)).or_insert(next);
            if i == next { let (slot, tint, finish) = look(*part); let tint = match part { Part::Head => head(b.at[*v]), Part::Tail => tail(b.at[*v]), Part::Plate => plate(b.at[*v]), _ => tint }; s.corners.push(point(b.at[*v], b.n[*v], slot, tint, finish, *part as u8 + 11)) }
            s.idx.push(i);
        } }
        if detail <= LEVELS[STANDING].0 { for x in spec.axles { for z in [-1.0, 1.0] { wheel_of(&mut s, [x, spec.wheel, z * (spec.wide - 0.15)], spec.wheel, 0.23, detail) } } }
        s.end(base, start)
    }));
    let wheels = [0, 1, 2].map(|i| { let (base, start) = (s.corners.len() as u32, s.idx.len() as u32); wheel_of(&mut s, [0.0; 3], 1.0, 0.23, LEVELS[i].0); s.end(base, start) });
    let kit = crate::props::shapes(&mut s);
    let built = Library::default().drawn().filter_map(|(id, parts)| Some((id.to_string(), built(&mut s, parts)?))).collect();
    (Models { figures, cars, wheels, built, kit }, Arc::new(s))
}
/// `part`: which of a car it is, for `car_look` (car_look.wgsl): eleven more than its `Part`, and these two
pub(super) const PAINT: u8 = Part::Paint as u8 + 11;
pub(super) const RUBBER: u8 = 17;
pub(super) const RIM: u8 = 18;
pub(super) const TRIM: u8 = Part::Trim as u8 + 11;
const HEAD: u8 = Part::Head as u8 + 11;
const TAIL: u8 = Part::Tail as u8 + 11;
/// a pane of a lorry's cab, one of a bus, which has a hall behind it, and paint on something large
pub(super) const CAB: u8 = 19;
pub(super) const HALL: u8 = 20;
const LARGE: u8 = 21;
/// where a bus says where it goes
const SIGN: u8 = 22;
/// every triangle of a box with its edges taken off looks outwards, and it is as large as was said
#[test]
fn a_box_without_sharp_edges_is_closed_and_as_large() {
    let mut s = Shapes::default();
    let mut o = Shape::new(&mut s);
    o.block_round([-1.0, 0.0, -0.5], [1.0, 1.0, 0.5], [1.0; 3], [true; 2]);
    drop(o);
    assert_eq!(s.idx.len(), 44 * 3);
    let p = |i: u32| s.corners[i as usize].at.map(f64::from);
    let mut volume = 0.0;
    for t in s.idx.chunks(3) {
        let ([a, b, c], mid) = ([p(t[0]), p(t[1]), p(t[2])], [0.0, 0.5, 0.0]);
        let (a, b, c) = ([0, 1, 2].map(|i| a[i] - mid[i]), [0, 1, 2].map(|i| b[i] - mid[i]), [0, 1, 2].map(|i| c[i] - mid[i]));
        let v = a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
        assert!(v > 0.0, "{t:?} looks inwards");
        volume += v / 6.0;
    }
    assert!(volume > 1.93 && volume < 2.0, "{volume}");
}
fn point(at: V, n: V, slot: i8, tint: V, finish: V, part: u8) -> Point { let b = |v: f64| (v * 255.0).round() as u8; Point { at: at.map(|v| v as f32), n: [(n[0] * 127.0) as i8, (n[1] * 127.0) as i8, (n[2] * 127.0) as i8, slot], tint: root(tint), finish: [b(finish[0]), b(finish[1]), b(finish[2]), part] } }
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
/// A part of an animal that has its mouth somewhere (`reach` in animals.ts), from how it would be without that.
fn bitten(f: &Figure, n: &Node, p: Pose, s: &State, flies: bool) -> Pose {
    let m = &s.mouth;
    // (a hawk in the air only nods)
    if flies && !s.grounded { return if n.aside > 0.9 { (times(p.0, about(2, -0.5 * m.k)), p.1) } else { p } }
    let x = (m.y / f.reach).clamp(0.0, 1.0) * (n.bite.len() - 1) as f64;
    let i = (x as usize).min(n.bite.len() - 2);
    let (q, at) = mix(n.bite[i], n.bite[i + 1], x - i as f64);
    if n.adds { return (times(p.0, blend([0.0, 0.0, 0.0, 1.0], q, m.k)), p.1) }
    mix(p, (times(about(1, -m.yaw * n.aside), times(q, about(2, m.chew * n.chew))), at), m.k)
}
/// The turn of an arm that hangs along -y of `up`, laid along a way in the world with its thumb up (`Person.point`).
fn pointed(up: &M, way: V) -> Quat {
    let axis = |i: usize| { let v = [up[0][i], up[1][i], up[2][i]]; let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt().max(1e-9); v.map(|c| c / l) };
    let dot = |a: V, b: V| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    let off = |v: V| { let k = dot(v, way); [0, 1, 2].map(|i| v[i] - way[i] * k) };
    let mut x = off(axis(1));
    if dot(x, x) < 1e-4 { x = off([1.0, 0.0, 0.0]) }
    let l = dot(x, x).sqrt().max(1e-9);
    let (x, y) = (x.map(|v| v / l), way.map(|v| -v));
    let z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    let into = |v: V| [dot(axis(0), v), dot(axis(1), v), dot(axis(2), v)];
    piedmont_engine::arms::basis(into(x), into(y), into(z))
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
        if let (Some(b), false) = (s.blow, n.blow.is_empty()) { p = mix(p, mix(n.blow[b.a as usize], n.blow[b.b as usize], b.k), b.on) }
        if s.mouth.k > 0.0 && !n.bite.is_empty() { p = bitten(f, n, p, s, flies) }
        let hand = s.grip.what.filter(|_| n.arm == if s.grip.left { 2 } else { 4 });
        if s.grip.k > 0.0 && n.arm > 0 && (n.arm < 3) == s.grip.left { p.0 = blend(p.0, if hand.is_some() { [0.0, 0.0, 0.0, 1.0] } else { pointed(n.up.map_or(base, |u| &all[u].0), s.grip.way) }, s.grip.k) }
        if n.roll != 0.0 { p.0 = times(p.0, about(2, (n.roll * s.phase).rem_euclid(std::f64::consts::TAU))) }
        if let Some((k, idle, busy)) = n.turn { p.0 = times(p.0, about(k, (if s.grounded && s.effort < 0.05 { if aboard { idle } else { 0.0 } } else { busy } * time).rem_euclid(std::f64::consts::TAU))) }
        let own = matrix(p, if n.folds { [n.size[0], n.size[1] * s.gear.max(0.01), n.size[2]] } else { n.size });
        let (up, shown) = n.up.map_or((base, true), |u| (&all[u].0, all[u].1));
        let (m, shown) = (on(up, &own), shown && (aboard || !n.rider) && (!n.folds || s.gear > 0.0));
        if let (Some(k), true) = (n.mesh, shown) { out.push(thing(k, &m, tints.unwrap_or(f.tints))) }
        if let (Some(h), true) = (hand, shown) { out.push(thing(models().kit.arms[crate::arms::HELD + h as usize], &m, [[128, 128, 128, 255]; 4])) }
        all.push((m, shown));
    }
}
pub fn times(a: Quat, b: Quat) -> Quat { let ([x, y, z, w], [i, j, k, r]) = (a, b); [w * i + x * r + y * k - z * j, w * j - x * k + y * r + z * i, w * k + x * j - y * i + z * r, w * r - x * i - y * j - z * k] }

/// how a car goes: its paint, with a number of its own in the fourth, by which it is kept and which its plate says, the radius of its wheels, how they are steered and how far they have turned; and whether somebody is on it, if it is a motorcycle
#[derive(Clone, Copy)]
pub struct Look { pub paint: [u8; 4], pub radius: f64, pub steer: f64, pub spin: f64, pub speed: f64, pub aboard: bool, /** `says` */ pub says: u8, /** where it was pressed in: `World::dents` */ pub dents: [u8; 8] }
/// What the lamps of a car say, as car_look.wgsl reads it: it brakes, its left or its right indicator is bright just now (-1, 1), and it goes back.
pub fn says(brakes: bool, turns: i32, back: bool) -> u8 { u8::from(brakes) | match turns { -1 => 2, 1 => 4, _ => 0 } | u8::from(back) << 3 }
/// A car: `half` its length, height and width; `off`: how far the eye is. What is only blocks is not drawn here.
pub fn car(out: &mut Vec<Thing>, m: &Models, what: Body, (at, q): (V, Quat), half: V, k: Look, off: f64) {
    let ([l, h, w], paint) = (half, k.paint);
    // (its lamps are lit while somebody drives it)
    // (the last three places have no colour of their own on a car: dent.wgsl reads them. `l`, `h`: half its length and its height, as its shape has them)
    let tints = |l: f64, h: f64| { let b = |v: f64| (v * 50.0).round().clamp(0.0, 255.0) as u8; let d = k.dents; [paint, [if k.aboard { 255 } else { 0 }, k.says, b(l), b(h)], [d[0], d[1], d[2], d[3]], [d[4], d[5], d[6], d[7]]] };
    let level = LEVELS.iter().position(|v| off < v.1).unwrap_or(4);
    let own = matrix((q, at), [1.0; 3]);
    let turned = |steers: bool| times(about(1, if steers { -k.steer } else { 0.0 }), about(2, -k.spin.rem_euclid(std::f64::consts::TAU)));
    match what {
        Body::Blocks => {}
        Body::Figure(f) => {
            let s = State { speed: k.speed, phase: k.spin * k.radius, steer: k.steer, grounded: true, ..State::new(at, 0.0) };
            figure(out, f, &s, &own, 0.0, k.aboard, None);
        }
        Body::Built(b) => {
            let tints = tints(l, 2.0 * h);
            out.push(thing(if level < STANDING { b.body } else { b.still }, &own, tints));
            if off < 90.0 { out.push(thing(piedmont_render::DARK, &matrix((q, at), [l / 2.4, 1.0, w / 0.95]), tints)) }
            if level < STANDING { for ((at, r, _, steers), shapes) in &b.wheels { out.push(thing(shapes[usize::from(level > 1)], &on(&own, &matrix((turned(*steers), *at), [*r; 3])), tints)) } }
        }
        Body::Loft(kind) => {
            let s = SPECS[kind];
            let size = [l / s.long, 2.0 * h / s.top, w / s.wide];
            let whole = matrix((q, at), size);
            let tints = tints(s.long, s.top);
            out.push(thing(m.cars[kind][level], &whole, tints));
            if off < 90.0 { out.push(thing(piedmont_render::DARK, &whole, tints)) }
            if level < STANDING { for (i, x) in s.axles.iter().enumerate() { for z in [-1.0, 1.0] { out.push(thing(m.wheels[level], &on(&own, &matrix((turned(i == 0), [x * size[0], k.radius, z * (s.wide - 0.15) * size[2]]), [k.radius, k.radius, 1.0])), tints)) } } }
        }
    }
}
/// every vehicle of the traffic has a body, on the ground, as long and as high as its file says
#[test]
fn whatever_drives_here_is_drawn_in_its_size() {
    for (d, _) in Library::default().traffic() {
        let (what, mut out) = (Body::of(&d), vec![]);
        let half = [d.size[0] / 2.0, d.size[2] / 2.0, d.size[1] / 2.0];
        let k = Look { paint: [255; 4], radius: d.spec.wheel_radius, steer: 0.0, spin: 0.0, speed: 0.0, aboard: true, says: 0, dents: [0; 8] };
        for off in [15.0, 100.0] {
            out.clear();
            car(&mut out, models(), what, ([0.0; 3], [0.0, 0.0, 0.0, 1.0]), half, k, off);
            let (mut lo, mut hi) = ([9f32; 3], [-9f32; 3]);
            for t in out.iter().filter(|t| t.shape != piedmont_render::DARK) { let (first, n, _) = shapes().parts[t.shape as usize]; for i in first..first + n { let p = shapes().corners[shapes().idx[i as usize] as usize].at; for a in 0..3 { let v = t.m[a][0] * p[0] + t.m[a][1] * p[1] + t.m[a][2] * p[2] + t.m[a][3]; lo[a] = lo[a].min(v); hi[a] = hi[a].max(v) } } }
            let bike = matches!(what, Body::Figure(_));
            assert!(lo[1].abs() < 0.06 && (bike || (hi[1] - d.size[2] as f32).abs() < 0.12), "{} {off}: {lo:?} {hi:?}", d.id);
            assert!(((hi[0] - lo[0]) - d.size[0] as f32).abs() < 0.25 && hi[2] - lo[2] < d.size[1] as f32 + 0.35, "{} {off}: {lo:?} {hi:?}", d.id);
        }
    }
}
/// the foremost of an animal, how low that and the lowest on its midline are, where no foot is but a muzzle may be, and to which side it looks
#[cfg(test)]
fn muzzle(name: &str, y: Option<f64>, yaw: f64, speed: f64, phase: f64) -> [f64; 5] {
    let (f, mut out) = (&models().figures[name], vec![]);
    let mut s = State { grounded: true, speed, phase, effort: 0.35, ..State::new([0.0; 3], 0.0) };
    if let Some(y) = y { s.mouth = piedmont_engine::modes::Mouthing { k: 1.0, y, yaw, chew: 0.0 } }
    figure(&mut out, f, &s, &matrix(([0.0, 0.0, 0.0, 1.0], [0.0; 3]), [1.0; 3]), 0.0, false, None);
    let all: Vec<V> = out.iter().flat_map(|t| { let (first, n, _) = shapes().parts[t.shape as usize]; (first..first + n).map(|i| { let p = shapes().corners[shapes().idx[i as usize] as usize].at; [0, 1, 2].map(|a| f64::from(t.m[a][0] * p[0] + t.m[a][1] * p[1] + t.m[a][2] * p[2] + t.m[a][3])) }).collect::<Vec<_>>() }).collect();
    let front = all.iter().map(|p| p[0]).fold(f64::MIN, f64::max);
    let mid = 0.03 * Library::default().row(name).unwrap().body.height;
    let nose: Vec<&V> = all.iter().filter(|p| p[0] > front * 0.88).collect();
    let least = |v: &mut dyn Iterator<Item = f64>| v.fold(f64::MAX, f64::min);
    [front, least(&mut nose.iter().map(|p| p[1])), least(&mut all.iter().filter(|p| p[2].abs() < mid).map(|p| p[1])), least(&mut all.iter().map(|p| p[1])), nose.iter().map(|p| p[2]).sum::<f64>() / nose.len() as f64]
}
#[test]
fn the_head_of_every_animal_goes_to_the_ground_and_to_what_it_bites() {
    let l = Library::default();
    for name in ["horse", "deer", "fox", "bird"] {
        let tall = l.row(name).unwrap().body.height;
        let ([_, up, clear, ..], [_, _, mid, low, _]) = (muzzle(name, None, 0.0, 0.0, 0.0), muzzle(name, Some(0.0), 0.0, 0.0, 0.0));
        assert!(up > tall * 0.25 && clear > tall * 0.2 && mid < tall * 0.06 && low > -tall * 0.05, "{name}: {up} {clear} {mid} {low} of {tall}");
    }
    for name in ["horse", "deer"] {
        let nose = |y: f64, yaw: f64| muzzle(name, Some(y), yaw, 0.0, 0.0);
        assert!(nose(1.1, 0.0)[1] > nose(0.5, 0.0)[1] + 0.35, "{name}");
        assert!(nose(1.0, 0.8)[4] > 0.1 && nose(1.0, -0.8)[4] < -0.1, "{name}");
        // as it walks its feet go on, and stay out of the ground
        for k in 0..8 { let low = muzzle(name, Some(1.0), 0.0, 1.0, f64::from(k) / 8.0)[3]; assert!(low > -0.08, "{name} {k} {low}") }
    }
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
    // whoever strikes has an arm or a leg out in front, and home again when it is over
    (s.speed, s.effort, s.phase) = (0.0, 0.0, 0.0);
    let ahead = |s: &State| { let mut out = vec![]; figure(&mut out, person, s, &matrix(([0.0, 0.0, 0.0, 1.0], [0.0; 3]), [1.0; 3]), 0.3, true, None); out.iter().flat_map(|t| { let (first, n, _) = shapes().parts[t.shape as usize]; (first..first + n).map(|i| { let p = shapes().corners[shapes().idx[i as usize] as usize].at; t.m[0][0] * p[0] + t.m[0][1] * p[1] + t.m[0][2] * p[2] + t.m[0][3] }) }).fold(-9f32, f32::max) };
    let rest = ahead(&s);
    for (back, out) in [(Blow::JabBack, Blow::Jab), (Blow::CrossBack, Blow::Cross), (Blow::KickBack, Blow::Kick), (Blow::SmashBack, Blow::Smash)] {
        let mut at = |k: f64, on: f64| { s.blow = Some(piedmont_engine::modes::Blow { a: back, b: out, k, on }); ahead(&s) };
        let (drawn, thrown, over) = (at(0.0, 1.0), at(1.0, 1.0), at(1.0, 0.0));
        assert!(thrown > drawn + 0.15 && thrown > rest + 0.3 && (over - rest).abs() < 1e-3, "{out:?} {rest} {drawn} {thrown} {over}");
    }
}
#[test]
fn the_wheels_of_a_jet_go_up_behind_it() {
    let f = &models().figures["jet"];
    let seen = |gear: f64| {
        let mut out = vec![];
        figure(&mut out, f, &State { gear, speed: 100.0, grounded: gear == 1.0, ..State::new([0.0; 3], 0.0) }, &matrix(([0.0, 0.0, 0.0, 1.0], [0.0; 3]), [1.0; 3]), 0.0, true, None);
        let lo = out.iter().flat_map(|t| { let (first, n, _) = shapes().parts[t.shape as usize]; (first..first + n).map(|i| { let p = shapes().corners[shapes().idx[i as usize] as usize].at; t.m[1][0] * p[0] + t.m[1][1] * p[1] + t.m[1][2] * p[2] + t.m[1][3] }) }).fold(9f32, f32::min);
        (out.len(), lo)
    };
    let (down, half, up) = (seen(1.0), seen(0.5), seen(0.0));
    assert!(down.1.abs() < 0.1 && half.1 > 0.5 && up.1 > 1.0 && up.0 < down.0 && half.0 == down.0, "{down:?} {half:?} {up:?}");
}
