//! Shaders out of pieces. A file of `shaders/` is WGSL and three kinds of line more:
//!
//!   #include "light.wgsl"    that file here, once in a program however often it is asked for
//!   #if SHADOWS && !FAR      up to `#else` or `#endif`, only where the flags say so; they nest
//!
//! A program (`PROGRAMS`) is a file and the flags it knows; a variant is a program with some of them on. `cargo test`
//! makes every variant there can be and has naga check it, so a flag nobody has tried yet is not a surprise.
use std::fmt::Write;

macro_rules! files { ($($n:literal),* $(,)?) => { const FILES: &[(&str, &str)] = &[$(($n, include_str!(concat!("shaders/", $n)))),*]; } }
// (one a line and by the alphabet, so that two who add one each do not meet)
files!(
    "bake.wgsl",
    "bed.wgsl",
    "blade.wgsl",
    "block.wgsl",
    "bloom.wgsl",
    "air.wgsl",
    "bolt.wgsl",
    "bulb.wgsl",
    "car_look.wgsl",
    "cast_look.wgsl",
    "card.wgsl",
    "cast.wgsl",
    "chart.wgsl",
    "chartlay.wgsl",
    "clouds.wgsl",
    "cloudset.wgsl",
    "cloudshade.wgsl",
    "contact.wgsl",
    "crown.wgsl",
    "dirt.wgsl",
    "deep.wgsl",
    "dent.wgsl",
    "around.wgsl",
    "round.wgsl",
    "less.wgsl",
    "dome.wgsl",
    "falling.wgsl",
    "field.wgsl",
    "film.wgsl",
    "flora.wgsl",
    "frame.wgsl",
    "front.wgsl",
    "ground.wgsl",
    "haze.wgsl",
    "house.wgsl",
    "indoors.wgsl",
    "joinery.wgsl",
    "lamps.wgsl",
    "light.wgsl",
    "lot_look.wgsl",
    "portrait.wgsl",
    "puff.wgsl",
    "rect.wgsl",
    "resolve.wgsl",
    "puddles.wgsl",
    "road.wgsl",
    "road_look.wgsl",
    "room.wgsl",
    "shadow.wgsl",
    "sky.wgsl",
    "soften.wgsl",
    "spot.wgsl",
    "stars.wgsl",
    "stops.wgsl",
    "stuff.wgsl",
    "sward.wgsl",
    "thing.wgsl",
    "tone.wgsl",
    "trace.wgsl",
    "tree.wgsl",
    "treecast.wgsl",
    "veil.wgsl",
    "walls.wgsl",
    "wash.wgsl",
    "water.wgsl",
    "wood_floor.wgsl",
    "fallen.wgsl",
    "wave.wgsl", "waterlook.wgsl", "swell.wgsl", "wire.wgsl", "line.wgsl",
);

pub const PROGRAMS: &[(&str, &[&str])] = &[
    ("sky.wgsl", &[]),
    ("stars.wgsl", &["BAND"]),
    ("bloom.wgsl", &[]),
    ("air.wgsl", &["CRAFT", "STROKE"]),
    ("bolt.wgsl", &[]),
    ("bulb.wgsl", &[]),
    ("ground.wgsl", &[]),
    ("road.wgsl", &[]),
    ("house.wgsl", &["FRONT"]),
    ("block.wgsl", &["ROOM"]),
    ("cast.wgsl", &["BLOCK", "THING"]),
    ("film.wgsl", &["TONE"]),
    ("tone.wgsl", &["FIT"]),
    ("rect.wgsl", &[]),
    ("portrait.wgsl", &[]),
    ("tree.wgsl", &["LEAF"]),
    ("card.wgsl", &[]),
    ("treecast.wgsl", &["LEAF", "CARD"]),
    ("bake.wgsl", &["HALF", "LEAF"]),
    ("field.wgsl", &["GROUND"]),
    ("blade.wgsl", &["TUFT", "FALLEN"]),
    ("trace.wgsl", &["AROUND"]),
    ("resolve.wgsl", &[]),
    ("cloudshade.wgsl", &[]),
    ("contact.wgsl", &[]),
    ("soften.wgsl", &[]),
    ("falling.wgsl", &[]),
    ("puff.wgsl", &[]),
    ("veil.wgsl", &["SOLID"]),
    ("wash.wgsl", &[]),
    ("water.wgsl", &["SEA"]),
    ("swell.wgsl", &[]), ("around.wgsl", &[]), ("less.wgsl", &[]), ("thing.wgsl", &["DARK"]),
    ("wire.wgsl", &[]),
    ("line.wgsl", &[]),
    ("chart.wgsl", &[]),
    ("chartlay.wgsl", &[]),
];

