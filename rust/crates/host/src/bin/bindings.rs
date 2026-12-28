//! Writes the TypeScript for the core's types. `--check`: says whether what is there is what it would write.
//! `--hooks`: lists the subsystems a WebAssembly module can hook, and their columns, as Markdown.
use piedmont_core::hooks::{Phase, ABI, SUBSYSTEMS};

fn main() {
    if std::env::args().any(|a| a == "--hooks") {
        println!("Version {ABI} of the hooks.");
        for s in SUBSYSTEMS {
            println!("\n**{} `{}`**\n\n| Column | | What it is | May be changed |\n|---|---|---|---|", s.id, s.name);
            for (i, c) in s.columns.iter().enumerate() {
                let by: Vec<_> = c.2.iter().map(|p| match p { Phase::Pre => "PRE", Phase::Replace => "REPLACE", Phase::Post => "POST" }).collect();
                println!("| {i} | `{}` | {} | {} |", c.0, c.1, by.join(", "));
            }
        }
        return
    }
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../script/generated/car.ts");
    let want = piedmont_core::bind::typescript(&piedmont_core::bind::CAR);
    if std::env::args().any(|a| a == "--check") {
        assert_eq!(std::fs::read_to_string(path).unwrap_or_default(), want, "run `cargo run -p piedmont-host --bin bindings`");
    } else {
        std::fs::create_dir_all(std::path::Path::new(path).parent().unwrap()).unwrap();
        std::fs::write(path, want).unwrap();
    }
}
