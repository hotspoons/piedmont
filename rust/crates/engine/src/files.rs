//! What the engine asks of whoever runs it. It opens no file, starts no thread and reads no clock: it says which
//! bytes it wants, and takes what was made of them when they are there. Threads and a disk answer in the native game
//! (`piedmont-os`), a page's `fetch` on the web (`piedmont-web`).

use std::{future::Future, pin::Pin, task::{Context, Poll, Waker}};

/// Something being made. Whoever has a thread for it makes it in one go (`finish`); whoever has not goes on with it a
/// little at a time (`more`).
pub struct Making<T>(Pin<Box<dyn Future<Output = T> + Send>>);
impl<T> Making<T> {
    /// goes on to the next `breath`; what was made, if that was the end
    pub fn more(&mut self) -> Option<T> { match self.0.as_mut().poll(&mut Context::from_waker(Waker::noop())) { Poll::Ready(t) => Some(t), Poll::Pending => None } }
    pub fn finish(mut self) -> T { loop { if let Some(t) = self.more() { return t } } }
}
/// A place where whoever makes something can be told to go on another time. Long work has one every millisecond or so.
pub fn breath() -> impl Future<Output = ()> + Send {
    let mut been = false;
    std::future::poll_fn(move |_| if std::mem::replace(&mut been, true) { Poll::Ready(()) } else { Poll::Pending })
}
thread_local! { static AT: std::cell::Cell<&'static str> = const { std::cell::Cell::new("") }; }
/// what is being made from here on, for whoever looks for what takes long
pub fn doing(what: &'static str) { AT.set(what) }
pub fn done() -> &'static str { AT.get() }
/// Something to be made away from the game: out of a file's bytes, or out of what it holds already. It can be made
/// on any thread, or on the only one.
pub struct Work<T> {
    /// the file, under the map's `web` directory; none: it needs no bytes and is handed none
    pub name: Option<String>,
    /// before all else that is asked for
    pub first: bool,
    make: Box<dyn FnOnce(Result<Vec<u8>, String>) -> Making<T> + Send>,
}
impl<T> Work<T> {
    pub fn new<F: Future<Output = T> + Send + 'static>(name: Option<String>, make: impl FnOnce(Result<Vec<u8>, String>) -> F + Send + 'static) -> Self { Work { name, first: false, make: Box::new(move |b| Making(Box::pin(make(b)))) } }
    pub fn first(self) -> Self { Work { first: true, ..self } }
    /// `bytes`: the file, or why there is none
    pub fn make(self, bytes: Result<Vec<u8>, String>) -> Making<T> { (self.make)(bytes) }
}
pub trait Files<T> {
    /// bytes wanted; what is asked for first is wanted most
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
