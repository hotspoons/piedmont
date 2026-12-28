//! What of a map is up in the air: which stretches of its roads are bridges, how high their decks are, which of several
//! levels something stands on, and the shape that carries them (`world/levels.ts` and `world/bridges/`, much abridged:
//! one kind of bridge, a slab on piers, whatever it is in truth). A deck is no part of what lies on the ground: the
//! road under it, its kerbs and its grass know nothing of it.
use crate::meet::Main;
use piedmont_core::Long;
use crate::plan::{Plan, Road};
use serde_json::Value;
use std::{collections::HashMap, sync::Arc};

type P = [f64; 2];
type S = [f64; 3];
/// a deck this much higher than the feet, or the road, is still the one underfoot
pub const STEP_UP: f64 = 1.2;
/// past the pavement's edge a deck still carries this far
const EDGE: f64 = 0.6;
/// a bridge the map says is this high over what it crosses is up in the air from end to end
const HIGH: f64 = 3.0;
/// m between two cuts of a deck, and from one pier to the next
const STEP: f64 = 5.0;
const SPAN: f64 = 28.0;
const PARAPET: f64 = 0.3;

/// one cut across a deck: its place, the way it runs, how far along its road that is, and how high the paving lies there
#[derive(Clone, Copy, Debug)]
pub struct Row { pub p: P, pub d: P, pub s: f64, pub y: f64 }
impl Row { /** so many metres to the right */ pub fn across(&self, o: f64) -> P { [self.p[0] - self.d[1] * o, self.p[1] + self.d[0] * o] } }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum On { Road, Path, Rail }
/// `s`: from where to where along its road; `walk`: a walk's width on its left and right
#[derive(Clone, Debug)]
pub struct Deck { pub road: String, pub on: On, pub s: P, pub rows: Vec<Row>, pub half: f64, pub off: f64, pub walk: P }
impl Deck {
    pub fn has(&self, s: f64) -> bool { s > self.s[0] && s < self.s[1] }
    /// how far left and right its concrete goes, from the line
    fn out(&self) -> P { let side = |w: f64| if self.on != On::Road { 0.1 } else if w > 0.0 { 0.3 + w } else { 0.35 }; [self.off - self.half - side(self.walk[0]), self.off + self.half + side(self.walk[1])] }
}

