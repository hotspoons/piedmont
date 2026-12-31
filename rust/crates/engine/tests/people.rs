//! Everyday people on a real map.
use piedmont_engine::{car::Controls, fight::Act, modes::place::From, physics::{Layer, Physics}, rapier3d::prelude::ColliderBuilder, Game, Start};
/// a great slab, somebody 40 m east of the middle of it (if `there`), and the player at the middle in a vehicle, going east
fn road(id: &str, there: bool) -> Game {
    let mut g = Game::bare();
    g.world.physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::cuboid(800.0, 0.1, 800.0), Layer::Terrain, false));
    g.world.set_mode(id, Some(From { at: [0.0, 0.2, 0.0], yaw: std::f64::consts::FRAC_PI_2, vel: [0.0; 3], exact: true })).unwrap();
    for _ in 0..60 { g.frame(1.0 / 60.0); }
    if there { g.world.people.stand([40.0, 0.3], 1.0) }
    g
}
/// Where it was at every picture, and how fast.
type Way = Vec<([f64; 3], [f64; 3])>;
/// The car at 15 m/s with nothing asked of it but that it keeps that.
fn drive(there: bool) -> (Game, Way) {
    let mut g = road("drive", there);
    let w = &mut g.world;
    let (c, v) = w.car.as_ref().map(|c| (c, c.velocity(&w.physics))).unwrap();
    c.shove(&mut w.physics, [15.0 - v[0], 0.0, 0.0], [0.0; 3]);
    let mut all = vec![];
    for _ in 0..60 * 5 {
        let fast = g.world.car.as_ref().unwrap().state.speed;
        g.world.hands = Some(Controls { throttle: ((15.0 - fast) * 0.5).clamp(0.0, 1.0), ..Default::default() });
        g.frame(1.0 / 60.0);
        all.push((g.world.here(), g.world.car.as_ref().unwrap().velocity(&g.world.physics)));
    }
    (g, all)
}
#[test]
fn a_car_at_15_hits_somebody_in_its_way_and_drives_on_as_if_nothing_had_been_there() {
    let ((g, met), (_, free)) = (drive(true), drive(false));
    let p = &g.world.people.all[0];
    let hit = g.world.people.unheard[..].first().copied().expect("nobody was hit");
    assert!(g.world.people.unheard.len() == 1 && hit.mine && hit.fast > 13.0 && hit.fast < 17.0, "{hit:?}");
    assert!(p.body.act == Act::Out && p.at[0] > 43.0 && p.at[0] < 55.0 && p.body.up == 0.0, "{:?} {:?}", p.at, p.body);
    // the same bits, all the way
    assert!(met == free && met.last().unwrap().0[0] > 60.0);
}
#[test]
fn whatever_else_is_ridden_hits_them_too() {
    for id in ["motorcycle", "bicycle"] {
        let mut g = road(id, true);
        g.world.input.press("KeyW");
        let mut left = 60;
        for _ in 0..60 * 14 { g.frame(1.0 / 60.0); if !g.world.people.unheard.is_empty() { left -= 1 } if left == 0 { break } }
        let p = &g.world.people;
        assert!(left == 0 && p.unheard[0].mine && (p.all[0].at[0] - 40.0).hypot(p.all[0].at[1] - 0.3) > 1.0, "{id}: {:?} {:?}", p.unheard, g.world.here());
    }
    // and nobody is hurt by somebody on foot, on two or on four (the web game's rule)
    for id in ["walk-third", "horse"] {
        let mut g = road(id, true);
        g.world.input.press("KeyW"); g.world.input.press("ShiftLeft");
        for _ in 0..60 * 14 { g.frame(1.0 / 60.0); }
        assert!(g.world.people.unheard.is_empty() && g.world.here()[0] > 40.0, "{id}: {:?}", g.world.here());
    }
}
#[test]
#[ignore = "reads a baked map"]
fn they_walk_on_the_walks() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
    let mut s = piedmont_os::site(std::path::Path::new(&map)).unwrap();
    s.settle(-45.0, -24.0);
    let mut g = Game::new(Start { at: Some([-45.0, -24.0]), traffic: 40, ..Start::default() }, Some(s)).unwrap();
    g.world.patient = true;
    assert!(g.ready(true).unwrap());
    let (mut most, mut off, mut n, mut fast) = (0, 0, 0, 0f64);
    for i in 0..60 * 120 {
        let was: Vec<_> = g.world.people.all.iter().map(|p| (p.who, p.at)).collect();
        g.frame(1.0 / 60.0);
        most = most.max(g.world.people.all.len());
        let s = g.world.site.as_ref().unwrap();
        for p in &g.world.people.all {
            n += 1;
            if s.walks.edge(p.at[0], p.at[1], |_| true).is_none_or(|h| h.d > 1.0) { off += 1 }
            if let Some(w) = was.iter().find(|w| w.0 == p.who) { fast = fast.max((w.1[0] - p.at[0]).hypot(w.1[1] - p.at[1]) * 60.0) }
        }
        if i % 1800 == 0 { println!("{i}: {:?}", g.world.people.all.iter().map(|p| (p.who, p.at.map(f64::round))).collect::<Vec<_>>()) }
    }
    println!("{most} at most, {off} of {n} off a walk, {fast:.1} m/s at most");
    assert!(most >= 3 && off * 50 < n && fast < 6.0);
}
#[test]
#[ignore = "reads a baked map"]
fn on_a_real_street_whoever_is_hit_lies_there() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
    let mut g = Game::new(Start { at: Some([-45.0, -24.0]), traffic: 40, ..Start::default() }, Some(piedmont_os::site(std::path::Path::new(&map)).unwrap())).unwrap();
    g.world.patient = true;
    assert!(g.ready(true).unwrap());
    for _ in 0..60 { g.frame(1.0 / 60.0); }
    // somebody 30 m on in the lane
    let (at, f) = (g.world.here(), g.world.heading().0);
    let lane = |far: f64| [at[0] + f[0] * far, at[2] + f[1] * far];
    let n = g.world.people.all.len();
    g.world.people.stand(lane(30.0), 1.0);
    let w = &mut g.world;
    let c = w.car.as_ref().unwrap();
    c.shove(&mut w.physics, [f[0] * 15.0, 0.0, f[1] * 15.0], [0.0; 3]);
    let (mut hits, mut slowest, mut lay, mut since) = (vec![], f64::INFINITY, None, 0);
    for i in 0..60 * 6 {
        g.world.hands = Some(Controls { throttle: 0.3, brake: 0.0, ..g.world.lane(15.0) });
        g.frame(1.0 / 60.0);
        let new = std::mem::take(&mut g.world.people.unheard);
        if hits.is_empty() && !new.is_empty() { println!("hit after {:.2} s: {:?}", f64::from(i) / 60.0, new[0]) }
        hits.extend(new);
        if hits.len() == 1 { slowest = slowest.min(g.world.car.as_ref().unwrap().state.speed) }
        if hits.len() == 1 && lay.is_none_or(|_| since < 90) { since += 1; let p = g.world.people.all.iter().find(|p| p.who == n as u32 + 1).unwrap(); lay = Some((p.at, p.body.act, p.body.up)) }
    }
    println!("{hits:?}, the car never under {slowest:.1} m/s, and they lie at {lay:?}; {n} others");
    assert!(hits.first().is_some_and(|h| h.mine && h.fast > 11.0) && slowest > 9.0 && lay.is_some_and(|l: ([f64; 2], Act, f64)| l.1 == Act::Out && l.2 == 0.0));
}
#[test]
#[ignore = "reads a baked map"]
fn a_drive_does_not_stop_for_the_ground() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
    let s = piedmont_os::site(std::path::Path::new(&map)).unwrap();
    let mut g = Game::new(Start { at: Some([-45.0, -24.0]), traffic: 40, ..Start::default() }, Some(s)).unwrap();
    thread_local!(static T: std::time::Instant = std::time::Instant::now());
    g.registry.now = || T.with(|t| t.elapsed().as_secs_f64());
    assert!(g.ready(true).unwrap());
    let mut all = vec![];
    for _ in 0..60 * 40 {
        g.world.cruise(20.0, 1.0 / 60.0);
        let from = std::time::Instant::now();
        g.frame(1.0 / 60.0);
        all.push(from.elapsed().as_secs_f64() * 1000.0);
        std::thread::sleep(std::time::Duration::from_millis(4));
    }
    all.sort_by(f64::total_cmp);
    println!("a picture's game: {:.2} ms in the middle, {:.2} p99, {:.2} at most", all[all.len() / 2], all[all.len() * 99 / 100], all[all.len() - 1]);
    for r in g.registry.table() { println!("{:>14} {:.3} {:.2}", r.name, r.seconds * 1000.0 / r.calls.max(1) as f64, r.longest * 1000.0) }
}

