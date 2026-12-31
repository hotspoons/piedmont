//! A jet as it is heard from where the camera follows it, from its seat, and from the ground as it passes: through the engine, the
//! ears and the native mixer (which is the page's: tests/vehicles.rs). `PIEDMONT_SOUNDS`: a folder for the recordings.
use piedmont_engine::{modes::place::From, Game};
use piedmont_sound::{sfx::Volumes, Sky};
use piedmont_speaker::Tape;
use std::path::{Path, PathBuf};

const SKY: Sky = Sky { sun: 40.0, hour: 12.0, day: 180.0 };
const DT: f64 = 1.0 / 60.0;

fn jet(at: [f64; 3], v: f64) -> (Game, Tape) {
    let mut g = Game::bare();
    g.world.set_mode("jet", Some(From { at, yaw: std::f64::consts::FRAC_PI_2, vel: [v, 0.0, 0.0], exact: false })).unwrap();
    let mut t = Tape::new(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../apps/game/public/sounds")).unwrap();
    // (measured as it is mixed, before the curve that makes all of it evenly loud)
    t.ears.sfx.volumes(Volumes { range: 0, ..Volumes::default() });
    (g, t)
}
fn keep(t: &Tape, name: &str) { if let Ok(d) = std::env::var("PIEDMONT_SOUNDS") { println!("{name}: {}", t.write(&Path::new(&d).join(format!("{name}.wav"))).unwrap()) } }
fn db(v: f64) -> f64 { 20.0 * v.max(1e-9).log10() }

#[test]
fn a_seat_is_quieter_than_without_and_the_burner_is_heard_in_both() {
    let of = |inside: bool, keys: &[&str]| {
        let (mut g, mut t) = jet([0.0, 500.0, 0.0], 170.0);
        if inside { g.world.input.press("KeyC"); g.frame(DT); g.world.input.release("KeyC") }
        for k in keys { g.world.input.press(k) }
        for _ in 0..8 * 60 { g.frame(DT); t.tick(&mut g.world, DT, &SKY) }
        assert_eq!(g.world.first(), inside);
        keep(&t, &format!("{}-{}", if inside { "inside" } else { "outside" }, ["idle", "dry", "burner"][if keys[0] == "KeyS" { 0 } else { keys.len() }]));
        db(t.loud(3.0))
    };
    let all = [false, true].map(|i| [&["KeyS"][..], &["KeyW"], &["KeyW", "ShiftLeft"]].map(|k| of(i, k)));
    println!("idle, dry, burner: outside {:.1?} dB, inside {:.1?} dB", all[0], all[1]);
    let [out, within] = all;
    assert!((5.5..8.0).contains(&(out[2] - out[1])) && within[2] > within[1] + 3.0 && out[1] > out[0] + 3.0);
    for i in 1..3 { assert!((6.0..=10.5).contains(&(out[i] - within[i])), "{out:?} {within:?}") }
}

/// It comes from 2400 m off (what it makes there needs 7 s to get here, and until then there is nothing of it), 150 m up (`place` puts it
/// 220 m over what is asked), and goes by 100 m to the side of whoever stands there. Every tenth of a second: when, how loud, how far off
fn pass(lit: bool, s: u32, name: &str) -> ([f64; 2], Vec<[f64; 3]>) {
    let (mut g, mut t) = jet([-2400.0, -70.0, 0.0], 170.0);
    g.world.input.press("KeyW");
    if lit { g.world.input.press("ShiftLeft") }
    let ear = [0.0, 1.7, 100.0];
    let (mut nearest, mut each) = ([f64::INFINITY, 0.0], vec![]);
    for i in 1..=s * 60 {
        g.frame(DT);
        // (only the ears are down there: the camera is given back, for whoever flies steers by it)
        let was = (g.world.camera.eye, g.world.camera.at, g.world.camera.up);
        (g.world.camera.eye, g.world.camera.at, g.world.camera.up) = (ear, [0.0, 30.0, 0.0], [0.0, 1.0, 0.0]);
        t.tick(&mut g.world, DT, &SKY);
        (g.world.camera.eye, g.world.camera.at, g.world.camera.up) = was;
        let at = g.world.rider.as_ref().unwrap().state.at;
        let d = (0..3).map(|k| (at[k] - ear[k]).powi(2)).sum::<f64>().sqrt();
        if d < nearest[0] { nearest = [d, f64::from(i) * DT] }
        if i % 6 == 0 { each.push([f64::from(i) * DT - 0.05, db(t.loud(0.1)), d]) }
    }
    keep(&t, name);
    for e in each.iter().step_by(5) { println!("{:5.2} s  {:6.1} dB  {:5.0} m", e[0], e[1], e[2]) }
    let most = loudest(&each);
    println!("{name}: nearest at {:.2} s, {:.0} m; loudest at {:.2} s, {:.1} dB", nearest[1], nearest[0], most[0], most[1]);
    (nearest, each)
}
fn loudest(each: &[[f64; 3]]) -> [f64; 3] { *each.iter().max_by(|a, b| a[1].total_cmp(&b[1])).unwrap() }
/// how loud it was when it was so far off, coming or gone by
fn at(each: &[[f64; 3]], nearest: f64, d: f64, gone: bool) -> f64 { each.iter().filter(|e| (e[0] > nearest) == gone).min_by(|a, b| (a[2] - d).abs().total_cmp(&(b[2] - d).abs())).unwrap()[1] }

#[test]
fn one_that_passes_is_heard_after_it_has_gone_by() {
    let (nearest, each) = pass(false, 20, "passing");
    let late = loudest(&each)[0] - nearest[1];
    assert!((0.2..2.0).contains(&late), "{late}");
    // as far off, it is louder going than coming
    let [coming, going] = [false, true].map(|gone| at(&each, nearest[1], 600.0, gone));
    println!("600 m off: {coming:.1} dB coming, {going:.1} dB going");
    assert!((7.0..13.0).contains(&(going - coming)));
}

#[test]
fn with_its_burner_lit_one_looks_up_and_hears_it_long_after() {
    let (nearest, each) = pass(true, 26, "passing-burner");
    let most = loudest(&each);
    assert!(most[0] > nearest[1] && (-37.0..-33.0).contains(&most[1]), "{most:?}");
    let far = [1000.0, 2000.0, 3000.0, 4000.0].map(|d| at(&each, nearest[1], d, true));
    println!("gone by, 1 to 4 km off: {far:.1?} dB");
    assert!(far[2] > -60.0 && far[0] > far[2]);
}
