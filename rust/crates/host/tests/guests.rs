//! What a module may do to the game, and what it may not. The modules are written out here, so nothing has to be built first.
use piedmont_core::{drivers::StepOpts, hooks::{Alone, HEAD, TRAFFIC_DECIDE}, net::Network, traffic::Traffic};
use piedmont_host::modules::{Modules, Only};

const CARS: usize = 60;
fn town() -> Traffic { Traffic::new(Network::read(include_str!("../../core/tests/fixtures/town.txt")).unwrap(), 5, CARS) }
/// one that is asked before (0), instead (1) or after (2), and does `body`
fn module(phase: u32, body: &str) -> Vec<u8> {
    wat::parse_str(format!(r#"(module (memory (export "memory") 4)
        (func (export "pm_abi") (result i32) (i32.const 1))
        (func (export "pm_wants") (param i32 i32) (result i32) (i32.eq (local.get 1) (i32.const {phase})))
        (func (export "pm_buffer") (param i32) (result i32) (i32.const 1024))
        (func (export "pm_hook") (param i32 i32) (result i32) (local $i i32) {body}))"#)).unwrap()
}
/// `value` in every row of a column
fn fill(column: usize, value: &str) -> String {
    let at = 1024 + (HEAD + column * CARS) * 8;
    format!("(loop $l (f64.store offset={at} (i32.mul (local.get $i) (i32.const 8)) (f64.const {value})) (local.set $i (i32.add (local.get $i) (i32.const 1))) (br_if $l (i32.lt_u (local.get $i) (i32.const {CARS})))) (i32.const 1)")
}
const PACE: usize = 5;
const ACC: usize = 12;
fn run(modules: &[(&str, i32, Vec<u8>)], steps: usize) -> (Traffic, Only) {
    let mut m = Modules::default();
    for (name, order, bytes) in modules { m.add(name, *order, bytes, 1_000_000).unwrap() }
    let (mut h, mut t) = (Only::new(m, TRAFFIC_DECIDE), town());
    for _ in 0..steps { t.step(1.0 / 30.0, &StepOpts::default(), &mut h) }
    (t, h)
}
fn same(a: &Traffic, b: &Traffic) -> bool { a.d.cars.iter().zip(&b.d.cars).all(|(a, b)| a.x.to_bits() == b.x.to_bits() && a.y.to_bits() == b.y.to_bits() && a.v.to_bits() == b.v.to_bits()) }
fn alone(steps: usize) -> Traffic { let mut t = town(); for _ in 0..steps { t.step(1.0 / 30.0, &StepOpts::default(), &mut Alone) } t }

#[test]
fn before_instead_and_after_all_change_the_traffic() {
    let plain = alone(300);
    let far = |t: &Traffic| t.d.cars.iter().map(|c| c.v).sum::<f64>();
    for (phase, column, value) in [(0, PACE, "0.3"), (1, ACC, "-3"), (2, ACC, "-3")] {
        let (t, h) = run(&[("m", 0, module(phase, &fill(column, value)))], 300);
        assert_eq!(h.m.guests[0].faults, 0, "{}", h.m.guests[0].last_fault);
        assert!(far(&t) < far(&plain) * 0.7, "phase {phase}: {} and {}", far(&t), far(&plain));
    }
}
#[test]
fn one_that_fails_has_not_happened_and_is_not_asked_a_fourth_time() {
    let plain = alone(120);
    let nonsense = [("traps", "unreachable".into()), ("never ends", "(loop $l (br $l)) (i32.const 1)".into()), ("not a number", fill(ACC, "nan")), ("without end", fill(ACC, "inf"))];
    for (what, body) in nonsense {
        for phase in [1, 2] {
            let (t, h) = run(&[("bad", 0, module(phase, &body))], 120);
            let g = &h.m.guests[0];
            assert_eq!((g.faults, g.calls), (3, 3), "{what}: {}", g.last_fault);
            assert!(same(&t, &plain), "{what} in phase {phase} left something behind");
        }
    }
}
#[test]
fn only_the_marked_columns_come_back() {
    // x is there to be read. Whoever writes it writes in his own copy.
    let (t, h) = run(&[("m", 0, module(2, &fill(1, "0")))], 60);
    assert_eq!(h.m.guests[0].faults, 0);
    assert!(same(&t, &alone(60)));
}
#[test]
fn when_two_would_drive_the_last_in_order_does_and_the_other_stands_in_for_it() {
    let (slow, stop) = (module(1, &fill(ACC, "0.1")), module(1, &fill(ACC, "-9")));
    let (one, _) = run(&[("slow", 0, slow.clone())], 90);
    let (both, _) = run(&[("stop", 0, stop), ("slow", 1, slow.clone())], 90);
    let (after_a_fault, _) = run(&[("slow", 0, slow), ("traps", 1, module(1, "unreachable"))], 90);
    assert!(same(&one, &both));
    assert!(same(&one, &after_a_fault));
}
#[test]
fn a_module_gets_nothing_from_the_host_and_must_speak_its_version() {
    let add = |text: &str| Modules::default().add("m", 0, &wat::parse_str(text).unwrap(), 1000);
    assert!(add(r#"(module (import "env" "clock" (func)) (memory (export "memory") 1))"#).is_err());
    assert!(add(r#"(module (memory (export "memory") 1) (func (export "pm_abi") (result i32) (i32.const 2)))"#).unwrap_err().contains("version 2"));
}
#[test]
fn a_buffer_outside_its_memory_is_its_own_fault() {
    let mut text = module(2, "(i32.const 1)");
    // (i32.const 1024) of pm_buffer, as LEB128, becomes a place past the four pages
    let at = text.windows(3).position(|w| w == [0x41, 0x80, 0x08]).unwrap();
    text.splice(at..at + 3, [0x41, 0xff, 0x7f]);
    let (t, h) = run(&[("m", 0, text)], 30);
    assert_eq!(h.m.guests[0].faults, 3);
    assert!(same(&t, &alone(30)));
}
