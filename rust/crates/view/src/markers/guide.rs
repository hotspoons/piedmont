//! What the road itself says of the way there: chevrons before a gate, and boards on the outside of a bend. Both by rule, and neither where a
//! road, a drive or a pavement would have them in its way.
use super::{floor, forms::{Form, Forms}, lay};
use crate::props::put;
use piedmont_engine::{plan::Plan, race::Gate, route::Ahead, site::Site, World};
use piedmont_render::Thing;

type P = [f64; 2];
/// m: how far before a gate the last chevron is, from one to the next, and how many there are
const LAST: f64 = 9.0;
const STEP: f64 = 8.5;
const MANY: usize = 8;
/// m: how wide one is, and how long
const SIZE: P = [3.2, 2.5];
/// m: a bend that needs boards is at most so wide round, and rad: it turns at least that much
const ROUND: f64 = 62.0;
const TURNS: f64 = 0.6;
/// m: between two boards, and how far along the way they are put up
const APART: f64 = 9.0;
const AHEAD: f64 = 450.0;
/// m: a place on the way that is so near a turn onto another road is no bend
const TURN: f64 = 22.0;

fn long(v: P) -> f64 { v[0].hypot(v[1]) }
/// Does another road cross here, or come in? One that goes on the same way is the same road.
fn crossed(plan: &Plan, p: P, dir: P, who: usize, room: f64) -> bool {
    plan.roads.edge_in(p[0], p[1], room, |i| i != who && plan.roads.line_of(i, p, 40.0).is_none_or(|d| (d[0] * dir[0] + d[1] * dir[1]).abs() < 0.85)).is_some()
}
/// The chevrons on the road before a gate, the nearest to it first: back along that road, for as long as it is one.
pub(super) fn chevrons(w: &World, f: &Forms, g: &Gate) -> Vec<Thing> {
    let Some(site) = &w.site else { return vec![] };
    let (m, n) = (g.mid(), g.way());
    let (mut p, mut dir, mut out) = ([m[0], -m[1]], [n[0], -n[1]], vec![]);
    // (a gate stands a little to one side of its road's middle: the chevrons go there with it)
    let mut by = None;
    for i in 0..MANY {
        let d = if i == 0 { LAST } else { STEP };
        let q = [p[0] - dir[0] * d, p[1] - dir[1] * d];
        let Some(h) = site.plan.roads.line(q[0], q[1], 9.0) else { break };
        let k = h.dir[0] * dir[0] + h.dir[1] * dir[1];
        if k.abs() < 0.6 { break }
        dir = h.dir.map(|v| v * k.signum());
        let right = [-dir[1], dir[0]];
        let by = *by.get_or_insert_with(|| ((q[0] - h.at[0]) * right[0] + (q[1] - h.at[1]) * right[1]).clamp(-1.5, 1.5));
        p = [h.at[0] + right[0] * by, h.at[1] + right[1] * by];
        if h.d > -SIZE[0] / 2.0 || crossed(&site.plan, p, dir, h.who, 1.5) { continue }
        let Some(y) = floor(w, p[0], p[1]) else { continue };
        out.push(lay(f.of(Form::Chevron), p, dir, SIZE, 0.05, &|x, z| floor(w, x, z).unwrap_or(y), [1.0; 3]))
    }
    out
}

