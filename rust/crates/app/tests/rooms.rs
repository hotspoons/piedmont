//! Into real houses on a real map: somebody walks up to a door, it opens, they go in, and there is a floor under them and a
//! wall round them; and pictures of it for whoever wants to look.
use piedmont::{engine::{site::Site, Game, Start, World}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::Dress;
use std::path::PathBuf;

const SIZE: [u32; 2] = [960, 600];
const DT: f64 = 1.0 / 60.0;

/// `BOXES`: in the houses of somebody else (piedmont-make's example), put in as a plugin would; `RAYS`: how the ray tracer is set, if it is to draw them; `AT`: east,north; `MOST`: how many doors; `GARAGE`: those of garages, and no others; `PICTURES`: where they go
#[test]
#[ignore = "needs a baked map and a card, or VK_DRIVER_FILES with one of software"]
fn one_can_walk_in_at_the_doors() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
    let at: Vec<f64> = std::env::var("AT").map_or(vec![0.0, 0.0], |a| a.split(',').map(|v| v.parse().unwrap()).collect());
    let most: usize = std::env::var("MOST").ok().and_then(|m| m.parse().ok()).unwrap_or(12);
    let garage = std::env::var("GARAGE").is_ok();
    let hour: f64 = std::env::var("HOUR").ok().and_then(|m| m.parse().ok()).unwrap_or(14.0);
    let out = std::env::var("PICTURES").ok().map(PathBuf::from);
    let (site, files): (Site, Place) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let mut g = Game::new(Start { traffic: 0, at: Some([at[0], -at[1]]), vehicle: "walk-third".into(), ..Start::default() }, Some(site)).unwrap();
    g.registry.now = piedmont_os::now;
    g.world.patient = true;
    g.ready(true).unwrap();
    if std::env::var("BOXES").is_ok() { g.world.makers.put(piedmont::make::Layer::Plugin, "building", "boxes", Default::default(), std::sync::Arc::new(piedmont::make::boxes::Boxes)) }
    g.world.date = piedmont::engine::by_the_sun(20_741, hour, g.world.site.as_ref().unwrap().place[0]);
    let knobs = std::rc::Rc::new(std::cell::RefCell::new(piedmont_rays::Knobs::default()));
    if let Ok(r) = std::env::var("RAYS") { let mut k = knobs.borrow_mut(); k.on = true; for w in r.split(',') { k.say(w).unwrap() } }
    let traced = knobs.borrow().on;
    let (gpu, can) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, traced).unwrap();
    let mut s = gpu::scene(&gpu, COLOR, &can, &knobs);
    let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), 200.0, 1).with(&g.world.makers);
    let canvas = gpu.canvas(SIZE);
    let view = canvas.create_view(&Default::default());
    let look = |g: &mut Game, s: &mut Scene, name: String, from: [f64; 3], to: [f64; 3]| {
        let Some(d) = &out else { return };
        let was = g.world.camera.clone();
        let c = &mut g.world.camera;
        (c.eye, c.at, c.up, c.fov) = (from, to, [0.0, 1.0, 0.0], 70.0);
        let mut sun = piedmont_view::light::Sun::default();
        for _ in 0..if traced { 20 } else { 8 } { piedmont_view::draw(&gpu, s, &mut sun, &g.world, None, None, &view, SIZE); gpu::finish(&gpu).unwrap() }
        gpu::shot(&gpu, &canvas, &d.join(name)).unwrap();
        g.world.camera = was;
    };
    for _ in 0..30 { g.frame(DT); dress.sync(&gpu, &mut s, g.world.site.as_mut(), true) }
    let (mut tried, mut inside, mut stuck) = (0, 0, vec![]);
    let here = g.world.here();
    let mut homes: Vec<[f64; 2]> = g.world.site.as_ref().unwrap().homes(here[0], here[2], 300.0).map(|b| b.mid).collect();
    homes.sort_by(|a, b| (a[0] - here[0]).hypot(a[1] - here[2]).total_cmp(&(b[0] - here[0]).hypot(b[1] - here[2])));
    'next: for mid in homes {
        if tried >= most { break }
        let id = mid.map(f64::to_bits);
        // beside it, until it is hollow
        let up = g.world.ground(mid[0] + 14.0, mid[1]).unwrap_or(0.0);
        if let Some(r) = &mut g.world.rider { r.state.at = [mid[0] + 14.0, up + 0.1, mid[1]]; r.state.vel = [0.0; 3] }
        for i in 0.. { g.frame(DT); dress.sync(&gpu, &mut s, g.world.site.as_mut(), true); if g.world.site.as_ref().unwrap().doors.hollow(id) { break } if i > 90 { continue 'next } }
        let mut first = true;
        let home = g.world.site.as_ref().unwrap().doors.open[&id].home.clone();
        for (k, d) in home.doors.iter().enumerate().filter(|d| d.1.garage == garage) {
            tried += 1;
            let spot = |out: f64| [d.at[0] + d.out[0] * out, d.at[1] + 0.05, d.at[2] + d.out[1] * out];
            let from = spot(3.2);
            let from = [from[0], g.world.level(from[0], from[2], from[1] + 2.0).unwrap_or(from[1]) + 0.05, from[2]];
            let yaw = (-d.out[0]).atan2(d.out[1]);
            if let Some(r) = &mut g.world.rider { r.state.at = from; r.state.vel = [0.0; 3]; r.state.look = [yaw, 0.0]; r.state.yaw = yaw }
            if first { look(&mut g, &mut s, format!("{tried:02}-shut.png"), [spot(6.0)[0], d.at[1] + 1.8, spot(6.0)[2]], [d.at[0], d.at[1] + 1.2, d.at[2]]) }
            let mut got = false;
            for i in 0..240 {
                g.world.input.press("KeyW");
                if let Some(r) = &mut g.world.rider { r.state.look = [yaw, 0.0] }
                g.frame(DT);
                dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
                if i == (if garage { 110 } else { 60 }) && first { look(&mut g, &mut s, format!("{tried:02}-open.png"), [spot(6.0)[0], d.at[1] + 1.8, spot(6.0)[2]], [d.at[0], d.at[1] + 1.2, d.at[2]]) }
                let p = g.world.here();
                if g.world.site.as_ref().unwrap().doors.room(p).is_some() && (p[0] - d.at[0]) * d.out[0] + (p[2] - d.at[2]) * d.out[1] < -0.8 { got = true; break }
            }
            if got {
                inside += 1;
                // (whoever went in goes out of the picture)
                if let Some(r) = &mut g.world.rider { r.state.at = spot(-0.3) }
                g.world.input.release("KeyW");
                for _ in 0..2 { g.frame(DT); }
                let (a, b) = (spot(-1.1), spot(-6.0));
                look(&mut g, &mut s, format!("{tried:02}-in.png"), [a[0], d.at[1] + 1.65, a[2]], [b[0], d.at[1] + 1.2, b[2]]);
                first = false;
            } else { stuck.push((mid.map(f64::round), k, g.world.here().map(|v| (v * 10.0).round() / 10.0), d.at.map(|v| (v * 10.0).round() / 10.0), d.kind)) }
        }
    }
    println!("{inside} of {tried} doors let somebody in; not: {stuck:?}");
    assert!(tried > 0 && inside * 10 >= tried * 9);
}

