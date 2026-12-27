//! Writes the TypeScript for the core's types. `--check`: says whether what is there is what it would write.
fn main() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../script/generated/car.ts");
    let want = piedmont_core::bind::typescript(&piedmont_core::bind::CAR);
    if std::env::args().any(|a| a == "--check") {
        assert_eq!(std::fs::read_to_string(path).unwrap_or_default(), want, "run `cargo run -p piedmont-host --bin bindings`");
    } else {
        std::fs::create_dir_all(std::path::Path::new(path).parent().unwrap()).unwrap();
        std::fs::write(path, want).unwrap();
    }
}
