//! For whoever writes a module. A module is a type with a `Module` for it and `export!(Type)`; build it with
//! `crate-type = ["cdylib"]` for `wasm32-unknown-unknown`. What the subsystems and their columns are is listed by
//! `cargo run -p piedmont-host --bin bindings -- --hooks`, and in rust/MODULES.md.
//!
//! A module may keep what it likes between calls. It has no clock, no files and no chance but what it is given.

/// the version of the hooks this speaks; the engine takes no other
pub const ABI: u32 = 1;
/// doubles before the first column
const HEAD: usize = 8;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Phase { Pre, Replace, Post }

/// What a subsystem is about to work on, or has worked out: a column of numbers for each quantity, one a thing.
pub struct Batch<'a> { head: &'a [f64], columns: &'a mut [f64], n: usize }
impl<'a> Batch<'a> {
    /// `words` as the engine lays them out; none if they are not what they say
    pub fn read(words: &'a mut [f64]) -> Option<Self> {
        if words.len() < HEAD { return None }
        let (head, columns) = words.split_at_mut(HEAD);
        let (n, c) = (head[3] as usize, head[4] as usize);
        (columns.len() >= n.checked_mul(c)?).then_some(Batch { head, columns, n })
    }
    /// how many things there are, and how many columns
    pub fn count(&self) -> usize { self.n }
    pub fn width(&self) -> usize { self.head[4] as usize }
    /// seconds of this step, and since the game began
    pub fn dt(&self) -> f64 { self.head[5] }
    pub fn time(&self) -> f64 { self.head[6] }
    pub fn get(&self, column: usize, thing: usize) -> f64 { self.columns[column * self.n + thing] }
    /// what is written in a column that is not marked for this phase goes nowhere
    pub fn set(&mut self, column: usize, thing: usize, v: f64) { self.columns[column * self.n + thing] = v }
    pub fn column(&mut self, column: usize) -> &mut [f64] { &mut self.columns[column * self.n..(column + 1) * self.n] }
}
pub trait Module: Default {
    /// is it to be called for that? Asked again as the game goes on
    fn wants(&self, subsystem: u32, phase: Phase) -> bool;
    /// False: nothing was done, and the engine goes on as if this had not been asked.
    fn hook(&mut self, subsystem: u32, phase: Phase, batch: Batch) -> bool;
}

/// the module's memory of itself and the room its numbers are put in; `export!` makes one
pub struct Held<M> { pub module: M, pub room: Vec<f64>, pub words: usize }
impl<M: Module> Default for Held<M> { fn default() -> Self { Held { module: M::default(), room: vec![], words: 0 } } }
impl<M: Module> Held<M> {
    fn phase(p: u32) -> Option<Phase> { [Phase::Pre, Phase::Replace, Phase::Post].get(p as usize).copied() }
    pub fn wants(&self, sub: u32, phase: u32) -> bool { Self::phase(phase).is_some_and(|p| self.module.wants(sub, p)) }
    pub fn buffer(&mut self, words: usize) -> *mut f64 { if self.room.len() < words { self.room.resize(words, 0.0) } self.words = words; self.room.as_mut_ptr() }
    pub fn hook(&mut self, sub: u32, phase: u32) -> bool {
        let (Some(p), Some(b)) = (Self::phase(phase), Batch::read(&mut self.room[..self.words])) else { return false };
        self.module.hook(sub, p, b)
    }
}
/// writes the five things the engine looks for
#[macro_export]
macro_rules! export {
    ($module:ty) => {
        ::std::thread_local! { static HELD: ::std::cell::RefCell<$crate::Held<$module>> = ::std::default::Default::default(); }
        #[no_mangle] pub extern "C" fn pm_abi() -> u32 { $crate::ABI }
        #[no_mangle] pub extern "C" fn pm_wants(sub: u32, phase: u32) -> u32 { HELD.with_borrow(|h| h.wants(sub, phase) as u32) }
        #[no_mangle] pub extern "C" fn pm_buffer(words: usize) -> *mut f64 { HELD.with_borrow_mut(|h| h.buffer(words)) }
        #[no_mangle] pub extern "C" fn pm_hook(sub: u32, phase: u32) -> u32 { HELD.with_borrow_mut(|h| h.hook(sub, phase) as u32) }
    };
}
