//! Rock on the slopes of a real map (outcrops.rs): in a gorge there is some, and on what people made there is none.
use piedmont_engine::{outcrops::{Slopes, Stone}, site::Site};
use std::path::Path;

fn here(s: &mut Site, x: f64, z: f64, r: f64) -> Vec<Stone> {
    s.settle(x, z);
    let mut out = vec![];
    for t in s.tiles.values().filter(|t| t.fine) {
        let Some(mut q) = Slopes::of(t, s.around(), &s.regions) else { continue };
        for k in q.rows() { q.row(k) }
        out.extend(q.done().into_iter().filter(|p| (p.at[0] - x).hypot(p.at[1] - z) < r));
    }
    out
}
#[test]
#[ignore = "needs maps in PIEDMONT_SITES: dc-beltway and patapsco-river-md"]
fn a_gorge_has_rock_and_a_car_parks_wall_has_none() {
    let dir = std::env::var("PIEDMONT_SITES").unwrap_or("/workspace/piedmont/data/sites".into());
    let mut few = vec![];
    // (east and north of the map's middle, how far round, and whether there is to be any)
    for (map, places) in [
        ("dc-beltway", &[(-5595.9, 305.0, 250.0, true), (-6977.4, 2259.5, 250.0, true), (-10212.3, -4512.0, 60.0, false), (-10259.5, -4560.4, 60.0, false), (-13107.1, -4239.2, 40.0, false)][..]),
        ("patapsco-river-md", &[(2658.5, 1639.6, 200.0, true), (-580.7, 3544.9, 200.0, true)][..]),
    ] {
        let mut s = piedmont_os::site(&Path::new(&dir).join(map)).unwrap();
        for &(x, y, r, some) in places {
            let all = here(&mut s, x, -y, r);
            let made = all.iter().filter(|p| s.around().interchange(p.at[0], p.at[1]) || s.around().parked(p.at[0], p.at[1])).count();
            println!("{map} {x} {y}: {} stones within {r} m, {made} of them on what was made; {:?}", all.len(), s.regions.shown());
            // (where most of them are, seen from below, for a picture: `--look`)
            let most = all.iter().map(|p| (all.iter().filter(|q| (q.at[0] - p.at[0]).hypot(q.at[1] - p.at[1]) < 14.0).count(), p.at)).max_by_key(|m| m.0);
            if let Some((n, [x, z])) = most.filter(|_| some) {
                let h = |dx: f64, dz: f64| s.ground(x + dx, z + dz).unwrap_or(0.0);
                let up = [h(8.0, 0.0) - h(-8.0, 0.0), h(0.0, 8.0) - h(0.0, -8.0)];
                let l = up[0].hypot(up[1]).max(1e-9);
                let up = up.map(|v| v / l);
                println!("VIEW {map} {:.1},{:.1},+3,{:.0},14,65 ({n} stones)", x - up[0] * 24.0, -(z - up[1] * 24.0), up[0].atan2(-up[1]).to_degrees().rem_euclid(360.0));
            }
            if made > 0 || some && all.len() < 60 || !some && !all.is_empty() { few.push((map, x, y, all.len(), made)) }
        }
    }
    assert!(few.is_empty(), "{few:?}");
}
