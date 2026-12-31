//! The ground of a real map, for whoever has one: `cargo test -p piedmont-engine --test ground -- --ignored`
use std::path::Path;

#[test]
#[ignore = "needs a baked map: data/sites/crofton-md, or PIEDMONT_MAP"]
fn the_ground_has_no_cracks_in_it() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
    let mut s = piedmont_os::site(Path::new(&map)).unwrap();
    s.settle(600.0, -380.0);
    let (mut last, mut worst) = (None::<f64>, 0f64);
    for row in 0..60 {
        last = None;
        for i in 0..60_000 {
            let (x, z) = (450.0 + f64::from(i) * 0.005, -530.0 + f64::from(row) * 5.0);
            let y = s.ground(x, z).unwrap_or_else(|| panic!("no ground at {x}, {z}"));
            if let Some(l) = last { worst = worst.max((y - l).abs()) }
            last = Some(y);
        }
    }
    assert!(worst < 0.25, "a step of {worst} m in 5 mm (ended at {last:?})");
}
/// With too little room the farthest ground goes, what is near stays, and nothing at the edge comes and goes.
#[test]
#[ignore = "reads a baked map"]
fn a_small_budget_is_kept_to() {
    use piedmont_engine::site::{Budget, FAR, MB};
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
    let mut s = piedmont_os::site(Path::new(&map)).unwrap();
    s.settle(0.0, 0.0);
    let (all, whole) = (s.tiles.len(), s.held());
    assert_eq!(s.reach, FAR);
    s.allow(Budget { here: whole / 5 * 4, card: u64::MAX / 4 });
    s.settle(0.0, 0.0);
    assert!(s.held() <= whole / 5 * 4 && s.tiles.len() < all && s.reach < FAR && s.near(0.0, 0.0), "{} of {whole} in {} of {all} tiles, to {} m", s.held(), s.tiles.len(), s.reach);
    let changes = s.changes;
    for _ in 0..50 { s.settle(0.0, 0.0) }
    assert_eq!(s.changes, changes);
    // all of nothing: what is near is still there
    s.allow(Budget { here: MB, card: MB });
    s.settle(0.0, 0.0);
    assert!(s.near(0.0, 0.0) && s.ground(400.0, 400.0).is_some());
    s.allow(Budget { here: whole * 2, card: u64::MAX / 4 });
    s.settle(0.0, 0.0);
    assert_eq!((s.tiles.len(), s.reach), (all, FAR));
}
