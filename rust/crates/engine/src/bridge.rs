//! What of a map is up in the air: which stretches of its roads are bridges, how high their decks are, which of several
//! levels something stands on (`world/levels.ts` and `world/bridges/bridges.ts`). A deck is no part of what lies on the
//! ground: the road under it, its kerbs and its grass know nothing of it. What carries it is in `bridgework.rs`.
use crate::{meet::Main, tunnel::{self, Dry, Mouth}};
use crate::bridgework::{Facts, Work};
pub use crate::bridgework::Face;
use piedmont_core::Long;
use crate::plan::Road;
use serde_json::Value;
use std::{collections::HashMap, sync::Arc};

type P = [f64; 2];
/// a deck this much higher than the feet, or the road, is still the one underfoot
pub const STEP_UP: f64 = 1.2;
/// past the pavement's edge a deck still carries this far
const EDGE: f64 = 0.6;
/// a bridge the map says is this high over what it crosses is up in the air from end to end
const HIGH: f64 = 3.0;
/// m between two cuts of a deck
const STEP: f64 = 5.0;

/// one cut across a deck: its place, the way it runs, how far along its road that is, and how high the paving lies there
#[derive(Clone, Copy, Debug)]
pub struct Row { pub p: P, pub d: P, pub s: f64, pub y: f64 }
impl Row { /** so many metres to the right */ pub fn across(&self, o: f64) -> P { [self.p[0] - self.d[1] * o, self.p[1] + self.d[0] * o] } }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum On { Road, Path, Rail }
/// `s`: from where to where along its road; `walk`: a walk's width on its left and right; `under`: where along it there is a hill over it, for one that is a tunnel
#[derive(Clone, Debug)]
pub struct Deck { pub road: String, pub on: On, pub s: P, pub rows: Vec<Row>, pub half: f64, pub off: f64, pub walk: P, pub work: Work, pub under: Option<P>, /** how high over a tunnel's road the lowest street passes at either end of it */ pub over: P }
impl Deck {
    pub fn has(&self, s: f64) -> bool { s > self.s[0] && s < self.s[1] }
    /// has it left the ground there? (Before a tunnel its road is its own already, and yet no grass grows on it.)
    pub fn off_the_ground(&self, s: f64) -> bool { self.under.map_or(self.has(s), |u| s > u[0] && s < u[1]) }
    /// how far left and right its concrete goes, from the line
    pub(crate) fn out(&self) -> P { let side = |w: f64| if self.on != On::Road { 0.1 } else if w > 0.0 { 0.3 + w } else { 0.35 }; [self.off - self.half - side(self.walk[0]), self.off + self.half + side(self.walk[1])] }
}

