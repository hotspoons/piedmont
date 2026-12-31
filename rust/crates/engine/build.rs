//! The game's vehicle files, unchanged, into the program: a list of them, because nothing in the game lists them.
use std::{env, fmt::Write, fs, path::Path};
fn main() {
    let dir = Path::new(&env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../../apps/game/src/game/vehicles");
    println!("cargo:rerun-if-changed={}", dir.display());
    let mut names: Vec<_> = fs::read_dir(dir.join("library")).expect("the vehicle library").map(|e| e.unwrap().path().canonicalize().unwrap()).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
    names.sort();
    let mut out = format!("pub static SCHEMA: &str = include_str!({:?});\npub static LIBRARY: &[&str] = &[\n", dir.join("schema.json").canonicalize().unwrap());
    for p in names { writeln!(out, "include_str!({p:?}),").unwrap() }
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("library.rs"), out + "];\n").unwrap();
}
