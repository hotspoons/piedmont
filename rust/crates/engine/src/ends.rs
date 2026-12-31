//! Where a street ends. A turning circle where the map has one, as large as there is room for, and the walk of the street
//! goes round it; anywhere else the street just stops, and its end is round.
//!
//! Looked at on the photographs of a town with 349 such ends: where the map says turning circle, the street's last point is the
//! middle of it, and it reaches 10 to 13 m, half of them 12 and more. Where the map says nothing there is seldom one: most of
//! those are courts and car parks that end where the paving does.
use crate::{bridge::stations, files::breath, lots::Lot, plan::{from_ring, within, Building, Road, Ways}};
use piedmont_core::Long;
use serde_json::Value;

type P = [f64; 2];
/// m: how far a mapped circle reaches, for the 9 m the bake writes of every street
const REACH: f64 = 12.0;
/// m from its kerb to the wall of a house at least
const YARD: f64 = 3.5;
/// m: on what radius a kerb is turned round the corner of two streets, and into a circle
pub const TURN: f64 = 4.5;
/// m: how wide the way round an island is, and the smallest island
const LOOP: f64 = 6.5;
const ISLE: f64 = 1.8;
/// m: how much wider than its street a round end is to be called a circle
const WIDER: f64 = 1.5;

/// The end of a street: the middle of what is round there, the way out, how far it reaches, whether the map has a circle there,
/// and how far the island in the middle of that reaches: 0, there is none.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct End { pub at: P, pub out: P, pub r: f64, pub circle: bool, pub isle: f64 }

