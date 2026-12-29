//! Which parts of a model are its wheels (`rig/findwheels.ts`).
//!
//! Names are asked first and shapes second, and each says how sure it is. A wheel is something round whose axle lies across
//! the vehicle, that stands on the same ground as the others, with another like it on the other side or in the middle of a
//! bicycle. A steering wheel faces the driver, a spare lies flat or hangs on the back or off the ground, and neither passes.
//! Which way is up is not taken from the file: every way of standing it up is tried and the one in which most things make
//! sense is kept, with the file's own way ahead of the rest. When it does not know, it says so in `doubts`, and it never
//! makes up a wheel to have four.
use crate::{fused::fused, round::*, shape::*, split::{fitted, share, Cut, Cylinder}, words::{end, speaks, words, Kind}, Pace};
use std::collections::{BTreeSet, HashMap};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Layout { Car, Truck, Atv, Trike, Motorcycle, Bicycle }
impl Layout { pub fn name(self) -> &'static str { ["car", "truck", "atv", "trike", "motorcycle", "bicycle"][self as usize] } }
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Side { Left, Middle, Right }
/// `turns`: the nodes that turn; `still`: those that only go up and down and steer with it; `cut`: it has to be cut out of a
/// mesh that holds more than this wheel; `axle`: from the front; `sure`: 0 to 1, and why; `room`: free height over the tyre
/// under the bodywork, m; none where nothing is over it
#[derive(Clone, Debug)]
pub struct Wheel { pub is: Cylinder, pub turns: Vec<usize>, pub still: Vec<usize>, pub cut: Option<Cut>, pub axle: usize, pub side: Side, pub sure: f64, pub why: String, pub room: Option<f64> }
/// `sure`: 0 to 1, the least sure of what it all rests on; `size`: length, width and height, m; `clearance`: the gap under
/// the body; `seat`: the top of the body a little behind the middle, where a rider would sit; `ahead`: how far the middle of
/// the body is in front of the middle of its axles; `bars`: nodes that turn with the bars; `leave`: nodes that are no part of
/// it; `notes`: what was worked out, and `doubts`: what somebody should look at; `passed`: round things that are no road
/// wheels, and why not
#[derive(Clone, Debug, Default)]
pub struct Found { pub wheels: Vec<Wheel>, pub sure: f64, pub layout: Option<Layout>, pub fit: Fit, pub size: V, pub clearance: f64, pub seat: Option<V>, pub ahead: f64, pub bars: Vec<usize>, pub leave: Vec<usize>, pub notes: Vec<String>, pub doubts: Vec<String>, pub passed: Vec<(String, String)> }
/// what somebody has said already: how long it really is, m, which way it stands and how it is turned, degrees
#[derive(Clone, Copy, Debug, Default)]
pub struct Told { pub length: Option<f64>, pub up: Option<Up>, pub turn: Option<f64> }

struct Stance { frame: Frame, ground: f64, wheels: Vec<Round>, score: f64, sure: Vec<f64>, mid: f64, bounds: (V, V), under: Option<usize> }
fn r2(n: f64) -> f64 { (n * 100.0).round() / 100.0 }
fn most(v: impl Iterator<Item = f64>) -> f64 { v.fold(f64::NEG_INFINITY, f64::max) }
fn least(v: impl Iterator<Item = f64>) -> f64 { v.fold(f64::INFINITY, f64::min) }
/// the box of some pieces in a frame: it lies along the model's own axes, so the two ends of a box are ends of it again
fn box_in(f: &Frame, pieces: &[Piece], used: impl Fn(usize) -> bool) -> (V, V) { let mut b = NOWHERE; for (i, p) in pieces.iter().enumerate() { if used(i) { grow(&mut b, f.of(p.min)); grow(&mut b, f.of(p.max)) } } b }

struct Seen<'a> { r: &'a Round, p: V, low: f64 }
fn twin(a: &Seen, b: &Seen) -> bool {
    let (r, w) = (a.r.radius.max(b.r.radius), a.r.width.max(b.r.width));
    (a.p[0] - b.p[0]).abs() < r * 0.35 && (a.p[1] - b.p[1]).abs() < r * 0.2 && (a.r.radius - b.r.radius).abs() < r * 0.14 && (a.p[2] - b.p[2]).abs() > w * 0.9
}
/// the best set of wheels when the model stands and lies this way
fn wheels_in(frame: Frame, rounds: &[&Round], (lo, hi): (V, V)) -> Option<Stance> {
    let (long, wide, centre) = (hi[0] - lo[0], hi[2] - lo[2], (lo[2] + hi[2]) / 2.0);
    if !(long > 0.0) { return None }
    let able: Vec<Seen> = rounds.iter().filter(|r| dot(r.axis, frame.right).abs() > 0.84 && dot(r.axis, frame.up).abs() < 0.35 && r.radius * 2.0 < long * 0.62 && r.radius * 2.0 > long * 0.03).map(|r| Seen { r, p: frame.of(r.at), low: dot(frame.up, r.at) - depth(r, frame.up) }).collect();
    let mut best: Option<Stance> = None;
    for base in able.iter().take(400) {
        let ground = base.low;
        // the thing cannot reach far below its wheels
        if ground - lo[1] > base.r.radius * 0.35 + (hi[1] - lo[1]) * 0.02 { continue }
        let on: Vec<&Seen> = able.iter().filter(|x| (x.low - ground).abs() < base.r.radius.max(x.r.radius) * 0.22 && x.r.radius > base.r.radius * 0.45 && x.r.radius < base.r.radius * 2.2).collect();
        // where the middle is: between those that match, which a mirror or a load on one side does not move
        let mut near: Vec<f64> = on.iter().enumerate().flat_map(|(i, a)| on[i + 1..].iter().filter(|b| twin(a, b)).map(|b| (a.p[2] + b.p[2]) / 2.0)).filter(|m| (m - centre).abs() < wide * 0.12).collect();
        near.sort_by(f64::total_cmp);
        let mid = near.get(near.len() / 2).copied().unwrap_or(centre);
        let mut kept: Vec<(&Seen, f64)> = vec![];
        for x in &on {
            let other = on.iter().any(|y| !std::ptr::eq(*y, *x) && twin(x, y) && ((x.p[2] + y.p[2]) / 2.0 - mid).abs() < (wide * 0.06).max(x.r.radius * 0.2));
            let middle = (x.p[2] - mid).abs() < (wide * 0.09).max(x.r.width * 0.45);
            if !other && !middle && !x.r.named { continue }
            let part = x.r.radius * 2.0 / long;
            let sure = 0.15 + 0.3 * ((x.r.round - 0.8) / 0.16).clamp(0.0, 1.0) + 0.15 + if other { 0.2 } else if middle { 0.15 } else { 0.0 } + if part > 0.06 && part < 0.55 { 0.1 } else { 0.0 } + if x.r.named { 0.2 } else { 0.0 };
            kept.push((x, sure.min(0.98)))
        }
        // two in one place: the bigger is the wheel
        let wheels: Vec<&(&Seen, f64)> = kept.iter().filter(|(a, _)| !kept.iter().any(|(b, _)| b.r.radius > a.r.radius && (b.p[0] - a.p[0]).hypot(b.p[1] - a.p[1]) < b.r.radius * 0.7 && (b.p[2] - a.p[2]).abs() < b.r.width)).collect();
        if wheels.len() < 2 { continue }
        let span = most(wheels.iter().map(|w| w.0.p[0])) - least(wheels.iter().map(|w| w.0.p[0]));
        // two wheels side by side carry nothing by themselves
        let score = wheels.iter().map(|w| w.1 * (0.4 + 0.6 * (w.0.r.radius / (long * 0.07)).min(1.0))).sum::<f64>() * if span > base.r.radius * 1.6 { 1.0 } else { 0.25 };
        if best.as_ref().is_none_or(|b| score > b.score + 1e-9) { best = Some(Stance { frame, ground: least(wheels.iter().map(|w| w.0.low)), wheels: wheels.iter().map(|w| w.0.r.clone()).collect(), sure: wheels.iter().map(|w| w.1).collect(), score, mid, bounds: (lo, hi), under: None }) }
    }
    best
}
/// what the file's own way of standing is worth against a better-looking one, in wheels
fn way(u: Up) -> f64 { match u { Up::Y => 0.5, Up::Z => 0.25, Up::Zn => 0.1, Up::X | Up::Xn => 0.05, Up::Yn => 0.0 } }
fn name_of(t: &Tree, node: usize) -> &str { let mut n = Some(node); while let Some(i) = n { if !t.nodes[i].name.is_empty() { return &t.nodes[i].name } n = t.nodes[i].parent } &t.nodes[node].name_in_file }
/// one of the wheels on its way to be one
struct Got { r: Round, p: V, sure: f64, side: Side, axle: usize }

