//! A Spark manifest without a window: pictures of it at some times, or how it stands then as JSON.
//!   cargo run -p piedmont-spark --features draw -- show.spark.json <folder> 1080 0.4 0.8 1.4
//!   cargo run -p piedmont-spark --features draw -- show.spark.json state 0 0.5 1
use piedmont_render::{wgpu, Gpu};
use piedmont_spark::{stage::Stage, Kind, Spark};
use std::{io::BufWriter, path::Path, time::Instant};

fn main() -> Result<(), String> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let [file, to, rest @ ..] = &a[..] else { return Err("which manifest, and where to?".into()) };
    let s = Spark::read(&std::fs::read_to_string(file).map_err(|e| format!("{file}: {e}"))?)?;
    let times = |v: &[String]| v.iter().map(|t| t.parse::<f64>().map_err(|_| format!("{t} is no time"))).collect::<Result<Vec<_>, _>>();
    if to == "state" {
        let all: Vec<_> = times(rest)?.into_iter().map(|t| { let s = s.at(t); serde_json::json!({ "t": t, "state": s.of.iter().map(|(k, p)| (k.clone(), p.iter().map(|(k, v)| (k.clone(), v.json())).collect())).collect::<serde_json::Map<String, serde_json::Value>>(), "media": s.media }) }).collect();
        println!("{}", serde_json::to_string(&all).map_err(|e| e.to_string())?);
        return Ok(())
    }
    let high = rest.first().and_then(|h| h.parse().ok()).ok_or("how high?")?;
    for l in &s.layers { if l.kind != Kind::Text { println!("not drawn: {} ({:?})", l.id, l.kind) } else if !l.style.not.is_empty() { println!("not understood in {}: {}", l.id, l.style.not.join("; ")) } }
    let i = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle_from_env());
    let g = pollster::block_on(Gpu::open(i, None))?;
    println!("{}", g.say());
    let mut stage = Stage::new(&g, &s, high);
    let done = || g.device.poll(wgpu::PollType::wait_indefinitely()).map(|_| ()).map_err(|e| e.to_string());
    for t in times(&rest[1..])? {
        let from = Instant::now();
        stage.draw(&g, &s, t);
        println!("{t} s: {:.2} ms here, {} painted so far", from.elapsed().as_secs_f64() * 1000.0, stage.painted);
        let copy = g.copy(&stage.picture, |_| ());
        done()?;
        let rgb = copy.rgb()?;
        let out = Path::new(to).join(format!("{t}.png"));
        let mut png = png::Encoder::new(BufWriter::new(std::fs::File::create(&out).map_err(|e| format!("{}: {e}", out.display()))?), copy.size[0], copy.size[1]);
        png.set_color(png::ColorType::Rgb);
        png.write_header().and_then(|mut p| p.write_image_data(&rgb)).map_err(|e| e.to_string())?;
    }
    // what a playing one costs this side of the card, once its text is painted: all of it, a sixtieth of a second apart
    for i in 0..(s.duration * 60.0) as usize { stage.draw(&g, &s, i as f64 / 60.0); done()? }
    let mut ms = vec![];
    for i in 0..(s.duration * 60.0) as usize { let from = Instant::now(); stage.draw(&g, &s, i as f64 / 60.0); ms.push(from.elapsed().as_secs_f64() * 1000.0); done()? }
    ms.sort_by(f64::total_cmp);
    println!("{} pictures: {:.3} ms here in the middle, {:.3} at 95 %, {:.3} at most; {} painted in all", ms.len(), ms[ms.len() / 2], ms[ms.len() * 95 / 100], ms[ms.len() - 1], stage.painted);
    Ok(())
}
