//! The water level that somebody sets: off, the map keeps its own water; on, the water stands at that height and floods the land under it.
mod field;
use field::*;
use piedmont_tune::Tuned;
#[test]
fn the_sea_rises_over_the_land_and_goes_again() {
    let mut f = Field::new(&[]);
    let g = f.ground([0.0, 0.0]);
    let wet = |f: &Field| { let s = f.g.world.site.as_ref().unwrap(); (s.sea, s.water(0.0, 0.0).map(|w| w.y)) };
    let was = wet(&f);
    assert_eq!(was, (false, None), "the ground is {g:.1} m high");
    let tide = |f: &Field| { let t = &f.g.world.site.as_ref().unwrap().tide; (t.span(&t.rows()[1]), t.level, t.on) };
    let (span, level, on) = tide(&f);
    assert_eq!(on, 0.0, "the level is off until somebody turns it on");
    assert!(span[0] <= g + 0.05 && g <= span[1] + 0.05, "the slider {span:?} does not cover ground at {g:.2}");
    assert!((level - span[0]).abs() < 0.01, "it starts at the lowest ground, {level} not {}", span[0]);
    let set = |f: &mut Field, key: &str, v: f64| { f.g.world.tuned(&mut |t| if t.id() == "sea" { t.set(key, v) }); for _ in 0..5 { f.turn() } };
    // (a height set while it is off changes nothing)
    set(&mut f, "level", span[1]);
    assert_eq!(wet(&f), was);
    set(&mut f, "on", 1.0);
    let (sea, y) = wet(&f);
    assert!(sea && y.is_some_and(|y| y > g), "{y:?} over ground at {g:.1}");
    // (and again with the car standing still: the sea is looked for again when the level changes, not only when somebody drives)
    set(&mut f, "on", 0.0);
    let at = f.g.world.here();
    set(&mut f, "level", span[1]);
    set(&mut f, "on", 1.0);
    for _ in 0..8 { f.turn() }
    let now = f.g.world.here();
    assert!((now[0] - at[0]).hypot(now[2] - at[2]) < 1.0, "the car moved");
    let (sea, y) = wet(&f);
    assert!(sea && y.is_some_and(|y| y > g), "standing still, {y:?} over ground at {g:.1}");
    set(&mut f, "on", 0.0);
    assert_eq!(wet(&f), was);
}
