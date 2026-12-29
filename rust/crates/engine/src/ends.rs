//! Where a street ends. A turning circle where the map has one, as large as there is room for, and the walk of the street
//! goes round it; anywhere else the street just stops, and its end is round.
//!
//! Looked at on the photographs of a town with 349 such ends: where the map says turning circle, the street's last point is the
//! middle of it, and it reaches 10 to 13 m, half of them 12 and more. Where the map says nothing there is seldom one: most of
//! those are courts and car parks that end where the paving does.
use crate::{files::breath, plan::{from_ring, Building, Road, Ways}};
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
/// Does a line come by its own end again, on the asphalt that is `half` to each side of it?
fn comes_home(line: &[P], at: P, half: f64) -> bool {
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
/// as the middle of the far side. What of it the map has already is left out.
pub(crate) async fn walks(ends: &[(std::sync::Arc<Road>, End)], walks: &Ways) -> Vec<Road> {
    let mut out = vec![];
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
        let walk = |p: P, reach: f64| walks.edge_in(p[0], p[1], reach, |w| walks[w].name != "crossing");
        // on each side of the street: how far its walk is from the kerb, and half its width
        let found = [-1.0, 1.0].map(|k| {
            let (mut gap, mut wide, mut n) = (0.0, 0.0, 0.0);
            for i in 0..8 {
                let Some((p, d)) = back(e.r + 3.0 + 3.0 * f64::from(i)) else { break };
                let q = [p[0] - d[1] * k * (r.half + 2.0), p[1] + d[0] * k * (r.half + 2.0)];
                let Some(h) = walk(q, 3.0).filter(|h| (h.dir[0] * d[0] + h.dir[1] * d[1]).abs() > 0.8) else { continue };
                let aside = ((h.at[0] - p[0]) * -d[1] + (h.at[1] - p[1]) * d[0]) * k;
                (gap, wide, n) = (gap + aside - r.half, wide + walks[h.who].half, n + 1.0);
            }
            (n >= 2.0).then(|| (f64::max(gap / n, wide / n + 0.2).min(3.5), wide / n))
        });
        let Some((gap, half)) = found.iter().flatten().copied().reduce(|a, b| (a.0.min(b.0), a.1.max(b.1))) else { continue };
        let (far, aside) = (e.r + gap, r.half + gap);
        // The kerb goes from the street into the circle on a radius, and the walk along it: `turn` is round what, `m` back and aside.
        // `from`: where that ends, by the angle round the middle from the way back.
        let turn = [((e.r + TURN).powi(2) - (r.half + TURN).powi(2)).max(0.0).sqrt(), r.half + TURN];
        let (from, tight) = (turn[1].atan2(turn[0]), (TURN - gap).max(0.0));
        let lead = |k: f64| {
            let mut l: Vec<P> = (1..=7).rev().filter_map(|i| back(turn[0] + 2.0 * f64::from(i)).map(|(p, d)| [p[0] - d[1] * k * aside, p[1] + d[0] * k * aside])).collect();
            // (from straight at the street to straight at the middle)
            let sweep = std::f64::consts::FRAC_PI_2 - from;
            for i in 0..4 { let a = sweep * f64::from(i) / 4.0; let (b, o) = (turn[0] - tight * a.sin(), turn[1] - tight * a.cos()); l.push([e.at[0] - e.out[0] * b - e.out[1] * k * o, e.at[1] - e.out[1] * b + e.out[0] * k * o]) }
            l
        };
        let round = |k: f64, a: f64| { let (s, c) = a.sin_cos(); [e.at[0] - e.out[0] * far * c - e.out[1] * k * far * s, e.at[1] - e.out[1] * far * c + e.out[0] * k * far * s] };
        let (one, both) = (if found[1].is_some() { 1.0 } else { -1.0 }, found.iter().all(|f| f.is_some()));
        let to = if both { std::f64::consts::TAU - from } else { std::f64::consts::PI };
        let n = ((to - from) * far / 1.5).ceil().max(4.0) as usize;
        let mut path = lead(one);
        path.extend((0..=n).map(|i| round(one, from + (to - from) * i as f64 / n as f64)));
        if both { path.extend(lead(-one).into_iter().rev()) }
        // (up to the middle of the mapped one, so that no gap is left)
        let free: Vec<bool> = path.iter().map(|p| walk(*p, 0.6).is_none()).collect();
        let mut i = 0;
        while i < path.len() {
            if !free[i] { i += 1; continue }
            let first = i;
            while i < path.len() && free[i] { i += 1 }
            let mut run = path[first..i].to_vec();
            let meet = |p: P| walk(p, 3.0).map(|h| h.at);
            if let Some(q) = meet(run[0]) { run.insert(0, q) }
            if let Some(q) = meet(run[run.len() - 1]) { run.push(q) }
            if run.windows(2).map(|w| (w[1][0] - w[0][0]).long(w[1][1] - w[0][1])).sum::<f64>() > 3.0 { out.push(Road { name: "sidewalk".into(), line: run, half, ..Road::default() }) }
        }
    }
    out
}
