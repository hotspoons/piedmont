//! Slopes and landings on real maps. The maps are not in the repository, so this is run by whoever has them:
//!
//!   cargo test --release -p piedmont-engine --test places -- --ignored --nocapture --test-threads 1
//!
//! `PIEDMONT_MAPS`: which, with commas between them. `SHOW`: how many of the places that were lost are printed.
use piedmont_engine::{modes::{row::{Flight, Motion, Row}, step, Intent, State, Steep, Around}, plan::Plan, vehicles::Library, Game, Start};
use std::collections::BTreeMap;

type P = [f64; 2];
const DT: f64 = 1.0 / 60.0;
fn maps(usual: &str) -> Vec<String> { std::env::var("PIEDMONT_MAPS").unwrap_or(usual.into()).split(',').map(|m| format!("/workspace/piedmont/data/sites/{m}")).collect() }
fn far(a: P, b: P) -> f64 { (a[0] - b[0]).hypot(a[1] - b[1]) }
fn to(a: P, b: P, m: f64) -> P { let l = far(a, b).max(1e-9); [a[0] + (b[0] - a[0]) / l * m, a[1] + (b[1] - a[1]) / l * m] }
/// the same places every time
struct Dice(u64);
impl Dice { fn next(&mut self) -> f64 { self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); (self.0 >> 33) as f64 / (1u64 << 31) as f64 } }

