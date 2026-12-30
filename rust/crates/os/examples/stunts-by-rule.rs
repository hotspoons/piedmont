//! `stunts-by-rule [--to <file>] <a map> ...`: goes over each map as the game would and writes the list of all stunts it puts
//! up there by rule beside the map's other files, so that the map on the screen has them all from the start
//! (engine/src/stunts/list.rs). One that has a list of this rule and of this bake already is left alone. The bake runs it last,
//! and tools/pack-map.py for a map that has none.
use piedmont_engine::stunts::list;
use piedmont_os::{survey, Place};
use std::{path::{Path, PathBuf}, process::ExitCode, time::Instant};

fn one(map: &str, to: Option<&Path>) -> Result<(), String> {
    let at = Place::find(map, None)?;
    let Place::Folder(web, _) = &at else { return Err(format!("{map} is no folder")) };
    let (text, files) = at.open()?;
    if let Some(l) = files.read(list::FILE).ok().filter(|_| to.is_none()).and_then(|b| list::read(&b, &list::mark(&text)).ok()) { println!("{map}: {} stunts by rule, as they were", l.len()); return Ok(()) }
    let (began, mut squares) = (Instant::now(), 0);
    let doc = survey(&at, at.hands(), |_, all| { squares = all; true })?.ok_or("it was ended")?;
    let f = to.map_or_else(|| web.join(list::FILE), Path::to_path_buf);
    let part = f.with_extension(format!("{}.part", std::process::id()));
    std::fs::write(&part, &doc).and_then(|()| std::fs::rename(&part, &f)).map_err(|e| format!("{}: {e}", f.display()))?;
    println!("{map}: {} stunts by rule on {squares} squares, {:.1} kB, {:.1} s", list::read(doc.as_bytes(), &list::mark(&text))?.len(), doc.len() as f64 / 1e3, began.elapsed().as_secs_f64());
    Ok(())
}
fn main() -> ExitCode {
    let mut a: Vec<String> = std::env::args().skip(1).collect();
    let to = (a.first().is_some_and(|f| f == "--to") && a.len() == 3).then(|| { a.remove(0); PathBuf::from(a.remove(0)) });
    if a.is_empty() || a[0].starts_with('-') { eprintln!("stunts-by-rule [--to <file>] <a map> ..."); return ExitCode::from(2) }
    let mut bad = false;
    for m in &a { if let Err(e) = one(m, to.as_deref()) { eprintln!("{e}"); bad = true } }
    if bad { ExitCode::FAILURE } else { ExitCode::SUCCESS }
}
