//! The air traffic from the ground: late by its distance, few voices however many fly, and nothing when it is off.
//! `PIEDMONT_SOUNDS`: a folder for the recordings.
use piedmont_engine::{flights::{kinds::Kinds, Shown}, Game};
use piedmont_sound::{overhead::OVER, sfx::Volumes, Sky};
use piedmont_speaker::Tape;
use std::path::{Path, PathBuf};

const SKY: Sky = Sky { sun: 40.0, hour: 12.0, day: 180.0 };
const DT: f64 = 1.0 / 60.0;
fn one(id: &str, kind: &str, at: [f64; 3], vel: [f64; 3]) -> Shown {
    let kind = Kinds::built_in().get(kind).unwrap().clone();
    Shown { id: id.into(), kind, at, vel, nose: [1.0, 0.0, 0.0], back: [0.0, 1.0, 0.0], speed: vel[0].abs(), climb: 0.0, above: at[1], ground: false, bank: 0.0, pitch: 0.0, gear: 0.0, flaps: 0.0, show: 1.0, ailerons: 0.0, elevator: 0.0, harm: 0.0, age: 0.0 }
}
fn quiet() -> (Game, Tape) {
    let g = Game::bare();
    let mut t = Tape::new(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../apps/game/public/sounds")).unwrap();
    t.ears.sfx.volumes(Volumes { range: 0, ..Volumes::default() });
    (g, t)
}
/// what of it is heard now
fn over(t: &Tape) -> Vec<(&'static str, f64)> { t.ears.sfx.heard().into_iter().filter(|h| OVER.iter().any(|o| o.0 == h.0)).collect() }

#[test]
fn one_goes_over_and_its_sound_comes_after_it() {
    for (kind, v, up) in [("a320", 110.0, 900.0), ("c172", 50.0, 400.0), ("h60", 60.0, 300.0)] {
        let (mut g, mut t) = quiet();
        // it is over the ears 40 s after the beginning
        let mut each = vec![];
        for i in 0..80 * 60 {
            let s = f64::from(i) * DT;
            g.world.camera.eye = [0.0, 1.7, 0.0];
            g.world.camera.at = [10.0, 1.7, 0.0];
            g.world.flights.shown = [("x".to_string(), one("x", kind, [(s - 40.0) * v, up, 0.0], [v, 0.0, 0.0]))].into();
            t.tick(&mut g.world, DT, &SKY);
            each.push((s, over(&t).first().map_or(0.0, |h| h.1), t.loud(0.2)));
        }
        if let Ok(d) = std::env::var("PIEDMONT_SOUNDS") { println!("{}", t.write(&Path::new(&d).join(format!("over-{kind}.wav"))).unwrap()) }
        let most = each.iter().max_by(|a, b| a.1.total_cmp(&b.1)).unwrap();
        // (when it is loudest its sound comes from right above, which left there `up` / 343 s ago)
        let first = each.iter().find(|e| e.1 > most.1 * 0.98).unwrap().0;
        let last = each.iter().rev().find(|e| e.1 > most.1 * 0.98).unwrap().0;
        let late = (first + last) / 2.0 - 40.0;
        println!("{kind}: loudest {late:.2} s after it is overhead, and its way takes {:.2} s; {:.4} at the ear, {:.1} dB", up / 343.0, most.1, 20.0 * each.iter().map(|e| e.2).fold(0.0, f64::max).log10());
        assert!((late - up / 343.0).abs() < 1.0, "{kind}: {late}");
        assert!(each[0].1 < most.1 * 0.7)
    }
}
#[test]
fn many_are_three_and_none_are_nothing() {
    let (mut g, mut t) = quiet();
    let kinds = ["a320", "c172", "h60", "b77w", "p28a"];
    let from = std::time::Instant::now();
    let mut worst = 0;
    for i in 0..20 * 60 {
        let s = f64::from(i) * DT;
        g.world.camera.eye = [0.0, 1.7, 0.0];
        g.world.flights.shown = (0..50).map(|n| { let (x, id) = (f64::from(n), format!("f{n}")); (id.clone(), one(&id, kinds[n as usize % 5], [(s - 10.0) * 60.0 + x * 40.0 - 1000.0, 300.0 + x * 10.0, x * 20.0 - 500.0], [60.0, 0.0, 0.0])) }).collect();
        t.tick(&mut g.world, DT, &SKY);
        worst = worst.max(over(&t).len());
    }
    println!("50 of them: at most {worst} heard, {:.1} s for 20 s of sound", from.elapsed().as_secs_f64());
    assert!((1..=3).contains(&worst), "{worst}");
    g.world.flights.shown.clear();
    for _ in 0..12 * 60 { t.tick(&mut g.world, DT, &SKY); }
    assert!(over(&t).is_empty());
    // and where there never was any, not even a loop is made
    let (mut g, mut t) = quiet();
    for _ in 0..60 { t.tick(&mut g.world, DT, &SKY); }
    assert!(over(&t).is_empty());
}
