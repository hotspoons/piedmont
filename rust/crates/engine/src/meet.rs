//! Roads meet at the same height (`meetOne` of world/scene.ts, world/junctionrank.ts). Each was measured by itself, and
//! two measurements do not agree where the roads meet: the one that counts less comes to the other, and is bent over
//! forty metres. The ground was made to the same rule by the bake, and the manifest says to which one. Here only a deck
//! shows it: every other road lies on the ground.
use serde_json::Value;
use std::collections::{HashMap, HashSet};

/// `Node`: a road meets any that shares its node. `Named`: and the road a map was baked along only where the joint names
/// it, and what the bake holds superior only where that has the node too: a ramp that ends on the avenue under a
/// motorway bent the avenue up to the motorway before.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd)]
pub enum Rule { #[default] Old, Node, Named }
/// the road a map was baked along, which every tile's roads may meet
#[derive(Default)]
pub struct Main { rule: Rule, line: Vec<[f64; 3]>, /** which corners hold every so many of its points */ boxes: Vec<[f64; 4]>, names: Vec<String>, ways: HashSet<String> }
/// m: how far from a joint a road is bent, and how near one of its points has to be to be the joint
const REACH: f64 = 40.0;
const NEAR: f64 = 6.0;
/// how many points of the main road are looked at together, and m from it where it is not looked at at all
const SOME: usize = 32;
const OFF: f64 = 60.0;
fn n(v: &Value) -> f64 { v.as_f64().unwrap_or(0.0) }
fn points(v: &Value) -> Vec<[f64; 3]> { v.as_array().into_iter().flatten().map(|c| [n(&c[0]), n(&c[1]), c[2].as_f64().unwrap_or(f64::NAN)]).collect() }
impl Main {
    pub fn read(m: &Value) -> Main {
        let (p, s) = (&m["layers"]["pyramid"], &m["spine"]);
        // (ground that was never graded is met by the newest rule)
        let rule = match p["meet"].as_str() { Some("named") => Rule::Named, _ if p["graded"] != true => Rule::Named, Some("node") => Rule::Node, _ => Rule::Old };
        let line = points(&s["coords"]);
        let boxes = (0..line.len().saturating_sub(1)).step_by(SOME).map(|i| line[i..(i + SOME + 1).min(line.len())].iter().fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |b, p| [b[0].min(p[0]), b[1].min(p[1]), b[2].max(p[0]), b[3].max(p[1])])).collect();
        Main { rule, line, boxes, names: ["ident", "id"].iter().filter_map(|k| s[*k].as_str()).filter(|s| !s.is_empty()).map(String::from).collect(), ways: s["segments"].as_array().into_iter().flatten().map(|g| format!("r{}", g["osm_id"])).collect() }
    }
    /// how far off it is, and how high there
    fn nearest(&self, x: f64, y: f64) -> (f64, f64) {
        self.boxes.iter().enumerate().filter(|(_, b)| x > b[0] - OFF && x < b[2] + OFF && y > b[1] - OFF && y < b[3] + OFF).flat_map(|(i, _)| self.line[i * SOME..(i * SOME + SOME + 1).min(self.line.len())].windows(2)).map(|w| {
            let (a, b) = (w[0], w[1]);
            let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
            let t = (((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy).max(1e-9)).clamp(0.0, 1.0);
            ((a[0] + dx * t - x).hypot(a[1] + dy * t - y), a[2] + (b[2] - a[2]) * t)
        }).min_by(|a, b| a.0.total_cmp(&b.0)).unwrap_or((f64::INFINITY, f64::NAN))
    }
    fn joins(&self, joint: &Value) -> bool { self.rule != Rule::Named || self.names.is_empty() || joint["with"].as_array().is_none_or(|w| w.iter().any(|v| v.as_str().is_some_and(|v| self.names.iter().any(|n| n == v)))) }
}
fn rank(b: &Value) -> usize { ["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service"].iter().position(|k| *k == b["highway"].as_str().unwrap_or("").trim_end_matches("_link")).unwrap_or(9) }
fn before(a: &Value, b: &Value) -> std::cmp::Ordering { rank(a).cmp(&rank(b)).then(n(&b["length_m"]).total_cmp(&n(&a["length_m"]))).then(a["id"].as_str().cmp(&b["id"].as_str())) }

/// Bends the roads of a map, or of one piece of it, in their own coordinates. `crossings`: its `intersections.list`. A road that is in another piece is not met.
pub fn meet(roads: &mut [Value], crossings: &Value, main: &Main) {
    let node = |j: &Value| j["node"].as_i64();
    let joints = |b: &Value| b["junctions"].as_array().cloned().unwrap_or_default();
    let mut z: Vec<Vec<[f64; 3]>> = roads.iter().map(|b| points(&b["coords"])).collect();
    let by: HashMap<&str, usize> = roads.iter().enumerate().filter_map(|(i, b)| Some((b["id"].as_str()?, i))).collect();
    let mut at: HashMap<i64, Vec<usize>> = HashMap::new();
    for (i, b) in roads.iter().enumerate() { for j in b["junctions"].as_array().into_iter().flatten() { if let Some(k) = node(j) { let l = at.entry(k).or_default(); if !l.contains(&i) { l.push(i) } } } }
    let over: HashMap<i64, &Value> = crossings.as_array().into_iter().flatten().flat_map(|x| x["nodes"].as_array().into_iter().flatten().filter_map(move |k| Some((k.as_i64()?, &x["approaches"])))).collect();
    let nearest = |z: &[[f64; 3]], x: f64, y: f64| z.iter().enumerate().map(|(k, p)| (k, (p[0] - x).powi(2) + (p[1] - y).powi(2))).min_by(|a, b| a.1.total_cmp(&b.1)).filter(|p| p.1 <= NEAR * NEAR).map(|p| p.0);
    let mut order: Vec<usize> = (0..roads.len()).collect();
    // those that keep their heights first, so that nothing meets a height that then moves
    if main.rule >= Rule::Node { order.sort_by(|a, b| before(&roads[*a], &roads[*b])) }
    for i in order {
        let mut pins = HashSet::new();
        for j in joints(&roads[i]) {
            let (x, y) = (n(&j["x"]), n(&j["y"]));
            let arms = node(&j).and_then(|k| over.get(&k)).and_then(|a| a.as_array()).map_or(&[][..], |v| v);
            let me = roads[i]["id"].as_str();
            if arms.iter().find(|a| a["road"].as_str() == me).is_some_and(|a| a["superior"] == true) { continue }
            let sup = arms.iter().find(|a| a["superior"] == true && a["road"].as_str() != me).and_then(|a| a["road"].as_str());
            let mut k = sup.and_then(|s| by.get(s)).copied();
            let mut on_main = sup.is_some_and(|s| main.ways.contains(s)) && main.joins(&j);
            // (one crossroads can take in the nodes of a ramp on the bridge and those under it)
            if main.rule == Rule::Named && !k.is_some_and(|k| node(&j).and_then(|n| at.get(&n)).is_some_and(|l| l.contains(&k))) { k = None }
            let high = |k: usize| nearest(&z[k], x, y).map(|p| z[k][p][2]).filter(|h| h.is_finite());
            let far = main.nearest(x, y);
            if !on_main && (k.is_none() || main.rule >= Rule::Node && k.and_then(high).is_none()) {
                on_main = far.0 < 4.0 && main.joins(&j);
                k = if main.rule >= Rule::Node { node(&j).and_then(|n| at.get(&n)).and_then(|l| l.iter().copied().min_by(|a, b| before(&roads[*a], &roads[*b]))).filter(|k| *k != i) } else { None };
            }
            let Some(target) = (if on_main { Some(far.1) } else { k.and_then(high) }).filter(|t| t.is_finite()) else { continue };
            let Some(v) = nearest(&z[i], x, y).filter(|v| z[i][*v][2].is_finite()) else { continue };
            let step = target - z[i][v][2];
            // (what was met already stays where it is)
            if main.rule >= Rule::Node { pins.insert(v); }
            if step.abs() < 0.05 { continue }
            z[i][v][2] += step;
            for dir in [-1isize, 1] {
                let line = &mut z[i];
                let walk = |line: &[[f64; 3]]| { let (mut out, mut s, mut k) = (vec![], 0.0, v); while let Some(q) = k.checked_add_signed(dir).filter(|q| *q < line.len()) { s += (line[q][0] - line[k][0]).hypot(line[q][1] - line[k][1]); if s > REACH && !pins.contains(&q) || out.last().is_some_and(|l: &(usize, f64)| l.1 > REACH) { break } out.push((q, s)); if pins.contains(&q) { break } k = q } out };
                let way = walk(line);
                let reach = way.last().filter(|l| pins.contains(&l.0)).map_or(REACH, |l| l.1.min(REACH));
                for (q, s) in way { if s > reach || pins.contains(&q) { break } let t = (s / reach).clamp(0.0, 1.0); line[q][2] += step * (1.0 - t * t * (3.0 - 2.0 * t)) }
            }
        }
    }
    for (b, z) in roads.iter_mut().zip(z) { for (c, p) in b["coords"].as_array_mut().into_iter().flatten().zip(z) { if c[2].is_number() && p[2].is_finite() { c[2] = p[2].into() } } }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    /// a motorway 6.5 m up, the avenue right under it, and a ramp that ends on the avenue there
    fn heights(rule: &str, with: &[&str]) -> (f64, f64) {
        let m = json!({ "layers": { "pyramid": { "graded": true, "meet": rule } }, "spine": { "id": "r1", "ident": "I 495", "coords": [[-200.0, 0.0, 6.5], [200.0, 0.0, 6.5]] } });
        let line = |f: &dyn Fn(f64) -> [f64; 3]| (0..21).map(|k| f(f64::from(k) * 10.0 - 100.0)).collect::<Vec<_>>();
        let mut roads = vec![
            json!({ "id": "avenue", "highway": "primary", "length_m": 200, "coords": line(&|s| [0.0, s, 0.0]), "junctions": [{ "node": 7, "x": 0.0, "y": 0.0, "with": with }] }),
            json!({ "id": "ramp", "highway": "motorway_link", "length_m": 100, "coords": [[0.0, 0.0, 1.0], [50.0, 50.0, 3.0]], "junctions": [] }),
        ];
        meet(&mut roads, &json!([]), &Main::read(&m));
        (n(&roads[0]["coords"][10][2]), n(&roads[0]["coords"][15][2]))
    }
    #[test]
    fn an_avenue_is_not_bent_up_to_what_goes_over_it() {
        assert_eq!(heights("node", &["ramp"]), (6.5, 0.0));
        assert_eq!(heights("named", &["ramp"]), (0.0, 0.0));
        // and where the joint is with the motorway it does come up to it
        assert_eq!(heights("named", &["I 495"]), (6.5, 0.0));
    }
    #[test]
    fn what_is_superior_is_met_only_at_its_own_node() {
        let run = |rule: &str, nodes: &[i64]| {
            let m = json!({ "layers": { "pyramid": { "graded": true, "meet": rule } }, "spine": {} });
            let mut roads = vec![
                json!({ "id": "big", "highway": "primary", "length_m": 500, "coords": [[-50.0, 0.0, 5.0], [0.0, 0.0, 5.0], [50.0, 0.0, 5.0]], "junctions": nodes.iter().map(|k| json!({ "node": k, "x": 0.0, "y": 0.0 })).collect::<Vec<_>>() }),
                json!({ "id": "small", "highway": "service", "length_m": 50, "coords": [[0.0, 0.0, 1.0], [0.0, 20.0, 1.0], [0.0, 80.0, 1.0]], "junctions": [{ "node": 2, "x": 0.0, "y": 0.0 }] }),
            ];
            meet(&mut roads, &json!([{ "nodes": [1, 2], "approaches": [{ "road": "big", "superior": true }, { "road": "small", "superior": false }] }]), &Main::read(&m));
            [0, 1, 2].map(|k| n(&roads[1]["coords"][k][2]))
        };
        assert_eq!(run("node", &[1]), [5.0, 3.0, 1.0]);
        assert_eq!(run("named", &[1]), [1.0; 3]);
        assert_eq!(run("named", &[2]), [5.0, 3.0, 1.0]);
    }
}