/// a variant's text; `on`: the flags that are on
pub fn variant(program: &str, on: &[&str]) -> Result<String, String> {
    let known = PROGRAMS.iter().find(|p| p.0 == program).ok_or_else(|| format!("{program} is not a program"))?.1;
    if let Some(f) = on.iter().find(|f| !known.contains(f)) { return Err(format!("{program} knows no flag {f}")) }
    let mut m = Making { on, known, seen: vec![], out: String::new() };
    m.file(program, "")?;
    Ok(m.out)
}
/// one file by itself, without those it asks for: for a program that is put together elsewhere (`piedmont-rays`)
pub fn alone(name: &str, on: &[&str], known: &[&str]) -> Result<String, String> {
    let text = FILES.iter().find(|f| f.0 == name).ok_or_else(|| format!("there is no {name}"))?.1;
    let mut m = Making { on, known, seen: FILES.iter().map(|f| f.0.into()).collect(), out: String::new() };
    m.text(name, text)?;
    Ok(m.out)
}
struct Making<'a> { on: &'a [&'a str], known: &'a [&'a str], seen: Vec<String>, out: String }
impl Making<'_> {
    fn file(&mut self, name: &str, by: &str) -> Result<(), String> {
        if self.seen.iter().any(|s| s == name) { return Ok(()) }
        self.seen.push(name.into());
        let text = FILES.iter().find(|f| f.0 == name).ok_or_else(|| format!("{by}there is no {name}"))?.1;
        self.text(name, text)
    }
    fn text(&mut self, name: &str, text: &str) -> Result<(), String> {
        // for each open #if: is this side of it on, and are all the ones round it?
        let mut open: Vec<(bool, bool)> = vec![];
        for (i, l) in text.lines().enumerate() {
            let at = format!("{name}:{}: ", i + 1);
            let live = open.iter().all(|o| o.0 && o.1);
            let Some(word) = l.trim_start().strip_prefix('#') else { if live { self.out.push_str(l); self.out.push('\n') } continue };
            let (word, rest) = word.split_once(' ').unwrap_or((word, ""));
            match word.trim_end() {
                "include" => { let n = rest.trim().trim_matches('"'); if live { let _ = writeln!(self.out, "// ---- {n}"); self.file(n, &at)?; let _ = writeln!(self.out, "// ---- {name}:{}", i + 2); } }
                "if" => { let yes = self.says(rest, &at)?; open.push((yes, live)) }
                "else" => { let o = open.last_mut().ok_or_else(|| format!("{at}#else without #if"))?; o.0 = !o.0 }
                "endif" => { open.pop().ok_or_else(|| format!("{at}#endif without #if"))?; }
                w => return Err(format!("{at}#{w} means nothing here")),
            }
        }
        if open.is_empty() { Ok(()) } else { Err(format!("{name}: an #if has no #endif")) }
    }
    /// flags, `!`, `&&` and `||`, which binds the least
    fn says(&self, s: &str, at: &str) -> Result<bool, String> {
        let mut any = false;
        for side in s.split("||") {
            let mut all = true;
            for f in side.split("&&") {
                let f = f.trim();
                let (not, f) = f.strip_prefix('!').map_or((false, f), |f| (true, f.trim()));
                if !self.known.contains(&f) { return Err(format!("{at}{f} is not a flag of this program")) }
                all &= self.on.contains(&f) != not;
            }
            any |= all;
        }
        Ok(any)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use naga::valid::{Capabilities, ValidationFlags, Validator};
    #[test]
    fn every_variant_is_good() {
        let mut n = 0;
        // (for tools/shaders.mjs, which shows them to a browser)
        let out = std::env::var_os("SHADERS").map(std::path::PathBuf::from);
        for (p, flags) in PROGRAMS {
            for bits in 0..1u32 << flags.len() {
                let on: Vec<&str> = flags.iter().enumerate().filter(|(i, _)| bits >> i & 1 == 1).map(|(_, f)| *f).collect();
                let text = variant(p, &on).unwrap();
                if let Some(d) = &out { std::fs::write(d.join(format!("{}-{}.wgsl", p.trim_end_matches(".wgsl").replace('/', "-"), if on.is_empty() { "plain".into() } else { on.join("-") })), &text).unwrap() }
                let m = naga::front::wgsl::parse_str(&text).unwrap_or_else(|e| panic!("{p} with {on:?}: {}", e.emit_to_string(&text)));
                // (nothing beyond what every WebGPU device has)
                let info = Validator::new(ValidationFlags::all(), Capabilities::empty()).validate(&m).unwrap_or_else(|e| panic!("{p} with {on:?}: {}", e.emit_to_string(&text)));
                // and it can be said in the Metal of macOS 11 (whether Apple's compiler takes it only a Mac shows)
                let o = naga::back::msl::Options { lang_version: (2, 3), fake_missing_bindings: true, ..Default::default() };
                if let Err(e) = naga::back::msl::write_string(&m, &info, &o, &Default::default()) { panic!("{p} with {on:?} in Metal: {e}") }
                n += 1;
            }
        }
        println!("{n} variants");
    }
    #[test]
    fn flags_and_their_mistakes() {
        let run = |text: &str, on: &[&str]| { let mut m = Making { on, known: &["A", "B"], seen: vec![], out: String::new() }; m.text("x", text).map(|()| m.out.replace('\n', " ")) };
        let t = "a\n#if A && !B\nb\n#if B || A\nc\n#endif\n#else\nd\n#endif\ne";
        assert_eq!((run(t, &["A"]).unwrap(), run(t, &["A", "B"]).unwrap()), ("a b c e ".into(), "a d e ".into()));
        assert!(run("#if C\n#endif", &[]).unwrap_err().contains("x:1") && run("#if A", &[]).is_err() && run("#endif", &[]).is_err() && run("#define", &[]).is_err());
        assert!(run("#include \"none.wgsl\"", &[]).unwrap_err().contains("none.wgsl") && variant("sky.wgsl", &["A"]).is_err());
    }
}
