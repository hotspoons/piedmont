//! Every row of the tuning panel does something: it is taken to the scene it names, moved to both ends of its range with
//! the clock standing or running the same way each time, and the game or the picture has to be another. Rows come from
//! `piedmont_view::owners`, as they do for the panel, so that a new one is tried without anybody adding it here.
//! The scenes of `PLAYED` need nothing. Those of `SEEN` need a map ($PIEDMONT_SEEN, gambrills-md, for their places are chosen on it: $PIEDMONT_MAP, which other tests take, is not asked; $PIEDMONT_TOWN, one with people about; $PIEDMONT_WATER, annapolis-md)
//! and a card, or a driver of software: $VK_DRIVER_FILES, Mesa's lavapipe, takes eight minutes over them all, a browser's
//! SwiftShader an hour. Without them they say so and pass, so whoever adds a row with a scene to be seen runs its test with one:
//!   VK_DRIVER_FILES=<lvp_icd.json> sh rust/tools/test.sh app -- -E 'binary(tuning)' --no-capture
//! $PIEDMONT_SHOTS, a folder, gets the pictures.
use piedmont::{engine::{by_the_sun, car::Controls, files::Nobody, fly::Fly, physics::{Layer, Physics, CARRIES}, site::{Beside, Site}, stand::Post, weather::Choice, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Gpu, Scene, COLOR};
use piedmont_sound::{bank::Bank, Ears, Sky};
use piedmont_tune::{Row, Tuned};
use piedmont_view::{light::{Sun, SEASONS}, owners, Dress};
use std::{path::Path, time::Instant};

const DT: f64 = 1.0 / 60.0;
const SIZE: [u32; 2] = [320, 180];
const PLAYED: [&str; 9] = ["speed", "drive", "fly", "weather", "people", "fists", "arms", "heard", "flights"];
const SEEN: [&str; 18] = ["stunts", "burner", "shore", "traffic", "sky", "storm", "day", "street", "high", "sun", "evening", "night", "moon", "rain", "clouds", "meadow", "autumn", "town"];

/// sets one number wherever its owner is
fn put(id: &'static str, key: &'static str, v: f64) -> impl FnMut(&mut dyn Tuned) { move |o: &mut dyn Tuned| if o.id() == id { o.set(key, v) } }
fn plane(g: &mut Game) { g.world.physics.fixed([0.0; 3], Physics::describe(rapier3d::prelude::ColliderBuilder::cuboid(900.0, 0.1, 900.0), Layer::Terrain, false)); }

/// plays a scene that needs no map, and says all that came of it
fn play(scene: &str, car: &str, set: &mut dyn FnMut(&mut dyn Tuned)) -> String {
    let (mut g, mut s) = (Game::bare(), String::new());
    match scene {
        // off, round a bend, round another on the handbrake, to a stop and backwards; then with two wheels on grass, thrown up, and along a wall;
        // and at last a fall on to what carries it as the way of a stunt does, which is where a car has its bump stops
        "drive" => {
            g.world.set_mode(car, None).unwrap();
            plane(&mut g);
            g.world.place(0.0, 0.0, 0.0);
            g.world.camera.yaw = 1.0;
            g.world.tuned(set);
            let c = |throttle, brake, steer, handbrake| Controls { throttle, brake, steer, handbrake, pitch: None };
            for i in 0..960 {
                g.world.hands = Some(match i { 0..240 => c(1.0, 0.0, 0.0, false), 240..300 => c(0.0, 1.0, 0.0, false), 300..420 => c(1.0, 0.0, 0.7, false), 420..560 => c(0.0, 0.0, 1.0, true), 560..640 => c(0.0, 0.0, 0.3, false), _ => c(0.0, 1.0, 0.5, false) });
                g.frame(DT);
                let w = &g.world;
                if i % 30 == 0 { s += &format!("{:?}{:?}{:?}", w.here(), w.camera.eye, w.camera.at) }
            }
            let w = &mut g.world;
            w.physics.fixed([0.0, 1.0, 6.0], Physics::describe(rapier3d::prelude::ColliderBuilder::cuboid(300.0, 2.0, 0.5), Layer::Structure, false));
            let (car, p) = (w.car.as_mut().unwrap(), &mut w.physics);
            car.place(p, [0.0, 1.0, 0.0], 0.0);
            for i in 0..600 {
                car.control(c(1.0, 0.0, if i < 120 { 0.0 } else { 0.8 }, false));
                if i == 60 { car.shove(p, [0.0; 3], [2.5, 0.0, 0.0]) }
                if i == 200 { car.shove(p, [0.0, 6.0, 0.0], [0.5, 0.0, 0.5]) }
                car.tick(p, DT / 2.0, Some(&|_, _, z| if z > 0.0 { 0.0 } else { 1.0 }));
                p.step();
                if i % 20 == 0 { s += &format!("{:?}", car.pose(p)) }
            }
            p.fixed([0.0, 0.5, 200.0], Physics::describe(rapier3d::prelude::ColliderBuilder::cuboid(100.0, 0.5, 20.0).user_data(CARRIES), Layer::Structure, false));
            car.place(p, [0.0, 4.0, 200.0], 0.0);
            car.shove(p, [15.0, 0.0, 0.0], [0.0; 3]);
            for i in 0..180 {
                car.control(c(0.2, 0.0, 0.0, false));
                car.tick(p, DT / 2.0, None);
                p.step();
                if i % 5 == 0 { s += &format!("{:?}", car.pose(p)) }
            }
        }
        "fly" => for key in ["KeyW", "KeyR", "KeyG", "KeyE"] {
            let w = &mut g.world;
            w.fly = Some(Fly::from([0.0, 50.0, 0.0], [0.0, 40.0, -10.0]));
            w.tuned(set);
            w.input.let_go();
            w.input.press(key); w.input.press("ShiftLeft");
            for _ in 0..5 { g.frame(DT); }
            s += &format!("{:?}{:?}", g.world.camera.eye, g.world.camera.at)
        },
        // low and ever faster on the burner, as it is looked at with all that speed does to the view
        "speed" => {
            let w = &mut g.world;
            w.set_mode("jet", Some(piedmont::engine::modes::place::From { at: [0.0, 60.0, 0.0], yaw: 1.5, vel: [80.0, 0.0, 0.0], exact: false })).unwrap();
            w.camera.felt.much = 1.0;
            w.tuned(set);
            for k in ["KeyW", "ShiftLeft"] { w.input.press(k) }
            for i in 0..480 { g.frame(DT); if i % 20 == 0 { s += &format!("{:?}", g.world.camera.seen()) } }
        }
        // fair, then snow, then fair again
        "weather" => {
            let w = &mut g.world;
            w.tuned(set);
            for (i, c) in [Choice::Clear, Choice::Snow, Choice::Clear].into_iter().enumerate() {
                w.weather.choose(c);
                for k in 0..40 { w.weather.tick(0.0, 0.4, [0.0; 2], (i * 40 + k) as f64 * 0.4); s += &format!("{} {} {} {}", w.weather.pool, w.weather.wet, w.weather.lain, w.weather.look.grip) }
            }
        }
        // a burst and then a missile at somebody, a crate and some poles
        "arms" => {
            g.world.set_mode("drive", None).unwrap();
            plane(&mut g);
            g.world.place(0.0, 0.0, 0.0);
            for _ in 0..60 { g.frame(DT); }
            let w = &mut g.world;
            for (x, z) in [(30.0, 0.5), (34.0, 5.0), (30.0, -9.0)] { w.people.stand([x, z], 0.0) }
            for (z, kj) in [(-3.0, 45.0), (4.0, 900.0)] { w.plant(&Post::new([33.0, z], 0.1, 0.1, 3.0).breaks(kj, 60.0)) }
            // (and a tree, which falls or not by how many missiles its trunk is to take)
            w.plant(&Post { tree: 9.0, ..Post::new([34.0, -7.0], 0.0, 0.2, 5.0).breaks(777.0, 900.0) });
            // (the first is pushed off by the burst, the second stands beside)
            let crates = [0.0, 6.0].map(|z| {
                let b = w.physics.bodies.insert(rapier3d::prelude::RigidBodyBuilder::dynamic().translation(rapier3d::prelude::Vector::new(36.0, 1.5, z)));
                w.physics.colliders.insert_with_parent(Physics::describe(rapier3d::prelude::ColliderBuilder::cuboid(1.0, 1.4, 2.0).density(200.0), Layer::Prop, false), b, &mut w.physics.bodies);
                b
            });
            w.tuned(set);
            for i in 0..300 {
                match i { 0 => g.world.input.press("Space"), 90 => g.world.input.release("Space"), 120 => { g.world.input.press("ControlLeft"); g.world.input.press("Space") } 122 => g.world.input.let_go(), _ => {} }
                g.frame(DT);
                let w = &g.world;
                if i % 10 == 0 { s += &format!("{:?} {} {} {:?}", crates.map(|b| w.physics.bodies[b].translation()), w.solid.wreck.all.len(), w.arms.fired, w.arms.missiles.iter().map(|m| m.at).collect::<Vec<_>>()) }
            }
            s += &g.world.people.all.iter().map(|p| format!("{:?}{:?}", p.at, p.body)).collect::<String>();
            // and then what is held out of the window of a car that has no guns
            g.world.arms.bare = g.world.car.as_ref().map(|c| c.body);
            g.world.input.press("Space");
            for _ in 0..40 { g.frame(DT); }
            s += &format!("{:?}{}", g.world.arm(), g.world.arms.unheard.len());
            // and at a wall that stands fast
            g.world.input.let_go();
            let w = &mut g.world;
            w.physics.fixed([20.0, 1.0, 200.0], Physics::describe(rapier3d::prelude::ColliderBuilder::cuboid(0.5, 2.0, 9.0), Layer::Structure, false));
            w.place(0.0, 200.0, 0.0);
            let c = w.car.as_ref().unwrap();
            let b = c.body;
            c.shove(&mut w.physics, [24.0, 0.0, 0.0], [0.0; 3]);
            for _ in 0..90 { g.frame(DT); }
            s += &format!("{:?}{:?}", g.world.here(), g.world.dents(b))
        }
        // a car changes through its gears and brakes, and fires at a wall far off: what the mixer is told, and what the engine does
        "heard" => {
            let mut e = Ears::default();
            let bank = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../apps/game/public/sounds/bank.json");
            e.sfx.bank = Some(Bank::read(&std::fs::read_to_string(bank).unwrap()).unwrap());
            g.world.set_mode("drive", None).unwrap();
            plane(&mut g);
            g.world.place(0.0, 0.0, 0.0);
            g.world.physics.fixed([170.0, 1.0, 0.0], Physics::describe(rapier3d::prelude::ColliderBuilder::cuboid(1.0, 9.0, 40.0), Layer::Structure, false));
            e.tuned(set);
            for i in 0..720 {
                if i == 5 { g.world.input.press("Space") }
                if i == 60 { g.world.input.let_go() }
                g.world.hands = Some(Controls { throttle: f64::from(u8::from(i < 300)), brake: if i < 300 { 0.0 } else { 0.4 }, ..Controls::default() });
                g.frame(DT);
                e.tick(&mut g.world, DT, &Sky { sun: 40.0, hour: 14.0, day: 170.0 }, false);
                for (id, c) in std::mem::take(&mut e.sfx.asks) { e.sfx.came(id, Some((1000, c.s))) }
                s += &format!("{:?}{:.0}", std::mem::take(&mut e.sfx.out), e.motor.rpm)
            }
        }
        // an evening over a large field: who flies, and what the picture gets of them, all round
        "flights" => {
            let map = r#"{"slug": "air", "bbox": [-1000, -1000, 1000, 1000], "frame": {"anchor": {"lon": -76.7, "lat": 39, "h": 0}}, "layers": {"pyramid": {"dir": "pyr", "zmax": 14, "zmin": 14, "list": [{"z": 14, "x": 4701, "y": 6284, "dem": {"zmin": 0, "zscale": 1}}]}}}"#;
            g.world.site = Some(Site::read(map.into(), Beside { bridges: None, outer: None }, Box::new(Nobody)).unwrap());
            g.world.flights.fields.read(&serde_json::json!({ "v": 1, "airports": [{ "id": "F", "size": "large", "airline": true, "lon": -76.7, "lat": 39.0, "elev": 11.0, "runways": [{ "a": [-76.7, 39.0, 10.0, 0], "b": [-76.665, 39.0, 12.0, 0], "length": 3000.0 }] }] }));
            g.world.wishes.flights = Some(piedmont::engine::flights::Choice::Simulated);
            g.world.tuned(set);
            let mut fleet = piedmont_view::Fleet::default();
            for i in 0..8 {
                g.world.date = by_the_sun(20_625, 21.0, -76.7) + f64::from(i) * 600_000.0;
                let way = f64::from(i) * std::f64::consts::FRAC_PI_4;
                (g.world.camera.eye, g.world.camera.at) = ([0.0, 3000.0, 0.0], [way.cos() * 100.0, 3010.0, way.sin() * 100.0]);
                piedmont::engine::flights::tick(&mut g.world, 0.0);
                let t = fleet.see(&g.world, [1600, 900], true).unwrap();
                s += &format!("{}{:?}{:?}", g.world.flights.shown.len(), t.strokes, t.lamps)
            }
        }
        // a car goes at a row of them
        "people" => {
            g.world.set_mode("drive", None).unwrap();
            plane(&mut g);
            g.world.place(0.0, 0.0, 0.0);
            for i in 0..12 { g.world.people.stand([20.0 + 3.0 * f64::from(i), if i % 2 == 0 { 0.6 } else { -0.6 }], std::f64::consts::PI) }
            g.world.tuned(set);
            for i in 0..240 {
                g.world.hands = Some(Controls { throttle: 1.0, ..Controls::default() });
                g.frame(DT);
                if i % 20 == 0 { s += &g.world.people.all.iter().map(|p| format!("{:?}{:?}", p.at, p.body)).collect::<String>() }
            }
        }
        // somebody on foot hits whoever is in reach, and goes on
        "fists" => {
            g.world.set_mode("walk-third", None).unwrap();
            plane(&mut g);
            g.world.place(0.0, 0.0, 0.0);
            g.frame(DT);
            let (at, yaw) = { let r = g.world.rider.as_ref().unwrap(); (r.state.at, r.state.yaw) };
            for i in 0..3 { let d = 1.1 + 0.9 * f64::from(i); g.world.people.stand([at[0] + yaw.sin() * d, at[2] - yaw.cos() * d], 0.0) }
            g.world.tuned(set);
            for i in 0..240 {
                if i % 12 == 0 { g.world.input.press("KeyJ") }
                if i % 12 == 6 { g.world.input.release("KeyJ") }
                g.frame(DT);
                if i % 20 == 0 { s += &g.world.people.all.iter().map(|p| format!("{:?}{:?}", p.at, p.body)).collect::<String>() }
            }
        }
        _ => unreachable!()
    }
    s
}

/// what a scene is drawn with, standing still
struct Stage { g: Game, gpu: Gpu, s: Scene, season: usize, scene: &'static str, canvas: wgpu::Texture }
/// the town with cars in it
fn busy() -> Result<Game, String> {
    let (site, _) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_TOWN").unwrap_or("/workspace/piedmont/data/sites/dc-core".into()), None)?)?;
    let mut g = Game::new(Start { traffic: 120, ..Start::default() }, Some(site))?;
    g.world.patient = true;
    g.ready(true)?;
    Ok(g)
}
fn stage(scene: &'static str) -> Result<Stage, String> {
    let map = if scene == "shore" { std::env::var("PIEDMONT_WATER").unwrap_or("/workspace/piedmont/data/sites/annapolis-md".into()) } else if matches!(scene, "town" | "street") { std::env::var("PIEDMONT_TOWN").unwrap_or("/workspace/piedmont/data/sites/dc-core".into()) } else { std::env::var("PIEDMONT_SEEN").unwrap_or("/workspace/piedmont/data/sites/gambrills-md".into()) };
    let (site, files) = piedmont_os::map(&Place::find(&map, None)?)?;
    let i = gpu::instance(gpu::backends(None).unwrap());
    let gpu = gpu::open(i, None, false)?.0;
    println!("{scene}: {}", gpu.say());
    // 21 June 2026 is day 20,625, and the moon is full eight days on
    let (day, hour, season) = match scene { "evening" | "sun" => (20_625, 19.0, 2), "night" | "burner" => (20_625 - 6, 23.0, 2), "moon" => (20_625 + 8, 23.5, 2), "autumn" => (20_752, 14.0, 3), _ => (20_625, 14.0, 2) };
    let weather = match scene { "rain" => Choice::Rain, "clouds" | "sky" => Choice::Cloudy, "storm" => Choice::Storm, _ => Choice::Clear };
    let mut g = Game::new(Start { traffic: 0, weather, date: Some(by_the_sun(day, hour, site.place[0])), ..Start::default() }, Some(site))?;
    g.world.patient = true;
    g.ready(true)?;
    for _ in 0..30 { g.frame(DT); }
    // a jet on its burner, from beside it and behind
    let jet = (scene == "burner").then(|| {
        g.world.set_mode("jet", None).unwrap();
        g.world.input.press("KeyW"); g.world.input.press("ShiftLeft");
        for _ in 0..240 { g.frame(DT); }
        let was = g.world.here();
        g.frame(DT);
        let at = g.world.here();
        let d = [at[0] - was[0], at[2] - was[2]].map(|v| v / (at[0] - was[0]).hypot(at[2] - was[2]));
        ([at[0] - d[0] * 17.0 - d[1] * 9.0, at[1] + 3.5, at[2] - d[1] * 17.0 + d[0] * 9.0], [at[0] - d[0] * 8.0, at[1] + 1.0, at[2] - d[1] * 8.0])
    });
    let w = &mut g.world;
    // the storm that it rains from hardest, not over one's head and not beyond the haze
    let far = |c: &piedmont::engine::weather::Cell, at: [f64; 3]| (c.x - at[0]).hypot(c.z - at[2]);
    let here = w.here();
    let cell = w.weather.cells.iter().filter(|c| (3000.0..25_000.0).contains(&far(c, here))).max_by(|a, b| a.rain.total_cmp(&b.rain)).map(|c| [(c.x - here[0]) / far(c, here), (c.z - here[2]) / far(c, here)]);
    let at = w.here();
    // a metre over the nearest road, ahead of the car, and along it the way the camera looked: near enough to tell its stones, wherever the map begins
    let low = if scene == "street" {
        let (_, _, p, d) = w.site.as_ref().and_then(|s| s.road_at(at[0], at[2], 400.0)).expect("a town has a road near where it begins");
        let ahead = if d[0] * (w.camera.at[0] - w.camera.eye[0]) + d[1] * (w.camera.at[2] - w.camera.eye[2]) < 0.0 { -1.0 } else { 1.0 };
        let on = |far: f64, up: f64| { let (x, z) = (p[0] + d[0] * ahead * far, p[1] + d[1] * ahead * far); [x, w.ground(x, z).expect("ground under the road") + up, z] };
        Some((on(6.0, 1.0), on(12.0, 0.0)))
    } else { None };
    let c = &mut w.camera;
    match scene {
        "burner" => (c.eye, c.at) = jet.unwrap(),
        "street" => (c.eye, c.at) = low.unwrap(),
        "clouds" | "sky" => (c.eye, c.at) = ([at[0], at[1] + 6.0, at[2]], [at[0] + 10.0, at[1] + 11.0, at[2]]),
        // over the houses, as far as one sees
        "high" => (c.eye, c.at) = ([at[0], at[1] + 90.0, at[2]], [at[0] + 100.0, at[1] + 80.0, at[2] + 30.0]),
        // at a river, with houses beyond, and down enough that the sun, which is high, glitters in it: over level water only two squares did
        "shore" => (c.eye, c.at) = ([30.4, 2.1, 458.8], [30.4 - 7.55, -2.4, 458.8 + 6.56]),
        "storm" => { let to = cell.unwrap_or_else(|| panic!("no storm in reach: {:?}", w.weather.cells.iter().map(|c| (c.x - at[0], c.z - at[2], c.rain)).collect::<Vec<_>>())); (c.eye, c.at) = ([at[0], at[1] + 60.0, at[2]], [at[0] + 100.0 * to[0], at[1] + 68.0, at[2] + 100.0 * to[1]]) }
        // to where it goes down, over the houses
        "sun" => (c.eye, c.at) = ([at[0], at[1] + 40.0, at[2]], [at[0] - 100.0, at[1] + 70.0, at[2] - 25.0]),
        // off the road, near the ground
        "meadow" => (c.eye, c.at) = ([at[0] + 9.0, at[1] + 2.0, at[2] + 9.0], [at[0] + 30.0, at[1], at[2] + 30.0]),
        // under the trees
        "autumn" => (c.eye, c.at) = ([at[0] + 26.0, at[1] + 2.5, at[2] + 26.0], [at[0] + 34.0, at[1] - 1.0, at[2] + 34.0]),
        _ => {}
    }
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    Dress::new(Box::new(Disk::new(&files, "scene")), SEASONS[season].1.day, 1).sync(&gpu, &mut s, g.world.site.as_mut(), true);
    let canvas = gpu.canvas(SIZE);
    Ok(Stage { g, gpu, s, season, scene, canvas })
}
impl Stage {
    fn shot(&mut self, set: &mut dyn FnMut(&mut dyn Tuned)) -> Vec<u8> {
        let mut sun = Sun::of(SEASONS[self.season].1);
        // (clouds go on between two pictures, or stand and are looked at for a while; everything else stands)
        let dt = match self.scene { "clouds" => Some(0.25), "sky" | "storm" => Some(1e-3), _ => None };
        let rgb = {
            let view = self.canvas.create_view(&Default::default());
            for _ in 0..match self.scene { "sky" | "storm" => 16, "clouds" => 6, _ => 2 } {
                // (a driver of software takes longest over grass, which only its own scenes are about)
                if !matches!(self.scene, "meadow" | "autumn") { self.s.tuned(&mut |o| if o.id() == "grass" { for r in o.rows() { o.set(r.key, r.range[0]) } }) }
                // (and a cloud is another in every picture until it has been looked at for a while)
                if !matches!(self.scene, "clouds" | "sky" | "storm" | "rain") { self.g.world.tuned(&mut |o| if o.id() == "clouds" { o.set("cover", 0.0) }) }
                owners(&mut sun, &mut self.s, &mut self.g.world, set);
                self.g.world.weather.tick(0.0, 0.0, [0.0; 2], f64::NEG_INFINITY);
                piedmont_view::draw(&self.gpu, &mut self.s, &mut sun, &self.g.world, None, dt, &view, SIZE);
                gpu::finish(&self.gpu).unwrap()
            }
            let copy = self.gpu.copy(&self.canvas, |_| ());
            gpu::finish(&self.gpu).unwrap();
            copy.rgb().unwrap()
        };
        rgb
    }
}
/// Of a thousand squares of 4 x 4 dots, how many are another by more than 1 of 255. (Single dots
/// of a cloud are another in every picture.)
fn off(a: &[u8], b: &[u8]) -> f64 {
    let (w, h) = (SIZE[0] as usize / 4, SIZE[1] as usize / 4);
    let sum = |p: &[u8], x: usize, y: usize, c: usize| (0..16).map(|i| i32::from(p[((y * 4 + i / 4) * w * 4 + x * 4 + i % 4) * 3 + c])).sum::<i32>();
    1000.0 * (0..w * h).filter(|i| (0..3).any(|c| (sum(a, i % w, i / w, c) - sum(b, i % w, i / w, c)).abs() > 16)).count() as f64 / (w * h) as f64
}

/// a row, whose it is, what it comes with, and in which car it is there; `first`: what has to be turned before there is such a row
#[derive(Clone, Copy)]
struct Told { id: &'static str, r: Row, own: f64, car: &'static str, first: Option<(&'static str, &'static str, f64)> }
/// every row there is: those of the light, the scene and the world, and of the world with a car in it that can roll over
fn rows() -> Vec<Told> {
    let mut v: Vec<Told> = vec![];
    for first in [None, Some(("handling", "rollResist", 0.0))] {
        let mut g = Game::bare();
        g.world.set_mode("drive", None).unwrap();
        if let Some((id, key, to)) = first { g.world.tuned(&mut put(id, key, to)) }
        let mut add = |o: &mut dyn Tuned| for r in o.rows() { if !v.iter().any(|t| t.id == o.id() && t.r.key == r.key) { v.push(Told { id: o.id(), r: *r, own: o.base(r), car: "drive", first: if o.id() == "grass" && matches!(r.key, "relief" | "sway") { Some(("grass", "ground", 1.0)) } else { first } }) } };
        Sun::default().tuned(&g.world.numbers(), &mut add);
        Scene::tuned_ones(&mut add);
        g.world.tuned(&mut add);
        Ears::default().tuned(&mut add);
        add(&mut piedmont::engine::roads::Driving::default());
    }
    v
}
#[test]
fn every_row_names_a_scene_there_is() {
    let bad: Vec<String> = rows().iter().filter(|t| !PLAYED.contains(&t.r.scene) && !SEEN.contains(&t.r.scene)).map(|t| format!("{}.{}: no scene \"{}\"", t.id, t.r.key, t.r.scene)).collect();
    assert_eq!(bad, Vec::<String>::new());
}
fn played(scene: &'static str) {
    let base = play(scene, "drive", &mut |_| ());
    assert_eq!(base, play(scene, "drive", &mut |_| ()), "{scene} is not the same twice");
    let of = |t: &Told, v: f64| { let (t, first) = (*t, t.first); play(scene, t.car, &mut |o| { if let Some((id, key, to)) = first { if o.id() == id { o.set(key, to) } } if o.id() == t.id { o.set(t.r.key, v) } }) };
    let mine: Vec<Told> = rows().into_iter().filter(|t| t.r.scene == scene).collect();
    println!("{scene}: {} rows", mine.len());
    let bad: Vec<String> = mine.iter().filter(|t| of(t, t.r.range[0]) == of(t, t.r.range[1])).map(|t| format!("{}.{}", t.id, t.r.key)).collect();
    assert_eq!(bad, Vec::<String>::new(), "they change nothing in \"{scene}\"");
}
/// how they drive: where all of them are, twenty seconds on
fn busy_rows() {
    if let Err(e) = busy() { println!("NOT TRIED, the rows of \"traffic\": {e}"); return }
    let go = |set: &mut dyn FnMut(&mut dyn Tuned)| {
        let mut g = busy().unwrap();
        g.world.tuned(set);
        for _ in 0..1200 { g.frame(DT); }
        g.world.traffic.as_ref().unwrap().t.d.cars.iter().map(|c| format!("{:?}", (c.road, c.s, c.v))).collect::<String>()
    };
    assert_eq!(go(&mut |_| ()), go(&mut |_| ()), "traffic is not the same twice");
    println!("traffic: {} rows", rows().iter().filter(|t| t.r.scene == "traffic").count());
    let bad: Vec<String> = rows().iter().filter(|t| t.r.scene == "traffic" && go(&mut put(t.id, t.r.key, t.r.range[0])) == go(&mut put(t.id, t.r.key, t.r.range[1]))).map(|t| format!("{}.{}", t.id, t.r.key)).collect();
    assert_eq!(bad, Vec::<String>::new(), "they change nothing in \"traffic\"");
}
/// how many jumps and how many loops are put up where there is open ground beside the roads, with none asked for and with as many as there may be
fn stunts_rows() {
    let of = |r: &Told, v: f64| -> Result<usize, String> {
        let (site, _) = piedmont_os::map(&Place::find(&std::env::var("PIEDMONT_STUNTS").unwrap_or("/workspace/piedmont/data/sites/odenton-md".into()), None)?)?;
        let mut g = Game::new(Start { traffic: 0, ..Start::default() }, Some(site))?;
        g.world.patient = true;
        g.world.wishes.stunts = true;
        g.world.tuned(&mut put(r.id, r.r.key, v));
        g.ready(true)?;
        g.world.place(-3900.0, -4300.0, 0.0);
        for _ in 0..1500 { g.frame(DT); }
        Ok(g.world.stunts().map_or(0, |s| s.list.iter().filter(|f| f.lies == (r.r.key == "low")).count()))
    };
    let mut bad = vec![];
    for t in rows().iter().filter(|t| t.r.scene == "stunts") {
        match (of(t, 0.0), of(t, t.r.range[1])) {
            (Ok(a), Ok(b)) => { println!("{}.{}: {a} and {b}", t.id, t.r.key); if a != 0 || b == 0 { bad.push(format!("{}.{}: {a} and {b}", t.id, t.r.key)) } }
            (Err(e), _) | (_, Err(e)) => { println!("NOT TRIED, the rows of \"stunts\": {e}"); return }
        }
    }
    assert_eq!(bad, Vec::<String>::new());
}
/// the nearest parked car is struck, and then one is so far off for ten seconds and looks away: how many are still gone
fn away_from_struck(g: &mut Game, far: f64, set: &mut dyn FnMut(&mut dyn Tuned)) -> usize {
    g.world.tuned(set);
    let home = g.world.here();
    let c = g.world.parked(home[0], home[2], 400.0).min_by(|a, b| { let d = |c: &piedmont::engine::parked::Parked| (c.at[0] - home[0]).hypot(c.at[2] - home[2]); d(a).total_cmp(&d(b)) }).expect("nobody has parked here").at;
    let b = g.world.arms.numbers.blast;
    g.world.blast([c[0] + 1.0, c[1] + 0.3, c[2]], b);
    for _ in 0..180 { g.frame(DT); }
    assert!(!g.world.standing.loose.is_empty(), "it was not struck");
    g.world.place(c[0] + far, c[2], 0.0);
    for _ in 0..600 { let at = g.world.here(); let v = &mut g.world.camera; (v.taken, v.eye, v.at) = (true, [at[0], at[1] + 2.0, at[2]], [at[0] + 100.0, at[1] + 2.0, at[2]]); g.frame(DT); }
    let n = g.world.standing.loose.len();
    g.world.camera.taken = false;
    g.world.place(home[0], home[2], 0.0);
    for _ in 0..60 { g.frame(DT); }
    n
}
fn seen(scene: &'static str) {
    let from = Instant::now();
    if scene == "traffic" { return busy_rows() }
    if scene == "stunts" { return stunts_rows() }
    let mut st = match stage(scene) { Ok(s) => s, Err(e) => { println!("NOT TRIED, the rows of \"{scene}\": {e}"); return } };
    println!("{scene}: made in {:.0} s", from.elapsed().as_secs_f64());
    let mine: Vec<Told> = rows().into_iter().filter(|t| t.r.scene == scene).collect();
    let mut bad = vec![];
    if scene == "town" {
        // who is about, once the game has seen to it
        for t in mine {
            // (how far off one has to be until a place is filled again, no walker knows: a car is struck where some are parked, among houses, and then one is 350 m off)
            if t.id == "parked" {
                let mut st = stage("parked").unwrap();
                let [a, b] = [t.r.range[0], t.r.range[1]].map(|v| away_from_struck(&mut st.g, 350.0, &mut put(t.id, t.r.key, v)));
                println!("{}.{}: {a} struck cars still gone and {b}", t.id, t.r.key);
                if a == b { bad.push(format!("{}.{}", t.id, t.r.key)) }
                continue
            }
            let [a, b] = [t.r.range[0], t.r.range[1]].map(|v| { st.g.world.tuned(&mut put(t.id, t.r.key, v)); for _ in 0..600 { st.g.frame(DT); } st.g.world.people.all.len() });
            println!("{}.{}: {a} people and {b}", t.id, t.r.key);
            if a == b { bad.push(format!("{}.{}", t.id, t.r.key)) }
        }
        assert_eq!(bad, Vec::<String>::new(), "they change nothing in \"{scene}\"");
        return
    }
    let dir = std::env::var("PIEDMONT_SHOTS").ok();
    let keep = |st: &Stage, name: &str| if let Some(d) = &dir { gpu::shot(&st.gpu, &st.canvas, Path::new(&format!("{d}/tune-{scene}{name}.png"))).unwrap() };
    // (the first pictures make things)
    let mut base = st.shot(&mut |_| ());
    let mut noise = f64::MAX;
    for _ in 0..6 {
        let again = st.shot(&mut |_| ());
        noise = off(&base, &again);
        print!("{noise:.2} ");
        base = again;
        // (a storm is never still, takes longest, and its row changes far more than that)
        if noise < 0.5 || scene == "storm" { break }
    }
    keep(&st, "");
    println!("{scene}: {noise:.2} of a thousand squares are another by themselves; {:.0} s", from.elapsed().as_secs_f64());
    for t in mine {
        let [a, b] = [(0, "least"), (1, "most")].map(|(i, n)| { let p = st.shot(&mut |o| { if let Some((id, key, to)) = t.first { if o.id() == id { o.set(key, to) } } if o.id() == t.id { o.set(t.r.key, t.r.range[i]) } }); keep(&st, &format!("-{}.{}-{n}", t.id, t.r.key)); p });
        owners(&mut Sun::default(), &mut st.s, &mut st.g.world, &mut |o| { if let Some((id, key, _)) = t.first { if o.id() == id { let own = o.rows().iter().find(|r| r.key == key).map(|r| o.base(r)); if let Some(v) = own { o.set(key, v) } } } if o.id() == t.id { o.set(t.r.key, t.own) } });
        let by = off(&a, &b);
        println!("{}.{}: {by:.2}; {:.0} s", t.id, t.r.key, from.elapsed().as_secs_f64());
        if by <= 2.0 * noise + 0.5 { bad.push(format!("{}.{}: {by:.2}", t.id, t.r.key)) }
    }
    assert_eq!(bad, Vec::<String>::new(), "they change nothing to be seen in \"{scene}\", where {noise:.2} of a thousand squares are another by themselves");
}
#[test] fn speed() { played("speed") }
#[test] fn driving() { played("drive") }
#[test] fn flying() { played("fly") }
#[test] fn weather() { played("weather") }
#[test] fn heard() { played("heard") }
#[test] fn arms() { played("arms") }
#[test] fn people() { played("people") }
#[test] fn fists() { played("fists") }
#[test] fn flights() { played("flights") }
#[test] fn stunts() { seen("stunts") }
#[test] fn burner() { seen("burner") }
#[test] fn day() { seen("day") }
#[test] fn traffic() { seen("traffic") }
#[test] fn shore() { seen("shore") }
#[test] fn street() { seen("street") }
#[test] fn high() { seen("high") }
#[test] fn sun() { seen("sun") }
#[test] fn evening() { seen("evening") }
#[test] fn night() { seen("night") }
#[test] fn moon() { seen("moon") }
#[test] fn rain() { seen("rain") }
#[test] fn sky() { seen("sky") }
#[test] fn storm() { seen("storm") }
#[test] fn clouds() { seen("clouds") }
#[test] fn meadow() { seen("meadow") }
#[test] fn autumn() { seen("autumn") }
#[test] fn town() { seen("town") }
/// What each number the governor may turn saves on this card, of the part of the picture it is in: the shares of view/src/govern.rs.
/// `cargo test --release -p piedmont --test tuning -- --ignored --nocapture what_it_saves`
#[test]
#[ignore = "measures the card, and says so"]
fn what_it_saves() {
    for scene in ["day", "meadow", "street", "night", "shore", "sky"] {
        let mut st = match stage(scene) { Ok(s) => s, Err(e) => { println!("NOT TRIED: {e}"); continue } };
        let view = st.canvas.create_view(&Default::default());
        let mut sun = Sun::of(SEASONS[st.season].1);
        let mut time = |set: &mut dyn FnMut(&mut dyn Tuned)| -> [f32; 5] {
            let mut all: Vec<[f32; 5]> = vec![];
            for i in 0..14 {
                owners(&mut sun, &mut st.s, &mut st.g.world, set);
                piedmont_view::draw(&st.gpu, &mut st.s, &mut sun, &st.g.world, None, Some(1.0 / 60.0), &view, SIZE);
                gpu::finish(&st.gpu).unwrap();
                st.s.took();
                all.extend(st.s.last().filter(|_| i > 5))
            }
            if all.is_empty() { return [0.0; 5] }
            std::array::from_fn(|k| { let mut v: Vec<f32> = all.iter().map(|a| a[k]).collect(); v.sort_by(f32::total_cmp); v[v.len() / 2] })
        };
        let high = |o: &mut dyn Tuned| for (k, most, _) in piedmont_view::levers() { let (id, key) = k.split_once('.').unwrap(); if o.id() == id { o.set(key, most) } };
        time(&mut { high });
        let base = time(&mut { high });
        println!("{scene}: clouds {:.1}, shade {:.1}, scene {:.1}, water {:.1}, film {:.1} ms", base[0], base[1], base[2], base[3], base[4]);
        for (k, _, least) in piedmont_view::levers() {
            let (id, key) = k.split_once('.').unwrap();
            let less = time(&mut |o| { high(o); if o.id() == id { o.set(key, least) } });
            let by: Vec<String> = (0..5).filter(|i| base[*i] > 0.2).map(|i| format!("{:+.0} %", 100.0 * (less[i] - base[i]) / base[i])).collect();
            println!("  {k} at {least}: {}", by.join(", "))
        }
    }
}
