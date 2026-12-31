//! Can one drive on to every bridge and off it again, into every tunnel and out, and along the streets over a tunnel's mouth? What is drawn
//! there and what is solid are made apart from each other, so the solid world itself is asked, along the lanes: is there a floor, and nothing across it?
use piedmont::engine::{bridge::{Deck, On}, physics::ground_query, Game, Start, World};
use piedmont_os::Place;
use std::sync::Arc;
const DT: f64 = 1.0 / 60.0;
/// m of road that are tried on the deck, and beyond its end
const ON: f64 = 20.0;
const OUT: f64 = 8.0;
const STEP: f64 = 0.25;
/// m: a wheel goes over less than this, up or down
const LEAST: f64 = 0.45;
/// what is no fault of the rule, or not one that is understood: the map, the road, and what is there
const FALL: &str = "the map's own ground falls away under this street beside the underpass: OPEN, for the bake";
const KNOWN: [(&str, &str, &str); 10] = [
    ("annapolis-md", "the bridge of r11507733 ", "the map has a round house of 7 m at the edge of this drawbridge, on its shoulder"),
    ("dc-beltway", "the street r24224799 over the tunnel ", FALL),
    ("dc-beltway", "the street r48018638 over the tunnel ", FALL),
    ("dc-beltway", "the street r48018639 over the tunnel ", FALL),
    ("dc-beltway", "the street r48018646 over the tunnel ", FALL),
    ("dc-beltway", "the street r48018661 over the tunnel ", FALL),
    ("dc-beltway", "the street r50008441 over the tunnel ", FALL),
    ("dc-beltway", "the street r495699231 over the tunnel ", FALL),
    ("dc-beltway", "the street r49887371 over the tunnel ", FALL),
    ("dc-beltway", "the street r6058800 over the tunnel ", FALL),
];
type P = [f64; 2];
/// a place so many metres along a line, and the way it goes there
fn at(line: &[P], s: f64) -> Option<(P, P)> {
    let mut left = s;
    for w in line.windows(2) { let e = [w[1][0] - w[0][0], w[1][1] - w[0][1]]; let l = e[0].hypot(e[1]); if left <= l && l > 0.0 && left >= 0.0 { return Some(([w[0][0] + e[0] * left / l, w[0][1] + e[1] * left / l], [e[0] / l, e[1] / l])) } left -= l }
    None
}
/// Goes from place to place over what is solid, from height `y` on: where it cannot get on, and why.
fn drive(w: &World, all: &[Option<P>], mut y: f64) -> Option<(usize, String)> {
    let ray = |from: P, y: f64, way: [f64; 3], far: f64| w.physics.ray([from[0], y, from[1]], way, far, ground_query(), None);
    let (mut deep, mut was): (f64, Option<P>) = (0.0, None);
    for (i, q) in all.iter().enumerate() {
        let Some(q) = *q else { was = None; continue };
        if let Some(b) = was {
            let l = (q[0] - b[0]).hypot(q[1] - b[1]).max(1e-6);
            let way = [(q[0] - b[0]) / l, 0.0, (q[1] - b[1]) / l];
            if let Some((_, n, c)) = ray(b, y + LEAST, way, l).filter(|h| h.1[1].abs() < 0.7) {
                let c = &w.physics.colliders[c];
                let mut up = LEAST;
                while up < 9.0 && ray(b, y + up, way, l).is_some() { up += 0.05 }
                let decks: Vec<String> = w.site.as_ref().unwrap().plan.decks.over(q[0], q[1], 1.0).map(|(e, h)| format!("{}{} at {h:.1}", e.road, if e.under.is_some() { ", a tunnel" } else { "" })).collect();
                return Some((i, format!("{:?} of layers {:b} stands across it, {up:.2} m high over {y:.1}, facing {n:.1?}; decks there: {decks:?}", c.shape().shape_type(), c.collision_groups().memberships.bits())))
            }
        }
        was = Some(q);
        match ray(q, y + 0.75, [0.0, -1.0, 0.0], 30.0) {
            Some((far, _, _)) if far - 0.75 < LEAST => { (y, deep) = (y + 0.75 - far, 0.0) }
            // (a gap that a wheel does not go down)
            _ if deep < 0.3 => deep += STEP,
            hole => return Some((i, hole.map_or("there is no floor".into(), |h| format!("it goes down {:.1} m from {y:.1}, and the map's ground, each half metre from there on, is at {:.1?}", h.0 - 0.75, all[i..].iter().step_by(2).take(8).map_while(|q| q.and_then(|q| w.ground(q[0], q[1]))).collect::<Vec<_>>())))),
        }
    }
    None
}
/// PIEDMONT_MAPS: whole paths, each with @east,north after it where one is to start elsewhere; PIEDMONT_ENDS: how many ends of each at most, the nearest to where one starts
#[test]
#[ignore = "needs maps in PIEDMONT_SITES"]
fn one_gets_on_and_off_every_deck() {
    let dir = std::env::var("PIEDMONT_SITES").unwrap_or("/workspace/piedmont/data/sites".into());
    let maps = std::env::var("PIEDMONT_MAPS").unwrap_or(["annapolis-md", "crofton-world", "dc-beltway", "dc-beltway@-781,426", "dc-beltway@-1798,-2126", "dc-core", "odenton-md"].map(|m| format!("{dir}/{m}")).join(";"));
    let most: usize = std::env::var("PIEDMONT_ENDS").ok().and_then(|v| v.parse().ok()).unwrap_or(120);
    let (mut bad, mut tried) = (vec![], 0);
    for map in maps.split(';') {
        let (map, from) = map.split_once('@').map_or((map, None), |(m, a)| { let (x, y) = a.split_once(',').unwrap(); (m, Some([x.parse::<f64>().unwrap(), -y.parse::<f64>().unwrap()])) });
        let name = map.rsplit('/').next().unwrap();
        let (site, _) = piedmont_os::map(&Place::find(map, None).unwrap()).unwrap();
        let mut g = Game::new(Start { at: from, traffic: 0, ..Start::default() }, Some(site)).unwrap();
        g.world.patient = true;
        g.ready(true).unwrap();
        g.frame(DT);
        let h = g.world.here();
        // each end of each deck: the line of its road, how far along that it is, and which way the open is
        let plan = &g.world.site.as_ref().unwrap().plan;
        let mut ends: Vec<(f64, Vec<P>, f64, f64, Arc<Deck>)> = vec![];
        for d in plan.decks.all.iter().filter(|d| d.on == On::Road) {
            let Some(r) = plan.roads.iter().find(|r| r.id == d.road && r.decks.iter().any(|e| Arc::ptr_eq(e, d))) else { continue };
            let [a, b] = d.under.unwrap_or(d.s);
            for (s, way) in [(a, -1.0), (b, 1.0)] {
                let Some(q) = d.rows.iter().min_by(|x, y| (x.s - s).abs().total_cmp(&(y.s - s).abs())) else { continue };
                // (another deck goes on from there, or the road ends)
                let on = [q.p[0] + q.d[0] * way * 2.0, q.p[1] + q.d[1] * way * 2.0];
                if if d.under.is_some() { piedmont::engine::tunnel::goes_on(&plan.decks, d, q.p, q.d.map(|v| v * way), q.y) } else { plan.decks.over(on[0], on[1], 0.0).any(|(e, y)| e.road != d.road && (y - q.y).abs() < 1.5) } { continue }
                ends.push(((q.p[0] - h[0]).hypot(q.p[1] - h[2]), r.line.clone(), s, way, d.clone()));
            }
        }
        ends.sort_by(|a, b| a.0.total_cmp(&b.0));
        let (all, before) = (ends.len(), bad.len());
        ends.truncate(most);
        let mut over = std::collections::BTreeSet::new();
        for (_, line, s, way, d) in &ends {
            let Some((p, u)) = at(line, *s) else { continue };
            let high = |s: f64| d.rows.iter().min_by(|x, y| (x.s - s).abs().total_cmp(&(y.s - s).abs())).unwrap().y;
            g.world.set_down([p[0], high(*s), p[1]], (u[1] * way).atan2(u[0] * way));
            for _ in 0..60 { g.frame(DT); }
            tried += 1;
            let w = &g.world;
            // (from the middle of a short one: its other end is tried by itself)
            let on = ON.min((d.rows[d.rows.len() - 1].s - d.rows[0].s) / 2.0);
            let aside = |half: f64, off: f64| { let side = (half - 1.2).max(0.0); [off - side, off, off + side] };
            for o in aside(d.half, d.off) {
                let lane: Vec<Option<P>> = (0..((on + OUT) / STEP) as usize).map(|i| at(line, s + way * (i as f64 * STEP - on)).map(|(p, u)| [p[0] - u[1] * o, p[1] + u[0] * o])).collect();
                let Some((i, what)) = drive(w, &lane, high(s - way * on)) else { continue };
                let q = lane[i].unwrap();
                bad.push(format!("{name}: {} of {} at {:.0} {:.0}, {:.1} m past its end, {o:.1} m aside: {what}", if d.under.is_some() { "the tunnel" } else { "the bridge" }, d.road, q[0], -q[1], i as f64 * STEP - on));
            }
            if d.under.is_none() { continue }
            // the streets that pass over its mouth
            let plan = &w.site.as_ref().unwrap().plan;
            for r in plan.roads.within(p[0], p[1], 25.0).into_iter().map(|r| &plan.roads[r]).filter(|r| r.id != d.road && !r.round && !r.link) {
                for o in aside(r.half, r.off) {
                    let lane: Vec<Option<P>> = (0..(r.length() / STEP) as usize).map(|i| i as f64 * STEP).map(|s| at(&r.line, s).filter(|_| !r.decks.iter().any(|d| d.has(s))).map(|(p, u)| [p[0] - u[1] * o, p[1] + u[0] * o]).filter(|q| (q[0] - p[0]).hypot(q[1] - p[1]) < 25.0)).collect();
                    // (each stretch of it by itself, from the ground there)
                    let mut i = 0;
                    while i < lane.len() {
                        let n = lane[i..].iter().take_while(|q| q.is_some()).count();
                        if n > 8 { if let Some((k, what)) = w.ground(lane[i].unwrap()[0], lane[i].unwrap()[1]).and_then(|y| drive(w, &lane[i..i + n], y)) { let q = lane[i + k].unwrap(); over.insert(format!("{name}: the street {} over the tunnel of {} at {:.0} {:.0}, {o:.1} m aside: {what}", r.id, d.road, q[0], -q[1])); } }
                        i += n.max(1);
                    }
                }
            }
        }
        bad.extend(over);
        println!("{name}: {} of {all} ends tried, {} lanes bad", ends.len(), bad.len() - before);
    }
    bad.retain(|b| { let known = KNOWN.iter().find(|k| b.starts_with(&format!("{}: {}", k.0, k.1))); println!("{b}{}", known.map_or(String::new(), |k| format!(" (KNOWN: {})", k.2))); known.is_none() });
    assert!(tried > 0 && bad.is_empty(), "{} lanes at {tried} ends cannot be driven", bad.len());
}
