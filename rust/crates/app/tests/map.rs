//! The map on a real map and a real card, or one that is made of software: what it takes of each picture while somebody
//! drives, and where a long press leaves the player.
use piedmont::{engine::{clock::Times, site::Site, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Gpu, Scene, COLOR};
use piedmont_view::Atlas;
use std::time::{Duration, Instant};

/// `WIDE`: as an ultrawide screen has it
fn size() -> [u32; 2] { if std::env::var_os("WIDE").is_some() { [5120, 1440] } else { [1920, 1080] } }
const DT: f64 = 1.0 / 60.0;

fn open(at: [f64; 2]) -> (Game, Atlas, Gpu, Scene) {
    let (site, files): (Site, Place) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/dc-beltway".into()), None).unwrap()).unwrap();
    let mut g = Game::new(Start { at: Some([at[0], -at[1]]), ..Start::default() }, Some(site)).unwrap();
    g.registry.now = piedmont_os::now;
    g.ready(true).unwrap();
    let gpu = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap().0;
    let scene = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    (g, Atlas::new(Box::new(Disk::new(&files, "map"))), gpu, scene)
}
fn say(what: &str, t: &Times) { let [mid, slow, slower, most] = t.say(); println!("{what:<34} ms: {mid:.3} in the middle, {slow:.3} at 95 %, {slower:.3} at 99 %, {most:.3} at most") }

/// `SECONDS`: how long; as many pictures a second as a game has, so that what comes from the disk comes as it does there
#[test]
#[ignore = "needs data/sites/dc-beltway and a card, or VK_DRIVER_FILES with one of software"]
fn a_drive_with_the_map_has_no_picture_that_takes_long() {
    let (mut g, mut a, gpu, mut s) = open([-1322.0, -1604.0]);
    a.goal = Some([-12_000.0, 9_000.0]);
    let seconds: f64 = std::env::var("SECONDS").ok().and_then(|s| s.parse().ok()).unwrap_or(60.0);
    let (mut game, mut map, mut whole) = (Times::default(), Times::default(), Times::default());
    let (mut next, mut gone, mut slow) = (Instant::now(), 0.0, vec![]);
    let n = (seconds / DT) as usize;
    for i in 0..n {
        g.world.cruise(30.0, DT);
        let (was, t) = (g.world.here(), Instant::now());
        g.frame(DT);
        game.add(t.elapsed().as_secs_f64());
        let at = g.world.here();
        gone += (at[0] - was[0]).hypot(at[2] - was[2]);
        // the last quarter of it is with the whole map, going out and in and across it
        if i == n * 3 / 4 { a.see(&mut g.world, [-1000.0, -1000.0, 0.5]) }
        if a.open { let k = (i - n * 3 / 4) as f64 * DT; a.see(&mut g.world, [-1000.0 + k * 300.0, -1000.0 + k * 200.0, 0.5 * (-(k * 0.7).sin() * 2.5).exp()]) }
        let t = Instant::now();
        a.draw(&gpu, &mut s, &mut g.world, size(), DT, false);
        let t = t.elapsed().as_secs_f64();
        if a.open { &mut whole } else { &mut map }.add(t);
        if t > 0.002 { slow.push((i, t * 1000.0)) }
        gpu.queue.submit([]);
        gpu.device.poll(wgpu::PollType::Poll).unwrap();
        next += Duration::from_secs_f64(DT);
        if let Some(d) = next.checked_duration_since(Instant::now()) { std::thread::sleep(d) } else { next = Instant::now() }
    }
    println!("{gone:.0} m driven; {:?} m left", a.left());
    say("the game without the map", &game);
    say("the small map, over that", &map);
    say("the whole map, moving", &whole);
    println!("over 2 ms: {slow:.2?}");
    for r in g.registry.table().iter().filter(|r| r.seconds > 0.05) { println!("{:<16} {:.4} ms each", r.name, r.seconds * 1000.0 / r.calls.max(1) as f64) }
    assert!(gone > seconds * 5.0 && a.left().is_some());
    // (the whole map has the time to itself: the game stands still)
    assert!(map.say()[2] < 2.0 && whole.say()[2] < 4.0);
}

#[test]
#[ignore = "needs data/sites/dc-beltway and a card, or VK_DRIVER_FILES with one of software"]
fn after_a_jump_they_stand_on_the_finest_ground_and_under_it_they_do_not_stay() {
    let (mut g, ..) = open([-1322.0, -1604.0]);
    let run = |g: &mut Game, n: usize| for _ in 0..n { g.frame(DT); std::thread::sleep(Duration::from_millis(5)) };
    let over = |g: &Game| { let at = g.world.car_pose().0; at[1] - g.world.level(at[0], at[2], at[1] + 1.0).unwrap() };
    run(&mut g, 60);
    // a game sends them two kilometres on and to where only coarse ground may be yet, without the map
    for (x, z) in [(-3300.0, -900.0), (-2900.0, 200.0), (2500.0, 1500.0)] {
        g.world.place(x, z, 0.0);
        let mut n = 0;
        loop { run(&mut g, 1); n += 1; if !g.world.net.holds() { break } assert!(n < 900) }
        assert!(g.world.finest(x, z));
        run(&mut g, 240);
        println!("held for {n} pictures; {:.2} m over the ground", over(&g));
        assert!(over(&g).abs() < 0.6);
    }
    // who is in a tunnel is where they ought to be, however far below the hill
    let mut tubes = 0;
    for (x, z) in [(2500.0, 1500.0), (900.0, 0.0), (1500.0, 1000.0), (0.0, -1000.0)] {
        g.world.place(x, z, 0.0);
        run(&mut g, 300);
        let s = g.world.site.as_ref().unwrap();
        let deep = s.decks.all.iter().filter_map(|d| { let u = d.under?; let r = d.rows.iter().min_by(|a, b| (a.s - (u[0] + u[1]) / 2.0).abs().total_cmp(&(b.s - (u[0] + u[1]) / 2.0).abs()))?; let p = r.across(d.off); (s.ground(p[0], p[1])? - r.y > 5.0).then_some(([p[0], r.y, p[1]], r.d)) }).next();
        let Some((at, d)) = deep else { continue };
        g.world.set_down(at, d[1].atan2(d[0]));
        run(&mut g, 300);
        let now = g.world.car_pose().0;
        println!("in a tunnel at {at:.1?}, five seconds later at {now:.1?}, the hill at {:.1?}", g.world.ground(now[0], now[2]));
        assert!((now[1] - at[1]).abs() < 1.5 && (now[0] - at[0]).hypot(now[2] - at[2]) < 5.0);
        tubes += 1;
    }
    assert!(tubes > 0, "no tunnel was looked at");
    g.world.place(2500.0, 1500.0, 0.0);
    run(&mut g, 600);
    // and one who is far below it is back on a road
    let at = g.world.here();
    g.world.set_down([at[0], at[1] - 30.0, at[2]], 0.0);
    run(&mut g, 200);
    let now = g.world.here();
    println!("30 m below at {at:.0?}, then at {now:.0?}, {:.2} m over the ground", over(&g));
    assert!(over(&g).abs() < 0.6 && (now[0] - at[0]).hypot(now[2] - at[2]) < 420.0);
}
#[test]
#[ignore = "needs data/sites/dc-beltway and a card, or VK_DRIVER_FILES with one of software"]
fn a_long_press_takes_the_player_there_with_what_they_are_in() {
    let (mut g, mut a, gpu, mut s) = open([-1322.0, -1604.0]);
    // frames until the key's long press is over and they have arrived, or were told that they cannot
    let mut hop = |g: &mut Game, to: [f64; 2]| {
        let mut turn = |g: &mut Game, a: &mut Atlas| { g.frame(DT); a.draw(&gpu, &mut s, &mut g.world, size(), DT, false); std::thread::sleep(Duration::from_millis(4)) };
        for _ in 0..5 { turn(g, &mut a) }
        a.see(&mut g.world, [to[0], to[1], 1.0]);
        for _ in 0..200 { turn(g, &mut a) }
        a.key(&mut g.world, "KeyX", false);
        for _ in 0..40 { turn(g, &mut a) }
        a.key_up("KeyX");
        for _ in 0..3000 { if !a.traveling() { break } turn(g, &mut a) }
        assert!(!a.traveling());
        let went = !a.open;
        if a.open { a.key(&mut g.world, "Escape", false); }
        for _ in 0..90 { turn(g, &mut a) }
        let at = g.world.here();
        println!("{} to {to:?}: {}; at {:.0} east, {:.0} north, {:.1} up, the ground {:?}", g.world.mode(), if went { "there" } else { "not" }, at[0], -at[2], at[1], g.world.ground(at[0], at[2]));
        (went, (at[0] - to[0]).hypot(-at[2] - to[1]), at)
    };
    let steady = |g: &Game| g.world.car.as_ref().is_some_and(|c| c.state.grounded >= 3 && c.state.speed.abs() < 1.0);
    // a street in Georgetown; and the middle of the Potomac on a bridge
    let (went, far, _) = hop(&mut g, [-2700.0, 200.0]);
    assert!(went && far < 260.0 && steady(&g));
    let (went, far, at) = hop(&mut g, [-1798.0, -2126.0]);
    assert!(went && far < 260.0 && steady(&g) && at[1] - g.world.ground(at[0], at[2]).unwrap() > 3.0, "{at:?}");
    // the world has no edge: far past the map there is ground as well, and they stand on it (which lies lower, as the earth is round)
    let t = Instant::now();
    let (went, far, at) = hop(&mut g, [90_000.0, 0.0]);
    println!("ninety kilometres in {:.1} s of the clock", t.elapsed().as_secs_f64());
    assert!(went && far < 260.0 && steady(&g) && (at[1] - g.world.ground(at[0], at[2]).unwrap()).abs() < 1.5, "{at:?}");
    // but where a game has shut it they are told no, and are where they were
    g.world.rules.bounds = Some([80_000.0, -10_000.0, 100_000.0, 10_000.0]);
    let (went, _, now) = hop(&mut g, [-2700.0, 200.0]);
    assert!(!went && (now[0] - at[0]).hypot(now[2] - at[2]) < 3.0);
    g.world.rules.bounds = None;
    // from the free camera, and on foot
    g.world.set_mode("walk-third", None).unwrap();
    g.world.fly = Some(piedmont::engine::fly::Fly::from([at[0], at[1] + 50.0, at[2]], at));
    let (went, far, at) = hop(&mut g, [900.0, -1500.0]);
    assert!(went && far < 40.0 && (at[1] - g.world.ground(at[0], at[2]).unwrap()).abs() < 1.5, "{at:?}");
}
