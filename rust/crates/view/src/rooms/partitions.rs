//! A storey of a house divided by thin walls into a landing, bedrooms and a bath (`interiors/partitions.ts`). The stairs
//! stand against a wall, so the landing is the strip along it, and across that lie the bedrooms, on both sides of a
//! passage where a house is deep. Walls keep off the windows. A house can have any outline, so the plan is walked
//! before it is used: what nobody can get to is given a doorway, or closed up, and a storey where that does not do stays one room.
use super::{clip, stairs::{Place, LANDING}, Doorway};
use crate::building::{ccw, P};
use piedmont_core::Long;
use piedmont_engine::{files::breath, plan::{area, from_ring, within}};
use std::collections::HashMap;

pub const THICK: f64 = 0.1;
/// m: a doorway inside a house
pub const DOORWAY: Doorway = Doorway { w: 0.86, h: 2.03 };
/// a thin wall from `a` to `b`, with doorways by how far along it their middle is
#[derive(Clone, Debug)]
pub struct Partition { pub a: P, pub b: P, pub doors: Vec<f64> }
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Part { Landing, Passage, Bedroom, Bath }
#[derive(Clone, Debug, Default)]
pub struct Split { pub walls: Vec<Partition>, pub parts: Vec<(Part, Vec<P>)> }

/// m: the least a bedroom is across, and what it would like to be
const LEAST: f64 = 2.7;
const LIKED: f64 = 3.7;
const HALF: f64 = THICK / 2.0;
const NEED: f64 = DOORWAY.w + 0.24;
/// `along`: 0 the way the stairs climb, 1 out from their wall
struct Line { along: usize, at: f64, from: f64, to: f64, doors: Vec<f64> }
struct Pane { p: f64, q: f64, half: f64, facing: usize }

/// `windows`: where, the way out, how wide
pub async fn divide(ring: &[P], windows: &[(P, P, f64)], s: &Place, w: f64, run: f64) -> Option<Split> { if let Some(s) = plan(ring, windows, s, w, run, true).await { return Some(s) } breath().await; plan(ring, windows, s, w, run, false).await }