/// `pieces`: of the tree, in the model's own space (`shape::pieces`)
pub async fn find(t: &Tree, pieces: &[Piece], told: &Told, pace: &Pace) -> Found {
    let (mut used, mut o) = (counted(t, pieces), Found::default());
    let nothing = |o: Found, why: &str| Found { doubts: vec![why.into()], fit: Fit { up: told.up.unwrap_or(Up::Y), turn: told.turn.unwrap_or(0.0), ..Fit::default() }, ..o };
    let mut b = NOWHERE;
    for (p, _) in pieces.iter().zip(&used).filter(|p| *p.1) { grow(&mut b, p.min); grow(&mut b, p.max) }
    let whole = len(sub(b.1, b.0));
    if pieces.is_empty() || !(whole > 0.0 && whole.is_finite()) { return nothing(o, "There are no triangles in this model.") }
    let rounds = together(round_things(t, pieces, |i| used[i], whole, pace).await);
    // what a name rules out is ruled out: a spare that stands like a road wheel, an arch
    let mut free: Vec<&Round> = vec![];
    for r in &rounds { if said_up(t, r.node).kind == Some(Kind::Not) && !r.named { o.passed.push((name_of(t, r.node).into(), "its name says it is something else".into())) } else { free.push(r) } }

    let (mut best, mut value): (Option<Stance>, f64) = (None, f64::NEG_INFINITY);
    let nodes: BTreeSet<usize> = pieces.iter().map(|p| p.node).collect();
    for up in UPS.into_iter().filter(|u| told.up.is_none_or(|s| s == *u)) {
        let u = up.axis();
        for side in [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]] {
            if dot(side, u).abs() > 0.5 { continue }
            let across = Frame::new(cross(u, side), u);
            let mut set = wheels_in(across, &free, box_in(&across, pieces, |i| used[i]));
            // it may have been put on something: a cloth, a plate. That is wider than it and flat, and it is left out
            if set.is_none() && free.len() > 1 { for n in nodes.iter().take(200) {
                let (b, rest) = (box_in(&across, pieces, |i| used[i] && pieces[i].node == *n), box_in(&across, pieces, |i| used[i] && pieces[i].node != *n));
                pace.did(pieces.len()).await;
                let wide = |q: &(V, V)| (q.1[0] - q.0[0]) * (q.1[2] - q.0[2]);
                if !(wide(&b) > wide(&rest) * 1.2) || b.1[1] > rest.0[1] + (rest.1[1] - rest.0[1]) * 0.4 || b.0[1] > rest.0[1] { continue }
                let some: Vec<&Round> = free.iter().filter(|r| r.node != *n).copied().collect();
                set = wheels_in(across, &some, rest);
                if let Some(s) = &mut set { s.under = Some(*n); break }
            } }
            pace.did(pieces.len() + free.len() * 40).await;
            if let Some(s) = set { if s.score + way(up) > value { value = s.score + way(up); best = Some(s) } }
        }
    }
    if let Some(n) = best.as_ref().and_then(|b| b.under) {
        for (u, p) in used.iter_mut().zip(pieces) { if p.node == n { *u = false } }
        o.notes.push(format!("It stands on something that is no part of it ({}). That is left out.", name_of(t, n)));
    }
    let by_shape = best.is_none();
    let best = match best {
        Some(b) => b,
        // no part of it is round: it may be one skin all over, as a model made from a picture is
        None => {
            let Some(f) = fused(pieces, &used, told.up, pace).await else { return nothing(o, if rounds.is_empty() { "No wheels were found: nothing in it is round and low with its axle across." } else { "Some parts are round, but they do not stand like wheels: nothing here looks like a vehicle on wheels." }) };
            o.doubts.push("The wheels are one skin with the body. They were found by their outline alone, so look closely at each.".into());
            Stance { bounds: box_in(&f.frame, pieces, |i| used[i]), frame: f.frame, ground: f.ground, wheels: f.wheels, score: f.score, sure: f.sure, mid: f.mid, under: None }
        }
    };

    /* ---- which end is the front ---- */
    let mut frame = best.frame;
    if let Some(turn) = told.turn {
        let f = Fit { up: told.up.unwrap_or(standing(&frame).0), turn, ..Fit::default() };
        if along(&f.matrix(), frame.fwd)[0] < 0.0 { frame = frame.turned() }
    } else {
        let (votes, why) = nose(t, pieces, &used, &best, pace).await;
        if votes < 0.0 { frame = frame.turned() }
        o.notes.push(format!("The front is where {why}."));
        if votes.abs() < 1.0 { o.doubts.push("Which end is the front is a guess. Turn it round if it is the wrong one.".into()) }
    }
    let (up, turn) = standing(&frame);
    if up != Up::Y { o.notes.push(format!("The model lies on its side in the file (its own {} is up); it is stood up.", up.name())) }
    let (min, max) = box_in(&frame, pieces, |i| used[i]);

    /* ---- axles, from the front ---- */
    let mut list: Vec<Got> = best.wheels.iter().zip(&best.sure).map(|(r, s)| Got { p: frame.of(r.at), r: r.clone(), sure: *s, side: Side::Middle, axle: 0 }).collect();
    list.sort_by(|a, b| b.p[0].total_cmp(&a.p[0]));
    for i in 1..list.len() { let (a, b) = (&list[i - 1], &list[i]); let n = a.axle + usize::from(a.p[0] - b.p[0] > b.r.radius.max(a.r.radius) * 0.5); list[i].axle = n }
    let middle = if dot(frame.right, best.frame.right) < 0.0 { -best.mid } else { best.mid };
    for w in &mut list { w.side = if (w.p[2] - middle).abs() < ((max[2] - min[2]) * 0.1).max(w.r.width * 0.45) { Side::Middle } else if w.p[2] < middle { Side::Left } else { Side::Right } }
    // the two or three tyres of one end of an axle stand on it as one
    let mut got: Vec<Got> = vec![];
    for w in list {
        let Some(g) = got.iter_mut().find(|g| g.axle == w.axle && g.side == w.side && w.side != Side::Middle) else { got.push(w); continue };
        let (a, b) = ((g.p[2] - g.r.width / 2.0).min(w.p[2] - w.r.width / 2.0), (g.p[2] + g.r.width / 2.0).max(w.p[2] + w.r.width / 2.0));
        (g.r.width, g.r.radius, g.p[2], g.sure) = (b - a, g.r.radius.max(w.r.radius), (a + b) / 2.0, g.sure.min(w.sure));
        g.r.pieces.extend(w.r.pieces);
        o.notes.push("Tyres side by side on one end of an axle are taken as one wheel.".into())
    }

    /* ---- how big it is ---- */
    let size = [max[0] - min[0], max[2] - min[2], max[1] - best.ground];
    let kind = layout_of(&got.iter().map(|w| Stand { axle: w.axle, side: w.side, x: w.p[0], radius: w.r.radius, width: w.r.width }).collect::<Vec<_>>(), size);
    let (k, why, guess) = scale_of(kind.1, most(got.iter().map(|w| w.r.radius)), size[0], told.length);
    if let Some(w) = why { if guess { o.doubts.push(w) } else { o.notes.push(w) } }
    let axles = got.iter().map(|w| w.axle).max().unwrap_or(0) + 1;
    let xs: Vec<f64> = (0..axles).filter_map(|a| { let own: Vec<f64> = got.iter().filter(|w| w.axle == a).map(|w| w.p[0]).collect(); (!own.is_empty()).then(|| own.iter().sum::<f64>() / own.len() as f64) }).collect();
    let at = [(most(xs.iter().copied()) + least(xs.iter().copied())) / 2.0 * k, best.ground * k, middle * k].map(|v| (v * 1e4).round() / 1e4 + 0.0);
    o.fit = Fit { up, turn, scale: k, middle: at };
    o.size = size.map(|v| r2(v * k));
    o.layout = layout_of(&got.iter().map(|w| Stand { axle: w.axle, side: w.side, x: w.p[0] * k, radius: w.r.radius * k, width: w.r.width * k }).collect::<Vec<_>>(), o.size).0;

    let wheels: Vec<Wheel> = got.iter().enumerate().map(|(i, w)| {
        let mut s = vec![];
        if w.r.named { s.push(format!("its name says so ({})", name_of(t, w.r.node))) }
        if by_shape { s.push("a round outline low on the side".into()) } else if w.r.round > 0.9 { s.push("it is round".into()) }
        s.push("it stands on the ground".into());
        s.push(if w.side == Side::Middle { "it is in the middle" } else if got.iter().enumerate().any(|(j, x)| i != j && x.axle == w.axle && x.side != w.side) { "there is one like it on the other side" } else { "nothing like it is on the other side" }.into());
        // the axle as the file has it, where a person would see that it is not straight across
        let a = frame.of(w.r.axis);
        let axis = (a[2].abs() <= 0.9999).then(|| a.map(|v| v * if a[2] < 0.0 { -1.0 } else { 1.0 }));
        Wheel { is: Cylinder { at: [0, 1, 2].map(|c| w.p[c] * k - at[c]), radius: w.r.radius * k, width: (w.r.width * k).max(w.r.radius * k * 0.04), axis }, turns: vec![], still: vec![], cut: None, axle: w.axle, side: w.side, sure: r2(w.sure), why: s.join(", "), room: None }
    }).collect();
    let d = dress(t, pieces, &used, &o.fit.matrix(), wheels, if by_shape { Cut::Faces } else { Cut::Parts }, pace).await;
    (o.wheels, o.clearance, o.seat) = (d.wheels, d.clearance, d.seat);

    /* ---- what was round and is no wheel, and what is odd ---- */
    let mine: BTreeSet<usize> = got.iter().flat_map(|w| w.r.pieces.iter().copied()).collect();
    for r in &free {
        if r.radius < best.wheels[0].radius * 0.45 || r.pieces.iter().any(|i| mine.contains(i)) { continue }
        let p = frame.of(r.at);
        let why = if dot(r.axis, frame.right).abs() <= 0.84 { "its axle does not lie across the vehicle: a steering wheel or a spare" } else if p[1] - r.radius > best.ground + r.radius * 0.2 { "it does not stand on the ground: a spare" } else { "nothing matches it on the other side" };
        o.passed.push((name_of(t, r.node).into(), why.into()))
    }
    if o.layout.is_none() { o.doubts.push(kind.2.into()) }
    for w in &o.wheels { if w.side != Side::Middle && !o.wheels.iter().any(|x| x.axle == w.axle && x.side != w.side && x.side != Side::Middle) { o.doubts.push(format!("The {} wheel of axle {} has none opposite it. One may be missing.", if w.side == Side::Left { "left" } else { "right" }, w.axle + 1)) } }
    if o.wheels.iter().any(|w| w.cut == Some(Cut::Parts)) { o.notes.push("Some wheels share a mesh with other things. They are cut out where they are used; the file stays as it is.".into()) }
    o.sure = r2(least(o.wheels.iter().map(|w| w.sure)).min(if o.layout.is_some() { 1.0 } else { 0.3 }));
    if o.sure < 0.6 && !by_shape { o.doubts.push("Some of these may not be wheels. Look at each before you drive it.".into()) }
    o.ahead = r2((min[0] + max[0]) / 2.0 * k - at[0]);
    o.bars = bars(t, &o.wheels);
    let mut left: HashMap<usize, bool> = HashMap::new();
    for (p, u) in pieces.iter().zip(&used) { *left.entry(p.node).or_insert(true) &= !u }
    o.leave = left.into_iter().filter(|l| l.1).map(|l| l.0).collect();
    o.leave.sort_unstable();
    let once = |l: &mut Vec<String>| { let mut had = BTreeSet::new(); l.retain(|s| had.insert(s.clone())) };
    once(&mut o.notes);
    once(&mut o.doubts);
    let mut had = BTreeSet::new();
    o.passed.retain(|p| had.insert(p.clone()));
    o.passed.truncate(12);
    o
}
const BARS: [&str; 18] = ["handle~bar", "triple~clamp", "triple~tree", " fork ", " forks ", " bars ", " lenker ", " gabel ", " guidon ", " manillar ", "front~fender", "front~mudguard", "handle~grip", "hand~grip", "handgrip", "clip~on", "steering~head", "front~fork"];
/// handlebars, a fork, what hangs on them: the uppermost node of each, and none that has more than one wheel under it
fn bars(t: &Tree, wheels: &[Wheel]) -> Vec<usize> {
    let named: Vec<bool> = t.nodes.iter().map(|n| speaks(&words(&n.name).join(" "), &BARS)).collect();
    let mine: BTreeSet<usize> = wheels.iter().flat_map(|w| w.turns.iter().chain(&w.still)).copied().collect();
    // (whose nodes hang below: from each wheel's nodes up)
    let mut holds = vec![BTreeSet::new(); t.nodes.len()];
    for (k, w) in wheels.iter().enumerate() { for n in &w.turns { let mut at = Some(*n); while let Some(i) = at { holds[i].insert(k); at = t.nodes[i].parent } } }
    let over = |i: usize| { let mut at = t.nodes[i].parent; while let Some(p) = at { if named[p] && holds[p].len() < 2 { return true } at = t.nodes[p].parent } false };
    (0..t.nodes.len()).filter(|i| named[*i] && !mine.contains(i) && holds[*i].len() < 2 && !over(*i)).collect()
}

