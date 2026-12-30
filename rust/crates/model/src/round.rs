//! What in a model is round: the shapes that could be a wheel, before anybody asks which of them are (`rig/round.ts`).
use crate::{shape::*, words::{is_scenery, says, Kind, Said}, Pace};
use std::collections::HashSet;

/// something round about an axis, in the model's own space and units. `round`: 1 a circle, 0.71 a square; `node`: where
/// it was seen, for its name; `named`: a wheel by its name
#[derive(Clone, Debug)]
pub struct Round { pub at: V, pub axis: V, pub radius: f64, pub width: f64, pub round: f64, pub pieces: Vec<usize>, pub node: usize, pub named: bool, pub left: Option<bool>, pub front: Option<bool> }

const DIRS: usize = 24;
/// outlines under this are no wheel: a hexagon has 0.87, a square 0.71
const ROUND: f64 = 0.84;

/// a set of points seen along an axis: how round, how big, how thick. None when it is plainly not round
async fn about(sets: &[&[V]], axis: V, pace: &Pace) -> Option<Round> {
    let a = unit(axis);
    let u = unit(if a[1].abs() < 0.9 { cross(a, [0.0, 1.0, 0.0]) } else { cross(a, [1.0, 0.0, 0.0]) });
    let v = cross(a, u);
    let mut b = NOWHERE;
    for s in sets { for c in s.chunks(4096) { for p in c { grow(&mut b, [dot(*p, u), dot(*p, v), dot(*p, a)]) } pace.did(c.len()).await } }
    let (w, h) = (b.1[0] - b.0[0], b.1[1] - b.0[1]);
    if !(w > 0.0 && h > 0.0) || w.min(h) / w.max(h) < ROUND { return None }
    let c = [0, 1, 2].map(|i| (b.0[i] + b.1[i]) / 2.0);
    let ways: [[f64; 2]; DIRS] = std::array::from_fn(|i| { let (s, c) = (i as f64 * std::f64::consts::PI / DIRS as f64).sin_cos(); [c, s] });
    let mut far = [f64::NEG_INFINITY; DIRS * 2];
    for s in sets { for ch in s.chunks(1024) {
        for p in ch { let (x, y) = (dot(*p, u) - c[0], dot(*p, v) - c[1]); for (k, w) in ways.iter().enumerate() { let d = x * w[0] + y * w[1]; if d > far[k] { far[k] = d } if -d > far[k + DIRS] { far[k + DIRS] = -d } } }
        pace.did(ch.len() * 8).await
    } }
    let (lo, hi) = far.iter().fold((f64::INFINITY, 0.0f64), |(l, h), d| (l.min(*d), h.max(*d)));
    if lo / hi < ROUND { return None }
    Some(Round { at: [0, 1, 2].map(|i| u[i] * c[0] + v[i] * c[1] + a[i] * c[2]), axis: a, radius: hi, width: b.1[2] - b.0[2], round: lo / hi, pieces: vec![], node: 0, named: false, left: None, front: None })
}
/// the direction a cloud of points is unlike in from the other two: a wheel's axle, however it is turned
fn odd_axis(p: &[V]) -> V {
    let n = p.len() as f64;
    let m = [0, 1, 2].map(|k| p.iter().map(|q| q[k]).sum::<f64>() / n);
    let mut s = [[0.0; 3]; 3];
    for q in p { for r in 0..3 { for c in 0..3 { s[r][c] += (q[r] - m[r]) * (q[c] - m[c]) / n } } }
    // Jacobi's rotations: three of them, a few times over
    let mut v = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0f64]];
    for _ in 0..8 { for (a, b) in [(0, 1), (0, 2), (1, 2)] {
        if f64::abs(s[a][b]) < 1e-18 { continue }
        let (d, c) = (0.5 * (2.0 * s[a][b]).atan2(s[b][b] - s[a][a])).sin_cos();
        for r in &mut s { let (x, y) = (r[a], r[b]); (r[a], r[b]) = (c * x - d * y, d * x + c * y) }
        for k in 0..3 { let (x, y) = (s[a][k], s[b][k]); (s[a][k], s[b][k]) = (c * x - d * y, d * x + c * y) }
        for r in &mut v { let (x, y) = (r[a], r[b]); (r[a], r[b]) = (c * x - d * y, d * x + c * y) }
    } }
    let mut e = [0, 1, 2];
    e.sort_by(|a, b| s[*a][*a].total_cmp(&s[*b][*b]));
    let odd = if s[e[1]][e[1]] - s[e[0]][e[0]] > s[e[2]][e[2]] - s[e[1]][e[1]] { e[0] } else { e[2] };
    unit([v[0][odd], v[1][odd], v[2][odd]])
}
/// what of the model counts: not the floor it stands on, nor its coarser copies
pub fn counted(t: &Tree, pieces: &[Piece]) -> Vec<bool> {
    let mut out = vec![true; t.nodes.len()];
    for (i, n) in t.nodes.iter().enumerate() { out[i] = n.parent.is_none_or(|p| out[p]) && !is_scenery(&n.name) }
    // a name that leaves nothing is no use
    let some = pieces.iter().any(|p| out[p.node]);
    pieces.iter().map(|p| !some || out[p.node]).collect()
}
/// how far below its middle something round reaches, leaning or not
pub fn depth(r: &Round, up: V) -> f64 { let s = dot(r.axis, up).abs().min(1.0); r.radius * (1.0 - s * s).sqrt() + r.width / 2.0 * s }

