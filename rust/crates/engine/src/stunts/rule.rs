//! Stunts by rule, for a map that nobody has put any on: a jump or a hump now and then on a long, straight, wide road with
//! no house beside it, and a loop or a corkscrew in a field beside one or in a large car park. `spots` is a function from what lies on a
//! square of the map to places there is room at, each with its fixture as a stunts.json has it, so that a bake, a plugin or
//! a game can ask for others. What each place has comes from where it is: the same ones are in the same places every time.
use crate::{files::breath, lots::{hash, Lot}, plan::{Plan, Road}};
use piedmont_core::Long;
use serde_json::{json, Value};

type P = [f64; 2];
/// Which rule this is: one more whenever anything here, or `judge` beside it, takes other places than it did. A list that was
/// made by another is not used.
pub const VERSION: u32 = 3;
/// `house`: m to the nearest one, `clear`: the same of a jump on a road, `near`: and of what is low, `lot`: the same in a car park; `wide`: m from the middle of a road to its edge at least,
/// where one lies on it, and `beside`: where one stands in the field next to it;
/// `most`: on a square, of what lies on a road or in a car park, and of what stands beside one
#[derive(Clone, Copy, Debug)]
pub struct Rule { pub house: f64, pub clear: f64, pub near: f64, pub lot: f64, pub wide: f64, pub beside: f64, pub most: [usize; 2] }
impl Default for Rule { fn default() -> Self { Rule { house: 45.0, clear: 30.0, near: 13.0, lot: 20.0, wide: 3.8, beside: 3.2, most: [5, 3] } } }
/// Room for one. `at`: its middle, east and south; `feet`: places under it, whose ground is looked at before it is taken;
/// `lies`: it goes along with the ground, which has only to be even, and does not stand level
#[derive(Clone, Debug, PartialEq)]
pub struct Spot { pub luck: f64, pub at: P, pub feet: Vec<P>, pub lies: bool, pub made: Value }
/// m of straight road before and after one, and how far from the edge of what is known of the map one keeps
const BEFORE: f64 = 100.0;
const AFTER: f64 = 70.0;
pub const EDGE: f64 = 110.0;
/// m from the middle of one to where nothing else may begin: half of it, with the way in and out of what stands beside a road
pub fn reach(piece: &str) -> f64 { match piece { "loop" => 130.0, "corkscrew" => 165.0, _ => 65.0 } }
fn reach_of(s: &Spot) -> f64 { reach(s.made["piece"].as_str().unwrap_or_default()) }
/// so many of the large ones have the low ones kept off, however many of either are wanted: another number takes more or fewer of the same places
const FIRST: usize = 6;
/// from one place that is tried to the next, on a road and in a car park, m
const STEP: f64 = 45.0;
const GRID: f64 = 12.0;
/// more than these of one kind are not kept of a square
const KEPT: usize = 24;

/// a line and how far along it each point is
struct Line<'a> { p: &'a [P], s: Vec<f64> }
impl Line<'_> {
    fn of(p: &[P]) -> Line<'_> { let mut s = vec![0.0]; for w in p.windows(2) { s.push(s[s.len() - 1] + (w[1][0] - w[0][0]).long(w[1][1] - w[0][1])) } Line { p, s } }
    fn long(&self) -> f64 { self.s[self.s.len() - 1] }
    fn at(&self, d: f64) -> P {
        let i = self.s.partition_point(|v| *v <= d).clamp(1, self.p.len() - 1);
        let t = ((d - self.s[i - 1]) / (self.s[i] - self.s[i - 1]).max(1e-9)).clamp(0.0, 1.0);
        [0, 1].map(|k| self.p[i - 1][k] + (self.p[i][k] - self.p[i - 1][k]) * t)
    }
    /// the way it goes from one place to another, if it is nowhere further than `off` from the straight line between them
    fn straight(&self, a: f64, b: f64, off: f64) -> Option<P> {
        let (p, q) = (self.at(a), self.at(b));
        let l = (q[0] - p[0]).long(q[1] - p[1]);
        if l < 1.0 { return None }
        let d = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
        let n = ((b - a) / 8.0).ceil() as usize;
        (0..=n).all(|i| { let r = self.at(a + (b - a) * i as f64 / n as f64); ((r[0] - p[0]) * d[1] - (r[1] - p[1]) * d[0]).abs() <= off }).then_some(d)
    }
}
/// so far along a way from a place, and to the right of it
fn go(p: P, d: P, along: f64, right: f64) -> P { [p[0] + d[0] * along - d[1] * right, p[1] + d[1] * along + d[0] * right] }
fn cm(v: f64) -> f64 { (v * 100.0).round() / 100.0 }
fn turned(d: P) -> f64 { cm((-d[1]).atan2(d[0]).to_degrees()) }
/// a place a curve begins or ends at
fn end(p: P, d: P) -> Value { json!({ "kind": "place", "at": [cm(p[0]), cm(-p[1])], "yaw_deg": turned(d) }) }
fn one(piece: &str, name: String, at: P, d: P, more: Value) -> Value {
    let id = format!("rule{:.0}_{:.0}", at[0], -at[1]).replace('-', "m");
    let mut v = json!({ "id": id, "name": name, "piece": piece, "at": [cm(at[0]), cm(-at[1])], "yaw_deg": turned(d), "style": "stuntin" });
    for (k, x) in more.as_object().into_iter().flatten() { v[k] = x.clone() }
    v
}
/// quiet enough: from a secondary road down to a residential street, on the ground, and no slip road
fn quiet(r: &Road, rule: &Rule) -> bool { (2.55..=6.0).contains(&r.rank) && r.half >= if r.rank < 5.6 { rule.beside } else { rule.wide } && !r.round && !r.link && !r.stub && r.decks.is_empty() && r.low.is_empty() && r.line.len() > 1 }

