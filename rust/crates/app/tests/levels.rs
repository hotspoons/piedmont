//! A level by rule on every map there is, and the cars its zone puts on the roads.
use piedmont::engine::{level, Game, Start};
use piedmont_os::Place;
const DT: f64 = 1.0 / 60.0;
#[test]
#[ignore = "needs maps in PIEDMONT_SITES"]
fn every_map_has_an_evening() {
    let dir = std::env::var("PIEDMONT_SITES").unwrap_or("/workspace/piedmont/data/sites".into());
    let mut maps: Vec<_> = std::fs::read_dir(dir).unwrap().flatten().map(|d| d.path()).filter(|d| d.join("web/manifest.json").is_file()).collect();
    maps.sort();
    assert!(!maps.is_empty());
    let mut none = vec![];
    for m in maps {
        let name = m.file_name().unwrap().to_string_lossy().into_owned();
        let (site, _) = piedmont_os::map(&Place::find(m.to_str().unwrap(), None).unwrap()).unwrap();
        let mut g = Game::new(Start::default(), Some(site)).unwrap();
        g.world.patient = true;
        g.ready(true).unwrap();
        g.frame(DT);
        let (here, large) = (g.world.here(), g.world.site.as_ref().unwrap().pieces());
        let Some(l) = level::evening(&g.world.site.as_ref().unwrap().plan, [here[0], -here[2]], 1500.0) else {
            let s = g.world.site.as_ref().unwrap();
            let r = &s.plan.roads;
            let mut ranks = std::collections::BTreeMap::new();
            for x in r.iter() { *ranks.entry(format!("{:.1}{}", x.rank, if x.name.is_empty() { "-" } else { "" })).or_insert(0) += 1 }
            println!("{name}: none; pieces {}, {} roads, bbox {:?}, at {here:?}, {ranks:?}", s.pieces(), r.len(), s.bbox); none.push(name); continue };
        let d = g.world.open_level(&l);
        assert!(d.ok && d.skipped.is_empty(), "{name}: {d:?}");
        let mut slow = 0.0f64;
        for i in 0..900 { let t = std::time::Instant::now(); g.frame(DT); if i > 5 { slow = slow.max(t.elapsed().as_secs_f64() * 1000.0) } }
        let w = &g.world;
        let z = w.zones().unwrap();
        let cars: Vec<_> = w.traffic.as_ref().unwrap().t.d.cars.iter().filter(|c| !c.out).collect();
        let jam = cars.iter().filter(|c| z.density([c.x, c.y]) > 0.5).count();
        let up = piedmont::engine::car::turn(w.car_pose().1, [0.0, 1.0, 0.0])[1];
        println!("{name}: {} to {}, {}; {} cars, {jam} of them in the jam, {:.1} m/s, the slowest picture {slow:.0} ms{} {:?}", l["points"]["points"][0]["name"], l["points"]["points"][1]["name"], l["zones"]["zones"][0]["name"], cars.len(), cars.iter().map(|c| c.v).sum::<f64>() / cars.len().max(1) as f64, if large { ", a large map" } else { "" }, w.said);
        // on its wheels where the level begins
        let (p, at) = (w.here(), &l["points"]["points"][0]["at"]);
        assert!(up > 0.9 && (p[0] - at[0].as_f64().unwrap()).hypot(p[2] + at[1].as_f64().unwrap()) < 8.0, "{name}: {p:?} {at} {up}");
        assert!(!cars.is_empty(), "{name}");
    }
    assert!(none.len() < 4, "{none:?}");
}
