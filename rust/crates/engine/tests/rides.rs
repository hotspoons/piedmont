//! Out of the car and into everything else, by the keys.
use piedmont_engine::{modes::{place::From, row::Motion}, physics::{Layer, Physics}, rapier3d::prelude::ColliderBuilder, vehicles::{Group, Library}, Game};

/// a great slab with a wall on it, and somebody on foot
fn slab() -> Game {
    let mut g = Game::bare();
    g.world.physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::cuboid(800.0, 0.1, 800.0), Layer::Terrain, false));
    g.world.physics.fixed([0.0, 2.0, -20.0], Physics::describe(ColliderBuilder::cuboid(30.0, 4.0, 0.3), Layer::Structure, false));
    g.world.set_mode("walk-third", Some(From { at: [0.0, 0.2, 0.0], yaw: 0.0, vel: [0.0; 3], exact: false })).unwrap();
    g.world.told.clear();
    g
}
fn play(g: &mut Game, keys: &[&str], seconds: f64) {
    for k in keys { g.world.input.press(k) }
    for _ in 0..(seconds * 60.0) as usize { g.frame(1.0 / 60.0); }
    for k in keys { g.world.input.release(k) }
    g.frame(1.0 / 60.0);
}
#[test]
fn somebody_walks_and_a_wall_stops_them() {
    let mut g = slab();
    play(&mut g, &["KeyW"], 2.0);
    let a = g.world.here();
    assert!(a[2] < -2.0 && a[2] > -5.0 && (a[1] - 0.1).abs() < 0.02, "{a:?}");
    play(&mut g, &["KeyW", "ShiftLeft"], 6.0);
    let b = g.world.here();
    assert!(b[2] < -18.5 && b[2] > -19.7, "{b:?}");
    // the camera is behind them, over the ground
    let e = g.world.camera.eye;
    assert!(e[2] > b[2] + 1.0 && e[1] > 1.0, "{e:?}");
}
#[test]
fn a_car_is_got_into_driven_and_got_out_of() {
    let mut g = slab();
    let w = &mut g.world;
    let def = w.library.car("drive", None).unwrap();
    // (this slab is no map, so the car is put there by hand)
    w.set_mode("drive", Some(From { at: [3.0, 0.0, 6.0], yaw: std::f64::consts::FRAC_PI_2, vel: [0.0; 3], exact: true })).unwrap();
    assert_eq!((w.mode(), def.id.as_str()), ("drive", "drive"));
    play(&mut g, &[], 1.0);
    play(&mut g, &["KeyG"], 0.1);
    assert_eq!((g.world.mode(), g.world.left.len()), ("walk-third", 1));
    assert_eq!(g.world.told.iter().map(|t| t.kind).collect::<Vec<_>>(), ["change", "exit", "change"]);
    let (at, car) = (g.world.here(), g.world.left[0].stood.at);
    let d = (at[0] - car[0]).hypot(at[2] - car[2]);
    assert!(d > 1.0 && d < 2.5, "{d} from the middle of it");
    assert!(g.world.board.prompt.as_ref().is_some_and(|p| p.starts_with("Get in")), "{:?}", g.world.board.prompt);
    // it is solid and stays where it is
    play(&mut g, &["KeyD"], 2.0);
    assert_eq!(g.world.left[0].stood.at, car);
    g.world.told.clear();
    play(&mut g, &["KeyA"], 0.4);
    play(&mut g, &["KeyG"], 0.1);
    if g.world.mode() != "drive" { panic!("{:?} {:?}", g.world.here(), g.world.said) }
    assert_eq!(g.world.told.iter().map(|t| t.kind).collect::<Vec<_>>(), ["enter", "change"]);
    let from = g.world.here();
    play(&mut g, &["KeyW"], 3.0);
    assert!(g.world.here()[0] > from[0] + 10.0);
    // nobody steps out at that speed
    play(&mut g, &["KeyG"], 0.1);
    assert_eq!(g.world.mode(), "drive");
    assert!(g.world.said.iter().any(|s| s == "stop first"));
}
#[test]
fn the_keys_go_round_everything_and_each_of_them_moves() {
    let mut g = slab();
    let all = g.world.offered();
    assert!(all.len() > 12, "{all:?}");
    let mut been = vec![];
    // Tab until it comes round, and then the next group
    let mut key = "KeyH";
    for _ in 0..all.len() + 6 {
        play(&mut g, &[key], 0.05);
        key = if been.iter().any(|i| i == g.world.mode()) { "KeyH" } else { "Tab" };
        let id = g.world.mode().to_string();
        let from = g.world.here();
        // (R is up in the air, and on the ground the way back to the road)
        let up = matches!(g.world.input.scheme.as_str(), "rotor" | "wing" | "flap");
        play(&mut g, if up { &["KeyW", "KeyR"] } else { &["KeyW"] }, 1.5);
        let to = g.world.here();
        assert!(to.iter().all(|v| v.is_finite()) && to[1] > -0.2, "{id}: {to:?}");
        assert!((to[0] - from[0]).hypot(to[2] - from[2]).hypot(to[1] - from[1]) > 0.5, "{id} stood still");
        been.push(id);
    }
    // on dry land there are no boats, and walking as one sees it oneself is a view (C) and no vehicle
    let boat = |id: &String| g.world.library.row(id).is_ok_and(|r| matches!(r.motion, Motion::Boat(_)));
    let mut dry: Vec<_> = all.iter().filter(|i| !boat(i) && *i != "walk").cloned().collect();
    been.sort();
    been.dedup();
    dry.sort();
    assert_eq!(been, dry);
}
#[test]
fn the_same_keys_are_the_same_walk() {
    let end = || { let mut g = slab(); play(&mut g, &["KeyW", "KeyE"], 2.0); play(&mut g, &["Tab"], 0.05); play(&mut g, &["KeyW", "KeyD"], 3.0); (g.world.mode().to_string(), g.world.here().map(f64::to_bits)) };
    assert_eq!(end(), end());
}
/// goes on with H to its group and with Tab in it until they are in this one, and keeps the last press down for so long
fn tab_to(g: &mut Game, id: &str, seconds: f64) {
    let mut key = "Tab";
    for _ in 0..60 {
        let l = &g.world.library;
        key = if l.group(g.world.mode()) == l.group(id) { "Tab" } else { "KeyH" };
        g.world.input.press(key);
        g.frame(1.0 / 60.0);
        if g.world.mode() == id { break }
        g.world.input.release(key);
        g.frame(1.0 / 60.0);
    }
    assert_eq!(g.world.mode(), id);
    for _ in 0..(seconds * 60.0) as usize { g.world.input.press(key); g.frame(1.0 / 60.0); }
    g.world.input.release(key);
    g.frame(1.0 / 60.0);
}
#[test]
fn a_vehicle_belongs_to_a_group_by_its_file() {
    let mut l = Library::default();
    let of = |l: &Library, g: Group| l.tabs().into_iter().filter(|i| l.group(i) == g).collect::<Vec<_>>();
    assert_eq!(of(&l, Group::Land), ["drive", "motorcycle", "atv", "horse"]);
    assert_eq!(of(&l, Group::Air), ["bird", "winged", "ornithopter", "helicopter", "plane", "jet", "omnicopter", "ufo"]);
    assert_eq!(of(&l, Group::Water), ["jetski", "motorboat", "rowboat", "kayak"]);
    assert_eq!(of(&l, Group::Own), ["walk-third", "bicycle", "tricycle", "scooter", "skateboard", "skates", "deer", "fox"]);
    assert!(["taxi", "city-bus", "road-bike"].iter().all(|i| l.group(i) == Group::Land));
    // and so does one that nobody here has heard of, in the place its file asks for
    l.add(r#"{ "vehicles": [
        { "id": "x-hydrofoil", "name": "Hydrofoil", "extends": "motorboat", "order": 1 },
        { "id": "x-recumbent", "name": "Recumbent", "extends": "bicycle", "order": 45 },
        { "id": "x-moped", "name": "Moped", "extends": "bicycle", "sounds": { "recipe": { "layout": "inline", "cylinders": 1 } } },
        { "id": "x-silent", "name": "Electric motorcycle", "extends": "bicycle", "movement": { "top": 40 } },
        { "id": "x-glider", "name": "Glider", "extends": "plane" } ] }"#).unwrap();
    assert_eq!(["x-hydrofoil", "x-recumbent", "x-moped", "x-silent", "x-glider"].map(|i| l.group(i)), [Group::Water, Group::Own, Group::Land, Group::Land, Group::Air]);
    assert_eq!(of(&l, Group::Water)[0], "x-hydrofoil");
    assert_eq!(of(&l, Group::Own)[..4], ["walk-third", "bicycle", "x-recumbent", "tricycle"]);
}
/// a pad's button, down for so many pictures and let go
fn button(g: &mut Game, b: usize, pictures: usize) {
    g.world.input.pad.connected = true;
    g.world.input.pad.buttons[b] = 1.0;
    for _ in 0..pictures { g.frame(1.0 / 60.0); }
    g.world.input.pad.buttons[b] = 0.0;
    g.frame(1.0 / 60.0);
}
#[test]
fn the_next_is_of_the_same_group_and_another_group_is_where_one_was() {
    let mut g = slab();
    let mode = |g: &Game| g.world.mode().to_string();
    // the cross: up another group, right the next in it, left the one before
    button(&mut g, 12, 2);
    assert_eq!((mode(&g).as_str(), g.world.said.last().map(String::as_str)), ("drive", Some(format!("On land: {}", g.world.name()).as_str())));
    button(&mut g, 14, 2);
    assert_eq!(mode(&g), "horse");
    button(&mut g, 15, 2); button(&mut g, 15, 2);
    assert_eq!(mode(&g), "motorcycle");
    play(&mut g, &["KeyH"], 0.05);
    assert_eq!(g.world.library.group(g.world.mode()), Group::Air);
    // no water here: it says so and goes on, to the walker they were
    g.world.said.clear();
    play(&mut g, &["KeyH"], 0.05);
    assert_eq!(mode(&g), "walk-third");
    assert!(g.world.said[0].starts_with("no water near here"), "{:?}", g.world.said);
    play(&mut g, &["KeyH"], 0.05);
    assert_eq!(mode(&g), "motorcycle");
    play(&mut g, &["ShiftLeft", "KeyH"], 0.05);
    assert_eq!(mode(&g), "walk-third");
    // held, it is one step and a new one of what it came to
    button(&mut g, 12, 90);
    assert_eq!((mode(&g).as_str(), g.world.left.len()), ("motorcycle", 1));
    tab_to(&mut g, "atv", 1.0);
    assert_eq!((mode(&g).as_str(), g.world.left.len()), ("atv", 2));
    // a game or an action that has the button has it alone
    g.world.rules.cross = true;
    button(&mut g, 12, 2);
    assert_eq!(mode(&g), "atv");
    g.world.rules.cross = false;
    g.world.input.pads.insert("horn".into(), vec!["b12".into()]);
    button(&mut g, 12, 2);
    assert_eq!(mode(&g), "atv");
}
#[test]
fn a_game_with_one_of_each_is_gone_round_with_tab() {
    let mut g = slab();
    g.world.rules.offer = Some(vec!["walk-third".into(), "drive".into()]);
    for id in ["drive", "walk-third", "drive"] { play(&mut g, &["Tab"], 0.05); assert_eq!(g.world.mode(), id); }
    // and what is alone stays as it is
    g.world.rules.offer = Some(vec!["drive".into()]);
    g.world.car.as_mut().unwrap().state.damage = 0.5;
    let at = g.world.here();
    for k in ["Tab", "KeyH"] { play(&mut g, &[k], 0.05); }
    assert!(g.world.mode() == "drive" && g.world.car.as_ref().unwrap().state.damage == 0.5 && (g.world.here()[0] - at[0]).abs() < 0.1);
}
/// how far up the picture looks, rad, after the mouse or the right stick was moved down (1), up (-1) or not at all
fn seen(what: &str, pad: bool, over: bool, y: f64) -> f64 {
    let mut g = slab();
    let id = if matches!(what, "seat" | "free") { "drive" } else { what };
    g.world.set_mode(id, Some(From { at: [3.0, 0.0, 6.0], yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    if what == "seat" { play(&mut g, &["KeyC"], 0.05) }
    if what == "free" { g.world.fly_free(true) }
    play(&mut g, &[], 0.5);
    // (and the other one's switch is none of its business)
    g.world.input.invert = if pad { [!over, over] } else { [over, !over] };
    g.world.input.pad.connected = pad;
    for _ in 0..20 {
        if pad { g.world.input.pad.axes[3] = y } else { g.world.input.drag[1] = y * 6.0 }
        g.frame(1.0 / 60.0);
    }
    let (e, a) = (g.world.camera.eye, g.world.camera.at);
    (a[1] - e[1]).atan2((a[0] - e[0]).hypot(a[2] - e[2]))
}
#[test]
fn down_looks_down_in_everything_unless_it_is_turned_over() {
    for what in ["drive", "seat", "walk-third", "horse", "bicycle", "helicopter", "plane", "free"] {
        for pad in [false, true] {
            let rest = seen(what, pad, false, 0.0);
            for (over, y) in [(false, 1.0), (false, -1.0), (true, 1.0), (true, -1.0)] {
                let up = seen(what, pad, over, y) - rest;
                assert!(up * y * if over { 1.0 } else { -1.0 } > 0.03, "{what}, pad {pad}, inverted {over}, moved {y}: {up}");
            }
        }
    }
}
#[test]
fn the_stick_that_flies_is_not_turned_over() {
    let mut i = piedmont_engine::input::Input::default();
    i.pad.connected = true;
    i.pad.axes = [0.3, -0.7, 0.4, 0.9];
    for s in ["wing", "rotor", "flap"] {
        i.scheme = s.into();
        i.invert = [false; 2];
        let was = i.intent();
        i.invert = [true; 2];
        assert_eq!(i.intent(), was);
    }
}
#[test]
fn a_tap_is_the_last_car_and_a_hold_a_new_one() {
    let mut g = slab();
    tab_to(&mut g, "drive", 0.0);
    assert!(g.world.left.is_empty() && g.world.board.hold.is_none());
    g.world.car.as_mut().unwrap().state.damage = 0.6;
    // on foot and back: the same one, with its dents
    play(&mut g, &["KeyB"], 0.05);
    tab_to(&mut g, "drive", 0.2);
    assert!(g.world.left.is_empty() && g.world.car.as_ref().unwrap().state.damage == 0.6);
    // held, a new one stands clear of the old, which stays where it was; and the list does not go on
    play(&mut g, &["KeyB"], 0.05);
    tab_to(&mut g, "drive", 0.4);
    assert!(g.world.left.is_empty());
    play(&mut g, &["KeyB"], 0.05);
    tab_to(&mut g, "drive", 3.0);
    let (w, a) = (&g.world, g.world.here());
    assert_eq!((w.mode(), w.left.len(), w.car.as_ref().unwrap().state.damage), ("drive", 1, 0.0));
    let b = w.left[0].stood.at;
    assert!((a[0] - b[0]).hypot(a[2] - b[2]) > 3.0, "{a:?} {b:?}");
    let v = &w.left[0];
    assert!(matches!(&v.what, piedmont_engine::rides::Empty::Car(c) if c.0.state.damage == 0.6));
    // (not as far as the wall: at that speed it would go over)
    play(&mut g, &["KeyW"], 1.3);
    assert!(g.world.here()[1] < 1.5 && (g.world.here()[0] - a[0]).hypot(g.world.here()[2] - a[2]) > 5.0);
}
#[test]
fn every_vehicle_there_is_comes_new_and_goes() {
    let mut g = slab();
    let all = g.world.offered();
    let mut n = 0;
    for id in all {
        if g.world.set_mode(&id, None).is_err() || g.world.fresh(&id).is_err() { continue }
        g.frame(1.0 / 60.0);
        let from = g.world.here();
        let up = matches!(g.world.input.scheme.as_str(), "rotor" | "wing" | "flap");
        play(&mut g, if up { &["KeyW", "KeyR"] } else { &["KeyW"] }, 3.0);
        let to = g.world.here();
        assert!(to.iter().all(|v| v.is_finite()) && to[1] > -0.2, "{id}: {to:?}");
        assert!((to[0] - from[0]).hypot(to[2] - from[2]).hypot(to[1] - from[1]) > 0.5, "{id} stood still");
        n += 1;
    }
    assert!(n > 8, "{n}");
    // and on foot there is nothing to have a new one of
    g.world.set_mode("walk-third", None).unwrap();
    assert!(g.world.fresh("walk-third").is_err());
}
#[test]
fn only_so_many_old_ones_are_kept() {
    let mut g = slab();
    g.world.set_mode("drive", None).unwrap();
    for _ in 0..9 { g.world.fresh("drive").unwrap(); g.frame(1.0 / 60.0); }
    // in sight none goes
    assert_eq!(g.world.left.len(), 9);
    let old: Vec<u32> = g.world.left.iter().map(|l| l.n).collect();
    g.world.place(500.0, 500.0, 0.0);
    for _ in 0..10 { g.frame(1.0 / 60.0); }
    assert_eq!(g.world.left.iter().map(|l| l.n).collect::<Vec<_>>(), old[3..]);
}
#[test]
fn the_light_switch_goes_with_its_vehicle() {
    let mut g = slab();
    g.world.set_mode("drive", None).unwrap();
    play(&mut g, &[], 1.0);
    let by_night = g.world.lit();
    play(&mut g, &["KeyL"], 0.1);
    let said = g.world.lit();
    assert!((said - by_night).abs() > 0.5, "{said} {by_night}");
    // out of it and back in it is as it was left
    g.world.alight().unwrap();
    assert_eq!(g.world.lit(), said);
    assert!(g.world.board());
    assert_eq!((g.world.mode(), g.world.lit()), ("drive", said));
    // and another, a new one of the same kind too, goes by the night
    g.world.fresh("drive").unwrap();
    assert_eq!(g.world.lit(), by_night);
}
/// somebody on something beside a car that is parked, and nobody has been in it
fn beside(id: &str) -> Game {
    let mut g = slab();
    g.world.set_mode("drive", Some(From { at: [3.0, 0.0, 6.0], yaw: std::f64::consts::FRAC_PI_2, vel: [0.0; 3], exact: true })).unwrap();
    play(&mut g, &[], 1.0);
    g.world.alight().unwrap();
    g.world.set_mode(id, None).unwrap();
    play(&mut g, &[], 0.5);
    g
}
fn listed(g: &Game) -> Vec<(String, bool)> { g.world.board.trunk.as_ref().map_or(vec![], |t| t.rows.iter().map(|r| (r.0.clone(), r.2)).collect()) }
#[test]
fn what_was_worn_is_in_the_car_and_can_be_put_on_beside_it() {
    for id in ["skates", "skateboard", "scooter", "winged"] {
        let mut g = beside(id);
        let name = g.world.name().to_string();
        assert!(!g.world.board.packed && listed(&g).is_empty());
        // in, with it on, and out on one's own feet
        play(&mut g, &["KeyG"], 0.1);
        assert_eq!(g.world.mode(), "drive", "{id}: {:?}", g.world.said);
        play(&mut g, &["KeyG"], 0.1);
        assert_eq!((g.world.mode(), g.world.left.len(), g.world.board.packed), ("walk-third", 1, true), "{id}");
        // the list, by the key
        play(&mut g, &["KeyU"], 0.05);
        assert_eq!(listed(&g), [(name.clone(), true)]);
        // (while it is open the cross is the list's)
        button(&mut g, 15, 2);
        assert_eq!(g.world.mode(), "walk-third");
        play(&mut g, &["Enter"], 0.05);
        assert_eq!((g.world.mode(), listed(&g).len()), (id, 0));
        // and off again, back into the car
        play(&mut g, &[], 0.5);
        play(&mut g, &["KeyU"], 0.05);
        assert_eq!(listed(&g), [("On foot".into(), true), (name.clone(), false)], "{id}");
        play(&mut g, &["ArrowDown"], 0.05);
        play(&mut g, &["Enter"], 0.05);
        assert_eq!((g.world.mode(), g.world.left.len()), ("walk-third", 1), "{id}");
        play(&mut g, &["KeyU"], 0.05);
        assert_eq!(listed(&g), [(name, true)]);
        play(&mut g, &["Backspace"], 0.05);
        assert!(listed(&g).is_empty() && g.world.mode() == "walk-third");
    }
}
#[test]
fn there_is_one_of_each_thing_and_not_two() {
    let mut g = beside("skateboard");
    play(&mut g, &["KeyG"], 0.1);
    play(&mut g, &["KeyG"], 0.1);
    let at = g.world.here();
    let back = |g: &mut Game| { g.world.set_mode("walk-third", Some(From { at, yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap(); play(g, &[], 0.3) };
    // put on, got off a way from the car, and put on from the car once more: the one that stood about is gone
    play(&mut g, &["KeyU"], 0.05);
    play(&mut g, &["Enter"], 0.05);
    g.world.alight().unwrap();
    assert_eq!(g.world.left.len(), 2);
    back(&mut g);
    play(&mut g, &["KeyU"], 0.05);
    play(&mut g, &["Enter"], 0.05);
    assert_eq!((g.world.mode(), g.world.left.len()), ("skateboard", 1));
    // whoever goes away has no list any more
    back(&mut g);
    play(&mut g, &["KeyU"], 0.05);
    assert_eq!(listed(&g).len(), 1);
    g.world.set_mode("walk-third", Some(From { at: [at[0] + 40.0, at[1], at[2]], yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    play(&mut g, &[], 0.1);
    assert!(listed(&g).is_empty() && !g.world.board.packed);
    // changed for another by the list and back, the car still has it
    back(&mut g);
    play(&mut g, &["KeyG"], 0.1);
    for id in ["horse", "drive"] { g.world.set_mode(id, None).unwrap(); }
    assert_eq!(g.world.car_def.as_ref().unwrap().gear.len(), 1);
    // and a new one is empty
    g.world.fresh("drive").unwrap();
    assert!(g.world.car_def.as_ref().unwrap().gear.is_empty());
}
#[test]
fn on_a_pad_the_list_is_a_hold() {
    let mut g = beside("scooter");
    play(&mut g, &["KeyG"], 0.1);
    play(&mut g, &["KeyG"], 0.1);
    button(&mut g, 4, 10);
    assert!(listed(&g).is_empty());
    button(&mut g, 4, 26);
    assert_eq!(listed(&g).len(), 1);
    // the A that chose is not also a jump
    button(&mut g, 0, 5);
    assert_eq!(g.world.mode(), "scooter");
    assert!(g.world.here()[1] < 0.3, "{:?}", g.world.here());
}
#[test]
fn an_aeroplane_has_one_view_from_outside_unless_its_file_says_otherwise() {
    use piedmont_engine::{modes::row::Medium, rides::View::{self, Behind, First, Locked}};
    let mut g = slab();
    let up = From { at: [0.0, 300.0, 100.0], yaw: 0.0, vel: [0.0; 3], exact: true };
    let seen = |g: &mut Game, id: &str| -> Vec<View> {
        g.world.set_mode(id, Some(up)).unwrap_or_else(|e| panic!("{id}: {e}"));
        let view = |g: &Game| g.world.rider.as_ref().unwrap().view;
        let mut all = vec![view(g)];
        loop { play(g, &["KeyC"], 0.05); let v = view(g); if v == all[0] { return all } all.push(v); assert!(all.len() < 4, "{id}: {all:?}") }
    };
    // every aircraft of the library, so that a new one is looked at by whoever adds it
    let air: Vec<String> = g.world.library.ids().filter(|i| g.world.library.row(i).is_ok_and(|r| r.medium == Medium::Air)).map(String::from).collect();
    let choice = ["bird", "omnicopter", "ornithopter", "ufo", "winged"];
    assert_eq!(air.iter().filter(|i| !choice.contains(&i.as_str())).collect::<Vec<_>>(), ["helicopter", "jet", "plane"]);
    for id in &air { assert_eq!(seen(&mut g, id), if choice.contains(&id.as_str()) { vec![Behind, Locked, First] } else { vec![Locked, First] }, "{id}") }
    assert_eq!(seen(&mut g, "motorcycle"), [Behind, First]);
    // a game's own craft, built on one of ours
    g.world.library.add(r#"[{"id": "mine", "name": "Mine", "extends": "jet", "camera": {"views": ["behind", "first", "locked"]}}, {"id": "fixed", "name": "Fixed", "extends": "ufo", "camera": {"views": ["locked"]}}, {"id": "bike", "name": "Bike", "extends": "motorcycle", "camera": {"views": ["locked", "first"]}}]"#).unwrap();
    assert_eq!(seen(&mut g, "mine"), [Behind, First, Locked]);
    assert_eq!(seen(&mut g, "fixed"), [Locked]);
    // (nothing is locked to what stays on the ground)
    assert_eq!(seen(&mut g, "bike"), [First]);
}
