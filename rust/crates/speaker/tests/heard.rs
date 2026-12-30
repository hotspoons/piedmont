//! The clips are read as they are, and the simulator makes a sound. (The simulator is no part of this repository: where
//! `npm install` has not put it, that test has nothing to say.)
use piedmont_mixer::BLOCK;
use piedmont_sound::{bank::Bank, Source};
use piedmont_speaker::{read, Simulator};
use std::path::PathBuf;

fn root() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..") }
#[test]
fn every_clip_is_read() {
    let dir = root().join("apps/game/public/sounds");
    let b = Bank::read(&std::fs::read_to_string(dir.join("bank.json")).unwrap()).unwrap();
    let mut n = 0;
    for c in b.files() {
        let s = read(&dir, c).unwrap();
        let long = (s.all.len() / s.channels) as f64 / f64::from(s.rate);
        assert!((long - c.s).abs() < 0.06, "{}: {long} s and not {}", c.file, c.s);
        assert!(s.all.iter().all(|v| v.is_finite()) && s.all.iter().any(|v| v.abs() > 1e-3), "{}", c.file);
        n += 1;
    }
    assert!(n > 500);
}
#[test]
fn an_engine_turns() {
    let Ok(wasm) = std::fs::read(root().join("node_modules/@apex/enginesim/wasm/enginesim.wasm")) else { eprintln!("no simulator here"); return };
    let mut s = Simulator::new(&wasm, 48_000).unwrap();
    println!("{}", s.load(&Source::Named("engines/atg-video-1/06_subaru_ej25.mr".into())).unwrap());
    let mut all = vec![];
    let (from, mut pulls) = (std::time::Instant::now(), vec![]);
    for i in 0..1500 { if i == 700 || i == 1499 { pulls.push(s.pull()) } let mut b = [0.0; BLOCK]; s.block(3000.0, if i > 700 { 0.8 } else { 0.1 }, 48_000.0, &mut b).unwrap(); all.extend(b) }
    let loud = |v: &[f32]| (v.iter().map(|v| v * v).sum::<f32>() / v.len() as f32).sqrt();
    println!("{:.0} % of a core; {} then {}", from.elapsed().as_secs_f64() / 4.0 * 100.0, loud(&all[48_000..80_000]), loud(&all[120_000..]));
    // it breathes in with its throttle shut, and pulls with it open: turned the wrong way round it does neither
    assert!(pulls[0][1] < 80_000.0 && pulls[1][0] > 50.0, "{pulls:?}");
    // four strokes and four cylinders: it fires a hundred times a second at 3000 turns a minute, and that is in the sound
    let x = &all[120_000..168_000];
    let at = |hz: f64| { let (mut a, mut b) = (0.0, 0.0); for (i, v) in x.iter().enumerate() { let w = i as f64 / 48_000.0 * hz * std::f64::consts::TAU; a += f64::from(*v) * w.cos(); b += f64::from(*v) * w.sin() } a.hypot(b) };
    assert!(loud(x) > 0.01 && at(100.0) > 5.0 * at(113.0), "{} {} {}", loud(x), at(100.0), at(113.0));
    assert!(s.load(&Source::Named("engines/none.mr".into())).is_err());
}
/// Every engine there is, the simulator's own and those written from a recipe, one after another as a player changes
/// vehicles: it goes round the right way, so it breathes in with the throttle shut and pulls with it open.
/// (At a speed each of them pulls at: a mower's engine has little breath at 3000 turns, and a road bike's, with a throttle
/// that is wide for it, hardly any vacuum when it idles.)
#[test]
fn every_engine_runs_forwards() {
    let from = root().join("node_modules/@apex/enginesim/wasm");
    let Ok(wasm) = std::fs::read(from.join("enginesim.wasm")) else { eprintln!("no simulator here"); return };
    let own: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(from.join("engines.json")).unwrap()).unwrap();
    let own = own.as_array().or(own["engines"].as_array()).unwrap().iter().map(|e| (e["path"].as_str().unwrap().to_string(), 1500.0, Source::Named(e["path"].as_str().unwrap().into())));
    let l = piedmont_engine::vehicles::Library::default();
    let made = l.ids().filter_map(|i| { let r = piedmont_sound::recipe::Recipe::read(&l.resolve(i).ok()?["sounds"]["recipe"])?; Some((i.to_string(), (r.idle + r.redline) / 2.0, Source::Script(r.script().unwrap()))) });
    let (mut s, mut n, mut bad) = (Simulator::new(&wasm, 48_000).unwrap(), 0, vec![]);
    for (name, rpm, e) in own.chain(made.collect::<Vec<_>>()) {
        s.load(&e).unwrap();
        let mut b = [0.0; BLOCK];
        // (an engine of one or two cylinders pulls and is dragged by turns: what counts is the mean of many turns)
        let mut mean = |pedal: f64, of: usize| { let mut sum = 0.0; for i in 0..500 { s.block(rpm, pedal, 48_000.0, &mut b).unwrap(); if i >= 200 { sum += s.pull()[of] / 300.0 } } sum };
        let (shut, pulls) = (mean(0.0, 1), mean(1.0, 0));
        println!("{name}: {:.0} kPa, {pulls:.0} N m", shut / 1000.0);
        if !s.right || shut > 101_300.0 || pulls <= 0.0 { bad.push(name) }
        n += 1;
    }
    assert!(n > 25 && bad.is_empty(), "{n} engines, backwards: {bad:?}");
}
/// Through ALSA, with its own threads and in real time. A computer without a sound card can write to a file instead:
///   pcm.!default { type plug slave { pcm { type file slave.pcm { type null } file "/tmp/heard.raw" format "raw" } format S16_LE rate 48000 channels 2 } }
/// in a file that $ALSA_CONFIG_PATH names. (That one takes sound as fast as it is made, so the engine comes too late for it.)
#[test]
#[ignore = "wants a sound device, and crofton-md in $PIEDMONT_DATA"]
fn through_the_device() {
    use piedmont_engine::{Game, Start};
    let p = piedmont_os::Place::find("crofton-md", std::env::var("PIEDMONT_DATA").ok().as_deref()).unwrap();
    let mut g = Game::new(Start::default(), Some(piedmont_os::map(&p).unwrap().0)).unwrap();
    g.ready(true).unwrap();
    let mut s = piedmont_speaker::Speaker::open(&root().join("apps/game/public/sounds")).unwrap();
    for i in 0..360 {
        if i == 30 { g.world.input.press("KeyW") }
        if i == 200 { g.world.input.press("KeyF") }
        g.frame(1.0 / 60.0);
        s.tick(&mut g.world, 1.0 / 60.0, &piedmont_sound::Sky { sun: 40.0, hour: 13.0, day: 200.0 }, false);
        std::thread::sleep(std::time::Duration::from_millis(16));
    }
    println!("{} {:?} {}", s.say(), s.engine(), s.ears.state());
    assert!(matches!(s.engine(), Some(Ok(_))) && s.ears.sfx.bad == 0 && s.ears.sfx.played > 0);
}
/// Whatever breaks is heard as what it is made of.
#[test]
fn what_breaks_sounds_as_what_it_is() {
    use piedmont_engine::{stand::{Made, Post}, Game};
    use piedmont_sound::Sky;
    let sky = Sky { sun: 40.0, hour: 12.0, day: 180.0 };
    let dir = root().join("apps/game/public/sounds");
    let bank: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join("bank.json")).unwrap()).unwrap();
    for (made, slot) in [(Made::Wood, "break.wood"), (Made::Metal, "break.metal"), (Made::Stone, "break.stone"), (Made::Glass, "break.glass")] {
        let (mut tape, mut g) = (piedmont_speaker::Tape::new(&dir).unwrap(), Game::bare());
        let at = g.world.camera.eye;
        let post = Post::new([at[0] + 4.0, at[2]], at[1] - 1.0, 0.1, 2.0).breaks(60.0, 80.0).of(made);
        g.world.plant(&post);
        let who = *g.world.solid.who.iter().find(|w| w.1.0.at == post.at).unwrap().0;
        assert!(g.world.knock(who, 1e9, [3.0, 0.0, 0.0]).is_some());
        tape.ears.tick(&mut g.world, 1.0 / 60.0, &sky, false);
        let own = bank["slots"][slot].to_string();
        assert!(tape.ears.sfx.asks.iter().any(|a| own.contains(&*a.1.file)), "{slot}: {:?}", tape.ears.sfx.asks);
        let was = tape.ears.sfx.played;
        tape.tick(&mut g.world, 1.0 / 60.0, &sky);
        assert!(tape.ears.sfx.played > was && g.world.solid.wreck.unheard.is_empty());
    }
}
/// Whatever one can be in, under power for some seconds: how loud it is, and how loud with the sprint key held.
#[test]
fn everything_is_heard_under_power() {
    use piedmont_engine::{modes::place::From, physics::{Layer, Physics}, rapier3d::prelude::ColliderBuilder, Game};
    let sky = piedmont_sound::Sky { sun: 40.0, hour: 12.0, day: 180.0 };
    let dir = root().join("apps/game/public/sounds");
    let ids: Vec<String> = piedmont_engine::vehicles::Library::default().ids().map(String::from).collect();
    for id in &ids {
        let mut g = Game::bare();
        g.world.physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::cuboid(4000.0, 0.1, 4000.0), Layer::Terrain, false));
        let flies = matches!(g.world.library.row(id).map(|r| r.motion.clone()), Ok(piedmont_engine::modes::row::Motion::Air(_)));
        let at = [0.0, if flies { 300.0 } else { 0.3 }, 0.0];
        if let Err(e) = g.world.set_mode(id, Some(From { at, yaw: 0.0, vel: [0.0; 3], exact: true })) { println!("{id:24} {e}"); continue }
        let mut tape = piedmont_speaker::Tape::new(&dir).unwrap();
        let mut run = |g: &mut Game, s: f64| for _ in 0..(s * 60.0) as usize { g.frame(1.0 / 60.0); tape.tick(&mut g.world, 1.0 / 60.0, &sky) };
        g.world.input.press("KeyW");
        run(&mut g, 4.0);
        g.world.input.press("ShiftLeft");
        run(&mut g, 0.0);
        let _ = &mut run;
        let a = tape.loud(1.0);
        for _ in 0..180 { g.frame(1.0 / 60.0); tape.tick(&mut g.world, 1.0 / 60.0, &sky) }
        let what = g.world.rider.as_ref().map(|r| format!("{:.0} m/s lever {:.2} lit {}", r.state.speed, r.state.lever, r.state.lit)).unwrap_or_default();
        println!("{id:24} {a:.4} then {:.4} {what} engine {:?} {:?}", tape.loud(1.0), tape.engine, tape.ears.sfx.heard().iter().take(4).collect::<Vec<_>>());
    }
}
