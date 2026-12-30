//! Counts the streets of maps that the bake has only as what comes off another road (`stubs`), and how many of them are no street to look at:
//!   cargo run --profile play -p piedmont-os --example street-ends -- data/sites/*
//! `narrow`: its asphalt is not as wide as the web game's; `bare`: no kerb where its class has one; `no walk`: the street it comes off
//! has a walk there, and it has none on either side; `square`: all of it is there, nothing goes on at its end, and that is not round;
//! `under`: less than 8 m of it is off the asphalt of other roads and of car parks, and nothing can be said of it.
//! It says numbers only, and no names and no places.
use piedmont_engine::{files::Work, part::Part, plan::Plan};
use serde_json::Value;
use std::{collections::{BTreeMap, HashSet}, path::Path, sync::Arc};

type P = [f64; 2];
fn points(v: &Value) -> Vec<P> { v["coords"].as_array().into_iter().flatten().map(|c| [c[0].as_f64().unwrap_or(0.0), -c[1].as_f64().unwrap_or(0.0)]).collect() }
/// a place in every two metres of it, and the way it runs there
fn places(l: &[P]) -> Vec<(P, P)> {
    let mut out = vec![];
    for w in l.windows(2) {
        let d = [w[1][0] - w[0][0], w[1][1] - w[0][1]];
        let n = d[0].hypot(d[1]).max(1e-6);
        for i in 0..(n / 2.0).ceil() as usize { let t = i as f64 * 2.0 / n; out.push(([w[0][0] + d[0] * t, w[0][1] + d[1] * t], [d[0] / n, d[1] / n])) }
    }
    out
}
#[derive(Default)]
struct Count { all: usize, under: usize, narrow: usize, bare: usize, unwalked: usize, square: usize, any: usize, metres: f64 }

fn look(plan: &Plan, b: &Value, n: &mut Count) {
    let class = b["highway"].as_str().unwrap_or("");
    let line = points(b);
    if line.len() < 2 || matches!(class, "track" | "service" | "") { return }
    let own = |p: P| (0..2).all(|i| (p[i] - line[0][i]).abs() < 0.01);
    // (which of the roads of the plan is this one, where it is one)
    let me = |w: usize| { let r = &plan.roads[w]; r.round || r.line.len() > 1 && r.line.len() + 2 > line.len() && r.line.len() <= line.len() && [r.line[0], r.line[r.line.len() - 1]].iter().any(|p| own(*p) || (0..2).all(|i| (p[i] - line[line.len() - 1][i]).abs() < 0.01)) };
    let half = f64::max(5.5, b["lanes"].as_f64().unwrap_or(2.0) * 3.1 + 0.8) / 2.0 - 0.4;
    let kerbed = matches!(class, "residential" | "living_street" | "unclassified" | "tertiary");
    // (what lies on the asphalt of another road says nothing of this one; nor does what is on a car park)
    let free: Vec<_> = places(&line).into_iter().filter(|(p, _)| plan.roads.edge_in(p[0], p[1], 0.5, |w| !me(w)).is_none() && !plan.parked(p[0], p[1])).collect();
    n.all += 1;
    if free.len() < 4 { n.under += 1; return }
    let at = |(p, d): &(P, P), o: f64| [p[0] - d[1] * o, p[1] + d[0] * o];
    let most = |f: &dyn Fn(&(P, P)) -> bool| free.iter().filter(|q| f(q)).count() * 2 > free.len();
    let paved = |q: P| plan.edge_in(q[0], q[1], 0.0).is_some() || plan.parked(q[0], q[1]);
    let narrow = most(&|q| !paved(at(q, half)) || !paved(at(q, -half)));
    let bare = kerbed && most(&|q| plan.roads.edge_in(q.0[0], q.0[1], 0.0, |w| plan.roads[w].kerbed).is_none());
    let walk = |p: P, by: f64, d: Option<P>| plan.walks.edge_in(p[0], p[1], by, |w| plan.walks[w].name != "crossing").is_some_and(|h| d.is_none_or(|d| (h.dir[0] * d[0] + h.dir[1] * d[1]).abs() > 0.8));
    let ends = [line[0], line[line.len() - 1]];
    let meets = ends.map(|e| plan.roads.edge_in(e[0], e[1], 2.5, |w| !me(w)).is_some());
    let street = (0..2).any(|i| meets[i] && walk(ends[i], 10.0, None));
    let unwalked = kerbed && street && !free.iter().any(|q| walk(q.0, half + 5.0, Some(q.1)));
    let long: f64 = line.windows(2).map(|w| (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1])).sum();
    let out = |i: usize| { let (e, f) = if i == 0 { (line[0], line[1]) } else { (line[line.len() - 1], line[line.len() - 2]) }; let l = (e[0] - f[0]).hypot(e[1] - f[1]).max(1e-6); [e[0] + (e[0] - f[0]) / l * 2.0, e[1] + (e[1] - f[1]) / l * 2.0] };
    let square = kerbed && long < 59.0 && (0..2).any(|i| {
        let (e, o) = (ends[i], out(i));
        let on = plan.paths.edge_in(e[0], e[1], 0.0, |w| plan.paths[w].name != "driveway" && !(own(plan.paths[w].line[0]) && plan.paths[w].line.len() == line.len())).is_some();
        !meets[i] && !on && !plan.parked(o[0], o[1]) && !plan.roads.iter().any(|r| r.round && (r.line[0][0] - e[0]).hypot(r.line[0][1] - e[1]) < 2.0)
    });
    for (is, to) in [(narrow, &mut n.narrow), (bare, &mut n.bare), (unwalked, &mut n.unwalked), (square, &mut n.square)] { *to += usize::from(is) }
    if narrow || bare || unwalked || square { n.any += 1; n.metres += long }
}
fn join(parts: Vec<Arc<Part>>, lo: P, hi: P) -> Plan { Work::new(None, move |_| async move { Plan::join(&parts, lo, hi).await }).make(Ok(vec![])).finish() }

fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("{:<20} {:>7} {:>7} {:>7} {:>7} {:>8} {:>7} {:>7} {:>8}", "map", "stubs", "under", "narrow", "bare", "no walk", "square", "any", "metres");
    let mut sum = Count::default();
    for map in std::env::args().skip(1).filter(|m| Path::new(m).join("web/manifest.json").exists()) {
        let web = Path::new(&map).join("web");
        let read = |f: &Path| -> Result<Value, Box<dyn std::error::Error>> { Ok(serde_json::from_slice(&std::fs::read(f)?)?) };
        let whole = read(&web.join("manifest.json"))?;
        let mut squares: BTreeMap<(i32, i32), (Arc<Part>, Vec<Value>)> = BTreeMap::new();
        let stubs = |v: &Value| v["stubs"].as_array().cloned().unwrap_or_default();
        for f in std::fs::read_dir(web.join("vt/0")).into_iter().flatten() {
            let f = f?.path();
            let Some((x, y)) = f.file_stem().and_then(|s| s.to_str()?.split_once('_')).and_then(|(x, y)| Some((x.parse().ok()?, y.parse().ok()?))) else { continue };
            let v = read(&f)?;
            squares.insert((x, y), (Arc::new(Part::of(&v, &Default::default())), stubs(&v)));
        }
        let (first, mut seen, mut n) = (Arc::new(Part::of(&whole, &Default::default())), HashSet::new(), Count::default());
        let mut some = |parts: Vec<Arc<Part>>, all: &[Value], n: &mut Count| {
            let new: Vec<&Value> = all.iter().filter(|b| seen.insert(b["coords"].to_string())).collect();
            let near = new.iter().flat_map(|b| points(b)).fold(([f64::MAX; 2], [f64::MIN; 2]), |(a, b), p| ([a[0].min(p[0]), a[1].min(p[1])], [b[0].max(p[0]), b[1].max(p[1])]));
            if new.is_empty() { return }
            let plan = join(parts, near.0.map(|v| v - 200.0), near.1.map(|v| v + 200.0));
            for b in new { look(&plan, b, n) }
        };
        some(vec![first.clone()], &stubs(&whole), &mut n);
        for ((x, y), (_, all)) in &squares {
            let parts = (-1..=1).flat_map(|i| (-1..=1).map(move |k| (x + i, y + k))).filter_map(|k| squares.get(&k)).map(|s| s.0.clone()).chain([first.clone()]).collect();
            some(parts, all, &mut n);
        }
        let say = |name: &str, n: &Count| println!("{name:<20} {:>7} {:>7} {:>7} {:>7} {:>8} {:>7} {:>7} {:>8.0}", n.all, n.under, n.narrow, n.bare, n.unwalked, n.square, n.any, n.metres);
        say(web.parent().and_then(|p| p.file_name()).and_then(|n| n.to_str()).unwrap_or("?"), &n);
        sum = Count { all: sum.all + n.all, under: sum.under + n.under, narrow: sum.narrow + n.narrow, bare: sum.bare + n.bare, unwalked: sum.unwalked + n.unwalked, square: sum.square + n.square, any: sum.any + n.any, metres: sum.metres + n.metres };
        if std::env::args().next_back().as_ref() == Some(&map) { say("all", &sum) }
    }
    Ok(())
}
