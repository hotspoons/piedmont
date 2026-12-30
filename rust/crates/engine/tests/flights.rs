//! The air traffic against the web game's (tools/flight-fixtures.mjs), and what holds of it everywhere.
use piedmont_engine::flights::{airports::{Airports, Size}, kinds::{built_in, Sort}, simulated::{arrival, departure, runway, Simulated, Strip}, track::{turn_by, Track, LAT_M}};
use serde_json::{json, Value};

fn n(v: &Value) -> f64 { v.as_f64().unwrap() }

#[test]
fn they_fly_as_in_the_web_game() {
    let d: Value = serde_json::from_str(include_str!("fixtures/flights.json")).unwrap();
    let e = &d["end"];
    let end = Strip { lon: n(&e["lon"]), lat: n(&e["lat"]), alt: n(&e["alt"]), way: n(&e["way"]), length: n(&e["length"]) };
    let mut looked = 0;
    for w in d["ways"].as_array().unwrap() {
        let k = built_in().get(w["kind"].as_str().unwrap()).unwrap();
        let all = if w["arrives"] == true { arrival(&end, n(&d["at"]), 0.7, k) } else { departure(&end, n(&d["at"]), 0.7, k) };
        assert_eq!(all.len() as f64, n(&w["reports"]), "{} {}", k.id, w["arrives"]);
        let t = Track::new(all);
        for p in w["poses"].as_array().unwrap() {
            let q = t.at(n(&p[0])).unwrap();
            let off = [(q.lon - n(&p[1])) * LAT_M, (q.lat - n(&p[2])) * LAT_M, q.alt - n(&p[3]), q.speed - n(&p[4]), turn_by(q.track, n(&p[5])) * 100.0, q.climb - n(&p[6]), (q.turn - n(&p[7])) * 100.0];
            assert!(off.iter().all(|v| v.abs() < 0.02) && q.ground == (n(&p[8]) > 0.5), "{} at {}: {off:?}", k.id, p[0]);
            looked += 1;
        }
    }
    assert_eq!(looked, 8 * 24);
}

/// a large field with two runways that cross, far from anywhere
fn field() -> Airports {
    let mut a = Airports::default();
    let of = |lon: f64, lat: f64, to: [f64; 2], long: f64| json!({ "a": [lon, lat, 10.0, 0], "b": [lon + to[0], lat + to[1], 12.0, 0], "length": long });
    a.read(&json!({ "v": 1, "airports": [{ "id": "F", "size": "large", "airline": true, "lon": 10.0, "lat": 50.0, "elev": 11.0, "runways": [of(10.0, 50.0, [0.042, 0.0], 3000.0), of(10.0, 49.99, [0.0, 0.0225], 2500.0)] }] }));
    a
}
/// noon UTC, 12:40 by the sun there
const NOON: f64 = 1_791_979_200_000.0;

#[test]
fn a_runway_is_used_against_the_wind() {
    let f = field();
    let a = f.near([10.0, 50.0], 1e4).next().unwrap();
    let k = built_in().get("a320").unwrap();
    assert_eq!(a.size, Size::Large);
    for from in [0.0f64, 90.0, 180.0, 270.0] {
        let way = runway(a, k, true, from.to_radians()).unwrap().way;
        assert!(turn_by(way, from.to_radians()).abs() < 0.05, "wind from {from}: {}", way.to_degrees());
    }
    assert!(runway(a, built_in().get("c172").unwrap(), true, 0.0).is_some());
}

/// the same sky for the same place and moment, whoever was there before, and by the hour
#[test]
fn the_sky_follows_from_place_and_moment() {
    let (f, kinds) = (field(), built_in());
    let now = |s: &Simulated, ms: f64| s.crafts.iter().filter(|c| ms >= c.1.from).map(|(id, c)| (id.clone(), c.kind.id.clone(), c.track.at(ms).unwrap())).collect::<Vec<_>>();
    let mut a = Simulated::default();
    a.tick(NOON, [10.0, 50.0], &f, kinds, 0.0, 1.0);
    let at_once = now(&a, NOON);
    let mut b = Simulated::default();
    for i in 0..90 { b.tick(NOON - 900_000.0 + f64::from(i) * 10_000.0, [10.0, 50.0], &f, kinds, 0.0, 1.0) }
    b.tick(NOON, [10.0, 50.0], &f, kinds, 0.0, 1.0);
    let over = |v: &[(String, String, _)]| v.iter().map(|c| c.0.clone()).collect::<Vec<_>>();
    assert_eq!(over(&at_once), over(&now(&b, NOON)));
    println!("{} aircraft at noon", at_once.len());
    assert!((40..400).contains(&at_once.len()), "{}", at_once.len());
    // at three at night there is next to nothing
    let mut c = Simulated::default();
    let night = NOON - 9.0 * 3_600_000.0;
    c.tick(night, [10.0, 50.0], &f, kinds, 0.0, 1.0);
    println!("{} at night", now(&c, night).len());
    assert!(now(&c, night).len() * 3 < at_once.len());
    let mut d = Simulated::default();
    d.tick(NOON, [10.0, 50.0], &f, kinds, 0.0, 0.0);
    assert!(d.crafts.is_empty());
    // airliners high, light ones low
    for (_, k, p) in &at_once { if built_in().get(k).unwrap().sort == Sort::Light && !p.ground { assert!(p.alt < 8000.0) } }
}

/// what is left of a long flight over the country does not grow
#[test]
fn nothing_grows_on_a_long_way() {
    let (f, kinds) = (field(), built_in());
    let mut s = Simulated::default();
    let mut most = 0;
    for i in 0..600 { let ms = NOON + f64::from(i) * 20_000.0; s.tick(ms, [10.0 + f64::from(i) * 0.03, 50.0], &f, kinds, 0.0, 1.0); if i > 60 { most = most.max(s.crafts.len()) } }
    println!("{most} at most, {} in the end", s.crafts.len());
    assert!(most < 600, "{most}");
}
