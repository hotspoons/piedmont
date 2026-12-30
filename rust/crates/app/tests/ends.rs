//! Can one drive on to every bridge and off it again, and into every tunnel and out? What is drawn there and what is solid are
//! made apart from each other, so the solid world itself is asked, along the lanes: is there a floor, and nothing across it?
use piedmont::engine::{bridge::On, physics::ground_query, Game, Start};
use piedmont_os::Place;
const DT: f64 = 1.0 / 60.0;
/// m of road that are tried on the deck, and beyond its end
const ON: f64 = 20.0;
const OUT: f64 = 8.0;
const STEP: f64 = 0.25;
/// m: a wheel goes over less than this, up or down
const LEAST: f64 = 0.45;
/// what is no fault of the rule, or not one that is understood: the map, the road, and what is there
const KNOWN: [(&str, &str, &str); 2] = [
    ("annapolis-md", "r11507733", "the map has a round house of 7 m at the edge of this drawbridge, on its shoulder"),
    ("dc-beltway", "r696198853", "half a metre down at the outer edge of the circle, right over the mouth of the underpass"),
];
/// PIEDMONT_MAPS: whole paths; PIEDMONT_ENDS: how many ends of each map at most, the nearest to where one starts
#[test]
#[ignore = "needs maps in PIEDMONT_SITES"]
fn one_gets_on_and_off_every_deck() {
    let dir = std::env::var("PIEDMONT_SITES").unwrap_or("/workspace/piedmont/data/sites".into());
    let maps = std::env::var("PIEDMONT_MAPS").unwrap_or(["annapolis-md", "crofton-world", "dc-beltway", "dc-core", "odenton-md"].map(|m| format!("{dir}/{m}")).join(","));
    let most: usize = std::env::var("PIEDMONT_ENDS").ok().and_then(|v| v.parse().ok()).unwrap_or(120);
    let (mut bad, mut tried) = (vec![], 0);
    for map in maps.split(',') {
        let name = map.rsplit('/').next().unwrap();
        let (site, _) = piedmont_os::map(&Place::find(map, None).unwrap()).unwrap();
        let mut g = Game::new(Start::default(), Some(site)).unwrap();
        g.world.patient = true;
        g.ready(true).unwrap();
        g.frame(DT);
        let h = g.world.here();
        // each end of each deck: the line of its road, how far along that it is, which way the open is, how high, and its lanes
        let plan = &g.world.site.as_ref().unwrap().plan;
        let mut ends = vec![];
        for d in plan.decks.all.iter().filter(|d| d.on == On::Road) {
            let Some(r) = plan.roads.iter().find(|r| r.id == d.road && r.decks.iter().any(|e| std::sync::Arc::ptr_eq(e, d))) else { continue };
            let [a, b] = d.under.unwrap_or(d.s);
            for (s, way) in [(a, -1.0), (b, 1.0)] {
                let Some(q) = d.rows.iter().min_by(|x, y| (x.s - s).abs().total_cmp(&(y.s - s).abs())) else { continue };
                // (another deck goes on from there, or the road ends)
                let on = [q.p[0] + q.d[0] * way * 2.0, q.p[1] + q.d[1] * way * 2.0];
                if plan.decks.over(on[0], on[1], 0.0).any(|(e, y)| e.road != d.road && (y - q.y).abs() < 1.5) { continue }
                let side = (d.half - 1.2).max(0.0);
                ends.push(((q.p[0] - h[0]).hypot(q.p[1] - h[2]), r.line.clone(), s, way, d.clone(), [d.off - side, d.off, d.off + side]));
            }
        }
        ends.sort_by(|a, b| a.0.total_cmp(&b.0));
        let all = ends.len();
        ends.truncate(most);
        let mut found = 0;
        for (_, line, s, way, d, lanes) in &ends {
            let at = |s: f64| {
                let mut left = s;
                for w in line.windows(2) { let e = [w[1][0] - w[0][0], w[1][1] - w[0][1]]; let l = e[0].hypot(e[1]); if left <= l && l > 0.0 && left >= 0.0 { return Some(([w[0][0] + e[0] * left / l, w[0][1] + e[1] * left / l], [e[0] / l, e[1] / l])) } left -= l }
                None
            };
            let Some((p, u)) = at(*s) else { continue };
            let high = |s: f64| d.rows.iter().min_by(|x, y| (x.s - s).abs().total_cmp(&(y.s - s).abs())).unwrap().y;
            g.world.set_down([p[0], high(*s), p[1]], (u[1] * way).atan2(u[0] * way));
            for _ in 0..60 { g.frame(DT); }
            tried += 1;
            let w = &g.world;
            // (from the middle of a short one: its other end is tried by itself)
            let on = ON.min((d.rows[d.rows.len() - 1].s - d.rows[0].s) / 2.0);
            for o in lanes {
                let mut y = high(s - way * on);
                let (mut deep, mut was): (f64, Option<[f64; 2]>) = (0.0, None);
                for i in 0..((on + OUT) / STEP) as usize {
                    let along = i as f64 * STEP - on;
                    let Some((p, u)) = at(s + way * along) else { was = None; continue };
                    let q = [p[0] - u[1] * o, p[1] + u[0] * o];
                    let mut say = |what: String| { bad.push(format!("{name}: {} of {} at {:.0} {:.0}, {along:.1} m past its end, {o:.1} m aside: {what}", if d.under.is_some() { "the tunnel" } else { "the bridge" }, d.road, q[0], -q[1])); found += 1 };
                    if let Some(b) = was {
                        let l = (q[0] - b[0]).hypot(q[1] - b[1]).max(1e-6);
                        if let Some((_, n, c)) = w.physics.ray([b[0], y + 0.75, b[1]], [(q[0] - b[0]) / l, 0.0, (q[1] - b[1]) / l], l, ground_query(), None) {
                            let c = &w.physics.colliders[c];
                            let (mut up, m) = (0.75, [(b[0] + q[0]) / 2.0, (b[1] + q[1]) / 2.0]);
                            while up < 9.0 && w.physics.ray([b[0], y + up, b[1]], [(q[0] - b[0]) / l, 0.0, (q[1] - b[1]) / l], l, ground_query(), None).is_some() { up += 0.25 }
                            let decks: Vec<String> = w.site.as_ref().unwrap().plan.decks.over(m[0], m[1], 1.0).map(|(e, h)| format!("{}{} at {h:.1}", e.road, if e.under.is_some() { ", a tunnel" } else { "" })).collect();
                            say(format!("{:?} of layers {:b} stands across it, {up:.1} m high over {y:.1}, facing {n:.1?}; decks there: {decks:?}", c.shape().shape_type(), c.collision_groups().memberships.bits()));
                            break
                        }
                    }
                    was = Some(q);
                    match w.physics.ray([q[0], y + 0.75, q[1]], [0.0, -1.0, 0.0], 30.0, ground_query(), None) {
                        Some((far, _, _)) if far - 0.75 < LEAST => { (y, deep) = (y + 0.75 - far, 0.0) }
                        // (a gap that a wheel does not go down)
                        _ if deep < 0.3 => deep += STEP,
                        hole => {
                            // (what the map itself has there, each half metre from the end on)
                            let site = w.site.as_ref().unwrap();
                            let ground: Vec<String> = (0..14).filter_map(|i| at(s + way * f64::from(i) * 0.5)).map(|(p, u)| site.ground(p[0] - u[1] * o, p[1] + u[0] * o).map_or("-".into(), |g| format!("{:.1}", g - high(*s)))).collect();
                            say(format!("{}; the ground from its end on: {}", match hole { Some((far, ..)) => format!("it goes down {:.1} m", far - 0.75), None => "there is no floor".into() }, ground.join(" ")));
                            break
                        }
                    }
                }
            }
        }
        println!("{name}: {} of {all} ends tried, {found} lanes bad", ends.len());
    }
    bad.retain(|b| { let known = KNOWN.iter().find(|k| b.starts_with(&format!("{}: the bridge of {} ", k.0, k.1))); println!("{b}{}", known.map_or(String::new(), |k| format!(" (KNOWN: {})", k.2))); known.is_none() });
    assert!(tried > 0 && bad.is_empty(), "{} lanes of {tried} ends cannot be driven", bad.len());
}
