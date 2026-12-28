//! The native game with nothing added. `piedmont --help` says what it takes.
fn main() -> std::process::ExitCode { piedmont::main(|_| Ok(())) }
