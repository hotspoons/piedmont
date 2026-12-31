//! The native game with nothing added. `piedmont --help` says what it takes.
#![cfg_attr(windows, windows_subsystem = "windows")]
fn main() -> std::process::ExitCode { piedmont::main(|_| Ok(())) }