/// a board that stands on a bend: where, which way whoever reads it goes, and does the road go to their right
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Sign { pub at: P, pub dir: P, pub right: bool }
/// Where a way bends so much that somebody has to be told: places on its line every few metres, how it runs there, and to which side it goes. By how it turns over
/// some twenty metres; where it turns onto another road is not one of them.
pub(super) fn bends(a: &Ahead, from: f64, to: f64) -> Vec<Sign> {
    const WINDOW: f64 = 11.0;
    const D: f64 = 3.0;
    let Some(end) = a.s.last().copied() else { return vec![] };
    let at = |d: f64| a.at(d).map(|p| [p[0], -p[1]]);
    let way = |d: f64, e: f64| { let (p, q) = (at(d)?, at(e)?); let v = [q[0] - p[0], q[1] - p[1]]; let l = long(v); (l > 0.5).then(|| [v[0] / l, v[1] / l]) };
    // rad to a metre, more than nothing to the right
    let turn = |d: f64| Some({ let (p, q) = (way(d - WINDOW, d)?, way(d, d + WINDOW)?); (p[0] * q[1] - p[1] * q[0]).atan2(p[0] * q[0] + p[1] * q[1]) / WINDOW });
    let (mut out, mut run): (Vec<Sign>, Vec<(f64, f64)>) = (vec![], vec![]);
    let mut close = |run: &mut Vec<(f64, f64)>| {
        let all: f64 = run.iter().map(|r| r.1.abs() * D).sum();
        if let (true, Some(first), Some(last)) = (all >= TURNS, run.first(), run.last()) {
            let (first, last, right) = (first.0, last.0, run[0].1 > 0.0);
            let n = ((last - first) / APART).round().clamp(2.0, 6.0);
            // (the first of them stands where the bend begins, and all look at who comes)
            for i in 0..=n as i32 { let d = first + (last - first) * f64::from(i) / n; if let (Some(p), Some(dir)) = (at(d), way((d - 18.0).max(0.0), d)) { out.push(Sign { at: p, dir, right }) } }
        }
        run.clear()
    };
    let mut d = (from / D).ceil().max(1.0) * D;
    while d < to.min(end) {
        let k = turn(d).filter(|k| k.abs() > 1.0 / ROUND && a.turns.iter().all(|t| (t - d).abs() > TURN));
        match k { Some(k) if run.last().is_none_or(|r| r.1.signum() == k.signum()) => run.push((d, k)), Some(k) => { close(&mut run); run.push((d, k)) } None => close(&mut run) }
        d += D
    }
    close(&mut run);
    out
}
/// The place for one beside its road: outside of the bend, off all that is driven and walked on, and not in a house. None: there is no such place near by.
fn beside(site: &Site, s: &Sign) -> Option<P> {
    let plan = &site.plan;
    let out = if s.right { [s.dir[1], -s.dir[0]] } else { [-s.dir[1], s.dir[0]] };
    let road = plan.roads.line(s.at[0], s.at[1], 12.0)?;
    if crossed(plan, s.at, road.dir, road.who, 6.0) { return None }
    // (where there is a kerb there may be a pavement behind it)
    let clear = if plan.roads[road.who].kerbed { 2.7 } else { 1.3 };
    (3..18).map(f64::from).map(|d| [s.at[0] + out[0] * d, s.at[1] + out[1] * d]).find(|p| plan.edge_in(p[0], p[1], clear).is_none() && !plan.parked(p[0], p[1]) && !plan.inside(p[0], p[1], 1.0))
}
/// the boards of a way, put up once for each stretch of it
#[derive(Default)]
pub(super) struct Bends { of: Option<(u32, i64, usize)>, boards: Vec<Thing> }
impl Bends {
    pub fn boards(&mut self, w: &World, f: &Forms) -> Vec<Thing> {
        let (Some(a), Some(site)) = (w.get::<Ahead>().filter(|a| a.line.len() > 2), &w.site) else { (self.of, self.boards) = (None, vec![]); return vec![] };
        // (anew every hundred metres, and when more of the map is there)
        let now = (a.stamp, (a.along / 100.0) as i64, site.tiles.len());
        if self.of != Some(now) {
            self.of = Some(now);
            self.boards = bends(a, a.along - 60.0, a.along + AHEAD).iter().filter_map(|s| {
                let p = beside(site, s)?;
                let y = floor(w, p[0], p[1])?;
                Some(put(f.of(if s.right { Form::BendRight } else { Form::BendLeft }), [p[0], y, p[1]], (-s.dir[0]).atan2(-s.dir[1]), [1.0; 3], [0.5; 3]))
            }).collect()
        }
        self.boards.clone()
    }
}
