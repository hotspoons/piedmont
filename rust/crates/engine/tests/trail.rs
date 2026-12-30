//! Every car over curbs, through a slalom, to a stop and over hills, on ordinary ground: a line of bits for each half second, to compare one
//! version of the engine with another. `--ignored --nocapture`; two versions that drive alike print the same.
use piedmont_engine::{car::Controls, physics::{Layer, Physics}, rapier3d::{parry::utils::Array2, prelude::{ColliderBuilder, Vector}}, Game};
fn go(name: &str, v: &str, h: &[f64], long: f64, wide: f32, fast: f64, hands: impl Fn(usize) -> Controls) {
    let mut g = Game::bare();
    let field = Array2::new(3, h.len(), h.iter().flat_map(|h| [*h as f32; 3]).collect());
    g.world.physics.fixed([long / 2.0 - 60.0, 0.0, 0.0], Physics::describe(ColliderBuilder::heightfield(field, Vector::new(long as f32, 1.0, wide)), Layer::Terrain, false));
    g.world.enter(v, None).unwrap();
    g.world.place(-20.0, 0.0, 0.0);
    for _ in 0..90 { g.frame(1.0 / 60.0); }
    let w = &mut g.world;
    w.car.as_ref().unwrap().shove(&mut w.physics, [fast, 0.0, 0.0], [0.0; 3]);
    for i in 0..480 {
        g.world.hands = Some(hands(i));
        g.frame(1.0 / 60.0);
        if i % 30 != 29 { continue }
        let w = &g.world;
        let c = w.car.as_ref().unwrap();
        let ((p, q), u) = (c.pose(&w.physics), c.velocity(&w.physics));
        println!("TRAIL {name} {v} {fast:.1} {i} {}", p.iter().chain(&q).chain(&u).chain(&[c.state.damage]).map(|x| format!("{:x}", x.to_bits())).collect::<Vec<_>>().join(" "));
    }
}
#[test]
#[ignore = "lines to compare"]
fn trail() {
    let g = Game::bare();
    let l = &g.world.library;
    let mut all: Vec<String> = l.ids().filter(|i| l.is_car(i) && l.car(i, None).is_ok()).map(String::from).collect();
    all.sort();
    let gas = |throttle: f64| Controls { throttle, ..Controls::default() };
    for v in &all { for kmh in [25.0, 50.0, 110.0] {
        let fast = kmh / 3.6;
        for cell in [0.1, 1.0] { let n = (120.0 / cell) as usize; go(&format!("curb{cell}"), v, &(0..=n).map(|i| if i as f64 * cell > 60.0 { 0.12 } else { 0.0 }).collect::<Vec<_>>(), 120.0, 40.0, fast, |_| gas(0.1)) }
        go("slalom", v, &[0.0; 65], 1600.0, 1600.0, fast, |i| Controls { steer: if i / 45 % 2 == 0 { 0.4 } else { -0.4 }, ..gas(0.3) });
        go("stop", v, &[0.0; 65], 1600.0, 1600.0, fast, |i| if i < 60 { gas(0.5) } else { Controls { brake: 1.0, ..Controls::default() } });
        go("hill", v, &(0..=600).map(|i| { let x = f64::from(i) - 80.0; if x < 0.0 { 0.0 } else { 3.0 * (1.0 - (x * 0.06).cos()) + if i % 70 < 30 { 0.1 * f64::from(i % 70) } else { 3.0 } } }).collect::<Vec<_>>(), 600.0, 60.0, fast, |_| gas(0.4));
    } }
}