fn open(map: &str) -> Game {
    let site = piedmont_os::site(std::path::Path::new(map)).unwrap();
    let mut g = Game::new(Start { traffic: 0, vehicle: "walk-third".into(), ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    g
}
/// the player there, with all that is solid round them
fn visit(g: &mut Game, p: P) {
    for i in 0..4 {
        let y = g.world.ground(p[0], p[1]).unwrap_or(0.0);
        g.world.camera.eye = [p[0], y + 3.0, p[1]];
        if let Some(r) = &mut g.world.rider { let mut s = State::new([p[0], y + 0.05, p[1]], 0.0); s.grounded = true; r.state = s }
        if i < 3 { g.frame(DT); }
    }
}

/// Somebody goes along a line: how much of it they made, m, how long it took, s, and where they were then.
fn goes(row: &Row, line: &[P], steep: Steep, w: &dyn Around, y: f64) -> (f64, f64, [f64; 3]) {
    let mut s = State::new([line[0][0], y, line[0][1]], 0.0);
    s.grounded = true;
    let yaw = |a: P, b: P| (b[0] - a[0]).atan2(a[1] - b[1]);
    s.yaw = yaw(line[0], line[1]);
    let long: f64 = line.windows(2).map(|w| far(w[0], w[1])).sum();
    let (mut at, mut t, mut near, mut since) = (1, 0.0, f64::MAX, 0.0);
    while t < long + 15.0 {
        let here = [s.at[0], s.at[2]];
        let d = far(here, line[at]);
        if d < 0.7 { at += 1; (near, since) = (f64::MAX, t); if at == line.len() { return (long, t, s.at) } continue }
        if d < near - 0.05 { (near, since) = (d, t) } else if t - since > 5.0 { break }
        s.look[0] = yaw(here, line[at]);
        step(row, &mut s, &Intent { fwd: 1.0, steep, ..Default::default() }, DT, w, false);
        t += DT;
    }
    let made: f64 = line[..at].windows(2).map(|w| far(w[0], w[1])).sum::<f64>() - near.min(far(line[at - 1], line[at])) + far(line[at - 1], line[at]);
    (made, t, s.at)
}
/// the places of a map near `mid` that somebody might want to walk: what it is, and the way
fn ways(plan: &Plan, wet: &piedmont_engine::water::Wet, stairs: &[Vec<P>], mid: P, r: f64, dice: &mut Dice) -> Vec<(&'static str, Vec<P>)> {
    let mut out: Vec<(&'static str, Vec<P>)> = vec![];
    let near = |p: &P| far(*p, mid) < r;
    // a line in pieces of forty metres, there and back
    let pieces = |what: &'static str, line: &[P], out: &mut Vec<(&'static str, Vec<P>)>| {
        let mut one: Vec<P> = vec![];
        let mut long = 0.0;
        for p in line {
            if let Some(q) = one.last() { let d = far(*q, *p); if d < 0.05 { continue } long += d }
            one.push(*p);
            if long > 40.0 { let next = vec![*p]; if one.iter().all(near) { out.push((what, one.clone())); out.push((what, one.iter().rev().copied().collect())) } (one, long) = (next, 0.0) }
        }
        if one.len() > 1 && long > 1.5 && one.iter().all(near) { out.push((what, one.clone())); out.push((what, one.iter().rev().copied().collect())) }
    };
    for l in stairs { pieces("stairs", l, &mut out) }
    for t in plan.trails.iter() { if !t.name.contains("rail") { pieces("trail", &t.line, &mut out) } }
    for t in plan.walks.iter() { pieces("sidewalk", &t.line, &mut out) }
    for t in plan.paths.iter() { pieces("driveway", &t.line, &mut out) }
    for road in plan.roads.iter() {
        let mut s = 40.0 * dice.next();
        for w in road.line.windows(2) {
            let l = far(w[0], w[1]);
            while s < l {
                let p = to(w[0], w[1], s);
                let d = [(w[1][0] - w[0][0]) / l, (w[1][1] - w[0][1]) / l];
                for side in [-1.0, 1.0] {
                    let on = |o: f64| [p[0] - d[1] * o * side, p[1] + d[0] * o * side];
                    let line = vec![on(road.half - 1.0), on(road.half + 5.0)];
                    if near(&p) { let what = if road.kerbed { "curb" } else { "road's edge" }; out.push((what, line.clone())); out.push((what, line.into_iter().rev().collect())) }
                }
                s += 60.0
            }
            s -= l
        }
    }
    for d in &plan.decks.all {
        if d.under.is_some() || d.rows.len() < 2 { continue }
        let go = |rows: Vec<&piedmont_engine::bridge::Row>, way: f64| {
            // (beside the middle, on to it from the ground and thirty metres along)
            let side = if d.half > 3.0 { d.half - 1.2 } else { 0.0 };
            let f = rows[0];
            let start = { let q = f.across(side); [q[0] - f.d[0] * way * 14.0, q[1] - f.d[1] * way * 14.0] };
            let mut line = vec![start];
            for r in rows { if far(f.p, r.p) > 30.0 { break } let q = r.across(side); if far(*line.last().unwrap(), q) > 1.0 { line.push(q) } }
            line
        };
        if near(&d.rows[0].p) { out.push(("bridge", go(d.rows.iter().collect(), 1.0))) }
        if near(&d.rows[d.rows.len() - 1].p) { out.push(("bridge", go(d.rows.iter().rev().collect(), -1.0))) }
    }
    for l in &wet.streams {
        for w in l.pts.windows(2).step_by(4) {
            let (a, b) = ([w[0][0], -w[0][1]], [w[1][0], -w[1][1]]);
            if !near(&a) || far(a, b) < 0.1 { continue }
            let d = [(b[0] - a[0]) / far(a, b), (b[1] - a[1]) / far(a, b)];
            let on = |o: f64| [a[0] - d[1] * o, a[1] + d[0] * o];
            out.push(("creek", vec![on(-9.0), on(9.0)])); out.push(("creek", vec![on(9.0), on(-9.0)]))
        }
    }
    for l in &wet.ponds {
        let n = l.ring.len();
        for i in (0..n).step_by((n / 6).max(1)) {
            let (a, b) = ([l.ring[i][0], -l.ring[i][1]], [l.ring[(i + 1) % n][0], -l.ring[(i + 1) % n][1]]);
            if !near(&a) || far(a, b) < 0.1 { continue }
            let d = [(b[0] - a[0]) / far(a, b), (b[1] - a[1]) / far(a, b)];
            // up out of it, on whichever side the land is
            for o in [-1.0, 1.0] { let on = |k: f64| [a[0] - d[1] * o * k, a[1] + d[0] * o * k]; if !l.has(on(9.0)[0], -on(9.0)[1]) { out.push(("shore", vec![on(0.5), on(9.0)])) } }
        }
    }
    for b in plan.homes(mid[0], mid[1], r) {
        let n = b.ring.len();
        for i in 0..n {
            let (p, q) = (b.ring[i], b.ring[(i + 1) % n]);
            let l = far(p, q);
            if l < 4.0 { continue }
            let m = to(p, q, l / 2.0);
            let o = [(q[1] - p[1]) / l, -(q[0] - p[0]) / l];
            for o in [o, [-o[0], -o[1]]] { let on = |k: f64| [m[0] + o[0] * k, m[1] + o[1] * k]; if near(&m) && !plan.inside(on(1.0)[0], on(1.0)[1], 0.0) && !plan.inside(on(9.0)[0], on(9.0)[1], 0.0) { out.push(("up to a house", vec![on(9.0), on(1.0)])); out.push(("away from a house", vec![on(1.0), on(9.0)])) } }
        }
    }
    for _ in 0..60 {
        let (a, l) = (dice.next() * std::f64::consts::TAU, r * dice.next().sqrt());
        let p = [mid[0] + a.cos() * l, mid[1] + a.sin() * l];
        let a = dice.next() * std::f64::consts::TAU;
        out.push(("open ground", vec![p, [p[0] + a.cos() * 20.0, p[1] + a.sin() * 20.0]]))
    }
    out
}
/// The outdoor stairs of a map (its manifest says which trails are; one in pieces has none there).
fn stairs(map: &str) -> Vec<Vec<P>> {
    let m: serde_json::Value = serde_json::from_slice(&std::fs::read(format!("{map}/web/manifest.json")).unwrap()).unwrap();
    m["trails"].as_array().into_iter().flatten().filter(|t| t["kind"] == "steps").map(|t| t["coords"].as_array().into_iter().flatten().map(|p| [p[0].as_f64().unwrap(), -p[1].as_f64().unwrap()]).collect()).filter(|l: &Vec<P>| l.len() > 1).collect()
}
/// Every kind of way on real maps, walked as it is today and with slopes that count: which could be walked and no longer can.
#[test]
#[ignore = "needs baked maps: ellicott-city-md, annapolis-md, dc-core and patapsco-river-md, or PIEDMONT_MAPS"]
fn what_could_be_walked_still_can() {
    let show: usize = std::env::var("SHOW").ok().and_then(|s| s.parse().ok()).unwrap_or(8);
    let row = Library::default().row("walk-third").unwrap();
    for map in maps("ellicott-city-md,annapolis-md,dc-core,patapsco-river-md") {
        let mut g = open(&map);
        let stairs = stairs(&map);
        let mut dice = Dice(7);
        // places all over it: of each kind so many, and not all from one corner
        let [a, b, c, d] = g.world.site.as_ref().unwrap().bbox;
        let pieces = g.world.site.as_ref().unwrap().pieces();
        let mut mids: Vec<P> = vec![];
        if !pieces {
            // round what there is least of, and then anywhere
            let s = g.world.site.as_ref().unwrap();
            let steps = stairs.iter().map(|l| l[0]);
            let decks = s.plan.decks.all.iter().filter(|d| d.under.is_none()).filter_map(|d| Some(d.rows.first()?.p));
            let creeks = s.wet.streams.iter().filter_map(|l| l.pts.get(l.pts.len() / 2)).map(|p| [p[0], -p[1]]);
            for all in [steps.collect::<Vec<_>>(), decks.collect(), creeks.collect()] { let n = all.len(); for i in 0..n.min(12) { mids.push(all[i * n / n.min(12)]) } }
        }
        while mids.len() < 200 { let p = [a + (c - a) * (0.05 + 0.9 * dice.next()), -(b + (d - b) * (0.05 + 0.9 * dice.next()))]; mids.push(p) }
        // [asked, walked today, lost, more than a third slower], and the lost ones
        let mut n: BTreeMap<&str, [usize; 4]> = BTreeMap::new();
        let mut gone: Vec<(f64, String)> = vec![];
        for mid in mids {
            visit(&mut g, mid);
            let w = &g.world;
            let s = w.site.as_ref().unwrap();
            if s.ground(mid[0], mid[1]).is_none() { continue }
            let mut all = ways(s.around(), &s.wet, &stairs, mid, 85.0, &mut dice);
            // (no more than so many of a kind from one place)
            let mut had: BTreeMap<&str, usize> = BTreeMap::new();
            for i in (1..all.len()).rev() { all.swap(i, (dice.next() * (i + 1) as f64) as usize) }
            all.retain(|(k, _)| { let h = had.entry(k).or_default(); *h += 1; *h <= 14 });
            for (what, line) in all {
                let Some(y) = s.ground(line[0][0], line[0][1]) else { continue };
                if s.inside(line[0][0], line[0][1], 0.3) { continue }
                let c = n.entry(what).or_default();
                c[0] += 1;
                let (plain, steep) = w.around(None, |a| { let y = a.support(line[0][0], line[0][1], y + 0.6).unwrap_or(y); (goes(&row, &line, Steep::OFF, a, y), goes(&row, &line, Steep::default(), a, y)) });
                let long: f64 = line.windows(2).map(|w| far(w[0], w[1])).sum();
                if plain.0 < long { continue }
                c[1] += 1;
                if steep.0 < long {
                    c[2] += 1;
                    // how steep it is where they stopped, over so many metres on the way they were going, and how high they had to go from there
                    let at = [steep.2[0], steep.2[2]];
                    let k = { let mut m = 0.0; line.windows(2).position(|w| { m += far(w[0], w[1]); m > steep.0 }).unwrap_or(line.len() - 2) };
                    let h = |m: f64| { let p = to(at, line[k + 1], m); w.around(None, |a| a.support(p[0], p[1], steep.2[1] + 12.0)).unwrap_or(0.0) };
                    let grade = |m: f64| ((h(m) - h(0.0)) / m).atan().to_degrees();
                    let up = (0..40).map(|i| h(f64::from(i) * 0.25)).fold(f64::MIN, f64::max) - h(0.0);
                    gone.push((up, format!("{what} at {:.0} east {:.0} north: {:.1} of {long:.1} m made; ahead {:.0}° over 1 m, {:.0}° over 2, {:.0}° over 4, {up:.1} m up within 10 m; water {}", at[0], -at[1], steep.0, grade(1.0), grade(2.0), grade(4.0), w.around(None, |a| a.water(at[0], at[1])).map_or(0.0, |w| w.depth))))
                } else if steep.1 > plain.1 * 1.33 { c[3] += 1 }
            }
        }
        println!("MAP {} {}", map.rsplit('/').next().unwrap(), if pieces { "(in pieces)" } else { "" });
        for (k, c) in &n { println!("WAYS {k}: {} tried, {} walked today, {} of them no longer, {} more than a third slower", c[0], c[1], c[2], c[3]) }
        gone.sort_by(|a, b| a.0.total_cmp(&b.0));
        println!("LOWEST");
        for (_, l) in gone.iter().take(show) { println!("  LOST {l}") }
        println!("HIGHEST");
        for (_, l) in gone.iter().rev().take(show) { println!("  LOST {l}") }
        // what was made for walking on stays so, and of all else next to nothing goes: a bank is a bank
        for k in ["stairs", "bridge"] { if let Some(c) = n.get(k) { assert_eq!(c[2], 0, "{k}") } }
        let (walked, lost) = n.values().fold((0, 0), |a, c| (a.0 + c[1], a.1 + c[2]));
        println!("ALL {lost} of {walked} no longer");
        assert!(lost * 250 < walked);
    }
}

/// m east and south of the middle of the map
fn runways(map: &str, s: &piedmont_engine::site::Site) -> Vec<(String, P, P)> {
    let read = |f: &str| -> serde_json::Value { serde_json::from_slice(&std::fs::read(format!("{map}/web/{f}")).unwrap()).unwrap() };
    let (m, a) = (read("manifest.json"), read("airports.json"));
    let (lon, lat) = (m["frame"]["anchor"]["lon"].as_f64().unwrap(), m["frame"]["anchor"]["lat"].as_f64().unwrap());
    let l = lat.to_radians();
    let (e, n) = (111_412.84 * l.cos() - 93.5 * (3.0 * l).cos(), 111_132.92 - 559.82 * (2.0 * l).cos());
    let at = |v: &serde_json::Value| [(v[0].as_f64().unwrap() - lon) * e, -(v[1].as_f64().unwrap() - lat) * n];
    let mut out = vec![];
    for p in a["airports"].as_array().unwrap() { for r in p["runways"].as_array().unwrap() {
        let (a, b) = (at(&r["a"]), at(&r["b"]));
        if [a, b].iter().all(|p| s.land(p[0], p[1])) && far(a, b) > 300.0 { out.push((format!("{} {}", p["id"].as_str().unwrap(), r["name"][0].as_str().unwrap()), a, b)) }
    } }
    out
}
/// One landing along a strip and a drive about on it: m/s down when it touched, how fast then, and all the harm that `harm` 1 would have done.
fn lands(g: &mut Game, row: &Row, [a, b]: [P; 2], [sink, quick, bank]: [f64; 3]) -> Option<(f64, f64, f64, f64)> {
    let Motion::Air(m) = &row.motion else { return None };
    let yaw = (b[0] - a[0]).atan2(a[1] - b[1]);
    let wings = matches!(m.craft.flight, Flight::Wing | Flight::Flap);
    let v = if wings { m.craft.stall * quick } else { 6.0 * (quick - 1.0) };
    let high = 12.0;
    visit(g, a);
    // it comes down at the beginning of the strip
    let back = if wings { high / sink * v } else { 0.0 };
    let from = to(a, b, 30.0 - back);
    let y = g.world.around(None, |w| { let p = to(a, b, 30.0); w.support(p[0], p[1], 1e4) })?;
    let mut s = State::new([from[0], y + high, from[1]], yaw);
    s.vel = [yaw.sin() * v, if wings { -sink } else { 0.0 }, -yaw.cos() * v];
    (s.speed, s.roll, s.lever, s.path) = (v, bank, 0.25, if wings { -(sink / v).atan() } else { 0.0 });
    let (mut down, mut fast, mut harm, mut t, mut seen, mut since) = (0.0, 0.0, 0.0, 0.0, from, None::<f64>);
    let mut ends = [a, b];
    while t < 150.0 {
        if far(seen, [s.at[0], s.at[2]]) > 25.0 { seen = [s.at[0], s.at[2]]; if let Some(r) = &mut g.world.rider { r.state.at = s.at } g.world.camera.eye = s.at; for _ in 0..2 { g.frame(DT); } }
        let (was, air) = (s.vel, !s.grounded);
        let c = match since {
            // (as the game asks it: rides.rs)
            None if wings => Intent { dumps: true, ..Default::default() },
            None => Intent { lift: -(sink / m.rise.max(sink)), fwd: 0.0, ..Default::default() },
            // to a walking pace, and then up and down the strip at some ten metres a second
            Some(at) if wings => {
                let here = [s.at[0], s.at[2]];
                if far(here, ends[1]) < 80.0 { ends.swap(0, 1) }
                let off = (ends[1][0] - here[0]).atan2(here[1] - ends[1][1]) - s.yaw;
                let off = off.sin().atan2(off.cos());
                if t - at < 40.0 && s.speed.abs() > 5.0 { Intent { fwd: -1.0, dumps: true, ..Default::default() } } else { Intent { fwd: if s.speed < 9.0 { 1.0 } else { -1.0 }, side: (off * 2.0).clamp(-1.0, 1.0), dumps: true, ..Default::default() } }
            }
            Some(_) => Intent::default()
        };
        g.world.around(None, |w| step(row, &mut s, &c, DT, w, false));
        if s.strike > 0.0 && std::env::var("SHOW").is_ok() { println!("  STRIKE {} {:.2}: {:.1} s after it came down, {} to {}, {:.0} m/s along, {:.1} down, bump {:.1}, roll {:.2} pitch {:.2}, {:.0} m on", row.id, s.strike, since.map_or(-1.0, |a| t - a), if air { "air" } else { "ground" }, if s.grounded { "ground" } else { "air" }, was[0].hypot(was[2]), -was[1], s.bump, s.roll, s.pitch, far(a, [s.at[0], s.at[2]])) }
        harm += s.strike;
        if air && s.grounded && since.is_none() { (down, fast, since) = (-was[1], was[0].hypot(was[2]), Some(t)) }
        if since.is_some_and(|a| t - a > if wings { 70.0 } else { 3.0 }) { break }
        t += DT;
    }
    since.map(|_| (down, fast, harm, s.speed.abs()))
}
/// Ordinary landings and driving about, on real runways and on real grass, cost an aircraft nothing.
#[test]
#[ignore = "needs baked maps: bowie-md, crofton-bowie-md and dc-beltway, or PIEDMONT_MAPS"]
fn nobody_is_harmed_by_an_ordinary_landing() {
    let l = Library::default();
    let craft: Vec<Row> = l.ids().filter_map(|i| l.row(i).ok()).filter(|r| matches!(&r.motion, Motion::Air(a) if a.legs.is_none() && a.craft.flight != Flight::Ufo) && l.resolve(&r.id).is_ok_and(|d| d["abstract"] != true)).collect();
    let mut hurt = vec![];
    for map in maps("bowie-md,crofton-bowie-md,dc-beltway") {
        let mut g = open(&map);
        let mut strips: Vec<(String, P, P, bool)> = runways(&map, g.world.site.as_ref().unwrap()).into_iter().take(6).map(|(n, a, b)| (n, a, b, false)).collect();
        println!("MAP {}: {} runways", map.rsplit('/').next().unwrap(), strips.len());
        // fields: six hundred metres of open ground with nothing on it and no steeper than one in twenty-five from end to end
        let mut dice = Dice(3);
        let [w, so, e, no] = g.world.site.as_ref().unwrap().bbox;
        let mut fields = 0;
        for _ in 0..400 {
            if fields == 6 { break }
            let p = [w + (e - w) * (0.05 + 0.9 * dice.next()), -(so + (no - so) * (0.05 + 0.9 * dice.next()))];
            if g.world.site.as_ref().unwrap().pieces() || fields == 0 { visit(&mut g, p) } 
            let s = g.world.site.as_mut().unwrap();
            s.settle(p[0], p[1]);
            for k in 0..12 {
                let t = f64::from(k) * std::f64::consts::PI / 6.0;
                let on = |m: f64, o: f64| [p[0] + t.cos() * m - t.sin() * o, p[1] + t.sin() * m + t.cos() * o];
                let plan = s.around();
                let free = (0..=40).all(|i| [-8.0, 0.0, 8.0].iter().all(|o| { let q = on(f64::from(i) * 15.0, *o); !plan.inside(q[0], q[1], 4.0) && s.water(q[0], q[1]).is_none() && s.wooded(q[0], q[1], 8.0) == 0.0 && plan.edge_in(q[0], q[1], 6.0).is_none_or(|e| e > 6.0) }));
                if !free { continue }
                let h: Vec<Option<f64>> = (0..=40).map(|i| { let q = on(f64::from(i) * 15.0, 0.0); s.ground(q[0], q[1]) }).collect();
                if h.iter().any(Option::is_none) { continue }
                let h: Vec<f64> = h.into_iter().flatten().collect();
                if (h[40] - h[0]).abs() > 24.0 || h.windows(2).any(|w| (w[1] - w[0]).abs() > 1.2) { continue }
                strips.push((format!("field {fields}, {:.1} m up and down", h.iter().fold(f64::MIN, |a, b| a.max(*b)) - h.iter().fold(f64::MAX, |a, b| a.min(*b))), on(0.0, 0.0), on(600.0, 0.0), true));
                fields += 1;
                break
            }
        }
        for r in &craft {
            for grass in [false, true] {
                let (mut n, mut never, mut worst, mut hard) = (0, 0, 0f64, 0f64);
                for (name, a, b, _) in strips.iter().filter(|s| s.3 == grass) {
                    for (a, b) in [(*a, *b), (*b, *a)] { for how in [[1.0, 1.2, 0.0], [2.0, 1.3, 0.0], [3.0, 1.3, 0.09], [3.0, 1.5, -0.09]] {
                        let Some((down, fast, harm, _)) = lands(&mut g, r, [a, b], how) else { never += 1; continue };
                        n += 1;
                        (worst, hard) = (worst.max(harm), hard.max(down));
                        if harm > 0.0 { hurt.push(format!("{} on {name}: {how:?} came down at {down:.1} m/s and {fast:.0} along: harm {harm:.2}", r.id)) }
                    } }
                }
                println!("LANDS {} on {}: {n} landings ({never} never touched), hardest {hard:.1} m/s down, worst harm {worst:.2}", r.id, if grass { "grass" } else { "a runway" });
            }
        }
    }
    println!("HURT {}", hurt.len());
    for h in hurt.iter().take(40) { println!("  HURT {h}") }
    assert!(hurt.is_empty());
}