/// everything round, tyre and rim and disc brought together where they share an axle and a place on it
pub async fn round_things(t: &Tree, pieces: &[Piece], used: impl Fn(usize) -> bool, size: f64, pace: &Pace) -> Vec<Round> {
    let mut out = vec![];
    let (mut under, mut mesh) = (vec![vec![]; t.nodes.len()], vec![vec![]; t.nodes.len()]);
    for (i, p) in pieces.iter().enumerate().filter(|p| used(p.0)) {
        mesh[p.node].push(i);
        let mut n = Some(p.node);
        while let Some(k) = n { under[k].push(i); n = t.nodes[k].parent }
        pace.did(8).await
    }
    let extent = |i: usize| len(sub(pieces[i].max, pieces[i].min));
    // a wheel of many loose pieces is round only as a whole; its biggest piece knows the axle best: the tyre
    let mut looks: Vec<(Vec<usize>, usize, bool)> = pieces.iter().enumerate().filter(|(i, p)| used(*i) && p.points.len() >= 6).map(|(i, p)| (vec![i], p.node, p.points.len() > 20)).collect();
    for (n, list) in under.into_iter().enumerate().filter(|l| l.1.len() > 1 && l.1.len() < 20_000) {
        if mesh[n].len() > 1 && mesh[n].len() < list.len() { looks.push((mesh[n].clone(), n, true)) }
        looks.push((list, n, true));
    }
    for (list, node, lead) in looks {
        let mut b = NOWHERE;
        for i in &list { grow(&mut b, pieces[*i].min); grow(&mut b, pieces[*i].max) }
        let most = sub(b.1, b.0).into_iter().fold(0.0, f64::max);
        pace.did(list.len()).await;
        if list.iter().map(|i| pieces[*i].points.len()).sum::<usize>() < 6 || most < size * 0.03 || most > size * 0.7 { continue }
        let sets: Vec<&[V]> = list.iter().map(|i| &pieces[*i].points[..]).collect();
        let flat = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
        // a node's own three axes, for one that stands turned
        let m = &t.nodes[node].world;
        let own = [0, 4, 8].map(|c| [m[c], m[c + 1], m[c + 2]]).into_iter().filter(|a| len(*a) > 0.0).map(unit);
        let extra = lead.then(|| { let big = list.iter().copied().fold(list[0], |a, b| if extent(b) > extent(a) { b } else { a }); odd_axis(&pieces[big].points) });
        let turned: Vec<V> = own.chain(extra).filter(|a| flat.iter().all(|b| dot(*a, *b).abs() < 0.9995)).collect();
        let mut best: Option<Round> = None;
        for a in flat.into_iter().chain(turned) {
            let Some(r) = about(&sets, a, pace).await else { continue };
            if r.width <= r.radius * 1.9 && r.radius > size * 0.012 && best.as_ref().is_none_or(|b| r.round > b.round + 0.004 || r.round > b.round - 0.004 && r.width < b.width) { best = Some(r) }
        }
        let Some(best) = best else { continue };
        let said = said_up(t, node);
        out.push(Round { pieces: list, node, named: said.kind == Some(Kind::Wheel) && !said.disc, left: said.left, front: said.front, ..best })
    }
    out
}
/// what the names say, its own first and then those above it: one may say `wheel` and the other `front left`
pub fn said_up(t: &Tree, node: usize) -> Said {
    let (mut out, mut at, mut n) = (Said::default(), Some(node), 0);
    while let Some(i) = at.filter(|_| n < 6) {
        let s = says(&t.nodes[i].name);
        if out.kind.is_none() && s.kind.is_some() { (out.kind, out.disc) = (s.kind, s.disc) } else if s.kind == Some(Kind::Not) { out.kind = s.kind } else if out.disc && s.kind == Some(Kind::Wheel) && !s.disc { out.disc = false }
        out.front = out.front.or(s.front);
        out.left = out.left.or(s.left);
        (at, n) = (t.nodes[i].parent, n + 1);
    }
    out
}
/// those that share an axle and a place on it are one wheel: the biggest first, and what is smaller goes to it
pub fn together(all: Vec<Round>) -> Vec<Round> {
    let mut all = all;
    all.sort_by(|a, b| b.radius.total_cmp(&a.radius).then(b.round.total_cmp(&a.round)));
    let mut out: Vec<(Round, HashSet<usize>)> = vec![];
    for r in all {
        let home = out.iter_mut().find(|(g, _)| {
            if dot(g.axis, r.axis).abs() < 0.94 { return false }
            let d = sub(r.at, g.at);
            let far = dot(d, g.axis);
            len(sub(d, g.axis.map(|v| v * far))) < g.radius * 0.16 && far.abs() - (g.width + r.width) / 2.0 < g.radius * 0.12
        });
        let Some((home, had)) = home else { let had = r.pieces.iter().copied().collect(); out.push((r, had)); continue };
        // a second tyre beside the first widens the wheel; a hub that sticks out does not
        let big = r.radius > home.radius * 0.8;
        if big {
            let d = dot(sub(r.at, home.at), home.axis);
            let (lo, hi) = ((-home.width / 2.0).min(d - r.width / 2.0), (home.width / 2.0).max(d + r.width / 2.0));
            home.at = [0, 1, 2].map(|k| home.at[k] + home.axis[k] * (lo + hi) / 2.0);
            home.width = hi - lo;
        }
        for i in r.pieces { if had.insert(i) { home.pieces.push(i) } }
        if big { home.round = home.round.max(r.round) }
        home.named |= r.named;
        home.left = home.left.or(r.left);
        home.front = home.front.or(r.front);
    }
    out.into_iter().map(|o| o.0).collect()
}
