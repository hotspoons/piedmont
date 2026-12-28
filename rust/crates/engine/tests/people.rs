//! Everyday people on a real map.
use piedmont_engine::{Game, Start};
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