struct Said { s: P, high: f64, lift: Vec<P>, walk: P, rec: Value }
/// what `bridges.json` of a map says, by the road it is on; a map without one has the stretches its roads themselves call raised
#[derive(Default)]
pub struct Bridges { by: HashMap<String, Vec<Said>>, /** those that are on no road: paths and railways */ pub loose: Vec<Arc<Deck>>, /** how much higher roads lie than they were measured */ pub up: f64, /** what else the roads of any piece of the map meet */ pub main: Main }
fn n(v: &Value) -> f64 { v.as_f64().unwrap_or(0.0) }
impl Bridges {
    /// `text`: the file, if there is one; `m`: the manifest
    pub fn read(text: Option<&str>, m: &Value) -> Bridges {
        let mut out = Bridges { up: n(&m["layers"]["pyramid"]["road_lift_m"]), main: Main::read(m), ..Bridges::default() };
        let all: Value = text.and_then(|t| serde_json::from_str(t).ok()).unwrap_or(Value::Null);
        for b in all["bridges"].as_array().into_iter().flatten() {
            let pair = |v: &Value| [n(&v[0]), n(&v[1])];
            if let (Some(road), true) = (b["road"].as_str(), b["on"] == "road") {
                let lift = b["lift"].as_array().into_iter().flatten().map(pair).collect();
                out.by.entry(road.into()).or_default().push(Said { s: pair(&b["s"]), high: n(&b["high"]), lift, walk: [n(&b["walk"]["left"]), n(&b["walk"]["right"])], rec: brief(b) });
            } else if n(&b["high"]) > 1.0 {
                let line: Vec<(P, f64)> = b["line"].as_array().into_iter().flatten().map(|c| ([n(&c[0]), -n(&c[1])], n(&c[2]))).collect();
                if line.len() < 2 { continue }
                let on = if b["on"] == "rail" { On::Rail } else { On::Path };
                let mut d = Deck { road: b["id"].as_str().unwrap_or("").into(), on, s: [0.0, f64::MAX], rows: rows(&line, 0.0), half: b["width"].as_f64().unwrap_or(3.0).max(1.2) / 2.0, off: 0.0, walk: [0.0; 2], work: Work::default(), under: None, over: [f64::MAX; 2] };
                d.work = work(&d, &[b], "", out.up);
                out.loose.push(Arc::new(d));
            }
        }
        out
    }
    /// The decks of a road as the map writes it. Its line gets a point where one begins and ends.
    pub(crate) fn of(&self, b: &Value, r: &mut Road) {
        let said = b["id"].as_str().and_then(|i| self.by.get(i)).map_or(&[][..], |v| v);
        let mut runs: Vec<P> = b["elev_s"].as_array().into_iter().flatten().map(|e| [n(&e[0]), n(&e[1])]).chain(said.iter().filter(|q| q.high >= HIGH || !q.lift.is_empty()).map(|q| q.s)).filter(|r| r[1] - r[0] > 4.0).collect();
        if b["coords"][0][2].is_null() { return }
        runs.sort_by(|a, b| a[0].total_cmp(&b[0]));
        let mut whole: Vec<P> = vec![];
        for r in runs { match whole.last_mut() { Some(l) if r[0] < l[1] + 12.0 => l[1] = l[1].max(r[1]), _ => whole.push(r) } }
        let z: Vec<f64> = b["coords"].as_array().into_iter().flatten().map(|c| n(&c[2])).collect();
        // how far along each point is, and how high
        let mut at: Vec<(P, f64, f64)> = vec![];
        for (i, p) in r.line.iter().enumerate() { let s = at.last().map_or(0.0, |l| l.1 + (p[0] - l.0[0]).long(p[1] - l.0[1])); at.push((*p, s, z[i])) }
        let long = at[at.len() - 1].1;
        // (one that all but reaches an end of the road goes to it)
        for w in &mut whole { if w[0] < 6.0 { w[0] = 0.0 } if w[1] > long - 6.0 { w[1] = long } }
        // a tunnel's road is its own a little way out into the open, but not on to a bridge or into the next tunnel
        let mut under: Vec<P> = b["under_s"].as_array().into_iter().flatten().map(|e| [n(&e[0]).max(0.0), n(&e[1]).min(long)]).filter(|u| u[1] - u[0] > 4.0).collect();
        under.sort_by(|a, b| a[0].total_cmp(&b[0]));
        under.dedup_by(|b, a| { let one = b[0] - a[1] < 4.0; if one { a[1] = a[1].max(b[1]) } one });
        let tubes: Vec<(P, P)> = under.iter().enumerate().map(|(i, u)| {
            let (mut lo, mut hi) = ((u[0] - tunnel::CUT).max(0.0), (u[1] + tunnel::CUT).min(long));
            if i > 0 { lo = lo.max((under[i - 1][1] + u[0]) / 2.0) }
            if let Some(v) = under.get(i + 1) { hi = hi.min((v[0] + u[1]) / 2.0) }
            for w in &whole { if w[1] < u[0] + 6.0 { lo = lo.max(w[1]) } if w[0] > u[1] - 6.0 { hi = hi.min(w[0]) } }
            ([lo.min(u[0]), hi.max(u[1])], *u)
        }).collect();
        r.low = tunnel::dry(&at, self.up, r.half + r.off.abs(), |s| whole.iter().any(|w| s >= w[0] && s <= w[1]));
        if whole.is_empty() && tubes.is_empty() { return }
        for s in whole.iter().chain(tubes.iter().flat_map(|t| [&t.0, &t.1])).flatten() {
            let k = at.partition_point(|a| a.1 < *s);
            if k == 0 || k == at.len() || (at[k].1 - s).abs() < 0.3 || (at[k - 1].1 - s).abs() < 0.3 { continue }
            let (a, b) = (at[k - 1], at[k]);
            let t = (s - a.1) / (b.1 - a.1);
            at.insert(k, ([a.0[0] + (b.0[0] - a.0[0]) * t, a.0[1] + (b.0[1] - a.0[1]) * t], *s, a.2 + (b.2 - a.2) * t));
        }
        for a in &mut at { for q in said { if let Some(y) = lift(&q.lift, a.1) { a.2 = y } } }
        r.line = at.iter().map(|a| a.0).collect();
        let part = |w: P| -> Vec<&(P, f64, f64)> { at.iter().filter(|a| a.1 > w[0] - 0.35 && a.1 < w[1] + 0.35).collect() };
        for (w, u) in tubes {
            let part = part(w);
            if part.len() < 2 { continue }
            let line: Vec<_> = part.iter().map(|a| (a.0, a.2 + self.up)).collect();
            r.decks.push(Arc::new(Deck { road: r.id.clone(), on: On::Road, s: [part[0].1, part[part.len() - 1].1], rows: rows(&line, part[0].1), half: r.half, off: r.off, walk: [0.0; 2], work: Work::default(), under: Some(u), over: u.map(|s| b["over_s"].as_array().into_iter().flatten().filter(|o| (n(&o[0]) - s).abs() < 0.5).map(|o| n(&o[1])).fold(f64::MAX, f64::min)) }));
        }
        for w in whole {
            let part = part(w);
            if part.len() < 2 { continue }
            let of = |k: usize| said.iter().filter(|q| q.s[0] < w[1] && q.s[1] > w[0]).map(|q| q.walk[k]).fold(0.0, f64::max);
            let line: Vec<_> = part.iter().map(|a| (a.0, a.2 + self.up)).collect();
            let mut d = Deck { road: r.id.clone(), on: On::Road, s: [part[0].1, part[part.len() - 1].1], rows: rows(&line, part[0].1), half: r.half, off: r.off, walk: [of(0), of(1)], work: Work::default(), under: None, over: [f64::MAX; 2] };
            let recs: Vec<&Value> = said.iter().filter(|q| q.s[0] < w[1] && q.s[1] > w[0]).map(|q| &q.rec).collect();
            d.work = work(&d, &recs, b["highway"].as_str().unwrap_or(""), self.up);
            r.decks.push(Arc::new(d));
        }
    }
}
fn brief(b: &Value) -> Value { serde_json::json!({ "on": b["on"], "s": b["s"], "class": b["class"], "tags": b["tags"], "length": b["length"], "high": b["high"], "under": b["under"] }) }
/// what a bridge has to do, as the map writes of it
pub(crate) fn facts(b: &Value, wide: f64, radius: f64) -> Facts<'_> {
    let on = match b["on"].as_str() { Some("rail") => On::Rail, Some("path") => On::Path, _ => On::Road };
    Facts { on, class: b["class"].as_str().unwrap_or(""), long: n(&b["length"]), wide, high: n(&b["high"]), need: below(&[b], &["road", "rail"], 3.2), water: below(&[b], &["water"], 2.0), radius, room: 99.0, tags: &b["tags"] }
}
/// the longest stretch with one of these below it, two of them as one where less than `gap` metres are between
fn below(recs: &[&Value], what: &[&str], gap: f64) -> f64 {
    let mut z: Vec<P> = recs.iter().flat_map(|b| b["under"].as_array().into_iter().flatten()).filter(|u| what.contains(&u["on"].as_str().unwrap_or(""))).map(|u| [n(&u["s"][0]), n(&u["s"][1])]).collect();
    z.sort_by(|a, b| a[0].total_cmp(&b[0]));
    let (mut most, mut l) = (0f64, [f64::MIN; 2]);
    for q in z { if q[0] - l[1] < gap { l[1] = l[1].max(q[1]) } else { l = q } most = most.max(l[1] - l[0]) }
    most
}
/// how a deck is made, by all the map says of the bridges along it; the longest of them has its name
fn work(d: &Deck, recs: &[&Value], class: &str, up: f64) -> Work {
    let none = Value::Null;
    let long = d.rows[d.rows.len() - 1].s - d.rows[0].s;
    let main = recs.iter().max_by(|a, b| n(&a["length"]).total_cmp(&n(&b["length"]))).copied().unwrap_or(&none);
    let [l, r] = d.out();
    // the tightest bend, a little evened out
    let (mut turn, mut radius) = (0.0, f64::INFINITY);
    for (k, w) in d.rows.windows(2).enumerate() {
        turn = turn * 0.6 + (w[0].d[0] * w[1].d[1] - w[0].d[1] * w[1].d[0]).abs().min(1.0) * 0.4;
        if turn > 1e-3 && k > 2 { radius = radius.min((w[1].s - w[0].s) / turn) }
    }
    // no deeper than what passes below leaves room for (a lorry is 4.5 m with what the rules want above it)
    let from = if d.on == On::Road { 0.0 } else { d.rows[0].s };
    let room = recs.iter().flat_map(|b| b["under"].as_array().into_iter().flatten()).filter(|u| u["on"] == "road" || u["on"] == "rail").filter_map(|u| {
        let (z, s) = (u["z"].as_f64()?, from + (n(&u["s"][0]) + n(&u["s"][1])) / 2.0);
        let q = d.rows.iter().min_by(|a, b| (a.s - s).abs().total_cmp(&(b.s - s).abs()))?;
        Some(q.y - z - up - 4.5)
    }).fold(99.0, f64::min);
    let high = recs.iter().map(|b| n(&b["high"])).fold(if recs.is_empty() { 7.0 } else { 0.0 }, f64::max);
    Facts { on: d.on, class: main["class"].as_str().unwrap_or(class), long, high, need: below(recs, &["road", "rail"], 3.2), water: below(recs, &["water"], 2.0), room, ..facts(main, r - l, radius) }.design()
}
/// what is made of it: a tunnel, or what carries it (`bridgework.rs`)
pub fn shape(plan: &crate::plan::Plan, d: &Deck, mine: &dyn Fn(usize) -> bool, ground: &dyn Fn(P) -> Option<f64>) -> Vec<Face> { if d.under.is_some() { tunnel::shape(plan, d, mine, ground) } else { crate::bridgework::shape(plan, d, mine, ground) } }
/// the height a road is put up to where the map still has it on the bed of the river
fn lift(l: &[P], s: f64) -> Option<f64> {
    if l.is_empty() || s < l[0][0] || s > l[l.len() - 1][0] { return None }
    let k = l.partition_point(|a| a[0] < s).clamp(1, l.len().max(2) - 1);
    let (a, b) = (l[k - 1], *l.get(k)?);
    Some(a[1] + (b[1] - a[1]) * ((s - a[0]) / (b[0] - a[0]).max(1e-6)).clamp(0.0, 1.0))
}
fn rows(line: &[(P, f64)], from: f64) -> Vec<Row> {
    let flat: Vec<P> = line.iter().map(|l| l.0).collect();
    let mut s = 0.0;
    let run: Vec<f64> = (0..flat.len()).map(|i| { if i > 0 { s += (flat[i][0] - flat[i - 1][0]).long(flat[i][1] - flat[i - 1][1]) } s }).collect();
    stations(&flat, STEP).into_iter().map(|(p, d, s)| {
        let k = run.partition_point(|r| *r < s).clamp(1, run.len() - 1);
        let t = ((s - run[k - 1]) / (run[k] - run[k - 1]).max(1e-6)).clamp(0.0, 1.0);
        Row { p, d, s: from + s, y: line[k - 1].1 + (line[k].1 - line[k - 1].1) * t }
    }).collect()
}
/// a line with a point every `step` metres at most, bent smoothly through its own points; each with its way there and how far along it is
pub fn stations(l: &[P], step: f64) -> Vec<(P, P, f64)> {
    let mut out: Vec<(P, P, f64)> = vec![];
    let mut s = 0.0;
    for i in 0..l.len() - 1 {
        let (a, b) = (l[i], l[i + 1]);
        let len = (b[0] - a[0]).long(b[1] - a[1]);
        if len < 0.05 { continue }
        let (p, q) = (l[i.saturating_sub(1)], l[(i + 2).min(l.len() - 1)]);
        let n = (len / step).ceil().max(1.0) as usize;
        for k in usize::from(!out.is_empty())..=n {
            let t = k as f64 / n as f64;
            let of = |c: usize| {
                // slopes as if the points on either side were as far off as these two are from each other
                let far = |u: P, v: P| (v[0] - u[0]).long(v[1] - u[1]).max(0.05);
                let m0 = if i == 0 { b[c] - a[c] } else { 0.5 * ((a[c] - p[c]) / far(p, a) + (b[c] - a[c]) / len) * len };
                let m1 = if i + 2 >= l.len() { b[c] - a[c] } else { 0.5 * ((q[c] - b[c]) / far(b, q) + (b[c] - a[c]) / len) * len };
                let (t2, t3) = (t * t, t * t * t);
                ((2.0 * t3 - 3.0 * t2 + 1.0) * a[c] + (t3 - 2.0 * t2 + t) * m0 + (3.0 * t2 - 2.0 * t3) * b[c] + (t3 - t2) * m1,
                 (6.0 * t2 - 6.0 * t) * a[c] + (3.0 * t2 - 4.0 * t + 1.0) * m0 + (6.0 * t - 6.0 * t2) * b[c] + (3.0 * t2 - 2.0 * t) * m1)
            };
            let (x, z) = (of(0), of(1));
            let d = x.1.long(z.1).max(1e-9);
            out.push(([x.0, z.0], [x.1 / d, z.1 / d], s + len * t));
        }
        s += len;
    }
    out
}

