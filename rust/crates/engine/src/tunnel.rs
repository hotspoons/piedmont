//! Where a road runs under the earth (`world/tunnels.ts`, `world/dryroads.ts`). The ground of a map is one height a place,
//! and over a tunnel that is the earth on top of it. So a tunnel is a deck that lies below the ground: its road is none of
//! what lies on the hill, and the hill, drawn and solid, is cut open only where the road goes in. Between stand walls and
//! a roof, with lamps, and a headwall round the hole. Two roads that share a tunnel have no wall between them.
use crate::{bridge::{Deck, Decks, Row}, bridgework::Face, plan::Plan, site::SEA, water::fall};
use piedmont_core::Long;
use serde_json::Value;

type P = [f64; 2];
type S = [f64; 3];
/// from the pavement's edge to the wall: a kerbed ledge
pub const LEDGE: f64 = 0.7;
const LEDGE_HIGH: f64 = 0.22;
/// the roof over the road, and the least it is let down to where the earth is thin
pub const ROOM: f64 = 5.2;
pub const ROOM_LEAST: f64 = 4.4;
/// The earth climbs from the road to the hill within a few metres: this far either side of its end the ground is cut, and
/// as far out of it the road is still the tunnel's own.
pub const CUT: f64 = 8.0;
const WING: f64 = 3.0;
/// a headwall is no higher than this over the road
const HEAD: f64 = ROOM + 5.0;
/// two roads no further apart in height share a tunnel
const SAME: f64 = 3.0;
/// m between two lamps
const EACH: f64 = 10.0;

// The light of the sky reaches in here as if there were no hill, so all of it is darker than its paint.
const WALL: S = [0.61, 0.607, 0.584];
const LOW: S = [0.5, 0.495, 0.478];
const ROOF: S = [0.33, 0.33, 0.33];
const KERB: S = [0.54, 0.535, 0.52];
const FACE: S = [0.77, 0.755, 0.73];