/// The ends the map says a road has. `class`: 0 a motorway, 6 a residential street; `half`: half its width
pub(crate) fn of(b: &Value, line: &[P], class: usize, half: f64) -> Vec<End> {
    let all = line.windows(2).map(|w| (w[1][0] - w[0][0]).long(w[1][1] - w[0][1])).sum::<f64>();
    // (an end nobody has spoken of is none)
    b["dead_ends"].as_array().into_iter().flatten().filter(|e| e["kind"] == "cul_de_sac" && line.len() > 1).filter_map(|e| {
        let circle = e["source"] == "osm";
        // (a larger road that stops in the open is closed there, or not all of it is on the map)
        if !circle && class < 4 { return None }
        let (at, from) = if e["s"].as_f64().unwrap_or(0.0) > all / 2.0 { (line[line.len() - 1], line[line.len() - 2]) } else { (line[0], line[1]) };
        let (d, r) = ([at[0] - from[0], at[1] - from[1]], e["radius_m"].as_f64().filter(|r| (3.0..40.0).contains(r)).unwrap_or(9.0));
        let l = d[0].long(d[1]).max(1e-6);
        // (a street that goes round a loop and comes back to itself has no end there, whatever the bake took it for)
        if !circle && comes_home(line, at, half) { return None }
        Some(End { at, out: [d[0] / l, d[1] / l], r: if circle { (r * REACH / 9.0).max(half + WIDER) } else { half }, circle, isle: if e["osm"] == "turning_loop" { ISLE } else { 0.0 } })
    }).collect()
}
/// Both ends of a street of which nobody has said how it ends: round, until something is found that goes on there.
pub(crate) fn both(r: &Road) -> Vec<End> {
    // (`of` has none for a larger road either)
    if r.rank.ceil() < 4.0 { return vec![] }
    let n = r.line.len();
    [(r.line[0], r.line[1]), (r.line[n - 1], r.line[n - 2])].into_iter().map(|(at, from)| {
        let (d, l) = ([at[0] - from[0], at[1] - from[1]], (at[0] - from[0]).long(at[1] - from[1]).max(1e-6));
        End { at, out: [d[0] / l, d[1] / l], r: r.half, circle: false, isle: 0.0 }
    }).collect()
}
/// A stub is as the map has it, and the road it comes off was smoothed by the bake: so it may run on past the middle of that, and would have
/// a corner on the far side, where there is none. It ends in the middle of the road, as every other street does. None: it does already.
pub(crate) fn met(r: &Road, all: &[std::sync::Arc<Road>]) -> Option<Road> {
    let mut line = r.line.clone();
    let mut cut = false;
    for _ in 0..2 {
        line.reverse();
        // from its end back: how far that is, and where it crosses the middle of another
        let (mut gone, mut at) = (0.0, None);
        for (i, w) in line.windows(2).enumerate().rev() {
            let (q, p) = (w[0], w[1]);
            let (d, l) = ([q[0] - p[0], q[1] - p[1]], (q[0] - p[0]).long(q[1] - p[1]));
            if gone > 12.0 || l < 1e-9 { break }
            for o in all.iter().filter(|o| !o.stub && !o.round && o.decks.is_empty()) { for v in o.line.windows(2) {
                if (0..2).any(|k| v[0][k].max(v[1][k]) < p[k].min(q[k]) || v[0][k].min(v[1][k]) > p[k].max(q[k])) { continue }
                let e = [v[1][0] - v[0][0], v[1][1] - v[0][1]];
                let x = d[0] * e[1] - d[1] * e[0];
                if x.abs() < 1e-9 { continue }
                let f = [v[0][0] - p[0], v[0][1] - p[1]];
                let (t, u) = ((f[0] * e[1] - f[1] * e[0]) / x, (f[0] * d[1] - f[1] * d[0]) / x);
                // (what goes on past its asphalt is the street on the other side)
                if (0.0..=1.0).contains(&t) && (0.0..=1.0).contains(&u) && (0.05..o.half + 1.0).contains(&(gone + t * l)) { at = Some((i, [p[0] + d[0] * t, p[1] + d[1] * t])) }
            } }
            gone += l;
        }
        if let Some((i, p)) = at.filter(|a| a.0 > 0) { line.truncate(i + 1); line.push(p); cut = true }
    }
    cut.then(|| Road { line, ..r.clone() })
}
/// m: what is between a kerb and the walk of the bake beside it, and at least; and how far from a street's own edge its walk is looked for
const VERGE: f64 = 1.7;
const TIGHT: f64 = 0.2;
const BY: f64 = 6.0;
/// The walks of the stubs. The bake lays walks only beside the roads it has whole, so a street that comes off one with a walk stood there
/// without any. It has one on both sides where the street it comes off has one: behind a verge, or at the kerb where there is no room for that,
/// and none on asphalt, on a lot, in a house, or where the map has one already.
pub(crate) async fn along(roads: &Ways, paths: &Ways, walks: &Ways, lots: &[std::sync::Arc<Lot>], houses: &[std::sync::Arc<Building>]) -> Vec<Road> {
    let mut out = vec![];
    for (i, r) in roads.iter().enumerate().filter(|(_, r)| r.stub && r.kerbed && !r.round) {
        breath().await;
        let from = [r.line[0], r.line[r.line.len() - 1]].into_iter().filter_map(|p| {
            let on = roads.edge_in(p[0], p[1], 2.5, |w| w != i && !roads[w].stub && !roads[w].round)?;
            walks.edge_in(p[0], p[1], roads[on.who].half + BY, |w| walks[w].name != "crossing").map(|h| walks[h.who].half)
        }).next();
        let Some(half) = from else { continue };
        let line = stations(&r.line, 1.0);
        let (lo, hi) = r.line.iter().fold(([f64::MAX; 2], [f64::MIN; 2]), |(a, b), p| ([a[0].min(p[0]), a[1].min(p[1])], [b[0].max(p[0]), b[1].max(p[1])]));
        let far = r.half + VERGE + half * 2.0 + 1.0;
        let lots: Vec<_> = lots.iter().filter(|l| l.near(lo, hi, far)).collect();
        let houses: Vec<_> = houses.iter().filter(|b| b.ring.iter().any(|p| (0..2).all(|i| p[i] > lo[i] - 80.0 && p[i] < hi[i] + 80.0))).collect();
        for k in [-1.0, 1.0] {
            // each place of it: may it be there, and which walk does it come to
            let mut best: Option<(usize, Vec<(P, bool, Option<P>)>)> = None;
            for verge in [VERGE, TIGHT] {
                let o = (r.half + verge + half) * k;
                let row: Vec<_> = line.iter().map(|(p, d, _)| {
                    let q = [p[0] - d[1] * (r.off + o), p[1] + d[0] * (r.off + o)];
                    let there = walks.edge_in(q[0], q[1], 2.0, |w| walks[w].name != "crossing");
                    let same = there.is_some_and(|h| (h.dir[0] * d[0] + h.dir[1] * d[1]).abs() > 0.8);
                    let free = !same && roads.edge_in(q[0], q[1], half, |w| w != i).is_none() && paths.edge_in(q[0], q[1], 0.0, |w| paths[w].name != "driveway").is_none()
                        && !lots.iter().any(|l| l.has(q[0], q[1])) && !houses.iter().any(|b| within(&b.ring, q[0], q[1]) || from_ring(&b.ring, q[0], q[1]) < half + 0.2);
                    (q, free, there.filter(|h| !same && h.d <= 0.0).map(|h| h.at))
                }).collect();
                let n = row.iter().filter(|p| p.1).count();
                // (the narrow one only where the other has clearly less room)
                if best.as_ref().is_none_or(|b| n * 5 > b.0 * 6) { best = Some((n, row)) }
                breath().await;
            }
            let Some((_, row)) = best else { continue };
            let mut run: Vec<P> = vec![];
            let mut end = |run: &mut Vec<P>| {
                let run = std::mem::take(run);
                if run.windows(2).map(|w| (w[1][0] - w[0][0]).long(w[1][1] - w[0][1])).sum::<f64>() > 4.0 { out.push(Road { name: "sidewalk".into(), line: run, half, ..Road::default() }) }
            };
            for (q, free, meets) in row {
                if !free { end(&mut run); continue }
                // (it is one with the walk it comes to, and begins again at that on the other side)
                if let Some(at) = meets { if !run.is_empty() { run.push(at); end(&mut run) } run = vec![at]; continue }
                run.push(q);
            }
            end(&mut run);
        }
    }
    out
}
/// Does a line come by its own end again, on the asphalt that is `half` to each side of it?
pub(crate) fn comes_home(line: &[P], at: P, half: f64) -> bool {
    let near = |i: usize| (line[i][0] - at[0]).long(line[i][1] - at[1]);
    let all: Vec<P> = if near(0) < near(line.len() - 1) { line.to_vec() } else { line.iter().rev().copied().collect() };
    // (how far along each stretch begins: the ones that leave the end are near it, and that says nothing)
    let mut gone = 0.0;
    all.windows(2).any(|w| { let from = gone; gone += (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]); from > 4.0 * half + 12.0 && from_ring(w, at[0], at[1]) < half })
}
/// Is one of the two only the round end of the other? They have one edge, and no corner.
pub fn tip(a: &Road, b: &Road) -> bool { a.round != b.round && a.id == b.id && a.name == b.name && (a.half - b.half).abs() < WIDER / 2.0 }
/// Do two roads end beside each other without meeting? Then neither has a corner there. `q`: where that is asked. A circle and its own
/// street meet, and so does whatever comes as near to the end as its asphalt reaches.
pub fn apart(a: &Road, b: &Road, q: P) -> bool {
    if a.round != b.round && a.id == b.id && a.name == b.name { return false }
    let shut = |a: &Road, b: &Road| {
        let far = |at: P, r: f64| (at[0] - q[0]).long(at[1] - q[1]) < r + 15.0 && b.line.windows(2).all(|w| from_ring(w, at[0], at[1]) > r + b.half);
        if a.round { far(a.line[0], a.half) } else { a.ends.iter().any(|e| far(e.at, e.r)) }
    };
    shut(a, b) || shut(b, a)
}
impl End {
    /// as large as the houses round it leave room for
    pub(crate) fn fitted<'a>(self, half: f64, houses: impl Iterator<Item = &'a Building>) -> End {
        if !self.circle { return self }
        let [x, z] = self.at;
        let wall = houses.filter(|b| (b.mid[0] - x).abs().max((b.mid[1] - z).abs()) < 90.0).map(|b| from_ring(&b.ring, x, z)).fold(f64::MAX, f64::min);
        let r = self.r.min(wall - YARD).max(half + WIDER);
        End { r, isle: if self.isle > 0.0 && r - LOOP >= ISLE { r - LOOP } else { 0.0 }, ..self }
    }
    /// The street with an island at its end stops before that. None: another one runs over the place, and there can be no island.
    pub(crate) fn before(&self, r: &Road, all: &[std::sync::Arc<Road>]) -> Option<Road> {
        let ours = |o: &Road| o.line.first() == r.line.first() && o.line.last() == r.line.last() && o.id == r.id;
        if !r.decks.is_empty() || all.iter().any(|o| !ours(o) && o.line.windows(2).any(|w| from_ring(w, self.at[0], self.at[1]) < self.isle + o.half)) { return None }
        let to = |p: P| (p[0] - self.at[0]).long(p[1] - self.at[1]);
        let (mut line, first, stop) = (r.line.clone(), to(r.line[0]) < 0.01, self.isle + 1.5);
        if first { line.reverse() }
        let mut last = self.at;
        while line.last().is_some_and(|p| to(*p) < stop) { last = line.pop()? }
        let from = *line.last()?;
        let k = (to(from) - stop) / (to(from) - to(last)).max(1e-6);
        line.push([from[0] + (last[0] - from[0]) * k, from[1] + (last[1] - from[1]) * k]);
        if first { line.reverse() }
        Some(Road { line, ..r.clone() })
    }
}
/// The walks round the circles, where the street has one: on both sides, and it goes all the way round; on one, and it goes as far
/// as the middle of the far side. The walk of the street runs into it in one curve, along the kerb's: what the map draws past where
/// that begins, straight on to the asphalt of the circle, is cut off. What the map has round the circle itself is left as it is.
/// Gives the new ones, and those of the old that are shorter now.
pub(crate) async fn walks(ends: &[(std::sync::Arc<Road>, End)], walks: &Ways) -> (Vec<Road>, std::collections::BTreeMap<usize, Road>) {
    let (mut out, mut cut) = (vec![], std::collections::BTreeMap::<usize, Road>::new());
    for (r, e) in ends.iter().filter(|e| e.1.circle && e.1.r >= e.0.half + WIDER - 1e-6) {
        breath().await;
        let mut line = r.line.clone();
        if (line[0][0] - e.at[0]).long(line[0][1] - e.at[1]) < 0.01 { line.reverse() }
        // `s` m back along the street, and the way out there
        let back = |mut s: f64| {
            for w in line.windows(2).rev() {
                let (d, l) = ([w[1][0] - w[0][0], w[1][1] - w[0][1]], (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]));
                if s <= l && l > 1e-6 { return Some(([w[1][0] - d[0] / l * s, w[1][1] - d[1] / l * s], [d[0] / l, d[1] / l])) }
                s -= l;
            }
            None
        };
        let near = |p: P, reach: f64, not: &[usize]| walks.edge_in(p[0], p[1], reach, |w| walks[w].name != "crossing" && !not.contains(&w));
        // on each side of the street: how far its walk is from the kerb, half its width, and the nearest place of it: which, where, and the way on
        let found = [-1.0, 1.0].map(|k| {
            let (mut gap, mut wide, mut n, mut first) = (0.0, 0.0, 0.0, None);
            for i in 0..16 {
                let Some((p, d)) = back(e.r + 1.5 * f64::from(i)) else { break };
                let q = [p[0] - d[1] * k * (r.half + 2.0), p[1] + d[0] * k * (r.half + 2.0)];
                let Some(h) = near(q, 3.0, &[]).filter(|h| (h.dir[0] * d[0] + h.dir[1] * d[1]).abs() > 0.8) else { continue };
                let aside = ((h.at[0] - p[0]) * -d[1] + (h.at[1] - p[1]) * d[0]) * k;
                let on = if h.dir[0] * d[0] + h.dir[1] * d[1] > 0.0 { h.dir } else { [-h.dir[0], -h.dir[1]] };
                (gap, wide, n) = (gap + aside - r.half, wide + walks[h.who].half, n + 1.0);
                first = first.or(Some((h.who, h.at, on)));
            }
            first.filter(|_| n >= 3.0).map(|f| (f64::max(gap / n, wide / n + 0.2).min(3.5), wide / n, f))
        });
        let Some((gap, half)) = found.iter().flatten().map(|f| (f.0, f.1)).reduce(|a, b| (a.0.min(b.0), a.1.max(b.1))) else { continue };
        let far = e.r + gap;
        // The curve from the walk of the street, which goes from `a` along `u`, into the one round the circle: its points, and the angle
        // it comes in at, round the middle from the way back. It is as far from the kerb's own curve as the walk is from the kerb.
        let tight = (TURN - gap).max(1.5);
        let turn = |k: f64, a: P, u: P| {
            let n = [-u[1] * k, u[0] * k];
            let v = [e.at[0] - a[0] - n[0] * tight, e.at[1] - a[1] - n[1] * tight];
            let (on, off) = (v[0] * u[0] + v[1] * u[1], (v[1] * u[0] - v[0] * u[1]).abs());
            let t = on - ((far + tight).powi(2) - off * off).max(0.0).sqrt();
            let c = [a[0] + u[0] * t + n[0] * tight, a[1] + u[1] * t + n[1] * tight];
            // (from straight at the walk to straight at the middle)
            let (to, from) = ([e.at[0] - c[0], e.at[1] - c[1]], [-n[0], -n[1]]);
            let l = to[0].long(to[1]).max(1e-6);
            let sweep = (from[0] * to[1] / l - from[1] * to[0] / l).atan2(from[0] * to[0] / l + from[1] * to[1] / l);
            let m = (sweep.abs() * tight / 0.7).ceil().max(3.0) as usize;
            let arc: Vec<P> = (0..=m).map(|i| { let (s, x) = (sweep * i as f64 / m as f64).sin_cos(); [c[0] + (from[0] * x - from[1] * s) * tight, c[1] + (from[0] * s + from[1] * x) * tight] }).collect();
            let v = [c[0] - e.at[0], c[1] - e.at[1]];
            (t, arc, ((v[1] * e.out[0] - v[0] * e.out[1]) * k).atan2(-(v[0] * e.out[0] + v[1] * e.out[1])))
        };
        // a walk of the map that ends at the circle: it stops where the curve begins, and is one line with that
        let mut ours: Vec<usize> = vec![];
        let mut lead = |k: f64, f: &Option<(f64, f64, (usize, P, P))>| -> (Vec<P>, f64, bool) {
            let plain = (vec![], ((r.half + gap) / far).min(1.0).asin(), false);
            let Some((_, _, (who, a, u))) = *f else { return plain };
            let mut old = cut.get(&who).map_or_else(|| walks[who].line.clone(), |r| r.line.clone());
            let gone = |p: &P| (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1];
            let side = |p: &P| ((p[0] - a[0]) * -u[1] + (p[1] - a[1]) * u[0]).abs();
            let at = |p: &P| (p[0] - e.at[0]).long(p[1] - e.at[1]);
            let first = at(&old[0]) < at(&old[old.len() - 1]);
            if first { old.reverse() }
            let (t, arc, angle) = turn(k, a, u);
            let last = old[old.len() - 1];
            // (it goes on round the circle by itself, or somewhere else)
            if at(&last) > far + 4.0 || side(&last) > 2.0 || gone(&last) < t - 8.0 || !t.is_finite() { return plain }
            while old.len() > 1 && gone(&old[old.len() - 1]) > t - 0.5 && at(&old[old.len() - 1]) < far + 25.0 { old.pop(); }
            if old.len() < 2 && gone(&old[0]) > t - 0.5 { return plain }
            old.push([a[0] + u[0] * t, a[1] + u[1] * t]);
            if first { old.reverse() }
            cut.insert(who, Road { line: old, ..(*walks[who]).clone() });
            ours.push(who);
            (arc, angle, true)
        };
        let (one, both) = (if found[1].is_some() { 1.0 } else { -1.0 }, found.iter().all(|f| f.is_some()));
        let side = |k: f64| &found[usize::from(k > 0.0)];
        let (mut path, from, joined) = lead(one, side(one));
        let (tail, end, shut) = if both { lead(-one, side(-one)) } else { (vec![], std::f64::consts::PI, false) };
        let to = if both { std::f64::consts::TAU - end } else { end };
        let round = |a: f64| { let (s, c) = a.sin_cos(); [e.at[0] - e.out[0] * far * c - e.out[1] * one * far * s, e.at[1] - e.out[1] * far * c + e.out[0] * one * far * s] };
        let n = ((to - from) * far / 1.5).ceil().max(4.0) as usize;
        path.extend((usize::from(joined)..=n - usize::from(shut)).map(|i| round(from + (to - from) * i as f64 / n as f64)));
        path.extend(tail.into_iter().rev());
        // (up to the middle of the mapped one, so that no gap is left)
        let walk = |p: P, reach: f64| near(p, reach, &ours);
        let free: Vec<bool> = path.iter().map(|p| walk(*p, 0.6).is_none()).collect();
        let mut i = 0;
        while i < path.len() {
            if !free[i] { i += 1; continue }
            let first = i;
            while i < path.len() && free[i] { i += 1 }
            let mut run = path[first..i].to_vec();
            let meet = |p: P| walk(p, 3.0).map(|h| h.at);
            if !(first == 0 && joined) { if let Some(q) = meet(run[0]) { run.insert(0, q) } }
            if !(i == path.len() && shut) { if let Some(q) = meet(run[run.len() - 1]) { run.push(q) } }
            if run.windows(2).map(|w| (w[1][0] - w[0][0]).long(w[1][1] - w[0][1])).sum::<f64>() > 3.0 { out.push(Road { name: "sidewalk".into(), line: run, half, ..Road::default() }) }
        }
    }
    (out, cut)
}

