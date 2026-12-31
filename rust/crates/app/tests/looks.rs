//! The three looks of the menu by the game itself on a real map: pictures of their pages, and how long the picture takes with which one opens.
//!   VK_DRIVER_FILES=<lvp_icd.json> PIEDMONT_MAP=<a folder> PIEDMONT_SHOTS=<another> cargo test -p piedmont --test looks three_looks -- --ignored --nocapture
//! PIEDMONT_AT=east,north PIEDMONT_HOUR=17:30 PIEDMONT_PICK=<the vehicle in hand, one for each look> PIEDMONT_ONLY=atlas,garage PIEDMONT_SIZE=1280x720,390x844@2 (dots to a point) PIEDMONT_PAGES=main,Vehicles,Graphics,Controls PIEDMONT_DOWN=<rows down on a page>
use piedmont::{engine::{input::Pad, weather::Choice, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{wgpu, Gpu, Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Atlas, Dress, Menu, Settings, Words, STYLES};
use std::{path::Path, time::Instant};

fn env(k: &str, or: &str) -> String { std::env::var(k).unwrap_or(or.into()) }
struct Stage { gpu: Gpu, s: Scene, dress: Dress, atlas: Atlas, sun: Sun, g: Game, m: Menu }
impl Stage {
    /// `none`: with a card that does nothing, so that what is measured is the program's own part and not a driver's
    fn new(none: bool) -> Stage {
        let two = |s: String| -> Vec<f64> { s.split(',').filter_map(|v| v.parse().ok()).collect() };
        let (map, at, season) = (env("PIEDMONT_MAP", "/workspace/piedmont/data/sites/dc-core"), two(env("PIEDMONT_AT", "")), env("PIEDMONT_SEASON", "2").parse::<usize>().unwrap());
        let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
        let instance = if none {
            let noop = wgpu::NoopBackendOptions { enable: true, features: Some(wgpu::Features::TEXTURE_COMPRESSION_BC), ..Default::default() };
            wgpu::Instance::new(wgpu::InstanceDescriptor { backends: wgpu::Backends::NOOP, backend_options: wgpu::BackendOptions { noop, ..Default::default() }, ..wgpu::InstanceDescriptor::new_without_display_handle() })
        } else { gpu::instance(gpu::backends(None).unwrap()) };
        let (gpu, _) = gpu::open(instance, None, false).unwrap();
        let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
        let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[season].1.day, 1);
        let atlas = Atlas::new(Box::new(Disk::new(&files, "map")));
        let weather = Choice::named(&env("PIEDMONT_WEATHER", "clear")).unwrap();
        let mut g = Game::new(Start { traffic: env("PIEDMONT_TRAFFIC", "60").parse().unwrap(), weather, at: (at.len() == 2).then(|| [at[0], -at[1]]), ..Start::default() }, Some(site)).unwrap();
        g.world.patient = true;
        g.ready(true).unwrap();
        g.world.set_time(&env("PIEDMONT_HOUR", "17:30"));
        for _ in 0..60 { g.frame(1.0 / 60.0); }
        dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
        let mut m = Menu::new(Settings::default(), true);
        let name = Path::new(&map).file_name().unwrap().to_string_lossy().to_string();
        m.now.map = Some(name.clone());
        m.know([&name, "odenton-md", "annapolis-md"].map(|n| (n.to_string(), None)).into());
        (m.full, m.clock) = (Some(false), Some((|| 1_792_000_000_000.0) as fn() -> f64));
        Stage { gpu, s, dress, atlas, sun: Sun::of(SEASONS[season].1), g, m }
    }
    /// one picture, as a window has it: ms of the menu and the map, of all that is drawn, and of what the card does then
    fn picture(&mut self, view: &wgpu::TextureView, size: [u32; 2], dt: f64) -> [f64; 3] {
        let t = Instant::now();
        self.g.world.input.pad = self.m.pad(&mut self.g.world, Pad::default(), dt);
        self.m.under(&mut self.atlas, size);
        self.atlas.draw(&self.gpu, &mut self.s, &mut self.g.world, size, dt, self.m.open);
        let map = t.elapsed();
        piedmont_view::draw(&self.gpu, &mut self.s, &mut self.sun, &self.g.world, Some(&Words { menu: Some(&self.m), ..Words::default() }), Some(dt), view, size);
        let all = t.elapsed();
        gpu::finish(&self.gpu).unwrap();
        [map, all, t.elapsed() - all].map(|t| t.as_secs_f64() * 1000.0)
    }
    fn key(&mut self, code: &str) { self.m.key(&mut self.g.world, code, false); }
    fn stand(&mut self) { if let Some(j) = self.m.wants() { self.m.posed(j.run()) } }
}

#[test]
#[ignore = "needs a map in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn three_looks() {
    let mut a = Stage::new(false);
    let (to, only, picks, pages) = (env("PIEDMONT_SHOTS", &std::env::temp_dir().display().to_string()), env("PIEDMONT_ONLY", ""), env("PIEDMONT_PICK", "helicopter,jet,drive"), env("PIEDMONT_PAGES", "main,Vehicles,Graphics,Controls"));
    for sized in env("PIEDMONT_SIZE", "2560x1440").split(',') {
        let (size, dense) = sized.split_once('@').unwrap_or((sized, "1"));
        let v: Vec<u32> = size.split('x').map(|v| v.parse().unwrap()).collect();
        let dense: f32 = dense.parse().unwrap();
        let size = [v[0], v[1]].map(|v| (v as f32 * dense) as u32);
        a.m.dense = dense;
        let canvas = a.gpu.canvas(size);
        let view = canvas.create_view(&Default::default());
        // a theme instead of the looks as they come: PIEDMONT_THEME='{ "like": "atlas", ... }'
        let theme: Option<serde_json::Value> = Some(env("PIEDMONT_THEME", "")).filter(|t| !t.is_empty()).map(|t| serde_json::from_str(&t).unwrap());
        for (look, name) in STYLES.iter().enumerate().skip(usize::from(theme.is_none())) {
            if theme.as_ref().is_some_and(|t| piedmont::engine::theme::Theme::read(t).0.unwrap().like != look) { continue }
            let name = theme.as_ref().and_then(|t| t["name"].as_str()).unwrap_or(name).replace(' ', "-");
            if !only.is_empty() && !only.split(',').any(|o| o == name) { continue }
            a.m.now.style = if theme.is_none() { Some(look) } else { None };
            if let Some(t) = &theme { println!("{:?}", a.g.world.game_menu(t)); a.m.feels(&mut a.g.world); }
            let pick = picks.split(',').nth(look.max(1) - 1).or(picks.split(',').next()).unwrap().to_string();
            for page in pages.split(',') {
                a.m.show(&mut a.g.world, true);
                a.picture(&view, size, 0.1);
                let next = |a: &mut Stage| if look == 0 { a.key("ArrowDown") } else { a.m.wheel(100.0) };
                let mut n = 0;
                while !a.m.reads(&a.g.world).starts_with(if page == "main" { "Vehicles" } else { page }) { next(&mut a); n += 1; assert!(n < 99, "no page {page}") }
                if page != "main" { a.key("Enter"); for _ in 0..env("PIEDMONT_DOWN", "2").parse().unwrap() { if page != "Vehicles" { a.key("ArrowDown") } } }
                if page == "Vehicles" { a.picture(&view, size, 0.1); for _ in 0..200 { if a.m.shows() == Some(&pick) { break } next(&mut a) } }
                a.stand();
                for _ in 0..40 { a.picture(&view, size, 0.1); if look != 1 || !a.atlas.busy() { break } }
                for _ in 0..4 { a.picture(&view, size, 0.1); }
                let out = format!("{to}/{look}-{name}-{}-{sized}.png", page.to_lowercase());
                gpu::shot(&a.gpu, &canvas, Path::new(&out)).unwrap();
                println!("{out}: {} draws, {} triangles", a.s.draws, a.s.triangles);
                a.m.show(&mut a.g.world, false)
            }
        }
    }
}

