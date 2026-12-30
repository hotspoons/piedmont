//! Whoever was struck stays on the ground: while the player is there, and when he goes, however he goes. Counted as they go
//! under, before `parked.rs` lays them back. (They were put to sleep one by one, and fell while their neighbours were awake.)
mod field;
use field::*;
use piedmont_engine::World;
use std::collections::{BTreeMap, HashSet};

/// Who has the middle under the ground now and had not before: is it known as loose, has the player's ground this place, m from
/// a border of the squares that are laid under what was thrown far, m from the player.
struct Gone { loose: bool, solid: bool, edge: f64, far: f64, down: f64 }
fn under(w: &World, seen: &mut HashSet<String>) -> Vec<Gone> {
    let site = w.site.as_ref().unwrap();
    let loose: HashSet<_> = w.standing.loose.values().filter_map(|l| l.body()).collect();
    let at = w.here();
    w.physics.bodies.iter().filter(|(_, b)| b.is_dynamic() && (b.mass() - 1500.0).abs() < 1.0).filter_map(|(h, b)| {
        let p = b.translation();
        let (x, y, z) = (f64::from(p.x), f64::from(p.y), f64::from(p.z));
        let g = site.level(x, z, y + 2.0)?;
        (y < g - 0.1 && seen.insert(format!("{h:?}"))).then(|| Gone { loose: loose.contains(&h), solid: w.terrain.has(x, z), edge: [x, z].map(|v| { let o = v.rem_euclid(32.0); o.min(32.0 - o) }).into_iter().fold(99.0, f64::min), far: (x - at[0]).hypot(z - at[2]), down: f64::from(b.linvel().y) })
    }).collect()
}
fn say(all: &[Gone]) -> String {
    let mut n: BTreeMap<_, (usize, usize)> = BTreeMap::new();
    for g in all { let e = n.entry((if g.loose { "known as loose" } else { "still counted as parked" }, if g.solid { "on the player's ground" } else { "beyond it" })).or_default(); e.0 += 1; e.1 += usize::from(g.edge < 2.4) }
    let mean = |f: fn(&Gone) -> f64| all.iter().map(f).sum::<f64>() / all.len().max(1) as f64;
    format!("{} went under: {n:?} (all, and of those within 2.4 m of a border); {:.0} m off, {:.1} m/s", all.len(), mean(|g| g.far), mean(|g| g.down))
}
/// `fast`: m/s, or at once; `after`: s after the last missile
fn leave(fast: Option<f64>, after: f64) -> Vec<Gone> {
    let all: Vec<_> = (0..560).map(|i| (Car, [f64::from(i % 14) * 6.0 - 40.0, -40.0 - f64::from(i / 14) * 4.0])).collect();
    let mut f = Field::new(&all);
    let own = f.g.world.barrels(true)[0].own;
    let (mut seen, mut here) = (HashSet::new(), vec![]);
    let y = f.ground([0.0, -40.0]);
    for i in 0..20 { for k in 0..8 {
        f.g.world.launch([f64::from(k) * 12.0 - 40.0, y + 40.0, -40.0 - f64::from(i) * 8.0], [0.0, -1.0, 0.0], 0.0, 200.0, own);
        for _ in 0..14 { f.turn(); here.extend(under(&f.g.world, &mut seen)) }
    } }
    for _ in 0..(after * 60.0) as u32 { f.turn(); here.extend(under(&f.g.world, &mut seen)) }
    println!("  while he is there: {}", say(&here));
    let mut z = f.g.world.here()[2];
    let mut gone = vec![];
    for _ in 0..1200 {
        z = fast.map_or(420.0, |v| (z + v * F).min(420.0));
        f.hang([0.0, y + 40.0, z], 0.0);
        f.turn();
        gone.extend(under(&f.g.world, &mut seen));
    }
    gone.extend(here);
    gone
}
#[test]
fn nobody_goes_through_the_ground() {
    let mut bad = 0;
    for (fast, after) in [(None, 10.0), (None, 1.0), (Some(60.0), 10.0), (Some(60.0), 1.0)] {
        let g = leave(fast, after);
        println!("{}, {after} s after the last missile: {}", fast.map_or("at once".into(), |v| format!("at {v} m/s")), say(&g));
        bad += g.len();
    }
    assert_eq!(bad, 0, "went under the ground");
}
/// Thrown over each other, and on their sides: all of them come to rest, and what rests stays where it is.
#[test]
fn a_heap_of_them_comes_to_rest() {
    let all: Vec<_> = (0..60).map(|i| (Car, [f64::from(i % 6) * 2.6 - 6.0, -40.0 - f64::from(i / 6) * 5.0])).collect();
    let mut f = Field::new(&all);
    let own = f.g.world.barrels(true)[0].own;
    let y = f.ground([0.0, -40.0]);
    for i in 0..30 { f.g.world.launch([f64::from(i % 3) * 5.0 - 5.0, y + 40.0, -40.0 - f64::from(i / 3) * 5.0], [0.0, -1.0, 0.0], 0.0, 200.0, own); for _ in 0..20 { f.turn() } }
    let lie = |f: &Field| f.g.world.standing.loose.values().map(|l| (l.at, l.body().and_then(|b| f.g.world.physics.bodies.get(b)).is_none_or(|b| b.is_sleeping()))).collect::<Vec<_>>();
    let mut s = 0;
    while lie(&f).iter().any(|l| !l.1) { for _ in 0..60 { f.turn() } s += 1; assert!(s < 60, "{} of {} are awake after a minute", lie(&f).iter().filter(|l| !l.1).count(), lie(&f).len()) }
    let was = lie(&f);
    println!("{} lie still after {s} s", was.len());
    assert!(was.len() > 40);
    for _ in 0..900 { f.turn() }
    for (a, b) in was.iter().zip(lie(&f)) { assert!((0..3).all(|i| (a.0[i] - b.0[i]).abs() < 0.05), "{:?} went to {:?}", a.0, b.0) }
}