struct Said { s: P, high: f64, lift: Vec<P>, walk: P }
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
                out.by.entry(road.into()).or_default().push(Said { s: pair(&b["s"]), high: n(&b["high"]), lift, walk: [n(&b["walk"]["left"]), n(&b["walk"]["right"])] });
            } else if n(&b["high"]) > 1.0 {
                let line: Vec<(P, f64)> = b["line"].as_array().into_iter().flatten().map(|c| ([n(&c[0]), -n(&c[1])], n(&c[2]))).collect();
                if line.len() < 2 { continue }
                let on = if b["on"] == "rail" { On::Rail } else { On::Path };
                out.loose.push(Arc::new(Deck { road: b["id"].as_str().unwrap_or("").into(), on, s: [0.0, f64::MAX], rows: rows(&line, 0.0), half: b["width"].as_f64().unwrap_or(3.0).max(1.2) / 2.0, off: 0.0, walk: [0.0; 2] }));
            }
        }
        out
    }
    /// The decks of a road as the map writes it. Its line gets a point where one begins and ends.
    pub(crate) fn of(&self, b: &Value, r: &mut Road) {
        let said = b["id"].as_str().and_then(|i| self.by.get(i)).map_or(&[][..], |v| v);
        let mut runs: Vec<P> = b["elev_s"].as_array().into_iter().flatten().map(|e| [n(&e[0]), n(&e[1])]).chain(said.iter().filter(|q| q.high >= HIGH || !q.lift.is_empty()).map(|q| q.s)).filter(|r| r[1] - r[0] > 4.0).collect();
        if runs.is_empty() || b["coords"][0][2].is_null() { return }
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
        for s in whole.iter().flatten() {
            let k = at.partition_point(|a| a.1 < *s);
            if k == 0 || k == at.len() || (at[k].1 - s).abs() < 0.3 || (at[k - 1].1 - s).abs() < 0.3 { continue }
            let (a, b) = (at[k - 1], at[k]);
            let t = (s - a.1) / (b.1 - a.1);
            at.insert(k, ([a.0[0] + (b.0[0] - a.0[0]) * t, a.0[1] + (b.0[1] - a.0[1]) * t], *s, a.2 + (b.2 - a.2) * t));
        }
        for a in &mut at { for q in said { if let Some(y) = lift(&q.lift, a.1) { a.2 = y } } }
        r.line = at.iter().map(|a| a.0).collect();
        for w in whole {
            let part: Vec<&(P, f64, f64)> = at.iter().filter(|a| a.1 > w[0] - 0.35 && a.1 < w[1] + 0.35).collect();
            if part.len() < 2 { continue }
            let of = |k: usize| said.iter().filter(|q| q.s[0] < w[1] && q.s[1] > w[0]).map(|q| q.walk[k]).fold(0.0, f64::max);
            let line: Vec<_> = part.iter().map(|a| (a.0, a.2 + self.up)).collect();
            r.decks.push(Arc::new(Deck { road: r.id.clone(), on: On::Road, s: [part[0].1, part[part.len() - 1].1], rows: rows(&line, part[0].1), half: r.half, off: r.off, walk: [of(0), of(1)] }));
        }
    }
}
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
/// all decks round about, and which is over a place
#[derive(Default)]
pub struct Decks { pub all: Vec<Arc<Deck>>, near: HashMap<(i32, i32), Vec<(u32, u32)>> }
impl Decks {
    pub fn new(all: Vec<Arc<Deck>>) -> Decks {
        let mut near: HashMap<_, Vec<_>> = HashMap::new();
        for (i, d) in all.iter().enumerate() { for (k, w) in d.rows.windows(2).enumerate() {
            let out = d.half + d.off.abs() + 2.0;
            let of = |c: usize| cell(w[0].p[c].min(w[1].p[c]) - out)..=cell(w[0].p[c].max(w[1].p[c]) + out);
            for x in of(0) { for z in of(1) { near.entry((x, z)).or_default().push((i as u32, k as u32)) } }
        } }
        Decks { all, near }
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
    pub fn under(&self, x: f64, z: f64, from: f64) -> Option<f64> { self.over(x, z, EDGE).map(|d| d.1).filter(|y| *y <= from + STEP_UP).reduce(f64::max) }
    /// the cut nearest to a place on the deck that is about as high as `y` there, and half its width
    pub fn line(&self, x: f64, z: f64, y: f64) -> Option<(Row, f64)> {
        let d = self.over(x, z, 3.0).filter(|d| (d.1 - y).abs() < 4.0).min_by(|a, b| (a.1 - y).abs().total_cmp(&(b.1 - y).abs()))?.0;
        let far = |r: &&Row| (r.p[0] - x).long(r.p[1] - z);
        d.rows.iter().min_by(|a, b| far(a).total_cmp(&far(b))).map(|r| (*r, d.half))
    }
    /// the deck of a road of that name, for what drives on it
    pub fn of(&self, road: &str, x: f64, z: f64) -> Option<f64> { self.over(x, z, EDGE).find(|d| d.0.road == road).map(|d| d.1) }
}

/// a flat piece of a bridge, its corners in turn as seen from outside; `paved`: what is driven on, which is drawn as a road
pub struct Face { pub at: [S; 4], pub tint: S, pub paved: bool }
const CONCRETE: S = [0.63, 0.61, 0.57];
const SHADE: S = [0.5, 0.485, 0.455];
const BALLAST: S = [0.36, 0.34, 0.32];

/// The shape of a deck between those of its cuts that are `mine`, with what holds it up. `ground`: the earth, where somebody knows it.
pub fn shape(plan: &Plan, d: &Deck, mine: &dyn Fn(usize) -> bool, ground: &dyn Fn(P) -> Option<f64>) -> Vec<Face> {
    let mut out = vec![];
    let long = d.rows[d.rows.len() - 1].s - d.rows[0].s;
    let deep = if d.on == On::Path { 0.45 } else { (long.min(SPAN) / 20.0).clamp(0.7, 1.4) };
    let [l, r] = d.out();
    let v = |q: &Row, o: f64, y: f64| { let p = q.across(o); [p[0], q.y + y, p[1]] };
    let mut quad = |at: [S; 4], tint: S, paved: bool| out.push(Face { at, tint, paved });
    // where another deck goes on beside this one there is no wall between them
    let open = |q: &Row, o: f64| { let p = q.across(o); plan.decks.over(p[0], p[1], 0.3).any(|(e, y)| e.road != d.road && (y - q.y).abs() < 1.2) };
    for k in 0..d.rows.len() - 1 {
        if !mine(k) { continue }
        let (a, b) = (&d.rows[k], &d.rows[k + 1]);
        let (pl, pr) = (d.off - d.half, d.off + d.half);
        quad([v(a, pl, 0.0), v(a, pr, 0.0), v(b, pr, 0.0), v(b, pl, 0.0)], if d.on == On::Rail { BALLAST } else { CONCRETE }, d.on == On::Road);
        let bottom = [(l + 0.9).min(d.off - 0.2), (r - 0.9).max(d.off + 0.2)];
        quad([v(b, bottom[0], -deep), v(b, bottom[1], -deep), v(a, bottom[1], -deep), v(a, bottom[0], -deep)], SHADE, false);
        for (side, edge, pave, low, walk) in [(-1.0, l, pl, bottom[0], d.walk[0]), (1.0, r, pr, bottom[1], d.walk[1])] {
            // (turned round for the other side, so that every face looks out)
            let mut both = |f: [S; 4], tint: S| quad(if side > 0.0 { f } else { [f[1], f[0], f[3], f[2]] }, tint, false);
            let shut = !(open(a, edge + side * 0.1) || open(b, edge + side * 0.1));
            let up = if walk > 0.0 { 0.15 } else { 0.0 };
            if up > 0.0 { both([v(a, pave, 0.0), v(b, pave, 0.0), v(b, pave, up), v(a, pave, up)].map(|p| p), CONCRETE) }
            both([v(a, pave, up), v(a, edge, up), v(b, edge, up), v(b, pave, up)], CONCRETE);
            let rim = edge + side * if shut { PARAPET } else { 0.0 };
            let top = if !shut { up } else if d.on == On::Road { 0.85 + up } else { 1.1 };
            if shut {
                both([v(a, edge, up), v(a, edge, top), v(b, edge, top), v(b, edge, up)].map(|p| p), CONCRETE);
                both([v(a, edge, top), v(a, rim, top), v(b, rim, top), v(b, edge, top)], CONCRETE);
            }
            let slab = -0.3f64.min(deep * 0.6);
            both([v(a, rim, top), v(a, rim, slab), v(b, rim, slab), v(b, rim, top)], CONCRETE);
            both([v(a, rim, slab), v(a, low, slab), v(b, low, slab), v(b, rim, slab)], SHADE);
            both([v(a, low, slab), v(a, low, -deep), v(b, low, -deep), v(b, low, slab)], SHADE);
        }
    }
    // a box between two rows' worth of places: along the way it runs, `t` thick, from `u` to `w` across and up from `y0` to `y1`
    let mut block = |q: &Row, t: f64, [u, w]: P, [y0, y1]: P, tint: S| {
        let at = |a: f64, o: f64, y: f64| { let p = q.across(o); [p[0] + q.d[0] * a, y, p[1] + q.d[1] * a] };
        for [(a, o), (c, p)] in [[(-t, u), (-t, w)], [(t, w), (t, u)], [(-t, w), (t, w)], [(t, u), (-t, u)]] { quad([at(a, o, y0), at(c, p, y0), at(c, p, y1), at(a, o, y1)], tint, false) }
        quad([at(-t, u, y1), at(-t, w, y1), at(t, w, y1), at(t, u, y1)], tint, false);
        quad([at(t, u, y0), at(t, w, y0), at(-t, w, y0), at(-t, u, y0)], tint, false);
    };
    // the earth holds it at either end, unless another deck goes on from there
    let last = d.rows.len() - 1;
    for (k, out_of) in [(0, -1.0), (last, 1.0)] {
        if !mine(k.min(last - 1)) { continue }
        let q = d.rows[k];
        let on = [q.p[0] + q.d[0] * out_of * 1.5, q.p[1] + q.d[1] * out_of * 1.5];
        if plan.decks.over(on[0], on[1], 0.0).any(|(e, y)| !std::ptr::eq(&**e, d) && (y - q.y).abs() < 1.5) { continue }
        let Some(foot) = [q.across(l), q.p, q.across(r)].iter().filter_map(|p| ground(*p)).reduce(f64::min) else { continue };
        let r0 = Row { p: [q.p[0] - q.d[0] * out_of * 0.5, q.p[1] - q.d[1] * out_of * 0.5], ..q };
        block(&r0, 0.5, [l - PARAPET, r + PARAPET], [(foot - 2.0).min(q.y - deep - 0.5), q.y - 0.04], CONCRETE);
    }
    // and piers between, never in a road that passes below: each is moved along until it stands clear, or left out
    let many = (long / SPAN).round() as usize;
    let at = |s: f64| { let k = d.rows.partition_point(|q| q.s < s).clamp(1, last); let (a, b) = (d.rows[k - 1], d.rows[k]); let t = ((s - a.s) / (b.s - a.s).max(1e-6)).clamp(0.0, 1.0); let m = |x: f64, y: f64| x + (y - x) * t; (k - 1, Row { p: [m(a.p[0], b.p[0]), m(a.p[1], b.p[1])], d: b.d, s, y: m(a.y, b.y) }) };
    for i in 1..many.max(1) {
        for by in [0.0, 3.0, -3.0, 6.0, -6.0, 9.0, -9.0, 12.0, -12.0] {
            let (k, q) = at(d.rows[0].s + long * i as f64 / many as f64 + by);
            let wide = r - l;
            let n = if wide < 7.0 { 1 } else { (wide / 6.5).round() as usize + 1 };
            let half = if d.on == On::Path { 0.3 } else { 0.55 };
            let cols: Vec<f64> = (0..n).map(|c| if n == 1 { (l + r) / 2.0 } else { l + 1.0 + (wide - 2.0) * c as f64 / (n - 1) as f64 }).collect();
            let clear = |o: &f64| { let p = q.across(*o); let far = |h: Option<crate::plan::Hit>| h.is_none_or(|h| h.d > half + 0.9); far(plan.roads.beside(p[0], p[1], |_| true)) && far(plan.paths.edge(p[0], p[1], |_| true)) && !plan.decks.over(p[0], p[1], half + 0.9).any(|(e, y)| !std::ptr::eq(&**e, d) && y < q.y - 2.0) };
            if !cols.iter().all(clear) { continue }
            if !mine(k) { break }
            let feet: Vec<Option<f64>> = cols.iter().map(|o| ground(q.across(*o))).collect();
            if feet.iter().flatten().fold(f64::MAX, |a, b| a.min(*b)) > q.y - deep - 1.6 { break }
            let cap = q.y - deep;
            for (o, foot) in cols.iter().zip(&feet) { if let Some(f) = foot { block(&q, half, [o - half, o + half], [f - 4.0, cap - if n > 1 { 1.0 } else { 0.0 }], CONCRETE) } }
            if n > 1 { block(&q, half + 0.1, [l + 0.5, r - 0.5], [cap - 1.0, cap], CONCRETE) }
            break;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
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
    #[test]
    fn all_its_faces_look_out() {
        let (b, mut r) = road();
        Bridges::default().of(&b, &mut r);
        let mut plan = Plan::default();
        plan.decks = Decks::new(r.decks.clone());
        let all = shape(&plan, &r.decks[0], &|_| true, &|_| Some(0.0));
        // a closed shape has as much to one side as to the other, but for its two open ends
        let mut sum = [0.0; 3];
        for f in &all { let [a, b, c, _] = f.at; let (u, v) = ([0, 1, 2].map(|i| b[i] - a[i]), [0, 1, 2].map(|i| c[i] - b[i])); for i in 0..3 { let (j, k) = ((i + 1) % 3, (i + 2) % 3); sum[i] += u[j] * v[k] - u[k] * v[j] } }
        assert!(sum.iter().all(|v| v.abs() < 1e-6), "{sum:?}");
        let top = &all[0];
        let (u, v) = ([0, 1, 2].map(|i| top.at[1][i] - top.at[0][i]), [0, 1, 2].map(|i| top.at[2][i] - top.at[1][i]));
        assert!(top.paved && u[2] * v[0] - u[0] * v[2] > 0.0, "the road looks up");
    }
}