/// Somebody 1.3 m in front of whoever stands there, and what they press, once each `every` pictures
fn beside(id: &str, press: impl Fn(&mut Game, bool), every: usize, pictures: usize, mut each: impl FnMut(&Game)) -> Game {
    let mut g = road(id, false);
    g.world.people.stand([1.3, 0.0], 1.0);
    for i in 0..pictures { press(&mut g, i % every == every / 2); g.frame(1.0 / 60.0); each(&g) }
    g
}
fn key(code: &'static str) -> impl Fn(&mut Game, bool) { move |g, on| if on { g.world.input.press(code) } else { g.world.input.release(code) } }
#[test]
fn whoever_is_on_foot_can_hit_a_passer_by_with_a_key_and_with_a_pad() {
    let x = |g: &mut Game, on: bool| { g.world.input.pad.connected = true; g.world.input.pad.buttons[2] = f64::from(u8::from(on)) };
    // one light blow: they reel, are pushed off and mind it, and run
    for by in [&key("KeyJ") as &dyn Fn(&mut Game, bool), &x] {
        let (mut acts, mut posed) = (vec![], false);
        let g = beside("walk-third", by, 100, 99, |g| { let a = g.world.people.all[0].body.act; if acts.last() != Some(&a) { acts.push(a) } posed |= g.world.rider.as_ref().unwrap().state.blow.is_some() });
        let p = &g.world.people.all[0];
        assert!(acts == [Act::Ready, Act::Stagger, Act::Ready] && posed && p.body.health == 44.0 && p.at[0] > 1.5, "{acts:?} {:?} {}", p.at, p.body.health);
        assert!(g.world.fists.unheard.len() == 2 && g.world.rider.as_ref().unwrap().state.blow.is_none(), "{:?}", g.world.fists.unheard);
    }
    // a heavy one fells them
    let mut fell = false;
    let g = beside("walk-third", key("KeyK"), 100, 99, |g| fell |= g.world.people.all[0].body.act == Act::Down);
    assert!(fell && g.world.people.all[0].body.health < 24.0);
}
#[test]
fn a_blow_needs_somebody_there_and_hands_to_hit_with() {
    // nobody near: the button is not a blow
    let mut g = road("walk-third", true);
    for i in 0..90 { key("KeyJ")(&mut g, i == 30); g.frame(1.0 / 60.0); }
    assert!(!g.world.input.hands && g.world.fists.unheard.is_empty() && g.world.people.all[0].body.health == 60.0);
    // behind the back it goes into the air
    let mut g = road("walk-third", false);
    g.world.people.stand([-2.2, 0.0], 1.0);
    for i in 0..60 { key("KeyJ")(&mut g, i == 30); g.frame(1.0 / 60.0); }
    assert!(g.world.input.hands && g.world.fists.unheard.len() == 1 && g.world.people.all[0].body.health == 60.0, "{:?}", g.world.fists.unheard);
    // a game that has its own people has its own fists; and in a car nobody has any
    let mut g = road("walk-third", false);
    g.world.people.stand([1.3, 0.0], 1.0);
    g.world.input.told = true;
    for i in 0..60 { key("KeyJ")(&mut g, i == 30); g.frame(1.0 / 60.0); }
    assert!(g.world.input.hands && g.world.fists.unheard.is_empty());
    // and one that wants nobody hit has none, and neither has whoever turned them off
    for how in 0..2 {
        let mut g = road("walk-third", false);
        g.world.people.stand([1.3, 0.0], 1.0);
        if how == 0 { g.world.fists.barred = true } else { assert!(g.world.set_setting("fists.on", 0.0)) }
        for i in 0..60 { key("KeyJ")(&mut g, i == 30); g.frame(1.0 / 60.0); }
        assert!(!g.world.input.hands && g.world.fists.unheard.is_empty() && g.world.people.all[0].body.health == 60.0);
    }
    // twice the harm is twice the harm
    let mut g = road("walk-third", false);
    g.world.people.stand([1.3, 0.0], 1.0);
    assert!(g.world.set_setting("fists.harm", 2.0));
    for i in 0..60 { key("KeyJ")(&mut g, i == 30); g.frame(1.0 / 60.0); }
    assert_eq!(g.world.people.all[0].body.health, 28.0);
    let g = beside("drive", key("KeyJ"), 60, 60, |_| ());
    assert!(!g.world.input.hands && g.world.fists.unheard.is_empty());
}
