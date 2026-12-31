//! Pictures, by day and by night, of where the icons of the ways to get about and of the stunts are: the menu's vehicles, the
//! moment one is in another, the small map and the whole one near and far. For whoever changes them:
//!   VK_DRIVER_FILES=<lvp_icd.json> PIEDMONT_MAP=<a folder> PIEDMONT_SHOTS=<another> cargo test -p piedmont --test icons -- --ignored --nocapture
use piedmont::{engine::{input::Pad, Game, Person, Spell, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, map::aside, Atlas, Dress, Menu, Settings, Words};
use serde_json::json;
use std::path::Path;

const DT: f64 = 1.0 / 60.0;
const SIZE: [u32; 2] = [1920, 1080];
/// Those the game puts up itself, on a map as a player gets it: none until the menu's row is on, then some from where one
/// begins, and more wherever one comes by. Each is looked for in the picture: it is marked on the whole map and on the small
/// one, in the place where it stands in the world.
#[test]
#[ignore = "needs a map in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn stunts_by_rule_are_on_the_map() {
    let env = |k: &str, or: &str| std::env::var(k).unwrap_or(or.into());
    let (map, to) = (env("PIEDMONT_MAP", "/workspace/piedmont/data/sites/crofton-md"), env("PIEDMONT_SHOTS", &std::env::temp_dir().display().to_string()));
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[2].1.day, 1);
    let mut atlas = Atlas::new(Box::new(Disk::new(&files, "map")));
    let (mut sun, mut m) = (Sun::default(), Menu::new(Settings::default(), true));
    let mut g = Game::new(Start::default(), Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    for _ in 0..600 { g.frame(DT); }
    assert!(g.world.stunts().is_none_or(|s| s.list.is_empty()), "there are some that nobody asked for");
    // the player's own switch
    m.show(&mut g.world, true);
    for k in ["ArrowDown", "ArrowDown", "ArrowDown", "Enter"] { m.key(&mut g.world, k, false); }
    m.show(&mut g.world, false);
    assert!(m.now.stunts && g.world.wishes.stunts, "{}", m.reads(&g.world));
    let count = |g: &Game| g.world.stunts().map_or(0, |s| s.list.len());
    for _ in 0..1800 { g.frame(DT); }
    let begun = count(&g);
    println!("{begun} from where one begins");
    let canvas = gpu.canvas(SIZE);
    let view = canvas.create_view(&Default::default());
    let mut look = |g: &mut Game, a: &mut Atlas, name: Option<&str>| {
        a.settle(&gpu, &mut s, &mut g.world, SIZE);
        if name.is_some() && !a.open { dress.sync(&gpu, &mut s, g.world.site.as_mut(), true) }
        let words = Words { aside: aside(SIZE), ..Words::default() };
        for _ in 0..if name.is_some() { 3 } else { 1 } { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, (!a.open).then_some(&words), None, &view, SIZE); gpu::finish(&gpu).unwrap() }
        if let Some(n) = name { gpu::shot(&gpu, &canvas, Path::new(&format!("{to}/{n}.png"))).unwrap() }
        let copy = gpu.copy(&canvas, |_| ());
        gpu::finish(&gpu).unwrap();
        copy.rgb().unwrap()
    };
    // how many dots of a stunt's ground there are about a place
    let lilac = |rgb: &[u8], [x, y]: [f64; 2]| (-12..=12).flat_map(|j| (-12..=12).map(move |i| [x as i64 + i, y as i64 + j])).filter(|p| p[0] >= 0 && p[1] >= 0 && p[0] < i64::from(SIZE[0]) && p[1] < i64::from(SIZE[1])).filter(|p| { let k = (p[1] as usize * SIZE[0] as usize + p[0] as usize) * 3; rgb[k..k + 3].iter().zip([0xc3, 0xa6, 0xff]).all(|(a, b)| a.abs_diff(b) < 12) }).count();
    // (or right beside it, where a race begins in the same place)
    let near = |rgb: &[u8], [x, y]: [f64; 2], side: f64| { let own = lilac(rgb, [x, y]); if own >= 60 { return (own, false) } let most = (1..4).flat_map(|r| (0..8).map(move |i| { let (s, c) = (f64::from(i) * std::f64::consts::FRAC_PI_4).sin_cos(); [x + c * side * 1.05 * f64::from(r), y + s * side * 1.05 * f64::from(r)] })).map(|p| lilac(rgb, p)).max().unwrap(); (most, true) };
    let dots = |a: &Atlas, g: &Game| a.stunts(&g.world).as_array().unwrap().iter().map(|v| ([v["dot"][0].as_f64().unwrap_or(-1e6), v["dot"][1].as_f64().unwrap_or(-1e6)], [v["at"][0].as_f64().unwrap(), v["at"][1].as_f64().unwrap()])).collect::<Vec<_>>();
    // the whole map is gone over meanwhile, or has a list already: all of them are there without anybody going anywhere
    let [w, so, e, n] = g.world.site.as_ref().unwrap().bbox;
    let (from, mut most) = (std::time::Instant::now(), 0.0f64);
    while g.world.site.as_mut().unwrap().listing().is_none() {
        assert!(from.elapsed().as_secs() < 3600, "there never is a list");
        let t = std::time::Instant::now();
        g.world.site.as_mut().unwrap().listing();
        most = most.max(t.elapsed().as_secs_f64() * 1000.0);
        g.frame(DT);
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    let was = count(&g);
    let t = std::time::Instant::now();
    for _ in 0..3 { g.frame(DT); }
    println!("the list came after {:.0} s, asked for in {most:.3} ms at most; {was} stunts became {}, 3 frames {:.1} ms", from.elapsed().as_secs_f64(), count(&g), t.elapsed().as_secs_f64() * 1000.0);
    let list = g.world.stunts().unwrap().list.clone();
    println!("{} on {:.1} by {:.1} km", list.len(), (e - w) / 1000.0, (n - so) / 1000.0);
    assert!(list.len() >= begun && !list.is_empty());
    look(&mut g, &mut atlas, Some("placed-begin-small"));
    let h = g.world.here();
    atlas.see(&mut g.world, [h[0], -h[2], 0.25]);
    look(&mut g, &mut atlas, Some("placed-begin-whole"));
    atlas.show(&mut g.world, false);
    let (mut kinds, mut bad) = (std::collections::BTreeSet::new(), vec![]);
    for (i, f) in list.iter().enumerate() {
        // it is come to by the road, and looked at on the small map; and it stands where its mark is
        let (si, c) = f.yaw.to_radians().sin_cos();
        // (twice: how high the ground is there is known once it has come, and who is under it is put on the nearest road, which is not near every car park)
        for n in [1, 90] { g.world.place(f.at[0] - c * 60.0, -(f.at[1] - si * 60.0), -f.yaw.to_radians()); for _ in 0..n { g.frame(DT); } }
        let h = g.world.here();
        let off = (h[0] - f.at[0]).hypot(h[2] + f.at[1]);
        assert!(off < 90.0, "{} at {:?} is not come to: {off:.0} m from it", f.name, f.at);
        let there = g.world.stunts().unwrap().lanes().flat_map(|(l, _)| l).any(|p| f.covers(p.at[0], p.at[1]));
        let new = kinds.insert(f.piece.clone());
        let name = |of: &str| new.then(|| format!("placed-{}-{of}", f.piece));
        let rgb = look(&mut g, &mut atlas, name("small").as_deref());
        let small = near(&rgb, dots(&atlas, &g)[i].0, 20.0);
        atlas.see(&mut g.world, [f.at[0], f.at[1], 1.6]);
        let rgb = look(&mut g, &mut atlas, name("whole").as_deref());
        let (dot, at) = dots(&atlas, &g)[i];
        let whole = near(&rgb, dot, 26.0);
        atlas.show(&mut g.world, false);
        println!("{} {} at {:.0} {:.0}: stands {there}, dots of its mark on the small map {small:?}, on the whole one {whole:?} at {:.0} {:.0} (true: beside another)", f.piece, f.name, f.at[0], f.at[1], dot[0], dot[1]);
        // (the map was turned to it: it is in the middle)
        if at != f.at || !there || small.0 < 60 || whole.0 < 60 || (dot[0] - f64::from(SIZE[0]) / 2.0).abs() > 2.0 { bad.push(f.name.clone()) }
    }
    // all of them in one picture: each has its mark, or there is another's so near that they would touch, or be a heap about a race
    let scale = (f64::from(SIZE[0]) / (e - w)).min(f64::from(SIZE[1]) / (n - so)) * 0.9;
    atlas.see(&mut g.world, [(w + e) / 2.0, (so + n) / 2.0, scale]);
    let rgb = look(&mut g, &mut atlas, Some("placed-all"));
    let all = dots(&atlas, &g);
    println!("{} of {} have their mark on the picture of the whole map", all.iter().filter(|d| lilac(&rgb, d.0) >= 60).count(), all.len());
    // (the other's may stand beside a race as well, and not in its own place: it is the mark that has to be near)
    let reach = 26.0 * 3.3;
    let told = |p: [f64; 2]| (-7..=7).flat_map(|j| (-7..=7).map(move |i| [f64::from(i) * 12.0, f64::from(j) * 12.0])).filter(|o| o[0].hypot(o[1]) < reach).any(|o| lilac(&rgb, [p[0] + o[0], p[1] + o[1]]) >= 60);
    let lost: Vec<_> = all.iter().zip(&list).filter(|(d, _)| !told(d.0)).map(|(d, f)| (f.name.clone(), d.0)).collect();
    assert!(lost.is_empty(), "not to be seen from far off: {lost:?}");
    assert!(bad.is_empty(), "{bad:?}");
    // and without the wish there are none: no mark, and no word of them in the legend, which has what there is
    atlas.show(&mut g.world, false);
    g.world.wishes.stunts = false;
    for _ in 0..3 { g.frame(DT); }
    assert!(g.world.stunts().is_none() && dots(&atlas, &g).is_empty());
    atlas.see(&mut g.world, [(w + e) / 2.0, (so + n) / 2.0, scale]);
    look(&mut g, &mut atlas, Some("placed-off"));
}
#[test]
#[ignore = "needs a map in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn icons_by_day_and_by_night() {
    let env = |k: &str, or: &str| std::env::var(k).unwrap_or(or.into());
    let (map, to) = (env("PIEDMONT_MAP", "/workspace/piedmont/data/sites/crofton-md"), env("PIEDMONT_SHOTS", &std::env::temp_dir().display().to_string()));
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[2].1.day, 1);
    let mut atlas = Atlas::new(Box::new(Disk::new(&files, "map")));
    let (mut sun, mut m) = (Sun::default(), Menu::new(Settings::default(), true));
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    let p = g.world.here();
    let at = |east: f64, north: f64| [p[0] + east, -p[2] + north];
    // one of each kind about the player, and a row of them that touch
    let one = |id: String, piece: &str, at: [f64; 2]| json!({ "id": id, "name": piece, "piece": piece, "at": at, "yaw_deg": 0 });
    let kinds = ["loop", "corkscrew", "jump", "ramp", "hump", "bank2", "drawbridge", "tunnel"];
    let mut all: Vec<_> = kinds.iter().enumerate().map(|(i, k)| { let (s, c) = (i as f64 / 8.0 * std::f64::consts::TAU).sin_cos(); one(format!("k{i}"), k, at(c * 130.0, s * 130.0)) }).collect();
    all.extend((0..24).map(|i| one(format!("r{i}"), kinds[i % 8], at(260.0 + (i % 6) as f64 * 16.0, (i / 6) as f64 * 16.0))));
    println!("{:?}", g.world.set_stunts(&json!({ "fixtures": all })));
    let mut stood = 0;
    for (i, id) in ["everyday-car", "helicopter", "horse", "motorcycle", "ornithopter", "ufo"].iter().enumerate() { let a = at(-60.0, (i as f64 - 2.5) * 45.0); match g.world.leave(id, [a[0], -a[1]], 0.0) { Ok(_) => stood += 1, Err(e) => println!("{id}: {e}") } }
    assert!(stood > 3);
    for _ in 0..60 { g.frame(DT); }
    dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
    let canvas = gpu.canvas(SIZE);
    let view = canvas.create_view(&Default::default());
    for (when, hour) in [("day", "12:00"), ("night", "23:00")] {
        assert!(g.world.set_time(hour));
        let mut shot = |g: &mut Game, a: &mut Atlas, m: Option<&mut Menu>, name: &str| {
            a.settle(&gpu, &mut s, &mut g.world, SIZE);
            let menu = m.map(|m| { for _ in 0..60 { m.pad(&mut g.world, Pad::default(), 0.02); } &*m });
            let words = Words { menu, aside: aside(SIZE), ..Words::default() };
            for _ in 0..3 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, (!a.open).then_some(&words), None, &view, SIZE); gpu::finish(&gpu).unwrap() }
            gpu::shot(&gpu, &canvas, Path::new(&format!("{to}/{when}-{name}.png"))).unwrap();
            println!("{when} {name}")
        };
        g.world.set_mode("everyday-car", None).unwrap();
        for _ in 0..10 { g.frame(DT); }
        shot(&mut g, &mut atlas, None, "small-car");
        for id in ["winged", "ornithopter"] {
            g.world.set_mode(id, None).unwrap();
            for _ in 0..3 { g.frame(DT); }
            // (its name is written from the first picture in which it is another)
            shot(&mut g, &mut atlas, None, &format!("small-{id}"));
        }
        // what a game's magic and its weapons are drawn as: every spell, and each weapon in the hand
        let spell = |(i, s): (usize, &&str)| Spell { name: s[..1].to_uppercase() + &s[1..], picked: i == 2, dear: i == 5, cooling: if i == 4 { 0.6 } else { 0.0 }, what: [s.to_string(), String::new()] };
        for (i, arm) in ["pistol", "smg", "shotgun", "rifle", "crossbow", "rocket", "sword", "axe", "bat"].iter().enumerate() {
            let spells = if i == 0 { ["spark", "flare", "nova", "gust", "tether", "ward", "haste", "mend", "stag"].iter().enumerate().map(spell).collect() } else { vec![] };
            g.world.board.person = Person { health: Some(0.8), breath: Some(0.6), danger: true, spells, weapon: Some((arm[..1].to_uppercase() + &arm[1..], if i < 6 { "15 / 30".into() } else { String::new() })), arm: [arm.to_string(), String::new()] };
            shot(&mut g, &mut atlas, None, &format!("hand-{arm}"));
        }
        g.world.board.person = Person::default();
        g.world.set_mode("winged", None).unwrap();
        m.show(&mut g.world, true);
        // (with no other maps to go to there is no row for them)
        for k in ["ArrowDown", "ArrowDown", "Enter"] { m.key(&mut g.world, k, false); }
        assert!(m.reads(&g.world).contains("Winged person"), "{}", m.reads(&g.world));
        shot(&mut g, &mut atlas, Some(&mut m), "menu-winged");
        for n in 1..3 { m.key(&mut g.world, "ArrowRight", false); shot(&mut g, &mut atlas, Some(&mut m), &format!("menu-group-{n}")) }
        m.show(&mut g.world, false);
        let c = at(80.0, 0.0);
        for (name, scale) in [("whole-far", 0.03), ("whole-some", 0.3), ("whole-near", 1.6)] {
            atlas.see(&mut g.world, [c[0], c[1], scale]);
            shot(&mut g, &mut atlas, None, name);
            atlas.show(&mut g.world, false);
        }
    }
}
