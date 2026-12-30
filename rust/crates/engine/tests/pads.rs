//! What a pad does, on foot and in each kind of vehicle, is what the keys do.
use piedmont_engine::{input::Input, modes::place::From, physics::{Layer, Physics}, rapier3d::prelude::ColliderBuilder, registry::Rate, Game};
use std::collections::BTreeSet;

const DT: f64 = 1.0 / 60.0;
fn slab() -> Game {
    let mut g = Game::bare();
    g.world.physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::cuboid(800.0, 0.1, 800.0), Layer::Terrain, false));
    g.world.input.pad.connected = true;
    g
}
/// a key, a pad's button or its stick
fn code(i: &mut Input, c: &str, on: bool) {
    let far = f64::from(u8::from(on));
    if let Some(b) = c.strip_prefix('b') { i.pad.buttons[b.parse::<usize>().unwrap()] = far }
    else if let Some(a) = c.strip_prefix('a') { let (n, s) = a.split_at(a.len() - 1); i.pad.axes[n.parse::<usize>().unwrap()] = if s == "+" { far } else { -far } }
    else if on { i.press(c) } else { i.release(c) }
}
const TAPS: [&str; 17] = ["enter", "recover", "camera", "lights", "fire", "gun", "airFire", "airRocket", "strike", "heavy", "guard", "dodge", "cast", "nextWeapon", "bite", "poop", "fresh"];
/// Everything that comes of codes that are held so long and let go: what was heard, which way it steers, and how all stands afterwards.
fn comes_of(g: &mut Game, codes: &[&str], pictures: usize) -> (BTreeSet<&'static str>, Vec<i32>, String) {
    let ear = std::rc::Rc::new(std::cell::RefCell::new(BTreeSet::new()));
    let e = ear.clone();
    g.registry.remove("ear");
    g.registry.add("ear", 101, Rate::Poll, move |w, _| e.borrow_mut().extend(TAPS.iter().copied().filter(|a| w.input.tapped(a)))).unwrap();
    let mut way = vec![];
    for c in codes { code(&mut g.world.input, c, true) }
    for n in 0..pictures + 20 {
        if n == pictures { for c in codes { code(&mut g.world.input, c, false) } }
        g.frame(DT);
        if n + 1 == pictures { way = steers(&g.world.input) }
    }
    let w = &g.world;
    let heard = ear.borrow().clone();
    (heard, way, format!("{} seated {} lit {} left {} fly {} {:?} {:?}", w.mode(), w.seated, w.lit() > 0.5, w.left.len(), w.fly.is_some(), w.said, w.rider.as_ref().map(|r| format!("{:?}", r.view))))
}
fn steers(i: &Input) -> Vec<i32> {
    let (d, o) = (i.drive(), i.intent());
    let s = |v: f64| if v.abs() < 0.5 { 0 } else { v.signum() as i32 };
    if i.scheme == "car" { return vec![s(d.throttle), s(d.brake), s(d.steer), i32::from(d.handbrake)] }
    vec![s(o.fwd), s(o.side), s(o.strafe), s(o.turn), s(o.lift), s(o.nose), i32::from(o.jump)]
}

