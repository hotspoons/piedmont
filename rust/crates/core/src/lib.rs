//! Pieces of the game with no platform in them. The host (a browser tab, a native program, a test) brings the
//! bytes, the threads and the screen; this turns bytes into heights, meshes, noise and moving cars.
//!
//! Every module is a port of one TypeScript file and says which. `port` functions follow it line by line and give
//! the same bits; the faster ones beside them say how far they may differ, and the tests hold them to it.
pub mod ktx2;
pub mod bind;
pub mod drivers;
pub mod geo;
pub mod hooks;
pub mod jsmath;
pub mod lanes;
pub mod net;
pub mod noise;
pub mod pack;
pub mod terrain;
pub mod traffic;

/// How long a way is by its two parts. The `hypot` of a page is a slow program of its own, for numbers near the end of
/// what a float can hold; nothing on a map is.
pub trait Long { fn long(self, y: Self) -> Self; }
impl Long for f64 { fn long(self, y: f64) -> f64 { (self * self + y * y).sqrt() } }
impl Long for f32 { fn long(self, y: f32) -> f32 { (self * self + y * y).sqrt() } }

/// Runs what may rest in between, and here never does.
pub fn at_once<T>(f: impl core::future::Future<Output = T>) -> T {
    let mut f = core::pin::pin!(f);
    match f.as_mut().poll(&mut core::task::Context::from_waker(core::task::Waker::noop())) { core::task::Poll::Ready(v) => v, core::task::Poll::Pending => unreachable!("it never rests") }
}
