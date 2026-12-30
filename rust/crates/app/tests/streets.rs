//! The streets the traffic is told of on a large map, which come in pieces, are those of the map and nothing else.
use piedmont_core::{drivers::StepOpts, hooks::Alone, net::{Network, Turn}, traffic::Traffic};
use piedmont_engine::site::Budget;
use piedmont_os::{map, Place};
use std::collections::{HashMap, HashSet};

const CARS: usize = 300;
/// steps to a second, and seconds they drive
const PACE: usize = 30;
const LONG: usize = 600;

#[test]
#[ignore = "needs three large maps in data/sites, or others named in PIEDMONT_MAPS with commas between"]
fn the_traffic_drives_on_the_streets_of_the_map() {
    let maps = std::env::var("PIEDMONT_MAPS").unwrap_or(["dc-beltway", "bowie-md", "crofton-bowie-md"].map(|m| format!("/workspace/piedmont/data/sites/{m}")).join(","));
    let mut bad = vec![];
    for (k, at) in maps.split(',').enumerate() {
        let (mut s, _) = map(&Place::find(at, None).unwrap()).unwrap();
        assert!(s.pieces(), "map {k} is one piece");
        s.allow(Budget { here: 1, card: 1 });
        let [w, b, e, n] = s.bbox;
        let (mut twice, mut off, mut most) = (HashSet::new(), HashSet::new(), String::new());
        for i in 0..25 {
            let part = |k: usize| (k as f64 + 0.5) / 5.0;
            s.settle(w + (e - w) * part(i % 5), -(b + (n - b) * part(i / 5)));
            let Some(text) = s.fresh.take() else { continue };
            let mut ids = HashSet::new();
            for id in text.lines().filter_map(|l| l.strip_prefix("R ")?.split(' ').next()) { if !ids.insert(id) { twice.insert(id.to_string()); } }
            // a junction is on the street it names, and not past the end of it
            let net = Network::read(&text).unwrap();
            for a in &net.arms { let r = &net.roads[a.road]; if a.line > r.length + 0.01 || a.out < -0.01 { off.insert(r.id.clone()); } }
            if text.len() > most.len() { most = text }
        }
        assert!(!most.is_empty(), "map {k} has no streets");
        // ten minutes of traffic
        let mut t = Traffic::new(Network::read(&most).unwrap(), 7, CARS);
        let (mut turned, mut jumps, mut still, mut then, mut held) = (0, 0, 0, HashMap::new(), vec![0; t.d.cars.len()]);
        let gone = t.d.cars.iter().filter(|c| c.out).count();
        for step in 0..LONG * PACE {
            let was: Vec<_> = t.d.cars.iter().map(|c| (c.x, c.y, c.curve, c.out)).collect();
            t.step(1.0 / PACE as f64, &StepOpts::default(), &mut Alone);
            if step == (LONG - 240) * PACE { then = t.d.cars.iter().enumerate().filter(|c| !c.1.out).map(|(i, c)| (i, [c.x, c.y])).collect() }
            for ((c, (x, y, curve, out)), held) in t.d.cars.iter().zip(was).zip(&mut held) {
                if c.out || out { continue }
                let far = (c.x - x).hypot(c.y - y);
                turned += usize::from(curve.is_none() && c.curve.is_some_and(|q| t.d.net.curves[q].turn == Turn::U));
                jumps += usize::from(far > 5.0);
                // (for the one step in which a car begins to turn round it stands, and in a bend it may)
                *held = if c.v > 3.0 && far < 0.01 { *held + 1 } else { 0 };
                still += usize::from(*held == PACE / 3);
            }
        }
        let lost = t.d.cars.iter().filter(|c| c.out).count() - gone;
        let stuck = then.iter().filter(|(i, p)| { let c = &t.d.cars[**i]; !c.out && (c.x - p[0]).hypot(c.y - p[1]) < 2.0 && c.v < 0.5 }).count();
        println!("map {k}: {} ids there twice, {} streets with a junction past their end; ten minutes of {CARS} cars: {turned} turned round at an end, {jumps} jumps, {still} times a car drove on the spot, {lost} gone, {stuck} stuck for four minutes", twice.len(), off.len());
        if !twice.is_empty() || !off.is_empty() || turned == 0 || jumps > 0 || still > 0 || stuck > 0 { bad.push(k) }
    }
    assert!(bad.is_empty(), "maps {bad:?}");
}
