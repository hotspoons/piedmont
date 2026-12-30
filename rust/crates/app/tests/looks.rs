//! Pictures of the three looks of the menu, its first page and that of the vehicles, by the game itself on a real map:
//!   VK_DRIVER_FILES=<lvp_icd.json> PIEDMONT_MAP=<a folder> PIEDMONT_SHOTS=<another> cargo test -p piedmont --test looks -- --ignored --nocapture
//! PIEDMONT_AT=east,north PIEDMONT_HOUR=17:30 PIEDMONT_PICK=<the vehicle in hand, one for each look> PIEDMONT_ONLY=atlas,garage PIEDMONT_SIZE=1280x720 PIEDMONT_DRIVE=<s at the throttle>
use piedmont::{engine::{input::Pad, weather::Choice, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, still, Atlas, Dress, Menu, Settings, Words, STYLES};
use std::path::Path;

#[test]
#[ignore = "needs a map in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn three_looks() {
    let env = |k: &str, or: &str| std::env::var(k).unwrap_or(or.into());
    let two = |s: String, by: char| -> Vec<f64> { s.split(by).filter_map(|v| v.parse().ok()).collect() };
    let (map, to) = (env("PIEDMONT_MAP", "/workspace/piedmont/data/sites/dc-core"), env("PIEDMONT_SHOTS", &std::env::temp_dir().display().to_string()));
    let (size, at, season) = (two(env("PIEDMONT_SIZE", "2560x1440"), 'x'), two(env("PIEDMONT_AT", ""), ','), env("PIEDMONT_SEASON", "2").parse::<usize>().unwrap());
    let size = [size[0] as u32, size[1] as u32];
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[season].1.day, 1);
    let mut atlas = Atlas::new(Box::new(Disk::new(&files, "map")));
    let mut sun = Sun::of(SEASONS[season].1);
    let weather = Choice::named(&env("PIEDMONT_WEATHER", "clear")).unwrap();
    let mut g = Game::new(Start { traffic: env("PIEDMONT_TRAFFIC", "60").parse().unwrap(), weather, at: (at.len() == 2).then(|| [at[0], -at[1]]), ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    g.world.set_time(&env("PIEDMONT_HOUR", "17:30"));
    for _ in 0..60 { g.frame(1.0 / 60.0); }
    dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
    let p = g.world.here();
    println!("at {:.0} east, {:.0} north, facing {:?}", p[0], -p[2], g.world.heading().0);
    let mut m = Menu::new(Settings::default(), true);
    let name = Path::new(&map).file_name().unwrap().to_string_lossy().to_string();
    m.now.map = Some(name.clone());
    m.know([&name, "odenton-md", "annapolis-md"].map(|n| (n.to_string(), None)).into());
    (m.full, m.clock) = (Some(false), Some((|| 1_792_000_000_000.0) as fn() -> f64));
    let (canvas, mut studio) = (gpu.canvas(size), None);
    let view = canvas.create_view(&Default::default());
    let (only, picks) = (env("PIEDMONT_ONLY", ""), env("PIEDMONT_PICK", "helicopter,jet,drive"));
    for (look, name) in STYLES.iter().enumerate().skip(1) {
        let name = name.replace(' ', "-");
        if !only.is_empty() && !only.split(',').any(|o| o == name) { continue }
        m.now.style = look;
        let pick = picks.split(',').nth(look - 1).or(picks.split(',').next()).unwrap();
        m.show(&mut g.world, true);
        for vehicles in [false, true] {
            let key = |g: &mut Game, m: &mut Menu, code: &str| { m.key(&mut g.world, code, false); };
            // to the line of the vehicles, and to the one that was asked for on their page
            while !m.reads(&g.world).starts_with("Vehicles") { key(&mut g, &mut m, "ArrowDown") }
            if vehicles { key(&mut g, &mut m, "Enter"); for _ in 0..200 { if m.shows() == Some(pick) { break } key(&mut g, &mut m, "ArrowDown") } }
            let id = m.shows().unwrap().to_string();
            m.prints = still::take(&gpu, &mut s, &mut sun, &mut g.world, &mut atlas, &mut studio, &id, size).unwrap();
            for _ in 0..3 {
                for _ in 0..40 { m.pad(&mut g.world, Pad::default(), 0.02); }
                piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, Some(&Words { menu: Some(&m), ..Words::default() }), None, &view, size);
                gpu::finish(&gpu).unwrap()
            }
            let out = format!("{to}/{look}-{name}-{}.png", if vehicles { "vehicles" } else { "pause" });
            gpu::shot(&gpu, &canvas, Path::new(&out)).unwrap();
            println!("{out}: {:?}", m.prints)
        }
        m.show(&mut g.world, false)
    }
}
