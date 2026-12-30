//! What the engine asks of whoever runs it. It opens no file, starts no thread and reads no clock: it says which
//! bytes it wants, and takes what was made of them when they are there. Threads and a disk answer in the native game
//! (`piedmont-os`), a page's `fetch` on the web (`piedmont-web`).

use std::{future::Future, pin::Pin, task::{Context, Poll, Waker}};

/// Something being made. Whoever has a thread for it makes it in one go (`finish`); whoever has not goes on with it a
/// little at a time (`more`).
pub struct Making<T>(Pin<Box<dyn Future<Output = T> + Send>>);
impl<T> Making<T> {
    /// goes on to the next `breath`; what was made, if that was the end
    pub fn more(&mut self) -> Option<T> { match self.0.as_mut().poll(&mut Context::from_waker(Waker::noop())) { Poll::Ready(t) => { note(); Some(t) } Poll::Pending => None } }
    pub fn finish(mut self) -> T { loop { if let Some(t) = self.more() { return t } } }
}
/// A place where whoever makes something can be told to go on another time. Long work has one every millisecond or so,
/// and thousands of them; it only stops there when its time is up (`slice`), or always, where nobody said how long it has.
pub fn breath() -> impl Future<Output = ()> + Send {
    let mut been = false;
    std::future::poll_fn(move |_| if std::mem::replace(&mut been, true) || note() { Poll::Ready(()) } else { Poll::Pending })
}
/// `clock`: seconds; `until`: when to stop; `last`: when it last could have; `long`: ms, the longest step by what was being made, and all of them
struct Slice { clock: fn() -> f64, until: f64, last: f64, all: u64, long: std::collections::BTreeMap<&'static str, [f64; 2]> }
thread_local! {
    static AT: std::cell::Cell<&'static str> = const { std::cell::Cell::new("") };
    static LOOKED: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
    static SLICE: std::cell::RefCell<Option<Slice>> = const { std::cell::RefCell::new(None) };
}
/// notes how long it is since the last breath; true: there is time to go on
fn note() -> bool {
    SLICE.with_borrow_mut(|s| s.as_mut().is_some_and(|s| {
        let now = (s.clock)();
        let l = s.long.entry(AT.get()).or_default();
        let ms = (now - s.last) * 1000.0;
        *l = [l[0].max(ms), l[1] + ms];
        s.last = now;
        s.all += 1;
        now < s.until
    }))
}
/// what is made on this thread from now on has until then
pub fn slice(clock: fn() -> f64, until: f64) { SLICE.with_borrow_mut(|s| { let (all, long) = s.take().map(|s| (s.all, s.long)).unwrap_or_default(); *s = Some(Slice { clock, until, last: clock(), all, long }) }) }
/// how many there were in all
pub fn breaths() -> u64 { SLICE.with_borrow(|s| s.as_ref().map_or(0, |s| s.all)) }
/// ms: the longest that anything went on without a breath, by what was being made, and how long it took in all
pub fn long() -> std::collections::BTreeMap<&'static str, [f64; 2]> { SLICE.with_borrow(|s| s.as_ref().map(|s| s.long.clone()).unwrap_or_default()) }
/// So many things were looked at. Whoever goes through a list that a map can make long, or answers what is asked some
/// hundred thousand times for a tile, says so here, for `work`.
#[inline]
pub fn looked(n: usize) { LOOKED.set(LOOKED.get() + n as u64) }
/// A clock for `slice` that goes by what was looked at and not by time: `long` says then how much work each step was, in
/// things looked at, and that is the same on every machine however busy it is.
pub fn work() -> f64 { LOOKED.get() as f64 / 1000.0 }
/// what was being made last
pub fn did() -> &'static str { AT.get() }
/// what is being made from here on, for whoever looks for what takes long
pub fn doing(what: &'static str) { AT.set(what) }
/// Something to be made away from the game: out of a file's bytes, or out of what it holds already. It can be made
/// on any thread, or on the only one.
pub struct Work<T> {
    /// the file, under the map's `web` directory; none: it needs no bytes and is handed none
    pub name: Option<String>,
    /// m: how far off is what it is for; the nearest is made first
    pub off: f64,
    /// says whether whoever wanted it has gone far away: then it is made at once and without its bytes, and says so itself
    left: Option<Box<dyn Fn() -> bool + Send>>,
    make: Box<dyn FnOnce(Result<Vec<u8>, String>) -> Making<T> + Send>,
}
impl<T> Work<T> {
    pub fn new<F: Future<Output = T> + Send + 'static>(name: Option<String>, make: impl FnOnce(Result<Vec<u8>, String>) -> F + Send + 'static) -> Self { let of = name.clone(); Work { name, off: 1e6, left: None, make: Box::new(move |b| Making(Box::pin(async move { make(crate::blocks::proven(of.as_deref(), b).await).await }))) } }
    pub fn first(self) -> Self { self.off(0.0) }
    pub fn off(self, off: f64) -> Self { Work { off, ..self } }
    pub fn unless(self, left: impl Fn() -> bool + Send + 'static) -> Self { Work { left: Some(Box::new(left)), ..self } }
    /// is it of no use any more?
    pub fn left(&self) -> bool { self.left.as_ref().is_some_and(|l| l()) }
    /// `bytes`: the file, or why there is none
    pub fn make(self, bytes: Result<Vec<u8>, String>) -> Making<T> { (self.make)(bytes) }
}
pub trait Files<T> {
    /// bytes wanted; what is nearest is wanted most, and of two that are as near the one that was asked for first
    fn want(&mut self, w: Work<T>);
    /// Something made of bytes that arrived; none: nothing more for now. `wait`: stay until there is something, where
    /// one can wait. A page cannot.
    fn arrived(&mut self, wait: bool) -> Option<T>;
}
/// nothing ever arrives
pub struct Nobody;
impl<T> Files<T> for Nobody {
    fn want(&mut self, _: Work<T>) {}
    fn arrived(&mut self, _: bool) -> Option<T> { None }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// a clock that goes on by a millisecond whenever it is looked at
    fn clock() -> f64 { thread_local!(static T: std::cell::Cell<f64> = const { std::cell::Cell::new(0.0) }); T.set(T.get() + 0.001); T.get() }
    #[test]
    fn many_short_steps_go_on_until_the_time_is_up() {
        let work = || Work::new(None, |_| async { for _ in 0..1000 { breath().await } }).make(Ok(vec![]));
        let turns = |mut m: Making<()>, ms: Option<f64>| { let mut n = 1; loop { if let Some(ms) = ms { slice(clock, clock() + ms / 1000.0) } if m.more().is_some() { return n } n += 1 } };
        assert_eq!(turns(work(), None), 1001);
        let n = turns(work(), Some(101.0));
        assert!((9..=12).contains(&n), "{n} turns");
    }
}
