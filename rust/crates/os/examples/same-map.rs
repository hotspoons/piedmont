//! `same-map <a map> <the same one, packed>`: opens both with the engine, goes to places all over the map, and says what is
//! not the same there: roads, houses, what stands about, the traffic's streets, the ground, and every file that would be
//! read. tools/pack-map.py runs it on what it made. It fails when anything differs.
use piedmont_engine::site::{Budget, Site};
use piedmont_os::{map, Place};
use std::{collections::BTreeMap, process::ExitCode};

/// places along each side of the map
const SIDE: usize = 5;
type Facts = BTreeMap<&'static str, String>;

/// what there is round a place, and the files that whoever draws it asks for
fn facts(s: &mut Site, streets: &mut String, [x, z]: [f64; 2]) -> (Facts, Vec<String>) {
    s.settle(x, z);
    if let Some(t) = s.fresh.take() { *streets = t }
    let ids: Vec<_> = [2.0, 400.0].into_iter().flat_map(|up| s.outer.wanted(&[piedmont_engine::outer::Look::still([x, z], up)]).unwrap_or_default()).map(|w| w.0).collect();
    let far: Vec<String> = ids.iter().flat_map(|id| { let t = &s.outer.tiles[id]; [Some(t.pack.clone()), t.photo.clone()] }).flatten().collect();
    let near = s.tiles.values().filter_map(|t| t.photo.clone());
    let files: Vec<String> = near.chain(far.iter().cloned()).collect();
    let p = &s.plan;
    let facts = Facts::from([
        ("roads", p.roads.len().to_string()), ("their names", format!("{:?}", p.roads.iter().map(|r| &r.name).collect::<Vec<_>>())), ("drives", p.paths.len().to_string()), ("walks", p.walks.len().to_string()), ("car parks", p.lots.len().to_string()),
        ("houses", p.buildings.len().to_string()), ("bridges", p.decks.all.len().to_string()), ("tunnels", p.decks.mouths.len().to_string()), ("power lines", format!("{} {}", p.power.supports.len(), p.power.spans.len())),
        ("what stands about", p.stood.stands.len().to_string()), ("fences and walls", p.stood.barriers.len().to_string()), ("street signs", p.stood.names.len().to_string()),
        ("what the land is", format!("{:?}", (0..81).map(|i| p.zone(x + f64::from(i % 9 - 4) * 50.0, z + f64::from(i / 9 - 4) * 50.0)).collect::<Vec<_>>())),
        ("the traffic's streets", if s.pieces() { streets.clone() } else { s.network.clone() }), ("pieces", s.pieces().to_string()), ("water", format!("{:?} {}", s.water(x, z).map(|w| w.y), s.sea)),
        ("ground", format!("{:?} {:?}", s.tiles.iter().map(|(k, t)| (*k, t.fine, t.crowns.is_some(), t.photo.is_some())).collect::<Vec<_>>(), s.ground(x, z))), ("far ground", format!("{far:?}")),
    ]);
    (facts, files)
}
fn run() -> Result<bool, String> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let [whole, packed] = a.as_slice() else { return Err("same-map <a map> <the same one, packed>".into()) };
    let open = |at: &str| map(&Place::find(at, None)?);
    let ((mut a, whole), (mut b, packed)) = (open(whole)?, open(packed)?);
    // (only the ground close by, or each place would be ten kilometres of map)
    for s in [&mut a, &mut b] { s.allow(Budget { here: 1, card: 1 }) }
    let [w, s, e, n] = a.bbox;
    let (mut bad, mut sum) = (0, [0; 3]);
    let (mut sa, mut sb) = (String::new(), String::new());
    let mut had = BTreeMap::new();
    for i in 0..SIDE * SIDE {
        let part = |k: usize| (k as f64 + 0.5) / SIDE as f64;
        let at = [w + (e - w) * part(i % SIDE), -(s + (n - s) * part(i / SIDE))];
        let ((fa, files), (fb, _)) = (facts(&mut a, &mut sa, at), facts(&mut b, &mut sb, at));
        for (k, v) in &fa { if fb[k] != *v { bad += 1; println!("at {:.0} east, {:.0} north: {k}: {:.200} and not {:.200}", at[0], -at[1], fb[k], v) } }
        for f in files { had.entry(f).or_insert(()); }
        for (s, v) in sum.iter_mut().zip([&fa["roads"], &fa["houses"], &fa["what stands about"]]) { *s += v.parse::<usize>().unwrap_or(0) }
    }
    for f in had.keys() { if packed.read(f).is_err() && whole.read(f).is_ok() { bad += 1; println!("{f} is not there") } }
    for (k, why) in &b.broken { if !a.broken.contains_key(k) { bad += 1; println!("{k:?}: {why}") } }
    println!("{} places: {} roads, {} houses, {} things that stand about, {} pictures and far tiles; {bad} faults", SIDE * SIDE, sum[0], sum[1], sum[2], had.len());
    if sum[0] == 0 { return Err("no road at any of these places: this says nothing".into()) }
    Ok(bad == 0)
}
fn main() -> ExitCode { match run() { Ok(true) => ExitCode::SUCCESS, Ok(false) => ExitCode::FAILURE, Err(e) => { eprintln!("{e}"); ExitCode::FAILURE } } }