impl Rule {
    /// is nothing there that one would not have in the way? `own`: the road it is on or beside, `road` m from others
    fn free(&self, plan: &Plan, p: P, own: usize, road: f64, house: f64) -> bool {
        let [x, z] = p;
        plan.roads.edge_in(x, z, road, |w| w != own).is_none() && plan.paths.edge_in(x, z, crate::stunts::HALF + 1.0, |_| true).is_none() && plan.trails.edge_in(x, z, 8.0, |_| true).is_none() && plan.decks.over(x, z, 8.0).next().is_none() && !plan.inside(x, z, house)
    }
    /// no pylon and no wire near what is as high as a loop
    fn sky(&self, plan: &Plan, p: P) -> bool {
        let off = |a: P, b: P| { let (d, l2) = ([b[0] - a[0], b[1] - a[1]], (b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)); let t = (((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2.max(1e-9)).clamp(0.0, 1.0); (a[0] + d[0] * t - p[0]).long(a[1] + d[1] * t - p[1]) };
        plan.power.supports.iter().all(|s| off(s.at, s.at) > 60.0) && plan.power.spans.iter().all(|s| off(s.ends[0].at, s.ends[1].at) > 60.0)
    }
    /// what there is room for on a road, or right of it, for one who comes to `s` that way
    fn road(&self, plan: &Plan, i: usize, l: &Line, s: f64, back: bool, out: &mut Vec<Spot>) {
        let r = &plan.roads[i];
        let Some(d) = l.straight(s, s + 80.0, 0.6) else { return };
        // (one who comes the other way has it all the other way round)
        let (p, d) = if back { (l.at(s + 80.0), d.map(|v| -v)) } else { (l.at(s), d) };
        let of = |what: &str, by: &str| if r.name.is_empty() { what.to_string() } else { format!("{what} {by} {}", r.name) };
        let mid = go(p, d, 40.0, 0.0);
        let luck = hash(&format!("stunt:{:.0},{:.0},{back}", mid[0], mid[1]));
        if r.half >= self.wide && !back == (hash(&format!("way:{:.0},{:.0}", mid[0], mid[1])) < 0.5 || !r.two_way) {
            // which it is, how long, how much road there has to be before and after it, and how far off the houses: nobody flies off
            // the low ones at what is driven in a street, so they have room there too
            const LOW: [f64; 2] = [45.0, 35.0];
            let all = [("hump", "Hump", 40.0, LOW, self.near), ("waves", "Waves", 80.0, LOW, self.near), ("table", "Table", 80.0, LOW, self.near), ("jump", "Jump", 80.0, [BEFORE, AFTER], self.clear)];
            let first = ((luck * 4.0) as usize).min(3);
            // (where there is no room for the one it is to be, the next that fits)
            let fits = (0..4).map(|k| all[(first + k) % 4]).find(|(_, _, long, [before, after], house)| {
                let (a, z) = if back { (s + 80.0 + before, s + 80.0 - long - after) } else { (s - before, s + long + after) };
                a.min(z) >= 0.0 && a.max(z) <= l.long() && l.straight(a.min(z), a.max(z), 5.0).is_some() && (0..=5).all(|k| self.free(plan, go(p, d, long * f64::from(k) / 5.0, 0.0), i, 14.0, *house))
            });
            if let Some((piece, called, long, ..)) = fits {
                let at = go(p, d, long / 2.0, 0.0);
                out.push(Spot { luck: 0.1 + luck, at, lies: true, feet: (0..=8).map(|k| go(p, d, long * f64::from(k) / 8.0, 0.0)).collect(), made: one(piece, of(called, "on"), at, d, json!({ "lies": true })) })
            }
        }
        if s < BEFORE || s + 80.0 + AFTER > l.long() || l.straight(s - BEFORE, s + 80.0 + AFTER, 5.0).is_none() { return }
        // a loop leads to the left: into it from 44 m beside the road, and out of it at 24
        if !r.two_way && back { return }
        // (or a corkscrew, where the road is straight for so long; that comes out where it goes in. Whoever chooses has both to choose from.)
        let more = if back { s - 80.0 } else { s + 160.0 };
        let room = if back { more > AFTER } else { more < l.long() - AFTER } && l.straight(s.min(more), (s + 80.0).max(more), 5.0).is_some();
        for (long, cork) in [(80.0, false), (160.0, true)] {
            if cork && !room { continue }
            let at = go(p, d, long / 2.0, 34.0);
            if !self.sky(plan, at) { continue }
            let free = (0..=(long / 20.0) as i32 + 8).all(|k| [12.0, 34.0, 60.0].iter().all(|right| { let q = go(p, d, -90.0 + 20.0 * f64::from(k), *right); self.free(plan, q, i, 10.0, self.house) && !plan.parked(q[0], q[1]) }));
            if !free { continue }
            let lane = (r.half / 2.0).min(2.0);
            // (the road may bend a little on the way there: the curves begin and end on it)
            let on = |m: f64| { let m = if back { s + 80.0 - m } else { s + m }; let (a, b) = (l.at(m - 5.0), l.at(m + 5.0)); let n = (b[0] - a[0]).long(b[1] - a[1]).max(1e-9) * if back { -1.0 } else { 1.0 }; let d = [(b[0] - a[0]) / n, (b[1] - a[1]) / n]; end(go(l.at(m), d, 0.0, lane), d) };
            let ends = json!({ "entry": on(-BEFORE), "exit": on(long + AFTER) });
            let (piece, called) = if cork { ("corkscrew", "Corkscrew") } else { ("loop", "Loop") };
            out.push(Spot { luck: luck * 0.35, at, lies: false, feet: (0..=(long / 20.0) as i32).flat_map(|k| [54.0, 34.0, 14.0].map(|r| go(p, d, 20.0 * f64::from(k), r))).collect(), made: one(piece, of(called, "by"), at, d, ends) })
        }
    }
    /// a loop in a car park, or else a jump, or a hump in a small one, with room to come to it and to go on
    async fn lot(&self, plan: &Plan, l: &Lot, out: &mut Vec<Spot>) {
        if (l.hi[0] - l.lo[0]).long(l.hi[1] - l.lo[1]) < 100.0 { return }
        let n = l.ring.len();
        let Some(d) = (0..n).map(|i| { let (a, b) = (l.ring[i], l.ring[(i + 1) % n]); [b[0] - a[0], b[1] - a[1]] }).max_by(|a, b| a[0].long(a[1]).total_cmp(&b[0].long(b[1]))) else { return };
        let long = d[0].long(d[1]).max(1e-9);
        let d = d.map(|v| v / long);
        let ways = [d, [-d[1], d[0]], [-d[0], -d[1]], [d[1], -d[0]]];
        let mut best: [Option<(f64, P, P)>; 3] = [None; 3];
        let (nx, nz) = (((l.hi[0] - l.lo[0]) / GRID) as i32, ((l.hi[1] - l.lo[1]) / GRID) as i32);
        for i in 0..=nx { for k in 0..=nz {
            let at = [l.lo[0] + f64::from(i) * GRID, l.lo[1] + f64::from(k) * GRID];
            if !l.has(at[0], at[1]) { continue }
            for d in ways { for (which, before, after, wide) in [(0, 85.0, 75.0, 29.0), (1, 65.0, 65.0, 7.0), (2, 45.0, 45.0, 7.0)] {
                let luck = hash(&format!("lot:{:.0},{:.0},{:.1},{:.1}", at[0], at[1], d[0], d[1]));
                if best[which].is_some_and(|b| b.0 <= luck) { continue }
                let rows = [-wide, -wide / 3.0, wide / 3.0, wide];
                if (0..=16).all(|a| rows.iter().all(|r| { let q = go(at, d, -before + f64::from(a) * (before + after) / 16.0, *r); l.has(q[0], q[1]) && !plan.inside(q[0], q[1], self.lot) && plan.roads.edge_in(q[0], q[1], 1.0, |_| true).is_none() })) && (which > 0 || self.sky(plan, at)) { best[which] = Some((luck, at, d)) }
            } }
        } breath().await }
        if let Some((luck, at, d)) = best[0] {
            let ends = json!({ "entry": end(go(at, d, -80.0, 10.0), d), "exit": end(go(at, d, 70.0, -10.0), d) });
            out.push(Spot { luck: luck * 0.3, at, lies: false, feet: (-2..=2).flat_map(|k| [-20.0, 0.0, 20.0].map(|r| go(at, d, 20.0 * f64::from(k), r))).collect(), made: one("loop", "Loop in the car park".into(), at, d, ends) })
        } else if let Some(((luck, at, d), piece, name, foot)) = best[1].map(|b| (b, "jump", "Jump in the car park", 10.0)).or(best[2].map(|b| (b, "hump", "Hump in the car park", 5.0))) {
            out.push(Spot { luck: luck * 0.5, at, lies: true, feet: (-4..=4).map(|k| go(at, d, foot * f64::from(k), 0.0)).collect(), made: one(piece, name.into(), at, d, json!({ "lies": true })) })
        }
    }
}
/// Where between two corners there is room for a stunt, the one to be tried first first: loops last, for whether one is in a wood
/// is known only from close by.
pub async fn spots(plan: &Plan, lo: P, hi: P, rule: Rule) -> Vec<Spot> {
    let mut out = vec![];
    for (i, r) in plan.roads.iter().enumerate().filter(|r| quiet(r.1, &rule)) {
        let l = Line::of(&r.line);
        let mut s = 50.0;
        while s + 80.0 + 35.0 < l.long() { let p = l.at(s + 40.0); if (0..2).all(|k| p[k] > lo[k] && p[k] < hi[k]) { for back in [false, true] { rule.road(plan, i, &l, s, back, &mut out) } breath().await } s += STEP }
    }
    // (a car park is looked at from the square its middle is on)
    for l in plan.lots.iter().filter(|l| (0..2).all(|k| { let m = (l.lo[k] + l.hi[k]) / 2.0; m >= lo[k] && m < hi[k] })) { rule.lot(plan, l, &mut out).await }
    out.retain(|s| { let e = reach_of(s).max(EDGE); (0..2).all(|k| s.at[k] > lo[k] + e && s.at[k] < hi[k] - e) });
    out.sort_by(|a, b| a.luck.total_cmp(&b.luck));
    // (what is low is looked at first and has room nearly everywhere: it keeps off the few places the large ones may have, and off their ways in and out)
    let (low, large): (Vec<Spot>, Vec<Spot>) = out.into_iter().partition(|s| s.lies);
    let large = in_turn(large);
    let kept: Vec<(P, f64)> = large.iter().take(FIRST).map(|s| (s.at, reach_of(s))).collect();
    let mut out = in_turn(low.into_iter().filter(|s| kept.iter().all(|(p, r)| (p[0] - s.at[0]).long(p[1] - s.at[1]) >= r + reach_of(s))).collect());
    out.extend(large);
    out
}
/// The first of every kind, then the second of each: whoever takes a few takes different ones. `of`: by luck
fn in_turn(of: Vec<Spot>) -> Vec<Spot> {
    let mut had = std::collections::BTreeMap::new();
    let mut out: Vec<(usize, Spot)> = of.into_iter().map(|s| { let n = had.entry(s.made["piece"].to_string()).or_insert(0); *n += 1; (*n, s) }).filter(|s| s.0 <= KEPT).collect();
    out.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.luck.total_cmp(&b.1.luck)));
    out.into_iter().map(|s| s.1).collect()
}

