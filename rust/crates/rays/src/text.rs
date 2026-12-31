//! The tracer's program: its own files, and of the other renderer's shaders whatever those ask for. So a wall, a street
//! or a lawn is described once, and is the same in both. The other files are taken apart into functions, structures and
//! constants, and only what somebody uses comes along: no textures nobody reads, and none of their entry points.
use piedmont_render::wgsl;
use std::collections::{BTreeMap, BTreeSet};

const HIT: [&str; 2] = [include_str!("shaders/hit.wgsl"), include_str!("shaders/chance.wgsl")];
/// one that follows light, one that plants grass, and one that makes a picture of what the first found
pub const TRACE: &[&str] = &[HIT[0], HIT[1], include_str!("shaders/path.wgsl")];
pub const PLANT: &[&str] = &[HIT[0], HIT[1], include_str!("shaders/plant.wgsl")];
pub const GLOW: &[&str] = &[HIT[0], HIT[1], include_str!("shaders/glow.wgsl")];
pub const DENOISE: &[&str] = &[include_str!("shaders/denoise.wgsl")];
pub const SHOW: &str = include_str!("shaders/show.wgsl");
/// a file and the names in it that mean something else elsewhere
const THEIRS: &[(&str, &[(&str, &str)])] = &[("frame", &[]), ("lamps", &[]), ("light", &[]), ("dirt", &[]), ("dome", &[]), ("sky", &[("V", "SkyV")]), ("haze", &[]), ("shadow", &[]), ("stuff", &[]), ("sward", &[]), ("spot", &[]), ("bed", &[]), ("room", &[]), ("walls", &[]), ("joinery", &[]), ("indoors", &[]), ("front", &[]), ("puddles", &[]), ("lot_look", &[]), ("road_look", &[]), ("car_look", &[]), ("cast_look", &[]), ("flora", &[]), ("wood_floor", &[]), ("fallen", &[]), ("ground", &[("V", "GroundV")]), ("wave", &[]), ("round", &[]), ("deep", &[]), ("waterlook", &[]), ("water", &[("V", "WaterV"), ("band_there", "band_drawn")])];

/// what the other renderer reads from a group of its own stands here with what grows
const MOVED: [(&str, &str, &str); 2] = [("letter_sheet", "@group(1) @binding(0)", "@group(1) @binding(6)"), ("logo_sheet", "@group(1) @binding(1)", "@group(1) @binding(7)")];