/// Where the ground is cut open: the middle of the hole, the way in, how high the road lies there and how it climbs going in, half how wide the hole is, how high,
/// and from where to where along the way in. Inside it is cut as high as the roof, and outside as high as the headwall, which the earth would hang down before.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Mouth { pub at: P, pub way: P, pub y: f64, pub slope: f64, pub half: f64, pub high: f64, pub long: P }
impl Mouth {
    /// A place is in the hole where all of these are more than nothing: they are how far it is from each of its six sides.
    pub fn sides(&self, p: S) -> [f64; 6] {
        let d = [p[0] - self.at[0], p[2] - self.at[1]];
        let (u, v) = (d[0] * self.way[0] + d[1] * self.way[1], d[1] * self.way[0] - d[0] * self.way[1]);
        let h = p[1] - self.y - self.slope * u;
        [u - self.long[0], self.long[1] - u, v + self.half, self.half - v, h - 0.03, self.high - h]
    }
    /// The hole as whoever is inside sees it, foot to roof; none for whoever is outside.
    pub fn from_inside(&self, e: S) -> Option<[S; 4]> {
        let d = [e[0] - self.at[0], e[2] - self.at[1]];
        (self.long[0] == 0.0 && d[0] * self.way[0] + d[1] * self.way[1] > 0.0).then(|| [(-1.0, -1.0), (1.0, -1.0), (1.0, ROOM), (-1.0, ROOM)].map(|(s, h)| [self.at[0] - self.way[1] * s * self.half, self.y + h, self.at[1] + self.way[0] * s * self.half]))
    }
    pub fn has(&self, p: S) -> bool { self.sides(p).iter().all(|s| *s > 0.0) }
    pub fn near(&self, p: P, by: f64) -> bool { (self.at[0] - p[0]).long(self.at[1] - p[1]) < CUT + self.half + by }
}
/// a stretch of road that lies lower than the sea, and dry: from where to where, and how far beside it no sea is
#[derive(Clone, Copy, Debug)]
pub struct Dry { pub a: P, pub b: P, pub half: f64 }
impl Dry {
    pub fn off(&self, x: f64, z: f64) -> f64 {
        let d = [self.b[0] - self.a[0], self.b[1] - self.a[1]];
        let t = (((x - self.a[0]) * d[0] + (z - self.a[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1]).max(0.01)).clamp(0.0, 1.0);
        (x - self.a[0] - d[0] * t).long(z - self.a[1] - d[1] * t) - self.half
    }
}
/// The stretches of a road that are lower than the sea and on no bridge. `line`: its points, how far along and how high each is.
pub(crate) fn dry(line: &[(P, f64, f64)], up: f64, half: f64, over: impl Fn(f64) -> bool) -> Vec<Dry> {
    let low = |p: &(P, f64, f64)| p.2 + up < fall(p.0[0], p.0[1]) + SEA && !over(p.1);
    // (past the pavement are its walls, or the foot of a bank)
    let mut out: Vec<(Dry, f64)> = vec![];
    for w in line.windows(2) {
        if !low(&w[0]) && !low(&w[1]) { continue }
        match out.last_mut() {
            // as one with the last where that goes on straight
            Some((d, from)) if d.b == w[0].0 && w[1].1 - *from < 60.0 && Dry { a: d.a, b: w[1].0, half: 0.0 }.off(d.b[0], d.b[1]) < 0.3 => d.b = w[1].0,
            _ => out.push((Dry { a: w[0].0, b: w[1].0, half: half + 5.0 }, w[0].1)),
        }
    }
    out.into_iter().map(|d| d.0).collect()
}

/// m: this far below the middle of a street its ground is still its own
const UNDER: f64 = 0.4;
/// Beside a circle above all, streets pass over the way into a tunnel, where the ground is cut open: whoever was on one fell in. So each end of a tunnel is told
/// how high over its road the lowest of them lies (`over_s`), and the cut stays below that. `roads`: as the map writes them.
pub(crate) fn streets_over(roads: &mut [Value]) {
    let n = |v: &Value| v.as_f64().unwrap_or(0.0);
    let spans = |b: &Value, k: &str| -> Vec<P> { b[k].as_array().into_iter().flatten().map(|e| [n(&e[0]), n(&e[1])]).collect() };
    if roads.iter().all(|b| spans(b, "under_s").is_empty()) { return }
    // its points, with how far along and how high each is
    let line = |b: &Value| {
        let mut out: Vec<(P, f64, f64)> = vec![];
        for c in b["coords"].as_array().into_iter().flatten() {
            let (p, Some(y)) = ([n(&c[0]), -n(&c[1])], c[2].as_f64()) else { return vec![] };
            let s = out.last().map_or(0.0, |l| l.1 + (p[0] - l.0[0]).long(p[1] - l.0[1]));
            out.push((p, s, y))
        }
        out
    };
    let lines: Vec<_> = roads.iter().map(line).collect();
    let wide: Vec<f64> = roads.iter().zip(&lines).map(|(b, l)| if l.len() < 2 { 0.0 } else { let r = crate::plan::road(b, l.iter().map(|p| p.0).collect()); r.half + r.off.abs() }).collect();
    // where each is on no ground of its own
    let off: Vec<Vec<P>> = roads.iter().map(|b| ["under_s", "elev_s"].iter().flat_map(|k| spans(b, k)).collect()).collect();
    for i in 0..roads.len() {
        let l = &lines[i];
        if l.len() < 2 { continue }
        let mut said = vec![];
        for (s, other) in spans(&roads[i], "under_s").into_iter().flat_map(|[a, b]| [(a, b), (b, a)]) {
            let k = l.partition_point(|a| a.1 < s).clamp(1, l.len() - 1);
            let (a, b) = (l[k - 1], l[k]);
            let t = ((s - a.1) / (b.1 - a.1).max(1e-6)).clamp(0.0, 1.0);
            let (p, y) = ([a.0[0] + (b.0[0] - a.0[0]) * t, a.0[1] + (b.0[1] - a.0[1]) * t], a.2 + (b.2 - a.2) * t);
            let e = (b.1 - a.1).max(1e-6);
            let d = [(b.0[0] - a.0[0]) / e, (b.0[1] - a.0[1]) / e];
            // (the hole leans as the road does behind its end: `mouths`)
            let high = |s: f64| { let k = l.partition_point(|a| a.1 < s).clamp(1, l.len() - 1); let (a, b) = (l[k - 1], l[k]); a.2 + (b.2 - a.2) * ((s - a.1) / (b.1 - a.1).max(1e-6)).clamp(0.0, 1.0) };
            let inner = if other > s { (s + CUT).min(other) } else { (s - CUT).max(other) };
            let slope = (high(inner) - y) / (if inner < s { -1.0 } else { 1.0 } * (inner - s).abs().max(1.0));
            let mut least = f64::MAX;
            for (j, o) in lines.iter().enumerate() { if j != i { for w in o.windows(2) {
                let (reach, half) = (CUT + wide[j], wide[i] + LEDGE + wide[j]);
                if (0..2).any(|k| w[0].0[k].min(w[1].0[k]) > p[k] + reach + half || w[0].0[k].max(w[1].0[k]) < p[k] - reach - half) { continue }
                for m in 0..=((w[1].1 - w[0].1).ceil() as usize) {
                    let t = (m as f64 / (w[1].1 - w[0].1).max(1e-6)).min(1.0);
                    let q = [0, 1].map(|k| w[0].0[k] + (w[1].0[k] - w[0].0[k]) * t - p[k]);
                    let (s, h) = (w[0].1 + (w[1].1 - w[0].1) * t, w[0].2 + (w[1].2 - w[0].2) * t - y);
                    let h = h - slope * (q[0] * d[0] + q[1] * d[1]);
                    let near = (q[0] * d[0] + q[1] * d[1]).abs() < reach && (q[1] * d[0] - q[0] * d[1]).abs() < half;
                    if near && h > ROOM_LEAST + 0.3 && !off[j].iter().any(|u| s > u[0] && s < u[1]) { least = least.min(h) }
                }
            } } }
            if least < f64::MAX { said.push(serde_json::json!([s, least])) }
        }
        if !said.is_empty() { roads[i]["over_s"] = Value::Array(said) }
    }
}

fn at(d: &Deck, s: f64) -> Row {
    let last = d.rows.len() - 1;
    let k = d.rows.partition_point(|q| q.s < s).clamp(1, last);
    let (a, b) = (d.rows[k - 1], d.rows[k]);
    let t = ((s - a.s) / (b.s - a.s).max(1e-6)).clamp(0.0, 1.0);
    let m = |x: f64, y: f64| x + (y - x) * t;
    Row { p: [m(a.p[0], b.p[0]), m(a.p[1], b.p[1])], d: if t < 0.5 { a.d } else { b.d }, s, y: m(a.y, b.y) }
}
/// Is there another tunnel's road at that place, about as high? (It may be the same road on its way back: a map may have both carriageways of an underpass as one line.)
fn shared(all: &Decks, but: &Deck, p: P, y: f64) -> bool { all.over(p[0], p[1], 0.0).any(|(e, h)| e.under.is_some() && !std::ptr::eq(&**e, but) && (h - y).abs() < SAME) }
/// Is that place in another tunnel, about as high, with the hill over it? (Before its mouth its road is a tunnel's as well, and yet lies in the open.)
fn inside(all: &Decks, but: &Deck, p: P, y: f64) -> bool {
    all.over(p[0], p[1], 0.0).any(|(e, h)| !std::ptr::eq(&**e, but) && (h - y).abs() < SAME && e.under.is_some_and(|[a, b]| {
        let far = |r: &&Row| (r.p[0] - p[0]).long(r.p[1] - p[1]);
        e.rows.windows(2).min_by(|v, w| far(&&v[0]).min(far(&&v[1])).total_cmp(&far(&&w[0]).min(far(&&w[1])))).is_some_and(|w| {
            let d = [w[1].p[0] - w[0].p[0], w[1].p[1] - w[0].p[1]];
            let s = w[0].s + (w[1].s - w[0].s) * ((p[0] - w[0].p[0]) * d[0] + (p[1] - w[0].p[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1]).max(1e-9);
            s > a && s < b
        })
    }))
}
/// Does another tunnel go on under the hill where this one ends? `out`: the way out of it. (One that ends within the length of a cut itself is only a little longer: a carriageway beside this one.)
pub fn goes_on(all: &Decks, d: &Deck, p: P, out: P, y: f64) -> bool { [2.0, CUT].iter().all(|k| inside(all, d, [p[0] + out[0] * k, p[1] + out[1] * k], y)) }
/// its two ends, and whether each is in the open: where it is, and the way in, along the road or against it
fn ends(all: &Decks, d: &Deck) -> [(f64, f64, bool); 2] {
    let [a, b] = d.under.unwrap_or(d.s);
    [(a, 1.0), (b, -1.0)].map(|(s, way)| { let q = at(d, s); (s, way, !goes_on(all, d, q.p, q.d.map(|v| -v * way), q.y)) })
}
fn sides(d: &Deck) -> P { [d.off - d.half - LEDGE, d.off + d.half + LEDGE] }
/// where the ground is cut for all of these
pub(crate) fn mouths(all: &Decks) -> Vec<Mouth> {
    all.all.iter().filter(|d| d.under.is_some()).flat_map(|d| ends(all, d).into_iter().filter(|e| e.2).flat_map(|(s, way, _)| {
        let (q, [l, r]) = (at(d, s), sides(d));
        let [a, b] = d.under.unwrap_or(d.s);
        let inner = (s + way * CUT).clamp(a, b);
        // (a street that passes over the hole keeps the ground it lies on)
        let lid = (d.over[usize::from(way < 0.0)] - UNDER).max(ROOM_LEAST);
        let m = Mouth { at: q.across((l + r) / 2.0), way: q.d.map(|v| v * way), y: q.y, slope: (at(d, inner).y - q.y) / (inner - s).abs().max(1.0), half: (r - l) / 2.0, high: ROOM.min(lid), long: [0.0, CUT] };
        [m, Mouth { high: (HEAD + 1.0).min(lid), long: [-CUT, 0.0], ..m }]
    }).collect::<Vec<_>>()).collect()
}
/// where its lamps hang, in pairs, and the way the road runs there
pub fn lamps(d: &Deck, ground: &dyn Fn(P) -> Option<f64>) -> Vec<([S; 2], P)> {
    let Some([a, b]) = d.under else { return vec![] };
    let [l, r] = sides(d);
    let n = ((b - a) / EACH).floor() as usize;
    (0..n).map(|i| { let q = at(d, a + (i as f64 + 0.5) * EACH); let y = q.y + room(&q, ground) - 0.06; ([l + 1.2, r - 1.2].map(|o| { let p = q.across(o); [p[0], y, p[1]] }), q.d) }).collect()
}
fn room(q: &Row, ground: &dyn Fn(P) -> Option<f64>) -> f64 { ground(q.p).map_or(ROOM, |g| (g - q.y - 0.3).clamp(ROOM_LEAST, ROOM)) }

/// The road, the walls, the roof, the ledges and the headwalls, between each two cuts that are `mine`. `ground`: the earth on top.
pub(crate) fn shape(plan: &Plan, d: &Deck, mine: &dyn Fn(usize) -> bool, ground: &dyn Fn(P) -> Option<f64>) -> Vec<Face> {
    let Some([from, to]) = d.under else { return vec![] };
    let [l, r] = sides(d);
    let v = |q: &Row, o: f64, h: f64| { let p = q.across(o); [p[0], q.y + h, p[1]] };
    let ends = ends(&plan.decks, d);
    // (the earth at an open end has only begun to climb: there the roof keeps its height behind the headwall)
    let room = |q: &Row| if ends.iter().any(|e| e.2 && (e.0 - q.s).abs() < 0.5) { ROOM } else { room(q, ground) };
    let mut out: Vec<Face> = vec![];
    // a face that looks toward a place
    let mut face = |at: [S; 4], eye: S, tint: S, paved: bool, seen: bool| {
        let (a, b) = ([0, 1, 2].map(|i| at[2][i] - at[0][i]), [0, 1, 2].map(|i| at[3][i] - at[1][i]));
        let n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        let right = (0..3).map(|i| n[i] * (eye[i] - (at[0][i] + at[2][i]) / 2.0)).sum::<f64>() > 0.0;
        out.push(Face { at: if right { at } else { [at[3], at[2], at[1], at[0]] }, tint, paved, seen, solid: true, rail: None });
    };
    let (pl, pr) = (d.off - d.half, d.off + d.half);
    for k in 0..d.rows.len() - 1 {
        if !mine(k) { continue }
        let (a, b) = (&d.rows[k], &d.rows[k + 1]);
        let over = v(a, d.off, 2.0);
        face([v(a, pl, 0.0), v(a, pr, 0.0), v(b, pr, 0.0), v(b, pl, 0.0)], over, KERB, true, true);
        let mid = (a.s + b.s) / 2.0;
        if mid < from || mid > to {
            // out in the open the ground is cut as wide as the hole: this is what is under a wheel there
            for (o, i) in [(l - 1.5, pl), (pr, r + 1.5)] { face([v(a, o, -0.02), v(a, i, -0.02), v(b, i, -0.02), v(b, o, -0.02)], over, KERB, false, true) }
            // and where the bank is higher than the road a wall holds it back
            let n = ((b.s - a.s) / 1.5).ceil().max(1.0) as usize;
            for (o, side) in [(l, -1.0), (r, 1.0)] { for i in 0..n {
                let [a, b] = [i, i + 1].map(|i| at(d, a.s + (b.s - a.s) * i as f64 / n as f64));
                let up = |q: &Row| [0.1, 0.9].iter().filter_map(|t| ground(q.across(o + side * t))).fold(0.0, f64::max) - q.y;
                if up(&a).max(up(&b)) < 0.35 || shared(&plan.decks, d, a.across(o + side), a.y) || shared(&plan.decks, d, b.across(o + side), b.y) { continue }
                let (ha, hb) = ((up(&a) + 0.25).clamp(0.05, HEAD), (up(&b) + 0.25).clamp(0.05, HEAD));
                let far = o + side * 0.35;
                face([v(&a, o, -0.3), v(&b, o, -0.3), v(&b, o, hb), v(&a, o, ha)], over, FACE, false, true);
                face([v(&a, o, ha), v(&b, o, hb), v(&b, far, hb), v(&a, far, ha)], v(&a, o, 40.0), FACE, false, true);
                face([v(&a, far, -0.3), v(&b, far, -0.3), v(&b, far, hb), v(&a, far, ha)], v(&a, o + side * 20.0, 1.0), FACE, false, true);
            } }
            continue;
        }
        let (ra, rb) = (room(a), room(b));
        face([v(a, l, ra), v(a, r, ra), v(b, r, rb), v(b, l, rb)], over, ROOF, false, true);
        for (wall, side) in [(l, 1.0), (r, -1.0)] {
            if shared(&plan.decks, d, a.across(wall), a.y) && shared(&plan.decks, d, b.across(wall), b.y) {
                // (another road goes on beside this one: only the strip between the two is closed)
                let edge = wall + side * LEDGE;
                face([v(a, wall, -0.01), v(a, edge, -0.01), v(b, edge, -0.01), v(b, wall, -0.01)], over, KERB, false, true);
                continue;
            }
            let kerb = wall + side * (LEDGE - 0.05);
            let mut up = |o: [f64; 2], a_: [f64; 2], b_: [f64; 2], tint: S| face([v(a, o[0], a_[0]), v(a, o[1], a_[1]), v(b, o[1], b_[1]), v(b, o[0], b_[0])], over, tint, false, true);
            up([wall; 2], [1.1, ra], [1.1, rb], WALL);
            up([wall; 2], [LEDGE_HIGH, 1.1], [LEDGE_HIGH, 1.1], LOW);
            up([wall, kerb], [LEDGE_HIGH; 2], [LEDGE_HIGH; 2], KERB);
            up([kerb; 2], [-0.3, LEDGE_HIGH], [-0.3, LEDGE_HIGH], KERB);
        }
    }
    // the wall round the hole
    for (s, way, open) in ends {
        let k = d.rows.partition_point(|q| q.s < s + way * 0.5).clamp(1, d.rows.len() - 1) - 1;
        if !open || !mine(k) { continue }
        let q = at(d, s);
        // out from the hole as far as there is no other road, whose own hole that would be
        let wing = |from: f64, side: f64| (1..=(WING * 2.0) as usize).map(|i| i as f64 / 2.0).take_while(|w| { let p = q.across(from + side * w); !plan.roads.edge(p[0], p[1], |_| true).is_some_and(|h| h.d < 0.0 && ground(p).is_none_or(|g| (g - q.y).abs() < SAME)) && !shared(&plan.decks, d, p, q.y) }).last().unwrap_or(0.0);
        let (lo, hi) = (l - wing(l, -1.0), r + wing(r, 1.0));
        let back = |t: f64| Row { p: [q.p[0] + q.d[0] * way * t, q.p[1] + q.d[1] * way * t], ..q };
        let top = ([l, (l + r) / 2.0, r].iter().filter_map(|o| ground(back(6.0).across(*o))).fold(q.y, f64::max) - q.y + 0.5).clamp(ROOM + 0.9, HEAD);
        // (it does not stand up out of a street that passes over the tunnel there)
        let street = |p: P| plan.roads.beside_in(p[0], p[1], 0.5, |w| plan.roads[w].id != d.road).filter(|h| h.d < 0.3).and_then(|_| ground(p)).map(|g| g - q.y - 0.03).filter(|h| *h > ROOM_LEAST);
        let top = (0..=(hi - lo) as usize).flat_map(|i| [0.0, 0.7].map(|t| back(t).across(lo + i as f64))).filter_map(street).fold(top, f64::min).max(ROOM + 0.05);
        let (b, out_) = (back(0.7), back(-9.0));
        for (o, h) in [([lo, l], [-1.0, top]), ([r, hi], [-1.0, top]), ([l, r], [ROOM, top])] {
            if o[1] - o[0] > 0.05 { face([v(&q, o[0], h[0]), v(&q, o[1], h[0]), v(&q, o[1], h[1]), v(&q, o[0], h[1])], v(&out_, d.off, 3.0), FACE, false, true) }
        }
        // its top and its back, for whoever stands on the hill over it, and its two ends
        face([v(&q, lo, top), v(&q, hi, top), v(&b, hi, top), v(&b, lo, top)], v(&q, d.off, 30.0), FACE, false, true);
        face([v(&b, lo, ROOM), v(&b, hi, ROOM), v(&b, hi, top), v(&b, lo, top)], v(&back(20.0), d.off, 7.0), FACE, false, true);
        for (o, far) in [(lo, lo - 9.0), (hi, hi + 9.0)] { face([v(&q, o, -1.0), v(&b, o, -1.0), v(&b, o, top), v(&q, o, top)], v(&q, far, 3.0), FACE, false, true) }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{bridge::Bridges, plan::Road};
    use serde_json::json;
    fn hill(p: P) -> Option<f64> { Some(if (100.0..200.0).contains(&p[0]) { 14.0 } else { 5.0 }) }
    fn plan() -> Plan {
        let b = json!({ "id": "r1", "highway": "primary", "under_s": [[100.0, 200.0]], "coords": (0..31).map(|i| [f64::from(i) * 10.0, 0.0, 5.0]).collect::<Vec<_>>() });
        let mut r = Road { id: "r1".into(), line: (0..31).map(|i| [f64::from(i) * 10.0, 0.0]).collect(), half: 4.0, ..Road::default() };
        Bridges::read(None, &Value::Null).of(&b, &mut r);
        let mut p = Plan::default();
        p.decks = Decks::new(r.decks.clone());
        p
    }
    #[test]
    fn a_road_goes_under_the_hill_and_out_again() {
        let p = plan();
        let d = &p.decks.all[0];
        assert_eq!((p.decks.all.len(), d.under, d.s), (1, Some([100.0, 200.0]), [92.0, 208.0]));
        assert!(d.has(95.0) && !d.off_the_ground(95.0) && d.off_the_ground(105.0), "what lies beside its road goes on up to the hill");
        // whoever is on its road is, and whoever is on the hill is not
        assert_eq!((p.decks.below(150.0, 1.0, 5.2, 14.0), p.decks.below(150.0, 1.0, 14.0, 14.0), p.decks.under(150.0, 1.0, 14.0)), (Some(5.0), None, None));
        let m = &p.decks.mouths;
        assert_eq!(m.len(), 4);
        let cut = |p: S| m.iter().any(|m| m.has(p));
        // from inside both its ends are seen, and nobody has a roof over them before the hill
        assert_eq!(m.iter().filter_map(|m| m.from_inside([150.0, 6.0, 0.0])).count(), 2);
        assert_eq!(m.iter().filter_map(|m| m.from_inside([95.0, 6.0, 0.0])).count(), 1);
        assert!(p.decks.roofed(150.0, 1.0, 6.5) && !p.decks.roofed(95.0, 1.0, 6.5) && !p.decks.roofed(150.0, 1.0, 14.5));
        assert!(cut([102.0, 9.0, 1.0]) && cut([98.0, 6.0, 1.0]) && cut([98.0, 13.0, 1.0]) && !cut([102.0, 14.0, 1.0]) && !cut([102.0, 9.0, 6.0]) && !cut([110.0, 9.0, 0.0]));
    }
    #[test]
    fn two_that_come_out_beside_each_other_are_both_open() {
        // (one goes on for three metres more; their asphalt overlaps, as that of two carriageways may)
        let tube = |id: &str, z: f64, to: f64| {
            let b = json!({ "id": id, "highway": "primary", "lanes": 3, "oneway": "yes", "under_s": [[40.0, to]], "coords": (0..21).map(|i| [f64::from(i) * 10.0, -z, 0.0]).collect::<Vec<_>>() });
            let mut r = crate::plan::road(&b, (0..21).map(|i| [f64::from(i) * 10.0, z]).collect());
            crate::bridge::Bridges::default().of(&b, &mut r);
            r.decks.clone()
        };
        let m = |far: f64, z: f64| { let d = Decks::new([tube("a", 0.0, 100.0), tube("b", z, far)].concat()); move |x: f64, z: f64| d.mouths.iter().any(|m| m.has([x, 2.0, z])) };
        let open = m(103.0, 6.0);
        assert!(open(105.0, 10.0) && open(105.0, 0.0) && open(38.0, 0.0) && open(38.0, 10.0));
        let open = m(103.0, 4.0);
        assert!(open(105.0, -4.0) && open(105.0, 0.0) && open(105.0, 8.0));
        // but where the other goes on under the hill there is no way out
        let open = m(160.0, 4.0);
        assert!(!open(105.0, 0.0) && open(162.0, 4.0));
    }
    #[test]
    fn a_street_that_passes_over_the_way_in_keeps_its_ground() {
        let across = |x: f64, y: f64| json!({ "id": format!("a{x}"), "highway": "residential", "lanes": 2, "coords": [[x, -50.0, y], [x, 50.0, y]] });
        // (one that climbs out at a slope: the hole leans with it, and stays below the street all the same)
        let mut steep = vec![json!({ "id": "r1", "highway": "primary", "lanes": 2, "under_s": [[40.0, 100.0]], "coords": (0..21).map(|i| [f64::from(i) * 10.0, 0.0, f64::from(i)]).collect::<Vec<_>>() }), across(106.0, 16.0)];
        streets_over(&mut steep);
        let least = steep[0]["over_s"][0][1].as_f64().unwrap();
        assert!((least - 5.4).abs() < 0.01, "{least}");
        // one at its end, 6 m up; one that is far off; one that crosses it as low as it lies
        let mut all = vec![
            json!({ "id": "r1", "highway": "primary", "lanes": 2, "under_s": [[40.0, 100.0]], "coords": (0..21).map(|i| [f64::from(i) * 10.0, 0.0, 0.0]).collect::<Vec<_>>() }),
            across(106.0, 6.0), across(150.0, 5.5), across(36.0, 0.0),
        ];
        streets_over(&mut all);
        assert_eq!(all[0]["over_s"], json!([[100.0, 6.0]]));
        assert!(all[1..].iter().all(|b| b["over_s"].is_null()));
        let mut r = crate::plan::road(&all[0], (0..21).map(|i| [f64::from(i) * 10.0, 0.0]).collect());
        crate::bridge::Bridges::default().of(&all[0], &mut r);
        let m = Decks::new(r.decks.clone()).mouths;
        // out there it is open for whoever drives, and not up to the street; at the other end it is as high as ever
        assert!(m.iter().any(|m| m.has([104.0, 4.0, 0.0])) && !m.iter().any(|m| m.has([104.0, 5.8, 0.0])));
        assert!(m.iter().any(|m| m.has([36.0, 5.8, 0.0])));
    }
    #[test]
    fn nothing_stands_in_its_way() {
        let p = plan();
        let all = shape(&p, &p.decks.all[0], &|_| true, &hill);
        // along the road, at the height of a driver's eyes, and up to the wall
        for f in &all { for q in f.at { assert!(!(q[2].abs() < 4.0 && q[1] > 5.1 && q[1] < 5.0 + ROOM - 0.01), "{q:?} is in the road") } }
        // and every face looks at whoever is on the road, but for the headwalls
        let lamps = lamps(&p.decks.all[0], &hill);
        assert_eq!(lamps.len(), 10);
        assert!(lamps.iter().all(|l| l.0.iter().all(|q| q[1] > 9.8 && q[2].abs() < 3.6)));
    }
    #[test]
    fn no_sea_lies_on_a_road_below_it() {
        let line: Vec<(P, f64, f64)> = (0..20).map(|i| { let x = f64::from(i) * 10.0; ([x, 0.0], x, if (5..=12).contains(&i) { -3.0 } else { 4.0 }) }).collect();
        let d = dry(&line, 0.0, 4.0, |_| false);
        assert_eq!((d[0].a, d[d.len() - 1].b), ([40.0, 0.0], [130.0, 0.0]));
        assert!(d.iter().any(|d| d.off(90.0, 8.0) < 0.0) && d.iter().all(|d| d.off(90.0, 10.0) > 0.0));
        assert!(dry(&line, 0.0, 4.0, |_| true).is_empty());
    }
}