/// Up the steps to a porch with W, at houses that nobody opens up: their rooms are never asked for here. `false`: with the steps taken away, how it was when they came with the rooms.
#[test]
#[ignore = "needs a baked map and a card, or VK_DRIVER_FILES with one of software"]
fn a_porch_carries_whoever_walks_up_to_it() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
    let walk = |solid: bool| -> (usize, usize) {
        let (site, files): (Site, Place) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
        let mut g = Game::new(Start { traffic: 0, at: Some([0.0, 0.0]), vehicle: "walk-third".into(), ..Start::default() }, Some(site)).unwrap();
        g.world.patient = true;
        g.ready(true).unwrap();
        let knobs = std::rc::Rc::new(std::cell::RefCell::new(piedmont_rays::Knobs::default()));
        let (gpu, can) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
        let mut s = gpu::scene(&gpu, COLOR, &can, &knobs);
        let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), 200.0, 1).with(&g.world.makers);
        dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
        let (here, site) = (g.world.here(), g.world.site.as_ref().unwrap());
        let near = |p: [f64; 2], q: [f64; 2]| (p[0] - q[0]).hypot(p[1] - q[1]);
        let stone: Vec<_> = site.tiles.values().filter_map(|t| t.posts.get()).flat_map(|p| p.all().copied()).filter(|p| p.made == piedmont::engine::stand::Made::Stone && p.run != [0.0; 2] && p.hold.is_infinite() && near(p.at, [here[0], here[2]]) < 220.0).collect();
        // a porch's floor, with the steps that go down from it
        let mut ways = vec![];
        for p in stone.iter().filter(|p| (p.r - 0.85).abs() < 1e-6) {
            let l = p.run[0].hypot(p.run[1]);
            let side = |q: [f64; 2]| ((q[1] - p.at[1]) * p.run[0] - (q[0] - p.at[0]) * p.run[1]) / l;
            let Some(low) = stone.iter().filter(|q| (q.r - 0.15).abs() < 1e-6 && near(q.at, p.at) < 5.0 && q.y + q.high < p.y + p.high).max_by(|a, b| side(a.at).abs().total_cmp(&side(b.at).abs())) else { continue };
            let o = side(low.at).signum();
            ways.push((*p, low.at, [-p.run[1] / l * o, p.run[0] / l * o]))
        }
        ways.sort_by(|a, b| near(a.0.at, [here[0], here[2]]).total_cmp(&near(b.0.at, [here[0], here[2]])));
        if !solid { g.world.solid.gone.extend(stone.iter().map(|p| piedmont::engine::solid::foot(p.at))) }
        let (mut tried, mut up) = (0, 0);
        for (p, low, out) in ways.into_iter().take(12) {
            let from = [low[0] + out[0] * 1.6, low[1] + out[1] * 1.6];
            let Some(y) = g.world.ground(from[0], from[1]) else { continue };
            let yaw = (-out[0]).atan2(out[1]);
            if let Some(r) = &mut g.world.rider { r.state.at = [from[0], y + 0.05, from[1]]; r.state.vel = [0.0; 3]; r.state.look = [yaw, 0.0]; r.state.yaw = yaw }
            for _ in 0..30 { g.frame(DT); }
            tried += 1;
            let mut best = f64::MIN;
            for _ in 0..180 {
                g.world.input.press("KeyW");
                if let Some(r) = &mut g.world.rider { r.state.look = [yaw, 0.0] }
                g.frame(DT);
                let h = g.world.here();
                let along = (h[0] - p.at[0]) * out[0] + (h[2] - p.at[1]) * out[1];
                if along.abs() < 0.6 { best = best.max(h[1]) }
            }
            g.world.input.release("KeyW");
            assert!(g.world.site.as_ref().unwrap().doors.open.is_empty(), "nobody opens a house here");
            println!("solid {solid}: {:.2} m under the porch's floor", p.y + p.high - best);
            if (p.y + p.high - best).abs() < 0.06 { up += 1 }
        }
        (up, tried)
    };
    let (without, with) = (walk(false), walk(true));
    println!("on the porch: {} of {} without its steps, {} of {} with them", without.0, without.1, with.0, with.1);
    assert!(with.1 >= 5 && with.0 * 10 >= with.1 * 9 && without.0 * 4 < without.1);
}

