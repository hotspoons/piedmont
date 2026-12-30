//! Races by rule, for a map that nobody has made any for: circuits and stages out of its graph of roads, as a courses.json
//! has them. A function from the roads and a place to a document, so that a bake, a plugin or a game can ask for others, and
//! what it gives can be written down and changed by hand. The map is cut into squares, and what each square has comes from
//! its own number: the same races are in the same places every time.
use super::{apart, Ask, Graph, Route, BRIDGE_OR_NOT_DRAWN, CIRCLE, P, PRIVATE};
use crate::files::breath;
use serde_json::{json, Value};
use std::{collections::{HashMap, HashSet}, f64::consts::TAU};

/// what is wanted. `many`: no more than so many; `side`: of the squares, each with one race at most, m; `far`: from `about`, m
#[derive(Clone, Copy, Debug)]
pub struct Rule { pub about: [f64; 2], pub many: usize, pub side: f64, pub far: f64 }
impl Default for Rule { fn default() -> Self { Rule { about: [0.0; 2], many: 8, side: 1500.0, far: 9000.0 } } }
/// m: how wide a gate is, how far before the line one drives in and how large that ring is, how far behind a turn a gate stands,
/// and how near and how far one gate is from the next
const GATE: f64 = 16.0;
const RUN_UP: f64 = 45.0;
const RING: f64 = 8.0;
const AFTER: f64 = 30.0;
const CLOSE: f64 = 140.0;
const APART: f64 = 900.0;
/// with fewer than these it looks for small ones too
const FEW: usize = 3;
/// a straight is at least so long, m
const STRAIGHT: f64 = 150.0;

fn luck(a: i32, b: i32, c: i32) -> f64 { let mut h = a.wrapping_mul(374_761_393) ^ b.wrapping_mul(668_265_263) ^ c.wrapping_mul(1_274_126_177); h = (h ^ ((h as u32) >> 13) as i32).wrapping_mul(1_103_515_245); f64::from((h as u32) ^ ((h as u32) >> 16)) / 4_294_967_296.0 }
/// a place so far along a line, and the way it goes there
fn at(l: &[P], s: &[f64], d: f64) -> ([f64; 2], [f64; 2]) {
    let i = s.partition_point(|v| *v <= d).clamp(1, l.len() - 1);
    let (a, b, long) = (l[i - 1], l[i], (s[i] - s[i - 1]).max(1e-9));
    let (w, t) = ([(b[0] - a[0]) / long, (b[1] - a[1]) / long], (d - s[i - 1]).clamp(0.0, long));
    ([a[0] + w[0] * t, a[1] + w[1] * t], w)
}
/// one way made of several, each beginning where the last ended
#[derive(Default)]
struct Lap { line: Vec<P>, s: Vec<f64>, turns: Vec<f64>, streets: HashMap<String, f64> }
impl Lap {
    fn long(&self) -> f64 { self.s.last().copied().unwrap_or(0.0) }
    fn add(&mut self, r: &Route) {
        let from = self.long() + self.line.last().zip(r.line.first()).map_or(0.0, |(a, b)| apart(a, b));
        for (i, t) in r.turns.iter().enumerate() {
            self.turns.push(from + t.at);
            let end = r.turns.get(i + 1).map_or(r.s.last().copied().unwrap_or(0.0), |n| n.at);
            if !t.road.is_empty() { *self.streets.entry(t.road.clone()).or_default() += end - t.at }
        }
        for (p, s) in r.line.iter().zip(&r.s) { if self.s.last().is_none_or(|l| from + s > l + 0.05) { self.line.push(*p); self.s.push(from + s) } }
    }
    /// Is it a way for a race: nothing driven twice, and nowhere turned round on the spot?
    fn good(&self) -> bool {
        if self.line.len() < 3 { return false }
        const EACH: f64 = 12.0;
        let n = (self.long() / EACH) as usize;
        let (mut been, mut twice): (HashMap<(i32, i32), usize>, usize) = (HashMap::new(), 0);
        let mut last: Option<[f64; 2]> = None;
        for i in 0..n {
            let (p, _) = at(&self.line, &self.s, i as f64 * EACH);
            let q = at(&self.line, &self.s, (i + 2) as f64 * EACH).0;
            let (x, y) = (q[0] - p[0], q[1] - p[1]);
            let l = x.hypot(y);
            if l < EACH * 0.9 { return false }
            let w = [x / l, y / l];
            if last.is_some_and(|v| v[0] * w[0] + v[1] * w[1] < -0.3) { return false }
            last = Some(w);
            let k = ((p[0] / 14.0).floor() as i32, (p[1] / 14.0).floor() as i32);
            // (the end of a circuit is where it began)
            if been.get(&k).is_some_and(|j| i - j > 6 && i + 6 < n + j) { twice += 1 }
            been.entry(k).or_insert(i);
        }
        twice * 20 < n
    }
    fn gate(&self, id: String, name: String, role: &str, order: usize, d: f64) -> Value {
        let (p, w) = at(&self.line, &self.s, d);
        let r = |v: f64| (v * 100.0).round() / 100.0;
        let h = GATE / 2.0;
        json!({ "id": id, "name": name, "role": role, "order": order, "a": [r(p[0] - w[1] * h), r(p[1] + w[0] * h)], "b": [r(p[0] + w[1] * h), r(p[1] - w[0] * h)] })
    }
    /// Where the gates between stand: behind each turn, and on the long ways between turns. `end`: where the last one is.
    fn between(&self, end: f64) -> Vec<f64> {
        let mut v: Vec<f64> = vec![];
        for t in self.turns.iter().map(|t| t + AFTER).chain([end]) {
            let from = v.last().copied().unwrap_or(0.0);
            if t - from > APART { let n = ((t - from) / APART).ceil(); for i in 1..n as usize { v.push(from + (t - from) * i as f64 / n) } }
            if t < end - CLOSE && t - v.last().copied().unwrap_or(0.0) > CLOSE { v.push(t) }
        }
        v
    }
    /// the street most of it is on
    fn street(&self) -> Option<&str> { self.streets.iter().max_by(|a, b| a.1.total_cmp(b.1).then(b.0.cmp(a.0))).map(|s| s.0.as_str()) }
}