struct Dressed { wheels: Vec<Wheel>, clearance: f64, seat: Option<V> }
/// what each wheel is made of, and the room about it; `m`: from the model's space to the vehicle's
async fn dress(t: &Tree, raw: &[Piece], used: &[bool], m: &M, mut wheels: Vec<Wheel>, otherwise: Cut, pace: &Pace) -> Dressed {
    let pieces = fitted(raw, m, pace).await;
    let own = share(t, &pieces, &wheels.iter().map(|w| w.is).collect::<Vec<_>>(), pace).await;
    // a node goes whole to a wheel when all that hangs from it does. None: nothing hangs there; Some(None): several things do
    let mut all: Vec<Option<Option<Option<(usize, bool)>>>> = vec![None; t.nodes.len()];
    for (i, p) in pieces.iter().enumerate() { let mut at = Some(p.node); while let Some(n) = at { all[n] = Some(match all[n] { None => Some(own[i]), Some(Some(k)) if k == own[i] => Some(k), _ => None }); at = t.nodes[n].parent } if i % 512 == 511 { pace.did(2048).await } }
    let only = |n: usize| all[n].flatten().flatten();
    for (n, node) in t.nodes.iter().enumerate() {
        let Some(k) = only(n).filter(|k| node.parent.and_then(only) != Some(*k)) else { continue };
        if k.1 { wheels[k.0].turns.push(n) } else { wheels[k.0].still.push(n) }
    }
    let mut mixed = BTreeSet::new();
    for (i, p) in pieces.iter().enumerate() { if let Some(k) = own[i] { if only(p.node) != Some(k) { mixed.insert(k.0); } } }
    let has: BTreeSet<usize> = own.iter().flatten().map(|k| k.0).collect();
    for (i, w) in wheels.iter_mut().enumerate() { if mixed.contains(&i) { w.cut = Some(Cut::Parts) } else if w.turns.is_empty() { w.cut = Some(if otherwise == Cut::Faces || !has.contains(&i) { Cut::Faces } else { Cut::Parts }) } }

    /* ---- the room over each, the gap under the body, and where somebody would sit ---- */
    let (x0, x1) = (least(wheels.iter().map(|w| w.is.at[0])), most(wheels.iter().map(|w| w.is.at[0])));
    let (long, wide) = (if x1 > x0 { x1 - x0 } else { wheels[0].is.radius * 4.0 }, most(wheels.iter().map(|w| w.is.at[2].abs())));
    let over: Vec<(usize, f64, [f64; 2])> = wheels.iter().enumerate().flat_map(|(i, w)| { let w = w.is; [-0.6, -0.3, 0.0, 0.3, 0.6].into_iter().flat_map(move |dx| [-0.35, 0.0, 0.35].map(|dz| (i, dx * w.radius, [w.at[0] + dx * w.radius, w.at[2] + dz * w.width]))) }).collect();
    let below = (0..27).map(|i| [x0 + long * f64::from(i % 9 + 1) / 10.0, f64::from(i / 9 - 1) * wide * 0.45 + 0.003]);
    let sit = [0.3, 0.36, 0.42, 0.48].map(|f| [x0 + long * f, 0.004]);
    let hits = columns(t, m, &pieces, |i| own[i].is_none() && used[i], &over.iter().map(|o| o.2).chain(below).chain(sit).collect::<Vec<_>>(), pace).await;
    for (j, w) in wheels.iter_mut().enumerate() {
        let c = w.is;
        let room = least(over.iter().zip(&hits).filter(|o| o.0 .0 == j).flat_map(|((_, dx, _), h)| h.iter().map(move |y| y - (c.at[1] + (c.radius * c.radius - dx * dx).sqrt()))).filter(|g| *g > -c.radius * 0.04).map(|g| g.max(0.0)));
        if room < c.radius * 1.5 && w.cut != Some(Cut::Faces) { w.room = Some((room * 1000.0).round() / 1000.0) }
    }
    let mut floor = least(hits[over.len()..over.len() + 27].iter().flatten().copied().filter(|y| *y > 0.0));
    for (i, p) in pieces.iter().enumerate() {
        if own[i].is_some() || !used[i] || p.min[1] >= floor { continue }
        for c in p.points.chunks(4096) { for q in c { if q[1] > 0.0 && q[1] < floor && q[0] > x0 && q[0] < x1 && !wheels.iter().any(|w| (q[0] - w.is.at[0]).hypot(q[1] - w.is.at[1]) < w.is.radius * 1.05) { floor = q[1] } } pace.did(c.len()).await }
    }
    let mut tops: Vec<f64> = hits[over.len() + 27..].iter().map(|h| most(h.iter().copied())).filter(|v| v.is_finite()).collect();
    tops.sort_by(f64::total_cmp);
    Dressed { clearance: r2(if floor.is_finite() { floor } else { least(wheels.iter().map(|w| w.is.at[1])) }), wheels, seat: tops.get(tops.len() / 2).map(|y| [r2(x0 + long * 0.4), r2(*y), 0.0]) }
}
/// every height at which the body crosses an upright line, for each of some places seen from above
async fn columns(t: &Tree, m: &M, pieces: &[Piece], used: impl Fn(usize) -> bool, at: &[[f64; 2]], pace: &Pace) -> Vec<Vec<f64>> {
    let mut out = vec![vec![]; at.len()];
    for (i, p) in pieces.iter().enumerate() {
        if !used(i) { continue }
        let near: Vec<usize> = (0..at.len()).filter(|k| at[*k][0] >= p.min[0] && at[*k][0] <= p.max[0] && at[*k][1] >= p.min[2] && at[*k][1] <= p.max[2]).collect();
        pace.did(at.len()).await;
        if near.is_empty() { continue }
        let (w, q) = (times(m, &t.nodes[p.node].world), &t.prims[t.nodes[p.node].prims[p.prim]]);
        for ch in p.tris.chunks(256) {
            for i in ch {
                let [a, b, c] = [0, 1, 2].map(|k| through(&w, wide(q.at[q.idx[*i as usize * 3 + k] as usize])));
                let full = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
                if full.abs() < 1e-12 { continue }
                for k in &near {
                    let [x, z] = at[*k];
                    let (u, v) = (((x - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (z - a[2])) / full, ((b[0] - a[0]) * (z - a[2]) - (x - a[0]) * (b[2] - a[2])) / full);
                    if u >= 0.0 && v >= 0.0 && u + v <= 1.0 { out[*k].push(a[1] + (b[1] - a[1]) * u + (c[1] - a[1]) * v) }
                }
            }
            pace.did(ch.len() * near.len()).await
        }
    }
    out
}

/// votes for the way the set's frame looks being ahead, and the best reason
async fn nose(t: &Tree, pieces: &[Piece], used: &[bool], s: &Stance, pace: &Pace) -> (f64, &'static str) {
    let ((lo, hi), at) = (s.bounds, s.wheels.iter().map(|r| s.frame.of(r.at)).collect::<Vec<_>>());
    let (front, back) = (most(at.iter().map(|p| p[0])), least(at.iter().map(|p| p[0])));
    let (mid, long) = ((front + back) / 2.0, hi[0] - lo[0]);
    let mut votes: Vec<(f64, &'static str)> = vec![];
    let sign = |b: bool| if b { 1.0 } else { -1.0 };
    for (r, p) in s.wheels.iter().zip(&at) {
        if (p[0] - mid).abs() < r.radius * 0.5 { continue }
        const NAMES: &str = "the names of the wheels say";
        if let Some(f) = r.front { votes.push((sign(f) * sign(p[0] > mid) * 2.0, NAMES)) }
        // seen from above with the nose away from you, left is left: so a named side gives the front too
        if let Some(l) = r.left { if (p[2] - s.mid).abs() > r.width * 0.5 { votes.push((sign(l == (p[2] < s.mid)) * 0.8, NAMES)) } }
    }
    let mut seen = BTreeSet::new();
    for (p, _) in pieces.iter().zip(used).filter(|p| *p.1) {
        let mat = t.prims[t.nodes[p.node].prims[p.prim]].material;
        if !seen.insert((p.node, mat)) { continue }
        let e = Some(end(&t.nodes[p.node].name)).filter(|e| *e != 0).unwrap_or_else(|| mat.map_or(0, |m| end(&t.materials[m])));
        let x = dot(s.frame.fwd, [0, 1, 2].map(|i| (p.min[i] + p.max[i]) / 2.0));
        if e != 0 && (x - mid).abs() > long * 0.12 { votes.push((f64::from(e) * sign(x > mid) * 1.2, "the lamps and other named parts say")) }
    }
    // a steering wheel leans back towards whoever holds it
    for (n, node) in t.nodes.iter().enumerate() {
        let low = node.name.to_lowercase();
        if !["steer", "lenkrad", "volant"].iter().any(|w| low.contains(w)) || low.contains("steered") || low.contains("knuckle") { continue }
        let own: BTreeSet<usize> = (0..pieces.len()).filter(|i| pieces[*i].node == n || t.nodes[pieces[*i].node].parent == Some(n)).collect();
        if own.is_empty() { continue }
        let Some(r) = together(round_things(t, pieces, |i| own.contains(&i), len(sub(hi, lo)), pace).await).into_iter().next() else { continue };
        let up = dot(r.axis, s.frame.up);
        let f = dot(r.axis, s.frame.fwd) * sign(up >= 0.0);
        if up.abs() > 0.08 && f.abs() > 0.3 { votes.push((-sign(f > 0.0) * 3.0, "the steering wheel says")); break }
    }
    let ends = [front, back].map(|x| s.wheels.iter().zip(&at).filter(|(r, p)| (p[0] - x).abs() < r.radius * 0.5).map(|w| w.0).collect::<Vec<_>>());
    // the driven end has the wider or the bigger tyres, where they differ
    let of = |f: fn(&Round) -> f64| ends.each_ref().map(|e| most(e.iter().map(|r| f(r))));
    for (v, why) in [(of(|r| r.width), "the narrower tyres are"), (of(|r| r.radius), "the smaller wheels are")] { if v[0].max(v[1]) > v[0].min(v[1]) * 1.12 { votes.push((sign(v[1] > v[0]) * 1.2, why)) } }
    // one wheel at one end and two at the other: usually it steers
    if ends[0].len() != ends[1].len() && at.len() == 3 { votes.push((sign(ends[0].len() < ends[1].len()) * 0.9, "the single wheel is")) }
    // more axles stand under the load
    let (f, b) = (at.iter().filter(|p| p[0] > mid + 1e-9).count(), at.iter().filter(|p| p[0] < mid - 1e-9).count());
    if at.len() > 4 && f != b { votes.push((sign(b > f) * 1.5, "there are fewer wheels")) }
    // from the front bumper to the axle is shorter than behind, on nearly everything
    let less = ((back - lo[0]) - (hi[0] - front)) / long;
    if less.abs() > 0.02 && at.len() > 2 { votes.push(((less * 14.0).clamp(-0.9, 0.9), "the body reaches less far past the wheels")) }
    // glTF says a thing faces +z. Few exporters keep to it, but it is better than nothing
    let z = s.frame.fwd[2];
    if z.abs() > 1e-9 { votes.push((sign(z > 0.0) * 0.15, "the file format says")) }
    let sum: f64 = votes.iter().map(|v| v.0).sum();
    let why = votes.iter().filter(|v| v.0 * sum > 0.0).fold(None, |a: Option<&(f64, &str)>, b| if a.is_none_or(|a| b.0.abs() > a.0.abs()) { Some(b) } else { a }).map_or("the model points", |v| v.1);
    (if sum == 0.0 { 0.01 } else { sum }, why)
}

struct Stand { axle: usize, side: Side, x: f64, radius: f64, width: f64 }
/// What sort it is, what it is by its proportions alone, for when the size is not known yet, and why it is none; `size`: length, width, height
fn layout_of(w: &[Stand], [length, _, height]: V) -> (Option<Layout>, Layout, &'static str) {
    use Layout::*;
    let axles = w.iter().map(|x| x.axle).collect::<BTreeSet<_>>().len();
    let r = most(w.iter().map(|x| x.radius));
    let (fat, base) = (most(w.iter().map(|x| x.width)) / r, most(w.iter().map(|x| x.x)) - least(w.iter().map(|x| x.x)));
    let yes = |l: Layout| (Some(l), l, "");
    if w.len() < 2 { return (None, Car, "One wheel is not enough to drive on.") }
    if axles < 2 { return (None, Car, "All the wheels are on one axle, as on a trailer: it cannot stand by itself.") }
    if w.len() == 2 { return if w.iter().all(|x| x.side == Side::Middle) { yes(if fat < 0.24 { Bicycle } else { Motorcycle }) } else { (None, Motorcycle, "There are two wheels, and they are not in line. Some may be missing.") } }
    if w.len() == 3 { return if axles == 2 { yes(Trike) } else { (None, Trike, "There are three wheels on three axles. Some may be missing.") } }
    if w.len() == 4 && axles == 2 {
        // open, short and on fat tyres: the wheels are a bigger part of it than of any car
        if base < r * 5.1 && fat > 0.5 && length < r * 8.4 { return (Some(if length < 2.6 { Atv } else { Car }), Atv, "") }
        return (Some(if length > 6.3 || height > 2.45 || r > 0.47 { Truck } else { Car }), Car, "")
    }
    if axles <= 8 { yes(Truck) } else { (None, Car, "The wheels make no vehicle that is known here.") }
}
/// what wheels and vehicles are in life, m, from the smallest to the biggest, and the usual length
fn real(l: Layout) -> ([f64; 2], [f64; 2], f64) { match l { Layout::Car => ([0.2, 0.62], [2.2, 8.0], 4.5), Layout::Truck => ([0.28, 1.1], [3.8, 26.0], 8.0), Layout::Atv => ([0.12, 0.45], [1.1, 3.0], 2.0), Layout::Trike => ([0.12, 0.6], [1.1, 5.0], 2.4), Layout::Motorcycle => ([0.18, 0.45], [1.2, 3.0], 2.1), Layout::Bicycle => ([0.2, 0.4], [1.0, 2.4], 1.75) } }
/// by how much, what is to be said of it, and whether that is a guess
fn scale_of(kind: Layout, radius: f64, length: f64, said: Option<f64>) -> (f64, Option<String>, bool) {
    if let Some(l) = said.filter(|l| *l > 0.0) { return (l / length, None, false) }
    let may: &[Layout] = match kind { Layout::Car => &[Layout::Car, Layout::Truck], Layout::Atv => &[Layout::Atv, Layout::Car], _ => std::slice::from_ref(&kind) };
    let fits = |k: f64| may.iter().any(|l| { let (w, long, _) = real(*l); radius * k >= w[0] && radius * k <= w[1] && length * k >= long[0] && length * k <= long[1] });
    if fits(1.0) { return (1.0, None, false) }
    for (k, name) in [(0.01, "centimetres"), (0.001, "millimetres"), (0.0254, "inches"), (0.3048, "feet")] { if fits(k) { return (k, Some(format!("The file is in {name}. It comes out {} m long.", r2(length * k))), false) } }
    let usual = real(kind).2;
    (usual / length, Some(format!("The file does not say how big this is. It is taken as {usual} m long; put in the right length if you know it.")), true)
}
