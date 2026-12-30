//! A tree has the same leaves near by, where it is a mesh, and far off, where it is a picture of itself: every kind, in every month.
use piedmont::{engine::{by_the_sun, files::Work, looks::day_of, weather::Choice, Game}, gpu};
use piedmont_render::{Gpu, Piece, Scene, Tree, COLOR};
use piedmont_view::{light::{Season, Sun}, trees::{small, Grove}};

const PLACE: [f64; 2] = [-76.7, 39.0];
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
            if (near - far).abs() > 0.03 + 0.3 * near.max(far) { bad.push(format!("month {month} {id}: {near:.3} near and {far:.3} far")) }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}
