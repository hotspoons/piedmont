//! Pictures of every page of the menu over a street, for whoever changes how it looks (`view/style.rs`):
//!   VK_DRIVER_FILES=<lvp_icd.json> PIEDMONT_MAP=<a folder> PIEDMONT_SHOTS=<another> PIEDMONT_SIZES=1280x720,3840x2160 \
//!     sh rust/tools/test.sh app -- --run-ignored only -E 'binary(menus)' --no-capture
//! That all of it fits at every size is held to by `view/menu.rs`, which needs no card.
use piedmont::{engine::{input::Pad, Choices, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress, Menu, Pick, Settings, Words};
use std::path::Path;

#[test]
#[ignore = "needs a map in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn every_page() {
    let env = |k: &str, or: &str| std::env::var(k).unwrap_or(or.into());
    let (map, to) = (env("PIEDMONT_MAP", "/workspace/piedmont-data/sites/dc-core"), env("PIEDMONT_SHOTS", &std::env::temp_dir().display().to_string()));
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[2].1.day, 1);
    let mut sun = Sun::default();
    let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
    for _ in 0..60 { g.frame(1.0 / 60.0); }
    let mut m = Menu::new(Settings::default(), true);
    let name = Path::new(&map).file_name().unwrap().to_string_lossy().to_string();
    m.now.map = Some(name.clone());
    m.know([&name, "odenton-md", "crofton-bowie-md", "annapolis-md", "ellicott-city-md", "patapsco-river-md"].map(|n| (n.to_string(), None)).into());
    (m.full, m.clock) = (Some(false), Some((|| 1_792_000_000_000.0) as fn() -> f64));
    m.picks.push(Pick { name: "Ray tracing".into(), of: ["off", "low", "medium", "high", "ultra", "still"].map(String::from).into(), now: 2, says: vec!["Running on a graphics card with a long name at 1280 of 1920 pixels wide".into(), "Tracing 6.1 ms, denoising 2.0 ms, 16.6 ms per frame".into()] });
    let only = env("PIEDMONT_PAGES", "");
    for size in env("PIEDMONT_SIZES", "1280x720").split(',') {
        let (w, h) = size.split_once('x').unwrap();
        let dots = [w.parse().unwrap(), h.parse().unwrap()];
        let canvas = gpu.canvas(dots);
        let view = canvas.create_view(&Default::default());
        let mut look = |g: &mut Game, m: &mut Menu, name: &str| {
            if !only.is_empty() && !only.split(',').any(|o| o == name) { return }
            for _ in 0..3 {
                for _ in 0..30 { m.pad(&mut g.world, Pad::default(), 0.02); }
                m.turn(&mut |f| piedmont_view::owners(&mut sun, &mut s, &mut g.world, f));
                piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, Some(&Words { menu: Some(m), ..Words::default() }), None, &view, dots);
                gpu::finish(&gpu).unwrap()
            }
            gpu::shot(&gpu, &canvas, Path::new(&format!("{to}/{size}-{name}.png"))).unwrap();
            println!("{size} {name}")
        };
        let key = |g: &mut Game, m: &mut Menu, code: &str, n: usize| for _ in 0..n { m.key(&mut g.world, code, false); };
        key(&mut g, &mut m, "Escape", 1);
        look(&mut g, &mut m, "00-paused");
        // how far down the list from the one before, and how far down on the page; between vehicles and sky are the stunts, which have no page
        for (page, next, down) in [("01-maps", 1, 1), ("02-games", 1, 1), ("03-vehicles", 1, 2), ("04-sky", 2, 2), ("05-picture", 1, 4), ("06-sound", 1, 2), ("07-keys", 1, 8), ("08-screen", 1, 1)] {
            key(&mut g, &mut m, "ArrowDown", next);
            if page == "05-picture" { look(&mut g, &mut m, "05-picture-seen-from-the-list") }
            key(&mut g, &mut m, "Enter", 1);
            key(&mut g, &mut m, "ArrowDown", down - 1);
            look(&mut g, &mut m, page);
            if page == "07-keys" { key(&mut g, &mut m, "Enter", 1); look(&mut g, &mut m, "07-keys-asked"); key(&mut g, &mut m, "Escape", 1) }
            key(&mut g, &mut m, "Escape", 1);
        }
        key(&mut g, &mut m, "Escape", 1);
        assert!(!m.open);
        key(&mut g, &mut m, "F6", 1);
        look(&mut g, &mut m, "10-tuning");
        key(&mut g, &mut m, "ArrowDown", 7); key(&mut g, &mut m, "Enter", 1); key(&mut g, &mut m, "ArrowDown", 2);
        look(&mut g, &mut m, "11-tuning-open");
        key(&mut g, &mut m, "F6", 1);
        assert!(!m.now.stunts);
        // what a game has over the picture
        let rows = [("A lamp that is not lit", "3 sparks", true), ("Something with a name that goes on for longer than there is room for it", "12 sparks", true), ("What nobody can pay", "900 sparks", false)];
        g.world.board.menu = Some(Choices { title: "The lamplighter's shop".into(), rows: rows.map(|r| (r.0.into(), r.1.into(), r.2)).into(), at: 1, depth: 0 });
        g.world.board.prompt = Some("Get into the car".into());
        look(&mut g, &mut m, "12-a-games-menu");
        (g.world.board.menu, g.world.board.prompt, g.world.board.end) = (None, None, Some("Every lamp is lit".into()));
        look(&mut g, &mut m, "13-the-end");
        g.world.board.end = None;
        // what is in a car: beside it, the list, and the list for somebody who has a thing of it on
        let tap = |g: &mut Game, code: &str| { g.world.input.press(code); g.frame(0.05); g.world.input.release(code); for _ in 0..6 { g.frame(0.05); } };
        g.world.alight().unwrap();
        g.world.set_mode("skates", None).unwrap();
        for _ in 0..20 { g.frame(0.05); }
        assert!(g.world.board());
        g.world.alight().unwrap();
        for _ in 0..20 { g.frame(0.05); }
        assert!(g.world.board.packed);
        look(&mut g, &mut m, "14-beside-the-car");
        g.world.input.pad.connected = true;
        look(&mut g, &mut m, "15-beside-the-car-with-a-pad");
        g.world.input.pad.connected = false;
        tap(&mut g, "KeyU");
        look(&mut g, &mut m, "16-in-the-car");
        tap(&mut g, "Enter"); tap(&mut g, "KeyU");
        look(&mut g, &mut m, "17-in-the-car-and-one-thing-on");
        tap(&mut g, "Backspace");
        g.world.set_mode("drive", None).unwrap()
    }
}
