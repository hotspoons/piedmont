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
    let from = std::time::Instant::now();
    for i in 0..1500 { let mut b = [0.0; BLOCK]; s.block(3000.0, if i > 700 { 0.8 } else { 0.1 }, 48_000.0, &mut b).unwrap(); all.extend(b) }
    let loud = |v: &[f32]| (v.iter().map(|v| v * v).sum::<f32>() / v.len() as f32).sqrt();
    println!("{:.0} % of a core; {} then {}", from.elapsed().as_secs_f64() / 4.0 * 100.0, loud(&all[48_000..80_000]), loud(&all[120_000..]));
    // four strokes and four cylinders: it fires a hundred times a second at 3000 turns a minute, and that is in the sound
    let x = &all[120_000..168_000];
    let at = |hz: f64| { let (mut a, mut b) = (0.0, 0.0); for (i, v) in x.iter().enumerate() { let w = i as f64 / 48_000.0 * hz * std::f64::consts::TAU; a += f64::from(*v) * w.cos(); b += f64::from(*v) * w.sin() } a.hypot(b) };
    assert!(loud(x) > 0.01 && at(100.0) > 5.0 * at(113.0), "{} {} {}", loud(x), at(100.0), at(113.0));
    assert!(s.load(&Source::Named("engines/none.mr".into())).is_err());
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