/// What porches and steps cost, and that nobody catches on them: none stands on a road, and a car that is thrown at one drives away again as it does without them. `AT`: east,north; `THROW`: how many cars
#[test]
#[ignore = "needs a baked map and a card, or VK_DRIVER_FILES with one of software"]
fn steps_are_few_and_nobody_catches_on_them() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
    let at: Vec<f64> = std::env::var("AT").map_or(vec![0.0, 0.0], |a| a.split(',').map(|v| v.parse().unwrap()).collect());
    let most: usize = std::env::var("THROW").ok().and_then(|m| m.parse().ok()).unwrap_or(12);
    let stone = |p: &piedmont::engine::stand::Post| p.made == piedmont::engine::stand::Made::Stone && p.run != [0.0; 2] && p.hold.is_infinite();
    let run = |solid: bool| -> [usize; 3] {
        let (site, files): (Site, Place) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
        let mut g = Game::new(Start { traffic: 0, at: Some([at[0], -at[1]]), ..Start::default() }, Some(site)).unwrap();
        g.world.patient = true;
        g.ready(true).unwrap();
        let knobs = std::rc::Rc::new(std::cell::RefCell::new(piedmont_rays::Knobs::default()));
        let (gpu, can) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
        let mut s = gpu::scene(&gpu, COLOR, &can, &knobs);
        let mut dress = Dress::new(Box::new(Disk::new(&files, "scene")), 200.0, 1).with(&g.world.makers);
        dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
        let site = g.world.site.as_ref().unwrap();
        let mut steps = vec![];
        let (mut all, mut fullest) = ([0; 2], [0; 2]);
        for t in site.tiles.values() {
            let Some(p) = t.posts.get() else { continue };
            let mine: Vec<_> = p.all().filter(|p| stone(p)).copied().collect();
            all = [all[0] + mine.len(), all[1] + p.len()];
            if mine.len() > fullest[0] { fullest = [mine.len(), p.len()] }
            steps.extend(mine)
        }
        // how far each corner of one is from the edge of a road: less than nothing on it
        let far = |p: &piedmont::engine::stand::Post| {
            let l = p.run[0].hypot(p.run[1]);
            let n = [-p.run[1] / l * p.r, p.run[0] / l * p.r];
            [[1.0, 1.0], [1.0, -1.0], [-1.0, 1.0], [-1.0, -1.0], [0.0, 0.0]].iter().filter_map(|k| site.roads.edge_in(p.at[0] + p.run[0] * k[0] + n[0] * k[1], p.at[1] + p.run[1] * k[0] + n[1] * k[1], 30.0, |_| true)).map(|h| h.d).fold(f64::MAX, f64::min)
        };
        let mut near: Vec<_> = steps.iter().map(|p| (far(p), *p)).collect();
        near.sort_by(|a, b| a.0.total_cmp(&b.0));
        let on = near.iter().filter(|n| n.0 < 0.0).count();
        if solid {
            println!("{} steps among {} things that stand, on {} tiles; the fullest has {} of {}; a Post is {} bytes", all[0], all[1], site.tiles.len(), fullest[0], fullest[1], std::mem::size_of::<piedmont::engine::stand::Post>());
            println!("on a road: {on}; within 1 m of one: {}; within 3 m: {}; the nearest {:?}", near.iter().filter(|n| n.0 < 1.0).count(), near.iter().filter(|n| n.0 < 3.0).count(), near.iter().take(4).map(|n| (n.0 * 100.0).round() / 100.0).collect::<Vec<_>>())
        } else { g.world.solid.gone.extend(steps.iter().map(|p| piedmont::engine::solid::foot(p.at))) }
        let (mut tried, mut away, mut live) = (0, 0, 0);
        for (_, p) in near.into_iter().filter(|n| (n.1.r - 0.85).abs() < 1e-6).take(most) {
            let l = p.run[0].hypot(p.run[1]);
            let site = g.world.site.as_ref().unwrap();
            // out of the house's front: the side that is in no house
            let Some(out) = [1.0, -1.0].map(|o| [-p.run[1] / l * o, p.run[0] / l * o]).into_iter().find(|n| !site.inside(p.at[0] + n[0] * 2.0, p.at[1] + n[1] * 2.0, 0.0) && !site.inside(p.at[0] + n[0] * 9.0, p.at[1] + n[1] * 9.0, 2.5)) else { continue };
            g.world.place(p.at[0] + out[0] * 9.0, p.at[1] + out[1] * 9.0, (-out[0]).atan2(out[1]));
            for _ in 0..40 { g.frame(DT); }
            live = live.max(g.world.solid.posts());
            tried += 1;
            let World { car: Some(c), physics, .. } = &mut g.world else { panic!("no car") };
            c.shove(physics, [-out[0] * 11.0, 3.0, -out[1] * 11.0], [0.0, 1.5, 0.0]);
            for _ in 0..240 { g.frame(DT); }
            let (lay, _) = g.world.car_pose();
            for _ in 0..240 { g.world.input.press("KeyS"); g.frame(DT); }
            g.world.input.release("KeyS");
            let (now, _) = g.world.car_pose();
            assert!(now.iter().all(|v| v.is_finite()));
            let went = (now[0] - lay[0]).hypot(now[2] - lay[2]);
            if went > 3.0 { away += 1 } else { println!("solid {solid}: it went {went:.2} m") }
        }
        println!("solid {solid}: {away} of {tried} cars drove away; at most {live} things solid at once");
        [tried, away, on]
    };
    let (without, with) = (run(false), run(true));
    assert!(with[2] == 0, "{} steps on a road", with[2]);
    assert!(with[0] >= 5.min(most) && with[1] + 1 >= without[1], "{without:?} {with:?}");
}