/// What opening costs: nothing is made that was not there, and the world is not drawn a second time.
#[test]
#[ignore = "needs a map in PIEDMONT_MAP and a card, or VK_DRIVER_FILES with one of software"]
fn it_opens_at_once() {
    let mut a = Stage::new(env("PIEDMONT_CARD", "none") == "none");
    let size: Vec<u32> = env("PIEDMONT_SIZE", "1920x1080").split('x').map(|v| v.parse().unwrap()).collect();
    let size = [size[0], size[1]];
    let canvas = a.gpu.canvas(size);
    let view = canvas.create_view(&Default::default());
    for (look, name) in STYLES.iter().enumerate() {
        a.m.now.style = Some(look);
        let t = Instant::now();
        let job = a.m.wants();
        if let Some(mut j) = job {
            let mut long: Vec<f64> = vec![];
            let p = loop { let t = Instant::now(); let p = j.step(); long.push(t.elapsed().as_secs_f64() * 1000.0); if let Some(p) = p { break p } };
            println!("{name}: a vehicle made ready in {} steps, {:.1} ms together, the longest {:.2} ms (the first {:.2}, the second {:.2}, the last {:.2})", long.len(), t.elapsed().as_secs_f64() * 1000.0, long.iter().copied().fold(0.0, f64::max), long[0], long[1], long[long.len() - 1]);
            a.m.posed(p)
        }
        let say = |what: &str, v: [f64; 3], a: &Stage| println!("{name:10} {what:22} menu and map {:6.2} ms, all of the processor's {:6.2} ms, then the card {:7.1} ms; {:4} draws, {:8} triangles", v[0], v[1], v[2], a.s.draws, a.s.triangles);
        // (a while as one plays: the letters are made meanwhile)
        let mut shut = vec![];
        for _ in 0..80 { a.g.frame(1.0 / 60.0); a.dress.sync(&a.gpu, &mut a.s, a.g.world.site.as_mut(), false); shut.push(a.picture(&view, size, 1.0 / 60.0)) }
        let worst = shut[..40].iter().map(|v| v[1]).fold(0.0, f64::max);
        let mut last = shut[60..].to_vec();
        last.sort_by(|a, b| a[1].total_cmp(&b[1]));
        println!("{name:10} the longest of the first 40 pictures with it shut: {worst:.2} ms");
        say("shut", last[10], &a);
        for turn in ["first", "second"] {
            let t = Instant::now();
            a.key("Escape");
            let key = t.elapsed().as_secs_f64() * 1000.0;
            let v = a.picture(&view, size, 1.0 / 60.0);
            println!("{name:10} the key itself {key:.3} ms");
            say(&format!("opens, {turn} time"), v, &a);
            let mut more: Vec<[f64; 3]> = (0..30).map(|_| a.picture(&view, size, 1.0 / 60.0)).collect();
            more.sort_by(|a, b| a[1].total_cmp(&b[1]));
            say("open, the longest", more[29], &a);
            say("open, the middle", more[15], &a);
            a.key("Escape");
            for _ in 0..20 { a.picture(&view, size, 1.0 / 60.0); }
        }
    }
    println!("{:?}", a.s.parts().iter().map(|(k, v)| format!("{k}: {v:?}")).collect::<Vec<_>>())
}
