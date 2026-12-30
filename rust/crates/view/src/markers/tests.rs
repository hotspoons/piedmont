use super::*;
use piedmont_engine::route::Ahead;
use serde_json::json;

fn world(air: bool) -> World {
    let mut w = World::default();
    let gate = |id: &str, role: &str, order: i32, x: f64| { let mut g = json!({ "id": id, "role": role, "order": order, "a": [x, 27], "b": [x, 13] }); if air { g["height"] = json!(40.0) } g };
    let doc = json!({ "courses": [{ "id": "a", "name": "A", "kind": "stage", "entry": { "x": 10, "y": 20, "r": 8 }, "gates": [gate("s", "start", 0, 40.0), gate("1", "checkpoint", 1, 90.0), gate("2", "checkpoint", 2, 140.0), gate("f", "finish", 0, 190.0)] }] });
    assert!(w.set_races(&doc).is_empty(), "{:?}", w.said);
    w.camera.eye = [0.0, 3.0, -20.0];
    w
}
fn count(m: &Marked, f: Form) -> usize { let n = models().kit.marks.of(f); m.things.iter().filter(|t| t.shape == n).count() }
#[test]
fn what_each_state_shows() {
    let f = &models().kit.marks;
    let mut w = world(false);
    let mut m = Markers::default();
    let all = m.see(&w);
    // it can be entered: a ring, a flag and a light, and gates that are rolled up
    assert_eq!([count(&all, Form::Dash), count(&all, Form::Emblem), all.puffs.len(), count(&all, Form::Banner), count(&all, Form::Crest)], [24, 1, 6, 0, 0]);
    assert_eq!([count(&all, Form::Mast), count(&all, Form::Post), count(&all, Form::Board)], [4, 4, 2]);
    // START and FINISH
    assert_eq!(all.things.iter().filter(|t| "STARFINH".chars().any(|c| f.letter(c) == Some(t.shape))).count(), 11);
    let s = w.races_mut().unwrap();
    s.start("a");
    let all = m.see(&w);
    // the start is next, with its crest; the first gate is after that, without one; no ring any more
    assert_eq!([count(&all, Form::Dash), all.puffs.len(), count(&all, Form::Crest)], [0, 0, 1]);
    assert_eq!(count(&all, Form::Banner), 1 + 3);
    // no state but the next one has a crest, and none but a missed one a cross
    let states = [Stand::Next, Stand::After, Stand::Later, Stand::Passed(1.3), Stand::Missed(0.5)].map(|s| look(s, 0.4, false).unwrap());
    assert_eq!(states.each_ref().map(|l| (l.grown > 0.0, l.down > 0.5, l.crossed)), [(true, true, false), (false, true, false), (false, false, false), (false, false, false), (false, true, true)]);
    // what is passed goes, and stays where one comes round again
    assert!(look(Stand::Passed(3.0), 0.0, false).is_none() && look(Stand::Missed(9.0), 0.0, false).is_none() && look(Stand::Passed(3.0), 0.0, true).is_some_and(|l| l.sunk == 0.0));
    for name in ["gates", "road-guides"] { w.wishes.hidden.insert(name.into()); }
    assert!(m.see(&w).things.is_empty());
}
#[test]
fn a_gate_looks_at_whoever_drives_up_to_it() {
    let mut w = world(false);
    w.races_mut().unwrap().start("a");
    let all = Markers::default().see(&w);
    let n = models().kit.marks.of(Form::Crest);
    let t = all.things.iter().find(|t| t.shape == n).unwrap();
    // eastward through it: its face looks west, and its right is south
    assert!((t.m[0][2] + 1.0).abs() < 1e-3 && (t.m[2][0] - 1.0).abs() < 1e-3, "{:?}", t.m);
}
#[test]
fn a_hoop_hangs_as_high_as_it_should() {
    let mut w = world(true);
    w.races_mut().unwrap().start("a");
    let all = Markers::default().see(&w);
    assert_eq!([count(&all, Form::Hoop), count(&all, Form::Dart), count(&all, Form::Mast)], [4, 3 + 1, 0]);
    let n = models().kit.marks.of(Form::Hoop);
    assert!(all.things.iter().filter(|t| t.shape == n).all(|t| (t.m[1][3] - 40.0).abs() < 1e-3 && (t.m[1][1] - 7.0).abs() < 1e-3));
}
#[test]
fn boards_stand_on_bends_and_on_nothing_else() {
    // 200 m north, round to the east on 30 m, 200 m on
    let mut line = vec![[0.0, 0.0, 0.0], [0.0, 200.0, 0.0]];
    for i in 1..=12 { let a = f64::from(i) / 12.0 * std::f64::consts::FRAC_PI_2; line.push([30.0 - 30.0 * a.cos(), 200.0 + 30.0 * a.sin(), 0.0]) }
    line.push([230.0, 230.0, 0.0]);
    let mut s = vec![0.0];
    for v in line.windows(2) { s.push(s[s.len() - 1] + (v[1][0] - v[0][0]).hypot(v[1][1] - v[0][1])) }
    let mut a = Ahead { line, s, ..Ahead::default() };
    let v = guide::bends(&a, 0.0, 500.0);
    assert!((3..=7).contains(&v.len()) && v.iter().all(|b| b.right), "{v:?}");
    assert!(v.iter().all(|b| b.at[1] < -185.0 && b.at[0] < 45.0), "{v:?}");
    // where one turns onto another road the way says so itself
    a.turns = vec![223.0];
    assert!(guide::bends(&a, 0.0, 500.0).len() < 3);
}
#[test]
fn chevrons_lie_before_a_bend_and_not_on_a_straight() {
    let v = guide::rows(600.0, &[300.0], 0.0, 450.0);
    assert!(v.len() == 5 && v.iter().all(|d| (238.0..=286.0).contains(d)) && v.windows(2).all(|p| p[0] - p[1] == 12.0), "{v:?}");
    // none where the gate has its own
    let near = guide::rows(330.0, &[300.0], 0.0, 450.0);
    assert!(near.iter().all(|d| *d <= 230.0), "{near:?}");
    assert!(guide::rows(600.0, &[], 0.0, 450.0).is_empty());
}
#[test]
fn what_lies_on_a_road_is_not_under_its_middle() {
    // a road that climbs, and is higher in its middle than at its sides
    let ground = |x: f64, z: f64| 0.05 * z - 0.025 * x.abs();
    let t = lay(0, [0.0, 0.0], [0.0, -1.0], [8.4; 2], 0.06, &ground, [1.0; 3]);
    for i in 0..81 {
        let (p, q) = (f64::from(i % 9) / 8.0 - 0.5, f64::from(i / 9) / 8.0 - 0.5);
        let at = [0, 1, 2].map(|k| f64::from(t.m[k][0]) * p + f64::from(t.m[k][2]) * q + f64::from(t.m[k][3]));
        assert!(at[1] > ground(at[0], at[2]) + 0.05, "{at:?}")
    }
}
#[test]
fn a_gate_is_seen_from_afar_and_does_not_move() {
    // larger from further off, and still never larger on the picture than from nearer
    for m in 0..80 { let m = f64::from(m) * 10.0 + 5.0; assert!(afar(m) <= afar(m + 10.0) && afar(m) / m > afar(m + 10.0) / (m + 10.0)) }
    assert!(afar(60.0) == 1.0 && afar(200.0) > 2.2);
    let mut w = world(false);
    w.races_mut().unwrap().start("a");
    let n = models().kit.marks.of(Form::Crest);
    let mut of = |x: f64| { w.camera.eye = [x, 3.0, -20.0]; let all = Markers::default().see(&w); let t = *all.things.iter().find(|t| t.shape == n).unwrap(); ([0, 1, 2].map(|i| t.m[i][3]), t.m[1][1], all.puffs.len()) };
    let (near, far) = (of(0.0), of(-160.0));
    assert!(near.0 == far.0 && near.1 == 1.0 && far.1 > 2.2 && (near.2, far.2) == (0, 3), "{near:?} {far:?}");
}
#[test]
fn a_pin_has_its_own_colour() {
    let mut w = World::default();
    w.board.pins = vec![([5.0, 5.0], [1.0, 0.2, 0.1]), ([9.0, 5.0], [0.1, 0.5, 1.0])];
    let all = Markers::default().see(&w);
    assert_eq!([count(&all, Form::Gem), count(&all, Form::Pin), all.puffs.len()], [2, 2, 6]);
}
