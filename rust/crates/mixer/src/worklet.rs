//! The mixer for a page's audio worklet (`web/worklet.js`), which has no more than numbers and memory to call it with.
//! It has one thread, and one mixer.
use crate::{Mixer, BLOCK};
use std::cell::UnsafeCell;

struct Room { mixer: Option<Mixer>, given: Vec<f32>, out: [[f32; BLOCK]; 2] }
struct One(UnsafeCell<Room>);
// (a worklet's module is one thread's)
unsafe impl Sync for One {}
static ROOM: One = One(UnsafeCell::new(Room { mixer: None, given: vec![], out: [[0.0; BLOCK]; 2] }));
fn room() -> &'static mut Room { unsafe { &mut *ROOM.0.get() } }

#[no_mangle] pub extern "C" fn boot(rate: f32) { room().mixer = Some(Mixer::new(rate)) }
/// room for `n` numbers, to be filled before `take`, `clip` or `block`
#[no_mangle] pub extern "C" fn give(n: usize) -> *mut f32 { let g = &mut room().given; g.resize(n, 0.0); g.as_mut_ptr() }
#[no_mangle] pub extern "C" fn take() { let r = room(); if let Some(m) = &mut r.mixer { m.take(&r.given) } }
#[no_mangle] pub extern "C" fn clip(id: u32, rate: f32, channels: usize) { let r = room(); if let Some(m) = &mut r.mixer { m.clip(id, rate, channels, &r.given) } r.given = vec![] }
/// a block, left and then right; `engine`: what was given is what the simulated engine made for it
#[no_mangle] pub extern "C" fn block(engine: bool) -> *const f32 {
    let r = room();
    let e = if engine { r.given.first_chunk::<BLOCK>() } else { None };
    if let Some(m) = &mut r.mixer { m.block(e, &mut r.out) }
    r.out.as_ptr().cast()
}
#[no_mangle] pub extern "C" fn peak() -> f32 { room().mixer.as_mut().map_or(0.0, |m| std::mem::take(&mut m.peak)) }