async fn plan(ring: &[P], windows: &[(P, P, f64)], s: &Place, w: f64, run: f64, bathroom: bool) -> Option<Split> {
    let local = |v: P| { let [u, v] = s.of(v); [v, u * s.open] };
    let site = |p: f64, q: f64| s.on(q * s.open, p);
    let pq: Vec<P> = ring.iter().map(|v| local(*v)).collect();
    let of = |i: usize, f: fn(f64, f64) -> f64| pq.iter().map(|v| v[i]).reduce(f).unwrap_or(0.0);
    let (p0, p1, q0, q1, wall) = (of(0, f64::min), of(0, f64::max), of(1, f64::min), of(1, f64::max), -w / 2.0);
    let panes: Vec<Pane> = windows.iter().map(|(at, n, wide)| { let [p, q] = local(*at); Pane { p, q, half: wide / 2.0, facing: usize::from((n[0] * s.up[0] + n[1] * s.up[1]).abs() <= 0.7) } }).collect();
    // the nearest place to `want`, within `slack`, where a wall does not end in a window
    let clear = |along: usize, want: f64, slack: f64, from: f64, to: f64| -> Option<f64> {
        let hit = |at: f64| panes.iter().any(|w| { let (here, far) = if along == 1 { (w.p, w.q) } else { (w.q, w.p) }; w.facing == along && (here - at).abs() < w.half + HALF + 0.05 && far > from - 0.6 && far < to + 0.6 });
        (0..=((slack + 1e-6) / 0.1) as usize).flat_map(|d| [1.0, -1.0].map(|s| want + s * d as f64 * 0.1)).find(|at| !hit(*at))
    };
    let (mut lines, mut parts): (Vec<Line>, Vec<(Part, P, P)>) = (vec![], vec![]);
    // where the landing ends on the stairs' side: their own wall, or in a wing the one put up in line with it
    let mut low = wall - 1.0;
    if q0 < wall - 0.6 {
        let at = clear(0, wall - HALF - 0.02, 0.0, p0, p1).or_else(|| clear(0, wall - HALF - 0.92, 0.9, p0, p1))?;
        low = at + HALF;
        lines.push(Line { along: 0, at, from: p0 - 1.0, to: p1 + 1.0, doors: vec![] });
        // on either side of the stairs, in rooms side by side
        for [from, to] in [[p0 - 1.0, run / 2.0], [run / 2.0, p1 + 1.0]] {
            let wing = clip(&clip(&clip(&pq, |c| c[1] - (at - HALF)), |c| from - c[0]), |c| c[0] - to);
            if wing.len() < 3 { continue }
            let (a, b) = wing.iter().fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(v[0]), b.max(v[0])));
            let n = ((b - a) / (LIKED + 0.6)).round().clamp(1.0, 4.0);
            let mut cut = vec![a - 1.0];
            for i in 1..n as usize { if let Some(c) = clear(1, a + (b - a) * i as f64 / n, 0.8, q0, at) { if c - cut[cut.len() - 1].max(a) > 2.2 && b - c > 2.2 { cut.push(c) } } }
            cut.push(b + 1.0);
            for i in 0..cut.len() - 1 {
                parts.push((Part::Bedroom, [cut[i] + HALF, cut[i + 1] - HALF], [q0 - 1.0, at - HALF]));
                if i > 0 { lines.push(Line { along: 1, at: cut[i], from: q0 - 1.0, to: at, doors: vec![] }) }
            }
        }
    }
    let (foot, head, deep) = (-LANDING, run + LANDING, q1 - (w / 2.0 + 0.95));
    if deep < LEAST {
        // a narrow house: a room at each end that is long enough, across all of it
        let (mut a, mut b) = (p0, p1);
        for first in [true, false] {
            let free = if first { foot - p0 } else { p1 - head };
            if free < LEAST { continue }
            let more = (free - LEAST).min(0.9) / 2.0;
            let Some(at) = clear(1, if first { foot - HALF - more } else { head + HALF + more }, more, wall, q1) else { continue };
            lines.push(Line { along: 1, at, from: low, to: q1 + 1.0, doors: vec![(wall + q1) / 2.0] });
            parts.push((Part::Bedroom, if first { [p0, at - HALF] } else { [at + HALF, p1] }, [low, q1 + 1.0]));
            if first { a = at + HALF } else { b = at - HALF }
        }
        if lines.is_empty() { return None }
        parts.insert(0, (Part::Landing, [a, b], [low, q1 + 1.0]));
    } else {
        // the wall between the landing and the bedrooms, moved out a little where it would end in a window
        let more = (deep - LEAST).min(1.3) / 2.0;
        let hall = clear(0, w / 2.0 + 0.95 + HALF, 0.0, p0, p1).or_else(|| clear(0, w / 2.0 + 0.95 + HALF + more, more, p0, p1))?;
        let (depth, wide) = (q1 - hall - HALF, p1 - p0);
        // half a passage, wall to wall through their middles
        const G: f64 = 0.6;
        let passage = if depth > 7.0 && wide > 2.0 * LEAST + 1.4 { (0..13).flat_map(|d| [1.0, -1.0].map(|s| (p0 + p1) / 2.0 + s * f64::from(d) * 0.1)).find(|at| (at - p0).min(p1 - at) > LEAST + G && clear(1, at - G, 0.0, hall, q1).is_some() && clear(1, at + G, 0.0, hall, q1).is_some()) } else { None };
        // where the bedrooms on the landing are divided
        let mut cut = vec![p0];
        if passage.is_none() {
            let mut n = (wide / LIKED).round().clamp(1.0, 4.0);
            while n > 1.0 && wide / n < LEAST { n -= 1.0 }
            for i in 1..n as usize { if let Some(at) = clear(1, p0 + wide * i as f64 / n, 0.8, hall, q1) { if at - cut[cut.len() - 1] > 2.2 && p1 - at > 2.2 { cut.push(at) } } }
        }
        cut.push(p1);
        // the bathroom: the longer spare end of the landing, as long as the bedroom behind it keeps its doorway
        let (mut a, mut b, c) = (p0, p1, cut.len());
        let spare = [foot - p0, p1 - head];
        let end = usize::from(spare[0] < spare[1]);
        let room = match passage { None => if end == 1 { cut[c - 1] - cut[c - 2] } else { cut[1] - cut[0] }, Some(m) => (if end == 1 { p1 - m } else { m - p0 }) - G + NEED };
        let long = (spare[end] - THICK).min(2.6).min(room - NEED - 0.2);
        let slack = (long - 1.6).min(1.0) / 2.0;
        if let Some(at) = (bathroom && long >= 1.6).then(|| clear(1, if end == 1 { p1 - long + slack } else { p0 + long - slack }, slack, wall - 1.0, hall)).flatten() {
            lines.push(Line { along: 1, at, from: low, to: hall, doors: vec![(wall + hall) / 2.0] });
            parts.push((Part::Bath, if end == 1 { [at + HALF, p1] } else { [p0, at - HALF] }, [low, hall - HALF]));
            if end == 1 { b = at - HALF } else { a = at + HALF }
        }
        parts.insert(0, (Part::Landing, [a, b], [low, hall - HALF]));
        if let Some(m) = passage {
            parts.push((Part::Passage, [m - G + HALF, m + G - HALF], [hall - HALF, q1 + 1.0]));
            let n = (depth / LIKED).round().clamp(2.0, 4.0);
            for side in [-1.0, 1.0] {
                let mut rows = vec![hall];
                for i in 1..n as usize { if let Some(at) = clear(0, hall + depth * i as f64 / n, 0.8, if side < 0.0 { p0 } else { m }, if side < 0.0 { m } else { p1 }) { if at - rows[rows.len() - 1] > 2.2 && q1 - at > 2.2 { rows.push(at) } } }
                let last = rows.len();
                rows.push(q1 + 1.0);
                let (mut doors, out) = (vec![], m + side * G);
                let span = if side < 0.0 { [p0 - 1.0, out] } else { [out, p1 + 1.0] };
                for i in 0..last {
                    let (lo, hi) = (rows[i] + HALF, if i + 1 < last { rows[i + 1] - HALF } else { q1 });
                    doors.push(if i % 2 == 1 { hi - NEED / 2.0 } else { lo + NEED / 2.0 });
                    parts.push((Part::Bedroom, if side < 0.0 { [p0 - 1.0, out - HALF] } else { [out + HALF, p1 + 1.0] }, [lo, if i + 1 < last { hi } else { q1 + 1.0 }]));
                    if i > 0 { lines.push(Line { along: 0, at: rows[i], from: span[0], to: span[1], doors: vec![] }) }
                }
                lines.push(Line { along: 1, at: out, from: hall, to: q1 + 1.0, doors });
                lines.push(Line { along: 0, at: hall, from: span[0], to: span[1], doors: vec![] });
            }
        } else {
            let mut doors = vec![];
            for i in 0..c - 1 {
                let (lo, hi) = ((cut[i] + HALF).max(a), (cut[i + 1] - HALF).min(b));
                // in the corner of its room, which leaves the walls for the bed
                if hi - lo >= NEED { doors.push(if i % 2 == 1 { hi - NEED / 2.0 } else { lo + NEED / 2.0 }) }
                parts.push((Part::Bedroom, [if i > 0 { cut[i] + HALF } else { p0 - 1.0 }, if i + 2 < c { cut[i + 1] - HALF } else { p1 + 1.0 }], [hall + HALF, q1 + 1.0]));
                if i > 0 { lines.push(Line { along: 1, at: cut[i], from: hall, to: q1 + 1.0, doors: vec![] }) }
            }
            lines.push(Line { along: 0, at: hall, from: p0 - 1.0, to: p1 + 1.0, doors });
        }
    }
    // back to the site, each wall only where it is inside the house
    let mut out = Split::default();
    for l in lines {
        let k = l.along;
        let at = |t: f64| if k == 0 { [t, l.at] } else { [l.at, t] };
        let mut cross = vec![l.from, l.to];
        for i in 0..pq.len() {
            let (a, b) = (pq[i], pq[(i + 1) % pq.len()]);
            let (da, db) = (a[1 - k] - l.at, b[1 - k] - l.at);
            if (da < 0.0) != (db < 0.0) { let t = a[k] + (b[k] - a[k]) * da / (da - db); if t > l.from && t < l.to { cross.push(t) } }
        }
        cross.sort_by(f64::total_cmp);
        for t in cross.windows(2) {
            let mid = at((t[0] + t[1]) / 2.0);
            if t[1] - t[0] < 0.05 || !within(&pq, mid[0], mid[1]) { continue }
            let (a, b) = (at(t[0]), at(t[1]));
            out.walls.push(Partition { a: site(a[0], a[1]), b: site(b[0], b[1]), doors: l.doors.iter().filter(|d| **d - DOORWAY.w / 2.0 > t[0] + 0.02 && **d + DOORWAY.w / 2.0 < t[1] - 0.02).map(|d| d - t[0]).collect() });
        }
    }
    for (kind, p, q) in parts {
        let v = clip(&clip(&clip(&clip(&pq, |c| p[0] - c[0]), |c| c[0] - p[1]), |c| q[0] - c[1]), |c| c[1] - q[1]);
        if v.len() >= 3 { out.parts.push((kind, ccw(&v.iter().map(|c| site(c[0], c[1])).collect::<Vec<_>>()))) }
    }
    breath().await;
    reached(ring, &mut out, s, w, run).await.then_some(out)
}
/// the pieces of a wall that stand: from the floor to the ceiling, and (true) over a doorway
pub fn pieces(w: &Partition) -> Vec<(P, P, bool)> {
    let l = (w.b[0] - w.a[0]).long(w.b[1] - w.a[1]);
    let at = |t: f64| [0, 1].map(|i| w.a[i] + (w.b[i] - w.a[i]) * t / l);
    let (mut out, mut from, mut doors) = (vec![], 0.0, w.doors.clone());
    doors.sort_by(f64::total_cmp);
    for d in doors {
        let (a, b) = (d - DOORWAY.w / 2.0, d + DOORWAY.w / 2.0);
        if a - from > 0.01 { out.push((at(from), at(a), false)) }
        out.push((at(a), at(b), true));
        from = b;
    }
    if l - from > 0.01 { out.push((at(from), w.b, false)) }
    out
}
fn off(x: f64, y: f64, a: P, b: P) -> f64 {
    let u = [b[0] - a[0], b[1] - a[1]];
    let t = (((x - a[0]) * u[0] + (y - a[1]) * u[1]) / (u[0] * u[0] + u[1] * u[1]).max(1e-12)).clamp(0.0, 1.0);
    (x - a[0] - u[0] * t).long(y - a[1] - u[1] * t)
}
/// From the head of the stairs, somebody with shoulders has to get to every part. `split` is mended where they cannot:
/// a doorway more, or the part left out when it is a nook. False when that does not do it.
async fn reached(ring: &[P], split: &mut Split, s: &Place, w: f64, run: f64) -> bool {
    const R: f64 = 0.3;
    const G: f64 = 0.15;
    const ROOM: f64 = 1.5;
    let of = |i: usize, f: fn(f64, f64) -> f64| ring.iter().map(|v| v[i]).reduce(f).unwrap_or(0.0);
    let (x0, y0) = (of(0, f64::min), of(1, f64::min));
    let (nx, ny) = (((of(0, f64::max) - x0) / G).ceil() as usize, ((of(1, f64::max) - y0) / G).ceil() as usize);
    if nx * ny > 60_000 { return false }
    let n = nx * ny;
    let at = |c: usize| [x0 + ((c % nx) as f64 + 0.5) * G, y0 + ((c / nx) as f64 + 0.5) * G];
    let cell = |x: f64, y: f64| { let (i, j) = (((x - x0) / G).floor(), ((y - y0) / G).floor()); (i >= 0.0 && j >= 0.0 && i < nx as f64 && j < ny as f64).then_some(j as usize * nx + i as usize) };
    let round = |c: usize| { let i = c % nx; [(i > 0).then(|| c - 1), (i + 1 < nx).then(|| c + 1), c.checked_sub(nx), (c + nx < n).then_some(c + nx)].into_iter().flatten() };
    // 0 wall, 1 floor, 2 floor they have got to
    let floor: Vec<bool> = (0..n).map(|c| {
        let v = at(c);
        let [u, p] = s.of(v);
        let q = u * s.open;
        // the well and its rail
        !(p > -R && p < run && q > -w / 2.0 - 0.2 && q < w / 2.0 + 0.05 + R) && within(ring, v[0], v[1]) && from_ring(ring, v[0], v[1]) >= R
    }).collect();
    // What the walls leave of it. Their doorways are not gaps here but links from floor to floor: this grid is too coarse
    // for the hand's breadth a person has left on either side.
    let mut free: Vec<u8> = (0..n).map(|c| { let v = at(c); u8::from(floor[c] && !split.walls.iter().any(|w| off(v[0], v[1], w.a, w.b) < R + HALF)) }).collect();
    // the cells in front of a doorway and behind it
    let sides = |w: &Partition, d: f64| {
        let l = (w.b[0] - w.a[0]).long(w.b[1] - w.a[1]);
        let u = [(w.b[0] - w.a[0]) / l, (w.b[1] - w.a[1]) / l];
        let p = [w.a[0] + u[0] * d, w.a[1] + u[1] * d];
        [cell(p[0] - u[1] * 0.47, p[1] + u[0] * 0.47), cell(p[0] + u[1] * 0.47, p[1] - u[0] * 0.47)]
    };
    let spread = |free: &mut [u8], c: usize| { let mut line = vec![c]; free[c] = 2; while let Some(c) = line.pop() { for e in round(c) { if free[e] == 1 { free[e] = 2; line.push(e) } } } };
    let through = |free: &mut [u8], walls: &[Partition]| loop {
        let next = walls.iter().flat_map(|w| w.doors.iter().map(move |d| (w, *d))).find_map(|(w, d)| match sides(w, d) { [Some(a), Some(b)] if free[a] + free[b] == 3 => Some(if free[a] == 1 { a } else { b }), _ => None });
        let Some(c) = next else { break };
        spread(free, c)
    };
    breath().await;
    let head = s.on(0.0, run + 0.5);
    let Some(start) = cell(head[0], head[1]).filter(|c| free[*c] > 0) else { return false };
    let part: Vec<Option<usize>> = (0..n).map(|c| floor[c].then(|| { let v = at(c); split.parts.iter().position(|q| within(&q.1, v[0], v[1])) }).flatten()).collect();
    // how good a way in it is from there
    let cost = |p: Part| match p { Part::Landing | Part::Passage => 0.0, Part::Bedroom => 3.0, Part::Bath => 99.0 };
    spread(&mut free, start);
    through(&mut free, &split.walls);
    for _ in 0..12 {
        breath().await;
        // the floor of each piece of a part they have not got to
        let mut seen: HashMap<usize, usize> = HashMap::new();
        let mut size: HashMap<usize, f64> = HashMap::new();
        for c in 0..n {
            if free[c] != 1 || seen.contains_key(&c) { continue }
            let mut piece = vec![c];
            seen.insert(c, c);
            let mut k = 0;
            while k < piece.len() { for e in round(piece[k]) { if free[e] == 1 && !seen.contains_key(&e) { seen.insert(e, c); piece.push(e) } } k += 1 }
            size.insert(c, piece.len() as f64 * G * G);
        }
        if seen.is_empty() { break }
        let mut best: Option<(usize, f64, f64)> = None;
        for (i, w) in split.walls.iter().enumerate() {
            let (l, edge) = ((w.b[0] - w.a[0]).long(w.b[1] - w.a[1]), DOORWAY.w / 2.0 + 0.07);
            let mut d = edge;
            while d <= l - edge {
                if !w.doors.iter().any(|o| (o - d).abs() < DOORWAY.w + 0.2) { if let [Some(f), Some(g)] = sides(w, d) { for (a, b) in [(f, g), (g, f)] {
                    let (true, Some(pa), Some(pb)) = (free[a] == 2 && free[b] == 1, part[a], part[b]) else { continue };
                    let (room, from) = (size[&seen[&b]], cost(split.parts[pa].0));
                    if room < ROOM || from >= 99.0 { continue }
                    // the biggest first, from the best place, near the end of the wall
                    let c = from * 10.0 + if split.parts[pb].0 == Part::Bath { 5.0 } else { 0.0 } - room.min(20.0) / 4.0 + d.min(l - d) * 0.3;
                    if best.is_none_or(|b| c < b.2) { best = Some((i, d, c)) }
                } } }
                d += 0.1;
            }
        }
        let Some((i, d, _)) = best else { break };
        split.walls[i].doors.push(d);
        through(&mut free, &split.walls);
    }
    // a doorway into nothing is a wall
    for w in &mut split.walls { let keep: Vec<f64> = w.doors.iter().copied().filter(|d| sides(w, *d).iter().all(|c| c.is_some_and(|c| free[c] == 2))).collect(); w.doors = keep }
    let (mut all, mut got) = (vec![0.0; split.parts.len()], vec![0.0; split.parts.len()]);
    for c in 0..n { if let (true, Some(p)) = (free[c] > 0, part[c]) { all[p] += G * G; if free[c] == 2 { got[p] += G * G } } }
    if all.iter().zip(&got).any(|(a, g)| a - g >= ROOM) { return false }
    // what is left is shut up in the walls, and what is reached but too small for a bed is a way through
    let mut i = 0;
    split.parts.retain_mut(|q| { let g = got[i]; i += 1; if q.0 == Part::Bedroom && g < ROOM { q.0 = Part::Passage } g >= 0.25 });
    // no end of the landing was spare for a bathroom: the smallest bedroom is one, where that leaves two
    let beds: Vec<usize> = (0..split.parts.len()).filter(|i| split.parts[*i].0 == Part::Bedroom).collect();
    if beds.len() > 2 && !split.parts.iter().any(|q| q.0 == Part::Bath) { let i = beds.iter().copied().min_by(|a, b| area(&split.parts[*a].1).abs().total_cmp(&area(&split.parts[*b].1).abs())).unwrap(); split.parts[i].0 = Part::Bath }
    !beds.is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::files::Work;
    #[test]
    fn a_house_has_bedrooms_that_can_be_walked_to() {
        for ring in [vec![[0.0, 0.0], [11.0, 0.0], [11.0, 8.5], [0.0, 8.5]], vec![[0.0, 0.0], [14.0, 0.0], [14.0, 6.0], [8.0, 6.0], [8.0, 12.0], [0.0, 12.0]], vec![[0.0, 0.0], [13.0, 0.0], [13.0, 13.0], [0.0, 13.0]]] {
            let (w, run) = (1.0, super::super::stairs::run_for(3.0, super::super::stairs::HOME));
            let outline = ring.clone();
            let split = Work::new(None, move |_| async move { let s = super::super::stairs::find(&outline, &[], &[([5.0, 0.0], [0.0, -1.0], 0.9)], &[], w, run).await.unwrap(); divide(&outline, &[([2.0, 0.0], [0.0, -1.0], 0.9), ([9.0, 0.0], [0.0, -1.0], 0.9)], &s, w, run).await }).make(Ok(vec![])).finish().unwrap();
            let n = |k: Part| split.parts.iter().filter(|p| p.0 == k).count();
            assert!(n(Part::Landing) == 1 && n(Part::Bedroom) >= 2, "{:?}", split.parts);
            // all of it together is no more than the house, and most of it
            let sum: f64 = split.parts.iter().map(|p| area(&p.1)).sum();
            assert!(sum < area(&ring) && sum > 0.85 * area(&ring), "{sum} of {}", area(&ring));
            // (a passage is open to the landing: what has a door is what one can shut oneself up in)
            assert!(split.walls.iter().map(|w| w.doors.len()).sum::<usize>() >= n(Part::Bedroom) + n(Part::Bath), "{split:?}");
        }
    }
}
