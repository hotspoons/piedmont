//! The sea level that somebody sets: the land is flooded and drained by it, and at 0 all is as the map has it.
mod field;
use field::*;
#[test]
fn the_sea_rises_over_the_land_and_goes_again() {
    let mut f = Field::new(&[]);
    let g = f.ground([0.0, 0.0]);
    let wet = |f: &Field| { let s = f.g.world.site.as_ref().unwrap(); (s.sea, s.water(0.0, 0.0).map(|w| w.y)) };
    let was = wet(&f);
    assert_eq!(was, (false, None), "the ground is {g:.1} m high");
    let set = |f: &mut Field, v: f64| { f.g.world.tuned(&mut |t| if t.id() == "sea" { t.set("rise", v) }); for _ in 0..5 { f.turn() } };
    set(&mut f, g + 10.0);
    let (sea, y) = wet(&f);
    assert!(sea && y.is_some_and(|y| (y - g - 10.35).abs() < 0.01), "{y:?} over ground at {g:.1}");
    set(&mut f, g - 3.0);
    assert_eq!(wet(&f), (false, None));
    set(&mut f, 0.0);
    assert_eq!(wet(&f), was);
}