impl Graph {
    /// The straights a race may begin on: a street with both ways on it, no bridge, no slip road, and not somebody's own.
    /// `small`: on a map of a few streets shorter ones will do, those that lead off it, and one side of a motorway.
    fn straight(&self, e: u32, small: bool) -> bool {
        let i = e as usize;
        let ends = [self.from[i], self.to[i]].map(|n| self.node[n as usize]);
        let long = f64::from(self.length[i]);
        (if small { STRAIGHT * 0.4 } else { STRAIGHT }..900.0).contains(&long) && (small || self.oneway[i] == 0) && (35..=if small { 120 } else { 90 }).contains(&self.kmh[i]) && self.flags[i] & (PRIVATE | BRIDGE_OR_NOT_DRAWN | CIRCLE) == 0
            && (small || self.main[self.from[i] as usize] & self.main[self.to[i] as usize] & 3 == 3) && !self.link.get(self.class[i] as usize).copied().unwrap_or(false) && apart(&ends[0], &ends[1]) > long * 0.996
    }
    async fn leg(&self, from: P, w: [f64; 2], to: [f64; 2]) -> Option<Route> { self.find(Ask { from, yaw: w[1].atan2(w[0]), to, again: true }).await.filter(|r| r.short < 250.0 && r.line.len() > 1) }
    /// a circuit of about so many metres that begins and ends at a place, the way `w`
    async fn circuit(&self, p: P, w: [f64; 2], long: f64, turn: f64) -> Option<Lap> {
        // three corners, the first ahead, and the ways between them are longer than straight ones
        let side = long / 3.0 / 1.35;
        let yaw = w[1].atan2(w[0]) + turn * 0.35;
        let one = [p[0] + side * yaw.cos(), p[1] + side * yaw.sin()];
        let two = [p[0] + side * (yaw + turn * TAU / 6.0).cos(), p[1] + side * (yaw + turn * TAU / 6.0).sin()];
        let mut lap = Lap::default();
        let (mut here, mut way) = ([p[0] + w[0] * 4.0, p[1] + w[1] * 4.0, p[2]], w);
        for to in [one, two, [p[0] - w[0] * 4.0, p[1] - w[1] * 4.0]] {
            let r = self.leg(here, way, to).await?;
            lap.add(&r);
            let n = r.line.len();
            here = r.line[n - 1];
            way = at(&r.line, &r.s, r.s[n - 1]).1;
        }
        // it has to come over the line the way it left it
        (way[0] * w[0] + way[1] * w[1] > 0.8 && (here[0] - p[0]).hypot(here[1] - p[1]) < 12.0 && lap.good()).then_some(lap)
    }
    async fn stage(&self, p: P, w: [f64; 2], long: f64, turn: f64) -> Option<Lap> {
        let yaw = w[1].atan2(w[0]) + turn * 0.6;
        let r = self.leg(p, w, [p[0] + long / 1.35 * yaw.cos(), p[1] + long / 1.35 * yaw.sin()]).await?;
        let mut lap = Lap::default();
        lap.add(&r);
        lap.good().then_some(lap)
    }
    /// The races of the squares about a place, the nearest first.
    pub async fn races(&self, rule: Rule) -> Value {
        let (mut out, mut starts, mut names): (Vec<Value>, Vec<P>, HashSet<String>) = (vec![], vec![], HashSet::new());
        // a map of a few streets has short ones, and more of them in one place
        for small in [false, true] {
            if small && out.len() >= FEW { break }
            let side = if small { rule.side / 4.0 } else { rule.side };
            let mut squares: HashMap<(i32, i32), Vec<u32>> = HashMap::new();
            for e in (0..self.from.len() as u32).filter(|e| self.straight(*e, small)) {
                let p = self.node[self.from[e as usize] as usize];
                if (p[0] - rule.about[0]).hypot(p[1] - rule.about[1]) < rule.far { squares.entry([p[0], p[1]].map(|v| (v / side).floor() as i32).into()).or_default().push(e) }
            }
            breath().await;
            let mut order: Vec<_> = squares.into_iter().collect();
            let far = |k: &(i32, i32)| ((f64::from(k.0) + 0.5) * side - rule.about[0]).hypot((f64::from(k.1) + 0.5) * side - rule.about[1]);
            order.sort_by(|a, b| far(&a.0).total_cmp(&far(&b.0)).then(a.0.cmp(&b.0)));
            for (k, mut all) in order {
                if out.len() >= rule.many { break }
                all.sort_by(|a, b| self.length[*b as usize].total_cmp(&self.length[*a as usize]).then(a.cmp(b)));
                // one in three is a stage, and a circuit where it can be; its length is the square's own
                let (long, stage) = ((2000.0 + 4500.0 * luck(k.0, k.1, 1).powi(2)) * if small { 0.35 } else { 1.0 }, luck(k.0, k.1, 2) < 0.34);
                'found: for (i, e) in all.iter().take(4).enumerate() {
                    for n in 0..8 {
                        let d = 2 * e + n % 2;
                        if !self.open(d) { continue }
                        let l = self.driven(d);
                        let mut s = vec![0.0];
                        for w in l.windows(2) { s.push(s[s.len() - 1] + apart(&w[0], &w[1])) }
                        let mid = s[s.len() - 1] * 0.5;
                        let (p, w) = at(&l, &s, mid);
                        let p = [p[0], p[1], l[l.len() / 2][2]];
                        if starts.iter().any(|q| apart(q, &p) < side * 0.4) { continue 'found }
                        let turn = if (n / 2 + i as u32).is_multiple_of(2) { 1.0 } else { -1.0 };
                        let long = long * if n < 4 { 1.0 } else { 0.7 };
                        // (what no circuit can be made of is still good for a stage)
                        let round = !stage && !(i == 3 && n > 3);
                        let lap = if round { self.circuit(p, w, long, turn).await } else { self.stage(p, w, long * 1.2, turn).await };
                        breath().await;
                        let Some(lap) = lap.filter(|l| l.long() > if small { 450.0 } else { 1200.0 } && l.long() < 11_000.0) else { continue };
                        let id = format!("{}{}{}", if small { "ruled" } else { "rule" }, k.0, format_args!("{:+}", k.1)).replace('+', "_").replace("-", "m");
                        let end = if round { lap.long() } else { lap.long() - 60.0 };
                        let street = lap.street().unwrap_or_else(|| self.street(*e));
                        let mut name = if street.is_empty() { format!("{} {}", if round { "Circuit" } else { "Stage" }, out.len() + 1) } else { format!("{street} {}", if round { "circuit" } else { "stage" }) };
                        let mut n = 2;
                        while !names.insert(name.clone()) { name = format!("{} {n}", name.trim_end_matches(|c: char| c.is_ascii_digit() || c == ' ')); n += 1 }
                        let between = lap.between(end);
                        if between.is_empty() { names.remove(&name); continue }
                        let mut gates = vec![];
                        if round { gates.push(lap.gate("line".into(), "Start and finish".into(), "startfinish", 0, 0.0)) } else { gates.push(lap.gate("start".into(), "Start".into(), "start", 0, 0.0)) }
                        for (i, d) in between.iter().enumerate() { gates.push(lap.gate(format!("g{}", i + 1), format!("Gate {}", i + 1), if round { "split" } else { "checkpoint" }, i + 1, *d)) }
                        if !round { gates.push(lap.gate("finish".into(), "Finish".into(), "finish", 0, end)) }
                        // one drives in a little before the line, on the right
                        let before = (mid - RUN_UP).max(6.0);
                        let (r, w) = at(&l, &s, before);
                        let laps = if !round { 1 } else if lap.long() < 2500.0 { 3 } else if lap.long() < 4500.0 { 2 } else { 1 };
                        out.push(json!({ "id": id, "name": name, "kind": if round { "circuit" } else { "stage" }, "laps": laps, "length_m": lap.long().round(), "entry": { "x": r[0] + w[1] * 2.0, "y": r[1] - w[0] * 2.0, "r": RING }, "gates": gates }));
                        starts.push(p);
                        break 'found
                    }
                }
                breath().await
            }
        }
        json!({ "version": 1, "by": "rule", "courses": out })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::race;
    fn finish<F: std::future::Future>(f: F) -> F::Output { let mut f = std::pin::pin!(f); loop { if let std::task::Poll::Ready(v) = f.as_mut().poll(&mut std::task::Context::from_waker(std::task::Waker::noop())) { return v } } }
    /// maps that were baked with a small part of their streets
    const THIN: [&str; 1] = ["patapsco-river-md"];
    /// every map that is here: a few races on each, all of them sound, and driven through the middle of their gates they are won
    #[test]
    #[ignore = "needs maps in PIEDMONT_SITES"]
    fn every_map_has_a_few() {
        let dir = std::env::var("PIEDMONT_SITES").unwrap_or("/workspace/piedmont/data/sites".into());
        let mut maps: Vec<_> = std::fs::read_dir(dir).unwrap().flatten().map(|d| d.path()).filter(|d| d.join("web/roadgraph.bin").is_file()).collect();
        maps.sort();
        assert!(!maps.is_empty());
        let mut few: Vec<String> = vec![];
        for m in maps {
            let name = m.file_name().unwrap().to_string_lossy().into_owned();
            let g = finish(Graph::read(&std::fs::read(m.join("web/roadgraph.bin")).unwrap())).unwrap();
            let n = g.node.len() as f64;
            let rule = Rule { about: [0, 1].map(|i| g.node.iter().map(|p| p[i]).sum::<f64>() / n), ..Rule::default() };
            let t = std::time::Instant::now();
            let doc = finish(g.races(rule));
            let took = t.elapsed();
            let all = race::read(&doc);
            println!("{name}: {} edges, {took:.0?}", g.size().1);
            for (c, v) in all.iter().zip(doc["courses"].as_array().unwrap()) { println!("    {} {:.1} km", c.say(), v["length_m"].as_f64().unwrap() / 1000.0); let (bad, odd) = c.check(); assert!(bad.is_empty() && odd.is_empty(), "{bad:?} {odd:?}") }
            assert_eq!(doc, finish(g.races(rule)));
            if let Ok(to) = std::env::var("PIEDMONT_COURSES") { std::fs::create_dir_all(format!("{to}/{name}")).unwrap(); std::fs::write(format!("{to}/{name}/courses.json"), serde_json::to_string_pretty(&doc).unwrap()).unwrap() }
            for c in &all {
                let mut s = race::Session::new(vec![c.clone()], 0.0);
                let e = c.entry.unwrap();
                s.tick(e.at, 0.1);
                let (first, rest) = (c.start().unwrap().clone(), c.ordered());
                let mut stops = vec![];
                for lap in 0..c.laps as usize { if lap == 0 || c.circuit { stops.push(first.clone()); stops.extend(rest.clone()) } }
                stops.push(c.finish().unwrap().clone());
                // through each gate the way it looks, and in the air between them
                for g in stops { let (m, w) = (g.mid(), g.way()); for k in [-3.0, 3.0] { s.tick([m[0] + w[0] * k, m[1] + w[1] * k], 1.0); } }
                assert!(s.phase == race::Phase::Finished && s.outcome.as_ref().unwrap().penalties == 0.0, "{name} {}: {:?}", c.id, s.phase);
            }
            // (some maps are a few hundred metres of motorway and its bridge)
            if all.len() < FEW && THIN.contains(&name.as_str()) { println!("{name}: {} races, it has too few of its streets", all.len()) } else if all.len() < FEW && g.size().1 > 120 { few.push(format!("{name}: {}", all.len())) }
        }
        assert!(few.is_empty(), "too few on {few:?}");
    }
}