#[cfg(test)]
mod tests {
    use crate::plan::{Plan, Road};
    use piedmont_core::Long;
    use serde_json::json;
    /// A made-up place: a street from west to east with a walk on both sides, and off it, to the north, what the bake has only as stubs: a
    /// street of two carriageways into a car park, a short court, one that is cut off, and a track.
    fn place(walk: bool) -> Plan {
        let up = |x: f64, to: f64| (0..=(to / 4.0) as i32).map(|i| json!([x, f64::from(i) * 4.0, 0.0])).collect::<Vec<_>>();
        let stub = |x: f64, to: f64, class: &str, one: bool| json!({ "highway": class, "name": "Made Up Way", "lanes": 2, "oneway": if one { json!("yes") } else { json!(null) }, "coords": up(x, to) });
        let beside = |y: f64| json!({ "kind": "sidewalk", "width_m": 1.5, "coords": [[-200.0, y, 0.0], [200.0, y, 0.0]] });
        Plan::read(&json!({
            "branches": [{ "id": "r1", "name": "Long Street", "highway": "residential", "lanes": 2, "coords": [[-200.0, 0.0, 0.0], [200.0, 0.0, 0.0]] }],
            "stubs": [stub(-3.7, 36.0, "unclassified", true), stub(3.7, 36.0, "unclassified", true), stub(80.0, 40.0, "residential", false), stub(-80.0, 60.0, "residential", false), stub(-140.0, 40.0, "track", false)],
            "sidewalks": if walk { json!([beside(6.4), beside(-6.4)]) } else { json!([]) },
            "driveways": [{ "service": "parking_aisle", "width_m": 5, "coords": [[-30.0, 37.0, 0.0], [30.0, 37.0, 0.0]] }],
            "parking": [{ "kind": "surface", "ring": [[-30.0, 34.5], [30.0, 34.5], [30.0, 90.0], [-30.0, 90.0]] }],
        }))
    }
    fn stubs(p: &Plan) -> Vec<&Road> { p.roads.iter().map(|r| &**r).filter(|r| r.stub && !r.round).collect() }
    #[test]
    fn a_street_that_is_only_a_stub_is_a_street() {
        let p = place(true);
        let all = stubs(&p);
        assert_eq!(all.len(), 4);
        // as wide as another of its class, and kerbed; the track is the lane it was
        assert!(all.iter().all(|r| r.kerbed && (r.half - 3.96).abs() < 1e-9), "{all:?}");
        assert_eq!(p.paths.iter().filter(|r| r.name.is_empty()).count(), 1);
        // the two carriageways are one street, with no strip of grass between them
        for y in 8..34 { for x in -7..=7 { assert!(p.kerb(f64::from(x), -f64::from(y)).is_some_and(|d| d <= 0.0), "{x} {y}") } }
        // and the traffic is not told of a way that leads nowhere
        let mut said = String::new();
        for r in p.roads.iter() { r.say(&mut said) }
        assert_eq!(said.lines().count(), 1, "{said}");
    }
    #[test]
    fn a_stub_is_round_only_where_nothing_goes_on() {
        // the court's far end: not where it meets the street, not at the car park, and not where the bake cut it off
        let round: Vec<[f64; 2]> = place(true).roads.iter().filter(|r| r.round).map(|r| r.line[0].map(f64::round)).collect();
        assert_eq!(round, [[80.0, -40.0]]);
    }
    #[test]
    fn a_stub_ends_in_the_middle_of_the_road_it_comes_off() {
        let of = |from: f64| { let p = Plan::read(&json!({ "branches": [{ "id": "r1", "highway": "residential", "lanes": 2, "coords": [[-90.0, 0.0, 0.0], [90.0, 0.0, 0.0]] }],
            "stubs": [{ "highway": "residential", "lanes": 2, "coords": [[0.0, from, 0.0], [0.0, 4.0, 0.0], [0.0, 20.0, 0.0], [0.0, 40.0, 0.0]] }] })); let r = stubs(&p)[0].clone(); (r.line[0][1], r.line[r.line.len() - 1][1]) };
        assert_eq!(of(-1.5), (0.0, -40.0));
        assert_eq!(of(0.0), (0.0, -40.0));
        // one that comes short of it, and one that goes on on the other side, are left as they are
        assert_eq!(of(1.0), (-1.0, -40.0));
        assert_eq!(of(-11.0), (11.0, -40.0));
    }
    #[test]
    fn a_street_ends_open_where_a_car_park_lies_before_it() {
        let of = |more: serde_json::Value| { let mut m = json!({ "branches": [{ "id": "r1", "highway": "residential", "lanes": 2, "coords": [[0.0, 0.0, 0.0], [100.0, 0.0, 0.0]], "dead_ends": [{ "s": 100.0, "kind": "cul_de_sac", "radius_m": 9, "source": "assumed" }] }] }); for (k, v) in more.as_object().unwrap() { m[k] = v.clone() } Plan::read(&m).roads.iter().filter(|r| r.round).count() };
        assert_eq!(of(json!({})), 1);
        assert_eq!(of(json!({ "parking": [{ "kind": "surface", "ring": [[101.0, -20.0], [150.0, -20.0], [150.0, 20.0], [101.0, 20.0]] }] })), 0);
        assert_eq!(of(json!({ "driveways": [{ "service": "alley", "width_m": 5, "coords": [[100.0, 0.0, 0.0], [140.0, 0.0, 0.0]] }] })), 0);
        // (the drive of a house at the end is only a drive)
        assert_eq!(of(json!({ "driveways": [{ "service": "driveway", "width_m": 3, "coords": [[100.0, 0.0, 0.0], [120.0, 0.0, 0.0]] }] })), 1);
    }
    #[test]
    fn the_traffic_is_told_of_a_street_once() {
        let p = Plan::read(&json!({ "branches": [
            { "id": "r1", "highway": "residential", "lanes": 2, "coords": [[0.0, 0.0, 0.0], [200.0, 0.0, 0.0]], "dead_ends": [{ "s": 200.0, "kind": "cul_de_sac", "radius_m": 9, "source": "assumed" }] },
            { "id": "r2", "highway": "residential", "lanes": 2, "coords": [[100.0, 0.0, 0.0], [100.0, 200.0, 0.0]] }] }));
        assert_eq!(p.roads.iter().filter(|r| r.round).count(), 1);
        let mut said = String::from("W 3.6\n");
        for r in p.roads.iter() { r.say(&mut said) }
        Road { link: true, ..(*p.roads[0]).clone() }.say(&mut said);
        assert_eq!(said.lines().filter(|l| l.starts_with("R r1 ")).count(), 1, "{said}");
        said += "J 100 0 none -\nA r1 100 1 0 1 94 0\nA r1 100 -1 0 1 106 0\nA r2 0 -1 1 0 100 6\n";
        // the junction is half way along the street, and not at the mark for its round end
        let net = piedmont_core::net::Network::read(&said).unwrap();
        assert_eq!(net.arms.len(), 3);
        for a in &net.arms { let l = net.roads[a.road].length; assert!(l > 199.0 && a.line < l && a.out > 0.0, "{a:?} of {l} m") }
    }
    #[test]
    fn the_walk_goes_on_along_a_stub() {
        let p = place(true);
        let more: Vec<&Road> = p.walks.iter().map(|w| &**w).filter(|w| (w.line[0][0] - w.line[w.line.len() - 1][0]).abs() < 3.0).collect();
        let at = |x: f64| more.iter().filter(|w| (w.line[1][0] - x).abs() < 0.1).map(|w| w.length()).sum::<f64>();
        // on the outer sides of the two carriageways, as far as the car park, and on both sides of the others
        for x in [-10.1, 10.1, 73.6, 86.4, -86.4, -73.6] { assert!(at(x) > 25.0, "{x}: {} of {more:?}", at(x)) }
        assert_eq!(more.len(), 6);
        for w in &more { for q in &w.line { assert!(!p.parked(q[0], q[1]) && p.kerb(q[0], q[1]).is_none_or(|d| d > 0.7), "{q:?}") } }
        // none on the asphalt between them, none by a track, and none where the street has none
        assert!(more.iter().all(|w| w.line[1][0].abs() > 9.0 && (w.line[1][0] + 140.0).abs() > 20.0));
        assert!(place(false).walks.is_empty());
        // each begins at the walk it comes off, so that there is no gap
        for w in &more { assert!(w.line.iter().any(|q| [6.4f64, -6.4].iter().any(|y| (q[1] + y).abs().long(0.0) < 0.01)), "{w:?}") }
    }
}
