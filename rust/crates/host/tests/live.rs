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
