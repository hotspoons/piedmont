//! cargo run --release --bin try DIR: every DIR/n.vert + n.frag, translated or complained about
use std::fs;
fn main() {
    let d = std::env::args().nth(1).unwrap();
    let mut n: Vec<_> = fs::read_dir(&d).unwrap().filter_map(|e| e.unwrap().file_name().to_str().unwrap().strip_suffix(".vert").map(|s| s.parse::<u32>().unwrap())).collect();
    n.sort();
    let mut seen = std::collections::HashMap::<String, u32>::new();
    let (mut ok, mut bad, t) = (0, 0, std::time::Instant::now());
    for i in n {
        let v = fs::read_to_string(format!("{d}/{i}.vert")).unwrap(); let f = fs::read_to_string(format!("{d}/{i}.frag")).unwrap();
        let name = f.lines().find_map(|l| l.strip_prefix("#define SHADER_NAME ")).unwrap_or("?").to_string();
        match std::panic::catch_unwind(|| glsl2wgsl::translate(&v, &f, v.contains("gl_PointSize"))) {
            Ok(Ok(j)) => { ok += 1; fs::write(format!("{d}/{i}.json"), j).unwrap() }
            Ok(Err(e)) => { bad += 1; { let k = e.chars().take(70).collect::<String>(); let c = seen.entry(k).or_default(); *c += 1; if *c == 1 { println!("{i} {name}: {}\n", e.chars().take(900).collect::<String>()) } } }
            Err(_) => { bad += 1; println!("{i} {name}: PANIC\n") }
        }
    }
    for (k, c) in &seen { println!("{c} × {k}") }
    println!("{ok} translated, {bad} not, {:?}", t.elapsed());
}
