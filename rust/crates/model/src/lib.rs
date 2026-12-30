//! A model from a file somebody hands over: a car, a motorcycle, a lorry, a shed. Bytes in, plain data out, as a maker
//! does it (docs/dev/makers.md): nothing here knows the world, the clock, the disk or the card, and the same file gives
//! the same answer. The file is a stranger's: what it says it holds is counted and checked before any of it is believed,
//! nothing in it is run, and no address in it is fetched.
//!
//! `glb` reads the file, `shape` takes it apart into pieces that hang together, `find` says which of them are wheels
//! (`vehicles/rig` of the web game, function by function), `arms` how a wheel moves on what holds it, `from` what sort
//! of vehicle that makes, `coarse` its plainer copies for further off, `skin` its pictures.
// (`!(a > b)` is meant: what is no number is refused with the rest)
#![allow(clippy::neg_cmp_op_on_partial_ord, clippy::type_complexity, clippy::chunks_exact_to_as_chunks)]
pub mod arms;
pub mod coarse;
pub mod find;
pub mod from;
pub mod places;
mod fused;
pub mod glb;
pub mod made;
mod round;
pub mod sample;
pub mod shape;
pub mod skin;
pub mod split;
pub mod words;
pub use made::{make, Joint, Model};
use std::{future::Future, pin::Pin, sync::atomic::{AtomicUsize, Ordering::Relaxed}};

/// Where whoever makes something long lets others have their turn. A page has one thread, and a picture is due.
pub type Breath = fn() -> Pin<Box<dyn Future<Output = ()> + Send>>;
pub struct Pace { breath: Option<Breath>, done: AtomicUsize }
/// so many things looked at are well under a millisecond, in a page too
const TURN: usize = 12_000;
impl Pace {
    pub fn new(breath: Breath) -> Pace { Pace { breath: Some(breath), done: AtomicUsize::new(0) } }
    /// all in one go, for whoever has a thread for it
    pub fn none() -> Pace { Pace { breath: None, done: AtomicUsize::new(0) } }
    /// `n` more things were looked at
    pub async fn did(&self, n: usize) {
        let Some(b) = self.breath else { return };
        if self.done.fetch_add(n, Relaxed) + n >= TURN { self.done.store(0, Relaxed); b().await }
    }
}
/// a thing that never waits, to its end
pub fn now<T>(f: impl Future<Output = T>) -> T {
    let mut f = std::pin::pin!(f);
    let mut c = std::task::Context::from_waker(std::task::Waker::noop());
    loop { if let std::task::Poll::Ready(t) = f.as_mut().poll(&mut c) { return t } }
}
