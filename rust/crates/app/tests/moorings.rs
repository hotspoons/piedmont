//! The boats at the shores of every map there is, and that one of them can be got into.
use piedmont::engine::{moorings::{berths, Moorings}, points::Point, Game, Start};
use piedmont_os::Place;
const DT: f64 = 1.0 / 60.0;
#[test]
#[ignore = "needs maps in PIEDMONT_SITES"]
fn boats_lie_where_there_is_water() {
    let dir = std::env::var("PIEDMONT_SITES").unwrap_or("/workspace/piedmont/data/sites".into());
    let mut maps: Vec<_> = std::fs::read_dir(dir).unwrap().flatten().map(|d| d.path()).filter(|d| d.join("web/manifest.json").is_file()).collect();
    maps.sort();
    let mut with = 0;
    for m in maps {
        let name = m.file_name().unwrap().to_string_lossy().into_owned();
        // (kept as it was baked before there were tiles; every other map ought to have them, and one without fails here)
        if name == "dc-core-rd" && serde_json::from_slice::<serde_json::Value>(&std::fs::read(m.join("web/manifest.json")).unwrap()).unwrap()["layers"]["pyramid"]["dir"].is_null() { println!("{name}: NOT TRIED, baked before there were tiles"); continue }
        let (site, _) = piedmont_os::map(&Place::find(m.to_str().unwrap(), None).unwrap()).unwrap();
        let mut g = Game::new(Start::default(), Some(site)).unwrap();
        g.world.patient = true;
        g.ready(true).unwrap();
        // the first square with a shore from the player outwards
        let here = g.world.here();
        let (ci, cj) = ((here[0] / 110.0).floor() as i32, (here[2] / 110.0).floor() as i32);
        let s = g.world.site.as_ref().unwrap();
        let spot = (0..45i32).find_map(|r| (-r..=r).flat_map(|a| (-r..=r).map(move |b| (a, b))).filter(|(a, b)| a.abs().max(b.abs()) == r).find_map(|(a, b)| berths(ci + a, cj + b, s).first().copied()));
        let Some(spot) = spot else { println!("{name}: no shore within 5 km"); continue };
        g.world.go_to(&Point { mode: Some("walk".into()), at: [spot.at[0], -spot.at[1]], ..Point::default() }, None).unwrap();
        let mut slow = 0.0f64;
        for i in 0..2400 { let t = std::time::Instant::now(); g.frame(DT); if i > 60 { slow = slow.max(t.elapsed().as_secs_f64() * 1000.0) } }
        let boats: Vec<_> = g.world.left.iter().map(|l| (l.id().to_string(), l.stood.at)).collect();
        println!("{name}: {} boats, {:?}, the first ones {:?} east and north, the slowest picture {slow:.1} ms {:?}", boats.len(), boats.iter().fold(std::collections::BTreeMap::new(), |mut m, b| { *m.entry(&b.0).or_insert(0) += 1; m }), boats.iter().take(4).map(|b| (b.1[0].round(), -b.1[2].round())).collect::<Vec<_>>(), g.world.said);
        for (id, p) in &boats { assert!(g.world.site.as_ref().unwrap().water(p[0], p[2]).is_some(), "{name}: {id} at {p:?} is not on water") }
        if boats.is_empty() { continue }
        with += 1;
        g.world.get_mut::<Moorings>().unwrap().many = 0.0;
        g.frame(DT);
        assert!(g.world.left.is_empty(), "{name}");
    }
    assert!(with > 0);
}
