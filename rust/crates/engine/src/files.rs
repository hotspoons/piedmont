//! What the engine asks of whoever runs it. It opens no file, starts no thread and reads no clock: it says which
//! bytes it wants, and takes what was made of them when they are there. Threads and a disk answer in the native game
//! (`piedmont-os`), a page's `fetch` on the web (`piedmont-web`).

/// Something to be made away from the game: out of a file's bytes, or out of what it holds already. It can be made
/// on any thread, or on the only one.
pub struct Work<T> {
    /// the file, under the map's `web` directory; none: it needs no bytes and is handed none
    pub name: Option<String>,
    make: Box<dyn FnOnce(Result<Vec<u8>, String>) -> T + Send>,
}
impl<T> Work<T> {
    pub fn new(name: Option<String>, make: impl FnOnce(Result<Vec<u8>, String>) -> T + Send + 'static) -> Self { Work { name, make: Box::new(make) } }
    /// `bytes`: the file, or why there is none
    pub fn make(self, bytes: Result<Vec<u8>, String>) -> T { (self.make)(bytes) }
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
