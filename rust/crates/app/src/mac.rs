//! Three functions of macOS that winit names and Apple does not document. A program that asks the system for a function
//! it does not have stops before its first line, so these are here instead, and the linker takes them before the system's.
#![allow(non_snake_case)]
use std::ffi::c_void;

/// Which kind of keyboard it is: 40 is the American one. It matters only for the letters a key writes, and the game goes by where a key is.
#[unsafe(no_mangle)]
extern "C" fn LMGetKbdType() -> u8 { 40 }
/// These two blur what is behind a window one can see through, which the game's is not.
#[unsafe(no_mangle)]
extern "C" fn CGSMainConnectionID() -> *mut c_void { std::ptr::null_mut() }
#[unsafe(no_mangle)]
extern "C" fn CGSSetWindowBackgroundBlurRadius(_: *mut c_void, _: isize, _: i64) -> i32 { 0 }
