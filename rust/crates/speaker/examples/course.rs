//! One engine over a course of revs and pedal, into a file, to hold beside what the web game makes of the same course
//! (`tools/engine-ab.mjs`).
//!   cargo run --release -p piedmont-speaker --example course -- course.json out.wav
//! The course: { "engine": name or "script": text, "ear": [x, y, z], "ahead": [x, y, z], "at": [x, y, z], "loud": 0.72, "points": [[rpm, pedal], ... sixty a second] }
use piedmont_mixer::{order, Mixer, BLOCK};
use piedmont_sound::Source;
use piedmont_speaker::{Simulator, RATE};

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let c: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&a[0]).unwrap()).unwrap();
    let wasm = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../node_modules/@apex/enginesim/wasm/enginesim.wasm");
    let mut s = Simulator::new(&std::fs::read(wasm).unwrap(), RATE).unwrap();
    let source = c["script"].as_str().map(|t| Source::Script(t.into())).unwrap_or_else(|| Source::Named(c["engine"].as_str().unwrap().into()));
    println!("{}, {} steps a second", s.load(&source).unwrap(), s.steps());
    let three = |k: &str| [0, 1, 2].map(|i| c[k][i].as_f64().unwrap() as f32);
    let (ear, ahead, at) = (three("ear"), three("ahead"), three("at"));
    let mut m = Mixer::new(RATE as f32);
    m.take(&[order::EAR as f32, ear[0], ear[1], ear[2], ahead[0], ahead[1], ahead[2], 0.0, 1.0, 0.0, order::ENGINE as f32, 1.0, at[0], at[1], at[2], order::LOUD as f32, 5.0, c["loud"].as_f64().unwrap() as f32, 0.0]);
    let points: Vec<[f64; 2]> = c["points"].as_array().unwrap().iter().map(|p| [0, 1].map(|i| p[i].as_f64().unwrap())).collect();
    let mut all: Vec<f32> = vec![];
    let from = std::time::Instant::now();
    let n = points.len() * RATE as usize / 60 / BLOCK;
    for i in 0..n {
        let [rpm, pedal] = points[(i * BLOCK * 60 / RATE as usize).min(points.len() - 1)];
        let (mut e, mut o) = ([0.0; BLOCK], [[0.0; BLOCK]; 2]);
        s.block(rpm, pedal, f64::from(RATE), &mut e).unwrap();
        // (a third word: the simulator alone, as it came out)
        if a.len() > 2 { o = [e, e] } else { m.block(Some(&e), &mut o) }
        for (l, r) in o[0].iter().zip(o[1]) { all.extend([*l, r]) }
    }
    println!("{:.0} % of a core", from.elapsed().as_secs_f64() / (n * BLOCK) as f64 * f64::from(RATE) * 100.0);
    std::fs::write(&a[1], all.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>()).unwrap();
}
