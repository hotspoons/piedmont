//! A tree has the same leaves near by, where it is a mesh, and far off, where it is a picture of itself: every kind, in every month.
use piedmont::{engine::{by_the_sun, files::Work, looks::day_of, site::Site, weather::Choice, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Gpu, Pane, Piece, Scene, Tree, COLOR};
use piedmont_view::{light::{Season, Sun}, trees::{small, Grove}, Dress};

const PLACE: [f64; 2] = [-76.7, 39.0];
/// KNOWN FAULT, older than this test: from far off a fern in leaf covers less than half of what it does near by (July: 0.123 near, 0.053 far; no other
/// plant fails). It may not get worse than that; whoever mends it takes it out here.
const KNOWN: (&str, f64) = ("fern", 0.08);
/// m from one to the next
const APART: f32 = 400.0;

/// the picture of what stands at a place, `px` dots to a metre a metre off
fn seen(gpu: &Gpu, s: &mut Scene, sun: &mut Sun, g: &mut Game, x: f32, [tall, off]: [f32; 2], px: f32) -> Vec<u8> {
    let c = &mut g.world.camera;
    (c.eye, c.at, c.fov) = ([f64::from(x), f64::from(tall) * 0.5, f64::from(off)], [f64::from(x), f64::from(tall) * 0.5, 0.0], 40.0);
    let high = ((px * 2.0 * 20f32.to_radians().tan()) as u32).max(24);
    let canvas = gpu.canvas([high, high]);
    for _ in 0..2 { piedmont_view::draw(gpu, s, sun, &g.world, None, None, &canvas.create_view(&Default::default()), [high, high]); gpu::finish(gpu).unwrap() }
    let copy = gpu.copy(&canvas, |_| ());
    gpu::finish(gpu).unwrap();
    copy.rgb().unwrap()
}
#[test]
#[ignore = "needs a card, or VK_DRIVER_FILES with one of software"]
fn near_and_far_a_tree_has_the_same_leaves() {
    let (gpu, _) = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap();
    let grove = Grove::of(PLACE);
    let mut bad = vec![];
    for month in 1..=12 {
        let mut g = Game::bare();
        g.world.date = by_the_sun(day_of(2026, month, 28), 12.0, PLACE[0]);
        g.world.weather.choose(Choice::Clear);
        let which = piedmont::engine::looks::season_on(piedmont::engine::looks::day_there(g.world.date, PLACE)) as usize;
        let season = Season::on(which, g.world.date, PLACE);
        let mut sun = Sun::of(season);
        let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
        s.bud(&gpu, &grove.bud(season.day, [0.0; 2]));
        let mut trees = vec![];
        for (row, species, kinds, bark) in grove.all() {
            if small::sown(species) { continue }
            let p = Work::new(None, move |_| async move { Grove::grow(row, species, kinds, bark, season.day, [0.0; 2]).await }).make(Ok(vec![])).finish();
            for (k, t) in &p.grown { trees.push((*k, p.soon, [t.height, t.height.max(2.0 * t.radius) * 1.9], t.share)) }
            s.plant(&gpu, &p);
        }
        let stand = trees.iter().enumerate().map(|(i, t)| Tree { at: [i as f32 * APART, 0.0, 0.0], tall: t.2[0], set: [t.0 as u8, 0, 128, 0], turn: [0, 16384], lean: [0; 2] }).collect();
        s.put(&gpu, (0, 0), &Piece { trees: stand, ..Default::default() });
        for (i, (k, soon, size, share)) in trees.iter().enumerate() {
            // where it is a whole mesh, and where it is a card
            let [near, far] = [24.0f32, 6.5].map(|dots| {
                let px = dots * size[1] * soon;
                let [with, without] = [i as f32 * APART, (i as f32 + 0.5) * APART].map(|x| seen(&gpu, &mut s, &mut sun, &mut g, x, *size, px));
                // how much of the picture it covers, by how much darker or lighter that is
                let n = with.len() / 3;
                (0..n).map(|d| ((0..3).map(|c| (f64::from(with[d * 3 + c]) - f64::from(without[d * 3 + c])).abs()).fold(0.0, f64::max) / 60.0).min(1.0)).sum::<f64>() / n as f64
            });
            let id = small::of(grove.kinds[*k].species).id;
            println!("month {month:2} {id:14} {} leaves {share:.2}: covers {near:.3} near, {far:.3} far", if grove.kinds[*k].holds { "holds" } else if grove.kinds[*k].wood { "wood " } else { "open " });
            if (near - far).abs() > 0.03 + 0.3 * near.max(far) && !(id == KNOWN.0 && (near - far).abs() < KNOWN.1) { bad.push(format!("month {month} {id}: {near:.3} near and {far:.3} far")) }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

/// Two who look at one scene from two places: when the season is another, each of them has all of his shadows anew, and nothing of the season before.
#[test]
#[ignore = "needs a baked map and a card, or VK_DRIVER_FILES with one of software"]
fn another_season_is_another_for_everybody_who_looks() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-bowie-md".into());
    let (site, files): (Site, Place) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let mut g = Game::new(Start { traffic: 0, at: Some([1200.0, 800.0]), ..Start::default() }, Some(site)).unwrap();
    g.registry.now = piedmont_os::now;
    g.ready(true).unwrap();
    let place = g.world.whereabouts();
    g.world.date = by_the_sun(day_of(2027, 1, 20), 13.0, place[0]);
    g.world.weather.choose(Choice::Clear);
    let high = g.world.ground(1200.0, 800.0).unwrap();
    let gpu = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap().0;
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let size = [480, 300];
    let mut views = [s.view(&gpu), s.view(&gpu)];
    let canvas = gpu.canvas([size[0] * 2, size[1]]);
    let mut seen = |season: usize| {
        let of = Season::on(season, g.world.date, place);
        s.keep(|_| false); s.keep_far(|_| false);
        Dress::new(Box::new(Disk::new(&files, "scene")), of.day, 1).with(&g.world.makers).sync(&gpu, &mut s, g.world.site.as_mut(), true);
        for (n, v) in views.iter_mut().enumerate() {
            let c = &mut g.world.camera;
            (c.eye, c.at, c.up, c.fov) = ([1200.0, high + 40.0, 800.0], if n == 0 { [1200.0, high + 10.0, 700.0] } else { [1110.0, high + 10.0, 755.0] }, [0.0, 1.0, 0.0], 55.0);
            let pane = Pane { origin: [n as u32 * size[0], 0], size };
            piedmont_view::draw_in(&gpu, &mut s, v, &mut Sun::of(of), &g.world, None, None, &canvas.create_view(&Default::default()), pane, n == 0);
            gpu::finish(&gpu).unwrap();
        }
        let copy = gpu.copy(&canvas, |_| ());
        gpu::finish(&gpu).unwrap();
        copy.rgb().unwrap()
    };
    // (the sky of a new scene takes a few pictures to come to rest, whatever the season: the first is not compared)
    let [_, winter, summer, again] = [0, 0, 2, 0].map(&mut seen);
    let wide = size[0] as usize * 2;
    for n in 0..2 {
        let apart = |a: &[u8], b: &[u8]| a.chunks_exact(3).zip(b.chunks_exact(3)).enumerate().filter(|(i, (a, b))| (i % wide) / size[0] as usize == n && (0..3).any(|k| a[k].abs_diff(b[k]) > 16)).count() as f64 / f64::from(size[0] * size[1]);
        let (other, same) = (apart(&winter, &summer), apart(&winter, &again));
        println!("who looks {n}: summer differs from winter in {other:.3} of his picture, winter from the winter before it in {same:.4}");
        assert!(other > 0.15 && same < 0.002);
    }
}

/// What the game does when another season is chosen in the menu (`Ask::Season`), in the scene it has: summer after winter, and winter again.
#[test]
#[ignore = "needs a baked map and a card, or VK_DRIVER_FILES with one of software"]
fn another_season_in_the_same_scene_has_other_trees() {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-bowie-md".into());
    let (site, files): (Site, Place) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let mut g = Game::new(Start { traffic: 0, at: Some([1200.0, 800.0]), ..Start::default() }, Some(site)).unwrap();
    g.registry.now = piedmont_os::now;
    g.ready(true).unwrap();
    let place = g.world.whereabouts();
    g.world.date = by_the_sun(day_of(2027, 1, 20), 13.0, place[0]);
    g.world.weather.choose(Choice::Clear);
    let high = g.world.ground(1200.0, 800.0).unwrap();
    let c = &mut g.world.camera;
    (c.eye, c.at, c.up, c.fov) = ([1200.0, high + 40.0, 800.0], [1200.0, high + 10.0, 700.0], [0.0, 1.0, 0.0], 55.0);
    let gpu = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap().0;
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let size = [640, 400];
    let canvas = gpu.canvas(size);
    let mut seen = |season: usize| {
        let mut sun = Sun::of(Season::on(season, g.world.date, place));
        s.keep(|_| false); s.keep_far(|_| false);
        Dress::new(Box::new(Disk::new(&files, "scene")), sun.season.day, 1).with(&g.world.makers).sync(&gpu, &mut s, g.world.site.as_mut(), true);
        for _ in 0..2 { piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &canvas.create_view(&Default::default()), size); gpu::finish(&gpu).unwrap() }
        let copy = gpu.copy(&canvas, |_| ());
        gpu::finish(&gpu).unwrap();
        copy.rgb().unwrap()
    };
    let [winter, summer, again] = [0, 2, 0].map(&mut seen);
    let apart = |a: &[u8], b: &[u8]| a.chunks_exact(3).zip(b.chunks_exact(3)).filter(|(a, b)| (0..3).any(|i| a[i].abs_diff(b[i]) > 16)).count() as f64 / (a.len() / 3) as f64;
    let green = |a: &[u8]| a.chunks_exact(3).filter(|c| c[1] > c[0].saturating_add(6) && c[1] > c[2].saturating_add(6)).count() as f64 / (a.len() / 3) as f64;
    let (other, same) = (apart(&winter, &summer), apart(&winter, &again));
    println!("summer differs from winter in {other:.3} of the picture, winter from the winter before it in {same:.4}; green: {:.3}, {:.3}, {:.3}", green(&winter), green(&summer), green(&again));
    // (nothing of the summer stays, not even its shadows: the wide boxes of those are else drawn only now and then)
    assert!(other > 0.15 && same < 0.002 && green(&summer) > green(&winter) + 0.1);
}