const CELL: f64 = 32.0;
fn cell(v: f64) -> i32 { (v / CELL).floor() as i32 }
/// all decks round about, and which is over a place; where the ground is cut for a tunnel, and where the sea is left out
#[derive(Default)]
pub struct Decks { pub all: Vec<Arc<Deck>>, pub mouths: Vec<Mouth>, pub dry: Vec<Dry>, near: HashMap<(i32, i32), Vec<(u32, u32)>> }
impl Decks {
    pub fn new(all: Vec<Arc<Deck>>) -> Decks {
        let mut near: HashMap<_, Vec<_>> = HashMap::new();
        for (i, d) in all.iter().enumerate() { for (k, w) in d.rows.windows(2).enumerate() {
            let out = d.half + d.off.abs() + 2.0;
            let of = |c: usize| cell(w[0].p[c].min(w[1].p[c]) - out)..=cell(w[0].p[c].max(w[1].p[c]) + out);
            for x in of(0) { for z in of(1) { near.entry((x, z)).or_default().push((i as u32, k as u32)) } }
        } }
        let mut out = Decks { all, near, ..Decks::default() };
        out.mouths = tunnel::mouths(&out);
        out
    }
    /// each deck over a place or no more than `pad` beside it, and how high it is there
    pub fn over(&self, x: f64, z: f64, pad: f64) -> impl Iterator<Item = (&Arc<Deck>, f64)> + '_ {
        self.near.get(&(cell(x), cell(z))).into_iter().flatten().filter_map(move |&(i, k)| {
            let d = &self.all[i as usize];
            let (a, b) = (&d.rows[k as usize], &d.rows[k as usize + 1]);
            let (ex, ez) = (b.p[0] - a.p[0], b.p[1] - a.p[1]);
            let t = ((x - a.p[0]) * ex + (z - a.p[1]) * ez) / (ex * ex + ez * ez).max(1e-9);
            if !(-0.01..=1.01).contains(&t) { return None }
            let l = ex.long(ez).max(1e-9);
            let right = ((z - a.p[1]) * ex - (x - a.p[0]) * ez) / l - d.off;
            (right.abs() <= d.half + pad).then(|| (d, a.y + (b.y - a.y) * t))
        })
    }
    /// the highest deck there that is not above whoever is at height `from`
    pub fn under(&self, x: f64, z: f64, from: f64) -> Option<f64> { self.over(x, z, EDGE).filter(|d| d.0.under.is_none()).map(|d| d.1).filter(|y| *y <= from + STEP_UP).reduce(f64::max) }
    /// The road of the tunnel that whoever is at height `from` is in; `hill`: the ground there. In a tunnel is who is nearer to its road than to what is over it.
    pub fn below(&self, x: f64, z: f64, from: f64, hill: f64) -> Option<f64> { self.over(x, z, EDGE + 0.3).filter(|d| d.0.under.is_some() && d.1 <= from + STEP_UP && from < (d.1 + hill) / 2.0 + 0.6).map(|d| d.1).reduce(f64::max) }
    /// is there a tunnel's roof over somebody at height `y`? (Not yet where the hill is cut open before it.)
    pub fn roofed(&self, x: f64, z: f64, y: f64) -> bool {
        self.over(x, z, EDGE + 0.3).any(|(d, h)| y > h - 1.0 && y < h + tunnel::ROOM && d.under.is_some_and(|[a, b]| {
            let far = |r: &&Row| (r.p[0] - x).long(r.p[1] - z);
            d.rows.iter().min_by(|a, b| far(a).total_cmp(&far(b))).is_some_and(|r| r.s > a + 1.0 && r.s < b - 1.0)
        }))
    }
    /// the cut nearest to a place on the deck that is about as high as `y` there, and half its width
    pub fn line(&self, x: f64, z: f64, y: f64) -> Option<(Row, f64)> {
        let d = self.over(x, z, 3.0).filter(|d| (d.1 - y).abs() < 4.0).min_by(|a, b| (a.1 - y).abs().total_cmp(&(b.1 - y).abs()))?.0;
        let far = |r: &&Row| (r.p[0] - x).long(r.p[1] - z);
        d.rows.iter().min_by(|a, b| far(a).total_cmp(&far(b))).map(|r| (*r, d.half))
    }
    /// the nearest cut across a road's deck within `reach`, and how far off it is; `Plan::road_at` knows only roads on the ground
    pub fn nearest(&self, x: f64, z: f64, reach: f64) -> Option<(&Arc<Deck>, Row, f64)> {
        self.all.iter().filter(|d| d.on == On::Road).flat_map(|d| d.rows.iter().map(move |r| (d, *r, (r.p[0] - x).long(r.p[1] - z)))).filter(|r| r.2 <= reach).min_by(|a, b| a.2.total_cmp(&b.2))
    }
    /// the deck of a road of that name, for what drives on it
    pub fn of(&self, road: &str, x: f64, z: f64) -> Option<f64> { self.over(x, z, EDGE).find(|d| d.0.road == road).map(|d| d.1) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plan::Plan;
    fn road() -> (Value, Road) {
        let b = serde_json::json!({ "id": "r1", "highway": "secondary", "elev_s": [[40.0, 60.0]], "coords": (0..11).map(|i| [i as f64 * 10.0, 0.0, 5.0]).collect::<Vec<_>>() });
        let line = (0..11).map(|i| [f64::from(i) * 10.0, 0.0]).collect();
        let r = Road { id: "r1".into(), line, half: 4.0, ..Road::default() };
        (b, r)
    }
    #[test]
    fn who_stands_under_a_deck_is_not_on_it() {
        let (b, mut r) = road();
        let said = r#"{"bridges":[{"on":"road","road":"r1","s":[33.0,58.0],"high":5.0}]}"#;
        Bridges::read(Some(said), &Value::Null).of(&b, &mut r);
        assert_eq!((r.decks.len(), r.line.len(), r.decks[0].s), (1, 12, [33.0, 60.0]));
        let d = Decks::new(r.decks.clone());
        assert_eq!((d.under(50.0, 2.0, 4.5), d.under(50.0, 2.0, 0.0), d.under(20.0, 0.0, 9.0), d.under(50.0, 9.0, 9.0)), (Some(5.0), None, None, None));
        assert_eq!((d.of("r1", 50.0, 0.0), d.of("r2", 50.0, 0.0)), (Some(5.0), None));
    }
    /// The circle over an underpass is a bridge, and the streets that leave it go out through its side: no parapet stands across them.
    #[test]
    fn no_parapet_stands_across_a_road_that_leaves_the_bridge() {
        let (b, mut r) = road();
        let said = r#"{"bridges":[{"on":"road","road":"r1","s":[30.0,70.0],"high":5.0,"length":40.0}]}"#;
        Bridges::read(Some(said), &Value::Null).of(&b, &mut r);
        let d = r.decks[0].clone();
        let mut plan = Plan::default();
        plan.decks = Decks::new(r.decks.clone());
        // (it ends in the middle of the bridge, and is wider than that: the far side stays shut)
        plan.roads = crate::plan::Ways::new(vec![r, Road { id: "r2".into(), line: vec![[50.0, 0.0], [50.0, 40.0]], half: 6.0, ..Road::default() }]);
        // where along it there is a parapet, on its left and on its right
        let walls = |level: f64| {
            let all = shape(&plan, &d, &|_| true, &|_| Some(level));
            [0, 1].map(|side| { let mut k: Vec<u32> = all.iter().filter_map(|f| f.rail).filter(|f| f.1 == side).map(|f| f.0).collect(); k.dedup(); k.iter().map(|k| (d.rows[*k as usize].p[0] + d.rows[*k as usize + 1].p[0]) / 2.0).collect::<Vec<_>>() })
        };
        let [left, right] = walls(5.0);
        assert_eq!(left.len(), d.rows.len() - 1, "the side nobody leaves by is shut: {left:?}");
        assert!(right.iter().all(|x| (x - 50.0).abs() > 6.0) && right.iter().any(|x| *x < 44.0) && right.iter().any(|x| *x > 56.0), "{right:?}");
        // and a road that passes below opens nothing
        assert!(walls(0.0).iter().all(|w| w.len() == d.rows.len() - 1));
    }
    /// The solid ground is squares of a metre, and what is made for the eye is not: a wheel finds no ditch where a bridge ends, and no wall where a road comes out of a hill.
    #[test]
    fn a_wheel_gets_off_a_bridge_and_out_of_a_tunnel() {
        use crate::physics::{ground_query, Layer, Physics, Terrain};
        use rapier3d::prelude::*;
        let solid = |plan: &Plan, d: &Deck, ground: &dyn Fn(P) -> Option<f64>| {
            let (mut p, mut t) = (Physics::default(), Terrain::default());
            t.update(&mut p, 50.0, 0.0, 99, &|x, z| ground([x, z]), &plan.decks.mouths);
            for f in shape(plan, d, &|_| true, ground).into_iter().filter(|f| f.solid && f.rail.is_none()) {
                let c = f.at.map(|q| Vector::new(q[0] as f32, q[1] as f32, q[2] as f32).into()).to_vec();
                if let Ok(c) = ColliderBuilder::trimesh_with_flags(c, vec![[0, 1, 2], [0, 2, 3]], TriMeshFlags::DELETE_DEGENERATE_TRIANGLES) { p.fixed([0.0; 3], Physics::describe(c, Layer::Structure, false)); }
            }
            p
        };
        let along = |p: &Physics, what: &str| for z in [-2.93, 0.07, 3.03] {
            for i in 100..900 { let x = f64::from(i) / 10.0 + 0.013; let far = p.ray([x, 5.75, z], [0.0, -1.0, 0.0], 30.0, ground_query(), None).map(|h| h.0); assert!(far.is_some_and(|f| (0.4..1.1).contains(&f)), "{what}, at {x} {z}: {far:?}") }
            for (from, way) in [(10.0, 1.0), (90.0, -1.0)] { let hit = p.ray([from, 5.75, z], [way, 0.0, 0.0], 80.0, ground_query(), None).map(|h| from + way * h.0); assert!(hit.is_none(), "{what}: something stands across it at {hit:?} {z}") }
        };
        for [a, b] in [[33.4, 66.6], [33.0, 66.0], [32.6, 67.4]] {
            let (mut b_, mut r) = road();
            b_["elev_s"] = serde_json::json!([[a, b]]);
            Bridges::default().of(&b_, &mut r);
            let mut plan = Plan::default();
            plan.decks = Decks::new(r.decks.clone());
            for past in [0.0, 1.3, 4.0] { along(&solid(&plan, &r.decks[0], &|p| Some(if p[0] > a - past && p[0] < b + past { 0.0 } else { 5.0 })), "the bridge") }
            // (the hill begins where the road goes in, or half a metre from there)
            for by in [-0.5, 0.0, 0.5] {
                let (mut b_, mut r) = road();
                b_["elev_s"] = Value::Null;
                b_["under_s"] = serde_json::json!([[a, b]]);
                Bridges::default().of(&b_, &mut r);
                let mut plan = Plan::default();
                plan.decks = Decks::new(r.decks.clone());
                along(&solid(&plan, &r.decks[0], &|p| Some(if p[0] > a - by && p[0] < b + by { 14.0 } else { 5.0 })), "the tunnel");
            }
        }
    }
    #[test]
    fn all_its_faces_look_out() {
        let (b, mut r) = road();
        let said = r#"{"bridges":[{"on":"road","road":"r1","s":[40.0,60.0],"high":5.0,"length":20.0,"walk":{"left":1.5,"right":0}}]}"#;
        Bridges::read(Some(said), &Value::Null).of(&b, &mut r);
        let mut plan = Plan::default();
        plan.decks = Decks::new(r.decks.clone());
        let all: Vec<Face> = shape(&plan, &r.decks[0], &|_| true, &|p| Some(if p[0] > 40.0 && p[0] < 60.0 { 0.0 } else { 5.0 }));
        // A closed shape has as much to one side as to the other, but for its two open ends. The deck is closed also where
        // a parapet stands, for when that is gone; the parapet has no underside, nor has the slab behind each end. (Here nobody sees that: the ground is as high as it, and there is no ditch.)
        assert!(all.iter().any(|f| f.rail.is_some()));
        let mut sum = [0.0; 3];
        for f in all.iter().filter(|f| f.rail.is_none() && f.seen) { let [a, b, c, _] = f.at; let (u, v) = ([0, 1, 2].map(|i| b[i] - a[i]), [0, 1, 2].map(|i| c[i] - b[i])); for i in 0..3 { let (j, k) = ((i + 1) % 3, (i + 2) % 3); sum[i] += u[j] * v[k] - u[k] * v[j] } }
        assert!(sum.iter().all(|v| v.abs() < 1e-6), "{sum:?}");
        let top = &all[0];
        let (u, v) = ([0, 1, 2].map(|i| top.at[1][i] - top.at[0][i]), [0, 1, 2].map(|i| top.at[2][i] - top.at[1][i]));
        assert!(top.paved && u[2] * v[0] - u[0] * v[2] > 0.0, "the road looks up");
    }
}