type Pair = (&'static [&'static str], &'static [&'static str], usize);
/// What the keys do and what on a pad does the same, for each way of getting about; and for how many pictures it is held.
fn pairs(scheme: &str, beast: bool) -> Vec<Pair> {
    let mut v: Vec<Pair> = vec![(&["KeyG"], &["b3"], 3), (&["KeyC"], &["b8"], 3), (&["Tab"], &["b15"], 3), (&["ShiftLeft", "Tab"], &["b14"], 3), (&["KeyH"], &["b12"], 3), (&["KeyA"], &["a0-"], 9), (&["KeyD"], &["a0+"], 9)];
    let more: Vec<Pair> = match scheme {
        "foot" => vec![(&["KeyW"], &["a1-"], 9), (&["KeyS"], &["a1+"], 9), (&["Space"], &["b0"], 3), (&["KeyR"], &["b3"], 60)],
        "car" => vec![(&["KeyW"], &["b7"], 9), (&["KeyS"], &["b6"], 9), (&["ShiftLeft"], &["b0"], 9), (&["KeyL"], &["b2"], 3), (&["ControlLeft"], &["b5"], 3), (&["Space"], &["b4"], 9), (&["KeyR"], &["b3"], 60)],
        "ground" | "boat" => vec![(&["KeyW"], &["b7"], 9), (&["KeyS"], &["b6"], 9), (&["KeyL"], &["b2"], 3), (&["ControlLeft"], &["b5"], 3), (&["Space"], &["b0"], 3), (&["KeyR"], &["b3"], 60)],
        "rotor" => vec![(&["KeyW"], &["a1-"], 9), (&["KeyS"], &["a1+"], 9), (&["KeyR"], &["b7"], 9), (&["KeyF"], &["b6"], 9), (&["KeyQ"], &["b4"], 9), (&["KeyE"], &["b5"], 9), (&["KeyL"], &["b10"], 3), (&["ControlLeft"], &["b2"], 3), (&["KeyX"], &["b1"], 3)],
        _ => vec![(&["KeyW"], &["b7"], 9), (&["KeyS"], &["b6"], 9), (&["ArrowUp"], &["a1-"], 9), (&["ArrowDown"], &["a1+"], 9), (&["KeyQ"], &["b4"], 9), (&["KeyE"], &["b5"], 9), (&["KeyL"], &["b10"], 3), (&["ControlLeft"], &["b2"], 3), (&["KeyX"], &["b1"], 3)],
    };
    v.extend(more);
    if scheme == "rotor" { v.retain(|p| !matches!(p.1[0], "a0-" | "a0+")); v.push((&["ArrowLeft"], &["a0-"], 9)); v.push((&["ArrowRight"], &["a0+"], 9)) }
    // (an animal has a mouth where others have a gun or lamps)
    if beast { v.retain(|p| !matches!(p.1[0], "b1" | "b2")); v.push((&["KeyJ"], &["b2"], 3)); v.push((&["KeyX"], &["b1"], 3)) }
    v
}
/// in this, standing on open ground; none: that cannot be here
fn into(id: &str) -> Option<Game> {
    let mut g = slab();
    g.world.set_mode(id, Some(From { at: [3.0, 0.2, 6.0], yaw: 1.5, vel: [0.0; 3], exact: true })).ok()?;
    for _ in 0..90 { g.frame(DT); }
    g.world.said.clear();
    Some(g)
}
#[test]
fn a_pad_does_what_the_keys_do_on_foot_and_in_everything() {
    let (mut bad, mut seen, mut tried) = (vec![], BTreeSet::new(), 0);
    for id in slab().world.offered() {
        let Some(g) = into(&id) else { println!("{id}: cannot be on dry land"); continue };
        let (scheme, beast) = (g.world.input.scheme.clone(), g.world.input.beast);
        let mut here = 0;
        for (keys, pad, n) in pairs(&scheme, beast) {
            let [a, b] = [keys, pad].map(|c| comes_of(&mut into(&id).unwrap(), c, n));
            (here, tried) = (here + 1, tried + 1);
            if a != b { bad.push(format!("{id} ({scheme}), {keys:?} and {pad:?}:\n  keys {a:?}\n  pad  {b:?}")) }
        }
        println!("{id}: {scheme}{}, {here} things tried", if beast { ", an animal" } else { "" });
        seen.insert(scheme);
    }
    // a boat needs water, which is not here: what it hears and how it steers
    for (keys, pad, _) in pairs("boat", false).into_iter().filter(|p| !matches!(p.0[p.0.len() - 1], "Tab" | "KeyH" | "KeyG" | "KeyR")) {
        let [a, b] = [keys, pad].map(|c| { let mut i = Input { scheme: "boat".into(), ..Input::default() }; i.pad.connected = true; for c in c { code(&mut i, c, true) } i.begin(DT); (TAPS.iter().filter(|a| i.tapped(a)).collect::<Vec<_>>(), steers(&i)) });
        if a != b { bad.push(format!("boat, {keys:?} and {pad:?}: {a:?} {b:?}")) }
    }
    println!("{tried} in all");
    assert!(bad.is_empty(), "{}", bad.join("\n"));
    assert!(tried > 200 && ["car", "foot", "ground", "rotor", "wing", "flap"].iter().all(|s| seen.contains(*s)), "{tried} {seen:?}");
}
#[test]
fn every_blow_is_on_the_pad() {
    for (key, b, what) in [("KeyJ", "b2", "strike"), ("KeyK", "b3", "heavy"), ("KeyI", "b4", "guard"), ("KeyX", "b1", "dodge"), ("KeyT", "b11", "cast"), ("KeyY", "b5", "nextWeapon")] {
        for c in [key, b] {
            let mut g = into("walk-third").unwrap();
            g.world.input.hands = true;
            assert_eq!(comes_of(&mut g, &[c], 3).0, [what].into(), "{c}");
        }
    }
}
/// beside a car they got out of, on their feet
fn beside(hands: bool) -> Game {
    let mut g = into("drive").unwrap();
    comes_of(&mut g, &["b3"], 3);
    g.world.input.hands = hands;
    assert!(g.world.input.scheme == "foot" && g.world.board.prompt.as_ref().is_some_and(|p| p.starts_with("Get in")), "{} {:?} {:?}", g.world.mode(), g.world.board.prompt, g.world.said);
    g
}
#[test]
fn y_gets_into_a_car_as_g_does_even_in_a_fight_and_however_long_it_is_held() {
    for hands in [false, true] {
        for (c, n) in [("KeyG", 3), ("b3", 1), ("b3", 3), ("b3", 12), ("b3", 30), ("b3", 90)] {
            let mut g = beside(hands);
            let heard = comes_of(&mut g, &[c], n).0;
            // (one press is in, and not in and out again or back on the road)
            assert!(g.world.mode() == "drive" && g.world.left.is_empty() && heard == ["enter"].into(), "hands {hands}, {c} for {n} pictures: {} {heard:?}", g.world.mode());
        }
    }
}
/// What has a key and nothing on a pad. Whoever adds an action decides here whether a pad has it.
#[test]
fn what_a_pad_has_not_got_is_known() {
    use piedmont_engine::input::{actions, usual};
    let none: Vec<_> = actions().into_iter().filter(|a| usual(a, true).is_none_or(|p| p.is_empty())).collect();
    // on the cross (drive, kind, map); on the sticks and triggers (the ways a machine turns and climbs); the click of a stick for sprinting
    let other = ["drive", "kind", "map", "noseDown", "noseUp", "rise", "rollLeft", "rollRight", "sink", "sprint"];
    let keys = ["freefly", "horn", "interface", "mapIn", "mapOut", "mapReset", "nextSpell", "objList", "objNext", "objPrev", "turnLeft", "turnRight", "walk"];
    let mut want: Vec<_> = other.into_iter().chain(keys).collect();
    want.sort_unstable();
    assert_eq!(none, want);
}