fn is_word(c: char) -> bool { c.is_alphanumeric() || c == '_' }
/// the words of a text, and what is between them
fn split(text: &str) -> impl Iterator<Item = &str> { let mut rest = text; std::iter::from_fn(move || { let first = is_word(rest.chars().next()?); let to = rest.find(|c| is_word(c) != first).unwrap_or(rest.len()); let (a, b) = rest.split_at(to); rest = b; Some(a) }) }
/// everything a file declares, by name, without its comments
fn items(text: &str) -> Vec<(String, String)> {
    let text: String = text.lines().map(|l| l.split("//").next().unwrap_or("")).collect::<Vec<_>>().join("\n");
    let (mut out, mut from, mut deep) = (vec![], 0, 0);
    for (i, c) in text.char_indices() {
        match c { '{' | '(' | '[' => deep += 1, '}' | ')' | ']' => deep -= 1, _ => {} }
        if deep > 0 || !(c == '}' || c == ';') { continue }
        let item = text[from..=i].trim();
        from = i + 1;
        let words: Vec<&str> = split(item).collect();
        // (`var<private>` and `var<storage, read>` have words of their own before the name)
        let Some(k) = words.iter().position(|w| matches!(*w, "fn" | "struct" | "const" | "var")) else { continue };
        let after = &words[k + 1..];
        let after = if after.first().is_some_and(|w| w.starts_with('<')) { &after[after.iter().position(|w| w.contains('>')).unwrap_or(0) + 1..] } else { after };
        if let Some(name) = after.iter().find(|w| w.starts_with(is_word)) { out.push((name.to_string(), item.into())) }
    }
    out
}
/// The buffers of corners, as many as this card has, and how a word of one is read.
fn corners(chunks: usize) -> String {
    let all: String = (0..chunks).map(|i| format!("@group(3) @binding({i}) var<storage, read> chunk{i}: array<u32>;\n")).collect();
    let read: String = (0..chunks - 1).map(|i| format!("case {i}u: {{ return chunk{i}[i]; }} ")).collect();
    format!("{all}fn word(chunk: u32, i: u32) -> u32 {{ switch (chunk) {{ {read}default: {{ return chunk{}[i]; }} }} }}\n", chunks - 1)
}
/// `chunks`, `photos`: how many buffers of corners and how many pictures the card lets a program know
pub fn program(own: &[&str], chunks: usize, photos: u32) -> Result<String, String> {
    let made = corners(chunks);
    let mut known: BTreeMap<String, String> = BTreeMap::new();
    let mut twice = BTreeSet::new();
    for (file, other) in THEIRS {
        let text = wgsl::alone(&format!("{file}.wgsl"), &[], &["SEA"])?;
        let text: String = split(&text).map(|w| other.iter().find(|o| o.0 == w).map_or(w, |o| o.1)).collect();
        for (name, item) in items(&text) { let item = match MOVED.iter().find(|m| m.0 == name) { Some((_, from, to)) => item.replace(from, to), None => item }; if known.get(&name).is_some_and(|was| *was != item) { twice.insert(name.clone()); } known.entry(name).or_insert(item); }
    }
    let own: Vec<(String, String)> = own.iter().copied().chain([made.as_str()].into_iter().filter(|_| own.contains(&HIT[0]))).flat_map(items).map(|(n, i)| (n, i.replace("PHOTOS", &photos.to_string()))).collect();
    if let Some(n) = own.iter().find(|o| known.contains_key(&o.0)) { return Err(format!("{} is somebody else's name", n.0)) }
    let mut out = String::from("enable wgpu_ray_query;\nenable wgpu_binding_array;\n");
    let mut open: Vec<String> = own.into_iter().map(|o| o.1).collect();
    while let Some(item) = open.pop() {
        for w in split(&item) { if let Some(more) = known.remove(w) { if twice.contains(w) { return Err(format!("{w} is two things")) } open.push(more) } }
        out.push_str(&item);
        out.push('\n');
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    use naga::{back, front::wgsl as read, valid::{Capabilities, ValidationFlags, Validator}};
    #[test]
    fn what_is_declared_is_found() {
        let i = items("// a { b\nconst A = vec2f(1, 2); struct B { x: f32 }\n@group(0) @binding(1) var<storage, read> c: array<u32>;\nvar<private> d: f32 = 0.5; @compute @workgroup_size(8) fn e(@builtin(position) p: B) -> f32 { return A.x; }");
        assert_eq!(i.iter().map(|i| i.0.as_str()).collect::<Vec<_>>(), ["A", "B", "c", "d", "e"]);
    }
    /// The program is sound, and can be written for each of the three ways that have ray queries. (Whether their own compilers take it only they can say.)
    #[test]
    fn it_is_sound_and_can_be_written_for_every_card() {
        for (chunks, photos) in [(8, 1024), (16, 4096)] { for own in [TRACE, PLANT, GLOW, DENOISE] { sound(&program(own, chunks, photos).unwrap()) } }
    }
    fn sound(text: &str) {
        let m = read::parse_str(text).unwrap_or_else(|e| panic!("{}", e.emit_to_string(text)));
        let info = Validator::new(ValidationFlags::all(), Capabilities::all()).validate(&m).unwrap_or_else(|e| panic!("{}", e.emit_to_string(text)));
        back::spv::write_vec(&m, &info, &back::spv::Options { lang_version: (1, 4), ..Default::default() }, None).unwrap();
        let mut msl = back::msl::Options { lang_version: (2, 4), fake_missing_bindings: true, ..Default::default() };
        msl.zero_initialize_workgroup_memory = false;
        back::msl::write_string(&m, &info, &msl, &Default::default()).unwrap();
        let mut hlsl = String::new();
        let options = back::hlsl::Options { shader_model: back::hlsl::ShaderModel::V6_5, fake_missing_bindings: true, ..Default::default() };
        back::hlsl::Writer::new(&mut hlsl, &options, &Default::default()).write(&m, &info, None).unwrap();
    }
}