/// Is the ground under a spot good for it? None: it is not known yet.
pub fn even(s: &Spot, ground: impl Fn(f64, f64) -> Option<f64>) -> Option<bool> {
    let h: Vec<f64> = s.feet.iter().map(|p| ground(p[0], p[1])).collect::<Option<_>>()?;
    if !s.lies { return Some(h.iter().fold(f64::MIN, |a, b| a.max(*b)) - h.iter().fold(f64::MAX, |a, b| a.min(*b)) <= 3.5) }
    let n = h.len() - 1;
    let far = (s.feet[n][0] - s.feet[0][0]).long(s.feet[n][1] - s.feet[0][1]);
    Some((h[n] - h[0]).abs() < far * 0.06 && h.iter().enumerate().all(|(i, v)| (h[0] + (h[n] - h[0]) * i as f64 / n as f64 - v).abs() < 0.6))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{files::Work, stunts::Fixture};
    fn find(m: &Value) -> Vec<Spot> { let plan = std::sync::Arc::new(Plan::read(m)); Work::new(None, move |_| async move { spots(&plan, [-1000.0; 2], [1000.0; 2], Rule::default()).await }).make(Ok(vec![])).finish() }
    fn road(class: &str, lanes: i32) -> Value { json!({ "id": "r", "name": "Long Road", "highway": class, "lanes": lanes, "coords": [[-800, 0, 30], [0, 0, 30], [800, 0, 30]], "length_m": 1600 }) }
    fn house(x: f64, y: f64) -> Value { json!({ "ring": [[x, y], [x + 10.0, y], [x + 10.0, y + 10.0], [x, y + 10.0]], "height": 6 }) }
    #[test]
    fn only_where_there_is_room() {
        let all = find(&json!({ "branches": [road("secondary", 2)] }));
        let has = |all: &[Spot], p: &str| all.iter().any(|s| s.made["piece"] == p);
        for p in ["loop", "corkscrew", "jump", "hump", "waves", "table"] { assert!(has(&all, p), "no {p}") }
        // the first few are of every kind
        assert!((0..4).all(|i| (0..i).all(|k| all[i].made["piece"] != all[k].made["piece"])));
        assert_eq!(all, find(&json!({ "branches": [road("secondary", 2)] })));
        // every one is a fixture as a file has them; and a loop is right of whoever comes to it, and does not touch the road
        for s in &all {
            let f = Fixture::read(&s.made).unwrap();
            assert!(s.made["name"].as_str().unwrap().ends_with("Long Road") && (f.at[0] - s.at[0]).abs() < 0.01 && (f.at[1] + s.at[1]).abs() < 0.01);
            if !s.lies { let q = f.path(64, 0.0); assert!(q.iter().all(|p| p.at[1].abs() > 13.9), "{f:?}"); let to = if f.yaw.abs() < 1.0 { -1.0 } else { 1.0 }; assert!(f.at[1] * to > 0.0) }
        }
        // none on a motorway or on a narrow street, and before houses only what nobody flies off
        assert!(find(&json!({ "branches": [road("motorway", 3)] })).is_empty() && find(&json!({ "branches": [road("residential", 1)] })).is_empty());
        let row: Vec<Value> = (-16..16).map(|i| house(f64::from(i) * 50.0, 25.0)).collect();
        let some = find(&json!({ "branches": [road("secondary", 2)], "buildings": row }));
        assert!(has(&some, "hump") && !has(&some, "jump") && !has(&some, "loop") && !has(&some, "corkscrew"));
        // houses on one side alone leave no room for a jump, and none for a loop on the other: none is nearer than 45 m
        let far: Vec<Value> = (-16..16).map(|i| house(f64::from(i) * 50.0, 58.0)).collect();
        let some = find(&json!({ "branches": [road("secondary", 2)], "buildings": far }));
        assert!(has(&some, "jump") && some.iter().filter(|s| s.made["piece"] == "loop").all(|s| s.at[1] > 0.0));
    }
    #[test]
    fn the_ground_has_to_be_even() {
        let s = |lies| Spot { luck: 0.0, at: [0.0; 2], feet: (0..=8).map(|k| [f64::from(k) * 10.0, 0.0]).collect(), lies, made: Value::Null };
        assert_eq!(even(&s(true), |_, _| None), None);
        assert_eq!([even(&s(true), |x, _| Some(x * 0.04)), even(&s(true), |x, _| Some(x * 0.1)), even(&s(true), |x, _| Some((x / 12.0).sin()))], [Some(true), Some(false), Some(false)]);
        assert_eq!([even(&s(false), |x, _| Some(x * 0.03)), even(&s(false), |x, _| Some(x * 0.06))], [Some(true), Some(false)]);
    }
}
