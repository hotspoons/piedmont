//! A module that hooks the traffic, as somebody outside the engine would write it: it knows the numbers in
//! PLAN-RUST-ENGINE.md §6 and nothing else of the engine. `pm_config` says which of its hooks are on, so that each can be measured:
//! 1 slow within 400 m of the middle of the map; 2 its own drivers in place of the core's; 4 ice; 8 fails; 16 never ends
use std::cell::{Cell, RefCell};

const HEAD: usize = 8;
const TRAFFIC_DECIDE: u32 = 1;
const PRE: u32 = 0;
const REPLACE: u32 = 1;
const POST: u32 = 2;
thread_local! {
    static ON: Cell<u32> = const { Cell::new(7) };
    static ROOM: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
}
#[no_mangle]
pub extern "C" fn pm_abi() -> u32 { 1 }
#[no_mangle]
pub extern "C" fn pm_config(on: u32) { ON.set(on) }
/// is this module to be called for that?
#[no_mangle]
pub extern "C" fn pm_wants(sub: u32, phase: u32) -> u32 {
    let on = ON.get();
    u32::from(sub == TRAFFIC_DECIDE && match phase { PRE => on & 25 != 0, REPLACE => on & 2 != 0, _ => on & 4 != 0 })
}
/// where the host is to put `words` doubles
#[no_mangle]
pub extern "C" fn pm_buffer(words: usize) -> *mut f64 { ROOM.with_borrow_mut(|r| { if r.len() < words { r.resize(words, 0.0) } r.as_mut_ptr() }) }
/// 1: something was changed; 0: go on as if this had not been called
#[no_mangle]
pub extern "C" fn pm_hook(_sub: u32, phase: u32) -> u32 {
    let on = ON.get();
    assert!(on & 8 == 0, "told to fail");
    while on & 16 != 0 { std::hint::spin_loop() }
    ROOM.with_borrow_mut(|r| {
        let n = r[3] as usize;
        let mut columns: Vec<&mut [f64]> = r[HEAD..].chunks_exact_mut(n).collect();
        let [_, x, y, _, v, pace, a, limit, gap, lead, line, light, acc, ..] = &mut columns[..] else { return 0 };
        for i in 0..n {
            match phase {
                PRE => if x[i] * x[i] + y[i] * y[i] < 160_000.0 { pace[i] *= 0.5 },
                // the Intelligent Driver Model, to the car ahead or to a red light
                REPLACE => {
                    let brake = |gap: f64, lead: f64| { let want = 2.0 + (v[i] * 1.4 + v[i] * (v[i] - lead) / (2.0 * (a[i] * 3.0).sqrt())).max(0.0); let q = want / gap.max(0.1); a[i] * q * q };
                    let ease = v[i] / (limit[i] * pace[i]).max(0.5);
                    let mut stop = brake(gap[i], lead[i]);
                    if light[i] > 0.0 { stop = stop.max(brake(line[i], 0.0)) }
                    acc[i] = a[i] * (1.0 - ease * ease * ease * ease) - stop;
                }
                // ice: nobody pulls away or brakes hard, whoever decided it
                POST => acc[i] = acc[i].clamp(-2.0, 0.8),
                _ => return 0,
            }
        }
        1
    })
}
