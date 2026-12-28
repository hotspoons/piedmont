//! The ground of a real map, for whoever has one: `cargo test -p piedmont-engine --test ground -- --ignored`
use piedmont_engine::site::Site;
use std::path::Path;

#[test]
#[ignore = "needs a baked map: data/sites/crofton-md, or PIEDMONT_MAP"]
fn the_ground_has_no_cracks_in_it() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
    let mut s = Site::open(Path::new(&map)).unwrap();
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
