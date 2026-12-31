//! The web game's sound code and this, over the same facts: `tools/sound-fixtures.mjs` wrote what it says.
use piedmont_sound::{gears::{Drivetrain, Gears, How, Load, Riding}, place, recipe::Recipe, ride::{self, Bumps, Ground, Kind, Slip, Slips}};
use serde_json::Value;

fn sheet() -> Value { serde_json::from_str(include_str!("fixtures/sheet.json")).unwrap() }
fn n(v: &Value, k: &str) -> f64 { v[k].as_f64().unwrap_or_else(|| panic!("{k} in {v}")) }
fn list(v: &Value) -> Vec<f64> { v.as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect() }
#[track_caller]
fn same(a: &[f64], b: &[f64], what: &Value) { assert_eq!(a.len(), b.len()); for (i, (a, b)) in a.iter().zip(b).enumerate() { assert!((a - b).abs() < 2e-6 * b.abs().max(1.0), "{i}: {a} and not {b} for {what}") } }
fn ground(v: &Value) -> Ground { match v.as_str().unwrap() { "asphalt" => Ground::Asphalt, "gravel" => Ground::Gravel, "grass" => Ground::Grass, _ => Ground::Dirt } }
fn kind(v: &Value) -> Kind { use Kind::*; match v.as_str().unwrap() { "car" => Car, "pedal" => Pedal, "board" => Board, "rotor" => Rotor, "drone" => Drone, "saucer" => Saucer, "wing" => Wing, "flap" => Flap, "boat" => Boat, "paddle" => Paddle, _ => Body } }
fn facts(f: &Value) -> ride::Facts { ride::Facts { cabin: false, kind: kind(&f["kind"]), speed: n(f, "speed"), air: n(f, "air"), down: n(f, "down"), ground: ground(&f["ground"]), wet: n(f, "wet"), tonnes: n(f, "tonnes"), effort: n(f, "effort"), brake: n(f, "brake"), scrape: n(f, "scrape"), phase: n(f, "phase"), parked: f["parked"] == true, climb: n(f, "climb"), at: [0.0; 3] } }

#[test]
fn tyres() {
    let s = sheet();
    for r in s["tyres"].as_array().unwrap() {
        let f = &r[0];
        let (g, much, rate) = ride::tyres(&ride::Tyres { speed: n(f, "speed"), slide: n(f, "slide"), slip: n(f, "slip"), spin: n(f, "spin"), lock: n(f, "lock"), down: n(f, "down"), ground: ground(&f["ground"]), wet: n(f, "wet"), tonnes: n(f, "tonnes"), held: n(f, "held") });
        same(&g, &list(&r[1]), f);
        same(&[much, rate], &[r[2].as_f64().unwrap(), r[3].as_f64().unwrap()], f);
    }
    let mut e = Slips::default();
    for r in s["slips"].as_array().unwrap() { assert_eq!(e.tick(1.0 / 60.0, r[0].as_f64().unwrap(), r[1] == true, r[2] == true), match r[3].as_str() { Some("skid") => Some(Slip::Skid), Some(_) => Some(Slip::Chirp), None => None }) }
}
#[test]
fn rides() {
    let s = sheet();
    for r in s["ride"].as_array().unwrap() { let (g, v) = ride::mix(&facts(&r[0])); same(&g, &list(&r[1]), &r[0]); same(&v, &list(&r[2]), &r[0]) }
    let (mut b, mut of, mut some) = (Bumps::default(), "", 0);
    let rows = s["bumps"].as_array().unwrap().clone();
    for r in &rows {
        if r[0] != of { of = r[0].as_str().unwrap(); b = Bumps::default() }
        let e = b.tick(1.0 / 60.0, &facts(&r[1]), &mut || 0.2);
        match (e, &r[2]) { (None, Value::Null) => {} (Some(e), w) if !w.is_null() => { some += 1; assert_eq!(w[0], e.0); same(&[e.1, e.2], &list(&serde_json::json!([w[1], w[2]])), &r[1]) } (a, b) => panic!("{a:?} and not {b} for {}", r[1]) }
    }
    assert!(some > 50);
}
#[test]
fn places() {
    for r in sheet()["place"].as_array().unwrap() {
        let f = &r[0];
        let season = match f["season"].as_str().unwrap() { "winter" => place::Season::Winter, "spring" => place::Season::Spring, "summer" => place::Season::Summer, _ => place::Season::Autumn };
        let m = place::mix(&place::Facts { hour: n(f, "hour"), sun: n(f, "sun"), season, temperature: n(f, "temperature"), wind: n(f, "wind"), rain: n(f, "rain"), leaf: n(f, "leaf"), up: n(f, "up"), inside: n(f, "inside"), trees: n(f, "trees"), built: n(f, "built"), tall: n(f, "tall"), highway: n(f, "highway"), pond: n(f, "pond"), sea: n(f, "sea"), people: n(f, "people"), rails: f["rails"] == true });
        same(&m.level, &list(&r[1]), f); same(&m.strength, &list(&r[2]), f); same(&m.rate, &list(&r[3]), f);
    }
}
#[test]
fn an_engine_is_written_the_same() {
    for r in sheet()["recipes"].as_array().unwrap() {
        let (a, b) = (Recipe::read(&r[0]).unwrap().script().unwrap(), r[1].as_str().unwrap());
        for (i, (a, b)) in a.lines().zip(b.lines()).enumerate() { assert_eq!(a, b, "line {i} of {}", r[0]) }
        assert_eq!(a, b);
    }
    assert!(Recipe::read(&serde_json::json!({ "layout": "radial", "cylinders": 8, "bore_mm": 1, "stroke_mm": 1, "idle_rpm": 1, "redline_rpm": 2 })).unwrap().script().is_err());
}
#[test]
fn gears_change_alike() {
    let s = sheet();
    let mut d = Drivetrain::new(Gears::default());
    for r in s["gears"].as_array().unwrap() { d.update(r[0].as_f64().unwrap(), r[1].as_f64().unwrap(), 1.0 / 60.0); assert_eq!(d.gear as u64, r[2].as_u64().unwrap()); same(&[d.rpm, d.pedal], &list(&serde_json::json!([r[3], r[4]])), r) }
    let (mut e, mut was) = (Riding::default(), None);
    for r in s["riding"].as_array().unwrap() {
        let l = &r[0];
        let how = match l["how"].as_str().unwrap() { "wheels" => How::Wheels, "boat" => How::Boat, "wing" => How::Wing, _ => How::Rotor };
        if was != Some(how) { was = Some(how); e = Riding::default() }
        e.tick(1.0 / 60.0, &Load { how, speed: n(l, "speed"), top: n(l, "top"), effort: n(l, "effort"), free: l["free"] == true, parked: l["parked"] == true }, 900.0, 7000.0);
        same(&[e.rpm, e.pedal], &list(&serde_json::json!([r[1], r[2]])), l);
    }
}
