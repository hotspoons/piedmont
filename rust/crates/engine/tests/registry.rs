//! The loop's promises: order, before and after and instead, replacing and wrapping, and the same for WebAssembly's side.
use piedmont_core::hooks::{Batch, Host, Phase, HEAD, VEHICLE_STEP};
use piedmont_engine::{car::Controls, registry::{Rate, Registry}, Game, World};

#[derive(Default)]
struct Log(Vec<&'static str>);
fn say(w: &mut World, s: &'static str) { w.get_mut::<Log>().unwrap().0.push(s) }
fn ran(r: &mut Registry) -> Vec<&'static str> { let mut w = World::default(); w.put(Log::default()); r.run(&mut w, Rate::Step, 0.1); w.take::<Log>().unwrap().0 }

#[test]
fn everything_in_its_order() {
    let mut r = Registry::default();
    r.add("two", 20, Rate::Step, |w, _| say(w, "two")).unwrap();
    r.add("one", 10, Rate::Step, |w, _| say(w, "one")).unwrap();
    r.add("picture", 5, Rate::Frame, |w, _| say(w, "picture")).unwrap();
    r.before("two", "b", 2, |w, _| say(w, "before b")).unwrap();
    r.before("two", "a", 1, |w, _| say(w, "before a")).unwrap();
    r.after("two", "a", 1, |w, _| say(w, "after a")).unwrap();
    r.after("two", "b", 2, |w, _| say(w, "after b")).unwrap();
    assert_eq!(ran(&mut r), ["one", "before a", "before b", "two", "after b", "after a"]);
    r.instead("two", "wrap", 1, |w, dt, inner| { say(w, "("); inner(w, dt); say(w, ")") }).unwrap();
    r.instead("two", "outer", 2, |w, dt, inner| { say(w, "["); inner(w, dt / 2.0); inner(w, dt / 2.0); say(w, "]") }).unwrap();
    assert_eq!(ran(&mut r)[3..11], ["[", "(", "two", ")", "(", "two", ")", "]"]);
    r.replace("two", |w, _| say(w, "another two")).unwrap();
    r.unhook("outer");
    r.unhook("wrap");
    assert_eq!(ran(&mut r)[3], "another two");
    r.instead("two", "alone", 0, |w, _, _| say(w, "alone")).unwrap();
    assert!(!ran(&mut r).contains(&"another two"));
    r.switch("two", false).unwrap();
    assert_eq!(ran(&mut r), ["one"]);
}
#[test]
fn a_wrong_name_says_which_there_are() {
    let mut g = Game::bare();
    let e = g.registry.before("vehicle.stop", "me", 0, |_, _| {}).unwrap_err();
    assert!(e.contains("vehicle.step") && e.contains("camera.place"), "{e}");
    assert!(g.registry.add("vehicle.step", 0, Rate::Step, |_, _| {}).err().unwrap().contains("replace()"));
}
#[test]
fn a_car_drives_with_no_map_window_or_card() {
    use piedmont_engine::physics::{Layer, Physics};
    let mut g = Game::bare();
    g.world.enter("drive", None).unwrap();
    g.world.physics.fixed([0.0; 3], Physics::describe(rapier3d::prelude::ColliderBuilder::cuboid(500.0, 0.1, 500.0), Layer::Terrain, false));
    g.world.place(0.0, 0.0, 0.0);
    g.world.input.press("KeyW");
    // sixty pictures a second for three seconds, and then the same seconds in uneven ones
    let run = |g: &mut Game, dts: &[f64]| { for d in dts { g.frame(*d); } };
    run(&mut g, &[1.0 / 60.0; 180]);
    assert_eq!(g.world.steps, 360);
    assert!(g.world.here()[0] > 20.0, "{:?}", g.world.here());
    assert!(g.world.camera.eye[0] < g.world.here()[0]);
}

/// a module that presses the throttle and pushes the car up, as WebAssembly would
struct Module { on: [bool; 3] }
impl Host for Module {
    fn wants(&self, sub: u32, phase: Phase) -> bool { sub == VEHICLE_STEP && self.on[phase as usize] }
    fn hook(&mut self, _: u32, phase: Phase, b: &mut Batch) -> bool {
        assert_eq!((b.count(), b.words.len()), (1, HEAD + 25));
        match phase { Phase::Pre => b.column(14)[0] = 1.0, Phase::Replace => b.column(18)[0] = 0.5, Phase::Post => b.column(19)[0] = 0.25 }
        true
    }
    fn each(&mut self, _: u32, _: u32, _: &[u32], _: &mut [f64]) -> bool { false }
}
#[test]
fn modules_hook_the_car_through_the_same_place() {
    let push = |on| {
        let mut g = Game::bare();
        g.world.enter("drive", None).unwrap();
        g.world.place(0.0, 0.0, 0.0);
        g.world.host = Box::new(Module { on });
        g.registry.run(&mut g.world, Rate::Step, 1.0 / 120.0);
        (g.world.controls, g.world.car.as_ref().unwrap().velocity(&g.world.physics))
    };
    let (c, v) = push([true, false, false]);
    assert_eq!((c, v[0]), (Controls { throttle: 1.0, ..Default::default() }, 0.0));
    let (_, v) = push([false, true, true]);
    assert!((v[0] - 0.5).abs() < 1e-6 && v[1] > 0.1, "{v:?}");
}
#[test]
fn a_wall_does_damage_whatever_it_is_made_of() {
    use piedmont_engine::physics::{Layer, Physics};
    use rapier3d::prelude::{ColliderBuilder, Vector};
    let sheet = ColliderBuilder::trimesh(vec![Vector::new(0.0, -5.0, -50.0), Vector::new(0.0, -5.0, 50.0), Vector::new(0.0, 10.0, 50.0), Vector::new(0.0, 10.0, -50.0)], vec![[0, 1, 2], [0, 2, 3]]).unwrap();
    for wall in [ColliderBuilder::cuboid(0.5, 10.0, 50.0), sheet] {
        let mut g = Game::bare();
        g.world.enter("drive", None).unwrap();
        g.world.physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::cuboid(500.0, 0.1, 500.0), Layer::Terrain, false));
        g.world.physics.fixed([80.0, 0.0, 0.0], Physics::describe(wall, Layer::Structure, true));
        g.world.place(0.0, 0.0, 0.0);
        g.world.input.press("KeyW");
        for _ in 0..360 { g.frame(1.0 / 60.0); }
        let s = g.world.car.as_ref().unwrap().state;
        assert!(g.world.here()[0] < 80.0 && s.damage > 0.05, "{s:?}");
    }
}
