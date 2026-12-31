//! The whole loop with other people's code in it: modules on the car, and a game in TypeScript.
use piedmont_core::hooks::HEAD;
use piedmont_engine::{physics::{Layer, Physics}, Game};
use piedmont_host::{live, modules::{All, Modules}};
use std::path::Path;

/// a car on a great slab, and nothing else
fn slab() -> Game {
    let mut g = Game::bare();
    g.world.enter("drive", None).unwrap();
    g.world.physics.fixed([0.0; 3], Physics::describe(piedmont_engine::rapier3d::prelude::ColliderBuilder::cuboid(800.0, 0.1, 800.0), Layer::Terrain, false));
    g.world.place(0.0, 0.0, 0.0);
    g
}
/// asked about the car, and only in `phase`; writes `value` in `column`
fn module(phase: u32, column: usize, value: &str) -> Vec<u8> {
    let at = 1024 + (HEAD + column) * 8;
    wat::parse_str(format!(r#"(module (memory (export "memory") 1)
        (func (export "pm_abi") (result i32) (i32.const 1))
        (func (export "pm_wants") (param i32 i32) (result i32) (i32.and (i32.eq (local.get 0) (i32.const 2)) (i32.eq (local.get 1) (i32.const {phase}))))
        (func (export "pm_buffer") (param i32) (result i32) (i32.const 1024))
        (func (export "pm_hook") (param i32 i32) (result i32) (f64.store (i32.const {at}) (f64.const {value})) (i32.const 1)))"#)).unwrap()
}
fn driven(modules: &[Vec<u8>]) -> Game {
    let mut g = slab();
    let mut m = Modules::default();
    for (i, b) in modules.iter().enumerate() { m.add(&format!("m{i}"), i as i32, b, 100_000).unwrap() }
    if !modules.is_empty() { g.world.host = Box::new(All::new(m)) }
    for _ in 0..180 { g.frame(1.0 / 60.0); }
    g
}
#[test]
fn several_modules_at_once_each_do_their_part() {
    const THROTTLE: usize = 14;
    const DVY: usize = 19;
    let (still, one, both) = (driven(&[]).world.here(), driven(&[module(0, THROTTLE, "1")]).world.here(), driven(&[module(0, THROTTLE, "1"), module(2, DVY, "0.2")]).world.here());
    assert!(still[0].abs() < 1.0, "{still:?}");
    assert!(one[0] > 20.0 && one[1] < 3.0, "{one:?}");
    assert!(both[0] > 1.0 && both[1] > 20.0, "{both:?}");
}
#[test]
fn a_module_that_fails_leaves_the_car_to_the_engine_and_is_named() {
    let (g, plain) = (driven(&[module(1, 18, "nan"), module(0, 14, "1")]), driven(&[module(0, 14, "1")]));
    assert_eq!(g.world.here().map(f64::to_bits), plain.world.here().map(f64::to_bits));
    let said = g.world.said.join("\n");
    assert!(said.contains("m0") && said.contains("not asked again") && !said.contains("m1"), "{said}");
}

/// Needs what `node rust/tools/build-script.mjs` makes: `cargo test -p piedmont-host -- --ignored`
#[test]
#[ignore = "needs rust/dist, from tools/build-script.mjs"]
fn a_typescript_game_brings_its_car_and_its_hook_in_both_engines() {
    let dist = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../dist"));
    let mut ends = vec![];
    for engine in ["v8", "quickjs"] {
        let mut g = slab();
        let p = live::attach(&mut g, &dist.join("games/sprint.ts"), dist, engine).unwrap();
        g.world.place(0.0, 0.0, 0.0);
        for _ in 0..120 { g.frame(1.0 / 60.0); }
        assert_eq!(g.world.car_def.as_ref().unwrap().id, "hopper", "{engine}");
        let low = g.world.here()[1];
        g.world.input.press("KeyW");
        g.world.input.press("ShiftLeft");
        let mut top = low;
        for _ in 0..120 { g.frame(1.0 / 60.0); top = top.max(g.world.here()[1]) }
        assert!(top > low + 0.4, "{engine}: from {low} to {top}");
        let s = p.borrow_mut().state(&mut g.world);
        assert!(s["error"].is_null(), "{engine}: {s}");
        ends.push(g.world.here().map(f64::to_bits));
    }
    assert_eq!(ends[0], ends[1], "V8 and QuickJS drove it to different places");
}

/// what `api.time` and its like do to the world, that a game that is left gives it back, and that another can begin after it
#[test]
#[ignore = "needs rust/dist, from tools/build-script.mjs"]
fn a_game_sets_the_hour_the_weather_and_what_is_shown_and_leaves() {
    use piedmont_engine::{looks::Knob, weather::Choice};
    let dist = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../dist"));
    let dir = std::env::temp_dir().join(format!("piedmont-looks-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("looks.ts");
    std::fs::write(&file, "import { defineGame } from '@apex/program'\nexport default defineGame({ title: 'Looks', setup(api) {\n  api.time('18:30'); api.weather('wet'); api.hide('traffic'); api.hide('hud'); api.show('hud')\n  api.preset({ EXPOSURE: 0.5, SEASON: 0 }, { over: 1 }); api.waypoint({ x: 10, y: 20 }, 'there'); api.modes.lock(true)\n  api.objectives.set([{ id: 'a', title: 'A', detail: 'here' }, { id: 'b', title: 'B' }]); api.objectives.select('b'); api.waypoint({ x: 10, y: 20 }, 'there')\n  api.modes.on('change', (e) => api.say(`now ${e.mode ?? 'nobody'}, was ${e.was ?? 'nobody'}`))\n  api.after(1.5, () => api.transport('fly')); api.after(2, () => api.transport('drive'))\n} })\n").unwrap();
    for engine in ["v8", "quickjs"] {
        let mut g = slab();
        let day = (g.world.date / 86_400_000.0).floor();
        live::attach(&mut g, &file, dist, engine).unwrap();
        let w = &mut g.world;
        // (half past six by the clocks of Maryland in October)
        assert_eq!(((w.date / 3_600_000.0).rem_euclid(24.0), (w.date / 86_400_000.0).floor()), (22.5, day), "{engine}");
        assert!(w.weather.choice == Choice::Overcast && w.hides("traffic") && !w.hides("hud") && w.rules.locked && w.board.pins.len() == 1 && w.board.waypoint.is_some(), "{engine}: {:?}", w.said);
        assert_eq!((w.board.pick, w.board.hints.as_slice(), w.board.todo.len()), (Some(1), ["here".to_string(), String::new()].as_slice(), 2), "{engine}");
        for _ in 0..30 { g.frame(1.0 / 60.0); }
        let half = g.world.numbers()[Knob::Exposure];
        assert!(half < 1.0 && half > 0.8, "{engine}: {half}");
        for _ in 0..70 { g.frame(1.0 / 60.0); }
        assert_eq!((g.world.numbers()[Knob::Exposure], g.world.season_asked(), g.world.fly.is_some()), (0.5, Some(0), true), "{engine}");
        for _ in 0..30 { g.frame(1.0 / 60.0); }
        let said = g.world.said.join("; ");
        assert!(g.world.fly.is_none() && said.contains("now nobody, was drive") && said.contains("now drive, was nobody"), "{engine}: {said}");
        // the next one takes its place, and what this one hid is there again
        let p = live::attach(&mut g, &dist.join("games/sprint.ts"), dist, engine).unwrap();
        assert!(!g.world.hides("traffic") && !g.world.rules.locked && g.world.board.pins.is_empty() && g.world.board.title == "Sprint", "{engine}");
        g.frame(1.0 / 60.0);
        assert!(p.borrow_mut().state(&mut g.world)["error"].is_null());
        piedmont_host::live::leave(&mut g.world);
        g.frame(1.0 / 60.0);
        assert!(g.world.board.title.is_empty() && g.world.board.marks.is_empty(), "{engine}");
    }
    std::fs::remove_dir_all(dir).unwrap();
}
/// Both are called a menu: the choices a game puts on the screen, and how the game's own menu looks while it is played.
#[test]
#[ignore = "needs rust/dist, from tools/build-script.mjs"]
fn a_game_shows_its_choices_and_dresses_the_menu() {
    let dist = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../dist"));
    let dir = std::env::temp_dir().join(format!("piedmont-choices-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("choices.ts");
    std::fs::write(&file, "import { defineGame } from '@apex/program'\nexport default defineGame({ title: 'Choices', setup(api) {\n  const bad = (globalThis as any).engine.menu('neon'); if (bad.length !== 1) throw new Error('nobody read the theme')\n  ;(globalThis as any).engine.menu('garage')\n  api.ui.menu({ title: 'Shop', items: [{ id: 'a', label: 'Lamp' }, { id: 'b', label: 'Oil', off: true }], pick: () => {} })\n} })\n").unwrap();
    for engine in ["v8", "quickjs"] {
        let mut g = slab();
        let p = live::attach(&mut g, &file, dist, engine).unwrap();
        g.frame(1.0 / 60.0);
        let s = p.borrow_mut().state(&mut g.world);
        assert!(s["error"].is_null(), "{engine}: {s}");
        let m = g.world.board.menu.as_ref().unwrap_or_else(|| panic!("{engine}: its choices are not shown: {:?}", g.world.said));
        assert_eq!((m.title.as_str(), m.rows.len()), ("Shop", 2), "{engine}");
    }
    std::fs::remove_dir_all(dir).unwrap();
}
/// a program's pistol is in the hand on foot, out of the window of a car off the street, and what it hits is hit
#[test]
#[ignore = "needs rust/dist, from tools/build-script.mjs"]
fn a_games_gun_is_held_out_of_the_window_and_fires() {
    use piedmont_engine::armout::Held;
    let dist = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../dist"));
    let file = std::env::temp_dir().join(format!("piedmont-gun-{}.ts", std::process::id()));
    std::fs::write(&file, "import { defineGame } from '@apex/program'\nexport default defineGame({ title: 'Gun', setup(api) {\n  api.weapons.sidearm('rifle'); let n = 0; api.weapons.on('fired', () => { n++; api.score.set(n) })\n} })\n").unwrap();
    for engine in ["v8", "quickjs"] {
        let mut g = slab();
        let p = live::attach(&mut g, &file, dist, engine).unwrap();
        for _ in 0..30 { g.frame(1.0 / 60.0); }
        g.world.arms.bare = g.world.car.as_ref().map(|c| c.body);
        // a crate ahead, which the rounds push
        let w = &mut g.world;
        let b = w.physics.bodies.insert(piedmont_engine::rapier3d::prelude::RigidBodyBuilder::dynamic().translation(piedmont_engine::rapier3d::prelude::Vector::new(25.0, 1.6, 0.0)));
        w.physics.colliders.insert_with_parent(Physics::describe(piedmont_engine::rapier3d::prelude::ColliderBuilder::cuboid(0.8, 1.5, 6.0).density(60.0), Layer::Prop, false), b, &mut w.physics.bodies);
        w.input.press("Space");
        for _ in 0..70 { g.frame(1.0 / 60.0); }
        let s = p.borrow_mut().state(&mut g.world);
        let (w, shots) = (&g.world, s["score"].as_f64().unwrap());
        assert!(s["error"].is_null() && w.arms.out.given.is_some_and(|g| g.0 == Held::Long) && (6.0..=10.0).contains(&shots), "{engine}: {s} {:?}", w.arms.out);
        assert_eq!(w.board.person.weapon, Some(("Rifle".into(), format!("{}", 30.0 - shots))), "{engine}");
        assert!(w.physics.bodies[b].translation().x > 25.05, "{engine}: {:?}", w.physics.bodies[b].translation());
        // out of the car it goes back
        g.world.input.release("Space");
        g.world.set_mode("walk-third", None).unwrap();
        for _ in 0..10 { g.frame(1.0 / 60.0); }
        assert!(g.world.arms.out.given.is_none() && g.world.board.person.weapon.is_none(), "{engine}: {:?}", g.world.arms.out);
        piedmont_host::live::leave(&mut g.world);
        assert!(!g.world.arms.out.game);
    }
    std::fs::remove_file(file).unwrap();
}
/// how the player is and what is in the hand comes over as it is, and goes with the game
#[test]
#[ignore = "needs rust/dist, from tools/build-script.mjs"]
fn a_games_health_breath_and_weapon_are_known_to_the_engine() {
    let dist = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../dist"));
    let file = std::env::temp_dir().join(format!("piedmont-person-{}.ts", std::process::id()));
    std::fs::write(&file, "import { defineGame } from '@apex/program'\nexport default defineGame({ title: 'Person', setup(api) {\n  api.transport('walk-third'); api.fight.allow(true); api.magic.teach('spark'); api.magic.teach('ward'); api.weapons.give('pistol', 30)\n  api.after(1, () => { api.magic.tune({ now: 5, regen: 0 }); api.health.set(35) })\n} })\n").unwrap();
    for engine in ["v8", "quickjs"] {
        let mut g = slab();
        let p = live::attach(&mut g, &file, dist, engine).unwrap();
        for _ in 0..30 { g.frame(1.0 / 60.0); }
        let s = p.borrow_mut().state(&mut g.world);
        let b = g.world.board.person.clone();
        assert!(s["error"].is_null() && b.health == Some(1.0) && b.breath == Some(1.0) && !b.danger, "{engine}: {s} {b:?}");
        assert_eq!((b.weapon, b.spells.iter().map(|s| (s.name.as_str(), s.picked, s.dear)).collect::<Vec<_>>()), (Some(("Pistol".into(), "15 / 30".into())), vec![("Spark", true, false), ("Ward", false, false)]), "{engine}");
        for _ in 0..60 { g.frame(1.0 / 60.0); }
        let b = &g.world.board.person;
        assert!(b.health == Some(0.25) && b.breath == Some(0.05) && b.spells.iter().all(|s| s.dear), "{engine}: {b:?}");
        piedmont_host::live::leave(&mut g.world);
        assert_eq!(g.world.board.person, Default::default());
    }
    std::fs::remove_file(file).unwrap();
}
/// every game in the menu's list begins, in both engines, and plays for ten seconds
#[test]
#[ignore = "needs rust/dist, from tools/build-script.mjs"]
fn every_game_of_the_list_begins() {
    let dist = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../dist"));
    let list: serde_json::Value = serde_json::from_str(include_str!("../../../tools/games.json")).unwrap();
    for one in list.as_array().unwrap() { for engine in ["v8", "quickjs"] {
        let mut g = slab();
        let p = live::attach(&mut g, &dist.join(format!("games/{}.ts", one["id"].as_str().unwrap())), dist, engine).unwrap();
        for _ in 0..600 { g.frame(1.0 / 60.0); }
        let s = p.borrow_mut().state(&mut g.world);
        assert!(s["error"].is_null() && g.world.board.title == one["title"].as_str().unwrap(), "{engine}: {s} {:?}", g.world.said);
    } }
}
/// lamplighters, scuffle and sprint to the end on a real map, by the hand in `script/played.ts` that `tools/play-games.mjs` gives the web's
#[test]
#[ignore = "needs rust/dist and a map in PIEDMONT_MAP"]
fn played_to_the_end() {
    use piedmont_engine::Kind;
    let dist = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../dist"));
    // (a map that is one piece, and two that are read a square at a time; every game that is offered)
    let maps = std::env::var("PIEDMONT_MAP").map_or(["crofton-world", "crofton-bowie-md", "dc-beltway"].map(|m| format!("/workspace/piedmont/data/sites/{m}")).to_vec(), |m| vec![m]);
    let list: serde_json::Value = serde_json::from_str(include_str!("../../../tools/games.json")).unwrap();
    let games: Vec<&str> = list.as_array().unwrap().iter().filter_map(|g| g["id"].as_str()).collect();
    assert!(games.len() > 2, "{games:?}");
    let mut wrong = vec![];
    for (map, id) in maps.iter().flat_map(|m| games.iter().map(move |g| (m, *g))) {
        let mode = if id == "sprint" { "drive" } else { "walk-third" };
        let site = piedmont_os::map(&piedmont_os::Place::find(&map, None).unwrap()).unwrap().0;
        let mut g = Game::new(piedmont_engine::Start { vehicle: mode.into(), ..Default::default() }, Some(site)).unwrap();
        g.world.patient = true;
        g.ready(true).unwrap();
        let p = live::attach(&mut g, &dist.join(format!("played/{id}.ts")), dist, "v8").unwrap();
        let mut i = 0;
        while i < 900 * 60 && g.world.board.end.is_none() {
            let t = f64::from(i) / 60.0;
            let mark = |k: Kind, tall: bool| g.world.board.marks.iter().find(|m| m.kind == k && (m.half[1] > 20.0) == tall).map(|m| m.at);
            let to = if id == "scuffle" { if i == 120 { mark(Kind::Friend, false).map(|a| [a[0] + 2.0, a[1] - 0.75, a[2]]) } else { None } } else if t % 12.0 > 6.0 { mark(Kind::Thing, true).map(|a| [a[0], a[1] - 30.0, a[2]]) } else { None };
            if let Some(to) = to { if let Some(r) = &mut g.world.rider { r.state.at = to; r.state.vel = [0.0; 3] } else { g.world.set_down(to, 0.0) } }
            g.frame(1.0 / 60.0);
            i += 1;
        }
        let s = p.borrow_mut().state(&mut g.world);
        println!("ENGINE {map} {id} {:.1} s, {:?} {s}", f64::from(i) / 60.0, g.world.board.end);
        if !s["error"].is_null() || s["outcome"] != "win" { wrong.push(format!("{map} {id}: {s}")) }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}
/// a program hits cars one at a time, sets a blast off and hears of all of it; and what it set of the weapons goes with it
#[test]
#[ignore = "needs rust/dist and a map in PIEDMONT_MAP"]
fn a_game_hits_the_traffic_and_hears_of_it() {
    let dist = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../dist"));
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-world".into());
    let file = std::env::temp_dir().join(format!("piedmont-hits-{}.ts", std::process::id()));
    std::fs::write(&file, "import { defineGame } from '@apex/program'\nexport default defineGame({ title: 'Hits', setup(api) {\n  api.traffic.onHit((e) => api.say(`${e.weapon} ${e.effect} ${Math.round(e.force)}`))\n  api.say(`w ${api.physics.weapons({ missileRadius: 19 }).missileRadius}`)\n  api.after(1, () => { const c = api.traffic.cars({ radius: 900 }); api.say(`hit ${api.traffic.hit(c[0].entity, { force: 10 })} ${api.traffic.hit(c[1].entity, { force: 26, lift: 0 })} ${api.traffic.hit(c[2].entity, { force: 40, lift: 2 })} ${api.traffic.hit(99999, { force: 9 })}`) })\n  api.after(2, () => { const c = api.traffic.cars({ radius: 900 }); api.say(`lie ${c.filter((x) => x.loose).length}`); const d = c.find((x) => !x.loose)!; api.say(`moved ${api.physics.explode({ x: d.x, y: d.y, z: d.z }, { radius: 8, impulse: 30 }) > 0}`) })\n} })\n").unwrap();
    let site = piedmont_os::map(&piedmont_os::Place::find(&map, None).unwrap()).unwrap().0;
    let mut g = Game::new(piedmont_engine::Start::default(), Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    for _ in 0..120 { g.frame(1.0 / 60.0); }
    // near somebody who drives: what is thrown far from the player is not kept
    let c = g.world.traffic.as_ref().unwrap().t.d.cars.iter().find(|c| !c.out).map(|c| [c.x + 25.0, -c.y]).unwrap();
    g.world.place(c[0], c[1], 0.0);
    live::attach(&mut g, &file, dist, "v8").unwrap();
    for _ in 0..180 { g.frame(1.0 / 60.0); }
    let said = g.world.said.join("; ");
    println!("{said}");
    for s in ["w 19", "hit swerve loose launched null", "program swerve 10", "program loose 26", "program launched 40", "moved true", "blast launched"] { assert!(said.contains(s), "{s}: {said}") }
    // (how many lie there depends on how near the traffic was)
    assert!(!said.contains("lie 0"), "{said}");
    assert_eq!(g.world.arms.numbers.blast.reach, 19.0);
    piedmont_host::live::leave(&mut g.world);
    assert_eq!(g.world.arms.numbers, Default::default());
    std::fs::remove_file(file).unwrap();
}

/// a map's files one or two to a picture, in one order or another
struct Shuffled { at: piedmont_os::Place, order: usize, given: usize, out: Vec<piedmont_engine::files::Work<piedmont_engine::site::Ground>> }
impl piedmont_engine::files::Files<piedmont_engine::site::Ground> for Shuffled {
    fn want(&mut self, w: piedmont_engine::files::Work<piedmont_engine::site::Ground>) { self.out.push(w) }
    fn arrived(&mut self, wait: bool) -> Option<piedmont_engine::site::Ground> {
        self.given += 1;
        if self.out.is_empty() || !wait && self.given % 3 == 0 { return None }
        let w = self.out.remove(match self.order { 0 => 0, 1 => self.out.len() - 1, n => self.given * n % self.out.len() });
        let bytes = w.name.as_ref().map_or(Ok(vec![]), |n| self.at.read(n));
        Some(w.make(bytes).finish())
    }
}
/// The same seed at the same place is the same streets, lights and roofs, whichever square of the map comes first: for a game that asks and for one
/// that was written for a map that is all there. One that wants to begin before that may.
#[test]
#[ignore = "needs rust/dist and a map in squares in PIEDMONT_MAP"]
fn the_same_seed_is_the_same_places_whatever_comes_first() {
    let dist = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../dist"));
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-bowie-md".into());
    let file = std::env::temp_dir().join(format!("piedmont-order-{}.ts", std::process::id()));
    std::fs::write(&file, r#"import { defineGame } from '@apex/program'
export default defineGame({ title: 'Order', async setup(api) {
  const tell = (what, list) => api.say(`= ${what}: ${list.map((p) => (p ? `${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.yaw_deg.toFixed(0)}` : 'none')).join(', ')}`)
  api.places.seed(7)
  const me = api.player(), lights = [api.places.find('road', { max: 40 })]
  for (let i = 0; i < 5; i++) lights.push(lights[i] && api.places.along(lights[i], 45))
  tell('lights', lights); tell('roads', api.places.several('road', 5)); tell('roofs', api.places.several('roof', 3))
  const all = [['asked roads', api.ask.several('road', 5, { within: 500 })], ['asked roofs', api.ask.several('roof', 3, { within: 900 })], ['far road', api.ask.several('road', 2, { near: { x: me.x + 2500, y: me.y }, within: 300 })], ['too far', api.ask.several('road', 1, { within: 9000 })]]
  await Promise.all(all.map(async ([what, q]) => { const a = await q; if (a.is === 'yes') tell(what, a.found); else api.say(`= ${what}: ${a.reason}`) }))
  api.say('done')
} })
"#).unwrap();
    let place = piedmont_os::Place::find(&map, None).unwrap();
    let mut first: Option<Vec<String>> = None;
    for order in [0, 1, 7, 13] {
        let (text, at) = place.open().unwrap();
        let site = piedmont_engine::site::Site::read(text, Default::default(), Box::new(Shuffled { at, order, given: 0, out: vec![] })).unwrap();
        assert!(site.pieces(), "{map} is in one piece");
        // (it begins with nothing of the map here)
        let mut g = Game::new(piedmont_engine::Start::default(), Some(site)).unwrap();
        live::attach(&mut g, &file, dist, "v8").unwrap();
        let mut i = 0;
        while i < 120 * 60 && !g.world.said.iter().any(|s| s == "done") { g.frame(1.0 / 60.0); i += 1 }
        let mut said: Vec<String> = g.world.said.iter().filter(|s| s.starts_with("= ")).cloned().collect();
        said.sort();
        println!("order {order}: {:.1} s\n{}", f64::from(i) / 60.0, said.join("\n"));
        assert_eq!(said.len(), 7, "{:?}", g.world.said);
        assert!(said.iter().all(|s| !s.contains("none") && (s.contains("too far") || s.contains(", "))), "{said:?}");
        assert!(said.iter().any(|s| s == "= too far: too-far"), "{said:?}");
        match &first { None => first = Some(said), Some(f) => assert_eq!(&said, f, "order {order}") }
    }
    std::fs::remove_file(file).unwrap();
}
/// a game with nowhere to put anything says why, and ends
#[test]
#[ignore = "needs rust/dist, from tools/build-script.mjs"]
fn a_game_that_can_place_nothing_says_so_and_ends() {
    let dist = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../dist"));
    for engine in ["v8", "quickjs"] {
        let mut g = slab();
        let p = live::attach(&mut g, &dist.join("games/sprint.ts"), dist, engine).unwrap();
        for _ in 0..60 { g.frame(1.0 / 60.0); }
        let s = p.borrow_mut().state(&mut g.world);
        assert!(s["error"].is_null() && s["outcome"] == "abandoned" && g.world.board.end.is_some(), "{engine}: {s}");
        assert!(g.world.said.iter().any(|s| s.contains("Sprint needs a street")), "{engine}: {:?}", g.world.said);
    }
}

/// Every file comes `late` s after it was asked for. Two squares: a bakery and a street, and a street further on; `bad`: what never does well
struct Shelf { now: std::rc::Rc<std::cell::Cell<f64>>, late: f64, bad: &'static str, out: Vec<(f64, piedmont_engine::files::Work<piedmont_engine::site::Ground>)> }
impl piedmont_engine::files::Files<piedmont_engine::site::Ground> for Shelf {
    fn want(&mut self, w: piedmont_engine::files::Work<piedmont_engine::site::Ground>) { let late = if w.name.is_none() { 0.0 } else { self.late }; self.out.push((self.now.get() + late, w)) }
    fn arrived(&mut self, _: bool) -> Option<piedmont_engine::site::Ground> {
        use serde_json::json;
        let w = self.out.remove(self.out.iter().position(|o| o.0 <= self.now.get())?).1;
        let road = |id: &str, x: f64, l: f64| serde_json::json!({ "id": id, "name": id, "highway": "residential", "lanes": 2, "coords": [[x, 100, 30], [x + l, 100, 30]], "length_m": l });
        let b = match w.name.as_deref() {
            None => Ok(json!(null)),
            Some(n) if !n.starts_with("vt/") || !self.bad.is_empty() && n.contains(self.bad) => Err("no answer".into()),
            Some(n) if n.ends_with("/0_0.json") => Ok(serde_json::json!({ "branches": [road("First", 100.0, 300.0), road("Join", 400.0, 590.0)], "pois": [{ "kind": "shop=bakery", "name": "Crumb", "x": 250, "y": 130 }] })),
            Some(_) => Ok(serde_json::json!({ "branches": [road("Second", 1000.0, 300.0)] })),
        };
        Some(w.make(b.map(|v| v.to_string().into_bytes())).finish())
    }
}
/// A program asks once and has its answers when the map has come, in both engines; it plays on meanwhile, and one that is left hears no more
#[test]
#[ignore = "needs rust/dist, from tools/build-script.mjs"]
fn a_games_questions_wait_for_the_map_in_both_engines() {
    use serde_json::json;
    let dist = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../dist"));
    let file = std::env::temp_dir().join(format!("piedmont-questions-{}.ts", std::process::id()));
    std::fs::write(&file, "import { defineGame } from '@apex/program'\nexport default defineGame({ title: 'Questions', early: true, async setup(api) {\n  let n = 0; api.each(() => { n++ })\n  const tell = async (what, q) => { const a = await q; api.say(`${what} ${a.is} ${a.is === 'yes' ? (a.found.name ?? 'ground') : a.reason} ${n > 60 ? 'later' : 'at once'}`) }\n  await Promise.all([tell('street', api.ask.street()), tell('shop', api.ask.shop({ kind: 'bakery' })), tell('bank', api.ask.shop({ kind: 'bank' })), tell('far', api.ask.street({ near: { x: 90000, y: 0 } })), tell('rush', api.ask.level('evening')), tell('errands', api.ask.level('errands')), tell('none', api.ask.level('nonsense')), tell('sea', api.ask.ground({ x: 1e6, y: 0 }))])\n  api.say('all answered')\n} })\n").unwrap();
    let b = piedmont_core::geo::tile_bounds(14, 9401, 4641);
    let list: Vec<_> = (0..9).map(|i| json!({ "z": 14, "x": 9400 + i % 3, "y": 4640 + i / 3, "dem": { "zmin": 20, "zscale": 1 }, "naip": false })).collect();
    let map = json!({ "slug": "x", "bbox": [-2000, -2000, 2000, 2000], "frame": { "anchor": { "lon": (b[0] + b[2]) / 2.0, "lat": (b[1] + b[3]) / 2.0, "h": 0 } }, "layers": { "pyramid": { "dir": "pyr", "zmax": 14, "zmin": 14, "list": list } }, "vt": { "dir": "vt/0", "size_m": 1000, "cells": [{ "x": 0, "y": 0 }, { "x": 1, "y": 0 }] } }).to_string();
    for (bad, want) in [
        ("", vec!["street yes First later", "shop yes Crumb later", "bank no no-shop later", "far unknown too-far later", "rush yes Home through the rush hour later", "errands no no-errands later", "none no no-level at once", "sea no no-ground at once"]),
        // (nothing of it can be read: nobody knows, and it is not waited for for ever)
        ("vt/", vec!["street unknown not-loaded later", "shop unknown not-loaded later", "bank unknown not-loaded later", "far unknown not-loaded later", "rush unknown not-loaded later", "errands unknown not-loaded later", "none no no-level at once", "sea no no-ground at once"]),
    ] {
        for engine in ["v8", "quickjs"] {
            let now = std::rc::Rc::new(std::cell::Cell::new(0.0));
            let start = || {
                let mut g = slab();
                now.set(0.0);
                g.world.site = Some(piedmont_engine::site::Site::read(map.clone(), Default::default(), Box::new(Shelf { now: now.clone(), late: 3.0, bad, out: vec![] })).unwrap());
                live::attach(&mut g, &file, dist, engine).unwrap();
                g
            };
            let turn = |g: &mut Game| { now.set(now.get() + 1.0 / 30.0); g.frame(1.0 / 30.0); };
            let answers = |g: &Game| { let mut v: Vec<String> = g.world.said.iter().filter(|s| matches!(s.split(' ').nth(1), Some("yes" | "no" | "unknown"))).cloned().collect(); v.sort(); v };
            let mut g = start();
            while now.get() < 200.0 && !g.world.said.iter().any(|s| s == "all answered") { turn(&mut g) }
            let mut want = want.clone();
            want.sort_unstable();
            println!("{engine}, bad \"{bad}\": answered after {:.1} s", now.get());
            assert_eq!(answers(&g), want, "{engine}, bad \"{bad}\": {:?}", g.world.said);
            // one that is left before the map has come is told nothing
            let mut g = start();
            for _ in 0..30 { turn(&mut g) }
            let before = answers(&g).len();
            live::leave(&mut g.world);
            for _ in 0..600 { turn(&mut g) }
            assert_eq!((before, answers(&g).len()), (2, 2), "{engine}: {:?}", g.world.said);
        }
    }
    std::fs::remove_file(file).unwrap();
}
