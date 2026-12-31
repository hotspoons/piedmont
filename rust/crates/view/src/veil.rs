//! What is drawn as triangles of its own (`Veil`): the loops and ramps that stand.
use piedmont_engine::{stunts::Stunts, World};
use piedmont_render::Veil;
use std::cell::RefCell;

/// the loops and ramps that stand: corners of what is poured, which `veil.wgsl` makes concrete and paint of. `ink`: how far under
/// the edge, over the ground and from the middle, and what it is; `more`: the way it looks, and how far along it is
fn stunts(w: &World) -> Vec<Veil> {
    w.stunts().into_iter().flat_map(Stunts::faces).flat_map(|f| [0, 1, 2, 0, 2, 3].map(|i| { let (p, n, [run, below, over, across]) = (f.at[i], f.way[i], f.on[i]); Veil { at: [p[0] as f32, p[2] as f32, -p[1] as f32], ink: [below as f32, over as f32, across as f32, f.what as i32 as f32], more: [n[0] as f32, n[2] as f32, -n[1] as f32, run as f32] } })).collect()
}
/// `f` with what stays from one picture to the next, and its number
pub fn with_built<T>(w: &World, f: impl FnOnce((u64, &[Veil])) -> T) -> T {
    thread_local! { static MADE: RefCell<(u64, Vec<Veil>)> = RefCell::default() }
    let stamp = w.stunts().map_or(0, |s| s.stamp);
    MADE.with_borrow_mut(|m| { if m.0 != stamp { *m = (stamp, stunts(w)) } f((stamp, &m.1)) })
}
