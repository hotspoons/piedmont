//! How much memory is in use.
use std::{alloc::{GlobalAlloc, Layout, System}, sync::atomic::{AtomicUsize, Ordering::Relaxed}};

/// The usual allocator, with a count of what is held: what a system gave a program and what the program still uses of it are
/// two numbers, and a page's memory never shrinks at all. A program that wants the count says `#[global_allocator]`.
pub struct Counted;
static HELD: AtomicUsize = AtomicUsize::new(0);
static MOST: AtomicUsize = AtomicUsize::new(0);
fn more(n: usize) { MOST.fetch_max(HELD.fetch_add(n, Relaxed) + n, Relaxed); }
unsafe impl GlobalAlloc for Counted {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { more(l.size()); unsafe { System.alloc(l) } }
    unsafe fn alloc_zeroed(&self, l: Layout) -> *mut u8 { more(l.size()); unsafe { System.alloc_zeroed(l) } }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { HELD.fetch_sub(l.size(), Relaxed); unsafe { System.dealloc(p, l) } }
    unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 { more(n); HELD.fetch_sub(l.size(), Relaxed); unsafe { System.realloc(p, l, n) } }
}
/// bytes in use; 0 in a program without `Counted`
pub fn held() -> u64 { HELD.load(Relaxed) as u64 }
/// the most that was in use at once since this was last asked
pub fn most() -> u64 { MOST.swap(HELD.load(Relaxed), Relaxed) as u64 }
